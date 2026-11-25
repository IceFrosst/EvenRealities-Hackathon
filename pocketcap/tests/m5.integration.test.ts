/**
 * M5 integration (IA-05): checkout session -> real client -> REAL loopback BFF server -> MOCK
 * upstream. No provider is ever contacted: the BFF gets an injected mock `fetch`, and the
 * global fetch is replaced by a guard that only allows the loopback BFF origin, so any other
 * outbound request fails the test. No real keys exist here (mock placeholders only).
 */
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExplainClient, createFetchTransport } from '../src/bff/index.ts';
import { EXPLAIN_KEY_ENV, EXPLAIN_UPSTREAMS, type BffEnv } from '../src/bff/explainService.ts';
import { createBffServer } from '../src/bff/server.ts';
import {
  MOCK_KEY_PREFIX,
  createMockUpstream,
  mockExplainEnv,
  type MockUpstream,
} from '../src/bff/mockUpstream.ts';
import { SYNTHETIC_SESSION_SNAPSHOT, KEYLESS_FIXTURE_SNAPSHOT } from '../src/engine/index.ts';
import {
  BrowserHarnessBridgeAdapter,
  CHECKOUT_FIXTURE_PHRASES,
  CHECKOUT_FIXTURE_PHRASES_BY_LOCALE,
  PocketCapCheckoutSession,
  PocketCapShellController,
  startCheckoutShell,
  type CheckoutView,
  type ExplainRoute,
} from '../src/shell/index.ts';
import type { SupportedLocale } from '../src/contracts/index.ts';

const PROVIDERS = ['claude', 'openai', 'openrouter'] as const;
const phrase = (id: string): string => CHECKOUT_FIXTURE_PHRASES.find((p) => p.id === id)!.transcript;
const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

interface Recorded {
  url: string;
  status: number;
  text: string;
}

let server: http.Server | null = null;
let upstream: MockUpstream;
let bffRequests: number;
let recorded: Recorded[];
let origin: string;
const realFetch = globalThis.fetch;
const releases: Array<() => void> = [];

/** Only loopback to the test BFF is allowed; everything else throws (no real network). */
const guardedFetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!url.startsWith(`${origin}/`)) throw new Error(`blocked non-loopback request: ${url}`);
  const res = await realFetch(url, init);
  recorded.push({ url, status: res.status, text: await res.clone().text() });
  return res;
}) as typeof fetch;

