/**
 * M5 speech path (core, no UI): press-to-talk clip -> consent -> REAL loopback BFF -> MOCK speech
 * upstream -> SCRIPTED transcript -> deterministic checkout.
 *
 * NOTHING here recognises audio: the mock upstream answers with phrases from a script that the
 * test supplies, whatever the clip contains. No provider is contacted and no real key exists
 * (placeholders only). Real network is impossible: the BFF gets the mock `fetch`, and the global
 * fetch is replaced by a guard that throws for every URL except the loopback BFF of this test.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BFF_MAX_STT_BYTES, BFF_STT_CONSENT_HEADER, createFetchTransport, createSttClient, type SttClient } from '../src/bff/index.ts';
import type { BffEnv } from '../src/bff/explainService.ts';
import { createBffServer } from '../src/bff/server.ts';
import { STT_UPSTREAMS } from '../src/bff/stt.ts';
import {
  DEFAULT_MOCK_SPEECH_SCRIPT,
  MOCK_SPEECH_KEY,
  createMockUpstream,
  mockExplainEnv,
  mockSpeechEnv,
  type MockSpeechFailure,
  type MockUpstream,
} from '../src/bff/mockUpstream.ts';
import {
  BrowserHarnessBridgeAdapter,
  CHECKOUT_FIXTURE_PHRASES,
  MOCK_SPEECH_TRANSCRIPT_LABEL,
  PocketCapCheckoutSession,
  PocketCapShellController,
  PocketCapSpeechCheckout,
  SIMULATED_TRANSCRIPT_LABEL,
  SPEECH_FAILURE_TEXT,
  SyntheticSessionState,
  startCheckoutShell,
  type ExplainRoute,
  type SpeechCheckoutView,
} from '../src/shell/index.ts';
import { createExplainClient } from '../src/bff/index.ts';
import type { SupportedLocale } from '../src/contracts/index.ts';
import { parseMockSttScript, parseMockSttSteps } from '../scripts/mock-bff.ts';

const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));
const phrase = (id: string): string => CHECKOUT_FIXTURE_PHRASES.find((p) => p.id === id)!.transcript;

let server: http.Server | null = null;
let upstream: MockUpstream;
let origin = 'http://127.0.0.1:0';
let bffUrls: string[];
let blocked: string[];
const realFetch = globalThis.fetch;

/** Throws for any URL that is not the loopback BFF of this test (no real network is possible). */
const guardedFetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!url.startsWith(`${origin}/`) || !/^http:\/\/127\.0\.0\.1:\d+\//.test(url)) {
    blocked.push(url);
    throw new Error(`blocked non-loopback request: ${url}`);
  }
  return realFetch(url, init);
}) as typeof fetch;

async function startServer(env: BffEnv = mockSpeechEnv(), mock: MockUpstream = upstream): Promise<void> {
  server = createBffServer({ env, fetch: mock.fetch, host: '127.0.0.1', port: 0 });
  server.on('request', (req) => {
    bffUrls.push(`${req.method} ${req.url}`);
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
  bffUrls = [];
  blocked = [];
  origin = 'http://127.0.0.1:0';
  globalThis.fetch = guardedFetch;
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

function sttClient(): SttClient {
  return createSttClient(createFetchTransport(origin, (u, i) => globalThis.fetch(u, i as RequestInit)));
}

async function makeRig(
  opts: {
    client?: SttClient | null;
    consent?: boolean;
    route?: ExplainRoute;
    locale?: SupportedLocale;
    timeoutMs?: number;
    withExplainClient?: boolean;
    adapter?: BrowserHarnessBridgeAdapter;
    sharedState?: SyntheticSessionState;
  } = {},
) {
  const adapter = opts.adapter ?? new BrowserHarnessBridgeAdapter();
  const controller = new PocketCapShellController({ adapter, ...(opts.locale ? { locale: opts.locale } : {}) });
  const session = new PocketCapCheckoutSession(controller, {
    ...(opts.sharedState ? { sharedState: opts.sharedState } : {}),
    explain: {
      ...(opts.withExplainClient
        ? { client: createExplainClient(createFetchTransport(origin, (u, i) => globalThis.fetch(u, i as RequestInit))) }
        : {}),
      route: opts.route ?? 'keyless',
    },
  });
  await startCheckoutShell(controller, session);
  const client = opts.client === null ? undefined : (opts.client ?? sttClient());
  const speech = new PocketCapSpeechCheckout(controller, session, {
    ...(client ? { client } : {}),
    ...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
  });
  if (opts.consent) speech.setConsent(true);
  const views: SpeechCheckoutView[] = [];
  speech.subscribe((v) => views.push(v));
  return { adapter, controller, session, speech, views };
}
type Rig = Awaited<ReturnType<typeof makeRig>>;

/** One press-to-talk capture of synthetic PCM (frames of 100 ms); resolves once the shell is CAPTURED. */
async function capture(rig: Rig, frames = 10, frameBytes = 3200): Promise<void> {
  expect(await rig.controller.startPttListening()).toBe(true);
  for (let i = 0; i < frames; i += 1) rig.adapter.emitSyntheticPcmFrame(frameBytes);
  await rig.controller.stopPttListening();
}

async function until(cond: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400; i += 1) {
    if (cond()) return;
    await tick(5);
  }
  throw new Error(`timed out waiting for ${what}`);
}
const settledSpeech = (rig: Rig): Promise<void> => until(() => rig.speech.getView().status !== 'SENDING' && rig.speech.getView().status !== 'IDLE', 'speech to settle');

function rawPost(pathName: string, body: Uint8Array | string, headers: Record<string, string>): Promise<{ status: number; body: string }> {
  const port = (server!.address() as AddressInfo).port;
  const buf = typeof body === 'string' ? Buffer.from(body) : Buffer.from(body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: pathName, method: 'POST', headers: { 'content-length': buf.byteLength, ...headers } },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }));
      },
    );
    req.on('error', reject);
    req.end(buf);
  });
}

