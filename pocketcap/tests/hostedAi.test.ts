import { describe, expect, it, vi } from 'vitest';
import { createHostedAiController, probeHostedAi, probeHealth } from '../src/app/hostedAi.ts';
import type { ByokCredential } from '../src/app/byokKeys.ts';
import {
  BFF_EXPLAIN_PATH,
  BFF_INTERPRET_PATH,
  BFF_USER_KEY_HEADER,
  BFF_USER_PROVIDER_HEADER,
  createExplainClient,
  createInterpretClient,
  type BffTransport,
} from '../src/bff/index.ts';
import {
  BrowserHarnessBridgeAdapter,
  PocketCapCheckoutSession,
  PocketCapShellController,
  SyntheticSessionState,
  startCheckoutShell,
} from '../src/shell/index.ts';

const BYOK_OPENAI: ByokCredential = { provider: 'openai', key: 'sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123-abcd' };
const tick = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('probeHostedAi', () => {
  const jsonRes = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('returns openrouter or openai only when /health returns 200 JSON { ok: true, hostedAi }', async () => {
    expect(await probeHostedAi(async () => jsonRes({ ok: true, hostedAi: 'openrouter' }))).toBe('openrouter');
    expect(await probeHostedAi(async () => jsonRes({ ok: true, hostedAi: 'openai' }))).toBe('openai');
  });

  it('returns null on plain { ok: true }, HTML fallback, unknown provider, non-200, or network error', async () => {
    expect(await probeHostedAi(async () => jsonRes({ ok: true }))).toBeNull();
    expect(await probeHostedAi(async () => jsonRes({ ok: true, hostedAi: 'claude' }))).toBeNull();
    expect(await probeHostedAi(async () => jsonRes({ ok: false, hostedAi: 'openrouter' }))).toBeNull();
    expect(await probeHostedAi(async () => new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } }))).toBeNull();
    expect(await probeHostedAi(async () => jsonRes({ ok: true, hostedAi: 'openrouter' }, 503))).toBeNull();
    expect(await probeHostedAi(async () => Promise.reject(new TypeError('offline')))).toBeNull();
  });
});

describe('createHostedAiController', () => {
  it('starts unavailable, notifies on availability changes, and stops notifying after unsubscribe', () => {
    const c = createHostedAiController();
    const seen: Array<string | null> = [];
    const unsub = c.subscribe(() => seen.push(c.provider()));
    expect(c.provider()).toBeNull();
    c.setAvailable('openrouter');
    c.setAvailable('openrouter'); // no-op duplicate
    c.setAvailable('openai');
    unsub();
    c.setAvailable(null);
    expect(seen).toEqual(['openrouter', 'openai']);
  });
});

