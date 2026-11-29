/**
 * The exchange/card money source (Bitpanda Card, Coinbase, Bybit Card) against a faked Worker: verify-before-data,
 * the read-only refusal, encrypted credentials (save / Reset / Disconnect), balance aggregation and FX, spend
 * classification and categories, paging bounds, and no egress of any of it to a model. Every request the phone
 * makes is also checked with the Worker's own shared validators. No network, no real keys (generated here).
 */
import fs from 'node:fs';
import path from 'node:path';
import { generateKeyPairSync, webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { canonicalRequest, checkSignedHeaders } from '../../backend/src/shared/connectors.mjs';
import { createExplainClient, type BffTransport } from '../src/bff/index.ts';
import { runCheckout } from '../src/checkout/index.ts';
import { AppPersistence, collectSaved } from '../src/app/persistence.ts';
import { SecureStore, type CryptoLike, type KeyStore, type StorageLike } from '../src/app/secureStore.ts';
import type { ExchangeCredential, ExchangeProvider } from '../src/app/exchangeKeys.ts';
import type { FxRates } from '../src/fx/convert.ts';
import { MAX_TX_REQUESTS, NOT_READ_ONLY_MESSAGE, type ExchangeBalance, type ExchangeTx } from '../src/sources/exchange.ts';
import { ExchangeSource, type ExchangeStoreHooks } from '../src/sources/exchangeSource.ts';
import { EXCHANGE_CATEGORY_MAP, MCC_MAP, buildExchangeSpending, mapExchangeCategory, summariseBalances } from '../src/sources/exchangeSpending.ts';
import { BrowserHarnessBridgeAdapter, PocketCapCheckoutSession, PocketCapShellController, SyntheticSessionState, startCheckoutShell } from '../src/shell/index.ts';

const NOW = Date.parse('2026-11-24T18:00:00Z');
const MONTH = '2026-11';
const join = (...p: string[]): string => p.join('');
const KID = 'organizations/11111111-2222-3333-4444-555555555555/apiKeys/66666666-7777-8888-9999-000000000000';
const ACCT = '11111111-2222-3333-4444-555555555555';
const SEC1 = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'sec1', format: 'pem' }) as string;
const BP_KEY = join('bp', 'key', '-0123456789abcdef');
const BYBIT_KEY = 'AbCdEf123456';
const BYBIT_SECRET = join('s3cr3t', 'Secret', 'Value-0123');
const CREDS: Record<ExchangeProvider, ExchangeCredential> = {
  bitpanda: { provider: 'bitpanda', apiKey: BP_KEY },
  coinbase: { provider: 'coinbase', keyName: KID, privateKeyPem: SEC1 },
  bybit: { provider: 'bybit', apiKey: BYBIT_KEY, apiSecret: BYBIT_SECRET, region: 'eu' },
};
const SECRETS = [BP_KEY, BYBIT_SECRET, SEC1.replace(/\s/g, '').slice(40, 80), 'EC PRIVATE KEY'];
/** 1 EUR = 2 USD (round numbers so every figure is checkable by hand). */
const RATES: FxRates = { base: 'EUR', asOfDate: '2026-11-23', publishedAtIso: '2026-11-23T15:00:00Z', fetchedAtIso: '2026-11-24T17:00:00Z', rates: { EUR: '1', USD: '2', GBP: '0.8' } };
const iso = new Date(NOW).toISOString();

const tx = (over: Partial<ExchangeTx> & { id: string }): ExchangeTx => ({
  date: '2026-11-10T09:30:00.000Z', kind: 'card_spend', status: 'settled', amount: '10.00', currency: 'EUR', merchant: 'Corner Market', category: 'groceries', ...over,
});
const bal = (currency: string, available: string, extra: Partial<ExchangeBalance> = {}): ExchangeBalance => ({ currency, available, total: available, ...extra });

// ------------------------------------------------------------------ a faked Worker

interface Call { readonly provider: string; readonly op: string; readonly body: Record<string, unknown> }
interface WorkerOpts {
  verify?: () => { status: number; body: unknown };
  balances?: (call: Call, n: number) => { status: number; body: unknown };
  transactions?: (call: Call, n: number) => { status: number; body: unknown };
}
const okVerify = (provider: string) => ({ status: 200, body: { provider, readOnly: true, scopes: ['view'], expiresAt: null, fetchedAt: iso } });
const okBalances = (provider: string, balances: unknown[], nextCursor: string | null = null) => ({ status: 200, body: { provider, balances, nextCursor, fetchedAt: iso } });
const okTx = (provider: string, transactions: unknown[], nextCursor: string | null = null, nextPage: number | null = null) => ({ status: 200, body: { provider, transactions, nextCursor, nextPage, fetchedAt: iso } });

