/**
 * M7 result labelling, aggregation, Markdown and paired comparison (client-safe, pure).
 *
 * HONESTY: a `BenchRun` cannot be created, rendered or compared without every label. Runs made by
 * this codebase (collectedBy 'automated') can only be harness runs: this code cannot drive the
 * Even G2 glasses, the official simulator or a phone, and the harness routes are mocks. A table
 * for a harness run always carries HARNESS_CAVEAT. Nothing here claims or implies that one device
 * is faster than another.
 */
import { SUPPORTED_LOCALES } from '../contracts/index.ts';
import type { LatencyTrial } from './latency.ts';

export const BENCH_ENVIRONMENTS = [
  'node_harness',
  'browser_harness',
  'official_simulator',
  'g2_hardware',
  'phone_baseline',
] as const;
export const BENCH_ROUTES = ['keyless', 'mock', 'live'] as const;
export const BENCH_INPUT_METHODS = ['typed', 'fixture', 'mock_speech', 'live_speech', 'manual_stopwatch'] as const;
export const BENCH_COLLECTORS = ['automated', 'human'] as const;
/**
 * What a manual-stopwatch trial measures. cold_start_to_verdict (primary): clock starts with the device
 * at rest and the app closed, stops when the authoritative verdict is visible. input_end_to_verdict
 * (warm, separate): clock starts when speaking finishes or submit is tapped.
 */
export const BENCH_MEASURES = ['cold_start_to_verdict', 'input_end_to_verdict'] as const;

export type BenchEnvironment = (typeof BENCH_ENVIRONMENTS)[number];
export type BenchRoutes = (typeof BENCH_ROUTES)[number];
export type BenchInputMethod = (typeof BENCH_INPUT_METHODS)[number];
export type BenchCollector = (typeof BENCH_COLLECTORS)[number];
export type BenchMeasure = (typeof BENCH_MEASURES)[number];

const HARNESS_ENVIRONMENTS: readonly BenchEnvironment[] = ['node_harness', 'browser_harness'];

/** For harness runs whose routes are 'mock' (a mock provider or speech route was called). */
export const HARNESS_CAVEAT =
  'Harness pipeline overhead with mock routes. Not device, simulator, provider or speech latency.' as const;
/** For harness runs whose routes are 'keyless' (no provider or speech route was called). */
export const HARNESS_KEYLESS_CAVEAT =
  'Harness pipeline overhead with no provider or speech route. Not device, simulator, provider or speech latency.' as const;
export const HUMAN_CAVEAT =
  'Human-collected stopwatch or recording timings under the labels above. No superiority claim is made by this table.' as const;
export const METHOD_NOTE =
  'Median: middle value (mean of the two middle values when n is even). p95: nearest-rank, sorted[ceil(0.95 * n) - 1]. n per row is the number of timed samples behind that row\'s statistics. Error rate: trials without a card / all trials. Fallback rate: verified-facts fallbacks among trials that called a provider route.' as const;
export const MANUAL_METHOD_NOTE =
  'Median: middle value (mean of the two middle values when n is even). p95: nearest-rank, sorted[ceil(0.95 * n) - 1]. Timed n is the number of trials with a time behind that row\'s statistics. Error rate: trials marked error / all trials of the task.' as const;
export const MIN_TRIALS_PER_DEVICE_PER_TASK = 10;

/** A trial timed by a person (stopwatch or screen recording). Used only by human-collected runs. */
export interface ManualTrial {
  readonly taskId: string;
  /** 1-based repetition of this task on this device. */
  readonly repetition: number;
  /** 1 when this device was used first in the pair for this repetition, 2 when second. */
  readonly orderInPair: 1 | 2;
  /** Start = finished speaking or tapped submit; stop = authoritative verdict visible. null on error. */
  readonly elapsedMs: number | null;
  readonly error: boolean;
  readonly clarification: boolean;
}

