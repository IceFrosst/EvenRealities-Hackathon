import {
  OPENAI_URL, UPSTREAM_TIMEOUT_MS, buildExplainRequest, buildInterpretRequest, extractOutputText,
  normalizeInterpretation,
} from './shared/openai.mjs';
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

/**
 * Global daily counter: one Durable Object instance ("global") holds {day, count}.
 * Chosen over KV because KV is eventually consistent and cannot increment atomically;
 * a DO serialises requests, so the cap cannot be overshot under concurrency.
 */
export class DailyCap {
  constructor(private state: DurableObjectState) {}
  async fetch(request: Request): Promise<Response> {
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

function badRequest(e: unknown, cors: Record<string, string>): Response {
  if (e instanceof TooLarge) return json(413, { error: 'payload_too_large' }, cors);
  return json(400, { error: 'invalid_request' }, cors); // never echo input or field details
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    const cors = corsHeaders(origin, env);
    const originOk = origin === null || allowedOrigins(env).includes(origin);

    if (request.method === 'OPTIONS') {
      if (!originOk) return new Response(null, { status: 403, headers: cors });
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': 'content-type',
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
    return json(404, { error: 'not_found' }, cors);
  },
};
