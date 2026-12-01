import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseWalletRequest, walletBalance } from '../src/onchain.ts';
const address = '0x' + '1'.repeat(40);
const input = { chain: 'ethereum', address, currency: 'EUR' } as const;
afterEach(() => vi.unstubAllGlobals());
describe('wallet request', () => {
  it('trims public address and rejects extra fields', () => {
    expect(parseWalletRequest({ ...input, address: ` ${address} ` })).toEqual(input);
    expect(() => parseWalletRequest({ ...input, rpc: 'https://evil.example' })).toThrow();
  });
  it.each([{ ...input, currency: 'USDC' }, { ...input, chain: 'eth' }, { ...input, address: '0x123' }, { ...input, address: address + '\nextra' }, { ...input, chain: 'solana', address: '1'.repeat(33) }, { ...input, chain: 'ton', address: 'a'.repeat(48) }])('rejects invalid request %j', raw => expect(() => parseWalletRequest(raw)).toThrow());
  it('accepts Solana 32-byte address and TON raw address', () => {
    expect(parseWalletRequest({ ...input, chain: 'solana', address: '1'.repeat(32) }).chain).toBe('solana');
    expect(parseWalletRequest({ ...input, chain: 'ton', address: '0:' + 'a'.repeat(64) }).chain).toBe('ton');
  });
});
function mockRpc(result: unknown) {
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    expect(init.redirect).toBe('manual');
    const body = JSON.parse(init.body as string);
    return Response.json({ jsonrpc: '2.0', id: 1, result: body.method === 'eth_chainId' ? '0x1' : result });
  }));
}
it.each([undefined, null, '0x', '0xz', -1, {}])('rejects missing/malformed quantities %j', async result => {
  mockRpc(result);
  await expect(walletBalance(input)).rejects.toThrow();
});
it('rejects partial USDC rather than calling it zero', async () => {
  mockRpc('0x0');
  await expect(walletBalance(input)).rejects.toThrow();
});
it('accepts fresh confirmed zero only with complete balances and positive quotes', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (url.includes('coingecko')) return Response.json(Object.fromEntries(['ethereum', 'avalanche-2', 'solana', 'the-open-network', 'usd-coin'].map(id => [id, { eur: 1, usd: 1, gbp: 1, last_updated_at: Math.floor(Date.now() / 1000) }])));
    const body = JSON.parse(init.body as string);
    return Response.json({ jsonrpc: '2.0', id: 1, result: body.method === 'eth_chainId' ? '0x1' : body.method === 'eth_call' ? '0x' + '0'.repeat(64) : '0x0' });
  }));
  expect(await walletBalance(input)).toMatchObject({ chain: 'ethereum', currency: 'EUR', balanceMinor: 0, nativeSymbol: 'ETH' });
});
const ALL_IDS = ['ethereum', 'avalanche-2', 'solana', 'the-open-network', 'usd-coin', 'global-dollar'];
const nowS = () => Math.floor(Date.now() / 1000);
function market(overrides: Record<string, unknown> = {}) {
  const base = Object.fromEntries(ALL_IDS.map(id => [id, { eur: 1, usd: 1, gbp: 1, last_updated_at: nowS() }]));
  const out: Record<string, unknown> = { ...base, ...overrides };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}