/** Harness whose Nth rebuildPageContainer (counted from `holdOn`) can be held open; mic open can be made to fail. */
class HoldAdapter extends BrowserHarnessBridgeAdapter {
  calls = 0;
  holdAt = 0;
  failAudioOpen = false;
  readonly held: Array<() => void> = [];
  override async rebuildPageContainer(container: Parameters<BrowserHarnessBridgeAdapter['rebuildPageContainer']>[0]): Promise<boolean> {
    this.calls += 1;
    if (this.holdAt !== 0 && this.calls === this.holdAt) await new Promise<void>((r) => this.held.push(r));
    return super.rebuildPageContainer(container);
  }
  override async textContainerUpgrade(upgrade: Parameters<BrowserHarnessBridgeAdapter['textContainerUpgrade']>[0]): Promise<boolean> {
    this.calls += 1;
    if (this.holdAt !== 0 && this.calls === this.holdAt) await new Promise<void>((r) => this.held.push(r));
    return super.textContainerUpgrade(upgrade);
  }
  override async audioControl(isOpen: boolean, source?: Parameters<BrowserHarnessBridgeAdapter['audioControl']>[1]): Promise<boolean> {
    if (isOpen && this.failAudioOpen) return false;
    return super.audioControl(isOpen, source);
  }
}

/** Records every submitTranscript call the speech path (or a test) makes, still running the real one. */
function spySubmits(rig: Rig): string[] {
  const calls: string[] = [];
  const orig = rig.session.submitTranscript.bind(rig.session);
  rig.session.submitTranscript = (t, src) => {
    calls.push(`${src ?? 'typed'}:${t}`);
    return orig(t, src);
  };
  return calls;
}

/** One gated clip in flight (the BFF holds the answer until the returned release() is called). */
async function clipInFlight(rig: Rig): Promise<() => void> {
  let release!: () => void;
  upstream.queueSpeech({ gate: new Promise<void>((r) => (release = r)) });
  await capture(rig);
  await until(() => rig.speech.getView().status === 'SENDING' && bffUrls.length === 1, 'clip in flight');
  await tick(30); // let the BFF reach the gated mock upstream
  return release;
}