export interface BenchRun {
  readonly schemaVersion: 1;
  readonly environment: BenchEnvironment;
  readonly routes: BenchRoutes;
  readonly deviceLabel: string;
  readonly inputMethod: BenchInputMethod;
  readonly collectedBy: BenchCollector;
  readonly collectedAtIso: string;
  readonly sampleSize: number;
  /** Which measure every manual trial of this run is (required for manual_stopwatch runs, otherwise absent). */
  readonly measure?: BenchMeasure;
  /** Optional collector notes: one short plain line, rendered as plain text under the table. */
  readonly notes?: string;
  /** Optional free-text scenario name (e.g. 'fixture_yes'). */
  readonly scenario?: string;
  /** Delays added by the mock routes themselves (not measured). Harness runs only. */
  readonly injectedMockDelay?: { readonly explainMs: number; readonly sttMs: number };
  /** menuToReadyMs per page load / controller start in this run. */
  readonly coldStartMenuToReadyMs: readonly number[];
  /** Same task list on both devices (human runs). */
  readonly taskList?: readonly string[];
  readonly trials: readonly LatencyTrial[];
  readonly manualTrials: readonly ManualTrial[];
}

const TRIAL_KEYS = [
  'trialId', 'inputSource', 'locale', 'decision', 'outcome', 'startEvent', 'inputToCardMs', 'speechEndToCardMs',
  'speechEndToTranscriptMs', 'transcriptToCardMs', 'cardToExplanationMs', 'providerRouteUsed', 'explainRoute',
  'explanationState', 'explanationSource', 'fallbackReason', 'transcriptChars', 'clipBytes', 'speechFailure',
] as const;
const MANUAL_KEYS = ['taskId', 'repetition', 'orderInPair', 'elapsedMs', 'error', 'clarification'] as const;
const RUN_KEYS = [
  'schemaVersion', 'environment', 'routes', 'deviceLabel', 'inputMethod', 'collectedBy', 'collectedAtIso', 'sampleSize',
  'measure', 'notes', 'scenario', 'injectedMockDelay', 'coldStartMenuToReadyMs', 'taskList', 'trials', 'manualTrials',
] as const;
const INTERVAL_KEYS = [
  'inputToCardMs', 'speechEndToCardMs', 'speechEndToTranscriptMs', 'transcriptToCardMs', 'cardToExplanationMs',
] as const;

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const oneOf = (list: readonly string[], v: unknown): boolean => typeof v === 'string' && list.includes(v);
const nonNegNumOrNull = (v: unknown): boolean => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0);
const nonNegIntOrNull = (v: unknown): boolean => v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 0);
const PLAIN_BAD = /[\u0000-\u001f\u007f|`]/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;
const isTaskId = (t: unknown): boolean => typeof t === 'string' && t.trim() !== '' && t.length <= 80 && !PLAIN_BAD.test(t);
const HARNESS_LABEL_BANNED = /(g2|glasses|hardware|simulat|phone)/i;

function validateTrial(t: unknown, i: number, errs: string[]): void {
  const at = `trials[${i}]`;
  if (!isObj(t)) {
    errs.push(`${at}: not an object`);
    return;
  }
  for (const k of Object.keys(t)) if (!(TRIAL_KEYS as readonly string[]).includes(k)) errs.push(`${at}: unknown field "${k}"`);
  if (!Number.isInteger(t.trialId) || (t.trialId as number) < 1) errs.push(`${at}: trialId must be a positive integer`);
  if (!oneOf(['card', 'speech_failed', 'superseded', 'not_presented'], t.outcome)) errs.push(`${at}: bad outcome`);
  if (!oneOf(['input_mark', 'first_result_view', 'shell_captured'], t.startEvent)) errs.push(`${at}: bad startEvent`);
  if (t.inputSource !== null && !oneOf(['typed', 'fixture', 'speech'], t.inputSource)) errs.push(`${at}: bad inputSource`);
  if (t.decision !== null && !oneOf(['YES', 'NO', 'CLARIFY', 'REFRESH_REQUIRED'], t.decision)) errs.push(`${at}: bad decision`);
  if (t.locale !== null && !oneOf(SUPPORTED_LOCALES, t.locale)) errs.push(`${at}: bad locale`);
  for (const k of INTERVAL_KEYS) if (!nonNegNumOrNull(t[k])) errs.push(`${at}: ${k} must be null or a finite number >= 0`);
  if (typeof t.providerRouteUsed !== 'boolean') errs.push(`${at}: providerRouteUsed must be boolean`);
  if (!oneOf(['not_applicable', 'pending', 'settled', 'superseded'], t.explanationState)) errs.push(`${at}: bad explanationState`);
  if (t.explanationSource !== null && !oneOf(['provider', 'verified_facts_fallback'], t.explanationSource)) errs.push(`${at}: bad explanationSource`);
  for (const k of ['explainRoute', 'fallbackReason', 'speechFailure'] as const) {
    if (t[k] !== null && (typeof t[k] !== 'string' || (t[k] as string).length > 200)) errs.push(`${at}: ${k} must be null or a short string`);
  }
  if (!nonNegIntOrNull(t.transcriptChars) || !nonNegIntOrNull(t.clipBytes)) errs.push(`${at}: transcriptChars/clipBytes must be null or a length`);
  const cardTimes = t.inputToCardMs !== null || t.speechEndToCardMs !== null;
  if (t.outcome === 'card' && !cardTimes) errs.push(`${at}: outcome card needs a card interval`);
  if (t.outcome !== 'card' && (cardTimes || t.cardToExplanationMs !== null)) errs.push(`${at}: a trial without a card must have no card or explanation interval`);
  if (t.cardToExplanationMs !== null && !(t.providerRouteUsed === true && t.explanationState === 'settled')) {
    errs.push(`${at}: cardToExplanationMs only for a settled provider-route result`);
  }
}

function validateManual(t: unknown, i: number, taskList: readonly unknown[], errs: string[]): void {
  const at = `manualTrials[${i}]`;
  if (!isObj(t)) {
    errs.push(`${at}: not an object`);
    return;
  }
  for (const k of Object.keys(t)) if (!(MANUAL_KEYS as readonly string[]).includes(k)) errs.push(`${at}: unknown field "${k}"`);
  if (!isTaskId(t.taskId) || !taskList.includes(t.taskId)) errs.push(`${at}: taskId must be in taskList`);
  if (!Number.isInteger(t.repetition) || (t.repetition as number) < 1) errs.push(`${at}: repetition must be a positive integer`);
  if (t.orderInPair !== 1 && t.orderInPair !== 2) errs.push(`${at}: orderInPair must be 1 or 2`);
  if (t.error !== true && t.error !== false) errs.push(`${at}: error must be boolean`);
  if (t.clarification !== true && t.clarification !== false) errs.push(`${at}: clarification must be boolean`);
  if (t.elapsedMs !== null && !(typeof t.elapsedMs === 'number' && Number.isFinite(t.elapsedMs) && t.elapsedMs > 0)) {
    errs.push(`${at}: elapsedMs must be null or a positive number`);
  }
  if (t.elapsedMs === null && t.error !== true) errs.push(`${at}: a trial without a time must be recorded as an error`);
}

/** Returns every reason the value is not an acceptable, fully labelled run (empty = valid). */
export function validateBenchRun(x: unknown): string[] {
  const errs: string[] = [];
  if (!isObj(x)) return ['run: not an object'];
  for (const k of Object.keys(x)) if (!(RUN_KEYS as readonly string[]).includes(k)) errs.push(`run: unknown field "${k}"`);
  if (x.schemaVersion !== 1) errs.push('schemaVersion must be 1');
  if (!oneOf(BENCH_ENVIRONMENTS, x.environment)) errs.push('environment label missing or unknown');
  if (!oneOf(BENCH_ROUTES, x.routes)) errs.push('routes label missing or unknown');
  if (!oneOf(BENCH_INPUT_METHODS, x.inputMethod)) errs.push('inputMethod label missing or unknown');
  if (!oneOf(BENCH_COLLECTORS, x.collectedBy)) errs.push('collectedBy label missing or unknown');
  const label = x.deviceLabel;
  if (typeof label !== 'string' || label.trim() === '') errs.push('deviceLabel is required and must be non-empty');
  else if (label.length > 120 || PLAIN_BAD.test(label)) errs.push('deviceLabel must be one short plain line without | or backticks');
  if (typeof x.collectedAtIso !== 'string' || !ISO_UTC.test(x.collectedAtIso) || Number.isNaN(Date.parse(x.collectedAtIso))) {
    errs.push('collectedAtIso must be a full ISO-8601 UTC timestamp such as 2026-01-31T09:30:00.000Z');
  }
  const trials = Array.isArray(x.trials) ? x.trials : null;
  const manual = Array.isArray(x.manualTrials) ? x.manualTrials : null;
  if (!trials) errs.push('trials must be an array');
  if (!manual) errs.push('manualTrials must be an array');
  if (!Number.isInteger(x.sampleSize) || (x.sampleSize as number) < 0) errs.push('sampleSize must be a non-negative integer');
  else if (trials && manual && x.sampleSize !== trials.length + manual.length) {
    errs.push(`sampleSize ${String(x.sampleSize)} does not match the ${trials.length + manual.length} recorded trials`);
  }
  if (!Array.isArray(x.coldStartMenuToReadyMs) || !x.coldStartMenuToReadyMs.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)) {
    errs.push('coldStartMenuToReadyMs must be an array of non-negative numbers');
  }
  if (x.scenario !== undefined && (typeof x.scenario !== 'string' || x.scenario.length > 80 || PLAIN_BAD.test(x.scenario))) {
    errs.push('scenario must be one short plain line');
  }
  if (x.notes !== undefined && (typeof x.notes !== 'string' || x.notes.length > 500 || PLAIN_BAD.test(x.notes))) {
    errs.push('notes must be a string of at most 500 characters without control characters, | or backticks');
  }
  if (x.inputMethod === 'manual_stopwatch') {
    if (!oneOf(BENCH_MEASURES, x.measure)) errs.push('measure must be cold_start_to_verdict or input_end_to_verdict for a manual_stopwatch run');
  } else if (x.measure !== undefined) {
    errs.push('measure applies to manual_stopwatch runs only');
  }

  const env = x.environment as BenchEnvironment;
  const harness = HARNESS_ENVIRONMENTS.includes(env);
  if (x.collectedBy === 'automated') {
    // This codebase cannot automate hardware, the official simulator, a phone, live routes or live speech.
    if (env === 'g2_hardware' || env === 'official_simulator' || env === 'phone_baseline') {
      errs.push(`${String(env)} cannot be collectedBy automated: this codebase cannot automate it`);
    }
    if (x.routes === 'live') errs.push('routes live cannot come from an automated run');
    if (x.inputMethod === 'live_speech') errs.push('inputMethod live_speech cannot come from an automated run');
    if (x.inputMethod === 'manual_stopwatch') errs.push('manual_stopwatch is human-collected by definition');
  }
  if (x.inputMethod === 'manual_stopwatch' && x.collectedBy !== 'human') errs.push('manual_stopwatch requires collectedBy human');
  if (harness) {
    if (x.collectedBy === 'human') errs.push('a harness environment cannot be collectedBy human');
    if (typeof label === 'string' && HARNESS_LABEL_BANNED.test(label)) {
      errs.push('a harness run must not use a device label that names glasses, G2, hardware, a simulator or a phone');
    }
    if (x.inputMethod === 'manual_stopwatch' || x.inputMethod === 'live_speech') errs.push('a harness run cannot use manual_stopwatch or live_speech');
  }
  if (x.injectedMockDelay !== undefined) {
    const d = x.injectedMockDelay;
    if (!harness) errs.push('injectedMockDelay applies to harness runs only');
    if (x.routes !== 'mock') errs.push('injectedMockDelay applies only to runs whose routes are mock (a run that calls no route has no injected delay)');
    if (
      !isObj(d) ||
      Object.keys(d).some((k) => k !== 'explainMs' && k !== 'sttMs') ||
      !nonNegNumOrNull(d.explainMs) || d.explainMs === null || !nonNegNumOrNull(d.sttMs) || d.sttMs === null
    ) {
      errs.push('injectedMockDelay must be exactly {explainMs, sttMs} with numbers >= 0');
    }
  }
  if (trials) trials.forEach((t, i) => validateTrial(t, i, errs));
  const tl = Array.isArray(x.taskList) ? x.taskList : [];
  if (x.taskList !== undefined && (!Array.isArray(x.taskList) || !x.taskList.every(isTaskId))) {
    errs.push('taskList must be an array of non-empty plain strings (at most 80 characters, no | or backticks or control characters)');
  }
  if (manual) manual.forEach((t, i) => validateManual(t, i, tl, errs));
  if (x.inputMethod === 'manual_stopwatch') {
    if (trials && trials.length > 0) errs.push('a manual_stopwatch run records manualTrials, not instrumented trials');
  } else if (manual && manual.length > 0) {
    errs.push('manualTrials are only for inputMethod manual_stopwatch');
  }
  return errs;
}

export function assertValidBenchRun(x: unknown): asserts x is BenchRun {
  const errs = validateBenchRun(x);
  if (errs.length > 0) throw new Error(`invalid bench run: ${errs.join('; ')}`);
}

/** The only supported way to make a run: validates every label and freezes the result. */
export function createBenchRun(input: Omit<BenchRun, 'schemaVersion'>): BenchRun {
  const run = { schemaVersion: 1 as const, ...input };
  assertValidBenchRun(run);
  return Object.freeze(run);
}

// ---------------------------------------------------------------- aggregation

export interface MetricStats {
  readonly n: number;
  readonly median: number | null;
  readonly p95: number | null;
  readonly min: number | null;
  readonly max: number | null;
}

/** Nearest-rank percentile of an ascending array: sorted[ceil(p * n) - 1]. */
export function nearestRank(sortedAscending: readonly number[], p: number): number | null {
  const n = sortedAscending.length;
  if (n === 0) return null;
  const rank = Math.min(n, Math.max(1, Math.ceil(p * n)));
  return sortedAscending[rank - 1] as number;
}

export function summarize(values: readonly number[]): MetricStats {
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  if (n === 0) return { n: 0, median: null, p95: null, min: null, max: null };
  const mid = n >> 1;
  const median = n % 2 === 1 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
  return { n, median, p95: nearestRank(s, 0.95), min: s[0] as number, max: s[n - 1] as number };
}

export const METRIC_NAMES = [
  'menuToReadyMs',
  'inputToCardMs',
  'speechEndToCardMs',
  'speechEndToTranscriptMs',
  'transcriptToCardMs',
  'clarificationToCardMs',
  'cardToExplanationMs',
] as const;
export type MetricName = (typeof METRIC_NAMES)[number];

export interface RunAggregate {
  readonly sampleSize: number;
  readonly metrics: Readonly<Record<MetricName, MetricStats>>;
  readonly errorTrials: number;
  /** Trials without a card / all trials; null when there are no trials. */
  readonly errorRate: number | null;
  readonly clarificationTrials: number;
  readonly clarificationRate: number | null;
  /** Provider-route trials whose explanation settled. */
  readonly providerRouteTrials: number;
  readonly fallbackTrials: number;
  readonly fallbackRate: number | null;
}

const rate = (k: number, n: number): number | null => (n === 0 ? null : k / n);
const nums = (list: ReadonlyArray<number | null>): number[] => list.filter((v): v is number => v !== null);

/**
 * Aggregates an instrumented run. `clarificationToCardMs` is the card interval of CLARIFY trials
 * (their time to the clarification card); the other card metrics cover every decision.
 */
export function aggregateRun(run: BenchRun): RunAggregate {
  assertValidBenchRun(run);
  const t = run.trials;
  const clar = t.filter((x) => x.outcome === 'card' && x.decision === 'CLARIFY');
  const providerTrials = t.filter((x) => x.providerRouteUsed && x.explanationState === 'settled');
  const fallbacks = providerTrials.filter((x) => x.explanationSource === 'verified_facts_fallback');
  const errors = t.filter((x) => x.outcome !== 'card').length;
  const clarCount = t.filter((x) => x.decision === 'CLARIFY').length;
  return {
    sampleSize: t.length,
    metrics: {
      menuToReadyMs: summarize(run.coldStartMenuToReadyMs),
      inputToCardMs: summarize(nums(t.map((x) => x.inputToCardMs))),
      speechEndToCardMs: summarize(nums(t.map((x) => x.speechEndToCardMs))),
      speechEndToTranscriptMs: summarize(nums(t.map((x) => x.speechEndToTranscriptMs))),
      transcriptToCardMs: summarize(nums(t.map((x) => x.transcriptToCardMs))),
      clarificationToCardMs: summarize(nums(clar.map((x) => x.inputToCardMs ?? x.speechEndToCardMs))),
      cardToExplanationMs: summarize(nums(t.map((x) => x.cardToExplanationMs))),
    },
    errorTrials: errors,
    errorRate: rate(errors, t.length),
    clarificationTrials: clarCount,
    clarificationRate: rate(clarCount, t.length),
    providerRouteTrials: providerTrials.length,
    fallbackTrials: fallbacks.length,
    fallbackRate: rate(fallbacks.length, providerTrials.length),
  };
}

export interface ManualTaskStats {
  readonly taskId: string;
  readonly n: number;
  /** Elapsed-time statistics over the trials that have a time. */
  readonly elapsed: MetricStats;
  readonly errorTrials: number;
  readonly errorRate: number | null;
  readonly clarificationTrials: number;
  readonly clarificationRate: number | null;
}

export function aggregateManual(run: BenchRun): ManualTaskStats[] {
  assertValidBenchRun(run);
  const tasks = run.taskList ?? [];
  return tasks.map((taskId) => {
    const ts = run.manualTrials.filter((t) => t.taskId === taskId);
    return {
      taskId,
      n: ts.length,
      elapsed: summarize(nums(ts.filter((t) => !t.error).map((t) => t.elapsedMs))),
      errorTrials: ts.filter((t) => t.error).length,
      errorRate: rate(ts.filter((t) => t.error).length, ts.length),
      clarificationTrials: ts.filter((t) => t.clarification).length,
      clarificationRate: rate(ts.filter((t) => t.clarification).length, ts.length),
    };
  });
}

// ------------------------------------------------------------------- Markdown

const fmtMs = (v: number | null): string => (v === null ? '–' : v.toFixed(2));
const fmtRate = (k: number, n: number, r: number | null): string =>
  r === null ? 'n/a (no trials)' : `${k}/${n} (${(r * 100).toFixed(1)}%)`;

const MEASURE_TEXT: Readonly<Record<BenchMeasure, string>> = {
  cold_start_to_verdict:
    'cold start to verdict: the clock starts with the device at rest and the app closed, and stops when the authoritative verdict is visible',
  input_end_to_verdict:
    'input end to verdict: the clock starts when speaking finishes or submit is tapped, and stops when the authoritative verdict is visible',
};

/** Module-private: callers must go through renderRunMarkdown, which validates the run first. */
function runHeading(run: BenchRun): string {
  const parts = [
    ...(run.scenario ? [`scenario: ${run.scenario}`] : []),
    `environment: ${run.environment}`,
    `routes: ${run.routes}`,
    `device: ${run.deviceLabel}`,
    `input: ${run.inputMethod}`,
    ...(run.measure ? [`measure: ${run.measure}`] : []),
    `collected by: ${run.collectedBy}`,
    `at: ${run.collectedAtIso}`,
    `trials=${run.sampleSize}`,
    ...(run.injectedMockDelay
      ? [`injected mock delay: explain ${run.injectedMockDelay.explainMs} ms, speech ${run.injectedMockDelay.sttMs} ms`]
      : []),
  ];
  return `### Run | ${parts.join(' | ')}`;
}

