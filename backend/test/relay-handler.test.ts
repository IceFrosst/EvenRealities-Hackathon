import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Readable } from 'node:stream';

type Handler = (req: unknown, res: unknown) => Promise<void>;
const modPath = new URL('../../relay/api/etherfi.js', import.meta.url).href;
const load = async () => (await import(/* @vite-ignore */ modPath)) as { default: Handler };

const SECRET = 'relay-secret-xyz';
function call(handler: Handler, opts: { method?: string; secret?: string | null; body?: unknown; raw?: string }) {
  const raw = opts.raw ?? JSON.stringify(opts.body ?? {});
  const req = Object.assign(Readable.from([Buffer.from(raw)]), {
    method: opts.method ?? 'POST',
    headers: { ...(opts.secret === null ? {} : { 'x-relay-secret': opts.secret ?? SECRET }) } as Record<string, string>,
  });
  const out = { status: 0, headers: {} as Record<string, string>, text: '' };
  const res = {
    statusCode: 0,
    setHeader: (k: string, v: string) => { out.headers[k.toLowerCase()] = v; },
    end: (t: string) => { out.text = t; out.status = res.statusCode; },
  };
  return handler(req, res).then(() => ({ ...out, json: out.text ? JSON.parse(out.text) : null }));
}
const ok = (body = '{"a":1}', init: ResponseInit = {}) =>
  new Response(body, { status: 200, headers: { 'content-type': 'application/json', 'mcp-session-id': 's1', 'set-cookie': 'x=1' }, ...init });

let logs: ReturnType<typeof vi.spyOn>[];
beforeEach(() => {
  process.env.RELAY_SECRET = SECRET;
  logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
});
afterEach(() => { vi.restoreAllMocks(); delete process.env.RELAY_SECRET; });
const noLogs = () => logs.forEach((l) => expect(l).not.toHaveBeenCalled());

