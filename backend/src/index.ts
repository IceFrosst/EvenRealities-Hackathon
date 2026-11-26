import {
  OPENAI_URL, UPSTREAM_TIMEOUT_MS, buildExplainRequest, buildInterpretRequest, extractOutputText,
  normalizeInterpretation,
} from './shared/openai.mjs';
import { TOKEN_RE, exchangeToken, fetchBalance, isAllowedRedirectUri, registerClient } from './etherfi.ts';
import {
  MAX_EXPLAIN_BODY_BYTES, MAX_INTERPRET_BODY_BYTES, ValidationError, validateExplainRequest,
  validateInterpretRequest,
} from './validate.ts';

export interface Env {
  OPENAI_API_KEY?: string;
  ALLOWED_ORIGINS?: string;
  DAILY_REQUEST_CAP?: string;
  RATE_LIMITER?: { limit(opts: { key: string }): Promise<{ success: boolean }> };
  DAILY_CAP?: DurableObjectNamespace;
}

const MAX_ETHERFI_BODY_BYTES = 4096;

/**
 * Global daily counter: one Durable Object instance ("global") holds {day, count}.
 * Chosen over KV because KV is eventually consistent and cannot increment atomically;
 * a DO serialises requests, so the cap cannot be overshot under concurrency.
 */
export class DailyCap {
  constructor(private state: DurableObjectState) {}
  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    // ether.fi dynamic-client-registration cache: one client_id per redirect URI (put-if-absent, serialised by the DO).
    if (path === '/client/get' || path === '/client/put') {
      const b = (await request.json()) as { redirectUri: string; clientId?: string };
      const key = `etherfi:client:${b.redirectUri}`;
      const existing = await this.state.storage.get<string>(key);
      if (path === '/client/put' && existing === undefined && typeof b.clientId === 'string') {
        await this.state.storage.put(key, b.clientId);
        return Response.json({ clientId: b.clientId });
      }
      return Response.json({ clientId: existing ?? null });
    }
    const { cap } = (await request.json()) as { cap: number };
    const day = new Date().toISOString().slice(0, 10);
    const cur = (await this.state.storage.get<{ day: string; count: number }>('c')) ?? { day, count: 0 };
    const state = cur.day === day ? cur : { day, count: 0 };
    if (!Number.isSafeInteger(cap) || cap < 1 || state.count >= cap) return Response.json({ allowed: false });
    state.count += 1;
    await this.state.storage.put('c', state);
    return Response.json({ allowed: true });
  }
}

const json = (status: number, body: unknown, headers: HeadersInit = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });

