/**
 * Read-only ether.fi connection, client side.
 *
 *  - OAuth 2 authorization code + PKCE (S256, WebCrypto) against https://mcp.ether.fi with the
 *    read-only scopes `balances:read transactions:read`. The Two Cents server (same origin as this
 *    app, relative `/v1/...` URLs) registers the public client, exchanges the code and makes the
 *    read-only balance and transactions calls.
 *  - Storage: the PKCE verifier, the `state` value and the public client id are kept in
 *    sessionStorage only while the browser is away at ether.fi; they are removed when the callback
 *    is handled (success or failure). The access token lives in this module's memory only: never in
 *    localStorage, sessionStorage, cookies, the URL or logs. To stay signed in for the 90-day
 *    connection, the app keeps `{clientId, refreshToken, scope, connectedAt}` through the injected
 *    `onConnection` sink (the encrypted store in src/app); a rotated refresh token replaces it, a
 *    `token_rejected` deletes it. Balances and transactions are never stored.
 *  - Money: balances arrive as decimal strings and are parsed strictly (no floats) into integer cents.
 *    The bank balance Two Cents uses is own money = max(0, totalBalance - borrowed); never
 *    availableBalance and never the credit limit.
 *  - Nothing here talks to a model or the explanation route.
 */

import { isConvertibleSourceCurrency, type ConvertibleSourceCurrency } from '../fx/convert.ts';
import { parseTransactionsResponse, type EtherfiTransaction } from './etherfiSpending.ts';

export const ETHERFI_AUTHORIZE_URL = 'https://mcp.ether.fi/oauth2/authorize';
export const ETHERFI_SCOPE = 'balances:read transactions:read';
export const SCOPE_BALANCES = 'balances:read';
export const SCOPE_TRANSACTIONS = 'transactions:read';
/** The access token is renewed when it has less than this left. */
export const RENEW_MARGIN_MS = 60_000;
/** Transactions are followed for at most this many pages. */
export const MAX_TRANSACTION_PAGES = 5;
export const ETHERFI_RESOURCE = 'https://mcp.ether.fi/mcp';
/** sessionStorage key for the in-flight sign-in (verifier, state, client id). */
export const PENDING_KEY = 'twocents.etherfi.pending';
/** A sign-in that takes longer than this is treated as expired. */
export const PENDING_MAX_AGE_MS = 15 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15_000;
const REFRESH_RE = /^[A-Za-z0-9\-._~+/]{8,4096}=*$/;

const CLIENT_ID_RE = /^[A-Za-z0-9._~:-]{1,256}$/;
const CODE_RE = /^[\x21-\x7e]{1,2048}$/;
const TOKEN_RE = /^[A-Za-z0-9\-._~+/]{8,4096}=*$/;
const STATE_RE = /^[A-Za-z0-9_-]{16,128}$/;
const VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;

// ------------------------------------------------------------------ URLs

/** The redirect URI registered for this app: `<origin>/?etherfi=callback`. */
export function redirectUriFor(origin: string): string {
  return `${origin}/?etherfi=callback`;
}

export interface AuthorizeParams {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly state: string;
}

export function buildAuthorizeUrl(p: AuthorizeParams): string {
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
    scope: ETHERFI_SCOPE,
    resource: ETHERFI_RESOURCE,
    code_challenge: p.codeChallenge,
    code_challenge_method: 'S256',
    state: p.state,
  });
  return `${ETHERFI_AUTHORIZE_URL}?${q.toString()}`;
}

export interface CallbackParams {
  readonly code: string | null;
  readonly state: string | null;
  readonly error: string | null;
}

/** OAuth parameters this app may find in its URL after the ether.fi redirect. */
export const CALLBACK_QUERY_KEYS = ['etherfi', 'code', 'state', 'error', 'error_description', 'error_uri', 'iss'] as const;

/** Reads `?etherfi=callback&code=..&state=..` (or `&error=..`); null when this is not a callback. */
export function readCallbackParams(search: string): CallbackParams | null {
  const q = new URLSearchParams(search);
  if (q.get('etherfi') !== 'callback') return null;
  return { code: q.get('code'), state: q.get('state'), error: q.get('error') };
}

