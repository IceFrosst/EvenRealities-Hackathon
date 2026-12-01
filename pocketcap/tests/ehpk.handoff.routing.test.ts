/**
 * Routing by build (spec Principle, D3, D4): in the Even Hub package the three things that leave the app (ether.fi
 * Connect, Start free trial, Manage card) are handoffs and the injected `navigate` is never called; on the website they
 * redirect exactly as before. Also: a handoff-made ether.fi connection refreshes with `<server>/etherfi/return`, the
 * finished handoffs take the same success paths as the website's returns, and the words that say where things are saved
 * follow the storage in use. The wiring in src/main.ts needs a DOM, so it is checked by reading the source, like the
 * other main.ts wiring tests in this folder.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BYOK_COPY, BYOK_PROVIDER_IDS } from '../src/app/byok.ts';
import { AppPersistence, parseConnection } from '../src/app/persistence.ts';
import { BillingError, PLAN_COPY, PlanController, parseBillingPlan, type BillingClient, type PlanHandoff, type StoredPlan } from '../src/app/plan.ts';
import { ETHERFI_HANDOFF_REDIRECT_URI, PACKAGED, makeHandoffRedirectUri } from '../src/app/runtime.ts';
import { EVEN_APP_KEY_SAVED, storedCopy } from '../src/app/storageCopy.ts';
import { EXCHANGE_COPY } from '../src/onboarding/exchangeCopy.ts';
import { ENCRYPTED_LINE, EVEN_APP_SAVED_LINE, NOT_SAVED_LINE, aboutLines, statusLines, type DataSourceView } from '../src/phone/messages.ts';
import { SyntheticSessionState } from '../src/shell/index.ts';
import { MESSAGES, createEtherfiConnector, redirectUriFor, type EtherfiHandoffEnv, type StoredConnection } from '../src/sources/etherfi.ts';
import { EtherfiSource } from '../src/sources/moneySource.ts';
import { stripComments } from './helpers/source.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (p: string): string => fs.readFileSync(path.join(ROOT, p), 'utf8');
const code = (p: string): string => stripComments(read(p));

const ORIGIN = 'https://app.example';
const SERVER = 'https://two-cents-backend.two-cents-backend.workers.dev';
const HANDOFF_URI = `${SERVER}/etherfi/return`;
const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const SUB = 'sub_1AbCdEfGhIjKlMnO';
const SESSION = 'cs_test_a1B2c3D4e5F6g7H8';
const ACCESS = (n: number): string => `access-token-number-${n}-abcdefgh`;
const REFRESH = (n: number): string => `refresh-token-number-${n}-abcdefgh`;
const SCOPE = 'balances:read transactions:read';
const TOKENS = { accessToken: ACCESS(0), expiresIn: 3600, refreshToken: REFRESH(0), scope: SCOPE, clientId: 'client-handoff' };
const BALANCE = { hasVault: true, currency: 'EUR', totalBalance: '1234.56', availableBalance: '1234.56', creditLimit: '0', borrowed: '0', tradingPositionsIncluded: false, fetchedAt: '2026-12-01T09:59:00Z' };
const trial: StoredPlan = { subscriptionId: SUB, status: 'trialing', trialEnd: '2026-12-15T08:00:00.000Z', currentPeriodEnd: '2026-12-15T08:00:00.000Z', cancelAtPeriodEnd: false };
/** Written apart so that a URL with a user name in it does not read as an e-mail address to the repository audit. */
const AT = '@';
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const tick = async (): Promise<void> => {
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r));
};

// ------------------------------------------------------------------------------------------ ether.fi

interface EtherfiRig {
  readonly connector: ReturnType<typeof createEtherfiConnector>;
  readonly calls: Array<{ url: string; body: Record<string, unknown> | null }>;
  readonly navigated: string[];
  readonly sunk: Array<StoredConnection | null>;
  readonly stored: string[];
  readonly begun: { count: number };
  readonly clock: { now: number };
  balance: () => Response;
}

function etherfiRig(options: { packaged: boolean; connection?: StoredConnection | null; begin?: EtherfiHandoffEnv['begin'] }): EtherfiRig {
  const clock = { now: T0 };
  const r = { calls: [], navigated: [], sunk: [], stored: [], begun: { count: 0 }, clock, balance: () => json(200, BALANCE) } as unknown as EtherfiRig;
  let n = 0;
  const handoff: EtherfiHandoffEnv = {
    begin:
      options.begin ??
      (async () => {
        r.begun.count += 1;
        return { ok: true };
      }),
    redirectUri: HANDOFF_URI,
  };
  (r as { connector: EtherfiRig['connector'] }).connector = createEtherfiConnector({
    origin: ORIGIN,
    storage: { getItem: () => null, setItem: (_k, v) => void r.stored.push(v), removeItem: () => undefined },
    now: () => clock.now,
    navigate: (url) => void r.navigated.push(url),
    connection: options.connection ?? null,
    onConnection: (c) => void r.sunk.push(c),
    fetch: async (url, init) => {
      r.calls.push({ url, body: typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null });
      if (url === '/health') return json(200, { ok: true });
      if (url === '/v1/etherfi/register') return json(200, { clientId: 'client-hosted' });
      if (url === '/v1/etherfi/refresh') {
        n += 1;
        return json(200, { accessToken: ACCESS(n), expiresIn: 3600, refreshToken: REFRESH(n), scope: SCOPE });
      }
      if (url === '/v1/etherfi/balance') return r.balance();
      if (url === '/v1/etherfi/transactions') return json(200, { transactions: [], nextPage: null, incomplete: false, fetchedAt: '2026-12-01T10:00:00Z' });
      return json(404, {});
    },
    ...(options.packaged ? { handoff } : {}),
  });
  return r;
}

