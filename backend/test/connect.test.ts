import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { DailyCap } from '../src/index.ts';
import type { Env } from '../src/index.ts';
import {
  bitpandaBalances, bybitStatus, bybitTransactions, bybitVerify, cleanText, decimal, isoDate, parseConnectBody,
} from '../src/connect.ts';
import {
  bybitSignPayload, canonicalRequest, checkSignedHeaders, coinbaseJwtUri, filterSignedHeaders, validateQuery,
} from '../src/shared/connectors.mjs';
import type { ConnectOp, ConnectProvider } from '../src/shared/connectors.mjs';
import { connectUrl } from '../src/connectUrl.ts';
import { ORIGIN, makeEnv, post } from './helpers.ts';

afterEach(() => vi.restoreAllMocks());

const BP_KEY = 'bp_SECRET_KEY_123456';
const BY_SIGN = 'a'.repeat(64);
const BY_KEY = 'ABCDEF123456';
const T0 = Date.now(); // fixed per file so identical JWTs compare equal
const KID = 'organizations/o1/apiKeys/k1';
const JWT_SIG = 'c2lnbmF0dXJlU0VDUkVU';
const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
/** A Coinbase-style bearer JWT (unsigned placeholder signature) for the exact request (op, query). */
function jwtFor(op: ConnectOp, query: Record<string, unknown> = {}, claims: Record<string, unknown> = {}, head: Record<string, unknown> = {}, nowMs = T0) {
  const req = canonicalRequest('coinbase', op, { query });
  const now = Math.floor(nowMs / 1000);
  const h = { alg: 'ES256', kid: KID, nonce: 'abcdef0123456789', typ: 'JWT', ...head };
  const p = { sub: KID, iss: 'cdp', nbf: now, exp: now + 120, uri: coinbaseJwtUri(req), ...claims };
  return `Bearer ${b64u(h)}.${b64u(p)}.${JWT_SIG}`;
}
const JWT = jwtFor('verify');
const bpH = { 'X-Api-Key': BP_KEY };
const cbH = (op: ConnectOp = 'verify', query: Record<string, unknown> = {}) => ({ Authorization: jwtFor(op, query) });
const byH = (over: Record<string, string> = {}) => ({
  'X-BAPI-API-KEY': BY_KEY, 'X-BAPI-SIGN': BY_SIGN, 'X-BAPI-TIMESTAMP': String(Date.now()), 'X-BAPI-RECV-WINDOW': '5000', ...over,
});
const UUID = '2bbf394c-193b-5b2a-9155-3b4732659ede';
const ACCT = '9f1c2a3b-0000-4000-8000-123456789abc';

function envWithHits(over: Partial<Env> = {}) {
  const hits: string[] = [];
  const caps: number[] = [];
  const ns = {
    idFromName: () => ({}),
    get: () => ({ fetch: async (_u: string, init: RequestInit) => {
      const b = JSON.parse(init.body as string); hits.push(b.kind); caps.push(b.cap); return Response.json({ allowed: true });
    } }),
  } as unknown as DurableObjectNamespace;
  return { env: makeEnv({ DAILY_CAP: ns, ...over }), hits, caps };
}
const call = (p: string, op: string, body: unknown, env: Env, headers: Record<string, string> = {}) =>
  worker.fetch(post(`/v1/connect/${p}/${op}`, body, headers), env);
const mockFetch = (res: () => Response | Promise<Response>) => vi.spyOn(globalThis, 'fetch').mockImplementation(async () => res());
/** URL-routed fetch mock: permissions endpoints get `perm`, everything else `data`. */
const isPermUrl = (u: string) => /api-keys\/current|key_permissions|user\/query-api/.test(u);
const mockPair = (perm: () => Response, data: () => Response) => {
  const f = vi.spyOn(globalThis, 'fetch').mockImplementation(async (u) => (isPermUrl(String(u)) ? perm() : data()));
  f.mockClear(); // spyOn returns the same spy when already installed: start each scenario with a clean call log
  return f;
};
const mockBp = (data: () => Response, perm: () => Response = () => bpKey(['balance', 'transaction'])) => mockPair(perm, data);
const cbPerm = (o: Record<string, unknown> = {}) => Response.json({ can_view: true, can_trade: false, can_transfer: false, portfolio_uuid: 'p', portfolio_type: 'DEFAULT', ...o });
const mockCb = (data: () => Response, perm: () => Response = () => cbPerm()) => mockPair(perm, data);
const byInfo = (readOnly: unknown, permissions: Record<string, unknown>, apiKey: unknown = BY_KEY) =>
  Response.json({ retCode: 0, retMsg: '', result: { readOnly, permissions, apiKey, secret: '', expiredAt: '2027-01-01T00:00:00Z', ips: ['1.1.1.1'] } });
