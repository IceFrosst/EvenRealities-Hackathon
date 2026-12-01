import type { SupportedCurrency } from '../contracts/money.ts';
import { apiFetch } from '../app/runtime.ts';
export const WALLET_CHAINS = [
  { id: 'ethereum', label: 'Ethereum', symbol: 'ETH' },
  { id: 'base', label: 'Base', symbol: 'ETH' },
  { id: 'arbitrum', label: 'Arbitrum', symbol: 'ETH' },
  { id: 'avalanche', label: 'Avalanche', symbol: 'AVAX' },
  { id: 'robinhood', label: 'Robinhood', symbol: 'ETH' },
  { id: 'solana', label: 'Solana', symbol: 'SOL' },
  { id: 'ton', label: 'TON', symbol: 'TON' },
] as const;
export type WalletChain = typeof WALLET_CHAINS[number]['id'];
export interface WalletBalance {
  chain: WalletChain;
  currency: SupportedCurrency;
  balanceMinor: number;
  nativeSymbol: string;
  nativeAmount: string;
  /** Stable amount. Name kept for compatibility; it is USDG on Robinhood Chain, so always read `stableSymbol`. */
  usdcAmount: string;
  stableSymbol: 'USDC' | 'USDG';
  asOfIso: string;
}
export function parseWalletBalance(raw: unknown, chain: WalletChain, currency: SupportedCurrency): WalletBalance {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid wallet balance');
  const r = raw as Record<string, unknown>;
  const symbol = WALLET_CHAINS.find(c => c.id === chain)?.symbol;
  if (Object.keys(r).sort().join(',') !== 'asOfIso,balanceMinor,chain,currency,nativeAmount,nativeSymbol,stableSymbol,usdcAmount' || r.chain !== chain || r.currency !== currency || r.nativeSymbol !== symbol || r.stableSymbol !== (chain === 'robinhood' ? 'USDG' : 'USDC') || typeof r.balanceMinor !== 'number' || !Number.isSafeInteger(r.balanceMinor) || r.balanceMinor < 0 || typeof r.nativeAmount !== 'string' || !/^\d{1,80}\.\d{1,18}$/.test(r.nativeAmount) || typeof r.usdcAmount !== 'string' || !/^\d{1,80}\.\d{6}$/.test(r.usdcAmount) || typeof r.asOfIso !== 'string' || !Number.isFinite(Date.parse(r.asOfIso)) || new Date(r.asOfIso).toISOString() !== r.asOfIso) throw new Error('Invalid wallet balance');
  const age = Date.now() - Date.parse(r.asOfIso as string);
  if (age < -30000 || age > 120000) throw new Error('Stale wallet balance');
  return raw as WalletBalance;
}
/** No persistence: public addresses live only in the caller's session memory. */
export async function fetchWalletBalance(chain: WalletChain, address: string, currency: SupportedCurrency, signal?: AbortSignal): Promise<WalletBalance> {
  const res = await apiFetch('/v1/onchain/balance', { method: 'POST', credentials: 'omit', redirect: 'error', signal: signal ?? AbortSignal.timeout(15000), headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chain, address: address.trim(), currency }) });
  if (!res.ok) throw new Error('Wallet balance unavailable. No sample balance has been substituted.');
  const text = await res.text();
  if (text.length > 2048) throw new Error('Invalid wallet balance');
  return parseWalletBalance(JSON.parse(text), chain, currency);
}
