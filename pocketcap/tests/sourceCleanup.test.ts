import { expect, it, vi } from 'vitest';
import { EtherfiSource } from '../src/sources/moneySource.ts';
import { createSampleEtherfiConnector } from '../src/sources/etherfi.ts';
import { WalletSource } from '../src/sources/walletSource.ts';
import { ExchangeSource } from '../src/sources/exchangeSource.ts';
import type { ExchangeSession } from '../src/sources/exchange.ts';

const etherfi = (target: { setLiveBank: ReturnType<typeof vi.fn> }) =>
  new EtherfiSource(createSampleEtherfiConnector(), target, { setTimer: () => 0, clearTimer: () => {} });

it('inactive retained ether.fi cleanup preserves the selected wallet fail-closed bank', () => {
  const target = { setLiveBank: vi.fn(), setLiveSpending: vi.fn() };
  const source = etherfi(target);
  const wallet = new WalletSource(target, () => 'EUR', () => {});
  wallet.invalidate();
  const sentinel = target.setLiveBank.mock.calls.at(-1)![0];
  target.setLiveBank.mockClear();
  source.disconnect();
  expect(source.ownsBank()).toBe(false);
  expect(target.setLiveBank).not.toHaveBeenCalled();
  expect(target.setLiveSpending).not.toHaveBeenCalled();
  expect(sentinel).toMatchObject({ fxMissing: true, ownCents: 0 });
  wallet.disconnect();
  expect(target.setLiveBank).toHaveBeenCalledOnce();
  expect(target.setLiveBank).toHaveBeenCalledWith(null);
});

it('inactive ether.fi and wallet cleanup do not steal a pending exchange resume', async () => {
  const target = { setLiveBank: vi.fn() };
  let finish!: (value: { ok: true; value: ExchangeSession }) => void;
  const exchange = new ExchangeSource({ fetch: vi.fn() }, target, {
    canSave: () => true, save: async () => true, remove: async () => true,
  }, { provider: 'bitpanda', apiKey: 'retained-key' }, {
    open: () => new Promise(resolve => { finish = resolve; }),
  });
  const pending = exchange.resume();
  etherfi(target).disconnect();
  new WalletSource(target, () => 'EUR', () => {}).disconnect();
  expect(exchange.ownsBank()).toBe(true);
  expect(target.setLiveBank).not.toHaveBeenCalled();
  finish({ ok: true, value: {
    provider: 'bitpanda', verify: vi.fn(),
    balances: async () => ({ ok: true, value: { balances: [{ currency: 'EUR', available: '42.00', total: '42.00' }], fetchedAtIso: new Date().toISOString() } }),
    transactions: async () => ({ ok: true, value: { transactions: [], incomplete: false } }),
  } });
  await pending;
  expect(target.setLiveBank).toHaveBeenLastCalledWith(expect.objectContaining({ ownCents: 4200 }));
});

it('active ether.fi disconnect still withdraws its own balance and spending', async () => {
  const target = { setLiveBank: vi.fn(), setLiveSpending: vi.fn() };
  const source = etherfi(target);
  source.connect();
  await vi.waitFor(() => expect(source.status().spending).toBe('ready'));
  expect(source.ownsBank()).toBe(true);
  expect(target.setLiveBank).toHaveBeenCalledWith(expect.objectContaining({ sample: true }));
  source.disconnect();
  expect(target.setLiveBank).toHaveBeenLastCalledWith(null);
  expect(target.setLiveSpending).toHaveBeenLastCalledWith(null);
});
