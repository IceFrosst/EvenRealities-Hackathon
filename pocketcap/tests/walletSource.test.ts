import { afterEach, expect, it, vi } from 'vitest';
import { WalletSource } from '../src/sources/walletSource.ts';
afterEach(() => vi.unstubAllGlobals());
const raw = { chain: 'ethereum', currency: 'EUR', balanceMinor: 12345, nativeSymbol: 'ETH', nativeAmount: '1.000000000000000000', usdcAmount: '0.000000', stableSymbol: 'USDC', asOfIso: new Date().toISOString() };
it('applies verified minor units without persisting addresses', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(raw))));
  const setLiveBank = vi.fn(); const source = new WalletSource({ setLiveBank }, () => 'EUR', () => {});
  expect(await source.connect('ethereum', '0xpublic')).toBe(true);
  expect(setLiveBank).toHaveBeenLastCalledWith(expect.objectContaining({ ownCents: 12345, sample: false }));
  expect(source.message()).toContain('tracked USDC');
});
it('does not substitute samples or accept partial responses', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}')));
  const setLiveBank = vi.fn(); const source = new WalletSource({ setLiveBank }, () => 'EUR', () => {});
  expect(await source.connect('ethereum', 'address')).toBe(false);
  expect(setLiveBank).toHaveBeenLastCalledWith(expect.objectContaining({ fxMissing: true }));
  expect(source.message()).toContain('No sample');
});
it.each(['disconnect', 'invalidate'] as const)('ignores completion after %s', async action => {
  let resolve!: (r: Response) => void;
  vi.stubGlobal('fetch', () => new Promise<Response>(r => { resolve = r; }));
  const setLiveBank = vi.fn(); const source = new WalletSource({ setLiveBank }, () => 'EUR', () => {});
  const request = source.connect('ethereum', 'address'); source[action]();
  resolve(new Response(JSON.stringify(raw))); expect(await request).toBe(false);
  expect(setLiveBank.mock.calls.some(([v]) => v?.ownCents === 12345)).toBe(false);
});
it('ignores an old-currency response and permits a verified retry after failure', async () => {
  let resolve!: (r: Response) => void;
  let currency: 'EUR' | 'USD' = 'EUR';
  vi.stubGlobal('fetch', () => new Promise<Response>(r => { resolve = r; }));
  const setLiveBank = vi.fn(); const source = new WalletSource({ setLiveBank }, () => currency, () => {});
  const pending = source.connect('ethereum', 'address'); currency = 'USD'; source.invalidate();
  resolve(new Response(JSON.stringify(raw))); expect(await pending).toBe(false);
  expect(setLiveBank).toHaveBeenLastCalledWith(expect.objectContaining({ currency: 'USD', fxMissing: true }));
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('{}')).mockResolvedValueOnce(new Response(JSON.stringify({ ...raw, currency: 'USD' }))));
  expect(await source.connect('ethereum', 'address')).toBe(false);
  expect(await source.connect('ethereum', 'address')).toBe(true);
  expect(setLiveBank).toHaveBeenLastCalledWith(expect.objectContaining({ currency: 'USD', ownCents: 12345 }));
});
it('attributes only fresh verified wallet banks to chat and clears attribution on failure', async () => {
  const setLiveBank = vi.fn();
  const source = new WalletSource({ setLiveBank }, () => 'EUR', () => {});
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(raw))));
  await source.connect('ethereum', 'address');
  const bank = setLiveBank.mock.calls.at(-1)![0];
  expect(source.matches(bank)).toBe(true);
  expect(source.matches({ ...bank, fetchedAtIso: new Date(0).toISOString() })).toBe(false);
  source.invalidate(); expect(source.matches(bank)).toBe(false);
});
