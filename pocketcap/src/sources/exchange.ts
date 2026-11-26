/**
 * Read-only exchange/card connector client (Bitpanda Card, Coinbase, Bybit Card): the phone side of the Worker routes
 * `POST /v1/connect/{provider}/{verify|balances|transactions}`.
 *
 * Every request is signed here (src/sources/exchangeAuth.ts) for the exact canonical request the Worker will send.
 * For Coinbase and Bybit every data call carries a second signed header set (`verifyHeaders`) for the provider's own
 * permissions endpoint, so the Worker can re-check "read-only" on every call. `verify` is always called first by the
 * connect flow (src/sources/exchangeSource.ts). No secret is logged, stored or returned from here: a session holds the
 * signer in a closure only.
 */
import { MAX_LIMIT, MAX_PAGE, canonicalRequest } from '../../../backend/src/shared/connectors.mjs';
import type { CanonicalRequest, ConnectOp, ConnectQuery } from '../../../backend/src/shared/connectors.mjs';
import { parseDecimal } from './etherfi.ts';
import { createSigner, type AuthCrypto, type ExchangeCredential, type ExchangeProvider, type RequestSigner } from './exchangeAuth.ts';

export type ExchangeFetch = (input: string, init?: RequestInit) => Promise<Response>;

const REQUEST_TIMEOUT_MS = 15_000;
/** Pages followed per list (the Worker allows more; the budget keeps one refresh to a handful of calls). */
export const MAX_BALANCE_PAGES = 3;
export const MAX_TX_REQUESTS = 10;
export const TX_PAGE_LIMIT = 100;

// ------------------------------------------------------------------ failures

export type ExchangeFailureKind =
  | 'not_read_only'
  | 'rejected'
  | 'bad_key'
  | 'invalid'
  | 'busy'
  | 'unavailable'
  | 'upstream'
  | 'timeout'
  | 'network'
  | 'cannot_save'
  | 'bad_data';

export interface ExchangeFailure {
  readonly kind: ExchangeFailureKind;
  readonly message: string;
}
export type XOutcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: ExchangeFailure };

export const NOT_READ_ONLY_MESSAGE = 'This key can trade or move money. Create a read-only key.';

export const EXCHANGE_MESSAGES: Readonly<Record<ExchangeFailureKind, string>> = Object.freeze({
  not_read_only: NOT_READ_ONLY_MESSAGE,
  rejected: 'The provider did not accept this key. Check it was copied completely and has not expired or been revoked.',
  bad_key: 'That key does not look right. Check you pasted all of it.',
  invalid: 'Something went wrong with that request. Nothing changed.',
  busy: 'The connection is busy right now. Try again in a few minutes.',
  unavailable: 'The connection is not available right now. Try again later.',
  upstream: 'The provider did not answer properly. Try again in a moment.',
  timeout: 'The provider took too long to answer. Try again.',
  network: 'Could not reach the Two Cents server. Check your connection and try again.',
  cannot_save: 'This phone cannot keep the key encrypted, so nothing was connected.',
  bad_data: 'The provider sent data Two Cents could not read. Nothing changed.',
});

const fail = (kind: ExchangeFailureKind): { ok: false; failure: ExchangeFailure } => ({ ok: false, failure: { kind, message: EXCHANGE_MESSAGES[kind] } });

/** Maps a Worker reply (HTTP status + `{error}`) to a plain failure. */
export function mapConnectError(status: number, code: string | null): ExchangeFailure {
  let kind: ExchangeFailureKind;
  if (status === 403 && code === 'scope_not_allowed') kind = 'not_read_only';
  else if (status === 401) kind = 'rejected';
  else if (status === 400) kind = 'invalid';
  else if (status === 429) kind = 'busy';
  else if (status === 503 || status === 404 || status === 405 || (status === 403 && code === 'origin_not_allowed')) kind = 'unavailable';
  else if (status === 502) kind = 'upstream';
  else if (status === 504) kind = 'timeout';
  else if (status === 0) kind = 'network';
  else kind = 'invalid';
  return { kind, message: EXCHANGE_MESSAGES[kind] };
}

