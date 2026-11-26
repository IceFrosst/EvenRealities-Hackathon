import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { DailyCap } from '../src/index.ts';
import type { Env } from '../src/index.ts';
import { bitpandaBalances, cleanText, decimal, isoDate } from '../src/connect.ts';
import {
  bybitSignPayload, canonicalRequest, coinbaseJwtUri, filterSignedHeaders, validateQuery,
} from '../src/shared/connectors.mjs';
import { ORIGIN, makeEnv, post } from './helpers.ts';

afterEach(() => vi.restoreAllMocks());

const JWT = 'Bearer eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJrIn0.c2lnbmF0dXJlU0VDUkVU';
const BP_KEY = 'bp_SECRET_KEY_123456';
const BY_SIGN = 'a'.repeat(64);
const bpH = { 'X-Api-Key': BP_KEY };
const cbH = { Authorization: JWT };
const byH = { 'X-BAPI-API-KEY': 'ABCDEF123456', 'X-BAPI-SIGN': BY_SIGN, 'X-BAPI-TIMESTAMP': '1700000000000', 'X-BAPI-RECV-WINDOW': '5000' };
const UUID = '2bbf394c-193b-5b2a-9155-3b4732659ede';

function envWithHits(over: Partial<Env> = {}) {
  const hits: string[] = [];
  const ns = {
    idFromName: () => ({}),
    get: () => ({ fetch: async (_u: string, init: RequestInit) => { hits.push(JSON.parse(init.body as string).kind); return Response.json({ allowed: true }); } }),
  } as unknown as DurableObjectNamespace;
  return { env: makeEnv({ DAILY_CAP: ns, ...over }), hits };
}
const call = (p: string, op: string, body: unknown, env: Env, headers: Record<string, string> = {}) =>
  worker.fetch(post(`/v1/connect/${p}/${op}`, body, headers), env);
const mockFetch = (res: () => Response | Promise<Response>) => vi.spyOn(globalThis, 'fetch').mockImplementation(async () => res());
const lastCall = (f: ReturnType<typeof vi.spyOn>) => {
  const [url, init] = f.mock.calls.at(-1)! as [string, RequestInit];
  return { url, init, headers: init.headers as Record<string, string> };
};

const bpKey = (scopes: string[]) => Response.json({ data: { label: 'x', short_token: 'abcd', scopes, status: 'ACTIVE', expires_at: '2027-01-01T00:00:00Z', allowed_ips: null } });
const bpTx = (o: Record<string, unknown> = {}) => ({
  transaction_id: 't-1', card_id: 'CARD-ID-SECRET', card_chain_id: 'c', type: 'DEBIT', status: 'APPROVED', decline_reason: null,
  merchant_name: 'Caf\u00e9\u202e Rio', time: '2026-10-21T14:58:08.875Z', amount: 12.5, currency: { currency_id: 'u', symbol: 'EUR', name: 'Euro' },
  asset_amount: 0.0001, asset: { asset_id: 'a', symbol: 'BTC', name: 'Bitcoin' }, cashback_amount: 0.1, ...o,
});

