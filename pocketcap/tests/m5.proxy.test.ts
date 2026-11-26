/**
 * M5 guarded dev proxy: a REAL Vite dev server (loopback, ephemeral port, loaded from the real
 * vite.config.ts with POCKETCAP_BFF_PROXY_TARGET set) in front of the REAL createBffServer and
 * the MOCK upstream. No provider is contacted, no keys exist (mock placeholders), loopback only.
 */
import fs from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type ViteDevServer } from 'vite';
import { createBffServer } from '../src/bff/server.ts';
import { createMockUpstream, mockExplainEnv, mockSpeechEnv, type MockUpstream } from '../src/bff/mockUpstream.ts';
import { MAX_EXPLAIN_BODY_BYTES, type BffEnv } from '../src/bff/explainService.ts';
import { BFF_MAX_STT_BYTES, BFF_STT_CONSENT_HEADER } from '../src/bff/index.ts';
import {
  decideProxyRequest,
  explainProxyPlugin,
  isProxiedPrefix,
  parseLoopbackTarget,
} from '../scripts/explainProxy.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

interface Seen {
  method: string | undefined;
  url: string | undefined;
  headers: http.IncomingHttpHeaders;
}

let bff: http.Server | null = null;
let vite: ViteDevServer | null = null;
let upstream: MockUpstream;
let seen: Seen[];
let fake: http.Server | null = null;
let shortProxy: http.Server | null = null;
const tempDirs: string[] = [];

/** Fresh Vite cache dir under the OS temp folder; removed again in afterEach. */
function mkCacheDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pocketcap-vite-'));
  tempDirs.push(d);
  return d;
}

