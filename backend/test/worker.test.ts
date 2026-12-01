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

describe('CORS (every origin may read the API; never credentials)', () => {
  const ACAO = 'access-control-allow-origin';
  const ACAC = 'access-control-allow-credentials';
  const FOREIGN = 'https://some-webview.example';
  // Every request header the web app / package sends to this Worker (pocketcap/src), plus the legacy BYOK header.
  const CLIENT_HEADERS = [
    'content-type', 'authorization', 'x-user-openai-key', 'x-user-ai-provider', 'x-user-ai-key',
    'x-pocketcap-stt-consent', 'x-pocketcap-locale', 'x-two-cents-sub',
  ];
  /** An env whose key lookup throws outside every handler's own try/catch (stands in for any unexpected bug). */
  const brokenEnv = (e: Error) => Object.defineProperty(makeEnv(), 'OPENROUTER_API_KEY', { get() { throw e; } });

  it.each([
    ['Origin: null', { origin: 'null' }],
    ['a foreign https origin', { origin: FOREIGN }],
    ['the configured origin', { origin: ORIGIN }],
    ['no Origin header', {}],
  ] as [string, Record<string, string>][])('preflight with %s -> 204 with the full header set', async (_n, headers) => {
    for (const path of ['/v1/interpret', '/v1/etherfi/handoff/claim', '/v1/billing/checkout', '/v1/fx/rates', '/v1/not-a-route', '/health']) {
      const res = await run(new Request(`https://w.test${path}`, { method: 'OPTIONS', headers }));
      expect(res.status).toBe(204);
      expect(res.headers.get(ACAO)).toBe('*');
      expect(res.headers.get('access-control-allow-methods')).toBe('GET, POST, OPTIONS');
      expect(res.headers.get('access-control-max-age')).toBe('86400');
      expect(res.headers.get(ACAC)).toBeNull();
      expect(res.headers.get('vary')).toBeNull();
      const allowed = res.headers.get('access-control-allow-headers')!.split(',').map((h) => h.trim());
      for (const h of CLIENT_HEADERS) expect(allowed).toContain(h);
    }
  });

  it('preflight is answered before the rate limiter and without the counter', async () => {
    const limit = vi.fn(async () => ({ success: false }));
    const hit = vi.fn(async () => Response.json({ allowed: false }));
    const env = makeEnv({
      RATE_LIMITER: { limit },
      DAILY_CAP: { idFromName: () => ({}), get: () => ({ fetch: hit }) } as unknown as DurableObjectNamespace,
    });
    const res = await run(new Request('https://w.test/v1/interpret', { method: 'OPTIONS', headers: { origin: 'null' } }), env);
    expect(res.status).toBe(204);
    expect(limit).not.toHaveBeenCalled();
    expect(hit).not.toHaveBeenCalled();
    // ...and with no limiter bound at all (a real request would be 503)
    expect((await run(new Request('https://w.test/v1/interpret', { method: 'OPTIONS' }), makeEnv({ RATE_LIMITER: undefined }))).status).toBe(204);
  });

  it('a foreign or null origin is served like any other caller (no origin_not_allowed gate)', async () => {
    for (const origin of [FOREIGN, 'null']) {
      const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(openaiOk(goodInterp));
      const res = await run(post('/v1/interpret', interpretBody(), { origin }));
      expect(res.status).toBe(200);
      expect(res.headers.get(ACAO)).toBe('*'); // never the reflected origin
      expect(res.headers.get(ACAC)).toBeNull();
      expect(f).toHaveBeenCalledTimes(1);
      f.mockRestore();
    }
  });

  it('every kind of response carries access-control-allow-origin: * and never credentials', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(openaiOk(goodInterp));
    const h = { origin: FOREIGN };
    const throwing = brokenEnv(new Error('boom'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const cases: [string, number, Promise<Response>][] = [
      ['200 health', 200, run(new Request('https://w.test/health', { headers: h }))],
      ['200 health without Origin', 200, run(new Request('https://w.test/health'))],
      ['200 interpret', 200, run(post('/v1/interpret', interpretBody(), h))],
      ['400 invalid body', 400, run(post('/v1/interpret', interpretBody({ locale: 'de' }), h))],
      ['405 wrong method', 405, run(new Request('https://w.test/v1/interpret', { headers: h }))],
      ['405 health', 405, run(new Request('https://w.test/health', { method: 'POST', headers: h }))],
      ['413 too large', 413, run(post('/v1/interpret', interpretBody({ pad: 'x'.repeat(20_000) }), h))],
      ['429 rate limited', 429, run(post('/v1/interpret', interpretBody(), h), makeEnv({ RATE_LIMITER: { limit: async () => ({ success: false }) } }))],
      ['429 daily cap', 429, run(post('/v1/explain', explainBody(), h), makeEnv({ capAllowed: false }))],
      ['503 limiter missing', 503, run(post('/v1/interpret', interpretBody(), h), makeEnv({ RATE_LIMITER: undefined }))],
      ['404 unknown /v1 route', 404, run(new Request('https://w.test/v1/x', { headers: h }))],
      ['404 unknown /v1 route (POST)', 404, run(post('/v1/x/y', {}, h))],
      ['500 unexpected failure', 500, run(post('/v1/interpret', interpretBody(), h), throwing)],
    ];
    for (const [name, status, pending] of cases) {
      const res = await pending;
      expect(res.status, name).toBe(status);
      expect(res.headers.get(ACAO), name).toBe('*');
      expect(res.headers.get(ACAC), name).toBeNull();
      expect(res.headers.get('vary'), name).toBeNull();
    }
  });

  it('upstream failures carry it too (502, 504)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('x', { status: 500 }));
    const bad = await run(post('/v1/interpret', interpretBody(), { origin: FOREIGN }));
    expect([bad.status, bad.headers.get(ACAO)]).toEqual([502, '*']);
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new DOMException('t', 'TimeoutError'));
    const slow = await run(post('/v1/interpret', interpretBody(), { origin: FOREIGN }));
    expect([slow.status, slow.headers.get(ACAO)]).toEqual([504, '*']);
  });

  it('an unexpected failure is a generic 500 and logs only the error class', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const res = await run(post('/v1/interpret', interpretBody()), brokenEnv(new TypeError('secret detail coffee 4 euros')));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'internal_error' });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret detail');
    expect(warn.mock.calls).toEqual([[JSON.stringify({ evt: 'unhandled', name: 'TypeError' })]]);
  });

  it('ALLOWED_ORIGINS no longer affects CORS (it is only an ether.fi redirect list)', async () => {
    for (const ALLOWED_ORIGINS of ['', ORIGIN]) {
      const res = await run(new Request('https://w.test/health', { headers: { origin: FOREIGN } }), makeEnv({ ALLOWED_ORIGINS }));
      expect(res.status).toBe(200);
      expect(res.headers.get(ACAO)).toBe('*');
    }
  });

  it('paths outside /v1/* and /health are not API routes: no CORS headers, no preflight', async () => {
    const res = await run(new Request('https://w.test/nope', { headers: { origin: FOREIGN } }));
    expect(res.status).toBe(404);
    expect(res.headers.get(ACAO)).toBeNull();
    const pre = await run(new Request('https://w.test/nope', { method: 'OPTIONS', headers: { origin: FOREIGN } }));
    expect(pre.status).toBe(404);
    expect(pre.headers.get(ACAO)).toBeNull();
    expect(pre.headers.get('access-control-allow-methods')).toBeNull();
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
