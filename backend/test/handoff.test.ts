// ether.fi sign-in handoff for the packaged app (spec D3) and the static pages (spec D2 last bullet, D4).
// These tests run the REAL Durable Object class against an in-memory storage, so expiry, single use and the alarm
// sweep are exercised end to end; only ether.fi itself is mocked.
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { DailyCap } from '../src/index.ts';
import type { Env } from '../src/index.ts';
import { HANDOFF_INSTANCE, HANDOFF_TTL_MS, MATCH_CODE_RE, handoffOp, newMatchCode, safeEqual, sweepHandoffs } from '../src/handoff.ts';
import { confirmPage, escapeHtml } from '../src/pages.ts';
import { makeEnv, post } from './helpers.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const SELF = 'https://w.test';
const FIXED_REDIRECT = `${SELF}/etherfi/return`;
const CLIENT_ID = 'cid_handoff_1';
const VERIFIER = 'v'.repeat(43);
const CLAIM_SECRET = 'S'.repeat(43);
const AUTH_CODE = 'AUTHCODE_SECRET_abc123';
const ACCESS = 'tok_SECRET_abcdefghijkl';
const REFRESH = 'REFRESH_SECRET_xyz';
const sha = (text: string) => createHash('sha256').update(text).digest('base64url');
const CHALLENGE = sha(VERIFIER);
const CLAIM_HASH = sha(CLAIM_SECRET);

/** In-memory stand-in for one Durable Object's storage (values are cloned, like the real one). */
function memStorage() {
  const map = new Map<string, unknown>();
  let alarm: number | null = null;
  const api = {
    get: async (k: string) => structuredClone(map.get(k)),
    put: async (k: string | Record<string, unknown>, v?: unknown) => {
      if (typeof k === 'string') map.set(k, structuredClone(v));
      else for (const [a, b] of Object.entries(k)) map.set(a, structuredClone(b));
    },
    delete: async (k: string | string[]) => {
      if (Array.isArray(k) && k.length > 128) throw new Error('too many keys');
      for (const key of Array.isArray(k) ? k : [k]) map.delete(key);
    },
    list: async (o: { prefix?: string; limit?: number } = {}) =>
      new Map([...map].filter(([k]) => k.startsWith(o.prefix ?? '')).sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, o.limit ?? Infinity)
        .map(([k, v]) => [k, structuredClone(v)] as [string, unknown])),
    transaction: async <T>(fn: (t: unknown) => Promise<T>) => fn(api),
    getAlarm: async () => alarm,
    setAlarm: async (t: number) => { alarm = t; },
    deleteAlarm: async () => { alarm = null; },
  };
  return { api: api as unknown as DurableObjectStorage, map, alarm: () => alarm, fireAlarm: () => { alarm = null; } };
}

/** An Env whose DAILY_CAP namespace holds real DailyCap objects, one per instance name. */
function realEnv(over: Partial<Env> = {}) {
  const instances = new Map<string, { obj: DailyCap; store: ReturnType<typeof memStorage> }>();
  const instance = (name: string) => {
    let i = instances.get(name);
    if (!i) {
      const store = memStorage();
      i = { obj: new DailyCap({ storage: store.api } as unknown as DurableObjectState), store };
      instances.set(name, i);
    }
    return i;
  };
  const ns = {
    idFromName: (name: string) => name,
    get: (name: string) => ({ fetch: (u: string, init?: RequestInit) => instance(name).obj.fetch(new Request(u, init)) }),
  } as unknown as DurableObjectNamespace;
  const limiterKeys: string[] = [];
  const env = makeEnv({
    DAILY_CAP: ns,
    RATE_LIMITER: { limit: async ({ key }) => { limiterKeys.push(key); return { success: true }; } },
    ...over,
  });
  return {
    env, limiterKeys, instances,
    handoff: () => instance(HANDOFF_INSTANCE),
    records: () => [...instance(HANDOFF_INSTANCE).store.map].filter(([k]) => k.startsWith('ho:')).map(([, v]) => v as Record<string, unknown>),
    keys: () => [...instance(HANDOFF_INSTANCE).store.map.keys()],
    etherfiCount: () => (instance('global').store.map.get('c:etherfi') as { count: number } | undefined)?.count ?? 0,
  };
}
type Ctx = ReturnType<typeof realEnv>;

const tokenOk = (o: Record<string, unknown> = {}) => Response.json({
  access_token: ACCESS, token_type: 'Bearer', scope: 'balances:read transactions:read', expires_in: 3600, refresh_token: REFRESH, ...o,
});
/** ether.fi mock: dynamic registration and the token endpoint. Returns the spy. */
function etherfiMock(token: () => Response = () => tokenOk()) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (u) => {
    const url = String(u);
    if (url === 'https://mcp.ether.fi/oauth2/register') return Response.json({ client_id: CLIENT_ID }, { status: 201 });
    if (url === 'https://mcp.ether.fi/oauth2/token') return token();
    throw new Error(`unexpected upstream ${url}`);
  });
}
const upstream = (f: ReturnType<typeof etherfiMock>, url: string) =>
  f.mock.calls.filter((c) => String(c[0]) === url).map((c) => c[1] as RequestInit);

const run = (req: Request, env: Env) => worker.fetch(req, env);
interface Started { handoffId: string; authorizeUrl: string; matchCode: string; expiresAtIso: string; state: string }
async function start(c: Ctx, body: unknown = { codeChallenge: CHALLENGE, claimHash: CLAIM_HASH }): Promise<Started> {
  const res = await run(post('/v1/etherfi/handoff/start', body), c.env);
  expect(res.status).toBe(200);
  const out = (await res.json()) as Omit<Started, 'state'>;
  return { ...out, state: new URL(out.authorizeUrl).searchParams.get('state')! };
}
const claim = (c: Ctx, handoffId: string, over: Record<string, unknown> = {}) =>
  run(post('/v1/etherfi/handoff/claim', { handoffId, claimSecret: CLAIM_SECRET, codeVerifier: VERIFIER, ...over }), c.env);
const arrive = (c: Ctx, state: string, code = AUTH_CODE) =>
  run(new Request(`${SELF}/etherfi/return?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`), c.env);
const approveToken = (html: string) => /name="approveToken" value="([^"]+)"/.exec(html)?.[1] ?? '';
const submit = (c: Ctx, fields: Record<string, string>, headers: Record<string, string> = {}) =>
  run(new Request(`${SELF}/etherfi/return/approve`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(fields).toString(),
  }), c.env);
/** start -> arrive -> the approve token from the confirmation page. */
async function arrived(c: Ctx) {
  const s = await start(c);
  const page = await arrive(c, s.state);
  expect(page.status).toBe(200);
  return { ...s, token: approveToken(await page.text()) };
}

