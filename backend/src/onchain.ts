import { ValidationError } from './validate.ts';
import { readCapped } from './limits.ts';

export const CHAINS = ['ethereum', 'base', 'arbitrum', 'avalanche', 'robinhood', 'solana', 'ton'] as const;
export type Chain = typeof CHAINS[number];
export interface WalletRequest { chain: Chain; address: string; currency: 'EUR' | 'USD' | 'GBP' }
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function solAddress(s: string): boolean {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) return false;
  let n = 0n;
  for (const c of s) n = n * 58n + BigInt(B58.indexOf(c));
  let bytes = 0;
  while (n) { bytes++; n >>= 8n; }
  return bytes + (s.match(/^1*/)?.[0].length ?? 0) === 32;
}
function tonAddress(s: string): boolean {
  if (/^(?:0|-1):[\da-fA-F]{64}$/.test(s)) return true;
  if (!/^[A-Za-z0-9_-]{48}$/.test(s)) return false;
  const b = Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  if (![0x11, 0x51].includes(b[0]!) || ![0, 255].includes(b[1]!)) return false; // reject test-only flag
  let crc = 0;
  for (const v of b.slice(0, 34)) { crc ^= v << 8; for (let i = 0; i < 8; i++) crc = ((crc << 1) ^ ((crc & 0x8000) ? 0x1021 : 0)) & 65535; }
  return b[34] === (crc >> 8) && b[35] === (crc & 255);
}
export function parseWalletRequest(raw: unknown): WalletRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ValidationError('wallet');
  const r = raw as Record<string, unknown>;
  if (Object.keys(r).sort().join(',') !== 'address,chain,currency' || !CHAINS.includes(r.chain as Chain) || !['EUR', 'USD', 'GBP'].includes(r.currency as string) || typeof r.address !== 'string') throw new ValidationError('wallet');
  const address = r.address.trim();
  if (!(r.chain === 'solana' ? solAddress(address) : r.chain === 'ton' ? tonAddress(address) : /^0x[\da-fA-F]{40}$/.test(address))) throw new ValidationError('address');
  return { chain: r.chain as Chain, address, currency: r.currency as WalletRequest['currency'] };
}
const EVM = {
  ethereum: ['https://ethereum-rpc.publicnode.com', '0x1', 'ETH', 'ethereum', '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 'USDC', 'usd-coin'],
  base: ['https://mainnet.base.org', '0x2105', 'ETH', 'ethereum', '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', 'USDC', 'usd-coin'],
  arbitrum: ['https://arb1.arbitrum.io/rpc', '0xa4b1', 'ETH', 'ethereum', '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', 'USDC', 'usd-coin'],
  avalanche: ['https://api.avax.network/ext/bc/C/rpc', '0xa86a', 'AVAX', 'avalanche-2', '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', 'USDC', 'usd-coin'],
  // Robinhood Chain MAINNET only (chain ID 4663). Circle issues no USDC there; the official stablecoin is USDG (6 decimals).
  robinhood: ['https://rpc.mainnet.chain.robinhood.com', '0x1237', 'ETH', 'ethereum', '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', 'USDG', 'global-dollar'],
} as const;
// Fixed, non-identifying User-Agent: Workers' fetch sends none and CoinGecko answers 403 without one.
const USER_AGENT = 'two-cents-backend/1.0 (+https://github.com/IceFrosst/EvenRealities-Hackathon)';
const QUOTE_IDS = ['ethereum', 'avalanche-2', 'solana', 'the-open-network', 'usd-coin', 'global-dollar'] as const;
async function getJson(url: string, body?: unknown, signal?: AbortSignal): Promise<any> {
  const res = await fetch(url, { method: body ? 'POST' : 'GET', redirect: 'manual', signal: signal ?? AbortSignal.timeout(10000), headers: body ? { 'user-agent': USER_AGENT, 'content-type': 'application/json' } : { 'user-agent': USER_AGENT }, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (!res.ok) {
    await res.body?.cancel();
    throw new WalletUpstreamStatus(res.status);
  }
  const text = await readCapped(res.body, 262144);
  if (text === null) throw new Error('body');
  return JSON.parse(text);
}
async function rpc(url: string, method: string, params: unknown[], signal?: AbortSignal): Promise<any> {
  const r = await getJson(url, { jsonrpc: '2.0', id: 1, method, params }, signal);
  if (r?.jsonrpc !== '2.0' || r.id !== 1 || r.error || r.result === undefined || r.result === null) throw new Error('rpc');
  return r.result;
}
function hex(v: unknown, word = false): bigint {
  if (typeof v !== 'string' || !(word ? /^0x[\da-fA-F]{64}$/ : /^0x(?:0|[1-9a-fA-F][\da-fA-F]{0,63})$/).test(v)) throw new Error('quantity');
  return BigInt(v);
}
function amount(v: bigint, decimals: number): string {
  const s = v.toString().padStart(decimals + 1, '0');
  return `${s.slice(0, -decimals)}.${s.slice(-decimals)}`;
}
class WalletUpstreamStatus extends Error {
  constructor(readonly status: number) { super('upstream HTTP error'); }
}
let prices: { at: number; data: any } | null = null;
function usable(q: any): boolean {
  if (!['eur', 'usd', 'gbp'].every(c => typeof q?.[c] === 'number' && Number.isFinite(q[c]) && q[c] > 0)) return false;
  const age = Date.now() - q.last_updated_at * 1000;
  return Number.isFinite(age) && age >= -30000 && age <= 120000;
}
// Freshness is required only for the ids this request prices; a cached body is re-checked for those ids too.
async function quotes(signal: AbortSignal, needed: readonly string[]): Promise<any> {
  if (prices && Date.now() - prices.at < 60000 && needed.every(id => usable(prices!.data[id]))) return prices.data;
  let data: any;
  try {
    data = await getJson(`https://api.coingecko.com/api/v3/simple/price?ids=${QUOTE_IDS.join(',')}&vs_currencies=eur,usd,gbp&include_last_updated_at=true`, undefined, signal);
  } catch (error) {
    // Fixed event name and numeric status only; do not log wallet or provider payloads.
    if (error instanceof WalletUpstreamStatus) {
      console.warn(JSON.stringify({ evt: 'wallet_quote_http_error', status: error.status }));
    }
    throw error;
  }
  for (const id of needed) {
    if (!['eur', 'usd', 'gbp'].every(c => typeof data?.[id]?.[c] === 'number' && Number.isFinite(data[id][c]) && data[id][c] > 0)) throw new Error('quote');
    if (!usable(data[id])) throw new Error('stale quote');
  }
  prices = { at: Date.now(), data };
  return data;
}
// Multiply decimal quotes exactly; floor only once, after combining both tracked assets.
function fiatUnits(raw: string, quote: number): bigint {
  const [mantissa, exponent = '0'] = quote.toString().split('e');
  const [whole, frac = ''] = mantissa!.split('.');
  const digits = BigInt(whole! + frac);
  const power = Number(exponent) - frac.length;
  const units = BigInt(raw.replace('.', '').padEnd(1, '0'));
  const decimals = raw.split('.')[1]?.length ?? 0;
  const shift = power - decimals + 100;
  if (shift < 0 || shift > 500) throw new Error('quote range');
  return units * digits * 10n ** BigInt(shift);
}
export async function walletBalance(r: WalletRequest) {
  const observedAt = Date.now(); // earliest local observation, not chain block time
  const signal = AbortSignal.timeout(12000);
  const rpcRead = (url: string, method: string, params: unknown[]) => rpc(url, method, params, signal);
  let native: string, usdc = '0.000000', nativeSymbol: string, priceId: string, stableSymbol: 'USDC' | 'USDG' = 'USDC', stableId = 'usd-coin';
  if (r.chain === 'solana') {
    const url = 'https://api.mainnet-beta.solana.com';
    const b = await rpcRead(url, 'getBalance', [r.address, { commitment: 'finalized' }]);
    if (!Number.isSafeInteger(b?.value) || b.value < 0) throw new Error('balance');
    native = amount(BigInt(b.value), 9); nativeSymbol = 'SOL'; priceId = 'solana';
    const t = await rpcRead(url, 'getTokenAccountsByOwner', [r.address, { mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' }, { encoding: 'jsonParsed', commitment: 'finalized' }]);
    if (!Array.isArray(t?.value)) throw new Error('tokens');
    let total = 0n;
    for (const row of t.value) {
      const info = row?.account?.data?.parsed?.info;
      if (info?.mint !== 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' || info.owner !== r.address || info.tokenAmount?.decimals !== 6 || typeof info.tokenAmount?.amount !== 'string' || !/^\d{1,30}$/.test(info.tokenAmount.amount)) throw new Error('token');
      total += BigInt(info.tokenAmount.amount);
    }
    usdc = amount(total, 6);
  } else if (r.chain === 'ton') {
    const t = await getJson(`https://toncenter.com/api/v2/getAddressBalance?address=${encodeURIComponent(r.address)}`, undefined, signal);
    if (t?.ok !== true || typeof t.result !== 'string' || !/^\d{1,30}$/.test(t.result)) throw new Error('ton');
    native = amount(BigInt(t.result), 9); nativeSymbol = 'TON'; priceId = 'the-open-network';
  } else {
    const [url, id, symbol, price, token, stable, stableQuote] = EVM[r.chain];
    if (await rpcRead(url, 'eth_chainId', []) !== id) throw new Error('chain');
    native = amount(hex(await rpcRead(url, 'eth_getBalance', [r.address, 'latest'])), 18);
    usdc = amount(hex(await rpcRead(url, 'eth_call', [{ to: token, data: `0x70a08231${r.address.slice(2).padStart(64, '0')}` }, 'latest']), true), 6);
    nativeSymbol = symbol; priceId = price; stableSymbol = stable; stableId = stableQuote;
  }
  const q = await quotes(signal, [priceId, stableId]);
  signal.throwIfAborted();
  if (Date.now() - observedAt > 12000) throw new Error('deadline'); const c = r.currency.toLowerCase();
  const cents = (fiatUnits(native, q[priceId][c]) + fiatUnits(usdc, q[stableId][c])) / 10n ** 98n;
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('overflow');
  return { chain: r.chain, currency: r.currency, balanceMinor: Number(cents), nativeSymbol, nativeAmount: native, stableSymbol, // `usdcAmount` keeps its name for backward compatibility: it holds the chain's stable amount (USDG on Robinhood), labelled by `stableSymbol`.
    usdcAmount: usdc, asOfIso: new Date(observedAt).toISOString() };
}