/** Caveat of a validated run: human runs get the human caveat, harness runs the one that matches their routes. */
function caveatOf(run: BenchRun): string {
  if (run.collectedBy === 'human') return HUMAN_CAVEAT;
  return run.routes === 'keyless' ? HARNESS_KEYLESS_CAVEAT : HARNESS_CAVEAT;
}

/** One Markdown table per run; refuses an invalid or unlabelled run. Harness runs always carry the caveat. */
export function renderRunMarkdown(run: BenchRun): string {
  assertValidBenchRun(run);
  const lines: string[] = [runHeading(run), ''];
  lines.push(`> ${caveatOf(run)}`, '');
  if (run.inputMethod === 'manual_stopwatch') {
    lines.push(`Measure: ${MEASURE_TEXT[run.measure as BenchMeasure]}.`, '');
    lines.push('| Task | timed n | median ms | p95 ms | min ms | max ms |', '|---|---|---|---|---|---|');
    const stats = aggregateManual(run);
    for (const s of stats) {
      const e = s.elapsed;
      lines.push(`| ${s.taskId} | ${e.n} | ${fmtMs(e.median)} | ${fmtMs(e.p95)} | ${fmtMs(e.min)} | ${fmtMs(e.max)} |`);
    }
    lines.push('');
    for (const s of stats) {
      lines.push(
        `- ${s.taskId}: trials ${s.n}; error rate ${fmtRate(s.errorTrials, s.n, s.errorRate)}; clarification rate ${fmtRate(s.clarificationTrials, s.n, s.clarificationRate)}`,
      );
    }
  } else {
    const a = aggregateRun(run);
    lines.push('| Metric | timed n | median ms | p95 ms | min ms | max ms |', '|---|---|---|---|---|---|');
    for (const m of METRIC_NAMES) {
      const s = a.metrics[m];
      lines.push(`| ${m} | ${s.n} | ${fmtMs(s.median)} | ${fmtMs(s.p95)} | ${fmtMs(s.min)} | ${fmtMs(s.max)} |`);
    }
    lines.push(
      '',
      `- Trials in this run: ${a.sampleSize}`,
      `- Error rate (no card): ${fmtRate(a.errorTrials, a.sampleSize, a.errorRate)}`,
      `- Clarification rate: ${fmtRate(a.clarificationTrials, a.sampleSize, a.clarificationRate)}`,
      `- Fallback rate (provider-route trials): ${fmtRate(a.fallbackTrials, a.providerRouteTrials, a.fallbackRate)}`,
    );
  }
  lines.push('', `_${run.inputMethod === 'manual_stopwatch' ? MANUAL_METHOD_NOTE : METHOD_NOTE}_`, '');
  if (run.notes) lines.push(`Collector notes (plain text, unverified): ${run.notes}`, '');
  return lines.join('\n');
}

