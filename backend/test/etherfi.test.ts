import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { DailyCap } from '../src/index.ts';
import type { Env } from '../src/index.ts';
import { ORIGIN, makeEnv, post } from './helpers.ts';

afterEach(() => vi.restoreAllMocks());

const REDIRECT = 'https://w.test/?etherfi=callback';
const VERIFIER = 'a'.repeat(43);
const TOKEN = 'tok_SECRET_abcdefghijkl';
const tokenBody = (o: Record<string, unknown> = {}) => ({ clientId: 'cid1', code: 'code123', codeVerifier: VERIFIER, redirectUri: REDIRECT, ...o });

function envWithStore(over: Partial<Env> = {}, seed = false) {
  const store = new Map<string, string>();
  const hits: string[] = [];
  if (seed) store.set(REDIRECT, 'cid1');
  const ns = {
    idFromName: () => ({}),
    get: () => ({
      fetch: async (url: string, init: RequestInit) => {
        const path = new URL(url).pathname;
        const b = JSON.parse(init.body as string);
        if (path === '/hit') { hits.push(b.kind); return Response.json({ allowed: true }); }
        const k = b.redirectUri as string;
        if (path === '/client/put' && !store.has(k)) store.set(k, b.clientId);
        return Response.json({ clientId: store.get(k) ?? null });
      },
    }),
  } as unknown as DurableObjectNamespace;
  return { env: makeEnv({ DAILY_CAP: ns, ...over }), store, hits };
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
      redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], scope: 'balances:read transactions:read',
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

const doStorage = (m: Map<string, unknown>) => ({
  get: async (k: string) => m.get(k),
  put: async (k: string, v: unknown) => { m.set(k, v); },
  list: async (o: { prefix: string; limit: number }) =>
    new Map([...m].filter(([k]) => k.startsWith(o.prefix)).slice(0, o.limit)),
  transaction: async function <T>(this: unknown, fn: (t: unknown) => Promise<T>) { return fn(this); },
});

describe('DailyCap DO client cache', () => {
  it('put-if-absent returns first winner', async () => {
    const m = new Map<string, unknown>();
    const d = new DailyCap({ storage: doStorage(m) } as unknown as DurableObjectState);
    const call = async (p: string, b: unknown) => (await (await d.fetch(new Request(`https://cap${p}`, { method: 'POST', body: JSON.stringify(b) }))).json()) as { clientId: string | null };
    expect((await call('/client/get', { redirectUri: 'u' })).clientId).toBeNull();
    expect((await call('/client/put', { redirectUri: 'u', clientId: 'a' })).clientId).toBe('a');
    expect((await call('/client/put', { redirectUri: 'u', clientId: 'b' })).clientId).toBe('a');
  });
  it('bounds stored client keys at 16', async () => {
    const m = new Map<string, unknown>();
    const d = new DailyCap({ storage: doStorage(m) } as unknown as DurableObjectState);
    const call = async (p: string, b: unknown) => (await (await d.fetch(new Request(`https://cap${p}`, { method: 'POST', body: JSON.stringify(b) }))).json()) as { clientId: string | null };
    for (let i = 0; i < 16; i++) expect((await call('/client/put', { redirectUri: `u${i}`, clientId: 'a' })).clientId).toBe('a');
    expect((await call('/client/put', { redirectUri: 'u16', clientId: 'a' })).clientId).toBeNull();
    expect(m.size).toBe(16);
    expect((await call('/client/get', { redirectUri: 'u3' })).clientId).toBe('a');
  });
  it('keeps separate daily counters per kind and rejects unknown kinds', async () => {
    const m = new Map<string, unknown>();
    const d = new DailyCap({ storage: doStorage(m) } as unknown as DurableObjectState);
    const hit = async (kind: unknown, cap = 1) => ((await (await d.fetch(new Request('https://cap/hit', { method: 'POST', body: JSON.stringify({ cap, kind }) }))).json()) as { allowed: boolean }).allowed;
    expect(await hit('openai')).toBe(true);
    expect(await hit('openai')).toBe(false);
    expect(await hit('etherfi')).toBe(true);
    expect(await hit('etherfi')).toBe(false);
    expect(await hit('bogus')).toBe(false);
  });
});