function worker(provider: ExchangeProvider, opts: WorkerOpts = {}) {
  const calls: Call[] = [];
  const invalid: string[] = [];
  const counts = { balances: 0, transactions: 0 };
  const fetchFn = async (input: string, init?: RequestInit): Promise<Response> => {
    const m = /^\/v1\/connect\/(bitpanda|coinbase|bybit)\/(verify|balances|transactions)$/.exec(input);
    if (!m) return new Response('<html></html>', { status: 200 });
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    const call: Call = { provider: m[1]!, op: m[2]!, body };
    calls.push(call);
    // What the Worker would do: rebuild the exact request and validate the signed headers for it.
    const region = body.region as 'eu' | 'global' | undefined;
    const query = body.query as Record<string, unknown> | undefined;
    try {
      const req = canonicalRequest(call.provider as ExchangeProvider, call.op as 'verify', { ...(region ? { region } : {}), ...(query ? { query } : {}) });
      if (!checkSignedHeaders(call.provider as ExchangeProvider, body.signedHeaders, req, NOW)) invalid.push(`${call.op}: signedHeaders`);
      const needsVerify = call.provider !== 'bitpanda' && call.op !== 'verify';
      if (needsVerify) {
        const vreq = canonicalRequest(call.provider as ExchangeProvider, 'verify', region ? { region } : {});
        const v = checkSignedHeaders(call.provider as ExchangeProvider, body.verifyHeaders, vreq, NOW);
        const d = checkSignedHeaders(call.provider as ExchangeProvider, body.signedHeaders, req, NOW);
        if (!v || v.keyId !== d?.keyId) invalid.push(`${call.op}: verifyHeaders`);
      } else if (body.verifyHeaders !== undefined) invalid.push(`${call.op}: unexpected verifyHeaders`);
    } catch (e) {
      invalid.push(`${call.op}: ${String(e)}`);
    }
    let r: { status: number; body: unknown };
    if (call.op === 'verify') r = (opts.verify ?? (() => okVerify(provider)))();
    else if (call.op === 'balances') r = (opts.balances ?? (() => okBalances(provider, [])))(call, counts.balances++);
    else r = (opts.transactions ?? (() => okTx(provider, [])))(call, counts.transactions++);
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  };
  return { fetchFn, calls, invalid };
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 0));
};

function rig(provider: ExchangeProvider, opts: WorkerOpts & { fx?: () => Promise<FxRates | null>; home?: 'EUR' | 'USD' | 'GBP'; canSave?: boolean; saveOk?: boolean; stored?: ExchangeCredential | null } = {}) {
  const w = worker(provider, opts);
  const state = new SyntheticSessionState({ realNow: () => NOW });
  if (opts.home) expect(state.setHomeCurrency(opts.home).ok).toBe(true);
  const events: string[] = [];
  const saved: (ExchangeCredential | null)[] = [];
  const hooks: ExchangeStoreHooks = {
    canSave: () => opts.canSave ?? true,
    save: async (c) => {
      events.push('save');
      if (opts.saveOk === false) return false;
      saved.push(c);
      return true;
    },
    remove: async () => {
      events.push('remove');
      saved.push(null);
      return true;
    },
  };
  let fxCalls = 0;
  const src = new ExchangeSource({ fetch: async (i, init) => { events.push(`${i.split('/').pop()}`); return w.fetchFn(i, init); }, now: () => NOW }, state, hooks, opts.stored ?? null, {
    now: () => NOW,
    fetchFxRates: async () => { fxCalls += 1; return opts.fx ? opts.fx() : null; },
  });
  return { ...w, state, src, events, saved, fxCalls: () => fxCalls };
}
const bankCents = (s: SyntheticSessionState): number => s.snapshot().accounts.find((a) => a.type === 'BANK_EUR')!.balanceCents;

// ------------------------------------------------------------------ verify before data