/** Header rules for every page a person sees (spec D2, last bullet). */
function expectPageHeaders(res: Response) {
  expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  expect(res.headers.get('x-frame-options')).toBe('DENY');
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  const csp = res.headers.get('content-security-policy')!;
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("form-action 'self'");
  expect(csp).not.toMatch(/script-src|unsafe-inline|unsafe-eval|https?:|\*/);
  for (const h of ['access-control-allow-origin', 'access-control-allow-credentials', 'access-control-allow-methods', 'vary']) {
    expect(res.headers.get(h)).toBeNull();
  }
  return csp;
}
function expectStaticHtml(html: string, csp: string) {
  expect(html.startsWith('<!doctype html>')).toBe(true);
  expect(html).not.toMatch(/<script|javascript:|\son[a-z]+\s*=|<link|<img|<iframe|https?:\/\//i);
  expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
  expect(html).toContain('<meta name="color-scheme" content="light dark">');
  expect(html).toContain('system-ui');
  // The one inline style sheet is allowed by its exact hash.
  const css = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!;
  expect(csp).toContain(`style-src 'sha256-${createHash('sha256').update(css).digest('base64')}'`);
}

describe('POST /v1/etherfi/handoff/start', () => {
  it('registers the fixed redirect once, stores one record and returns the authorize URL the phone would build', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T10:00:00.000Z'));
    const c = realEnv();
    const f = etherfiMock();
    const res = await run(post('/v1/etherfi/handoff/start', { codeChallenge: CHALLENGE, claimHash: CLAIM_HASH }, { origin: 'null' }), c.env);
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const out = (await res.json()) as Record<string, string>;
    expect(Object.keys(out).sort()).toEqual(['authorizeUrl', 'expiresAtIso', 'handoffId', 'matchCode']);
    expect(out.handoffId).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(out.matchCode).toMatch(MATCH_CODE_RE);
    expect(out.expiresAtIso).toBe('2026-12-01T10:10:00.000Z');
    const u = new URL(out.authorizeUrl!);
    expect(u.origin + u.pathname).toBe('https://mcp.ether.fi/oauth2/authorize');
    const state = u.searchParams.get('state')!;
    expect(state).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(state).not.toBe(out.handoffId);
    // Same parameter set, in the same order, as pocketcap/src/sources/etherfi.ts buildAuthorizeUrl.
    expect([...u.searchParams]).toEqual([
      ['response_type', 'code'], ['client_id', CLIENT_ID], ['redirect_uri', FIXED_REDIRECT],
      ['scope', 'balances:read transactions:read'], ['resource', 'https://mcp.ether.fi/mcp'],
      ['code_challenge', CHALLENGE], ['code_challenge_method', 'S256'], ['state', state],
    ]);
    const reg = upstream(f, 'https://mcp.ether.fi/oauth2/register');
    expect(reg).toHaveLength(1);
    expect(JSON.parse(reg[0]!.body as string)).toMatchObject({ redirect_uris: [FIXED_REDIRECT], token_endpoint_auth_method: 'none' });
    // Exactly the allowed fields are stored, nothing else.
    expect(c.records()).toEqual([{
      state, claimHash: CLAIM_HASH, codeChallenge: CHALLENGE, clientId: CLIENT_ID, matchCode: out.matchCode, status: 'started',
      expiresAt: Date.parse('2026-12-01T10:10:00.000Z'),
    }]);
    expect(c.keys().sort()).toEqual([`ho:${out.handoffId}`, `hs:${state}`]);
    expect(c.instances.get('global')!.store.map.has(`ho:${out.handoffId}`)).toBe(false); // never in the counters instance

    // A second start reuses the cached client, gets fresh ids, and is counted again.
    const second = await start(c);
    expect(upstream(f, 'https://mcp.ether.fi/oauth2/register')).toHaveLength(1);
    expect(second.handoffId).not.toBe(out.handoffId);
    expect(second.state).not.toBe(state);
    expect(c.etherfiCount()).toBe(2);
    expect(c.limiterKeys).toEqual(['unknown', 'unknown']); // the ordinary per-IP key
  });

  it.each([
    ['missing claimHash', { codeChallenge: CHALLENGE }],
    ['extra key', { codeChallenge: CHALLENGE, claimHash: CLAIM_HASH, redirectUri: 'https://evil.example/' }],
    ['client-chosen state', { codeChallenge: CHALLENGE, claimHash: CLAIM_HASH, state: 'x'.repeat(22) }],
    ['short challenge', { codeChallenge: CHALLENGE.slice(1), claimHash: CLAIM_HASH }],
    ['long challenge', { codeChallenge: `${CHALLENGE}A`, claimHash: CLAIM_HASH }],
    ['padded base64', { codeChallenge: `${CHALLENGE.slice(0, 42)}=`, claimHash: CLAIM_HASH }],
    ['standard base64 alphabet', { codeChallenge: `${CHALLENGE.slice(0, 42)}+`, claimHash: CLAIM_HASH }],
    ['non-string hash', { codeChallenge: CHALLENGE, claimHash: 5 }],
    ['array', []],
    ['not json', 'nope'],
  ])('400 invalid_request on %s: no echo, no counter, no upstream, no record', async (_n, body) => {
    const c = realEnv();
    const f = etherfiMock();
    const res = await run(post('/v1/etherfi/handoff/start', body), c.env);
    expect(res.status).toBe(400);
    expect(await res.text()).toBe(JSON.stringify({ error: 'invalid_request' }));
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(f).not.toHaveBeenCalled();
    expect(c.etherfiCount()).toBe(0);
    expect(c.keys()).toEqual([]);
  });

  it('per-IP limiter and the ether.fi daily counter apply; 405 on GET; 413 on an oversized body', async () => {
    const f = etherfiMock();
    const body = { codeChallenge: CHALLENGE, claimHash: CLAIM_HASH };
    const limited = realEnv({ RATE_LIMITER: { limit: async () => ({ success: false }) } });
    const r429 = await run(post('/v1/etherfi/handoff/start', body), limited.env);
    expect([r429.status, await r429.json(), r429.headers.get('access-control-allow-origin')]).toEqual([429, { error: 'rate_limited' }, '*']);
    const capped = realEnv({ DAILY_REQUEST_CAP: '1' });
    expect((await run(post('/v1/etherfi/handoff/start', body), capped.env)).status).toBe(200);
    const over = await run(post('/v1/etherfi/handoff/start', body), capped.env);
    expect([over.status, await over.json()]).toEqual([429, { error: 'daily_cap_reached' }]);
    expect(capped.records()).toHaveLength(1);
    expect((await run(post('/v1/etherfi/handoff/start', body), realEnv({ RATE_LIMITER: undefined }).env)).status).toBe(503);
    expect((await run(post('/v1/etherfi/handoff/start', body), makeEnv({ DAILY_CAP: undefined }))).status).toBe(503);
    const get = await run(new Request(`${SELF}/v1/etherfi/handoff/start`), realEnv().env);
    expect([get.status, get.headers.get('allow'), get.headers.get('access-control-allow-origin')]).toEqual([405, 'POST', '*']);
    expect((await run(post('/v1/etherfi/handoff/start', { ...body, pad: 'x'.repeat(9000) }), realEnv().env)).status).toBe(413);
    expect(upstream(f, 'https://mcp.ether.fi/oauth2/register')).toHaveLength(1); // only the one start that went through
  });

  it('503 over plain http on a real host (the fixed redirect is https or loopback only); registration failure is passed on', async () => {
    const c = realEnv();
    const f = etherfiMock();
    const http = await run(new Request('http://w.test/v1/etherfi/handoff/start', {
      method: 'POST', body: JSON.stringify({ codeChallenge: CHALLENGE, claimHash: CLAIM_HASH }),
    }), c.env);
    expect([http.status, await http.json()]).toEqual([503, { error: 'unavailable' }]);
    expect(f).not.toHaveBeenCalled();
    expect(c.etherfiCount()).toBe(0);
    const local = await run(new Request('http://localhost:8787/v1/etherfi/handoff/start', {
      method: 'POST', body: JSON.stringify({ codeChallenge: CHALLENGE, claimHash: CLAIM_HASH }),
    }), c.env);
    expect(new URL(((await local.json()) as Started).authorizeUrl).searchParams.get('redirect_uri')).toBe('http://localhost:8787/etherfi/return');

    const down = realEnv();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('UPSTREAM_LEAK', { status: 500 }));
    const bad = await run(post('/v1/etherfi/handoff/start', { codeChallenge: CHALLENGE, claimHash: CLAIM_HASH }), down.env);
    expect([bad.status, await bad.text()]).toEqual([502, JSON.stringify({ error: 'upstream_error' })]);
    expect(down.keys()).toEqual([]);
  });
});