describe('token', () => {
  it('exchanges and passes the refresh token through unchanged', async () => {
    const { env } = envWithStore({}, true);
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(tokenOk());
    const res = await run(post('/v1/etherfi/token', tokenBody()), env);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ accessToken: TOKEN, expiresIn: 3600, refreshToken: 'REFRESH_SECRET', scope: 'balances:read' });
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
    const { env } = envWithStore({}, true);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(tokenOk(o));
    const res = await run(post('/v1/etherfi/token', tokenBody()), env);
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain(TOKEN);
  });
  it('rejects non-Bearer, missing expiry, bad token', async () => {
    const { env } = envWithStore({}, true);
    for (const o of [{ token_type: 'DPoP' }, { expires_in: undefined }, { expires_in: -1 }, { access_token: 'x y' }]) {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(tokenOk(o));
      expect((await run(post('/v1/etherfi/token', tokenBody()), env)).status).toBe(502);
    }
  });
  it('clamps expiresIn; maps upstream 400 to token_rejected without echo', async () => {
    const { env } = envWithStore({}, true);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(tokenOk({ expires_in: 10 ** 9 }));
    expect(await (await run(post('/v1/etherfi/token', tokenBody()), env)).json()).toEqual({ accessToken: TOKEN, expiresIn: 86400, refreshToken: 'REFRESH_SECRET', scope: 'balances:read' });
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
    const { env } = envWithStore({}, true);
    const f = vi.spyOn(globalThis, 'fetch');
    expect((await run(post('/v1/etherfi/token', tokenBody(o)), env)).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
  it('504 on timeout', async () => {
    const { env } = envWithStore({}, true);
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(Object.assign(new Error('t'), { name: 'TimeoutError' }));
    expect((await run(post('/v1/etherfi/token', tokenBody()), env)).status).toBe(504);
  });
});

// ---- balance ----
const acct = {
  hasVault: true, accountLabel: 'Main LABEL', address: '0xADDRESS', currency: 'USD', totalBalance: '1234.56',
  availableBalance: '1000', creditLimit: '500.5', borrowed: '0', tradingPositionsIncluded: false,
};
const tool = (ann: unknown, name = 'get_main_account') => ({ name, annotations: ann });
const rpcRes = (id: unknown, result: unknown, extra: HeadersInit = {}) =>
  Response.json({ jsonrpc: '2.0', id, result }, { headers: extra });

function mcpMock(opts: { ann?: unknown; account?: unknown; sse?: boolean; callResult?: unknown; tool?: string } = {}) {
  const ann = 'ann' in opts ? opts.ann : { readOnlyHint: true, destructiveHint: false };
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (_u, init) => {
    const body = JSON.parse((init as RequestInit).body as string);
    switch (body.method) {
      case 'initialize': return rpcRes(body.id, { protocolVersion: '2025-06-18', capabilities: {} }, { 'mcp-session-id': 'sess1' });
      case 'notifications/initialized': return new Response(null, { status: 202 });
      case 'tools/list': return rpcRes(body.id, { tools: [tool(ann, opts.tool)] });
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
    expect((await run(post('/v1/etherfi/register', { redirectUri: REDIRECT }), capped)).status).toBe(429);
    const seeded = envWithStore({}, true).env;
    const inner = (seeded.DAILY_CAP as unknown as { get: () => { fetch: (u: string, i: RequestInit) => Promise<Response> } }).get();
    const seededCapped = makeEnv({
      DAILY_CAP: {
        idFromName: () => ({}),
        get: () => ({ fetch: async (u: string, i: RequestInit) => (new URL(u).pathname === '/hit' ? Response.json({ allowed: false }) : inner.fetch(u, i)) }),
      } as unknown as DurableObjectNamespace,
    });
    expect((await run(post('/v1/etherfi/token', tokenBody()), seededCapped)).status).toBe(429);
    expect((await bal(capped)).status).toBe(429);
    expect(f).not.toHaveBeenCalled();
  });
  it('CORS: every origin is served and may read the answer; preflight allows authorization for any origin', async () => {
    const { env } = envWithStore();
    for (const origin of [ORIGIN, 'https://other.example', 'null']) {
      mcpMock();
      const ok = await run(post('/v1/etherfi/balance', '', { authorization: `Bearer ${TOKEN}`, origin }), env);
      expect(ok.status).toBe(200);
      expect(ok.headers.get('access-control-allow-origin')).toBe('*');
      expect(ok.headers.get('access-control-allow-credentials')).toBeNull();
      const pre = await run(new Request('https://w.test/v1/etherfi/token', { method: 'OPTIONS', headers: { origin } }), env);
      expect(pre.status).toBe(204);
      expect(pre.headers.get('access-control-allow-headers')).toMatch(/authorization/);
    }
    // an error answer is readable too
    const bad = await run(post('/v1/etherfi/balance', '', { origin: 'https://other.example' }), env);
    expect(bad.status).toBe(401);
    expect(bad.headers.get('access-control-allow-origin')).toBe('*');
  });
  it('same-origin (Worker host) requests are allowed', async () => {
    const { env } = envWithStore();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ client_id: 'c' }));
    const res = await run(post('/v1/etherfi/register', { redirectUri: REDIRECT }, { origin: 'https://w.test' }), env);
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });
  it('the request origin never widens the redirect allowlist: a foreign caller still cannot register its own origin', async () => {
    const { env } = envWithStore();
    const f = vi.spyOn(globalThis, 'fetch');
    for (const redirectUri of ['https://other.example/', 'https://other.example/?etherfi=callback', 'https://w.test/etherfi/return']) {
      const res = await run(post('/v1/etherfi/register', { redirectUri }, { origin: 'https://other.example' }), env);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'invalid_request' });
    }
    expect(f).not.toHaveBeenCalled();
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

