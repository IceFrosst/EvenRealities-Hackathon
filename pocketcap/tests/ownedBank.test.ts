import { expect, it, vi } from 'vitest';
import { ownedBank } from '../src/sources/ownedBank.ts';
it('blocks late competing success, rollback, spending and withdrawal after switching sources', () => {
  const target = { setLiveBank: vi.fn(), setLiveSpending: vi.fn() };
  const exchange = ownedBank(target), wallet = ownedBank(target), etherfi = ownedBank(target);
  exchange.claim(); etherfi.claim(); wallet.claim();
  target.setLiveBank.mockClear();
  for (const other of [exchange, etherfi]) {
    other.setLiveBank({ ownCents: 100, fetchedAtIso: new Date().toISOString(), sample: false });
    other.setLiveBank(null); other.setLiveSpending?.({ food: 1 });
  }
  expect(target.setLiveBank).not.toHaveBeenCalled();
  expect(target.setLiveSpending).not.toHaveBeenCalled();
  expect(wallet.owns()).toBe(true);
  wallet.setLiveBank(null); expect(target.setLiveBank).toHaveBeenCalledOnce();
});