afterEach(async () => {
  if (shortProxy) {
    const p = shortProxy;
    shortProxy = null;
    p.closeAllConnections();
    await new Promise<void>((resolve) => p.close(() => resolve()));
  }
  if (fake) {
    const f = fake;
    fake = null;
    f.closeAllConnections();
    await new Promise<void>((resolve) => f.close(() => resolve()));
  }
  if (vite) {
    const v = vite;
    vite = null;
    await v.close();
  }
  if (bff) {
    const s = bff;
    bff = null;
    s.closeAllConnections();
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
  for (const d of tempDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

async function startBffAndVite(
  env: BffEnv = mockExplainEnv(),
  opts: { targetPort?: number } = {},
): Promise<{ vitePort: number }> {
  upstream = createMockUpstream();
  seen = [];
  bff = createBffServer({ env, fetch: upstream.fetch, host: '127.0.0.1', port: 0 });
  bff.on('request', (req) => seen.push({ method: req.method, url: req.url, headers: { ...req.headers } }));
  await new Promise<void>((resolve, reject) => {
    bff!.once('error', reject);
    bff!.listen(0, '127.0.0.1', () => resolve());
  });
  const bffPort = opts.targetPort ?? (bff.address() as AddressInfo).port;
  const prev = process.env.POCKETCAP_BFF_PROXY_TARGET;
  process.env.POCKETCAP_BFF_PROXY_TARGET = `http://127.0.0.1:${bffPort}`;
  try {
    vite = await createServer({
      configFile: path.join(ROOT, 'vite.config.ts'),
      root: ROOT,
      logLevel: 'silent',
      cacheDir: mkCacheDir(),
      optimizeDeps: { noDiscovery: true, include: [] },
      server: { host: '127.0.0.1', port: 0, strictPort: false, watch: null, hmr: false },
    });
  } finally {
    if (prev === undefined) delete process.env.POCKETCAP_BFF_PROXY_TARGET;
    else process.env.POCKETCAP_BFF_PROXY_TARGET = prev;
  }
  await vite.listen();
  const addr = vite.httpServer!.address() as AddressInfo;
  expect(addr.address).toBe('127.0.0.1');
  return { vitePort: addr.port };
}

function raw(
  port: number,
  opts: { method?: string; path?: string; headers?: Record<string, string>; body?: string },
): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const body = opts.body ?? '';
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: opts.path ?? '/v1/explain',
        method: opts.method ?? 'POST',
        headers: { ...(body ? { 'content-length': Buffer.byteLength(body) } : {}), ...opts.headers },
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data, headers: res.headers }));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

const goodBody = JSON.stringify({
  schemaVersion: '1',
  provider: 'claude',
  locale: 'en',
  facts: {
    verdict: 'NO',
    reasonCode: 'GOAL_AT_RISK',
    amountCents: 15000,
    currency: 'EUR',
    categoryId: 'electronics',
    safeBeforeCents: 5000,
    safeAfterCents: -10000,
    preExistingShortfallCents: 0,
    projectedShortfallCents: 0,
    goalImpactCents: 10000,
    dataMode: 'SYNTHETIC_SESSION',
  },
});
const JSON_CT = { 'content-type': 'application/json' };

describe('M5 proxy request filter (pure function)', () => {
  const base = { method: 'POST', url: '/v1/explain', host: '127.0.0.1:5173', origin: undefined } as const;

  it('forwards only POST /v1/explain from a loopback host with no Origin or exactly the own Origin', () => {
    expect(decideProxyRequest(base)).toEqual({ action: 'forward' });
    expect(decideProxyRequest({ ...base, origin: 'http://127.0.0.1:5173' })).toEqual({ action: 'forward' });
    expect(decideProxyRequest({ ...base, host: 'localhost:5173', origin: 'http://localhost:5173' })).toEqual({ action: 'forward' });
    expect(decideProxyRequest({ ...base, host: '[::1]:5173', origin: 'http://[::1]:5173' })).toEqual({ action: 'forward' });
    expect(decideProxyRequest({ ...base, url: '/v1/explain?x=1' })).toEqual({ action: 'forward' });
  });

  it('forwards POST /v1/stt only with content-type application/octet-stream, under the same host/origin rules', () => {
    const stt = { ...base, url: '/v1/stt', contentType: 'application/octet-stream' } as const;
    expect(decideProxyRequest(stt)).toEqual({ action: 'forward' });
    expect(decideProxyRequest({ ...stt, origin: 'http://127.0.0.1:5173' })).toEqual({ action: 'forward' });
    for (const contentType of [undefined, 'application/json', 'application/octet-stream; charset=x', 'text/plain', ['application/octet-stream', 'application/octet-stream']]) {
      expect(decideProxyRequest({ ...stt, contentType })).toEqual({ action: 'unsupported_media' });
    }
    expect(decideProxyRequest({ ...stt, origin: 'https://evil.example' })).toEqual({ action: 'forbidden', reason: 'origin' });
    expect(decideProxyRequest({ ...stt, host: 'evil.example' })).toEqual({ action: 'forbidden', reason: 'host' });
    expect(decideProxyRequest({ ...stt, host: 'evil.localhost:5173' })).toEqual({ action: 'forbidden', reason: 'host' });
    expect(decideProxyRequest({ ...stt, method: 'GET' })).toEqual({ action: 'method_not_allowed' });
  });

  it('refuses foreign, mismatched, null, repeated and wrong-scheme Origins', () => {
    for (const origin of [
      'https://evil.example',
      'null',
      'http://127.0.0.1:5174',
      'http://localhost:5173',
      'https://127.0.0.1:5173',
      'http://127.0.0.1:5173/',
      '',
      ['http://127.0.0.1:5173', 'http://127.0.0.1:5173'],
    ]) {
      expect(decideProxyRequest({ ...base, origin })).toEqual({ action: 'forbidden', reason: 'origin' });
    }
  });

  it('refuses non-loopback and missing Hosts, even with a matching Origin', () => {
    for (const host of [undefined, '', 'evil.example', '127.0.0.1.evil.example', 'evil.example:5173', '0.0.0.0:5173', '192.168.1.5:5173']) {
      expect(decideProxyRequest({ ...base, host })).toEqual({ action: 'forbidden', reason: 'host' });
      expect(decideProxyRequest({ ...base, host, origin: `http://${host}` })).toEqual({ action: 'forbidden', reason: 'host' });
    }
  });

  it('does not forward other methods or other /v1 paths', () => {
    expect(decideProxyRequest({ ...base, method: 'GET' })).toEqual({ action: 'method_not_allowed' });
    expect(decideProxyRequest({ ...base, method: 'PUT' })).toEqual({ action: 'method_not_allowed' });
    for (const url of ['/v1/other', '/v1/stt/', '/v1/sttx', '/v1/explain/', '/v1/explainx', '/v1/', '/v1', '/v1/../v1/explain', '/v1/%65xplain']) {
      expect(decideProxyRequest({ ...base, url })).toEqual({ action: 'not_found' });
    }
    expect(isProxiedPrefix('/v1/stt')).toBe(true);
    expect(isProxiedPrefix('//v1/explain')).toBe(false);
    expect(isProxiedPrefix('/v1')).toBe(true);
    expect(isProxiedPrefix('/v10')).toBe(false);
    expect(isProxiedPrefix('/index.html')).toBe(false);
  });

  it('refuses a non-loopback or malformed proxy target at config time', () => {
    for (const t of [
      'http://example.com:8787',
      'http://10.0.0.5:8787',
      'http://0.0.0.0:8787',
      'http://127.0.0.1.evil.example:8787',
      'https://127.0.0.1:8787',
      'http://user:pw@127.0.0.1:8787',
      'not a url',
      '',
    ]) {
      expect(() => parseLoopbackTarget(t)).toThrow(/POCKETCAP_BFF_PROXY_TARGET/);
      expect(() => explainProxyPlugin(t)).toThrow(/POCKETCAP_BFF_PROXY_TARGET/);
    }
    expect(parseLoopbackTarget('http://127.0.0.1:8787')).toEqual({ host: '127.0.0.1', port: 8787 });
    expect(parseLoopbackTarget('http://localhost:9')).toEqual({ host: 'localhost', port: 9 });
    expect(parseLoopbackTarget('http://[::1]:9')).toEqual({ host: '::1', port: 9 });
  });
});

describe('M5 proxy end to end: real Vite dev server -> real BFF -> mock upstream', () => {
  it('same-origin POST with the proxy\'s own Origin succeeds; Origin, cookie and authorization never reach the BFF', async () => {
    const { vitePort } = await startBffAndVite();
    const own = `http://127.0.0.1:${vitePort}`;
    const r = await raw(vitePort, {
      headers: {
        ...JSON_CT,
        origin: own,
        cookie: 'session=abc',
        authorization: 'Bearer should-not-pass',
        'proxy-authorization': 'Basic zzz',
        'x-api-key': 'nope',
        'x-forwarded-for': '203.0.113.9',
      },
      body: goodBody,
    });
    expect(r.status).toBe(200);
    const parsed = JSON.parse(r.body) as { source: string; explanationText: string; provider: string };
    expect(parsed).toMatchObject({ source: 'provider', provider: 'claude' });
    expect(parsed.explanationText).toContain('Mock claude route');
    expect(upstream.calls).toHaveLength(1);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.method).toBe('POST');
    expect(seen[0]!.url).toBe('/v1/explain');
    const h = seen[0]!.headers;
    for (const name of ['origin', 'cookie', 'authorization', 'proxy-authorization', 'x-api-key', 'x-forwarded-for']) {
      expect(h[name]).toBeUndefined();
    }
    expect(h['content-type']).toBe('application/json');
    expect(h.host).toMatch(/^127\.0\.0\.1:\d+$/);
    // no CORS headers are added to the answer
    const hdrs = await new Promise<http.IncomingHttpHeaders>((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: vitePort, path: '/v1/explain', method: 'POST', headers: { ...JSON_CT, 'content-length': Buffer.byteLength(goodBody) } }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.headers));
      });
      req.on('error', reject);
      req.end(goodBody);
    });
    expect(Object.keys(hdrs).filter((k) => k.startsWith('access-control-'))).toEqual([]);
  });

  it('a request without Origin (curl style) works; a scripted upstream failure comes back as a 5xx', async () => {
    const { vitePort } = await startBffAndVite();
    expect((await raw(vitePort, { headers: JSON_CT, body: goodBody })).status).toBe(200);
    upstream.script('claude', { failure: 'http_error' });
    const bad = await raw(vitePort, { headers: JSON_CT, body: goodBody });
    expect(bad.status).toBeGreaterThanOrEqual(500);
  });

  it('a foreign or mismatched Origin gets 403 from the proxy and the BFF sees zero requests', async () => {
    const { vitePort } = await startBffAndVite();
    for (const origin of ['https://evil.example', 'null', `http://localhost:${vitePort}`, `http://127.0.0.1:${vitePort + 1}`, `https://127.0.0.1:${vitePort}`]) {
      const r = await raw(vitePort, { headers: { ...JSON_CT, origin }, body: goodBody });
      expect(r.status).toBe(403);
      expect(JSON.parse(r.body)).toEqual({ error: 'forbidden_origin' });
    }
    expect(seen).toHaveLength(0);
    expect(upstream.calls).toHaveLength(0);
  });

  it('a non-loopback Host gets 403 and the BFF sees zero requests', async () => {
    const { vitePort } = await startBffAndVite();
    for (const host of ['evil.example', '127.0.0.1.evil.example', `evil.example:${vitePort}`]) {
      for (const origin of [undefined, `http://${host}`]) {
        const r = await raw(vitePort, { headers: { ...JSON_CT, host, ...(origin ? { origin } : {}) }, body: goodBody });
        expect(r.status).toBe(403);
      }
    }
    expect(seen).toHaveLength(0);
    expect(upstream.calls).toHaveLength(0);
  });

  it('GET and other paths under /v1 are not forwarded', async () => {
    const { vitePort } = await startBffAndVite();
    expect((await raw(vitePort, { method: 'GET', path: '/v1/explain' })).status).toBe(405);
    expect((await raw(vitePort, { method: 'PUT', path: '/v1/explain', headers: JSON_CT, body: goodBody })).status).toBe(405);
    expect((await raw(vitePort, { method: 'POST', path: '/v1/other', headers: { 'content-type': 'application/octet-stream' }, body: 'xx' })).status).toBe(404);
    expect((await raw(vitePort, { method: 'GET', path: '/v1/stt' })).status).toBe(405);
    expect((await raw(vitePort, { method: 'POST', path: '/v1/explain/', headers: JSON_CT, body: goodBody })).status).toBe(404);
    expect((await raw(vitePort, { method: 'GET', path: '/v1/' })).status).toBe(404);
    expect(seen).toHaveLength(0);
    expect(upstream.calls).toHaveLength(0);
  });

  it('a non-loopback proxy target is refused when Vite loads the config', async () => {
    const prev = process.env.POCKETCAP_BFF_PROXY_TARGET;
    process.env.POCKETCAP_BFF_PROXY_TARGET = 'http://example.com:8787';
    try {
      await expect(
        createServer({
          configFile: path.join(ROOT, 'vite.config.ts'),
          root: ROOT,
          logLevel: 'silent',
          cacheDir: mkCacheDir(),
          server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
        }),
      ).rejects.toThrow(/loopback/);
    } finally {
      if (prev === undefined) delete process.env.POCKETCAP_BFF_PROXY_TARGET;
      else process.env.POCKETCAP_BFF_PROXY_TARGET = prev;
    }
  });

  it('with the variable unset the dev server has no /v1 proxy at all', async () => {
    const prev = process.env.POCKETCAP_BFF_PROXY_TARGET;
    delete process.env.POCKETCAP_BFF_PROXY_TARGET;
    try {
      vite = await createServer({
        configFile: path.join(ROOT, 'vite.config.ts'),
        root: ROOT,
        logLevel: 'silent',
        cacheDir: mkCacheDir(),
        optimizeDeps: { noDiscovery: true, include: [] },
        server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
      });
    } finally {
      if (prev !== undefined) process.env.POCKETCAP_BFF_PROXY_TARGET = prev;
    }
    await vite.listen();
    const port = (vite.httpServer!.address() as AddressInfo).port;
    const r = await raw(port, { headers: JSON_CT, body: goodBody });
    expect(r.body).not.toContain('Mock claude route');
    expect(JSON.stringify(vite.config.plugins.map((p) => p.name))).not.toContain('pocketcap-mock-bff-proxy');
  });
});