describe('review fixes', () => {
  it.each([
    ['uppercase scheme/host', 'HTTPS://W.TEST/?etherfi=callback'],
    ['explicit :443', 'https://w.test:443/?etherfi=callback'],
    ['trailing newline', 'https://w.test/?etherfi=callback\n'],
    ['leading space', ' https://w.test/?etherfi=callback'],
    ['extra query param', 'https://w.test/?etherfi=callback&x=1'],
    ['other query', 'https://w.test/?n=1'],
    ['arbitrary path', 'https://w.test/other?etherfi=callback'],
  ])('rejects non-canonical/odd redirectUri: %s', async (_n, redirectUri) => {
    const { env } = envWithStore();
    const f = vi.spyOn(globalThis, 'fetch');
    expect((await run(post('/v1/etherfi/register', { redirectUri }), env)).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
  it('accepts bare "/" and ?etherfi=callback', async () => {
    const { env } = envWithStore();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ client_id: 'c' }));
    for (const u of ['https://w.test/', REDIRECT]) expect((await run(post('/v1/etherfi/register', { redirectUri: u }), env)).status).toBe(200);
  });
  it('register: cache hit does not consume any counter; miss consumes the etherfi one only', async () => {
    const { env, hits } = envWithStore();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ client_id: 'cid1' }));
    await run(post('/v1/etherfi/register', { redirectUri: REDIRECT }), env);
    expect(hits).toEqual(['etherfi']);
    await run(post('/v1/etherfi/register', { redirectUri: REDIRECT }), env);
    expect(hits).toEqual(['etherfi']);
  });
  it('register: 502 when cache is full', async () => {
    const { env } = envWithStore();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ client_id: 'cid1' }));
    const full = { idFromName: () => ({}), get: () => ({ fetch: async (u: string) => Response.json(new URL(u).pathname === '/hit' ? { allowed: true } : { clientId: null, full: true }) }) } as unknown as DurableObjectNamespace;
    expect((await run(post('/v1/etherfi/register', { redirectUri: REDIRECT }), { ...env, DAILY_CAP: full })).status).toBe(502);
  });
  it.each([
    ['client_secret', { client_secret: 's' }],
    ['registration_access_token', { registration_access_token: 't' }],
    ['widened scope', { scope: 'balances:read offline_access' }],
    ['non-string scope', { scope: 5 }],
  ])('register rejects DCR response with %s', async (_n, extra) => {
    const { env, store } = envWithStore();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ client_id: 'cid1', ...extra }, { status: 201 }));
    const res = await run(post('/v1/etherfi/register', { redirectUri: REDIRECT }), env);
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain('cid1');
    expect(store.size).toBe(0);
  });
  it('register accepts DCR response with scope balances:read', async () => {
    const { env } = envWithStore();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ client_id: 'cid1', scope: 'balances:read' }));
    expect((await run(post('/v1/etherfi/register', { redirectUri: REDIRECT }), env)).status).toBe(200);
  });
  it('token: fails closed when no client cached or clientId differs; no upstream call', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    expect((await run(post('/v1/etherfi/token', tokenBody()), envWithStore().env)).status).toBe(400);
    const { env, hits } = envWithStore({}, true);
    expect((await run(post('/v1/etherfi/token', tokenBody({ clientId: 'other' })), env)).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
    expect(hits).toEqual([]);
  });
  it('token: matching cached clientId proceeds and uses the etherfi counter', async () => {
    const { env, hits } = envWithStore({}, true);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(tokenOk());
    expect((await run(post('/v1/etherfi/token', tokenBody()), env)).status).toBe(200);
    expect(hits).toEqual(['etherfi']);
  });
  it('token: expires_in below 1 is rejected', async () => {
    const { env } = envWithStore({}, true);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(tokenOk({ expires_in: 0.5 }));
    expect((await run(post('/v1/etherfi/token', tokenBody()), env)).status).toBe(502);
  });
  it('balance: excessive "=" padding on the bearer token -> 401', async () => {
    const { env } = envWithStore();
    const f = vi.spyOn(globalThis, 'fetch');
    expect((await bal(env, { authorization: `Bearer ${'a'.repeat(4096)}${'='.repeat(100)}` })).status).toBe(401);
    expect((await bal(env, { authorization: `Bearer ${'a'.repeat(4097)}` })).status).toBe(401);
    expect(f).not.toHaveBeenCalled();
  });
  it('balance: oversized upstream response -> 502', async () => {
    const { env } = envWithStore();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('x'.repeat(70 * 1024), { status: 200, headers: { 'content-type': 'application/json' } }));
    expect((await bal(env)).status).toBe(502);
  });
  it('balance: structuredContent null falls back to content text', async () => {
    const { env } = envWithStore();
    mcpMock({ callResult: { structuredContent: null, content: [{ type: 'text', text: JSON.stringify(acct) }] } });
    expect((await bal(env)).status).toBe(200);
  });
  it('redirect URI: a plain-http non-loopback Worker origin is not auto-allowed', async () => {
    const { env } = envWithStore({ ALLOWED_ORIGINS: '' });
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ client_id: 'c' }));
    for (const redirectUri of ['http://w.test/', 'http://w.test/?etherfi=callback', REDIRECT]) {
      const res = await run(new Request('http://w.test/v1/etherfi/register', {
        method: 'POST', headers: { origin: 'http://w.test' }, body: JSON.stringify({ redirectUri }),
      }), env);
      expect(res.status).toBe(400); // was 403 origin_not_allowed; the redirect allowlist is what refuses it now
    }
    expect(f).not.toHaveBeenCalled();
  });
});