const USDG = '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168';
function stubChain(opts: { chainId?: string; quotes?: Record<string, unknown>; stable?: unknown } = {}) {
  const calls: { url: string; init: RequestInit; body?: any }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const body = init.body ? JSON.parse(init.body as string) : undefined;
    calls.push({ url, init, body });
    if (url.includes('coingecko')) return Response.json(opts.quotes ?? market());
    const m = body.method;
    return Response.json({ jsonrpc: '2.0', id: 1, result: m === 'eth_chainId' ? (opts.chainId ?? '0x1237') : m === 'eth_call' ? (opts.stable ?? '0x' + (2500000).toString(16).padStart(64, '0')) : '0x' + (10n ** 18n).toString(16) });
  }));
  return calls;
}
async function fresh() { vi.resetModules(); return (await import('../src/onchain.ts')).walletBalance; }
const rh = { ...input, chain: 'robinhood' } as const;
describe('Robinhood Chain mainnet', () => {
  it('calls only mainnet RPCs (publicnode first) and checks chain ID 0x1237', async () => {
    const calls = stubChain();
    await (await fresh())(rh);
    const rpcCalls = calls.filter(c => !c.url.includes('coingecko'));
    expect(new Set(rpcCalls.map(c => c.url))).toEqual(new Set(['https://robinhood-rpc.publicnode.com']));
    expect(rpcCalls[0]!.body.method).toBe('eth_chainId');
    expect(calls.every(c => !/testnet/i.test(c.url))).toBe(true);
  });
  it('fails closed on a wrong chain ID', async () => {
    stubChain({ chainId: '0x1' });
    await expect((await fresh())(rh)).rejects.toThrow('chain');
  });
  it('reads USDG from the official contract and prices it with global-dollar', async () => {
    const calls = stubChain({ quotes: market({ ethereum: { eur: 2000, usd: 2000, gbp: 2000, last_updated_at: nowS() }, 'global-dollar': { eur: 0.5, usd: 1, gbp: 1, last_updated_at: nowS() }, 'usd-coin': { eur: 100, usd: 100, gbp: 100, last_updated_at: nowS() } }) });
    const res = await (await fresh())(rh);
    const call = calls.find(c => c.body?.method === 'eth_call')!;
    expect(call.body.params[0].to).toBe(USDG);
    expect(JSON.stringify(calls.map(c => c.body))).not.toMatch(/0xA0b86991|0x8335|0xaf88d0/i);
    // 1 ETH * 2000 + 2.5 USDG * 0.5 EUR = 2001.25 EUR
    expect(res).toMatchObject({ chain: 'robinhood', nativeSymbol: 'ETH', stableSymbol: 'USDG', usdcAmount: '2.500000', balanceMinor: 200125 });
    expect(Object.keys(res).sort()).toEqual(['asOfIso', 'balanceMinor', 'chain', 'currency', 'nativeAmount', 'nativeSymbol', 'stableSymbol', 'usdcAmount']);
  });
  it('a missing USDG balance fails closed instead of becoming zero', async () => {
    stubChain({ stable: '0x' });
    await expect((await fresh())(rh)).rejects.toThrow();
  });
  it('labels the stablecoin USDC on Ethereum', async () => {
    stubChain({ chainId: '0x1' });
    expect(await (await fresh())(input)).toMatchObject({ stableSymbol: 'USDC' });
  });
});
describe('quote freshness is per used asset', () => {
  const stale = { eur: 1, usd: 1, gbp: 1, last_updated_at: nowS() - 3600 };
  it.each([['stale', stale], ['missing', undefined]])('a %s quote for an unused asset does not break another chain', async (_n, q) => {
    stubChain({ chainId: '0x1', quotes: market({ 'global-dollar': q, solana: q, 'the-open-network': q }) });
    expect(await (await fresh())(input)).toMatchObject({ chain: 'ethereum' });
  });
  it('a cached response is re-checked for the ids a later request needs', async () => {
    const calls = stubChain({ chainId: '0x1', quotes: market({ 'global-dollar': stale }) });
    const w = await fresh();
    await w(input);
    stubChain({ quotes: market() }); // Robinhood now needs global-dollar; cache has it stale, so refetch.
    const calls2 = (fetch as any).mock.calls;
    expect(await w(rh)).toMatchObject({ chain: 'robinhood' });
    expect(calls2.some((c: any[]) => String(c[0]).includes('coingecko'))).toBe(true);
    expect(calls.length).toBeGreaterThan(0);
  });
  it('a stale quote for a USED asset still fails', async () => {
    stubChain({ chainId: '0x1', quotes: market({ 'usd-coin': stale }) });
    await expect((await fresh())(input)).rejects.toThrow('stale quote');
    stubChain({ quotes: market({ 'global-dollar': stale }) });
    await expect((await fresh())(rh)).rejects.toThrow('stale quote');
  });
});
it('sends a fixed non-identifying User-Agent on every outbound request', async () => {
  const calls = stubChain({ chainId: '0x1' });
  await (await fresh())(input);
  expect(calls.some(c => c.url.includes('coingecko'))).toBe(true);
  for (const c of calls) {
    const ua = (c.init.headers as Record<string, string>)['user-agent'];
    expect(ua).toBe('two-cents-backend/1.0 (+https://github.com/IceFrosst/EvenRealities-Hackathon)');
    expect(ua).not.toContain(address);
  }
});