describe('shared helper', () => {
  it('builds pinned canonical requests', () => {
    expect(canonicalRequest('bitpanda', 'transactions', { query: { limit: 10, cursor: 'abc', from: '2026-01-01T00:00:00Z' } }).url)
      .toBe('https://api.public.bitpanda.com/v1/cards/transactions?page_size=10&cursor=abc&from=2026-01-01T00%3A00%3A00Z');
    const cb = canonicalRequest('coinbase', 'transactions', { query: { accountId: UUID.toUpperCase(), cursor: 'x1' } });
    expect(cb.url).toBe(`https://api.coinbase.com/v2/accounts/${UUID}/transactions?limit=25&starting_after=x1`);
    expect(coinbaseJwtUri(cb)).toBe(`GET api.coinbase.com/v2/accounts/${UUID}/transactions`);
    const by = canonicalRequest('bybit', 'transactions', { region: 'eu', query: { page: 2, limit: 50 } });
    expect(by.host).toBe('api.bybit.eu');
    expect(by.body).toBe('{"page":2,"limit":50,"type":"SIDE_QUERY_AUTH_ALL"}');
    expect(bybitSignPayload(by, '1', 'K', '5000')).toBe('1K5000{"page":2,"limit":50,"type":"SIDE_QUERY_AUTH_ALL"}');
    const bal = canonicalRequest('bybit', 'balances');
    expect(bybitSignPayload(bal, '1', 'K', '5000')).toBe('1K5000accountType=FUND');
    expect(canonicalRequest('bybit', 'verify').url).toBe('https://api.bybit.com/v5/user/query-api');
    expect(canonicalRequest('coinbase', 'verify').path).toBe('/api/v3/brokerage/key_permissions');
  });
  it('is deterministic and rejects bad input', () => {
    const a = canonicalRequest('bybit', 'transactions', { query: { limit: 5, page: 3, to: '2026-02-01T00:00:00Z', from: '2026-01-01T00:00:00Z' } });
    expect(canonicalRequest('bybit', 'transactions', { query: { from: '2026-01-01T00:00:00Z', page: 3, to: '2026-02-01T00:00:00Z', limit: 5 } })).toEqual(a);
    for (const q of [{ limit: 0 }, { limit: 101 }, { page: 51 }, { page: 1.5 }, { cursor: 'a b' }, { cursor: '../x' }, { from: '2026-13-01T00:00:00Z' },
      { from: '2026-02-31T00:00:00Z' }, { from: '2026-02-01T00:00:00Z', to: '2026-01-01T00:00:00Z' }, { host: 'evil' }, { path: '/x' }, { accountId: '../../v2/user' }]) {
      expect(() => validateQuery(q)).toThrow();
    }
    expect(() => canonicalRequest('coinbase', 'transactions')).toThrow();
    expect(() => canonicalRequest('bybit', 'verify', { region: 'evil' as 'eu' })).toThrow();
    expect(() => canonicalRequest('bitpanda', 'verify', { region: 'eu' })).toThrow();
    expect(() => canonicalRequest('evil' as 'bybit', 'verify')).toThrow();
  });
  it('filters headers by allowlist', () => {
    expect(filterSignedHeaders('bitpanda', { 'x-api-key': BP_KEY, cookie: 'x', host: 'evil' })).toEqual({ 'x-api-key': BP_KEY });
    expect(filterSignedHeaders('bitpanda', {})).toBeNull();
    expect(filterSignedHeaders('bitpanda', { 'x-api-key': 'bad\r\nx: y' })).toBeNull();
    expect(filterSignedHeaders('coinbase', { authorization: 'Bearer notajwt' })).toBeNull();
    expect(filterSignedHeaders('bybit', { ...byH, 'X-BAPI-SIGN': 'zz' })).toBeNull();
  });
});