async function startServer(env: BffEnv = mockExplainEnv()): Promise<void> {
  server = createBffServer({ env, fetch: upstream.fetch, host: '127.0.0.1', port: 0 });
  server.on('request', () => {
    bffRequests += 1;
  });
  await new Promise<void>((resolve, reject) => {
    server!.once('error', reject);
    server!.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  expect(addr.address).toBe('127.0.0.1');
  origin = `http://127.0.0.1:${addr.port}`;
}

beforeEach(() => {
  upstream = createMockUpstream();
  bffRequests = 0;
  recorded = [];
  origin = 'http://127.0.0.1:0';
  globalThis.fetch = guardedFetch;
});

afterEach(async () => {
  for (const r of releases.splice(0)) r();
  globalThis.fetch = realFetch;
  if (server) {
    const s = server;
    server = null;
    s.closeAllConnections();
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
});

async function makeSession(opts: {
  route?: ExplainRoute;
  timeoutMs?: number;
  locale?: SupportedLocale;
  snapshot?: typeof SYNTHETIC_SESSION_SNAPSHOT;
  withClient?: boolean;
} = {}) {
  const client = createExplainClient(createFetchTransport(origin, (u, i) => globalThis.fetch(u, i as RequestInit)));
  const controller = new PocketCapShellController({
    adapter: new BrowserHarnessBridgeAdapter(),
    ...(opts.locale ? { locale: opts.locale } : {}),
  });
  const session = new PocketCapCheckoutSession(controller, {
    ...(opts.snapshot ? { snapshot: opts.snapshot } : {}),
    explain: {
      ...(opts.withClient === false ? {} : { client }),
      route: opts.route ?? 'keyless',
      ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
    },
  });
  await startCheckoutShell(controller, session);
  return { session, controller };
}

async function settled(session: PocketCapCheckoutSession): Promise<CheckoutView> {
  for (let i = 0; i < 400; i += 1) {
    const v = session.getView();
    if (v.explanation?.status !== 'PENDING') return v;
    await tick(5);
  }
  throw new Error('explanation never settled');
}

function rawPost(
  body: string,
  headers: Record<string, string>,
  pathName = '/v1/explain',
): Promise<{ status: number; body: string }> {
  const port = (server!.address() as AddressInfo).port;
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: pathName, method: 'POST', headers: { 'content-length': Buffer.byteLength(body), ...headers } },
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

const validRequest = (provider: string = 'claude') => ({
  schemaVersion: '1',
  provider,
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

describe('M5 integration: explanation routing through the loopback BFF (mock upstream only)', () => {
  it('a. each provider route: source provider, right provider, exactly one call at its fixed URL', async () => {
    await startServer();
    for (const p of PROVIDERS) {
      upstream.reset();
      const { session } = await makeSession({ route: p });
      const first = await session.submitTranscript(phrase('no'), 'fixture');
      expect(first.result).toMatchObject({ decision: 'NO', amountCents: 15000 });
      const view = await settled(session);
      expect(view.explanation).toMatchObject({ status: 'DONE', source: 'provider', provider: p, providerCalled: true, locale: 'en' });
      expect(view.explanation!.text).toContain(`Mock ${p} route`);
      expect(upstream.calls).toHaveLength(1);
      expect(upstream.calls[0]!.url).toBe(EXPLAIN_UPSTREAMS[p]);
      expect(upstream.calls[0]!.authShapeOk).toBe(true);
      for (const other of PROVIDERS) if (other !== p) expect(upstream.callsTo(other)).toHaveLength(0);
      expect(view.result!.detailText).toBe(first.result!.detailText); // template stays as it is
    }
  });

  it('b. outbound payload holds only allowlisted facts; the client reply leaks no key or env name', async () => {
    await startServer();
    const { session } = await makeSession({ route: 'openai' });
    await session.submitTranscript(phrase('no'), 'fixture');
    await settled(session);
    const saved = await session.save();
    expect(saved.savedItem).not.toBeNull();
    await session.submitTranscript(phrase('no'), 'typed'); // same request id as the saved item
    const view = await settled(session);
    expect(view.explanation!.source).toBe('provider');

    expect(upstream.calls.length).toBeGreaterThanOrEqual(2);
    const forbidden: string[] = [
      phrase('no'),
      'Headphones',
      SYNTHETIC_SESSION_SNAPSHOT.snapshotId,
      view.syntheticState.snapshotId,
      saved.savedItem!.itemId,
      ...SYNTHETIC_SESSION_SNAPSHOT.accounts.flatMap((a) => [a.id, a.name]),
      ...SYNTHETIC_SESSION_SNAPSHOT.activeHolds.map((h) => h.id),
    ];
    const allowedLine = /^(locale|verdict|reason|category|purchase|safe_to_spend_before|safe_to_spend_after|existing_shortfall|projected_shortfall|goal_impact): [^\n]*$/;
    for (const call of upstream.calls) {
      const raw = JSON.stringify(call.body);
      for (const f of forbidden) expect(raw).not.toContain(f);
      expect(raw).not.toMatch(/m3-[0-9a-f]{8}/); // request id shape
      expect(Object.keys(call.body as object).sort()).toEqual(['max_tokens', 'messages', 'model']);
      for (const line of call.prompt!.split('\n')) expect(line).toMatch(allowedLine);
      expect(call.prompt).toContain('verdict: NO');
      expect(call.prompt).toContain('purchase: €150.00');
      expect(call.prompt).toContain('locale: en');
      expect(call.headers.authorization).toBe('[REDACTED]');
      expect(JSON.stringify(call)).not.toContain(MOCK_KEY_PREFIX + 'openai');
    }
    expect(recorded.length).toBeGreaterThan(0);
    for (const r of recorded) {
      expect(r.status).toBe(200);
      expect(r.text).not.toContain(MOCK_KEY_PREFIX);
      for (const name of Object.values(EXPLAIN_KEY_ENV)) expect(r.text).not.toContain(name);
    }
  });

  it('c. no silent switching: a failing selected provider falls back to the template, others get 0 calls, no retry', async () => {
    await startServer(); // all three mock keys configured
    const cases = [
      { failure: 'http_error', reason: 'provider_error' },
      { failure: 'malformed', reason: 'provider_error' },
      { failure: 'timeout', reason: 'timeout' },
    ] as const;
    for (const p of PROVIDERS) {
      for (const c of cases) {
        upstream.reset();
        upstream.script(p, { failure: c.failure });
        const { session } = await makeSession({ route: p, timeoutMs: 250 });
        const first = await session.submitTranscript(phrase('no'), 'fixture');
        const view = await settled(session);
        expect(view.explanation).toMatchObject({
          status: 'DONE',
          source: 'verified_facts_fallback',
          fallbackReason: c.reason,
          provider: p,
          providerCalled: true,
          text: first.result!.detailText,
        });
        expect(upstream.calls).toHaveLength(1);
        expect(upstream.callsTo(p)).toHaveLength(1);
        for (const other of PROVIDERS) if (other !== p) expect(upstream.callsTo(other)).toHaveLength(0);
        expect(view.result).toMatchObject({ decision: 'NO', amountCents: 15000 });
      }
    }
  });

  it('d. guard: contradicting and invented-figure sentences are discarded; verdict and amount unchanged', async () => {
    await startServer();
    for (const failure of ['contradiction', 'invented_figure'] as const) {
      for (const id of ['no', 'yes'] as const) {
        upstream.reset();
        upstream.script('claude', { failure });
        const { session } = await makeSession({ route: 'claude' });
        const first = await session.submitTranscript(phrase(id), 'fixture');
        const view = await settled(session);
        expect(view.explanation).toMatchObject({
          source: 'verified_facts_fallback',
          fallbackReason: 'contradiction',
          providerCalled: true,
          text: first.result!.detailText,
        });
        expect(view.explanation!.text).not.toMatch(/7777|avoid|go ahead|affordable/);
        expect(view.result).toEqual(first.result);
        expect(upstream.calls).toHaveLength(1);
      }
    }
  });

  it('e. BFF rejects extra/PII fields (400), Origin and foreign Host (403), unconfigured provider (no switch)', async () => {
    await startServer();
    const json = { 'content-type': 'application/json' };
    const base = validRequest();
    const bad: Array<Record<string, unknown>> = [
      { ...base, rawHistory: [{ merchant: 'x', amount: 1 }] },
      { ...base, name: 'Jane Doe' },
      { ...base, iban: 'DE00000000000000000000' },
      { ...base, transcript: 'headphones for 150 euros' },
      { ...base, facts: { ...base.facts, iban: 'DE00000000000000000000' } },
      { ...base, facts: { ...base.facts, transcript: 'headphones' } },
    ];
    for (const b of bad) {
      const r = await rawPost(JSON.stringify(b), json);
      expect(r.status).toBe(400);
    }
    expect(upstream.calls).toHaveLength(0);

    const ok = JSON.stringify(base);
    expect((await rawPost(ok, { ...json, origin: 'https://evil.example' })).status).toBe(403);
    expect((await rawPost(ok, { ...json, host: 'evil.example' })).status).toBe(403);
    expect((await rawPost(ok, { ...json, host: '127.0.0.1.evil.example' })).status).toBe(403);
    expect(upstream.calls).toHaveLength(0);

    // Unconfigured provider: claude key missing, others configured.
    await new Promise<void>((resolve) => {
      server!.closeAllConnections();
      server!.close(() => resolve());
    });
    server = null;
    const partial: Record<string, string | undefined> = { ...mockExplainEnv() };
    delete partial[EXPLAIN_KEY_ENV.claude];
    await startServer(partial);
    const direct = await rawPost(JSON.stringify(validRequest('claude')), json);
    expect(direct.status).toBe(503);
    expect(JSON.parse(direct.body)).toEqual({ error: 'provider_unconfigured' });
    const { session } = await makeSession({ route: 'claude' });
    await session.submitTranscript(phrase('no'), 'fixture');
    const view = await settled(session);
    expect(view.explanation).toMatchObject({ source: 'verified_facts_fallback', fallbackReason: 'provider_error', provider: 'claude' });
    expect(upstream.calls).toHaveLength(0);
  });

  it('f. keyless route: zero BFF requests, zero upstream calls, deterministic output', async () => {
    await startServer();
    const runs: unknown[] = [];
    for (let i = 0; i < 2; i += 1) {
      const { session } = await makeSession({ route: 'keyless' });
      const out: unknown[] = [];
      for (const id of ['no', 'yes', 'clarify']) {
        const first = await session.submitTranscript(phrase(id), 'fixture');
        out.push(first, await settled(session));
      }
      runs.push(out);
    }
    expect(runs[0]).toEqual(runs[1]);
    expect(bffRequests).toBe(0);
    expect(upstream.calls).toHaveLength(0);
    expect(recorded).toHaveLength(0);
    const { session } = await makeSession({ route: 'keyless' });
    const v = await session.submitTranscript(phrase('no'), 'fixture');
    expect(v.explainRoute).toBe('keyless');
    expect(v.explanation).toMatchObject({ status: 'DONE', source: 'verified_facts_fallback', providerCalled: false, text: v.result!.detailText });
    // no client at all, even with a provider route: still zero calls
    const { session: noClient } = await makeSession({ route: 'claude', withClient: false });
    const nv = await noClient.submitTranscript(phrase('no'), 'fixture');
    expect(nv.explanation).toMatchObject({ status: 'DONE', providerCalled: false, source: 'verified_facts_fallback' });
    // KEYLESS_FIXTURE data mode with a provider route: zero calls
    const { session: fixture } = await makeSession({ route: 'claude', snapshot: KEYLESS_FIXTURE_SNAPSHOT });
    const fv = await fixture.submitTranscript(phrase('no'), 'fixture');
    expect(fv.dataMode).toBe('KEYLESS_FIXTURE');
    expect(fv.explanation).toMatchObject({ status: 'DONE', fallbackReason: 'keyless_fixture', providerCalled: false });
    await tick(20);
    expect(bffRequests).toBe(0);
    expect(upstream.calls).toHaveLength(0);
  });

  it('g. non-English locale and CLARIFY make zero BFF requests', async () => {
    await startServer();
    const { session: es } = await makeSession({ route: 'claude', locale: 'es' });
    const ev = await es.submitTranscript(CHECKOUT_FIXTURE_PHRASES_BY_LOCALE.es.find((p) => p.id === 'no')!.transcript, 'fixture');
    expect(ev.result!.decision).toBe('NO');
    expect(ev.explanation).toMatchObject({ status: 'DONE', providerCalled: false, source: 'verified_facts_fallback' });
    const { session: en } = await makeSession({ route: 'claude' });
    const cv = await en.submitTranscript(phrase('clarify'), 'fixture');
    expect(cv.result!.decision).not.toMatch(/^(YES|NO)$/);
    expect(cv.explanation).toBeNull();
    await tick(30);
    expect(bffRequests).toBe(0);
    expect(upstream.calls).toHaveLength(0);
  });

  it('h. decoupled: verdict resolves while the upstream is held; a superseded explanation is dropped', async () => {
    await startServer();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    releases.push(release);
    upstream.script('claude', { gate });
    const { session } = await makeSession({ route: 'claude' });
    const first = await session.submitTranscript(phrase('no'), 'fixture');
    expect(first.result).toMatchObject({ decision: 'NO', amountCents: 15000 });
    expect(first.explanation).toMatchObject({ status: 'PENDING', source: 'verified_facts_fallback', provider: 'claude', text: first.result!.detailText });
    await tick(50);
    expect(upstream.calls).toHaveLength(1); // in flight, still held
    expect(session.getView().explanation!.status).toBe('PENDING');

    upstream.script('claude', null); // the second checkout is answered at once
    const second = await session.submitTranscript(phrase('yes'), 'fixture');
    expect(second.result).toMatchObject({ decision: 'YES', amountCents: 1850 });
    expect(second.explanation!.status).toBe('PENDING');
    const done = await settled(session);
    expect(done.explanation).toMatchObject({ status: 'DONE', source: 'provider' });
    expect(done.explanation!.text).toContain('€18.50');

    release(); // the first (stale) answer arrives late
    await tick(60);
    const after = session.getView();
    expect(after.result).toMatchObject({ decision: 'YES', amountCents: 1850 });
    expect(after.explanation!.text).toBe(done.explanation!.text);
    expect(after.explanation!.text).not.toContain('€150.00');
  });

  it('h2. every emitted view of a provider-route result is PENDING until it settles (never DONE first)', async () => {
    await startServer();
    const { session } = await makeSession({ route: 'claude' });
    // A keyless result first, so a settled explanation is already on screen.
    session.setExplainRoute('keyless');
    await session.submitTranscript(phrase('no'), 'fixture');
    expect(session.getView().explanation).toMatchObject({ status: 'DONE', providerCalled: false });
    session.setExplainRoute('claude');
    const seen: string[] = [];
    let recording = false;
    const unsub = session.subscribe((v) => {
      if (recording && v.result?.decision === 'YES') seen.push(v.explanation?.status ?? 'NONE');
    });
    recording = true;
    await session.submitTranscript(phrase('yes'), 'fixture');
    const done = await settled(session);
    unsub();
    expect(done.explanation).toMatchObject({ status: 'DONE', source: 'provider', provider: 'claude' });
    // The lens render emits a view before the provider call starts: it must already say PENDING.
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen[0]).toBe('PENDING');
    expect(seen.indexOf('DONE')).toBe(seen.lastIndexOf('PENDING') + 1);
    expect(seen.slice(seen.indexOf('DONE')).every((x) => x === 'DONE')).toBe(true);
    expect(upstream.calls).toHaveLength(1);
  });

  it('i. explanation never alters money or wishlist state; Save still works on a NO while pending', async () => {
    await startServer();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    releases.push(release);
    upstream.script('openrouter', { gate });
    const { session } = await makeSession({ route: 'openrouter' });
    const before = session.getView();
    const view = await session.submitTranscript(phrase('no'), 'fixture');
    expect(view.explanation!.status).toBe('PENDING');
    expect(view.canSave).toBe(true);
    const saved = await session.save();
    expect(saved.saveStatus).toBe('SAVED');
    expect(saved.savedCount).toBe(1);
    expect(saved.explanation!.status).toBe('PENDING');
    release();
    const done = await settled(session);
    expect(done.explanation!.source).toBe('provider');
    expect(done.syntheticState.snapshotId).toBe(before.syntheticState.snapshotId);
    expect(done.savedCount).toBe(1);
    expect(done.savedItem).toEqual(saved.savedItem);
    expect(done.result).toEqual(view.result);
    expect(done.canSave).toBe(saved.canSave);
    // a failing provider leaves the same money/wishlist state too
    upstream.script('openrouter', { failure: 'http_error' });
    await session.submitTranscript(phrase('no'), 'fixture');
    const failed = await settled(session);
    expect(failed.syntheticState.snapshotId).toBe(before.syntheticState.snapshotId);
    expect(failed.savedCount).toBe(1);
    expect(failed.result).toEqual(view.result);
  });

  it('route selection: setExplainRoute applies to the next checkout only', async () => {
    await startServer();
    const { session } = await makeSession({ route: 'keyless' });
    await session.submitTranscript(phrase('no'), 'fixture');
    expect(upstream.calls).toHaveLength(0);
    expect(session.setExplainRoute('openai').explainRoute).toBe('openai');
    expect(session.getView().explanation!.providerCalled).toBe(false);
    await session.submitTranscript(phrase('no'), 'typed');
    const view = await settled(session);
    expect(view.explanation).toMatchObject({ source: 'provider', provider: 'openai' });
    expect(upstream.callsTo('openai')).toHaveLength(1);
    expect(upstream.calls).toHaveLength(1);
  });

  it('a REFRESH_REQUIRED result makes zero BFF requests even with a provider route selected', async () => {
    await startServer();
    const { session } = await makeSession({ route: 'openai' });
    session.applySyntheticChange('GO_STALE');
    const view = await session.submitTranscript(phrase('yes'), 'fixture');
    expect(view.result?.decision).toBe('REFRESH_REQUIRED');
    await tick(60);
    expect(bffRequests).toBe(0);
    expect(upstream.calls).toHaveLength(0);
    expect(session.getView().explanation).toBeNull();
  });

  it('recheck() makes zero BFF requests while a provider route is selected', async () => {
    await startServer();
    const { session } = await makeSession({ route: 'openai' });
    await session.submitTranscript(phrase('no'), 'fixture');
    await settled(session);
    expect((await session.save()).savedItem).not.toBeNull();
    expect(bffRequests).toBe(1); // only the explanation of the checkout itself
    session.applySyntheticChange('ADD_CASH');
    const rechecked = await session.recheck();
    expect(rechecked.result?.kind).toBe('RECHECK');
    session.applySyntheticChange('GO_STALE');
    const stale = await session.recheck();
    expect(stale.result?.decision).toBe('REFRESH_REQUIRED');
    await tick(60);
    expect(bffRequests).toBe(1);
    expect(upstream.calls).toHaveLength(1);
  });
});

describe('M5 built client bundle excludes provider routing (needs `npm run build` first)', () => {
  it('dist/ has no upstream hostnames, STT path, env key names, mock keys or mock upstream text', () => {
    const distDir = path.resolve(import.meta.dirname, '../dist');
    expect(fs.existsSync(distDir)).toBe(true);
    const collect = (d: string): string[] =>
      fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? collect(path.join(d, e.name)) : [path.join(d, e.name)]));
    const files = collect(distDir).filter((f) => /\.(js|mjs|html|css|json|map)$/.test(f));
    expect(files.length).toBeGreaterThan(0);
    const forbidden = [
      'api.anthropic.com',
      'api.openai.com',
      'openrouter.ai',
      '/v1/audio/transcriptions',
      'ANTHROPIC_API_KEY',
      'OPENAI_API_KEY',
      'OPENROUTER_API_KEY',
      'mock-key',
      MOCK_KEY_PREFIX,
      'mock_http_error',
      'mock malformed shape',
      'mock_unauthorized_or_bad_request',
      'mock upstream: URL not allowed',
      'route: holding off on',
      ...Object.values(EXPLAIN_UPSTREAMS),
    ];
    const findings: string[] = [];
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      for (const needle of forbidden) if (text.includes(needle)) findings.push(`${path.relative(distDir, f)}: ${needle}`);
    }
    expect(findings).toEqual([]);
  });
});
