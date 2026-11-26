// Read-only exchange/card connectors: Bitpanda (API key), Coinbase (phone-signed CDP JWT), Bybit (phone-signed V5 HMAC).
// Privacy: credentials/signatures are forwarded in headers only. Nothing here logs, stores or echoes headers or bodies,
// and upstream bodies are reduced to a fixed normalised shape (no card tokens, PANs, addresses, card/account ids or labels).
import { discard, readCapped } from './limits.ts';
import {
  BYBIT_HOSTS, canonicalRequest, ConnectorError, filterSignedHeaders, REGIONS, validateQuery,
} from './shared/connectors.mjs';
import type { CanonicalRequest, ConnectOp, ConnectProvider, ConnectQuery, ConnectRegion } from './shared/connectors.mjs';
import { ValidationError } from './validate.ts';

export const CONNECT_TIMEOUT_MS = 4000;
export const MAX_CONNECT_BODY_BYTES = 8192;
const MAX_UPSTREAM_BYTES = 256 * 1024;
const MAX_RESPONSE_BYTES = 64 * 1024;
const MAX_ITEMS = 100;

export type Kind = 'card_spend' | 'refund' | 'topup' | 'transfer' | 'other';
export type Status = 'pending' | 'settled' | 'declined' | 'other';

const json = (status: number, body: unknown, headers: HeadersInit = {}): Response =>
  new Response(JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });

class Timeout extends Error {}
class Upstream extends Error {}
class Rejected extends Error {}
class Forbidden extends Error {}
const isTimeout = (e: unknown) => {
  const n = (e as { name?: string })?.name;
  return e instanceof Timeout || n === 'TimeoutError' || n === 'AbortError';
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// ---- sanitisers ----
const DEC = /^-?\d{1,15}(\.\d{1,18})?$/;
const CURRENCY_RE = /^[A-Za-z0-9]{2,10}$/;
const ID_RE = /^[\x21-\x7e]{1,128}$/;
const MCC_RE = /^\d{4}$/;
const CURSOR_RE = /^[A-Za-z0-9._~=-]{1,512}$/;
const ISOISH = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;
const FIAT_STABLE = new Set([
  'EUR', 'USD', 'GBP', 'CHF', 'PLN', 'CZK', 'SEK', 'DKK', 'NOK', 'HUF', 'RON', 'BGN', 'TRY',
  'USDC', 'USDT', 'EURC', 'EURT', 'DAI', 'PYUSD', 'FDUSD',
]);

/** Strict signed decimal string from a string or a plain (non-exponent) finite number; else null. */
export function decimal(v: unknown): string | null {
  const s = typeof v === 'number' && Number.isFinite(v) ? String(v) : v;
  return typeof s === 'string' && DEC.test(s) ? s : null;
}
/** Absolute value of a strict decimal (direction is carried by `kind`, never by sign). */
const absDec = (s: string) => (s.startsWith('-') ? s.slice(1) : s);

export function cleanText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return Array.from(v.replace(/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/gu, '').trim()).slice(0, max).join('').trim();
}

function slug(v: unknown): string | null {
  const s = cleanText(v, 80).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  return s || null;
}

/** Date from ISO string (with zone) or epoch-ms number -> canonical UTC ISO; null if invalid or out of 2000..2100. */
export function isoDate(v: unknown): string | null {
  let t: number;
  if (typeof v === 'number') t = v;
  else if (typeof v === 'string' && ISOISH.test(v)) t = Date.parse(v);
  else return null;
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  if (Number.isNaN(d.getTime()) || d.getUTCFullYear() < 2000 || d.getUTCFullYear() > 2100) return null;
  if (typeof v === 'string' && !v.startsWith(d.toISOString().slice(0, 10)) && /Z$/.test(v)) return null; // rejects 2026-02-31
  return d.toISOString();
}

const cur = (v: unknown): string | null => (typeof v === 'string' && CURRENCY_RE.test(v) ? v.toUpperCase() : null);

export interface Tx {
  id: string; date: string; kind: Kind; status: Status; amount: string; currency: string;
  merchant: string; category: string | null; mcc?: string;
}
export interface Bal { currency: string; available: string; total: string; fetchedAt: string }

