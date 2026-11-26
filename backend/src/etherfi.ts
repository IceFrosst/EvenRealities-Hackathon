// Read-only ether.fi connection: OAuth (public client + PKCE) proxy and a single read-only MCP tool call.
// Privacy: no bodies, codes, tokens or balances are ever logged here; upstream bodies are never echoed.
import type { Env } from './index.ts';
import { discard, readCapped } from './limits.ts';

export const ETHERFI_ISSUER = 'https://mcp.ether.fi';
export const REGISTER_URL = `${ETHERFI_ISSUER}/oauth2/register`;
export const TOKEN_URL = `${ETHERFI_ISSUER}/oauth2/token`;
export const MCP_URL = `${ETHERFI_ISSUER}/mcp`;
export const RESOURCE = MCP_URL;
export const SCOPE = 'balances:read';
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

const isTimeout = (e: unknown) => {
  const n = (e as { name?: string })?.name;
  return e instanceof Timeout || n === 'TimeoutError' || n === 'AbortError';
};

function failure(e: unknown, cors: Record<string, string>): Response {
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

async function timedFetch(url: string, init: RequestInit, overall: AbortSignal): Promise<Response> {
  try {
    return await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.any([AbortSignal.timeout(ETHERFI_TIMEOUT_MS), overall]) });
  } catch (e) {
    if (isTimeout(e)) throw new Timeout();
    throw new Upstream();
  }
}

async function readText(res: Response): Promise<string> {
  try {
    const t = await readCapped(res.body, MAX_UPSTREAM_BYTES);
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

const normScope = (s: string) => s.trim().split(/\s+/).join(' ');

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
  if (!env.DAILY_CAP) return json(503, { error: 'unavailable' }, cors);
  const doCall = (path: string, body: unknown) => clientCall(env, path, body);
  try {
    const cached = (await doCall('/client/get', { redirectUri })).clientId;
    if (typeof cached === 'string' && cached) return json(200, { clientId: cached }, cors);
    const blocked = await charge();
    if (blocked) return blocked;
    const overall = AbortSignal.timeout(OVERALL_TIMEOUT_MS);
    const res = await timedFetch(REGISTER_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        client_name: 'Two Cents', redirect_uris: [redirectUri], grant_types: ['authorization_code'],
        response_types: ['code'], token_endpoint_auth_method: 'none', scope: SCOPE,
      }),
    }, overall);
    if (res.status !== 200 && res.status !== 201) { await discard(res); throw new Upstream(); }
    const out = await readJson(res);
    const id = isObj(out) ? out.client_id : undefined;
    if (typeof id !== 'string' || !/^[A-Za-z0-9._~:-]{1,256}$/.test(id)) throw new Upstream();
    // Public client only: refuse confidential-client credentials or a widened scope.
    if (isObj(out) && (out.client_secret !== undefined || out.registration_access_token !== undefined)) throw new Upstream();
    if (isObj(out) && out.scope !== undefined && (typeof out.scope !== 'string' || normScope(out.scope) !== SCOPE)) throw new Upstream();
    const put = await doCall('/client/put', { redirectUri, clientId: id });
    if (typeof put.clientId !== 'string' || !put.clientId) throw new Upstream(); // cache full or storage failure
    return json(200, { clientId: put.clientId }, cors);
  } catch (e) {
    return failure(e, cors);
  }
}

// ---- /v1/etherfi/token ----
export interface TokenInput { clientId: string; code: string; codeVerifier: string; redirectUri: string }

export async function exchangeToken(input: TokenInput, cors: Record<string, string>): Promise<Response> {
  try {
    const overall = AbortSignal.timeout(OVERALL_TIMEOUT_MS);
    const res = await timedFetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code', client_id: input.clientId, code: input.code,
        code_verifier: input.codeVerifier, redirect_uri: input.redirectUri, resource: RESOURCE,
      }).toString(),
    }, overall);
    if (res.status === 400 || res.status === 401) { await discard(res); return json(400, { error: 'token_rejected' }, cors); }
    if (res.status !== 200) { await discard(res); throw new Upstream(); }
    const out = await readJson(res);
    if (!isObj(out)) throw new Upstream();
    const { access_token: at, token_type: tt, scope, expires_in: exp } = out;
    if (typeof tt !== 'string' || tt.toLowerCase() !== 'bearer') throw new Upstream();
    // Granted scope must be exactly balances:read (no more, no less).
    if (typeof scope !== 'string' || normScope(scope) !== SCOPE) {
      return json(403, { error: 'scope_not_allowed' }, cors);
    }
    if (typeof at !== 'string' || !TOKEN_RE.test(at)) throw new Upstream();
    if (typeof exp !== 'number' || !Number.isFinite(exp) || exp < 1) throw new Upstream();
    // Refresh tokens (if any) are intentionally dropped.
    return json(200, { accessToken: at, expiresIn: Math.min(Math.floor(exp), MAX_EXPIRES_IN) }, cors);
  } catch (e) {
    return failure(e, cors);
  }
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

export async function fetchBalance(token: string, cors: Record<string, string>): Promise<Response> {
  const overall = AbortSignal.timeout(OVERALL_TIMEOUT_MS);
  let session: string | null = null;
  let version: string | null = null;
  let nextId = 1;

  const rpc = async (method: string, params: unknown, notify = false): Promise<unknown> => {
    const id = notify ? undefined : nextId++;
    const headers: Record<string, string> = {
      'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`,
    };
    if (session) headers['mcp-session-id'] = session;
    if (version) headers['mcp-protocol-version'] = version;
    const res = await timedFetch(MCP_URL, {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', ...(id !== undefined ? { id } : {}), method, ...(params !== undefined ? { params } : {}) }),
    }, overall);
    if (res.status === 401 || res.status === 403) { await discard(res); throw new Rejected(); }
    if (notify) {
      await discard(res);
      if (res.status !== 202 && res.status !== 200) throw new Upstream();
      return null;
    }
    if (res.status !== 200) { await discard(res); throw new Upstream(); }
    const sid = res.headers.get('mcp-session-id');
    if (sid && method === 'initialize') session = sid;
    const text = await readText(res);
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
    const tool = Array.isArray(list.tools) ? list.tools.find((t) => isObj(t) && t.name === TOOL) : undefined;
    const ann = isObj(tool) ? tool.annotations : undefined;
    if (!isObj(ann) || ann.readOnlyHint !== true || ann.destructiveHint !== false) throw new Upstream();

    const call = await rpc('tools/call', { name: TOOL, arguments: {} }) as Record<string, unknown>;
    if (call.isError === true) throw new Upstream();
    let data: unknown = call.structuredContent;
    if (data == null && Array.isArray(call.content)) {
      const first = call.content[0];
      if (isObj(first) && first.type === 'text' && typeof first.text === 'string') {
        try { data = JSON.parse(first.text); } catch { /* fallthrough */ }
      }
    }
    const safe = sanitizeAccount(data);
    if (!safe) throw new Upstream();
    return json(200, { ...safe, fetchedAt: new Date().toISOString() }, cors);
  } catch (e) {
    return failure(e, cors);
  }
}