// ---- scope policy, refresh, transactions ----
const REFRESH = 'REFRESH_SECRET';
const refreshBody = (o: Record<string, unknown> = {}) => ({ clientId: 'cid1', refreshToken: REFRESH, redirectUri: REDIRECT, ...o });
const logSpies = () => (['log', 'warn', 'error', 'info', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));

describe('scope policy', () => {
  it.each([
    ['balances only', 'balances:read', 'balances:read'],
    ['both', 'balances:read transactions:read', 'balances:read transactions:read'],
    ['reordered + spaces', ' transactions:read   balances:read ', 'balances:read transactions:read'],
  ])('token accepts %s', async (_n, scope, expected) => {
    const { env } = envWithStore({}, true);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(tokenOk({ scope }));
    const res = await run(post('/v1/etherfi/token', tokenBody()), env);
    expect(res.status).toBe(200);
    expect((await res.json() as { scope: string }).scope).toBe(expected);
  });
  it.each([
    ['transactions only', 'transactions:read'],
    ['plus cards', 'balances:read transactions:read cards:read'],
    ['cards only', 'cards:read'],
    ['non-string', 5],
  ])('token rejects %s with 403', async (_n, scope) => {
    const { env } = envWithStore({}, true);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(tokenOk({ scope }));
    expect((await run(post('/v1/etherfi/token', tokenBody()), env)).status).toBe(403);
  });
  it.each([
    ['both', 'balances:read transactions:read', 200],
    ['transactions only', 'transactions:read', 502],
    ['cards', 'balances:read cards:read', 502],
  ])('register DCR scope %s -> %s', async (_n, scope, status) => {
    const { env } = envWithStore();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ client_id: 'cid1', scope }));
    expect((await run(post('/v1/etherfi/register', { redirectUri: REDIRECT }), env)).status).toBe(status);
  });
});