describe('the whole handoff: start -> return -> approve -> claim', () => {
  it('claims once, with the verifier and the fixed redirect URI sent upstream; the second claim is 410', async () => {
    const c = realEnv();
    const f = etherfiMock();
    const s = await start(c);

    // Before the browser arrived, and after it arrived but before Connect: still pending.
    const early = await claim(c, s.handoffId);
    expect([early.status, await early.json(), early.headers.get('access-control-allow-origin')]).toEqual([202, { status: 'pending' }, '*']);

    const page = await arrive(c, s.state);
    expect(page.status).toBe(200);
    const csp = expectPageHeaders(page);
    const html = await page.text();
    expectStaticHtml(html, csp);
    expect(html).toContain('Connect ether.fi to Two Cents?');
    expect(html).toContain(`<p class="code">${s.matchCode}</p>`);
    expect(html).toContain('Continue only if this same code is on your Two Cents screen.');
    expect(html).toContain('<form method="post" action="/etherfi/return/approve">');
    expect(html).toContain(`<input type="hidden" name="state" value="${s.state}">`);
    expect(html).toContain('<button class="go" type="submit" name="action" value="connect">Connect</button>');
    expect(html).toContain('<button class="no" type="submit" name="action" value="cancel">Cancel</button>');
    expect(html).not.toContain(AUTH_CODE); // the code is never written into the page
    expect(html).not.toContain(s.handoffId);
    const token = approveToken(html);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // Only the SHA-256 of the approve token is stored.
    expect(c.records()[0]).toMatchObject({ status: 'arrived', code: AUTH_CODE, approveHash: sha(token) });
    expect(JSON.stringify([...c.handoff().store.map])).not.toContain(token);
    expect((await claim(c, s.handoffId)).status).toBe(202);
    expect(upstream(f, 'https://mcp.ether.fi/oauth2/token')).toHaveLength(0);

    const approved = await submit(c, { state: s.state, approveToken: token, action: 'connect' });
    expect([approved.status, approved.headers.get('location')]).toEqual([303, '/etherfi/done?r=ok']);
    expect(approved.headers.get('cache-control')).toBe('no-store');
    expect(approved.headers.get('access-control-allow-origin')).toBeNull();
    expect(c.records()[0]).toMatchObject({ status: 'ready' });
    const done = await run(new Request(`${SELF}/etherfi/done?r=ok`), c.env);
    expect(done.status).toBe(200);
    expectStaticHtml(await done.clone().text(), expectPageHeaders(done));
    expect(await done.text()).toContain('Go back to Two Cents in the Even app. If it still says waiting, close and reopen it.');

    const before = c.etherfiCount();
    const ok = await run(post('/v1/etherfi/handoff/claim', { handoffId: s.handoffId, claimSecret: CLAIM_SECRET, codeVerifier: VERIFIER }, { origin: 'null' }), c.env);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe('*');
    expect(ok.headers.get('cache-control')).toBe('no-store');
    // Exactly the /v1/etherfi/token body plus clientId.
    expect(await ok.json()).toEqual({
      accessToken: ACCESS, expiresIn: 3600, refreshToken: REFRESH, scope: 'balances:read transactions:read', clientId: CLIENT_ID,
    });
    const tok = upstream(f, 'https://mcp.ether.fi/oauth2/token');
    expect(tok).toHaveLength(1);
    expect(Object.fromEntries(new URLSearchParams(tok[0]!.body as string))).toEqual({
      grant_type: 'authorization_code', client_id: CLIENT_ID, code: AUTH_CODE, code_verifier: VERIFIER,
      redirect_uri: FIXED_REDIRECT, resource: 'https://mcp.ether.fi/mcp',
    });
    expect(c.etherfiCount()).toBe(before + 1); // the exchange counts; the pending polls above did not
    expect(c.keys()).toEqual([]); // record and index are gone

    const again = await claim(c, s.handoffId);
    expect([again.status, await again.json()]).toEqual([410, { error: 'expired' }]);
    expect(upstream(f, 'https://mcp.ether.fi/oauth2/token')).toHaveLength(1);
    // The return link is dead too.
    expect((await arrive(c, s.state)).status).toBe(410);
  });

  it('the record is deleted BEFORE the exchange: an upstream failure is the usual error and the user starts again', async () => {
    for (const [upstreamRes, status, body] of [
      [() => new Response('UPSTREAM_LEAK', { status: 400 }), 400, { error: 'token_rejected' }],
      [() => new Response('UPSTREAM_LEAK', { status: 500 }), 502, { error: 'upstream_error' }],
      [() => tokenOk({ scope: 'balances:read cards:write' }), 403, { error: 'scope_not_allowed' }],
    ] as [() => Response, number, unknown][]) {
      const c = realEnv();
      let keysAtExchange: string[] | null = null;
      etherfiMock(() => { keysAtExchange = c.keys(); return upstreamRes(); });
      const a = await arrived(c);
      await submit(c, { state: a.state, approveToken: a.token, action: 'connect' });
      const res = await claim(c, a.handoffId);
      expect([res.status, await res.json()]).toEqual([status, body]);
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      expect(keysAtExchange).toEqual([]); // nothing was left when ether.fi was called
      expect((await claim(c, a.handoffId)).status).toBe(410);
    }
  });

  it('a wrong claimSecret is 403 and does not consume the record', async () => {
    const c = realEnv();
    const f = etherfiMock();
    const a = await arrived(c);
    await submit(c, { state: a.state, approveToken: a.token, action: 'connect' });
    const snapshot = JSON.stringify([...c.handoff().store.map]);
    for (const claimSecret of ['T'.repeat(43), `${CLAIM_SECRET.slice(0, 42)}T`, CLAIM_HASH]) {
      const res = await claim(c, a.handoffId, { claimSecret });
      expect([res.status, await res.json(), res.headers.get('access-control-allow-origin')]).toEqual([403, { error: 'forbidden' }, '*']);
    }
    expect(JSON.stringify([...c.handoff().store.map])).toBe(snapshot);
    expect(upstream(f, 'https://mcp.ether.fi/oauth2/token')).toHaveLength(0);
    // A verifier that is not the one the sign-in started with is refused as well, also without consuming it.
    const wrongVerifier = await claim(c, a.handoffId, { codeVerifier: 'w'.repeat(43) });
    expect([wrongVerifier.status, await wrongVerifier.json()]).toEqual([400, { error: 'invalid_request' }]);
    expect(JSON.stringify([...c.handoff().store.map])).toBe(snapshot);
    // An unknown handoffId (right secret) is simply gone.
    expect((await claim(c, 'x'.repeat(22))).status).toBe(410);
    expect((await claim(c, a.handoffId)).status).toBe(200); // the right secret still works afterwards
  });

  it.each([
    ['missing codeVerifier', { codeVerifier: undefined }],
    ['short claimSecret', { claimSecret: 'S'.repeat(42) }],
    ['bad handoffId', { handoffId: '../x' }],
    ['long handoffId', { handoffId: 'x'.repeat(23) }],
    ['short verifier', { codeVerifier: 'v'.repeat(42) }],
    ['extra key', { redirectUri: FIXED_REDIRECT }],
    ['client id supplied', { clientId: CLIENT_ID }],
  ])('claim: 400 invalid_request on %s, record untouched', async (_n, over) => {
    const c = realEnv();
    etherfiMock();
    const s = await start(c);
    const res = await claim(c, s.handoffId, over);
    expect(res.status).toBe(400);
    expect(await res.text()).toBe(JSON.stringify({ error: 'invalid_request' }));
    expect(c.records()).toHaveLength(1);
  });

  it('a wrong or missing approve token does not set ready', async () => {
    const c = realEnv();
    etherfiMock();
    const a = await arrived(c);
    const attempts: [Record<string, string>, Record<string, string>?][] = [
      [{ state: a.state, approveToken: 'A'.repeat(43), action: 'connect' }],
      [{ state: a.state, action: 'connect' }],
      [{ state: a.state, approveToken: '', action: 'connect' }],
      [{ state: a.state, approveToken: a.token.slice(1), action: 'connect' }],
      [{ state: a.state, approveToken: sha(a.token), action: 'connect' }], // the stored hash is not the token
      [{ state: 'x'.repeat(22), approveToken: a.token, action: 'connect' }],
      [{ approveToken: a.token, action: 'connect' }],
      [{ state: a.state, approveToken: a.token }],
      [{ state: a.state, approveToken: a.token, action: 'approve' }],
      [{ state: a.state, approveToken: 'A'.repeat(43), action: 'cancel' }], // Cancel needs the token too
      [{ state: a.state, approveToken: a.token, action: 'connect' }, { 'content-type': 'text/plain' }],
      [{ state: a.state, approveToken: a.token, action: 'connect', pad: 'x'.repeat(2000) }],
    ];
    for (const [fields, headers] of attempts) {
      const res = await submit(c, fields, headers);
      expect([res.status, res.headers.get('location')], JSON.stringify(fields)).toEqual([303, '/etherfi/done?r=expired']);
      expect(c.records()[0]).toMatchObject({ status: 'arrived' });
      expect((await claim(c, a.handoffId)).status).toBe(202);
    }
    // a doubled field is not accepted either
    const doubled = await run(new Request(`${SELF}/etherfi/return/approve`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: `state=${a.state}&approveToken=${a.token}&action=cancel&action=connect`,
    }), c.env);
    expect(doubled.headers.get('location')).toBe('/etherfi/done?r=expired');
    expect(c.records()[0]).toMatchObject({ status: 'arrived' });
    const expired = await run(new Request(`${SELF}/etherfi/done?r=expired`), c.env);
    expect(expired.status).toBe(410);
    expect(await expired.text()).toContain('This link has expired');
    // ...and the real token still works after all of that.
    expect((await submit(c, { state: a.state, approveToken: a.token, action: 'connect' })).headers.get('location')).toBe('/etherfi/done?r=ok');
  });

  it('the approve token belongs to the code that arrived with it: a later arrival replaces both', async () => {
    const c = realEnv();
    const f = etherfiMock();
    const a = await arrived(c);
    // Someone who knows the link loads the return URL with another code: they get their own token, for their own code.
    const other = approveToken(await (await arrive(c, a.state, 'OTHER_CODE_999')).text());
    expect(other).not.toBe(a.token);
    expect(c.records()[0]).toMatchObject({ status: 'arrived', code: 'OTHER_CODE_999', approveHash: sha(other) });
    // The first page's token can no longer approve anything.
    expect((await submit(c, { state: a.state, approveToken: a.token, action: 'connect' })).headers.get('location')).toBe('/etherfi/done?r=expired');
    expect(c.records()[0]).toMatchObject({ status: 'arrived' });
    await submit(c, { state: a.state, approveToken: other, action: 'connect' });
    await claim(c, a.handoffId);
    expect(new URLSearchParams(upstream(f, 'https://mcp.ether.fi/oauth2/token')[0]!.body as string).get('code')).toBe('OTHER_CODE_999');
  });

  it('once approved, another arrival cannot swap the code or re-open the confirmation', async () => {
    const c = realEnv();
    const f = etherfiMock();
    const a = await arrived(c);
    await submit(c, { state: a.state, approveToken: a.token, action: 'connect' });
    const late = await arrive(c, a.state, 'LATE_CODE_000');
    expect(late.status).toBe(200);
    const html = await late.text();
    expect(html).toContain('Done');
    expect(html).not.toContain('<form');
    expect(c.records()[0]).toMatchObject({ status: 'ready', code: AUTH_CODE, approveHash: sha(a.token) });
    // Pressing Connect twice is harmless.
    expect((await submit(c, { state: a.state, approveToken: a.token, action: 'connect' })).headers.get('location')).toBe('/etherfi/done?r=ok');
    await claim(c, a.handoffId);
    expect(new URLSearchParams(upstream(f, 'https://mcp.ether.fi/oauth2/token')[0]!.body as string).get('code')).toBe(AUTH_CODE);
  });

  it('Cancel deletes the record', async () => {
    const c = realEnv();
    const f = etherfiMock();
    const a = await arrived(c);
    const res = await submit(c, { state: a.state, approveToken: a.token, action: 'cancel' });
    expect([res.status, res.headers.get('location')]).toEqual([303, '/etherfi/done?r=cancel']);
    expect(c.keys()).toEqual([]);
    const page = await run(new Request(`${SELF}/etherfi/done?r=cancel`), c.env);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('Cancelled');
    expect(html).toContain('Go back to Two Cents in the Even app.');
    const gone = await claim(c, a.handoffId);
    expect([gone.status, await gone.json()]).toEqual([410, { error: 'expired' }]);
    expect(upstream(f, 'https://mcp.ether.fi/oauth2/token')).toHaveLength(0);
  });

  it('an ?error= request after the person approved leaves the sign-in claimable', async () => {
    const c = realEnv();
    etherfiMock();
    const a = await arrived(c);
    await submit(c, { state: a.state, approveToken: a.token, action: 'connect' });
    const res = await run(new Request(`${SELF}/etherfi/return?error=access_denied&state=${a.state}`), c.env);
    expect(res.status).toBe(200);
    expect((await claim(c, a.handoffId)).status).toBe(200);
    expect((await claim(c, a.handoffId)).status).toBe(410);
  });

  it('error=access_denied on return removes the record and says the sign-in was cancelled', async () => {
    const c = realEnv();
    etherfiMock();
    const s = await start(c);
    const res = await run(new Request(`${SELF}/etherfi/return?error=access_denied&error_description=%3Cscript%3Ealert(1)%3C%2Fscript%3E&state=${s.state}`), c.env);
    expect(res.status).toBe(200);
    const csp = expectPageHeaders(res);
    const html = await res.text();
    expectStaticHtml(html, csp);
    expect(html).toContain('Sign-in was cancelled');
    expect(html).not.toContain('alert'); // nothing from the query string is shown
    expect(c.keys()).toEqual([]);
    expect((await claim(c, s.handoffId)).status).toBe(410);
    // With an unknown state there is nothing to remove; the page is the same and nothing else is touched.
    const other = await start(c);
    const unknown = await run(new Request(`${SELF}/etherfi/return?error=server_error&state=${'z'.repeat(22)}`), c.env);
    expect(await unknown.text()).toContain('Sign-in was cancelled');
    expect(c.records()).toHaveLength(1);
    expect((await claim(c, other.handoffId)).status).toBe(202);
  });

  it.each([
    ['an unknown state', `?code=${AUTH_CODE}&state=${'u'.repeat(22)}`],
    ['a malformed state', `?code=${AUTH_CODE}&state=%3Cscript%3E`],
    ['no state', `?code=${AUTH_CODE}`],
    ['no code', `?state=${'u'.repeat(22)}`],
    ['nothing', ''],
  ])('return with %s shows the expired page', async (_n, query) => {
    const c = realEnv();
    etherfiMock();
    await start(c);
    const res = await run(new Request(`${SELF}/etherfi/return${query}`), c.env);
    expect(res.status).toBe(410);
    const csp = expectPageHeaders(res);
    const html = await res.text();
    expectStaticHtml(html, csp);
    expect(html).toContain('This link has expired');
    expect(html).toContain('Go back to Two Cents in the Even app.');
    expect(html).not.toContain('<form');
    expect(c.records()).toHaveLength(1);
    expect(c.records()[0]).toMatchObject({ status: 'started' });
  });

  it('a state given twice, or a code with characters outside the allowed set, is not accepted', async () => {
    const c = realEnv();
    etherfiMock();
    const s = await start(c);
    for (const query of [`?code=${AUTH_CODE}&state=${s.state}&state=${s.state}`, `?code=a%20b&state=${s.state}`, `?code=${'c'.repeat(2049)}&state=${s.state}`]) {
      expect((await run(new Request(`${SELF}/etherfi/return${query}`), c.env)).status).toBe(410);
    }
    expect(c.records()[0]).toMatchObject({ status: 'started' });
  });
});

