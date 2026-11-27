/**
 * BYOK interpretation (Arm B) in the checkout session: with a saved key the spoken purchase is read through
 * /v1/interpret, the proposal goes through the deterministic validator + closed-world gate, then the unchanged
 * `evaluatePurchase`. Validation failure -> CLARIFY (never the local parser); transport error/timeout -> local
 * parser; no key -> no request at all. Fake transport only: nothing touches the network.
 */
import { describe, expect, it } from 'vitest';
import { createInterpretClient, BffClientError, type BffTransport, type BffTransportResponse } from '../src/bff/index.ts';
import { EGRESS_DTO_KEYS } from '../src/interpret/index.ts';
import { runCheckout } from '../src/checkout/index.ts';
import { SYNTHETIC_SESSION_SNAPSHOT } from '../src/engine/index.ts';
import type { ByokCredential } from '../src/app/byokKeys.ts';
import { BrowserHarnessBridgeAdapter, PocketCapCheckoutSession, PocketCapShellController, SyntheticSessionState, startCheckoutShell } from '../src/shell/index.ts';

const KEYS: Record<ByokCredential['provider'], string> = {
  openai: 'sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123-abcd',
  claude: 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123-abcd',
  openrouter: `sk-or-${'v'}1-${'0123456789abcdef'.repeat(4)}`,
};
const HEADER_PROVIDER = { openai: 'openai', claude: 'anthropic', openrouter: 'openrouter' } as const;
const PROVIDERS = ['openai', 'claude', 'openrouter'] as const;

interface Call { path: string; json: unknown; headers: Record<string, string> }
const good = (over: Record<string, unknown> = {}) => ({ action: 'RESOLVE', amountCents: 1850, amountSpan: '18.50 euros', categoryId: 'groceries', ...over });

function fakeTransport(reply: (call: Call, signal: AbortSignal) => Promise<BffTransportResponse>): { transport: BffTransport; calls: Call[] } {
  const calls: Call[] = [];
  const transport: BffTransport = {
    async post(path, payload, signal) {
      const call: Call = { path, json: 'json' in payload ? payload.json : null, headers: { ...(payload.headers ?? {}) } };
      calls.push(call);
      return reply(call, signal);
    },
  };
  return { transport, calls };
}
const ok200 = (body: unknown): Promise<BffTransportResponse> => Promise.resolve({ status: 200, body });

async function makeSession(opts: {
  transport: BffTransport;
  cred: () => ByokCredential | null;
  timeoutMs?: number;
  enabled?: boolean;
  snapshot?: typeof SYNTHETIC_SESSION_SNAPSHOT;
}) {
  const controller = new PocketCapShellController({ adapter: new BrowserHarnessBridgeAdapter() });
  const session = new PocketCapCheckoutSession(controller, {
    ...(opts.snapshot ? { snapshot: opts.snapshot } : {}),
    interpret: {
      client: createInterpretClient(opts.transport, opts.cred),
      credential: opts.cred,
      ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
      ...(opts.enabled !== undefined ? { enabled: opts.enabled } : {}),
    },
  });
  await startCheckoutShell(controller, session);
  return session;
}

const TRANSCRIPT = 'groceries 18.50 euros';

describe('key set -> /v1/interpret is used (Arm B)', () => {
  it.each(PROVIDERS)('%s: the proposal is validated, evaluated by the unchanged engine, and the view names the provider', async (provider) => {
    const { transport, calls } = fakeTransport(() => ok200(good()));
    const session = await makeSession({ transport, cred: () => ({ provider, key: KEYS[provider] }) });
    const view = await session.submitTranscript(TRANSCRIPT);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.path).toBe('/v1/interpret');
    expect(calls[0]!.headers).toEqual({ 'x-user-ai-provider': HEADER_PROVIDER[provider], 'x-user-ai-key': KEYS[provider] });
    const local = runCheckout(SYNTHETIC_SESSION_SNAPSHOT, { transcript: TRANSCRIPT, requestId: 'x', nowIso: session.getView().syntheticState.clockIso, locale: 'en' });
    expect(view.result).toMatchObject({ kind: 'CHECKOUT', decision: local.decision, amountCents: 1850, categoryId: 'groceries' });
    expect(view.interpretation).toEqual({ provider, mode: 'READ_BY_PROVIDER' });
  });

  it('the model is never trusted: it may not invent an amount the speaker did not say', async () => {
    const { transport } = fakeTransport(() => ok200(good({ amountCents: 5000 })));
    const session = await makeSession({ transport, cred: () => ({ provider: 'openai', key: KEYS.openai }) });
    const view = await session.submitTranscript(TRANSCRIPT);
    expect(view.result?.decision).toBe('CLARIFY');
    expect(view.result?.amountCents).toBeNull();
  });
});