/** Raw request with an exact Buffer body; `chunked` omits content-length. Resolves with a transport error text on failure. */
function rawBytes(
  port: number,
  opts: { path: string; headers?: Record<string, string>; body: Buffer; chunked?: boolean },
): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders } | { error: string }> {
  return new Promise((resolve) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: opts.path,
        method: 'POST',
        headers: { ...(opts.chunked ? {} : { 'content-length': opts.body.byteLength }), ...opts.headers },
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data, headers: res.headers }));
        res.on('error', (e) => resolve({ error: String(e) }));
      },
    );
    req.on('error', (e) => resolve({ error: String(e) }));
    req.end(opts.body);
  });
}

const OCTET = { 'content-type': 'application/octet-stream' };
const CONSENT = { [BFF_STT_CONSENT_HEADER]: 'granted' };
const pcm1s = (): Buffer => Buffer.alloc(32000, 1);

describe('M5 proxy: POST /v1/stt (speech route; the BFF behind it answers with a SCRIPTED transcript)', () => {
  it('same-origin octet-stream + consent header reaches the BFF and returns the scripted transcript; only the allow-listed headers are forwarded', async () => {
    const { vitePort } = await startBffAndVite(mockSpeechEnv());
    const r = await raw(vitePort, {
      path: '/v1/stt',
      headers: {
        ...OCTET,
        ...CONSENT,
        origin: `http://127.0.0.1:${vitePort}`,
        cookie: 'session=abc',
        authorization: 'Bearer should-not-pass',
        'proxy-authorization': 'Basic zzz',
        'x-api-key': 'nope',
        'x-forwarded-for': '203.0.113.9',
      },
      body: pcm1s().toString('latin1'),
    });
    // latin1 round trip keeps the length: 32000 single-byte characters
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ transcript: 'Headphones for 150 euros' });
    expect(upstream.speechCalls).toHaveLength(1);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe('/v1/stt');
    const h = seen[0]!.headers;
    for (const name of ['origin', 'cookie', 'authorization', 'proxy-authorization', 'x-api-key', 'x-forwarded-for']) {
      expect(h[name]).toBeUndefined();
    }
    expect(h['content-type']).toBe('application/octet-stream');
    expect(h['content-length']).toBe('32000');
    expect(h[BFF_STT_CONSENT_HEADER]).toBe('granted');
    expect(Object.keys(Object.fromEntries(Object.entries(h).filter(([k]) => k.startsWith('access-control-')))).length).toBe(0);
    expect(Object.keys(r.headers).filter((k) => k.startsWith('access-control-'))).toEqual([]);
  });

  it('a request without the consent header is forwarded as is and refused by the BFF (403); nothing reaches the mock upstream', async () => {
    const { vitePort } = await startBffAndVite(mockSpeechEnv());
    const r = await rawBytes(vitePort, { path: '/v1/stt', headers: OCTET, body: pcm1s() });
    expect(r).toMatchObject({ status: 403 });
    expect(upstream.speechCalls).toHaveLength(0);
  });

  it('foreign Origin and non-loopback Host get 403 with zero BFF requests', async () => {
    const { vitePort } = await startBffAndVite(mockSpeechEnv());
    for (const origin of ['https://evil.example', 'null', `http://localhost:${vitePort}`]) {
      const r = await rawBytes(vitePort, { path: '/v1/stt', headers: { ...OCTET, ...CONSENT, origin }, body: pcm1s() });
      expect(r).toMatchObject({ status: 403 });
    }
    for (const host of ['evil.example', 'evil.localhost:' + vitePort, '127.0.0.1.evil.example']) {
      const r = await rawBytes(vitePort, { path: '/v1/stt', headers: { ...OCTET, ...CONSENT, host }, body: pcm1s() });
      expect(r).toMatchObject({ status: 403 });
    }
    expect(seen).toHaveLength(0);
    expect(upstream.speechCalls).toHaveLength(0);
  });

  it('a wrong or missing content-type is refused (415) and not forwarded', async () => {
    const { vitePort } = await startBffAndVite(mockSpeechEnv());
    for (const headers of [{ 'content-type': 'application/json' }, { 'content-type': 'audio/wav' }, { 'content-type': 'application/octet-stream; charset=binary' }, {} as Record<string, string>]) {
      const r = await rawBytes(vitePort, { path: '/v1/stt', headers: { ...headers, ...CONSENT }, body: pcm1s() });
      expect(r).toMatchObject({ status: 415 });
    }
    expect(seen).toHaveLength(0);
  });

  it('a body at the cap is forwarded; one byte over gets 413 on /v1/stt (declared or chunked) and nothing is forwarded', async () => {
    const { vitePort } = await startBffAndVite(mockSpeechEnv());
    const atCap = await rawBytes(vitePort, { path: '/v1/stt', headers: { ...OCTET, ...CONSENT }, body: Buffer.alloc(BFF_MAX_STT_BYTES, 1) });
    expect(atCap).toMatchObject({ status: 200 });
    expect(seen).toHaveLength(1);
    const over = Buffer.alloc(BFF_MAX_STT_BYTES + 1, 1);
    const declared = await rawBytes(vitePort, { path: '/v1/stt', headers: { ...OCTET, ...CONSENT }, body: over });
    expect(declared).toMatchObject({ status: 413 });
    const chunked = await rawBytes(vitePort, { path: '/v1/stt', headers: { ...OCTET, ...CONSENT, 'transfer-encoding': 'chunked' }, body: over, chunked: true });
    expect(chunked).toMatchObject({ status: 413 });
    expect(seen).toHaveLength(1); // only the at-cap request ever reached the BFF
    expect(upstream.speechCalls).toHaveLength(1);
  });

  it('an over-cap body gets 413 on /v1/explain too, and nothing is forwarded', async () => {
    const { vitePort } = await startBffAndVite();
    const big = Buffer.alloc(MAX_EXPLAIN_BODY_BYTES + 1, 0x20);
    const declared = await rawBytes(vitePort, { path: '/v1/explain', headers: JSON_CT, body: big });
    expect(declared).toMatchObject({ status: 413 });
    const chunked = await rawBytes(vitePort, { path: '/v1/explain', headers: { ...JSON_CT, 'transfer-encoding': 'chunked' }, body: big, chunked: true });
    expect(chunked).toMatchObject({ status: 413 });
    expect(seen).toHaveLength(0);
    expect(upstream.calls).toHaveLength(0);
    // a normal request still works afterwards
    expect((await raw(vitePort, { headers: JSON_CT, body: goodBody })).status).toBe(200);
  });
});