describe('refresh', () => {
  it('passes the refresh token through and sends the refresh grant', async () => {
    const { env, hits } = envWithStore({}, true);
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(tokenOk({ refresh_token: 'NEW_REFRESH_1', scope: 'balances:read transactions:read' }));
    const res = await run(post('/v1/etherfi/refresh', refreshBody()), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accessToken: TOKEN, expiresIn: 3600, refreshToken: 'NEW_REFRESH_1', scope: 'balances:read transactions:read' });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('https://mcp.ether.fi/oauth2/token');
    expect(Object.fromEntries(new URLSearchParams((init as RequestInit).body as string))).toEqual({
      grant_type: 'refresh_token', refresh_token: REFRESH, client_id: 'cid1', resource: 'https://mcp.ether.fi/mcp',
    });
    expect(hits).toEqual(['etherfi']);
  });
  it('omits refreshToken when upstream does not rotate', async () => {
    const { env } = envWithStore({}, true);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(tokenOk({ refresh_token: undefined }));
    expect(await (await run(post('/v1/etherfi/refresh', refreshBody()), env)).json()).toEqual({ accessToken: TOKEN, expiresIn: 3600, scope: 'balances:read' });
  });
  it.each([400, 401])('upstream %s -> 401 token_rejected without echo', async (status) => {
    const { env } = envWithStore({}, true);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('LEAK', { status }));
    const res = await run(post('/v1/etherfi/refresh', refreshBody()), env);
    expect(res.status).toBe(401);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: 'token_rejected' });
    expect(text).not.toContain('LEAK');
  });
  it('same scope / bearer / shape checks as token', async () => {
    const { env } = envWithStore({}, true);
    for (const [o, st] of [[{ scope: 'cards:read' }, 403], [{ token_type: 'DPoP' }, 502], [{ refresh_token: 'a b' }, 502], [{ refresh_token: 7 }, 502]] as const) {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(tokenOk(o));
      const res = await run(post('/v1/etherfi/refresh', refreshBody()), env);
      expect(res.status).toBe(st);
      expect(await res.text()).not.toContain(TOKEN);
    }
  });
  it('504 on timeout, 502 on server error', async () => {
    const { env } = envWithStore({}, true);
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(Object.assign(new Error('t'), { name: 'TimeoutError' }));
    expect((await run(post('/v1/etherfi/refresh', refreshBody()), env)).status).toBe(504);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('x', { status: 500 }));
    expect((await run(post('/v1/etherfi/refresh', refreshBody()), env)).status).toBe(502);
  });
  it.each([
    ['wrong clientId', { clientId: 'other' }],
    ['missing refreshToken', { refreshToken: undefined }],
    ['short refreshToken', { refreshToken: 'abc' }],
    ['whitespace refreshToken', { refreshToken: 'abcd efgh' }],
    ['huge refreshToken', { refreshToken: 'a'.repeat(4097) }],
    ['extra key', { code: 'x' }],
    ['bad redirect', { redirectUri: 'https://evil.example/' }],
    ['bad clientId', { clientId: 'a b' }],
  ])('400 invalid_request on %s, no upstream call', async (_n, o) => {
    const { env } = envWithStore({}, true);
    const f = vi.spyOn(globalThis, 'fetch');
    const res = await run(post('/v1/etherfi/refresh', refreshBody(o)), env);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid_request' });
    expect(f).not.toHaveBeenCalled();
  });
  it('400 when no client is cached', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    expect((await run(post('/v1/etherfi/refresh', refreshBody()), envWithStore().env)).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
  it('never logs the refresh or access token', async () => {
    const spies = logSpies();
    const { env } = envWithStore({}, true);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(tokenOk({ refresh_token: 'ROTATED_SECRET_9' }));
    await run(post('/v1/etherfi/refresh', refreshBody()), env);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('x', { status: 401 }));
    await run(post('/v1/etherfi/refresh', refreshBody()), env);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('x', { status: 500 }));
    await run(post('/v1/etherfi/refresh', refreshBody()), env);
    const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    for (const secret of [TOKEN, REFRESH, 'ROTATED_SECRET_9']) expect(logged).not.toContain(secret);
  });
});

const tx = (o: Record<string, unknown> = {}) => ({
  id: 'tx_1', date: '2026-05-01T10:00:00Z', type: 'card_purchase', direction: 'debit', status: 'settled', amount: '12.50',
  currency: 'USDC', merchant: 'Cafe', category: 'food_dining', cardLast4: '4242', localAmount: '11.00', localCurrency: 'EUR',
  txHash: '0xHASH', chain: 'scroll', token: 'USDC', ...o,
});
const txPayload = (transactions: unknown[], o: Record<string, unknown> = {}) => ({
  accountLabel: 'ACCT_LABEL', transactions, returned: transactions.length, nextPage: null, incomplete: false,
  account: '0xACCOUNT', currency: 'USD', totalMatching: transactions.length, ...o,
});
const txCall = (opts: Record<string, unknown>) => mcpMock({ callResult: { structuredContent: opts, content: [] }, tool: 'list_transactions' });
const txReq = (env: Env, body: unknown = {}, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }) =>
  run(post('/v1/etherfi/transactions', body, headers), env);
const methodsOf = (f: { mock: { calls: unknown[][] } }) => f.mock.calls.map(([, i]) => JSON.parse((i as RequestInit).body as string).method);

