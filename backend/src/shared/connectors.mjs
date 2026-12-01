// Single source of truth for the read-only exchange/card connectors (Bitpanda, Coinbase, Bybit).
// Used by the Worker (src/connect.ts) AND by the phone/frontend, which must sign the EXACT request the Worker will send.
// Pure functions, no I/O, no secrets. The Worker never sees a private key: the phone signs, the Worker forwards.

export const PROVIDERS = ['bitpanda', 'coinbase', 'bybit'];
export const OPS = ['verify', 'balances', 'transactions'];
export const REGIONS = ['eu', 'global'];
export const BYBIT_HOSTS = { global: 'api.bybit.com', eu: 'api.bybit.eu' };
export const HOSTS = { bitpanda: 'api.public.bitpanda.com', coinbase: 'api.coinbase.com' };
export const MAX_LIMIT = 100;
export const MAX_PAGE = 50;

/** Lower-case header names the Worker forwards per provider. Everything else is dropped. */
export const HEADER_ALLOWLIST = {
  bitpanda: ['x-api-key'],
  coinbase: ['authorization'],
  bybit: ['x-bapi-api-key', 'x-bapi-sign', 'x-bapi-timestamp', 'x-bapi-recv-window'],
};

// Own-property lookups only: never index these tables with untrusted keys via the prototype chain.
const own = (obj, key) => (Object.hasOwn(obj, key) ? obj[key] : undefined);

const HEADER_RULES = {
  'x-api-key': /^[A-Za-z0-9._~+/=-]{8,512}$/,
  // CDP JWT: three base64url segments. Claims are checked separately (checkSignedHeaders).
  authorization: /^Bearer [A-Za-z0-9_-]{1,2048}\.[A-Za-z0-9_-]{1,2048}\.[A-Za-z0-9_-]{1,1024}$/,
  'x-bapi-api-key': /^[A-Za-z0-9]{4,64}$/,
  'x-bapi-sign': /^[a-f0-9]{64}$/, // HMAC-SHA256, lowercase hex per Bybit docs (RSA-signed keys are not supported)
  'x-bapi-timestamp': /^\d{13}$/,
  'x-bapi-recv-window': /^\d{4,5}$/, // numeric range enforced in checkSignedHeaders
};

/** Freshness bounds for phone-signed requests (replay window). */
export const BYBIT_RECV_WINDOW_MIN = 1000;
export const BYBIT_RECV_WINDOW_MAX = 5000;
export const BYBIT_TS_MAX_AGE_MS = 15_000;
export const BYBIT_TS_MAX_FUTURE_MS = 5_000;
export const CB_JWT_MAX_LIFETIME_S = 120;
export const CB_JWT_MAX_FUTURE_S = 30;

/** Bybit Card record query types the Worker will send. Default FINANCIAL_ALL = cleared spend only (no auth/clearing double count). */
export const BYBIT_TX_TYPES = ['SIDE_QUERY_FINANCIAL_ALL', 'SIDE_QUERY_FINANCIAL_REFUND', 'SIDE_QUERY_AUTH_ALL'];

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const CURSOR_RE = /^[A-Za-z0-9._~=+/-]{1,512}$/; // standard base64 allowed: always percent-encoded by qs()
const ISO_Z = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,3})?Z$/;
const QUERY_KEYS = ['page', 'cursor', 'limit', 'from', 'to', 'accountId', 'type'];

export class ConnectorError extends Error {}
const bad = (m) => { throw new ConnectorError(m); };

function strictIsoZ(v) {
  if (typeof v !== 'string') return null;
  const m = ISO_Z.exec(v);
  if (!m) return null;
  const t = Date.parse(v);
  if (Number.isNaN(t)) return null;
  const d = new Date(t);
  if (d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() + 1 !== Number(m[2]) || d.getUTCDate() !== Number(m[3])) return null;
  return t;
}

/** Validates the app-supplied query. Throws ConnectorError on anything unexpected; returns a clean object. */
export function validateQuery(raw) {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) bad('query');
  const q = {};
  for (const k of Object.keys(raw)) if (!QUERY_KEYS.includes(k)) bad('query key');
  if (raw.limit !== undefined) {
    if (!Number.isInteger(raw.limit) || raw.limit < 1 || raw.limit > MAX_LIMIT) bad('limit');
    q.limit = raw.limit;
  }
  if (raw.page !== undefined) {
    if (!Number.isInteger(raw.page) || raw.page < 1 || raw.page > MAX_PAGE) bad('page');
    q.page = raw.page;
  }
  if (raw.cursor !== undefined) {
    if (typeof raw.cursor !== 'string' || !CURSOR_RE.test(raw.cursor)) bad('cursor');
    q.cursor = raw.cursor;
  }
  if (raw.accountId !== undefined) {
    if (typeof raw.accountId !== 'string' || !UUID_RE.test(raw.accountId)) bad('accountId');
    q.accountId = raw.accountId;
  }
  if (raw.type !== undefined) {
    if (typeof raw.type !== 'string' || !BYBIT_TX_TYPES.includes(raw.type)) bad('type');
    q.type = raw.type;
  }
  let from, to;
  if (raw.from !== undefined) { from = strictIsoZ(raw.from); if (from === null) bad('from'); q.from = raw.from; }
  if (raw.to !== undefined) { to = strictIsoZ(raw.to); if (to === null) bad('to'); q.to = raw.to; }
  if (from !== undefined && to !== undefined && from > to) bad('range');
  return q;
}