function allowedOrigins(env: Env): string[] {
  return (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

function corsHeaders(origin: string | null, env: Env): Record<string, string> {
  const h: Record<string, string> = { vary: 'Origin' };
  if (origin && allowedOrigins(env).includes(origin)) {
    h['access-control-allow-origin'] = origin;
    // No access-control-allow-credentials: credentials are never allowed.
  }
  return h;
}

async function readBody(request: Request, max: number): Promise<unknown> {
  const declared = request.headers.get('content-length');
  if (declared !== null && Number(declared) > max) throw new TooLarge();
  const text = await request.text();
  if (new TextEncoder().encode(text).length > max) throw new TooLarge();
  try {
    return JSON.parse(text);
  } catch {
    throw new ValidationError('invalid json');
  }
}
class TooLarge extends Error {}

type Gate = Response | null;

async function gate(request: Request, env: Env, cors: Record<string, string>): Promise<Gate> {
  const key = request.headers.get('cf-connecting-ip') ?? 'unknown';
  try {
    if (!env.RATE_LIMITER) return json(503, { error: 'unavailable' }, cors);
    const { success } = await env.RATE_LIMITER.limit({ key });
    if (!success) return json(429, { error: 'rate_limited' }, { ...cors, 'retry-after': '60' });
  } catch {
    return json(503, { error: 'unavailable' }, cors);
  }
  return null;
}

async function dailyCap(env: Env, cors: Record<string, string>): Promise<Gate> {
  try {
    const cap = Number(env.DAILY_REQUEST_CAP);
    if (!env.DAILY_CAP || !Number.isSafeInteger(cap) || cap < 1) return json(503, { error: 'unavailable' }, cors);
    const stub = env.DAILY_CAP.get(env.DAILY_CAP.idFromName('global'));
    const res = await stub.fetch('https://cap/hit', { method: 'POST', body: JSON.stringify({ cap }) });
    const out = (await res.json()) as { allowed?: boolean };
    if (out.allowed !== true) return json(429, { error: 'daily_cap_reached' }, { ...cors, 'retry-after': '3600' });
  } catch {
    return json(503, { error: 'unavailable' }, cors);
  }
  return null;
}

/** Calls OpenAI once (no retry). Returns parsed output JSON or a Response describing the failure. */
async function callOpenAI(
  body: unknown, env: Env, cors: Record<string, string>,
): Promise<{ ok: true; data: unknown } | { ok: false; res: Response }> {
  if (!env.OPENAI_API_KEY) return { ok: false, res: json(503, { error: 'unavailable' }, cors) };
  let upstream: Response;
  try {
    upstream = await fetch(OPENAI_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.OPENAI_API_KEY}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (e) {
    const name = (e as { name?: string })?.name;
    if (name === 'TimeoutError' || name === 'AbortError') {
      return { ok: false, res: json(504, { error: 'upstream_timeout' }, cors) };
    }
    return { ok: false, res: json(502, { error: 'upstream_error' }, cors) };
  }
  if (!upstream.ok) {
    console.warn(JSON.stringify({ evt: 'upstream_status', status: upstream.status }));
    return { ok: false, res: json(502, { error: 'upstream_error' }, cors) };
  }
  try {
    const text = extractOutputText(await upstream.json());
    if (text === null) throw new Error('no text');
    return { ok: true, data: JSON.parse(text) };
  } catch (e) {
    const name = (e as { name?: string })?.name;
    if (name === 'TimeoutError' || name === 'AbortError') return { ok: false, res: json(504, { error: 'upstream_timeout' }, cors) };
    return { ok: false, res: json(502, { error: 'upstream_error' }, cors) };
  }
}

async function handleInterpret(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const limited = await gate(request, env, cors);
  if (limited) return limited;
  let input;
  try {
    input = validateInterpretRequest(await readBody(request, MAX_INTERPRET_BODY_BYTES));
  } catch (e) {
    return badRequest(e, cors);
  }
  const capped = await dailyCap(env, cors);
  if (capped) return capped;
  const r = await callOpenAI(buildInterpretRequest(input), env, cors);
  if (!r.ok) return r.res;
  const n = normalizeInterpretation(r.data, input.transcript, input.allowedCategoryIds);
  if (!n.ok) return json(502, { error: 'upstream_error' }, cors);
  return json(200, n.value, cors);
}

async function handleExplain(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const limited = await gate(request, env, cors);
  if (limited) return limited;
  let input;
  try {
    input = validateExplainRequest(await readBody(request, MAX_EXPLAIN_BODY_BYTES));
  } catch (e) {
    return badRequest(e, cors);
  }
  const capped = await dailyCap(env, cors);
  if (capped) return capped;
  const r = await callOpenAI(buildExplainRequest(input.locale, input.facts), env, cors);
  if (!r.ok) return r.res;
  const text = (r.data as { explanationText?: unknown } | null)?.explanationText;
  if (typeof text !== 'string' || text.trim() === '' || text.length > 600) {
    return json(502, { error: 'upstream_error' }, cors);
  }
  return json(200, {
    schemaVersion: '1', provider: 'openai', locale: input.locale, explanationText: text.trim(), source: 'provider',
  }, cors);
}

const str = (v: unknown, re: RegExp): v is string => typeof v === 'string' && re.test(v);
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

async function handleEtherfi(
  route: string, request: Request, env: Env, cors: Record<string, string>, selfOrigin: string,
): Promise<Response> {
  const limited = await gate(request, env, cors);
  if (limited) return limited;
  let input: Record<string, unknown> = {};
  let token = '';
  try {
    if (route === 'balance') {
      const m = /^Bearer ([^\s]+)$/.exec(request.headers.get('authorization') ?? '');
      if (!m || !TOKEN_RE.test(m[1]!)) return json(401, { error: 'unauthorized' }, cors);
      token = m[1]!;
    } else {
      const b = await readBody(request, MAX_ETHERFI_BODY_BYTES);
      if (!isRec(b)) throw new ValidationError('shape');
      input = b;
      const keys = Object.keys(b).sort().join(',');
      if (!isAllowedRedirectUri(b.redirectUri, env, selfOrigin)) throw new ValidationError('redirectUri');
      if (route === 'register') {
        if (keys !== 'redirectUri') throw new ValidationError('keys');
      } else {
        if (keys !== 'clientId,code,codeVerifier,redirectUri') throw new ValidationError('keys');
        if (!str(b.clientId, /^[A-Za-z0-9._~:-]{1,256}$/) || !str(b.code, /^[\x21-\x7e]{1,2048}$/)
          || !str(b.codeVerifier, /^[A-Za-z0-9\-._~]{43,128}$/)) throw new ValidationError('fields');
      }
    }
  } catch (e) {
    return badRequest(e, cors);
  }
  const capped = await dailyCap(env, cors);
  if (capped) return capped;
  if (route === 'register') return registerClient(input.redirectUri as string, env, cors);
  if (route === 'token') {
    return exchangeToken({
      clientId: input.clientId as string, code: input.code as string,
      codeVerifier: input.codeVerifier as string, redirectUri: input.redirectUri as string,
    }, cors);
  }
  return fetchBalance(token, cors);
}

function badRequest(e: unknown, cors: Record<string, string>): Response {
  if (e instanceof TooLarge) return json(413, { error: 'payload_too_large' }, cors);
  return json(400, { error: 'invalid_request' }, cors); // never echo input or field details
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    // The Worker's own origin (static app served via Workers Assets) is always same-origin and allowed.
    const env2: Env = { ...env, ALLOWED_ORIGINS: [...allowedOrigins(env), url.origin].join(',') };
    const cors = corsHeaders(origin, env2);
    const originOk = origin === null || allowedOrigins(env2).includes(origin);

    if (request.method === 'OPTIONS') {
      if (!originOk) return new Response(null, { status: 403, headers: cors });
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': 'content-type, authorization',
          'access-control-max-age': '600',
        },
      });
    }
    if (url.pathname === '/health') {
      return request.method === 'GET' ? json(200, { ok: true }, cors) : json(405, { error: 'method_not_allowed' }, cors);
    }
    if (url.pathname === '/v1/interpret' || url.pathname === '/v1/explain') {
      if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' }, { ...cors, allow: 'POST' });
      if (!originOk) return json(403, { error: 'origin_not_allowed' }, cors);
      return url.pathname === '/v1/interpret' ? handleInterpret(request, env, cors) : handleExplain(request, env, cors);
    }
    const ef = /^\/v1\/etherfi\/(register|token|balance)$/.exec(url.pathname);
    if (ef) {
      if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' }, { ...cors, allow: 'POST' });
      if (!originOk) return json(403, { error: 'origin_not_allowed' }, cors);
      return handleEtherfi(ef[1]!, request, env, cors, url.origin);
    }
    return json(404, { error: 'not_found' }, cors);
  },
};