describe('transactions', () => {
  it('returns only allowlisted fields, follows the MCP sequence, fixes limit at 100', async () => {
    const f = txCall(txPayload([tx(), tx({ id: 'tx_2', category: null, localAmount: null, localCurrency: null })], { nextPage: 2, incomplete: true }));
    const res = await txReq(envWithStore().env, { from: '2026-05-01', to: '2026-05-31T23:59:59Z', page: 1 });
    expect(res.status).toBe(200);
    const text = await res.text();
    const out = JSON.parse(text);
    expect(Object.keys(out).sort()).toEqual(['fetchedAt', 'incomplete', 'nextPage', 'transactions']);
    expect(out.nextPage).toBe(2);
    expect(out.incomplete).toBe(true);
    expect(Number.isNaN(Date.parse(out.fetchedAt))).toBe(false);
    expect(Object.keys(out.transactions[0]).sort()).toEqual(['amount', 'category', 'currency', 'date', 'direction', 'id', 'localAmount', 'localCurrency', 'merchant', 'status', 'type']);
    expect(Object.keys(out.transactions[1]).sort()).toEqual(['amount', 'category', 'currency', 'date', 'direction', 'id', 'merchant', 'status', 'type']);
    expect(out.transactions[1].category).toBeNull();
    expect(text).not.toMatch(/ACCT_LABEL|0xACCOUNT|4242|0xHASH|scroll/);
    expect(methodsOf(f)).toEqual(['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
    const call = JSON.parse((f.mock.calls[3]![1] as RequestInit).body as string);
    expect(call.params).toEqual({ name: 'list_transactions', arguments: { limit: 100, from: '2026-05-01', to: '2026-05-31T23:59:59Z', page: 1 } });
    for (const [u, i] of f.mock.calls) {
      expect(u).toBe('https://mcp.ether.fi/mcp');
      expect(((i as RequestInit).headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    }
  });
  it('omits unset query args and accepts an empty list', async () => {
    const f = txCall(txPayload([]));
    const res = await txReq(envWithStore().env, {});
    expect(res.status).toBe(200);
    expect((await res.json() as { transactions: unknown[] }).transactions).toEqual([]);
    expect(JSON.parse((f.mock.calls[3]![1] as RequestInit).body as string).params.arguments).toEqual({ limit: 100 });
  });
  it('sanitizes merchant: control chars stripped, trimmed, capped at 80', async () => {
    txCall(txPayload([tx({ merchant: `  \u0000Ca\nfe\u202e\u0085 ${'x'.repeat(200)}` }), tx({ id: 'b', merchant: null })]));
    const out = await (await txReq(envWithStore().env)).json() as { transactions: { merchant: string }[] };
    expect(out.transactions[0]!.merchant).toMatch(/^Cafe x/);
    expect(out.transactions[0]!.merchant).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
    expect(out.transactions[0]!.merchant.length).toBeLessThanOrEqual(80);
    expect(out.transactions[1]!.merchant).toBe('');
  });
  it('merchant: strips bidi, zero-width, tag, separators; truncates by code point', async () => {
    const emoji = '\u{1F600}';
    txCall(txPayload([
      tx({ merchant: 'A\u202eB\u200bC\u{E0041}D\u2028E\u2029F\ufeffG' }),
      tx({ id: 'b', merchant: `${'x'.repeat(79)}${emoji}${emoji}` }),
    ]));
    const out = await (await txReq(envWithStore().env)).json() as { transactions: { merchant: string }[] };
    expect(out.transactions[0]!.merchant).toBe('ABCDEFG');
    expect(out.transactions[1]!.merchant).toBe('x'.repeat(79) + emoji);
    expect(out.transactions[1]!.merchant).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/);
  });
  it('accepts mixed-case/alnum currency, keeps localCurrency fiat-strict', async () => {
    txCall(txPayload([tx({ currency: 'weETH' }), tx({ id: 'b', currency: 'LiquidUSD' }), tx({ id: 'c', currency: 'USDT0' })]));
    expect((await txReq(envWithStore().env)).status).toBe(200);
  });
  it('502 when UTF-8 size exceeds 64 KiB even though UTF-16 length is under', async () => {
    const big = Array.from({ length: 100 }, (_, i) => tx({ id: `${i}`.padEnd(128, 'a'), merchant: '\u{1F600}'.repeat(80), category: 'c'.repeat(40) }));
    txCall(txPayload(big));
    expect((await txReq(envWithStore().env)).status).toBe(502);
  });
  it('502 when nextPage does not advance', async () => {
    txCall(txPayload([tx()], { nextPage: 1 }));
    expect((await txReq(envWithStore().env)).status).toBe(502);
    txCall(txPayload([tx()], { nextPage: 3 }));
    expect((await txReq(envWithStore().env, { page: 3 })).status).toBe(502);
    txCall(txPayload([tx()], { nextPage: 4 }));
    expect((await txReq(envWithStore().env, { page: 3 })).status).toBe(200);
  });
  it('maps upstream 403 to 403 scope_not_allowed (not token_rejected)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 403 }));
    const res = await txReq(envWithStore().env);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'scope_not_allowed' });
  });
  it.each([
    ['amount float', { amount: 12.5 }],
    ['amount exponent', { amount: '1e5' }],
    ['amount comma', { amount: '1,000.00' }],
    ['amount empty', { amount: '' }],
    ['amount too long', { amount: '1'.repeat(19) }],
    ['short currency', { currency: 'U' }],
    ['long currency', { currency: 'ABCDEFGHIJK' }],
    ['punct currency', { currency: 'US-D' }],
    ['blank date', { date: '        ' }],
    ['impossible date', { date: '9999-99-99' }],
    ['feb 30', { date: '2026-02-30T00:00:00Z' }],
    ['bad category', { category: 'Food Dining' }],
    ['category too long', { category: 'a'.repeat(41) }],
    ['numeric category', { category: 5 }],
    ['direction uppercase', { direction: 'DEBIT' }],
    ['status too long', { status: 'a'.repeat(33) }],
    ['type with digit', { type: 'card1' }],
    ['id empty', { id: '' }],
    ['id too long', { id: 'a'.repeat(129) }],
    ['id number', { id: 5 }],
    ['id whitespace', { id: 'a b' }],
    ['bad date', { date: '<script>' }],
    ['bad localAmount', { localAmount: 'x' }],
    ['bad localCurrency', { localCurrency: 'eur' }],
    ['merchant object', { merchant: {} }],
  ])('502 on invalid %s', async (_n, o) => {
    txCall(txPayload([tx(o)]));
    const res = await txReq(envWithStore().env);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'upstream_error' });
  });
  it.each([
    ['nextPage 0', { nextPage: 0 }],
    ['nextPage 201', { nextPage: 201 }],
    ['nextPage string', { nextPage: '2' }],
    ['nextPage missing', { nextPage: undefined }],
    ['incomplete missing', { incomplete: undefined }],
    ['transactions not array', { transactions: {} }],
  ])('502 on invalid envelope: %s', async (_n, o) => {
    txCall(txPayload([tx()], o));
    expect((await txReq(envWithStore().env)).status).toBe(502);
  });
  it('502 on more than 100 items', async () => {
    txCall(txPayload(Array.from({ length: 101 }, (_, i) => tx({ id: `t${i}` }))));
    expect((await txReq(envWithStore().env)).status).toBe(502);
  });
  it('accepts exactly 100 items', async () => {
    txCall(txPayload(Array.from({ length: 100 }, (_, i) => tx({ id: `t${i}` }))));
    const res = await txReq(envWithStore().env);
    expect(res.status).toBe(200);
    expect((await res.json() as { transactions: unknown[] }).transactions).toHaveLength(100);
  });
  it('502 on oversize upstream call response', async () => {
    txCall(txPayload([tx({ merchant: 'x'.repeat(300 * 1024) })]));
    expect((await txReq(envWithStore().env)).status).toBe(502);
  });
  it('worst-case valid 100-item response stays under the 64 KiB overall cap', async () => {
    const big = Array.from({ length: 100 }, (_, i) => tx({ id: `${i}`.padEnd(128, 'a'), merchant: 'm'.repeat(80), category: 'c'.repeat(40) }));
    txCall(txPayload(big));
    const res = await txReq(envWithStore().env);
    expect(res.status).toBe(200);
    expect((await res.text()).length).toBeLessThanOrEqual(64 * 1024);
  });
  it.each([
    ['readOnlyHint false', { readOnlyHint: false, destructiveHint: false }],
    ['destructiveHint true', { readOnlyHint: true, destructiveHint: true }],
    ['destructiveHint absent', { readOnlyHint: true }],
    ['no annotations', undefined],
  ])('annotation mismatch (%s): 502 and no tools/call', async (_n, ann) => {
    const f = mcpMock({ ann, tool: 'list_transactions', callResult: { structuredContent: txPayload([tx()]) } });
    expect((await txReq(envWithStore().env)).status).toBe(502);
    expect(methodsOf(f)).not.toContain('tools/call');
  });
  it('502 when list_transactions is not offered', async () => {
    const f = mcpMock({ callResult: { structuredContent: txPayload([tx()]) } }); // only get_main_account listed
    expect((await txReq(envWithStore().env)).status).toBe(502);
    expect(methodsOf(f)).not.toContain('tools/call');
  });
  it.each([
    ['page 0', { page: 0 }],
    ['page 201', { page: 201 }],
    ['page -1', { page: -1 }],
    ['page 1.5', { page: 1.5 }],
    ['page string', { page: '1' }],
    ['page null', { page: null }],
    ['from not a date', { from: 'yesterday' }],
    ['from invalid day', { from: '2026-02-30' }],
    ['from month 13', { from: '2026-13-01' }],
    ['to datetime without zone', { to: '2026-05-01T10:00:00' }],
    ['to number', { to: 20260501 }],
    ['to trailing junk', { to: '2026-05-01 ' }],
    ['limit supplied', { limit: 5 }],
    ['unknown key', { merchant: 'x' }],
  ])('400 on %s, no upstream call', async (_n, body) => {
    const f = vi.spyOn(globalThis, 'fetch');
    const res = await txReq(envWithStore().env, body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid_request' });
    expect(f).not.toHaveBeenCalled();
  });
  it('pagination bounds 1 and 200 are accepted', async () => {
    for (const page of [1, 200]) {
      const f = txCall(txPayload([tx()]));
      expect((await txReq(envWithStore().env, { page })).status).toBe(200);
      expect(JSON.parse((f.mock.calls.at(-1)![1] as RequestInit).body as string).params.arguments.page).toBe(page);
    }
  });
  it('401 without/with malformed bearer, 400 on non-object body; no upstream call', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    const { env } = envWithStore();
    expect((await txReq(env, {}, {})).status).toBe(401);
    expect((await txReq(env, {}, { authorization: 'Basic abc' })).status).toBe(401);
    expect((await txReq(env, [])).status).toBe(400);
    expect((await txReq(env, 'nope')).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
  it('maps upstream 401 to token_rejected, others to 502 without echo; 405 on GET', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('LEAK', { status: 401 }));
    const r = await txReq(envWithStore().env);
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({ error: 'token_rejected' });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('LEAK', { status: 500 }));
    const r2 = await txReq(envWithStore().env);
    expect(r2.status).toBe(502);
    expect(await r2.text()).not.toContain('LEAK');
    expect((await run(new Request('https://w.test/v1/etherfi/transactions'), envWithStore().env)).status).toBe(405);
  });
  it('uses the etherfi daily counter', async () => {
    const { env, hits } = envWithStore();
    txCall(txPayload([tx()]));
    await txReq(env);
    expect(hits).toEqual(['etherfi']);
  });
  it('never logs tokens, transaction data or account identifiers', async () => {
    const spies = logSpies();
    const { env } = envWithStore();
    txCall(txPayload([tx({ merchant: 'SECRET_MERCHANT' })]));
    await txReq(env);
    txCall(txPayload([tx({ amount: 'bad', merchant: 'SECRET_MERCHANT' })]));
    await txReq(env);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('x', { status: 500 }));
    await txReq(env);
    const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    for (const secret of [TOKEN, 'SECRET_MERCHANT', '12.50', 'ACCT_LABEL', '0xACCOUNT', '0xHASH']) expect(logged).not.toContain(secret);
  });
});