/** The same query without the callback parameters (so the code never stays in the address bar). */
export function stripCallbackParams(search: string): string {
  const q = new URLSearchParams(search);
  for (const k of CALLBACK_QUERY_KEYS) q.delete(k);
  const s = q.toString();
  return s ? `?${s}` : '';
}

// ------------------------------------------------------------------ PKCE

export interface CryptoLike {
  getRandomValues<T extends ArrayBufferView>(array: T): T;
  readonly subtle: { digest(algorithm: string, data: BufferSource): Promise<ArrayBuffer> };
}

export function base64Url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** RFC 7636 S256 challenge of a verifier. */
export async function pkceChallenge(verifier: string, crypto: CryptoLike = globalThis.crypto): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

/** 32 random bytes -> 43-char verifier, plus its S256 challenge. */
export async function createPkce(crypto: CryptoLike = globalThis.crypto): Promise<{ readonly verifier: string; readonly challenge: string }> {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  return { verifier, challenge: await pkceChallenge(verifier, crypto) };
}

/** 24 random bytes -> 32-char opaque `state`. */
export function createState(crypto: CryptoLike = globalThis.crypto): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(24)));
}

// ------------------------------------------------------------------ money

const DECIMAL_RE = /^(-?)(\d{1,18})(?:\.(\d{1,18}))?$/;
const SCALE = 10n ** 18n;
const CENT = 10n ** 16n;

/** Strict decimal string -> exact value in units of 1e-18. Null for anything else (no floats, exponents, spaces or `+`). */
export function parseDecimal(raw: unknown): bigint | null {
  if (typeof raw !== 'string') return null;
  const m = DECIMAL_RE.exec(raw);
  if (!m) return null;
  const frac = (m[3] ?? '').padEnd(18, '0');
  const v = BigInt(m[2]!) * SCALE + BigInt(frac);
  return m[1] === '-' ? -v : v;
}

/** Exact 1e-18 units -> integer cents, rounded DOWN (towards minus infinity): never overstates money. */
function unitsToCents(units: bigint): number | null {
  let c = units / CENT;
  if (units < 0n && units % CENT !== 0n) c -= 1n;
  if (c > BigInt(Number.MAX_SAFE_INTEGER) || c < BigInt(Number.MIN_SAFE_INTEGER)) return null;
  return Number(c);
}

/** Strict decimal string -> integer cents (rounded down). Null when invalid or not a safe integer. */
export function decimalToCents(raw: unknown): number | null {
  const v = parseDecimal(raw);
  return v === null ? null : unitsToCents(v);
}

/**
 * Own money in cents = max(0, totalBalance - borrowed), computed exactly and rounded down.
 * availableBalance and creditLimit are deliberately ignored: borrowing power is not money you own.
 */
export function ownMoneyCents(b: { readonly totalBalance: unknown; readonly borrowed: unknown }): number | null {
  const own = ownMoneyUnits(b);
  return own === null ? null : unitsToCents(own);
}

/**
 * Own money = max(0, totalBalance - borrowed) in exact 1e-18 units of the account's own currency.
 * The subtraction happens here, before any currency conversion; the caller converts the result
 * once (ASSET mode) so the safety margin is applied to money you own, not to the debt.
 */
export function ownMoneyUnits(b: { readonly totalBalance: unknown; readonly borrowed: unknown }): bigint | null {
  const total = parseDecimal(b.totalBalance);
  const borrowed = parseDecimal(b.borrowed);
  if (total === null || borrowed === null || borrowed < 0n) return null;
  const own = total - borrowed;
  return own > 0n ? own : 0n;
}

