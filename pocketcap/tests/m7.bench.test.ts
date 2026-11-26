/**
 * M7 (IA-07) latency instrumentation, labelling and harness bench.
 *
 * HONESTY: every duration here comes from a FAKE clock that the tests move by hand, or from the
 * Node pipeline against MOCK routes. Nothing in this file measures hardware, the official simulator,
 * a real provider, real speech or a phone. Network: the BFF is a real loopback server in front of
 * the mock upstream, and the global fetch is replaced by a guard that throws for anything else.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createExplainClient,
  createFetchTransport,
  createSttClient,
  type SttClient,
} from '../src/bff/index.ts';
import { createBffServer } from '../src/bff/server.ts';
import { MOCK_KEY_PREFIX, createMockUpstream, mockSpeechEnv, type MockUpstream } from '../src/bff/mockUpstream.ts';
import {
  HARNESS_CAVEAT,
  HARNESS_KEYLESS_CAVEAT,
  HUMAN_CAVEAT,
  MANUAL_METHOD_NOTE,
  METHOD_NOTE,
  PairedComparisonRefused,
  aggregateRun,
  comparePaired,
  createBenchRun,
  nearestRank,
  renderPairedMarkdown,
  renderRunMarkdown,
  summarize,
  validateBenchRun,
  type BenchRun,
  type ManualTrial,
  type PairedComparison,
  type PairedRow,
} from '../src/bench/report.ts';
import { LatencyRecorder, type LatencyTrial } from '../src/bench/latency.ts';
import {
  BrowserHarnessBridgeAdapter,
  CHECKOUT_FIXTURE_PHRASES,
  CHECKOUT_FIXTURE_PHRASES_BY_LOCALE,
  PocketCapCheckoutSession,
  PocketCapShellController,
  PocketCapSpeechCheckout,
  startCheckoutShell,
  type CheckoutView,
  type ExplainRoute,
} from '../src/shell/index.ts';
import type { SupportedLocale } from '../src/contracts/index.ts';
import { renderParsedRuns, renderReport, runHarnessBench } from '../scripts/bench.ts';
import * as benchApi from '../src/bench/index.ts';
import * as reportModule from '../src/bench/report.ts';

const phrase = (id: string): string => CHECKOUT_FIXTURE_PHRASES.find((p) => p.id === id)!.transcript;
const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 600; i += 1) {
    if (cond()) return;
    await tick(5);
  }
  throw new Error(`timed out waiting for ${what}`);
}

class FakeClock {
  t = 0;
  readonly now = (): number => this.t;
  advance(ms: number): void {
    this.t += ms;
  }
}

/** Harness adapter whose next N rebuilds can be held open, and whose startup page takes `bootMs` of fake time. */
class HoldAdapter extends BrowserHarnessBridgeAdapter {
  hold = 0;
  bootMs = 0;
  clock: FakeClock | null = null;
  readonly releases: Array<() => void> = [];
  override async createStartUpPageContainer(
    c: Parameters<BrowserHarnessBridgeAdapter['createStartUpPageContainer']>[0],
  ): ReturnType<BrowserHarnessBridgeAdapter['createStartUpPageContainer']> {
    this.clock?.advance(this.bootMs);
    return super.createStartUpPageContainer(c);
  }
  override async rebuildPageContainer(c: Parameters<BrowserHarnessBridgeAdapter['rebuildPageContainer']>[0]): Promise<boolean> {
    if (this.hold > 0) {
      this.hold -= 1;
      await new Promise<void>((r) => this.releases.push(r));
    }
    return super.rebuildPageContainer(c);
  }
  override async textContainerUpgrade(c: Parameters<BrowserHarnessBridgeAdapter['textContainerUpgrade']>[0]): Promise<boolean> {
    if (this.hold > 0) {
      this.hold -= 1;
      await new Promise<void>((r) => this.releases.push(r));
    }
    return super.textContainerUpgrade(c);
  }
}

// ------------------------------------------------------------- loopback BFF + guard
let server: http.Server | null = null;
let upstream: MockUpstream;
let origin = 'http://127.0.0.1:0';
let bffUrls: string[];
let blocked: string[];
const realFetch = globalThis.fetch;

const guardedFetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!/^http:\/\/127\.0\.0\.1:\d+\//.test(url)) {
    blocked.push(url);
    throw new Error(`blocked non-loopback request: ${url}`);
  }
  return realFetch(url, init);
}) as typeof fetch;

