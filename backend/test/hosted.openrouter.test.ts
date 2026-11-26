import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { DailyCap } from '../src/index.ts';
import { OPENROUTER_MODEL, OPENROUTER_URL } from '../src/byok.ts';
import { ORIGIN, explainBody, goodInterp, interpretBody, makeEnv, post } from './helpers.ts';

const OR_SERVER_SECRET = `sk-or-v1-${'abcdef0123456789'.repeat(4)}`;
const BYOK_OR_KEY = `sk-or-v1-${'0123456789abcdef'.repeat(4)}`;
const BYOK_OPENAI_KEY = 'sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123-abcd';

const routerText = (text: string) =>
  Response.json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: text } }] });
const routerJson = (obj: unknown) => routerText(JSON.stringify(obj));

const run = (req: Request, env = makeEnv({ OPENAI_API_KEY: undefined, OPENROUTER_API_KEY: OR_SERVER_SECRET })) =>
  worker.fetch(req, env);

afterEach(() => vi.restoreAllMocks());

describe('hosted OpenRouter route (OPENROUTER_API_KEY secret)', () => {
  it('pins OPENROUTER_MODEL to openai/gpt-6-luna', () => {
    expect(OPENROUTER_MODEL).toBe('openai/gpt-6-luna');
  });

  it('GET /health advertises hostedAi: openrouter when OPENROUTER_API_KEY is set, openai when only OPENAI_API_KEY is set, and omits it when neither is set', async () => {
    const rOr = await worker.fetch(new Request('https://w.test/health'), makeEnv({ OPENAI_API_KEY: undefined, OPENROUTER_API_KEY: OR_SERVER_SECRET }));
    expect(await rOr.json()).toEqual({ ok: true, hostedAi: 'openrouter' });

    const rBoth = await worker.fetch(new Request('https://w.test/health'), makeEnv({ OPENROUTER_API_KEY: OR_SERVER_SECRET }));
    expect(await rBoth.json()).toEqual({ ok: true, hostedAi: 'openrouter' });

    const rOpenAi = await worker.fetch(new Request('https://w.test/health'), makeEnv());
    expect(await rOpenAi.json()).toEqual({ ok: true, hostedAi: 'openai' });

    const rNone = await worker.fetch(new Request('https://w.test/health'), makeEnv({ OPENAI_API_KEY: undefined, OPENROUTER_API_KEY: undefined }));
    expect(await rNone.json()).toEqual({ ok: true });
  });

  it('/v1/interpret without BYOK routes to OpenRouter (openai/gpt-6-luna) with server secret and charges openrouter daily cap', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(routerJson(goodInterp));
    const capKinds: string[] = [];
    const env = makeEnv({
      OPENAI_API_KEY: undefined,
      OPENROUTER_API_KEY: OR_SERVER_SECRET,
      DAILY_CAP: {
        idFromName: () => ({}),
        get: () => ({
          fetch: async (_u: string, i: RequestInit) => {
            capKinds.push((JSON.parse(i.body as string) as { kind: string }).kind);
            return Response.json({ allowed: true });
          },
        }),
      } as unknown as DurableObjectNamespace,
    });

    const res = await run(post('/v1/interpret', interpretBody(), { origin: ORIGIN }), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ action: 'RESOLVE', amountCents: 400, amountSpan: '4 euros', categoryId: 'dining' });
    expect(capKinds).toEqual(['openrouter']);
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe(OPENROUTER_URL);
    expect((init as RequestInit).redirect).toBe('manual');
    const h = (init as RequestInit).headers as Record<string, string>;
    expect(h.authorization).toBe(`Bearer ${OR_SERVER_SECRET}`);
    expect(h['x-title']).toBe('Two Cents');
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.model).toBe('openai/gpt-6-luna');
    expect(body.provider).toEqual({ require_parameters: true });
    expect(body.response_format.json_schema.strict).toBe(true);
  });

  it('/v1/explain without BYOK accepts provider: openrouter when OPENROUTER_API_KEY is set and applies the currency guard', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(routerText('That pushes you over your dining cap.'));
    const capKinds: string[] = [];
    const env = makeEnv({
      OPENAI_API_KEY: undefined,
      OPENROUTER_API_KEY: OR_SERVER_SECRET,
      DAILY_CAP: {
        idFromName: () => ({}),
        get: () => ({
          fetch: async (_u: string, i: RequestInit) => {
            capKinds.push((JSON.parse(i.body as string) as { kind: string }).kind);
            return Response.json({ allowed: true });
          },
        }),
      } as unknown as DurableObjectNamespace,
    });

    const res = await run(post('/v1/explain', explainBody({ provider: 'openrouter' }), { origin: ORIGIN }), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      schemaVersion: '1',
      provider: 'openrouter',
      locale: 'en',
      explanationText: 'That pushes you over your dining cap.',
      source: 'provider',
    });
    expect(capKinds).toEqual(['openrouter']);
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe(OPENROUTER_URL);
    expect(((init as RequestInit).headers as Record<string, string>).authorization).toBe(`Bearer ${OR_SERVER_SECRET}`);
    expect(JSON.parse((init as RequestInit).body as string).model).toBe('openai/gpt-6-luna');

    // Currency guard still blocks foreign currency from hosted OpenRouter.
    f.mockResolvedValueOnce(routerText('That costs $18.50, over your cap.'));
    const bad = await run(post('/v1/explain', explainBody({ provider: 'openrouter' })), env);
    expect(bad.status).toBe(502);
  });

  it('rejects provider: claude with 400 and returns 503 for provider: openai when only OPENROUTER_API_KEY is set', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    expect((await run(post('/v1/explain', explainBody({ provider: 'claude' })))).status).toBe(400);
    expect((await run(post('/v1/explain', explainBody({ provider: 'openai' })))).status).toBe(503);
    expect(f).not.toHaveBeenCalled();
  });

  it('enforces DailyCap (429) and RATE_LIMITER (429) on hosted OpenRouter without calling upstream', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    const cappedEnv = makeEnv({ OPENAI_API_KEY: undefined, OPENROUTER_API_KEY: OR_SERVER_SECRET, capAllowed: false });
    expect((await run(post('/v1/interpret', interpretBody()), cappedEnv)).status).toBe(429);
    expect((await run(post('/v1/explain', explainBody({ provider: 'openrouter' })), cappedEnv)).status).toBe(429);

    const limitedEnv = makeEnv({
      OPENAI_API_KEY: undefined,
      OPENROUTER_API_KEY: OR_SERVER_SECRET,
      RATE_LIMITER: { limit: async () => ({ success: false }) },
    });
    expect((await run(post('/v1/interpret', interpretBody()), limitedEnv)).status).toBe(429);
    expect(f).not.toHaveBeenCalled();
  });

  it('never remaps server-key 401/429 to key_rejected/key_quota and never leaks OPENROUTER_API_KEY', async () => {
    const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    for (const status of [401, 403, 429, 402, 500]) {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(`leak ${OR_SERVER_SECRET}`, { status }));
      const res = await run(post('/v1/explain', explainBody({ provider: 'openrouter' })));
      expect(res.status).toBe(502);
      const body = await res.text();
      expect(JSON.parse(body)).toEqual({ error: 'upstream_error' });
      expect(body).not.toContain(OR_SERVER_SECRET);
    }
    expect(JSON.stringify(spies.flatMap((s) => s.mock.calls))).not.toContain(OR_SERVER_SECRET);
  });

  it('BYOK key takes precedence over server OPENROUTER_API_KEY and never touches server key or openrouter daily cap', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(routerJson(goodInterp));
    const capKinds: string[] = [];
    const env = makeEnv({
      OPENAI_API_KEY: undefined,
      OPENROUTER_API_KEY: OR_SERVER_SECRET,
      DAILY_CAP: {
        idFromName: () => ({}),
        get: () => ({
          fetch: async (_u: string, i: RequestInit) => {
            const k = (JSON.parse(i.body as string) as { kind: string }).kind;
            capKinds.push(k);
            return Response.json({ allowed: k === 'byok' });
          },
        }),
      } as unknown as DurableObjectNamespace,
    });

    const res = await run(
      post('/v1/interpret', interpretBody(), { 'x-user-ai-provider': 'openrouter', 'x-user-ai-key': BYOK_OR_KEY }),
      env,
    );
    expect(res.status).toBe(200);
    expect(capKinds).toEqual(['byok']);
    const h = (f.mock.calls[0]![1] as RequestInit).headers as Record<string, string>;
    expect(h.authorization).toBe(`Bearer ${BYOK_OR_KEY}`);
    expect(JSON.stringify(h)).not.toContain(OR_SERVER_SECRET);

    // BYOK OpenAI key also bypasses server OpenRouter key completely.
    f.mockResolvedValueOnce(Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(goodInterp) }] }] }));
    const res2 = await run(
      post('/v1/interpret', interpretBody(), { 'x-user-ai-provider': 'openai', 'x-user-ai-key': BYOK_OPENAI_KEY }),
      env,
    );
    expect(res2.status).toBe(200);
    expect(f.mock.calls[1]![0]).toBe('https://api.openai.com/v1/responses');
  });

  it('DailyCap supports an independent openrouter counter', async () => {
    const store = new Map<string, unknown>();
    const state = { storage: { get: async (k: string) => store.get(k), put: async (k: string, v: unknown) => void store.set(k, v) } };
    const dc = new DailyCap(state as never);
    const hit = async (kind: string, cap: number) =>
      ((await (await dc.fetch(new Request('https://cap/hit', { method: 'POST', body: JSON.stringify({ cap, kind }) }))).json()) as { allowed: boolean }).allowed;
    expect(await hit('openrouter', 2)).toBe(true);
    expect(await hit('openrouter', 2)).toBe(true);
    expect(await hit('openrouter', 2)).toBe(false);
    expect(await hit('openai', 2)).toBe(true);
    expect(await hit('byok', 2)).toBe(true);
  });
});

describe('OpenRouter requests disable hidden reasoning', () => {
  it('interpret and explain both send reasoning effort none', async () => {
    const { buildOpenRouterInterpret, OPENROUTER_REASONING } = await import('../src/shared/providers.mjs');
    const { buildOpenRouterExplain } = await import('../src/byok.ts');
    expect(OPENROUTER_REASONING).toEqual({ effort: 'none' });
    const i = buildOpenRouterInterpret({ transcript: 'coffee 3 euros', locale: 'en', allowedCategoryIds: ['dining'] } as never) as Record<string, unknown>;
    expect(i.reasoning).toEqual({ effort: 'none' });
    expect((buildOpenRouterExplain('en', { a: 1 }) as Record<string, unknown>).reasoning).toEqual({ effort: 'none' });
  });
});
