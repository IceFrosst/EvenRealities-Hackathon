import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.ts';
import { INTERPRET_SCHEMA, buildInterpretRequest } from '../src/shared/openai.mjs';
import {
  ANTHROPIC_MODEL, ANTHROPIC_URL, ANTHROPIC_VERSION, KEY_RE, OPENROUTER_MODEL, OPENROUTER_URL, readUserAi,
} from '../src/byok.ts';
import { ORIGIN, SECRET, explainBody, goodInterp, interpretBody, makeEnv, openaiOk, post } from './helpers.ts';

const KEYS = {
  openai: 'sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123-abcd',
  anthropic: 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123-abcd',
  openrouter: `sk-or-v1-${'0123456789abcdef'.repeat(4)}`,
} as const;
const BODY = { openai: 'openai', anthropic: 'claude', openrouter: 'openrouter' } as const;
type P = keyof typeof KEYS;
const hdr = (p: P, extra: Record<string, string> = {}) => ({ 'x-user-ai-provider': p, 'x-user-ai-key': KEYS[p], ...extra });
const run = (req: Request, env = makeEnv()) => worker.fetch(req, env);
const explain = (p: P, headers = hdr(p), over: Record<string, unknown> = {}) =>
  run(post('/v1/explain', explainBody({ provider: BODY[p], ...over }), headers));
const GOOD = 'Over the dining cap, so not today.';
const anthropicOk = (text = GOOD) => Response.json({ type: 'message', content: [{ type: 'text', text }], stop_reason: 'end_turn' });
const routerOk = (text = GOOD) => Response.json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: text } }] });
const ok = (p: P, text = GOOD) => (p === 'openai' ? openaiOk({ explanationText: text }) : p === 'anthropic' ? anthropicOk(text) : routerOk(text));
afterEach(() => vi.restoreAllMocks());