describe('wallet endpoint gates', () => {
  it('rejects wrong method, oversized body and invalid request; a foreign origin is not refused for its origin', async () => {
    const { default: worker } = await import('../src/index.ts');
    const { makeEnv, post } = await import('./helpers.ts');
    // No origin gate any more: a foreign origin gets the same validation as anyone (here an invalid body -> 400).
    const foreign = await worker.fetch(post('/v1/onchain/balance', { nope: 1 }, { origin: 'https://other.example' }), makeEnv());
    expect(foreign.status).toBe(400);
    expect(foreign.headers.get('access-control-allow-origin')).toBe('*');
    expect((await worker.fetch(new Request('https://w.test/v1/onchain/balance'), makeEnv())).status).toBe(405);
    expect((await worker.fetch(post('/v1/onchain/balance', ' '.repeat(2049)), makeEnv())).status).toBe(413);
    expect((await worker.fetch(post('/v1/onchain/balance', { ...input, rpc: 'bad' }), makeEnv())).status).toBe(400);
  });
  it('fails closed on missing rate binding, rate limit and missing/exhausted connect cap', async () => {
    const { default: worker } = await import('../src/index.ts');
    const { makeEnv, post } = await import('./helpers.ts');
    for (const [env, status] of [
      [makeEnv({ RATE_LIMITER: undefined }), 503],
      [makeEnv({ RATE_LIMITER: { limit: async () => ({ success: false }) } }), 429],
      [makeEnv({ CONNECT_DAILY_CAP: undefined }), 503],
      [makeEnv({ capAllowed: false }), 429],
    ] as const) expect((await worker.fetch(post('/v1/onchain/balance', input), env)).status).toBe(status);
  });
});
it.each([-121000, 31000])('rejects stale/future market updates %s', async offset => {
  vi.resetModules();
  const { walletBalance: freshWalletBalance } = await import('../src/onchain.ts');
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (url.includes('coingecko')) return Response.json(Object.fromEntries(['ethereum', 'avalanche-2', 'solana', 'the-open-network', 'usd-coin'].map(id => [id, { eur: 1, usd: 1, gbp: 1, last_updated_at: (Date.now() + offset) / 1000 }])));
    const body = JSON.parse(init.body as string);
    return Response.json({ jsonrpc: '2.0', id: 1, result: body.method === 'eth_chainId' ? '0x1' : body.method === 'eth_call' ? '0x' + '0'.repeat(64) : '0x0' });
  }));
  await expect(freshWalletBalance(input)).rejects.toThrow('stale quote');
});
describe('Solana (Workers-compatible RPC)', () => {
  const OWNER = 'vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg';
  const ATA = '9jrTvdU2Am3UmgSAX8EKS9wwrSufkWRbZzEukDogqpQg'; // verified on mainnet: USDC token account owned by OWNER
  const sol = { ...input, chain: 'solana', address: OWNER } as const;
  const token = (over: Record<string, unknown> = {}) => ({ owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', data: { parsed: { info: { mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', owner: OWNER, tokenAmount: { amount: '2500000', decimals: 6 } } } }, ...over });
  function stubSol(account: unknown) {
    const calls: { url: string; body?: any }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const body = init.body ? JSON.parse(init.body as string) : undefined;
      calls.push({ url, body });
      if (url.includes('coingecko')) return Response.json(market());
      return Response.json({ jsonrpc: '2.0', id: 1, result: body.params[0] === OWNER ? { value: { lamports: 1500000000, owner: '11111111111111111111111111111111', data: ['', 'base64'] } } : { value: account } });
    }));
    return calls;
  }
  it('derives the USDC associated token account', async () => {
    expect(await (await import('../src/onchain.ts')).solanaUsdcAta(OWNER)).toBe(ATA);
  });
  it('avoids api.mainnet-beta.solana.com (it blocks Cloudflare Workers) and the indexed getTokenAccountsByOwner', async () => {
    const calls = stubSol(token());
    const res = await (await fresh())(sol);
    const rpc = calls.filter(c => !c.url.includes('coingecko'));
    expect(rpc.every(c => c.url === 'https://solana-rpc.publicnode.com')).toBe(true);
    expect(rpc.map(c => c.body.method)).toEqual(['getAccountInfo', 'getAccountInfo']);
    expect(rpc[0]!.body.params[0]).toBe(OWNER);
    expect(rpc[1]!.body.params[0]).toBe(ATA);
    expect(res).toMatchObject({ nativeAmount: '1.500000000', usdcAmount: '2.500000', balanceMinor: 400 });
  });
  it('falls to tatum after a 429 on publicnode; one endpoint serves both reads', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const body = init.body ? JSON.parse(init.body as string) : undefined;
      if (url.includes('coingecko')) return Response.json(market());
      calls.push(url);
      if (url.includes('publicnode')) return new Response('limit', { status: 429 });
      return Response.json({ jsonrpc: '2.0', id: 1, result: { value: body.params[0] === OWNER ? { lamports: 1500000000 } : token() } });
    }));
    expect(await (await fresh())(sol)).toMatchObject({ nativeAmount: '1.500000000', usdcAmount: '2.500000' });
    expect(calls).toEqual(['https://solana-rpc.publicnode.com', 'https://solana-mainnet.gateway.tatum.io', 'https://solana-mainnet.gateway.tatum.io']);
  });
  it('a nonexistent owner account is zero SOL', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('coingecko') ? Response.json(market()) : Response.json({ jsonrpc: '2.0', id: 1, result: { value: null } })));
    expect(await (await fresh())(sol)).toMatchObject({ nativeAmount: '0.000000000', usdcAmount: '0.000000' });
  });
  it('a missing token account is a zero USDC balance', async () => {
    stubSol(null);
    expect(await (await fresh())(sol)).toMatchObject({ usdcAmount: '0.000000' });
  });
  it.each([['wrong mint', token({ data: { parsed: { info: { mint: 'x', owner: OWNER, tokenAmount: { amount: '1', decimals: 6 } } } } })], ['wrong program', token({ owner: '11111111111111111111111111111111' })], ['no parsed data', { owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', data: ['', 'base64'] }], ['undefined', undefined]])('fails closed on %s', async (_n, account) => {
    stubSol(account);
    await expect((await fresh())(sol)).rejects.toThrow();
  });
});

// Differential vectors: (owner, token account) pairs read from 12 recent mainnet USDC transactions on 2026-11-29.
// 13 of 16 accounts were the canonical associated token account; these are 8 of them.
const ATA_VECTORS: [string, string][] = [
  ['GcuykVLyqiLTCvYRRU6jncCWUPgw1qZh4aFFVure23eM', '99aWdnTakApN71cuotHHzMqPcjCgVLsdfiM9RYPXhuc4'],
  ['CADzDYQSkj7pHcNdxJF2ZkKAneJVCoEodBNg6y7H4ug8', 'yoahGsDeiCqfr7x9wmxdemkrTmEnwCg2yk8ZbzqQwiH'],
  ['5QtyKPHtWUf45bNb5buQ6UxpL2ekSJxBCK9g8xMCsc9U', '6VHz6WyCN1GuAQBvPn8AVorzRqwsHh91DDovQ5SUHhT4'],
  ['4dt2eyevqzKT6TCYSEYoKEtCPJKFUpmGR8EPdZHqj5Q6', '6j72FyX525G9UZR2i7BK5DHaB5nXtQdF2VCaWi9tQck3'],
  ['7uTT8Xi5RWXzy7h9XL244GRgEycDYDhLjr3ZyNdXi8pZ', '4nvJ5zWdVspxJiNZzB127U6amPH98SFFkBx2JZrAduia'],
  ['BBBxCUC8QfNgy65JooN29itZuD2Qh27cajDSTZKEDwYd', '9hH4vdEz7LdEayrNfstPCMrMpfck57xDwZ3vDgTiZMaA'],
  ['9Aq7No2C4QfKuDmuye3KnaC2Bk95RK4nM2ehPU6GeEyM', '7E86JkaSQWXnukatfYKR4kYnFwGsGKAVCSHWYnShw8mU'],
  ['HueMPvaJ48Ls2RGqorM9SB9TzW3KzZd5dqvTbYgNTNSS', '4VxGVBopu1r3iXwqhv8UhHBbMny4Kyk4cDKHRRZkYtYj'],
];
it.each(ATA_VECTORS)('derives the canonical USDC token account of %s', async (owner, ata) => {
  const { solanaUsdcAta } = await import('../src/onchain.ts');
  expect(await solanaUsdcAta(owner)).toBe(ata);
});

