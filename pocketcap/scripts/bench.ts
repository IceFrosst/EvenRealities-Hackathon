/**
 * M7 NODE HARNESS BENCH (SERVER-SIDE SCRIPT, demo/test only).
 *
 * HONESTY: every number printed here is Node pipeline overhead: the app's own shell controller
 * (browser-harness adapter), checkout session and speech controller talking to a REAL loopback
 * mock BFF whose provider and speech routes are MOCKS that answer almost instantly. It is NOT
 * Even G2 hardware, NOT the official simulator, NOT a real provider, NOT real speech and says
 * nothing about a phone. Runs are labelled environment node_harness, routes mock, collectedBy
 * automated. Scenarios that call no provider or speech route are routes keyless (no injected delay);
 * the others are routes mock. Delays added with --mock-explain-ms / --mock-stt-ms are injected by the mock and are
 * recorded in the run labels as 'injected mock delay'.
 *
 *   npm --prefix pocketcap run bench:harness -- [--trials 30] [--out <dir>] [--mock-explain-ms 0]
 *        [--mock-stt-ms 0] [--failure-share 0.3]
 *   npm --prefix pocketcap run bench:harness -- --render <runs.json>     (re-render a JSON file)
 *
 * --out defaults to a fresh temp folder; nothing is written inside the repo unless you ask. Writes
 * bench-harness.json and bench-harness.md there and prints the Markdown. No keys, no real network:
 * only loopback sockets to the BFF started here (any other URL throws and is counted).
 */
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { ExplainProvider } from '../src/contracts/index.ts';
import { createExplainClient, createFetchTransport, createSttClient } from '../src/bff/index.ts';
import { createMockUpstream, mockSpeechEnv, type MockFailure } from '../src/bff/mockUpstream.ts';
import { createBffServer } from '../src/bff/server.ts';
import { LatencyRecorder, type LatencyTrial } from '../src/bench/latency.ts';
import {
  HARNESS_CAVEAT,
  HARNESS_KEYLESS_CAVEAT,
  HUMAN_CAVEAT,
  assertValidBenchRun,
  createBenchRun,
  renderRunMarkdown,
  type BenchInputMethod,
  type BenchRun,
} from '../src/bench/report.ts';
import {
  BrowserHarnessBridgeAdapter,
  CHECKOUT_FIXTURE_PHRASES,
  PocketCapCheckoutSession,
  PocketCapShellController,
  PocketCapSpeechCheckout,
  SyntheticSessionState,
  startCheckoutShell,
  type ExplainRoute,
} from '../src/shell/index.ts';

export interface HarnessBenchOptions {
  /** Trials per scenario (default 30). */
  readonly trials?: number;
  /** Delay the mock explanation routes add to every answer (ms, default 0). */
  readonly mockExplainMs?: number;
  /** Delay the mock speech route adds to every answer (ms, default 0). */
  readonly mockSttMs?: number;
  /** Share of the failure scenario's trials that get a scripted provider failure (default 0.3). */
  readonly failureShare?: number;
}

export interface HarnessBenchResult {
  readonly runs: readonly BenchRun[];
  readonly markdown: string;
  /** Requests that went to the loopback BFF, and any URL the guard refused (must be empty). */
  readonly loopbackRequests: number;
  readonly blockedRequests: readonly string[];
}

const DEFAULT_TRIALS = 30;
const PHRASE = (id: string): string => CHECKOUT_FIXTURE_PHRASES.find((p) => p.id === id)!.transcript;
const FAILURE_CYCLE: readonly MockFailure[] = ['http_error', 'malformed', 'contradiction', 'invented_figure'];
const PROVIDERS: readonly ExplainProvider[] = ['claude', 'openai', 'openrouter'];
const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 1000; i += 1) {
    if (cond()) return;
    await tick(5);
  }
  throw new Error(`bench timed out waiting for ${what}`);
}