describe('key formats (strict, prefix tied to provider)', () => {
  it.each(['openai', 'anthropic', 'openrouter'] as P[])('%s: accepts its own key via the new headers', (p) => {
    expect(readUserAi(new Headers(hdr(p)))).toEqual({ provider: p, key: KEYS[p] });
  });

  it('legacy x-user-openai-key is an alias for provider openai', () => {
    expect(readUserAi(new Headers({ 'x-user-openai-key': KEYS.openai }))).toEqual({ provider: 'openai', key: KEYS.openai });
    expect(readUserAi(new Headers())).toBeNull();
  });

  it.each([
    ['anthropic key declared openai', 'openai', KEYS.anthropic],
    ['openrouter key declared openai', 'openai', KEYS.openrouter],
    ['openai key declared anthropic', 'anthropic', KEYS.openai],
    ['openrouter key declared anthropic', 'anthropic', KEYS.openrouter],
    ['openai key declared openrouter', 'openrouter', KEYS.openai],
    ['anthropic key declared openrouter', 'openrouter', KEYS.anthropic],
    ['openrouter uppercase hex', 'openrouter', `sk-or-v1-${'ABCDEF0123456789'.repeat(4)}`],
    ['openrouter 63 hex', 'openrouter', `sk-or-v1-${'a'.repeat(63)}`],
    ['openrouter 65 hex', 'openrouter', `sk-or-v1-${'a'.repeat(65)}`],
    ['anthropic too short', 'anthropic', 'sk-ant-abc'],
    ['anthropic bad char', 'anthropic', 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUV!'],
    ['unknown provider', 'gemini', KEYS.openai],
    ['empty provider', '', KEYS.openai],
  ])('rejects mismatch/malformed: %s', async (_n, provider, key) => {
    const f = vi.spyOn(globalThis, 'fetch');
    const h = { 'x-user-ai-provider': provider, 'x-user-ai-key': key };
    expect(readUserAi(new Headers(h))).toBe(false);
    const res = await run(post('/v1/explain', explainBody(), h));
    expect(res.status).toBe(400);
    expect(await res.text()).toBe('{"error":"invalid_request"}');
    expect(f).not.toHaveBeenCalled();
  });

  it('rejects a provider without a key, a key without a provider, and alias mixed with the new headers', () => {
    expect(readUserAi(new Headers({ 'x-user-ai-provider': 'openai' }))).toBe(false);
    expect(readUserAi(new Headers({ 'x-user-ai-key': KEYS.openai }))).toBe(false);
    expect(readUserAi(new Headers({ ...hdr('openai'), 'x-user-openai-key': KEYS.openai }))).toBe(false);
  });

  it('the regexes are anchored and disjoint', () => {
    for (const p of Object.keys(KEYS) as P[]) {
      for (const q of Object.keys(KEYS) as P[]) expect(KEY_RE[p].test(KEYS[q])).toBe(p === q);
      expect(KEY_RE[p].test(`${KEYS[p]}\n`)).toBe(false);
      expect(KEY_RE[p].test(` ${KEYS[p]}`)).toBe(false);
    }
  });

  it('body provider must match the declared provider', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    expect((await explain('anthropic', hdr('anthropic'), { provider: 'openai' })).status).toBe(400);
    expect((await explain('openrouter', hdr('openrouter'), { provider: 'claude' })).status).toBe(400);
    expect((await explain('openai', hdr('openai'), { provider: 'openrouter' })).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('Anthropic', () => {
  it('pinned URL, headers, request shape (plain text, no tools), no server key or cap used', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(anthropicOk());
    const capFetch = vi.fn(async (_u: string, init?: RequestInit) => Response.json({ allowed: JSON.parse(String(init?.body)).kind === 'byok' }));
    const env = makeEnv({
      OPENAI_API_KEY: undefined,
      DAILY_CAP: { idFromName: () => ({}), get: () => ({ fetch: capFetch }) } as unknown as DurableObjectNamespace,
    });
    const res = await run(post('/v1/explain', explainBody({ provider: 'claude' }), { ...hdr('anthropic'), origin: ORIGIN }), env);
    expect(res.status).toBe(200);
    expect(capFetch.mock.calls.map((c) => JSON.parse(String(c[1]?.body)).kind)).not.toContain('openai');
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(url).toBe(ANTHROPIC_URL);
    const h = (init as RequestInit).headers as Record<string, string>;
    expect(h['x-api-key']).toBe(KEYS.anthropic);
    expect(h['anthropic-version']).toBe(ANTHROPIC_VERSION);
    expect(h['content-type']).toBe('application/json');
    expect(h.authorization).toBeUndefined();
    expect((init as RequestInit).redirect).toBe('manual');
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.model).toBe(ANTHROPIC_MODEL);
    expect(body.max_tokens).toBe(200);
    expect(body.tools).toBeUndefined();
    expect(body.thinking).toEqual({ type: 'disabled' });
    expect(body.temperature).toBeUndefined();
    expect(typeof body.system).toBe('string');
    expect(body.system).toContain('plain text');
    expect(body.system).not.toContain('JSON object required by the schema');
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0].role).toBe('user');
    expect(body.messages[0].content).toContain('<<<FACTS_START>>>');
    expect(body.messages[0].content).toContain('"amountCents":1850');
    expect(JSON.stringify(init)).not.toContain(SECRET);
    const out = await res.json();
    expect(out).toMatchObject({ provider: 'claude', explanationText: GOOD, source: 'provider', locale: 'en' });
  });

  it('joins text blocks and ignores non-text blocks', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
      content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: 'Over the ' }, { type: 'text', text: 'dining cap.' }],
      stop_reason: 'end_turn',
    }));
    expect(((await (await explain('anthropic')).json()) as { explanationText: string }).explanationText).toBe('Over the dining cap.');
  });

  it.each([
    ['truncated', Response.json({ content: [{ type: 'text', text: 'Over the' }], stop_reason: 'max_tokens' })],
    ['no text block', Response.json({ content: [], stop_reason: 'end_turn' })],
    ['not json', new Response('<html>', { status: 200 })],
  ])('502 on unusable 200: %s', async (_n, r) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(r);
    expect((await explain('anthropic')).status).toBe(502);
  });
});

