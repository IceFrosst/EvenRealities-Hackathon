import { describe, expect, it } from 'vitest';
import { parseWalletBalance, WALLET_CHAINS } from '../src/sources/onchain.ts';
const balance = { chain: 'ethereum', currency: 'EUR', balanceMinor: 0, nativeSymbol: 'ETH', nativeAmount: '0.000000000000000000', usdcAmount: '0.000000', asOfIso: new Date().toISOString() };
describe('wallet response', () => {
  it('accepts complete zero', () => expect(parseWalletBalance(balance, 'ethereum', 'EUR')).toEqual(balance));
  it('rejects stale chain/currency identities', () => {
    expect(() => parseWalletBalance(balance, 'base', 'EUR')).toThrow();
    expect(() => parseWalletBalance(balance, 'ethereum', 'USD')).toThrow();
  });
  it.each([{ ...balance, nativeAmount: undefined }, { ...balance, balanceMinor: -1 }, { ...balance, balanceMinor: 1.5 }, { ...balance, balanceMinor: Number.MAX_SAFE_INTEGER + 1 }, { ...balance, asOfIso: 'yesterday' }, { ...balance, extra: true }])('rejects malformed or partial %j', raw => expect(() => parseWalletBalance(raw, 'ethereum', 'EUR')).toThrow());
  it('exports only the supported chains', () => expect(WALLET_CHAINS.map(c => c.id)).toEqual(['ethereum', 'base', 'arbitrum', 'avalanche', 'robinhood', 'solana', 'ton']));
});
it.each([-120001, 30001])('rejects out-of-window observation %s', offset => {
  expect(() => parseWalletBalance({ ...balance, asOfIso: new Date(Date.now() + offset).toISOString() }, 'ethereum', 'EUR')).toThrow();
});
