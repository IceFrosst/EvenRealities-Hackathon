// Read-only ether.fi connection: OAuth (public client + PKCE) proxy and a single read-only MCP tool call.
// Privacy: no bodies, codes, tokens or balances are ever logged here; upstream bodies are never echoed.
import type { Env } from './index.ts';
import { discard, readCapped } from './limits.ts';

export const ETHERFI_ISSUER = 'https://mcp.ether.fi';
export const AUTHORIZE_URL = `${ETHERFI_ISSUER}/oauth2/authorize`;
export const REGISTER_URL = `${ETHERFI_ISSUER}/oauth2/register`;
export const TOKEN_URL = `${ETHERFI_ISSUER}/oauth2/token`;
export const MCP_URL = `${ETHERFI_ISSUER}/mcp`;
export const RESOURCE = MCP_URL;
export const SCOPE = 'balances:read transactions:read';
const SCOPE_BASE = 'balances:read';
const SCOPE_ALLOWED = new Set(['balances:read', 'transactions:read']);
export const TOOL = 'get_main_account';
export const ETHERFI_TIMEOUT_MS = 4000;
const OVERALL_TIMEOUT_MS = 10_000;
const MAX_UPSTREAM_BYTES = 64 * 1024;
const MAX_EXPIRES_IN = 86_400;

const json = (status: number, body: unknown, headers: HeadersInit = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });

class Timeout extends Error {}
class Upstream extends Error {}
class Rejected extends Error {}
class Forbidden extends Error {}

const isTimeout = (e: unknown) => {
  const n = (e as { name?: string })?.name;
  return e instanceof Timeout || n === 'TimeoutError' || n === 'AbortError';
};

function failure(e: unknown, cors: Record<string, string>): Response {
  if (e instanceof Forbidden) return json(403, { error: 'scope_not_allowed' }, cors);
  if (e instanceof Rejected) return json(401, { error: 'token_rejected' }, cors);
  if (isTimeout(e)) return json(504, { error: 'upstream_timeout' }, cors);
  return json(502, { error: 'upstream_error' }, cors);
}

/**
 * Allowed redirect URIs: canonical form only (href === raw), path "/" and query "" or "?etherfi=callback";
 * https on an ALLOWED_ORIGINS origin or this Worker's own origin; http only for listed localhost/127.0.0.1.
 */
export function isAllowedRedirectUri(raw: unknown, env: Env, selfOrigin: string): boolean {
  if (typeof raw !== 'string' || raw.length > 512) return false;
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.href !== raw) return false;
  if (raw !== `${u.origin}/` && raw !== `${u.origin}/?etherfi=callback`) return false; // exact strings only (no trailing ?/#)
  if (u.username || u.password || u.hash) return false;
  if (u.pathname !== '/' || (u.search !== '' && u.search !== '?etherfi=callback')) return false;
  const origins = new Set((env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  const dev = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol === 'https:') {
    return origins.has(u.origin) || u.origin === selfOrigin;
  }
  if (u.protocol === 'http:' && dev) return origins.has(u.origin);
  return false;
}

/** Path of the page ether.fi sends the browser back to when the sign-in was started by the packaged app. */
export const HANDOFF_RETURN_PATH = '/etherfi/return';

/**
 * The one redirect URI of the packaged-app handoff: this Worker's own origin plus HANDOFF_RETURN_PATH. It is chosen
 * by the server and never taken from a request. Null unless the Worker is reached over https (or loopback http in
 * local dev), the same rule as for the Worker's own origin in isAllowedRedirectUri.
 */
export function handoffRedirectUri(self: URL): string | null {
  const loopback = self.hostname === 'localhost' || self.hostname === '127.0.0.1';
  if (self.protocol !== 'https:' && !(self.protocol === 'http:' && loopback)) return null;
  return `${self.origin}${HANDOFF_RETURN_PATH}`;
}