// ------------------------------------------------------------------ normalised shapes (what the Worker returns)

export type TxKind = 'card_spend' | 'refund' | 'topup' | 'transfer' | 'other';
export type TxStatus = 'pending' | 'settled' | 'declined' | 'other';
export interface ExchangeTx {
  readonly id: string;
  readonly date: string;
  readonly kind: TxKind;
  readonly status: TxStatus;
  readonly amount: string;
  readonly currency: string;
  readonly merchant: string;
  readonly category: string | null;
  readonly mcc?: string;
}
export interface ExchangeBalance {
  readonly currency: string;
  readonly available: string;
  readonly total: string;
  readonly accountId?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const KINDS: readonly string[] = ['card_spend', 'refund', 'topup', 'transfer', 'other'];
const STATUSES: readonly string[] = ['pending', 'settled', 'declined', 'other'];
const CURRENCY_RE = /^[A-Za-z0-9]{2,10}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T/;
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const CURSOR_RE = /^[A-Za-z0-9._~=+/-]{1,512}$/;

const isoOrNull = (v: unknown): string | null => (typeof v === 'string' && ISO_RE.test(v) && !Number.isNaN(Date.parse(v)) ? new Date(Date.parse(v)).toISOString() : null);

export interface VerifyResult { readonly scopes: readonly string[]; readonly fetchedAtIso: string }

export function parseVerify(body: unknown, provider: ExchangeProvider): VerifyResult | null {
  if (!isObj(body) || body.provider !== provider || body.readOnly !== true || !Array.isArray(body.scopes)) return null;
  const at = isoOrNull(body.fetchedAt);
  if (at === null || !body.scopes.every((s) => typeof s === 'string')) return null;
  return { scopes: body.scopes as string[], fetchedAtIso: at };
}

export interface BalancesPage { readonly balances: readonly ExchangeBalance[]; readonly nextCursor: string | null; readonly fetchedAtIso: string }

export function parseBalances(body: unknown, provider: ExchangeProvider): BalancesPage | null {
  if (!isObj(body) || body.provider !== provider || !Array.isArray(body.balances) || body.balances.length > 600) return null;
  const at = isoOrNull(body.fetchedAt);
  if (at === null) return null;
  const nc = body.nextCursor;
  if (nc !== null && !(typeof nc === 'string' && CURSOR_RE.test(nc))) return null;
  const balances: ExchangeBalance[] = [];
  for (const b of body.balances) {
    if (!isObj(b) || typeof b.currency !== 'string' || !CURRENCY_RE.test(b.currency)) return null;
    if (parseDecimal(b.available) === null || parseDecimal(b.total) === null) return null;
    const accountId = typeof b.accountId === 'string' && UUID_RE.test(b.accountId) ? b.accountId.toLowerCase() : undefined;
    balances.push({ currency: b.currency.toUpperCase(), available: b.available as string, total: b.total as string, ...(accountId ? { accountId } : {}) });
  }
  return { balances, nextCursor: nc as string | null, fetchedAtIso: at };
}

export interface TransactionsPage {
  readonly transactions: readonly ExchangeTx[];
  readonly nextCursor: string | null;
  readonly nextPage: number | null;
  readonly fetchedAtIso: string;
}

export function parseTransactions(body: unknown, provider: ExchangeProvider): TransactionsPage | null {
  if (!isObj(body) || body.provider !== provider || !Array.isArray(body.transactions) || body.transactions.length > 200) return null;
  const at = isoOrNull(body.fetchedAt);
  if (at === null) return null;
  const nc = body.nextCursor;
  const np = body.nextPage;
  if (nc !== null && !(typeof nc === 'string' && CURSOR_RE.test(nc))) return null;
  if (np !== null && !(typeof np === 'number' && Number.isInteger(np) && np >= 1 && np <= MAX_PAGE)) return null;
  const transactions: ExchangeTx[] = [];
  for (const t of body.transactions) {
    if (!isObj(t) || typeof t.id !== 'string' || t.id.length === 0 || t.id.length > 128) return null;
    const date = isoOrNull(t.date);
    if (date === null || !KINDS.includes(t.kind as string) || !STATUSES.includes(t.status as string)) return null;
    if (parseDecimal(t.amount) === null || typeof t.currency !== 'string' || !CURRENCY_RE.test(t.currency)) return null;
    if (typeof t.merchant !== 'string' || t.merchant.length > 200) return null;
    if (t.category !== null && typeof t.category !== 'string') return null;
    const mcc = typeof t.mcc === 'string' && /^\d{4}$/.test(t.mcc) ? t.mcc : undefined;
    transactions.push({
      id: t.id, date, kind: t.kind as TxKind, status: t.status as TxStatus, amount: t.amount as string, currency: t.currency.toUpperCase(),
      merchant: t.merchant, category: (t.category as string | null) ?? null, ...(mcc ? { mcc } : {}),
    });
  }
  return { transactions, nextCursor: nc as string | null, nextPage: np as number | null, fetchedAtIso: at };
}

// ------------------------------------------------------------------ session

export interface ExchangeEnv {
  readonly fetch: ExchangeFetch;
  readonly now?: () => number;
  readonly crypto?: AuthCrypto;
  readonly timeoutMs?: number;
}

export interface BalancesRead { readonly balances: readonly ExchangeBalance[]; readonly fetchedAtIso: string }
export interface TransactionsRead {
  readonly transactions: readonly ExchangeTx[];
  /** More pages exist that were not read (budget reached). */
  readonly incomplete: boolean;
}

/** One credential, ready to sign. Holds the signer (and so the imported key) in memory only. */
export interface ExchangeSession {
  readonly provider: ExchangeProvider;
  /** The provider's own permissions check through the Worker. `ok` only when the key is read-only. */
  verify(): Promise<XOutcome<VerifyResult>>;
  balances(): Promise<XOutcome<BalancesRead>>;
  transactions(range: { readonly from: string; readonly to: string }, accountIds: readonly string[]): Promise<XOutcome<TransactionsRead>>;
}

/** Opens a session. `bad_key` when the credential cannot be used (for example an unreadable private key). */
export async function openExchangeSession(cred: ExchangeCredential, env: ExchangeEnv): Promise<XOutcome<ExchangeSession>> {
  const signer: RequestSigner | null = await createSigner(cred, { ...(env.now ? { now: env.now } : {}), ...(env.crypto ? { crypto: env.crypto } : {}) });
  if (!signer) return fail('bad_key');
  const provider = cred.provider;
  const region = cred.provider === 'bybit' ? cred.region : undefined;
  const needsVerifyHeaders = provider !== 'bitpanda';

  const request = async (op: ConnectOp, query?: ConnectQuery): Promise<XOutcome<unknown>> => {
    const opts = { ...(region ? { region } : {}), ...(query ? { query } : {}) };
    let req: CanonicalRequest;
    let verifyReq: CanonicalRequest;
    try {
      req = canonicalRequest(provider, op, opts);
      verifyReq = canonicalRequest(provider, 'verify', region ? { region } : {});
    } catch {
      return fail('invalid');
    }
    let body: Record<string, unknown>;
    try {
      body = { signedHeaders: await signer.sign(req) };
      // Verify-before-data: every data call proves "read-only" again with a freshly signed permissions request.
      if (needsVerifyHeaders && op !== 'verify') body.verifyHeaders = await signer.sign(verifyReq);
    } catch {
      return fail('bad_key');
    }
    if (query) body.query = query;
    if (region) body.region = region;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), env.timeoutMs ?? REQUEST_TIMEOUT_MS);
    try {
      const res = await env.fetch(`/v1/connect/${provider}/${op}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        credentials: 'omit',
        cache: 'no-store',
        signal: ctrl.signal,
      });
      let json: unknown = null;
      try {
        json = await res.json();
      } catch {
        json = null;
      }
      if (res.status !== 200) return { ok: false, failure: mapConnectError(res.status, isObj(json) && typeof json.error === 'string' ? json.error : null) };
      // A 200 that is not JSON (an HTML fallback page, no Worker here) is "not available", never a verdict on the key.
      if (!isObj(json)) return fail('unavailable');
      return { ok: true, value: json };
    } catch (e) {
      return { ok: false, failure: mapConnectError((e as { name?: string } | null)?.name === 'AbortError' ? 504 : 0, null) };
    } finally {
      clearTimeout(timer);
    }
  };

  const session: ExchangeSession = {
    provider,
    async verify() {
      const r = await request('verify');
      if (!r.ok) return r;
      const v = parseVerify(r.value, provider);
      // A 200 that does not say readOnly:true is never trusted as read-only.
      return v ? { ok: true, value: v } : fail('not_read_only');
    },

    async balances() {
      const all: ExchangeBalance[] = [];
      let fetchedAtIso: string | null = null;
      let cursor: string | null = null;
      for (let page = 0; page < MAX_BALANCE_PAGES; page += 1) {
        const r = await request('balances', { limit: MAX_LIMIT, ...(cursor ? { cursor } : {}) });
        if (!r.ok) return r;
        const p = parseBalances(r.value, provider);
        if (!p) return fail('bad_data');
        all.push(...p.balances);
        // The oldest read stamps freshness: the figure is only as new as its oldest page.
        if (fetchedAtIso === null || Date.parse(p.fetchedAtIso) < Date.parse(fetchedAtIso)) fetchedAtIso = p.fetchedAtIso;
        if (p.nextCursor === null || p.nextCursor === cursor) break;
        cursor = p.nextCursor;
      }
      return { ok: true, value: { balances: all, fetchedAtIso: fetchedAtIso ?? new Date((env.now ?? Date.now)()).toISOString() } };
    },

    async transactions(range, accountIds) {
      const all: ExchangeTx[] = [];
      const seen = new Set<string>();
      let used = 0;
      let incomplete = false;
      const add = (txs: readonly ExchangeTx[]): void => {
        for (const t of txs) {
          if (seen.has(t.id)) continue;
          seen.add(t.id);
          all.push(t);
        }
      };
      if (provider === 'coinbase') {
        // Transactions are per account (newest first, no date filter upstream): stop an account once a page reaches before the month.
        const ids = [...new Set(accountIds)];
        for (const accountId of ids) {
          let cursor: string | null = null;
          for (;;) {
            if (used >= MAX_TX_REQUESTS) { incomplete = true; break; }
            used += 1;
            const r = await request('transactions', { accountId, limit: TX_PAGE_LIMIT, ...(cursor ? { cursor } : {}) });
            if (!r.ok) return r;
            const p = parseTransactions(r.value, provider);
            if (!p) return fail('bad_data');
            add(p.transactions);
            const oldest = p.transactions.reduce((m, t) => Math.min(m, Date.parse(t.date)), Infinity);
            if (p.nextCursor === null || p.nextCursor === cursor || oldest < Date.parse(range.from)) break;
            cursor = p.nextCursor;
          }
          if (incomplete) break;
        }
        return { ok: true, value: { transactions: all, incomplete } };
      }
      let cursor: string | null = null;
      let page = 1;
      for (;;) {
        if (used >= MAX_TX_REQUESTS) { incomplete = true; break; }
        used += 1;
        const query: ConnectQuery = provider === 'bitpanda'
          ? { limit: TX_PAGE_LIMIT, from: range.from, to: range.to, ...(cursor ? { cursor } : {}) }
          : { limit: TX_PAGE_LIMIT, from: range.from, to: range.to, page };
        const r = await request('transactions', query);
        if (!r.ok) return r;
        const p = parseTransactions(r.value, provider);
        if (!p) return fail('bad_data');
        add(p.transactions);
        if (provider === 'bitpanda') {
          if (p.nextCursor === null || p.nextCursor === cursor) break;
          cursor = p.nextCursor;
        } else {
          if (p.nextPage === null || p.nextPage <= page) break;
          page = p.nextPage;
        }
      }
      return { ok: true, value: { transactions: all, incomplete } };
    },
  };
  return { ok: true, value: session };
}