function finishTx(
  id: unknown, date: unknown, kind: Kind, status: Status, amount: unknown, currency: unknown,
  merchant: unknown, category: unknown, mcc: unknown,
): Tx | null {
  const a = decimal(amount); const c = cur(currency); const d = isoDate(date);
  if (typeof id !== 'string' || !ID_RE.test(id) || a === null || c === null || d === null) return null;
  const out: Tx = { id, date: d, kind, status, amount: absDec(a), currency: c, merchant: cleanText(merchant, 80), category: slug(category) };
  if (typeof mcc === 'string' && MCC_RE.test(mcc)) out.mcc = mcc;
  return out;
}

// ---- Bitpanda ----
const BP_SCOPES = new Set(['balance', 'balances', 'transaction', 'transactions']);

export function bitpandaVerify(body: unknown): { scopes: string[]; expiresAt: string | null } {
  const data = isObj(body) ? body.data : undefined;
  if (!isObj(data) || !Array.isArray(data.scopes) || data.scopes.length > 32) throw new Upstream();
  const scopes: string[] = [];
  for (const s of data.scopes) {
    if (typeof s !== 'string' || s.length > 40) throw new Upstream();
    const n = s.trim().toLowerCase();
    if (!BP_SCOPES.has(n)) throw new Forbidden(); // trading/earn/any write scope, or anything unknown
    const canon = n.replace(/s$/, '');
    if (!scopes.includes(canon)) scopes.push(canon);
  }
  if (scopes.length === 0) throw new Forbidden();
  return { scopes: scopes.sort(), expiresAt: isoDate(data.expires_at) };
}

const BP_STATUS: Record<string, Status> = { PENDING: 'pending', APPROVED: 'settled', DECLINED: 'declined' };

export function bitpandaTransactions(body: unknown): { items: Tx[]; nextCursor: string | null } {
  if (!isObj(body) || !Array.isArray(body.data) || body.data.length > MAX_ITEMS) throw new Upstream();
  const items: Tx[] = [];
  for (const t of body.data) {
    if (!isObj(t)) throw new Upstream();
    const kind: Kind = t.type === 'DEBIT' ? 'card_spend' : t.type === 'CREDIT' ? 'refund' : 'other';
    const status: Status = (typeof t.status === 'string' && BP_STATUS[t.status]) || 'other';
    const currency = isObj(t.currency) ? t.currency.symbol : undefined;
    const tx = finishTx(t.transaction_id, t.time, kind, status, t.amount, currency, t.merchant_name, null, undefined);
    if (!tx) throw new Upstream();
    items.push(tx);
  }
  const nc = body.next_cursor;
  const nextCursor = body.has_next_page === true && typeof nc === 'string' && CURSOR_RE.test(nc) ? nc : null;
  return { items, nextCursor };
}

export function bitpandaBalances(body: unknown, now: string): Bal[] {
  if (!isObj(body) || !Array.isArray(body.data) || body.data.length > 500) throw new Upstream();
  const out: Bal[] = [];
  for (const e of body.data) {
    if (!isObj(e)) continue;
    // /v1/portfolio documents only currency/asset UUIDs; a symbol is used only if the payload carries one (UNVERIFIED).
    const sym = cur((isObj(e.currency) ? e.currency.symbol : undefined) ?? e.symbol ?? e.currency_symbol);
    if (sym === null || !FIAT_STABLE.has(sym)) continue;
    const total = decimal(isObj(e.balance) ? e.balance.value : undefined);
    const avail = decimal(isObj(e.available_balance) ? e.available_balance.value : undefined);
    if (total === null || avail === null) continue;
    out.push({ currency: sym, available: avail, total, fetchedAt: now });
  }
  return out;
}

// ---- Coinbase ----
export function coinbaseVerify(body: unknown): { scopes: string[] } {
  if (!isObj(body) || typeof body.can_view !== 'boolean' || typeof body.can_trade !== 'boolean' || typeof body.can_transfer !== 'boolean') {
    throw new Upstream();
  }
  if (body.can_view !== true || body.can_trade !== false || body.can_transfer !== false) throw new Forbidden();
  return { scopes: ['view'] };
}