const mockBy = (data: () => Response, perm: () => Response = () => byInfo(1, { Wallet: ['AccountTransfer'], BitCard: ['BitCard'] })) => mockPair(perm, data);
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
    expect(connectUrl(canonicalRequest('bitpanda', 'transactions', { query: { limit: 10, cursor: 'abc', from: '2026-01-01T00:00:00Z' } })))
      .toBe('https://api.public.bitpanda.com/v1/cards/transactions?page_size=10&cursor=abc&from=2026-01-01T00%3A00%3A00Z');
    const cb = canonicalRequest('coinbase', 'transactions', { query: { accountId: UUID.toUpperCase(), cursor: 'x1' } });
    expect(connectUrl(cb)).toBe(`https://api.coinbase.com/v2/accounts/${UUID}/transactions?limit=25&starting_after=x1`);
    expect(coinbaseJwtUri(cb)).toBe(`GET api.coinbase.com/v2/accounts/${UUID}/transactions`);
    const by = canonicalRequest('bybit', 'transactions', { region: 'eu', query: { page: 2, limit: 50 } });
    expect(by.host).toBe('api.bybit.eu');
    expect(by.body).toBe('{"page":2,"limit":50,"type":"SIDE_QUERY_FINANCIAL_ALL"}');
    expect(bybitSignPayload(by, '1', 'K', '5000')).toBe('1K5000{"page":2,"limit":50,"type":"SIDE_QUERY_FINANCIAL_ALL"}');
    expect(canonicalRequest('bybit', 'transactions', { query: { type: 'SIDE_QUERY_FINANCIAL_REFUND' } }).body)
      .toBe('{"page":1,"limit":100,"type":"SIDE_QUERY_FINANCIAL_REFUND"}');
    expect(() => canonicalRequest('bybit', 'transactions', { query: { type: 'SIDE_QUERY_AUTH' as 'SIDE_QUERY_AUTH_ALL' } })).toThrow();
    expect(() => canonicalRequest('bitpanda', 'transactions', { query: { type: 'SIDE_QUERY_AUTH_ALL' } })).toThrow();
    const bal = canonicalRequest('bybit', 'balances');
    expect(bybitSignPayload(bal, '1', 'K', '5000')).toBe('1K5000accountType=FUND');
    expect(connectUrl(canonicalRequest('bybit', 'verify'))).toBe('https://api.bybit.com/v5/user/query-api');
    expect(canonicalRequest('coinbase', 'verify').path).toBe('/api/v3/brokerage/key_permissions');
  });
  it('exposes no url: the phone bundle gets the parts it signs, the full URL is built only on the server', () => {
    for (const [p, op, opts] of [
      ['bitpanda', 'verify', {}], ['bitpanda', 'transactions', { query: { limit: 5 } }],
      ['coinbase', 'balances', {}], ['coinbase', 'transactions', { query: { accountId: UUID } }],
      ['bybit', 'balances', { region: 'eu' }], ['bybit', 'transactions', {}],
    ] as [ConnectProvider, ConnectOp, Parameters<typeof canonicalRequest>[2]][]) {
      const req = canonicalRequest(p, op, opts);
      expect(Object.keys(req).sort()).toEqual(['body', 'host', 'method', 'path', 'queryString']);
      expect(req).not.toHaveProperty('url');
    }
  });
  it('the Worker calls the same upstream URL as before for every provider and operation', async () => {
    const { env } = envWithHits();
    const cases: [ConnectProvider, ConnectOp, Record<string, unknown>, string][] = [
      ['bitpanda', 'verify', { signedHeaders: bpH }, 'https://api.public.bitpanda.com/v1/api-keys/current'],
      ['bitpanda', 'balances', { signedHeaders: bpH }, 'https://api.public.bitpanda.com/v1/portfolio'],
      ['bitpanda', 'transactions', { signedHeaders: bpH, query: { limit: 10 } }, 'https://api.public.bitpanda.com/v1/cards/transactions?page_size=10'],
      ['coinbase', 'verify', { signedHeaders: cbH() }, 'https://api.coinbase.com/api/v3/brokerage/key_permissions'],
      ['coinbase', 'balances', { signedHeaders: cbH('balances'), verifyHeaders: cbH() }, 'https://api.coinbase.com/v2/accounts?limit=25'],
      ['coinbase', 'transactions', { signedHeaders: cbH('transactions', { accountId: UUID }), verifyHeaders: cbH(), query: { accountId: UUID } },
        `https://api.coinbase.com/v2/accounts/${UUID}/transactions?limit=25`],
      ['bybit', 'verify', { signedHeaders: byH() }, 'https://api.bybit.com/v5/user/query-api'],
      ['bybit', 'balances', { signedHeaders: byH(), verifyHeaders: byH(), region: 'eu' }, 'https://api.bybit.eu/v5/asset/transfer/query-account-coins-balance?accountType=FUND'],
      ['bybit', 'transactions', { signedHeaders: byH(), verifyHeaders: byH() }, 'https://api.bybit.com/v5/card/transaction/query-asset-records'],
    ];
    const VERIFY_URL = {
      bitpanda: 'https://api.public.bitpanda.com/v1/api-keys/current',
      coinbase: 'https://api.coinbase.com/api/v3/brokerage/key_permissions',
      bybit: 'https://api.bybit.com/v5/user/query-api',
    };
    const perms = {
      bitpanda: () => bpKey(['balance', 'transaction']),
      coinbase: () => cbPerm(),
      bybit: () => byInfo(1, { Wallet: ['AccountTransfer'], BitCard: ['BitCard'] }),
    };
    for (const [p, op, body, want] of cases) {
      // The data answer does not matter here (a 500 ends the request): only which URLs the Worker asked for, in order.
      const f = mockPair(op === 'verify' ? () => new Response('{}', { status: 500 }) : perms[p], () => new Response('{}', { status: 500 }));
      const res = await call(p, op, body, env);
      expect(res.status, `${p}/${op}`).toBe(502);
      const verifyUrl = body.region === 'eu' ? VERIFY_URL[p].replace('api.bybit.com', 'api.bybit.eu') : VERIFY_URL[p];
      // verify is one call; a data operation re-checks the key's permissions first, then asks for the data.
      expect(f.mock.calls.map((c: unknown[]) => String(c[0])), `${p}/${op}`).toEqual(op === 'verify' ? [want] : [verifyUrl, want]);
    }
  });
  it('is deterministic and rejects bad input', () => {
    const a = canonicalRequest('bybit', 'transactions', { query: { limit: 5, page: 3, to: '2026-02-01T00:00:00Z', from: '2026-01-01T00:00:00Z' } });
    expect(canonicalRequest('bybit', 'transactions', { query: { from: '2026-01-01T00:00:00Z', page: 3, to: '2026-02-01T00:00:00Z', limit: 5 } })).toEqual(a);
    for (const q of [{ limit: 0 }, { limit: 101 }, { page: 51 }, { page: 1.5 }, { cursor: 'a b' }, { cursor: 'a&b=c' }, { cursor: 'a#b' }, { from: '2026-13-01T00:00:00Z' },
      { from: '2026-02-31T00:00:00Z' }, { from: '2026-02-01T00:00:00Z', to: '2026-01-01T00:00:00Z' }, { host: 'evil' }, { path: '/x' }, { accountId: '../../v2/user' }]) {
      expect(() => validateQuery(q)).toThrow();
    }
    // standard-base64 cursors are allowed and are always percent-encoded into the query value
    expect(canonicalRequest('bitpanda', 'transactions', { query: { cursor: 'ab+/c==' } }).queryString).toBe('page_size=25&cursor=ab%2B%2Fc%3D%3D');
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
    expect(filterSignedHeaders('bybit', { ...byH(), 'X-BAPI-SIGN': 'zz' })).toBeNull();
  });
});

