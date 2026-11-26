import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { DailyCap } from '../src/index.ts';
import type { Env } from '../src/index.ts';
import { ORIGIN, makeEnv, post } from './helpers.ts';

afterEach(() => vi.restoreAllMocks());

const REDIRECT = 'https://w.test/?etherfi=callback';
const VERIFIER = 'a'.repeat(43);
const TOKEN = 'tok_SECRET_abcdefghijkl';
const tokenBody = (o: Record<string, unknown> = {}) => ({ clientId: 'cid1', code: 'code123', codeVerifier: VERIFIER, redirectUri: REDIRECT, ...o });

function envWithStore(over: Partial<Env> = {}) {
  const store = new Map<string, string>();
  const ns = {
    idFromName: () => ({}),
    get: () => ({
      fetch: async (url: string, init: RequestInit) => {
        const path = new URL(url).pathname;
        const b = JSON.parse(init.body as string);
        if (path === '/hit') return Response.json({ allowed: true });
        const k = b.redirectUri as string;
        if (path === '/client/put' && !store.has(k)) store.set(k, b.clientId);
        return Response.json({ clientId: store.get(k) ?? null });
      },
    }),
  } as unknown as DurableObjectNamespace;
  return { env: makeEnv({ DAILY_CAP: ns, ...over }), store };
}
const run = (req: Request, env: Env) => worker.fetch(req, env);

const tokenOk = (o: Record<string, unknown> = {}) => Response.json({
  access_token: TOKEN, token_type: 'Bearer', scope: 'balances:read', expires_in: 3600, refresh_token: 'REFRESH_SECRET', ...o,
});

describe('register', () => {
  it('registers once per redirect URI and caches', async () => {
    const { env } = envWithStore();
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ client_id: 'cid1' }, { status: 201 }));
    const r1 = await run(post('/v1/etherfi/register', { redirectUri: REDIRECT }), env);
    expect(r1.status).toBe(200);
    expect(await r1.json()).toEqual({ clientId: 'cid1' });
    const r2 = await run(post('/v1/etherfi/register', { redirectUri: REDIRECT }), env);
    expect(await r2.json()).toEqual({ clientId: 'cid1' });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('https://mcp.ether.fi/oauth2/register');
    expect(JSON.parse((init as RequestInit).body as string)).toMatchObject({
      redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', scope: 'balances:read',
    });
  });
  it.each([
    ['http non-local', 'http://app.example/cb'],
    ['unlisted https origin', 'https://evil.example/cb'],
    ['custom scheme', 'twocents://cb'],
    ['fragment', 'https://app.example/#x'],
    ['credentials', 'https://u:p@app.example/'],
    ['http localhost not in list', 'http://localhost:9999/'],
    ['http 127.0.0.1 not in list', 'http://127.0.0.1:8081/'],
    ['not a string', 5],
  ])('rejects %s', async (_n, redirectUri) => {
    const { env } = envWithStore();
    const f = vi.spyOn(globalThis, 'fetch');
    const res = await run(post('/v1/etherfi/register', { redirectUri }), env);
    expect(res.status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
  it('allows listed https origin and listed localhost dev origin', async () => {
    const { env } = envWithStore({ ALLOWED_ORIGINS: `${ORIGIN},http://localhost:8081,http://127.0.0.1:8081` });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ client_id: 'c' }));
    for (const u of [`${ORIGIN}/?etherfi=callback`, 'http://localhost:8081/?etherfi=callback', 'http://127.0.0.1:8081/']) {
      expect((await run(post('/v1/etherfi/register', { redirectUri: u }), env)).status).toBe(200);
    }
  });
  it('rejects extra keys, bad upstream, and does not echo upstream body', async () => {
    const { env } = envWithStore();
    expect((await run(post('/v1/etherfi/register', { redirectUri: REDIRECT, x: 1 }), env)).status).toBe(400);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('UPSTREAM_LEAK', { status: 500 }));
    const res = await run(post('/v1/etherfi/register', { redirectUri: REDIRECT }), env);
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain('UPSTREAM_LEAK');
  });
  it('504 on timeout', async () => {
    const { env } = envWithStore();
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(Object.assign(new Error('t'), { name: 'TimeoutError' }));
    expect((await run(post('/v1/etherfi/register', { redirectUri: REDIRECT }), env)).status).toBe(504);
  });
});