describe('expiry and cleanup', () => {
  it('ten minutes after start: claim is 410, the return link shows the expired page, approve does nothing', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = Date.parse('2026-12-01T10:00:00.000Z');
    vi.setSystemTime(t0);
    const c = realEnv();
    const f = etherfiMock();
    const a = await arrived(c);
    await submit(c, { state: a.state, approveToken: a.token, action: 'connect' }); // even a READY record expires
    const b = await start(c);
    const d = await arrived(c);

    vi.setSystemTime(t0 + HANDOFF_TTL_MS - 1);
    expect((await claim(c, b.handoffId)).status).toBe(202); // one millisecond before: still alive

    vi.setSystemTime(t0 + HANDOFF_TTL_MS);
    const late = await claim(c, a.handoffId);
    expect([late.status, await late.json()]).toEqual([410, { error: 'expired' }]);
    expect(upstream(f, 'https://mcp.ether.fi/oauth2/token')).toHaveLength(0); // the stored code was never used
    const page = await arrive(c, b.state);
    expect(page.status).toBe(410);
    expect(await page.text()).toContain('This link has expired');
    expect((await submit(c, { state: d.state, approveToken: d.token, action: 'connect' })).headers.get('location')).toBe('/etherfi/done?r=expired');
    // Each of those reads deleted the expired record it touched (lazily), index entry included.
    expect(c.keys()).toEqual([]);
    expect((await claim(c, d.handoffId)).status).toBe(410);
  });

  it('the alarm sweeps expired records nobody asked about and re-arms for the next live one', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = Date.parse('2026-12-01T10:00:00.000Z');
    vi.setSystemTime(t0);
    const c = realEnv();
    etherfiMock();
    const first = await start(c);
    expect(c.handoff().store.alarm()).toBe(t0 + HANDOFF_TTL_MS + 1000);
    vi.setSystemTime(t0 + 60_000);
    await arrived(c);
    vi.setSystemTime(t0 + 120_000);
    const third = await start(c);
    expect(c.handoff().store.alarm()).toBe(t0 + HANDOFF_TTL_MS + 1000); // still the earliest
    expect(c.keys()).toHaveLength(6);
    expect(c.instances.get('global')!.store.alarm()).toBeNull(); // the counters instance never has an alarm

    vi.setSystemTime(t0 + HANDOFF_TTL_MS + 1000);
    c.handoff().store.fireAlarm();
    await c.handoff().obj.alarm();
    expect(c.keys().some((k) => k.includes(first.handoffId) || k.includes(first.state))).toBe(false);
    expect(c.keys()).toHaveLength(4);
    expect(c.handoff().store.alarm()).toBe(t0 + 60_000 + HANDOFF_TTL_MS + 1000);

    vi.setSystemTime(t0 + 60_000 + HANDOFF_TTL_MS + 1000);
    c.handoff().store.fireAlarm();
    await c.handoff().obj.alarm();
    expect(c.keys().sort()).toEqual([`ho:${third.handoffId}`, `hs:${third.state}`].sort());

    vi.setSystemTime(t0 + 120_000 + HANDOFF_TTL_MS + 1000);
    c.handoff().store.fireAlarm();
    await c.handoff().obj.alarm();
    expect(c.keys()).toEqual([]);
    expect(c.handoff().store.alarm()).toBeNull(); // nothing left, nothing scheduled
    // The next start schedules a fresh alarm.
    await start(c);
    expect(c.handoff().store.alarm()).toBe(Date.now() + HANDOFF_TTL_MS + 1000);
  });

  it('sweep: removes malformed records and orphaned index entries, in batches of at most 128 keys', async () => {
    const s = memStorage();
    const now = 1_000_000;
    const rec = (i: number, expiresAt: number) => ({
      state: `st${i}`, claimHash: 'h', codeChallenge: 'c', clientId: 'id', matchCode: 'ABCDEF', status: 'started', expiresAt,
    });
    for (let i = 0; i < 200; i++) { s.map.set(`ho:id${i}`, rec(i, now - 1)); s.map.set(`hs:st${i}`, `id${i}`); }
    s.map.set('ho:live', rec(999, now + 5000)); s.map.set('hs:st999', 'live');
    s.map.set('ho:junk', { nope: true });
    s.map.set('hs:orphan', 'missing');
    s.map.set('c:etherfi', { day: '2026-12-01', count: 3 }); // other keys of the class are never touched
    await sweepHandoffs(s.api, now);
    expect([...s.map.keys()].sort()).toEqual(['c:etherfi', 'ho:live', 'hs:st999']);
    expect(s.alarm()).toBe(now + 5000 + 1000);
  });

  it('storage operations refuse malformed input and never create a record twice', async () => {
    const s = memStorage();
    const record = { state: 'st1', claimHash: 'h1', codeChallenge: 'c1', clientId: 'id', matchCode: 'ABCDEF', status: 'started', expiresAt: 2000 };
    expect(await handoffOp(s.api, 'create', { handoffId: 'a', record }, 1000)).toEqual({ ok: true });
    expect(await handoffOp(s.api, 'create', { handoffId: 'a', record: { ...record, state: 'st2' } }, 1000)).toEqual({ ok: false });
    expect(await handoffOp(s.api, 'create', { handoffId: 'b', record }, 1000)).toEqual({ ok: false }); // same state
    expect(await handoffOp(s.api, 'create', { handoffId: 'c', record: { ...record, state: 'st3', status: 'ready' } }, 1000)).toEqual({ ok: false });
    expect(await handoffOp(s.api, 'create', { handoffId: 'd', record: { ...record, state: 'st4', expiresAt: 1000 } }, 1000)).toEqual({ ok: false });
    expect(await handoffOp(s.api, 'create', { handoffId: 'e' }, 1000)).toEqual({ ok: false });
    expect([...s.map.keys()].sort()).toEqual(['ho:a', 'hs:st1']);
    expect(await handoffOp(s.api, 'claim', { handoffId: 'a', claimHash: 'h1', codeChallenge: 'c1' }, 1000)).toEqual({ status: 'pending' });
    expect(await handoffOp(s.api, 'approve', { state: 'st1', approveHash: 'x', action: 'connect' }, 1000)).toEqual({ status: 'rejected' }); // nothing arrived yet
    expect(await handoffOp(s.api, 'nope', {}, 1000)).toEqual({ status: 'expired' });
    expect(await handoffOp(s.api, 'claim', null, 1000)).toEqual({ status: 'expired' });
    expect(await handoffOp(s.api, 'claim', { handoffId: 'a', claimHash: 'h1', codeChallenge: 'c1' }, 2000)).toEqual({ status: 'expired' });
    expect([...s.map.keys()]).toEqual([]);
  });

  it('helpers: unbiased match codes from the unambiguous alphabet; constant-time equality', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const code = newMatchCode();
      expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
      expect(code).not.toMatch(/[IO01]/);
      for (const ch of code) seen.add(ch);
    }
    expect(seen.size).toBe(32);
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(safeEqual('', '')).toBe(true);
  });
});