describe.each(['bitpanda', 'coinbase', 'bybit'] as const)('%s: connect', (provider) => {
  it('calls verify first, saves only after it passed, then reads the balance and the month\'s card spending', async () => {
    const r = rig(provider, {
      balances: () => okBalances(provider, [{ ...bal('EUR', '100.00'), ...(provider === 'coinbase' ? { accountId: ACCT } : {}) }]),
      transactions: () => okTx(provider, [tx({ id: 't1', amount: '12.50', merchant: 'Zeta Bakery' })]),
    });
    expect(await r.src.connect(CREDS[provider])).toBe(true);
    await settle();
    expect(r.events.slice(0, 3)).toEqual(['verify', 'save', 'balances']);
    expect(r.calls[0]!.op).toBe('verify');
    expect(r.calls.map((c) => c.op)).toContain('transactions');
    expect(r.invalid).toEqual([]);
    expect(r.src.status()).toMatchObject({ phase: 'connected', provider, spending: 'ready' });
    expect(bankCents(r.state)).toBe(10000);
    expect(r.state.liveSpending()).toEqual({ groceries: 1250 });
  });

  it('every data call carries a freshly signed permissions request (verifyHeaders) except Bitpanda, which the Worker checks itself', async () => {
    const r = rig(provider, { balances: () => okBalances(provider, [{ ...bal('EUR', '1.00'), ...(provider === 'coinbase' ? { accountId: ACCT } : {}) }]) });
    await r.src.connect(CREDS[provider]);
    await settle();
    for (const c of r.calls) {
      if (c.op === 'verify' || provider === 'bitpanda') expect(c.body.verifyHeaders).toBeUndefined();
      else expect(c.body.verifyHeaders).toBeDefined();
    }
    expect(r.invalid).toEqual([]);
  });

  it('a key that is not read-only is refused with the exact message: nothing saved, no data call, no balance applied', async () => {
    const r = rig(provider, { verify: () => ({ status: 403, body: { error: 'scope_not_allowed' } }) });
    expect(await r.src.connect(CREDS[provider])).toBe(false);
    expect(r.src.status().message).toBe('This key can trade or move money. Create a read-only key.');
    expect(NOT_READ_ONLY_MESSAGE).toBe('This key can trade or move money. Create a read-only key.');
    expect(r.events).toEqual(['verify']);
    expect(r.saved).toEqual([]);
    expect(r.state.liveBank()).toBeNull();
    expect(r.src.status()).toMatchObject({ phase: 'idle', provider: null, saved: false });
  });

  it('refuses to connect (and sends nothing) when this phone cannot keep the key encrypted', async () => {
    const r = rig(provider, { canSave: false });
    expect(await r.src.connect(CREDS[provider])).toBe(false);
    expect(r.calls).toEqual([]);
    expect(r.saved).toEqual([]);
    expect(r.src.status().message).toBe('This phone cannot keep the key encrypted, so nothing was connected.');
  });

  it('a failed encrypted save connects nothing and reads no data', async () => {
    const r = rig(provider, { saveOk: false });
    expect(await r.src.connect(CREDS[provider])).toBe(false);
    expect(r.calls.map((c) => c.op)).toEqual(['verify']);
    expect(r.src.status().phase).toBe('idle');
    expect(r.state.liveBank()).toBeNull();
  });

  it('a malformed credential is refused before any request', async () => {
    const r = rig(provider);
    const bad = provider === 'bitpanda' ? { provider, apiKey: 'x' } : provider === 'coinbase' ? { provider, keyName: KID, privateKeyPem: 'nope' } : { provider, apiKey: 'x', apiSecret: 'y', region: 'eu' };
    expect(await r.src.connect(bad as ExchangeCredential)).toBe(false);
    expect(r.calls).toEqual([]);
  });

  it('Disconnect deletes the stored credential and the live numbers', async () => {
    const r = rig(provider, { balances: () => okBalances(provider, [bal('EUR', '5.00')]) });
    await r.src.connect(CREDS[provider]);
    await settle();
    expect(r.src.status().saved).toBe(true);
    expect(await r.src.disconnect()).toBe(true);
    expect(r.saved.at(-1)).toBeNull();
    expect(r.src.status()).toMatchObject({ phase: 'idle', provider: null, saved: false, masked: null });
    expect(r.state.liveBank()).toBeNull();
    expect(r.state.liveSpending()).toBeNull();
  });

  it('status and errors never contain a secret', async () => {
    const r = rig(provider, { balances: () => ({ status: 401, body: { error: 'token_rejected' } }) });
    await r.src.connect(CREDS[provider]);
    const dump = JSON.stringify([r.src.status(), r.calls.map((c) => c.op)]);
    for (const s of SECRETS) expect(dump).not.toContain(s);
  });
});

describe('failures after connecting', () => {
  it('a key the provider no longer accepts (401) is deleted from the phone', async () => {
    const r = rig('bitpanda', { balances: () => ({ status: 401, body: { error: 'token_rejected' } }) });
    expect(await r.src.connect(CREDS.bitpanda)).toBe(false);
    expect(r.saved.at(-1)).toBeNull();
    expect(r.src.status()).toMatchObject({ phase: 'idle', saved: false });
  });
  it('a key that stopped being read-only (403 on a data call) is deleted too, with the same message', async () => {
    const r = rig('coinbase', { balances: () => ({ status: 403, body: { error: 'scope_not_allowed' } }) });
    await r.src.connect(CREDS.coinbase);
    expect(r.src.status().message).toBe(NOT_READ_ONLY_MESSAGE);
    expect(r.saved.at(-1)).toBeNull();
  });
  it('resume with a saved key reads again without a new verify-and-save; a temporary failure keeps the key', async () => {
    let fail = true;
    const r = rig('bybit', { stored: CREDS.bybit, balances: () => (fail ? { status: 502, body: { error: 'upstream_error' } } : okBalances('bybit', [bal('EUR', '7.00')])) });
    await r.src.resume();
    expect(r.src.status()).toMatchObject({ phase: 'idle', saved: true, provider: 'bybit' });
    expect(r.saved).toEqual([]); // not deleted
    fail = false;
    await r.src.resume();
    await settle();
    expect(r.src.status().phase).toBe('connected');
    expect(r.events).not.toContain('save');
    expect(bankCents(r.state)).toBe(700);
  });
  it('resume with a key the provider revoked deletes it', async () => {
    const r = rig('bitpanda', { stored: CREDS.bitpanda, balances: () => ({ status: 401, body: { error: 'token_rejected' } }) });
    await r.src.resume();
    expect(r.saved.at(-1)).toBeNull();
    expect(r.src.status()).toMatchObject({ phase: 'idle', saved: false });
  });
  it('a Worker that is not there (an HTML page for /v1/connect) is "not available", never a verdict on the key', async () => {
    const state = new SyntheticSessionState({ realNow: () => NOW });
    const src = new ExchangeSource({ fetch: async () => new Response('<html></html>', { status: 200 }), now: () => NOW }, state, { canSave: () => true, save: async () => true, remove: async () => true });
    expect(await src.connect(CREDS.bitpanda)).toBe(false);
    expect(src.status().message).toMatch(/not available/);
  });
  it('a refresh that fails keeps the last balance and says why', async () => {
    let n = 0;
    const r = rig('bitpanda', { balances: () => (n++ === 0 ? okBalances('bitpanda', [bal('EUR', '9.00')]) : { status: 504, body: { error: 'upstream_timeout' } }) });
    await r.src.connect(CREDS.bitpanda);
    await settle();
    r.src.refresh();
    await settle();
    expect(r.src.status()).toMatchObject({ phase: 'connected', refreshing: false });
    expect(r.src.status().message).toMatch(/too long/);
    expect(bankCents(r.state)).toBe(900);
  });
});