beforeEach(async () => {
  upstream = createMockUpstream();
  bffUrls = [];
  blocked = [];
  globalThis.fetch = guardedFetch;
  server = createBffServer({ env: mockSpeechEnv(), fetch: upstream.fetch, host: '127.0.0.1', port: 0 });
  server.on('request', (req) => {
    bffUrls.push(`${req.method} ${req.url}`);
  });
  await new Promise<void>((resolve, reject) => {
    server!.once('error', reject);
    server!.listen(0, '127.0.0.1', () => resolve());
  });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  expect(blocked).toEqual([]);
  globalThis.fetch = realFetch;
  if (server) {
    const s = server;
    server = null;
    s.closeAllConnections();
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
});

const transport = () => createFetchTransport(origin, (u, i) => globalThis.fetch(u, i as RequestInit));

/** A speech client whose clips stay open until the test releases them; returns scripted text. */
function gatedStt(text = 'Headphones for 150 euros'): { client: SttClient; releases: Array<() => void>; fail: Array<(s: number) => void> } {
  const releases: Array<() => void> = [];
  const fail: Array<(s: number) => void> = [];
  const client: SttClient = {
    transcribe: () =>
      new Promise((resolve, reject) => {
        releases.push(() => resolve({ transcript: text }));
        fail.push((status) => reject(Object.assign(new Error('stt failed'), { status })));
      }),
  };
  return { client, releases, fail };
}

interface RigOptions {
  route?: ExplainRoute;
  locale?: SupportedLocale;
  speech?: 'none' | 'bff' | SttClient;
  consent?: boolean;
  recorder?: boolean;
  clock?: FakeClock;
  bootMs?: number;
}

async function makeRig(o: RigOptions = {}) {
  const adapter = new HoldAdapter();
  const clock = o.clock ?? new FakeClock();
  if (o.clock) {
    adapter.clock = clock;
    adapter.bootMs = o.bootMs ?? 0;
  }
  const controller = new PocketCapShellController({ adapter, now: clock.now, ...(o.locale ? { locale: o.locale } : {}) });
  const session = new PocketCapCheckoutSession(controller, {
    explain: { client: createExplainClient(transport()), route: o.route ?? 'keyless' },
  });
  await startCheckoutShell(controller, session);
  const sp = o.speech ?? 'none';
  const speech =
    sp === 'none'
      ? undefined
      : new PocketCapSpeechCheckout(controller, session, { client: sp === 'bff' ? createSttClient(transport()) : sp });
  if (speech && o.consent !== false) speech.setConsent(true);
  const recorder =
    o.recorder === false ? undefined : new LatencyRecorder({ controller, session, ...(speech ? { speech } : {}), now: clock.now });
  return { adapter, clock, controller, session, speech, recorder: recorder as LatencyRecorder };
}
type Rig = Awaited<ReturnType<typeof makeRig>>;

async function capture(rig: Rig): Promise<void> {
  expect(await rig.controller.startPttListening()).toBe(true);
  for (let i = 0; i < 10; i += 1) rig.adapter.emitSyntheticPcmFrame(3200);
  await rig.controller.stopPttListening();
}

/** Submits with the render of the result held open for `renderMs` of fake time. */
async function submitHeld(rig: Rig, text: string, source: 'typed' | 'fixture', renderMs: number, mark = true): Promise<CheckoutView> {
  if (mark) rig.recorder.markInput();
  rig.adapter.hold = 1;
  const p = rig.session.submitTranscript(text, source);
  await tick(2);
  rig.clock.advance(renderMs);
  rig.adapter.releases.shift()!();
  return p;
}

// =============================================================================== a. intervals
describe('a. each interval from the right start to the right end (fake clock)', () => {
  it('menuToReadyMs comes from the shell cold-start metrics', async () => {
    const clock = new FakeClock();
    clock.t = 500;
    const rig = await makeRig({ clock, bootMs: 12 });
    expect(rig.recorder.coldStart()?.menuToReadyMs).toBe(12);
    expect(rig.recorder.coldStart()?.environmentMode).toBe('browser_harness');
  });

  it('typed: mark -> card; start and end are labelled', async () => {
    const rig = await makeRig();
    rig.clock.t = 100;
    await submitHeld(rig, 'headphones for 150 euros', 'typed', 7);
    const [t] = rig.recorder.trials();
    expect(t).toMatchObject({ outcome: 'card', inputSource: 'typed', decision: 'NO', locale: 'en', startEvent: 'input_mark', inputToCardMs: 7 });
    expect(t!.speechEndToCardMs).toBeNull();
    expect(t!.cardToExplanationMs).toBeNull();
  });

  it('fixture: a different render time gives a different exact interval', async () => {
    const rig = await makeRig();
    await submitHeld(rig, phrase('yes'), 'fixture', 3);
    await submitHeld(rig, phrase('no'), 'fixture', 11);
    const ts = rig.recorder.trials();
    expect(ts.map((t) => [t.inputSource, t.decision, t.inputToCardMs])).toEqual([
      ['fixture', 'YES', 3],
      ['fixture', 'NO', 11],
    ]);
  });

  it('without a mark the start is the first view with the result (labelled, ~0 by construction)', async () => {
    const rig = await makeRig();
    await submitHeld(rig, phrase('no'), 'fixture', 9, false);
    const [t] = rig.recorder.trials();
    expect(t).toMatchObject({ startEvent: 'first_result_view', outcome: 'card', inputToCardMs: 0 });
  });

  it('mock speech: CAPTURED -> transcript -> card, with both parts', async () => {
    const stt = gatedStt();
    const rig = await makeRig({ speech: stt.client });
    rig.clock.t = 1000;
    await capture(rig);
    await tick(5);
    rig.clock.advance(40);
    rig.adapter.hold = 1;
    stt.releases[0]!();
    await tick(5);
    rig.clock.advance(25);
    rig.adapter.releases.shift()!();
    await until(() => rig.recorder.idle(), 'trial');
    const [t] = rig.recorder.trials();
    expect(t).toMatchObject({
      outcome: 'card',
      inputSource: 'speech',
      decision: 'NO',
      startEvent: 'shell_captured',
      speechEndToTranscriptMs: 40,
      transcriptToCardMs: 25,
      speechEndToCardMs: 65,
      clipBytes: 32000,
      transcriptChars: 'Headphones for 150 euros'.length,
    });
    expect(t!.inputToCardMs).toBeNull();
  });

  it('provider explanation: card -> settled through the real loopback BFF', async () => {
    const rig = await makeRig({ route: 'claude' });
    let release!: () => void;
    upstream.script('claude', { gate: new Promise<void>((r) => (release = r)) });
    await submitHeld(rig, phrase('no'), 'fixture', 4);
    rig.clock.advance(250);
    release();
    await until(() => rig.recorder.idle(), 'explanation');
    const [t] = rig.recorder.trials();
    expect(t).toMatchObject({
      inputToCardMs: 4,
      providerRouteUsed: true,
      explainRoute: 'claude',
      explanationState: 'settled',
      explanationSource: 'provider',
      fallbackReason: null,
      cardToExplanationMs: 250,
    });
    expect(upstream.calls.map((c) => c.provider)).toEqual(['claude']);
  });
});

// ========================================================== b. card independent of explanation
describe('b. the card time does not depend on the explanation', () => {
  it('typed: with the explanation held open the card interval is already final', async () => {
    const rig = await makeRig({ route: 'openai' });
    let release!: () => void;
    upstream.script('openai', { gate: new Promise<void>((r) => (release = r)) });
    await submitHeld(rig, phrase('no'), 'fixture', 6);
    await until(() => upstream.callsTo('openai').length === 1, 'the provider call');
    const held = rig.recorder.trials()[0]!;
    expect(held).toMatchObject({ outcome: 'card', inputToCardMs: 6, cardToExplanationMs: null, explanationState: 'pending', providerRouteUsed: true });
    expect(rig.recorder.idle()).toBe(false);
    rig.clock.advance(900);
    release();
    await until(() => rig.recorder.idle(), 'settle');
    const settled = rig.recorder.trials()[0]!;
    expect({ ...settled, cardToExplanationMs: null, explanationState: 'x', explanationSource: null, fallbackReason: null }).toEqual({
      ...held,
      cardToExplanationMs: null,
      explanationState: 'x',
      explanationSource: null,
      fallbackReason: null,
    });
    expect(settled.cardToExplanationMs).toBe(900);
    expect(settled.inputToCardMs).toBe(6);
  });

  it('speech: speechEndToCardMs is final while the explanation is held; only cardToExplanationMs fills later', async () => {
    const stt = gatedStt();
    const rig = await makeRig({ route: 'openrouter', speech: stt.client });
    let release!: () => void;
    upstream.script('openrouter', { gate: new Promise<void>((r) => (release = r)) });
    rig.clock.t = 50;
    await capture(rig);
    await tick(5);
    rig.clock.advance(30);
    stt.releases[0]!();
    await until(() => upstream.callsTo('openrouter').length === 1, 'the provider call');
    const held = rig.recorder.trials()[0]!;
    expect(held).toMatchObject({ outcome: 'card', speechEndToCardMs: 30, speechEndToTranscriptMs: 30, transcriptToCardMs: 0, cardToExplanationMs: null });
    rig.clock.advance(1234);
    release();
    await until(() => rig.recorder.idle(), 'settle');
    const settled = rig.recorder.trials()[0]!;
    expect(settled).toMatchObject({ speechEndToCardMs: 30, speechEndToTranscriptMs: 30, transcriptToCardMs: 0, cardToExplanationMs: 1234 });
  });
});

// ================================================================ c. which results are counted
describe('c. keyless, CLARIFY, non-English and failures', () => {
  it('keyless, CLARIFY and non-English results have no explanation interval and no provider call', async () => {
    const keyless = await makeRig({ route: 'keyless' });
    await submitHeld(keyless, phrase('no'), 'fixture', 1);
    const clar = await makeRig({ route: 'claude' });
    await submitHeld(clar, phrase('clarify'), 'fixture', 1);
    const es = await makeRig({ route: 'claude', locale: 'es' });
    await submitHeld(es, CHECKOUT_FIXTURE_PHRASES_BY_LOCALE.es.find((p) => p.id === 'no')!.transcript, 'fixture', 1);
    for (const rig of [keyless, clar, es]) {
      const [t] = rig.recorder.trials();
      expect(t).toMatchObject({ outcome: 'card', cardToExplanationMs: null, providerRouteUsed: false, explanationState: 'not_applicable' });
    }
    expect(clar.recorder.trials()[0]!.decision).toBe('CLARIFY');
    expect(es.recorder.trials()[0]!.locale).toBe('es');
    expect(upstream.calls).toEqual([]);
    expect(bffUrls).toEqual([]);
    const all = [keyless, clar, es].flatMap((r) => [...r.recorder.trials()]);
    const run = harnessRun(all);
    expect(aggregateRun(run).providerRouteTrials).toBe(0);
    expect(aggregateRun(run).fallbackRate).toBeNull();
  });

  it('provider failures count as fallbacks with their reason; only the selected route is called', async () => {
    const rig = await makeRig({ route: 'claude' });
    const reasons: Array<string | undefined> = [];
    rig.session.subscribe((v) => {
      if (v.explanation?.status === 'DONE' && v.explanation.providerCalled) reasons.push(v.explanation.fallbackReason);
    });
    const script: Array<'http_error' | 'contradiction' | null> = ['http_error', 'contradiction', null];
    for (const failure of script) {
      upstream.script('claude', failure ? { failure } : null);
      rig.recorder.markInput();
      await rig.session.submitTranscript(phrase('no'), 'fixture');
      await until(() => rig.recorder.idle(), 'explanation');
    }
    const ts = rig.recorder.trials();
    expect(ts.map((t) => t.explanationSource)).toEqual(['verified_facts_fallback', 'verified_facts_fallback', 'provider']);
    expect(ts[0]!.fallbackReason).toBe('provider_error');
    expect(ts[1]!.fallbackReason).toBe('contradiction');
    expect(ts[2]!.fallbackReason).toBeNull();
    expect(ts.map((t) => t.fallbackReason).filter(Boolean)).toEqual(reasons.filter(Boolean));
    expect(ts.every((t) => t.providerRouteUsed && t.cardToExplanationMs !== null)).toBe(true);
    const a = aggregateRun(harnessRun([...ts]));
    expect(a).toMatchObject({ providerRouteTrials: 3, fallbackTrials: 2 });
    expect(a.fallbackRate).toBeCloseTo(2 / 3, 10);
    expect(upstream.callsTo('openai')).toHaveLength(0);
    expect(upstream.callsTo('openrouter')).toHaveLength(0);
    expect(upstream.callsTo('claude')).toHaveLength(3);
  });
});

// ================================================================ d. non-card outcomes
describe('d. trials that never reach a card are recorded, not dropped', () => {
  it('speech failure (scripted failure on the real mock speech route)', async () => {
    upstream.scriptSpeech({ failure: 'http_error' });
    const rig = await makeRig({ speech: 'bff' });
    await capture(rig);
    await until(() => rig.recorder.idle(), 'failed trial');
    const [t] = rig.recorder.trials();
    expect(t).toMatchObject({ outcome: 'speech_failed', decision: null, inputSource: 'speech', speechEndToCardMs: null, clipBytes: 32000 });
    expect(t!.speechFailure).toBeTruthy();
    expect(upstream.speechCalls).toHaveLength(1);
  });

  it('a clip superseded by a typed checkout is recorded as superseded; the typed trial still gets its card', async () => {
    const stt = gatedStt();
    const rig = await makeRig({ speech: stt.client });
    await capture(rig);
    await tick(5);
    await rig.session.submitTranscript(phrase('yes'), 'typed');
    await until(() => rig.recorder.trials().length === 2, 'two records');
    stt.releases[0]!(); // the late answer is ignored by the app
    await tick(10);
    rig.recorder.settle();
    const ts = rig.recorder.trials();
    expect(ts.map((t) => [t.inputSource, t.outcome])).toEqual([['speech', 'superseded'], ['typed', 'card']]);
  });

  it('a clip superseded by a newer capture is recorded as superseded', async () => {
    const stt = gatedStt();
    const rig = await makeRig({ speech: stt.client });
    await capture(rig);
    await tick(5);
    expect(await rig.controller.startPttListening()).toBe(true);
    await until(() => rig.recorder.trials().some((t) => t.outcome === 'superseded'), 'superseded');
    expect(rig.recorder.trials()).toHaveLength(1);
  });

  it('a result that is not presented on the lens is recorded as not_presented', async () => {
    const rig = await makeRig();
    rig.adapter.hold = 1;
    rig.recorder.markInput();
    const p = rig.session.submitTranscript(phrase('no'), 'fixture');
    await tick(2);
    const started = rig.controller.startPttListening(); // capture opens; its card queues behind the held render
    await tick(2);
    rig.adapter.releases.shift()!();
    expect(await started).toBe(true);
    await p;
    rig.recorder.settle();
    const [t] = rig.recorder.trials();
    expect(t).toMatchObject({ outcome: 'not_presented', decision: 'NO', inputToCardMs: null, speechEndToCardMs: null });
    expect(rig.controller.getSnapshot().state).toBe('LISTENING');
  });

  it('all non-card outcomes count in the error rate', async () => {
    const mk = (id: number, outcome: LatencyTrial['outcome']): LatencyTrial =>
      trial({ trialId: id, outcome, ...(outcome === 'card' ? { inputToCardMs: 5 } : {}) });
    const run = harnessRun([mk(1, 'card'), mk(2, 'speech_failed'), mk(3, 'superseded'), mk(4, 'not_presented')]);
    const a = aggregateRun(run);
    expect(a.errorTrials).toBe(3);
    expect(a.errorRate).toBe(0.75);
    expect(a.metrics.inputToCardMs.n).toBe(1);
  });
});

// ================================================================ e. passive
describe('e. the recorder is passive', () => {
  async function scripted(withRecorder: boolean) {
    upstream.reset();
    bffUrls = [];
    const rig = await makeRig({ route: 'claude', speech: 'bff', recorder: withRecorder });
    const views: string[] = [];
    rig.session.subscribe((v) => views.push(JSON.stringify(v)));
    const speechViews: string[] = [];
    rig.speech!.subscribe((v) => speechViews.push(JSON.stringify(v)));
    const settleExplain = () => until(() => rig.session.getView().explanation?.status !== 'PENDING', 'explanation');
    await rig.session.submitTranscript(phrase('no'), 'fixture');
    await settleExplain();
    await rig.session.submitTranscript(phrase('clarify'), 'typed');
    await rig.session.submitTranscript(phrase('yes'), 'fixture');
    await settleExplain();
    await capture(rig);
    await until(() => rig.speech!.getView().status === 'DONE' && rig.session.getView().inputSource === 'speech', 'speech result');
    await settleExplain();
    await tick(10);
    const snap = rig.controller.getSnapshot();
    return {
      views,
      speechViews,
      final: JSON.stringify(rig.session.getView()),
      lens: JSON.stringify([snap.state, snap.card]),
      upstreamCalls: upstream.calls.length,
      speechCalls: upstream.speechCalls.length,
      bffCalls: [...bffUrls],
      recorder: rig.recorder,
    };
  }

  it('same sequence with and without a recorder: identical views, lens card and call counts', async () => {
    const without = await scripted(false);
    const withRec = await scripted(true);
    expect(withRec.views).toEqual(without.views);
    expect(withRec.speechViews).toEqual(without.speechViews);
    expect(withRec.final).toBe(without.final);
    expect(withRec.lens).toBe(without.lens);
    expect(withRec.upstreamCalls).toBe(without.upstreamCalls);
    expect(withRec.speechCalls).toBe(without.speechCalls);
    expect(withRec.bffCalls).toEqual(without.bffCalls);
    expect(without.upstreamCalls).toBe(3); // three YES/NO provider-route results (the CLARIFY makes no call)
    expect(withRec.recorder.internalFaults).toBe(0);
    expect(withRec.recorder.trials().length).toBeGreaterThanOrEqual(4);
  });

  it('a recorder fault (a throwing clock) never reaches the app', async () => {
    const rig = await makeRig({ recorder: false });
    const faulty = new LatencyRecorder({
      controller: rig.controller,
      session: rig.session,
      now: () => {
        throw new Error('clock fault');
      },
    });
    faulty.markInput();
    const view = await rig.session.submitTranscript(phrase('no'), 'fixture');
    expect(view.result?.decision).toBe('NO');
    expect(rig.controller.getSnapshot().state).toBe('CHECKOUT');
    expect(faulty.internalFaults).toBeGreaterThan(0);
  });
});

// ================================================================ f. no text, no audio
describe('f. only lengths are recorded', () => {
  it('no transcript text or audio byte appears in a record, the JSON or the report', async () => {
    const stt = gatedStt('Headphones for 150 euros');
    const rig = await makeRig({ speech: stt.client });
    await submitHeld(rig, 'headphones for 150 euros', 'typed', 2);
    await capture(rig);
    await tick(5);
    stt.releases[0]!();
    await until(() => rig.recorder.idle(), 'speech trial');
    const trials = rig.recorder.trials();
    expect(trials).toHaveLength(2);
    const run = harnessRun([...trials]);
    const blob = JSON.stringify(run) + renderRunMarkdown(run);
    for (const word of ['Headphones', 'headphones', '150 euros', 'euros', 'Groceries']) expect(blob).not.toContain(word);
    // Audio frames are 0x10 0x01 bytes: nothing array-like of them is present, only the length.
    expect(blob).not.toMatch(/\[\s*16\s*,\s*1\s*,/);
    expect(trials[1]!.clipBytes).toBe(32000);
    expect(trials[1]!.transcriptChars).toBe('Headphones for 150 euros'.length);
    const keys = new Set(trials.flatMap((t) => Object.keys(t)));
    expect([...keys].some((k) => /transcript$|text|audio|pcm|bytes$/i.test(k) && !['transcriptChars', 'clipBytes'].includes(k))).toBe(false);
    // The validator rejects a record that tries to carry text.
    const bad = { ...run, trials: [{ ...trials[0]!, transcript: 'headphones for 150 euros' }] };
    expect(validateBenchRun(bad).join(' ')).toMatch(/unknown field "transcript"/);
  });
});

// ================================================================ helpers for g-i
function trial(over: Partial<LatencyTrial> = {}): LatencyTrial {
  return {
    trialId: 1,
    inputSource: 'fixture',
    locale: 'en',
    decision: 'NO',
    outcome: 'card',
    startEvent: 'input_mark',
    inputToCardMs: null,
    speechEndToCardMs: null,
    speechEndToTranscriptMs: null,
    transcriptToCardMs: null,
    cardToExplanationMs: null,
    providerRouteUsed: false,
    explainRoute: 'keyless',
    explanationState: 'not_applicable',
    explanationSource: null,
    fallbackReason: null,
    transcriptChars: null,
    clipBytes: null,
    speechFailure: null,
    ...over,
  };
}

function harnessRun(trials: LatencyTrial[], over: Partial<BenchRun> = {}): BenchRun {
  return createBenchRun({
    environment: 'node_harness',
    routes: 'mock',
    deviceLabel: 'Test process (in-process pipeline)',
    inputMethod: 'fixture',
    collectedBy: 'automated',
    collectedAtIso: '2026-01-01T00:00:00.000Z',
    sampleSize: trials.length,
    coldStartMenuToReadyMs: [],
    trials: trials.map((t, i) => ({ ...t, trialId: i + 1 })),
    manualTrials: [],
    ...over,
  });
}

const TASKS = ['task_a', 'task_b'];
function manualTrials(device: 'phone' | 'g2', n: number, ms: (task: string, rep: number) => number | null, extra: Partial<ManualTrial> = {}): ManualTrial[] {
  const out: ManualTrial[] = [];
  for (const taskId of TASKS) {
    for (let rep = 1; rep <= n; rep += 1) {
      const phoneFirst = rep % 2 === 1;
      const t = ms(taskId, rep);
      out.push({
        taskId,
        repetition: rep,
        orderInPair: (device === 'phone') === phoneFirst ? 1 : 2,
        elapsedMs: t,
        error: t === null,
        clarification: false,
        ...extra,
      });
    }
  }
  return out;
}
function humanRun(device: 'phone' | 'g2', over: Record<string, unknown> = {}, n = 10): Record<string, unknown> {
  const base = {
    schemaVersion: 1,
    environment: device === 'phone' ? 'phone_baseline' : 'g2_hardware',
    routes: 'mock',
    measure: 'cold_start_to_verdict',
    deviceLabel: device === 'phone' ? 'Tester phone model X' : 'Tester G2 pair Y',
    inputMethod: 'manual_stopwatch',
    collectedBy: 'human',
    collectedAtIso: '2026-02-02T10:00:00.000Z',
    coldStartMenuToReadyMs: [],
    taskList: TASKS,
    trials: [],
    manualTrials: manualTrials(device, n, (task, rep) => (device === 'phone' ? 1000 : 2000) + rep * 10 + (task === 'task_b' ? 5 : 0)),
  } as Record<string, unknown>;
  base.sampleSize = (base.manualTrials as unknown[]).length;
  return { ...base, ...over };
}
const validHarness = (): Record<string, unknown> => ({ ...(harnessRun([trial({ inputToCardMs: 3 })]) as unknown as Record<string, unknown>) });

// ================================================================ g. labels
describe('g. label validation', () => {
  const errs = (o: Record<string, unknown>): string => validateBenchRun(o).join(' | ');

  it('a fully labelled harness run and human run are valid', () => {
    expect(validateBenchRun(validHarness())).toEqual([]);
    expect(validateBenchRun(humanRun('phone'))).toEqual([]);
    expect(validateBenchRun(humanRun('g2'))).toEqual([]);
  });

  it('missing, empty or unknown labels are rejected', () => {
    for (const k of ['environment', 'routes', 'inputMethod', 'collectedBy', 'collectedAtIso', 'deviceLabel', 'sampleSize', 'trials']) {
      const o = validHarness();
      delete o[k];
      expect(validateBenchRun(o).length, `missing ${k}`).toBeGreaterThan(0);
    }
    for (const v of ['', '   ']) expect(errs({ ...validHarness(), deviceLabel: v })).toMatch(/deviceLabel/);
    expect(errs({ ...validHarness(), environment: 'laptop' })).toMatch(/environment/);
    expect(errs({ ...validHarness(), routes: 'real' })).toMatch(/routes/);
    expect(errs({ ...validHarness(), collectedAtIso: 'yesterday' })).toMatch(/collectedAtIso/);
    expect(() => createBenchRun({ ...(validHarness() as unknown as Omit<BenchRun, 'schemaVersion'>), deviceLabel: '' })).toThrow(/deviceLabel/);
  });

  it('hardware, simulator and phone cannot be automated', () => {
    for (const environment of ['g2_hardware', 'official_simulator', 'phone_baseline']) {
      expect(errs({ ...validHarness(), environment })).toMatch(/cannot be collectedBy automated/);
    }
  });

  it('live routes or live speech cannot come from an automated run', () => {
    expect(errs({ ...validHarness(), routes: 'live' })).toMatch(/routes live cannot come from an automated run/);
    expect(errs({ ...validHarness(), inputMethod: 'live_speech' })).toMatch(/live_speech cannot come from an automated run/);
    expect(errs({ ...validHarness(), inputMethod: 'manual_stopwatch' })).toMatch(/manual_stopwatch/);
  });

  it('sampleSize must match the trials', () => {
    expect(errs({ ...validHarness(), sampleSize: 2 })).toMatch(/sampleSize 2 does not match the 1 recorded trials/);
    expect(errs(humanRun('phone', { sampleSize: 3 }) as Record<string, unknown>)).toMatch(/does not match/);
  });

  it('a harness run cannot carry a device label that claims glasses, hardware, simulator or phone', () => {
    for (const deviceLabel of ['Even G2 glasses', 'hardware rig', 'official simulator', 'my phone']) {
      expect(errs({ ...validHarness(), deviceLabel })).toMatch(/device label/);
    }
  });

  it('a trial must be consistent: a non-card outcome carries no card interval', () => {
    expect(errs({ ...validHarness(), trials: [trial({ outcome: 'speech_failed', inputToCardMs: 3 })] })).toMatch(/without a card/);
    expect(errs({ ...validHarness(), trials: [trial({ outcome: 'card' })] })).toMatch(/needs a card interval/);
    expect(errs({ ...validHarness(), trials: [trial({ inputToCardMs: -1 })] })).toMatch(/inputToCardMs/);
  });

  it('a harness table always carries the caveat, and the heading shows every label', () => {
    const run = harnessRun([trial({ inputToCardMs: 3 })], {
      scenario: 'fixture_no',
      injectedMockDelay: { explainMs: 7, sttMs: 0 },
      environment: 'browser_harness',
    });
    const md = renderRunMarkdown(run);
    expect(md).toContain(HARNESS_CAVEAT);
    expect(HARNESS_CAVEAT).toBe('Harness pipeline overhead with mock routes. Not device, simulator, provider or speech latency.');
    const heading = md.split('\n')[0]!;
    for (const part of [
      'scenario: fixture_no',
      'environment: browser_harness',
      'routes: mock',
      'device: Test process (in-process pipeline)',
      'input: fixture',
      'collected by: automated',
      'at: 2026-01-01T00:00:00.000Z',
      'trials=1',
      'injected mock delay: explain 7 ms, speech 0 ms',
    ]) {
      expect(heading).toContain(part);
    }
    for (const env of ['node_harness', 'browser_harness'] as const) {
      expect(renderRunMarkdown(harnessRun([], { environment: env }))).toContain(HARNESS_CAVEAT);
    }
  });

  it('an invalid run cannot be rendered or aggregated', () => {
    const bad = { ...validHarness(), environment: 'g2_hardware' } as unknown as BenchRun;
    expect(() => renderRunMarkdown(bad)).toThrow(/invalid bench run/);
    expect(() => aggregateRun(bad)).toThrow(/invalid bench run/);
  });

  it('the output never words a harness number as hardware, simulator, provider or speech latency', () => {
    const md = renderRunMarkdown(harnessRun([trial({ inputToCardMs: 3 })]));
    const withoutCaveat = md.replace(HARNESS_CAVEAT, '');
    expect(withoutCaveat).not.toMatch(/hardware|simulator|g2|glasses|faster|slower/i);
  });
});

// ================================================================ h. aggregation
describe('h. aggregation', () => {
  it('median, nearest-rank p95, min, max on hand-computed values', () => {
    expect(summarize([40, 10, 30, 20])).toEqual({ n: 4, median: 25, p95: 40, min: 10, max: 40 });
    expect(summarize([5, 1, 3])).toEqual({ n: 3, median: 3, p95: 5, min: 1, max: 5 });
    const twenty = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(nearestRank(twenty, 0.95)).toBe(19); // ceil(0.95 * 20) = 19
    expect(summarize(twenty)).toEqual({ n: 20, median: 10.5, p95: 19, min: 1, max: 20 });
    expect(nearestRank([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95)).toBe(10); // ceil(9.5) = 10
  });

  it('n = 1 and an empty metric', () => {
    expect(summarize([7])).toEqual({ n: 1, median: 7, p95: 7, min: 7, max: 7 });
    expect(summarize([])).toEqual({ n: 0, median: null, p95: null, min: null, max: null });
  });

  it('rates and metrics of a run, with hand-computed expectations', () => {
    const ts = [
      trial({ inputToCardMs: 10, decision: 'NO', providerRouteUsed: true, explanationState: 'settled', explanationSource: 'provider', cardToExplanationMs: 100 }),
      trial({ inputToCardMs: 20, decision: 'NO', providerRouteUsed: true, explanationState: 'settled', explanationSource: 'verified_facts_fallback', fallbackReason: 'timeout', cardToExplanationMs: 300 }),
      trial({ inputToCardMs: 30, decision: 'CLARIFY' }),
      trial({ inputToCardMs: 40, decision: 'CLARIFY' }),
      trial({ outcome: 'speech_failed', decision: null, inputSource: 'speech' }),
    ];
    const a = aggregateRun(harnessRun(ts, { coldStartMenuToReadyMs: [4, 6] }));
    expect(a.sampleSize).toBe(5);
    expect(a.metrics.menuToReadyMs).toEqual({ n: 2, median: 5, p95: 6, min: 4, max: 6 });
    expect(a.metrics.inputToCardMs).toEqual({ n: 4, median: 25, p95: 40, min: 10, max: 40 });
    expect(a.metrics.clarificationToCardMs).toEqual({ n: 2, median: 35, p95: 40, min: 30, max: 40 });
    expect(a.metrics.cardToExplanationMs).toEqual({ n: 2, median: 200, p95: 300, min: 100, max: 300 });
    expect(a.metrics.speechEndToCardMs.n).toBe(0);
    expect(a.errorRate).toBe(1 / 5);
    expect(a.clarificationRate).toBe(2 / 5);
    expect(a.providerRouteTrials).toBe(2);
    expect(a.fallbackRate).toBe(0.5);
    const md = renderRunMarkdown(harnessRun(ts, { coldStartMenuToReadyMs: [4, 6] }));
    expect(md).toContain('| inputToCardMs | 4 | 25.00 | 40.00 | 10.00 | 40.00 |');
    expect(md).toContain('Error rate (no card): 1/5 (20.0%)');
    expect(md).toContain('Fallback rate (provider-route trials): 1/2 (50.0%)');
    expect(md).toContain('nearest-rank');
  });

  it('an empty run has null rates and renders', () => {
    const a = aggregateRun(harnessRun([]));
    expect(a.errorRate).toBeNull();
    expect(a.clarificationRate).toBeNull();
    expect(a.fallbackRate).toBeNull();
    expect(renderRunMarkdown(harnessRun([]))).toContain('n/a (no trials)');
  });
});

// ================================================================ i. paired comparison
describe('i. paired comparison', () => {
  const refused = (a: unknown, b: unknown): string => {
    try {
      comparePaired(a, b);
    } catch (e) {
      expect(e).toBeInstanceOf(PairedComparisonRefused);
      return (e as Error).message;
    }
    throw new Error('expected a refusal');
  };

  it('accepts two valid human runs with equal task lists and alternating order', () => {
    const c = comparePaired(humanRun('phone'), humanRun('g2'));
    expect(c.rows.map((r) => r.taskId)).toEqual(TASKS);
    // task_a reps 1..10: 1010..1100 for phone => median (1050+1060)/2 = 1055; g2 => 2055
    expect(c.rows[0]!.phone).toMatchObject({ trials: 10, timedN: 10, medianMs: 1055, errorRate: 0, belowMinimum: false });
    expect(c.rows[0]!.glasses).toMatchObject({ trials: 10, timedN: 10, medianMs: 2055, errorRate: 0 });
    expect(c.rows[1]!.phone.medianMs).toBe(1060);
    const md = renderPairedMarkdown(c);
    expect(md).toContain('| task_a | 10 | 1055.00 | 0.0% of 10 | 10 | 2055.00 | 0.0% of 10 |');
    expect(md).toContain('makes no claim that either device is faster');
    expect(md).not.toMatch(/faster than|slower than|beats|wins/i);
  });

  it('reports error rate and flags fewer than 10 trials', () => {
    const phone = humanRun('phone', { manualTrials: manualTrials('phone', 4, (_t, r) => (r === 2 ? null : 900)), sampleSize: 8 });
    const g2 = humanRun('g2', { manualTrials: manualTrials('g2', 4, () => 1500), sampleSize: 8 });
    const c = comparePaired(phone, g2);
    expect(c.rows[0]!.phone).toMatchObject({ trials: 4, timedN: 3, errorRate: 0.25, medianMs: 900, belowMinimum: true });
    expect(renderPairedMarkdown(c)).toContain('too few for any claim');
  });

  it('refuses automated runs, harness environments and wrong environments', () => {
    expect(refused(validHarness(), humanRun('g2'))).toMatch(/invalid|phone_baseline/);
    expect(refused(humanRun('phone', { collectedBy: 'automated' }), humanRun('g2'))).toMatch(/cannot be collectedBy automated/);
    expect(refused(humanRun('phone', { environment: 'node_harness' }), humanRun('g2'))).toMatch(/invalid/);
    expect(refused(humanRun('phone', { environment: 'browser_harness' }), humanRun('g2'))).toMatch(/invalid/);
    expect(refused(humanRun('phone'), humanRun('g2', { environment: 'official_simulator' }))).toMatch(/g2_hardware/);
    expect(refused(humanRun('g2'), humanRun('phone'))).toMatch(/phone_baseline/);
    expect(refused(humanRun('phone'), humanRun('phone'))).toMatch(/g2_hardware/);
  });

  it('refuses unequal task lists, unequal counts and order that does not alternate', () => {
    expect(refused(humanRun('phone'), humanRun('g2', { taskList: ['task_a'], manualTrials: manualTrials('g2', 10, () => 1).filter((t) => t.taskId === 'task_a'), sampleSize: 10 }))).toMatch(/same task list/);
    expect(refused(humanRun('phone'), humanRun('g2', { taskList: ['task_b', 'task_a'] }))).toMatch(/same task list/);
    const short = manualTrials('g2', 10, () => 1).slice(1);
    expect(refused(humanRun('phone'), humanRun('g2', { manualTrials: short, sampleSize: short.length }))).toMatch(/unequal or empty trial counts/);
    const same = manualTrials('g2', 10, () => 1).map((t) => ({ ...t, orderInPair: manualTrials('phone', 10, () => 1).find((p) => p.taskId === t.taskId && p.repetition === t.repetition)!.orderInPair }));
    expect(refused(humanRun('phone'), humanRun('g2', { manualTrials: same }))).toMatch(/same position/);
    const flat = (d: 'phone' | 'g2') => manualTrials(d, 10, () => 1).map((t) => ({ ...t, orderInPair: (d === 'phone' ? 1 : 2) as 1 | 2 }));
    expect(refused(humanRun('phone', { manualTrials: flat('phone') }), humanRun('g2', { manualTrials: flat('g2') }))).toMatch(/alternate/);
  });
});

// ================================================================ j. bench script
describe('j. the bench script run function', () => {
  it('produces valid labelled runs with the requested sample size per scenario, loopback only', async () => {
    const result = await runHarnessBench({ trials: 4, mockExplainMs: 5, failureShare: 0.5 });
    expect(blocked).toEqual([]);
    expect(result.blockedRequests).toEqual([]);
    expect(result.loopbackRequests).toBeGreaterThan(0);
    expect(result.runs.map((r) => r.scenario)).toEqual([
      'fixture_yes_fresh_start',
      'fixture_no',
      'fixture_clarify',
      'mock_speech_no',
      'provider_route_no_claude',
      'provider_route_no_openai',
      'provider_route_no_openrouter',
      'provider_route_no_claude_scripted_failures_50pct',
    ]);
    for (const run of result.runs) {
      expect(validateBenchRun(run)).toEqual([]);
      expect(run).toMatchObject({ environment: 'node_harness', collectedBy: 'automated', sampleSize: 4 });
      const callsNoRoute = ['fixture_yes_fresh_start', 'fixture_no', 'fixture_clarify'].includes(run.scenario!);
      if (callsNoRoute) {
        expect(run.routes).toBe('keyless');
        expect(run.injectedMockDelay).toBeUndefined();
        expect('injectedMockDelay' in run).toBe(false);
      } else {
        expect(run.routes).toBe('mock');
        expect(run.injectedMockDelay).toEqual({ explainMs: 5, sttMs: 0 });
      }
      expect(run.trials).toHaveLength(4);
      expect(run.deviceLabel.length).toBeGreaterThan(0);
    }
    expect(result.runs[0]!.coldStartMenuToReadyMs).toHaveLength(4);
    const byName = (n: string) => result.runs.find((r) => r.scenario === n)!;
    expect(byName('mock_speech_no').inputMethod).toBe('mock_speech');
    expect(byName('mock_speech_no').trials.every((t) => t.inputSource === 'speech' && t.outcome === 'card' && t.speechEndToCardMs !== null)).toBe(true);
    expect(byName('fixture_clarify').trials.every((t) => t.decision === 'CLARIFY' && t.cardToExplanationMs === null)).toBe(true);
    expect(byName('fixture_no').trials.every((t) => !t.providerRouteUsed)).toBe(true);
    for (const p of ['claude', 'openai', 'openrouter']) {
      const r = byName(`provider_route_no_${p}`);
      expect(r.trials.every((t) => t.providerRouteUsed && t.explanationSource === 'provider' && (t.cardToExplanationMs ?? 0) >= 4)).toBe(true);
    }
    const failing = aggregateRun(byName('provider_route_no_claude_scripted_failures_50pct'));
    expect(failing.fallbackRate).toBe(0.5);
    expect(result.markdown).toContain(HARNESS_CAVEAT);
    expect(result.markdown).toContain(HARNESS_KEYLESS_CAVEAT);
    expect((result.markdown.match(/^### Run \|/gm) ?? []).length).toBe(8);
    expect(result.markdown).toContain('injected mock delay: explain 5 ms, speech 0 ms');
  });
});

// ================================================================ k. browser script builder
describe('k. the browser script builds runs the same validator accepts', () => {
  it('buildBrowserRun output is a valid browser_harness run and renders with the caveat', async () => {
    const path = new URL('./browser/m7-latency.mjs', import.meta.url).href;
    const mod = (await import(/* @vite-ignore */ path)) as { buildBrowserRun: (o: Record<string, unknown>) => unknown };
    const run = mod.buildBrowserRun({
      scenario: 'fixture_no',
      routes: 'keyless',
      inputMethod: 'fixture',
      deviceLabel: 'Headless Chromium 1.0 browser harness (linux)',
      collectedAtIso: '2026-01-01T00:00:00.000Z',
      trials: [trial({ inputToCardMs: 2 }), trial({ inputToCardMs: 4 })],
      cold: [3],
    });
    expect(validateBenchRun(run)).toEqual([]);
    expect(renderRunMarkdown(run as BenchRun)).toContain(HARNESS_KEYLESS_CAVEAT);
    expect((run as BenchRun).environment).toBe('browser_harness');
  });
});

const CLAUDE_URL = 'https://api.anthropic.com/v1/messages';

// ================================================================ l. review fixes (B1, B2, S1-S8)
describe('l. B1: only comparePaired output renders as a paired report', () => {
  const handBuilt = (over: Record<string, unknown> = {}): PairedComparison =>
    ({
      measure: 'cold_start_to_verdict',
      phoneLabel: '',
      glassesLabel: '',
      rows: [
        {
          taskId: 't',
          measure: 'cold_start_to_verdict',
          phone: { trials: 0, timedN: 0, medianMs: 5, errorRate: null, clarificationRate: null, belowMinimum: false },
          glasses: { trials: 0, timedN: 0, medianMs: 3, errorRate: null, clarificationRate: null, belowMinimum: false },
        },
      ],
      ...over,
    }) as unknown as PairedComparison;

  it('refuses a hand-built comparison: empty labels, fake medians, numbers copied from a harness run', () => {
    expect(() => renderPairedMarkdown(handBuilt())).toThrow(PairedComparisonRefused);
    const harnessMedian = aggregateRun(harnessRun([trial({ inputToCardMs: 3 })])).metrics.inputToCardMs.median;
    expect(harnessMedian).toBe(3);
    expect(() => renderPairedMarkdown(handBuilt({ phoneLabel: 'p', glassesLabel: 'g' }))).toThrow(PairedComparisonRefused);
    // a structural copy of a genuine result is no longer the genuine result
    const real = comparePaired(humanRun('phone'), humanRun('g2'));
    expect(() => renderPairedMarkdown(JSON.parse(JSON.stringify(real)) as PairedComparison)).toThrow(PairedComparisonRefused);
    expect(() => renderPairedMarkdown({ ...real })).toThrow(PairedComparisonRefused);
    expect(() => renderPairedMarkdown(null as never)).toThrow(PairedComparisonRefused);
    expect(() => renderPairedMarkdown(undefined as never)).toThrow(PairedComparisonRefused);
  });

  it('a comparePaired result is deep-frozen and still renders', () => {
    const c = comparePaired(humanRun('phone'), humanRun('g2'));
    expect(Object.isFrozen(c)).toBe(true);
    expect(Object.isFrozen(c.rows)).toBe(true);
    expect(Object.isFrozen(c.rows[0])).toBe(true);
    expect(Object.isFrozen(c.rows[0]!.phone)).toBe(true);
    expect(Object.isFrozen(c.rows[0]!.glasses)).toBe(true);
    const before = renderPairedMarkdown(c);
    expect(() => {
      (c.rows[0]!.phone as { medianMs: number | null }).medianMs = 1;
    }).toThrow(TypeError);
    expect(() => {
      (c as { phoneLabel: string }).phoneLabel = '';
    }).toThrow(TypeError);
    expect(() => (c.rows as PairedRow[]).push(c.rows[0]!)).toThrow(TypeError);
    expect(renderPairedMarkdown(c)).toBe(before);
    expect(before).toContain('Tester phone model X');
  });

  it('refuses duplicate task ids and duplicate repetitions', () => {
    const dupTasks = (d: 'phone' | 'g2') => humanRun(d, { taskList: ['task_a', 'task_a', 'task_b'] });
    expect(() => comparePaired(dupTasks('phone'), dupTasks('g2'))).toThrow(/duplicate task id/);
    const dupReps = (d: 'phone' | 'g2') => {
      const mt = manualTrials(d, 10, () => 100);
      mt.push({ ...mt[0]! });
      return humanRun(d, { manualTrials: mt, sampleSize: mt.length });
    };
    expect(() => comparePaired(dupReps('phone'), dupReps('g2'))).toThrow(/duplicate repetition/);
  });
});

describe('l. B2: no way to print a heading for an unvalidated run', () => {
  it('runHeading is not exported from report.ts or bench/index.ts', () => {
    expect(reportModule).not.toHaveProperty('runHeading');
    expect(benchApi).not.toHaveProperty('runHeading');
    expect(Object.keys(benchApi).filter((k) => /heading/i.test(k))).toEqual([]);
  });

  it('the only text paths refuse unlabelled and automated-hardware runs', () => {
    for (const bad of [{}, { ...validHarness(), environment: 'g2_hardware', routes: 'live' }, { ...validHarness(), deviceLabel: '' }]) {
      expect(() => renderRunMarkdown(bad as never)).toThrow(/invalid bench run/);
      expect(() => renderReport([bad as never])).toThrow(/invalid bench run/);
      expect(() => renderParsedRuns({ runs: [bad] })).toThrow(/invalid bench run/);
    }
  });
});

describe('l. S1 notes', () => {
  const errs = (o: Record<string, unknown>): string => validateBenchRun(o).join(' | ');
  it('accepts a short plain note and renders it under the table as plain text', () => {
    const run = harnessRun([trial({ inputToCardMs: 3 })], { notes: 'second attempt, room was noisy' });
    const md = renderRunMarkdown(run);
    expect(md).toContain('Collector notes (plain text, unverified): second attempt, room was noisy');
    expect(md.indexOf('Collector notes')).toBeGreaterThan(md.indexOf('| Metric |'));
  });
  it('rejects non-strings, long notes, control characters, pipes and backticks', () => {
    expect(errs({ ...validHarness(), notes: 5 })).toMatch(/notes/);
    expect(errs({ ...validHarness(), notes: 'x'.repeat(501) })).toMatch(/notes/);
    expect(errs({ ...validHarness(), notes: 'a\nb' })).toMatch(/notes/);
    expect(errs({ ...validHarness(), notes: 'a | b' })).toMatch(/notes/);
    expect(errs({ ...validHarness(), notes: 'a `b`' })).toMatch(/notes/);
    expect(errs({ ...validHarness(), notes: 'x'.repeat(500) })).toBe('');
  });
});

describe('l. S2 measure', () => {
  const errs = (o: Record<string, unknown>): string => validateBenchRun(o).join(' | ');
  const refused = (a: unknown, b: unknown): string => {
    try {
      comparePaired(a, b);
    } catch (e) {
      expect(e).toBeInstanceOf(PairedComparisonRefused);
      return (e as Error).message;
    }
    throw new Error('expected a refusal');
  };
  it('a manual_stopwatch run must say which measure it is; other runs must not', () => {
    expect(errs(humanRun('phone', { measure: undefined }))).toMatch(/measure must be/);
    expect(errs(humanRun('phone', { measure: 'warm' }))).toMatch(/measure must be/);
    expect(errs(humanRun('phone', { measure: 'input_end_to_verdict' }))).toBe('');
    expect(errs({ ...validHarness(), measure: 'cold_start_to_verdict' })).toMatch(/manual_stopwatch runs only/);
  });
  it('comparePaired refuses runs of different measures and carries the measure into every row and the heading', () => {
    expect(refused(humanRun('phone'), humanRun('g2', { measure: 'input_end_to_verdict' }))).toMatch(/measure different things/);
    const c = comparePaired(humanRun('phone', { measure: 'input_end_to_verdict' }), humanRun('g2', { measure: 'input_end_to_verdict' }));
    expect(c.measure).toBe('input_end_to_verdict');
    expect(c.rows.every((r) => r.measure === 'input_end_to_verdict')).toBe(true);
    expect(renderPairedMarkdown(c).split('\n')[0]).toContain('measure: input_end_to_verdict');
  });
});

describe('l. S3 task ids', () => {
  const errs = (o: Record<string, unknown>): string => validateBenchRun(o).join(' | ');
  it('taskList entries and manual task ids follow the same plain-line rules', () => {
    for (const bad of ['a|b', 'a`b', 'a\nb', 'x'.repeat(81), '  ']) {
      expect(errs(humanRun('phone', { taskList: [bad] }))).toMatch(/taskList/);
    }
    const mt = manualTrials('phone', 1, () => 5).map((t) => ({ ...t, taskId: 'a|b' }));
    expect(errs(humanRun('phone', { manualTrials: mt, sampleSize: mt.length }))).toMatch(/taskId/);
    expect(errs(humanRun('phone', { taskList: ['x'.repeat(80)], manualTrials: [], sampleSize: 0 }))).toBe('');
  });
});

describe('l. S4 keyless label', () => {
  it('a scenario that calls no route is routes keyless with no injected delay; the validator enforces it', async () => {
    const result = await runHarnessBench({ trials: 2, mockExplainMs: 3, mockSttMs: 2 });
    for (const name of ['fixture_yes_fresh_start', 'fixture_no', 'fixture_clarify']) {
      const r = result.runs.find((x) => x.scenario === name)!;
      expect(r.routes).toBe('keyless');
      expect('injectedMockDelay' in r).toBe(false);
    }
    const speech = result.runs.find((x) => x.scenario === 'mock_speech_no')!;
    expect(speech).toMatchObject({ routes: 'mock', injectedMockDelay: { explainMs: 3, sttMs: 2 } });
    expect(validateBenchRun({ ...validHarness(), routes: 'keyless', injectedMockDelay: { explainMs: 0, sttMs: 0 } }).join()).toMatch(/routes are mock/);
  });
  it('the browser script labels fixture runs keyless in mock mode too (static check of the label)', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync(new URL('./browser/m7-latency.mjs', import.meta.url), 'utf8');
    expect(src).toContain("const fixtureRoutes = 'keyless';");
    expect(src).not.toMatch(/mode === 'mock' \? 'mock'/);
    expect(src).not.toContain('injectedMockDelay');
  });
});

describe('l. S5 caveats', () => {
  it('keyless runs carry only the keyless caveat, mock runs only the mock caveat, human runs only the human one', () => {
    expect(HARNESS_CAVEAT).toBe('Harness pipeline overhead with mock routes. Not device, simulator, provider or speech latency.');
    expect(HARNESS_KEYLESS_CAVEAT).toBe('Harness pipeline overhead with no provider or speech route. Not device, simulator, provider or speech latency.');
    const keyless = renderRunMarkdown(harnessRun([trial({ inputToCardMs: 3 })], { routes: 'keyless' }));
    const mock = renderRunMarkdown(harnessRun([trial({ inputToCardMs: 3 })], { routes: 'mock' }));
    const human = renderRunMarkdown(humanRun('phone') as unknown as BenchRun);
    expect(keyless).toContain(HARNESS_KEYLESS_CAVEAT);
    expect(keyless).not.toContain(HARNESS_CAVEAT);
    expect(mock).toContain(HARNESS_CAVEAT);
    expect(mock).not.toContain(HARNESS_KEYLESS_CAVEAT);
    expect(human).toContain(HUMAN_CAVEAT);
    expect(human).not.toContain('Harness pipeline overhead');
    for (const env of ['node_harness', 'browser_harness'] as const) {
      expect(renderRunMarkdown(harnessRun([], { environment: env, routes: 'keyless' }))).toContain(HARNESS_KEYLESS_CAVEAT);
    }
  });
  it('a harness environment cannot be human-collected (so no harness table can dodge its caveat)', () => {
    expect(validateBenchRun(humanRun('phone', { environment: 'node_harness' })).join()).toMatch(/cannot be collectedBy human/);
  });
});

describe('l. S6 n per metric', () => {
  it('shows the timed sample count behind each p95, and the totals in the rate lines', () => {
    const run = harnessRun([
      trial({ inputToCardMs: 10 }),
      trial({ inputToCardMs: 20 }),
      trial({ outcome: 'superseded', decision: null }),
      trial({ outcome: 'speech_failed', decision: null, inputSource: 'speech' }),
    ]);
    const md = renderRunMarkdown(run);
    expect(md).toContain('| Metric | timed n |');
    expect(md).toContain('| inputToCardMs | 2 | 15.00 | 20.00 | 10.00 | 20.00 |');
    expect(md).toContain('Trials in this run: 4');
    expect(md).toContain('Error rate (no card): 2/4 (50.0%)');
    expect(md.split('\n')[0]).not.toMatch(/\bn=/);
  });
  it('manual runs: timed n beside the median, totals in the rate lines, and a method note without cards or fallbacks', () => {
    const mt = manualTrials('phone', 4, (_t, r) => (r === 2 ? null : 900));
    const run = humanRun('phone', { manualTrials: mt, sampleSize: mt.length }) as unknown as BenchRun;
    const md = renderRunMarkdown(run);
    expect(md).toContain('| task_a | 3 | 900.00 | 900.00 | 900.00 | 900.00 |');
    expect(md).toContain('- task_a: trials 4; error rate 1/4 (25.0%)');
    expect(md).toContain(MANUAL_METHOD_NOTE);
    expect(md).not.toContain(METHOD_NOTE);
    expect(MANUAL_METHOD_NOTE).not.toMatch(/card|fallback/i);
    expect(renderRunMarkdown(harnessRun([]))).toContain(METHOD_NOTE);
  });
  it('paired report: timed n next to the median, trial total next to the error rate', () => {
    const phone = humanRun('phone', { manualTrials: manualTrials('phone', 4, (_t, r) => (r === 2 ? null : 900)), sampleSize: 8 });
    const md = renderPairedMarkdown(comparePaired(phone, humanRun('g2', { manualTrials: manualTrials('g2', 4, () => 1500), sampleSize: 8 })));
    expect(md).toContain('| task_a | 3 | 900.00 | 25.0% of 4 | 4 | 1500.00 | 0.0% of 4 |');
  });
});

describe('l. S7 --render', () => {
  const harness = (): BenchRun => harnessRun([trial({ inputToCardMs: 3 })], { routes: 'keyless' });
  it('a file with zero runs is an error', () => {
    expect(() => renderParsedRuns({ runs: [] })).toThrow(/zero runs/);
    expect(() => renderReport([])).toThrow(/zero runs/);
  });
  it('a human run is titled human-collected with the human caveat, never as a harness run', () => {
    const md = renderParsedRuns({ runs: [humanRun('phone')] });
    expect(md).toContain('## PocketCap human-collected runs');
    expect(md).toContain(HUMAN_CAVEAT);
    expect(md).not.toContain('harness bench');
    expect(md).not.toContain('Harness pipeline overhead');
  });
  it('a mixed file prints each group under its own title and caveat', () => {
    const md = renderParsedRuns({ runs: [humanRun('phone'), harness()] });
    const h = md.indexOf('## PocketCap M7 harness bench');
    const u = md.indexOf('## PocketCap human-collected runs');
    expect(h).toBeGreaterThanOrEqual(0);
    expect(u).toBeGreaterThan(h);
    expect(md.slice(h, u)).toContain(HARNESS_KEYLESS_CAVEAT);
    expect(md.slice(h, u)).not.toContain(HUMAN_CAVEAT);
    expect(md.slice(u)).toContain(HUMAN_CAVEAT);
    expect(md.slice(u)).not.toContain('Harness pipeline overhead');
  });
  it('a harness-only file keeps the harness title; a single bare run object also works', () => {
    expect(renderParsedRuns(harness())).toContain('## PocketCap M7 harness bench');
  });
});

describe('l. S8 strictness', () => {
  const errs = (o: Record<string, unknown>): string => validateBenchRun(o).join(' | ');
  it('collectedAtIso must be a full ISO-8601 UTC timestamp', () => {
    for (const bad of ['1', '2026', '2026-01-01', 'Jan 1 2026', '2026-01-01T00:00:00', '2026-01-01T00:00:00+02:00', '2026-13-01T00:00:00Z', '']) {
      expect(errs({ ...validHarness(), collectedAtIso: bad })).toMatch(/collectedAtIso/);
    }
    for (const ok of ['2026-01-01T00:00:00Z', '2026-01-01T00:00:00.123Z']) {
      expect(errs({ ...validHarness(), collectedAtIso: ok })).toBe('');
    }
  });
  it('unknown keys inside injectedMockDelay are rejected', () => {
    expect(errs({ ...validHarness(), injectedMockDelay: { explainMs: 1, sttMs: 1, extra: 2 } })).toMatch(/injectedMockDelay/);
    expect(errs({ ...validHarness(), injectedMockDelay: { explainMs: 1, sttMs: 1 } })).toBe('');
  });
  it('dispose clears the recorder\'s last-capture and last-card references', async () => {
    const rig = await makeRig();
    await capture(rig);
    await submitHeld(rig, phrase('no'), 'fixture', 0);
    const internals = rig.recorder as unknown as { lastCard: unknown; lastCapture: unknown };
    expect(internals.lastCard).not.toBeNull();
    expect(internals.lastCapture).not.toBeNull();
    rig.recorder.dispose();
    expect(internals.lastCard).toBeNull();
    expect(internals.lastCapture).toBeNull();
    await rig.controller.dispose();
  });
  it('the mock upstream delay helper removes its abort listener when the timer finishes', async () => {
    const upstream = createMockUpstream({ delayMs: { explain: 5 } });
    const ac = new AbortController();
    let added = 0;
    let removed = 0;
    const add = ac.signal.addEventListener.bind(ac.signal);
    const remove = ac.signal.removeEventListener.bind(ac.signal);
    ac.signal.addEventListener = ((t: string, l: EventListenerOrEventListenerObject, o?: unknown) => {
      if (t === 'abort') added += 1;
      add(t, l, o as AddEventListenerOptions);
    }) as typeof ac.signal.addEventListener;
    ac.signal.removeEventListener = ((t: string, l: EventListenerOrEventListenerObject, o?: unknown) => {
      if (t === 'abort') removed += 1;
      remove(t, l, o as EventListenerOptions);
    }) as typeof ac.signal.removeEventListener;
    const body = JSON.stringify({ messages: [{ role: 'user', content: 'verdict: NO\npurchase: 1.00 EUR' }] });
    const res = await upstream.fetch(CLAUDE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': `${MOCK_KEY_PREFIX}test`, 'anthropic-version': '2023-06-01' },
      body,
      signal: ac.signal,
    });
    expect(res.status).toBe(200);
    expect(added).toBeGreaterThanOrEqual(1);
    expect(removed).toBeGreaterThanOrEqual(1);
  });
});
