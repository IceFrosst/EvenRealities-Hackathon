/**
 * The handoff controller of the Even Hub package build (src/app/handoff.ts; spec D3, D4, D6): ether.fi sign-in, Checkout
 * and the plan portal without ever leaving the page. Everything is faked: fetch, the clock, the timers, the random
 * bytes and the pending store. No network, no DOM.
 */
import { createHash, webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BridgeStore, BRIDGE_PENDING_KEY, type AsyncKeyValue } from '../src/app/bridgeStore.ts';
import {
  CHECKOUT_MAX_AGE_MS, CHECKOUT_POLL_MS, ETHERFI_POLL_MS, ETHERFI_TTL_MS, HANDOFF_COPY, HANDOFF_LOCAL_KEY, HANDOFF_PENDING_MAX_CHARS, HandoffController,
  PORTAL_MAX_AGE_MS, SUCCESS_CLOSE_MS, createHandoffStore, hashForHandoff, isEtherfiAuthorizeUrl, makeSha256, parsePending,
  type HandoffStore, type PendingHandoff,
} from '../src/app/handoff.ts';
import { PLAN_COPY, type StoredPlan } from '../src/app/plan.ts';
import { base64UrlOfBytes, sha256Base64Url } from '../src/app/sha256.ts';
import { MESSAGES } from '../src/sources/etherfi.ts';

const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const HANDOFF_ID = 'AbCdEfGhIjKlMnOpQrStUv';
const MATCH = 'K7QW3N';
const AUTHORIZE = 'https://mcp.ether.fi/oauth2/authorize?response_type=code&client_id=client-1&state=st4te';
const SESSION = 'cs_test_a1B2c3D4e5F6g7H8';
const SUB = 'sub_1AbCdEfGhIjKlMnO';
const CHECKOUT_URL = `https://checkout.stripe.com/c/pay/${SESSION}`;
const PORTAL_URL = 'https://billing.stripe.com/p/session/portal_1';
const TOKENS = { accessToken: 'access-token-abcdefgh', expiresIn: 3600, refreshToken: 'refresh-token-abcdefgh', scope: 'balances:read transactions:read', clientId: 'client-1' };
const PLAN: StoredPlan = { subscriptionId: SUB, status: 'trialing', trialEnd: '2026-12-15T08:00:00.000Z', currentPeriodEnd: '2026-12-15T08:00:00.000Z', cancelAtPeriodEnd: false };
const WIRE_PLAN = { subscriptionId: SUB, status: 'trialing', trialEndIso: PLAN.trialEnd, currentPeriodEndIso: PLAN.currentPeriodEnd, cancelAtPeriodEnd: false };

/** Written apart so that a URL with a user name in it does not read as an e-mail address to the repository audit. */
const AT = '@';
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r));
};
const nodeHash = (text: string): string => createHash('sha256').update(text, 'ascii').digest('base64url');

type Reply = () => Response | Promise<Response>;

interface Rig {
  readonly c: HandoffController;
  readonly clock: { now: number };
  readonly calls: Array<{ url: string; body: Record<string, unknown>; init: RequestInit }>;
  /** What happened, in order: store writes, view changes and hook calls. */
  readonly events: string[];
  readonly saved: { value: string | null };
  readonly hooks: { tokens: unknown[]; ended: Array<string | null>; plans: Array<[StoredPlan, string]>; checkoutEnded: Array<[string | null, string]>; portal: number };
  readonly reply: Record<string, Reply[]>;
  visible: boolean;
  tokensAnswer: string | null;
  /** When set, the plan hook waits for it (a save that takes a moment). */
  planGate: Promise<void> | null;
  advance(ms: number): Promise<void>;
  count(url: string): number;
  pendingTimers(): number[];
}

function rig(options: { store?: 'memory' | 'none' | 'refuses'; saved?: string | null; randomFails?: boolean } = {}): Rig {
  const clock = { now: T0 };
  const timers: Array<{ fn: () => void; at: number; ms: number; done: boolean }> = [];
  const events: string[] = [];
  const saved = { value: options.saved ?? null };
  const calls: Rig['calls'] = [];
  const hooks: Rig['hooks'] = { tokens: [], ended: [], plans: [], checkoutEnded: [], portal: 0 };
  const reply: Record<string, Reply[]> = {};
  const defaults: Record<string, Reply> = {
    '/v1/etherfi/handoff/start': () => json(200, { handoffId: HANDOFF_ID, authorizeUrl: AUTHORIZE, matchCode: MATCH, expiresAtIso: new Date(clock.now + ETHERFI_TTL_MS).toISOString() }),
    '/v1/etherfi/handoff/claim': () => json(202, { status: 'pending' }),
    '/v1/billing/checkout': () => json(200, { url: CHECKOUT_URL, sessionId: SESSION }),
    '/v1/billing/confirm': () => json(409, { error: 'session_incomplete' }),
    '/v1/billing/portal': () => json(200, { url: PORTAL_URL }),
  };
  const store: HandoffStore | null =
    options.store === 'none'
      ? null
      : {
          get: async () => saved.value,
          set: async (j) => {
            events.push('store.set');
            if (options.store === 'refuses') return false;
            saved.value = j;
            return true;
          },
          clear: async () => {
            events.push('store.clear');
            saved.value = null;
          },
        };
  let seed = 0;
  const r = {
    clock, calls, events, saved, hooks, reply, visible: true, tokensAnswer: null as string | null, planGate: null as Promise<void> | null,
  } as unknown as Rig;
  const c = new HandoffController({
    fetch: async (url, init) => {
      calls.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown>, init: init ?? {} });
      const next = reply[url]?.shift() ?? defaults[url];
      if (!next) return json(404, { error: 'not_found' });
      return next();
    },
    now: () => clock.now,
    setTimer: (fn, ms) => {
      const t = { fn, ms, at: clock.now + ms, done: false };
      timers.push(t);
      return t;
    },
    clearTimer: (h) => {
      (h as { done: boolean }).done = true;
    },
    randomBytes: (n) => {
      if (options.randomFails) throw new Error('no random source');
      seed += 1;
      return Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed * 31) & 0xff);
    },
    sha256: makeSha256(null),
    store,
    visible: () => r.visible,
    hooks: {
      etherfiTokens: async (tokens) => {
        events.push('hook.tokens');
        hooks.tokens.push(tokens);
        return r.tokensAnswer;
      },
      etherfiEnded: (message) => {
        events.push('hook.etherfiEnded');
        hooks.ended.push(message);
      },
      planConfirmed: async (plan, from) => {
        events.push('hook.plan');
        hooks.plans.push([plan, from]);
        if (r.planGate !== null) await r.planGate;
      },
      checkoutEnded: (message, from) => {
        hooks.checkoutEnded.push([message, from]);
      },
      portalReturned: async () => {
        events.push('hook.portal');
        hooks.portal += 1;
      },
    },
  });
  c.onChange(() => events.push(`view:${c.view()?.phase ?? 'none'}`));
  Object.assign(r, {
    c,
    advance: async (ms: number): Promise<void> => {
      const target = clock.now + ms;
      for (;;) {
        const due = timers.filter((t) => !t.done && t.at <= target).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        clock.now = Math.max(clock.now, due.at);
        due.done = true;
        due.fn();
        await flush();
      }
      clock.now = target;
      await flush();
    },
    count: (url: string): number => calls.filter((x) => x.url === url).length,
    pendingTimers: (): number[] => timers.filter((t) => !t.done).map((t) => t.ms),
  });
  return r;
}