// ------------------------------------------------------------ paired comparison

export class PairedComparisonRefused extends Error {
  constructor(reason: string) {
    super(`paired comparison refused: ${reason}`);
    this.name = 'PairedComparisonRefused';
  }
}

export interface PairedSide {
  /** All trials of this task on this device (errors included). */
  readonly trials: number;
  /** Trials with a time: the sample the median was computed from. */
  readonly timedN: number;
  readonly medianMs: number | null;
  readonly errorRate: number | null;
  readonly clarificationRate: number | null;
  readonly belowMinimum: boolean;
}
export interface PairedRow {
  readonly taskId: string;
  readonly measure: BenchMeasure;
  readonly phone: PairedSide;
  readonly glasses: PairedSide;
}
export interface PairedComparison {
  readonly measure: BenchMeasure;
  readonly phoneLabel: string;
  readonly glassesLabel: string;
  readonly rows: readonly PairedRow[];
}

/** Every comparison made by comparePaired (and nothing else) is registered here. */
const VERIFIED_COMPARISONS = new WeakSet<object>();

function side(s: ManualTaskStats): PairedSide {
  return {
    trials: s.n,
    timedN: s.elapsed.n,
    medianMs: s.elapsed.median,
    errorRate: s.errorRate,
    clarificationRate: s.clarificationRate,
    belowMinimum: s.elapsed.n < MIN_TRIALS_PER_DEVICE_PER_TASK,
  };
}