function nextStartingAfter(p: unknown): string | null {
  if (!isObj(p) || typeof p.next_uri !== 'string') return null;
  try {
    // Parsed only to extract the cursor; the URI itself is never followed.
    const v = new URL(p.next_uri, 'https://x.invalid').searchParams.get('starting_after');
    return v !== null && CURSOR_RE.test(v) ? v : null;
  } catch { return null; }
}

export function coinbaseBalances(body: unknown, now: string): { items: Bal[]; nextCursor: string | null } {
  if (!isObj(body) || !Array.isArray(body.data) || body.data.length > MAX_ITEMS) throw new Upstream();
  const items: Bal[] = [];
  for (const a of body.data) {
    if (!isObj(a) || !isObj(a.balance)) continue; // account id/name/type are never copied
    const sym = cur(a.balance.currency);
    const c = isObj(a.currency) ? a.currency : {};
    const fiat = a.type === 'fiat' || c.type === 'fiat';
    if (sym === null || !(FIAT_STABLE.has(sym) || (fiat && /^[A-Z]{3}$/.test(sym)))) continue;
    const amt = decimal(a.balance.amount);
    if (amt === null) continue;
    items.push({ currency: sym, available: amt, total: amt, fetchedAt: now });
  }
  return { items, nextCursor: nextStartingAfter(body.pagination) };
}

const CB_CARD_SPEND = new Set(['card_spend', 'card', 'card_purchase', 'card_transaction', 'card_payment']); // UNVERIFIED names
const CB_CARD_REFUND = new Set(['card_refund', 'card_reversal']); // UNVERIFIED names
const CB_TOPUP = new Set(['fiat_deposit', 'buy', 'receive']);
const CB_TRANSFER = new Set(['send', 'transfer', 'fiat_withdrawal', 'vault_withdrawal', 'intx_deposit', 'intx_withdrawal']);
const CB_STATUS: Record<string, Status> = { pending: 'pending', completed: 'settled', failed: 'declined' };

export function coinbaseTransactions(body: unknown): { items: Tx[]; nextCursor: string | null } {
  if (!isObj(body) || !Array.isArray(body.data) || body.data.length > MAX_ITEMS) throw new Upstream();
  const items: Tx[] = [];
  for (const t of body.data) {
    if (!isObj(t)) throw new Upstream();
    const type = typeof t.type === 'string' ? t.type : '';
    const kind: Kind = CB_CARD_SPEND.has(type) ? 'card_spend' : CB_CARD_REFUND.has(type) ? 'refund'
      : CB_TOPUP.has(type) ? 'topup' : CB_TRANSFER.has(type) ? 'transfer' : 'other';
    const status: Status = (typeof t.status === 'string' && CB_STATUS[t.status]) || 'other';
    // Prefer the fiat-native amount; fall back to the asset amount.
    const na = isObj(t.native_amount) ? t.native_amount : undefined;
    const am = na && decimal(na.amount) !== null && cur(na.currency) ? na : isObj(t.amount) ? t.amount : undefined;
    // Card merchant fields are UNVERIFIED: only read them for card kinds, from the first present candidate.
    const m = isObj(t.merchant) ? t.merchant : {};
    const d = isObj(t.details) ? t.details : {};
    const merchant = kind === 'card_spend' || kind === 'refund' ? (m.name ?? m.merchant_name ?? d.subtitle ?? d.title ?? '') : '';
    const mcc = kind === 'card_spend' || kind === 'refund' ? (m.mcc ?? m.mcc_code ?? m.merchant_category_code) : undefined;
    const category = kind === 'card_spend' || kind === 'refund' ? (m.category ?? m.category_name) : null;
    const tx = finishTx(t.id, t.created_at, kind, status, am?.amount, am?.currency, merchant, category, mcc);
    if (!tx) throw new Upstream();
    items.push(tx);
  }
  return { items, nextCursor: nextStartingAfter(body.pagination) };
}

// ---- Bybit ----
const BYBIT_OK_GROUPS: Record<string, readonly string[]> = {
  Wallet: ['AccountTransfer', 'SubMemberTransfer', 'SubMemberTransferList'], // never Withdraw
  BitCard: ['BitCard'],
};

