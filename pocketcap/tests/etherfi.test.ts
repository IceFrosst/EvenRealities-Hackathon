/**
 * ether.fi read-only connection: PKCE, state, strict decimals, own-money formula, error mapping,
 * token never persisted, live balance in the session state (freshness) and never sent to a model.
 * No network: every fetch is a fake.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createExplainClient, type BffTransport } from '../src/bff/index.ts';
import {
  ETHERFI_AUTHORIZE_URL,
  PENDING_KEY,
  SAMPLE_ETHERFI_BALANCE,
  buildAuthorizeUrl,
  createEtherfiConnector,
  createPkce,
  createSampleEtherfiConnector,
  createState,
  decimalToCents,
  mapEtherfiError,
  ownMoneyCents,
  pkceChallenge,
  readCallbackParams,
  redirectUriFor,
  stripCallbackParams,
  toLiveBalance,
} from '../src/sources/etherfi.ts';
import { convertDecimalToHomeMinor, type FxRates } from '../src/fx/convert.ts';
import { runCheckout } from '../src/checkout/index.ts';
import type { EtherfiConnector } from '../src/sources/etherfi.ts';
import { EtherfiSource } from '../src/sources/moneySource.ts';
import { BrowserHarnessBridgeAdapter, PocketCapCheckoutSession, PocketCapShellController, SyntheticSessionState, startCheckoutShell } from '../src/shell/index.ts';

const own = (v: { ownDecimal1e18: bigint; currency: string }): number => convertDecimalToHomeMinor(v.ownDecimal1e18, v.currency, 'EUR', null, 'ASSET');
const ORIGIN = 'https://app.example';
const TOKEN = 'tok_SECRET_abcdefghijklmnop';
const BODY = { hasVault: true, currency: 'EUR', totalBalance: '1234.56', availableBalance: '1734.56', creditLimit: '700.00', borrowed: '200.00', tradingPositionsIncluded: false, fetchedAt: '2025-01-01T10:00:00Z' };

class MemStorage {
  readonly map = new Map<string, string>();
  getItem(k: string): string | null { return this.map.get(k) ?? null; }
  setItem(k: string, v: string): void { this.map.set(k, v); }
  removeItem(k: string): void { this.map.delete(k); }
}
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function rig(handlers: Record<string, (init: RequestInit | undefined) => Response> = {}, now = () => 1_000_000) {
  const storage = new MemStorage();
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const navigated: string[] = [];
  const connector = createEtherfiConnector({
    origin: ORIGIN,
    storage,
    now,
    navigate: (u) => navigated.push(u),
    fetch: async (url, init) => {
      calls.push({ url, init });
      const h = handlers[url];
      if (!h) return json(404, { error: 'not_found' });
      return h(init);
    },
  });
  return { connector, storage, calls, navigated };
}
const happy = {
  '/v1/etherfi/register': () => json(200, { clientId: 'client-1' }),
  '/v1/etherfi/token': () => json(200, { accessToken: TOKEN, expiresIn: 3600 }),
  '/v1/etherfi/balance': () => json(200, BODY),
};

describe('PKCE and URLs', () => {
  it('S256 challenge matches the RFC 7636 vector', async () => {
    expect(await pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });
  it('verifier is 43+ unreserved chars, fresh each time, and the challenge is its hash', async () => {
    const a = await createPkce();
    const b = await createPkce();
    expect(a.verifier).toMatch(/^[A-Za-z0-9\-._~]{43,128}$/);
    expect(a.verifier).not.toBe(b.verifier);
    expect(a.challenge).toBe(await pkceChallenge(a.verifier));
    expect(createState()).toMatch(/^[A-Za-z0-9_-]{16,}$/);
    expect(createState()).not.toBe(createState());
  });
  it('authorize URL carries exactly the contract parameters', () => {
    const redirectUri = redirectUriFor(ORIGIN);
    expect(redirectUri).toBe('https://app.example/?etherfi=callback');
    const u = new URL(buildAuthorizeUrl({ clientId: 'c1', redirectUri, codeChallenge: 'CH', state: 'ST' }));
    expect(`${u.origin}${u.pathname}`).toBe(ETHERFI_AUTHORIZE_URL);
    expect(Object.fromEntries(u.searchParams)).toEqual({
      response_type: 'code', client_id: 'c1', redirect_uri: redirectUri, scope: 'balances:read transactions:read',
      resource: 'https://mcp.ether.fi/mcp', code_challenge: 'CH', code_challenge_method: 'S256', state: 'ST',
    });
    expect(u.search).toContain('resource=https%3A%2F%2Fmcp.ether.fi%2Fmcp');
  });
  it('reads and strips callback parameters', () => {
    expect(readCallbackParams('?etherfi=callback&code=c&state=s')).toEqual({ code: 'c', state: 's', error: null });
    expect(readCallbackParams('?etherfi=callback&error=access_denied')?.error).toBe('access_denied');
    expect(readCallbackParams('?demo=0')).toBeNull();
    expect(stripCallbackParams('?demo=0&etherfi=callback&code=c&state=s&iss=x')).toBe('?demo=0');
    expect(stripCallbackParams('?etherfi=callback&code=c')).toBe('');
  });
});

describe('connect flow, state check and token storage', () => {
  async function begun() {
    const r = rig(happy);
    expect((await r.connector.begin()).ok).toBe(true);
    const url = new URL(r.navigated[0]!);
    return { ...r, url, state: url.searchParams.get('state')! };
  }
  it('register -> stores only verifier/state/client id in sessionStorage, then leaves for ether.fi', async () => {
    const { storage, url, calls } = await begun();
    expect(calls.map((c) => c.url)).toEqual(['/v1/etherfi/register']);
    expect(JSON.parse(calls[0]!.init!.body as string)).toEqual({ redirectUri: 'https://app.example/?etherfi=callback' });
    expect([...storage.map.keys()]).toEqual([PENDING_KEY]);
    const p = JSON.parse(storage.getItem(PENDING_KEY)!);
    expect(Object.keys(p).sort()).toEqual(['clientId', 'createdAt', 'redirectUri', 'state', 'verifier']);
    expect(await pkceChallenge(p.verifier)).toBe(url.searchParams.get('code_challenge'));
  });
  it('callback with the right state exchanges the code with the verifier and clears storage', async () => {
    const { connector, storage, calls, state } = await begun();
    const verifier = JSON.parse(storage.getItem(PENDING_KEY)!).verifier;
    const r = await connector.completeCallback({ code: 'CODE', state, error: null });
    expect(r.ok).toBe(true);
    expect(JSON.parse(calls[1]!.init!.body as string)).toEqual({ clientId: 'client-1', code: 'CODE', codeVerifier: verifier, redirectUri: 'https://app.example/?etherfi=callback' });
    expect(storage.map.size).toBe(0);
    expect(connector.hasToken()).toBe(true);
    // The token is in no storage, and not in the stored pending value either.
    expect(JSON.stringify([...storage.map])).not.toContain(TOKEN);
  });
  it('a wrong, missing or replayed state never reaches the token endpoint', async () => {
    const a = await begun();
    expect((await a.connector.completeCallback({ code: 'C', state: 'WRONG-STATE-VALUE-0123456789', error: null })).ok).toBe(false);
    expect(a.calls.length).toBe(1);
    expect(a.storage.map.size).toBe(0); // one-shot
    expect((await a.connector.completeCallback({ code: 'C', state: a.state, error: null })).ok).toBe(false); // replay
    const b = await begun();
    const r = await b.connector.completeCallback({ code: 'C', state: null, error: null });
    expect(r.ok === false && r.failure.kind).toBe('state');
    const c = rig(happy); // no sign-in started here
    expect((await c.connector.completeCallback({ code: 'C', state: 'x'.repeat(32), error: null })).ok).toBe(false);
    expect(c.calls.length).toBe(0);
  });
  it('an expired sign-in is rejected', async () => {
    let t = 1_000_000;
    const r = rig(happy, () => t);
    await r.connector.begin();
    const state = new URL(r.navigated[0]!).searchParams.get('state')!;
    t += 16 * 60 * 1000;
    const out = await r.connector.completeCallback({ code: 'C', state, error: null });
    expect(out.ok).toBe(false);
    expect(r.calls.length).toBe(1);
  });
  it('cancelled at ether.fi: nothing connected, storage cleared', async () => {
    const { connector, storage } = await begun();
    const r = await connector.completeCallback({ code: null, state: null, error: 'access_denied' });
    expect(r.ok === false && r.failure.kind).toBe('cancelled');
    expect(storage.map.size).toBe(0);
    expect(connector.hasToken()).toBe(false);
  });
  it('balance call sends the bearer token in the header only, and disconnect forgets it', async () => {
    const { connector, calls, state } = await begun();
    await connector.completeCallback({ code: 'CODE', state, error: null });
    const b = await connector.readBalance();
    expect(b.ok).toBe(true);
    const last = calls.at(-1)!;
    expect(last.url).toBe('/v1/etherfi/balance');
    expect((last.init!.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    expect(last.url).not.toContain(TOKEN);
    connector.disconnect();
    expect(connector.hasToken()).toBe(false);
    const again = await connector.readBalance();
    expect(again.ok === false && again.failure.kind).toBe('reconnect');
  });
  it('an expired token is dropped', async () => {
    let t = 1_000_000;
    const r = rig(happy, () => t);
    await r.connector.begin();
    await r.connector.completeCallback({ code: 'C', state: new URL(r.navigated[0]!).searchParams.get('state')!, error: null });
    t += 3601 * 1000;
    expect(r.connector.hasToken()).toBe(false);
  });
  it('the sources code never touches localStorage, cookies or logging', () => {
    const dir = path.resolve(import.meta.dirname, '../src/sources');
    for (const f of fs.readdirSync(dir)) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      expect(src, f).not.toMatch(/localStorage|document\.cookie|indexedDB|console\.|sendBeacon|WebSocket/);
      expect(src, f).not.toMatch(/\bsessionStorage\b/); // storage is injected; main.ts hands it sessionStorage
    }
    const main = fs.readFileSync(path.resolve(import.meta.dirname, '../src/main.ts'), 'utf8');
    expect(main).not.toMatch(/localStorage/);
  });
});

describe('strict decimal to cents and the own-money formula', () => {
  it.each([
    ['0', 0], ['0.00', 0], ['1', 100], ['12.3', 1230], ['12.34', 1234], ['1234.56', 123456], ['0.01', 1],
    ['0.019', 1], ['0.999', 99], ['100000000.99', 10000000099], ['-0.01', -1], ['-1.5', -150],
  ])('%s -> %s cents (rounded down)', (raw, cents) => {
    expect(decimalToCents(raw)).toBe(cents);
  });
  it.each(['', ' 1', '1 ', '+1', '1e3', '1,5', '.5', '5.', '1.2.3', '0x10', 'NaN', 'Infinity', '--1', '1_000', '١٢'])('rejects %j', (raw) => {
    expect(decimalToCents(raw)).toBeNull();
  });
  it('rejects non-strings and unsafe magnitudes', () => {
    for (const v of [1, 1.5, null, undefined, {}, [], true]) expect(decimalToCents(v)).toBeNull();
    expect(decimalToCents('99999999999999999')).toBeNull();
  });
  it('no float drift: 0.1 + 0.2 style values stay exact', () => {
    expect(ownMoneyCents({ totalBalance: '0.30', borrowed: '0.10' })).toBe(20);
    expect(ownMoneyCents({ totalBalance: '1234.56', borrowed: '200.00' })).toBe(103456);
  });
  it('own money = max(0, total - borrowed); available balance and credit are ignored', () => {
    expect(ownMoneyCents({ totalBalance: '500.00', borrowed: '700.00' })).toBe(0);
    expect(ownMoneyCents({ totalBalance: '500.00', borrowed: '0' })).toBe(50000);
    const r = toLiveBalance({ ...BODY, availableBalance: '999999.00', creditLimit: '888888.00' }, false);
    expect(r.ok && own(r.value)).toBe(103456);
    const r2 = toLiveBalance({ ...BODY, availableBalance: '0', creditLimit: '0' }, false);
    expect(r2.ok && own(r2.value)).toBe(103456);
    const r3 = toLiveBalance({ ...BODY, totalBalance: '100.00', borrowed: '250.00', availableBalance: '5000.00' }, false);
    expect(r3.ok && own(r3.value)).toBe(0);
  });
  it('an invalid or negative borrowed amount is refused', () => {
    expect(ownMoneyCents({ totalBalance: '1', borrowed: '-1' })).toBeNull();
    expect(ownMoneyCents({ totalBalance: 'abc', borrowed: '1' })).toBeNull();
    expect(toLiveBalance({ ...BODY, totalBalance: '1e3' }, false).ok).toBe(false);
    expect(toLiveBalance({ ...BODY, fetchedAt: 'yesterday' }, false).ok).toBe(false);
    expect(toLiveBalance(null, false).ok).toBe(false);
  });
  it('accepts EUR, USD, GBP, USDC and USDT accounts and keeps the exact own money in the account currency', () => {
    for (const currency of ['EUR', 'USD', 'GBP', 'USDC', 'USDT', 'usd']) {
      const r = toLiveBalance({ ...BODY, currency }, false);
      expect(r.ok && r.value.currency).toBe(currency.toUpperCase());
      expect(r.ok && r.value.ownDecimal1e18).toBe(1034_560000000000000000n);
    }
  });
  it('any other currency (DAI, ETH, ...) is refused with a clear message and no conversion', () => {
    for (const currency of ['DAI', 'USDE', 'ETH', 'BTC', 'CHF']) {
      const r = toLiveBalance({ ...BODY, currency }, false);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.failure.kind).toBe('currency');
        expect(r.failure.message).toContain(currency);
        expect(r.failure.message).toMatch(/EUR, USD, GBP, USDC and USDT/);
        expect(r.failure.message).not.toMatch(/\d/);
      }
    }
  });
  it('own money is computed exactly BEFORE conversion: (total - borrowed) then floor(x * 0.98 * rate)', () => {
    const r = toLiveBalance({ ...BODY, currency: 'USD', totalBalance: '1000.00', borrowed: '400.00' }, false);
    if (!r.ok) throw new Error('expected ok');
    // 600.00 USD -> EUR at 1 USD = 0.5 EUR: 600 * 0.5 * 0.98 = 294.00 EUR (not 1000*0.49 - 400*0.49 with other rounding).
    const rates = { base: 'EUR', asOfDate: '2026-11-26', publishedAtIso: '2026-11-26T15:00:00Z', fetchedAtIso: '2026-11-26T16:00:00Z', rates: { EUR: '1', USD: '2', GBP: '0.8' } } as const;
    expect(convertDecimalToHomeMinor(r.value.ownDecimal1e18, r.value.currency, 'EUR', rates, 'ASSET')).toBe(29400);
  });
  it('what the app keeps has no available balance or credit', () => {
    const r = toLiveBalance(BODY, false);
    expect(r.ok && Object.keys(r.value).sort()).toEqual(['currency', 'fetchedAtIso', 'ownDecimal1e18', 'sample', 'tradingPositionsIncluded']);
  });
});

describe('error mapping', () => {
  it.each([
    ['balance', 401, 'token_rejected', 'reconnect'],
    ['token', 400, 'token_rejected', 'reconnect'],
    ['token', 400, 'invalid_request', 'invalid'],
    ['token', 403, 'scope_not_allowed', 'scope'],
    ['balance', 429, null, 'busy'],
    ['token', 502, null, 'unavailable'],
    ['balance', 503, null, 'unavailable'],
    ['balance', 504, null, 'timeout'],
    ['balance', 0, null, 'network'],
    ['register', 500, null, 'invalid'],
  ] as const)('%s %s %s -> %s', (stage, status, code, kind) => {
    const f = mapEtherfiError(stage, status, code);
    expect(f.kind).toBe(kind);
    expect(f.message.length).toBeGreaterThan(10);
    expect(f.message).not.toMatch(/token_rejected|scope_not_allowed|invalid_request/);
  });
  it('a 401 on the balance call drops the token and asks to reconnect', async () => {
    const r = rig({ ...happy, '/v1/etherfi/balance': () => json(401, { error: 'token_rejected' }) });
    await r.connector.begin();
    await r.connector.completeCallback({ code: 'C', state: new URL(r.navigated[0]!).searchParams.get('state')!, error: null });
    const out = await r.connector.readBalance();
    expect(out.ok === false && out.failure.kind).toBe('reconnect');
    expect(r.connector.hasToken()).toBe(false);
  });
  it('a network failure maps to a plain message', async () => {
    const connector = createEtherfiConnector({ origin: ORIGIN, storage: new MemStorage(), navigate: () => undefined, fetch: async () => { throw new TypeError('x'); } });
    const out = await connector.begin();
    expect(out.ok === false && out.failure.kind).toBe('network');
  });
  it('probe needs a JSON {ok:true} from /health (an HTML fallback is not the server)', async () => {
    const mk = (res: () => Response) => createEtherfiConnector({ origin: ORIGIN, storage: new MemStorage(), navigate: () => undefined, fetch: async () => res() });
    expect(await mk(() => json(200, { ok: true }).clone()).probe()).toBe(true);
    expect(await mk(() => new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } })).probe()).toBe(false);
    expect(await mk(() => json(503, { ok: false })).probe()).toBe(false);
  });
});

describe('live balance in the session state', () => {
  const fresh = () => {
    let real = Date.parse('2025-01-01T10:00:00Z');
    const state = new SyntheticSessionState({ realNow: () => real });
    return { state, advance: (ms: number) => (real += ms), at: () => new Date(real).toISOString() };
  };
  const bank = (s: SyntheticSessionState) => s.snapshot().accounts.find((a) => a.type === 'BANK_EUR')!.balanceCents;

  it('replaces the bank balance with own money; removing it restores the sample exactly', () => {
    const { state, at } = fresh();
    const sample = bank(state);
    expect(state.setLiveBank({ ownCents: 103456, fetchedAtIso: at(), sample: false })).toEqual({ ok: true });
    expect(bank(state)).toBe(103456);
    state.applySyntheticChange('ADD_BANK_DEPOSIT');
    expect(bank(state)).toBe(103456);
    state.setLiveBank(null);
    expect(bank(state)).toBe(sample);
  });
  it('rejects invalid balances', () => {
    const { state, at } = fresh();
    for (const ownCents of [-1, 1.5, Number.NaN]) expect(state.setLiveBank({ ownCents, fetchedAtIso: at(), sample: false }).ok).toBe(false);
    expect(state.setLiveBank({ ownCents: 1, fetchedAtIso: 'x', sample: false }).ok).toBe(false);
    expect(state.hasLiveBalance()).toBe(false);
  });
  it('data ages from fetchedAt: stale after the freshness limit, fresh again after a refresh', async () => {
    const { state, advance, at } = fresh();
    const controller = new PocketCapShellController({ adapter: new BrowserHarnessBridgeAdapter() });
    const session = new PocketCapCheckoutSession(controller, { sharedState: state });
    await startCheckoutShell(controller, session);
    state.setLiveBank({ ownCents: 500000, fetchedAtIso: at(), sample: false });
    expect(state.isStale()).toBe(false);
    advance(60 * 1000);
    expect(state.checkLiveFreshness()).toBe(false);
    advance(3 * 24 * 3600 * 1000);
    expect(state.checkLiveFreshness()).toBe(true);
    expect(state.isStale()).toBe(true);
    await session.submitTranscript('headphones for 20 euros', 'typed');
    expect(session.getView().result?.decision).toBe('REFRESH_REQUIRED');
    state.setLiveBank({ ownCents: 500000, fetchedAtIso: at(), sample: false }); // Refresh
    expect(state.isStale()).toBe(false);
    await session.submitTranscript('headphones for 20 euros', 'typed');
    expect(session.getView().result?.decision).not.toBe('REFRESH_REQUIRED');
  });
  it('the raw balance never goes to a model; only the derived verdict facts reach the explanation route', async () => {
    const posts: unknown[] = [];
    const transport: BffTransport = {
      post: async (p, payload) => {
        posts.push({ p, payload });
        return { status: 500, body: null };
      },
    };
    const mk = async (live: boolean) => {
      const state = new SyntheticSessionState();
      if (live) state.setLiveBank({ ownCents: 123457, fetchedAtIso: new Date().toISOString(), sample: false });
      const controller = new PocketCapShellController({ adapter: new BrowserHarnessBridgeAdapter() });
      const session = new PocketCapCheckoutSession(controller, { sharedState: state, explain: { client: createExplainClient(transport), route: 'claude' } });
      await startCheckoutShell(controller, session);
      await session.submitTranscript('headphones for 150 euros', 'typed');
      for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 5));
      return session.getView();
    };
    const control = await mk(false);
    expect(control.result).not.toBeNull();
    expect(posts.length).toBeGreaterThan(0); // the route works for sample data, so the assertion below means something
    posts.length = 0;
    const view = await mk(true);
    expect(view.result).not.toBeNull();
    expect(posts.length).toBe(1);
    expect((posts[0] as { p: string }).p).toBe('/v1/explain');
    // The live balance (123457 cents) is never a field of the request; only derived verdict facts are.
    expect(JSON.stringify(posts)).not.toContain('123457');
    expect(view.explanation?.providerCalled ?? false).toBe(true);
  });
  it('the sources modules import no model, explanation or speech code', () => {
    const dir = path.resolve(import.meta.dirname, '../src/sources');
    for (const f of fs.readdirSync(dir)) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      expect(src, f).not.toMatch(/from '\.\.\/(bff|checkout|shell)\//);
      expect(src, f).not.toMatch(/\/v1\/(explain|stt)/);
    }
  });
});

describe('EtherfiSource (sample connector, no network)', () => {
  it('connects, shows the fixed sample balance, refreshes and disconnects', async () => {
    const state = new SyntheticSessionState();
    const src = new EtherfiSource(createSampleEtherfiConnector(), state);
    const seen: string[] = [];
    src.onChange((s) => seen.push(s.phase));
    expect(src.status().phase).toBe('available');
    src.connect();
    await new Promise((r) => setTimeout(r, 0));
    expect(src.status()).toMatchObject({ phase: 'connected', sample: true, canRefresh: true });
    expect(state.liveBank()).toMatchObject({ ownCents: 103456, sample: true });
    expect(SAMPLE_ETHERFI_BALANCE.totalBalance).toBe('1234.56');
    src.refresh();
    await new Promise((r) => setTimeout(r, 0));
    expect(src.status().refreshing).toBe(false);
    src.disconnect();
    expect(state.hasLiveBalance()).toBe(false);
    expect(src.status().phase).toBe('available');
    expect(seen).toContain('connected');
  });
  it('a real connector failure leaves sample data and shows the message', async () => {
    const state = new SyntheticSessionState();
    const r = rig({ ...happy, '/v1/etherfi/balance': () => json(200, { ...BODY, currency: 'DAI' }) });
    const src = new EtherfiSource(r.connector, state);
    await r.connector.begin();
    await src.handleCallback({ code: 'C', state: new URL(r.navigated[0]!).searchParams.get('state')!, error: null });
    expect(src.status().phase).toBe('available');
    expect(src.status().message).toMatch(/DAI/);
    expect(state.hasLiveBalance()).toBe(false);
  });
});

// ------------------------------------------------------------------ multi-currency boundary

describe('ether.fi balance in another currency than the home currency', () => {
  const T0 = Date.parse('2026-11-24T18:00:00Z');
  const RATES: FxRates = { base: 'EUR', asOfDate: '2026-11-24', publishedAtIso: '2026-11-24T15:00:00Z', fetchedAtIso: '2026-11-24T17:30:00Z', rates: { EUR: '1', USD: '2', GBP: '0.8' } };
  const usdBody = { ...BODY, currency: 'USD', totalBalance: '1000.00', borrowed: '400.00', fetchedAt: new Date(T0).toISOString() };
  const connector = (body: Record<string, unknown>): EtherfiConnector =>
    ({
      sample: false,
      probe: async () => true,
      begin: async () => ({ ok: true, value: 'connected' }),
      completeCallback: async () => ({ ok: true, value: true }),
      hasStoredConnection: () => false,
      resume: async () => ({ ok: true, value: true }),
      renew: async () => ({ ok: true, value: true }),
      msUntilRenewal: () => null,
      readBalance: async () => toLiveBalance(body, false),
      readTransactions: async () => ({ ok: true, value: { transactions: [], unreadable: 0, incomplete: false } }),
      hasToken: () => true,
      pause: () => undefined,
      disconnect: () => undefined,
    }) as unknown as EtherfiConnector;
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 0));
  };
  const rig2 = async (opts: { fx?: () => Promise<FxRates | null>; home?: 'EUR' | 'USD' | 'GBP'; body?: Record<string, unknown>; now?: () => number }) => {
    let real = T0;
    const clock = opts.now ?? (() => real);
    const state = new SyntheticSessionState({ realNow: clock });
    if (opts.home !== undefined) expect(state.setHomeCurrency(opts.home).ok).toBe(true);
    let fxCalls = 0;
    const src = new EtherfiSource(connector(opts.body ?? usdBody), state, {
      now: clock,
      fetchFxRates: async () => {
        fxCalls += 1;
        return opts.fx ? opts.fx() : null;
      },
    });
    await src.start();
    src.connect();
    await settle();
    return { state, src, fxCalls: () => fxCalls, advance: (ms: number) => (real += ms) };
  };
  const bankCents = (s: SyntheticSessionState): number => s.snapshot().accounts.find((a) => a.type === 'BANK_EUR')!.balanceCents;

  it('USD account, EUR home: own = (1000 - 400) USD first, then floor(600 x 0.5 EUR x 0.98) = EUR 294.00, labelled with the ECB date', async () => {
    const { state, fxCalls } = await rig2({ fx: async () => RATES });
    expect(fxCalls()).toBe(1);
    expect(bankCents(state)).toBe(29400);
    expect(state.liveBank()).toMatchObject({ currency: 'EUR', convertedFrom: 'USD', fxAsOfDate: '2026-11-24', fxPublishedAtIso: RATES.publishedAtIso, fxMissing: false });
    expect(state.snapshot().currency).toBe('EUR');
  });
  it('USD account, GBP home converts through the same rates (USD->GBP x 0.98 floor)', async () => {
    const { state } = await rig2({ fx: async () => RATES, home: 'GBP' });
    // 600 USD / 2 * 0.8 = 240.00 GBP -> x 0.98 = 235.20
    expect(bankCents(state)).toBe(23520);
  });
  it('USD account, USD home: exact 1:1, no rates fetched at all', async () => {
    const { state, fxCalls } = await rig2({ fx: async () => RATES, home: 'USD' });
    expect(fxCalls()).toBe(0);
    expect(bankCents(state)).toBe(60000);
    expect(state.liveBank()).toMatchObject({ currency: 'USD', convertedFrom: null, fxPublishedAtIso: null });
  });
  it('USDC is USD for conversion but still differs from a USD home: rates and the 2% margin apply', async () => {
    const { state, fxCalls } = await rig2({ fx: async () => RATES, home: 'USD', body: { ...usdBody, currency: 'USDC' } });
    expect(fxCalls()).toBe(1);
    expect(bankCents(state)).toBe(58800); // 600.00 x 0.98
  });
  it('missing rates: no usable figure, the data is stale and no answer is ever YES', async () => {
    const { state } = await rig2({ fx: async () => null });
    expect(state.liveBank()).toMatchObject({ fxMissing: true, ownCents: 0 });
    expect(state.isStale()).toBe(true);
    const r = runCheckout(state.snapshot(), { transcript: 'groceries 1 euro', requestId: 'fx-missing', nowIso: state.nowIso() });
    expect(r.decision).not.toBe('YES');
  });
  it('missing rates turn an answer that would be YES on fresh data into REFRESH_REQUIRED', async () => {
    // Same state, balance big enough for YES: the only difference is the FX gap.
    const state = new SyntheticSessionState({ realNow: () => T0 });
    const fresh = { ownCents: 200000, fetchedAtIso: new Date(T0).toISOString(), sample: false, currency: 'EUR' as const };
    state.setLiveBank({ ...fresh, convertedFrom: 'USD', fxPublishedAtIso: RATES.publishedAtIso, fxAsOfDate: RATES.asOfDate });
    expect(runCheckout(state.snapshot(), { transcript: 'groceries 1 euro', requestId: 'fx-ok', nowIso: state.nowIso() }).decision).toBe('YES');
    state.setLiveBank({ ...fresh, convertedFrom: 'USD', fxMissing: true });
    expect(runCheckout(state.snapshot(), { transcript: 'groceries 1 euro', requestId: 'fx-gap', nowIso: state.nowIso() }).decision).toBe('REFRESH_REQUIRED');
  });
  it('stale rates (older than 96 h) are refused at fetch time: REFRESH_REQUIRED', async () => {
    const old = { ...RATES, publishedAtIso: '2026-11-20T14:59:00Z', asOfDate: '2026-11-20' };
    const { state } = await rig2({ fx: async () => old });
    expect(state.liveBank()).toMatchObject({ fxMissing: true });
    expect(runCheckout(state.snapshot(), { transcript: 'groceries 1 euro', requestId: 'fx-old', nowIso: state.nowIso() }).decision).not.toBe('YES');
  });
  it('a conversion goes stale through checkLiveFreshness once its rate passes 96 h, while the balance read is still recent', () => {
    let now = Date.parse('2026-11-28T14:30:00Z'); // 95 h 30 m after publication
    const state = new SyntheticSessionState({ realNow: () => now });
    const live = { ownCents: 200000, fetchedAtIso: new Date(now).toISOString(), sample: false, currency: 'EUR' as const, convertedFrom: 'USD', fxPublishedAtIso: RATES.publishedAtIso, fxAsOfDate: RATES.asOfDate };
    expect(state.setLiveBank(live).ok).toBe(true);
    expect(state.isStale()).toBe(false);
    expect(runCheckout(state.snapshot(), { transcript: 'groceries 1 euro', requestId: 'fx-a', nowIso: state.nowIso() }).decision).toBe('YES');
    now = Date.parse('2026-11-28T14:59:00Z'); // 95 h 59 m
    expect(state.checkLiveFreshness()).toBe(false);
    now = Date.parse('2026-11-28T15:01:00Z'); // 96 h 01 m
    expect(state.checkLiveFreshness()).toBe(true);
    expect(state.isStale()).toBe(true);
    expect(runCheckout(state.snapshot(), { transcript: 'groceries 1 euro', requestId: 'fx-b', nowIso: state.nowIso() }).decision).toBe('REFRESH_REQUIRED');
    // A refresh with new rates makes it fresh again.
    expect(state.setLiveBank({ ...live, fetchedAtIso: new Date(now).toISOString(), fxPublishedAtIso: '2026-11-28T15:00:00Z', fxAsOfDate: '2026-11-28' }).ok).toBe(true);
    expect(state.isStale()).toBe(false);
  });
  it('a live balance in another currency than the profile is refused, never relabelled', () => {
    const state = new SyntheticSessionState();
    expect(state.setLiveBank({ ownCents: 100, fetchedAtIso: new Date().toISOString(), sample: false, currency: 'USD' })).toMatchObject({ ok: false, code: 'CURRENCY_MISMATCH' });
  });
  it('changing the home currency drops the live figures and the source re-applies them in the new currency', async () => {
    const { state, src } = await rig2({ fx: async () => RATES });
    expect(bankCents(state)).toBe(29400);
    expect(state.setHomeCurrency('USD').ok).toBe(true);
    expect(state.hasLiveBalance()).toBe(false);
    src.rehome();
    await settle();
    expect(bankCents(state)).toBe(60000);
    expect(state.snapshot().currency).toBe('USD');
  });
});
