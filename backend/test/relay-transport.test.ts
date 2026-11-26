import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.ts';
import type { Env } from '../src/index.ts';
import { makeEnv, post } from './helpers.ts';

afterEach(() => vi.restoreAllMocks());

const RELAY = 'https://two-cents-relay.vercel.app/api/etherfi';
const RSECRET = 'RELAY_SECRET_VALUE_1';
const REDIRECT = 'https://w.test/?etherfi=callback';
const TOKEN = 'tok_SECRET_abcdefghijkl';
const acct = { hasVault: true, currency: 'USD', totalBalance: '10.5', availableBalance: '9', creditLimit: '0', borrowed: '0', tradingPositionsIncluded: false };

function env(over: Partial<Env> = {}): Env {
  const store = new Map<string, string>([[REDIRECT, 'cid1']]);
  const ns = {
    idFromName: () => ({}),
    get: () => ({
      fetch: async (url: string, init: RequestInit) => {
        const path = new URL(url).pathname;
        const b = JSON.parse(init.body as string);
        if (path === '/hit') return Response.json({ allowed: true });
        if (path === '/client/put' && !store.has(b.redirectUri)) store.set(b.redirectUri, b.clientId);
        return Response.json({ clientId: store.get(b.redirectUri) ?? null });
      },
    }),
  } as unknown as DurableObjectNamespace;
  return makeEnv({ DAILY_CAP: ns, ETHERFI_RELAY_URL: RELAY, ETHERFI_RELAY_SECRET: RSECRET, ...over });
}
const envelope = (status: number, body: unknown, headers: Record<string, string> = { 'content-type': 'application/json' }) =>
  Response.json({ status, headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
const rpc = (id: unknown, result: unknown) => ({ jsonrpc: '2.0', id, result });

function relayMcp() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (_u, init) => {
    const sent = JSON.parse((init as RequestInit).body as string) as { target: string; headers: Record<string, string>; body: string };
    const b = JSON.parse(sent.body) as { id?: number; method: string };
    if (b.method === 'initialize') return envelope(200, rpc(b.id, { protocolVersion: '2025-06-18' }), { 'content-type': 'application/json', 'mcp-session-id': 'sess1' });
    if (b.method === 'notifications/initialized') return envelope(202, '');
    if (b.method === 'tools/list') return envelope(200, rpc(b.id, { tools: [{ name: 'get_main_account', annotations: { readOnlyHint: true, destructiveHint: false } }] }));
    return envelope(200, rpc(b.id, { structuredContent: acct }));
  });
}
const bal = (e: Env) => worker.fetch(post('/v1/etherfi/balance', '', { authorization: `Bearer ${TOKEN}` }), e);
const reg = (e: Env) => worker.fetch(post('/v1/etherfi/register', { redirectUri: 'https://w.test/' }), e);
const tok = (e: Env) => worker.fetch(post('/v1/etherfi/token', { clientId: 'cid1', code: 'code123', codeVerifier: 'a'.repeat(43), redirectUri: REDIRECT }), e);