describe('routing, CORS, counter', () => {
  it('only POST, origin-checked, CORS echoed only for allowed origins', async () => {
    const { env } = envWithHits();
    expect((await worker.fetch(new Request('https://w.test/v1/connect/bitpanda/verify'), env)).status).toBe(405);
    expect((await worker.fetch(new Request('https://w.test/v1/connect/other/verify', { method: 'POST' }), env)).status).toBe(404);
    expect((await worker.fetch(new Request('https://w.test/v1/connect/bitpanda/evil', { method: 'POST' }), env)).status).toBe(404);
    const bad = await call('bitpanda', 'verify', { signedHeaders: bpH }, env, { origin: 'https://evil.example' });
    expect(bad.status).toBe(403);
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
    const f = mockFetch(() => bpKey(['balance']));
    const ok = await call('bitpanda', 'verify', { signedHeaders: bpH }, env, { origin: ORIGIN });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(ok.headers.get('access-control-allow-credentials')).toBeNull();
    expect(f).toHaveBeenCalledTimes(1);
    const pre = await worker.fetch(new Request('https://w.test/v1/connect/bybit/verify', { method: 'OPTIONS', headers: { origin: ORIGIN } }), env);
    expect(pre.status).toBe(204);
  });
  it('uses the separate connect counter and honours the cap', async () => {
    const { env, hits } = envWithHits();
    mockFetch(() => bpKey(['balance']));
    await call('bitpanda', 'verify', { signedHeaders: bpH }, env);
    expect(hits).toEqual(['connect']);
    const capped = makeEnv({ capAllowed: false });
    const f = mockFetch(() => bpKey(['balance']));
    f.mockClear();
    const r = await call('bitpanda', 'verify', { signedHeaders: bpH }, capped);
    expect(r.status).toBe(429);
    expect(f).not.toHaveBeenCalled();
    const limited = makeEnv({ RATE_LIMITER: { limit: async () => ({ success: false }) } });
    expect((await call('bitpanda', 'verify', { signedHeaders: bpH }, limited)).status).toBe(429);
  });
  it('DailyCap keeps c:connect separate from c:openai', async () => {
    const store = new Map<string, unknown>();
    const dc = new DailyCap({ storage: { get: async (k: string) => store.get(k), put: async (k: string, v: unknown) => { store.set(k, v); } } } as unknown as DurableObjectState);
    const hit = async (kind: string) => (await (await dc.fetch(new Request('https://cap/hit', { method: 'POST', body: JSON.stringify({ cap: 1, kind }) }))).json()) as { allowed: boolean };
    expect((await hit('connect')).allowed).toBe(true);
    expect((await hit('connect')).allowed).toBe(false);
    expect((await hit('openai')).allowed).toBe(true);
    expect([...store.keys()].sort()).toEqual(['c:connect', 'c:openai']);
  });
  it('validates the body without echoing it', async () => {
    const { env, hits } = envWithHits();
    const f = mockFetch(() => bpKey(['balance']));
    for (const b of [{}, { signedHeaders: bpH, extra: 1 }, { signedHeaders: bpH, region: 'eu' }, { signedHeaders: bpH, query: { host: 'evil.test' } }, '[]', 'nope']) {
      const r = await call('bitpanda', 'transactions', b, env);
      expect(r.status).toBe(400);
      expect(await r.json()).toEqual({ error: 'invalid_request' });
    }
    expect((await call('bybit', 'verify', { signedHeaders: byH, region: 'mars' }, env)).status).toBe(400);
    expect((await call('coinbase', 'transactions', { signedHeaders: cbH }, env)).status).toBe(400); // accountId required
    expect((await call('bitpanda', 'verify', 'x'.repeat(9000), env)).status).toBe(413);
    expect(f).not.toHaveBeenCalled();
    expect(hits).toEqual([]);
  });
});