function hasDuplicates(list: readonly (string | number)[]): boolean {
  return new Set(list).size !== list.length;
}

/**
 * Side-by-side medians of a human-collected phone baseline and a human-collected G2 hardware run.
 * Refuses anything else, runs of different measures, duplicate tasks or repetitions, unequal task
 * lists, unequal repetitions or order metadata that does not alternate. The result is deep-frozen and
 * is the only value renderPairedMarkdown accepts.
 */
export function comparePaired(phone: unknown, glasses: unknown): PairedComparison {
  const pe = validateBenchRun(phone);
  if (pe.length > 0) throw new PairedComparisonRefused(`phone run invalid: ${pe.join('; ')}`);
  const ge = validateBenchRun(glasses);
  if (ge.length > 0) throw new PairedComparisonRefused(`glasses run invalid: ${ge.join('; ')}`);
  const p = phone as BenchRun;
  const g = glasses as BenchRun;
  if (p.environment !== 'phone_baseline') throw new PairedComparisonRefused('the first run must be environment phone_baseline');
  if (g.environment !== 'g2_hardware') throw new PairedComparisonRefused('the second run must be environment g2_hardware');
  if (p.collectedBy !== 'human' || g.collectedBy !== 'human') throw new PairedComparisonRefused('both runs must be collectedBy human');
  if (p.inputMethod !== 'manual_stopwatch' || g.inputMethod !== 'manual_stopwatch') {
    throw new PairedComparisonRefused('both runs must be manual_stopwatch runs');
  }
  if (p.measure !== g.measure || p.measure === undefined) {
    throw new PairedComparisonRefused(`the two runs measure different things (${String(p.measure)} vs ${String(g.measure)}); compare cold start with cold start and input end with input end`);
  }
  const measure = p.measure;
  const pt = p.taskList ?? [];
  const gt = g.taskList ?? [];
  if (hasDuplicates(pt) || hasDuplicates(gt)) throw new PairedComparisonRefused('a task list contains a duplicate task id');
  if (pt.length === 0 || pt.length !== gt.length || pt.some((t, i) => t !== gt[i])) {
    throw new PairedComparisonRefused('the two runs do not have the same task list');
  }
  for (const task of pt) {
    const a = p.manualTrials.filter((t) => t.taskId === task).sort((x, y) => x.repetition - y.repetition);
    const b = g.manualTrials.filter((t) => t.taskId === task).sort((x, y) => x.repetition - y.repetition);
    if (hasDuplicates(a.map((t) => t.repetition)) || hasDuplicates(b.map((t) => t.repetition))) {
      throw new PairedComparisonRefused(`task ${task}: duplicate repetition number`);
    }
    if (a.length === 0 || a.length !== b.length) throw new PairedComparisonRefused(`task ${task}: unequal or empty trial counts`);
    a.forEach((t, i) => {
      const o = b[i] as ManualTrial;
      if (t.repetition !== o.repetition) throw new PairedComparisonRefused(`task ${task}: repetitions do not line up`);
      if (t.orderInPair === o.orderInPair) throw new PairedComparisonRefused(`task ${task} repetition ${t.repetition}: both devices claim the same position in the pair`);
      const prev = a[i - 1];
      if (prev && prev.orderInPair === t.orderInPair) throw new PairedComparisonRefused(`task ${task}: order does not alternate between repetitions`);
    });
  }
  const ps = aggregateManual(p);
  const gs = aggregateManual(g);
  const rows = pt.map((taskId, i) =>
    Object.freeze({
      taskId,
      measure,
      phone: Object.freeze(side(ps[i] as ManualTaskStats)),
      glasses: Object.freeze(side(gs[i] as ManualTaskStats)),
    }),
  );
  const result: PairedComparison = Object.freeze({
    measure,
    phoneLabel: p.deviceLabel,
    glassesLabel: g.deviceLabel,
    rows: Object.freeze(rows),
  });
  VERIFIED_COMPARISONS.add(result);
  return result;
}