export interface EtherfiBalance {
  readonly hasVault: boolean;
  readonly currency: string;
  readonly totalBalance: string;
  readonly availableBalance: string;
  readonly creditLimit: string;
  readonly borrowed: string;
  readonly tradingPositionsIncluded: boolean;
  readonly fetchedAt: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Validates the server's balance body. Unknown fields are ignored; every known one is checked. */
export function parseBalanceResponse(body: unknown): EtherfiBalance | null {
  if (!isObj(body)) return null;
  const { hasVault, currency, totalBalance, availableBalance, creditLimit, borrowed, tradingPositionsIncluded, fetchedAt } = body;
  if (typeof hasVault !== 'boolean' || typeof tradingPositionsIncluded !== 'boolean') return null;
  if (typeof currency !== 'string' || !/^[A-Za-z0-9]{2,10}$/.test(currency)) return null;
  for (const d of [totalBalance, availableBalance, creditLimit, borrowed]) if (parseDecimal(d) === null) return null;
  if (typeof fetchedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(fetchedAt) || Number.isNaN(Date.parse(fetchedAt))) return null;
  return {
    hasVault,
    currency,
    totalBalance: totalBalance as string,
    availableBalance: availableBalance as string,
    creditLimit: creditLimit as string,
    borrowed: borrowed as string,
    tradingPositionsIncluded,
    fetchedAt: new Date(Date.parse(fetchedAt)).toISOString(),
  };
}

/** What the app keeps from a balance read (no raw decimals, no available balance, no credit). */
export interface LiveBalance {
  /** max(0, totalBalance - borrowed) in exact 1e-18 units of `currency`: NOT yet converted to the home currency. */
  readonly ownDecimal1e18: bigint;
  readonly currency: ConvertibleSourceCurrency;
  readonly fetchedAtIso: string;
  readonly tradingPositionsIncluded: boolean;
  /** True for the labelled sample account (preview builds only). */
  readonly sample: boolean;
}

// ------------------------------------------------------------------ errors

export type EtherfiFailureKind =
  | 'reconnect'
  | 'spending_scope'
  | 'cancelled'
  | 'state'
  | 'scope'
  | 'busy'
  | 'unavailable'
  | 'timeout'
  | 'network'
  | 'invalid'
  | 'currency';

export interface EtherfiFailure {
  readonly kind: EtherfiFailureKind;
  /** One plain sentence for the person (never contains a token, code or amount). */
  readonly message: string;
}

export type Outcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: EtherfiFailure };

const fail = (kind: EtherfiFailureKind, message: string): { ok: false; failure: EtherfiFailure } => ({ ok: false, failure: { kind, message } });

export const MESSAGES = Object.freeze({
  reconnect: 'Your ether.fi sign-in has ended. Connect again to refresh the balance.',
  tokenRejected: 'ether.fi did not accept that sign-in. Nothing was connected; try again.',
  cancelled: 'The ether.fi sign-in was cancelled. Nothing was connected.',
  state: 'This ether.fi sign-in did not start here or has expired. Nothing was connected; try again.',
  scope: 'ether.fi granted different access than read-only Balances, so Two Cents did not use it. Nothing was read.',
  busy: 'ether.fi is busy right now. Try again in a few minutes.',
  unavailable: 'The ether.fi connection is not available right now. Try again later.',
  upstream: 'ether.fi did not answer properly. Try again in a moment.',
  timeout: 'ether.fi took too long to answer. Try again.',
  network: 'Could not reach the Two Cents server. Check your connection and try again.',
  invalid: 'Something went wrong talking to ether.fi. Nothing changed.',
  badBalance: 'ether.fi sent a balance Two Cents could not read. Nothing changed.',
  badTransactions: 'ether.fi sent card spending Two Cents could not read. Nothing changed.',
  spendingNotShared: 'Card spending not shared. Reconnect to include it.',
});

export function currencyMessage(currency: string): string {
  return `This ether.fi account reports balances in ${currency.toUpperCase()}. Two Cents supports EUR, USD, GBP, USDC and USDT accounts, so answers keep using sample data.`;
}

/** Maps a server reply `{ error: code }` with its HTTP status to a plain failure. */
export function mapEtherfiError(stage: 'register' | 'token' | 'refresh' | 'balance' | 'transactions', status: number, code: string | null): EtherfiFailure {
  if (status === 401 || (status === 400 && code === 'token_rejected')) {
    return stage === 'token' || stage === 'register'
      ? { kind: 'reconnect', message: MESSAGES.tokenRejected }
      : { kind: 'reconnect', message: MESSAGES.reconnect };
  }
  // A balances-only grant: the balance still works, card spending is simply not shared.
  if (status === 403 && code === 'scope_not_allowed' && stage === 'transactions') return { kind: 'spending_scope', message: MESSAGES.spendingNotShared };
  if (status === 403 && code === 'scope_not_allowed') return { kind: 'scope', message: MESSAGES.scope };
  if (status === 429) return { kind: 'busy', message: MESSAGES.busy };
  if (status === 503 || (status === 403 && code === 'origin_not_allowed') || status === 404 || status === 405) {
    return { kind: 'unavailable', message: MESSAGES.unavailable };
  }
  if (status === 502) return { kind: 'unavailable', message: MESSAGES.upstream };
  if (status === 504) return { kind: 'timeout', message: MESSAGES.timeout };
  if (status === 0) return { kind: 'network', message: MESSAGES.network };
  return { kind: 'invalid', message: MESSAGES.invalid };
}