describe('DailyCap DO client cache', () => {
  it('put-if-absent returns first winner', async () => {
    const m = new Map<string, unknown>();
    const d = new DailyCap({ storage: { get: async (k: string) => m.get(k), put: async (k: string, v: unknown) => { m.set(k, v); } } } as unknown as DurableObjectState);
    const call = async (p: string, b: unknown) => (await (await d.fetch(new Request(`https://cap${p}`, { method: 'POST', body: JSON.stringify(b) }))).json()) as { clientId: string | null };
    expect((await call('/client/get', { redirectUri: 'u' })).clientId).toBeNull();
    expect((await call('/client/put', { redirectUri: 'u', clientId: 'a' })).clientId).toBe('a');
    expect((await call('/client/put', { redirectUri: 'u', clientId: 'b' })).clientId).toBe('a');
  });
});

describe('token', () => {
  it('exchanges and returns only accessToken/expiresIn (refresh token dropped)', async () => {
    const { env } = envWithStore();
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(tokenOk());
    const res = await run(post('/v1/etherfi/token', tokenBody()), env);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ accessToken: TOKEN, expiresIn: 3600 });
    expect(text).not.toContain('REFRESH_SECRET');
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('https://mcp.ether.fi/oauth2/token');
    const p = new URLSearchParams((init as RequestInit).body as string);
    expect(Object.fromEntries(p)).toEqual({
      grant_type: 'authorization_code', client_id: 'cid1', code: 'code123', code_verifier: VERIFIER,
      redirect_uri: REDIRECT, resource: 'https://mcp.ether.fi/mcp',
    });
  });
  it.each([
    ['extra scope', { scope: 'balances:read offline_access' }],
    ['other scope', { scope: 'transfers:write' }],
    ['missing scope', { scope: undefined }],
    ['empty scope', { scope: '' }],
  ])('rejects %s with 403', async (_n, o) => {
    const { env } = envWithStore();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(tokenOk(o));
    const res = await run(post('/v1/etherfi/token', tokenBody()), env);
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain(TOKEN);
  });
  it('rejects non-Bearer, missing expiry, bad token', async () => {
    const { env } = envWithStore();
    for (const o of [{ token_type: 'DPoP' }, { expires_in: undefined }, { expires_in: -1 }, { access_token: 'x y' }]) {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(tokenOk(o));
      expect((await run(post('/v1/etherfi/token', tokenBody()), env)).status).toBe(502);
    }
  });
  it('clamps expiresIn; maps upstream 400 to token_rejected without echo', async () => {
    const { env } = envWithStore();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(tokenOk({ expires_in: 10 ** 9 }));
    expect(await (await run(post('/v1/etherfi/token', tokenBody()), env)).json()).toEqual({ accessToken: TOKEN, expiresIn: 86400 });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"error_description":"LEAK"}', { status: 400 }));
    const res = await run(post('/v1/etherfi/token', tokenBody()), env);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'token_rejected' });
  });
  it.each([
    ['short verifier', { codeVerifier: 'abc' }],
    ['bad redirect', { redirectUri: 'https://evil.example/' }],
    ['missing code', { code: undefined }],
    ['extra key', { extra: 1 }],
    ['bad clientId', { clientId: 'a b' }],
  ])('validates %s', async (_n, o) => {
    const { env } = envWithStore();
    const f = vi.spyOn(globalThis, 'fetch');
    expect((await run(post('/v1/etherfi/token', tokenBody(o)), env)).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
  it('504 on timeout', async () => {
    const { env } = envWithStore();
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(Object.assign(new Error('t'), { name: 'TimeoutError' }));
    expect((await run(post('/v1/etherfi/token', tokenBody()), env)).status).toBe(504);
  });
});

// ---- balance ----
const acct = {
  hasVault: true, accountLabel: 'Main LABEL', address: '0xADDRESS', currency: 'USD', totalBalance: '1234.56',
  availableBalance: '1000', creditLimit: '500.5', borrowed: '0', tradingPositionsIncluded: false,
};
const tool = (ann: unknown) => ({ name: 'get_main_account', annotations: ann });
const rpcRes = (id: unknown, result: unknown, extra: HeadersInit = {}) =>
  Response.json({ jsonrpc: '2.0', id, result }, { headers: extra });

function mcpMock(opts: { ann?: unknown; account?: unknown; sse?: boolean; callResult?: unknown } = {}) {
  const ann = 'ann' in opts ? opts.ann : { readOnlyHint: true, destructiveHint: false };
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (_u, init) => {
    const body = JSON.parse((init as RequestInit).body as string);
    switch (body.method) {
      case 'initialize': return rpcRes(body.id, { protocolVersion: '2025-06-18', capabilities: {} }, { 'mcp-session-id': 'sess1' });
      case 'notifications/initialized': return new Response(null, { status: 202 });
      case 'tools/list': return rpcRes(body.id, { tools: [tool(ann)] });
      case 'tools/call': {
        const result = opts.callResult ?? { structuredContent: opts.account ?? acct, content: [] };
        if (opts.sse) return new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: body.id, result })}\n\n`, { headers: { 'content-type': 'text/event-stream' } });
        return rpcRes(body.id, result);
      }
    }
    return new Response('x', { status: 500 });
  });
}
const bal = (env: Env, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }) =>
  run(post('/v1/etherfi/balance', '', headers), env);

describe('balance', () => {
  it('returns only the allowlisted fields and follows the MCP handshake', async () => {
    const f = mcpMock();
    const res = await bal(envWithStore().env);
    expect(res.status).toBe(200);
    const text = await res.text();
    const out = JSON.parse(text);
    expect(Object.keys(out).sort()).toEqual(['availableBalance', 'borrowed', 'creditLimit', 'currency', 'fetchedAt', 'hasVault', 'totalBalance', 'tradingPositionsIncluded']);
    expect(out).toMatchObject({ hasVault: true, currency: 'USD', totalBalance: '1234.56', tradingPositionsIncluded: false });
    expect(Number.isNaN(Date.parse(out.fetchedAt))).toBe(false);
    expect(text).not.toMatch(/0xADDRESS|LABEL/);
    const methods = f.mock.calls.map(([, i]) => JSON.parse((i as RequestInit).body as string).method);
    expect(methods).toEqual(['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
    for (const [u, i] of f.mock.calls) {
      expect(u).toBe('https://mcp.ether.fi/mcp');
      expect(((i as RequestInit).headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    }
    const last = f.mock.calls[3]![1] as RequestInit;
    expect((last.headers as Record<string, string>)['mcp-session-id']).toBe('sess1');
    expect(JSON.parse(last.body as string).params).toEqual({ name: 'get_main_account', arguments: {} });
  });
  it('parses SSE responses', async () => {
    mcpMock({ sse: true });
    expect((await bal(envWithStore().env)).status).toBe(200);
  });
  it('falls back to JSON text content', async () => {
    mcpMock({ callResult: { content: [{ type: 'text', text: JSON.stringify(acct) }] } });
    expect((await bal(envWithStore().env)).status).toBe(200);
  });
  it.each([
    ['readOnlyHint false', { readOnlyHint: false, destructiveHint: false }],
    ['destructiveHint true', { readOnlyHint: true, destructiveHint: true }],
    ['destructiveHint absent', { readOnlyHint: true }],
    ['no annotations', undefined],
  ])('502 and no tools/call when %s', async (_n, ann) => {
    const f = mcpMock({ ann });
    const res = await bal(envWithStore().env);
    expect(res.status).toBe(502);
    const methods = f.mock.calls.map(([, i]) => JSON.parse((i as RequestInit).body as string).method);
    expect(methods).not.toContain('tools/call');
  });
  it.each([
    ['float number', { totalBalance: 12.5 }],
    ['exponent', { totalBalance: '1e5' }],
    ['negative borrowed', { borrowed: '-1' }],
    ['empty', { availableBalance: '' }],
    ['NaN', { creditLimit: 'NaN' }],
    ['comma', { totalBalance: '1,000.00' }],
    ['too long', { totalBalance: '1'.repeat(19) }],
    ['hasVault string', { hasVault: 'true' }],
    ['bad currency', { currency: 'US D' }],
    ['missing field', { tradingPositionsIncluded: undefined }],
  ])('502 on invalid %s', async (_n, o) => {
    mcpMock({ account: { ...acct, ...o } });
    const res = await bal(envWithStore().env);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'upstream_error' });
  });
  it('401 without/with malformed bearer, no upstream call', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    const { env } = envWithStore();
    expect((await bal(env, {})).status).toBe(401);
    expect((await bal(env, { authorization: 'Basic abc' })).status).toBe(401);
    expect((await bal(env, { authorization: 'Bearer a b' })).status).toBe(401);
    expect(f).not.toHaveBeenCalled();
  });
  it('maps upstream 401 to token_rejected, other failures to 502 without echo', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('LEAK', { status: 401 }));
    const r = await bal(envWithStore().env);
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({ error: 'token_rejected' });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('LEAK', { status: 500 }));
    const r2 = await bal(envWithStore().env);
    expect(r2.status).toBe(502);
    expect(await r2.text()).not.toContain('LEAK');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ jsonrpc: '2.0', id: 1, error: { code: -1, message: 'LEAK' } }));
    const r3 = await bal(envWithStore().env);
    expect(r3.status).toBe(502);
    expect(await r3.text()).not.toContain('LEAK');
  });
  it('isError tool result -> 502', async () => {
    mcpMock({ callResult: { isError: true, content: [{ type: 'text', text: 'LEAK' }] } });
    expect((await bal(envWithStore().env)).status).toBe(502);
  });
  it('timeouts -> 504, with ~4s per-request signal', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockRejectedValue(Object.assign(new Error('t'), { name: 'TimeoutError' }));
    expect((await bal(envWithStore().env)).status).toBe(504);
    expect((f.mock.calls[0]![1] as RequestInit).signal).toBeInstanceOf(AbortSignal);
  });
  it('actually aborts a hung upstream', async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(globalThis, 'fetch').mockImplementation((_u, init) => new Promise((_res, rej) => {
        (init as RequestInit).signal!.addEventListener('abort', () => rej((init as RequestInit).signal!.reason));
      }));
      const p = bal(envWithStore().env);
      await vi.advanceTimersByTimeAsync(4100);
      expect((await p).status).toBe(504);
    } finally { vi.useRealTimers(); }
  });
});

describe('gates, CORS, privacy', () => {
  it('rate limit and daily cap apply', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    const rl = makeEnv({ RATE_LIMITER: { limit: async () => ({ success: false }) } });
    expect((await run(post('/v1/etherfi/register', { redirectUri: REDIRECT }), rl)).status).toBe(429);
    expect((await bal(rl)).status).toBe(429);
    const capped = makeEnv({ capAllowed: false });
    expect((await run(post('/v1/etherfi/token', tokenBody()), capped)).status).toBe(429);
    expect((await bal(capped)).status).toBe(429);
    expect(f).not.toHaveBeenCalled();
  });
  it('CORS: allowed origin echoed, unknown origin 403, preflight allows authorization', async () => {
    const { env } = envWithStore();
    mcpMock();
    const ok = await run(post('/v1/etherfi/balance', '', { authorization: `Bearer ${TOKEN}`, origin: ORIGIN }), env);
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(ok.headers.get('access-control-allow-credentials')).toBeNull();
    const bad = await run(post('/v1/etherfi/balance', '', { authorization: `Bearer ${TOKEN}`, origin: 'https://evil.example' }), env);
    expect(bad.status).toBe(403);
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
    const pre = await run(new Request('https://w.test/v1/etherfi/balance', { method: 'OPTIONS', headers: { origin: ORIGIN } }), env);
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-headers')).toMatch(/authorization/);
    const pre2 = await run(new Request('https://w.test/v1/etherfi/token', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }), env);
    expect(pre2.status).toBe(403);
  });
  it('same-origin (Worker host) requests are allowed', async () => {
    const { env } = envWithStore();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ client_id: 'c' }));
    const res = await run(post('/v1/etherfi/register', { redirectUri: REDIRECT }, { origin: 'https://w.test' }), env);
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://w.test');
  });
  it('405 on GET', async () => {
    expect((await run(new Request('https://w.test/v1/etherfi/balance'), envWithStore().env)).status).toBe(405);
  });
  it('never logs tokens, codes or balances', async () => {
    const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const { env } = envWithStore();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(tokenOk());
    await run(post('/v1/etherfi/token', tokenBody()), env);
    mcpMock();
    await bal(env);
    mcpMock({ account: { ...acct, totalBalance: 'bad' } });
    await bal(env);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('x', { status: 500 }));
    await bal(env);
    const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    for (const secret of [TOKEN, 'REFRESH_SECRET', 'code123', VERIFIER, '1234.56', '0xADDRESS']) expect(logged).not.toContain(secret);
  });
});