describe('Bitpanda', () => {
  it('verify: accepts read scopes only', async () => {
    const { env } = envWithHits();
    const f = mockFetch(() => bpKey(['Balance', 'transaction']));
    const r = await call('bitpanda', 'verify', { signedHeaders: bpH }, env);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ provider: 'bitpanda', readOnly: true, scopes: ['balance', 'transaction'], expiresAt: '2027-01-01T00:00:00.000Z' });
    const { url, init, headers } = lastCall(f);
    expect(url).toBe('https://api.public.bitpanda.com/v1/api-keys/current');
    expect(init.method).toBe('GET');
    expect(init.redirect).toBe('manual');
    expect(headers['x-api-key']).toBe(BP_KEY);
    for (const scopes of [['balance', 'trading-write'], ['trading'], ['earn-write'], ['balance', 'weird'], []]) {
      mockFetch(() => bpKey(scopes));
      const bad = await call('bitpanda', 'verify', { signedHeaders: bpH }, env);
      expect(bad.status).toBe(403);
      expect(await bad.json()).toEqual({ error: 'scope_not_allowed' });
    }
  });
  it('drops extra headers and builds a pinned URL', async () => {
    const { env } = envWithHits();
    const f = mockFetch(() => Response.json({ data: [], next_cursor: null, has_next_page: false }));
    const r = await call('bitpanda', 'transactions', {
      signedHeaders: { ...bpH, Cookie: 'c=1', Host: 'evil.test', 'X-Forwarded-For': '1.1.1.1' },
      query: { limit: 10, cursor: 'cur_1', from: '2026-01-01T00:00:00Z' },
    }, env);
    expect(r.status).toBe(200);
    const { url, headers } = lastCall(f);
    expect(url).toBe('https://api.public.bitpanda.com/v1/cards/transactions?page_size=10&cursor=cur_1&from=2026-01-01T00%3A00%3A00Z');
    expect(Object.keys(headers).sort()).toEqual(['accept', 'x-api-key']);
  });
  it('normalises, sanitises and drops sensitive fields', async () => {
    const { env } = envWithHits();
    mockFetch(() => Response.json({
      data: [bpTx(), bpTx({ transaction_id: 't-2', type: 'CREDIT', status: 'PENDING', amount: '3.00' }),
        bpTx({ transaction_id: 't-3', status: 'DECLINED' }), bpTx({ transaction_id: 't-4', status: 'CANCELED' }),
        bpTx({ transaction_id: 't-5', type: 'WEIRD', status: 'NEW' }), bpTx({ transaction_id: 't-6', merchant_name: 'A'.repeat(200) + '\u0000' })],
      next_cursor: 'next_1', has_next_page: true,
    }));
    const body = (await (await call('bitpanda', 'transactions', { signedHeaders: bpH }, env)).json()) as any;
    const t = body.transactions;
    expect(t[0]).toEqual({ id: 't-1', date: '2026-10-21T14:58:08.875Z', kind: 'card_spend', status: 'settled', amount: '12.5', currency: 'EUR', merchant: 'Caf\u00e9 Rio', category: null });
    expect(t[1]).toMatchObject({ kind: 'refund', status: 'pending', amount: '3.00' });
    expect(t[2]).toMatchObject({ kind: 'card_spend', status: 'declined' });
    expect(t[3].status).toBe('other');
    expect(t[4]).toMatchObject({ kind: 'other', status: 'other' });
    expect(Array.from(t[5].merchant).length).toBe(80);
    expect(body.nextCursor).toBe('next_1');
    expect(JSON.stringify(body)).not.toMatch(/CARD-ID-SECRET|card_id|asset|cashback/);
  });
  it('rejects malformed upstream rows and bad cursors', async () => {
    const { env } = envWithHits();
    for (const bad of [{ amount: '1e5' }, { amount: 'abc' }, { currency: { symbol: 'EU R' } }, { time: 'yesterday' }, { time: '2026-02-31T00:00:00Z' }]) {
      mockFetch(() => Response.json({ data: [bpTx(bad)], next_cursor: null, has_next_page: false }));
      expect((await call('bitpanda', 'transactions', { signedHeaders: bpH }, env)).status).toBe(502);
    }
    mockFetch(() => Response.json({ data: [], next_cursor: 'bad cursor!', has_next_page: true }));
    expect((await (await call('bitpanda', 'transactions', { signedHeaders: bpH }, env)).json() as any).nextCursor).toBeNull();
  });
  it('balances: only fiat/stable entries with a resolvable symbol', () => {
    const rows = bitpandaBalances({ data: [
      { currency: { symbol: 'EUR' }, balance: { value: '10.50' }, available_balance: { value: '9.00' } },
      { symbol: 'BTC', balance: { value: '1' }, available_balance: { value: '1' } },
      { asset_id: 'x', balance: { value: '1' }, available_balance: { value: '1' } },
      { symbol: 'USDC', balance: { value: '1e3' }, available_balance: { value: '1' } },
    ] }, 'T');
    expect(rows).toEqual([{ currency: 'EUR', available: '9.00', total: '10.50', fetchedAt: 'T' }]);
  });
  it('maps upstream 401 and 5xx', async () => {
    const { env } = envWithHits();
    mockFetch(() => new Response('{}', { status: 401 }));
    expect((await call('bitpanda', 'balances', { signedHeaders: bpH }, env)).status).toBe(401);
    mockFetch(() => new Response('{}', { status: 502 }));
    expect((await call('bitpanda', 'balances', { signedHeaders: bpH }, env)).status).toBe(502);
    mockFetch(() => new Response(null, { status: 302, headers: { location: 'https://evil.test' } }));
    expect((await call('bitpanda', 'balances', { signedHeaders: bpH }, env)).status).toBe(502);
  });
});