/** The ether.fi authorize URL; same parameters, in the same order, as the phone builds for the hosted redirect flow. */
export function buildAuthorizeUrl(p: { clientId: string; redirectUri: string; codeChallenge: string; state: string }): string {
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
    scope: SCOPE,
    resource: RESOURCE,
    code_challenge: p.codeChallenge,
    code_challenge_method: 'S256',
    state: p.state,
  });
  return `${AUTHORIZE_URL}?${q.toString()}`;
}

const RELAY_TIMEOUT_MS = 5500; // relay's own 4 s upstream timeout + hop
const MAX_RELAY_ENVELOPE_BYTES = 1_600_000; // 256 KB upstream body, worst-case JSON escaping
type Target = 'register' | 'token' | 'mcp';
const NULL_BODY = new Set([101, 204, 205, 304]);

/** Sends one ether.fi request through the relay and rebuilds a Response so callers are unchanged. */
async function relayFetch(env: Env, target: Target, init: RequestInit, signal: AbortSignal): Promise<Response> {
  const url = env.ETHERFI_RELAY_URL ?? '';
  let u: URL;
  try { u = new URL(url); } catch { throw new Upstream(); }
  if (u.protocol !== 'https:' || !env.ETHERFI_RELAY_SECRET) throw new Upstream();
  const res = await fetch(u.href, {
    method: 'POST', redirect: 'manual', signal,
    headers: { 'content-type': 'application/json', 'x-relay-secret': env.ETHERFI_RELAY_SECRET },
    body: JSON.stringify({ target, headers: init.headers ?? {}, body: typeof init.body === 'string' ? init.body : '' }),
  });
  if (res.status === 504) { await discard(res); throw new Timeout(); }
  if (res.status !== 200) { await discard(res); throw new Upstream(); }
  let env2: unknown;
  try { env2 = JSON.parse(await readText(res, MAX_RELAY_ENVELOPE_BYTES)); } catch (e) {
    if (e instanceof Timeout) throw e;
    throw new Upstream();
  }
  if (!isObj(env2) || typeof env2.status !== 'number' || !Number.isInteger(env2.status) || env2.status < 200 || env2.status > 599
    || typeof env2.body !== 'string' || !isObj(env2.headers)) throw new Upstream();
  const headers = new Headers();
  for (const k of ['content-type', 'mcp-session-id']) {
    const v = env2.headers[k];
    if (typeof v === 'string') { try { headers.set(k, v); } catch { throw new Upstream(); } }
  }
  return new Response(NULL_BODY.has(env2.status) ? null : env2.body, { status: env2.status, headers });
}

async function timedFetch(env: Env, target: Target, url: string, init: RequestInit, overall: AbortSignal): Promise<Response> {
  const relay = env.ETHERFI_RELAY_URL !== undefined || env.ETHERFI_RELAY_SECRET !== undefined;
  try {
    const signal = AbortSignal.any([AbortSignal.timeout(relay ? RELAY_TIMEOUT_MS : ETHERFI_TIMEOUT_MS), overall]);
    if (relay) return await relayFetch(env, target, init, signal);
    return await fetch(url, { ...init, redirect: 'manual', signal });
  } catch (e) {
    if (e instanceof Timeout || isTimeout(e)) throw new Timeout();
    throw new Upstream();
  }
}

async function readText(res: Response, max = MAX_UPSTREAM_BYTES): Promise<string> {
  try {
    const t = await readCapped(res.body, max);
    if (t === null) throw new Upstream();
    return t;
  } catch (e) {
    if (isTimeout(e)) throw new Timeout();
    throw new Upstream();
  }
}