describe('M5 proxy regressions on the existing path', () => {
  it('Host evil.localhost:<port> is refused with zero BFF requests', async () => {
    const { vitePort } = await startBffAndVite();
    for (const host of [`evil.localhost:${vitePort}`, 'evil.localhost', `localhost.evil.example:${vitePort}`]) {
      const r = await raw(vitePort, { headers: { ...JSON_CT, host }, body: goodBody });
      expect(r.status).toBe(403);
      expect(JSON.parse(r.body)).toEqual({ error: 'forbidden_host' });
    }
    expect(seen).toHaveLength(0);
  });

  it('an OPTIONS preflight is not forwarded and the answer carries no access-control-* header', async () => {
    const { vitePort } = await startBffAndVite(mockSpeechEnv());
    for (const p of ['/v1/explain', '/v1/stt']) {
      const r = await raw(vitePort, {
        method: 'OPTIONS',
        path: p,
        headers: { origin: `http://127.0.0.1:${vitePort}`, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' },
      });
      expect(r.status).toBe(405);
      expect(Object.keys(r.headers).filter((k) => k.startsWith('access-control-'))).toEqual([]);
      const foreign = await raw(vitePort, { method: 'OPTIONS', path: p, headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } });
      expect(foreign.status).toBe(403);
      expect(Object.keys(foreign.headers).filter((k) => k.startsWith('access-control-'))).toEqual([]);
    }
    expect(seen).toHaveLength(0);
  });

  it('//v1/explain is not proxied (the BFF sees nothing)', async () => {
    const { vitePort } = await startBffAndVite();
    const r = await raw(vitePort, { path: '//v1/explain', headers: JSON_CT, body: goodBody });
    expect(r.body).not.toContain('Mock claude route');
    expect(seen).toHaveLength(0);
    expect(upstream.calls).toHaveLength(0);
  });

  it('an upstream that dies mid-answer gives one clean 502 (no second header write, no crash)', async () => {
    const errors: unknown[] = [];
    const onErr = (e: unknown): void => void errors.push(e);
    process.on('uncaughtException', onErr);
    try {
      for (const mode of ['reset_mid_body', 'reset_before_answer', 'oversized_answer'] as const) {
        fake = http.createServer((req, res) => {
          req.resume();
          req.on('end', () => {
            if (mode === 'reset_before_answer') return void req.socket.destroy();
            if (mode === 'oversized_answer') {
              const chunk = Buffer.alloc(64 * 1024, 0x61);
              res.writeHead(200, { 'content-type': 'application/json' });
              for (let i = 0; i < 8; i += 1) res.write(chunk);
              return void res.end();
            }
            res.writeHead(200, { 'content-type': 'application/json', 'content-length': 500 });
            res.write('{"partial":');
            setTimeout(() => req.socket.destroy(), 10);
          });
        });
        await new Promise<void>((resolve) => fake!.listen(0, '127.0.0.1', () => resolve()));
        const { vitePort } = await startBffAndVite(mockExplainEnv(), { targetPort: (fake.address() as AddressInfo).port });
        const r = await raw(vitePort, { headers: JSON_CT, body: goodBody });
        expect(r.status).toBe(502);
        expect(JSON.parse(r.body)).toEqual({ error: 'bad_gateway' });
        // the proxy is still alive afterwards
        expect((await raw(vitePort, { method: 'GET', path: '/v1/explain' })).status).toBe(405);
        await vite!.close();
        vite = null;
        await new Promise<void>((resolve) => bff!.close(() => resolve()));
        bff = null;
        const f = fake;
        fake = null;
        f.closeAllConnections();
        await new Promise<void>((resolve) => f.close(() => resolve()));
      }
    } finally {
      process.off('uncaughtException', onErr);
    }
    expect(errors).toEqual([]);
  });

  it('a request stream that errors or is aborted mid-body does not crash the proxy or reach the BFF', async () => {
    const { vitePort } = await startBffAndVite(mockSpeechEnv());
    await new Promise<void>((resolve) => {
      const req = http.request({ host: '127.0.0.1', port: vitePort, path: '/v1/stt', method: 'POST', headers: { ...OCTET, ...CONSENT, 'content-length': 32000 } });
      req.on('error', () => resolve());
      req.write(Buffer.alloc(1000, 1));
      setTimeout(() => req.destroy(), 30);
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(seen).toHaveLength(0);
    expect((await rawBytes(vitePort, { path: '/v1/stt', headers: { ...OCTET, ...CONSENT }, body: pcm1s() }))).toMatchObject({ status: 200 });
  });
});

/** The proxy middleware on a bare loopback http server, with short timeouts (no Vite needed). */
async function startShortProxy(targetPort: number, timeouts: { bodyReadMs?: number; upstreamMs?: number }): Promise<number> {
  const plugin = explainProxyPlugin(`http://127.0.0.1:${targetPort}`, timeouts);
  let handler: (req: http.IncomingMessage, res: http.ServerResponse, next: () => void) => void = () => undefined;
  plugin.configurePreviewServer({ middlewares: { use: (fn) => void (handler = fn) } });
  shortProxy = http.createServer((req, res) =>
    handler(req, res, () => {
      res.writeHead(404);
      res.end();
    }),
  );
  await new Promise<void>((resolve) => shortProxy!.listen(0, '127.0.0.1', () => resolve()));
  return (shortProxy.address() as AddressInfo).port;
}

/** Raw socket: sends header text (+ optional body bytes) and collects whatever comes back. */
function openRaw(port: number, head: string): { sock: net.Socket; text: () => string; closed: Promise<void> } {
  const sock = net.connect(port, '127.0.0.1');
  let data = '';
  sock.on('data', (c) => (data += c.toString('latin1')));
  sock.on('error', () => undefined);
  const closed = new Promise<void>((resolve) => sock.on('close', () => resolve()));
  sock.write(head);
  return { sock, text: () => data, closed };
}
const sttHead = (len: number): string =>
  `POST /v1/stt HTTP/1.1\r\nhost: 127.0.0.1\r\ncontent-type: application/octet-stream\r\n${BFF_STT_CONSENT_HEADER}: granted\r\ncontent-length: ${len}\r\n\r\n`;
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean, what: string, ms = 3000): Promise<void> {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await wait(10);
  }
  throw new Error(`timed out waiting for ${what}`);
}