describe('Coinbase Exchange fallback (CoinGecko throttled)', () => {
  const iso = (ageMs = 5000) => new Date(Date.now() - ageMs).toISOString();
  const tk = (bid: string, ask: string, ageMs = 5000) => ({ bid, ask, price: bid, time: iso(ageMs) });
  const defaults: Record<string, any> = {
    'ETH-USD': tk('2000.00', '2002.00'), 'USDC-EUR': tk('0.905', '0.915'), 'USDC-GBP': tk('0.80', '0.80'),
  };
  function stub(opts: { cg?: number; tickers?: Record<string, any>; chainId?: string } = {}) {
    const calls: string[] = [];
    const t = { ...defaults, ...opts.tickers };
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      calls.push(url);
      expect(init.redirect).toBe('manual');
      expect((init.headers as Record<string, string>)['user-agent']).toContain('two-cents-backend');
      if (url.includes('coingecko')) return opts.cg === undefined ? Response.json(market()) : new Response('throttled', { status: opts.cg });
      const m = url.match(/products\/([A-Z]+-[A-Z]+)\/ticker/);
      if (m) return t[m[1]!] === undefined ? new Response('nf', { status: 404 }) : Response.json(t[m[1]!]);
      const body = JSON.parse(init.body as string);
      return Response.json({ jsonrpc: '2.0', id: 1, result: body.method === 'eth_chainId' ? (opts.chainId ?? '0x1') : body.method === 'eth_call' ? '0x' + (2500000).toString(16).padStart(64, '0') : '0x' + (10n ** 18n).toString(16) });
    }));
    return calls;
  }
  it('prices from the mid of bid/ask: exact cents in EUR and USD', async () => {
    const calls = stub({ cg: 429 });
    // USD = 1 ETH * mid(2000,2002)=2001 + 2.5 USDC = 2003.5; EUR = 2003.5 * mid(0.905,0.915)=0.91 = 1823.185
    expect(await (await fresh())(input)).toMatchObject({ currency: 'EUR', balanceMinor: 182318, stableSymbol: 'USDC' });
    expect(calls.filter(u => u.includes('coinbase')).sort()).toEqual(['https://api.exchange.coinbase.com/products/ETH-USD/ticker', 'https://api.exchange.coinbase.com/products/USDC-EUR/ticker']);
    expect(await (await fresh())({ ...input, currency: 'USD' })).toMatchObject({ balanceMinor: 200350 });
    expect(calls.some(u => u.includes('USDC-USD'))).toBe(false);
  });
  it('falls back on a CoinGecko network error too', async () => {
    stub();
    const f = (fetch as any);
    const orig = f.getMockImplementation();
    f.mockImplementation(async (url: string, init: RequestInit) => { if (url.includes('coingecko')) throw new TypeError('net'); return orig(url, init); });
    expect(await (await fresh())(input)).toMatchObject({ balanceMinor: 182318 });
  });
  it('values USDG at exactly 1 USD and keeps stableSymbol USDG', async () => {
    stub({ cg: 429, chainId: '0x1237' });
    expect(await (await fresh())({ ...rh, currency: 'USD' })).toMatchObject({ stableSymbol: 'USDG', usdcAmount: '2.500000', balanceMinor: 200350 });
  });
  it('fails closed on a stale ticker', async () => {
    stub({ cg: 429, tickers: { 'ETH-USD': tk('2000', '2002', 16 * 60000) } });
    await expect((await fresh())(input)).rejects.toThrow();
    stub({ cg: 429, tickers: { 'USDC-EUR': tk('0.905', '0.915', -31000) } });
    await expect((await fresh())(input)).rejects.toThrow();
  });
  it('fails closed on a spread of 2 % or more', async () => {
    stub({ cg: 429, tickers: { 'ETH-USD': tk('1980', '2020') } }); // 40 / 2000 = 2 %
    await expect((await fresh())(input)).rejects.toThrow();
  });
  it('fails closed on a missing or malformed ticker', async () => {
    stub({ cg: 429, tickers: { 'USDC-EUR': undefined } });
    await expect((await fresh())(input)).rejects.toThrow();
    stub({ cg: 429, tickers: { 'ETH-USD': tk('0', '2002') } });
    await expect((await fresh())(input)).rejects.toThrow();
    stub({ cg: 429, tickers: { 'ETH-USD': tk('2002', '2000') } });
    await expect((await fresh())(input)).rejects.toThrow();
  });
  it('does not call Coinbase when CoinGecko succeeds', async () => {
    const calls = stub();
    await (await fresh())(input);
    expect(calls.some(u => u.includes('coinbase'))).toBe(false);
  });
});

