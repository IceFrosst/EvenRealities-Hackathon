/** Offline tests: the sign-in flow never goes silent and never logs secrets. Mocked fetch, loopback only, no live call. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import net from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { CallbackAttempt, CallbackDenied, CallbackRejection } from '../scripts/siwc/boundary.ts';
import { ConfigStore } from '../scripts/siwc/config.ts';
import { createRuntime } from '../scripts/siwc/runtime.ts';
import { Responses } from '../scripts/siwc/responses.ts';
import { AUTH, SessionManager } from '../scripts/siwc/session.ts';

const reply = (o: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const freePort = () => new Promise<number>(r => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => r(p)); }); });
const get = (port: number, path: string) => new Promise<{ status: number; body: string }>(res => http.get({ host: '127.0.0.1', port, path }, r => { let b = ''; r.on('data', c => (b += c)); r.on('end', () => res({ status: r.statusCode ?? 0, body: b })); }));
const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'siwc-diag-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); vi.useRealTimers(); });

const SECRETS = ['SECRET-CODE', 'secret-access', 'secret-refresh', 'secret-subject', 'secret@example.test', 'raw-description-text'];

async function setup(opts: { tokenPatch?: Record<string, unknown>; tokenType?: string; iat?: number; ttlMs?: number; heartbeatMs?: number } = {}) {
  const port = await freePort();
  const dir = tmp();
  const logs: string[] = [];
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  let nonce = '';
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith('/oauth/token')) {
      const jwt = await new SignJWT({ nonce, email: 'secret@example.test' }).setProtectedHeader({ alg: 'RS256' }).setIssuer(AUTH).setAudience('oaiapp_issued')
        .setSubject('secret-subject').setIssuedAt().setExpirationTime(opts.iat ?? '5m').sign(privateKey);
      return reply({ token_type: opts.tokenType ?? 'Bearer', access_token: 'secret-access', refresh_token: 'secret-refresh', expires_in: 3600,
        scope: 'openid resource.invoke chatgpt.tokens.use.direct', id_token: jwt, ...opts.tokenPatch });
    }
    if (String(url).endsWith('/jwks.json')) return reply({ keys: [jwk] });
    throw new Error('unexpected ' + url);
  });
  const config = new ConfigStore(dir);
  const rt = createRuntime({ callbackPort: port, log: l => logs.push(l), fetcher, config });
  // SignIn built by createRuntime has no ttl option; build a dedicated one when needed.
  const { SignIn } = await import('../scripts/siwc/signin.ts');
  const signIn = opts.ttlMs || opts.heartbeatMs ? new SignIn({ sessions: rt.sessions, config, port, log: l => logs.push(l), ttlMs: opts.ttlMs, heartbeatMs: opts.heartbeatMs }) : rt.signIn;
  const started = await signIn.start();
  const link = new URL(started.url);
  nonce = link.searchParams.get('nonce')!;
  return { port, dir, logs, started, link, state: link.searchParams.get('state')!, nonce, verifier: () => '', fetcher, calls, config, rt };
}

describe('callback boundary: no silent rejections', () => {
  const host = '127.0.0.1:5198';
  it('accepts extra query params (iss, session_state) and records only their names', () => {
    const a = new CallbackAttempt(5198);
    expect(a.consume('GET', host, `/auth/callback?state=${a.state}&code=c&client_id=oaiapp_x&iss=https%3A%2F%2Fauth.openai.com&session_state=zzz`)).toEqual({ code: 'c', clientId: 'oaiapp_x' });
    expect(a.ignoredParams).toEqual(['iss', 'session_state']);
  });
  it('treats an error callback as denied even with client_id / error_description, sanitising the code', () => {
    for (const extra of ['&client_id=oaiapp_x', '&error_description=raw-description-text', '&code=c&client_id=oaiapp_x&error_uri=x']) {
      const a = new CallbackAttempt(5198);
      let caught: unknown;
      try { a.consume('GET', host, `/auth/callback?state=${a.state}&error=access_denied${extra}`); } catch (e) { caught = e; }
      expect(caught).toBeInstanceOf(CallbackDenied);
      expect((caught as CallbackDenied).oauthError).toBe('access_denied');
      expect(a.spent).toBe(true);
    }
    const a = new CallbackAttempt(5198);
    try { a.consume('GET', host, `/auth/callback?state=${a.state}&error=bad%20text%21`); } catch (e) { expect((e as CallbackDenied).oauthError).toBe('access_denied'); }
  });
  it('relaxes client_id but still rejects the dynamic placeholder; wrong state gives a safe reason and stays open', () => {
    const a = new CallbackAttempt(5198);
    expect(a.consume('GET', host, `/auth/callback?state=${a.state}&code=c&client_id=app_other-1.x`).clientId).toBe('app_other-1.x');
    const b = new CallbackAttempt(5198);
    for (const [q, reason] of [[`state=bad&code=c&client_id=oaiapp_x`, 'state_mismatch'], [`state=${b.state}&code=c&client_id=dynamic_agent_client`, 'bad_client_id'], [`state=${b.state}&client_id=oaiapp_x`, 'missing_code']] as const) {
      try { b.consume('GET', host, `/auth/callback?${q}`); expect.unreachable(); } catch (e) { expect(e).toBeInstanceOf(CallbackRejection); expect((e as CallbackRejection).reason).toBe(reason); }
    }
    expect(b.spent).toBe(false);
  });
});

describe('listener and sign-in stages', () => {
  it('rejected (stale) callback replies 400, logs the reason, stays open, then a valid callback succeeds', async () => {
    const s = await setup();
    const stale = await get(s.port, `/auth/callback?state=stale-state-value&code=SECRET-CODE&client_id=oaiapp_issued`);
    expect(stale.status).toBe(400);
    expect(stale.body).not.toMatch(/SECRET|stale-state/);
    expect(s.logs.join('\n')).toMatch(/Callback rejected -> 400/);
    expect(s.logs.join('\n')).toMatch(/state_mismatch/);
    expect(s.fetcher).not.toHaveBeenCalled();
    const ok = await get(s.port, `/auth/callback?state=${s.state}&code=SECRET-CODE&client_id=oaiapp_issued&iss=x`);
    expect(ok.status).toBe(200);
    expect(await s.started.done).toBe('ready');
    const text = s.logs.join('\n');
    for (const stage of ['Callback request received', 'Callback validated', 'Exchanging authorization code', 'Token exchange ok', 'verifying ID token', 'ID token verified', 'Granted scopes ok', 'Saved issued client ID']) expect(text).toContain(stage);
    expect(text).toContain('params=[state,code,client_id,iss]');
  });
  it('error callback with client_id reports denied (200 page, finishes, no exchange)', async () => {
    const s = await setup();
    const r = await get(s.port, `/auth/callback?state=${s.state}&error=access_denied&client_id=oaiapp_issued&error_description=raw-description-text`);
    expect(r.status).toBe(200);
    expect(await s.started.done).toBe('denied');
    expect(s.fetcher).not.toHaveBeenCalled();
    expect(s.logs.join('\n')).toMatch(/authorization denied \(access_denied\)/);
  });
  it('a handler that throws replies 500 and closes instead of hanging', async () => {
    const s = await setup();
    vi.spyOn(s.config, 'saveClientId').mockImplementation(() => { throw new Error('disk full with SECRET-CODE'); });
    // saveClientId failure is contained: sign-in still succeeds
    expect((await get(s.port, `/auth/callback?state=${s.state}&code=c&client_id=oaiapp_issued`)).status).toBe(200);
    expect(await s.started.done).toBe('ready');
    expect(s.logs.join('\n')).toMatch(/Could not save the issued client ID/);
    expect(s.logs.join('\n')).not.toMatch(/disk full|SECRET/);
    // a throw from connect itself: 500 + finish
    const s2 = await setup();
    vi.spyOn(s2.rt.sessions, 'connect').mockRejectedValue(new Error('boom SECRET-CODE'));
    expect((await get(s2.port, `/auth/callback?state=${s2.state}&code=c&client_id=oaiapp_issued`)).status).toBe(500);
    expect(await s2.started.done).toBe('invalid');
    expect(s2.logs.join('\n')).not.toMatch(/boom|SECRET/);
  });
  it('token exchange failure logs status, error code and request id only', async () => {
    const s = await setup();
    s.fetcher.mockImplementationOnce(async () => reply({ error: 'invalid_grant', error_description: 'raw-description-text SECRET-CODE' }, 400, { 'openai-request-id': 'req_abc123' }));
    await get(s.port, `/auth/callback?state=${s.state}&code=SECRET-CODE&client_id=oaiapp_issued`);
    expect(await s.started.done).toBe('invalid');
    const text = s.logs.join('\n');
    expect(text).toContain('Sign-in failed at stage "token exchange": HTTP 400 error=invalid_grant request-id=req_abc123.');
    expect(text).not.toMatch(/raw-description|SECRET/);
  });
  it('sends Accept: application/json and accepts token_type "bearer" in any case', async () => {
    const s = await setup({ tokenType: 'bearer' });
    await get(s.port, `/auth/callback?state=${s.state}&code=c&client_id=oaiapp_issued`);
    expect(await s.started.done).toBe('ready');
    expect((s.calls[0]!.init!.headers as Record<string, string>).Accept).toBe('application/json');
  });
  it('tolerates 30 s clock skew on the ID token but not minutes', async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    const run = async (expSecondsAgo: number) => {
      const a = new CallbackAttempt(5198, 'oaiapp_issued');
      const now = Math.floor(Date.now() / 1000);
      const jwt = await new SignJWT({ nonce: a.nonce }).setProtectedHeader({ alg: 'RS256' }).setIssuer(AUTH).setAudience('oaiapp_issued').setSubject('s').setExpirationTime(now - expSecondsAgo).sign(privateKey);
      const f = vi.fn<typeof fetch>(async url => String(url).endsWith('/jwks.json') ? reply({ keys: [jwk] }) : reply({ token_type: 'Bearer', access_token: 'a', expires_in: 60, scope: 'resource.invoke chatgpt.tokens.use.direct', id_token: jwt }));
      return (await new SessionManager(f).connect(a, 'GET', '127.0.0.1:5198', `/auth/callback?state=${a.state}&code=c`)).status;
    };
    expect(await run(20)).toBe('ready');
    expect(await run(120)).toBe('invalid');
  });
  it('writes the link only to a 0600 file, removes it on finish, and never logs it', async () => {
    const s = await setup();
    const file = join(s.dir, 'siwc-link.txt');
    expect(readFileSync(file, 'utf8').trim()).toBe(s.started.url);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(s.logs.join('\n')).toMatch(/cat \S*siwc-link\.txt/);
    expect(s.logs.join('\n')).not.toContain(s.state);
    await get(s.port, `/auth/callback?state=${s.state}&error=access_denied`);
    await s.started.done;
    expect(existsSync(file)).toBe(false);
  });
  it('prints a heartbeat while waiting, and the link file is removed on expiry', async () => {
    const s = await setup({ ttlMs: 300, heartbeatMs: 50 });
    expect(await s.started.done).toBe('expired');
    expect(s.logs.some(l => /^Still waiting for the browser sign-in \(\d+s left\)\. Click Continue on the OpenAI page\.$/.test(l))).toBe(true);
    expect(existsSync(join(s.dir, 'siwc-link.txt'))).toBe(false);
  });
  it('NO captured log line contains code, state, nonce, verifier, tokens, sub, email or raw query strings', async () => {
    const s = await setup();
    await get(s.port, `/auth/callback?state=wrong-state&code=SECRET-CODE&client_id=oaiapp_issued`);
    await get(s.port, `/auth/callback?state=${s.state}&code=SECRET-CODE&client_id=oaiapp_issued&error_description=raw-description-text`);
    expect(await s.started.done).toBe('ready');
    const text = s.logs.join('\n');
    const verifier = String((s.fetcher.mock.calls[0]![1]!.body as URLSearchParams).get('code_verifier'));
    for (const secret of [...SECRETS, s.state, s.nonce, verifier, 'wrong-state', 'state=', 'code=', '?state']) expect(text, secret).not.toContain(secret);
    expect(verifier.length).toBeGreaterThan(10);
    expect(text).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
  });
});

describe('Responses diagnostics', () => {
  it('finds the assistant message even when a reasoning item precedes it', async () => {
    const s = await setup();
    await get(s.port, `/auth/callback?state=${s.state}&code=c&client_id=oaiapp_issued`);
    await s.started.done;
    const completed = { type: 'response.completed', response: { status: 'completed', output: [{ type: 'reasoning', summary: [] },
      { type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'hello' }] }] } };
    const t = vi.fn<typeof fetch>(async () => new Response(`data: ${JSON.stringify(completed)}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } }));
    const r = await new Responses(t, s.rt.sessions).complete(m => ({ model: m }), { model: 'm' });
    expect(r).toEqual({ status: 'completed', text: 'hello' });
  });
  describe('a 200 reply without an event-stream media type is read, not rejected blindly', () => {
    const completed = { status: 'completed', output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'hi' }] }] };
    const run = async (make: () => Response) => {
      const s = await setup();
      await get(s.port, `/auth/callback?state=${s.state}&code=c&client_id=oaiapp_issued`);
      await s.started.done;
      const logs: string[] = [];
      const r = await new Responses(vi.fn<typeof fetch>(async () => make()), s.rt.sessions, 5000, l => logs.push(l)).complete(m => ({ model: m }), { model: 'm' });
      return { r, logs };
    };
    it('SSE body with a wrong or missing media type is still parsed', async () => {
      const { r } = await run(() => new Response(`data: ${JSON.stringify({ type: 'response.completed', response: completed })}\n\n`));
      expect(r).toEqual({ status: 'completed', text: 'hi' });
    });
    it('a plain JSON Response object (stream flag ignored) is accepted', async () => {
      const { r } = await run(() => new Response(JSON.stringify(completed), { headers: { 'Content-Type': 'application/json' } }));
      expect(r).toEqual({ status: 'completed', text: 'hi' });
    });
    it('a JSON error body surfaces only the sanitised code and param', async () => {
      const { r, logs } = await run(() => new Response(JSON.stringify({ error: { code: 'subscription_sharing_unsupported_capability', param: 'text.format', message: 'raw text SECRET' } }), { headers: { 'Content-Type': 'application/json' } }));
      expect(r).toEqual({ status: 'unsupported' });
      expect(logs.join('\n')).not.toContain('SECRET');
    });
    it('an unknown JSON shape is described by key names only; an HTML body by its kind', async () => {
      const a = await run(() => new Response(JSON.stringify({ foo: 1, bar: { secret: 'S3CRET' } }), { headers: { 'Content-Type': 'application/json' } }));
      expect(a.r).toEqual({ status: 'failed' });
      expect(a.logs.join('\n')).toContain('json-keys=foo,bar');
      expect(a.logs.join('\n')).not.toContain('S3CRET');
      const b = await run(() => new Response('<html>SECRET</html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
      expect(b.logs.join('\n')).toContain('not-event-stream:text/html:body=html');
      expect(b.logs.join('\n')).not.toContain('SECRET');
    });
  });
  it('logs HTTP status and request id for a failing /v1/responses call, no body', async () => {
    const s = await setup();
    await get(s.port, `/auth/callback?state=${s.state}&code=c&client_id=oaiapp_issued`);
    await s.started.done;
    const logs: string[] = [];
    const t = vi.fn<typeof fetch>(async () => new Response('{"detail":"raw-description-text"}', { status: 429, headers: { 'x-request-id': 'req_9' } }));
    expect(await new Responses(t, s.rt.sessions, 5000, l => logs.push(l)).complete(m => ({ model: m }), { model: 'm' })).toEqual({ status: 'quota' });
    expect(logs).toEqual(['/v1/responses failed: HTTP 429 request-id=req_9.']);
  });
});
