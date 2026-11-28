import { afterEach, expect, it, vi } from 'vitest';
import worker from '../src/index.ts';
import { CHAT_TIMEOUT_MS } from '../src/chat.ts';
import { makeEnv, post } from './helpers.ts';
const keys = { openai: 'sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123-abcd', anthropic: 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123-abcd', openrouter: `sk-or-v1-${'a'.repeat(64)}` };
const body = (provider = 'openai') => ({ version: 1, provider, consent: { granted: true, version: 'chat-full-context-v1', provider }, message: 'Explain my spending', context: { homeCurrency: 'EUR', asOf: '2026-11-29T12:00:00.000Z', coverage: { from: '2026-11-01', to: '2026-11-29', source: 'live', missing: [], truncated: false }, balances: { balanceMinor: 10000, cashMinor: null }, spending: [{ date: '2026-11-28', merchant: 'Cafe', category: 'dining', amountMinor: 400 }], goals: [], bills: [], payday: null, limits: [], note: '' } });
const run = (b: unknown = body(), p: keyof typeof keys | null = 'openai', env = makeEnv({ CHAT_ENABLED: '1' })) => worker.fetch(post('/v1/chat', b, p ? { 'x-user-ai-provider': p, 'x-user-ai-key': keys[p] } : {}), env);
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
it('default off and health capability exact flag', async () => {
  expect((await run(body(), 'openai', makeEnv())).status).toBe(404);
  for (const flag of [undefined, 'true', '1']) {
    const r = await worker.fetch(new Request('https://w.test/health'), makeEnv({ CHAT_ENABLED: flag }));
    expect((await r.json() as { chat?: boolean }).chat).toBe(flag === '1' ? true : undefined);
  }
});
it('requires BYOK, never uses demo keys', async () => {
  const f = vi.spyOn(globalThis, 'fetch');
  expect((await run(body(), null)).status).toBe(401);
  expect((await run(body(), 'anthropic')).status).toBe(400);
  expect((await worker.fetch(post('/v1/chat', body(), { authorization: 'Bearer demo' }), makeEnv({ CHAT_ENABLED: '1' }))).status).toBe(401);
  expect(f).not.toHaveBeenCalled();
});
it('rejects extras, bad consent, credentials, nested identifiers and record caps before egress', async () => {
  const f = vi.spyOn(globalThis, 'fetch');
  const cases: unknown[] = [{ ...body(), extra: true }, { ...body(), consent: { granted: false } }, { ...body(), message: 'Bearer abcdef' }, { ...body(), context: { ...body().context, accountId: '123' } }, { ...body(), context: { ...body().context, note: keys.openai } }, { ...body(), context: { ...body().context, spending: Array(101).fill(body().context.spending[0]) } }];
  for (const b of cases) expect((await run(b)).status).toBe(400);
  expect(f).not.toHaveBeenCalled();
});
it.each(['openai','anthropic','openrouter'] as const)('dispatches %s with dedicated plain prompt and no credential in body', async p => {
  const reply = p === 'openai' ? { output: [{ type: 'message', content: [{ type: 'output_text', text: 'Advisory reply' }] }] } : p === 'anthropic' ? { content: [{ type: 'text', text: 'Advisory reply' }], stop_reason: 'end_turn' } : { choices: [{ message: { content: 'Advisory reply' }, finish_reason: 'stop' }] };
  const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(reply));
  const res = await run(body(p), p); expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ version: 1, provider: p, text: 'Advisory reply', advisoryOnly: true });
  const [url, init] = f.mock.calls[0]!;
  expect(url).toBe(p === 'anthropic' ? 'https://api.anthropic.com/v1/messages' : p === 'openrouter' ? 'https://openrouter.ai/api/v1/chat/completions' : 'https://api.openai.com/v1/responses');
  expect(init?.redirect).toBe('manual');
  expect(String(init?.body)).not.toContain(keys[p]); expect(JSON.parse(String(init?.body))).not.toHaveProperty('tools');
});
it('bounds body, upstream response and BYOK cap', async () => {
  const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('x'.repeat(65537)));
  expect((await run()).status).toBe(502);
  f.mockClear(); expect((await run('x'.repeat(32769))).status).toBe(413);
  expect((await run(body(), 'openai', makeEnv({ CHAT_ENABLED: '1', byokAllowed: false }))).status).toBe(429);
  expect(f).not.toHaveBeenCalled();
});
it('sanitizes malformed errors and times out', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('not json'));
  expect(await (await run()).json()).toEqual({ error: 'upstream_error' });
  vi.useFakeTimers();
  vi.mocked(fetch).mockImplementation((_url, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(Error('private')))));
  const pending = run(); await vi.advanceTimersByTimeAsync(CHAT_TIMEOUT_MS + 1);
  expect((await pending).status).toBe(504);
});
it.each(['2026-02-30T12:00:00.000Z', '2026-11-29T24:00:00.000Z'])('rejects normalized asOf %s before egress', async asOf => {
  const f = vi.spyOn(globalThis, 'fetch');
  expect((await run({ ...body(), context: { ...body().context, asOf } })).status).toBe(400);
  expect(f).not.toHaveBeenCalled();
});
it.each([{ granted: true, version: 'chat-full-context-v1', provider: 'anthropic' }, { granted: true, version: 'chat-full-context-v0', provider: 'openai' }])('rejects mismatched consent %j before egress', async consent => {
  const f = vi.spyOn(globalThis, 'fetch');
  expect((await run({ ...body(), consent })).status).toBe(400);
  expect(f).not.toHaveBeenCalled();
});
it.each(['openai', 'anthropic', 'openrouter'] as const)('rejects %s redirects without forwarding credentials', async p => {
  const f = vi.spyOn(globalThis, 'fetch');
  for (const status of [301, 302, 303, 307, 308]) {
    f.mockClear();
    f.mockResolvedValue(new Response(null, { status, headers: { location: 'https://untrusted.test/collect' } }));
    const res = await run(body(p), p);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'upstream_error' });
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0]![1]?.redirect).toBe('manual');
    expect(String(f.mock.calls[0]![0])).not.toContain('untrusted.test');
  }
});
it.each([keys.openai, 'Bearer private-credential', 'password=hunter2'])('rejects secret-bearing provider output', async text => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text }] }] }));
  const res = await run();
  expect(res.status).toBe(502);
  expect(await res.json()).toEqual({ error: 'upstream_error' });
});
it('times out a stalled response body after headers and aborts the upstream signal', async () => {
  vi.useFakeTimers();
  let signal: AbortSignal | null | undefined;
  let headersReceived = false;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    signal = init?.signal;
    const stream = new ReadableStream<Uint8Array>({ start(controller) {
      controller.enqueue(new TextEncoder().encode('{'));
      signal?.addEventListener('abort', () => controller.error(Error('private body failure')));
    } });
    headersReceived = true;
    return new Response(stream);
  });
  const pending = run();
  await vi.advanceTimersByTimeAsync(0);
  expect(headersReceived).toBe(true);
  expect(signal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(CHAT_TIMEOUT_MS + 1);
  const res = await pending;
  expect(signal?.aborted).toBe(true);
  expect(res.status).toBe(504);
  expect(await res.json()).toEqual({ error: 'upstream_timeout' });
});