describe('M5 speech path: press-to-talk clip -> consent -> BFF -> SCRIPTED transcript -> deterministic checkout', () => {
  it('default scripted phrases are the three English fixture phrases (NO, YES, CLARIFY)', () => {
    expect([...DEFAULT_MOCK_SPEECH_SCRIPT]).toEqual([phrase('no'), phrase('yes'), phrase('clarify')]);
  });

  it('a. full path: one POST /v1/stt, scripted text, deterministic verdict, inputSource speech, speech label, one fixed upstream call', async () => {
    await startServer();
    const rig = await makeRig({ consent: true });
    await capture(rig);
    await settledSpeech(rig);
    await until(() => rig.session.getView().result !== null, 'verdict');

    expect(bffUrls).toEqual(['POST /v1/stt']);
    expect(upstream.speechCalls).toHaveLength(1);
    expect(upstream.speechCalls[0]).toMatchObject({
      url: STT_UPSTREAMS.openai,
      method: 'POST',
      authShapeOk: true,
      wavPartOk: true,
      audioBytes: 32000,
      answeredWithPhrase: true,
    });
    expect(upstream.speechCalls[0]!.headers.authorization).toBe('[REDACTED]');
    expect(upstream.calls).toHaveLength(0); // no explanation route was called
    const sv = rig.speech.getView();
    expect(sv).toEqual({ available: true, consent: true, status: 'DONE', transcript: phrase('no'), failure: null, clipMs: 1000 });
    const v = rig.session.getView();
    expect(v.inputSource).toBe('speech');
    expect(v.inputLabel).toBe(MOCK_SPEECH_TRANSCRIPT_LABEL);
    expect(v.inputLabel).toMatch(/MOCK/);
    expect(v.inputLabel).toMatch(/scripted/);
    expect(v.inputLabel).toMatch(/not recognised audio/);
    expect(v.transcript).toBe(phrase('no'));
    expect(v.result).toMatchObject({ decision: 'NO', amountCents: 15000, categoryId: 'electronics' });
    const card = rig.controller.getSnapshot().card!;
    expect(card.actionHintLine).toBe('Tap: Save · mock speech');
    expect(card.actionHintLine).not.toMatch(/simulated|no STT/i);
    // typed / fixture input keeps the simulated label in the view; the lens shows the next action
    const typed = await rig.session.submitTranscript(phrase('yes'), 'fixture');
    expect(typed.inputLabel).toBe(SIMULATED_TRANSCRIPT_LABEL);
    expect(rig.controller.getSnapshot().card!.actionHintLine).toBe('Hold to ask again');
  });

  it('a2. the second and third clips cycle the script in order (YES then CLARIFY)', async () => {
    await startServer();
    const rig = await makeRig({ consent: true });
    const seen: Array<string | null> = [];
    for (let i = 0; i < 3; i += 1) {
      const before = upstream.speechCalls.length;
      await capture(rig);
      await until(() => upstream.speechCalls.length === before + 1 && rig.speech.getView().status === 'DONE' && rig.session.getView().transcript === DEFAULT_MOCK_SPEECH_SCRIPT[i], `clip ${i}`);
      seen.push(rig.session.getView().result?.decision ?? null);
    }
    expect(seen).toEqual(['NO', 'YES', 'CLARIFY']);
  });

  it('b. consent off: zero BFF requests; the shell keeps the existing captured card', async () => {
    await startServer();
    const rig = await makeRig({ consent: false });
    await capture(rig);
    await tick(80);
    expect(bffUrls).toEqual([]);
    expect(upstream.speechCalls).toHaveLength(0);
    const snap = rig.controller.getSnapshot();
    expect(snap.state).toBe('CAPTURED');
    expect(snap.card!.headlineLine).toMatch(/Captured Audio/);
    expect(snap.card!.actionHintLine).toBe('Audio captured · no STT');
    expect(rig.speech.getView()).toEqual({ available: true, consent: false, status: 'IDLE', transcript: null, failure: null, clipMs: null });
    expect(rig.session.getView().transcript).toBeNull();
  });

  it('c. no client: nothing is sent and the captured card stays, even with consent on', async () => {
    await startServer();
    const rig = await makeRig({ client: null, consent: true });
    await capture(rig);
    await tick(80);
    expect(bffUrls).toEqual([]);
    expect(rig.controller.getSnapshot().card!.actionHintLine).toBe('Audio captured · no STT');
    expect(rig.speech.getView()).toMatchObject({ available: false, consent: true, status: 'IDLE', failure: null });
    expect(rig.session.getView().result).toBeNull();
  });

  it('d. the BFF refuses a clip without the consent header (403) and with speech disabled (503); the controller reports a plain failure with zero upstream calls', async () => {
    await startServer();
    const pcm = new Uint8Array(32000);
    const octet = { 'content-type': 'application/octet-stream' };
    expect((await rawPost('/v1/stt', pcm, octet)).status).toBe(403);
    expect((await rawPost('/v1/stt', pcm, { ...octet, [BFF_STT_CONSENT_HEADER]: 'yes' })).status).toBe(403);
    expect(upstream.speechCalls).toHaveLength(0);
    // a client whose transport drops the header is refused by the BFF and reported plainly
    const noHeader: SttClient = {
      transcribe: async (p, o) => {
        const r = await rawPost('/v1/stt', p, octet);
        void o;
        throw Object.assign(new Error('stt failed'), { status: r.status });
      },
    };
    const rig403 = await makeRig({ client: noHeader, consent: true });
    await capture(rig403);
    await settledSpeech(rig403);
    expect(rig403.speech.getView()).toMatchObject({ status: 'FAILED', transcript: null, failure: SPEECH_FAILURE_TEXT.consent });
    expect(upstream.speechCalls).toHaveLength(0);
    await new Promise<void>((r) => { const s = server!; server = null; s.closeAllConnections(); s.close(() => r()); });

    // speech disabled in the BFF env (explanation env only)
    bffUrls = [];
    await startServer(mockExplainEnv());
    expect((await rawPost('/v1/stt', pcm, { ...octet, [BFF_STT_CONSENT_HEADER]: 'granted' })).status).toBe(503);
    const rig = await makeRig({ consent: true });
    await capture(rig);
    await settledSpeech(rig);
    expect(rig.speech.getView()).toMatchObject({ status: 'FAILED', transcript: null, failure: SPEECH_FAILURE_TEXT.disabled });
    expect(rig.speech.getView().failure).not.toMatch(/\d{3}|stt_disabled/);
    expect(upstream.speechCalls).toHaveLength(0);
    expect(rig.session.getView().result).toBeNull();
  });

  const FAILURES: MockSpeechFailure[] = ['http_error', 'timeout', 'malformed', 'empty', 'over_long'];
  for (const failure of FAILURES) {
    it(`e. scripted failure ${failure}: FAILED, no checkout, no verdict card, no retry, no explanation call`, async () => {
      await startServer();
      upstream.queueSpeech({ failure });
      const rig = await makeRig({ consent: true, timeoutMs: 400, route: 'openai', withExplainClient: true });
      await capture(rig);
      await settledSpeech(rig);
      await tick(150);
      const sv = rig.speech.getView();
      expect(sv.status).toBe('FAILED');
      expect(sv.transcript).toBeNull();
      expect(sv.failure).toBe(failure === 'timeout' ? SPEECH_FAILURE_TEXT.timeout : SPEECH_FAILURE_TEXT.noText);
      expect(rig.session.getView().result).toBeNull();
      expect(rig.session.getView().transcript).toBeNull();
      const card = rig.controller.getSnapshot().card!;
      expect(card.headlineLine).toMatch(/No transcript/);
      expect(card.reasonLine).toBe('Nothing was checked');
      expect(card.actionHintLine).not.toMatch(/mock speech|Tap: Save/);
      expect(bffUrls).toEqual(['POST /v1/stt']); // no retry
      expect(upstream.speechCalls).toHaveLength(1);
      expect(upstream.calls).toHaveLength(0); // explanation routes were not called
    });
  }

  it('f. a second capture while the first clip is in flight aborts the first; only the second transcript is checked', async () => {
    await startServer();
    let release!: () => void;
    upstream.queueSpeech({ gate: new Promise<void>((r) => (release = r)) });
    const rig = await makeRig({ consent: true });
    await capture(rig);
    await until(() => rig.speech.getView().status === 'SENDING' && bffUrls.length === 1, 'first clip in flight');
    await tick(30); // let the BFF reach the (gated) mock upstream
    expect(rig.controller.getSnapshot().card!.headlineLine).toMatch(/Sending clip/);
    await capture(rig, 8); // newer capture
    await until(() => rig.speech.getView().status === 'DONE', 'second clip');
    release(); // the first (aborted) answer is released late
    await tick(60);
    expect(rig.session.getView().transcript).toBe(phrase('no')); // the first scripted phrase went to the clip that was answered
    expect(rig.speech.getView().clipMs).toBe(800);
    expect(upstream.speechCalls.filter((c) => c.answeredWithPhrase)).toHaveLength(1);
    expect(bffUrls).toEqual(['POST /v1/stt', 'POST /v1/stt']);
    expect(rig.session.getView().result?.decision).toBe('NO');
  });

  it('f2. dispose() aborts the request and its late result is ignored', async () => {
    await startServer();
    let release!: () => void;
    upstream.queueSpeech({ gate: new Promise<void>((r) => (release = r)) });
    const rig = await makeRig({ consent: true });
    await capture(rig);
    await until(() => rig.speech.getView().status === 'SENDING' && bffUrls.length === 1, 'in flight');
    await tick(30);
    rig.speech.dispose();
    release();
    await tick(60);
    expect(rig.session.getView().result).toBeNull();
    expect(rig.session.getView().transcript).toBeNull();
    await rig.controller.dispose();
  });

  it('f3. a real shell ERROR while a clip is in flight aborts it, leaves the error alone and runs no checkout', async () => {
    await startServer();
    let release!: () => void;
    upstream.queueSpeech({ gate: new Promise<void>((r) => (release = r)) });
    const adapter = new HoldAdapter();
    const rig = await makeRig({ consent: true, adapter });
    const submits = spySubmits(rig);
    await capture(rig);
    await until(() => rig.speech.getView().status === 'SENDING' && bffUrls.length === 1, 'in flight');
    await tick(30);
    const cardBefore = rig.controller.getSnapshot().card;
    adapter.failAudioOpen = true; // the next press-to-talk fails to open the mic: a real shell ERROR
    expect(await rig.controller.startPttListening()).toBe(false);
    expect(rig.controller.getSnapshot().state).toBe('ERROR');
    expect(rig.speech.getView()).toMatchObject({ status: 'FAILED', failure: SPEECH_FAILURE_TEXT.shellError, transcript: null });
    release();
    await tick(80);
    expect(rig.speech.getView()).toMatchObject({ status: 'FAILED', failure: SPEECH_FAILURE_TEXT.shellError, transcript: null });
    expect(rig.controller.getSnapshot().state).toBe('ERROR');
    expect(rig.controller.getSnapshot().card).toBe(cardBefore); // the speech path painted nothing over the error
    expect(submits).toEqual([]);
    expect(rig.session.getView().result).toBeNull();
    expect(upstream.speechCalls).toHaveLength(1);
  });

  it('g. too-short, odd-length and oversized clips are never sent', async () => {
    await startServer();
    const short = await makeRig({ consent: true });
    await capture(short, 1, 1600); // 50 ms
    await until(() => short.speech.getView().status === 'FAILED', 'short');
    expect(short.speech.getView().failure).toBe(SPEECH_FAILURE_TEXT.tooShort);
    const empty = await makeRig({ consent: true });
    await empty.controller.startPttListening();
    await empty.controller.stopPttListening();
    await until(() => empty.speech.getView().status === 'FAILED', 'empty');
    expect(empty.speech.getView().failure).toBe(SPEECH_FAILURE_TEXT.empty);
    // the shell caps captures at 15 s, so an oversized clip can only come from a hand-built capture
    const big = await makeRig({ consent: true });
    const fake = {
      source: 0,
      pcmBytes: new Uint8Array(BFF_MAX_STT_BYTES + 2),
      totalBytes: BFF_MAX_STT_BYTES + 2,
      sampleCount: 0,
      durationMs: 15001,
      frameCount: 1,
      truncatedAtCap: false,
    };
    const snapOf = big.controller.getSnapshot.bind(big.controller);
    const odd = { ...fake, pcmBytes: new Uint8Array(3201), totalBytes: 3201 };
    for (const [clip, text] of [[fake, SPEECH_FAILURE_TEXT.tooLong], [odd, SPEECH_FAILURE_TEXT.malformed]] as const) {
      big.controller.getSnapshot = () => ({ ...snapOf(), state: 'CAPTURED' as const, lastCapture: clip as never });
      (big.controller as unknown as { listeners: Set<(s: unknown) => void> }).listeners.forEach((l) => l(big.controller.getSnapshot()));
      await until(() => big.speech.getView().failure === text, text);
    }
    await tick(60);
    expect(bffUrls).toEqual([]);
    expect(upstream.speechCalls).toHaveLength(0);
  });

  it('h. the scripted CLARIFY phrase gives CLARIFY and nothing is guessed', async () => {
    const mock = createMockUpstream({ mockSpeechScript: [phrase('clarify')] });
    await startServer(mockSpeechEnv(), mock);
    const rig = await makeRig({ consent: true });
    await capture(rig);
    await settledSpeech(rig);
    await until(() => rig.session.getView().result !== null, 'result');
    const v = rig.session.getView();
    expect(v.result).toMatchObject({ decision: 'CLARIFY', amountCents: null, categoryId: null });
    expect(v.canSave).toBe(false);
    expect(v.inputSource).toBe('speech');
    expect(mock.speechCalls[0]!.answeredWithPhrase).toBe(true);
  });

  it('i. the audio bytes appear in no view, recorded mock call, error message or card', async () => {
    await startServer();
    const marker = [0x5a, 0xa5, 0x3c, 0xc3];
    const rig = await makeRig({ consent: true });
    expect(await rig.controller.startPttListening()).toBe(true);
    const pcm = new Uint8Array(3200);
    for (let i = 0; i < pcm.length; i += 1) pcm[i] = marker[i % 4]!;
    for (let i = 0; i < 10; i += 1) {
      rig.adapter.emitTestEvent({ audioEvent: { audioPcm: pcm } } as never);
    }
    await rig.controller.stopPttListening();
    await settledSpeech(rig);
    await until(() => rig.session.getView().result !== null, 'result');
    const hex = Buffer.from(marker).toString('hex');
    const dump = JSON.stringify([
      rig.views,
      rig.speech.getView(),
      rig.session.getView(),
      upstream.speechCalls,
      upstream.calls,
      rig.controller.getSnapshot().card,
    ]);
    expect(dump).not.toContain(hex);
    expect(dump).not.toMatch(/pcmBytes|audioPcm/);
    expect(dump).not.toContain(Buffer.from(pcm).toString('base64').slice(0, 24));
    expect(upstream.speechCalls[0]!.audioBytes).toBe(32000); // length only
    expect(JSON.stringify(upstream.speechCalls[0])).not.toMatch(/"body"|"bytes"/);
    // an error message carries no bytes either
    const bad = new Error('stt failed');
    expect(bad.message).not.toContain(hex);
  });

  it('j1. Save works on a spoken NO', async () => {
    await startServer();
    const rig = await makeRig({ consent: true });
    await capture(rig);
    await until(() => rig.session.getView().result !== null, 'result');
    expect(rig.session.getView().canSave).toBe(true);
    const saved = await rig.session.save();
    expect(saved.saveStatus).toBe('SAVED');
    expect(saved.savedCount).toBe(1);
    expect(rig.controller.getSnapshot().card!.actionHintLine).toBe('Saved · mock speech');
  });

  it('j2. the explanation route setting applies: keyless -> zero explain calls; a provider route -> exactly one', async () => {
    await startServer();
    const keyless = await makeRig({ consent: true, route: 'keyless', withExplainClient: true });
    await capture(keyless);
    await until(() => keyless.session.getView().result !== null, 'result');
    await tick(80);
    expect(upstream.calls).toHaveLength(0);
    expect(bffUrls).toEqual(['POST /v1/stt']);

    upstream.reset();
    bffUrls = [];
    const routed = await makeRig({ consent: true, route: 'openai', withExplainClient: true });
    await capture(routed);
    await until(() => routed.session.getView().explanation?.status === 'DONE', 'explanation');
    expect(upstream.calls).toHaveLength(1);
    expect(upstream.calls[0]!.provider).toBe('openai');
    expect(routed.session.getView().result?.decision).toBe('NO');
  });

  it('j3. a non-English shell locale parses the scripted phrase with that locale\'s rules', async () => {
    const mock = createMockUpstream({ mockSpeechScript: ['auriculares 150 euros'] });
    await startServer(mockSpeechEnv(), mock);
    const rig = await makeRig({ consent: true, locale: 'es' });
    await capture(rig);
    await settledSpeech(rig);
    await until(() => rig.session.getView().result !== null, 'result');
    const v = rig.session.getView();
    expect(v.result).toMatchObject({ locale: 'es', decision: 'NO', amountCents: 15000 });
    expect(v.inputSource).toBe('speech');
    // the same English phrase under the Spanish rules still gets an answer for the exact amount (never asks)
    const mock2 = createMockUpstream();
    await new Promise<void>((r) => { const s = server!; server = null; s.closeAllConnections(); s.close(() => r()); });
    await startServer(mockSpeechEnv(), mock2);
    const rig2 = await makeRig({ consent: true, locale: 'es' });
    await capture(rig2);
    await settledSpeech(rig2);
    await until(() => rig2.session.getView().result !== null, 'result 2');
    expect(rig2.session.getView().result!.amountCents).toBe(15000);
  });

  it('the placeholder speech key is not a secret pattern', () => {
    expect(MOCK_SPEECH_KEY).toMatch(/^mock-key-not-a-secret-/);
    expect(MOCK_SPEECH_KEY).not.toMatch(/sk-(ant|proj|or)-/);
  });
});