async function readJson(res: Response): Promise<unknown> {
  try { return JSON.parse(await readText(res)); } catch (e) {
    if (e instanceof Timeout) throw e;
    throw new Upstream();
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Granted scope policy: a subset of {balances:read, transactions:read} that contains balances:read. Returns canonical form or null. */
export function checkScope(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const parts = raw.trim().split(/\s+/);
  if (!parts.every((p) => SCOPE_ALLOWED.has(p)) || !parts.includes(SCOPE_BASE)) return null;
  return [...SCOPE_ALLOWED].filter((p) => parts.includes(p)).join(' ');
}

async function clientCall(env: Env, path: string, body: unknown): Promise<{ clientId?: unknown; full?: unknown }> {
  if (!env.DAILY_CAP) throw new Upstream();
  const stub = env.DAILY_CAP.get(env.DAILY_CAP.idFromName('global'));
  return (await (await stub.fetch(`https://cap${path}`, { method: 'POST', body: JSON.stringify(body) })).json()) as { clientId?: unknown };
}

/** The client_id this Worker registered for redirectUri, or null if none is cached. */
export async function cachedClientId(redirectUri: string, env: Env): Promise<string | null> {
  const c = (await clientCall(env, '/client/get', { redirectUri })).clientId;
  return typeof c === 'string' && c ? c : null;
}

// ---- /v1/etherfi/register ----
export async function registerClient(
  redirectUri: string, env: Env, cors: Record<string, string>, charge: () => Promise<Response | null>,
): Promise<Response> {
  const r = await resolveClient(redirectUri, env, cors, charge);
  return r.ok ? json(200, { clientId: r.clientId }, cors) : r.res;
}

/**
 * The public client_id for redirectUri: the cached one, or a new dynamic registration that is then cached.
 * `charge` runs only before an upstream registration (a cache hit is free). Callers decide which redirectUri is allowed.
 */
export async function resolveClient(
  redirectUri: string, env: Env, cors: Record<string, string>, charge: () => Promise<Response | null>,
): Promise<{ ok: true; clientId: string } | { ok: false; res: Response }> {
  if (!env.DAILY_CAP) return { ok: false, res: json(503, { error: 'unavailable' }, cors) };
  const doCall = (path: string, body: unknown) => clientCall(env, path, body);
  try {
    const got = await doCall('/client/get', { redirectUri });
    if (typeof got.clientId === 'string' && got.clientId) return { ok: true, clientId: got.clientId };
    if (got.full === true) throw new Upstream(); // cache full: do not spend a registration that cannot be stored
    const blocked = await charge();
    if (blocked) return { ok: false, res: blocked };
    const overall = AbortSignal.timeout(OVERALL_TIMEOUT_MS);
    const res = await timedFetch(env, 'register', REGISTER_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        client_name: 'Two Cents', redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'], token_endpoint_auth_method: 'none', scope: SCOPE,
      }),
    }, overall);
    if (res.status !== 200 && res.status !== 201) { await discard(res); throw new Upstream(); }
    const out = await readJson(res);
    const id = isObj(out) ? out.client_id : undefined;
    if (typeof id !== 'string' || !/^[A-Za-z0-9._~:-]{1,256}$/.test(id)) throw new Upstream();
    // Public client only: refuse confidential-client credentials or a widened scope.
    if (isObj(out) && (out.client_secret !== undefined || out.registration_access_token !== undefined)) throw new Upstream();
    if (isObj(out) && out.scope !== undefined && checkScope(out.scope) === null) throw new Upstream();
    const put = await doCall('/client/put', { redirectUri, clientId: id });
    if (typeof put.clientId !== 'string' || !put.clientId) throw new Upstream(); // cache full or storage failure
    return { ok: true, clientId: put.clientId };
  } catch (e) {
    return { ok: false, res: failure(e, cors) };
  }
}

// ---- /v1/etherfi/token ----
export interface TokenInput { clientId: string; code: string; codeVerifier: string; redirectUri: string }

export const REFRESH_RE = /^[\x21-\x7e]{8,4096}$/;

/**
 * Token endpoint call shared by code exchange and refresh. The refresh token (if any) is passed through
 * to the app unchanged and is never logged or stored here.
 */