const CLAIM = '/v1/etherfi/handoff/claim';
const CONFIRM = '/v1/billing/confirm';

describe('the agreed numbers', () => {
  it('5 s between claims, 15 s between confirms, 10 min for a sign-in, 24 h for a checkout, 30 min for a portal link, 4,000 characters', () => {
    expect(ETHERFI_POLL_MS).toBe(5_000);
    expect(CHECKOUT_POLL_MS).toBe(15_000);
    expect(ETHERFI_TTL_MS).toBe(600_000);
    expect(CHECKOUT_MAX_AGE_MS).toBe(86_400_000);
    expect(PORTAL_MAX_AGE_MS).toBe(1_800_000);
    expect(HANDOFF_PENDING_MAX_CHARS).toBe(4_000);
  });
});

describe('hashes: the PKCE challenge and the claim hash', () => {
  // RFC 7636, appendix B.
  const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

  it('the known vector comes out right without crypto.subtle (the JS SHA-256)', async () => {
    expect(await hashForHandoff(VERIFIER, makeSha256(null))).toBe(CHALLENGE);
    expect(await hashForHandoff(VERIFIER, makeSha256(undefined))).toBe(CHALLENGE);
    expect(sha256Base64Url(VERIFIER)).toBe(CHALLENGE);
  });

  it('and with crypto.subtle; a subtle that throws or answers nonsense falls back to the JS one', async () => {
    let used = 0;
    const subtle = {
      digest: (algorithm: string, data: BufferSource): Promise<ArrayBuffer> => {
        used += 1;
        return webcrypto.subtle.digest(algorithm, data);
      },
    };
    expect(await hashForHandoff(VERIFIER, makeSha256(subtle))).toBe(CHALLENGE);
    expect(used).toBe(1);
    expect(await hashForHandoff(VERIFIER, makeSha256({ digest: async () => { throw new Error('blocked'); } }))).toBe(CHALLENGE);
    expect(await hashForHandoff(VERIFIER, makeSha256({ digest: async () => new ArrayBuffer(4) }))).toBe(CHALLENGE);
  });

  it('base64url is unpadded and matches Node for every length; both hashes match Node for a 43-character secret', async () => {
    for (let n = 0; n <= 40; n += 1) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) & 0xff);
      expect(base64UrlOfBytes(bytes)).toBe(Buffer.from(bytes).toString('base64url'));
    }
    const secret = base64UrlOfBytes(Uint8Array.from({ length: 32 }, (_, i) => 255 - i));
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await hashForHandoff(secret, makeSha256(null))).toBe(nodeHash(secret));
    expect(await hashForHandoff(secret, makeSha256(webcrypto.subtle))).toBe(nodeHash(secret));
  });
});