describe('Coinbase', () => {
  const perms = (o: Record<string, unknown>) => Response.json({ can_view: true, can_trade: false, can_transfer: false, portfolio_uuid: 'p', portfolio_type: 'DEFAULT', ...o });
  it('verify: view-only accepted, trade/transfer/no-view rejected', async () => {
    const { env } = envWithHits();
    const f = mockFetch(() => perms({}));
    const ok = await call('coinbase', 'verify', { signedHeaders: cbH }, env);
    expect(await ok.json()).toMatchObject({ provider: 'coinbase', readOnly: true, scopes: ['view'] });
    const { url, headers } = lastCall(f);
    expect(url).toBe('https://api.coinbase.com/api/v3/brokerage/key_permissions');
    expect(headers.authorization).toBe(JWT);
    for (const o of [{ can_trade: true }, { can_transfer: true }, { can_view: false }]) {
      mockFetch(() => perms(o));
      const r = await call('coinbase', 'verify', { signedHeaders: cbH }, env);
      expect(r.status).toBe(403);
      expect(await r.json()).toEqual({ error: 'scope_not_allowed' });
    }
    mockFetch(() => Response.json({ can_view: true }));
    expect((await call('coinbase', 'verify', { signedHeaders: cbH }, env)).status).toBe(502);
  });
  it('balances: fiat/stable only, cursor from next_uri, ids dropped', async () => {
    const { env } = envWithHits();
    const f = mockFetch(() => Response.json({
      pagination: { next_uri: '/v2/accounts?&limit=25&starting_after=abc-123' },
      data: [
        { id: 'ACCT-SECRET', name: 'My Wallet', type: 'fiat', currency: { code: 'EUR', type: 'fiat' }, balance: { amount: '12.30', currency: 'EUR' } },
        { id: 'a2', type: 'wallet', currency: { code: 'USDC', type: 'crypto' }, balance: { amount: '5.5', currency: 'USDC' } },
        { id: 'a3', type: 'wallet', currency: { code: 'BTC', type: 'crypto' }, balance: { amount: '1', currency: 'BTC' } },
      ],
    }));
    const body = (await (await call('coinbase', 'balances', { signedHeaders: cbH, query: { limit: 50 } }, env)).json()) as any;
    expect(lastCall(f).url).toBe('https://api.coinbase.com/v2/accounts?limit=50');
    expect(body.balances.map((b: any) => [b.currency, b.available, b.total])).toEqual([['EUR', '12.30', '12.30'], ['USDC', '5.5', '5.5']]);
    expect(body.nextCursor).toBe('abc-123');
    expect(JSON.stringify(body)).not.toMatch(/ACCT-SECRET|My Wallet/);
  });
  it('transactions: pinned account path, defensive card mapping', async () => {
    const { env } = envWithHits();
    const f = mockFetch(() => Response.json({
      pagination: { next_uri: null },
      data: [
        { id: 'c1', type: 'card_spend', status: 'completed', created_at: '2026-10-01T10:00:00Z', native_amount: { amount: '-4.20', currency: 'EUR' }, amount: { amount: '-0.0001', currency: 'BTC' }, merchant: { name: 'Bar\u200b X', mcc: '5814', category: 'Dining Out' } },
        { id: 'c2', type: 'send', status: 'pending', created_at: '2026-10-01T10:00:00Z', amount: { amount: '-1', currency: 'USDC' }, to: { address: '0xabc' }, network: { hash: '0xdead' } },
        { id: 'c3', type: 'fiat_deposit', status: 'completed', created_at: '2026-10-01T10:00:00Z', native_amount: { amount: '50', currency: 'EUR' }, amount: { amount: '50', currency: 'EUR' } },
        { id: 'c4', type: 'brand_new_type', status: 'whatever', created_at: '2026-10-01T10:00:00Z', amount: { amount: '-2', currency: 'EUR' }, details: { title: 'Sneaky merchant' } },
        { id: 'c5', type: 'tx', status: 'failed', created_at: '2026-10-01T10:00:00Z', amount: { amount: '2', currency: 'EUR' } },
      ],
    }));
    const r = await call('coinbase', 'transactions', { signedHeaders: cbH, query: { accountId: UUID, cursor: 'zz1' } }, env);
    expect(lastCall(f).url).toBe(`https://api.coinbase.com/v2/accounts/${UUID}/transactions?limit=25&starting_after=zz1`);
    const body = (await r.json()) as any;
    expect(body.transactions[0]).toEqual({ id: 'c1', date: '2026-10-01T10:00:00.000Z', kind: 'card_spend', status: 'settled', amount: '4.20', currency: 'EUR', merchant: 'Bar X', category: 'dining_out', mcc: '5814' });
    expect(body.transactions[1]).toMatchObject({ kind: 'transfer', status: 'pending', merchant: '', currency: 'USDC' });
    expect(body.transactions[2]).toMatchObject({ kind: 'topup', status: 'settled' });
    expect(body.transactions[3]).toMatchObject({ kind: 'other', status: 'other', merchant: '' });
    expect(body.transactions[4]).toMatchObject({ kind: 'other', status: 'declined' });
    expect(JSON.stringify(body)).not.toMatch(/0xabc|0xdead/);
    expect(body.nextCursor).toBeNull();
  });
});