async function tokenRequest(
  env: Env, params: Record<string, string>, rejectedStatus: number, cors: Record<string, string>, extra: Record<string, string> = {},
): Promise<Response> {
  try {
    const overall = AbortSignal.timeout(OVERALL_TIMEOUT_MS);
    const res = await timedFetch(env, 'token', TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(params).toString(),
    }, overall);
    if (res.status === 400 || res.status === 401) { await discard(res); return json(rejectedStatus, { error: 'token_rejected' }, cors); }
    if (res.status !== 200) { await discard(res); throw new Upstream(); }
    const out = await readJson(res);
    if (!isObj(out)) throw new Upstream();
    const { access_token: at, token_type: tt, scope, expires_in: exp, refresh_token: rt } = out;
    if (typeof tt !== 'string' || tt.toLowerCase() !== 'bearer') throw new Upstream();
    const granted = checkScope(scope);
    if (granted === null) return json(403, { error: 'scope_not_allowed' }, cors);
    if (typeof at !== 'string' || !TOKEN_RE.test(at)) throw new Upstream();
    if (typeof exp !== 'number' || !Number.isFinite(exp) || exp < 1) throw new Upstream();
    if (rt !== undefined && rt !== null && (typeof rt !== 'string' || !REFRESH_RE.test(rt))) throw new Upstream();
    return json(200, {
      accessToken: at, expiresIn: Math.min(Math.floor(exp), MAX_EXPIRES_IN),
      ...(typeof rt === 'string' ? { refreshToken: rt } : {}), scope: granted, ...extra,
    }, cors);
  } catch (e) {
    return failure(e, cors);
  }
}

/** `extra` is appended to the 200 body only (the handoff claim adds the clientId the app needs for refresh). */
export function exchangeToken(
  input: TokenInput, env: Env, cors: Record<string, string>, extra: Record<string, string> = {},
): Promise<Response> {
  return tokenRequest(env, {
    grant_type: 'authorization_code', client_id: input.clientId, code: input.code,
    code_verifier: input.codeVerifier, redirect_uri: input.redirectUri, resource: RESOURCE,
  }, 400, cors, extra);
}

/** Refresh grant: an upstream rejection means the connection expired/was revoked, so the app must reconnect (401). */
export function refreshToken(clientId: string, refresh: string, env: Env, cors: Record<string, string>): Promise<Response> {
  return tokenRequest(env, { grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId, resource: RESOURCE }, 401, cors);
}

export const TOKEN_RE = /^[A-Za-z0-9\-._~+/]{8,4096}={0,2}$/;

// ---- /v1/etherfi/balance ----
const UNSIGNED = /^\d{1,18}(\.\d{1,18})?$/;
const SIGNED = /^-?\d{1,18}(\.\d{1,18})?$/;

export function parseSse(text: string): unknown[] {
  const msgs: unknown[] = [];
  for (const block of text.split(/\r?\n\r?\n/)) {
    const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n');
    if (data) { try { msgs.push(JSON.parse(data)); } catch { /* ignore */ } }
  }
  return msgs;
}

export function sanitizeAccount(v: unknown): Record<string, unknown> | null {
  if (!isObj(v)) return null;
  const { hasVault, currency, totalBalance, availableBalance, creditLimit, borrowed, tradingPositionsIncluded } = v;
  if (typeof hasVault !== 'boolean' || typeof tradingPositionsIncluded !== 'boolean') return null;
  if (typeof currency !== 'string' || !/^[A-Za-z0-9]{2,10}$/.test(currency)) return null;
  const ok = (x: unknown, re: RegExp) => typeof x === 'string' && re.test(x);
  if (!ok(totalBalance, SIGNED) || !ok(availableBalance, SIGNED) || !ok(creditLimit, UNSIGNED) || !ok(borrowed, UNSIGNED)) return null;
  return { hasVault, currency, totalBalance, availableBalance, creditLimit, borrowed, tradingPositionsIncluded };
}

export function fetchBalance(token: string, env: Env, cors: Record<string, string>): Promise<Response> {
  return callTool(env, token, TOOL, {}, MAX_UPSTREAM_BYTES, (data) => {
    const safe = sanitizeAccount(data);
    return safe ? { ...safe, fetchedAt: new Date().toISOString() } : null;
  }, cors);
}

