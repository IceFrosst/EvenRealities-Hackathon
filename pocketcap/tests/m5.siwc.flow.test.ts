/** Offline tests for the owner-run SIWC flow. Mocked fetch only: no network, no real credentials, no live sign-in. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { CallbackAttempt } from '../scripts/siwc/boundary.ts';
import { ConfigStore } from '../scripts/siwc/config.ts';
import { createSiwcHandler } from '../scripts/siwc/backend.ts';
import { loadRequests, runEval } from '../scripts/siwc/evalRunner.ts';
import { preflightBind } from '../scripts/siwc/listener.ts';
import { Responses, planBody } from '../scripts/siwc/responses.ts';
import { AUTH, RESOURCE, SessionManager, authorizationUrl } from '../scripts/siwc/session.ts';
import { createRuntime } from '../scripts/siwc/runtime.ts';

const HOST = 'urn:uuid:11111111-2222-4333-8444-555555555555';
const facts = { verdict: 'YES', reasonCode: 'WITHIN_SAFE_SPEND', amountCents: 100, currency: 'EUR', categoryId: 'groceries', safeBeforeCents: 1000, safeAfterCents: 900, preExistingShortfallCents: 0, projectedShortfallCents: 0, goalImpactCents: 0, dataMode: 'SYNTHETIC_SESSION' };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
const sse = (...events: unknown[]) => new Response(events.map(e => `data: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } });
const completed = (text: string) => ({ type: 'response.completed', response: { status: 'completed', output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text }] }] } });
const freePort = () => new Promise<number>(r => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => r(p)); }); });
const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'siwc-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

async function world(port: number, tokenPatch: Record<string, unknown> = {}, claim: Record<string, unknown> = {}) {
  const attempt = (clientId?: string) => new CallbackAttempt(port, clientId);
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  const calls: { url: string; init?: RequestInit }[] = [];
  const sign = (a: CallbackAttempt, aud = 'oaiapp_issued') => new SignJWT({ nonce: a.nonce, ...claim }).setProtectedHeader({ alg: 'RS256' })
    .setIssuer(AUTH).setAudience(aud).setSubject('secret-subject').setExpirationTime('5m').sign(privateKey);
  let current!: CallbackAttempt;
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url) === AUTH + '/api/accounts/oauth/token') return json({ token_type: 'Bearer', access_token: 'secret-access', refresh_token: 'secret-refresh', expires_in: 3600, scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct', id_token: await sign(current), ...tokenPatch });
    if (String(url) === AUTH + '/.well-known/jwks.json') return json({ keys: [jwk] });
    if (String(url) === AUTH + '/.well-known/openid-configuration') return json({ issuer: AUTH, revocation_endpoint: AUTH + '/oauth/revoke-from-discovery' });
    if (String(url) === AUTH + '/oauth/revoke-from-discovery') return new Response('', { status: 200 });
    throw new Error('unexpected ' + url);
  });
  return { attempt: (c?: string) => (current = attempt(c)), fetcher, calls };
}

describe('authorization request', () => {
  it('sends exactly the documented parameters, with no hints', () => {
    const a = new CallbackAttempt(1455);
    const u = new URL(authorizationUrl(a, HOST));
    expect(u.origin + u.pathname).toBe('https://auth.openai.com/api/accounts/authorize');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      client_id: 'dynamic_agent_client', agent_name_hint: 'Two Cents', ext_agent_host_id: HOST, response_type: 'code',
      redirect_uri: 'http://127.0.0.1:1455/auth/callback', scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',
      resource: 'https://api.openai.com/v1', state: a.state, nonce: a.nonce, code_challenge: a.challenge, code_challenge_method: 'S256' });
    const again = new URL(authorizationUrl(new CallbackAttempt(1455, 'oaiapp_issued'), HOST));
    expect(again.searchParams.get('client_id')).toBe('oaiapp_issued');
    expect(again.searchParams.has('agent_name_hint')).toBe(false);
    expect(authorizationUrl(a, HOST)).not.toMatch(/localhost|login_hint|id_token_hint|client_secret/);
    expect(() => authorizationUrl(a, 'not a host id')).toThrow();
  });
});

describe('callback rules and code exchange', () => {
  it('posts the documented form (issued client id, verifier, same redirect and resource, no secret)', async () => {
    const w = await world(1455);
    const a = w.attempt();
    const m = new SessionManager(w.fetcher);
    expect(await m.connect(a, 'GET', '127.0.0.1:1455', `/auth/callback?state=${a.state}&code=the-code&client_id=oaiapp_issued&scope=x`)).toEqual({ status: 'ready' });
    const exchange = w.calls.find(c => c.url.endsWith('/oauth/token'))!;
    expect(exchange.init?.method).toBe('POST');
    expect((exchange.init?.headers as Record<string, string>)['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(Object.fromEntries(exchange.init!.body as URLSearchParams)).toEqual({ grant_type: 'authorization_code', client_id: 'oaiapp_issued', code: 'the-code',
      code_verifier: a.verifier, redirect_uri: 'http://127.0.0.1:1455/auth/callback', resource: RESOURCE });
    expect(m.registeredClientId()).toBe('oaiapp_issued');
    expect(w.calls.some(c => c.url === AUTH + '/.well-known/jwks.json')).toBe(true);
  });
  it('rejects wrong state, missing/foreign/dynamic client ids and localhost without exchange', async () => {
    const w = await world(1455);
    const m = new SessionManager(w.fetcher);
    let a = w.attempt();
    for (const target of [`/auth/callback?state=bad&code=c&client_id=oaiapp_issued`, `/auth/callback?state=${a.state}&code=c`, `/auth/callback?state=${a.state}&code=c&client_id=dynamic_agent_client`]) await m.connect(a, 'GET', '127.0.0.1:1455', target);
    await m.connect(a, 'GET', 'localhost:1455', `/auth/callback?state=${a.state}&code=c&client_id=oaiapp_issued`);
    a = w.attempt('oaiapp_issued'); // returning: a different client id is rejected, an omitted one is allowed
    await m.connect(a, 'GET', '127.0.0.1:1455', `/auth/callback?state=${a.state}&code=c&client_id=oaiapp_other`);
    expect(w.fetcher).not.toHaveBeenCalled();
    expect(await m.connect(a, 'GET', '127.0.0.1:1455', `/auth/callback?state=${a.state}&code=c`)).toEqual({ status: 'ready' });
    expect(Object.fromEntries(w.calls[0]!.init!.body as URLSearchParams).client_id).toBe('oaiapp_issued');
  });
  it('error=access_denied stops without exchange', async () => {
    const w = await world(1455);
    const a = w.attempt();
    expect((await new SessionManager(w.fetcher).connect(a, 'GET', '127.0.0.1:1455', `/auth/callback?state=${a.state}&error=access_denied`)).status).toBe('denied');
    expect(w.fetcher).not.toHaveBeenCalled();
  });
});

describe('ID token and granted scopes (jose, local JWKS fixture)', () => {
  it('requires the plan scopes in the token response even when the ID token is valid', async () => {
    for (const scope of ['openid profile email', 'openid resource.invoke', 'openid chatgpt.tokens.use.direct']) {
      const w = await world(1455, { scope });
      const a = w.attempt();
      const m = new SessionManager(w.fetcher);
      expect((await m.connect(a, 'GET', '127.0.0.1:1455', `/auth/callback?state=${a.state}&code=c&client_id=oaiapp_issued`)).status).toBe('scope_required');
      expect(m.lease()).toBeUndefined();
    }
  });
  it('rejects a wrong audience (a different issued client id)', async () => {
    const w = await world(1455);
    const a = w.attempt('oaiapp_returning'); // ID token is signed for oaiapp_issued
    const m = new SessionManager(w.fetcher);
    expect((await m.connect(a, 'GET', '127.0.0.1:1455', `/auth/callback?state=${a.state}&code=c`)).status).toBe('invalid');
    expect(m.lease()).toBeUndefined();
  });
});

describe('revocation and disconnect', () => {
  it('uses the discovery document endpoint with the documented form and confirms on HTTP 200', async () => {
    const w = await world(1455);
    const a = w.attempt(); const m = new SessionManager(w.fetcher);
    await m.connect(a, 'GET', '127.0.0.1:1455', `/auth/callback?state=${a.state}&code=c&client_id=oaiapp_issued`);
    expect(await m.disconnect()).toBe('confirmed');
    const rev = w.calls.find(c => c.url.endsWith('/oauth/revoke-from-discovery'))!;
    expect(Object.fromEntries(rev.init!.body as URLSearchParams)).toEqual({ token: 'secret-refresh', token_type_hint: 'refresh_token', client_id: 'oaiapp_issued' });
    expect(m.lease()).toBeUndefined();
  });
  it('never posts the refresh token to a foreign discovery endpoint and reports unconfirmed', async () => {
    const w = await world(1455);
    const a = w.attempt(); const base = w.fetcher.getMockImplementation()!;
    const m = new SessionManager(w.fetcher);
    await m.connect(a, 'GET', '127.0.0.1:1455', `/auth/callback?state=${a.state}&code=c&client_id=oaiapp_issued`);
    w.fetcher.mockImplementation(async (url, init) => String(url).endsWith('openid-configuration') ? json({ issuer: AUTH, revocation_endpoint: 'https://evil.test/revoke' }) : base(url, init));
    expect(await m.disconnect()).toBe('unknown');
    expect(w.calls.some(c => c.url.startsWith('https://evil.test'))).toBe(false);
  });
});

describe('no token persistence', () => {
  it('stores only host id and issued client id (0600) after a full local sign-in', async () => {
    const dir = tmp(); const port = await freePort();
    const w = await world(port);
    const logs: string[] = [];
    const config = new ConfigStore(dir);
    const rt = createRuntime({ callbackPort: port, log: l => logs.push(l), fetcher: w.fetcher, config });
    // Use the runtime's SignIn but hand it the world's attempt: the attempt is created inside, so peek its state/nonce from the printed URL.
    const started = await rt.signIn.start();
    const url = new URL(started.url);
    const a = w.attempt();
    Object.assign(a, { state: url.searchParams.get('state'), nonce: url.searchParams.get('nonce'), verifier: 'x' });
    const reply = await new Promise<{ status: number; body: string }>(res => http.get({ host: '127.0.0.1', port, path: `/auth/callback?state=${url.searchParams.get('state')}&code=c&client_id=oaiapp_issued` }, r => { let b = ''; r.on('data', c => (b += c)); r.on('end', () => res({ status: r.statusCode ?? 0, body: b })); }));
    expect(reply.status).toBe(200);
    expect(reply.body).not.toMatch(/oaiapp|code|state/);
    expect(await started.done).toBe('ready');
    const file = join(dir, 'siwc.json');
    const text = readFileSync(file, 'utf8');
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(['clientId', 'hostId']);
    expect(JSON.parse(text).clientId).toBe('oaiapp_issued');
    expect(text).not.toMatch(/secret|token|eyJ|subject/);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(readdirSync(dir)).toEqual(['siwc.json']);
    expect(logs.join('\n')).not.toMatch(/secret-/);
    expect(config.ensure().clientId).toBe('oaiapp_issued');
  });
  it('discards unknown or credential-like fields when loading', () => {
    const dir = tmp(); writeFileSync(join(dir, 'siwc.json'), JSON.stringify({ hostId: HOST, clientId: 'oaiapp_ok', access_token: 'leak', email: 'a@b.c' }));
    const c = new ConfigStore(dir).ensure();
    expect(c).toEqual({ hostId: HOST, clientId: 'oaiapp_ok' });
    expect(readFileSync(join(dir, 'siwc.json'), 'utf8')).not.toMatch(/leak|a@b\.c/);
  });
  it('preflight binds and releases 127.0.0.1 without any fetch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const port = await freePort();
    expect(await preflightBind(port)).toEqual({ ok: true });
    const holder = net.createServer(); await new Promise<void>(r => holder.listen(port, '127.0.0.1', r));
    expect(await preflightBind(port)).toEqual({ ok: false, code: 'EADDRINUSE' });
    holder.close();
    expect(fetchSpy).not.toHaveBeenCalled(); fetchSpy.mockRestore();
  });
});

async function connected(extra?: (url: string, init?: RequestInit) => Response | Promise<Response> | undefined) {
  const w = await world(1455); const a = w.attempt(); const m = new SessionManager(w.fetcher);
  await m.connect(a, 'GET', '127.0.0.1:1455', `/auth/callback?state=${a.state}&code=c&client_id=oaiapp_issued`);
  const calls: { url: string; init?: RequestInit }[] = [];
  const transport = vi.fn<typeof fetch>(async (url, init) => { calls.push({ url: String(url), init }); const r = await extra?.(String(url), init); if (r) return r; if (String(url) === RESOURCE + '/models') return json({ models: [{ slug: 'plan-model', display_name: 'P', visibility: 'list' }] }); throw new Error('unexpected'); });
  return { m, transport, calls };
}

describe('Responses contract', () => {
  it('sends the documented request: bearer, store false, stream true, array input, instructions, no unsupported fields', async () => {
    const { m, transport, calls } = await connected(url => url.endsWith('/responses') ? sse(completed(JSON.stringify({ explanationText: 'This fits your budget.' }))) : undefined);
    const result = await new Responses(transport, m).explain(facts, 'en');
    expect(result).toEqual({ status: 'completed', text: 'This fits your budget.' });
    expect(calls.map(c => c.url)).toEqual([RESOURCE + '/models', RESOURCE + '/responses']);
    for (const c of calls) { expect((c.init!.headers as Record<string, string>).Authorization).toBe('Bearer secret-access'); expect(c.init!.redirect).toBe('error'); }
    const body = JSON.parse(String(calls[1]!.init!.body));
    expect(Object.keys(body).sort()).toEqual(['input', 'instructions', 'model', 'store', 'stream', 'text']);
    expect(body).toMatchObject({ model: 'plan-model', store: false, stream: true });
    expect(typeof body.instructions).toBe('string');
    expect(body.input).toHaveLength(1);
    expect(body.input[0].role).toBe('user');
    for (const banned of ['max_output_tokens', 'reasoning', 'previous_response_id', 'metadata', 'user', 'temperature']) expect(body).not.toHaveProperty(banned);
  });
  it('maps documented usage-limit stream errors without publishing text', async () => {
    for (const [code, status] of [['subscription_sharing_usage_limit_exceeded', 'quota'], ['subscription_sharing_user_not_eligible', 'forbidden'], ['other', 'failed']] as const) {
      const { m, transport } = await connected(url => url.endsWith('/responses') ? sse({ type: 'response.failed', response: { error: { code } } }) : undefined);
      expect(await new Responses(transport, m).explain(facts, 'en')).toEqual({ status });
    }
    const { m, transport } = await connected(url => url.endsWith('/responses') ? new Response('{"detail":"x"}', { status: 429 }) : undefined);
    expect(await new Responses(transport, m).explain(facts, 'en')).toEqual({ status: 'quota' });
  });
  it('planBody moves the system item to instructions and refuses odd shapes', () => {
    expect(planBody({ input: [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }], text: { a: 1 } }, 'm')).toEqual({ model: 'm', store: false, stream: true, instructions: 's', input: [{ role: 'user', content: 'u' }], text: { a: 1 } });
    expect(() => planBody({ input: [{ role: 'user', content: 'u' }] }, 'm')).toThrow();
  });
});

describe('local backend HTTP boundary', () => {
  async function serve(explainReply?: Response) {
    const { m, transport } = await connected(url => url.endsWith('/responses') ? (explainReply ?? sse(completed(JSON.stringify({ explanationText: 'This fits your budget.' })))) : undefined);
    const responses = new Responses(transport, m);
    const dir = tmp(); const port = await freePort();
    const rt = createRuntime({ callbackPort: await freePort(), log: () => {}, fetcher: transport, config: new ConfigStore(dir) });
    let origin = '';
    const handler = createSiwcHandler({ sessions: m, responses, signIn: rt.signIn, origin: () => origin, log: () => {} });
    const server = http.createServer((req, res) => void handler(req, res).then(h => { if (!h) { res.writeHead(404); res.end(); } }));
    await new Promise<void>(r => server.listen(port, '127.0.0.1', r)); origin = `http://127.0.0.1:${port}`;
    const send = (method: string, path: string, headers: Record<string, string>, body?: string) => new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>(res => {
      const req = http.request({ host: '127.0.0.1', port, method, path, headers }, r => { let b = ''; r.on('data', c => (b += c)); r.on('end', () => res({ status: r.statusCode ?? 0, headers: r.headers, body: b })); });
      req.end(body);
    });
    return { send, origin, close: () => server.close(), transport };
  }
  it('answers status only with exact Host, marker and (if sent) exact Origin; never CORS', async () => {
    const s = await serve(); const host = new URL(s.origin).host;
    const ok = await s.send('GET', '/__siwc/status', { host, 'x-two-cents-siwc': '1' });
    expect(ok.status).toBe(200); expect(JSON.parse(ok.body)).toEqual({ mode: 'chatgpt-local', status: 'ready', signInPending: false });
    expect(Object.keys(ok.headers).filter(h => h.startsWith('access-control'))).toEqual([]);
    expect((await s.send('GET', '/__siwc/status', { host, 'x-two-cents-siwc': '1', origin: 'https://evil.test' })).status).toBe(403);
    expect((await s.send('GET', '/__siwc/status', { host })).status).toBe(403);
    expect((await s.send('GET', '/__siwc/status', { host: 'localhost:' + new URL(s.origin).port, 'x-two-cents-siwc': '1' })).status).toBe(403);
    s.close();
  });
  it('explains only after consent with the exact body shape; rejects foreign origin, simple content types, extra fields and large bodies', async () => {
    const s = await serve(); const host = new URL(s.origin).host;
    const h = { host, origin: s.origin, 'x-two-cents-siwc': '1', 'content-type': 'application/json' };
    const good = await s.send('POST', '/__siwc/explain', h, JSON.stringify({ consent: true, facts }));
    expect(JSON.parse(good.body)).toEqual({ status: 'completed', text: 'This fits your budget.' });
    const bad = (headers: Record<string, string>, body: string) => s.send('POST', '/__siwc/explain', headers, body).then(r => r.status);
    expect(await bad({ ...h, origin: 'https://evil.test' }, JSON.stringify({ consent: true, facts }))).toBe(403);
    expect(await bad({ ...h, 'content-type': 'text/plain' }, JSON.stringify({ consent: true, facts }))).toBe(403);
    expect(await bad(h, JSON.stringify({ facts }))).toBe(400);
    expect(await bad(h, JSON.stringify({ consent: false, facts }))).toBe(400);
    expect(await bad(h, JSON.stringify({ consent: true, facts, transcript: 'groceries 100' }))).toBe(400);
    expect(await bad(h, 'x'.repeat(5000))).toBe(413);
    const withExtra = await s.send('POST', '/__siwc/explain', h, JSON.stringify({ consent: true, facts: { ...facts, rawHistory: [] } }));
    expect(JSON.parse(withExtra.body)).toEqual({ status: 'invalid' });
    expect(s.transport).toHaveBeenCalledTimes(2); // models + responses, only for the one valid request
    s.close();
  });
  it('disconnect drops access and a later explain is refused locally', async () => {
    const s = await serve(); const host = new URL(s.origin).host;
    const h = { host, origin: s.origin, 'x-two-cents-siwc': '1', 'content-type': 'application/json' };
    expect(JSON.parse((await s.send('POST', '/__siwc/disconnect', h, '{}')).body).status).toBe('disconnected');
    expect(JSON.parse((await s.send('POST', '/__siwc/explain', h, JSON.stringify({ consent: true, facts }))).body)).toEqual({ status: 'reauth' });
    s.close();
  });
});

describe('holdout eval runner', () => {
  const MODEL_INPUT = resolve(import.meta.dirname, '../../tools/matcher-ab-phase2/model-input.json');
  const clarify = { action: 'CLARIFY', amountCents: null, amountSpan: null, categoryId: null, candidateCategoryIds: null, itemCategoryId: null, correctionConflict: false, clarifyReason: 'AMOUNT' };
  it('builds only the holdout contract: transcripts and allowed category ids, plan-shaped bodies', async () => {
    const reqs = loadRequests(MODEL_INPUT);
    expect(reqs).toHaveLength(360);
    const bodies: Record<string, any>[] = [];
    const { m, transport } = await connected((url, init) => { if (url.endsWith('/responses')) { bodies.push(JSON.parse(String(init!.body))); return sse(completed(JSON.stringify(clarify))); } return undefined; });
    const { metrics } = await runEval({ reqs: reqs.slice(0, 3), responses: new Responses(transport, m), model: 'plan-model', concurrency: 1, timeoutMs: 5000 });
    expect(metrics.valid).toBe(3);
    for (const [i, b] of bodies.entries()) {
      expect(b.input).toHaveLength(1);
      expect(b.input[0].content).toContain(JSON.stringify(reqs[i]!.transcript));
      expect(b.input[0].content).toContain(JSON.stringify(reqs[i]!.allowed));
      expect(JSON.stringify(b)).not.toMatch(/max_output_tokens|reasoning|"role":"system"/);
    }
  });
  it('writes predictions that tools/matcher-ab-phase2/tools/score.mjs accepts without invalid entries', async () => {
    const reqs = loadRequests(MODEL_INPUT);
    const { m, transport } = await connected(url => url.endsWith('/responses') ? sse(completed(JSON.stringify(clarify))) : undefined);
    const { predictions, metrics } = await runEval({ reqs, responses: new Responses(transport, m), model: 'plan-model', concurrency: 2, timeoutMs: 5000 });
    expect(metrics).toMatchObject({ requested: 360, attempted: 360, valid: 360, stoppedBy: null });
    expect(metrics.cases).toHaveLength(360);
    expect(predictions.map(p => p.id)).toEqual(reqs.map(r => r.id));
    const dir = tmp(); const file = join(dir, 'predictions.json');
    writeFileSync(file, JSON.stringify({ label: 'plan-model-siwc-plan', predictions }, null, 2) + '\n');
    const root = resolve(import.meta.dirname, '../..');
    execFileSync('node', ['tools/matcher-ab-phase2/tools/score.mjs', '--out', join(dir, 'score'), '--predictions', file, '--label', 'SIWC'], { cwd: root, stdio: 'pipe' });
    const scored = JSON.parse(readFileSync(join(dir, 'score', 'SIWC.metrics.json'), 'utf8'));
    expect(scored.invalidPredictions).toEqual([]);
    expect(scored.unknownPredictionIds).toEqual([]);
    expect(scored.overall.n).toBe(360);
    expect(existsSync(join(dir, 'score', 'SIWC.summary.md'))).toBe(true);
  });
  it('stops on a quota error, never retries and keeps unanswered cases out of the file', async () => {
    const reqs = loadRequests(MODEL_INPUT).slice(0, 6);
    let n = 0;
    const { m, transport, calls } = await connected(url => { if (!url.endsWith('/responses')) return undefined; return ++n === 3 ? new Response('{}', { status: 429 }) : sse(completed(JSON.stringify(clarify))); });
    const { predictions, metrics } = await runEval({ reqs, responses: new Responses(transport, m), model: 'plan-model', concurrency: 1, timeoutMs: 5000 });
    expect(metrics.stoppedBy).toBe('quota');
    expect(metrics.attempted).toBe(3);
    expect(predictions).toHaveLength(2);
    expect(calls.filter(c => c.url.endsWith('/responses'))).toHaveLength(3);
  });
  it('records per-case latency and keeps going after a per-case failure', async () => {
    const reqs = loadRequests(MODEL_INPUT).slice(0, 3);
    let n = 0; let t = 0;
    const { m, transport } = await connected(url => { if (!url.endsWith('/responses')) return undefined; return ++n === 2 ? sse(completed('not json')) : sse(completed(JSON.stringify(clarify))); });
    const { predictions, metrics } = await runEval({ reqs, responses: new Responses(transport, m), model: 'plan-model', concurrency: 1, timeoutMs: 5000, now: () => (t += 10) });
    expect(metrics).toMatchObject({ attempted: 3, valid: 2, invalidOutput: 1, stoppedBy: null });
    expect(metrics.cases.map(c => c.latencyMs)).toEqual([10, 10, 10]);
    expect(predictions[1]).toMatchObject({ id: reqs[1]!.id, action: 'CLARIFY', error: 'bad json' });
  });
});