describe('Bybit', () => {
  const info = (readOnly: unknown, permissions: Record<string, unknown>) =>
    Response.json({ retCode: 0, retMsg: '', result: { readOnly, permissions, apiKey: 'K', secret: '', expiredAt: '2027-01-01T00:00:00Z', ips: ['1.1.1.1'] } });
  it('verify accepts readOnly with Wallet/BitCard only', async () => {
    const { env } = envWithHits();
    const f = mockFetch(() => info(1, { Wallet: ['AccountTransfer'], BitCard: ['BitCard'], Spot: [], ContractTrade: [] }));
    const r = await call('bybit', 'verify', { signedHeaders: byH, region: 'eu' }, env);
    expect(await r.json()).toMatchObject({ provider: 'bybit', readOnly: true, scopes: ['bitcard', 'wallet'] });
    const { url, headers, init } = lastCall(f);
    expect(url).toBe('https://api.bybit.eu/v5/user/query-api');
    expect(init.method).toBe('GET');
    expect(headers['x-bapi-sign']).toBe(BY_SIGN);
    expect(headers['x-bapi-timestamp']).toBe('1700000000000');
    for (const [ro, p] of [[0, { BitCard: ['BitCard'] }], [1, { Spot: ['SpotTrade'] }], [1, { Wallet: ['Withdraw'] }], [1, { Wallet: ['AccountTransfer', 'Withdraw'] }],
      [1, { Earn: ['Earn'] }], [1, { BitCard: ['BitCard', 'Other'] }], [1, { Unknown: ['X'] }]] as const) {
      mockFetch(() => info(ro, p));
      const bad = await call('bybit', 'verify', { signedHeaders: byH }, env);
      expect(bad.status).toBe(403);
      expect(await bad.json()).toEqual({ error: 'scope_not_allowed' });
    }
    mockFetch(() => info('1', { BitCard: ['BitCard'] }));
    expect((await call('bybit', 'verify', { signedHeaders: byH }, env)).status).toBe(502);
  });
  it('defaults to the global host; extra headers dropped; retCode auth failure -> 401', async () => {
    const { env } = envWithHits();
    const f = mockFetch(() => Response.json({ retCode: 10004, retMsg: 'error sign!' }));
    const r = await call('bybit', 'balances', { signedHeaders: { ...byH, 'X-Referer': 'x', cookie: 'y' } }, env);
    expect(r.status).toBe(401);
    const { url, headers } = lastCall(f);
    expect(url).toBe('https://api.bybit.com/v5/asset/transfer/query-account-coins-balance?accountType=FUND');
    expect(Object.keys(headers).sort()).toEqual(['accept', 'x-bapi-api-key', 'x-bapi-recv-window', 'x-bapi-sign', 'x-bapi-timestamp']);
  });
  it('balances: fiat/stable only', async () => {
    const { env } = envWithHits();
    mockFetch(() => Response.json({ retCode: 0, result: { accountType: 'FUND', memberId: 'UID-SECRET', balance: [
      { coin: 'USDT', walletBalance: '10.5', transferBalance: '10', bonus: '0' }, { coin: 'EUR', walletBalance: '1', transferBalance: '1' }, { coin: 'BTC', walletBalance: '1', transferBalance: '1' } ] } }));
    const body = (await (await call('bybit', 'balances', { signedHeaders: byH }, env)).json()) as any;
    expect(body.balances.map((b: any) => [b.currency, b.available, b.total])).toEqual([['USDT', '10', '10.5'], ['EUR', '1', '1']]);
    expect(JSON.stringify(body)).not.toContain('UID-SECRET');
  });
  it('transactions: POST with the exact signed body; normalises; paginates', async () => {
    const { env } = envWithHits();
    const row = (o: Record<string, unknown>) => ({
      pan4: '1234', pan6: '456789', tradeStatus: '1', side: '3', basicAmount: '101.50', basicCurrency: 'USD', txnCreate: 1672211918471, merchName: 'Amazon\u2028',
      txnId: 'TXN1', uid: 100001, orderNo: 'ORD1', status: '1', mccCode: '5411', merchCategoryDesc: 'Grocery Stores', ...o });
    const f = mockFetch(() => Response.json({ retCode: 0, result: { pageSize: 3, pageNo: 2, totalCount: 10, data: [
      row({}), row({ txnId: 'TXN1' }), row({ txnId: 'T2', side: '5', tradeStatus: '0' }), row({ txnId: 'T3', side: '2' }), row({ txnId: 'T4', side: '99', tradeStatus: '2' }),
      row({ txnId: 'T5', tradeStatus: '2' }), row({ txnId: 'T6', mccCode: 'abcd' }) ] } }));
    const r = await call('bybit', 'transactions', { signedHeaders: byH, region: 'global', query: { page: 2, limit: 3, from: '2026-01-01T00:00:00Z' } }, env);
    const { url, init, headers } = lastCall(f);
    expect(url).toBe('https://api.bybit.com/v5/card/transaction/query-asset-records');
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"page":2,"limit":3,"type":"SIDE_QUERY_AUTH_ALL","createBeginTime":1767225600000}');
    expect(headers['content-type']).toBe('application/json');
    const body = (await r.json()) as any;
    expect(body.transactions).toHaveLength(6); // TXN1 deduped
    expect(body.transactions[0]).toEqual({ id: 'TXN1', date: '2022-12-28T07:18:38.471Z', kind: 'card_spend', status: 'settled', amount: '101.50', currency: 'USD', merchant: 'Amazon', category: 'grocery_stores', mcc: '5411' });
    expect(body.transactions[1]).toMatchObject({ kind: 'refund', status: 'pending' });
    expect(body.transactions[2]).toMatchObject({ kind: 'other', status: 'other' });
    expect(body.transactions[3]).toMatchObject({ kind: 'other', status: 'other' });
    expect(body.transactions[4]).toMatchObject({ kind: 'card_spend', status: 'declined' });
    expect(body.transactions[5].mcc).toBeUndefined();
    expect(body.nextPage).toBe(3);
    expect(JSON.stringify(body)).not.toMatch(/1234|456789|ORD1|100001/);
  });
  it('pagination ends on the last page and never exceeds the bound', async () => {
    const { env } = envWithHits();
    mockFetch(() => Response.json({ retCode: 0, result: { pageSize: 100, pageNo: 1, totalCount: 100, data: [] } }));
    expect(((await (await call('bybit', 'transactions', { signedHeaders: byH }, env)).json()) as any).nextPage).toBeNull();
    mockFetch(() => Response.json({ retCode: 0, result: { pageSize: 1, pageNo: 50, totalCount: 9999, data: [] } }));
    expect(((await (await call('bybit', 'transactions', { signedHeaders: byH, query: { page: 50 } }, env)).json()) as any).nextPage).toBeNull();
  });
});