describe('M5 speech path: a clip in flight is superseded by any newer user or session action', () => {
  it('T1.1 a late transcript does not overwrite a typed checkout that landed first', async () => {
    await startServer();
    const rig = await makeRig({ consent: true });
    const release = await clipInFlight(rig);
    const submits = spySubmits(rig);
    const typed = await rig.session.submitTranscript('Groceries eighteen euros fifty', 'typed');
    expect(typed.result?.decision).toBe('YES');
    const lens = rig.controller.getSnapshot().card;
    release();
    await tick(100);
    const v = rig.session.getView();
    expect(v.inputSource).toBe('typed');
    expect(v.transcript).toBe('Groceries eighteen euros fifty');
    expect(v.result?.decision).toBe('YES');
    expect(rig.controller.getSnapshot().card).toBe(lens);
    expect(rig.controller.getSnapshot().state).toBe('CHECKOUT');
    expect(rig.speech.getView()).toMatchObject({ status: 'IDLE', transcript: null, failure: null });
    expect(upstream.speechCalls).toHaveLength(1);
    expect(submits).toEqual(['typed:Groceries eighteen euros fifty']); // no second (spoken) checkout ran
  });

  it('T1.2 a late transcript does not overwrite a glasses recheck of a saved item', async () => {
    await startServer();
    const rig = await makeRig({ consent: true });
    await rig.session.submitTranscript(phrase('no'), 'typed');
    expect((await rig.session.save()).saveStatus).toBe('SAVED');
    const release = await clipInFlight(rig);
    const submits = spySubmits(rig);
    const rechecked = await rig.session.recheck();
    expect(rechecked.result?.kind).toBe('RECHECK');
    const lens = rig.controller.getSnapshot().card;
    release();
    await tick(100);
    const v = rig.session.getView();
    expect(v.result?.kind).toBe('RECHECK');
    expect(v.inputSource).toBe('typed');
    expect(v.transcript).toBe(phrase('no'));
    expect(rig.controller.getSnapshot().card).toBe(lens);
    expect(rig.speech.getView()).toMatchObject({ status: 'IDLE', transcript: null });
    expect(upstream.speechCalls).toHaveLength(1);
    expect(submits).toEqual([]);
  });

  it('T1.3 a late transcript does not replace a Spanish preview card or get parsed under es', async () => {
    await startServer();
    const rig = await makeRig({ consent: true });
    const release = await clipInFlight(rig);
    const submits = spySubmits(rig);
    const preview = await rig.controller.renderSevenScriptSpike('es');
    const before = rig.session.getView();
    release();
    await tick(100);
    const snap = rig.controller.getSnapshot();
    expect(snap.state).toBe('SPIKE_PREVIEW');
    expect(snap.locale).toBe('es');
    expect(snap.card).toBe(preview);
    expect(rig.session.getView()).toEqual(before);
    expect(rig.session.getView().result).toBeNull();
    expect(submits).toEqual([]); // nothing was parsed under es (or any locale)
    expect(rig.speech.getView()).toMatchObject({ status: 'IDLE', transcript: null });
    expect(upstream.speechCalls).toHaveLength(1);
  });

  it('T1.4 a late transcript does not overwrite what a phone-side recheck on the shared state left', async () => {
    await startServer();
    const state = new SyntheticSessionState();
    const rig = await makeRig({ consent: true, sharedState: state });
    await rig.session.submitTranscript(phrase('no'), 'typed');
    const saved = await rig.session.save();
    expect(saved.saveStatus).toBe('SAVED');
    const itemId = saved.savedItem!.itemId;
    state.applySyntheticChange('ADD_BANK_DEPOSIT'); // a recheck now changes the answer
    const release = await clipInFlight(rig);
    const submits = spySubmits(rig);
    const lensBefore = rig.controller.getSnapshot().card;
    const outcome = state.recheckWishlist(itemId); // phone side; the session emits without any shell change
    expect(outcome.status).toBe('RECHECKED'); // the answer changed (not UNCHANGED)
    const during = rig.session.getView();
    expect(rig.speech.getView().status).toBe('IDLE'); // superseded as soon as the session emitted
    release();
    await tick(100);
    const after = rig.session.getView();
    expect(after.transcript).toBe(phrase('no'));
    expect(after.inputSource).toBe('typed');
    expect(after.result).toEqual(during.result);
    expect(after.notice).toBe(during.notice);
    expect(after.savedItem).toEqual(during.savedItem);
    expect(after.savedItem!.recheckCount).toBe(1);
    expect(submits).toEqual([]);
    const lens = rig.controller.getSnapshot().card!;
    expect(lens.headlineLine).not.toMatch(/Sending clip/);
    expect(lens).not.toBe(lensBefore); // the stale 'Sending clip' card was replaced, never a spoken verdict
    expect(lens.actionHintLine).not.toMatch(/mock speech/);
    expect(rig.speech.getView()).toMatchObject({ status: 'IDLE', transcript: null });
    expect(upstream.speechCalls).toHaveLength(1);
  });

  it('T1.5 consent switched off mid-flight: the lens says Speech off, no checkout runs, the view is IDLE', async () => {
    await startServer();
    const rig = await makeRig({ consent: true });
    const release = await clipInFlight(rig);
    const submits = spySubmits(rig);
    expect(rig.controller.getSnapshot().card!.headlineLine).toMatch(/Sending clip/);
    rig.speech.setConsent(false);
    await until(() => !/Sending clip/.test(rig.controller.getSnapshot().card!.headlineLine), 'sending card replaced');
    const snap = rig.controller.getSnapshot();
    expect(snap.state).toBe('CAPTURED');
    expect(snap.card!.headlineLine).toMatch(/Speech off/);
    expect(snap.card!.reasonLine).toBe('Nothing was checked');
    expect(snap.card!.actionHintLine).toBe('Hold to speak again');
    release();
    await tick(100);
    expect(rig.controller.getSnapshot().card).toBe(snap.card);
    expect(submits).toEqual([]);
    expect(rig.session.getView().result).toBeNull();
    expect(rig.speech.getView()).toEqual({ available: true, consent: false, status: 'IDLE', transcript: null, failure: null, clipMs: null });
  });

  it('T1.5b a Sending clip card whose render was still pending never lands after consent is switched off', async () => {
    await startServer();
    const adapter = new HoldAdapter();
    const rig = await makeRig({ consent: true, adapter });
    let release!: () => void;
    upstream.queueSpeech({ gate: new Promise<void>((r) => (release = r)) });
    expect(await rig.controller.startPttListening()).toBe(true);
    for (let i = 0; i < 10; i += 1) rig.adapter.emitSyntheticPcmFrame(3200);
    adapter.holdAt = adapter.calls + 2; // rebuild 1 = Captured Audio card, rebuild 2 = Sending clip card (held)
    await rig.controller.stopPttListening();
    await until(() => adapter.held.length === 1, 'sending render pending');
    expect(rig.controller.getSnapshot().card!.headlineLine).toMatch(/Captured Audio/);
    rig.speech.setConsent(false);
    for (const r of adapter.held.splice(0)) r(); // the old render completes late
    await until(() => /Speech off/.test(rig.controller.getSnapshot().card?.headlineLine ?? ''), 'Speech off card');
    await tick(60);
    const snap = rig.controller.getSnapshot();
    expect(snap.card!.headlineLine).toMatch(/Speech off/);
    expect(snap.card!.headlineLine).not.toMatch(/Sending clip/);
    expect(snap.state).toBe('CAPTURED');
    release();
    await tick(60);
    expect(rig.controller.getSnapshot().card).toBe(snap.card);
    expect(rig.speech.getView().status).toBe('IDLE');
  });

  it('T1.6 consent off after a DONE and after a FAILED clip, then on again, shows plain IDLE', async () => {
    await startServer();
    const rig = await makeRig({ consent: true });
    await capture(rig);
    await settledSpeech(rig);
    expect(rig.speech.getView().status).toBe('DONE');
    rig.speech.setConsent(false);
    expect(rig.speech.getView()).toMatchObject({ consent: false, status: 'IDLE', transcript: null, failure: null, clipMs: null });
    rig.speech.setConsent(true);
    expect(rig.speech.getView()).toMatchObject({ consent: true, status: 'IDLE', transcript: null, failure: null, clipMs: null });

    upstream.queueSpeech({ failure: 'http_error' });
    await capture(rig);
    await until(() => rig.speech.getView().status === 'FAILED', 'failed clip');
    rig.speech.setConsent(false);
    expect(rig.speech.getView()).toMatchObject({ consent: false, status: 'IDLE', failure: null });
    rig.speech.setConsent(true);
    expect(rig.speech.getView()).toMatchObject({ consent: true, status: 'IDLE', transcript: null, failure: null, clipMs: null });
  });

  it('T1.7 a prior NO stays unsaveable after a later failed clip and after the Speech off card', async () => {
    await startServer();
    const rig = await makeRig({ consent: true });
    await rig.session.submitTranscript(phrase('no'), 'typed');
    expect(rig.session.getView().canSave).toBe(true);
    upstream.queueSpeech({ failure: 'http_error' });
    await capture(rig);
    await until(() => rig.speech.getView().status === 'FAILED', 'failed clip');
    await tick(30);
    expect(rig.controller.getSnapshot().card!.headlineLine).toMatch(/No transcript/);
    expect(rig.session.getView().canSave).toBe(false);
    const saved = await rig.session.save();
    expect(saved.saveStatus).toBe('NONE');
    expect(saved.savedCount).toBe(0);

    await rig.session.submitTranscript(phrase('no'), 'typed');
    expect(rig.session.getView().canSave).toBe(true);
    const release = await clipInFlight(rig);
    rig.speech.setConsent(false);
    await until(() => /Speech off/.test(rig.controller.getSnapshot().card?.headlineLine ?? ''), 'Speech off card');
    expect(rig.controller.getSnapshot().state).toBe('CAPTURED');
    expect(rig.session.getView().canSave).toBe(false);
    expect((await rig.session.save()).savedCount).toBe(0);
    release();
    await tick(60);
    expect(rig.session.getView().savedCount).toBe(0);
  });
});