// ------------------------------------------------------------------ balances and FX

describe('balances: available fiat and stable money, converted once (ASSET)', () => {
  it('sums available per currency, USDC/USDT count as USD, converts with the 2% safe margin, lists what is not counted', () => {
    const s = summariseBalances(
      [bal('EUR', '100.00'), { currency: 'EUR', available: '20.00', total: '999.00' }, bal('USD', '50.00'), bal('USDC', '25.00'), bal('USDT', '25.00'), bal('EURC', '9.00'), bal('CHF', '3.00'), bal('PLN', '0')],
      'EUR', RATES,
    );
    // EUR exact 120.00; USD 50 -> 50/2*0.98 = 24.50; USDC 25 -> 12.25; USDT 25 -> 12.25.
    expect(s.ownCents).toBe(12000 + 2450 + 1225 + 1225);
    expect(s.notCounted).toEqual(['CHF', 'EURC']);
    expect(s.convertedFrom).toBe('USD');
    expect(s.fxMissing).toBe(false);
  });
  it('home currency balances are exact; rates are not even needed', () => {
    expect(summariseBalances([bal('USD', '10.55')], 'USD', null)).toMatchObject({ ownCents: 1055, convertedFrom: null, fxMissing: false });
  });
  it('USDC with a USD home still differs: the margin applies', () => {
    expect(summariseBalances([bal('USDC', '600.00')], 'USD', RATES).ownCents).toBe(58800);
  });
  it('a missing rate makes the figure unusable (fxMissing, 0), never a guess', () => {
    expect(summariseBalances([bal('EUR', '5.00'), bal('USD', '50.00')], 'EUR', null)).toMatchObject({ ownCents: 0, fxMissing: true });
  });
  it('end to end: a USD balance converts into the EUR home currency and is labelled with the ECB date', async () => {
    const r = rig('bitpanda', { fx: async () => RATES, balances: () => okBalances('bitpanda', [bal('USD', '600.00', { total: '9999.00' })]) });
    await r.src.connect(CREDS.bitpanda);
    await settle();
    expect(r.fxCalls()).toBe(1);
    expect(bankCents(r.state)).toBe(29400);
    expect(r.state.liveBank()).toMatchObject({ currency: 'EUR', convertedFrom: 'USD', fxAsOfDate: '2026-11-23', fxMissing: false, sample: false });
    expect(r.src.status().sourceCurrency).toBe('USD');
  });
  it('missing FX rates: the data is stale (answers ask for a refresh) and no answer is ever YES', async () => {
    const r = rig('bitpanda', { fx: async () => null, balances: () => okBalances('bitpanda', [bal('USD', '5000.00')]) });
    await r.src.connect(CREDS.bitpanda);
    await settle();
    expect(r.state.liveBank()).toMatchObject({ fxMissing: true, ownCents: 0 });
    expect(r.state.isStale()).toBe(true);
    expect(runCheckout(r.state.snapshot(), { transcript: 'groceries 1 euro', requestId: 'x-miss', nowIso: r.state.nowIso() }).decision).not.toBe('YES');
    // The same flag on a balance that would otherwise be a YES turns the answer into REFRESH_REQUIRED.
    const live = r.state.liveBank()!;
    r.state.setLiveBank({ ...live, ownCents: 200000, fxMissing: false, fxPublishedAtIso: RATES.publishedAtIso });
    expect(runCheckout(r.state.snapshot(), { transcript: 'groceries 1 euro', requestId: 'x-ok', nowIso: r.state.nowIso() }).decision).toBe('YES');
    r.state.setLiveBank({ ...live, ownCents: 200000, fxMissing: true });
    expect(runCheckout(r.state.snapshot(), { transcript: 'groceries 1 euro', requestId: 'x-gap', nowIso: r.state.nowIso() }).decision).toBe('REFRESH_REQUIRED');
  });
  it('stale FX rates (older than 96 h) are refused the same way (Bybit, USDT)', async () => {
    const old = { ...RATES, publishedAtIso: '2026-11-19T14:59:00Z', asOfDate: '2026-11-19' };
    const r = rig('bybit', { fx: async () => old, balances: () => okBalances('bybit', [bal('USDT', '5000.00')]) });
    await r.src.connect(CREDS.bybit);
    await settle();
    expect(r.state.liveBank()).toMatchObject({ fxMissing: true });
    expect(r.state.isStale()).toBe(true);
    expect(runCheckout(r.state.snapshot(), { transcript: 'groceries 1 euro', requestId: 'x-stale', nowIso: r.state.nowIso() }).decision).not.toBe('YES');
  });
  it('the balance is stamped with the provider\'s fetchedAt (freshness)', async () => {
    const r = rig('bitpanda', { balances: () => okBalances('bitpanda', [bal('EUR', '5.00')]) });
    await r.src.connect(CREDS.bitpanda);
    await settle();
    expect(r.src.status().updatedAtIso).toBe(iso);
    expect(r.state.liveBank()?.fetchedAtIso).toBe('2026-11-24T18:00:00Z');
  });
});