describe('RPC endpoint fallback', () => {
  const BASE = ['https://base-rpc.publicnode.com', 'https://base.drpc.org', 'https://mainnet.base.org'];
  const baseIn = { ...input, chain: 'base' } as const;
  type H = (url: string, method: string) => Response | Promise<Response>;
  function stub(handler: H) {
    const calls: { url: string; method?: string }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const method = init.body ? JSON.parse(init.body as string).method : undefined;
      calls.push({ url, method });
      if (url.includes('coingecko')) return Response.json(market());
      return handler(url, method);
    }));
    return calls;
  }
  const ok = (method: string, chainId = '0x2105', eth = 1n) => Response.json({ jsonrpc: '2.0', id: 1, result: method === 'eth_chainId' ? chainId : method === 'eth_call' ? '0x' + (1000000).toString(16).padStart(64, '0') : '0x' + (eth * 10n ** 18n).toString(16) });
  it('falls to the second endpoint after a 429 on the first', async () => {
    const calls = stub((url, m) => url === BASE[0] ? new Response('limit', { status: 429 }) : ok(m));
    const res = await (await fresh())(baseIn);
    expect(res).toMatchObject({ chain: 'base', nativeAmount: '1.000000000000000000', usdcAmount: '1.000000' });
    expect(calls.filter(c => !c.url.includes('coingecko')).map(c => c.url)).toEqual([BASE[0], ...Array(3).fill(BASE[1])]);
  });
  it('falls through on a network error and on a JSON-RPC error object', async () => {
    stub((url, m) => { if (url === BASE[0]) throw new TypeError('network'); return url === BASE[1] ? Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32005, message: 'x' } }) : ok(m); });
    expect(await (await fresh())(baseIn)).toMatchObject({ chain: 'base' });
  });
  it('a wrong chain ID on the first endpoint fails closed without trying the second', async () => {
    const calls = stub((_u, m) => ok(m, '0x1'));
    await expect((await fresh())(baseIn)).rejects.toThrow('chain');
    expect(calls.filter(c => !c.url.includes('coingecko')).map(c => c.url)).toEqual([BASE[0]]);
  });
  it('returns an error when every endpoint fails', async () => {
    const calls = stub(() => new Response('limit', { status: 429 }));
    await expect((await fresh())(baseIn)).rejects.toThrow();
    expect(calls.filter(c => !c.url.includes('coingecko')).map(c => c.url)).toEqual(BASE);
  });
  it('uses one endpoint per balance: a mid-read failure restarts every read on the next endpoint', async () => {
    const calls = stub((url, m) => url === BASE[0] && m === 'eth_call' ? new Response('limit', { status: 429 }) : ok(m, '0x2105', url === BASE[0] ? 9n : 1n));
    const res = await (await fresh())(baseIn);
    expect(res.nativeAmount).toBe('1.000000000000000000'); // the first endpoint's 9 ETH was discarded
    expect(calls.filter(c => !c.url.includes('coingecko')).map(c => `${c.url}|${c.method}`)).toEqual([
      `${BASE[0]}|eth_chainId`, `${BASE[0]}|eth_getBalance`, `${BASE[0]}|eth_call`,
      `${BASE[1]}|eth_chainId`, `${BASE[1]}|eth_getBalance`, `${BASE[1]}|eth_call`]);
  });
  it('a hung endpoint times out per attempt (real timers) and the next one answers within the deadline', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => {
      const method = init.body ? JSON.parse(init.body as string).method : '';
      if (url.includes('coingecko')) return Promise.resolve(Response.json(market()));
      if (url !== BASE[0]) return Promise.resolve(ok(method));
      return new Promise<Response>((_res, rej) => init.signal!.addEventListener('abort', () => rej(init.signal!.reason)));
    }));
    const t0 = Date.now();
    expect(await (await fresh())(baseIn)).toMatchObject({ chain: 'base' });
    expect(Date.now() - t0).toBeLessThan(9000);
  }, 15000);
  it('logs only the fixed event with chain and numeric status', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    stub((url, m) => url === BASE[0] ? new Response('limit', { status: 429 }) : ok(m));
    await (await fresh())(baseIn);
    expect(warn.mock.calls.map(c => c[0])).toContain(JSON.stringify({ evt: 'wallet_rpc_fallback', chain: 'base', status: 429 }));
    expect(JSON.stringify(warn.mock.calls)).not.toContain(address);
    warn.mockRestore();
  });
});