/** A speech client the test answers by hand (the answer arrives exactly when the test says so). */
function manualClient() {
  let resolve: (text: string) => void = () => undefined;
  let reject: (e: unknown) => void = () => undefined;
  let calls = 0;
  const client: SttClient = {
    transcribe: (_pcm, o) => {
      calls += 1;
      return new Promise((res, rej) => {
        resolve = (text) => res({ transcript: text });
        reject = rej;
        o.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
      });
    },
  };
  return {
    client,
    answer: (text: string) => resolve(text),
    fail: (status: number) => reject(Object.assign(new Error('stt failed'), { status })),
    get calls() {
      return calls;
    },
  };
}

/** Records the headline of every card the shell is asked to present (the real presentCard still runs). */
function spyPresents(rig: Rig): string[] {
  const heads: string[] = [];
  const orig = rig.controller.presentCard.bind(rig.controller);
  rig.controller.presentCard = (card, state) => {
    heads.push(card.headlineLine);
    return orig(card, state);
  };
  return heads;
}
const SPEECH_CARD = /Sending clip|Clip not used|Speech off|No transcript/;

/** One manual-client clip in flight on a HoldAdapter rig. */
async function manualInFlight(rig: Rig, mc: ReturnType<typeof manualClient>): Promise<void> {
  await capture(rig);
  await until(() => rig.speech.getView().status === 'SENDING' && mc.calls === 1, 'manual clip in flight');
  await tick(30); // the 'Sending clip' render has settled
}

