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
it('does not call a testnet for Robinhood', async () => {
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
  await expect(walletBalance({ ...input, chain: 'robinhood' })).rejects.toThrow('unavailable');
  expect(fetch).not.toHaveBeenCalled();
});

describe('wallet endpoint gates', () => {
  it('rejects disallowed origin, wrong method, oversized body and invalid request', async () => {
    const { default: worker } = await import('../src/index.ts');
    const { makeEnv, post } = await import('./helpers.ts');
    expect((await worker.fetch(post('/v1/onchain/balance', input, { origin: 'https://evil.example' }), makeEnv())).status).toBe(403);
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