describe('TON provider fallback', () => {
  const A = 'EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAd99';
  const ton = { ...input, chain: 'ton', address: A } as const;
  const V2 = 'https://toncenter.com/api/v2/getAddressBalance?address=' + A, V3 = 'https://toncenter.com/api/v3/account?address=' + A, API = 'https://tonapi.io/v2/accounts/' + A;
  const v2 = (r: unknown = '1500000000') => Response.json({ ok: true, result: r });
  const v3 = (b: unknown = '1500000000') => Response.json({ balance: b, status: 'active' });
  const api = (raw = '{"address":"0:0","balance":1500000000,"status":"active"}') => new Response(raw);
  const lim = () => new Response('limit', { status: 429 });
  function stubTon(h: Record<string, () => Response>) {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('coingecko')) return Response.json(market());
      calls.push(url);
      return h[url]!();
    }));
    return calls;
  }
  it('v2 429 then v3 answers', async () => {
    const calls = stubTon({ [V2]: lim, [V3]: () => v3() });
    expect(await (await fresh())(ton)).toMatchObject({ nativeAmount: '1.500000000' });
    expect(calls).toEqual([V2, V3]);
  });
  it('v2 and v3 fail, tonapi answers', async () => {
    const calls = stubTon({ [V2]: lim, [V3]: () => { throw new TypeError('network'); }, [API]: () => api() });
    expect(await (await fresh())(ton)).toMatchObject({ nativeAmount: '1.500000000' });
    expect(calls).toEqual([V2, V3, API]);
  });
  it('a never-used address is zero on every provider', async () => {
    stubTon({ [V2]: () => v2('0') });
    expect(await (await fresh())(ton)).toMatchObject({ nativeAmount: '0.000000000' });
    stubTon({ [V2]: lim, [V3]: lim, [API]: () => api('{"balance":0,"status":"nonexist"}') });
    expect(await (await fresh())(ton)).toMatchObject({ nativeAmount: '0.000000000' });
  });
  it('every provider failing is an error', async () => {
    stubTon({ [V2]: lim, [V3]: lim, [API]: lim });
    await expect((await fresh())(ton)).rejects.toThrow();
  });
  it.each([['v2 non-digit', { [V2]: () => v2('1e9') }], ['v2 number', { [V2]: () => v2(5) }], ['v2 ok:false', { [V2]: () => Response.json({ ok: false, result: 'x' }) }], ['v3 malformed', { [V2]: lim, [V3]: () => v3('-5') }], ['v3 number', { [V2]: lim, [V3]: () => v3(5) }], ['v3 bad status', { [V2]: lim, [V3]: () => Response.json({ balance: '5', status: 'weird' }) }],
    ['tonapi string', { [V2]: lim, [V3]: lim, [API]: () => api('{"balance":"5","status":"active"}') }], ['tonapi float', { [V2]: lim, [V3]: lim, [API]: () => api('{"balance":1.5e9,"status":"active"}') }], ['tonapi unsafe', { [V2]: lim, [V3]: lim, [API]: () => api('{"balance":9007199254740993,"status":"active"}') }]] as const)('malformed %s fails closed without trying the next provider', async (_n, h) => {
    const calls = stubTon(h as any);
    await expect((await fresh())(ton)).rejects.toThrow();
    expect(calls.length).toBe(Object.keys(h).length);
  });
});

describe('Coinbase ticker cache revalidates exchange time', () => {
  afterEach(() => vi.useRealTimers());
  const T0 = Date.parse('2030-01-01T00:00:00Z');
  // Each ticker's exchange time = (virtual now) - ageOf(product) at the moment it is served.
  function stubCb(ageOf: (product: string) => number, onTicker?: (product: string) => Promise<void> | void) {
    const served: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (url.includes('coingecko')) return new Response('throttled', { status: 429 });
      const m = url.match(/products\/([A-Z]+-[A-Z]+)\/ticker/);
      if (m) {
        served.push(m[1]!);
        await onTicker?.(m[1]!);
        const px = m[1] === 'ETH-USD' ? ['2000', '2000'] : ['1', '1'];
        return Response.json({ bid: px[0], ask: px[1], time: new Date(Date.now() - ageOf(m[1]!)).toISOString() });
      }
      const body = JSON.parse(init.body as string);
      return Response.json({ jsonrpc: '2.0', id: 1, result: body.method === 'eth_chainId' ? '0x1' : body.method === 'eth_call' ? '0x' + '0'.repeat(64) : '0x' + (10n ** 18n).toString(16) });
    }));
    return served;
  }
  it('a ticker cached just inside the limit is refetched once it ages past 15 min (cache TTL still valid)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(T0);
    let age = 899000; // 14m59s
    const served = stubCb(() => age);
    const w = await fresh();
    expect(await w({ ...input, currency: 'USD' })).toMatchObject({ balanceMinor: 200000 });
    expect(served).toEqual(['ETH-USD']);
    vi.setSystemTime(T0 + 20000); // 20 s later: inside the 30 s cache TTL, but the exchange time is now 15m19s old
    age = 1000; // the exchange recovered: a refetch returns a fresh ticker
    expect(await w({ ...input, currency: 'USD' })).toMatchObject({ balanceMinor: 200000 });
    expect(served).toEqual(['ETH-USD', 'ETH-USD']);
  });
  it('...and is rejected (never valued) if the refetch is still stale', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(T0);
    const t = T0 - 899000;
    const served = stubCb(() => Date.now() - t); // exchange time frozen at T0 - 899 s
    const w = await fresh();
    await w({ ...input, currency: 'USD' });
    vi.setSystemTime(T0 + 20000);
    await expect(w({ ...input, currency: 'USD' })).rejects.toThrow();
    expect(served).toEqual(['ETH-USD', 'ETH-USD']);
  });
  it('a cache hit within TTL and limits is served without refetch; past the 30 s TTL it refetches', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(T0);
    const served = stubCb(() => 1000);
    const w = await fresh();
    await w({ ...input, currency: 'USD' });
    vi.setSystemTime(T0 + 20000);
    await w({ ...input, currency: 'USD' });
    expect(served).toEqual(['ETH-USD']);
    vi.setSystemTime(T0 + 31000);
    await w({ ...input, currency: 'USD' });
    expect(served).toEqual(['ETH-USD', 'ETH-USD']);
  });
  it('a ticker that expires while the parallel fetches run is not valued', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(T0);
    // ETH-USD is 14m59.5s old when served; the slow USDC-EUR answer arrives 1 s later (real macrotask, virtual +1 s).
    stubCb(p => p === 'ETH-USD' ? 899500 : 1000, async p => {
      if (p === 'USDC-EUR') { await new Promise(r => setTimeout(r, 0)); vi.setSystemTime(Date.now() + 1000); }
    });
    await expect((await fresh())(input)).rejects.toThrow(); // primary (CoinGecko) error is surfaced; nothing was valued
    // control: the same tickers without the 1 s delay are valued
    stubCb(p => p === 'ETH-USD' ? 899500 : 1000);
    expect(await (await fresh())(input)).toMatchObject({ currency: 'EUR' });
  });
});

