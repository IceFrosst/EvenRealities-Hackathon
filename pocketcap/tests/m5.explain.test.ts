import { describe, expect, it, vi } from 'vitest';
import { explain } from '../src/checkout/explain.ts';
import { createExplainClient, createFetchTransport, M5_BFF_STATUS } from '../src/bff/index.ts';
import {
  EXPLAIN_UPSTREAMS,
  handleExplain,
  type BffFetch,
} from '../src/bff/explainService.ts';

const facts = {
  verdict: 'YES',
  reasonCode: 'WITHIN_SAFE_SPEND',
  amountCents: 1250,
  currency: 'EUR',
  categoryId: 'dining',
  safeBeforeCents: 10000,
  safeAfterCents: 8750,
  preExistingShortfallCents: 0,
  projectedShortfallCents: 0,
  goalImpactCents: 0,
  dataMode: 'SYNTHETIC_SESSION',
} as const;
const req = (over: Record<string, unknown> = {}) => ({ schemaVersion: '1', provider: 'claude', locale: 'en', facts, ...over });
const bytes = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));
const KEYS = { ANTHROPIC_API_KEY: 'test-anthropic-key', OPENAI_API_KEY: 'test-openai-key', OPENROUTER_API_KEY: 'test-or-key' };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });

describe('M5 explain routes', () => {
  it('routes each provider to its fixed upstream with the right auth and parses text', async () => {
    const replies: Record<string, unknown> = {
      claude: { content: [{ type: 'text', text: 'Fits in your safe spend.' }] },
      openai: { choices: [{ message: { content: 'Fits in your safe spend.' } }] },
      openrouter: { choices: [{ message: { content: 'Fits in your safe spend.' } }] },
    };
    for (const p of ['claude', 'openai', 'openrouter'] as const) {
      const f = vi.fn<BffFetch>(async () => json(replies[p]));
      const r = await handleExplain(bytes(req({ provider: p })), { env: KEYS, fetch: f });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ provider: p, source: 'provider', explanationText: 'Fits in your safe spend.' });
      expect(f).toHaveBeenCalledTimes(1);
      const [url, init] = f.mock.calls[0]!;
      expect(url).toBe(EXPLAIN_UPSTREAMS[p]);
      const h = init.headers as Record<string, string>;
      if (p === 'claude') expect(h['x-api-key']).toBe(KEYS.ANTHROPIC_API_KEY);
      else expect(h.authorization).toMatch(/^Bearer test-/);
      expect(String(init.body)).not.toMatch(/dining.*iban|merchant|transcript/i);
    }
  });

  it('keyless: zero outbound calls and no fallback to another configured provider', async () => {
    const f = vi.fn<BffFetch>();
    const r = await handleExplain(bytes(req({ provider: 'claude' })), {
      env: { OPENAI_API_KEY: KEYS.OPENAI_API_KEY },
      fetch: f,
    });
    expect(r.status).toBe(503);
    const none = await handleExplain(bytes(req()), { env: {}, fetch: f });
    expect(none.status).toBe(503);
    expect(f).not.toHaveBeenCalled();
  });

  it('rejects extra/PII fields, bad category, oversize, keyless data, non-YES/NO without calls', async () => {
    const f = vi.fn<BffFetch>();
    const cfg = { env: KEYS, fetch: f };
    const cases: Array<[unknown, number]> = [
      [req({ merchant: 'ACME' }), 400],
      [req({ facts: { ...facts, merchant: 'ACME' } }), 400],
      [req({ facts: { ...facts, iban: 'LT12' } }), 400],
      [req({ facts: { ...facts, categoryId: 'Pub Quiz Night' } }), 400],
      [req({ provider: 'gemini' }), 400],
      [req({ facts: { ...facts, dataMode: 'KEYLESS_FIXTURE' } }), 409],
      [req({ facts: { ...facts, verdict: 'CLARIFY', reasonCode: 'AMBIGUOUS_INPUT' } }), 400],
      [req({ facts: { ...facts, amountCents: 12.5 } }), 400],
      [{ schemaVersion: '1', provider: 'claude', locale: 'en', facts, history: [{}] }, 400],
    ];
    for (const [body, status] of cases) expect((await handleExplain(bytes(body), cfg)).status).toBe(status);
    expect((await handleExplain(new Uint8Array(2000), cfg)).status).toBe(413);
    expect((await handleExplain(new TextEncoder().encode('{nope'), cfg)).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });

  it('maps upstream failures and does not switch providers', async () => {
    const f = vi.fn<BffFetch>(async () => json({}, 500));
    const r = await handleExplain(bytes(req()), { env: KEYS, fetch: f });
    expect(r.status).toBe(502);
    expect(f).toHaveBeenCalledTimes(1);
    const bad = await handleExplain(bytes(req()), { env: KEYS, fetch: async () => json({ content: [] }) });
    expect(bad.status).toBe(502);
    const big = await handleExplain(bytes(req()), { env: KEYS, fetch: async () => new Response('x'.repeat(70000)) });
    expect(big.status).toBe(502);
  });

  it('times out and honours caller cancellation', async () => {
    const hang: BffFetch = (_u, init) =>
      new Promise((_res, rej) => init.signal!.addEventListener('abort', () => rej(new Error('aborted'))));
    const t = await handleExplain(bytes(req()), { env: KEYS, fetch: hang, timeoutMs: 20 });
    expect(t.status).toBe(504);
    const ctl = new AbortController();
    const p = handleExplain(bytes(req()), { env: KEYS, fetch: hang, timeoutMs: 5000 }, ctl.signal);
    ctl.abort();
    expect((await p).status).toBe(504);
  });

  it('client seam plugs into checkout explain() end to end (mock transport only)', async () => {
    const upstream: BffFetch = async () => json({ content: [{ type: 'text', text: 'This fits within your safe spend.' }] });
    const client = createExplainClient(
      createFetchTransport('http://127.0.0.1:1', async (_u, init) => {
        const r = await handleExplain(new TextEncoder().encode(init.body as string), { env: KEYS, fetch: upstream });
        return { status: r.status, json: async () => r.body };
      }),
    );
    expect(M5_BFF_STATUS).toBe('IMPLEMENTED_M5');
    const out = await explain(facts, { client });
    expect(out.source).toBe('provider');
    expect(out.providerCalled).toBe(true);
  });
});