/** Renders only a comparison returned by comparePaired; anything else (hand-built, copied, thawed) is refused. */
export function renderPairedMarkdown(c: PairedComparison): string {
  if (typeof c !== 'object' || c === null || !VERIFIED_COMPARISONS.has(c)) {
    throw new PairedComparisonRefused('only a result returned by comparePaired can be rendered');
  }
  const pct = (r: number | null): string => (r === null ? 'n/a' : `${(r * 100).toFixed(1)}%`);
  const rate = (k: PairedSide): string => `${pct(k.errorRate)} of ${k.trials}`;
  const lines = [
    `### Paired trial | measure: ${c.measure} | phone baseline: ${c.phoneLabel} | G2 hardware: ${c.glassesLabel} | collected by: human`,
    '',
    `> ${HUMAN_CAVEAT}`,
    '',
    `Measure: ${MEASURE_TEXT[c.measure]}.`,
    '',
    '| Task | phone timed n | phone median ms | phone error rate | G2 timed n | G2 median ms | G2 error rate |',
    '|---|---|---|---|---|---|---|',
    ...c.rows.map(
      (r) =>
        `| ${r.taskId} | ${r.phone.timedN} | ${fmtMs(r.phone.medianMs)} | ${rate(r.phone)} | ${r.glasses.timedN} | ${fmtMs(r.glasses.medianMs)} | ${rate(r.glasses)} |`,
    ),
    '',
    'Medians are shown side by side. This report makes no claim that either device is faster.',
  ];
  if (c.rows.some((r) => r.phone.belowMinimum || r.glasses.belowMinimum)) {
    lines.push(`At least one cell has fewer than ${MIN_TRIALS_PER_DEVICE_PER_TASK} timed trials per device per task: too few for any claim.`);
  }
  lines.push('');
  return lines.join('\n');
}