describe('OpenRouter', () => {
  it('pinned URL, headers, request shape (plain text, no tools)', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(routerOk());
    const res = await run(post('/v1/explain', explainBody({ provider: 'openrouter' }), hdr('openrouter')), makeEnv({ OPENAI_API_KEY: undefined }));
    expect(res.status).toBe(200);
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(url).toBe(OPENROUTER_URL);
    const h = (init as RequestInit).headers as Record<string, string>;
    expect(h.authorization).toBe(`Bearer ${KEYS.openrouter}`);
    expect(h['x-title']).toBe('Two Cents');
    expect(h['http-referer']).toMatch(/^https:\/\//);
    expect(h['x-api-key']).toBeUndefined();
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.model).toBe(OPENROUTER_MODEL);
    expect(body.max_tokens).toBe(200);
    expect(body.stream).toBe(false);
    expect(body.tools).toBeUndefined();
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual(['system', 'user']);
    expect(body.messages[0].content).toContain('plain text');
    expect(body.messages[1].content).toContain('<<<FACTS_START>>>');
    expect(await res.json()).toMatchObject({ provider: 'openrouter', explanationText: GOOD });
  });

  it.each([
    ['truncated', Response.json({ choices: [{ finish_reason: 'length', message: { content: 'Over the' } }] })],
    ['null content', Response.json({ choices: [{ finish_reason: 'stop', message: { content: null } }] })],
    ['error body with 200', Response.json({ error: { code: 429, message: 'x' } })],
  ])('502 on unusable 200: %s', async (_n, r) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(r);
    expect((await explain('openrouter')).status).toBe(502);
  });
});

describe.each(['openai', 'anthropic', 'openrouter'] as P[])('%s: errors, guard, secrecy', (p) => {
  it.each([
    [401, 401, 'key_rejected'], [403, 401, 'key_rejected'], [429, 429, 'key_quota'], [402, 429, 'key_quota'],
    [400, 502, 'upstream_error'], [500, 502, 'upstream_error'], [529, 502, 'upstream_error'],
  ])('upstream %i -> %i %s, key not echoed', async (up, status, error) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(`{"error":{"message":"bad ${KEYS[p]}"}}`, { status: up }));
    const res = await explain(p);
    expect(res.status).toBe(status);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error });
    expect(text).not.toContain(KEYS[p]);
    expect([...res.headers.values()].join('|')).not.toContain(KEYS[p]);
  });

  it('applies the output guard: foreign currency, empty and over-long text are 502', async () => {
    for (const bad of ['You will lose $50 today.', 'It costs 50 USD.', '   ', 'a'.repeat(601)]) {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok(p, bad));
      expect((await explain(p)).status).toBe(502);
      vi.restoreAllMocks();
    }
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok(p, 'It is €18.50, over the dining cap.'));
    expect((await explain(p)).status).toBe(200);
  });

  it('network failure is 502 and the key is never logged', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error(`boom ${KEYS[p]}`));
    const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const res = await explain(p);
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain(KEYS[p]);
    expect(JSON.stringify(spies.flatMap((s) => s.mock.calls))).not.toContain(KEYS[p]);
  });

  it('nothing user-controlled reaches the URL', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok(p));
    await run(post('/v1/explain?u=https://evil.example', explainBody({ provider: BODY[p] }), {
      ...hdr(p), 'x-forwarded-host': 'evil.example', host: 'evil.example',
    }));
    const hosts = f.mock.calls.map((c) => new URL(String(c[0])).host);
    expect(hosts).toEqual([{ openai: 'api.openai.com', anthropic: 'api.anthropic.com', openrouter: 'openrouter.ai' }[p]]);
  });
});