// ------------------------------------------------------------------ connector

/** The sign-in kept between launches (by the encrypted store). Never the access token. */
export interface StoredConnection {
  readonly clientId: string;
  readonly refreshToken: string;
  readonly scope: string;
  /** ISO time of the first connection. */
  readonly connectedAt: string;
  /**
   * Only on a connection made through the Even Hub package's sign-in handoff: the redirect URI its client was registered
   * with (`<server>/etherfi/return`). Refresh sends this instead of this page's own redirect URI.
   */
  readonly redirectUri?: string;
}

/** One month of card transactions, newest page first, as the server returned them. */
export interface TransactionsRead {
  readonly transactions: readonly EtherfiTransaction[];
  readonly unreadable: number;
  /** More pages exist that were not read (page cap, or a nextPage that did not advance). */
  readonly incomplete: boolean;
}

/** Everything a connector can do; the real one and the labelled sample one share this shape. */
export interface EtherfiConnector {
  /** True for the labelled sample account (never a real ether.fi account). */
  readonly sample: boolean;
  /** Same-origin GET /health answered by the Two Cents server (not an HTML fallback). */
  probe(): Promise<boolean>;
  /**
   * Starts the sign-in. 'redirect': the page is leaving for ether.fi. 'connected': ready to read. 'handoff' (Even Hub
   * package only): the page stays, a panel shows the sign-in link, and `completeHandoff` finishes it later.
   */
  begin(): Promise<Outcome<'redirect' | 'connected' | 'handoff'>>;
  /** Handles `?etherfi=callback`: checks `state`, exchanges the code, keeps the token in memory. */
  completeCallback(params: CallbackParams): Promise<Outcome<true>>;
  /**
   * Even Hub package only: takes the answer of a claimed sign-in handoff (the `/v1/etherfi/token` body plus `clientId`)
   * exactly as `completeCallback` takes the token answer. Absent on connectors that have no handoff.
   */
  completeHandoff?(tokens: unknown): Promise<Outcome<true>>;
  /** True when a refresh token from an earlier launch is kept (the app can sign back in on its own). */
  hasStoredConnection(): boolean;
  /** Signs back in with the stored refresh token (rotating it). `token_rejected` deletes the stored connection. */
  resume(): Promise<Outcome<true>>;
  /** Renews the access token when it is about to end. A no-op while it is still good. */
  renew(): Promise<Outcome<true>>;
  /** Milliseconds until the access token should be renewed, or null when there is nothing to renew. */
  msUntilRenewal(): number | null;
  /** One read-only balance call with the in-memory token. */
  readBalance(): Promise<Outcome<LiveBalance>>;
  /** The month's card transactions (first pages only). Fails with `spending_scope` on a balances-only grant. */
  readTransactions(range: { readonly from: string; readonly to: string }): Promise<Outcome<TransactionsRead>>;
  hasToken(): boolean;
  /** Forgets the access token only (the stored connection stays, so it can be resumed). */
  pause(): void;
  /** Forgets the token AND deletes the stored connection. */
  disconnect(): void;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface EtherfiConnectorEnv {
  readonly fetch: FetchLike;
  /** e.g. https://app.example (location.origin). */
  readonly origin: string;
  /** sessionStorage in the browser. Holds only the in-flight verifier, state and client id. */
  readonly storage: StorageLike;
  readonly crypto?: CryptoLike;
  /** Leaves for ether.fi (location.assign in the browser). */
  readonly navigate: (url: string) => void;
  readonly now?: () => number;
  readonly timeoutMs?: number;
  /** The connection kept from an earlier launch (decrypted by the store), if any. */
  readonly connection?: StoredConnection | null;
  /** Called whenever the kept connection changes (new, rotated) or is deleted (null). */
  readonly onConnection?: (connection: StoredConnection | null) => void;
  /**
   * Given only in the Even Hub package build: the sign-in is a handoff (src/app/handoff.ts) and `navigate`, `storage` and
   * the register / token routes are never used.
   */
  readonly handoff?: EtherfiHandoffEnv;
}

/** How the package build signs in: `begin` asks the server to start a handoff and shows its panel. */
export interface EtherfiHandoffEnv {
  /** Resolves ok once the panel is showing; otherwise the HTTP status (0: no answer) and the server's error code. */
  begin(): Promise<{ readonly ok: true } | { readonly ok: false; readonly status: number; readonly code: string | null }>;
  /** `<server>/etherfi/return`: remembered on the connection and sent on refresh. */
  readonly redirectUri: string;
}

interface Pending {
  readonly state: string;
  readonly verifier: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly createdAt: number;
}

function readPending(storage: StorageLike): Pending | null {
  let raw: string | null;
  try {
    raw = storage.getItem(PENDING_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as unknown;
    if (!isObj(p)) return null;
    const { state, verifier, clientId, redirectUri, createdAt } = p;
    if (typeof state !== 'string' || !STATE_RE.test(state)) return null;
    if (typeof verifier !== 'string' || !VERIFIER_RE.test(verifier)) return null;
    if (typeof clientId !== 'string' || !CLIENT_ID_RE.test(clientId)) return null;
    if (typeof redirectUri !== 'string' || typeof createdAt !== 'number') return null;
    return { state, verifier, clientId, redirectUri, createdAt };
  } catch {
    return null;
  }
}

export function createEtherfiConnector(env: EtherfiConnectorEnv): EtherfiConnector {
  const crypto = env.crypto ?? globalThis.crypto;
  const now = env.now ?? (() => Date.now());
  const redirectUri = redirectUriFor(env.origin);
  /** The access token: in this closure only. */
  let token: { readonly value: string; readonly expiresAt: number } | null = null;
  let grantedScope = '';
  let conn: StoredConnection | null = env.connection ?? null;
  let renewing: Promise<Outcome<true>> | null = null;

  const setConn = (c: StoredConnection | null): void => {
    conn = c;
    try {
      env.onConnection?.(c);
    } catch {
      /* the sink must never break a sign-in */
    }
  };
  const dropAll = (): void => {
    token = null;
    grantedScope = '';
    if (conn !== null) setConn(null);
  };

  type Reply = { readonly status: number; readonly body: unknown };
  const call = async (path: string, init: RequestInit): Promise<Reply> => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), env.timeoutMs ?? REQUEST_TIMEOUT_MS);
    try {
      const res = await env.fetch(path, { ...init, credentials: 'same-origin', cache: 'no-store', signal: ctrl.signal });
      let body: unknown = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      return { status: res.status, body };
    } catch (e) {
      const aborted = (e as { name?: string } | null)?.name === 'AbortError';
      return { status: aborted ? 504 : 0, body: null };
    } finally {
      clearTimeout(timer);
    }
  };
  const errorCode = (body: unknown): string | null => (isObj(body) && typeof body.error === 'string' ? body.error : null);
  const post = (path: string, body: unknown): Promise<Reply> =>
    call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  /**
   * Takes a token response: the access token (memory), the scope, and a rotated or new refresh token (kept).
   * `viaRedirectUri` is given by a handoff sign-in; a refresh keeps the one the connection already has.
   */
  const acceptToken = (body: unknown, clientId: string, viaRedirectUri?: string): boolean => {
    const at = isObj(body) ? body.accessToken : undefined;
    const exp = isObj(body) ? body.expiresIn : undefined;
    const rt = isObj(body) ? body.refreshToken : undefined;
    const scope = isObj(body) && typeof body.scope === 'string' && /^[a-z:_ ]{1,100}$/.test(body.scope) ? body.scope : SCOPE_BALANCES;
    if (typeof at !== 'string' || !TOKEN_RE.test(at) || typeof exp !== 'number' || !Number.isFinite(exp) || exp <= 0) return false;
    if (rt !== undefined && (typeof rt !== 'string' || !REFRESH_RE.test(rt))) return false;
    token = { value: at, expiresAt: now() + Math.floor(exp) * 1000 };
    grantedScope = scope;
    const refreshToken = typeof rt === 'string' ? rt : conn?.refreshToken;
    if (refreshToken) {
      const keptRedirectUri = viaRedirectUri ?? conn?.redirectUri;
      const next: StoredConnection = {
        clientId,
        refreshToken,
        scope,
        connectedAt: conn?.connectedAt ?? new Date(now()).toISOString(),
        ...(keptRedirectUri !== undefined ? { redirectUri: keptRedirectUri } : {}),
      };
      if (!conn || conn.refreshToken !== next.refreshToken || conn.scope !== next.scope || conn.clientId !== next.clientId || conn.redirectUri !== next.redirectUri) setConn(next);
    }
    return true;
  };

  /**
   * A finished sign-in (the token answer of the redirect flow, or of a claimed handoff): a new sign-in replaces any
   * earlier connection; without a refresh token there is nothing to keep.
   */
  const adoptSignIn = (body: unknown, clientId: string, viaRedirectUri?: string): Outcome<true> => {
    if (conn !== null) setConn(null);
    if (!acceptToken(body, clientId, viaRedirectUri)) return fail('invalid', MESSAGES.invalid);
    return { ok: true, value: true };
  };

  /** One refresh with the stored token. Single flight; `token_rejected` deletes the stored connection. */
  const refreshNow = (): Promise<Outcome<true>> => {
    if (renewing) return renewing;
    const c = conn;
    if (!c) return Promise.resolve(fail('reconnect', MESSAGES.reconnect));
    const run = async (): Promise<Outcome<true>> => {
      // A connection made through the package's handoff refreshes with the redirect URI its client was registered with.
      const r = await post('/v1/etherfi/refresh', { clientId: c.clientId, refreshToken: c.refreshToken, redirectUri: c.redirectUri ?? redirectUri });
      if (r.status !== 200) {
        const failure = mapEtherfiError('refresh', r.status, errorCode(r.body));
        if (failure.kind === 'reconnect') dropAll();
        return { ok: false, failure };
      }
      if (!acceptToken(r.body, c.clientId)) return fail('invalid', MESSAGES.invalid);
      return { ok: true, value: true };
    };
    renewing = run().finally(() => {
      renewing = null;
    });
    return renewing;
  };

  const valid = (): boolean => token !== null && now() < token.expiresAt;
  const nearEnd = (): boolean => token === null || now() >= token.expiresAt - RENEW_MARGIN_MS;

  /** A usable access token: kept as is, renewed from the refresh token, or a reconnect request. */
  const ensure = async (force = false): Promise<Outcome<true>> => {
    if (!force && !nearEnd()) return { ok: true, value: true };
    if (conn) {
      const r = await refreshNow();
      if (r.ok || force || !valid()) return r;
      return { ok: true, value: true }; // still good for a moment; a transient renew failure retries next time
    }
    if (!force && valid()) return { ok: true, value: true };
    token = null;
    return fail('reconnect', MESSAGES.reconnect);
  };

  /** An authorised read: one retry with a fresh token when the access token was refused. */
  const authed = async (path: string, stage: 'balance' | 'transactions', body?: unknown): Promise<{ ok: true; reply: Reply } | { ok: false; failure: EtherfiFailure }> => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const e = await ensure(attempt > 0);
      if (!e.ok) return e;
      const headers: Record<string, string> = { authorization: `Bearer ${token!.value}` };
      if (body !== undefined) headers['content-type'] = 'application/json';
      const r = await call(path, { method: 'POST', headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      if (r.status === 401 && attempt === 0 && conn) continue;
      if (r.status === 200) return { ok: true, reply: r };
      const failure = mapEtherfiError(stage, r.status, errorCode(r.body));
      if (failure.kind === 'reconnect') dropAll();
      return { ok: false, failure };
    }
    return fail('reconnect', MESSAGES.reconnect);
  };

  return {
    sample: false,

    async probe() {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 5000);
        const res = await env.fetch('/health', { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: ctrl.signal }).finally(() => clearTimeout(timer));
        if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) return false;
        const body = (await res.json()) as unknown;
        return isObj(body) && body.ok === true;
      } catch {
        return false;
      }
    },

    async begin() {
      // Even Hub package: a handoff. The redirect flow below is not reachable.
      if (env.handoff) {
        const started = await env.handoff.begin();
        return started.ok ? { ok: true, value: 'handoff' } : { ok: false, failure: mapEtherfiError('register', started.status, started.code) };
      }
      const reg = await post('/v1/etherfi/register', { redirectUri });
      if (reg.status !== 200) return { ok: false, failure: mapEtherfiError('register', reg.status, errorCode(reg.body)) };
      const clientId = isObj(reg.body) ? reg.body.clientId : undefined;
      if (typeof clientId !== 'string' || !CLIENT_ID_RE.test(clientId)) return fail('invalid', MESSAGES.invalid);
      const { verifier, challenge } = await createPkce(crypto);
      const state = createState(crypto);
      const pending: Pending = { state, verifier, clientId, redirectUri, createdAt: now() };
      try {
        env.storage.setItem(PENDING_KEY, JSON.stringify(pending));
      } catch {
        return fail('invalid', MESSAGES.invalid);
      }
      env.navigate(buildAuthorizeUrl({ clientId, redirectUri, codeChallenge: challenge, state }));
      return { ok: true, value: 'redirect' };
    },

    async completeCallback(params) {
      const pending = readPending(env.storage);
      // One-shot: the verifier and state are removed before anything else happens.
      try {
        env.storage.removeItem(PENDING_KEY);
      } catch {
        /* nothing stored */
      }
      if (params.error !== null) return fail('cancelled', MESSAGES.cancelled);
      if (!pending || params.state === null || params.state !== pending.state) return fail('state', MESSAGES.state);
      if (pending.redirectUri !== redirectUri || now() - pending.createdAt > PENDING_MAX_AGE_MS || now() < pending.createdAt) {
        return fail('state', MESSAGES.state);
      }
      if (params.code === null || !CODE_RE.test(params.code)) return fail('state', MESSAGES.state);
      const r = await post('/v1/etherfi/token', { clientId: pending.clientId, code: params.code, codeVerifier: pending.verifier, redirectUri });
      if (r.status !== 200) return { ok: false, failure: mapEtherfiError('token', r.status, errorCode(r.body)) };
      return adoptSignIn(r.body, pending.clientId);
    },

    async completeHandoff(tokens) {
      if (!env.handoff) return fail('invalid', MESSAGES.invalid);
      const clientId = isObj(tokens) ? tokens.clientId : undefined;
      if (typeof clientId !== 'string' || !CLIENT_ID_RE.test(clientId)) return fail('invalid', MESSAGES.invalid);
      // The same path as after /v1/etherfi/token above, with the handoff's redirect URI remembered for refresh.
      return adoptSignIn(tokens, clientId, env.handoff.redirectUri);
    },

    hasStoredConnection() {
      return conn !== null;
    },

    async resume() {
      if (!conn) return fail('reconnect', MESSAGES.reconnect);
      return refreshNow();
    },

    async renew() {
      if (!conn || !nearEnd()) return { ok: true, value: true };
      return refreshNow();
    },

    msUntilRenewal() {
      if (!conn || !token) return null;
      return Math.max(0, token.expiresAt - RENEW_MARGIN_MS - now());
    },

    async readBalance() {
      const r = await authed('/v1/etherfi/balance', 'balance');
      if (!r.ok) return r;
      return toLiveBalance(r.reply.body, false);
    },

    async readTransactions(range) {
      const first = await ensure();
      if (!first.ok) return first;
      if (!grantedScope.split(' ').includes(SCOPE_TRANSACTIONS)) return fail('spending_scope', MESSAGES.spendingNotShared);
      const all: EtherfiTransaction[] = [];
      const ids = new Set<string>();
      let unreadable = 0;
      let incomplete = false;
      let page = 1;
      for (;;) {
        const r = await authed('/v1/etherfi/transactions', 'transactions', page === 1 ? { from: range.from, to: range.to } : { from: range.from, to: range.to, page });
        if (!r.ok) return r;
        const parsed = parseTransactionsResponse(r.reply.body);
        if (!parsed) return fail('invalid', MESSAGES.badTransactions);
        for (const t of parsed.transactions) {
          if (ids.has(t.id)) continue;
          ids.add(t.id);
          all.push(t);
        }
        unreadable += parsed.unreadable;
        if (parsed.incomplete) incomplete = true;
        if (parsed.nextPage === null) break;
        // Hard stop: the page cap, or a nextPage that does not move forward.
        if (parsed.nextPage <= page || page >= MAX_TRANSACTION_PAGES) {
          incomplete = true;
          break;
        }
        page = parsed.nextPage;
      }
      return { ok: true, value: { transactions: all, unreadable, incomplete } };
    },

    hasToken() {
      return valid();
    },

    pause() {
      token = null;
    },

    disconnect() {
      token = null;
      grantedScope = '';
      if (conn !== null) setConn(null);
    },
  };
}