describe('M5 proxy hardening: oversized declared length, stalled body, silent BFF', () => {
  it('a declared oversized content-length whose client then resets the socket leaves no unhandled error and the proxy keeps working', async () => {
    fake = http.createServer((_req, res) => void res.end('{}'));
    await new Promise<void>((resolve) => fake!.listen(0, '127.0.0.1', () => resolve()));
    const port = await startShortProxy((fake.address() as AddressInfo).port, {});
    const errors: unknown[] = [];
    const onErr = (e: unknown): void => void errors.push(e);
    process.on('uncaughtException', onErr);
    process.on('unhandledRejection', onErr);
    try {
      for (let i = 0; i < 5; i += 1) {
        const c = openRaw(port, sttHead(BFF_MAX_STT_BYTES + 1));
        c.sock.write(Buffer.alloc(2000, 1));
        await wait(5);
        c.sock.resetAndDestroy();
        await c.closed;
      }
      await wait(60);
      expect(errors).toEqual([]);
      const ok = await rawBytes(port, { path: '/v1/stt', headers: { ...OCTET, ...CONSENT }, body: Buffer.alloc(3200, 1) });
      expect(ok).toMatchObject({ status: 200 });
    } finally {
      process.off('uncaughtException', onErr);
      process.off('unhandledRejection', onErr);
    }
  });

  it('a client that keeps sending after the 413 is cut off, and the answer is 413 only once', async () => {
    fake = http.createServer((req, res) => {
      seen.push({ method: req.method, url: req.url, headers: req.headers });
      res.end('{}');
    });
    seen = [];
    await new Promise<void>((resolve) => fake!.listen(0, '127.0.0.1', () => resolve()));
    const port = await startShortProxy((fake.address() as AddressInfo).port, {});
    const c = openRaw(port, sttHead(BFF_MAX_STT_BYTES * 4));
    await waitFor(() => /413/.test(c.text()), '413');
    let writable = true;
    c.sock.on('close', () => (writable = false));
    const chunk = Buffer.alloc(16 * 1024, 7);
    let sent = 0;
    for (let i = 0; i < 400 && writable && !c.sock.destroyed; i += 1) {
      c.sock.write(chunk);
      sent += chunk.byteLength;
      await wait(2);
    }
    await Promise.race([c.closed, wait(1500)]);
    expect(c.sock.destroyed).toBe(true);
    expect(sent).toBeLessThan(400 * chunk.byteLength); // cut off long before the client ran out of data
    expect((c.text().match(/HTTP\/1\.1 /g) ?? []).length).toBe(1);
    expect(c.text()).toMatch(/^HTTP\/1\.1 413/);
    expect(seen).toHaveLength(0);
  });

  it('a stalled body gets 408 after the read timeout and nothing is forwarded', async () => {
    fake = http.createServer((req, res) => {
      seen.push({ method: req.method, url: req.url, headers: req.headers });
      res.end('{}');
    });
    seen = [];
    await new Promise<void>((resolve) => fake!.listen(0, '127.0.0.1', () => resolve()));
    const port = await startShortProxy((fake.address() as AddressInfo).port, { bodyReadMs: 150 });
    const c = openRaw(port, sttHead(5000));
    c.sock.write(Buffer.alloc(10, 1)); // then silence
    await waitFor(() => /408/.test(c.text()), '408');
    expect(c.text()).toMatch(/^HTTP\/1\.1 408/);
    expect(c.text()).toContain('request_timeout');
    await Promise.race([c.closed, wait(1000)]);
    expect(seen).toHaveLength(0);
    // a prompt request is unaffected
    expect(await rawBytes(port, { path: '/v1/stt', headers: { ...OCTET, ...CONSENT }, body: Buffer.alloc(3200, 1) })).toMatchObject({ status: 200 });
  });

  it('a BFF that never answers gets 504 after the upstream timeout, with one header write', async () => {
    const held: http.ServerResponse[] = [];
    fake = http.createServer((req, res) => {
      req.resume();
      held.push(res); // never answered
    });
    await new Promise<void>((resolve) => fake!.listen(0, '127.0.0.1', () => resolve()));
    const port = await startShortProxy((fake.address() as AddressInfo).port, { upstreamMs: 200 });
    const t0 = Date.now();
    const r = await rawBytes(port, { path: '/v1/stt', headers: { ...OCTET, ...CONSENT }, body: Buffer.alloc(3200, 1) });
    expect(r).toMatchObject({ status: 504 });
    expect(JSON.parse((r as { body: string }).body)).toEqual({ error: 'gateway_timeout' });
    expect(Date.now() - t0).toBeLessThan(2500);
    expect(held).toHaveLength(1);
  });
});