describe('limits, methods and privacy', () => {
  it('claim polls and the pages each have their own per-IP budget; the limiter fails closed', async () => {
    const c = realEnv();
    etherfiMock();
    const ip = { 'cf-connecting-ip': '203.0.113.9' };
    const s = await start(c);
    c.limiterKeys.length = 0;
    await run(post('/v1/etherfi/handoff/start', { codeChallenge: CHALLENGE, claimHash: CLAIM_HASH }, ip), c.env);
    await run(post('/v1/etherfi/handoff/claim', { handoffId: s.handoffId, claimSecret: CLAIM_SECRET, codeVerifier: VERIFIER }, ip), c.env);
    const page = await run(new Request(`${SELF}/etherfi/return?code=${AUTH_CODE}&state=${s.state}`, { headers: ip }), c.env);
    await run(new Request(`${SELF}/etherfi/return/approve`, {
      method: 'POST', headers: { ...ip, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ state: s.state, approveToken: approveToken(await page.text()), action: 'connect' }).toString(),
    }), c.env);
    await run(new Request(`${SELF}/etherfi/done?r=ok`, { headers: ip }), c.env); // static: no limiter, no storage
    await run(new Request(`${SELF}/billing/return?r=success`, { headers: ip }), c.env);
    expect(c.limiterKeys).toEqual(['203.0.113.9', 'claim:203.0.113.9', 'page:203.0.113.9', 'page:203.0.113.9']);

    // Only the "claim:" budget is used up: the claim is 429, the confirmation page still opens.
    const pollsOnly = realEnv({ RATE_LIMITER: { limit: async ({ key }) => ({ success: !key.startsWith('claim:') }) } });
    const p = await start(pollsOnly);
    const limited = await claim(pollsOnly, p.handoffId);
    expect([limited.status, await limited.json(), limited.headers.get('retry-after'), limited.headers.get('access-control-allow-origin')])
      .toEqual([429, { error: 'rate_limited' }, '60', '*']);
    expect((await arrive(pollsOnly, p.state)).status).toBe(200);

    // The "page:" budget used up: a page (not JSON) says so, and nothing is stored or consumed.
    const pagesOnly = realEnv({ RATE_LIMITER: { limit: async ({ key }) => ({ success: !key.startsWith('page:') }) } });
    const q = await start(pagesOnly);
    const busy = await arrive(pagesOnly, q.state);
    expect(busy.status).toBe(429);
    expectStaticHtml(await busy.clone().text(), expectPageHeaders(busy));
    expect(await busy.text()).toContain('Wait a minute, then reload this page.');
    expect(pagesOnly.records()[0]).toMatchObject({ status: 'started' });
    expect((await submit(pagesOnly, { state: q.state, approveToken: 'A'.repeat(43), action: 'cancel' })).status).toBe(429);

    // No limiter bound, or one that throws: 503 for the API, an error page for the browser.
    for (const RATE_LIMITER of [undefined, { limit: async () => { throw new Error('x'); } }]) {
      const down = realEnv({ RATE_LIMITER });
      expect((await claim(down, s.handoffId)).status).toBe(503);
      const res = await arrive(down, s.state);
      expect(res.status).toBe(503);
      expect(await res.text()).toContain('Reload this page to try again.');
    }
  });

  it('storage unavailable: 503 for the API and an error page for the browser; nothing is invented', async () => {
    etherfiMock();
    const broken = makeEnv({
      DAILY_CAP: {
        idFromName: (n: string) => n,
        get: (n: string) => ({
          fetch: async (u: string) => {
            if (n === HANDOFF_INSTANCE) throw new Error('down');
            return Response.json(new URL(u).pathname === '/hit' ? { allowed: true } : { clientId: CLIENT_ID });
          },
        }),
      } as unknown as DurableObjectNamespace,
    });
    const started = await run(post('/v1/etherfi/handoff/start', { codeChallenge: CHALLENGE, claimHash: CLAIM_HASH }), broken);
    expect([started.status, await started.json()]).toEqual([503, { error: 'unavailable' }]);
    const claimed = await run(post('/v1/etherfi/handoff/claim', { handoffId: 'x'.repeat(22), claimSecret: CLAIM_SECRET, codeVerifier: VERIFIER }), broken);
    expect([claimed.status, claimed.headers.get('access-control-allow-origin')]).toEqual([503, '*']);
    expect((await run(new Request(`${SELF}/etherfi/return?code=${AUTH_CODE}&state=${'s'.repeat(22)}`), broken)).status).toBe(503);
    const posted = await run(new Request(`${SELF}/etherfi/return/approve`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ state: 's'.repeat(22), approveToken: 'A'.repeat(43), action: 'connect' }).toString(),
    }), broken);
    expect(posted.status).toBe(503);
    // A storage that answers with something this code does not know (the shared test double) is treated the same way.
    const odd = await run(post('/v1/etherfi/handoff/claim', { handoffId: 'x'.repeat(22), claimSecret: CLAIM_SECRET, codeVerifier: VERIFIER }), makeEnv());
    expect(odd.status).toBe(503);
  });

  it('methods: the API routes are POST only; each page answers only its own method, with a page', async () => {
    const c = realEnv();
    for (const path of ['/v1/etherfi/handoff/start', '/v1/etherfi/handoff/claim']) {
      const res = await run(new Request(`${SELF}${path}`), c.env);
      expect([res.status, res.headers.get('allow'), await res.json()]).toEqual([405, 'POST', { error: 'method_not_allowed' }]);
    }
    const cases: [string, string, string][] = [
      ['POST', '/etherfi/return', 'GET'], ['OPTIONS', '/etherfi/return', 'GET'], ['GET', '/etherfi/return/approve', 'POST'],
      ['POST', '/etherfi/done', 'GET'], ['POST', '/billing/return', 'GET'], ['OPTIONS', '/billing/return', 'GET'],
    ];
    for (const [method, path, allow] of cases) {
      const res = await run(new Request(`${SELF}${path}`, { method, headers: { origin: 'https://other.example' } }), c.env);
      expect([res.status, res.headers.get('allow')], `${method} ${path}`).toEqual([405, allow]);
      expectPageHeaders(res);
    }
    expect(c.limiterKeys).toEqual([]);
    for (const path of ['/etherfi', '/etherfi/', '/etherfi/return/', '/etherfi/return/approve/x', '/billing', '/billing/return/x']) {
      const res = await run(new Request(`${SELF}${path}`), c.env);
      expect([res.status, res.headers.get('access-control-allow-origin')], path).toEqual([404, null]);
    }
  });

  it('never logs a code, state, secret, token or the match code', async () => {
    const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const c = realEnv();
    etherfiMock();
    const a = await arrived(c);
    await claim(c, a.handoffId, { claimSecret: 'T'.repeat(43) });
    await submit(c, { state: a.state, approveToken: 'A'.repeat(43), action: 'connect' });
    await submit(c, { state: a.state, approveToken: a.token, action: 'connect' });
    await claim(c, a.handoffId);
    await claim(c, a.handoffId);
    const b = await arrived(c);
    await run(new Request(`${SELF}/etherfi/return?error=access_denied&state=${b.state}`), c.env);
    const d = await arrived(c);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('x', { status: 500 }));
    await submit(c, { state: d.state, approveToken: d.token, action: 'connect' });
    await claim(c, d.handoffId);
    const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    for (const secret of [
      AUTH_CODE, CLAIM_SECRET, CLAIM_HASH, VERIFIER, CHALLENGE, ACCESS, REFRESH, CLIENT_ID,
      a.handoffId, a.state, a.token, a.matchCode, b.state, d.token, d.handoffId,
    ]) expect(logged).not.toContain(secret);
  });
});