/** Server balance body -> what the app keeps. Shared by the real and the sample connector. */
export function toLiveBalance(body: unknown, sample: boolean): Outcome<LiveBalance> {
  const b = parseBalanceResponse(body);
  if (!b) return fail('invalid', MESSAGES.badBalance);
  const currency = b.currency.toUpperCase();
  if (!isConvertibleSourceCurrency(currency)) return fail('currency', currencyMessage(b.currency));
  const ownDecimal1e18 = ownMoneyUnits(b);
  if (ownDecimal1e18 === null) return fail('invalid', MESSAGES.badBalance);
  return { ok: true, value: { ownDecimal1e18, currency, fetchedAtIso: b.fetchedAt, tradingPositionsIncluded: b.tradingPositionsIncluded, sample } };
}

/** The fixed balance of the labelled sample account: own money = 1,234.56 - 200.00 = €1,034.56. */
export const SAMPLE_ETHERFI_BALANCE = Object.freeze({
  hasVault: true,
  currency: 'EUR',
  totalBalance: '1234.56',
  availableBalance: '1734.56',
  creditLimit: '700.00',
  borrowed: '200.00',
  tradingPositionsIncluded: false,
});

/**
 * Preview-only connector (vite dev, or `?etherfiMock=1` in Demo mode): no network, no storage,
 * no ether.fi. It returns the fixed SAMPLE_ETHERFI_BALANCE and is labelled as a sample everywhere.
 */