describe('limits, timeouts, secrets', () => {
  it('maps timeouts and network errors; no redirects; GET only except pinned Bybit POST', async () => {
    const { env } = envWithHits();
    const f = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new DOMException('t', 'TimeoutError'));
    expect((await call('bitpanda', 'balances', { signedHeaders: bpH }, env)).status).toBe(504);
    expect(lastCall(f).init.signal).toBeInstanceOf(AbortSignal);
    f.mockRejectedValue(new TypeError('boom'));
    expect((await call('coinbase', 'verify', { signedHeaders: cbH }, env)).status).toBe(502);
    for (const [p, h] of [['bitpanda', bpH], ['coinbase', cbH], ['bybit', byH]] as const) {
      f.mockResolvedValue(Response.json({}));
      await call(p, 'verify', { signedHeaders: h }, env);
      expect(lastCall(f).init.method).toBe('GET');
      expect(lastCall(f).init.redirect).toBe('manual');
    }
  });
  it('enforces the streamed upstream byte cap', async () => {
    const { env } = envWithHits();
    const big = 'x'.repeat(300 * 1024);
    mockFetch(() => new Response(`{"data":[],"pad":"${big}"}`));
    expect((await call('bitpanda', 'balances', { signedHeaders: bpH }, env)).status).toBe(502);
  });
  it('never logs or echoes secrets', async () => {
    const { env } = envWithHits();
    const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    const responses: string[] = [];
    for (const [p, h, up] of [['bitpanda', bpH, () => bpKey(['balance'])], ['coinbase', cbH, () => Response.json({ can_view: true, can_trade: true, can_transfer: false })],
      ['bybit', byH, () => new Response('{}', { status: 500 })]] as const) {
      mockFetch(up);
      const r = await call(p, 'verify', { signedHeaders: h }, env);
      responses.push(await r.text(), JSON.stringify([...r.headers]));
    }
    mockFetch(() => new Response('{}', { status: 500 }));
    const bad = await call('bitpanda', 'verify', { signedHeaders: { 'x-api-key': BP_KEY, extra: 'SECRET' } }, env);
    responses.push(await bad.text());
    const all = JSON.stringify([spies.map((s) => s.mock.calls), responses]);
    for (const s of [BP_KEY, JWT, 'c2lnbmF0dXJlU0VDUkVU', BY_SIGN, 'ABCDEF123456']) expect(all).not.toContain(s);
  });
  it('sanitiser helpers are strict', () => {
    expect(decimal('1.5')).toBe('1.5');
    expect(decimal(2.25)).toBe('2.25');
    for (const v of ['1e3', '1,5', ' 1', '', '1.', '.5', 1e21, NaN, null, {}, '9'.repeat(16)]) expect(decimal(v)).toBeNull();
    expect(cleanText('a\u200eb\u202ec\u2028d\u0007e\ud800', 80)).toBe('abcde');
    expect(Array.from(cleanText('\u{1F600}'.repeat(100), 80)).length).toBe(80);
    expect(isoDate('2026-02-31T00:00:00Z')).toBeNull();
    expect(isoDate(1672211918471)).toBe('2022-12-28T07:18:38.471Z');
    expect(isoDate('1999-01-01T00:00:00Z')).toBeNull();
  });
});
