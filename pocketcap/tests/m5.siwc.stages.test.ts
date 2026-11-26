/** Offline tests for the post-sign-in stages: size limits, sanitised diagnostics, files and exit code on every path. Mocked fetch only. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Responses, type Diagnostic } from '../scripts/siwc/responses.ts';
import { loadRequests } from '../scripts/siwc/evalRunner.ts';
import { runSession } from '../scripts/siwc/evalSession.ts';
import { type SessionManager } from '../scripts/siwc/session.ts';

const json = (o: unknown, status = 200, h: Record<string, string> = {}) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', ...h } });
const sse = (...events: unknown[]) => new Response(events.map(e => `data: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } });
const clarify = { action: 'CLARIFY', amountCents: null, amountSpan: null, categoryId: null, candidateCategoryIds: null, itemCategoryId: null, correctionConflict: false, clarifyReason: 'AMOUNT' };
const completed = (text: string) => ({ type: 'response.completed', response: { status: 'completed', output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text }] }] } });
const sessions = { lease: () => ({ access: 'secret-access', current: () => true }) } as unknown as SessionManager;
const mk = (handler: (url: string) => Response | undefined, logs: string[] = []) => {
  const t = vi.fn<typeof fetch>(async url => handler(String(url)) ?? json({ models: [{ slug: 'm1', visibility: 'list' }] }));
  return new Responses(t, sessions, 5000, l => logs.push(l));
};
const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'siwc-stages-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const MODEL_INPUT = resolve(import.meta.dirname, '../../tools/matcher-ab-phase2/model-input.json');

describe('size limits', () => {
  it('accepts a >64 KiB /v1/models catalog and returns every listed slug in server order', async () => {
    const pad = 'x'.repeat(2000);
    const models = Array.from({ length: 60 }, (_, i) => ({ slug: `model-${i}`, visibility: i % 2 ? 'hide' : 'list', base_instructions: pad }));
    const found = await mk(url => url.endsWith('/models') ? json({ models }) : undefined).discoverModel();
    expect(JSON.stringify({ models }).length).toBeGreaterThan(65536);
    expect(found).toMatchObject({ status: 'ok', model: 'model-0' });
    expect((found as { models: string[] }).models.slice(0, 3)).toEqual(['model-0', 'model-2', 'model-4']);
  });
  it('accepts a >64 KiB SSE stream that ends in response.completed', async () => {
    const deltas = Array.from({ length: 200 }, () => ({ type: 'response.output_text.delta', delta: 'y'.repeat(500) }));
    const res = mk(url => url.endsWith('/responses') ? sse(...deltas, completed('hello')) : undefined);
    expect(deltas.length * 500).toBeGreaterThan(65536);
    expect(await res.complete(m => ({ model: m }), { model: 'm1' })).toEqual({ status: 'completed', text: 'hello' });
  });
  it('still rejects a stream over 1 MiB as oversize with a reason', async () => {
    const logs: string[] = [];
    const deltas = Array.from({ length: 2200 }, () => ({ type: 'response.output_text.delta', delta: 'y'.repeat(500) }));
    let d: Diagnostic | undefined;
    const res = mk(url => url.endsWith('/responses') ? sse(...deltas, completed('hello')) : undefined, logs);
    expect(await res.complete(m => ({ model: m }), { model: 'm1', onDiagnostic: x => { d = x; } })).toEqual({ status: 'oversize' });
    expect(d).toMatchObject({ reason: 'stream-limit' });
    expect(logs.join('\n')).toContain('reason=stream-limit');
  });
});

describe('sanitised diagnostics', () => {
  it('/v1/models 403 with an allowlisted code and a raw detail: status, code, request id only', async () => {
    const logs: string[] = [];
    const found = await mk(url => url.endsWith('/models') ? json({ detail: 'raw-upstream-text', error: { code: 'subscription_sharing_user_not_eligible', param: 'x y bad' } }, 403, { 'x-request-id': 'req_1' }) : undefined, logs).discoverModel();
    expect(found).toEqual({ status: 'forbidden', diagnostic: { httpStatus: 403, requestId: 'req_1', errorCode: 'subscription_sharing_user_not_eligible' } });
    expect(logs).toEqual(['/v1/models failed: HTTP 403 request-id=req_1 code=subscription_sharing_user_not_eligible.']);
  });
  it('/v1/models 403 with only a detail string: no raw text anywhere', async () => {
    const logs: string[] = [];
    const found = await mk(url => url.endsWith('/models') ? json({ detail: 'raw-upstream-text' }, 403) : undefined, logs).discoverModel();
    expect(found).toEqual({ status: 'forbidden', diagnostic: { httpStatus: 403 } });
    expect(JSON.stringify([found, logs])).not.toContain('raw-upstream-text');
  });
  it('/v1/responses 400 unsupported capability surfaces code and param', async () => {
    const logs: string[] = [];
    let d: Diagnostic | undefined;
    const res = mk(url => url.endsWith('/responses') ? json({ error: { code: 'subscription_sharing_unsupported_capability', param: 'text.format', message: 'raw-upstream-text' } }, 400, { 'openai-request-id': 'req_2' }) : undefined, logs);
    expect(await res.complete(m => ({ model: m }), { model: 'm1', onDiagnostic: x => { d = x; } })).toEqual({ status: 'unsupported' });
    expect(d).toEqual({ httpStatus: 400, requestId: 'req_2', errorCode: 'subscription_sharing_unsupported_capability', errorParam: 'text.format' });
    expect(logs.join('\n')).not.toContain('raw-upstream-text');
  });
  it('logs a reason for swallowed failures (network error, empty catalog)', async () => {
    const logs: string[] = [];
    const bad = new Responses(vi.fn<typeof fetch>(async () => { throw new TypeError('secret-access leaked?'); }), sessions, 5000, l => logs.push(l));
    expect(await bad.discoverModel()).toEqual({ status: 'failed', diagnostic: { reason: 'network' } });
    expect(await mk(url => url.endsWith('/models') ? json({ models: [{ slug: 'a', visibility: 'hide' }] }) : undefined, logs).discoverModel()).toMatchObject({ status: 'unavailable', diagnostic: { reason: 'no-listed-models' } });
    expect(logs.join('\n')).toMatch(/reason=network/);
    expect(logs.join('\n')).toMatch(/reason=no-listed-models/);
    expect(logs.join('\n')).not.toContain('secret-access');
  });
});

describe('runSession (post-sign-in flow)', () => {
  const run = async (responses: Responses, extra: Partial<Parameters<typeof runSession>[0]> = {}) => {
    const out = join(tmp(), 'out', 'p.json'); const printed: string[] = []; const logs: string[] = []; const disconnect = vi.fn(async () => { printed.push('<disconnected>'); });
    const code = await runSession({ responses, signIn: async () => 'ready', disconnect, reqs: loadRequests(MODEL_INPUT).slice(0, 1), out,
      concurrency: 1, timeoutMs: 5000, log: l => logs.push(l), print: l => printed.push(l), ...extra });
    return { code, out, printed, logs, disconnect };
  };
  it('discovery failure: exit 1, both files written, RESULT is the last line after disconnect', async () => {
    const r = await run(mk(url => url.endsWith('/models') ? json({ detail: 'raw-upstream-text' }, 403, { 'x-request-id': 'req_3' }) : undefined));
    expect(r.code).toBe(1);
    expect(JSON.parse(readFileSync(r.out, 'utf8'))).toEqual({ label: 'unknown-siwc-plan', predictions: [] });
    const metrics = JSON.parse(readFileSync(r.out + '.metrics.json', 'utf8'));
    expect(metrics).toMatchObject({ stage: 'discover_model', error: { status: 'forbidden', httpStatus: 403, requestId: 'req_3' } });
    expect(r.printed.at(-1)).toMatch(/^RESULT: failed \| stage=discover_model \| status=forbidden \| http=403 \| error=- \| param=- \| request-id=req_3 \| reason=- \| metrics=.*p\.json\.metrics\.json$/);
    expect(r.printed.indexOf('<disconnected>')).toBeLessThan(r.printed.length - 1);
    expect(JSON.stringify(r)).not.toContain('raw-upstream-text');
  });
  it('responses stop on 400: exit 1, code/param in metrics and RESULT, stop hint is not the quota hint', async () => {
    const r = await run(mk(url => url.endsWith('/responses') ? json({ error: { code: 'subscription_sharing_unsupported_capability', param: 'text.format' } }, 400) : undefined));
    expect(r.code).toBe(1);
    expect(JSON.parse(readFileSync(r.out + '.metrics.json', 'utf8'))).toMatchObject({ stage: 'done', stoppedBy: 'unsupported', catalogModels: ['m1'], error: { errorCode: 'subscription_sharing_unsupported_capability', errorParam: 'text.format' } });
    expect(r.printed.at(-1)).toContain('RESULT: failed | stage=done | status=unsupported | http=400 | error=subscription_sharing_unsupported_capability | param=text.format');
    const text = r.printed.join('\n');
    expect(text).toContain('--model <slug>');
    expect(text).not.toContain('Settings > Usage');
    expect(r.logs.join('\n')).toContain('Account models (visibility=list): m1');
  });
  it('quota stop keeps the usage hint', async () => {
    const r = await run(mk(url => url.endsWith('/responses') ? json({}, 429) : undefined));
    expect(r.printed.join('\n')).toContain('Settings > Usage');
  });
  it('success: exit 0 and a single ok RESULT line', async () => {
    const r = await run(mk(url => url.endsWith('/responses') ? sse(completed(JSON.stringify(clarify))) : undefined));
    expect(r.code).toBe(0);
    expect(r.printed.at(-1)).toMatch(/^RESULT: ok \| model=m1 \| latency=\d+ms \| .*: action=CLARIFY amountCents=- /);
    expect(JSON.parse(readFileSync(r.out + '.metrics.json', 'utf8'))).toMatchObject({ stage: 'done', valid: 1 });
  });
  it('--model: unknown slug fails cleanly with files; known slug is used', async () => {
    const bad = await run(mk(() => undefined), { requestedModel: 'nope' });
    expect(bad.code).toBe(1);
    expect(bad.printed.at(-1)).toContain('reason=model-not-in-catalog');
    expect(existsSync(bad.out + '.metrics.json')).toBe(true);
    const seen: string[] = [];
    const res = new Responses(vi.fn<typeof fetch>(async (url, init) => {
      if (String(url).endsWith('/models')) return json({ models: [{ slug: 'm1', visibility: 'list' }, { slug: 'fast-1', visibility: 'list' }] });
      seen.push(JSON.parse(String(init!.body)).model); return sse(completed(JSON.stringify(clarify)));
    }), sessions, 5000);
    const good = await run(res, { requestedModel: 'fast-1' });
    expect(good.code).toBe(0); expect(seen).toEqual(['fast-1']);
    expect(good.printed.at(-1)).toContain('model=fast-1');
  });
  it('sign-in failure writes the files and exits 1', async () => {
    const r = await run(mk(() => undefined), { signIn: async () => 'denied' });
    expect(r.code).toBe(1);
    expect(JSON.parse(readFileSync(r.out + '.metrics.json', 'utf8'))).toMatchObject({ stage: 'signin', error: { status: 'denied' } });
    expect(r.printed.at(-1)).toContain('RESULT: failed | stage=signin | status=denied');
  });
  it('SIGINT during a slow request: disconnects, writes the files, exit 1, RESULT last', async () => {
    let fire!: () => void;
    const res = new Responses(vi.fn<typeof fetch>(async url => String(url).endsWith('/models') ? json({ models: [{ slug: 'm1', visibility: 'list' }] }) : new Promise<Response>(() => {})), sessions, 5000);
    const p = run(res, { onInterrupt: fn => { fire = fn; return () => {}; } });
    await vi.waitFor(() => expect(fire).toBeTypeOf('function'));
    await new Promise(r => setTimeout(r, 50));
    fire();
    const r = await p;
    expect(r.code).toBe(1);
    expect(r.disconnect).toHaveBeenCalledTimes(1);
    expect(JSON.parse(readFileSync(r.out + '.metrics.json', 'utf8'))).toMatchObject({ stage: 'interrupted', error: { reason: 'sigint' } });
    expect(r.printed.at(-1)).toContain('RESULT: failed | stage=interrupted');
  });
});