describe('shared 12 s deadline', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
  it('every endpoint hangs: the read is rejected at the deadline without reaching quotes', async () => {
    vi.useFakeTimers();
    // AbortSignal.timeout uses an internal (unfaked) timer; route it through the faked setTimeout.
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
      const c = new AbortController();
      setTimeout(() => c.abort(new DOMException('timeout', 'TimeoutError')), ms);
      return c.signal;
    });
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => {
      urls.push(url);
      return new Promise<Response>((_res, rej) => init.signal!.addEventListener('abort', () => rej(init.signal!.reason)));
    }));
    const w = await fresh();
    const settled = w({ ...input, chain: 'base' }).then(() => 'resolved', e => e as Error);
    await vi.advanceTimersByTimeAsync(13000);
    expect(await settled).toBeInstanceOf(Error);
    expect(urls).toEqual(['https://base-rpc.publicnode.com', 'https://base.drpc.org', 'https://mainnet.base.org']);
  });
});

describe('Solana native account reads', () => {
  const OWNER = 'vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg';
  const sol = { ...input, chain: 'solana', address: OWNER } as const;
  it('reads the owner with a zero-length data slice', async () => {
    const calls: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (url.includes('coingecko')) return Response.json(market());
      const body = JSON.parse(init.body as string);
      calls.push(body);
      return Response.json({ jsonrpc: '2.0', id: 1, result: { value: body.params[0] === OWNER ? { lamports: 1000000000, owner: '11111111111111111111111111111111', data: ['', 'base64'] } : null } });
    }));
    expect(await (await fresh())(sol)).toMatchObject({ nativeAmount: '1.000000000' });
    expect(calls[0].method).toBe('getAccountInfo');
    expect(calls[0].params[0]).toBe(OWNER);
    expect(calls[0].params[1]).toMatchObject({ encoding: 'base64', dataSlice: { offset: 0, length: 0 }, commitment: 'finalized' });
  });
  it('lamports of an account owned by a non-system program still count as the native balance', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (url.includes('coingecko')) return Response.json(market());
      const body = JSON.parse(init.body as string);
      return Response.json({ jsonrpc: '2.0', id: 1, result: { value: body.params[0] === OWNER ? { lamports: 2500000000, owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', data: ['', 'base64'] } : null } });
    }));
    expect(await (await fresh())(sol)).toMatchObject({ nativeAmount: '2.500000000', usdcAmount: '0.000000' });
  });
});

