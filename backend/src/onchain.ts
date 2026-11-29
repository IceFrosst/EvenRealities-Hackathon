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
// Solana: the official api.mainnet-beta.solana.com answers 403 "Your IP or provider is blocked" to Cloudflare Workers
// (it reacts to the cf-worker header Workers add to subrequests), and no key-less public endpoint serves the indexed
// getTokenAccountsByOwner. So we use publicnode (works from Workers) and read the owner's canonical USDC associated
// token account (a derived address) with the non-indexed getAccountInfo.
// Only one key-less endpoint was verified to serve getBalance AND getAccountInfo (checked 2026-11: tatum's gateway
// gates getBalance behind a paid plan, onfinality 429s, drpc/ankr need a key, the official one blocks Workers).
// Tatum's gateway is key-less and answers getAccountInfo (jsonParsed, finalized) but getBalance is paid-only there, so
// the SOL balance is read as the owner account's lamports through getAccountInfo on every endpoint (null = no account = 0).
const SOL_RPCS = ['https://solana-rpc.publicnode.com', 'https://solana-mainnet.gateway.tatum.io'] as const;
const SOL_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SOL_TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const SOL_ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
function b58decode(s: string): Uint8Array {
  let n = 0n;
  for (const c of s) { const i = B58.indexOf(c); if (i < 0) throw new Error('base58'); n = n * 58n + BigInt(i); }
  const out: number[] = [];
  while (n) { out.unshift(Number(n & 255n)); n >>= 8n; }
  const out32 = [...new Array<number>(s.match(/^1*/)![0].length).fill(0), ...out];
  if (out32.length !== 32) throw new Error('base58');
  return Uint8Array.from(out32);
}
function b58encode(b: Uint8Array): string {
  let n = 0n;
  for (const v of b) n = n * 256n + BigInt(v);
  let s = '';
  while (n) { s = B58[Number(n % 58n)]! + s; n /= 58n; }
  return '1'.repeat(b.findIndex(v => v !== 0) < 0 ? b.length : b.findIndex(v => v !== 0)) + s;
}
const P25519 = 2n ** 255n - 19n;
function powmod(b: bigint, e: bigint): bigint {
  let r = 1n; b %= P25519;
  for (; e > 0n; e >>= 1n) { if (e & 1n) r = r * b % P25519; b = b * b % P25519; }
  return r;
}
/** True if the 32 bytes decode to a point on edwards25519 (such a value cannot be a PDA). */
function onCurve(b: Uint8Array): boolean {
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(b[i]! & (i === 31 ? 127 : 255));
  y %= P25519;
  const d = P25519 - 121665n * powmod(121666n, P25519 - 2n) % P25519;
  const u = (y * y - 1n + P25519) % P25519, v = (d * y * y + 1n) % P25519;
  const x2 = u * powmod(v, P25519 - 2n) % P25519;
  return x2 === 0n || powmod(x2, (P25519 - 1n) / 2n) === 1n;
}
export async function solanaUsdcAta(owner: string): Promise<string> {
  const seeds = [b58decode(owner), b58decode(SOL_TOKEN_PROGRAM), b58decode(SOL_USDC)];
  const program = b58decode(SOL_ATA_PROGRAM), tag = new TextEncoder().encode('ProgramDerivedAddress');
  for (let bump = 255; bump >= 0; bump--) {
    const input = Uint8Array.from([...seeds.flatMap(x => [...x]), bump, ...program, ...tag]);
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
    if (!onCurve(h)) return b58encode(h);
  }
  throw new Error('pda');
}
const EVM = {
  ethereum: [['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org'], '0x1', 'ETH', 'ethereum', '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 'USDC', 'usd-coin'],
  base: [['https://base-rpc.publicnode.com', 'https://base.drpc.org', 'https://mainnet.base.org'], '0x2105', 'ETH', 'ethereum', '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', 'USDC', 'usd-coin'],
  arbitrum: [['https://arbitrum-one-rpc.publicnode.com', 'https://arb1.arbitrum.io/rpc'], '0xa4b1', 'ETH', 'ethereum', '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', 'USDC', 'usd-coin'],
  avalanche: [['https://avalanche-c-chain-rpc.publicnode.com', 'https://api.avax.network/ext/bc/C/rpc'], '0xa86a', 'AVAX', 'avalanche-2', '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', 'USDC', 'usd-coin'],
  // Robinhood Chain MAINNET only (chain ID 4663). Circle issues no USDC there; the official stablecoin is USDG (6 decimals).
  robinhood: [['https://robinhood-rpc.publicnode.com', 'https://robinhood.drpc.org', 'https://rpc.mainnet.chain.robinhood.com'], '0x1237', 'ETH', 'ethereum', '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', 'USDG', 'global-dollar'],
} as const;
// Per-attempt cap so at least two endpoints fit in the shared 12 s deadline.
const ATTEMPT_MS = 4500;
// Fixed, non-identifying User-Agent: Workers' fetch sends none and CoinGecko answers 403 without one.
const USER_AGENT = 'two-cents-backend/1.0 (+https://github.com/IceFrosst/EvenRealities-Hackathon)';
const QUOTE_IDS = ['ethereum', 'avalanche-2', 'solana', 'the-open-network', 'usd-coin', 'global-dollar'] as const;
async function getText(url: string, body?: unknown, signal?: AbortSignal): Promise<string> {
  const res = await fetch(url, { method: body ? 'POST' : 'GET', redirect: 'manual', signal: signal ?? AbortSignal.timeout(10000), headers: body ? { 'user-agent': USER_AGENT, 'content-type': 'application/json' } : { 'user-agent': USER_AGENT }, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (!res.ok) {
    await res.body?.cancel();
    throw new WalletUpstreamStatus(res.status);
  }
  const text = await readCapped(res.body, 262144);
  if (text === null) throw new Error('body');
  return text;
}
async function getJson(url: string, body?: unknown, signal?: AbortSignal): Promise<any> {
  return JSON.parse(await getText(url, body, signal));
}
/** Failure of one endpoint (HTTP error, network error, timeout, JSON-RPC error object): the next endpoint may be tried. */
class Transient extends Error {
  constructor(readonly status: number) { super('endpoint unavailable'); }
}
async function rpc(url: string, method: string, params: unknown[], signal?: AbortSignal): Promise<any> {
  let r: any;
  try {
    r = await getJson(url, { jsonrpc: '2.0', id: 1, method, params }, signal);
  } catch (e) {
    if (e instanceof WalletUpstreamStatus) throw new Transient(e.status);
    if (e instanceof TypeError || (e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError'))) throw new Transient(0);
    throw e;
  }
  if (r?.jsonrpc === '2.0' && r.id === 1 && r.error && typeof r.error === 'object' && r.result === undefined) throw new Transient(0);
  if (r?.jsonrpc !== '2.0' || r.id !== 1 || r.error || r.result === undefined || r.result === null) throw new Error('rpc');
  return r.result;
}
/**
 * Runs `read` against one endpoint at a time. If any call on an endpoint fails transiently the whole read restarts on
 * the next endpoint, so one balance never mixes answers from two endpoints. Anything else (wrong chain ID, malformed
 * data) fails closed immediately: it is an error, not a throttle.
 */
async function withEndpoints<T>(chain: string, urls: readonly string[], signal: AbortSignal, read: (call: (method: string, params: unknown[]) => Promise<any>) => Promise<T>): Promise<T> {
  let last: unknown = new Error('rpc');
  for (const url of urls) {
    signal.throwIfAborted();
    const attempt = AbortSignal.any([signal, AbortSignal.timeout(ATTEMPT_MS)]);
    try {
      return await read((method, params) => rpc(url, method, params, attempt));
    } catch (e) {
      if (!(e instanceof Transient) || signal.aborted) throw e;
      console.warn(JSON.stringify({ evt: 'wallet_rpc_fallback', chain, status: e.status }));
      last = e;
    }
  }
  throw last;
}
const TON_STATUS = ['active', 'uninit', 'nonexist', 'frozen'];
const TON_DIGITS = /^(?:0|[1-9]\d{0,29})$/;
// Same semantics as withEndpoints: one provider per balance; HTTP/network/timeout failures fall through to the next
// provider, anything malformed fails closed. A never-used address reads as 0 on all three ("0" on toncenter, status
// "uninit"/"nonexist" with 0 elsewhere), which is a zero balance.
const parseV2 = (text: string): bigint => {
  const t = JSON.parse(text);
  if (t?.ok !== true || typeof t.result !== 'string' || !TON_DIGITS.test(t.result)) throw new Error('ton');
  return BigInt(t.result);
};
const parseV3 = (text: string): bigint => {
  const t = JSON.parse(text);
  if (!TON_STATUS.includes(t?.status) || typeof t.balance !== 'string' || !TON_DIGITS.test(t.balance)) throw new Error('ton');
  return BigInt(t.balance);
};
const parseApi = (text: string): bigint => {
  // Read the digits from the raw text so no float rounding can occur; a value above 2^53 - 1 fails closed.
  const t = JSON.parse(text);
  const m = text.match(/"balance"\s*:\s*(0|[1-9]\d*)\s*[,}]/);
  if (!TON_STATUS.includes(t?.status) || typeof t.balance !== 'number' || !m || text.split('"balance"').length !== 2 || !Number.isSafeInteger(t.balance) || BigInt(m[1]!) !== BigInt(t.balance)) throw new Error('ton');
  return BigInt(m[1]!);
};
const TON_PROVIDERS: readonly [string, (addr: string) => string, (text: string) => bigint][] = [
  ['toncenter-v2', a => `https://toncenter.com/api/v2/getAddressBalance?address=${encodeURIComponent(a)}`, parseV2],
  ['toncenter-v3', a => `https://toncenter.com/api/v3/account?address=${encodeURIComponent(a)}`, parseV3],
  ['tonapi', a => `https://tonapi.io/v2/accounts/${encodeURIComponent(a)}`, parseApi],
];
// Last resort: the same providers through the Vercel egress relay (Cloudflare egress is throttled by all three).
const TON_RELAY: readonly [string, string, (text: string) => bigint][] = [
  ['relay-tonapi', 'tonapi', parseApi], ['relay-toncenter-v3', 'toncenter_v3', parseV3], ['relay-toncenter-v2', 'toncenter_v2', parseV2],
];
/** Egress relay settings; both must be present (https) or relay steps are skipped. */
export interface RelayEnv { EGRESS_RELAY_URL?: string; ETHERFI_RELAY_SECRET?: string }
const MAX_RELAY_ENVELOPE_BYTES = 1_600_000;
/** One pinned read through the relay. Returns the upstream body of a 200, throws WalletUpstreamStatus otherwise (transient). */
async function relayText(env: RelayEnv, target: string, address: string | undefined, signal: AbortSignal): Promise<string> {
  let u: URL;
  try { u = new URL(env.EGRESS_RELAY_URL ?? ''); } catch { throw new WalletUpstreamStatus(0); }
  if (u.protocol !== 'https:' || !env.ETHERFI_RELAY_SECRET) throw new WalletUpstreamStatus(0);
  const res = await fetch(u.href, {
    method: 'POST', redirect: 'manual', signal,
    headers: { 'user-agent': USER_AGENT, 'content-type': 'application/json', 'x-relay-secret': env.ETHERFI_RELAY_SECRET },
    body: JSON.stringify(address === undefined ? { target } : { target, address }),
  });
  if (!res.ok) { await res.body?.cancel(); throw new WalletUpstreamStatus(res.status); }
  const raw = await readCapped(res.body, MAX_RELAY_ENVELOPE_BYTES);
  let e: any;
  try { e = raw === null ? null : JSON.parse(raw); } catch { e = null; }
  if (!e || typeof e.status !== 'number' || typeof e.body !== 'string' || e.body.length > 262144) throw new WalletUpstreamStatus(502);
  if (e.status !== 200) throw new WalletUpstreamStatus(e.status);
  return e.body;
}
const relayConfigured = (env: RelayEnv) => !!env.EGRESS_RELAY_URL && !!env.ETHERFI_RELAY_SECRET;
const isTransient = (e: unknown) => e instanceof WalletUpstreamStatus || e instanceof TypeError || (e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError'));
async function tonNanotons(address: string, signal: AbortSignal, env: RelayEnv): Promise<bigint> {
  let last: unknown = new Error('ton');
  const steps: [string, () => Promise<string>, (text: string) => bigint][] = TON_PROVIDERS.map(([name, url, parse]) => [name, (): Promise<string> => getText(url(address), undefined, AbortSignal.any([signal, AbortSignal.timeout(ATTEMPT_MS)])), parse]);
  if (relayConfigured(env)) for (const [name, target, parse] of TON_RELAY) steps.push([name, () => relayText(env, target, address, AbortSignal.any([signal, AbortSignal.timeout(ATTEMPT_MS)])), parse]);
  for (const [name, read, parse] of steps) {
    signal.throwIfAborted();
    let text: string;
    try {
      text = await read();
    } catch (e) {
      if (!isTransient(e) || signal.aborted) throw e;
      console.warn(JSON.stringify({ evt: 'wallet_ton_fallback', provider: name, status: e instanceof WalletUpstreamStatus ? e.status : 0 }));
      last = e;
      continue;
    }
    return parse(text); // parse errors are not transient
  }
  throw last;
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
function validateQuotes(data: any, needed: readonly string[]): void {
  for (const id of needed) {
    if (!['eur', 'usd', 'gbp'].every(c => typeof data?.[id]?.[c] === 'number' && Number.isFinite(data[id][c]) && data[id][c] > 0)) throw new Error('quote');
    if (!usable(data[id])) throw new Error('stale quote');
  }
}
const CG_URL = `https://api.coingecko.com/api/v3/simple/price?ids=${QUOTE_IDS.join(',')}&vs_currencies=eur,usd,gbp&include_last_updated_at=true`;
// Freshness is required only for the ids this request prices; a cached body is re-checked for those ids too.
// Order: direct CoinGecko, then CoinGecko through the egress relay; relay data gets the same validation and cache.
async function quotes(signal: AbortSignal, needed: readonly string[], env: RelayEnv): Promise<any> {
  if (prices && Date.now() - prices.at < 60000 && needed.every(id => usable(prices!.data[id]))) return prices.data;
  const attempt = () => AbortSignal.any([signal, AbortSignal.timeout(ATTEMPT_MS)]);
  let data: any;
  try {
    data = await getJson(CG_URL, undefined, attempt());
    validateQuotes(data, needed);
  } catch (error) {
    // Fixed event name and numeric status only; do not log wallet or provider payloads.
    if (error instanceof WalletUpstreamStatus) {
      console.warn(JSON.stringify({ evt: 'wallet_quote_http_error', status: error.status }));
    }
    if (signal.aborted || !relayConfigured(env)) throw error;
    try {
      data = JSON.parse(await relayText(env, 'coingecko', undefined, attempt()));
      validateQuotes(data, needed);
    } catch (relayError) {
      console.warn(JSON.stringify({ evt: 'wallet_quote_relay_error', status: relayError instanceof WalletUpstreamStatus ? relayError.status : 0 }));
      throw error;
    }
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
// ---- Keyless fallback: Coinbase Exchange tickers (CoinGecko throttles Cloudflare's shared egress IPs). ----
// Assumptions: USDC is 1:1 USD at Coinbase (no USDC-USD product); USDG (Robinhood Chain) has no market anywhere on
// Coinbase and is a fully USD-backed stablecoin, so it is valued at exactly 1 USD. All math is exact BigInt.
const SCALE = 10n ** 18n;
const TICKER_TTL_MS = 30000, TICKER_MAX_AGE_MS = 900000, TICKER_MAX_FUTURE_MS = 30000;
interface Tick { at: number; time: number; mid: bigint } // time = exchange timestamp (ms); mid = bid+ask scaled by 1e18 (i.e. 2 * mid)
const tickers = new Map<string, Tick>();
/** Cache age and exchange-time bounds, checked on every use (hit, fresh fetch and right before valuation). */
function tickFresh(t: Tick): boolean {
  const now = Date.now(), age = now - t.time;
  return now - t.at >= 0 && now - t.at < TICKER_TTL_MS && Number.isFinite(age) && age <= TICKER_MAX_AGE_MS && age >= -TICKER_MAX_FUTURE_MS;
}
function decimal(v: unknown): bigint {
  if (typeof v !== 'string' || !/^\d{1,20}(?:\.\d{1,18})?$/.test(v)) throw new Error('ticker');
  const [w, f = ''] = v.split('.');
  const n = BigInt(w!) * SCALE + BigInt(f.padEnd(18, '0'));
  if (n <= 0n) throw new Error('ticker');
  return n;
}
/** Returns a fresh, tight ticker (mid = bid+ask, 2 * mid scaled by 1e18). */
async function ticker(product: string, signal: AbortSignal): Promise<Tick> {
  const hit = tickers.get(product);
  if (hit && tickFresh(hit)) return hit;
  let t: any;
  try {
    t = await getJson(`https://api.exchange.coinbase.com/products/${product}/ticker`, undefined, signal);
  } catch (error) {
    console.warn(JSON.stringify({ evt: 'wallet_quote_fallback', status: error instanceof WalletUpstreamStatus ? error.status : 0 }));
    throw error;
  }
  const bid = decimal(t?.bid), ask = decimal(t?.ask);
  if (ask < bid || (ask - bid) * 100n >= ask + bid) throw new Error('ticker spread'); // spread must be under 2 % of mid
  if (typeof t.time !== 'string') throw new Error('ticker time');
  const entry: Tick = { at: Date.now(), time: Date.parse(t.time), mid: bid + ask };
  if (!tickFresh(entry)) throw new Error('stale ticker');
  tickers.set(product, entry);
  return entry;
}
function ratio(v: string): [bigint, bigint] {
  const [w, f = ''] = v.split('.');
  return [BigInt(w! + f), 10n ** BigInt(f.length)];
}
async function fallbackCents(signal: AbortSignal, symbol: string, currency: WalletRequest['currency'], native: string, stable: string): Promise<bigint> {
  if (!['ETH', 'AVAX', 'SOL', 'TON'].includes(symbol)) throw new Error('ticker');
  const [pxT, fxT] = await Promise.all([ticker(`${symbol}-USD`, signal), currency === 'USD' ? Promise.resolve(null) : ticker(`USDC-${currency}`, signal)]);
  // The parallel fetches may have taken time: revalidate every required ticker immediately before valuing.
  if (!tickFresh(pxT) || (fxT && !tickFresh(fxT))) throw new Error('stale ticker');
  const px = pxT.mid, fx = fxT ? fxT.mid : 2n * SCALE;
  // usd = native * px/(2e18) + stable ; fiat = usd * fx/(2e18) ; cents = floor(100 * fiat)
  const [nn, nd] = ratio(native), [sn, sd] = ratio(stable);
  const num = (nn * px * sd + sn * nd * 2n * SCALE) * fx * 100n;
  const den = nd * sd * 2n * SCALE * 2n * SCALE;
  return num / den;
}
export async function walletBalance(r: WalletRequest, env: RelayEnv = {}) {
  const observedAt = Date.now(); // earliest local observation, not chain block time
  const signal = AbortSignal.timeout(12000);
  let native: string, usdc = '0.000000', nativeSymbol: string, priceId: string, stableSymbol: 'USDC' | 'USDG' = 'USDC', stableId = 'usd-coin';
  if (r.chain === 'solana') {
    const ata = await solanaUsdcAta(r.address);
    const [b, t] = await withEndpoints('solana', SOL_RPCS, signal, async call => [
      await call('getAccountInfo', [r.address, { encoding: 'base64', dataSlice: { offset: 0, length: 0 }, commitment: 'finalized' }]),
      await call('getAccountInfo', [ata, { encoding: 'jsonParsed', commitment: 'finalized' }]),
    ]);
    if (!b || typeof b !== 'object' || !('value' in b)) throw new Error('balance');
    const lamports = b.value === null ? 0 : b.value?.lamports; // null: the account does not exist, which holds nothing
    if (!Number.isSafeInteger(lamports) || lamports < 0) throw new Error('balance');
    native = amount(BigInt(lamports), 9); nativeSymbol = 'SOL'; priceId = 'solana';
    if (!t || typeof t !== 'object' || !('value' in t)) throw new Error('tokens');
    let total = 0n;
    // value === null: no canonical USDC token account at the finalized state, counted as zero. USDC held in
    // non-canonical token accounts is not tracked (documented limitation).
    if (t.value !== null) {
      const info = t.value?.data?.parsed?.info;
      if (t.value.owner !== SOL_TOKEN_PROGRAM || info?.mint !== SOL_USDC || info.owner !== r.address || info.tokenAmount?.decimals !== 6 || typeof info.tokenAmount?.amount !== 'string' || !/^\d{1,30}$/.test(info.tokenAmount.amount)) throw new Error('token');
      total = BigInt(info.tokenAmount.amount);
    }
    usdc = amount(total, 6);
  } else if (r.chain === 'ton') {
    native = amount(await tonNanotons(r.address, signal, env), 9); nativeSymbol = 'TON'; priceId = 'the-open-network';
  } else {
    const [urls, id, symbol, price, token, stable, stableQuote] = EVM[r.chain];
    const [bal, tok] = await withEndpoints(r.chain, urls, signal, async call => {
      if (await call('eth_chainId', []) !== id) throw new Error('chain');
      return [await call('eth_getBalance', [r.address, 'latest']), await call('eth_call', [{ to: token, data: `0x70a08231${r.address.slice(2).padStart(64, '0')}` }, 'latest'])];
    });
    native = amount(hex(bal), 18);
    usdc = amount(hex(tok, true), 6);
    nativeSymbol = symbol; priceId = price; stableSymbol = stable; stableId = stableQuote;
  }
  let cents: bigint;
  try {
    const q = await quotes(signal, [priceId, stableId], env);
    signal.throwIfAborted();
    if (Date.now() - observedAt > 12000) throw new Error('deadline');
    const c = r.currency.toLowerCase();
    cents = (fiatUnits(native, q[priceId][c]) + fiatUnits(usdc, q[stableId][c])) / 10n ** 98n;
  } catch (primary) {
    if (signal.aborted) throw primary;
    try { cents = await fallbackCents(signal, nativeSymbol, r.currency, native, usdc); } catch { throw primary; }
    signal.throwIfAborted();
    if (Date.now() - observedAt > 12000) throw new Error('deadline');
  }
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('overflow');
  return { chain: r.chain, currency: r.currency, balanceMinor: Number(cents), nativeSymbol, nativeAmount: native, stableSymbol, // `usdcAmount` keeps its name for backward compatibility: it holds the chain's stable amount (USDG on Robinhood), labelled by `stableSymbol`.
    usdcAmount: usdc, asOfIso: new Date(observedAt).toISOString() };
}