/** One read-only MCP tool call: initialize, initialized, tools/list (annotation check), tools/call. */
async function callTool(
  env: Env, token: string, toolName: string, args: Record<string, unknown>, maxCallBytes: number,
  shape: (data: unknown) => unknown, cors: Record<string, string>,
): Promise<Response> {
  const overall = AbortSignal.timeout(OVERALL_TIMEOUT_MS);
  let session: string | null = null;
  let version: string | null = null;
  let nextId = 1;

  const rpc = async (method: string, params: unknown, notify = false, max = MAX_UPSTREAM_BYTES): Promise<unknown> => {
    const id = notify ? undefined : nextId++;
    const headers: Record<string, string> = {
      'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`,
    };
    if (session) headers['mcp-session-id'] = session;
    if (version) headers['mcp-protocol-version'] = version;
    const res = await timedFetch(env, 'mcp', MCP_URL, {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', ...(id !== undefined ? { id } : {}), method, ...(params !== undefined ? { params } : {}) }),
    }, overall);
    if (res.status === 401) { await discard(res); throw new Rejected(); }
    if (res.status === 403) { await discard(res); throw new Forbidden(); }
    if (notify) {
      await discard(res);
      if (res.status !== 202 && res.status !== 200) throw new Upstream();
      return null;
    }
    if (res.status !== 200) { await discard(res); throw new Upstream(); }
    const sid = res.headers.get('mcp-session-id');
    if (sid && method === 'initialize') session = sid;
    const text = await readText(res, max);
    const ct = res.headers.get('content-type') ?? '';
    let msgs: unknown[];
    if (ct.includes('text/event-stream')) msgs = parseSse(text);
    else { try { msgs = [JSON.parse(text)]; } catch { throw new Upstream(); } }
    const m = msgs.find((x) => isObj(x) && x.id === id);
    if (!isObj(m) || m.jsonrpc !== '2.0' || m.error !== undefined || !isObj(m.result)) throw new Upstream();
    return m.result;
  };

  try {
    const init = await rpc('initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'two-cents', version: '1' },
    }) as Record<string, unknown>;
    if (typeof init.protocolVersion === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(init.protocolVersion)) version = init.protocolVersion;
    await rpc('notifications/initialized', undefined, true);

    const list = await rpc('tools/list', {}) as Record<string, unknown>;
    const tool = Array.isArray(list.tools) ? list.tools.find((t) => isObj(t) && t.name === toolName) : undefined;
    const ann = isObj(tool) ? tool.annotations : undefined;
    if (!isObj(ann) || ann.readOnlyHint !== true || ann.destructiveHint !== false) throw new Upstream();

    const call = await rpc('tools/call', { name: toolName, arguments: args }, false, maxCallBytes) as Record<string, unknown>;
    if (call.isError === true) throw new Upstream();
    let data: unknown = call.structuredContent;
    if (data == null && Array.isArray(call.content)) {
      const first = call.content[0];
      if (isObj(first) && first.type === 'text' && typeof first.text === 'string') {
        try { data = JSON.parse(first.text); } catch { /* fallthrough */ }
      }
    }
    const safe = shape(data);
    if (!safe) throw new Upstream();
    return json(200, safe, cors);
  } catch (e) {
    return failure(e, cors);
  }
}

// ---- /v1/etherfi/transactions ----
const TX_TOOL = 'list_transactions';
const MAX_TX_UPSTREAM_BYTES = 256 * 1024;
const MAX_TX_RESPONSE_BYTES = 64 * 1024;
const MAX_TX = 100;
const MAX_PAGE = 200;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;

function strictIso(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  if (ISO_DATE.test(v)) { const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v); }
  if (!ISO_DATETIME.test(v)) return false;
  const [date] = v.split('T');
  return !Number.isNaN(Date.parse(v)) && new Date(`${date}T00:00:00Z`).toISOString().startsWith(date!);
}

export interface TxQuery { from?: string; to?: string; page?: number }