describe('relay transport', () => {
  it('routes register via the relay', async () => {
    const e = env();
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(envelope(201, { client_id: 'cid9' }));
    const r = await reg(e);
    expect(await r.json()).toEqual({ clientId: 'cid9' });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe(RELAY);
    expect((init as RequestInit).headers).toMatchObject({ 'x-relay-secret': RSECRET });
    const sent = JSON.parse((init as RequestInit).body as string);
    expect(sent.target).toBe('register');
    expect(sent.headers).toEqual({ 'content-type': 'application/json', accept: 'application/json' });
    expect(JSON.parse(sent.body)).toMatchObject({ token_endpoint_auth_method: 'none' });
  });
  it('routes token via the relay with parsing and scope checks applied', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(envelope(200, { access_token: TOKEN, token_type: 'Bearer', scope: 'balances:read', expires_in: 3600 }));
    const r = await tok(env());
    expect(await r.json()).toEqual({ accessToken: TOKEN, expiresIn: 3600, scope: 'balances:read' });
    const sent = JSON.parse((f.mock.calls[0]![1] as RequestInit).body as string);
    expect(sent.target).toBe('token');
    expect(new URLSearchParams(sent.body).get('grant_type')).toBe('authorization_code');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(envelope(200, { access_token: TOKEN, token_type: 'Bearer', scope: 'balances:read admin', expires_in: 3600 }));
    expect((await tok(env())).status).toBe(403);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(envelope(400, 'bad'));
    expect((await tok(env())).status).toBe(400);
  });
  it('routes every MCP call via the relay, keeping session headers and annotation checks', async () => {
    const f = relayMcp();
    const r = await bal(env());
    expect(r.status).toBe(200);
    expect(f).toHaveBeenCalledTimes(4);
    const sents = f.mock.calls.map((c) => { expect(c[0]).toBe(RELAY); return JSON.parse((c[1] as RequestInit).body as string); });
    expect(sents.every((s) => s.target === 'mcp')).toBe(true);
    expect(sents[0].headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(sents[3].headers['mcp-session-id']).toBe('sess1');
    expect(sents[3].headers['mcp-protocol-version']).toBe('2025-06-18');
    // annotation check still enforced on relayed responses
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_u, init) => {
      const b = JSON.parse(JSON.parse((init as RequestInit).body as string).body) as { id?: number; method: string };
      if (b.method === 'initialize') return envelope(200, rpc(b.id, {}));
      if (b.method === 'notifications/initialized') return envelope(202, '');
      return envelope(200, rpc(b.id, { tools: [{ name: 'get_main_account', annotations: { readOnlyHint: false, destructiveHint: false } }] }));
    });
    expect((await bal(env())).status).toBe(502);
  });
  it('maps an upstream 401 inside the envelope to token_rejected', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(envelope(401, ''));
    expect((await bal(env())).status).toBe(401);
  });
  it('uses direct fetch when relay vars are unset', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ client_id: 'cid9' }, { status: 201 }));
    const r = await reg(env({ ETHERFI_RELAY_URL: undefined, ETHERFI_RELAY_SECRET: undefined }));
    expect(r.status).toBe(200);
    expect(f.mock.calls[0]![0]).toBe('https://mcp.ether.fi/oauth2/register');
  });
  it('fails closed (502) on partial or non-https relay config, without any fetch', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    for (const o of [{ ETHERFI_RELAY_SECRET: undefined }, { ETHERFI_RELAY_URL: undefined }, { ETHERFI_RELAY_URL: 'http://two-cents-relay.vercel.app/api/etherfi' }, { ETHERFI_RELAY_URL: 'nope' }]) {
      expect((await reg(env(o))).status).toBe(502);
    }
    expect(f).not.toHaveBeenCalled();
  });
  it('maps relay errors to 502/504', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    f.mockResolvedValue(Response.json({ error: 'upstream_timeout' }, { status: 504 }));
    expect((await bal(env())).status).toBe(504);
    for (const s of [401, 503, 502, 413]) {
      f.mockResolvedValue(Response.json({ error: 'x' }, { status: s }));
      expect((await bal(env())).status).toBe(502);
    }
    f.mockResolvedValue(new Response('not json', { status: 200 }));
    expect((await bal(env())).status).toBe(502);
    f.mockResolvedValue(Response.json({ status: 'x', headers: {}, body: '' }));
    expect((await bal(env())).status).toBe(502);
    f.mockRejectedValue(Object.assign(new Error('t'), { name: 'TimeoutError' }));
    expect((await bal(env())).status).toBe(504);
    f.mockRejectedValue(new TypeError('net'));
    expect((await bal(env())).status).toBe(502);
  });
  it('enforces the existing body cap on relayed upstream bodies', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(envelope(200, 'x'.repeat(65 * 1024)));
    expect((await bal(env())).status).toBe(502);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(envelope(201, { client_id: 'c' }, { 'content-type': 'application/json' }));
    expect((await reg(env())).status).toBe(200);
  });
  it('never leaks the relay secret, token or upstream body in responses or logs', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const f = vi.spyOn(globalThis, 'fetch');
    const texts: string[] = [];
    f.mockResolvedValue(envelope(500, 'UPSTREAM_LEAK'));
    texts.push(await (await bal(env())).text(), await (await reg(env())).text(), await (await tok(env())).text());
    f.mockResolvedValue(Response.json({ error: 'unauthorized', echo: RSECRET }, { status: 401 }));
    texts.push(await (await bal(env())).text());
    f.mockRejectedValue(new Error(`fail ${RSECRET} ${TOKEN}`));
    texts.push(await (await bal(env())).text());
    for (const t of texts) { expect(t).not.toContain(RSECRET); expect(t).not.toContain(TOKEN); expect(t).not.toContain('UPSTREAM_LEAK'); }
    spies.forEach((s) => expect(s).not.toHaveBeenCalled());
  });
});
