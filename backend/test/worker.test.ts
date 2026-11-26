import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.ts';
import { ORIGIN, SECRET, explainBody, goodInterp, interpretBody, makeEnv, openaiOk, post } from './helpers.ts';

const run = (req: Request, env = makeEnv()) => worker.fetch(req, env);
afterEach(() => vi.restoreAllMocks());

describe('validation', () => {
  it('accepts a valid interpret request and strips nulls', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(openaiOk(goodInterp));
    const res = await run(post('/v1/interpret', interpretBody()));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ action: 'RESOLVE', amountCents: 400, amountSpan: '4 euros', categoryId: 'dining' });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('https://api.openai.com/v1/responses');
    const sent = JSON.parse((init as RequestInit).body as string);
    expect(sent).toMatchObject({ model: 'gpt-6-luna', reasoning: { effort: 'none' }, store: false });
    expect(sent.max_output_tokens).toBeLessThanOrEqual(300);
    expect(sent.text.format).toMatchObject({ type: 'json_schema', strict: true });
    expect(((init as RequestInit).headers as Record<string, string>).authorization).toBe(`Bearer ${SECRET}`);
  });

  it.each([
    ['extra top-level key', interpretBody({ budget: 5 })],
    ['bad locale', interpretBody({ locale: 'de' })],
    ['long transcript', interpretBody({ transcript: 'a'.repeat(301) })],
    ['empty transcript', interpretBody({ transcript: '' })],
    ['too many corrections', interpretBody({
      userCategoryCorrections: Array.from({ length: 51 }, () => ({ phraseNormalized: 'x', categoryId: 'dining', updatedAtIso: '2026-01-01T00:00:00Z' })),
    })],
    ['extra correction key', interpretBody({ userCategoryCorrections: [{ phraseNormalized: 'x', categoryId: 'dining', updatedAtIso: '2026-01-01T00:00:00Z', extra: 1 }] })],
    ['correction category not allowed', interpretBody({ userCategoryCorrections: [{ phraseNormalized: 'x', categoryId: 'pets', updatedAtIso: '2026-01-01T00:00:00Z' }] })],
    ['bad date', interpretBody({ userCategoryCorrections: [{ phraseNormalized: 'x', categoryId: 'dining', updatedAtIso: 'yesterday' }] })],
  ])('interpret rejects %s with 400 and no echo', async (_n, body) => {
    const f = vi.spyOn(globalThis, 'fetch');
    const res = await run(post('/v1/interpret', body));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid_request' });
    expect(f).not.toHaveBeenCalled();
  });

  it('rejects non-JSON and arrays with 400', async () => {
    expect((await run(post('/v1/interpret', 'nope'))).status).toBe(400);
    expect((await run(post('/v1/interpret', '[]'))).status).toBe(400);
  });

  it('rejects oversize body with 413', async () => {
    const res = await run(post('/v1/interpret', interpretBody({ pad: 'x'.repeat(20_000) })));
    expect(res.status).toBe(413);
  });

  it('explain: valid request returns ExplainResponse shape', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(openaiOk({ explanationText: 'Over the dining cap.' }));
    const res = await run(post('/v1/explain', explainBody()));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      schemaVersion: '1', provider: 'openai', locale: 'en', explanationText: 'Over the dining cap.', source: 'provider',
    });
  });

  it.each([
    ['extra key', explainBody({ extra: 1 })],
    ['extra facts key', explainBody({ facts: { ...explainBody().facts, merchant: 'x' } })],
    ['bad locale', explainBody({ locale: 'xx' })],
    ['inconsistent reason', explainBody({ facts: { ...explainBody().facts, verdict: 'YES' } })],
    ['bad schemaVersion', explainBody({ schemaVersion: '2' })],
  ])('explain rejects %s', async (_n, body) => {
    expect((await run(post('/v1/explain', body))).status).toBe(400);
  });
});

