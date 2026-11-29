import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.ts';
import {
  LANGUAGE_HINT, MAX_STT_PCM_BYTES, OPENAI_STT_MODEL, OPENAI_STT_URL, OPENROUTER_STT_MODEL, OPENROUTER_STT_URL,
  sanitizeTranscript, wrapPcmAsWav,
} from '../src/stt.ts';
import { ORIGIN, makeEnv } from './helpers.ts';

const KEYS = {
  openai: 'sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123-abcd',
  anthropic: 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123-abcd',
  openrouter: `sk-or-v1-${'0123456789abcdef'.repeat(4)}`,
} as const;
type P = keyof typeof KEYS;
const LOCALES = ['en', 'zh', 'hi', 'es', 'ar', 'fr', 'bn'] as const;
const PCM = (n = 32000) => Uint8Array.from({ length: n }, (_, i) => (i * 7) & 0xff); // 1 s
const base = (over: Record<string, string> = {}, p: P | null = 'openai'): Record<string, string> => ({
  'content-type': 'application/octet-stream',
  'x-pocketcap-stt-consent': 'granted',
  'x-pocketcap-locale': 'en',
  ...(p ? { 'x-user-ai-provider': p, 'x-user-ai-key': KEYS[p] } : {}),
  ...over,
});
const req = (body: BodyInit | null = PCM(), headers: Record<string, string> = base()) =>
  new Request('https://w.test/v1/stt', { method: 'POST', headers, body });
const run = (r: Request, env = makeEnv()) => worker.fetch(r, env);
const upOk = (text = 'coffee four euros') => Response.json({ text });
afterEach(() => vi.restoreAllMocks());

describe('POST /v1/stt: request shape per provider', () => {
  it('openai: pinned URL, multipart with model, languages[] and a WAV file', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(upOk());
    const pcm = PCM(32000);
    const res = await run(req(pcm, base({ 'x-pocketcap-locale': 'fr' })));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: 'coffee four euros', provider: 'openai' });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe(OPENAI_STT_URL);
    expect(OPENAI_STT_URL).toBe('https://api.openai.com/v1/audio/transcriptions');
    const i = init as RequestInit;
    expect(i.method).toBe('POST');
    expect(i.redirect).toBe('manual');
    expect((i.headers as Record<string, string>).authorization).toBe(`Bearer ${KEYS.openai}`);
    const form = i.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('model')).toBe(OPENAI_STT_MODEL);
    expect(OPENAI_STT_MODEL).toBe('gpt-transcribe');
    expect(form.getAll('languages[]')).toEqual(['fr']);
    expect(form.has('language')).toBe(false); // never both
    const file = form.get('file') as File;
    expect(file.type).toBe('audio/wav');
    expect(file.name).toBe('clip.wav');
    const wav = new Uint8Array(await file.arrayBuffer());
    expect(wav.byteLength).toBe(44 + pcm.byteLength);
    expect(Array.from(wav.subarray(44))).toEqual(Array.from(pcm));
  });

  it('WAV bytes: RIFF/WAVE, PCM mono 16 kHz 16-bit', () => {
    const wav = wrapPcmAsWav(PCM(3200));
    const dv = new DataView(wav.buffer);
    const tag = (o: number) => String.fromCharCode(...wav.subarray(o, o + 4));
    expect([tag(0), tag(8), tag(12), tag(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
    expect(dv.getUint32(4, true)).toBe(36 + 3200);
    expect(dv.getUint16(20, true)).toBe(1);
    expect(dv.getUint16(22, true)).toBe(1);
    expect(dv.getUint32(24, true)).toBe(16000);
    expect(dv.getUint32(28, true)).toBe(32000);
    expect(dv.getUint16(32, true)).toBe(2);
    expect(dv.getUint16(34, true)).toBe(16);
    expect(dv.getUint32(40, true)).toBe(3200);
  });

  it('openrouter: pinned URL, JSON with base64 wav input_audio and the language', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(upOk('hola'));
    const pcm = PCM(3200);
    const res = await run(req(pcm, base({ 'x-pocketcap-locale': 'es' }, 'openrouter')));
    expect(await res.json()).toEqual({ text: 'hola', provider: 'openrouter' });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe(OPENROUTER_STT_URL);
    expect(OPENROUTER_STT_URL).toBe('https://openrouter.ai/api/v1/audio/transcriptions');
    const i = init as RequestInit;
    const h = i.headers as Record<string, string>;
    expect(h.authorization).toBe(`Bearer ${KEYS.openrouter}`);
    expect(h['content-type']).toBe('application/json');
    const body = JSON.parse(i.body as string);
    expect(Object.keys(body).sort()).toEqual(['input_audio', 'language', 'model']);
    expect(body.model).toBe(OPENROUTER_STT_MODEL);
    expect(OPENROUTER_STT_MODEL).toBe('openai/gpt-transcribe');
    expect(body.language).toBe('es');
    expect(body.input_audio.format).toBe('wav');
    const wav = Uint8Array.from(atob(body.input_audio.data), (c) => c.charCodeAt(0));
    expect(wav.byteLength).toBe(44 + 3200);
    expect(String.fromCharCode(...wav.subarray(0, 4))).toBe('RIFF');
  });

  it.each(LOCALES)('language hint for locale %s is its ISO 639-1 code', async (loc) => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(upOk());
    await run(req(PCM(), base({ 'x-pocketcap-locale': loc })));
    expect((f.mock.calls[0]![1]!.body as FormData).getAll('languages[]')).toEqual([LANGUAGE_HINT[loc]]);
    expect(LANGUAGE_HINT[loc]).toBe(loc);
  });
});