/** Validates the app-supplied query; throws ValidationError-compatible Error on anything unexpected. */
export function validTxQuery(b: Record<string, unknown>): TxQuery {
  for (const k of Object.keys(b)) if (k !== 'from' && k !== 'to' && k !== 'page') throw new Error('keys');
  const q: TxQuery = {};
  for (const k of ['from', 'to'] as const) {
    if (b[k] === undefined) continue;
    if (!strictIso(b[k])) throw new Error(k);
    q[k] = b[k] as string;
  }
  if (b.page !== undefined) {
    const p = b.page;
    if (typeof p !== 'number' || !Number.isInteger(p) || p < 1 || p > MAX_PAGE) throw new Error('page');
    q.page = p;
  }
  return q;
}

const ENUM_RE = /^[a-z_]{1,32}$/;
const FIAT_RE = /^[A-Z]{3,5}$/;
const CURRENCY_RE = /^[A-Za-z0-9]{2,10}$/;
const CATEGORY_RE = /^[a-z_]{1,40}$/;
const DATE_RE = /^[0-9TZ:.+\- ]{8,40}$/;
const ID_RE = /^[\x21-\x7e]{1,128}$/;

function validDate(d: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  if (!m) return false;
  const [y, mo, da] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, da));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== da) return false;
  return !Number.isNaN(Date.parse(d));
}

function sanitizeTx(v: unknown): Record<string, unknown> | null {
  if (!isObj(v)) return null;
  const { id, date, type, direction, status, amount, currency, merchant, category, localAmount, localCurrency } = v;
  const re = (x: unknown, r: RegExp): x is string => typeof x === 'string' && r.test(x);
  if (!re(id, ID_RE) || !re(date, DATE_RE) || !validDate(date) || !re(type, ENUM_RE) || !re(direction, ENUM_RE) || !re(status, ENUM_RE)) return null;
  if (!re(amount, SIGNED) || !re(currency, CURRENCY_RE)) return null;
  if (merchant !== null && merchant !== undefined && typeof merchant !== 'string') return null;
  if (category !== null && category !== undefined && !re(category, CATEGORY_RE)) return null;
  const out: Record<string, unknown> = {
    id, date, type, direction, status, amount, currency,
    merchant: Array.from((merchant ?? '').replace(/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/gu, '').trim()).slice(0, 80).join('').trim(),
    category: category ?? null,
  };
  const hasLA = localAmount !== undefined && localAmount !== null;
  const hasLC = localCurrency !== undefined && localCurrency !== null;
  if (hasLA && !re(localAmount, SIGNED)) return null;
  if (hasLC && !re(localCurrency, FIAT_RE)) return null;
  if (hasLA && hasLC) { out.localAmount = localAmount; out.localCurrency = localCurrency; }
  return out;
}

export function sanitizeTransactions(data: unknown, page = 1): Record<string, unknown> | null {
  if (!isObj(data) || !Array.isArray(data.transactions) || data.transactions.length > MAX_TX) return null;
  const transactions: Record<string, unknown>[] = [];
  for (const t of data.transactions) {
    const s = sanitizeTx(t);
    if (!s) return null;
    transactions.push(s);
  }
  const np = data.nextPage;
  if (np !== null && (typeof np !== 'number' || !Number.isInteger(np) || np < 1 || np > MAX_PAGE || np <= page)) return null;
  if (typeof data.incomplete !== 'boolean') return null;
  const out = { transactions, nextPage: np, incomplete: data.incomplete, fetchedAt: new Date().toISOString() };
  if (new TextEncoder().encode(JSON.stringify(out)).byteLength > MAX_TX_RESPONSE_BYTES) return null;
  return out;
}

export function fetchTransactions(token: string, q: TxQuery, env: Env, cors: Record<string, string>): Promise<Response> {
  const args: Record<string, unknown> = { limit: MAX_TX, ...q };
  return callTool(env, token, TX_TOOL, args, MAX_TX_UPSTREAM_BYTES, (d) => sanitizeTransactions(d, q.page ?? 1), cors);
}