const anthropicInterp = (obj: unknown, stop = 'end_turn') =>
  Response.json({ type: 'message', content: [{ type: 'text', text: JSON.stringify(obj) }], stop_reason: stop });
const routerInterp = (obj: unknown, finish = 'stop') =>
  Response.json({ choices: [{ finish_reason: finish, message: { role: 'assistant', content: JSON.stringify(obj) } }] });
const interpOk = (p: P, obj: unknown = goodInterp) => (p === 'openai' ? openaiOk(obj) : p === 'anthropic' ? anthropicInterp(obj) : routerInterp(obj));
const interpret = (p: P, body: unknown = interpretBody(), headers = hdr(p)) => run(post('/v1/interpret', body, headers));
const UPSTREAM_URL = { openai: 'https://api.openai.com/v1/responses', anthropic: ANTHROPIC_URL, openrouter: OPENROUTER_URL } as const;

describe.each(['openai', 'anthropic', 'openrouter'] as P[])('/v1/interpret with a %s key', (p) => {
  it('calls the pinned URL once with the key only in the provider auth header, then normalises (nulls omitted)', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(interpOk(p));
    const res = await interpret(p);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ action: 'RESOLVE', amountCents: 400, amountSpan: '4 euros', categoryId: 'dining' });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0]!;
    expect(String(url)).toBe(UPSTREAM_URL[p]);
    const h = init!.headers as Record<string, string>;
    expect(init!.redirect).toBe('manual');
    if (p === 'anthropic') { expect(h['x-api-key']).toBe(KEYS.anthropic); expect(h['anthropic-version']).toBe(ANTHROPIC_VERSION); }
    else expect(h.authorization).toBe(`Bearer ${KEYS[p]}`);
    expect(JSON.stringify(init!.body)).not.toContain(KEYS[p].slice(8)); // key is never in the body
    expect(JSON.stringify(h)).not.toContain(SECRET);
  });

  it('sends the same prompt and strict schema, with only transcript, locale, categories and taught phrases', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(interpOk(p));
    await interpret(p);
    const sent = JSON.parse(String(f.mock.calls[0]![1]!.body));
    const wanted = buildInterpretRequest({ locale: 'en', transcript: 'coffee 4 euros', allowedCategoryIds: ['dining', 'groceries'], userCategoryCorrections: [] });
    const sys = wanted.input[0].content as string;
    const user = wanted.input[1].content as string;
    if (p === 'openai') {
      expect(sent.text.format).toMatchObject({ type: 'json_schema', strict: true, schema: INTERPRET_SCHEMA });
    } else if (p === 'anthropic') {
      expect(sent.model).toBe(ANTHROPIC_MODEL);
      expect(sent.system).toBe(sys);
      expect(sent.messages).toEqual([{ role: 'user', content: user }]);
      expect(sent.thinking).toEqual({ type: 'disabled' });
      expect(sent.output_config).toEqual({ format: { type: 'json_schema', schema: INTERPRET_SCHEMA } });
      expect(sent.tools).toBeUndefined();
      expect(sent.max_tokens).toBe(200);
    } else {
      expect(sent.model).toBe(OPENROUTER_MODEL);
      expect(sent.messages).toEqual([{ role: 'system', content: sys }, { role: 'user', content: user }]);
      expect(sent.response_format).toEqual({ type: 'json_schema', json_schema: { name: 'interpretation', strict: true, schema: INTERPRET_SCHEMA } });
      expect(sent.provider).toEqual({ require_parameters: true });
      expect(sent.stream).toBe(false);
      expect(sent.max_tokens).toBe(200);
    }
    // nothing but the interpret inputs: no snapshot/verdict fields anywhere in the request
    expect(JSON.stringify(sent)).not.toMatch(/safeBefore|safeAfter|snapshot/i);
    expect(JSON.stringify(sent)).toContain('coffee 4 euros');
  });

  it.each([
    ['not JSON', (): Response => (p === 'openai' ? Response.json({ output_text: 'nope' }) : p === 'anthropic'
      ? Response.json({ content: [{ type: 'text', text: 'nope' }], stop_reason: 'end_turn' })
      : Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'nope' } }] }))],
    ['span not in the transcript', () => interpOk(p, { ...goodInterp, amountSpan: '99 euros' })],
    ['category not allowed', () => interpOk(p, { ...goodInterp, categoryId: 'pets' })],
    ['bad action', () => interpOk(p, { ...goodInterp, action: 'BUY' })],
    ['not an object', () => interpOk(p, [1])],
  ])('unparseable/invalid output (%s) -> 502 invalid_output', async (_n, mk) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(mk());
    const res = await interpret(p);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'invalid_output' });
  });

  it('error mapping: 401/403 key_rejected, 429/402 key_quota, anything else 502 upstream_error', async () => {
    for (const [st, status, error] of [[401, 401, 'key_rejected'], [403, 401, 'key_rejected'], [429, 429, 'key_quota'], [402, 429, 'key_quota'], [500, 502, 'upstream_error'], [400, 502, 'upstream_error']] as const) {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"error":"x"}', { status: st }));
      const res = await interpret(p);
      expect([res.status, (await res.json() as { error: string }).error]).toEqual([status, error]);
      vi.restoreAllMocks();
    }
  });

  it('timeout -> 504 upstream_timeout; network error -> 502', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(Object.assign(new Error('t'), { name: 'TimeoutError' }));
    expect((await interpret(p)).status).toBe(504);
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('net'));
    expect((await interpret(p)).status).toBe(502);
  });

  it('uses the 2 s upstream timeout signal and skips the daily cap and the server key', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(interpOk(p));
    const res = await run(post('/v1/interpret', interpretBody(), hdr(p)), makeEnv({ capAllowed: false, OPENAI_API_KEY: undefined }));
    expect(res.status).toBe(200);
    expect(f.mock.calls[0]![1]!.signal).toBeInstanceOf(AbortSignal);
  });

  it('per-IP rate limiter still runs; mismatched key is a 400 with no upstream call', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    const limited = makeEnv({ RATE_LIMITER: { limit: async () => ({ success: false }) } });
    expect((await run(post('/v1/interpret', interpretBody(), hdr(p)), limited)).status).toBe(429);
    const other: P = p === 'openai' ? 'anthropic' : 'openai';
    const res = await interpret(p, interpretBody(), { 'x-user-ai-provider': p, 'x-user-ai-key': KEYS[other] });
    expect(res.status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });

  it('a key for the provider never causes a call to another host', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(interpOk(p));
    await interpret(p);
    expect(f.mock.calls.map((c) => String(c[0]))).toEqual([UPSTREAM_URL[p]]);
  });
});