const enc = encodeURIComponent;
const qs = (pairs) => pairs.filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${enc(String(v))}`).join('&');

/**
 * Builds the exact upstream request. Host and path come ONLY from this table (plus a UUID-validated Coinbase account id);
 * no caller-controlled host, path or free-form query. Deterministic: same input, same output.
 * Returns { method, host, path, queryString, body } where body is the exact JSON string (POST) or null.
 * The full upstream URL is built only on the server (backend/src/connectUrl.ts); the phone signs from these parts.
 */
export function canonicalRequest(provider, op, { region, query } = {}) {
  if (!PROVIDERS.includes(provider)) bad('provider');
  if (!OPS.includes(op)) bad('op');
  const q = validateQuery(query);
  if (q.type !== undefined && !(provider === 'bybit' && op === 'transactions')) bad('type');
  let method = 'GET', host, path, queryString = '', body = null;
  if (provider === 'bitpanda') {
    if (region !== undefined) bad('region');
    host = HOSTS.bitpanda;
    if (op === 'verify') path = '/v1/api-keys/current';
    else if (op === 'balances') path = '/v1/portfolio';
    else {
      path = '/v1/cards/transactions';
      queryString = qs([['page_size', q.limit ?? 25], ['cursor', q.cursor], ['from', q.from], ['to', q.to]]);
    }
  } else if (provider === 'coinbase') {
    if (region !== undefined) bad('region');
    host = HOSTS.coinbase;
    if (op === 'verify') path = '/api/v3/brokerage/key_permissions';
    else if (op === 'balances') {
      path = '/v2/accounts';
      queryString = qs([['limit', q.limit ?? 25], ['starting_after', q.cursor]]);
    } else {
      if (q.accountId === undefined) bad('accountId required');
      path = `/v2/accounts/${q.accountId.toLowerCase()}/transactions`;
      queryString = qs([['limit', q.limit ?? 25], ['starting_after', q.cursor]]);
    }
  } else {
    const r = region ?? 'global';
    if (!REGIONS.includes(r)) bad('region');
    host = BYBIT_HOSTS[r];
    if (op === 'verify') path = '/v5/user/query-api';
    else if (op === 'balances') {
      path = '/v5/asset/transfer/query-account-coins-balance';
      queryString = 'accountType=FUND';
    } else {
      // The Bybit Card records endpoint is a POST (read-only query). The signed payload is this exact JSON string.
      method = 'POST';
      path = '/v5/card/transaction/query-asset-records';
      const b = { page: q.page ?? 1, limit: q.limit ?? 100, type: q.type ?? 'SIDE_QUERY_FINANCIAL_ALL' };
      if (q.from !== undefined) b.createBeginTime = Date.parse(q.from);
      if (q.to !== undefined) b.createEndTime = Date.parse(q.to);
      body = JSON.stringify(b);
    }
  }
  return { method, host, path, queryString, body };
}

/** Coinbase CDP JWT `uri` claim: "<METHOD> <host><path>" (no scheme, no query string). */
export function coinbaseJwtUri(req) {
  return `${req.method} ${req.host}${req.path}`;
}

/** Bybit V5 string to HMAC-SHA256 (hex): timestamp + apiKey + recvWindow + (GET: queryString | POST: exact JSON body). */
export function bybitSignPayload(req, timestamp, apiKey, recvWindow) {
  return `${timestamp}${apiKey}${recvWindow}${req.method === 'GET' ? req.queryString : req.body ?? ''}`;
}

/** Keeps only allowlisted, well-formed auth headers. Returns null if one is missing, malformed or duplicated (case-insensitively). */
export function filterSignedHeaders(provider, raw) {
  const allow = own(HEADER_ALLOWLIST, provider);
  if (!allow || typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const lower = new Map();
  for (const [k, v] of Object.entries(raw)) {
    const key = k.toLowerCase();
    if (!allow.includes(key)) continue;
    if (typeof v !== 'string' || lower.has(key)) return null;
    lower.set(key, v);
  }
  const out = {};
  for (const name of allow) {
    const v = lower.get(name);
    if (v === undefined || !HEADER_RULES[name].test(v)) return null;
    out[name] = v;
  }
  return out;
}

/**
 * Strict decode of one JWT JSON segment. Fatal UTF-8, no backslashes (no escapes), plain object only, and no duplicate
 * keys: every allowed key/value is colon-free, so the number of ':' must equal the number of parsed keys.
 */
function b64urlJson(seg) {
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(seg)) return null;
    const pad = seg.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(pad + '='.repeat((4 - (pad.length % 4)) % 4));
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    if (text.includes('\\')) return null;
    const v = JSON.parse(text);
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
    if ((text.match(/:/g) ?? []).length !== Object.keys(v).length) return null;
    return v;
  } catch { return null; }
}

const sameKeys = (o, allowed, required) => {
  const k = Object.keys(o);
  return k.every((x) => allowed.includes(x)) && required.every((x) => k.includes(x));
};

/**
 * Validates the claims of a Coinbase CDP JWT for the exact request `req` (no signature check: Coinbase does that).
 * Returns the key name (kid) or null. Requires ES256, a nonce, iss=cdp, kid===sub, uri===coinbaseJwtUri(req) and a
 * short lifetime (exp-nbf <= 120s, not yet expired, not valid in the future by more than 30s).
 */
export function coinbaseJwtKeyId(authorization, req, nowMs = Date.now()) {
  if (typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) return null;
  const parts = authorization.slice(7).split('.');
  if (parts.length !== 3) return null;
  const h = b64urlJson(parts[0]);
  const p = b64urlJson(parts[1]);
  if (!h || !p) return null;
  if (!sameKeys(h, ['alg', 'kid', 'nonce', 'typ'], ['alg', 'kid', 'nonce']) || (h.typ !== undefined && h.typ !== 'JWT')) return null;
  if (!sameKeys(p, ['iss', 'sub', 'nbf', 'exp', 'uri'], ['iss', 'sub', 'nbf', 'exp', 'uri']) || Object.keys(p).length !== 5) return null;
  if (typeof h.kid !== 'string' || !/^[A-Za-z0-9/_-]{1,256}$/.test(h.kid)) return null;
  if (typeof h.nonce !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(h.nonce)) return null;
  if (h.alg !== 'ES256' || typeof h.nonce !== 'string' || h.nonce.length < 8 || h.nonce.length > 128) return null;
  if (typeof h.kid !== 'string' || h.kid.length === 0 || h.kid.length > 256 || p.sub !== h.kid || p.iss !== 'cdp') return null;
  if (p.uri !== coinbaseJwtUri(req)) return null;
  const now = Math.floor(nowMs / 1000);
  if (!Number.isInteger(p.nbf) || !Number.isInteger(p.exp)) return null;
  if (p.exp <= p.nbf || p.exp - p.nbf > CB_JWT_MAX_LIFETIME_S || p.nbf > now + CB_JWT_MAX_FUTURE_S || p.exp <= now || p.exp > now + CB_JWT_MAX_LIFETIME_S + 10) return null;
  return h.kid;
}

/** Bybit: recv-window in [1000, 5000] and timestamp within [now-15s, now+5s]. Returns the api key or null. */
export function bybitHeaderKeyId(headers, nowMs = Date.now()) {
  const rw = Number(headers['x-bapi-recv-window']);
  const ts = Number(headers['x-bapi-timestamp']);
  if (!Number.isInteger(rw) || rw < BYBIT_RECV_WINDOW_MIN || rw > BYBIT_RECV_WINDOW_MAX) return null;
  if (!Number.isInteger(ts) || ts < nowMs - BYBIT_TS_MAX_AGE_MS || ts > nowMs + BYBIT_TS_MAX_FUTURE_MS) return null;
  return headers['x-bapi-api-key'];
}

/**
 * Full header check for ONE signed request `req` (from canonicalRequest). Returns { headers, keyId } or null.
 * keyId identifies the credential: Coinbase JWT kid, Bybit api key, Bitpanda null (the key itself is the secret).
 * Used for both the data request headers and the permissions-check ("verifyHeaders") headers.
 */
export function checkSignedHeaders(provider, raw, req, nowMs = Date.now()) {
  const headers = filterSignedHeaders(provider, raw);
  if (!headers) return null;
  let keyId = null;
  if (provider === 'coinbase') keyId = coinbaseJwtKeyId(headers.authorization, req, nowMs);
  else if (provider === 'bybit') keyId = bybitHeaderKeyId(headers, nowMs);
  if (provider !== 'bitpanda' && keyId === null) return null;
  return { headers, keyId };
}