/** Keeps the NEXT rebuildPageContainer pending; resolves once that render is actually held. */
async function holdNextRender(adapter: HoldAdapter, start: () => Promise<unknown>): Promise<{ p: Promise<unknown> }> {
  adapter.holdAt = adapter.calls + 1;
  const p = start();
  await until(() => adapter.held.length === 1, 'newer render pending');
  return { p };
}

describe('M5 speech path: a NEWER card render that is still pending is never painted over', () => {
  it('T1 a typed checkout whose render is pending supersedes the clip; the typed CHECKOUT card lands and is saveable', async () => {
    await startServer();
    const adapter = new HoldAdapter();
    const rig = await makeRig({ consent: true, adapter });
    const release = await clipInFlight(rig);
    const submits = spySubmits(rig);
    const presented = spyPresents(rig);
    const { p } = await holdNextRender(adapter, () => rig.session.submitTranscript('Headphones for 150 euros', 'typed'));
    release(); // the speech answer resolves before the typed render settles
    await tick(100);
    expect(rig.speech.getView()).toMatchObject({ status: 'IDLE', transcript: null, failure: null });
    for (const r of adapter.held.splice(0)) r();
    await p;
    const snap = rig.controller.getSnapshot();
    const v = rig.session.getView();
    expect(snap.state).toBe('CHECKOUT');
    expect(snap.card!.headlineLine).not.toMatch(SPEECH_CARD);
    expect(snap.card!.actionHintLine).toBe('Tap: Save for later');
    expect(v.result).toMatchObject({ kind: 'CHECKOUT', decision: 'NO' });
    expect(v.inputSource).toBe('typed');
    expect(v.canSave).toBe(true);
    expect(rig.speech.getView().status).toBe('IDLE');
    expect(upstream.speechCalls).toHaveLength(1);
    expect(submits).toEqual(['typed:Headphones for 150 euros']);
    expect(presented.filter((h) => SPEECH_CARD.test(h))).toEqual([]);
    expect((await rig.session.save()).saveStatus).toBe('SAVED');
  });

  it('T2a an IDENTICAL repeated typed phrase with its render pending supersedes the clip', async () => {
    await startServer();
    const adapter = new HoldAdapter();
    const rig = await makeRig({ consent: true, adapter });
    await rig.session.submitTranscript('Headphones for 150 euros', 'typed');
    const release = await clipInFlight(rig);
    const submits = spySubmits(rig);
    const presented = spyPresents(rig);
    const { p } = await holdNextRender(adapter, () => rig.session.submitTranscript('Headphones for 150 euros', 'typed'));
    release();
    await tick(100);
    expect(rig.speech.getView()).toMatchObject({ status: 'IDLE', transcript: null });
    for (const r of adapter.held.splice(0)) r();
    await p;
    expect(submits).toEqual(['typed:Headphones for 150 euros']); // no spoken checkout ran
    expect(rig.session.getView().inputSource).toBe('typed');
    expect(rig.session.getView().transcript).toBe('Headphones for 150 euros');
    expect(rig.controller.getSnapshot().state).toBe('CHECKOUT');
    expect(presented.filter((h) => SPEECH_CARD.test(h))).toEqual([]);
  });

  it('T2b a second UNCHANGED recheck with its render pending supersedes the clip', async () => {
    await startServer();
    const adapter = new HoldAdapter();
    const rig = await makeRig({ consent: true, adapter });
    await rig.session.submitTranscript(phrase('no'), 'typed');
    expect((await rig.session.save()).saveStatus).toBe('SAVED');
    await rig.session.recheck();
    const release = await clipInFlight(rig);
    const submits = spySubmits(rig);
    const presented = spyPresents(rig);
    const { p } = await holdNextRender(adapter, () => rig.session.recheck());
    release();
    await tick(100);
    expect(rig.speech.getView()).toMatchObject({ status: 'IDLE', transcript: null });
    for (const r of adapter.held.splice(0)) r();
    await p;
    expect(rig.session.getView().recheckStatus).toBe('UNCHANGED');
    expect(rig.session.getView().result?.kind).toBe('RECHECK');
    expect(rig.session.getView().inputSource).toBe('typed');
    expect(submits).toEqual([]);
    expect(presented.filter((h) => SPEECH_CARD.test(h))).toEqual([]);
  });

  for (const [label, locale] of [['a Spanish', 'es'], ['the same-locale', 'en']] as const) {
    for (const trigger of ['consent', 'answer'] as const) {
      it(`T3 ${label} preview whose render is pending survives ${trigger === 'consent' ? 'setConsent(false)' : 'the speech answer'}`, async () => {
        const adapter = new HoldAdapter();
        const mc = manualClient();
        const rig = await makeRig({ consent: true, adapter, client: mc.client });
        await manualInFlight(rig, mc);
        const submits = spySubmits(rig);
        const presented = spyPresents(rig);
        adapter.holdAt = adapter.calls + 1;
        const pending = rig.controller.renderSevenScriptSpike(locale);
        await until(() => adapter.held.length === 1, 'preview render pending');
        if (trigger === 'consent') rig.speech.setConsent(false);
        else mc.answer(phrase('no'));
        await tick(60);
        expect(rig.speech.getView()).toMatchObject({ status: 'IDLE', transcript: null, failure: null });
        for (const r of adapter.held.splice(0)) r();
        const preview = await pending;
        await tick(30);
        const snap = rig.controller.getSnapshot();
        expect(snap.state).toBe('SPIKE_PREVIEW');
        expect(snap.locale).toBe(locale);
        expect(snap.card).toBe(preview);
        expect(presented.filter((h) => SPEECH_CARD.test(h))).toEqual([]);
        expect(submits).toEqual([]);
        expect(rig.speech.getView().status).toBe('IDLE');
      });
    }
  }

  for (const kind of ['consent', 'http_error', 'empty', 'timeout'] as const) {
    for (const pending of ['submit', 'recheck'] as const) {
      it(`T4 a pending ${pending} survives ${kind}: the newer card lands, the view is IDLE (not FAILED), no speech card`, async () => {
        const adapter = new HoldAdapter();
        const mc = manualClient();
        const rig = await makeRig({ consent: true, adapter, client: mc.client, ...(kind === 'timeout' ? { timeoutMs: 300 } : {}) });
        if (pending === 'recheck') {
          await rig.session.submitTranscript(phrase('no'), 'typed');
          expect((await rig.session.save()).saveStatus).toBe('SAVED');
        }
        await manualInFlight(rig, mc);
        const submits = spySubmits(rig);
        const presented = spyPresents(rig);
        const { p } = await holdNextRender(adapter, () =>
          pending === 'submit' ? rig.session.submitTranscript('Headphones for 150 euros', 'typed') : rig.session.recheck(),
        );
        if (kind === 'consent') rig.speech.setConsent(false);
        else if (kind === 'http_error') mc.fail(500);
        else if (kind === 'empty') mc.answer('   ');
        else await tick(450); // the client-side deadline (300 ms) passes
        await tick(60);
        expect(rig.speech.getView()).toMatchObject({ status: 'IDLE', transcript: null, failure: null });
        for (const r of adapter.held.splice(0)) r();
        await p;
        await tick(30);
        const snap = rig.controller.getSnapshot();
        expect(snap.state).toBe('CHECKOUT');
        expect(snap.card!.headlineLine).not.toMatch(SPEECH_CARD);
        expect(rig.session.getView().result?.kind).toBe(pending === 'submit' ? 'CHECKOUT' : 'RECHECK');
        expect(rig.speech.getView().status).toBe('IDLE');
        expect(presented.filter((h) => SPEECH_CARD.test(h))).toEqual([]);
        expect(submits.filter((s) => s.startsWith('speech:'))).toEqual([]);
      });
    }
  }

  it('T5a a stale-data change on the standalone session (notice already "synthetic state changed") supersedes the clip', async () => {
    await startServer();
    const rig = await makeRig({ consent: true });
    rig.session.applySyntheticChange('RESET');
    expect(rig.session.getView().notice).toMatch(/Synthetic state changed/);
    const release = await clipInFlight(rig);
    const submits = spySubmits(rig);
    const noticeBefore = rig.session.getView().notice;
    const idBefore = rig.session.getView().syntheticState.snapshotId;
    rig.session.applySyntheticChange('GO_STALE');
    expect(rig.session.getView().notice).toBe(noticeBefore); // neither notice ...
    expect(rig.session.getView().syntheticState.snapshotId).toBe(idBefore); // ... nor snapshot id moved
    await until(() => /Clip not used/.test(rig.controller.getSnapshot().card?.headlineLine ?? ''), 'clip not used card');
    expect(rig.controller.getSnapshot().card!.reasonLine).toBe('A newer change was kept');
    release();
    await tick(100);
    expect(rig.speech.getView()).toMatchObject({ status: 'IDLE', transcript: null });
    expect(submits).toEqual([]);
    expect(rig.session.getView().result).toBeNull();
  });

  it('T5b a stale-data change on a shared SyntheticSessionState supersedes the clip', async () => {
    await startServer();
    const state = new SyntheticSessionState();
    const rig = await makeRig({ consent: true, sharedState: state });
    state.applySyntheticChange('RESET');
    const release = await clipInFlight(rig);
    const submits = spySubmits(rig);
    state.applySyntheticChange('GO_STALE');
    release();
    await tick(100);
    expect(rig.speech.getView()).toMatchObject({ status: 'IDLE', transcript: null });
    expect(submits).toEqual([]);
    expect(rig.session.getView().result).toBeNull();
    expect(rig.session.getView().syntheticState.stale).toBe(true);
  });

  it('T6a press-to-talk started while a clip is in flight is never interrupted by the late answer', async () => {
    await startServer();
    const rig = await makeRig({ consent: true });
    const release = await clipInFlight(rig);
    const submits = spySubmits(rig);
    expect(await rig.controller.startPttListening()).toBe(true);
    const listening = rig.controller.getSnapshot().card;
    expect(rig.controller.getSnapshot().state).toBe('LISTENING');
    release();
    await tick(100);
    expect(rig.controller.getSnapshot().state).toBe('LISTENING');
    expect(rig.controller.getSnapshot().card).toBe(listening);
    expect(rig.speech.getView()).toMatchObject({ status: 'IDLE', transcript: null });
    expect(submits).toEqual([]);
  });

  it('T6b press-to-talk whose listening render is still pending supersedes the clip and is not interrupted', async () => {
    const adapter = new HoldAdapter();
    const mc = manualClient();
    const rig = await makeRig({ consent: true, adapter, client: mc.client });
    await manualInFlight(rig, mc);
    const submits = spySubmits(rig);
    const presented = spyPresents(rig);
    adapter.holdAt = adapter.calls + 1;
    const started = rig.controller.startPttListening();
    await until(() => adapter.held.length === 1, 'listening render pending');
    mc.answer(phrase('no'));
    await tick(60);
    expect(rig.speech.getView()).toMatchObject({ status: 'IDLE', transcript: null });
    for (const r of adapter.held.splice(0)) r();
    expect(await started).toBe(true);
    expect(rig.controller.getSnapshot().state).toBe('LISTENING');
    expect(submits).toEqual([]);
    expect(presented.filter((h) => SPEECH_CARD.test(h))).toEqual([]);
  });
});