function bybitResult(body: unknown): Record<string, unknown> {
  if (!isObj(body)) throw new Upstream();
  if (body.retCode !== 0) {
    if (body.retCode === 10003 || body.retCode === 10004 || body.retCode === 10005) throw new Rejected();
    throw new Upstream();
  }
  if (!isObj(body.result)) throw new Upstream();
  return body.result;
}

export function bybitVerify(body: unknown): { scopes: string[]; expiresAt: string | null } {
  const r = bybitResult(body);
  if (typeof r.readOnly !== 'number' || !isObj(r.permissions)) throw new Upstream();
  if (r.readOnly !== 1) throw new Forbidden();
  const scopes: string[] = [];
  for (const [group, entries] of Object.entries(r.permissions)) {
    if (!Array.isArray(entries)) throw new Upstream();
    if (entries.length === 0) continue;
    const ok = BYBIT_OK_GROUPS[group];
    if (!ok || !entries.every((e) => typeof e === 'string' && ok.includes(e))) throw new Forbidden();
    scopes.push(group.toLowerCase());
  }
  return { scopes: scopes.sort(), expiresAt: isoDate(r.expiredAt) };
}

export function bybitBalances(body: unknown, now: string): Bal[] {
  const r = bybitResult(body);
  if (!Array.isArray(r.balance) || r.balance.length > 500) throw new Upstream();
  const out: Bal[] = [];
  for (const b of r.balance) {
    if (!isObj(b)) continue;
    const sym = cur(b.coin);
    const total = decimal(b.walletBalance);
    const avail = decimal(b.transferBalance);
    if (sym === null || !FIAT_STABLE.has(sym) || total === null || avail === null) continue;
    out.push({ currency: sym, available: avail, total, fetchedAt: now });
  }
  return out;
}

const BYBIT_TRADE_STATUS: Record<string, Status> = { '0': 'pending', '1': 'settled', '2': 'declined' };
const BYBIT_STATUS: Record<string, Status> = { '0': 'pending', '1': 'settled', '2': 'declined' };

export function bybitTransactions(body: unknown, page: number): { items: Tx[]; nextPage: number | null } {
  const r = bybitResult(body);
  if (!Array.isArray(r.data) || r.data.length > MAX_ITEMS) throw new Upstream();
  const items: Tx[] = [];
  const seen = new Set<string>();
  for (const t of r.data) {
    if (!isObj(t)) throw new Upstream();
    const side = String(t.side);
    const kind: Kind = side === '1' || side === '3' || side === '7' ? 'card_spend' : side === '4' || side === '5' ? 'refund' : 'other';
    const raw = t.tradeStatus ?? t.status;
    const status: Status = kind === 'other' ? 'other' : BYBIT_TRADE_STATUS[String(raw)] ?? BYBIT_STATUS[String(t.status)] ?? 'other';
    const tx = finishTx(t.txnId, t.txnCreate, kind, status, t.basicAmount, t.basicCurrency, t.merchName, t.merchCategoryDesc, t.mccCode);
    if (!tx) throw new Upstream();
    if (seen.has(tx.id)) continue;
    seen.add(tx.id);
    items.push(tx);
  }
  const { pageNo, pageSize, totalCount } = r;
  let nextPage: number | null = null;
  if (Number.isInteger(pageNo) && Number.isInteger(pageSize) && Number.isInteger(totalCount)
    && (pageNo as number) === page && (pageSize as number) > 0 && (pageNo as number) * (pageSize as number) < (totalCount as number)
    && page + 1 <= 50) nextPage = page + 1;
  return { items, nextPage };
}

// ---- request parsing ----
export interface ConnectInput {
  headers: Record<string, string>;
  region: ConnectRegion | undefined;
  query: ConnectQuery;
}