it('provider_unsupported no longer exists for /v1/interpret', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(interpOk('anthropic'));
  const res = await interpret('anthropic');
  expect(await res.text()).not.toContain('provider_unsupported');
});

describe('BYOK resource bound (separate limiter/counter)', () => {
  const kinds = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.map((c) => JSON.parse(String(c[1]?.body)).kind);
  const capEnv = (allowed: boolean, extra: Record<string, unknown> = {}) => {
    const capFetch = vi.fn(async (_u: string, _i?: RequestInit) => Response.json({ allowed }));
    const env = makeEnv({
      DAILY_CAP: { idFromName: () => ({}), get: () => ({ fetch: capFetch }) } as unknown as DurableObjectNamespace,
      ...extra,
    });
    return { capFetch, env };
  };

  it.each(['openai', 'anthropic', 'openrouter'] as P[])('%s: counts toward the byok counter on explain and interpret; 429 when spent, no upstream call', async (p) => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(p === 'openai' ? openaiOk(goodInterp) : interpOk(p, goodInterp));
    const a = capEnv(true);
    expect((await run(post('/v1/interpret', interpretBody(), hdr(p)), a.env)).status).toBe(200);
    expect(kinds(a.capFetch)).toEqual(['byok']);
    const b = capEnv(false);
    f.mockClear();
    const r1 = await run(post('/v1/interpret', interpretBody(), hdr(p)), b.env);
    expect(r1.status).toBe(429);
    expect(await r1.json()).toEqual({ error: 'daily_cap_reached' });
    const r2 = await run(post('/v1/explain', explainBody({ provider: BODY[p] }), hdr(p)), b.env);
    expect(r2.status).toBe(429);
    expect(f).not.toHaveBeenCalled();
  });

  it('uses the separate per-IP BYOK limiter instead of the counter when bound', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(openaiOk(goodInterp));
    const limit = vi.fn(async () => ({ success: true }));
    const a = capEnv(false, { BYOK_RATE_LIMITER: { limit } });
    const req = () => post('/v1/interpret', interpretBody(), { ...hdr('openai'), 'cf-connecting-ip': '1.2.3.4' });
    expect((await run(req(), a.env)).status).toBe(200);
    expect(limit).toHaveBeenCalledWith({ key: '1.2.3.4' });
    expect(a.capFetch).not.toHaveBeenCalled();
    const denied = capEnv(true, { BYOK_RATE_LIMITER: { limit: async () => ({ success: false }) } });
    expect((await run(req(), denied.env)).status).toBe(429);
  });

  it('the server-key path never touches the byok counter', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(openaiOk(goodInterp));
    const a = capEnv(true);
    expect((await run(post('/v1/interpret', interpretBody()), a.env)).status).toBe(200);
    expect(kinds(a.capFetch)).toEqual(['openai']);
  });

  it('DailyCap keeps a separate, independent "byok" counter', async () => {
    const { DailyCap } = await import('../src/index.ts');
    const store = new Map<string, unknown>();
    const state = { storage: { get: async (k: string) => store.get(k), put: async (k: string, v: unknown) => void store.set(k, v) } };
    const dc = new DailyCap(state as never);
    const hit = async (kind: string, cap: number) =>
      ((await (await dc.fetch(new Request('https://cap/hit', { method: 'POST', body: JSON.stringify({ cap, kind }) }))).json()) as { allowed: boolean }).allowed;
    expect(await hit('byok', 2)).toBe(true);
    expect(await hit('byok', 2)).toBe(true);
    expect(await hit('byok', 2)).toBe(false);
    expect(await hit('openai', 2)).toBe(true);
  });
});