describe('M5 built hosted client: speech only through the Worker with the user\'s own key, and no provider URL (needs `npm run build` with the variable unset)', () => {
  // /v1/explain and /v1/stt ARE in the hosted bundle now (bring-your-own key, same-origin Worker only; speech goes out
  // only with a saved key + consent), so the STT path and the consent header are allowed. No provider host, no
  // provider transcription path, no env key name and no mock text may ever appear in client code.
  it('dist/ never mentions a provider URL, the provider transcription path, an env key name or the mock speech route', () => {
    const distDir = path.resolve(ROOT, 'dist');
    expect(fs.existsSync(distDir)).toBe(true);
    const collect = (d: string): string[] =>
      fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? collect(path.join(d, e.name)) : [path.join(d, e.name)]));
    const files = collect(distDir).filter((f) => /\.(js|mjs|html|css|json)$/.test(f));
    expect(files.length).toBeGreaterThan(0);
    const findings: string[] = [];
    for (const f of files) {
      const t = fs.readFileSync(f, 'utf8');
      for (const needle of ['/v1/audio/transcriptions', 'api.openai.com', 'api.anthropic.com', 'openrouter.ai', 'OPENAI_API_KEY', 'POCKETCAP_STT', 'STT_SERVER_KEY']) {
        if (t.includes(needle)) findings.push(`${path.relative(distDir, f)}: ${needle}`);
      }
    }
    expect(findings).toEqual([]);
  });
});