describe('validation failure -> CLARIFY, never the local parser', () => {
  it.each([
    ['ungrounded span', () => ok200(good({ amountSpan: '99 euros' }))],
    ['unknown category', () => ok200(good({ categoryId: 'yachts' }))],
    ['currency trap (the model "converts" dollars)', () => ok200(good())],
    ['schema garbage', () => ok200({ verdict: 'YES' })],
    ['Worker says the model output was unusable (502 invalid_output)', () => Promise.resolve({ status: 502, body: { error: 'invalid_output' } })],
  ])('%s', async (name, reply) => {
    const { transport, calls } = fakeTransport(() => reply());
    const session = await makeSession({ transport, cred: () => ({ provider: 'claude', key: KEYS.claude }) });
    const text = name.startsWith('currency') ? 'groceries 18.50 dollars' : TRANSCRIPT; // A resolves TRANSCRIPT, so a fallback would show
    const view = await session.submitTranscript(text);
    expect(calls).toHaveLength(1);
    expect(view.result?.decision).toBe('CLARIFY');
    expect(view.result?.amountCents).toBeNull();
    expect(view.interpretation).toEqual({ provider: 'claude', mode: 'READ_BY_PROVIDER' });
  });
});

describe('transport error or timeout -> local Arm A', () => {
  const localView = async (): Promise<unknown> => {
    const { transport } = fakeTransport(() => Promise.reject(new Error('x')));
    const s = await makeSession({ transport, cred: () => null });
    return (await s.submitTranscript(TRANSCRIPT)).result;
  };

  it('timeout (the call never answers)', async () => {
    let aborted = false;
    const { transport } = fakeTransport((_c, signal) => new Promise((_res, rej) => signal.addEventListener('abort', () => { aborted = true; rej(new Error('aborted')); })));
    const session = await makeSession({ transport, cred: () => ({ provider: 'openrouter', key: KEYS.openrouter }), timeoutMs: 25 });
    const view = await session.submitTranscript(TRANSCRIPT);
    expect(aborted).toBe(true);
    expect(view.result).toEqual(await localView());
    expect(view.result?.decision).not.toBe('CLARIFY');
    expect(view.interpretation).toEqual({ provider: 'openrouter', mode: 'LOCAL_FALLBACK' });
  });

  it.each([
    ['network error', () => Promise.reject(new Error('offline'))],
    ['504 upstream_timeout', () => Promise.resolve({ status: 504, body: { error: 'upstream_timeout' } })],
    ['401 key_rejected', () => Promise.resolve({ status: 401, body: { error: 'key_rejected' } })],
    ['429 key_quota', () => Promise.resolve({ status: 429, body: { error: 'key_quota' } })],
    ['502 upstream_error', () => Promise.resolve({ status: 502, body: { error: 'upstream_error' } })],
  ])('%s', async (_n, reply) => {
    const { transport, calls } = fakeTransport(() => reply());
    const session = await makeSession({ transport, cred: () => ({ provider: 'openai', key: KEYS.openai }) });
    const view = await session.submitTranscript(TRANSCRIPT);
    expect(calls).toHaveLength(1);
    expect(view.result).toEqual(await localView());
    expect(view.interpretation).toEqual({ provider: 'openai', mode: 'LOCAL_FALLBACK' });
  });

  it('the client throws BffClientError for a non-200 that is not invalid_output', async () => {
    const { transport } = fakeTransport(() => Promise.resolve({ status: 500, body: null }));
    const client = createInterpretClient(transport, () => ({ provider: 'openai', key: KEYS.openai }));
    await expect(client({ locale: 'en', transcript: 'x', allowedCategoryIds: [], userCategoryCorrections: [] }, { signal: new AbortController().signal })).rejects.toBeInstanceOf(BffClientError);
  });
});