describe('oversized / malformed successful interpretation response -> invalid_output', () => {
  it.each(['openai', 'anthropic', 'openrouter'] as P[])('%s: 200 with a non-JSON body and 200 over the 256 KB cap are 502 invalid_output; transport errors stay upstream_error', async (p) => {
    const f = vi.spyOn(globalThis, 'fetch');
    f.mockResolvedValue(new Response('<html>not json', { status: 200 }));
    let res = await run(post('/v1/interpret', interpretBody(), hdr(p)));
    expect([res.status, await res.json()]).toEqual([502, { error: 'invalid_output' }]);
    f.mockResolvedValue(new Response(JSON.stringify({ pad: 'x'.repeat(300 * 1024) }), { status: 200 }));
    res = await run(post('/v1/interpret', interpretBody(), hdr(p)));
    expect([res.status, await res.json()]).toEqual([502, { error: 'invalid_output' }]);
    f.mockRejectedValue(new Error('net'));
    res = await run(post('/v1/interpret', interpretBody(), hdr(p)));
    expect([res.status, await res.json()]).toEqual([502, { error: 'upstream_error' }]);
  });

  it('explain keeps upstream_error for a malformed 200 body', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('nope', { status: 200 }));
    const res = await run(post('/v1/explain', explainBody({ provider: 'claude' }), hdr('anthropic')));
    expect([res.status, await res.json()]).toEqual([502, { error: 'upstream_error' }]);
  });
});