describe('model output checks', () => {
  it('502 when span is not a verbatim substring', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(openaiOk({ ...goodInterp, amountSpan: '9 euros' }));
    expect((await run(post('/v1/interpret', interpretBody()))).status).toBe(502);
  });
  it('502 when category is not allowed', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(openaiOk({ ...goodInterp, categoryId: 'pets' }));
    expect((await run(post('/v1/interpret', interpretBody()))).status).toBe(502);
  });
});

describe('CORS', () => {
  it('echoes only configured origin, never credentials', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(openaiOk(goodInterp));
    const res = await run(post('/v1/interpret', interpretBody(), { origin: ORIGIN }));
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(res.headers.get('access-control-allow-credentials')).toBeNull();
  });
  it('rejects disallowed origin with 403 and no ACAO', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    const res = await run(post('/v1/interpret', interpretBody(), { origin: 'https://evil.example' }));
    expect(res.status).toBe(403);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
  it('preflight allowed / denied', async () => {
    const ok = await run(new Request('https://w.test/v1/interpret', { method: 'OPTIONS', headers: { origin: ORIGIN } }));
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(ok.headers.get('access-control-allow-credentials')).toBeNull();
    const bad = await run(new Request('https://w.test/v1/interpret', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }));
    expect(bad.status).toBe(403);
  });
  it('no origins configured -> no ACAO for anyone', async () => {
    const res = await run(new Request('https://w.test/health', { headers: { origin: ORIGIN } }), makeEnv({ ALLOWED_ORIGINS: '' }));
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('rate limit and daily cap fail closed', () => {
  it('429 when rate limited', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    const env = makeEnv({ RATE_LIMITER: { limit: async () => ({ success: false }) } });
    expect((await run(post('/v1/interpret', interpretBody()), env)).status).toBe(429);
    expect(f).not.toHaveBeenCalled();
  });
  it('503 when rate limiter missing or throws', async () => {
    expect((await run(post('/v1/interpret', interpretBody()), makeEnv({ RATE_LIMITER: undefined }))).status).toBe(503);
    const throwing = makeEnv({ RATE_LIMITER: { limit: async () => { throw new Error('x'); } } });
    expect((await run(post('/v1/interpret', interpretBody()), throwing)).status).toBe(503);
  });
  it('429 when daily cap reached', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    expect((await run(post('/v1/explain', explainBody()), makeEnv({ capAllowed: false }))).status).toBe(429);
    expect(f).not.toHaveBeenCalled();
  });
  it('503 when counter missing, throwing or cap misconfigured', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    expect((await run(post('/v1/interpret', interpretBody()), makeEnv({ DAILY_CAP: undefined }))).status).toBe(503);
    const throwing = makeEnv({
      DAILY_CAP: { idFromName: () => ({}), get: () => ({ fetch: async () => { throw new Error('x'); } }) } as unknown as DurableObjectNamespace,
    });
    expect((await run(post('/v1/interpret', interpretBody()), throwing)).status).toBe(503);
    expect((await run(post('/v1/interpret', interpretBody()), makeEnv({ DAILY_REQUEST_CAP: 'abc' }))).status).toBe(503);
    expect(f).not.toHaveBeenCalled();
  });
  it('503 when API key secret missing', async () => {
    expect((await run(post('/v1/interpret', interpretBody()), makeEnv({ OPENAI_API_KEY: undefined }))).status).toBe(503);
  });
});

describe('upstream failures', () => {
  it('timeout -> 504', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
    expect((await run(post('/v1/interpret', interpretBody()))).status).toBe(504);
  });
  it('passes an abort signal for the ~2s timeout and never retries', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new DOMException('x', 'TimeoutError'));
    await run(post('/v1/interpret', interpretBody()));
    expect(f).toHaveBeenCalledTimes(1);
    expect((f.mock.calls[0]![1] as RequestInit).signal).toBeInstanceOf(AbortSignal);
  });
  it('upstream 500 -> 502 with no body echo and no secret/transcript leakage; nothing logged with them', async () => {
    const logs: string[] = [];
    for (const m of ['log', 'warn', 'error', 'info'] as const) vi.spyOn(console, m).mockImplementation((...a) => { logs.push(a.join(' ')); });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('UPSTREAM-LEAK sk-live coffee 4 euros', { status: 500 }));
    const res = await run(post('/v1/interpret', interpretBody()));
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(text).toBe(JSON.stringify({ error: 'upstream_error' }));
    for (const l of logs) {
      expect(l).not.toContain('coffee');
      expect(l).not.toContain(SECRET);
      expect(l).not.toContain('UPSTREAM-LEAK');
    }
  });
  it('network error and malformed output -> 502', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('net'));
    expect((await run(post('/v1/interpret', interpretBody()))).status).toBe(502);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ output: [] }));
    expect((await run(post('/v1/interpret', interpretBody()))).status).toBe(502);
  });
});