describe('hosted demo AI orchestration with PocketCapCheckoutSession', () => {
  async function harness(opts: {
    hosted?: 'openrouter' | null;
    byok?: ByokCredential | null;
    liveBank?: boolean;
    interpretReply?: () => Promise<{ status: number; body: unknown }>;
    explainReply?: () => Promise<{ status: number; body: unknown }>;
  } = {}) {
    const calls: Array<{ path: string; headers?: Record<string, string>; json: unknown }> = [];
    const transport: BffTransport = {
      async post(path, payload) {
        calls.push({
          path,
          headers: 'headers' in payload ? payload.headers : undefined,
          json: 'json' in payload ? payload.json : null,
        });
        if (path === BFF_INTERPRET_PATH) {
          return opts.interpretReply
            ? opts.interpretReply()
            : { status: 200, body: { action: 'RESOLVE', amountCents: 15000, amountSpan: '150 euros', categoryId: 'electronics' } };
        }
        return opts.explainReply
          ? opts.explainReply()
          : {
              status: 200,
              body: {
                schemaVersion: '1',
                provider: ((payload as { json?: { provider?: string } }).json?.provider) ?? 'openrouter',
                locale: 'en',
                source: 'provider',
                explanationText: 'This would put your goal at risk.',
              },
            };
      },
    };
    const state = new SyntheticSessionState();
    if (opts.liveBank) {
      expect(state.setLiveBank({ ownCents: 500_000, fetchedAtIso: new Date().toISOString(), sample: false })).toEqual({ ok: true });
    }
    let byokCred: ByokCredential | null = opts.byok ?? null;
    const hostedAi = createHostedAiController(opts.hosted ?? null);
    const isHostedActive = () => byokCred === null && hostedAi.provider() !== null;
    const activeInterpretCred = () => (byokCred !== null ? byokCred : isHostedActive() ? { provider: hostedAi.provider()!, hosted: true } : null);
    const controller = new PocketCapShellController({ adapter: new BrowserHarnessBridgeAdapter() });
    const session = new PocketCapCheckoutSession(controller, {
      sharedState: state,
      explain: { client: createExplainClient(transport, () => byokCred), route: 'keyless' },
      interpret: {
        client: createInterpretClient(transport, () => byokCred, { allowHosted: isHostedActive }),
        credential: activeInterpretCred,
      },
    });
    const sync = () => session.setExplainRoute(byokCred !== null ? byokCred.provider : isHostedActive() ? hostedAi.provider()! : 'keyless');
    hostedAi.subscribe(sync);
    sync();
    await startCheckoutShell(controller, session);
    return {
      session,
      hostedAi,
      calls,
      setByok: (c: ByokCredential | null) => {
        byokCred = c;
        sync();
      },
    };
  }

  it('routes both /v1/interpret and /v1/explain without BYOK headers when hosted openrouter is active on sample data', async () => {
    const h = await harness({ hosted: 'openrouter' });
    await h.session.submitTranscript('Headphones for 150 euros', 'typed');
    await tick(30);

    const interp = h.calls.filter((c) => c.path === BFF_INTERPRET_PATH);
    const expl = h.calls.filter((c) => c.path === BFF_EXPLAIN_PATH);
    expect(interp).toHaveLength(1);
    expect(expl).toHaveLength(1);
    expect(interp[0]!.headers).toBeUndefined();
    expect(expl[0]!.headers).toBeUndefined();
    expect((expl[0]!.json as { provider: string }).provider).toBe('openrouter');

    const view = h.session.getView();
    expect(view.interpretation).toEqual({ provider: 'openrouter', mode: 'READ_BY_PROVIDER', hosted: true });
    expect(view.explanation?.source).toBe('provider');
    expect(view.explanation?.provider).toBe('openrouter');
    expect(view.explanation?.text).toBe('This would put your goal at risk.');
  });

  it('on the plan with a real balance: /v1/interpret never carries amounts, /v1/explain carries only the allowlisted verdict facts', async () => {
    const h = await harness({ hosted: 'openrouter', liveBank: true });
    await h.session.submitTranscript('Headphones for 150 euros', 'typed');
    await tick(30);

    const interp = h.calls.filter((c) => c.path === BFF_INTERPRET_PATH);
    const expl = h.calls.filter((c) => c.path === BFF_EXPLAIN_PATH);
    expect(interp).toHaveLength(1);
    expect(expl).toHaveLength(1);
    expect(JSON.stringify(interp[0]!.json)).not.toMatch(/500000|balance|safeBefore|safeAfter/i);
    // The explain request has exactly the verdict-fact fields; the live balance (500000 cents) is not one of them.
    const facts = (expl[0]!.json as { facts: Record<string, unknown> }).facts;
    expect(Object.keys(facts).sort()).toEqual(['amountCents', 'categoryId', 'currency', 'dataMode', 'goalImpactCents', 'preExistingShortfallCents', 'projectedShortfallCents', 'reasonCode', 'safeAfterCents', 'safeBeforeCents', 'verdict']);
    expect(JSON.stringify(expl[0]!.json)).not.toContain('500000');
    expect(h.session.getView().explanation?.providerCalled).toBe(true);
  });

  it('BYOK key takes precedence over hosted AI and adds x-user-ai-* headers; removing BYOK returns to hosted AI', async () => {
    const h = await harness({ hosted: 'openrouter', byok: BYOK_OPENAI });
    await h.session.submitTranscript('Headphones for 150 euros', 'typed');
    await tick(30);

    expect(h.calls[0]!.headers).toEqual({ [BFF_USER_PROVIDER_HEADER]: 'openai', [BFF_USER_KEY_HEADER]: BYOK_OPENAI.key });
    expect(h.calls[1]!.headers).toEqual({ [BFF_USER_PROVIDER_HEADER]: 'openai', [BFF_USER_KEY_HEADER]: BYOK_OPENAI.key });
    expect(h.session.getView().interpretation).toEqual({ provider: 'openai', mode: 'READ_BY_PROVIDER' });

    h.calls.length = 0;
    h.setByok(null);
    await h.session.submitTranscript('Headphones for 150 euros', 'typed');
    await tick(30);
    expect(h.calls[0]!.headers).toBeUndefined();
    expect(h.calls[1]!.headers).toBeUndefined();
    expect(h.session.getView().interpretation).toEqual({ provider: 'openrouter', mode: 'READ_BY_PROVIDER', hosted: true });
  });

  it('with neither the plan nor a key, zero /v1 requests are made and the on-device parser and templates answer', async () => {
    const h = await harness({ hosted: null });
    await h.session.submitTranscript('Headphones for 150 euros', 'typed');
    await tick(30);
    expect(h.calls).toHaveLength(0);
    expect(h.session.getView().interpretation).toBeNull();
    expect(h.session.getView().explanation?.providerCalled).toBe(false);
  });

  it('falls back cleanly to local parser and local template when daily cap (429) or 503 hits', async () => {
    const h = await harness({
      hosted: 'openrouter',
      interpretReply: async () => ({ status: 429, body: { error: 'daily_cap_reached' } }),
      explainReply: async () => ({ status: 429, body: { error: 'daily_cap_reached' } }),
    });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await h.session.submitTranscript('Headphones for 150 euros', 'typed');
    await tick(30);
    spy.mockRestore();

    const view = h.session.getView();
    expect(view.result?.decision).toBe('NO');
    expect(view.result?.amountCents).toBe(15000);
    expect(view.interpretation).toEqual({ provider: 'openrouter', mode: 'LOCAL_FALLBACK', hosted: true });
    expect(view.explanation?.source).toBe('verified_facts_fallback');
    expect(view.explanation?.text).toBe(view.result?.detailText);
  });
});

 describe('chat capability', () => {
  it('requires an explicit boolean chat independently of hosted AI and billing', async () => {
    for (const chat of [undefined, false, 'true', 1, true]) {
      const result = await probeHealth(async () => new Response(JSON.stringify({ ok: true, hostedAi: 'openai', chat, billing: { enabled: true } }), { headers: { 'content-type': 'application/json' } }));
      expect(result.chat).toBe(chat === true);
      expect(result.hostedAi).toBe('openai');
      expect(result.billing).toEqual({ enabled: true });
    }
  });
});