export function createSampleEtherfiConnector(options: { readonly now?: () => number } = {}): EtherfiConnector {
  const sampleTransactions = (from: string): EtherfiTransaction[] => {
    const month = from.slice(0, 7);
    const tx = (id: string, day: string, type: string, status: string, amount: string, merchant: string, category: string | null, direction = 'outflow'): EtherfiTransaction => ({
      id: `sample-${id}`,
      date: `${month}-${day}T10:00:00Z`,
      type,
      direction,
      status,
      amount,
      currency: 'EUR',
      merchant,
      category,
    });
    return [
      tx('1', '03', 'spend', 'completed', '18.40', 'Sample Market', 'groceries'),
      tx('2', '05', 'spend', 'completed', '9.60', 'Sample Café', 'food_dining'),
      tx('3', '06', 'spend', 'settled', '12.00', 'Sample Taxi', 'rideshare_delivery'),
      tx('4', '07', 'spend', 'pending', '24.00', 'Sample Shop', 'retail'),
      tx('5', '04', 'top_up', 'completed', '100.00', 'Card top-up', null, 'inflow'),
      tx('6', '08', 'adjustment', 'completed', '3.00', 'Sample adjustment', null),
    ];
  };
  const now = options.now ?? (() => Date.now());
  let connected = false;
  return {
    sample: true,
    async probe() {
      return true;
    },
    async begin() {
      connected = true;
      return { ok: true, value: 'connected' };
    },
    async completeCallback() {
      return fail('state', MESSAGES.state);
    },
    async readBalance() {
      if (!connected) return fail('reconnect', MESSAGES.reconnect);
      return toLiveBalance({ ...SAMPLE_ETHERFI_BALANCE, fetchedAt: new Date(now()).toISOString() }, true);
    },
    async readTransactions(range) {
      if (!connected) return fail('reconnect', MESSAGES.reconnect);
      return { ok: true, value: { transactions: sampleTransactions(range.from), unreadable: 0, incomplete: false } };
    },
    hasStoredConnection() {
      return false;
    },
    async resume() {
      return fail('reconnect', MESSAGES.reconnect);
    },
    async renew() {
      return { ok: true, value: true };
    },
    msUntilRenewal() {
      return null;
    },
    hasToken() {
      return connected;
    },
    pause() {
      connected = false;
    },
    disconnect() {
      connected = false;
    },
  };
}