describe('review fixes', () => {
  const chunked = (parts: string[], headers: Record<string, string> = {}) => {
    let cancelled = false;
    const enc = new TextEncoder();
    let i = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) { if (i < parts.length) c.enqueue(enc.encode(parts[i++])); else c.close(); },
      cancel() { cancelled = true; },
    });
    const req = new Request('https://w.test/v1/interpret', {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body, duplex: 'half',
    } as RequestInit);
    return { req, wasCancelled: () => cancelled };
  };
  it('chunked oversize body (no content-length) -> 413 and the stream is cancelled early', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    const { req, wasCancelled } = chunked(Array.from({ length: 50 }, () => 'x'.repeat(1000)));
    expect((await run(req)).status).toBe(413);
    expect(wasCancelled()).toBe(true);
    expect(f).not.toHaveBeenCalled();
  });
  it('invalid content-length -> 400', async () => {
    expect((await run(post('/v1/interpret', interpretBody(), { 'content-length': 'abc' }))).status).toBe(400);
    expect((await run(post('/v1/interpret', interpretBody(), { 'content-length': '-5' }))).status).toBe(400);
  });
  it('oversized upstream OpenAI response -> 502', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('x'.repeat(300 * 1024), { status: 200 }));
    expect((await run(post('/v1/interpret', interpretBody()))).status).toBe(502);
  });
  it('OpenAI call uses redirect: manual', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(openaiOk(goodInterp));
    await run(post('/v1/interpret', interpretBody()));
    expect((f.mock.calls[0]![1] as RequestInit).redirect).toBe('manual');
  });
  it.each(['claude', 'openrouter'])('explain rejects provider %s with 400', async (provider) => {
    const f = vi.spyOn(globalThis, 'fetch');
    const res = await run(post('/v1/explain', explainBody({ provider })));
    expect(res.status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
  it('missing API key does not consume the daily counter', async () => {
    const hit = vi.fn(async () => Response.json({ allowed: true }));
    const env = makeEnv({ OPENAI_API_KEY: undefined, DAILY_CAP: { idFromName: () => ({}), get: () => ({ fetch: hit }) } as unknown as DurableObjectNamespace });
    expect((await run(post('/v1/interpret', interpretBody()), env)).status).toBe(503);
    expect((await run(post('/v1/explain', explainBody()), env)).status).toBe(503);
    expect(hit).not.toHaveBeenCalled();
  });
  it('OpenAI calls hit the openai counter', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(openaiOk(goodInterp));
    const bodies: string[] = [];
    const env = makeEnv({ DAILY_CAP: { idFromName: () => ({}), get: () => ({ fetch: async (_u: string, i: RequestInit) => { bodies.push(i.body as string); return Response.json({ allowed: true }); } }) } as unknown as DurableObjectNamespace });
    await run(post('/v1/interpret', interpretBody()), env);
    expect(JSON.parse(bodies[0]!)).toMatchObject({ kind: 'openai' });
  });
});

describe('routing', () => {
  it('health, 404, 405', async () => {
    expect((await run(new Request('https://w.test/health'))).status).toBe(200);
    expect((await run(new Request('https://w.test/nope'))).status).toBe(404);
    expect((await run(new Request('https://w.test/v1/interpret'))).status).toBe(405);
  });
});
