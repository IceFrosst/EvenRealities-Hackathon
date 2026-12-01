/**
 * The API base (docs/research/EVEN_HUB_PACKAGE_SPEC.md, D1): one module knows where the Two Cents server is, and every
 * request to `/v1/*` and `/health` goes through it.
 *
 * The source scan below is deliberately stronger than "no fetch call with a `/v1/` literal". A literal check alone is
 * easy to pass by accident (a path held in a constant, a template string, a wrapper), so the rule is instead:
 *
 *   1. Outside `src/app/runtime.ts`, client code never touches the GLOBAL fetch at all: no bare `fetch(...)` call, no
 *      `window.fetch` / `globalThis.fetch` / `self.fetch`, no passing the global on as a value, and no other transport
 *      (XMLHttpRequest, sendBeacon, EventSource, WebSocket). The only fetches left are member calls on something that
 *      was injected (`env.fetch(...)`, `this.fetchImpl(...)`), which is how every source and client is written.
 *   2. In the composition root (`src/main.ts`) everything that is injected as a fetch is `apiFetch`.
 *   3. The two build constants are read in `runtime.ts` only.
 *
 * Together: a request can only leave through `apiFetch`, and `apiFetch` refuses every path that is not `/v1/...` or
 * `/health`. Exempt, because they are not the app's API routes: `src/siwc/**` (owner-run local mode, `/__siwc/`) and the
 * server-only mock BFF (`src/bff/server.ts`, `mockUpstream.ts`, `explainService.ts`, `stt.ts`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_BASE, PACKAGED, apiFetch, apiUrl, makeApiFetch, makeApiUrl } from '../src/app/runtime.ts';
import { stripComments } from './helpers/source.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const WORKER = 'https://two-cents-backend.two-cents-backend.workers.dev';

describe('apiUrl', () => {
  it('hosted build (empty base): the path is returned unchanged, so requests stay same-origin and relative', () => {
    const url = makeApiUrl('');
    expect(url('/health')).toBe('/health');
    expect(url('/v1/chat')).toBe('/v1/chat');
    expect(url('/v1/connect/bitpanda/balances')).toBe('/v1/connect/bitpanda/balances');
  });

  it('package build (Worker base): the Worker origin is put in front, with or without a trailing slash on the base', () => {
    expect(makeApiUrl(WORKER)('/health')).toBe(`${WORKER}/health`);
    expect(makeApiUrl(WORKER)('/v1/fx/rates')).toBe(`${WORKER}/v1/fx/rates`);
    expect(makeApiUrl(`${WORKER}/`)('/v1/stt')).toBe(`${WORKER}/v1/stt`);
  });

  it.each([
    '',
    '/',
    '/v1',
    'v1/chat',
    '/health/',
    '/healthz',
    '/health?x=1',
    '/V1/chat',
    '/v2/chat',
    '/__siwc/status',
    '/etherfi/return',
    '//evil.example/v1/x',
    'https://evil.example/v1/x',
    '/v1/../etherfi/return',
    '/v1/./chat',
    '/v1/chat/..',
    '/v1/a\\b',
    '/v1/a b',
    '/v1/a\nb',
  ])('refuses %j for both bases', (bad) => {
    expect(() => makeApiUrl('')(bad)).toThrow(/not a Two Cents API path/);
    expect(() => makeApiUrl(WORKER)(bad)).toThrow(/not a Two Cents API path/);
  });

  it('refuses a value that is not a string', () => {
    expect(() => makeApiUrl('')(undefined as unknown as string)).toThrow();
    expect(() => makeApiUrl('')(new URL(`${WORKER}/v1/x`) as unknown as string)).toThrow();
  });
});

describe('apiFetch', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('prefixes the path and passes the init through untouched (method, headers, body, credentials)', async () => {
    const calls: Array<[string, RequestInit | undefined]> = [];
    const f = makeApiFetch(WORKER, async (input, init) => {
      calls.push([input, init]);
      return new Response('{}');
    });
    const init: RequestInit = { method: 'POST', credentials: 'omit', headers: { 'content-type': 'application/json' }, body: '{"a":1}' };
    await f('/v1/chat', init);
    await f('/health');
    expect(calls).toEqual([
      [`${WORKER}/v1/chat`, init],
      [`${WORKER}/health`, undefined],
    ]);
    expect(calls[0]![1]).toBe(init);
  });

  it('a path that is not an API route rejects (never a synchronous throw) and nothing is requested', async () => {
    const inner = vi.fn(async () => new Response('{}'));
    const f = makeApiFetch(WORKER, inner);
    const p = f('/etherfi/return');
    await expect(p).rejects.toThrow(/not a Two Cents API path/);
    await expect(f('https://evil.example/v1/x')).rejects.toThrow();
    expect(inner).not.toHaveBeenCalled();
  });

  it('outside the package build (tests, dev, hosted): PACKAGED is false, the base is empty and URLs stay relative', async () => {
    expect(PACKAGED).toBe(false);
    expect(API_BASE).toBe('');
    expect(apiUrl('/v1/fx/rates')).toBe('/v1/fx/rates');
    // The global fetch is looked up per call (tests and the browser may replace it after the module loaded).
    const stub = vi.fn(async (_input: string, _init?: RequestInit) => new Response('ok'));
    vi.stubGlobal('fetch', stub);
    const init: RequestInit = { method: 'GET' };
    expect(await (await apiFetch('/health', init)).text()).toBe('ok');
    expect(stub).toHaveBeenCalledWith('/health', init);
    await expect(apiFetch('/other')).rejects.toThrow();
    expect(stub).toHaveBeenCalledTimes(1);
  });
});

// ------------------------------------------------------------------------------------------------ source scan

const GLOBAL_TRANSPORT: ReadonlyArray<{ readonly what: string; readonly re: RegExp }> = [
  { what: 'a bare fetch(...) call', re: /(?<![.\w$])fetch\s*\(/ },
  { what: 'window/globalThis/self .fetch', re: /\b(?:window|globalThis|self)\s*\.\s*fetch\b/ },
  { what: 'the global fetch passed on as a value', re: /[(,=:]\s*fetch\s*[),;\n}]/ },
  { what: 'the global fetch in an object shorthand', re: /\{\s*fetch\s*[,}]/ },
  { what: 'fetch.bind/call/apply', re: /(?<![.\w$])fetch\s*\.\s*(?:bind|call|apply)\b/ },
  { what: 'another transport', re: /XMLHttpRequest|sendBeacon|EventSource|WebSocket/ },
];

function findGlobalTransport(source: string): string[] {
  const out: string[] = [];
  stripComments(source)
    .split('\n')
    .forEach((line, i) => {
      for (const { what, re } of GLOBAL_TRANSPORT) if (re.test(line)) out.push(`line ${i + 1}: ${what}: ${line.trim().slice(0, 120)}`);
    });
  return out;
}

const EXEMPT = (rel: string): boolean =>
  rel === 'src/app/runtime.ts' ||
  rel.startsWith('src/siwc/') ||
  ['src/bff/server.ts', 'src/bff/mockUpstream.ts', 'src/bff/explainService.ts', 'src/bff/stt.ts'].includes(rel);

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? sourceFiles(full) : e.name.endsWith('.ts') ? [full] : [];
  });
}
const rel = (full: string): string => path.relative(ROOT, full).split(path.sep).join('/');

describe('every request to /v1/* and /health goes through runtime.ts (source scan)', () => {
  it('the detector catches the ways the global fetch could be reached, and leaves injected fetches alone', () => {
    for (const bad of [
      "const r = await fetch('/v1/chat', init);",
      'const r = await fetch(`/v1/connect/${provider}`, init);',
      'const r = await fetch(url, init);',
      "window.fetch('/health')",
      'globalThis.fetch(u, i)',
      'createBillingClient(fetch)',
      'const env = { fetch };',
      'const env = { fetch: fetch };',
      'const f = fetch.bind(window);',
      'new XMLHttpRequest()',
      "navigator.sendBeacon('/v1/x')",
    ]) {
      expect(findGlobalTransport(bad), bad).not.toEqual([]);
    }
    for (const fine of [
      "const res = await env.fetch('/health', { method: 'GET' });",
      "const res = await this.fetchImpl('/v1/chat', init);",
      "const res = await fetchImpl('/health', init);",
      "const res = await apiFetch('/v1/onchain/balance', init);",
      'readonly fetch: FetchLike;',
      'fetch: apiFetch,',
      'fetchFxRates: () => fetchFxRates(apiFetch)',
      "// the old code called fetch('/v1/x') here",
      '/* window.fetch(u) */',
      "const x = 1; // a route such as /v1/connect/* is called with fetch(url)",
      "const label = 'see /* and // inside a string';",
    ]) {
      expect(findGlobalTransport(fine), fine).toEqual([]);
    }
  });

  it('no client module outside runtime.ts touches the global fetch or another transport', () => {
    const files = sourceFiles(path.join(ROOT, 'src'));
    expect(files.length).toBeGreaterThan(50);
    const offenders: string[] = [];
    for (const full of files) {
      const name = rel(full);
      if (EXEMPT(name)) continue;
      for (const hit of findGlobalTransport(fs.readFileSync(full, 'utf8'))) offenders.push(`${name}: ${hit}`);
    }
    expect(offenders).toEqual([]);
  });

  it('the exemptions are real files that do use the global fetch (so the list cannot rot silently)', () => {
    expect(findGlobalTransport(fs.readFileSync(path.join(ROOT, 'src/app/runtime.ts'), 'utf8'))).toHaveLength(1);
    expect(findGlobalTransport(fs.readFileSync(path.join(ROOT, 'src/bff/server.ts'), 'utf8')).length).toBeGreaterThan(0);
    expect(findGlobalTransport(fs.readFileSync(path.join(ROOT, 'src/siwc/localMode.ts'), 'utf8')).length).toBeGreaterThan(0);
    expect(fs.readFileSync(path.join(ROOT, 'src/siwc/localMode.ts'), 'utf8')).toContain('/__siwc/');
  });

  it('main.ts injects apiFetch wherever a fetch is injected', () => {
    const main = stripComments(fs.readFileSync(path.join(ROOT, 'src/main.ts'), 'utf8'));
    expect(main).toContain("import { PACKAGED, apiFetch } from './app/runtime.ts';");
    // A `fetch:` property is only ever given apiFetch.
    expect(main.match(/\bfetch:\s*/g)?.length).toBe(2);
    expect(main).not.toMatch(/\bfetch:(?!\s*apiFetch\b)/);
    expect(main.match(/\bfetch: apiFetch\b/g)?.length).toBe(2); // the ether.fi connector and the exchange source
    expect(main).toContain('createBillingClient(apiFetch)');
    expect(main.match(/fetchFxRates\(apiFetch\)/g)?.length).toBe(2);
    expect(main).not.toMatch(/\bfetchFxRates\((?!apiFetch\))/);
    expect(main).toContain('probeHealth(apiFetch)');
    expect(main).not.toMatch(/\bprobeHealth\((?!apiFetch\))/);
    // The two wrappers that add the plan header (AI chat, and the transport of afford / explain / interpret / personalise / stt).
    expect(main.match(/await apiFetch\(url, \{/g)?.length).toBe(2);
    expect(main).toMatch(/new ChatSession\(async \(url, init\) => \{[\s\S]{0,400}await apiFetch\(url, \{/);
    expect(main).toMatch(/createFetchTransport\('', async \(url, init\) => \{[\s\S]{0,400}await apiFetch\(url, \{/);
  });

  it('modules that take an injected fetch call it with the route literal (so the route is checked by apiUrl), and onchain.ts uses apiFetch', () => {
    const read = (p: string): string => stripComments(fs.readFileSync(path.join(ROOT, p), 'utf8'));
    expect(read('src/sources/onchain.ts')).toContain("await apiFetch('/v1/onchain/balance', {");
    expect(read('src/app/aiChat.ts')).toContain("this.fetchImpl('/v1/chat', {");
    expect(read('src/app/hostedAi.ts')).toContain("fetchImpl('/health', {");
    expect(read('src/fx/client.ts')).toContain('fetchFn(FX_RATES_PATH, {');
    expect(read('src/sources/exchange.ts')).toContain('env.fetch(`/v1/connect/${provider}/${op}`, {');
    expect(read('src/sources/etherfi.ts')).toContain("env.fetch('/health', {");
    expect(read('src/app/plan.ts')).toContain('fetchImpl(path, {');
  });

  it('the build constants are read in runtime.ts only', () => {
    const users = sourceFiles(path.join(ROOT, 'src'))
      .filter((f) => /VITE_API_BASE|VITE_PACKAGED/.test(fs.readFileSync(f, 'utf8')))
      .map(rel)
      .sort();
    expect(users).toEqual(['src/app/runtime.ts', 'src/vite-env.d.ts']);
    const base = sourceFiles(path.join(ROOT, 'src'))
      .filter((f) => /\bAPI_BASE\b/.test(stripComments(fs.readFileSync(f, 'utf8'))))
      .map(rel);
    expect(base).toEqual(['src/app/runtime.ts']);
  });
});
