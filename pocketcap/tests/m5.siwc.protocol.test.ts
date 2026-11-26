import { expect, it, vi } from 'vitest';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { CallbackAttempt } from '../scripts/siwc/boundary.ts';
import { authorizationUrl, SessionManager, AUTH } from '../scripts/siwc/session.ts';
import { Responses } from '../scripts/siwc/responses.ts';
const facts = { verdict: 'YES', reasonCode: 'WITHIN_SAFE_SPEND', amountCents: 100, currency: 'EUR', categoryId: 'private label', safeBeforeCents: 1000, safeAfterCents: 900, preExistingShortfallCents: 0, projectedShortfallCents: 0, goalImpactCents: 0, dataMode: 'KEYLESS_FIXTURE' };
const reply = (o: unknown) => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
const callback = (a: CallbackAttempt) => `/auth/callback?state=${a.state}&code=code&client_id=oaiapp_test`;
async function fixture(patch: Record<string, unknown> = {}, tokenPatch = {}) {
  const a = new CallbackAttempt(5198);
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  const jwt = await new SignJWT({ nonce: a.nonce, ...patch }).setProtectedHeader({ alg: 'RS256' })
    .setIssuer(typeof patch.iss === 'string' ? patch.iss : AUTH).setAudience(typeof patch.aud === 'string' ? patch.aud : 'oaiapp_test')
    .setSubject('local-sub').setExpirationTime(typeof patch.exp === 'number' ? patch.exp : '5m').sign(privateKey);
  const transport = vi.fn<typeof fetch>(async url => {
    if (String(url).endsWith('/oauth/token')) return reply({ token_type: 'Bearer', access_token: 'ephemeral-access', refresh_token: 'ephemeral-refresh', expires_in: 300, scope: 'resource.invoke chatgpt.tokens.use.direct', id_token: jwt, ...tokenPatch });
    if (String(url).endsWith('/jwks.json')) return reply({ keys: [jwk] });
    throw new Error('unexpected route');
  });
  const manager = new SessionManager(transport);
  return { a, manager, transport };
}
it('builds exact dynamic and issued requests without identity hints', () => {
  const a = new CallbackAttempt(5198);
  const dynamic = new URL(authorizationUrl(a, 'urn:uuid:11111111-2222-4333-8444-555555555555'));
  expect(dynamic.origin).toBe(AUTH);
  expect(dynamic.searchParams.get('client_id')).toBe('dynamic_agent_client');
  expect(dynamic.searchParams.get('code_challenge_method')).toBe('S256');
  expect(dynamic.searchParams.get('nonce')).toBe(a.nonce);
  expect(new URL(authorizationUrl(new CallbackAttempt(5198, 'oaiapp_test'), 'urn:uuid:11111111-2222-4333-8444-555555555555')).searchParams.has('agent_name_hint')).toBe(false);
  expect(dynamic.href).not.toMatch(/login_hint|id_token_hint/);
});
it('invalid callbacks do not consume or exchange; replay does not exchange', async () => {
  const { a, manager, transport } = await fixture();
  await manager.connect(a, 'GET', '127.0.0.1:5198', callback(a).replace(a.state, 'wrong'));
  expect(transport).not.toHaveBeenCalled();
  expect(await manager.connect(a, 'GET', '127.0.0.1:5198', callback(a))).toEqual({ status: 'ready' });
  const count = transport.mock.calls.length;
  await manager.connect(a, 'GET', '127.0.0.1:5198', callback(a));
  expect(transport.mock.calls.length).toBe(count);
  expect(JSON.stringify(manager.capability())).not.toMatch(/access|refresh|sub|token/);
  expect(await manager.disconnect()).toBe('unknown');
  expect(manager.capability()).toEqual({ status: 'disconnected' });
});
it.each([{ iss: 'https://wrong.test' }, { aud: 'wrong' }, { nonce: 'wrong' }, { exp: 1 }])('rejects signed claim mismatch %j', async patch => {
  const { a, manager } = await fixture(patch);
  expect((await manager.connect(a, 'GET', '127.0.0.1:5198', callback(a))).status).toBe('invalid');
  expect(manager.lease()).toBeUndefined();
});
it('requires plan scopes and rejects invalid token runtime shape', async () => {
  for (const patch of [{ scope: 'openid' }, { expires_in: -1 }, { token_type: 'Basic' }]) {
    const { a, manager } = await fixture({}, patch);
    await manager.connect(a, 'GET', '127.0.0.1:5198', callback(a));
    expect(manager.lease()).toBeUndefined();
  }
});
it('disconnect fences an awaited exchange', async () => {
  const { a, manager, transport } = await fixture();
  const original = transport.getMockImplementation()!;
  let release!: () => void;
  transport.mockImplementation(async (...args) => { await new Promise<void>(r => { release = r; }); return original(...args); });
  const pending = manager.connect(a, 'GET', '127.0.0.1:5198', callback(a));
  await manager.disconnect(); release(); await pending;
  expect(manager.capability().status).toBe('disconnected');
});
const completed = (text: string) => ({ type: 'response.completed', response: { status: 'completed', output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: JSON.stringify({ explanationText: text }) }] }] } });
it.each(['happy', 'html', 'failed', 'truncated', 'oversize', 'quota', 'timeout', 'redirect'])('guards fragmented stream %s and exact egress', async mode => {
  const { a, manager } = await fixture();
  await manager.connect(a, 'GET', '127.0.0.1:5198', callback(a));
  const transport = vi.fn<typeof fetch>(async (url, init) => {
    expect(init?.redirect).toBe('error');
    if (String(url).endsWith('/models')) return reply({ models: [{ visibility: 'hidden', slug: 'hidden' }, { visibility: 'list', slug: 'safe-model' }] });
    expect(String(url)).toBe('https://api.openai.com/v1/responses');
    const body = JSON.parse(String(init?.body));
    expect(Object.keys(body).sort()).toEqual(['input', 'instructions', 'model', 'store', 'stream', 'text']);
    expect(body.store).toBe(false); expect(body.stream).toBe(true);
    expect(Array.isArray(body.input) && body.input.length === 1 && body.input[0].role === 'user').toBe(true);
    expect(JSON.parse(/<<<FACTS_START>>>\n(.*)\n<<<FACTS_END>>>/s.exec(body.input[0].content)![1]!).categoryId).toBe('other');
    expect(JSON.stringify(body)).not.toMatch(/private label|ephemeral|local-sub|max_output_tokens|reasoning|"system"/);
    if (mode === 'quota') return new Response('', { status: 429 });
    if (mode === 'timeout') return new Promise(() => {});
    if (mode === 'redirect') return new Response('', { status: 302 });
    const data = mode === 'truncated' ? 'data: {}\n\n' : mode === 'oversize' ? 'x'.repeat(65537) : 'data: ' + JSON.stringify(mode === 'failed' ? { type: 'response.failed' } : completed(mode === 'html' ? '<b>safe</b>' : 'This fits your budget.')) + '\r\n\r\n';
    const bytes = new TextEncoder().encode(data);
    return new Response(new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7)); c.close(); } }), { headers: { 'Content-Type': 'text/event-stream' } });
  });
  const result = await new Responses(transport, manager, 100).explain(facts, 'en');
  if (mode === 'happy') expect(result).toEqual({ status: 'completed', text: 'This fits your budget.' });
  else expect(result).not.toHaveProperty('text');
  expect(transport).toHaveBeenCalledTimes(2);
});
it('rejects a signature from an unrelated runtime key', async () => {
  const { a, manager, transport } = await fixture();
  const other = await generateKeyPair('RS256');
  const implementation = transport.getMockImplementation()!;
  transport.mockImplementation(async (...args) => String(args[0]).endsWith('/jwks.json') ? reply({ keys: [await exportJWK(other.publicKey)] }) : implementation(...args));
  expect((await manager.connect(a, 'GET', '127.0.0.1:5198', callback(a))).status).toBe('invalid');
});
it('denial is matched, safe and makes no exchange', async () => {
  const { a, manager, transport } = await fixture();
  expect((await manager.connect(a, 'GET', '127.0.0.1:5198', `/auth/callback?state=${a.state}&error=access_denied`)).status).toBe('denied');
  expect(transport).not.toHaveBeenCalled();
});
it('rejects extra facts and non-English egress without transport', async () => {
  const { manager } = await fixture();
  const transport = vi.fn<typeof fetch>();
  const responses = new Responses(transport, manager);
  expect(await responses.explain({ ...facts, rawHistory: [] }, 'en')).toEqual({ status: 'invalid' });
  expect(await responses.explain(facts, 'fr')).toEqual({ status: 'invalid' });
  expect(transport).not.toHaveBeenCalled();
});
it.each(['no-model', 'disconnect', 'refusal', 'broken', 'prose'])('handles %s safely', async mode => {
  const { a, manager } = await fixture();
  await manager.connect(a, 'GET', '127.0.0.1:5198', callback(a));
  const transport = vi.fn<typeof fetch>(async url => {
    if (String(url).endsWith('/models')) {
      if (mode === 'disconnect') await manager.disconnect();
      return reply({ models: mode === 'no-model' ? [{ visibility: 'hidden', slug: 'safe' }] : [{ visibility: 'list', slug: 'safe' }] });
    }
    if (mode === 'broken') return new Response(new ReadableStream({ start(c) { c.error(new Error('sensitive transport details')); } }), { headers: { 'Content-Type': 'text/event-stream' } });
    return new Response('data: ' + JSON.stringify(mode === 'refusal' ? { type: 'response.refusal.done' } : completed('Buy it for €999999.')) + '\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  });
  const result = await new Responses(transport, manager).explain(facts, 'en');
  expect(result).not.toHaveProperty('text');
  expect(JSON.stringify(result)).not.toMatch(/sensitive|ephemeral|local-sub/);
  expect(result.status).toBe(({ 'no-model': 'unavailable', disconnect: 'disconnected', refusal: 'refused', broken: 'failed', prose: 'invalid' } as Record<string, string>)[mode]);
});
it('clears expiry immediately through the injected clock', async () => {
  const { a, transport } = await fixture();
  let now = Date.now();
  const manager = new SessionManager(transport, () => now);
  expect((await manager.connect(a, 'GET', '127.0.0.1:5198', callback(a))).status).toBe('ready');
  const lease = manager.lease()!;
  now += 300_001;
  expect(lease.current()).toBe(false);
  expect(manager.capability()).toEqual({ status: 'disconnected' });
  expect(manager.lease()).toBeUndefined();
});
it('disconnect during JWKS prevents publication', async () => {
  const { a, manager, transport } = await fixture();
  const implementation = transport.getMockImplementation()!;
  transport.mockImplementation(async (...args) => {
    if (String(args[0]).endsWith('/jwks.json')) await manager.disconnect();
    return implementation(...args);
  });
  await manager.connect(a, 'GET', '127.0.0.1:5198', callback(a));
  expect(manager.lease()).toBeUndefined();
});
it('rejects a valid signature with an unapproved algorithm', async () => {
  const { a, manager, transport } = await fixture();
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const jwt = await new SignJWT({ nonce: a.nonce }).setProtectedHeader({ alg: 'ES256' }).setIssuer(AUTH).setAudience('oaiapp_test').setSubject('local-sub').setExpirationTime('5m').sign(privateKey);
  transport.mockImplementation(async url => String(url).endsWith('/jwks.json') ? reply({ keys: [await exportJWK(publicKey)] }) : reply({ token_type: 'Bearer', access_token: 'ephemeral-access', expires_in: 300, scope: 'resource.invoke chatgpt.tokens.use.direct', id_token: jwt }));
  expect((await manager.connect(a, 'GET', '127.0.0.1:5198', callback(a))).status).toBe('invalid');
});