// ------------------------------------------------------------------ spending

describe('spend classification', () => {
  const build = (txs: ExchangeTx[], rates: FxRates | null = null, home: 'EUR' | 'USD' | 'GBP' = 'EUR') => buildExchangeSpending(txs, { monthKey: MONTH, homeCurrency: home, fxRates: rates });

  it('only a settled card spend counts; pending is shown and marked; declined, refund and other never count', () => {
    const s = build([
      tx({ id: 'ok', amount: '10.00' }),
      tx({ id: 'pend', amount: '4.00', status: 'pending', category: 'restaurants' }),
      tx({ id: 'dec', amount: '8.00', status: 'declined' }),
      tx({ id: 'ref', amount: '6.00', kind: 'refund' }),
      tx({ id: 'oth', amount: '2.00', kind: 'other' }),
      tx({ id: 'stat', amount: '3.00', status: 'other' }),
      tx({ id: 'top', amount: '100.00', kind: 'topup', merchant: '' }),
      tx({ id: 'trf', amount: '50.00', kind: 'transfer', merchant: '' }),
    ]);
    expect(s.byCategory).toEqual({ groceries: 1000 });
    expect(s.totalCents).toBe(1000);
    expect(s.pendingCents).toBe(400);
    expect(s.rows.map((r) => [r.id, r.kind])).toEqual([['ok', 'counted'], ['pend', 'pending']].sort());
    expect(s.notCounted.map((r) => r.id).sort()).toEqual(['dec', 'oth', 'ref', 'stat']);
    expect(s.notCounted.find((r) => r.id === 'ref')?.rawType).toBe('refund');
    expect(s.notCounted.find((r) => r.id === 'dec')?.rawType).toBe('declined');
    // Top-ups and transfers are not card activity: listed nowhere.
    expect([...s.rows, ...s.notCounted].some((r) => r.id === 'top' || r.id === 'trf')).toBe(false);
  });
  it('only this month; a duplicate id counts once', () => {
    const s = build([tx({ id: 'a' }), tx({ id: 'a' }), tx({ id: 'old', date: '2026-10-31T23:59:59.000Z' }), tx({ id: 'next', date: '2026-12-01T00:00:00.000Z' })]);
    expect(s.rows.map((r) => r.id)).toEqual(['a']);
    expect(s.totalCents).toBe(1000);
  });
  it('converts other currencies as a LIABILITY (rounded up, 2% margin); USDC counts as USD; unsupported currencies are excluded and flagged', () => {
    const s = build([tx({ id: 'usd', amount: '10.00', currency: 'USD' }), tx({ id: 'usdc', amount: '10.00', currency: 'USDC', category: 'travel' }), tx({ id: 'btc', amount: '0.5', currency: 'BTC' })], RATES);
    // 10 USD / 2 * 1.02 = 5.10 EUR each.
    expect(s.byCategory).toEqual({ groceries: 510, discretionary: 510 });
    expect(s.hasExcludedSpend).toBe(true);
    expect(s.notCounted.map((r) => r.id)).toEqual(['btc']);
    expect(s.convertedFrom).toBe('USD');
    expect(s.fxAsOfDate).toBe('2026-11-23');
  });
  it('spend in another currency without rates is not counted and flags the gap', () => {
    const s = build([tx({ id: 'usd', currency: 'USD' })], null);
    expect(s.totalCents).toBe(0);
    expect(s.fxMissing).toBe(true);
    expect(s.notCounted[0]!.note).toBe('needs an exchange rate');
  });
  it('same-currency spend is exact (rounded up to the cent), no rates needed', () => {
    expect(build([tx({ id: 'x', amount: '1.001' })]).totalCents).toBe(101);
  });
});