describe('no key (or kill-switch) -> no /v1/interpret request, keyless local parser as today', () => {
  it('no credential', async () => {
    const { transport, calls } = fakeTransport(() => ok200(good()));
    const session = await makeSession({ transport, cred: () => null });
    const view = await session.submitTranscript(TRANSCRIPT);
    expect(calls).toHaveLength(0);
    expect(view.interpretation).toBeNull();
    const local = runCheckout(SYNTHETIC_SESSION_SNAPSHOT, { transcript: TRANSCRIPT, requestId: 'x', nowIso: view.syntheticState.clockIso, locale: 'en' });
    expect(view.result).toMatchObject({ decision: local.decision, amountCents: 1850, categoryId: 'groceries' });
  });
  it('the credential is removed after a first checkout: the next one makes no request', async () => {
    let cred: ByokCredential | null = { provider: 'openai', key: KEYS.openai };
    const { transport, calls } = fakeTransport(() => ok200(good()));
    const session = await makeSession({ transport, cred: () => cred });
    await session.submitTranscript(TRANSCRIPT);
    cred = null;
    const view = await session.submitTranscript('coffee 4 euros');
    expect(calls).toHaveLength(1);
    expect(view.interpretation).toBeNull();
  });
  it('kill-switch off, even with a key', async () => {
    const { transport, calls } = fakeTransport(() => ok200(good()));
    const session = await makeSession({ transport, cred: () => ({ provider: 'openai', key: KEYS.openai }), enabled: false });
    const view = await session.submitTranscript(TRANSCRIPT);
    expect(calls).toHaveLength(0);
    expect(view.interpretation).toBeNull();
  });
  it('a recheck never reads speech again and carries no interpretation', async () => {
    const { transport, calls } = fakeTransport(() => ok200(good({ amountCents: 99_900, amountSpan: '999 euros' })));
    const session = await makeSession({ transport, cred: () => ({ provider: 'openai', key: KEYS.openai }) });
    await session.submitTranscript('headphones 999 euros');
    await session.save();
    const n = calls.length;
    const v = await session.recheck();
    expect(calls).toHaveLength(n);
    expect(v.interpretation).toBeNull();
  });
});

describe('what leaves the phone', () => {
  const numbers = (v: unknown, out: Set<number> = new Set()): Set<number> => {
    if (typeof v === 'number') out.add(v);
    else if (Array.isArray(v)) v.forEach((x) => numbers(x, out));
    else if (v && typeof v === 'object') Object.values(v).forEach((x) => numbers(x, out));
    return out;
  };

  it('the request body is exactly the egress DTO and contains no amount from the snapshot', async () => {
    const snapshotAmounts = [...numbers(SYNTHETIC_SESSION_SNAPSHOT)].filter((n) => n >= 100);
    expect(snapshotAmounts.length).toBeGreaterThan(5);
    const { transport, calls } = fakeTransport(() => ok200(good()));
    const session = await makeSession({ transport, cred: () => ({ provider: 'claude', key: KEYS.claude }) });
    await session.submitTranscript(TRANSCRIPT);
    const body = calls[0]!.json as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual([...EGRESS_DTO_KEYS].sort());
    const text = JSON.stringify(body);
    for (const n of snapshotAmounts) {
      expect(numbers(body).has(n)).toBe(false);
      expect(text).not.toMatch(new RegExp(`(?<![\\d.])${n}(?![\\d])`));
    }
    expect(text).not.toMatch(/balance|accounts|holds|postedDebits|safe|snapshot|goal|bill/i);
    expect(text).not.toContain(KEYS.claude); // the key travels in headers only
  });

  it('live (ether.fi) balances do not block interpretation: nothing about them is sent or needed', async () => {
    const live = { ...SYNTHETIC_SESSION_SNAPSHOT, dataMode: 'SYNTHETIC_SESSION' as const, snapshotId: 'etherfi-live-1', accounts: SYNTHETIC_SESSION_SNAPSHOT.accounts.map((a, i) => ({ ...a, balanceCents: a.balanceCents + 7_777 * (i + 1) })) };
    const { transport, calls } = fakeTransport(() => ok200(good()));
    const session = await makeSession({ transport, cred: () => ({ provider: 'openrouter', key: KEYS.openrouter }), snapshot: live });
    const view = await session.submitTranscript(TRANSCRIPT);
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(calls[0]!.json)).not.toMatch(/7777|15554|62777|12777/);
    expect(view.interpretation?.mode).toBe('READ_BY_PROVIDER');
    expect(view.result?.amountCents).toBe(1850);
  });
});