describe('ether.fi sign-in handoff: start', () => {
  it('sends only the two hashes, saves the record BEFORE the panel state appears, and shows no secret', async () => {
    const r = rig();
    expect(await r.c.startEtherfi()).toEqual({ ok: true });
    expect(r.calls).toHaveLength(1);
    const { url, body, init } = r.calls[0]!;
    expect(url).toBe('/v1/etherfi/handoff/start');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('omit');
    expect(Object.keys(body).sort()).toEqual(['claimHash', 'codeChallenge']);
    expect(body.codeChallenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.claimHash).toMatch(/^[A-Za-z0-9_-]{43}$/);

    // The record: exactly the agreed fields, strict-parseable, within the bound of the Even app's storage.
    const record = JSON.parse(r.saved.value!) as Record<string, unknown>;
    expect(Object.keys(record).sort()).toEqual(['authorizeUrl', 'claimSecret', 'codeVerifier', 'expiresAtIso', 'handoffId', 'kind', 'matchCode', 'opened', 'v']);
    expect(record).toMatchObject({ v: 1, kind: 'etherfi', handoffId: HANDOFF_ID, matchCode: MATCH, authorizeUrl: AUTHORIZE, opened: false, expiresAtIso: new Date(T0 + ETHERFI_TTL_MS).toISOString() });
    expect(record.claimSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(record.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(record.claimSecret).not.toBe(record.codeVerifier);
    expect(r.saved.value!.length).toBeLessThanOrEqual(HANDOFF_PENDING_MAX_CHARS);
    expect(parsePending(r.saved.value)).toEqual(record);
    // The hashes sent are the SHA-256 of exactly the strings that will be sent in the claim.
    expect(body.codeChallenge).toBe(nodeHash(record.codeVerifier as string));
    expect(body.claimHash).toBe(nodeHash(record.claimSecret as string));

    // Saved first, shown second.
    expect(r.events.indexOf('store.set')).toBeGreaterThanOrEqual(0);
    expect(r.events.indexOf('store.set')).toBeLessThan(r.events.indexOf('view:waiting'));
    // The view holds the link, the code and the expiry, and neither secret.
    const view = r.c.view()!;
    expect(view).toEqual({ kind: 'etherfi', phase: 'waiting', url: AUTHORIZE, matchCode: MATCH, expiresAtMs: T0 + ETHERFI_TTL_MS, opened: false });
    expect(JSON.stringify(view)).not.toContain(record.claimSecret as string);
    expect(JSON.stringify(view)).not.toContain(record.codeVerifier as string);
  });

  it.each([
    [400, 'invalid_request'], [413, 'too_large'], [429, 'rate_limited'], [429, 'daily_cap_reached'], [502, 'upstream_error'], [503, 'unavailable'], [504, 'upstream_timeout'],
  ])('a refused start (%i %s) reports the status, saves nothing and shows nothing', async (status, error) => {
    const r = rig();
    r.reply['/v1/etherfi/handoff/start'] = [() => json(status, { error })];
    expect(await r.c.startEtherfi()).toEqual({ ok: false, status, code: error });
    expect(r.saved.value).toBeNull();
    expect(r.c.view()).toBeNull();
    expect(r.events).toEqual([]);
  });

  it('no answer is status 0; an answer that is not the agreed shape is not used', async () => {
    const a = rig();
    a.reply['/v1/etherfi/handoff/start'] = [() => { throw new TypeError('offline'); }];
    expect(await a.c.startEtherfi()).toMatchObject({ ok: false, status: 0 });
    for (const bad of [
      { handoffId: 'short', authorizeUrl: AUTHORIZE, matchCode: MATCH, expiresAtIso: new Date(T0 + 1000).toISOString() },
      { handoffId: HANDOFF_ID, authorizeUrl: 'https://mcp.ether.fi.evil.example/oauth2/authorize?x=1', matchCode: MATCH, expiresAtIso: new Date(T0 + 1000).toISOString() },
      { handoffId: HANDOFF_ID, authorizeUrl: 'https://evil.example/?https://mcp.ether.fi/oauth2/authorize?x', matchCode: MATCH, expiresAtIso: new Date(T0 + 1000).toISOString() },
      { handoffId: HANDOFF_ID, authorizeUrl: AUTHORIZE, matchCode: 'O0I1lo', expiresAtIso: new Date(T0 + 1000).toISOString() },
      'nope',
    ]) {
      const r = rig();
      r.reply['/v1/etherfi/handoff/start'] = [() => json(200, bad)];
      expect(await r.c.startEtherfi()).toMatchObject({ ok: false, code: 'bad_response' });
      expect(r.saved.value).toBeNull();
      expect(r.c.view()).toBeNull();
    }
  });

  it('without a random source no sign-in starts and no request is made (never a guessable secret)', async () => {
    const r = rig({ randomFails: true });
    expect(await r.c.startEtherfi()).toMatchObject({ ok: false, code: 'crypto_unavailable' });
    expect(r.calls).toEqual([]);
  });

  it('a clock that disagrees with the server by more than a minute falls back to 10 minutes from now', async () => {
    const r = rig();
    r.reply['/v1/etherfi/handoff/start'] = [() => json(200, { handoffId: HANDOFF_ID, authorizeUrl: AUTHORIZE, matchCode: MATCH, expiresAtIso: new Date(T0 - 3_600_000).toISOString() })];
    await r.c.startEtherfi();
    expect(r.c.view()).toMatchObject({ phase: 'waiting', expiresAtMs: T0 + ETHERFI_TTL_MS });
  });

  it('only the ether.fi authorize address is ever accepted as the sign-in link', () => {
    expect(isEtherfiAuthorizeUrl(AUTHORIZE)).toBe(true);
    for (const bad of ['https://mcp.ether.fi/oauth2/authorize', 'http://mcp.ether.fi/oauth2/authorize?x=1', 'https://mcp.ether.fi/other?x=1', `https://user${AT}mcp.ether.fi/oauth2/authorize?x=1`, `${AUTHORIZE}${'a'.repeat(2100)}`, 7, null]) {
      expect(isEtherfiAuthorizeUrl(bad), String(bad).slice(0, 60)).toBe(false);
    }
  });
});

describe('ether.fi sign-in handoff: asking the server', () => {
  it('asks every 5 seconds while the panel and the page are showing, never sooner, and sends the secret only in the body', async () => {
    const r = rig();
    await r.c.startEtherfi();
    const record = parsePending(r.saved.value) as Extract<PendingHandoff, { kind: 'etherfi' }>;
    await r.advance(ETHERFI_POLL_MS - 1);
    expect(r.count(CLAIM)).toBe(0);
    await r.advance(1);
    expect(r.count(CLAIM)).toBe(1);
    const claim = r.calls.find((x) => x.url === CLAIM)!;
    expect(claim.body).toEqual({ handoffId: HANDOFF_ID, claimSecret: record.claimSecret, codeVerifier: record.codeVerifier });
    expect(claim.url).not.toContain(record.claimSecret);
    await r.advance(ETHERFI_POLL_MS - 1);
    expect(r.count(CLAIM)).toBe(1);
    await r.advance(1);
    expect(r.count(CLAIM)).toBe(2);
    await r.advance(ETHERFI_POLL_MS * 3);
    expect(r.count(CLAIM)).toBe(5);
    // Still waiting: the record is still on the phone and the panel never said anything else.
    expect(parsePending(r.saved.value)).toEqual(record);
    expect(r.events.filter((e) => e.startsWith('view:'))).toEqual(['view:waiting']);
  });

  it('does not ask while the page is hidden; coming back asks at once and the timer runs again', async () => {
    const r = rig();
    await r.c.startEtherfi();
    r.visible = false;
    await r.advance(ETHERFI_POLL_MS * 4);
    expect(r.count(CLAIM)).toBe(0);
    r.visible = true;
    r.c.resume();
    await flush();
    expect(r.count(CLAIM)).toBe(1);
    await r.advance(ETHERFI_POLL_MS);
    expect(r.count(CLAIM)).toBe(2);
  });

  it('never runs two requests for the same handoff at once; events that arrive together ask once', async () => {
    const r = rig();
    await r.c.startEtherfi();
    let release: (v: Response) => void = () => undefined;
    r.reply[CLAIM] = [() => new Promise<Response>((resolve) => { release = resolve; })];
    r.c.checkNow();
    r.c.checkNow();
    r.c.resume();
    r.c.resume();
    await flush();
    expect(r.count(CLAIM)).toBe(1);
    expect(r.c.view()!.phase).toBe('checking'); // asked by the person
    await r.advance(ETHERFI_POLL_MS * 2); // the timer does not add a second request either
    expect(r.count(CLAIM)).toBe(1);
    release(json(202, { status: 'pending' }));
    await flush();
    expect(r.c.view()!.phase).toBe('waiting');
    // pageshow + visibilitychange + the Even app's foreground event right after an answer: no extra request.
    r.c.resume();
    r.c.resume();
    await flush();
    expect(r.count(CLAIM)).toBe(1);
    await r.advance(ETHERFI_POLL_MS);
    expect(r.count(CLAIM)).toBe(2);
  });

  it.each([
    ['202 pending', (): Response => json(202, { status: 'pending' })],
    ['429 rate_limited', (): Response => json(429, { error: 'rate_limited' })],
    ['503 unavailable', (): Response => json(503, { error: 'unavailable' })],
    ['a network error', (): Response => { throw new TypeError('offline'); }],
    ['an answer that is not JSON', (): Response => new Response('<html>', { status: 202 })],
  ])('%s means still waiting: the record stays and the next question is in 5 seconds', async (_name, reply) => {
    const r = rig();
    await r.c.startEtherfi();
    const before = r.saved.value;
    r.reply[CLAIM] = [reply];
    r.c.checkNow();
    await flush();
    expect(r.c.view()).toMatchObject({ kind: 'etherfi', phase: 'waiting' });
    expect(r.saved.value).toBe(before);
    expect(r.hooks.ended).toEqual([]);
    expect(r.hooks.tokens).toEqual([]);
    await r.advance(ETHERFI_POLL_MS);
    expect(r.count(CLAIM)).toBe(2);
  });

  it('200 hands the tokens over once, forgets the record first, says so and closes', async () => {
    const r = rig();
    await r.c.startEtherfi();
    r.reply[CLAIM] = [() => json(200, TOKENS)];
    await r.advance(ETHERFI_POLL_MS);
    expect(r.hooks.tokens).toEqual([TOKENS]);
    expect(r.saved.value).toBeNull();
    // Forgotten before the tokens are handed on; nothing about them is written to the store.
    expect(r.events.indexOf('store.clear')).toBeLessThan(r.events.indexOf('hook.tokens'));
    expect(r.events.filter((e) => e === 'store.set')).toHaveLength(1);
    expect(r.c.view()).toEqual({ kind: 'etherfi', phase: 'success', message: HANDOFF_COPY.etherfi.success });
    expect(JSON.stringify(r.c.view())).not.toContain(TOKENS.accessToken);
    expect(r.hooks.ended).toEqual([]);
    await r.advance(SUCCESS_CLOSE_MS);
    expect(r.c.view()).toBeNull();
    // Nothing is asked again.
    await r.advance(ETHERFI_POLL_MS * 4);
    expect(r.count(CLAIM)).toBe(1);
    expect(r.pendingTimers()).toEqual([]);
  });

  it('tokens the app could not use end with its sentence (the record is gone either way)', async () => {
    const r = rig();
    r.tokensAnswer = 'This ether.fi account reports balances in CHF.';
    await r.c.startEtherfi();
    r.reply[CLAIM] = [() => json(200, TOKENS)];
    await r.advance(ETHERFI_POLL_MS);
    expect(r.c.view()).toEqual({ kind: 'etherfi', phase: 'failed', message: 'This ether.fi account reports balances in CHF.' });
    expect(r.saved.value).toBeNull();
    r.c.dismiss();
    expect(r.c.view()).toBeNull();
  });

  it.each([
    [410, 'expired', HANDOFF_COPY.expired],
    [429, 'daily_cap_reached', HANDOFF_COPY.busyToday],
    [400, 'token_rejected', HANDOFF_COPY.tookTooLong],
    [400, 'invalid_request', MESSAGES.invalid],
    [403, 'forbidden', MESSAGES.invalid],
    [403, 'scope_not_allowed', MESSAGES.invalid],
    [502, 'upstream_error', MESSAGES.invalid],
    [504, 'upstream_timeout', MESSAGES.invalid],
  ])('%i %s ends the handoff: record cleared, one sentence, the ether.fi source is told', async (status, error, message) => {
    const r = rig();
    await r.c.startEtherfi();
    r.reply[CLAIM] = [() => json(status, { error })];
    await r.advance(ETHERFI_POLL_MS);
    expect(r.c.view()).toEqual({ kind: 'etherfi', phase: 'failed', message });
    expect(r.saved.value).toBeNull();
    expect(r.hooks.ended).toEqual([message]);
    expect(r.hooks.tokens).toEqual([]);
    await r.advance(ETHERFI_POLL_MS * 4);
    expect(r.count(CLAIM)).toBe(1);
    r.c.dismiss();
    expect(r.c.view()).toBeNull();
  });

  it('the exact sentences', () => {
    expect(HANDOFF_COPY.expired).toBe('That sign-in link expired. Start again.');
    expect(HANDOFF_COPY.busyToday).toBe('ether.fi sign-in is busy today. Try again tomorrow.');
    expect(HANDOFF_COPY.tookTooLong).toBe('That took too long. Start again.');
    expect(HANDOFF_COPY.failed).toBe(MESSAGES.invalid);
  });

  it('expires by the clock: the record is cleared, the sentence shown, and nothing more is asked', async () => {
    const r = rig();
    await r.c.startEtherfi();
    r.visible = false; // no polling: only the clock is at work
    await r.advance(ETHERFI_TTL_MS - 1);
    expect(r.c.view()).toMatchObject({ phase: 'waiting' });
    await r.advance(1);
    expect(r.c.view()).toEqual({ kind: 'etherfi', phase: 'failed', message: HANDOFF_COPY.expired });
    expect(r.saved.value).toBeNull();
    expect(r.hooks.ended).toEqual([HANDOFF_COPY.expired]);
    expect(r.count(CLAIM)).toBe(0);
  });

  it('a question asked after the time is up is not sent (a throttled timer cannot keep a dead link alive)', async () => {
    const r = rig();
    await r.c.startEtherfi();
    r.clock.now = T0 + ETHERFI_TTL_MS + 5; // the page was asleep: no timer has fired
    r.c.checkNow();
    await flush();
    expect(r.count(CLAIM)).toBe(0);
    expect(r.c.view()).toEqual({ kind: 'etherfi', phase: 'failed', message: HANDOFF_COPY.expired });
    expect(r.saved.value).toBeNull();
  });

  it('Cancel clears the record and closes; an answer that arrives afterwards is dropped, tokens included', async () => {
    const r = rig();
    await r.c.startEtherfi();
    let release: (v: Response) => void = () => undefined;
    r.reply[CLAIM] = [() => new Promise<Response>((resolve) => { release = resolve; })];
    r.c.checkNow();
    await flush();
    await r.c.cancel();
    expect(r.c.view()).toBeNull();
    expect(r.saved.value).toBeNull();
    expect(r.hooks.ended).toEqual([null]);
    release(json(200, TOKENS));
    await flush();
    expect(r.hooks.tokens).toEqual([]);
    expect(r.c.view()).toBeNull();
    await r.advance(ETHERFI_POLL_MS * 4);
    expect(r.count(CLAIM)).toBe(1);
    expect(r.pendingTimers()).toEqual([]);
  });

  it('the first tap on the link is remembered in the record', async () => {
    const r = rig();
    await r.c.startEtherfi();
    r.c.markOpened();
    r.c.markOpened();
    await flush();
    expect(r.c.view()).toMatchObject({ opened: true });
    expect(parsePending(r.saved.value)).toMatchObject({ opened: true });
    expect(r.events.filter((e) => e === 'store.set')).toHaveLength(2);
  });
});

describe('one pending handoff at a time', () => {
  it('starting a new one replaces the old: its record, its panel and its timers', async () => {
    const r = rig();
    await r.c.startEtherfi();
    expect(await r.c.startCheckout('settings')).toBe(true);
    expect(r.c.view()).toMatchObject({ kind: 'checkout', url: CHECKOUT_URL, matchCode: null, expiresAtMs: null });
    expect(parsePending(r.saved.value)).toMatchObject({ kind: 'checkout' });
    await r.advance(CHECKOUT_POLL_MS);
    expect(r.count(CLAIM)).toBe(0);
    expect(r.count(CONFIRM)).toBe(1);
    // The old sign-in's expiry timer is gone too: only the checkout's own timer is armed, and the old expiry never fires.
    expect(r.pendingTimers()).toEqual([CHECKOUT_POLL_MS]);
    r.visible = false;
    await r.advance(ETHERFI_TTL_MS);
    expect(r.c.view()).toMatchObject({ kind: 'checkout', phase: 'waiting' });
    expect(r.hooks.ended).toEqual([]);
  });

  it('a start that fails leaves the pending one as it was', async () => {
    const r = rig();
    await r.c.startEtherfi();
    const before = r.saved.value;
    r.reply['/v1/billing/checkout'] = [() => json(503, { error: 'unavailable' })];
    expect(await r.c.startCheckout('settings')).toBe(false);
    expect(r.c.view()).toMatchObject({ kind: 'etherfi', phase: 'waiting' });
    expect(r.saved.value).toBe(before);
  });
});

describe('opening the app again', () => {
  const etherfiRecord = (over: Record<string, unknown> = {}): string =>
    JSON.stringify({
      v: 1, kind: 'etherfi', handoffId: HANDOFF_ID, claimSecret: 'c'.repeat(43), codeVerifier: 'v'.repeat(43), matchCode: MATCH, authorizeUrl: AUTHORIZE,
      expiresAtIso: new Date(T0 + 4 * 60_000).toISOString(), opened: true, ...over,
    });
  const checkoutRecord = (over: Record<string, unknown> = {}): string =>
    JSON.stringify({ v: 1, kind: 'checkout', sessionId: SESSION, url: CHECKOUT_URL, startedAtIso: new Date(T0 - 60_000).toISOString(), opened: true, from: 'onboarding', ...over });
  const portalRecord = (over: Record<string, unknown> = {}): string =>
    JSON.stringify({ v: 1, kind: 'portal', url: PORTAL_URL, startedAtIso: new Date(T0 - 60_000).toISOString(), opened: true, ...over });

  it('a saved sign-in comes back in its waiting state without a request; resume() then asks once and the timer continues', async () => {
    const r = rig({ saved: etherfiRecord() });
    expect(await r.c.restore()).toBe('etherfi');
    expect(r.c.view()).toEqual({ kind: 'etherfi', phase: 'waiting', url: AUTHORIZE, matchCode: MATCH, expiresAtMs: T0 + 4 * 60_000, opened: true });
    expect(r.calls).toEqual([]);
    r.c.resume();
    await flush();
    expect(r.count(CLAIM)).toBe(1);
    expect(r.calls[0]!.body).toEqual({ handoffId: HANDOFF_ID, claimSecret: 'c'.repeat(43), codeVerifier: 'v'.repeat(43) });
    r.reply[CLAIM] = [() => json(200, TOKENS)];
    await r.advance(ETHERFI_POLL_MS);
    expect(r.hooks.tokens).toEqual([TOKENS]);
    expect(r.saved.value).toBeNull();
  });

  it('a restored sign-in still expires by the clock', async () => {
    const r = rig({ saved: etherfiRecord() });
    await r.c.restore();
    r.visible = false;
    await r.advance(4 * 60_000);
    expect(r.c.view()).toEqual({ kind: 'etherfi', phase: 'failed', message: HANDOFF_COPY.expired });
    expect(r.saved.value).toBeNull();
  });

  it('a sign-in whose time is over is cleared and said so, with no request', async () => {
    const r = rig({ saved: etherfiRecord({ expiresAtIso: new Date(T0 - 1).toISOString() }) });
    expect(await r.c.restore()).toBeNull();
    expect(r.saved.value).toBeNull();
    expect(r.c.view()).toEqual({ kind: 'etherfi', phase: 'failed', message: HANDOFF_COPY.expired });
    r.c.resume();
    await flush();
    expect(r.calls).toEqual([]);
  });

  it('a saved checkout comes back and its confirm can finish it; one older than 24 hours is dropped quietly', async () => {
    const r = rig({ saved: checkoutRecord() });
    expect(await r.c.restore()).toBe('checkout');
    r.reply[CONFIRM] = [() => json(200, WIRE_PLAN)];
    r.c.resume();
    await flush();
    expect(r.calls.map((x) => [x.url, x.body])).toEqual([[CONFIRM, { sessionId: SESSION }]]);
    expect(r.hooks.plans).toEqual([[PLAN, 'onboarding']]);
    expect(r.saved.value).toBeNull();

    const old = rig({ saved: checkoutRecord({ startedAtIso: new Date(T0 - CHECKOUT_MAX_AGE_MS - 1).toISOString() }) });
    expect(await old.c.restore()).toBeNull();
    expect(old.saved.value).toBeNull();
    expect(old.c.view()).toBeNull();
    expect(old.calls).toEqual([]);
  });

  it('a saved portal record comes back; one older than 30 minutes is dropped quietly', async () => {
    const r = rig({ saved: portalRecord() });
    expect(await r.c.restore()).toBe('portal');
    expect(r.c.view()).toMatchObject({ kind: 'portal', phase: 'waiting', url: PORTAL_URL });
    const old = rig({ saved: portalRecord({ startedAtIso: new Date(T0 - PORTAL_MAX_AGE_MS - 1).toISOString() }) });
    expect(await old.c.restore()).toBeNull();
    expect(old.saved.value).toBeNull();
    expect(old.c.view()).toBeNull();
  });

  it.each([
    ['not JSON', '{nope'],
    ['an unknown kind', JSON.stringify({ v: 1, kind: 'other', opened: false })],
    ['another version', etherfiRecord({ v: 2 })],
    ['an extra field', etherfiRecord({ accessToken: 'x' })],
    ['a missing field', JSON.stringify({ v: 1, kind: 'etherfi', handoffId: HANDOFF_ID, opened: false })],
    ['a secret of the wrong shape', etherfiRecord({ claimSecret: 'short' })],
    ['a link to another host', etherfiRecord({ authorizeUrl: 'https://evil.example/oauth2/authorize?x=1' })],
    ['a checkout link that is not Stripe', checkoutRecord({ url: 'https://checkout.stripe.com.evil.example/c/pay/x' })],
    ['a checkout from nowhere', checkoutRecord({ from: 'elsewhere' })],
    ['a session id of the wrong shape', checkoutRecord({ sessionId: 'cs_x' })],
    ['a portal link on the checkout host', portalRecord({ url: CHECKOUT_URL })],
    ['opened that is not a boolean', portalRecord({ opened: 'yes' })],
    ['a record that is too long', etherfiRecord({ authorizeUrl: `${AUTHORIZE}&x=${'a'.repeat(HANDOFF_PENDING_MAX_CHARS)}` })],
  ])('an unreadable record (%s) is cleared and nothing is shown', async (_name, raw) => {
    expect(parsePending(raw)).toBeNull();
    const r = rig({ saved: raw });
    expect(await r.c.restore()).toBeNull();
    expect(r.saved.value).toBeNull();
    expect(r.events).toContain('store.clear');
    expect(r.c.view()).toBeNull();
    expect(r.calls).toEqual([]);
  });

  it('nothing saved: nothing shown, nothing cleared, nothing asked', async () => {
    const r = rig();
    expect(await r.c.restore()).toBeNull();
    expect(r.events).toEqual([]);
    r.c.resume();
    r.c.checkNow();
    await flush();
    expect(r.calls).toEqual([]);
  });
});

describe('where the record is kept', () => {
  it('with no store at all the flow still works from memory until the page is closed', async () => {
    const r = rig({ store: 'none' });
    expect(await r.c.startEtherfi()).toEqual({ ok: true });
    expect(r.c.view()).toMatchObject({ kind: 'etherfi', phase: 'waiting' });
    r.reply[CLAIM] = [() => json(200, TOKENS)];
    await r.advance(ETHERFI_POLL_MS);
    expect(r.hooks.tokens).toEqual([TOKENS]);
    expect(r.c.view()).toMatchObject({ phase: 'success' });
    expect(await rig({ store: 'none' }).c.restore()).toBeNull();
  });

  it('a store that does not keep the record: memory only, and no stale record is left behind', async () => {
    const r = rig({ store: 'refuses', saved: 'older record' });
    expect(await r.c.startCheckout('settings')).toBe(true);
    expect(r.saved.value).toBeNull();
    expect(r.c.view()).toMatchObject({ kind: 'checkout', phase: 'waiting' });
    r.reply[CONFIRM] = [() => json(200, WIRE_PLAN)];
    await r.advance(CHECKOUT_POLL_MS);
    expect(r.hooks.plans).toHaveLength(1);
  });

  it("the Even app's storage is used when it is in use: one key, read back, cleared on Cancel", async () => {
    const data = new Map<string, string>();
    const kv: AsyncKeyValue = { get: async (k) => data.get(k) ?? '', set: async (k, v) => { data.set(k, v); return true; } };
    const local = { getItem: () => { throw new Error('must not be used'); }, setItem: () => { throw new Error('must not be used'); }, removeItem: () => { throw new Error('must not be used'); } };
    const store = createHandoffStore(new BridgeStore(kv), local)!;
    const record = JSON.stringify({ v: 1, kind: 'portal', url: PORTAL_URL, startedAtIso: new Date(T0).toISOString(), opened: false });
    expect(await store.set(record)).toBe(true);
    expect(data.get(BRIDGE_PENDING_KEY)).toBe(record);
    expect(await store.get()).toBe(record);
    await store.clear();
    expect(await store.get()).toBeNull();
  });

  it('otherwise a guarded Web Storage key; a blocked storage never throws; with neither there is no store', async () => {
    const data = new Map<string, string>();
    const local = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
    const store = createHandoffStore(null, local)!;
    expect(await store.set('{"a":1}')).toBe(true);
    expect([...data.keys()]).toEqual([HANDOFF_LOCAL_KEY]);
    expect(await store.get()).toBe('{"a":1}');
    await store.clear();
    expect(data.size).toBe(0);
    const blocked = createHandoffStore(null, { getItem: () => { throw new Error('SecurityError'); }, setItem: () => { throw new Error('QuotaExceededError'); }, removeItem: () => { throw new Error('SecurityError'); } })!;
    expect(await blocked.get()).toBeNull();
    expect(await blocked.set('{}')).toBe(false);
    await expect(blocked.clear()).resolves.toBeUndefined();
    expect(createHandoffStore(null, null)).toBeNull();
  });
});

describe('checkout handoff', () => {
  it("asks for a package session, saves the record, runs the caller's save, THEN shows the panel", async () => {
    const r = rig();
    const order: string[] = [];
    const started = await r.c.startCheckout('onboarding', async () => {
      order.push(`before: saved=${r.saved.value !== null} view=${r.c.view() === null ? 'none' : 'shown'}`);
      await flush();
    });
    expect(started).toBe(true);
    expect(order).toEqual(['before: saved=true view=none']);
    expect(r.calls.map((x) => [x.url, x.body])).toEqual([['/v1/billing/checkout', { client: 'ehpk' }]]);
    expect(JSON.parse(r.saved.value!)).toEqual({ v: 1, kind: 'checkout', sessionId: SESSION, url: CHECKOUT_URL, startedAtIso: new Date(T0).toISOString(), opened: false, from: 'onboarding' });
    expect(r.events.indexOf('store.set')).toBeLessThan(r.events.indexOf('view:waiting'));
    expect(r.c.view()).toEqual({ kind: 'checkout', phase: 'waiting', url: CHECKOUT_URL, matchCode: null, expiresAtMs: null, opened: false });
  });

  it('a start that fails or answers with something that is not Stripe shows nothing and saves nothing', async () => {
    for (const reply of [() => json(503, { error: 'unavailable' }), () => json(200, { url: 'https://evil.example/pay', sessionId: SESSION }), () => json(200, { url: CHECKOUT_URL, sessionId: 'nope' }), () => json(200, { url: CHECKOUT_URL })]) {
      const r = rig();
      r.reply['/v1/billing/checkout'] = [reply];
      let ran = false;
      expect(await r.c.startCheckout('settings', () => { ran = true; })).toBe(false);
      expect(ran).toBe(false);
      expect(r.saved.value).toBeNull();
      expect(r.c.view()).toBeNull();
    }
  });

  it('asks confirm every 15 seconds while showing, on resume and on Check now, one at a time', async () => {
    const r = rig();
    await r.c.startCheckout('settings');
    await r.advance(CHECKOUT_POLL_MS - 1);
    expect(r.count(CONFIRM)).toBe(0);
    await r.advance(1);
    expect(r.count(CONFIRM)).toBe(1);
    await r.advance(CHECKOUT_POLL_MS);
    expect(r.count(CONFIRM)).toBe(2);
    r.visible = false;
    await r.advance(CHECKOUT_POLL_MS * 3);
    expect(r.count(CONFIRM)).toBe(2);
    r.visible = true;
    r.c.resume();
    await flush();
    expect(r.count(CONFIRM)).toBe(3);
    r.clock.now += 2000;
    r.c.checkNow();
    r.c.checkNow();
    await flush();
    expect(r.count(CONFIRM)).toBe(4);
  });

  it.each([
    ['409 session_incomplete', (): Response => json(409, { error: 'session_incomplete' })],
    ['429 rate_limited', (): Response => json(429, { error: 'rate_limited' })],
    ['500', (): Response => json(500, { error: 'internal' })],
    ['a network error', (): Response => { throw new TypeError('offline'); }],
    ['a 200 that is not a plan', (): Response => json(200, { nope: true })],
  ])('%s means still waiting', async (_name, reply) => {
    const r = rig();
    await r.c.startCheckout('settings');
    const before = r.saved.value;
    r.reply[CONFIRM] = [reply];
    await r.advance(CHECKOUT_POLL_MS);
    expect(r.c.view()).toMatchObject({ kind: 'checkout', phase: 'waiting' });
    expect(r.saved.value).toBe(before);
    expect(r.hooks.checkoutEnded).toEqual([]);
    await r.advance(CHECKOUT_POLL_MS);
    expect(r.count(CONFIRM)).toBe(2);
  });

  it('200 gives the plan to the app with where it was started, forgets the record, says so and closes', async () => {
    const r = rig();
    await r.c.startCheckout('onboarding');
    r.reply[CONFIRM] = [() => json(200, WIRE_PLAN)];
    await r.advance(CHECKOUT_POLL_MS);
    expect(r.hooks.plans).toEqual([[PLAN, 'onboarding']]);
    expect(r.saved.value).toBeNull();
    expect(r.events.indexOf('store.clear')).toBeLessThan(r.events.indexOf('hook.plan'));
    expect(r.c.view()).toEqual({ kind: 'checkout', phase: 'success', message: HANDOFF_COPY.checkout.success });
    await r.advance(SUCCESS_CLOSE_MS);
    expect(r.c.view()).toBeNull();
    expect(r.hooks.checkoutEnded).toEqual([]);
  });

  it.each([
    [409, 'session_expired', PLAN_COPY.confirmExpired],
    [409, 'subscription_inactive', PLAN_COPY.confirmedNotActive],
    [404, 'not_found', PLAN_COPY.confirmExpired],
    [400, 'invalid_request', PLAN_COPY.confirmExpired],
  ])('%i %s ends it with the existing sentence, the record cleared and the origin passed on', async (status, error, message) => {
    const r = rig();
    await r.c.startCheckout('onboarding');
    r.reply[CONFIRM] = [() => json(status, { error })];
    await r.advance(CHECKOUT_POLL_MS);
    expect(r.c.view()).toEqual({ kind: 'checkout', phase: 'failed', message });
    expect(r.saved.value).toBeNull();
    expect(r.hooks.checkoutEnded).toEqual([[message, 'onboarding']]);
    expect(r.hooks.plans).toEqual([]);
    await r.advance(CHECKOUT_POLL_MS * 3);
    expect(r.count(CONFIRM)).toBe(1);
  });

  it('a checkout that has been pending for more than 24 hours is not asked about any more', async () => {
    const r = rig();
    await r.c.startCheckout('settings');
    r.visible = false;
    await r.advance(CHECKOUT_MAX_AGE_MS + 1);
    r.visible = true;
    r.c.resume();
    await flush();
    expect(r.count(CONFIRM)).toBe(0);
    expect(r.c.view()).toEqual({ kind: 'checkout', phase: 'failed', message: PLAN_COPY.confirmExpired });
    expect(r.saved.value).toBeNull();
  });

  it('Cancel clears the record, closes and passes on where it was started', async () => {
    const r = rig();
    await r.c.startCheckout('settings');
    await r.c.cancel();
    expect(r.c.view()).toBeNull();
    expect(r.saved.value).toBeNull();
    expect(r.hooks.checkoutEnded).toEqual([[null, 'settings']]);
    await r.advance(CHECKOUT_POLL_MS * 3);
    expect(r.count(CONFIRM)).toBe(0);
  });

  it('while a confirmed plan is being saved, Cancel does nothing (the plan exists)', async () => {
    const r = rig();
    await r.c.startCheckout('settings');
    r.reply[CONFIRM] = [() => json(200, WIRE_PLAN)];
    let saved: () => void = () => undefined;
    r.planGate = new Promise<void>((resolve) => { saved = resolve; });
    r.c.checkNow();
    await flush();
    expect(r.c.view()).toMatchObject({ kind: 'checkout', phase: 'finishing' });
    await r.c.cancel();
    r.c.markOpened(); // nor is anything written back to the store
    await flush();
    expect(r.c.view()).toMatchObject({ phase: 'finishing' });
    expect(r.hooks.checkoutEnded).toEqual([]);
    expect(r.saved.value).toBeNull();
    saved();
    await flush();
    expect(r.hooks.plans).toHaveLength(1);
    expect(r.c.view()).toMatchObject({ phase: 'success' });
    expect(r.saved.value).toBeNull();
  });
});

describe('portal handoff', () => {
  it('asks for a package portal link, saves the record, shows the panel and never polls', async () => {
    const r = rig();
    expect(await r.c.startPortal(SUB)).toBe(true);
    expect(r.calls.map((x) => [x.url, x.body])).toEqual([['/v1/billing/portal', { subscriptionId: SUB, client: 'ehpk' }]]);
    expect(JSON.parse(r.saved.value!)).toEqual({ v: 1, kind: 'portal', url: PORTAL_URL, startedAtIso: new Date(T0).toISOString(), opened: false });
    expect(r.events.indexOf('store.set')).toBeLessThan(r.events.indexOf('view:waiting'));
    expect(r.c.view()).toEqual({ kind: 'portal', phase: 'waiting', url: PORTAL_URL, matchCode: null, expiresAtMs: null, opened: false });
    expect(r.pendingTimers()).toEqual([]);
    await r.advance(10 * 60_000);
    expect(r.calls).toHaveLength(1);
    expect(r.hooks.portal).toBe(0);
  });

  it('Done reads the plan status again and the panel closes itself', async () => {
    const r = rig();
    await r.c.startPortal(SUB);
    r.c.done();
    await flush();
    expect(r.hooks.portal).toBe(1);
    expect(r.c.view()).toBeNull();
    expect(r.saved.value).toBeNull();
    expect(r.calls).toHaveLength(1); // the controller itself asks nothing: the hook reads the status
  });

  it('so does coming back to the app while it is open', async () => {
    const r = rig();
    await r.c.startPortal(SUB);
    r.c.resume();
    r.c.resume();
    await flush();
    expect(r.hooks.portal).toBe(1);
    expect(r.c.view()).toBeNull();
  });

  it('Cancel clears the record and closes without reading anything', async () => {
    const r = rig();
    await r.c.startPortal(SUB);
    await r.c.cancel();
    expect(r.c.view()).toBeNull();
    expect(r.saved.value).toBeNull();
    expect(r.hooks.portal).toBe(0);
  });

  it('a start that fails, a link that is not the Stripe portal, or a malformed subscription id shows nothing', async () => {
    const a = rig();
    a.reply['/v1/billing/portal'] = [() => json(404, { error: 'not_found' })];
    expect(await a.c.startPortal(SUB)).toBe(false);
    const b = rig();
    b.reply['/v1/billing/portal'] = [() => json(200, { url: CHECKOUT_URL })];
    expect(await b.c.startPortal(SUB)).toBe(false);
    const c = rig();
    expect(await c.c.startPortal('not-a-subscription')).toBe(false);
    expect(c.calls).toEqual([]);
    for (const r of [a, b, c]) {
      expect(r.saved.value).toBeNull();
      expect(r.c.view()).toBeNull();
    }
  });
});
