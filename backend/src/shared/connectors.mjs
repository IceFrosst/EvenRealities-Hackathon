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

const HEADER_RULES = {
  'x-api-key': /^[A-Za-z0-9._~+/=-]{8,512}$/,
  // CDP JWT (ES256 or EdDSA): three base64url segments.
  authorization: /^Bearer [A-Za-z0-9_-]{1,2048}\.[A-Za-z0-9_-]{1,2048}\.[A-Za-z0-9_-]{1,1024}$/,
  'x-bapi-api-key': /^[A-Za-z0-9]{4,64}$/,
  'x-bapi-sign': /^[A-Fa-f0-9]{64}$/, // HMAC-SHA256 hex (RSA-signed keys are not supported)
  'x-bapi-timestamp': /^\d{13}$/,
  'x-bapi-recv-window': /^\d{3,5}$/,
};

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const CURSOR_RE = /^[A-Za-z0-9._~=-]{1,512}$/;
const ISO_Z = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,3})?Z$/;
const QUERY_KEYS = ['page', 'cursor', 'limit', 'from', 'to', 'accountId'];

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
 * Returns { method, host, path, queryString, body, url } where body is the exact JSON string (POST) or null.
 */
export function canonicalRequest(provider, op, { region, query } = {}) {
  if (!PROVIDERS.includes(provider)) bad('provider');
  if (!OPS.includes(op)) bad('op');
  const q = validateQuery(query);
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
      const b = { page: q.page ?? 1, limit: q.limit ?? 100, type: 'SIDE_QUERY_AUTH_ALL' };
      if (q.from !== undefined) b.createBeginTime = Date.parse(q.from);
      if (q.to !== undefined) b.createEndTime = Date.parse(q.to);
      body = JSON.stringify(b);
    }
  }
  return { method, host, path, queryString, body, url: `https://${host}${path}${queryString ? `?${queryString}` : ''}` };
}

/** Coinbase CDP JWT `uri` claim: "<METHOD> <host><path>" (no scheme, no query string). */
export function coinbaseJwtUri(req) {
  return `${req.method} ${req.host}${req.path}`;
}

/** Bybit V5 string to HMAC-SHA256 (hex): timestamp + apiKey + recvWindow + (GET: queryString | POST: exact JSON body). */
export function bybitSignPayload(req, timestamp, apiKey, recvWindow) {
  return `${timestamp}${apiKey}${recvWindow}${req.method === 'GET' ? req.queryString : req.body ?? ''}`;
}

/** Keeps only allowlisted, well-formed auth headers. Returns null if a required one is missing or malformed. */
export function filterSignedHeaders(provider, raw) {
  const allow = HEADER_ALLOWLIST[provider];
  if (!allow || typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const lower = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = k.toLowerCase();
    if (allow.includes(key) && typeof v === 'string' && !(key in lower)) lower[key] = v;
  }
  const out = {};
  for (const name of allow) {
    const v = lower[name];
    if (v === undefined || !HEADER_RULES[name].test(v)) return null;
    out[name] = v;
  }
  return out;
}
