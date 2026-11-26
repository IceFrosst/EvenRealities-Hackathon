import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.ts';
import { ORIGIN, SECRET, explainBody, goodInterp, interpretBody, makeEnv, openaiOk, post } from './helpers.ts';

const KEY = 'sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123-abcd';
const H = { 'x-user-openai-key': KEY };
const run = (req: Request, env = makeEnv()) => worker.fetch(req, env);
afterEach(() => vi.restoreAllMocks());

describe('BYOK x-user-openai-key', () => {
  it.each([
    ['too short', 'sk-short'],
    ['no prefix', 'abcdefghijklmnopqrstuvwxyz0123456789'],
    ['bad chars', 'sk-abcdefghijklmnopqrstuv wxyz'],
    ['too long', `sk-${'a'.repeat(201)}`],
    ['newline-ish', 'sk-abcdefghijklmnopqrstuvwxyz!'],
    ['empty', ''],
  ])('rejects %s with 400, no upstream call, no echo', async (_n, k) => {
    const f = vi.spyOn(globalThis, 'fetch');
    for (const [p, b] of [['/v1/explain', explainBody()], ['/v1/interpret', interpretBody()]] as const) {
      const res = await run(post(p, b, { 'x-user-openai-key': k }));
      expect(res.status).toBe(400);
      const text = await res.text();
      expect(text).toBe('{"error":"invalid_request"}');
    }
    expect(f).not.toHaveBeenCalled();
  });

  it('accepts boundary lengths (20 and 200 chars after sk-)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => openaiOk({ explanationText: 'Over the dining cap.' }));
    for (const n of [20, 200]) {
      const res = await run(post('/v1/explain', explainBody(), { 'x-user-openai-key': `sk-${'a'.repeat(n)}` }));
      expect(res.status).toBe(200);
    }
  });

  it('explain: uses the user key as the sole bearer, only toward OPENAI_URL, skips the daily cap', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(openaiOk({ explanationText: 'Over the dining cap.' }));
    const capFetch = vi.fn(async (_u: string, init?: RequestInit) => Response.json({ allowed: JSON.parse(String(init?.body)).kind === 'byok' }));
    const env = makeEnv({
      DAILY_CAP: { idFromName: () => ({}), get: () => ({ fetch: capFetch }) } as unknown as DurableObjectNamespace,
    });
    const res = await run(post('/v1/explain', explainBody(), { ...H, origin: ORIGIN }), env);
    expect(res.status).toBe(200);
    expect(capFetch.mock.calls.map((c) => JSON.parse(String(c[1]?.body)).kind)).not.toContain('openai');
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('https://api.openai.com/v1/responses');
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers.authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.stringify(headers)).not.toContain(SECRET);
    expect(JSON.stringify(init)).not.toContain('x-user-openai-key');
    expect(await res.text()).not.toContain(KEY);
    expect([...res.headers.values()].join('|')).not.toContain(KEY);
  });

  it('works without a server key and without the cap namespace when the BYOK limiter is bound (503 for the keyless path; fails closed with neither)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(openaiOk({ explanationText: 'Over the dining cap.' }));
    const env = makeEnv({ OPENAI_API_KEY: undefined, DAILY_CAP: undefined, BYOK_RATE_LIMITER: { limit: async () => ({ success: true }) } });
    expect((await run(post('/v1/explain', explainBody(), H), env)).status).toBe(200);
    expect((await run(post('/v1/explain', explainBody(), H), makeEnv({ DAILY_CAP: undefined }))).status).toBe(503);
    expect((await run(post('/v1/explain', explainBody()), env)).status).toBe(503);
  });

  it('interpret: user key is used and skips the cap', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(openaiOk(goodInterp));
    const res = await run(post('/v1/interpret', interpretBody(), H), makeEnv({ capAllowed: false }));
    expect(res.status).toBe(200);
    expect(((f.mock.calls[0]![1] as RequestInit).headers as Record<string, string>).authorization).toBe(`Bearer ${KEY}`);
  });

  it('without the header: server key and daily cap still apply', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(openaiOk({ explanationText: 'Over the dining cap.' }));
    expect((await run(post('/v1/explain', explainBody()), makeEnv({ capAllowed: false }))).status).toBe(429);
    expect(f).not.toHaveBeenCalled();
    await run(post('/v1/explain', explainBody()));
    expect(((f.mock.calls[0]![1] as RequestInit).headers as Record<string, string>).authorization).toBe(`Bearer ${SECRET}`);
  });

  it('keeps the per-IP rate limiter with a user key', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    const env = makeEnv({ RATE_LIMITER: { limit: async () => ({ success: false }) } });
    expect((await run(post('/v1/explain', explainBody(), H), env)).status).toBe(429);
    expect(f).not.toHaveBeenCalled();
  });

  it('still enforces body validation, provider allowlist and the currency guard', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(openaiOk({ explanationText: 'You will lose $50 today.' }));
    expect((await run(post('/v1/explain', explainBody({ extra: 1 }), H))).status).toBe(400);
    expect((await run(post('/v1/explain', explainBody({ provider: 'claude' }), H))).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
    expect((await run(post('/v1/explain', explainBody(), H))).status).toBe(502);
  });

  it('maps upstream 401/403 to key_rejected and 429/402 to key_quota; others stay 502', async () => {
    const cases: [number, number, string][] = [[401, 401, 'key_rejected'], [429, 429, 'key_quota'], [500, 502, 'upstream_error'], [403, 401, 'key_rejected'], [402, 429, 'key_quota']];
    for (const [up, status, error] of cases) {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(`{"error":{"message":"bad ${KEY}"}}`, { status: up }));
      const res = await run(post('/v1/explain', explainBody(), H));
      expect(res.status).toBe(status);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({ error });
      expect(text).not.toContain(KEY);
      vi.restoreAllMocks();
    }
  });

  it('upstream 401/429 with the SERVER key is not remapped', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 401 }));
    const res = await run(post('/v1/explain', explainBody()));
    expect(res.status).toBe(502);
  });

  it('never logs the key', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 401 }));
    const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    await run(post('/v1/explain', explainBody(), H));
    await run(post('/v1/explain', explainBody(), { 'x-user-openai-key': 'sk-bad key' }));
    const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    expect(logged).not.toContain(KEY);
    expect(logged).not.toContain('sk-bad');
  });

  it('CORS preflight allows x-user-openai-key', async () => {
    const res = await run(new Request('https://w.test/v1/explain', {
      method: 'OPTIONS', headers: { origin: ORIGIN, 'access-control-request-method': 'POST' },
    }));
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-headers')).toContain('x-user-openai-key');
  });
});