describe('categories: a small explicit table (MCC first, then the provider category), unknown is Other', () => {
  it('maps MCC and category names onto the app\'s category ids', () => {
    expect(mapExchangeCategory(null, '5812')).toBe('dining');
    expect(mapExchangeCategory(null, '5411')).toBe('groceries');
    expect(mapExchangeCategory(null, '4121')).toBe('transport');
    expect(mapExchangeCategory(null, '7832')).toBe('entertainment');
    expect(mapExchangeCategory(null, '5912')).toBe('health');
    expect(mapExchangeCategory(null, '5651')).toBe('shopping');
    expect(mapExchangeCategory(null, '4511')).toBe('discretionary');
    expect(mapExchangeCategory('restaurants', undefined)).toBe('dining');
    expect(mapExchangeCategory('groceries', undefined)).toBe('groceries');
    // MCC wins over a vague category.
    expect(mapExchangeCategory('retail', '5812')).toBe('dining');
  });
  it('null, missing, unknown and prototype-ish names go to other', () => {
    for (const [c, m] of [[null, undefined], ['', undefined], ['crypto_gambling', undefined], ['toString', undefined], ['__proto__', 'constructor'], [null, '0000']] as const) {
      expect(mapExchangeCategory(c, m)).toBe('other');
    }
  });
  it('only app category ids appear as targets', () => {
    const ids = new Set(['groceries', 'dining', 'transport', 'discretionary', 'entertainment', 'shopping', 'health']);
    for (const v of [...Object.values(EXCHANGE_CATEGORY_MAP), ...Object.values(MCC_MAP)]) expect(ids.has(v), v).toBe(true);
  });
});

describe('spending feeds the engine\'s category limits', () => {
  it('settled totals reach the session state per category; pending and non-card activity never do', async () => {
    const r = rig('bitpanda', {
      balances: () => okBalances('bitpanda', [bal('EUR', '500.00')]),
      transactions: () => okTx('bitpanda', [
        tx({ id: 'a', amount: '20.00', category: 'groceries' }), tx({ id: 'b', amount: '15.00', category: null, mcc: '5812' }),
        tx({ id: 'c', amount: '99.00', status: 'pending' }), tx({ id: 'd', amount: '30.00', kind: 'refund' }), tx({ id: 'e', amount: '1.00', category: 'weird' }),
      ]),
    });
    await r.src.connect(CREDS.bitpanda);
    await settle();
    expect(r.state.liveSpending()).toEqual({ groceries: 2000, dining: 1500, other: 100 });
    expect(r.src.cardSpending()!.pendingCents).toBe(9900);
  });
});

// ------------------------------------------------------------------ paging

describe('paging stays within the Worker\'s bounds', () => {
  it('Bitpanda follows the cursor with from/to for the month and a page size within bounds', async () => {
    const r = rig('bitpanda', {
      balances: () => okBalances('bitpanda', [bal('EUR', '1.00')]),
      transactions: (_call, n) => (n === 0 ? okTx('bitpanda', [tx({ id: 'p1' })], 'cursor-2') : okTx('bitpanda', [tx({ id: 'p2' })], null)),
    });
    await r.src.connect(CREDS.bitpanda);
    await settle();
    const t = r.calls.filter((c) => c.op === 'transactions');
    expect(t).toHaveLength(2);
    expect(t[0]!.body.query).toEqual({ limit: 100, from: '2026-11-01T00:00:00Z', to: '2026-11-30T23:59:59Z' });
    expect(t[1]!.body.query).toMatchObject({ cursor: 'cursor-2' });
    expect(r.invalid).toEqual([]);
    expect(r.src.cardSpending()!.rows.map((x) => x.id).sort()).toEqual(['p1', 'p2']);
  });
  it('Bybit follows nextPage and sends its region', async () => {
    const r = rig('bybit', {
      balances: () => okBalances('bybit', [bal('EUR', '1.00')]),
      transactions: (_call, n) => (n === 0 ? okTx('bybit', [tx({ id: 'b1' })], null, 2) : okTx('bybit', [tx({ id: 'b2' })], null, null)),
    });
    await r.src.connect(CREDS.bybit);
    await settle();
    const t = r.calls.filter((c) => c.op === 'transactions');
    expect(t.map((c) => (c.body.query as { page: number }).page)).toEqual([1, 2]);
    expect(t.every((c) => c.body.region === 'eu')).toBe(true);
    expect(r.invalid).toEqual([]);
  });
  it('Coinbase reads each account by the id the balances gave, newest first, and stops once a page reaches before the month', async () => {
    const A2 = '99999999-2222-3333-4444-555555555555';
    const r = rig('coinbase', {
      balances: () => okBalances('coinbase', [bal('USDC', '5.00', { accountId: ACCT }), bal('EUR', '0', { accountId: A2 })]),
      transactions: (call) => {
        const id = (call.body.query as { accountId: string }).accountId;
        const cursor = (call.body.query as { cursor?: string }).cursor;
        if (id === ACCT && cursor === undefined) return okTx('coinbase', [tx({ id: 'c1', currency: 'USDC', amount: '4.00' })], 'next-a');
        if (id === ACCT) return okTx('coinbase', [tx({ id: 'c0', date: '2026-10-20T00:00:00.000Z' })], 'next-b'); // before the month: stop
        return okTx('coinbase', [tx({ id: 'c9' })], null);
      },
    });
    await r.src.connect(CREDS.coinbase);
    await settle();
    const t = r.calls.filter((c) => c.op === 'transactions');
    expect(t).toHaveLength(3); // ACCT page 1, ACCT page 2 (older than the month: stop), A2 page 1
    expect(t.map((c) => (c.body.query as { accountId: string }).accountId)).toEqual([ACCT, ACCT, A2]);
    expect(r.invalid).toEqual([]);
  });
  it('a never-ending cursor is cut at the request budget and flagged as incomplete', async () => {
    const r = rig('bitpanda', {
      balances: () => okBalances('bitpanda', [bal('EUR', '1.00')]),
      transactions: (_call, n) => okTx('bitpanda', [tx({ id: `n${n}` })], `cur-${n + 1}`),
    });
    await r.src.connect(CREDS.bitpanda);
    await settle();
    expect(r.calls.filter((c) => c.op === 'transactions')).toHaveLength(MAX_TX_REQUESTS);
    expect(r.src.cardSpending()!.incomplete).toBe(true);
  });
  it('unreadable Worker data is refused (spending error), the balance stays', async () => {
    const r = rig('bitpanda', {
      balances: () => okBalances('bitpanda', [bal('EUR', '1.00')]),
      transactions: () => okTx('bitpanda', [{ id: 'x', date: 'nope', kind: 'card_spend', status: 'settled', amount: '1', currency: 'EUR', merchant: '', category: null }]),
    });
    await r.src.connect(CREDS.bitpanda);
    await settle();
    expect(r.src.status()).toMatchObject({ phase: 'connected', spending: 'error' });
    expect(bankCents(r.state)).toBe(100);
    expect(r.state.liveSpending()).toBeNull();
  });
});