describe('refresh for an account connected through the handoff', () => {
  const refreshBody = (o: Record<string, unknown> = {}) => ({ clientId: CLIENT_ID, refreshToken: REFRESH, redirectUri: FIXED_REDIRECT, ...o });

  it('accepts exactly <self origin>/etherfi/return, with the same registered-client check', async () => {
    const c = realEnv();
    const f = etherfiMock(() => tokenOk({ refresh_token: 'ROTATED_SECRET_1' }));
    // Before any handoff registered a client for the fixed URI there is nothing to refresh against.
    expect((await run(post('/v1/etherfi/refresh', refreshBody()), c.env)).status).toBe(400);
    await start(c);
    const res = await run(post('/v1/etherfi/refresh', refreshBody()), c.env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accessToken: ACCESS, expiresIn: 3600, refreshToken: 'ROTATED_SECRET_1', scope: 'balances:read transactions:read' });
    const tok = upstream(f, 'https://mcp.ether.fi/oauth2/token');
    expect(Object.fromEntries(new URLSearchParams(tok[0]!.body as string))).toEqual({
      grant_type: 'refresh_token', refresh_token: REFRESH, client_id: CLIENT_ID, resource: 'https://mcp.ether.fi/mcp',
    });
    // Not the client this Worker registered for that URI -> refused before any upstream call.
    expect((await run(post('/v1/etherfi/refresh', refreshBody({ clientId: 'someone_else' })), c.env)).status).toBe(400);
    expect(upstream(f, 'https://mcp.ether.fi/oauth2/token')).toHaveLength(1);
  });

  it.each([
    ['a trailing slash', `${FIXED_REDIRECT}/`],
    ['a query', `${FIXED_REDIRECT}?x=1`],
    ['an empty query', `${FIXED_REDIRECT}?`],
    ['a fragment', `${FIXED_REDIRECT}#x`],
    ['another origin', 'https://evil.example/etherfi/return'],
    ['http', 'http://w.test/etherfi/return'],
    ['another path', `${SELF}/etherfi/done`],
    ['upper case', `${SELF}/Etherfi/Return`],
    ['userinfo', 'https://u:p@w.test/etherfi/return'],
  ])('refresh refuses %s', async (_n, redirectUri) => {
    const c = realEnv();
    const f = etherfiMock();
    await start(c);
    const res = await run(post('/v1/etherfi/refresh', refreshBody({ redirectUri })), c.env);
    expect(res.status).toBe(400);
    expect(upstream(f, 'https://mcp.ether.fi/oauth2/token')).toHaveLength(0);
  });

  it('the fixed URI is never a client-selectable redirect: register and token still refuse it', async () => {
    const c = realEnv();
    const f = etherfiMock();
    await start(c); // the client for the fixed URI is cached now, so only the allowlist stands in the way
    const registered = upstream(f, 'https://mcp.ether.fi/oauth2/register').length;
    const reg = await run(post('/v1/etherfi/register', { redirectUri: FIXED_REDIRECT }), c.env);
    expect([reg.status, await reg.json()]).toEqual([400, { error: 'invalid_request' }]);
    const tok = await run(post('/v1/etherfi/token', { clientId: CLIENT_ID, code: AUTH_CODE, codeVerifier: VERIFIER, redirectUri: FIXED_REDIRECT }), c.env);
    expect([tok.status, await tok.json()]).toEqual([400, { error: 'invalid_request' }]);
    expect(upstream(f, 'https://mcp.ether.fi/oauth2/register')).toHaveLength(registered);
    expect(upstream(f, 'https://mcp.ether.fi/oauth2/token')).toHaveLength(0);
  });

  it('over plain http on a real host there is no fixed URI to accept', async () => {
    const c = realEnv();
    etherfiMock();
    await start(c);
    const res = await run(new Request('http://w.test/v1/etherfi/refresh', {
      method: 'POST', body: JSON.stringify(refreshBody({ redirectUri: 'http://w.test/etherfi/return' })),
    }), c.env);
    expect(res.status).toBe(400);
  });
});