/** Validates the POST body {signedHeaders, query?, region?}. Throws ValidationError on anything unexpected. */
export function parseConnectBody(provider: ConnectProvider, op: ConnectOp, b: unknown): ConnectInput {
  if (!isObj(b)) throw new ValidationError('shape');
  for (const k of Object.keys(b)) if (k !== 'signedHeaders' && k !== 'query' && k !== 'region') throw new ValidationError('keys');
  const headers = filterSignedHeaders(provider, b.signedHeaders);
  if (!headers) throw new ValidationError('signedHeaders');
  let region: ConnectRegion | undefined;
  if (b.region !== undefined) {
    if (provider !== 'bybit' || typeof b.region !== 'string' || !(REGIONS as string[]).includes(b.region)) throw new ValidationError('region');
    region = b.region as ConnectRegion;
  }
  let query: ConnectQuery;
  try {
    query = validateQuery(b.query);
    canonicalRequest(provider, op, { region, query }); // full validation incl. required fields
  } catch (e) {
    if (e instanceof ConnectorError) throw new ValidationError('query');
    throw e;
  }
  return { headers, region, query };
}

// ---- execution ----
function failure(e: unknown, cors: Record<string, string>): Response {
  if (e instanceof Forbidden) return json(403, { error: 'scope_not_allowed' }, cors);
  if (e instanceof Rejected) return json(401, { error: 'token_rejected' }, cors);
  if (isTimeout(e)) return json(504, { error: 'upstream_timeout' }, cors);
  return json(502, { error: 'upstream_error' }, cors);
}

async function callUpstream(provider: ConnectProvider, req: CanonicalRequest, headers: Record<string, string>): Promise<unknown> {
  // Defence in depth: the pinned host must be one we know.
  const hosts = new Set<string>([...Object.values(BYBIT_HOSTS), 'api.public.bitpanda.com', 'api.coinbase.com']);
  if (!hosts.has(req.host)) throw new Upstream();
  const h: Record<string, string> = { ...headers, accept: 'application/json' };
  if (req.body !== null) h['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(req.url, {
      method: req.method, headers: h, ...(req.body !== null ? { body: req.body } : {}),
      redirect: 'manual', signal: AbortSignal.timeout(CONNECT_TIMEOUT_MS),
    });
  } catch (e) {
    if (isTimeout(e)) throw new Timeout();
    throw new Upstream();
  }
  if (res.status === 401 || (res.status === 403 && provider !== 'bybit')) { await discard(res); throw new Rejected(); }
  if (res.status !== 200) { await discard(res); throw new Upstream(); }
  try {
    const text = await readCapped(res.body, MAX_UPSTREAM_BYTES);
    if (text === null) throw new Upstream();
    return JSON.parse(text);
  } catch (e) {
    if (isTimeout(e)) throw new Timeout();
    throw new Upstream();
  }
}

export async function runConnect(
  provider: ConnectProvider, op: ConnectOp, input: ConnectInput, cors: Record<string, string>,
): Promise<Response> {
  try {
    const req = canonicalRequest(provider, op, { region: input.region, query: input.query });
    const body = await callUpstream(provider, req, input.headers);
    const now = new Date().toISOString();
    let out: Record<string, unknown>;
    if (op === 'verify') {
      const v = provider === 'bitpanda' ? bitpandaVerify(body)
        : provider === 'coinbase' ? { ...coinbaseVerify(body), expiresAt: null } : bybitVerify(body);
      out = { provider, readOnly: true, scopes: v.scopes, expiresAt: v.expiresAt, fetchedAt: now };
    } else if (op === 'balances') {
      let items: Bal[]; let nextCursor: string | null = null;
      if (provider === 'bitpanda') items = bitpandaBalances(body, now);
      else if (provider === 'coinbase') ({ items, nextCursor } = coinbaseBalances(body, now));
      else items = bybitBalances(body, now);
      out = { provider, balances: items, nextCursor, fetchedAt: now };
    } else {
      let items: Tx[]; let nextCursor: string | null = null; let nextPage: number | null = null;
      if (provider === 'bitpanda') ({ items, nextCursor } = bitpandaTransactions(body));
      else if (provider === 'coinbase') ({ items, nextCursor } = coinbaseTransactions(body));
      else ({ items, nextPage } = bybitTransactions(body, input.query.page ?? 1));
      out = { provider, transactions: items, nextCursor, nextPage, fetchedAt: now };
    }
    if (new TextEncoder().encode(JSON.stringify(out)).byteLength > MAX_RESPONSE_BYTES) throw new Upstream();
    return json(200, out, cors);
  } catch (e) {
    return failure(e, cors);
  }
}
