/**
 * M5 guarded dev proxy: a REAL Vite dev server (loopback, ephemeral port, loaded from the real
 * vite.config.ts with POCKETCAP_BFF_PROXY_TARGET set) in front of the REAL createBffServer and
 * the MOCK upstream. No provider is contacted, no keys exist (mock placeholders), loopback only.
 */
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type ViteDevServer } from 'vite';
import { createBffServer } from '../src/bff/server.ts';
import { createMockUpstream, mockExplainEnv, type MockUpstream } from '../src/bff/mockUpstream.ts';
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

afterEach(async () => {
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
});

async function startBffAndVite(): Promise<{ vitePort: number }> {
  upstream = createMockUpstream();
  seen = [];
  bff = createBffServer({ env: mockExplainEnv(), fetch: upstream.fetch, host: '127.0.0.1', port: 0 });
  bff.on('request', (req) => seen.push({ method: req.method, url: req.url, headers: { ...req.headers } }));
  await new Promise<void>((resolve, reject) => {
    bff!.once('error', reject);
    bff!.listen(0, '127.0.0.1', () => resolve());
  });
  const bffPort = (bff.address() as AddressInfo).port;
  const prev = process.env.POCKETCAP_BFF_PROXY_TARGET;
  process.env.POCKETCAP_BFF_PROXY_TARGET = `http://127.0.0.1:${bffPort}`;
  try {
    vite = await createServer({
      configFile: path.join(ROOT, 'vite.config.ts'),
      root: ROOT,
      logLevel: 'silent',
      cacheDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pocketcap-vite-')),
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
): Promise<{ status: number; body: string }> {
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
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }));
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
    for (const url of ['/v1/stt', '/v1/explain/', '/v1/explainx', '/v1/', '/v1', '/v1/../v1/explain', '/v1/%65xplain']) {
      expect(decideProxyRequest({ ...base, url })).toEqual({ action: 'not_found' });
    }
    expect(isProxiedPrefix('/v1/stt')).toBe(true);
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
    expect((await raw(vitePort, { method: 'POST', path: '/v1/stt', headers: { 'content-type': 'application/octet-stream', 'x-pocketcap-stt-consent': 'granted' }, body: 'xx' })).status).toBe(404);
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
          cacheDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pocketcap-vite-')),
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
        cacheDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pocketcap-vite-')),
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

describe('M5 built keyless client contains no BFF call (needs `npm run build` with the variable unset)', () => {
  it('dist/ never mentions the /v1 BFF paths or the explain mode flag value', () => {
    const distDir = path.resolve(ROOT, 'dist');
    expect(fs.existsSync(distDir)).toBe(true);
    const collect = (d: string): string[] =>
      fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? collect(path.join(d, e.name)) : [path.join(d, e.name)]));
    const files = collect(distDir).filter((f) => /\.(js|mjs|html|css|json)$/.test(f));
    expect(files.length).toBeGreaterThan(0);
    const findings: string[] = [];
    for (const f of files) {
      const t = fs.readFileSync(f, 'utf8');
      for (const needle of ['/v1/explain', '/v1/stt', 'x-pocketcap-stt-consent', 'credentials:"omit"', 'credentials: "omit"']) {
        if (t.includes(needle)) findings.push(`${path.relative(distDir, f)}: ${needle}`);
      }
    }
    expect(findings).toEqual([]);
  });
});
