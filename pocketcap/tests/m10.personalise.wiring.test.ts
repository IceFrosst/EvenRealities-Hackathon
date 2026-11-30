/**
 * M10 personalise by voice: the client transport next to createInterpretClient, the wiring in main.ts, the dev proxy
 * allowlist (it does not carry /v1/personalise, like /v1/interpret), and remembering the changed setup across launches.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// The lens tests boot a harness shell per test; on a busy machine (the whole suite runs in parallel) 5 s is too tight.
vi.setConfig({ testTimeout: 30_000 });
import {
  BFF_PERSONALISE_PATH,
  BffClientError,
  createFetchTransport,
  createInterpretClient,
  createPersonaliseClient,
  type BffTransport,
  type BffTransportResponse,
} from '../src/bff/index.ts';
import { buildPersonaliseDto, PERSONALISE_EGRESS_KEYS } from '../src/personalise/index.ts';
import type { ByokCredential } from '../src/app/byokKeys.ts';
import { collectSaved, parseSaved, restoreSaved } from '../src/app/persistence.ts';
import { SyntheticSessionState } from '../src/shell/index.ts';
import { decideProxyRequest } from '../scripts/explainProxy.ts';
import { lens10, say10, tick } from './helpers/m10Lens.ts';
import { TAP } from './helpers/m9Lens.ts';

const root = path.resolve(__dirname, '..');
const read = (rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8');

const KEY = `sk-or-${'v'}1-${'0123456789abcdef'.repeat(4)}`;
const CRED: ByokCredential = { provider: 'openrouter', key: KEY };
const dto = buildPersonaliseDto({ locale: 'en', transcript: 'set my eating-out cap at 150 euros', homeCurrency: 'EUR' });
const signal = new AbortController().signal;

interface Call { path: string; json: unknown; headers: Record<string, string> }
function fake(reply: () => Promise<BffTransportResponse>): { transport: BffTransport; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    transport: {
      async post(p, payload) {
        calls.push({ path: p, json: 'json' in payload ? payload.json : null, headers: { ...(payload.headers ?? {}) } });
        return reply();
      },
    },
  };
}

describe('createPersonaliseClient (POST /v1/personalise)', () => {
  it('posts exactly the four-key DTO to /v1/personalise with the saved key headers', async () => {
    const { transport, calls } = fake(() => Promise.resolve({ status: 200, body: { action: 'NONE' } }));
    const body = await createPersonaliseClient(transport, () => CRED)(dto, { signal });
    expect(body).toEqual({ action: 'NONE' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.path).toBe('/v1/personalise');
    expect(BFF_PERSONALISE_PATH).toBe('/v1/personalise');
    expect(Object.keys(calls[0]!.json as object).sort()).toEqual([...PERSONALISE_EGRESS_KEYS].sort());
    expect(calls[0]!.headers).toEqual({ 'x-user-ai-provider': 'openrouter', 'x-user-ai-key': KEY });
  });

  it('on the Two Cents Plan (no own key) sends no key headers; with neither it makes no request at all', async () => {
    const plan = fake(() => Promise.resolve({ status: 200, body: {} }));
    await createPersonaliseClient(plan.transport, () => null, { allowHosted: () => true })(dto, { signal });
    expect(plan.calls[0]!.headers).toEqual({});
    const none = fake(() => Promise.resolve({ status: 200, body: {} }));
    await expect(createPersonaliseClient(none.transport, () => null, { allowHosted: () => false })(dto, { signal })).rejects.toBeInstanceOf(BffClientError);
    await expect(createPersonaliseClient(none.transport, () => null)(dto, { signal })).rejects.toBeInstanceOf(BffClientError);
    expect(none.calls).toHaveLength(0);
  });

  it('502 invalid_output resolves to null; every other failure (402 plan_required included) throws', async () => {
    const invalid = fake(() => Promise.resolve({ status: 502, body: { error: 'invalid_output' } }));
    expect(await createPersonaliseClient(invalid.transport, () => CRED)(dto, { signal })).toBeNull();
    for (const [status, body] of [[402, { error: 'plan_required' }], [429, null], [503, { error: 'unavailable' }], [502, { error: 'upstream' }], [500, null]] as const) {
      const f = fake(() => Promise.resolve({ status, body }));
      await expect(createPersonaliseClient(f.transport, () => CRED)(dto, { signal }), String(status)).rejects.toMatchObject({ status });
    }
  });

  it('is built like the interpret client (same credential rules)', async () => {
    const a = fake(() => Promise.resolve({ status: 200, body: {} }));
    const b = fake(() => Promise.resolve({ status: 200, body: {} }));
    await createInterpretClient(a.transport, () => CRED)(dto as never, { signal });
    await createPersonaliseClient(b.transport, () => CRED)(dto, { signal });
    expect(b.calls[0]!.headers).toEqual(a.calls[0]!.headers);
  });

  it('the fetch transport sends the request to its own origin path', async () => {
    const seen: string[] = [];
    const t = createFetchTransport('https://example.test/', async (url) => {
      seen.push(url);
      return { status: 200, json: async () => ({}) };
    });
    await t.post('/v1/personalise', { json: dto }, signal);
    expect(seen).toEqual(['https://example.test/v1/personalise']);
  });
});

describe('the dev proxy is unchanged (like /v1/interpret, personalise is not proxied)', () => {
  it('does not forward /v1/personalise', () => {
    const base = { method: 'POST', host: '127.0.0.1:5173', origin: undefined } as const;
    expect(decideProxyRequest({ ...base, url: '/v1/personalise' })).toEqual({ action: 'not_found' });
    expect(decideProxyRequest({ ...base, url: '/v1/interpret' })).toEqual({ action: 'not_found' });
    expect(decideProxyRequest({ ...base, url: '/v1/explain' })).toEqual({ action: 'forward' });
  });
});

describe('main.ts wiring', () => {
  const main = read('src/main.ts');

  it('registers personalise AFTER the spending session, with the model client, the AI-mode check and checkout as the pass-through', () => {
    const session = main.indexOf('lensRouter.register(spendingSession);');
    const mine = main.indexOf('new PocketCapPersonalise(controller, state, {');
    expect(session).toBeGreaterThan(0);
    expect(mine).toBeGreaterThan(session);
    expect(main.indexOf('lensRouter.attach(controller);')).toBeGreaterThan(mine);
    const block = main.slice(mine, mine + 500);
    expect(block).toContain('passThrough: session');
    expect(block).toContain('createPersonaliseClient(transport, () => byokCred, { allowHosted: isHostedActive })');
    expect(block).toContain('BYOK_INTERPRET_ENABLED && activeInterpretCred() !== null');
  });

  it('hosted /v1/personalise calls carry the subscription header and a 402 flags the plan, like interpret', () => {
    expect(main).toMatch(/\(\?:interpret\|personalise\|explain\|stt\|afford\)/);
  });

  it('has the three Demo chips, routed through the router like the session chips', () => {
    for (const phrase of ["'Dining limit, 200 euros'", "'Payday is the 25th'", "'Pause my goal'"]) expect(main).toContain(phrase);
    expect(main).toContain('personalise-fixtures');
    // the chips use the same helper as the session chips, which submits through hooks.lens (the router)
    expect(main).toContain('personaliseChips.append(sessionChip(testId, () => phrase));');
    expect(main).toContain("void hooks.lens.submitTranscript(b.textContent ?? '', 'fixture');");
    // the microphone button is untouched
    expect(main).toContain('mountDemoVoice({ input, submit: () => submit.click()');
  });

  it('personalise never writes anything itself: no persistence call, only replaceSetup through the flow', () => {
    const flow = read('src/shell/personalise.ts');
    expect(flow).toContain('this.state.replaceSetup(');
    expect(flow).not.toMatch(/persistence|setByok|localStorage/);
  });
});

describe('a changed setup is remembered through the existing state subscription', () => {
  it('apply and undo reach every state subscriber (that is what schedules the encrypted save); a proposal does not', async () => {
    const l = await lens10();
    let heard = 0;
    l.state.subscribe(() => (heard += 1));
    await say10(l, 'add a goal bike 400 euros by June');
    expect(heard).toBe(0);
    l.adapter.emitTestEvent(TAP);
    await tick(5);
    expect(heard).toBe(1);
    l.adapter.emitTestEvent(TAP); // undo
    await tick(5);
    expect(heard).toBe(2);
  });

  it('what voice changed (a new goal, a paused goal, a limit, the payday) saves and restores as it was', async () => {
    const l = await lens10();
    for (const said of ['add a goal bike 400 euros by June', 'pause my laptop goal', 'raise my dining limit to 200 euros', 'payday is the 28th']) {
      await say10(l, said);
      l.adapter.emitTestEvent(TAP);
      await tick(5);
      l.clock.advance(6000);
    }
    const saved = collectSaved(l.state, null);
    const reparsed = parseSaved(JSON.stringify(saved));
    expect(reparsed).not.toBeNull();
    const fresh = new SyntheticSessionState();
    expect(restoreSaved(fresh, reparsed!)).toBe(true);
    expect(fresh.getSetup()).toEqual(l.state.getSetup());
    expect(fresh.getSetup().protectedGoals.map((g) => [g.id, g.protected])).toEqual([['goal-laptop', false], ['goal-voice-1', true]]);
  });
});