describe('POST /v1/stt: gates and validation (no upstream call)', () => {
  const noUpstream = () => vi.spyOn(globalThis, 'fetch').mockResolvedValue(upOk());
  it('consent header is required and must be exactly granted', async () => {
    const f = noUpstream();
    for (const v of [undefined, 'true', 'Granted', '']) {
      const h = base();
      if (v === undefined) delete h['x-pocketcap-stt-consent']; else h['x-pocketcap-stt-consent'] = v;
      const res = await run(req(PCM(), h));
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'consent_required' });
    }
    expect(f).not.toHaveBeenCalled();
  });

  it('locale header is validated against the 7 locales', async () => {
    const f = noUpstream();
    for (const v of ['de', 'EN', 'en-US', '', 'en,fr']) {
      expect((await run(req(PCM(), base({ 'x-pocketcap-locale': v })))).status).toBe(400);
    }
    const h = base(); delete h['x-pocketcap-locale'];
    expect((await run(req(PCM(), h))).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });

  it('anthropic key: 400 provider_unsupported, no upstream call', async () => {
    const f = noUpstream();
    const res = await run(req(PCM(), base({}, 'anthropic')));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'provider_unsupported' });
    expect(f).not.toHaveBeenCalled();
  });

  it('malformed BYOK headers: 400 (provider/key mismatch, key without provider)', async () => {
    const f = noUpstream();
    expect((await run(req(PCM(), base({ 'x-user-ai-key': KEYS.anthropic })))).status).toBe(400);
    const h = base({}, null); h['x-user-ai-key'] = KEYS.openai;
    expect((await run(req(PCM(), h))).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });

  it('flag off (default): no key -> 401 key_required and OPENAI_API_KEY is never used', async () => {
    const f = noUpstream();
    for (const env of [makeEnv(), makeEnv({ STT_SERVER_KEY_ENABLED: '0' }), makeEnv({ STT_SERVER_KEY_ENABLED: 'true' })]) {
      const res = await run(req(PCM(), base({}, null)), env);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'key_required' });
    }
    expect(f).not.toHaveBeenCalled();
  });

  it('flag on: the server OpenAI key is used (counted on the openai daily cap); upstream errors are not remapped', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(upOk('tea'));
    const env = makeEnv({ STT_SERVER_KEY_ENABLED: '1' });
    const res = await run(req(PCM(), base({}, null)), env);
    expect(await res.json()).toEqual({ text: 'tea', provider: 'openai' });
    expect(((f.mock.calls[0]![1] as RequestInit).headers as Record<string, string>).authorization).toBe('Bearer sk-test-secret-123');
    f.mockResolvedValue(new Response('{}', { status: 401 }));
    expect((await run(req(PCM(), base({}, null)), env)).status).toBe(502);
    expect((await run(req(PCM(), base({}, null)), makeEnv({ STT_SERVER_KEY_ENABLED: '1', capAllowed: false }))).status).toBe(429);
    expect((await run(req(PCM(), base({}, null)), makeEnv({ STT_SERVER_KEY_ENABLED: '1', OPENAI_API_KEY: undefined, OPENROUTER_API_KEY: undefined }))).status).toBe(401); // no server key configured: the subscription path is simply unavailable
  });

  it('flag on and PLAN_GATE=1 with billing configured: the server-key path needs a plan (402), BYOK is untouched', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(upOk('tea'));
    const env = makeEnv({ STT_SERVER_KEY_ENABLED: '1', STRIPE_SECRET_KEY: 'sk_test_' + 'a'.repeat(24), STRIPE_PRICE_ID: 'price_1AbCdEfGhIjKl', PLAN_GATE: '1' });
    const res = await run(req(PCM(), base({}, null)), env);
    expect(res.status).toBe(402);
    expect(await res.json()).toEqual({ error: 'plan_required' });
    expect(f).not.toHaveBeenCalled();
    expect((await run(req(PCM(), base()), env)).status).toBe(200);
  });

  it('subscription STT: OpenRouter server key is preferred, plan-gated (402 without, 200 with a trialing plan), counted on the openrouter cap, with generic errors', async () => {
    const SERVER = `sk-or-v1-${'e'.repeat(64)}`;
    const SUB = 'sub_1AbCdEfGhIjKlMnO';
    const billing = { STT_SERVER_KEY_ENABLED: '1', OPENROUTER_API_KEY: SERVER, STRIPE_SECRET_KEY: 'sk_test_' + 'a'.repeat(24), STRIPE_PRICE_ID: 'price_1AbCdEfGhIjKl', STRIPE_MODE: 'test', PLAN_GATE: '1' };
    const kinds: string[] = [];
    const cap = { idFromName: () => ({}), get: () => ({ fetch: async (_u: string, i: RequestInit) => { kinds.push(JSON.parse(String(i.body)).kind); return Response.json({ allowed: true }); } }) } as unknown as DurableObjectNamespace;
    const f = vi.spyOn(globalThis, 'fetch');
    expect((await run(req(PCM(), base({}, null)), makeEnv(billing))).status).toBe(402);
    expect(f).not.toHaveBeenCalled();
    f.mockImplementation(async (u) => String(u).startsWith('https://api.stripe.com')
      ? Response.json({ object: 'subscription', id: SUB, status: 'trialing', customer: 'cus_1234', trial_end: 1_800_000_000, current_period_end: 1_800_000_000, cancel_at_period_end: false, metadata: { app: 'two-cents' } })
      : upOk('tea please'));
    const res = await run(req(PCM(), base({ 'x-two-cents-sub': SUB }, null)), makeEnv({ ...billing, DAILY_CAP: cap }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: 'tea please', provider: 'openrouter' });
    expect(kinds).toEqual(['billing', 'openrouter']);
    const call = f.mock.calls.find(([u]) => String(u) === OPENROUTER_STT_URL)!;
    expect(((call[1] as RequestInit).headers as Record<string, string>).authorization).toBe(`Bearer ${SERVER}`);
    f.mockImplementation(async () => new Response(`leak ${SERVER}`, { status: 401 }));
    const bad = await run(req(PCM(), base({}, null)), makeEnv({ ...billing, PLAN_GATE: '0' }));
    expect(bad.status).toBe(502);
    expect(await bad.text()).not.toContain(SERVER);
  });

  it('wrong content type: 400', async () => {
    const f = noUpstream();
    expect((await run(req(PCM(), base({ 'content-type': 'application/json' })))).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });

  it('size: cap passes, over the cap is 413 (declared and streamed), too short / odd is 400', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(upOk());
    expect(MAX_STT_PCM_BYTES).toBe(480000);
    expect((await run(req(PCM(MAX_STT_PCM_BYTES)))).status).toBe(200);
    expect((await run(req(PCM(MAX_STT_PCM_BYTES + 2)))).status).toBe(413);
    f.mockClear();
    // No content-length: a stream that keeps going is cut at the cap.
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) { pulled += 65536; c.enqueue(new Uint8Array(65536)); if (pulled > 50_000_000) c.close(); },
    });
    const r = new Request('https://w.test/v1/stt', { method: 'POST', headers: base(), body: stream, duplex: 'half' } as RequestInit);
    expect((await run(r)).status).toBe(413);
    expect(pulled).toBeLessThan(5_000_000);
    expect((await run(req(PCM(1000)))).status).toBe(400);
    expect((await run(req(PCM(3201)))).status).toBe(400);
    expect((await run(req(null))).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
    const bad = await run(req(PCM(), base({ 'content-length': 'abc' })));
    expect(bad.status).toBe(400);
  });

  it('per-IP limiter and BYOK daily counter apply; method and origin are enforced; CORS allows the new headers', async () => {
    const f = noUpstream();
    expect((await run(req(), makeEnv({ RATE_LIMITER: { limit: async () => ({ success: false }) } }))).status).toBe(429);
    expect((await run(req(), makeEnv({ byokAllowed: false }))).status).toBe(429);
    expect((await run(req(), makeEnv({ BYOK_RATE_LIMITER: { limit: async () => ({ success: false }) } }))).status).toBe(429);
    expect((await run(new Request('https://w.test/v1/stt'))).status).toBe(405);
    expect((await run(req(PCM(), base({ origin: 'https://evil.example' })))).status).toBe(403);
    expect(f).not.toHaveBeenCalled();
    const pre = await run(new Request('https://w.test/v1/stt', { method: 'OPTIONS', headers: { origin: ORIGIN } }));
    expect(pre.status).toBe(204);
    const allow = pre.headers.get('access-control-allow-headers')!;
    for (const h of ['x-pocketcap-stt-consent', 'x-pocketcap-locale', 'x-user-ai-provider', 'x-user-ai-key', 'content-type']) expect(allow).toContain(h);
  });
});

