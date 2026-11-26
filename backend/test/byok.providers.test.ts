import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.ts';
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
    const capFetch = vi.fn(async () => Response.json({ allowed: false }));
    const env = makeEnv({
      OPENAI_API_KEY: undefined,
      DAILY_CAP: { idFromName: () => ({}), get: () => ({ fetch: capFetch }) } as unknown as DurableObjectNamespace,
    });
    const res = await run(post('/v1/explain', explainBody({ provider: 'claude' }), { ...hdr('anthropic'), origin: ORIGIN }), env);
    expect(res.status).toBe(200);
    expect(capFetch).not.toHaveBeenCalled();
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

describe('/v1/interpret is OpenAI-only for BYOK', () => {
  it.each(['anthropic', 'openrouter'] as P[])('%s: 400 provider_unsupported, no upstream call', async (p) => {
    const f = vi.spyOn(globalThis, 'fetch');
    const res = await run(post('/v1/interpret', interpretBody(), hdr(p)));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'provider_unsupported' });
    expect(f).not.toHaveBeenCalled();
  });

  it('openai via the new headers still works', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(openaiOk(goodInterp));
    expect((await run(post('/v1/interpret', interpretBody(), hdr('openai')))).status).toBe(200);
  });
});

describe('CORS', () => {
  it('preflight allows the new headers and the alias', async () => {
    const res = await run(new Request('https://w.test/v1/explain', {
      method: 'OPTIONS', headers: { origin: ORIGIN, 'access-control-request-method': 'POST' },
    }));
    expect(res.status).toBe(204);
    const allowed = res.headers.get('access-control-allow-headers')!;
    for (const h of ['x-user-ai-provider', 'x-user-ai-key', 'x-user-openai-key']) expect(allowed).toContain(h);
  });
});