describe('relay handler', () => {
  it('fails closed (503) when RELAY_SECRET is missing, without fetching', async () => {
    delete process.env.RELAY_SECRET;
    const f = vi.spyOn(globalThis, 'fetch');
    const { default: h } = await load();
    expect((await call(h, { body: { target: 'token', headers: {}, body: '' } })).status).toBe(503);
    expect(f).not.toHaveBeenCalled();
  });
  it('rejects missing/bad secret and non-POST before any work', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    const { default: h } = await load();
    const body = { target: 'token', headers: {}, body: '' };
    expect((await call(h, { body, secret: null })).status).toBe(401);
    expect((await call(h, { body, secret: 'wrong' })).status).toBe(401);
    expect((await call(h, { body, secret: SECRET + 'x' })).status).toBe(401);
    expect((await call(h, { body, method: 'GET' })).status).toBe(405);
    expect(f).not.toHaveBeenCalled();
    noLogs();
  });
  it('rejects unknown targets and malformed bodies', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    const { default: h } = await load();
    for (const target of ['evil', '__proto__', 'constructor', 5, undefined]) {
      expect((await call(h, { body: { target, headers: {}, body: '' } })).status).toBe(400);
    }
    expect((await call(h, { raw: 'not json' })).status).toBe(400);
    expect((await call(h, { body: { target: 'token', headers: [], body: '' } })).status).toBe(400);
    expect((await call(h, { body: { target: 'token', headers: {}, body: 5 } })).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
  it.each([
    ['register', 'https://mcp.ether.fi/oauth2/register'],
    ['token', 'https://mcp.ether.fi/oauth2/token'],
    ['mcp', 'https://mcp.ether.fi/mcp'],
  ])('pins the %s URL and forwards POST with manual redirects', async (target, url) => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok());
    const { default: h } = await load();
    const r = await call(h, { body: { target, headers: { 'content-type': 'application/json' }, body: '{"x":1}', url: 'https://evil.example/' } });
    expect(r.status).toBe(200);
    const [u, init] = f.mock.calls[0]!;
    expect(u).toBe(url);
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual', body: '{"x":1}' });
    expect(r.json).toEqual({ status: 200, headers: { 'content-type': 'application/json', 'mcp-session-id': 's1' }, body: '{"a":1}' });
    noLogs();
  });
  it('allowlists headers per target (case-insensitive)', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => ok());
    const { default: h } = await load();
    const headers = {
      'Content-Type': 'a/b', Accept: 'x', Authorization: 'Bearer T', 'mcp-session-id': 's', 'MCP-Protocol-Version': 'v',
      cookie: 'c', host: 'evil', 'x-forwarded-for': '1', 'x-relay-secret': SECRET,
    };
    await call(h, { body: { target: 'mcp', headers, body: '' } });
    expect((f.mock.calls[0]![1] as RequestInit).headers).toEqual({
      'content-type': 'a/b', accept: 'x', authorization: 'Bearer T', 'mcp-session-id': 's', 'mcp-protocol-version': 'v',
    });
    await call(h, { body: { target: 'token', headers, body: '' } });
    expect((f.mock.calls[1]![1] as RequestInit).headers).toEqual({ 'content-type': 'a/b', accept: 'x' });
  });
  it('caps the request body at 16 KB', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    const { default: h } = await load();
    const r = await call(h, { body: { target: 'token', headers: {}, body: 'a'.repeat(16 * 1024) } });
    expect(r.status).toBe(413);
    expect(f).not.toHaveBeenCalled();
  });
  it('caps the streamed upstream response at 256 KB (502)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok('a'.repeat(256 * 1024 + 1)));
    const { default: h } = await load();
    const r = await call(h, { body: { target: 'mcp', headers: {}, body: '' } });
    expect(r.status).toBe(502);
    expect(r.text).not.toContain('aaaa');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(ok('a'.repeat(256 * 1024)));
    expect((await call(h, { body: { target: 'mcp', headers: {}, body: '' } })).status).toBe(200);
  });
  it('passes upstream statuses through in the envelope (e.g. 401, 3xx unfollowed)', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 401 }));
    const { default: h } = await load();
    expect((await call(h, { body: { target: 'mcp', headers: {}, body: '' } })).json.status).toBe(401);
    f.mockResolvedValue(new Response(null, { status: 302, headers: { location: 'https://evil.example/' } }));
    const r = await call(h, { body: { target: 'mcp', headers: {}, body: '' } });
    expect(r.json).toEqual({ status: 302, headers: {}, body: '' });
  });
  it('504 on timeout, 502 on network error, and neither leaks details or logs', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockRejectedValue(Object.assign(new Error('boom SECRETTOKEN'), { name: 'TimeoutError' }));
    const { default: h } = await load();
    const r = await call(h, { body: { target: 'mcp', headers: { authorization: 'Bearer SECRETTOKEN' }, body: '' } });
    expect(r.status).toBe(504);
    expect(r.text).not.toContain('SECRETTOKEN');
    f.mockRejectedValue(new TypeError('fetch failed SECRETTOKEN'));
    const r2 = await call(h, { body: { target: 'mcp', headers: {}, body: '' } });
    expect(r2.status).toBe(502);
    expect(r2.text).not.toContain('SECRETTOKEN');
    noLogs();
  });
  it('aborts a hung upstream via a 4 s timeout signal', async () => {
    let sig: AbortSignal | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation((_u, init) => {
      sig = (init as RequestInit).signal as AbortSignal;
      return new Promise((_r, rej) => sig!.addEventListener('abort', () => rej(sig!.reason)));
    });
    vi.useFakeTimers();
    try {
      const { default: h } = await load();
      const p = call(h, { body: { target: 'mcp', headers: {}, body: '' } });
      await vi.advanceTimersByTimeAsync(4001);
      const r = await p;
      expect(r.status).toBe(504);
      expect(sig!.aborted).toBe(true);
    } finally { vi.useRealTimers(); }
  });
});