describe('egress relay (last resort)', () => {
  const RELAY = 'https://relay.test/api/egress';
  const env = { EGRESS_RELAY_URL: RELAY, ETHERFI_RELAY_SECRET: 'relay-secret-xyz' };
  const A = 'EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAd99';
  const ton = { ...input, chain: 'ton', address: A } as const;
  const V2 = 'https://toncenter.com/api/v2/getAddressBalance?address=' + A, V3 = 'https://toncenter.com/api/v3/account?address=' + A, API = 'https://tonapi.io/v2/accounts/' + A;
  const envelope = (status: number, body: string) => Response.json({ status, body });
  type Handler = (target: string, address?: string) => Response;
  function stubAll(opts: { cg?: number; relay?: Handler; direct?: Record<string, () => Response>; tickers?: boolean }) {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url === RELAY) { const b = JSON.parse(init.body as string); return opts.relay ? opts.relay(b.target, b.address) : new Response('x', { status: 500 }); }
      if (url.includes('coingecko')) return opts.cg === undefined ? Response.json(market()) : new Response('throttled', { status: opts.cg });
      if (opts.direct?.[url]) return opts.direct[url]!();
      if (url.includes('coinbase')) return opts.tickers ? Response.json({ bid: '1', ask: '1', time: new Date().toISOString() }) : new Response('nf', { status: 404 });
      if (url.includes('toncenter') || url.includes('tonapi')) return new Response('limit', { status: 429 });
      const body = JSON.parse(init.body as string);
      return Response.json({ jsonrpc: '2.0', id: 1, result: body.method === 'eth_chainId' ? '0x1' : body.method === 'eth_call' ? '0x' + '0'.repeat(64) : '0x' + (10n ** 18n).toString(16) });
    }));
    return calls;
  }
  const relayCalls = (calls: { url: string; init: RequestInit }[]) => calls.filter(c => c.url === RELAY);
  const body = (c: { init: RequestInit }) => JSON.parse(c.init.body as string);

  it('CoinGecko: direct first; relay only after direct fails; Coinbase after both', async () => {
    const calls = stubAll({ cg: 429, relay: t => t === 'coingecko' ? envelope(200, JSON.stringify(market({ ethereum: { eur: 2000, usd: 2000, gbp: 2000, last_updated_at: nowS() } }))) : envelope(404, '') });
    expect(await (await fresh())(input, env)).toMatchObject({ balanceMinor: 200000 });
    const order = calls.map(c => c.url.includes('coingecko') ? 'cg' : c.url === RELAY ? 'relay' : c.url.includes('coinbase') ? 'cb' : 'rpc');
    expect(order.indexOf('cg')).toBeLessThan(order.indexOf('relay'));
    expect(order).not.toContain('cb');
    expect(body(relayCalls(calls)[0]!)).toEqual({ target: 'coingecko' });
    const ok = stubAll({});
    await (await fresh())(input, env);
    expect(relayCalls(ok)).toHaveLength(0);
  });
  it('relay CoinGecko data is validated like direct data (stale or malformed is refused, falls to Coinbase)', async () => {
    const stale = { eur: 1, usd: 1, gbp: 1, last_updated_at: nowS() - 3600 };
    for (const data of [market({ ethereum: stale }), market({ 'usd-coin': undefined }), market({ ethereum: { eur: 0, usd: 1, gbp: 1, last_updated_at: nowS() } })]) {
      const calls = stubAll({ cg: 429, relay: () => envelope(200, JSON.stringify(data)) });
      await expect((await fresh())(input, env)).rejects.toThrow();
      expect(calls.some(c => c.url.includes('coinbase'))).toBe(true);
    }
    stubAll({ cg: 429, relay: () => envelope(200, 'not json') });
    await expect((await fresh())(input, env)).rejects.toThrow();
  });
  it('relay failure (HTTP, envelope status, network) falls through to Coinbase', async () => {
    for (const relay of [() => new Response('x', { status: 500 }), () => envelope(429, 'limit'), () => { throw new TypeError('net'); }] as Handler[]) {
      const calls = stubAll({ cg: 429, relay, tickers: true });
      expect(await (await fresh())(input, env)).toMatchObject({ currency: 'EUR' });
      expect(calls.some(c => c.url.includes('coinbase'))).toBe(true);
    }
  });
  it('relay quotes share the cache with direct quotes', async () => {
    const calls = stubAll({ cg: 429, relay: () => envelope(200, JSON.stringify(market())) });
    const w = await fresh();
    await w(input, env); await w(input, env);
    expect(relayCalls(calls)).toHaveLength(1);
  });
  it('missing, partial or non-https relay config skips the relay (fail closed as before)', async () => {
    for (const e of [{}, { EGRESS_RELAY_URL: RELAY }, { ETHERFI_RELAY_SECRET: 'x' }, { EGRESS_RELAY_URL: 'http://relay.test/api/egress', ETHERFI_RELAY_SECRET: 'x' }]) {
      const calls = stubAll({ cg: 429, relay: () => envelope(200, JSON.stringify(market())) });
      await expect((await fresh())(input, e)).rejects.toThrow();
      expect(relayCalls(calls)).toHaveLength(0);
      const t = stubAll({ relay: () => envelope(200, '{}') });
      await expect((await fresh())(ton, e)).rejects.toThrow();
      expect(relayCalls(t)).toHaveLength(0);
    }
  });
  it('TON: relay only after the three direct providers; order tonapi, v3, v2; address only in the body', async () => {
    const calls = stubAll({ relay: t => t === 'tonapi' ? envelope(429, 'limit') : t === 'toncenter_v3' ? envelope(200, '{"balance":"1500000000","status":"active"}') : envelope(500, '') });
    expect(await (await fresh())(ton, env)).toMatchObject({ nativeAmount: '1.500000000' });
    const urls = calls.filter(c => !c.url.includes('coingecko')).map(c => c.url);
    expect(urls).toEqual([V2, V3, API, RELAY, RELAY]);
    expect(relayCalls(calls).map(body)).toEqual([{ target: 'tonapi', address: A }, { target: 'toncenter_v3', address: A }]);
    expect(RELAY).not.toContain(A);
  });
  it('TON: relay tonapi success, same parsing; malformed relay data fails closed without trying the next', async () => {
    stubAll({ relay: () => envelope(200, '{"balance":1500000000,"status":"active"}') });
    expect(await (await fresh())(ton, env)).toMatchObject({ nativeAmount: '1.500000000' });
    const calls = stubAll({ relay: () => envelope(200, '{"balance":"5","status":"active"}') });
    await expect((await fresh())(ton, env)).rejects.toThrow();
    expect(relayCalls(calls)).toHaveLength(1);
  });
  it('TON: relay toncenter v2 is the final step; all failing is an error', async () => {
    const calls = stubAll({ relay: t => t === 'toncenter_v2' ? envelope(200, '{"ok":true,"result":"7"}') : envelope(429, '') });
    expect(await (await fresh())(ton, env)).toMatchObject({ nativeAmount: '0.000000007' });
    expect(relayCalls(calls).map(c => body(c).target)).toEqual(['tonapi', 'toncenter_v3', 'toncenter_v2']);
    stubAll({ relay: () => envelope(429, '') });
    await expect((await fresh())(ton, env)).rejects.toThrow();
  });
  it('the relay secret goes only to EGRESS_RELAY_URL; no wallet address leaves for EVM relay calls', async () => {
    const calls = stubAll({ cg: 429, relay: () => envelope(200, JSON.stringify(market())) });
    await (await fresh())(input, env);
    const calls2 = stubAll({ relay: () => envelope(200, '{"balance":5,"status":"active"}') });
    await (await fresh())(ton, env);
    for (const c of [...calls, ...calls2]) {
      const hdrs = JSON.stringify(c.init.headers);
      expect(hdrs.includes(env.ETHERFI_RELAY_SECRET)).toBe(c.url === RELAY);
      expect(String(c.init.body ?? '').includes(env.ETHERFI_RELAY_SECRET)).toBe(false);
      expect(c.url.includes(env.ETHERFI_RELAY_SECRET)).toBe(false);
    }
    expect(relayCalls(calls).every(c => !String(c.init.body).includes(address))).toBe(true);
  });
  it('never logs the address or the relay secret', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubAll({ relay: () => envelope(429, '') });
    await (await fresh())(ton, env).catch(() => {});
    stubAll({ cg: 429, relay: () => new Response('x', { status: 500 }) });
    await (await fresh())(input, env).catch(() => {});
    const logged = JSON.stringify(warn.mock.calls);
    warn.mockRestore();
    expect(logged).not.toContain(A);
    expect(logged).not.toContain(address);
    expect(logged).not.toContain(env.ETHERFI_RELAY_SECRET);
  });
});