describe('routing, CORS, counter', () => {
  it('only POST; any origin is served and may read the answer (no credentials)', async () => {
    const { env } = envWithHits();
    expect((await worker.fetch(new Request('https://w.test/v1/connect/bitpanda/verify'), env)).status).toBe(405);
    expect((await worker.fetch(new Request('https://w.test/v1/connect/other/verify', { method: 'POST' }), env)).status).toBe(404);
    expect((await worker.fetch(new Request('https://w.test/v1/connect/bitpanda/evil', { method: 'POST' }), env)).status).toBe(404);
    const f = mockFetch(() => bpKey(['balance']));
    for (const origin of ['https://other.example', 'null', ORIGIN]) {
      f.mockClear();
      const ok = await call('bitpanda', 'verify', { signedHeaders: bpH }, env, { origin });
      expect(ok.status).toBe(200);
      expect(ok.headers.get('access-control-allow-origin')).toBe('*');
      expect(ok.headers.get('access-control-allow-credentials')).toBeNull();
      expect(f).toHaveBeenCalledTimes(1);
    }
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
    expect((await call('bybit', 'verify', { signedHeaders: byH(), region: 'mars' }, env)).status).toBe(400);
    expect((await call('coinbase', 'transactions', { signedHeaders: cbH() }, env)).status).toBe(400); // accountId required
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
    const f = mockBp(() => Response.json({ data: [], next_cursor: null, has_next_page: false }));
    const r = await call('bitpanda', 'transactions', {
      signedHeaders: { ...bpH, Cookie: 'c=1', Host: 'evil.test', 'X-Forwarded-For': '1.1.1.1' },
      query: { limit: 10, cursor: 'cur_1', from: '2026-01-01T00:00:00Z' },
    }, env);
    expect(r.status).toBe(200);
    const { url, headers } = lastCall(f);
    expect(url).toBe('https://api.public.bitpanda.com/v1/cards/transactions?page_size=10&cursor=cur_1&from=2026-01-01T00%3A00%3A00Z');
    expect(Object.keys(headers).sort()).toEqual(['accept', 'x-api-key']);
    expect(f.mock.calls.map((c: unknown[]) => String(c[0]))[0]).toBe('https://api.public.bitpanda.com/v1/api-keys/current'); // re-check first
  });
  it('normalises, sanitises and drops sensitive fields', async () => {
    const { env } = envWithHits();
    mockBp(() => Response.json({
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
      mockBp(() => Response.json({ data: [bpTx(bad)], next_cursor: null, has_next_page: false }));
      expect((await call('bitpanda', 'transactions', { signedHeaders: bpH }, env)).status).toBe(502);
    }
    mockBp(() => Response.json({ data: [], next_cursor: 'bad cursor!', has_next_page: true }));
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
  const perms = cbPerm;
  it('verify: view-only accepted, trade/transfer/no-view rejected', async () => {
    const { env } = envWithHits();
    const f = mockFetch(() => perms({}));
    const ok = await call('coinbase', 'verify', { signedHeaders: cbH() }, env);
    expect(await ok.json()).toMatchObject({ provider: 'coinbase', readOnly: true, scopes: ['view'] });
    const { url, headers } = lastCall(f);
    expect(url).toBe('https://api.coinbase.com/api/v3/brokerage/key_permissions');
    expect(headers.authorization).toBe(JWT);
    for (const o of [{ can_trade: true }, { can_transfer: true }, { can_view: false }]) {
      mockFetch(() => perms(o));
      const r = await call('coinbase', 'verify', { signedHeaders: cbH() }, env);
      expect(r.status).toBe(403);
      expect(await r.json()).toEqual({ error: 'scope_not_allowed' });
    }
    mockFetch(() => Response.json({ can_view: true }));
    expect((await call('coinbase', 'verify', { signedHeaders: cbH() }, env)).status).toBe(502);
  });
  it('balances: fiat/stable only, cursor from next_uri, ids dropped', async () => {
    const { env } = envWithHits();
    const f = mockCb(() => Response.json({
      pagination: { next_uri: '/v2/accounts?&limit=25&starting_after=abc-123' },
      data: [
        { id: ACCT, name: 'My Wallet', type: 'fiat', currency: { code: 'EUR', type: 'fiat' }, balance: { amount: '12.30', currency: 'EUR' } },
        { id: 'a2', type: 'wallet', currency: { code: 'USDC', type: 'crypto' }, balance: { amount: '5.5', currency: 'USDC' } },
        { id: 'a3', type: 'wallet', currency: { code: 'BTC', type: 'crypto' }, balance: { amount: '1', currency: 'BTC' } },
      ],
    }));
    const body = (await (await call('coinbase', 'balances', { signedHeaders: cbH('balances'), verifyHeaders: cbH(), query: { limit: 50 } }, env)).json()) as any;
    expect(lastCall(f).url).toBe('https://api.coinbase.com/v2/accounts?limit=50');
    expect(body.balances.map((b: any) => [b.currency, b.available, b.total])).toEqual([['EUR', '12.30', '12.30'], ['USDC', '5.5', '5.5']]);
    expect(body.balances[0].accountId).toBe(ACCT); // needed by the client for coinbase/transactions
    expect(body.balances[1].accountId).toBeUndefined(); // non-UUID id is never echoed
    expect(body.nextCursor).toBe('abc-123');
    expect(JSON.stringify(body)).not.toMatch(/My Wallet|"a2"/);
    expect(f.mock.calls.map((c: unknown[]) => String(c[0]))).toEqual(['https://api.coinbase.com/api/v3/brokerage/key_permissions', 'https://api.coinbase.com/v2/accounts?limit=50']);
  });
  it('transactions: pinned account path, defensive card mapping', async () => {
    const { env } = envWithHits();
    const f = mockCb(() => Response.json({
      pagination: { next_uri: null },
      data: [
        { id: 'c1', type: 'card_spend', status: 'completed', created_at: '2026-10-01T10:00:00Z', native_amount: { amount: '-4.20', currency: 'EUR' }, amount: { amount: '-0.0001', currency: 'BTC' }, merchant: { name: 'Bar\u200b X', mcc: '5814', category: 'Dining Out' } },
        { id: 'c2', type: 'send', status: 'pending', created_at: '2026-10-01T10:00:00Z', amount: { amount: '-1', currency: 'USDC' }, to: { address: '0xabc' }, network: { hash: '0xdead' } },
        { id: 'c3', type: 'fiat_deposit', status: 'completed', created_at: '2026-10-01T10:00:00Z', native_amount: { amount: '50', currency: 'EUR' }, amount: { amount: '50', currency: 'EUR' } },
        { id: 'c4', type: 'brand_new_type', status: 'whatever', created_at: '2026-10-01T10:00:00Z', amount: { amount: '-2', currency: 'EUR' }, details: { title: 'Sneaky merchant' } },
        { id: 'c5', type: 'tx', status: 'failed', created_at: '2026-10-01T10:00:00Z', amount: { amount: '2', currency: 'EUR' } },
      ],
    }));
    const r = await call('coinbase', 'transactions', { signedHeaders: cbH('transactions', { accountId: UUID }), verifyHeaders: cbH(), query: { accountId: UUID, cursor: 'zz1' } }, env);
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
  const info = byInfo;
  it('verify accepts readOnly with Wallet/BitCard only', async () => {
    const { env } = envWithHits();
    const f = mockFetch(() => info(1, { Wallet: ['AccountTransfer'], BitCard: ['BitCard'], Spot: [], ContractTrade: [] }));
    const r = await call('bybit', 'verify', { signedHeaders: byH(), region: 'eu' }, env);
    expect(await r.json()).toMatchObject({ provider: 'bybit', readOnly: true, scopes: ['bitcard', 'wallet'] });
    const { url, headers, init } = lastCall(f);
    expect(url).toBe('https://api.bybit.eu/v5/user/query-api');
    expect(init.method).toBe('GET');
    expect(headers['x-bapi-sign']).toBe(BY_SIGN);
    expect(headers['x-bapi-timestamp']).toMatch(/^\d{13}$/);
    for (const [ro, p] of [[0, { BitCard: ['BitCard'] }], [1, { Spot: ['SpotTrade'] }], [1, { Wallet: ['Withdraw'] }], [1, { Wallet: ['AccountTransfer', 'Withdraw'] }],
      [1, { Earn: ['Earn'] }], [1, { BitCard: ['BitCard', 'Other'] }], [1, { Unknown: ['X'] }],
      [1, { Wallet: ['SubMemberTransfer'] }], [1, { Wallet: ['SubMemberTransferList'] }], [1, { constructor: ['x'] }], [1, {}], [1, { Wallet: [], BitCard: [] }]] as const) {
      mockFetch(() => info(ro, p));
      const bad = await call('bybit', 'verify', { signedHeaders: byH() }, env);
      expect(bad.status).toBe(403);
      expect(await bad.json()).toEqual({ error: 'scope_not_allowed' });
    }
    mockFetch(() => info('1', { BitCard: ['BitCard'] }));
    expect((await call('bybit', 'verify', { signedHeaders: byH() }, env)).status).toBe(502);
  });
  it('defaults to the global host; extra headers dropped; retCode auth failure -> 401', async () => {
    const { env } = envWithHits();
    const f = mockBy(() => Response.json({ retCode: 10004, retMsg: 'error sign!' }));
    const r = await call('bybit', 'balances', { signedHeaders: { ...byH(), 'X-Referer': 'x', cookie: 'y' }, verifyHeaders: byH() }, env);
    expect(r.status).toBe(401);
    const { url, headers } = lastCall(f);
    expect(url).toBe('https://api.bybit.com/v5/asset/transfer/query-account-coins-balance?accountType=FUND');
    expect(Object.keys(headers).sort()).toEqual(['accept', 'x-bapi-api-key', 'x-bapi-recv-window', 'x-bapi-sign', 'x-bapi-timestamp']);
  });
  it('balances: fiat/stable only', async () => {
    const { env } = envWithHits();
    mockBy(() => Response.json({ retCode: 0, result: { accountType: 'FUND', memberId: 'UID-SECRET', balance: [
      { coin: 'USDT', walletBalance: '10.5', transferBalance: '10', bonus: '0' }, { coin: 'EUR', walletBalance: '1', transferBalance: '1' }, { coin: 'BTC', walletBalance: '1', transferBalance: '1' } ] } }));
    const body = (await (await call('bybit', 'balances', { signedHeaders: byH(), verifyHeaders: byH() }, env)).json()) as any;
    expect(body.balances.map((b: any) => [b.currency, b.available, b.total])).toEqual([['USDT', '10', '10.5'], ['EUR', '1', '1']]);
    expect(JSON.stringify(body)).not.toContain('UID-SECRET');
  });
  it('transactions: POST with the exact signed body; normalises; paginates', async () => {
    const { env } = envWithHits();
    const row = (o: Record<string, unknown>) => ({
      pan4: '1234', pan6: '456789', tradeStatus: '1', side: '3', basicAmount: '101.50', basicCurrency: 'USD', txnCreate: 1672211918471, merchName: 'Amazon\u2028',
      txnId: 'TXN1', uid: 100001, orderNo: 'ORD1', status: '1', mccCode: '5411', merchCategoryDesc: 'Grocery Stores', ...o });
    const f = mockBy(() => Response.json({ retCode: 0, result: { pageSize: 3, pageNo: 2, totalCount: 10, data: [
      row({}), row({ txnId: 'TXN1' }), row({ txnId: 'T2', side: '5', tradeStatus: '0', status: '0' }), row({ txnId: 'T3', side: '2' }), row({ txnId: 'T4', side: '99', tradeStatus: '2' }),
      row({ txnId: 'T5', tradeStatus: '2' }), row({ txnId: 'T6', mccCode: 'abcd' }) ] } }));
    const r = await call('bybit', 'transactions', { signedHeaders: byH(), verifyHeaders: byH(), region: 'global', query: { page: 2, limit: 3, from: '2026-01-01T00:00:00Z' } }, env);
    const { url, init, headers } = lastCall(f);
    expect(url).toBe('https://api.bybit.com/v5/card/transaction/query-asset-records');
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"page":2,"limit":3,"type":"SIDE_QUERY_FINANCIAL_ALL","createBeginTime":1767225600000}');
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
    const tx = (extra: Record<string, unknown>, data: unknown[]) => () => Response.json({ retCode: 0, result: { data, ...extra } });
    const row = { txnId: 'X1', side: '3', tradeStatus: '1', status: '1', basicAmount: '1', basicCurrency: 'USD', txnCreate: 1672211918471 };
    const run = async (query?: Record<string, unknown>) =>
      ((await (await call('bybit', 'transactions', { signedHeaders: byH(), verifyHeaders: byH(), query }, env)).json()) as any).nextPage;
    mockBy(tx({ pageSize: 100, pageNo: 1, totalCount: 100 }, [row]));
    expect(await run()).toBeNull();
    mockBy(tx({ pageSize: 1, pageNo: 50, totalCount: 9999 }, [row]));
    expect(await run({ page: 50 })).toBeNull();
    mockBy(tx({ pageSize: 1, pageNo: 1, totalCount: 9999 }, [row]));
    expect(await run()).toBe(2);
    mockBy(tx({ pageSize: 1, pageNo: 1, totalCount: 9999 }, [])); // empty page must not spin pagination
    expect(await run()).toBeNull();
  });
});

describe('limits, timeouts, secrets', () => {
  it('maps timeouts and network errors; no redirects; GET only except pinned Bybit POST', async () => {
    const { env } = envWithHits();
    const f = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new DOMException('t', 'TimeoutError'));
    expect((await call('bitpanda', 'balances', { signedHeaders: bpH }, env)).status).toBe(504);
    expect(lastCall(f).init.signal).toBeInstanceOf(AbortSignal);
    f.mockRejectedValue(new TypeError('boom'));
    expect((await call('coinbase', 'verify', { signedHeaders: cbH() }, env)).status).toBe(502);
    for (const [p, h] of [['bitpanda', bpH], ['coinbase', cbH()], ['bybit', byH()]] as const) {
      f.mockResolvedValue(Response.json({}));
      await call(p, 'verify', { signedHeaders: h }, env);
      expect(lastCall(f).init.method).toBe('GET');
      expect(lastCall(f).init.redirect).toBe('manual');
    }
  });
  it('enforces the streamed upstream byte cap', async () => {
    const { env } = envWithHits();
    const big = 'x'.repeat(300 * 1024);
    mockBp(() => new Response(`{"data":[],"pad":"${big}"}`));
    expect((await call('bitpanda', 'balances', { signedHeaders: bpH }, env)).status).toBe(502);
  });
  it('never logs or echoes secrets', async () => {
    const { env } = envWithHits();
    const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    const responses: string[] = [];
    for (const [p, h, up] of [['bitpanda', bpH, () => bpKey(['balance'])], ['coinbase', cbH(), () => Response.json({ can_view: true, can_trade: true, can_transfer: false })],
      ['bybit', byH(), () => new Response('{}', { status: 500 })]] as const) {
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

// ---------------------------------------------------------------------------------------------------------------------
// Review-fix coverage (Neon review: fix card 1-5, warnings 1-3,5-7, suggestions)
// ---------------------------------------------------------------------------------------------------------------------
const bybitRow = (o: Record<string, unknown>) => ({
  txnId: 'R1', side: '3', tradeStatus: '1', status: '1', basicAmount: '5.00', basicCurrency: 'USD', txnCreate: 1672211918471, merchName: 'M', ...o,
});

describe('fix 1: Bybit status mapping', () => {
  it('never promotes reversed/unknown/failed rows to settled or pending', () => {
    const st = (o: Record<string, unknown>) =>
      (bybitTransactions({ retCode: 0, result: { data: [bybitRow(o)], pageSize: 1, pageNo: 1, totalCount: 1 } }, 1).items[0] as { status: string }).status;
    expect(st({ tradeStatus: '3', status: '1' })).toBe('declined'); // Reversal
    expect(st({ tradeStatus: '99', status: '1' })).toBe('other'); // unknown tradeStatus: no fallback to status
    expect(st({ tradeStatus: '99', status: '0' })).toBe('other');
    expect(st({ tradeStatus: '1', status: '2' })).toBe('other'); // completed but Fail
    expect(st({ tradeStatus: '1', status: '-1' })).toBe('other');
    expect(st({ tradeStatus: '1', status: '1' })).toBe('settled');
    expect(st({ tradeStatus: '1', status: undefined })).toBe('settled');
    expect(st({ tradeStatus: '0', status: '0' })).toBe('pending');
    expect(st({ tradeStatus: '0', status: '1' })).toBe('other');
    expect(st({ tradeStatus: '2', status: '1' })).toBe('declined');
    expect(st({ tradeStatus: 'constructor', status: '1' })).toBe('other');
    expect(st({ tradeStatus: undefined, status: '1' })).toBe('settled'); // status only when tradeStatus is absent
    expect(st({ tradeStatus: undefined, status: 'toString' })).toBe('other');
    expect(bybitStatus(null, '2')).toBe('declined');
  });
});

describe('fix 5: prototype-property lookups', () => {
  it('Object.prototype names never leak through status/permission/provider tables', async () => {
    const { env } = envWithHits();
    mockBp(() => Response.json({ data: [bpTx({ status: 'toString' }), bpTx({ transaction_id: 't-2', status: 'constructor' })], next_cursor: null, has_next_page: false }));
    const bp = (await (await call('bitpanda', 'transactions', { signedHeaders: bpH }, env)).json()) as any;
    expect(bp.transactions.map((t: any) => t.status)).toEqual(['other', 'other']);
    mockCb(() => Response.json({ data: [{ id: 'c1', type: 'card_spend', status: '__proto__', created_at: '2026-10-01T10:00:00Z', amount: { amount: '-1', currency: 'EUR' } }] }));
    const cbr = await call('coinbase', 'transactions', { signedHeaders: cbH('transactions', { accountId: UUID }), verifyHeaders: cbH(), query: { accountId: UUID } }, env);
    expect(cbr.status).toBe(200);
    expect(((await cbr.json()) as any).transactions[0].status).toBe('other');
    mockCb(() => Response.json({ data: [{ id: 'c1', type: 'card_spend', status: 'hasOwnProperty', created_at: '2026-10-01T10:00:00Z', amount: { amount: '-1', currency: 'EUR' } }] }));
    const cbt = (await (await call('coinbase', 'transactions', { signedHeaders: cbH('transactions', { accountId: UUID }), verifyHeaders: cbH(), query: { accountId: UUID } }, env)).json()) as any;
    expect(cbt.transactions[0].status).toBe('other');
    expect(filterSignedHeaders('constructor' as 'bybit', {})).toBeNull();
    expect(filterSignedHeaders('__proto__' as 'bybit', {})).toBeNull();
    expect(() => bybitVerify({ retCode: 0, result: { readOnly: 1, permissions: { toString: ['x'] } } })).toThrow();
  });
});

describe('fix 2: read-only check before every data call', () => {
  const dataOps: ConnectOp[] = ['balances', 'transactions'];
  const urls = (f: { mock: { calls: unknown[][] } }) => f.mock.calls.map((c) => String(c[0]));

  it('Bitpanda: re-checks the same key first; a write/upgraded key never reaches the data endpoint', async () => {
    const { env } = envWithHits();
    for (const op of dataOps) {
      const f = mockBp(() => Response.json({ data: [], next_cursor: null, has_next_page: false }));
      expect((await call('bitpanda', op, { signedHeaders: bpH }, env)).status).toBe(200);
      expect(urls(f)[0]).toBe('https://api.public.bitpanda.com/v1/api-keys/current');
      expect(f).toHaveBeenCalledTimes(2);
      expect((f.mock.calls[0]![1] as RequestInit).headers).toMatchObject({ 'x-api-key': BP_KEY });
      expect((f.mock.calls[1]![1] as RequestInit).headers).toMatchObject({ 'x-api-key': BP_KEY });
      for (const scopes of [['balance', 'trading-write'], ['balance', 'earn-write'], []]) {
        const g = mockBp(() => Response.json({ data: [] }), () => bpKey(scopes));
        const r = await call('bitpanda', op, { signedHeaders: bpH }, env);
        expect(r.status).toBe(403);
        expect(await r.json()).toEqual({ error: 'scope_not_allowed' });
        expect(g).toHaveBeenCalledTimes(1); // data endpoint never called
      }
    }
  });
  it('Bitpanda: only an active key passes (verify and data calls)', async () => {
    const { env } = envWithHits();
    const withStatus = (status: unknown) => () => Response.json({ data: { scopes: ['balance'], status, expires_at: null } });
    for (const st of ['REVOKED', 'expired', 'pending']) {
      const g = mockBp(() => Response.json({ data: [] }), withStatus(st));
      expect((await call('bitpanda', 'balances', { signedHeaders: bpH }, env)).status).toBe(401);
      expect((await call('bitpanda', 'verify', { signedHeaders: bpH }, env)).status).toBe(401);
      expect(urls(g).every((u) => u.endsWith('/v1/api-keys/current'))).toBe(true);
    }
    mockBp(() => Response.json({ data: [] }), withStatus('active'));
    expect((await call('bitpanda', 'verify', { signedHeaders: bpH }, env)).status).toBe(200);
    mockBp(() => Response.json({ data: [] }), withStatus(undefined));
    expect((await call('bitpanda', 'verify', { signedHeaders: bpH }, env)).status).toBe(502);
    expect((await call('bitpanda', 'verify', { signedHeaders: bpH, verifyHeaders: bpH }, env)).status).toBe(400);
  });

  it('Coinbase: verifyHeaders required, same key, own permissions endpoint, then data', async () => {
    const { env, hits } = envWithHits();
    const data = () => Response.json({ data: [], pagination: {} });
    const f = mockCb(data);
    const q = { accountId: UUID };
    const good = { signedHeaders: cbH('transactions', q), verifyHeaders: cbH(), query: q };
    expect((await call('coinbase', 'transactions', good, env)).status).toBe(200);
    expect(urls(f)).toEqual(['https://api.coinbase.com/api/v3/brokerage/key_permissions', `https://api.coinbase.com/v2/accounts/${UUID}/transactions?limit=25`]);
    expect((f.mock.calls[0]![1] as RequestInit).headers).toMatchObject({ authorization: cbH().Authorization });
    expect((f.mock.calls[1]![1] as RequestInit).headers).toMatchObject({ authorization: cbH('transactions', q).Authorization });
    f.mockClear(); hits.length = 0;
    const otherKey = { Authorization: jwtFor('verify', {}, { sub: 'organizations/o1/apiKeys/OTHER' }, { kid: 'organizations/o1/apiKeys/OTHER' }) };
    const bads: Record<string, unknown>[] = [
      { signedHeaders: good.signedHeaders, query: q }, // missing verifyHeaders
      { ...good, verifyHeaders: otherKey }, // different key
      { ...good, verifyHeaders: cbH('balances') }, // JWT not signed for the permissions endpoint
      { ...good, verifyHeaders: cbH('transactions', q) }, // data JWT reused as the permissions proof
      { ...good, verifyHeaders: {} },
    ];
    for (const b of bads) {
      expect((await call('coinbase', 'transactions', b, env)).status).toBe(400);
      expect((await call('coinbase', 'balances', { ...b, signedHeaders: cbH('balances'), query: undefined }, env)).status).toBe(400);
    }
    expect((await call('coinbase', 'verify', { signedHeaders: cbH(), verifyHeaders: cbH() }, env)).status).toBe(400);
    expect(f).not.toHaveBeenCalled(); // rejected before any upstream call and before consuming the daily cap
    expect(hits).toEqual([]);
  });
  it('Coinbase: a key that is no longer read-only is refused before the data call', async () => {
    const { env } = envWithHits();
    for (const o of [{ can_trade: true }, { can_transfer: true }, { can_view: false }]) {
      const f = mockCb(() => Response.json({ data: [] }), () => cbPerm(o));
      const r = await call('coinbase', 'balances', { signedHeaders: cbH('balances'), verifyHeaders: cbH() }, env);
      expect(r.status).toBe(403);
      expect(f).toHaveBeenCalledTimes(1);
    }
    const f = mockCb(() => Response.json({ data: [] }), () => new Response('{}', { status: 401 }));
    expect((await call('coinbase', 'balances', { signedHeaders: cbH('balances'), verifyHeaders: cbH() }, env)).status).toBe(401);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('Bybit: verifyHeaders required, same api key, bound to the permissions answer, then data', async () => {
    const { env, hits } = envWithHits();
    const data = () => Response.json({ retCode: 0, result: { balance: [] } });
    const f = mockBy(data);
    expect((await call('bybit', 'balances', { signedHeaders: byH(), verifyHeaders: byH() }, env)).status).toBe(200);
    expect(urls(f)).toEqual(['https://api.bybit.com/v5/user/query-api', 'https://api.bybit.com/v5/asset/transfer/query-account-coins-balance?accountType=FUND']);
    f.mockClear(); hits.length = 0;
    for (const b of [
      { signedHeaders: byH() },
      { signedHeaders: byH(), verifyHeaders: byH({ 'X-BAPI-API-KEY': 'ZZZZ99999999' }) }, // different key
      { signedHeaders: byH(), verifyHeaders: {} },
      { signedHeaders: byH(), verifyHeaders: byH({ 'X-BAPI-RECV-WINDOW': '50000' }) },
    ]) {
      expect((await call('bybit', 'balances', b, env)).status).toBe(400);
      expect((await call('bybit', 'transactions', b, env)).status).toBe(400);
    }
    expect((await call('bybit', 'verify', { signedHeaders: byH(), verifyHeaders: byH() }, env)).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
    expect(hits).toEqual([]);
  });
  it('Bybit: write/escalated/foreign-key permissions answers stop the data call', async () => {
    const { env } = envWithHits();
    const cases: [() => Response, number][] = [
      [() => byInfo(0, { BitCard: ['BitCard'] }), 403],
      [() => byInfo(1, { Wallet: ['Withdraw'] }), 403],
      [() => byInfo(1, { Wallet: ['AccountTransfer', 'SubMemberTransfer'] }), 403],
      [() => byInfo(1, {}), 403], // zero permissions
      [() => byInfo(1, { BitCard: ['BitCard'] }, 'SOMEOTHERKEY1'), 403], // query-api answered for a different key
      [() => byInfo(1, { BitCard: ['BitCard'] }, 'SOMEOTHERKEY1'), 403],
      [() => byInfo(1, { BitCard: ['BitCard'] }, null), 502], // malformed upstream field, not a scope violation
    ];
    for (const [perm, status] of cases) {
      const f = mockBy(() => Response.json({ retCode: 0, result: { balance: [] } }), perm);
      expect((await call('bybit', 'balances', { signedHeaders: byH(), verifyHeaders: byH() }, env)).status).toBe(status);
      expect(f).toHaveBeenCalledTimes(1);
    }
    const f = mockBy(() => Response.json({ retCode: 0, result: { balance: [] } }), () => byInfo(1, { BitCard: ['BitCard'] }, 'SOMEOTHERKEY1'));
    expect((await call('bybit', 'verify', { signedHeaders: byH() }, env)).status).toBe(403); // verify is bound to the signing key too
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('fix 3: signed-request claims and freshness', () => {
  const parse = (p: ConnectProvider, op: ConnectOp, b: unknown, now = T0) => () => parseConnectBody(p, op, b, now);
  const now = Math.floor(T0 / 1000);
  const cbBody = (claims: Record<string, unknown> = {}, head: Record<string, unknown> = {}) =>
    ({ signedHeaders: { Authorization: jwtFor('verify', {}, claims, head) } });

  it('accepts a well-formed Coinbase JWT and returns the key id', () => {
    const r = parseConnectBody('coinbase', 'verify', cbBody(), T0);
    expect(r.keyId).toBe(KID);
    expect(checkSignedHeaders('coinbase', cbH(), canonicalRequest('coinbase', 'verify'), T0)?.keyId).toBe(KID);
  });
  it('rejects Coinbase JWTs with wrong/missing claims', () => {
    const none = (h: string) => h; void none;
    const bad: [string, Record<string, unknown>, Record<string, unknown>][] = [
      ['alg none', {}, { alg: 'none' }],
      ['alg EdDSA', {}, { alg: 'EdDSA' }],
      ['no nonce', {}, { nonce: undefined }],
      ['short nonce', {}, { nonce: 'abc' }],
      ['wrong iss', { iss: 'coinbase-cloud' }, {}],
      ['kid != sub', { sub: 'other' }, {}],
      ['write uri', { uri: 'POST api.coinbase.com/api/v3/brokerage/orders' }, {}],
      ['uri with query', { uri: 'GET api.coinbase.com/api/v3/brokerage/key_permissions?x=1' }, {}],
      ['missing uri', { uri: undefined }, {}],
      ['long exp', { exp: now + 31_536_000 }, {}],
      ['lifetime 200s', { exp: now + 200 }, {}],
      ['expired', { nbf: now - 300, exp: now - 180 }, {}],
      ['future nbf', { nbf: now + 600, exp: now + 700 }, {}],
      ['missing nbf', { nbf: undefined }, {}],
      ['string exp', { exp: String(now + 100) }, {}],
    ];
    for (const [name, claims, head] of bad) expect(parse('coinbase', 'verify', cbBody(claims, head)), name).toThrow();
    expect(parse('coinbase', 'verify', { signedHeaders: { Authorization: 'Bearer aaa.bbb.ccc' } })).toThrow(); // undecodable
    expect(parse('coinbase', 'verify', { signedHeaders: { Authorization: `Bearer ${b64u('x')}.${b64u([1])}.${JWT_SIG}` } })).toThrow();
  });
  it('rejects parser-differential tricks in Coinbase JWT header/payload', () => {
    const raw = (t: string) => Buffer.from(t).toString('base64url');
    const req = canonicalRequest('coinbase', 'verify');
    const uri = coinbaseJwtUri(req);
    const hj = `{"alg":"ES256","kid":"${KID}","nonce":"abcdef0123456789"}`;
    const pj = `{"iss":"cdp","sub":"${KID}","nbf":${now},"exp":${now + 120},"uri":"${uri}"}`;
    const tok = (h: string | Buffer, p: string | Buffer) =>
      `Bearer ${typeof h === 'string' ? raw(h) : h.toString('base64url')}.${typeof p === 'string' ? raw(p) : p.toString('base64url')}.${JWT_SIG}`;
    const chk = (a: string) => checkSignedHeaders('coinbase', { Authorization: a }, req, T0);
    expect(chk(tok(hj, pj))?.keyId).toBe(KID); // baseline: hand-built JSON is accepted
    const bad: [string, string | Buffer, string | Buffer][] = [
      ['dup kid', hj.replace('"alg"', '"kid":"organizations/o1/apiKeys/RW","alg"'), pj],
      ['dup sub', hj, pj.replace('"iss"', '"sub":"organizations/o1/apiKeys/RW","iss"')],
      ['KID variant', hj.replace('}', ',"KID":"organizations/o1/apiKeys/RW"}'), pj],
      ['SUB variant', hj, pj.replace('}', ',"SUB":"organizations/o1/apiKeys/RW"}')],
      ['extra uris', hj, pj.replace('}', ',"uris":["POST api.coinbase.com/api/v3/brokerage/orders"]}')],
      ['extra jwk', hj.replace('}', ',"jwk":{}}'), pj],
      ['extra crit', hj.replace('}', ',"crit":["x"]}'), pj],
      ['bad typ', hj.replace('}', ',"typ":"JWS"}'), pj],
      ['unicode escape key', hj.replace('"kid"', '"\\u006bid"'), pj],
      ['escape in value', hj, pj.replace('"cdp"', '"c\\u0064p"')],
      ['invalid utf-8', Buffer.concat([Buffer.from(hj.slice(0, -1)), Buffer.from([0xff]), Buffer.from(',"x":1}')]), pj],
      ['invalid utf-8 payload', hj, Buffer.concat([Buffer.from('{"iss":"cdp","z":"'), Buffer.from([0xc3, 0x28]), Buffer.from('"}')])],
      ['kid charset', hj.replace(KID, 'organizations/o1/apiKeys/k 1'), pj.split(KID).join('organizations/o1/apiKeys/k 1')],
      ['nonce charset', hj.replace('abcdef0123456789', 'abcdef01 23456789'), pj],
      ['exp <= nbf', hj, pj.replace(`"nbf":${now}`, `"nbf":${now + 20}`).replace(`"exp":${now + 120}`, `"exp":${now + 10}`)],
      ['exp == nbf', hj, pj.replace(`"nbf":${now}`, `"nbf":${now + 10}`).replace(`"exp":${now + 120}`, `"exp":${now + 10}`)],
      ['missing iss', hj, pj.replace('"iss":"cdp",', '')],
    ];
    for (const [name, h, p] of bad) expect(chk(tok(h, p)), name).toBeNull();
  });
  it('rejects Coinbase JWT expired relative to the clock and via the Worker route', async () => {
    expect(parse('coinbase', 'verify', cbBody(), T0 + 200_000)).toThrow();
    const { env } = envWithHits();
    const f = mockFetch(() => cbPerm());
    const r = await call('coinbase', 'verify', { signedHeaders: { Authorization: jwtFor('verify', {}, { uri: 'POST api.coinbase.com/api/v3/brokerage/orders' }) } }, env);
    expect(r.status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
  it('bounds Bybit recv-window, timestamp and signature casing', () => {
    const ok = (h: Record<string, string>) => parse('bybit', 'verify', { signedHeaders: h });
    const base = (o: Record<string, string> = {}) => ({ ...byH(), 'X-BAPI-TIMESTAMP': String(T0), ...o });
    expect(ok(base())).not.toThrow();
    expect(ok(base({ 'X-BAPI-RECV-WINDOW': '1000' }))).not.toThrow();
    for (const rw of ['999', '5001', '10000', '99999', '0500', '5000.0', '']) expect(ok(base({ 'X-BAPI-RECV-WINDOW': rw })), rw).toThrow();
    expect(ok(base({ 'X-BAPI-TIMESTAMP': String(T0 - 14_000) }))).not.toThrow();
    expect(ok(base({ 'X-BAPI-TIMESTAMP': String(T0 + 4_000) }))).not.toThrow();
    expect(ok(base({ 'X-BAPI-TIMESTAMP': String(T0 - 16_000) }))).toThrow(); // stale
    expect(ok(base({ 'X-BAPI-TIMESTAMP': String(T0 + 6_000) }))).toThrow(); // future
    expect(ok(base({ 'X-BAPI-SIGN': 'A'.repeat(64) }))).toThrow(); // uppercase hex
  });
  it('the Worker route rejects stale Bybit requests without an upstream call', async () => {
    const { env } = envWithHits();
    const f = mockFetch(() => byInfo(1, { BitCard: ['BitCard'] }));
    const r = await call('bybit', 'verify', { signedHeaders: byH({ 'X-BAPI-TIMESTAMP': String(Date.now() - 60_000) }) }, env);
    expect(r.status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('fix 4: Coinbase card direction follows the signed amount', () => {
  it('only a negative amount on a card type is spend; positive is never counted as spend', async () => {
    const { env } = envWithHits();
    const row = (id: string, type: string, amount: string) =>
      ({ id, type, status: 'completed', created_at: '2026-10-01T10:00:00Z', amount: { amount, currency: 'EUR' }, merchant: { name: 'Shop' } });
    mockCb(() => Response.json({ data: [
      row('a', 'card_transaction', '-4.20'), row('b', 'card_transaction', '4.20'), row('c', 'card', '4.20'), row('d', 'card_payment', '0'),
      row('e', 'card_refund', '4.20'), row('f', 'card_refund', '-4.20'), row('g', 'card_spend', '4.20'), row('h', 'card_spend', '-1.00'),
    ] }));
    const q = { accountId: UUID };
    const r = (await (await call('coinbase', 'transactions', { signedHeaders: cbH('transactions', q), verifyHeaders: cbH(), query: q }, env)).json()) as any;
    expect(r.transactions.map((t: any) => [t.id, t.kind, t.amount])).toEqual([
      ['a', 'card_spend', '4.20'], ['b', 'other', '4.20'], ['c', 'other', '4.20'], ['d', 'other', '0'],
      ['e', 'refund', '4.20'], ['f', 'other', '4.20'], ['g', 'other', '4.20'], ['h', 'card_spend', '1.00'],
    ]);
    expect(r.transactions.filter((t: any) => t.kind === 'other').every((t: any) => t.merchant === '')).toBe(true);
  });
});

describe('fix 5 (isoDate): calendar rollover in every zone', () => {
  it('rejects impossible dates with offsets and bad clock fields', () => {
    expect(isoDate('2026-02-31T10:00:00+02:00')).toBeNull();
    expect(isoDate('2026-02-29T10:00:00-05:00')).toBeNull(); // 2026 is not a leap year
    expect(isoDate('2026-04-31T10:00:00Z')).toBeNull();
    expect(isoDate('2026-10-21T24:00:00+02:00')).toBeNull();
    expect(isoDate('2026-10-21T10:60:00Z')).toBeNull();
    expect(isoDate('2026-10-21T10:00:00+02:00')).toBe('2026-10-21T08:00:00.000Z');
    expect(isoDate('2028-02-29T00:30:00+01:00')).toBe('2028-02-28T23:30:00.000Z');
    expect(isoDate('2026-02-28T10:00:00.123456789Z')).toBe('2026-02-28T10:00:00.123Z');
  });
});

describe('warnings 2, 3, 5, 6, 7 and suggestions', () => {
  it('W3: Bybit transactions default to cleared spend and accept an explicit refund type', async () => {
    const { env } = envWithHits();
    const f = mockBy(() => Response.json({ retCode: 0, result: { data: [], pageSize: 1, pageNo: 1, totalCount: 0 } }));
    await call('bybit', 'transactions', { signedHeaders: byH(), verifyHeaders: byH(), query: { type: 'SIDE_QUERY_FINANCIAL_REFUND' } }, env);
    expect((lastCall(f).init as RequestInit).body).toBe('{"page":1,"limit":100,"type":"SIDE_QUERY_FINANCIAL_REFUND"}');
    expect((await call('bybit', 'transactions', { signedHeaders: byH(), verifyHeaders: byH(), query: { type: 'SIDE_QUERY_AUTH' } }, env)).status).toBe(400);
  });
  it('W5: connect uses its own CONNECT_DAILY_CAP and fails closed without it', async () => {
    const { env, caps } = envWithHits({ CONNECT_DAILY_CAP: '7', DAILY_REQUEST_CAP: '2000' });
    mockBp(() => Response.json({ data: [] }));
    await call('bitpanda', 'balances', { signedHeaders: bpH }, env);
    expect(caps).toEqual([7]); // one connect hit per request even though two upstream calls are made
    const missing = envWithHits({ CONNECT_DAILY_CAP: undefined });
    const f = mockBp(() => Response.json({ data: [] }));
    expect((await call('bitpanda', 'balances', { signedHeaders: bpH }, missing.env)).status).toBe(503);
    expect(f).not.toHaveBeenCalled();
    // OpenAI keeps using DAILY_REQUEST_CAP
    const o = envWithHits({ CONNECT_DAILY_CAP: '1', DAILY_REQUEST_CAP: '9' });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'));
    await worker.fetch(post('/v1/interpret', { locale: 'en', transcript: 'coffee 4 euros', allowedCategoryIds: ['dining'], userCategoryCorrections: [] }), o.env);
    expect(o.caps).toEqual([9]);
  });
  it('W6: a Bitpanda row with a null currency symbol is skipped, not a page failure', async () => {
    const { env } = envWithHits();
    mockBp(() => Response.json({ data: [bpTx({ currency: { currency_id: 'u', symbol: null } }), bpTx({ transaction_id: 't-2' })], next_cursor: null, has_next_page: false }));
    const r = (await (await call('bitpanda', 'transactions', { signedHeaders: bpH }, env)).json()) as any;
    expect(r.transactions.map((t: any) => t.id)).toEqual(['t-2']);
    mockBp(() => Response.json({ data: [bpTx({ currency: {} })], next_cursor: null, has_next_page: false })); // missing (not null) stays malformed
    expect((await call('bitpanda', 'transactions', { signedHeaders: bpH }, env)).status).toBe(502);
  });
  it('S: Bybit retCodes for expired key / IP whitelist / timestamp map to 401', async () => {
    const { env } = envWithHits();
    for (const retCode of [33004, 10010, 10002, 10003, 10004, 10005]) {
      mockFetch(() => Response.json({ retCode, retMsg: 'x' }));
      expect((await call('bybit', 'verify', { signedHeaders: byH() }, env)).status, String(retCode)).toBe(401);
    }
    mockFetch(() => Response.json({ retCode: 10001, retMsg: 'x' }));
    expect((await call('bybit', 'verify', { signedHeaders: byH() }, env)).status).toBe(502);
  });
  it('S: duplicate case-insensitive headers are rejected', () => {
    expect(filterSignedHeaders('bitpanda', { 'X-Api-Key': BP_KEY, 'x-api-key': BP_KEY })).toBeNull();
    expect(filterSignedHeaders('bybit', { ...byH(), 'x-bapi-sign': BY_SIGN })).toBeNull();
    expect(filterSignedHeaders('bitpanda', { 'x-api-key': BP_KEY, 'X-Forwarded-For': '1', 'x-forwarded-for': '2' })).toEqual({ 'x-api-key': BP_KEY });
    expect(filterSignedHeaders('bitpanda', { 'x-api-key': 5 })).toBeNull();
  });
  it('S: base64 (+ /) cursors from Bitpanda are accepted and re-encoded', async () => {
    const { env } = envWithHits();
    const f = mockBp(() => Response.json({ data: [], next_cursor: 'ab+/c==', has_next_page: true }));
    const r = (await (await call('bitpanda', 'transactions', { signedHeaders: bpH, query: { cursor: 'x+y/z=' } }, env)).json()) as any;
    expect(r.nextCursor).toBe('ab+/c==');
    expect(lastCall(f).url).toContain('cursor=x%2By%2Fz%3D');
  });
  it('S: parseConnectBody returns the canonical requests so runConnect does not rebuild them', () => {
    const i = parseConnectBody('bitpanda', 'transactions', { signedHeaders: bpH, query: { limit: 5 } }, T0);
    expect(connectUrl(i.req)).toBe('https://api.public.bitpanda.com/v1/cards/transactions?page_size=5');
    expect(i.verifyReq.path).toBe('/v1/api-keys/current');
    expect(i.keyId).toBeNull();
    expect(i.verifyHeaders).toBeUndefined();
  });
});