describe('neon suggestions', () => {
  it.each([
    ['trailing ?', 'https://w.test/?'],
    ['trailing #', 'https://w.test/#'],
    ['?#', 'https://w.test/?#'],
    ['callback#', 'https://w.test/?etherfi=callback#'],
  ])('redirectUri exact-string check rejects %s', async (_n, redirectUri) => {
    const f = vi.spyOn(globalThis, 'fetch');
    expect((await run(post('/v1/etherfi/register', { redirectUri }), envWithStore().env)).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
  it('DailyCap /client/get reports full on a miss, and /client/put runs inside storage.transaction', async () => {
    const m = new Map<string, unknown>();
    const storage = doStorage(m);
    const txSpy = vi.fn(storage.transaction);
    const d = new DailyCap({ storage: { ...storage, transaction: txSpy } } as unknown as DurableObjectState);
    const call = async (p: string, b: unknown) => (await (await d.fetch(new Request(`https://cap${p}`, { method: 'POST', body: JSON.stringify(b) }))).json()) as { clientId: string | null; full?: boolean };
    for (let i = 0; i < 15; i++) await call('/client/put', { redirectUri: `u${i}`, clientId: 'a' });
    expect(txSpy).toHaveBeenCalledTimes(15);
    expect((await call('/client/get', { redirectUri: 'new' })).full).toBe(false);
    await call('/client/put', { redirectUri: 'u15', clientId: 'a' });
    expect(await call('/client/get', { redirectUri: 'new' })).toEqual({ clientId: null, full: true });
    expect((await call('/client/get', { redirectUri: 'u1' })).clientId).toBe('a');
  });
  it('register: full cache skips the daily counter and the upstream registration', async () => {
    const { env, hits } = envWithStore();
    const f = vi.spyOn(globalThis, 'fetch');
    const full = { idFromName: () => ({}), get: () => ({ fetch: async (u: string) => Response.json(new URL(u).pathname === '/hit' ? (hits.push('etherfi'), { allowed: true }) : { clientId: null, full: true }) }) } as unknown as DurableObjectNamespace;
    expect((await run(post('/v1/etherfi/register', { redirectUri: REDIRECT }), { ...env, DAILY_CAP: full })).status).toBe(502);
    expect(f).not.toHaveBeenCalled();
    expect(hits).toEqual([]);
  });
  it('loopback http Worker: CORS is the same "*"; an http loopback redirect URI still has to be listed', async () => {
    const reg = (env: Env) => run(new Request('http://localhost/v1/etherfi/register', {
      method: 'POST', headers: { origin: 'http://localhost' }, body: JSON.stringify({ redirectUri: 'http://localhost/' }),
    }), env);
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ client_id: 'c' }));
    const unlisted = await reg(envWithStore({ ALLOWED_ORIGINS: '' }).env);
    expect(unlisted.status).toBe(400);
    expect(unlisted.headers.get('access-control-allow-origin')).toBe('*');
    expect(f).not.toHaveBeenCalled();
    const listed = await reg(envWithStore({ ALLOWED_ORIGINS: 'http://localhost' }).env);
    expect(listed.status).toBe(200);
    expect(listed.headers.get('access-control-allow-origin')).toBe('*');
  });
});