describe('static pages', () => {
  it.each([
    ['success', 'Checkout complete', 'Go back to Two Cents in the Even app. If it still says waiting, close and reopen it.'],
    ['cancel', 'Checkout cancelled', 'Go back to Two Cents in the Even app.'],
    ['portal', 'Done', 'Go back to Two Cents in the Even app.'],
  ])('GET /billing/return?r=%s', async (r, heading, text) => {
    const hit = vi.fn(async () => Response.json({ allowed: true }));
    const limit = vi.fn(async () => ({ success: true }));
    const env = makeEnv({ RATE_LIMITER: { limit }, DAILY_CAP: { idFromName: () => ({}), get: () => ({ fetch: hit }) } as unknown as DurableObjectNamespace });
    const f = vi.spyOn(globalThis, 'fetch');
    const res = await run(new Request(`${SELF}/billing/return?r=${r}`, { headers: { origin: 'https://checkout.stripe.com' } }), env);
    expect(res.status).toBe(200);
    const csp = expectPageHeaders(res);
    const html = await res.text();
    expectStaticHtml(html, csp);
    expect(html).toContain(`<h1>${heading}</h1>`);
    expect(html).toContain(text);
    // A fixed page: no Stripe call, no storage, no limiter.
    expect(f).not.toHaveBeenCalled();
    expect(hit).not.toHaveBeenCalled();
    expect(limit).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown r', '?r=%3Cscript%3Ealert(1)%3C/script%3E'],
    ['no r', ''],
    ['r given twice', '?r=success&r=cancel'],
    ['a session id someone appended', '?session_id=cs_test_a1B2c3D4e5F6g7H8'],
  ])('GET /billing/return with %s shows only the way back', async (_n, query) => {
    const res = await run(new Request(`${SELF}/billing/return${query}`), makeEnv());
    expect(res.status).toBe(200);
    const csp = expectPageHeaders(res);
    const html = await res.text();
    expectStaticHtml(html, csp);
    expect(html).toContain('<h1>Two Cents</h1><p>Go back to Two Cents in the Even app.</p>');
    expect(html).not.toMatch(/alert|cs_test|Checkout/);
  });

  it('GET /etherfi/done: ok, cancel, and anything else reads as expired', async () => {
    const page = async (q: string) => { const r = await run(new Request(`${SELF}/etherfi/done${q}`), makeEnv()); return [r.status, await r.text()] as const; };
    expect((await page('?r=ok'))[1]).toContain('<h1>Done</h1>');
    expect((await page('?r=cancel'))[1]).toContain('<h1>Cancelled</h1>');
    for (const q of ['', '?r=expired', '?r=%3Cb%3E', '?r=ok&r=ok']) {
      const [status, html] = await page(q);
      expect(status).toBe(410);
      expect(html).toContain('This link has expired');
      expect(html).not.toContain('<b>');
    }
  });

  it('every dynamic value is HTML-escaped', async () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&</a>`)).toBe('&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
    const html = await (await confirmPage('<b>"&\'', 'st"><script>alert(1)</script>', 'tok"onfocus="x')).text();
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>');
    expect(html).toContain('<p class="code">&lt;b&gt;&quot;&amp;&#39;</p>');
    expect(html).toContain('name="state" value="st&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"');
    expect(html).toContain('name="approveToken" value="tok&quot;onfocus=&quot;x"');
  });
});