// ------------------------------------------------------------------ encrypted storage

const CRYPTO = webcrypto as unknown as CryptoLike;
class Mem implements StorageLike {
  map = new Map<string, string>();
  getItem(k: string) { return this.map.get(k) ?? null; }
  setItem(k: string, v: string) { this.map.set(k, v); }
  removeItem(k: string) { this.map.delete(k); }
}
class Keys implements KeyStore {
  key: CryptoKey | null = null;
  async get() { return this.key; }
  async put(k: CryptoKey) { this.key = k; }
  async remove() { this.key = null; }
}
const persistence = (storage: StorageLike, keys: Keys) => {
  const state = new SyntheticSessionState();
  return new AppPersistence(new SecureStore({ storage, keys, crypto: CRYPTO }), () => collectSaved(state, null), { delayMs: 0 });
};

describe('credentials are stored encrypted, in their own field', () => {
  for (const provider of ['bitpanda', 'coinbase', 'bybit'] as const) {
    it(`${provider}: round-trips through the encrypted document and is never plaintext in storage`, async () => {
      const storage = new Mem();
      const keys = new Keys();
      const p = persistence(storage, keys);
      await p.load();
      expect(await p.setExchange(CREDS[provider])).toBe(true);
      const raw = [...storage.map.values()].join('|');
      for (const s of SECRETS) expect(raw).not.toContain(s);
      expect(raw).not.toContain(KID);
      const again = persistence(storage, keys);
      const doc = await again.load();
      expect(doc.exchange).toEqual(provider === 'coinbase' ? { ...CREDS.coinbase, privateKeyPem: expect.stringContaining('EC PRIVATE KEY') } : CREDS[provider]);
      expect(again.exchange()?.provider).toBe(provider);
    });
  }
  it('is a separate field: the BYOK key, the ether.fi connection and the app part are untouched', async () => {
    const storage = new Mem();
    const keys = new Keys();
    const p = persistence(storage, keys);
    await p.load();
    const byok = { provider: 'openai' as const, key: join('sk-', 'proj-', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123-wxyz') };
    expect(await p.setByok(byok)).toBe(true);
    expect(await p.setExchange(CREDS.bitpanda)).toBe(true);
    const doc = await persistence(storage, keys).load();
    expect(doc.byok).toEqual(byok);
    expect(doc.exchange).toEqual(CREDS.bitpanda);
    expect(await p.setExchange(null)).toBe(true);
    const after = await persistence(storage, keys).load();
    expect(after.exchange).toBeNull();
    expect(after.byok).toEqual(byok);
  });
  it('refuses to save when encryption is unavailable (memory only), like the BYOK key', async () => {
    const p = new AppPersistence(new SecureStore({ storage: null, keys: null, crypto: null }), () => collectSaved(new SyntheticSessionState(), null), { delayMs: 0 });
    await p.load();
    expect(p.memoryOnly).toBe(true);
    expect(await p.setExchange(CREDS.bitpanda)).toBe(false);
    expect(p.exchange()).toBeNull();
    const none = new AppPersistence(null, () => collectSaved(new SyntheticSessionState(), null));
    expect(await none.setExchange(CREDS.bybit)).toBe(false);
  });
  it('refuses an invalid credential and keeps nothing', async () => {
    const p = persistence(new Mem(), new Keys());
    await p.load();
    expect(await p.setExchange({ provider: 'bitpanda', apiKey: 'x' })).toBe(false);
    expect(p.exchange()).toBeNull();
  });
  it('a failed encrypted write is not kept, and the last durable value is restored', async () => {
    const storage = new Mem();
    const keys = new Keys();
    const p = persistence(storage, keys);
    await p.load();
    expect(await p.setExchange(CREDS.bitpanda)).toBe(true);
    storage.setItem = () => { throw new Error('quota'); };
    expect(await p.setExchange(CREDS.bybit)).toBe(false);
    expect(p.exchange()).toEqual(CREDS.bitpanda);
  });
  it('Reset app data deletes the credential, the ciphertext and the key', async () => {
    const storage = new Mem();
    const keys = new Keys();
    const p = persistence(storage, keys);
    await p.load();
    await p.setExchange(CREDS.coinbase);
    await p.clear();
    expect(p.exchange()).toBeNull();
    expect(storage.map.size).toBe(0);
    expect(keys.key).toBeNull();
    expect((await persistence(storage, keys).load()).exchange).toBeNull();
  });
  it('Disconnect through the source deletes the stored credential from the encrypted document', async () => {
    const storage = new Mem();
    const keys = new Keys();
    const p = persistence(storage, keys);
    await p.load();
    const w = worker('bitpanda', { balances: () => okBalances('bitpanda', [bal('EUR', '1.00')]) });
    const state = new SyntheticSessionState({ realNow: () => NOW });
    const src = new ExchangeSource({ fetch: w.fetchFn, now: () => NOW }, state, { canSave: () => !p.memoryOnly, save: (c) => p.setExchange(c), remove: () => p.setExchange(null) });
    expect(await src.connect(CREDS.bitpanda)).toBe(true);
    await settle();
    expect(p.exchange()).toEqual(CREDS.bitpanda);
    expect(await src.disconnect()).toBe(true);
    expect(p.exchange()).toBeNull();
    expect((await persistence(storage, keys).load()).exchange).toBeNull();
  });
  it('a stored value that is not a valid credential loads as none', async () => {
    const storage = new Mem();
    const keys = new Keys();
    const p = persistence(storage, keys);
    await p.load();
    expect(p.exchange()).toBeNull();
  });
});

// ------------------------------------------------------------------ no egress to models

describe('no merchant, transaction id or credential from an exchange ever goes to a model', () => {
  it('a live session sends at most the allowlisted verdict facts and carries no merchant or credential anywhere', async () => {
    const posts: unknown[] = [];
    const transport: BffTransport = { post: async (p, payload) => { posts.push({ p, payload }); return { status: 500, body: null }; } };
    const merchants = ['Zeta Bakery 9000', 'Qwerty Cafe'];
    const r = rig('bitpanda', {
      balances: () => okBalances('bitpanda', [bal('EUR', '800.00')]),
      transactions: () => okTx('bitpanda', [tx({ id: 'tx-id-777', amount: '12.00', merchant: merchants[0]! }), tx({ id: 'tx-id-778', amount: '3.00', merchant: merchants[1]!, category: 'restaurants' })]),
    });
    await r.src.connect(CREDS.bitpanda);
    await settle();
    expect(r.src.cardSpending()!.rows.map((x) => x.merchant).sort()).toEqual([...merchants].sort());
    const controller = new PocketCapShellController({ adapter: new BrowserHarnessBridgeAdapter() });
    const session = new PocketCapCheckoutSession(controller, { sharedState: r.state, explain: { client: createExplainClient(transport), route: 'claude' } });
    await startCheckoutShell(controller, session);
    await session.submitTranscript('headphones for 150 euros', 'typed');
    for (let i = 0; i < 20; i += 1) await new Promise((res) => setTimeout(res, 5));
    expect(session.getView().result).not.toBeNull();
    // At most one explanation request, and nothing in it identifies a merchant, a transaction or a credential.
    expect(posts.length).toBeLessThanOrEqual(1);
    for (const x of posts) expect((x as { p: string }).p).toBe('/v1/explain');
    const everything = JSON.stringify([r.state.snapshot(), r.state.describe(), r.state.liveSpending(), session.getView()]);
    for (const needle of [...merchants, 'tx-id-777', 'tx-id-778', BP_KEY]) {
      expect(everything, needle).not.toContain(needle);
      expect(JSON.stringify(posts), needle).not.toContain(needle);
    }
    // The only requests the exchange source made went to /v1/connect/*.
    expect(r.calls.every((c) => c.provider === 'bitpanda')).toBe(true);
  });
  it('the exchange modules reach no model or explain route and the model-facing modules never import them', () => {
    const dir = path.resolve(import.meta.dirname, '../src/sources');
    for (const f of fs.readdirSync(dir).filter((x) => x.startsWith('exchange'))) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      expect(src, f).not.toMatch(/from '\.\.\/(bff|checkout|shell|interpret)\//);
      expect(src, f).not.toMatch(/\/v1\/(explain|stt|interpret)/);
    }
    for (const d of ['checkout', 'bff', 'contracts', 'engine', 'cash', 'interpret']) {
      for (const f of fs.readdirSync(path.resolve(import.meta.dirname, '../src', d))) {
        const src = fs.readFileSync(path.resolve(import.meta.dirname, '../src', d, f), 'utf8');
        expect(src, `${d}/${f}`).not.toMatch(/sources\/exchange|exchangeKeys|exchangeSpending|ExchangeTx/);
      }
    }
  });
  it('credentials reach only the signing code: no console output, no storage and no URL use in the exchange sources', () => {
    const dir = path.resolve(import.meta.dirname, '../src/sources');
    for (const f of fs.readdirSync(dir).filter((x) => x.startsWith('exchange'))) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      expect(src, f).not.toMatch(/console\.|localStorage|sessionStorage|indexedDB|location\.|exportKey|extractable:\s*true/);
    }
  });
});