interface Rig {
  readonly controller: PocketCapShellController;
  readonly session: PocketCapCheckoutSession;
  readonly adapter: BrowserHarnessBridgeAdapter;
  readonly recorder: LatencyRecorder;
  readonly speech: PocketCapSpeechCheckout | undefined;
  dispose(): Promise<void>;
}

export async function runHarnessBench(options: HarnessBenchOptions = {}): Promise<HarnessBenchResult> {
  const n = options.trials ?? DEFAULT_TRIALS;
  const explainMs = options.mockExplainMs ?? 0;
  const sttMs = options.mockSttMs ?? 0;
  const share = options.failureShare ?? 0.3;
  if (!Number.isInteger(n) || n < 1) throw new Error('trials must be a positive integer');
  if (!(explainMs >= 0) || !(sttMs >= 0)) throw new Error('mock delays must be >= 0');
  if (!(share >= 0 && share <= 1)) throw new Error('failure share must be between 0 and 1');

  const upstream = createMockUpstream({ delayMs: { explain: explainMs, stt: sttMs } });
  const server = createBffServer({ env: mockSpeechEnv(), fetch: upstream.fetch, host: '127.0.0.1', port: 0 });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const blocked: string[] = [];
  let loopback = 0;
  const guardedFetch = (async (url: string, init?: RequestInit): Promise<Response> => {
    if (!url.startsWith(`${origin}/`)) {
      blocked.push(url);
      throw new Error(`blocked non-loopback request: ${url}`);
    }
    loopback += 1;
    return fetch(url, init);
  }) as (url: string, init?: RequestInit) => Promise<Response>;

  const deviceLabel = `Node ${process.version} ${os.platform()} ${os.arch()} (in-process pipeline)`;
  const collectedAtIso = new Date().toISOString();
  const delay = { explainMs, sttMs };

  async function makeRig(route: ExplainRoute, withSpeech: boolean): Promise<Rig> {
    const adapter = new BrowserHarnessBridgeAdapter();
    const controller = new PocketCapShellController({ adapter });
    const transport = createFetchTransport(origin, (u, i) => guardedFetch(u, i as RequestInit));
    const session = new PocketCapCheckoutSession(controller, {
      sharedState: new SyntheticSessionState(),
      explain: { client: createExplainClient(transport), route },
    });
    await startCheckoutShell(controller, session);
    const speech = withSpeech ? new PocketCapSpeechCheckout(controller, session, { client: createSttClient(transport) }) : undefined;
    speech?.setConsent(true);
    const recorder = new LatencyRecorder({ controller, session, ...(speech ? { speech } : {}) });
    return {
      controller,
      session,
      adapter,
      recorder,
      speech,
      async dispose() {
        recorder.dispose();
        speech?.dispose();
        await controller.dispose();
      },
    };
  }

  async function submitTrial(rig: Rig, phrase: string, source: 'typed' | 'fixture'): Promise<void> {
    rig.recorder.markInput();
    await rig.session.submitTranscript(phrase, source);
    await until(() => rig.recorder.idle(), 'the trial and its explanation to settle');
  }

  async function speechTrial(rig: Rig): Promise<void> {
    if (!(await rig.controller.startPttListening())) throw new Error('could not start press-to-talk');
    for (let i = 0; i < 10; i += 1) rig.adapter.emitSyntheticPcmFrame(3200);
    await rig.controller.stopPttListening();
    await until(() => rig.recorder.idle(), 'the speech trial to settle');
  }

  function finish(
    scenario: string,
    inputMethod: BenchInputMethod,
    trials: readonly LatencyTrial[],
    cold: readonly number[],
    callsRoute: boolean,
  ): BenchRun {
    return createBenchRun({
      environment: 'node_harness',
      // A scenario that calls no provider or speech route is 'keyless' and has no injected delay.
      routes: callsRoute ? 'mock' : 'keyless',
      deviceLabel,
      inputMethod,
      collectedBy: 'automated',
      collectedAtIso,
      sampleSize: trials.length,
      scenario,
      ...(callsRoute ? { injectedMockDelay: delay } : {}),
      coldStartMenuToReadyMs: cold,
      trials: trials.map((t, i) => ({ ...t, trialId: i + 1 })),
      manualTrials: [],
    });
  }

  /** One rig per scenario (a fresh controller), n trials on it. */
  async function scenario(
    name: string,
    route: ExplainRoute,
    method: BenchInputMethod,
    drive: (rig: Rig, i: number) => Promise<void>,
    withSpeech = false,
    prepare?: (rig: Rig) => void,
  ): Promise<BenchRun> {
    const rig = await makeRig(route, withSpeech);
    try {
      prepare?.(rig);
      for (let i = 0; i < n; i += 1) await drive(rig, i);
      rig.recorder.settle();
      const cold = rig.recorder.coldStart();
      return finish(name, method, rig.recorder.trials(), cold ? [cold.menuToReadyMs] : [], route !== 'keyless' || withSpeech);
    } finally {
      await rig.dispose();
    }
  }

  const runs: BenchRun[] = [];
  try {
    // Cold start: a fresh controller per trial (menu -> press-to-talk ready), fixture YES on each.
    {
      const trials: LatencyTrial[] = [];
      const cold: number[] = [];
      for (let i = 0; i < n; i += 1) {
        const rig = await makeRig('keyless', false);
        try {
          await submitTrial(rig, PHRASE('yes'), 'fixture');
          rig.recorder.settle();
          trials.push(...rig.recorder.trials());
          const c = rig.recorder.coldStart();
          if (c) cold.push(c.menuToReadyMs);
        } finally {
          await rig.dispose();
        }
      }
      runs.push(finish('fixture_yes_fresh_start', 'fixture', trials, cold, false));
    }
    runs.push(await scenario('fixture_no', 'keyless', 'fixture', (r) => submitTrial(r, PHRASE('no'), 'fixture')));
    runs.push(await scenario('fixture_clarify', 'keyless', 'fixture', (r) => submitTrial(r, PHRASE('clarify'), 'fixture')));
    runs.push(
      await scenario(
        'mock_speech_no',
        'keyless',
        'mock_speech',
        (r) => speechTrial(r),
        true,
        () => upstream.setMockSpeechScript([PHRASE('no')]),
      ),
    );
    for (const provider of PROVIDERS) {
      upstream.reset();
      runs.push(await scenario(`provider_route_no_${provider}`, provider, 'fixture', (r) => submitTrial(r, PHRASE('no'), 'fixture')));
    }
    upstream.reset();
    runs.push(
      await scenario(
        `provider_route_no_claude_scripted_failures_${Math.round(share * 100)}pct`,
        'claude',
        'fixture',
        async (r, i) => {
          const fails = Math.floor((i + 1) * share) > Math.floor(i * share);
          upstream.script('claude', fails ? { failure: FAILURE_CYCLE[Math.floor(i * share) % FAILURE_CYCLE.length] as MockFailure } : null);
          await submitTrial(r, PHRASE('no'), 'fixture');
        },
      ),
    );
    upstream.reset();
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  const markdown = renderReport(runs);
  return { runs, markdown, loopbackRequests: loopback, blockedRequests: blocked };
}

const HARNESS_TITLE = '## PocketCap M7 harness bench';
const HUMAN_TITLE = '## PocketCap human-collected runs';

/**
 * Renders validated runs: harness runs under the harness title with the caveat(s) that match their
 * routes, human-collected runs under their own title with the human caveat. An empty list is an error.
 */
export function renderReport(runs: readonly BenchRun[]): string {
  if (!Array.isArray(runs) || runs.length === 0) throw new Error('nothing to render: the file contains zero runs');
  for (const r of runs) assertValidBenchRun(r);
  const harness = runs.filter((r) => r.collectedBy !== 'human');
  const human = runs.filter((r) => r.collectedBy === 'human');
  const out: string[] = [];
  if (harness.length > 0) {
    out.push(HARNESS_TITLE, '');
    if (harness.some((r) => r.routes !== 'keyless')) out.push(`**${HARNESS_CAVEAT}**`, '');
    if (harness.some((r) => r.routes === 'keyless')) out.push(`**${HARNESS_KEYLESS_CAVEAT}**`, '');
    out.push(...harness.map((r) => renderRunMarkdown(r)));
  }
  if (human.length > 0) {
    out.push(HUMAN_TITLE, '', `**${HUMAN_CAVEAT}**`, '', ...human.map((r) => renderRunMarkdown(r)));
  }
  return out.join('\n');
}

/** What `--render <file>` does with the parsed JSON ({runs: [...]} or one run); zero runs is an error. */
export function renderParsedRuns(parsed: unknown): string {
  const runs = (parsed as { runs?: unknown } | null)?.runs;
  const list = Array.isArray(runs) ? runs : [parsed];
  if (Array.isArray(runs) && runs.length === 0) throw new Error('nothing to render: the file contains zero runs');
  for (const r of list) assertValidBenchRun(r);
  return renderReport(list as BenchRun[]);
}

function parseArgs(argv: readonly string[]): {
  trials: number;
  out: string | null;
  mockExplainMs: number;
  mockSttMs: number;
  failureShare: number;
  render: string | null;
} {
  const out = { trials: DEFAULT_TRIALS, out: null as string | null, mockExplainMs: 0, mockSttMs: 0, failureShare: 0.3, render: null as string | null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i] as string;
    const v = argv[i + 1];
    const num = (): number => {
      const x = Number(v);
      if (v === undefined || v === '' || !Number.isFinite(x)) throw new Error(`${a} needs a number`);
      i += 1;
      return x;
    };
    if (a === '--trials') out.trials = num();
    else if (a === '--mock-explain-ms') out.mockExplainMs = num();
    else if (a === '--mock-stt-ms') out.mockSttMs = num();
    else if (a === '--failure-share') out.failureShare = num();
    else if (a === '--out' || a === '--render') {
      if (v === undefined || v === '') throw new Error(`${a} needs a path`);
      if (a === '--out') out.out = v;
      else out.render = v;
      i += 1;
    } else if (a === '--') continue;
    else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.render !== null) {
    console.log(renderParsedRuns(JSON.parse(fs.readFileSync(args.render, 'utf8')) as unknown));
    return;
  }
  const result = await runHarnessBench({
    trials: args.trials,
    mockExplainMs: args.mockExplainMs,
    mockSttMs: args.mockSttMs,
    failureShare: args.failureShare,
  });
  const outDir = args.out ?? fs.mkdtempSync(path.join(os.tmpdir(), 'pocketcap-bench-'));
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'bench-harness.json'), `${JSON.stringify({ kind: 'pocketcap-bench-harness', runs: result.runs }, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, 'bench-harness.md'), `${result.markdown}\n`);
  console.log(result.markdown);
  console.log(`\nLoopback requests: ${result.loopbackRequests}; refused non-loopback requests: ${result.blockedRequests.length}`);
  console.log(`Wrote ${path.join(outDir, 'bench-harness.json')} and ${path.join(outDir, 'bench-harness.md')}`);
  if (result.blockedRequests.length > 0) process.exit(1);
}

/** True only when run as the entry script (not when imported by a test; tests set VITEST). */
function isEntryScript(): boolean {
  if (process.env.VITEST) return false;
  if (process.argv.slice(1).some((a) => /(^|[\\/])bench\.ts$/.test(a))) return true;
  if ((process.env.npm_lifecycle_script ?? '').includes('bench.ts')) return true;
  return /(^|[\\/])vite-node(\.[cm]?js)?$/.test(process.argv[1] ?? '');
}

if (isEntryScript()) {
  main().then(
    () => process.exit(0),
    (e: unknown) => {
      console.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    },
  );
}