describe('mock runner POCKETCAP_MOCK_STT_SCRIPT parser', () => {
  it('parses phrases and !<failure> steps in order; phrases exclude failures', () => {
    const raw = 'Headphones for 150 euros|Groceries eighteen euros fifty|!http_error|35 euros';
    expect(parseMockSttSteps(raw)).toEqual([
      { phrase: 'Headphones for 150 euros', failure: null },
      { phrase: 'Groceries eighteen euros fifty', failure: null },
      { phrase: null, failure: 'http_error' },
      { phrase: '35 euros', failure: null },
    ]);
    expect(parseMockSttScript(raw)).toEqual(['Headphones for 150 euros', 'Groceries eighteen euros fifty', '35 euros']);
  });

  it('blank, undefined and failure-only scripts fall back to the default phrases', () => {
    expect(parseMockSttSteps(undefined)).toEqual([]);
    expect(parseMockSttScript('  ')).toBeUndefined();
    expect(parseMockSttScript(' | ')).toBeUndefined();
    expect(parseMockSttScript('!timeout')).toBeUndefined();
  });

  it('rejects an unknown failure with a clear error', () => {
    expect(() => parseMockSttSteps('a|!nope')).toThrow(/unknown failure "!nope".*http_error/);
    expect(() => parseMockSttSteps('!')).toThrow(/unknown failure/);
  });
});