describe('state changes while the model is answering', () => {
  const cred = () => ({ provider: 'openai' as const, key: KEYS.openai });
  const AMOUNT = { transcript: 'groceries 400 euros', body: good({ amountCents: 40_000, amountSpan: '400 euros' }) };

  it('the intent is re-evaluated on the CURRENT snapshot, never an old evaluation stamped with the new key', async () => {
    // Reference A: nothing changes. Reference B: the change happens BEFORE the check.
    const a = await makeSession({ transport: fakeTransport(() => ok200(AMOUNT.body)).transport, cred });
    const before = (await a.submitTranscript(AMOUNT.transcript)).result!;
    const b = await makeSession({ transport: fakeTransport(() => ok200(AMOUNT.body)).transport, cred });
    b.applySyntheticChange('ADD_CASH');
    const after = (await b.submitTranscript(AMOUNT.transcript)).result!;
    expect(JSON.stringify(after)).not.toBe(JSON.stringify(before)); // the change is observable in the result

    // Actual: the change lands while the request is in flight.
    let racing: PocketCapCheckoutSession | null = null;
    const { transport } = fakeTransport(() => {
      racing!.applySyntheticChange('ADD_CASH');
      return ok200(AMOUNT.body);
    });
    racing = await makeSession({ transport, cred });
    const view = await racing.submitTranscript(AMOUNT.transcript);
    expect(JSON.stringify(view.result)).toBe(JSON.stringify(after));
    expect(view.interpretation?.mode).toBe('READ_BY_PROVIDER');
  });

  it('a NO shown after such a change is still saveable (its state key is the current one)', async () => {
    let racing: PocketCapCheckoutSession | null = null;
    const { transport } = fakeTransport(() => {
      racing!.applySyntheticChange('ADD_CASH');
      return ok200(good({ amountCents: 9_999_900, amountSpan: '99999 euros' }));
    });
    racing = await makeSession({ transport, cred });
    const view = await racing.submitTranscript('groceries 99999 euros');
    expect(view.result?.decision).toBe('NO');
    expect((await racing.save()).saveStatus).toBe('SAVED');
  });

  it('currency check is repeated: an intent is never evaluated against a snapshot of another currency', async () => {
    let racing: PocketCapCheckoutSession | null = null;
    const state = new SyntheticSessionState();
    const { transport } = fakeTransport(() => {
      state.setHomeCurrency('USD');
      return ok200(good());
    });
    const controller = new PocketCapShellController({ adapter: new BrowserHarnessBridgeAdapter() });
    racing = new PocketCapCheckoutSession(controller, {
      sharedState: state,
      interpret: { client: createInterpretClient(transport, cred), credential: cred },
    });
    await startCheckoutShell(controller, racing);
    const view = await racing.submitTranscript(TRANSCRIPT);
    expect(view.result?.decision).toBe('CLARIFY');
    expect(view.result?.amountCents).toBeNull();
  });
});

describe('home currency USD: Arm B reads and labels amounts in the home currency (gate parameterised, not bypassed)', () => {
  const credUsd = (): ByokCredential => ({ provider: 'openai', key: KEYS.openai });
  const usdSession = async (reply: Record<string, unknown>) => {
    const state = new SyntheticSessionState();
    expect(state.setHomeCurrency('USD').ok).toBe(true);
    const { transport, calls } = fakeTransport(() => ok200(reply));
    const controller = new PocketCapShellController({ adapter: new BrowserHarnessBridgeAdapter() });
    const session = new PocketCapCheckoutSession(controller, {
      sharedState: state,
      interpret: { client: createInterpretClient(transport, credUsd), credential: credUsd },
    });
    await startCheckoutShell(controller, session);
    return { session, calls };
  };

  it('a dollar amount is validated and evaluated in USD by the unchanged engine', async () => {
    const { session, calls } = await usdSession(good({ amountSpan: '18.50 dollars' }));
    const view = await session.submitTranscript('groceries 18.50 dollars');
    expect(calls).toHaveLength(1);
    expect(view.interpretation?.mode).toBe('READ_BY_PROVIDER');
    expect(view.result).toMatchObject({ kind: 'CHECKOUT', amountCents: 1850, categoryId: 'groceries' });
  });

  it('a euro marker under a USD home is a CLARIFY even if the model commits an amount', async () => {
    const { session } = await usdSession(good());
    const view = await session.submitTranscript(TRANSCRIPT);
    expect(view.result?.decision).toBe('CLARIFY');
    expect(view.result?.amountCents).toBeNull();
  });
});