describe('ether.fi Connect: one branch at the entry point', () => {
  it('package build: Connect starts a handoff; nothing is registered, nothing is put in session storage, navigate is never called', async () => {
    const r = etherfiRig({ packaged: true });
    expect(await r.connector.begin()).toEqual({ ok: true, value: 'handoff' });
    expect(r.begun.count).toBe(1);
    expect(r.navigated).toEqual([]);
    expect(r.stored).toEqual([]);
    expect(r.calls).toEqual([]);
  });

  it('package build: a start that failed is said with the existing sentences, still without navigating', async () => {
    const cases: Array<[number, string | null, string]> = [
      [429, 'rate_limited', MESSAGES.busy],
      [429, 'daily_cap_reached', MESSAGES.busy],
      [503, 'unavailable', MESSAGES.unavailable],
      [502, 'upstream_error', MESSAGES.upstream],
      [504, 'upstream_timeout', MESSAGES.timeout],
      [0, null, MESSAGES.network],
      [-1, 'crypto_unavailable', MESSAGES.invalid],
      [400, 'invalid_request', MESSAGES.invalid],
    ];
    for (const [status, errorCode, message] of cases) {
      const r = etherfiRig({ packaged: true, begin: async () => ({ ok: false, status, code: errorCode }) });
      const out = await r.connector.begin();
      expect(out.ok === false && out.failure.message, `${status} ${errorCode}`).toBe(message);
      expect(r.navigated).toEqual([]);
      expect(r.calls).toEqual([]);
    }
  });

  it('website build: Connect registers and redirects exactly as before, and has no handoff to complete', async () => {
    const r = etherfiRig({ packaged: false });
    expect(await r.connector.begin()).toEqual({ ok: true, value: 'redirect' });
    expect(r.calls.map((c) => [c.url, c.body])).toEqual([['/v1/etherfi/register', { redirectUri: redirectUriFor(ORIGIN) }]]);
    expect(r.navigated).toHaveLength(1);
    expect(r.navigated[0]).toMatch(/^https:\/\/mcp\.ether\.fi\/oauth2\/authorize\?/);
    expect(new URL(r.navigated[0]!).searchParams.get('redirect_uri')).toBe(`${ORIGIN}/?etherfi=callback`);
    expect(r.stored).toHaveLength(1);
    expect(r.begun.count).toBe(0);
    const out = await r.connector.completeHandoff!(TOKENS);
    expect(out.ok === false && out.failure.kind).toBe('invalid');
    expect(r.sunk).toEqual([]);
    expect(r.connector.hasToken()).toBe(false);
  });

  it('the branch is the first statement of begin(), and the source says so', () => {
    const src = code('src/sources/etherfi.ts');
    const begin = src.slice(src.indexOf('async begin() {'), src.indexOf('async completeCallback(params) {'));
    expect(begin).toMatch(/^async begin\(\) \{\s*if \(env\.handoff\) \{[\s\S]*?return started\.ok \?[\s\S]*?\}\s*const reg = await post\('\/v1\/etherfi\/register'/);
    expect(begin.match(/env\.navigate\(/g)).toHaveLength(1);
    expect(begin.indexOf('if (env.handoff)')).toBeLessThan(begin.indexOf('env.navigate('));
    // navigate has no other caller in the connector.
    expect(src.match(/env\.navigate\(/g)).toHaveLength(1);
  });
});

describe('a connection made through the handoff', () => {
  it('takes the same path as the token answer of the redirect flow, and remembers the handoff redirect URI', async () => {
    const r = etherfiRig({ packaged: true });
    expect(await r.connector.completeHandoff!(TOKENS)).toEqual({ ok: true, value: true });
    expect(r.connector.hasToken()).toBe(true);
    expect(r.connector.hasStoredConnection()).toBe(true);
    expect(r.sunk).toEqual([{ clientId: 'client-handoff', refreshToken: REFRESH(0), scope: SCOPE, connectedAt: new Date(T0).toISOString(), redirectUri: HANDOFF_URI }]);
    // The access token is never handed to the sink.
    expect(JSON.stringify(r.sunk)).not.toContain(ACCESS(0));
    // No register, no token exchange: the server already exchanged the code when the handoff was claimed.
    expect(r.calls).toEqual([]);
    expect(r.navigated).toEqual([]);
  });

  it('refreshes with <server>/etherfi/return, and keeps it when ether.fi rotates the refresh token', async () => {
    const r = etherfiRig({ packaged: true });
    await r.connector.completeHandoff!(TOKENS);
    r.clock.now += 3600_000; // the access token is over: the next read refreshes first
    expect((await r.connector.readBalance()).ok).toBe(true);
    const refresh = r.calls.find((c) => c.url === '/v1/etherfi/refresh')!;
    expect(refresh.body).toEqual({ clientId: 'client-handoff', refreshToken: REFRESH(0), redirectUri: HANDOFF_URI });
    expect(r.sunk.at(-1)).toEqual({ clientId: 'client-handoff', refreshToken: REFRESH(1), scope: SCOPE, connectedAt: new Date(T0).toISOString(), redirectUri: HANDOFF_URI });
    r.clock.now += 3600_000;
    await r.connector.readBalance();
    expect(r.calls.filter((c) => c.url === '/v1/etherfi/refresh').at(-1)!.body).toEqual({ clientId: 'client-handoff', refreshToken: REFRESH(1), redirectUri: HANDOFF_URI });
  });

  it('a kept handoff connection resumes at the next launch with the remembered URI (whatever the page origin is)', async () => {
    const kept: StoredConnection = { clientId: 'client-handoff', refreshToken: REFRESH(7), scope: SCOPE, connectedAt: '2026-11-30T00:00:00.000Z', redirectUri: HANDOFF_URI };
    const r = etherfiRig({ packaged: true, connection: kept });
    expect((await r.connector.resume()).ok).toBe(true);
    expect(r.calls[0]).toEqual({ url: '/v1/etherfi/refresh', body: { clientId: 'client-handoff', refreshToken: REFRESH(7), redirectUri: HANDOFF_URI } });
    expect(r.sunk.at(-1)).toMatchObject({ refreshToken: REFRESH(1), redirectUri: HANDOFF_URI, connectedAt: '2026-11-30T00:00:00.000Z' });
  });

  it('a website connection refreshes with the page redirect URI exactly as before and never gains the field', async () => {
    const kept: StoredConnection = { clientId: 'client-hosted', refreshToken: REFRESH(3), scope: SCOPE, connectedAt: '2026-11-30T00:00:00.000Z' };
    const r = etherfiRig({ packaged: false, connection: kept });
    expect((await r.connector.resume()).ok).toBe(true);
    expect(r.calls[0]).toEqual({ url: '/v1/etherfi/refresh', body: { clientId: 'client-hosted', refreshToken: REFRESH(3), redirectUri: `${ORIGIN}/?etherfi=callback` } });
    expect(r.sunk.at(-1)).toEqual({ clientId: 'client-hosted', refreshToken: REFRESH(1), scope: SCOPE, connectedAt: '2026-11-30T00:00:00.000Z' });
    expect(Object.keys(r.sunk.at(-1)!)).not.toContain('redirectUri');
  });

  it('an answer without a usable client id or token is refused and nothing is kept', async () => {
    for (const bad of [{ ...TOKENS, clientId: undefined }, { ...TOKENS, clientId: 'has spaces' }, { ...TOKENS, accessToken: 'x' }, { ...TOKENS, expiresIn: 0 }, null, 'tokens']) {
      const r = etherfiRig({ packaged: true });
      const out = await r.connector.completeHandoff!(bad);
      expect(out.ok === false && out.failure.message).toBe(MESSAGES.invalid);
      expect(r.connector.hasToken()).toBe(false);
      expect(r.sunk.filter((c) => c !== null)).toEqual([]);
    }
  });

  it('the redirect URI is the server origin plus /etherfi/return; it is empty-based outside the package build', () => {
    expect(makeHandoffRedirectUri(SERVER)).toBe(HANDOFF_URI);
    expect(makeHandoffRedirectUri(`${SERVER}/`)).toBe(HANDOFF_URI);
    expect(PACKAGED).toBe(false);
    expect(ETHERFI_HANDOFF_REDIRECT_URI).toBe('/etherfi/return');
    expect(code('src/app/handoffSetup.ts')).toContain('redirectUri: ETHERFI_HANDOFF_REDIRECT_URI');
  });

  it('the saved document keeps the field through a relaunch, and only when it is a plain https address', async () => {
    const base = { clientId: 'client-handoff', refreshToken: REFRESH(0), scope: SCOPE, connectedAt: '2026-12-01T10:00:00.000Z' };
    expect(parseConnection(base)).toEqual(base);
    expect(parseConnection({ ...base, redirectUri: HANDOFF_URI })).toEqual({ ...base, redirectUri: HANDOFF_URI });
    for (const bad of ['http://two-cents-backend.two-cents-backend.workers.dev/etherfi/return', `${SERVER}/etherfi/return?x=1`, `${SERVER}/etherfi/return#x`, `${SERVER}/`, SERVER, `https://user${AT}evil.example/etherfi/return`, 'javascript:alert(1)', 7, null, '']) {
      expect(parseConnection({ ...base, redirectUri: bad }), String(bad)).toBeNull();
    }
    let saved: string | null = null;
    const store = {
      open: async () => ({ status: 'ready' as const, plaintext: saved }),
      write: async (plaintext: string) => {
        saved = plaintext;
        return true;
      },
      erase: async () => {
        saved = null;
      },
    };
    const first = new AppPersistence(store, () => ({ v: 1, onboarding: null, setup: null, cash: [], saved: [] }));
    await first.load();
    await first.setConnection({ ...base, redirectUri: HANDOFF_URI });
    const second = new AppPersistence(store, () => ({ v: 1, onboarding: null, setup: null, cash: [], saved: [] }));
    expect((await second.load()).connection).toEqual({ ...base, redirectUri: HANDOFF_URI });
  });
});

describe('the ether.fi source and a handoff', () => {
  function sourceRig(packaged = true) {
    const r = etherfiRig({ packaged });
    const state = new SyntheticSessionState({ realNow: () => r.clock.now });
    const source = new EtherfiSource(r.connector, state, { now: () => r.clock.now, setTimer: () => 0, clearTimer: () => undefined });
    return { r, state, source };
  }

  it('Connect waits (the page stays), the claimed tokens connect it and read the balance: the same end state as the return from ether.fi', async () => {
    const { r, source, state } = sourceRig();
    await source.start();
    source.connect();
    await tick();
    expect(source.status().phase).toBe('connecting');
    expect(r.begun.count).toBe(1);
    expect(r.navigated).toEqual([]);
    expect(await source.handleHandoff(TOKENS)).toBeNull();
    expect(source.status()).toMatchObject({ phase: 'connected', message: null, sourceCurrency: 'EUR', canRefresh: true });
    expect(state.liveBank()).toMatchObject({ ownCents: 123456, sample: false });
    expect(r.calls.map((c) => c.url)).toEqual(['/health', '/v1/etherfi/balance', '/v1/etherfi/transactions']);
    expect(source.canResume()).toBe(true);
    expect(r.navigated).toEqual([]);
  });

  it('Cancel on the panel puts Connect back with no message; a failed handoff says its sentence', async () => {
    const a = sourceRig();
    await a.source.start();
    a.source.connect();
    await tick();
    a.source.endHandoff(null);
    expect(a.source.status()).toMatchObject({ phase: 'available', message: null });
    a.source.connect();
    await tick();
    expect(a.r.begun.count).toBe(2);
    a.source.endHandoff('That sign-in link expired. Start again.');
    expect(a.source.status()).toMatchObject({ phase: 'available', message: 'That sign-in link expired. Start again.' });
    // Not waiting for a sign-in: an ended handoff changes nothing (a record restored at start whose time is over).
    const b = sourceRig();
    await b.source.start();
    b.source.endHandoff('That sign-in link expired. Start again.');
    expect(b.source.status()).toMatchObject({ phase: 'available', message: null });
  });

  it('tokens the app cannot use, or a balance it cannot read, end with a sentence and no connection', async () => {
    const a = sourceRig();
    await a.source.start();
    expect(await a.source.handleHandoff({ ...TOKENS, clientId: '' })).toBe(MESSAGES.invalid);
    expect(a.source.status().phase).toBe('available');
    const b = sourceRig();
    await b.source.start();
    b.r.balance = () => json(200, { ...BALANCE, currency: 'CHF' });
    const said = await b.source.handleHandoff(TOKENS);
    expect(said).toMatch(/reports balances in CHF/);
    expect(b.source.status()).toMatchObject({ phase: 'available', message: said });
    expect(b.source.canResume()).toBe(false);
    // A connector without a handoff (the website's, the sample one) refuses politely.
    const c = sourceRig(false);
    await c.source.start();
    expect(await c.source.handleHandoff(TOKENS)).toBe(MESSAGES.invalid);
  });
});

// ------------------------------------------------------------------------------------------ the plan

function planRig(options: { packaged: boolean; stored?: StoredPlan | null; handoff?: Partial<PlanHandoff> }) {
  const navigated: string[] = [];
  const persisted: Array<StoredPlan | null> = [];
  const clientCalls: string[] = [];
  const handoffCalls: Array<[string, ...unknown[]]> = [];
  const client: BillingClient = {
    checkout: async () => {
      clientCalls.push('checkout');
      return 'https://checkout.stripe.com/c/pay/x';
    },
    confirm: async () => {
      clientCalls.push('confirm');
      return trial;
    },
    status: async () => {
      clientCalls.push('status');
      return trial;
    },
    cancel: async () => ({ ...trial, cancelAtPeriodEnd: true }),
    portal: async () => {
      clientCalls.push('portal');
      return 'https://billing.stripe.com/p/session/x';
    },
  };
  const handoff: PlanHandoff = {
    checkout: async (from, beforeShow) => {
      handoffCalls.push(['checkout', from]);
      await beforeShow?.();
      return true;
    },
    portal: async (subscriptionId) => {
      handoffCalls.push(['portal', subscriptionId]);
      return true;
    },
    ...options.handoff,
  };
  const c = new PlanController(
    {
      client,
      persist: async (p) => {
        persisted.push(p);
        return true;
      },
      navigate: (u) => void navigated.push(u),
      returnUrl: () => {
        clientCalls.push('returnUrl');
        return 'https://app.test/';
      },
      now: () => T0,
      ...(options.packaged ? { handoff } : {}),
    },
    options.stored ?? null,
  );
  return { c, navigated, persisted, clientCalls, handoffCalls };
}

describe('Start free trial and Manage card: one branch at each entry point', () => {
  it('package build: Start free trial is a handoff with its origin; navigate, returnUrl and the redirect checkout are never used', async () => {
    const r = planRig({ packaged: true });
    const order: string[] = [];
    const busy: Array<string | null> = [];
    r.c.onChange(() => busy.push(r.c.view().busy));
    expect(await r.c.startCheckout(async () => void order.push('saved'), 'onboarding')).toBe(true);
    expect(r.handoffCalls).toEqual([['checkout', 'onboarding']]);
    expect(order).toEqual(['saved']);
    expect(r.navigated).toEqual([]);
    expect(r.clientCalls).toEqual([]);
    expect(busy).toEqual(['checkout', null]);
    expect(r.c.view()).toMatchObject({ busy: null, notice: null });
    // From Settings the origin defaults to settings.
    await r.c.startCheckout();
    expect(r.handoffCalls.at(-1)).toEqual(['checkout', 'settings']);
    expect(r.navigated).toEqual([]);
  });

  it('package build: a checkout that could not start says the existing sentence and still does not navigate', async () => {
    for (const checkout of [async () => false, async () => { throw new Error('boom'); }] as Array<PlanHandoff['checkout']>) {
      const r = planRig({ packaged: true, handoff: { checkout } });
      expect(await r.c.startCheckout(undefined, 'settings')).toBe(false);
      expect(r.c.view()).toMatchObject({ busy: null, notice: { kind: 'error', text: PLAN_COPY.checkoutFailed } });
      expect(r.navigated).toEqual([]);
      expect(r.clientCalls).toEqual([]);
    }
  });

  it('package build: Manage card is a handoff for the stored subscription; navigate is never called', async () => {
    const r = planRig({ packaged: true, stored: trial });
    expect(await r.c.manageCard()).toBe(true);
    expect(r.handoffCalls).toEqual([['portal', SUB]]);
    expect(r.navigated).toEqual([]);
    expect(r.clientCalls).toEqual([]);
    const failing = planRig({ packaged: true, stored: trial, handoff: { portal: async () => false } });
    expect(await failing.c.manageCard()).toBe(false);
    expect(failing.c.view().notice).toEqual({ kind: 'error', text: PLAN_COPY.portalFailed });
    expect(failing.navigated).toEqual([]);
    // Without a plan there is nothing to manage, as before.
    expect(await planRig({ packaged: true }).c.manageCard()).toBe(false);
  });

  it('website build: both redirect to Stripe exactly as before', async () => {
    const r = planRig({ packaged: false, stored: trial });
    expect(await r.c.startCheckout(undefined, 'onboarding')).toBe(true);
    expect(r.navigated).toEqual(['https://checkout.stripe.com/c/pay/x']);
    expect(await r.c.manageCard()).toBe(true);
    expect(r.navigated).toEqual(['https://checkout.stripe.com/c/pay/x', 'https://billing.stripe.com/p/session/x']);
    expect(r.clientCalls).toEqual(['returnUrl', 'checkout', 'returnUrl', 'portal']);
    expect(r.handoffCalls).toEqual([]);
  });

  it('the branch comes before the redirect in both methods, and navigate has exactly those two callers', () => {
    const src = code('src/app/plan.ts');
    const start = src.slice(src.indexOf('async startCheckout('), src.indexOf('async confirmSession('));
    const manage = src.slice(src.indexOf('async manageCard('), src.indexOf('noteRequired(): void'));
    for (const body of [start, manage]) {
      expect(body.match(/this\.deps\.navigate\(/g)).toHaveLength(1);
      expect(body).toMatch(/const handoff = this\.deps\.handoff;[\s\S]*?if \(handoff\) return this\.viaHandoff\(/);
      expect(body.indexOf('if (handoff) return this.viaHandoff(')).toBeLessThan(body.indexOf('this.deps.navigate('));
      expect(body.indexOf('if (handoff) return this.viaHandoff(')).toBeLessThan(body.indexOf('this.deps.returnUrl()'));
    }
    expect(src.match(/this\.deps\.navigate\(/g)).toHaveLength(2);
  });
});

describe('a confirmed plan takes one path, whichever way it was confirmed', () => {
  it('the handoff and the return from Stripe end in the same state', async () => {
    const hosted = planRig({ packaged: false });
    expect(await hosted.c.confirmSession(SESSION)).toBe(true);
    const packaged = planRig({ packaged: true });
    await packaged.c.acceptConfirmed(parseBillingPlan({ subscriptionId: SUB, status: 'trialing', trialEndIso: trial.trialEnd, currentPeriodEndIso: trial.currentPeriodEnd, cancelAtPeriodEnd: false })!);
    expect(packaged.c.view()).toEqual(hosted.c.view());
    expect(packaged.persisted).toEqual(hosted.persisted);
    expect(packaged.c.view()).toMatchObject({ plan: trial, busy: null, notice: { kind: 'trial' } });
    expect(packaged.c.view().notice!.text).toMatch(/^Trial active until /);
    expect(packaged.c.subscriptionHeader()).toBe(SUB);
    // confirmSession goes through that same method.
    expect(code('src/app/plan.ts')).toContain('await this.acceptConfirmed(await this.deps.client.confirm(sessionId));');
  });

  it('a handoff that ended without a plan shows one of the existing sentences as an error, not a retry', () => {
    const r = planRig({ packaged: true });
    r.c.noteCheckoutEnded(PLAN_COPY.confirmExpired);
    expect(r.c.view()).toMatchObject({ plan: null, hasPendingConfirm: false, notice: { kind: 'error', text: PLAN_COPY.confirmExpired } });
  });

  it('parseBillingPlan reads the wire shape and refuses anything else', () => {
    expect(parseBillingPlan({ subscriptionId: SUB, status: 'active', trialEndIso: null, currentPeriodEndIso: '2027-01-01T00:00:00.000Z', cancelAtPeriodEnd: true })).toEqual({
      subscriptionId: SUB, status: 'active', trialEnd: null, currentPeriodEnd: '2027-01-01T00:00:00.000Z', cancelAtPeriodEnd: true,
    });
    for (const bad of [null, 'x', [], { subscriptionId: 'nope', status: 'active' }, { error: 'session_incomplete' }]) expect(parseBillingPlan(bad)).toBeNull();
    expect(new BillingError(409, 'session_incomplete').code).toBe('session_incomplete');
  });
});

// ------------------------------------------------------------------------------------------ main.ts wiring

describe('main.ts: the handoff exists only in the package build', () => {
  const main = code('src/main.ts');

  it('is created only when PACKAGED, with the pending store the storage choice gave', () => {
    expect(main).toMatch(/const handoff: PackagedHandoff \| null = PACKAGED\s*\? createPackagedHandoff\(\{\s*pending: pendingStoreOf\(chosenStorage\),/);
    // The same accessors that memory.storage.pending exposes.
    expect(main.match(/pending: pendingStoreOf\(chosenStorage\),/g)).toHaveLength(2);
    expect(main.match(/createPackagedHandoff\(/g)).toHaveLength(1);
  });

  it('the three entry points get it only then; the hosted navigate lines are untouched', () => {
    expect(main).toContain('...(handoff !== null ? { handoff: handoff.plan } : {}),');
    expect(main).toContain('...(handoff !== null ? { handoff: handoff.etherfi } : {}),');
    expect(main).toContain('navigate: (url) => window.location.assign(url),');
    // Exactly the two redirects the website has always had (the plan controller's and the ether.fi connector's).
    expect(main.match(/window\.location\.assign\(/g)).toHaveLength(2);
    expect(main).toContain("}, origin),");
  });

  it('finished handoffs go to the same code as the returns: handleHandoff, acceptConfirmed, a quiet status read', () => {
    expect(main).toContain('etherfiForHandoff.handleHandoff(tokens)');
    expect(main).toContain('etherfiForHandoff?.endHandoff(message)');
    expect(main).toContain('await planCtl?.acceptConfirmed(plan);');
    expect(main).toContain('planCtl?.noteCheckoutEnded(message);');
    expect(main).toContain('await planCtl?.refresh(true);');
    expect(main).toContain("if (from === 'onboarding') onboarding.planStarted();");
    expect(main).toContain("if (from === 'onboarding') onboarding.reopenPlan();");
    expect(main).toContain('else if (memory.plan.offered()) mount.openPlan();');
  });

  it('start: the record is read after storage is chosen and after the glasses shell was started; the panel is mounted in the app root; one check follows', () => {
    const shell = main.indexOf('const shellStart: Promise<void> | null = PACKAGED');
    const chosen = main.indexOf('const chosenStorage: StorageChoice =');
    const created = main.indexOf('createPackagedHandoff(');
    const restored = main.indexOf('const restoredHandoff = handoff !== null ? await handoff.restore() : null;');
    const rendered = main.indexOf('  renderApp(\n');
    const resumed = main.lastIndexOf('handoff.resume();');
    for (const at of [shell, chosen, created, restored, rendered, resumed]) expect(at).toBeGreaterThan(0);
    expect(shell).toBeLessThan(chosen);
    expect(chosen).toBeLessThan(created);
    expect(created).toBeLessThan(restored);
    expect(restored).toBeLessThan(rendered);
    expect(rendered).toBeLessThan(resumed);
    // A pending ether.fi sign-in comes back on its Connect step, as the return from ether.fi does.
    expect(main).toContain("callback !== null || restoredHandoff === 'etherfi',");
    expect(main).toContain('handoffUi.handoff.mount(mount.root, { fallbackFocus: () => mount.focusHeading() });');
    expect(main).toContain('if (resolveGlassesEventType(event) === OsEventTypeList.FOREGROUND_ENTER_EVENT) handoff.resume();');
    const setup = code('src/app/handoffSetup.ts');
    expect(setup).toContain("win.addEventListener('pageshow', resume);");
    expect(setup).toMatch(/doc\.addEventListener\('visibilitychange', \(\) => \{\s*if \(doc\.visibilityState === 'visible'\) resume\(\);/);
    expect(setup).toContain('fetch: apiFetch,');
  });
});

describe('nothing but the two website redirects ever navigates', () => {
  const files = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));
  const rel = (full: string): string => path.relative(ROOT, full).split(path.sep).join('/');
  const NAVIGATION = /\blocation\s*\.\s*(?:assign|replace)\s*\(|\blocation\s*\.\s*href\s*=[^=]|\bwindow\s*\.\s*open\s*\(|\bglobalThis\s*\.\s*open\s*\(|(?<![.\w$])open\s*\(\s*['"`]http/;

  it('the detector knows the ways a page can leave', () => {
    for (const bad of ['window.location.assign(url)', 'location.replace(u)', "location.href = 'https://x'", 'window.location.href = url;', "window.open(url, '_blank')", 'globalThis.open(url)', "open('https://x')"]) {
      expect(NAVIGATION.test(bad), bad).toBe(true);
    }
    for (const fine of ["window.location.hash = hashForMode('demo');", 'if (window.location.href === x) {}', 'window.location.reload()', "a.target = '_blank';", 'details.open = true;', 'indexedDB.open(name, 1)', 'const open = make(']) {
      expect(NAVIGATION.test(fine), fine).toBe(false);
    }
  });

  it('in src/ only main.ts has them, and only the two lines the package build cannot reach', () => {
    const hits = files(path.join(ROOT, 'src'))
      .filter((f) => !rel(f).startsWith('src/siwc/') && !rel(f).startsWith('src/bff/'))
      .flatMap((f) =>
        stripComments(fs.readFileSync(f, 'utf8'))
          .split('\n')
          .filter((line) => NAVIGATION.test(line))
          .map((line) => `${rel(f)}: ${line.trim()}`),
      );
    expect(hits).toEqual(['src/main.ts: navigate: (url) => window.location.assign(url),', 'src/main.ts: window.location.assign(url);']);
    // The handoff modules do not even mention the address bar, the history or the tab's session storage.
    for (const f of ['src/app/handoff.ts', 'src/app/handoffPanel.ts', 'src/app/handoffSetup.ts']) {
      expect(code(f), f).not.toMatch(/\blocation\b|\bhistory\b|sessionStorage|innerHTML|console\./);
    }
  });
});

// ------------------------------------------------------------------------------------------ words about saving

describe("words about saving follow the storage in use (the Even app's storage is not encrypted)", () => {
  const SOURCES: DataSourceView[] = [
    { kind: 'sample' },
    { kind: 'etherfi', sample: false, updated: '14:05', spending: true },
    { kind: 'exchange', provider: 'bitpanda', updated: '14:05', spending: true },
    { kind: 'exchange', provider: 'coinbase' },
  ];

  it('the exact sentence', () => {
    expect(EVEN_APP_SAVED_LINE).toBe('Saved in the Even app on this phone. Not sent to the Two Cents server.');
    expect(EVEN_APP_KEY_SAVED).toBe('Saved in the Even app on this phone.');
  });

  it("About this data and Your data: in the Even app's storage the plain line replaces the encrypted one, and nothing says encrypted", () => {
    for (const source of SOURCES) {
      for (const lines of [aboutLines(source, true, true), statusLines(source, true, true)]) {
        const all = lines.join(' ');
        expect(all, source.kind).toContain(EVEN_APP_SAVED_LINE);
        expect(all, source.kind).not.toMatch(/encrypt/i);
        expect(lines.filter((l) => l === EVEN_APP_SAVED_LINE)).toHaveLength(1);
      }
    }
    expect(aboutLines({ kind: 'exchange', provider: 'bitpanda' }, true, true).join(' ')).toContain('Your read-only key is saved in the Even app on this phone, and each request is signed here.');
  });

  it('the website words are exactly what they were', () => {
    for (const source of SOURCES) {
      expect(aboutLines(source, true, false)).toEqual(aboutLines(source));
      expect(statusLines(source, true, false)).toEqual(statusLines(source));
      expect(aboutLines(source).join(' ')).toContain(ENCRYPTED_LINE);
      expect(statusLines(source).join(' ')).toContain(ENCRYPTED_LINE);
      expect(aboutLines(source).join(' ')).not.toContain('Even app');
    }
    expect(aboutLines({ kind: 'exchange', provider: 'bitpanda' }).join(' ')).toContain('Your read-only key is kept encrypted on this phone, and each request is signed here.');
  });

  it('when nothing can be saved, neither claim is made, whatever the storage', () => {
    for (const inEvenApp of [true, false]) {
      for (const source of SOURCES) {
        const all = [...aboutLines(source, false, inEvenApp), ...statusLines(source, false, inEvenApp)].join(' ');
        expect(all).toContain(NOT_SAVED_LINE);
        expect(all).not.toContain(ENCRYPTED_LINE);
        expect(all).not.toContain(EVEN_APP_SAVED_LINE);
      }
    }
  });

  it("the key sentences: in the Even app's storage none says encrypted; on the website each is the existing sentence", () => {
    const inApp = storedCopy(true);
    const web = storedCopy(false);
    const all = (c: typeof inApp): string[] => [...BYOK_PROVIDER_IDS.map((p) => c.byokPrivacy(p)), c.byokSaved, c.byokNotSaved, c.ownKeyDetail, c.ownKeyNotSaved, c.exchangeStoredNote, c.exchangeMaskedNote];
    for (const text of all(inApp)) expect(text).not.toMatch(/encrypt/i);
    expect(inApp.byokPrivacy('openai')).toBe('Saved in the Even app on this phone. Two Cents passes it to OpenAI for each explanation and each purchase it reads, and never stores it on a server. Usage is billed to your OpenAI account.');
    expect(inApp.byokSaved).toBe('Saved in the Even app on this phone.');
    expect(inApp.ownKeyDetail).toBe('Pay your AI provider directly. Your key is saved in the Even app on this phone.');
    expect(inApp.exchangeStoredNote).toBe('Saved in the Even app on this phone. Two Cents signs each request here; the server only passes it on and never stores it.');
    expect(inApp.exchangeMaskedNote).toBe('saved in the Even app on this phone');
    // A key is passed on through the server with each request, so its sentences do not claim "not sent".
    for (const text of all(inApp)) expect(text).not.toMatch(/Not sent to the Two Cents server/);

    for (const p of BYOK_PROVIDER_IDS) expect(web.byokPrivacy(p)).toBe(BYOK_COPY.privacy(p));
    expect(web.ownKeyDetail).toBe(PLAN_COPY.ownKeyDetail);
    expect(web.exchangeStoredNote).toBe(EXCHANGE_COPY.storedNote);
    expect(web.byokSaved).toBe('Saved on this phone, encrypted.');
    expect(web.byokNotSaved).toBe('The key could not be saved encrypted on this phone, so it was not kept or used.');
    expect(web.ownKeyNotSaved).toBe('The key could not be saved encrypted on this phone. Storage may be blocked.');
    expect(web.exchangeMaskedNote).toBe('saved encrypted on this phone');
    for (const text of all(web)) expect(text).not.toMatch(/Even app/);
  });

  it('the screens ask the storage mode, and no screen has its own "encrypted" claim about a saved key any more', () => {
    const main = code('src/main.ts');
    expect(main.match(/storedInEvenApp: \(\) => memory\.storage\.mode\(\) === 'bridge',/g)).toHaveLength(2);
    const phone = code('src/phone/view.ts');
    expect(phone).toContain('const inEvenApp = (): boolean => options.storedInEvenApp?.() === true;');
    expect(phone).toContain('aboutLines(source, saveOk, inEvenApp())');
    expect(phone).toContain('statusLines(source, saveOk, inEvenApp())');
    expect(phone).toContain('keyCopy().byokPrivacy(p)');
    expect(phone).toContain('ok ? keyCopy().byokSaved : keyCopy().byokNotSaved');
    const onboarding = code('src/onboarding/view.ts');
    expect(onboarding).toContain('storedCopy(options.storedInEvenApp?.() === true)');
    for (const use of ['keyCopy().exchangeMaskedNote', 'keyCopy().exchangeStoredNote', 'keyCopy().ownKeyDetail', 'keyCopy().ownKeyNotSaved', 'keyCopy().byokPrivacy(ownKeyProvider)']) expect(onboarding).toContain(use);
    // What is left in the two screens that mentions encryption is the "could not be saved at all" wording, which is
    // shown only when nothing is being saved (never in the Even app's storage).
    const left = (src: string): string[] => src.split('\n').filter((l) => /encrypt/i.test(l)).map((l) => l.trim());
    for (const line of [...left(phone), ...left(onboarding)]) expect(line).toMatch(/Encrypted storage is unavailable/);
  });
});