describe('POST /v1/stt: error mapping and output', () => {
  it.each([
    [401, 401, 'key_rejected'], [403, 401, 'key_rejected'], [429, 429, 'key_quota'], [402, 429, 'key_quota'],
    [500, 502, 'upstream_error'], [400, 502, 'upstream_error'],
  ])('upstream %i -> %i %s (both providers), without echoing the key', async (up, status, error) => {
    for (const p of ['openai', 'openrouter'] as P[]) {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"secret":"x"}', { status: up }));
      const res = await run(req(PCM(), base({}, p)));
      expect(res.status).toBe(status);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({ error });
      expect(text).not.toContain(KEYS[p]);
      vi.restoreAllMocks();
    }
  });

  it('timeout 504, network error 502, non-JSON / oversized / empty-text replies are 502', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    f.mockRejectedValue(Object.assign(new Error('t'), { name: 'TimeoutError' }));
    expect((await run(req())).status).toBe(504);
    f.mockRejectedValue(new Error('boom'));
    expect((await run(req())).status).toBe(502);
    f.mockResolvedValue(new Response('<html>', { status: 200 }));
    expect((await run(req())).status).toBe(502);
    f.mockResolvedValue(new Response('x'.repeat(70000), { status: 200 }));
    expect((await run(req())).status).toBe(502);
    f.mockResolvedValue(Response.json({ text: ' \u200b\u0007 ' }));
    const empty = await run(req());
    expect(empty.status).toBe(502);
    expect(await empty.json()).toEqual({ error: 'no_text' });
    f.mockResolvedValue(Response.json({ text: 42 }));
    expect((await run(req())).status).toBe(502);
  });

  it('returns only {text, provider}, no-store, trimmed and capped at 300 characters', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ text: `  ${'a'.repeat(400)}  `, languages: [{ code: 'en' }], usage: { x: 1 } }));
    const res = await run(req());
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ text: 'a'.repeat(300), provider: 'openai' });
  });

  it('sanitizeTranscript strips control and format characters and collapses whitespace', () => {
    expect(sanitizeTranscript('  Coffee\u0000 for\u202e 4\u200b euros\n\n today\u2028ok\u0007  ')).toBe('Coffee for 4 euros today ok');
    expect(sanitizeTranscript('\ufeffhello\u2066')).toBe('hello');
    expect(sanitizeTranscript('é'.repeat(305))).toBe('é'.repeat(300));
    expect(Array.from(sanitizeTranscript('😀'.repeat(305))).length).toBe(300);
    expect(sanitizeTranscript(undefined)).toBe('');
  });

  it('never logs the key or the audio', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 401 }));
    const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    await run(req(PCM(), base({}, 'openai')));
    await run(req(PCM(), base({}, 'openrouter')));
    await run(req(PCM(), base({ 'x-user-ai-key': 'sk-bad key' })));
    const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    for (const k of Object.values(KEYS)) expect(logged).not.toContain(k);
    expect(logged).not.toContain('sk-bad');
    expect(logged).not.toContain('UklGR'); // base64 of "RIFF"
  });
});
