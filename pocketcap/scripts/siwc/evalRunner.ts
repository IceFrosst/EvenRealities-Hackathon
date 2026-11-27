/**
 * Phase-2 interpreter holdout through the plan token. Same request builder (buildInterpretRequest via
 * backend/scripts/eval-holdout.mjs loadRequests), same output normaliser and the SAME predictions format
 * as the API-key eval: { label, predictions: [...] }. Sequential or concurrency 2, no retries.
 */
import { normalizeInterpretation } from '../../../backend/src/shared/openai.mjs';
import { loadRequests, toPrediction, type HoldoutRequest } from '../../../backend/scripts/eval-holdout.mjs';
import { STOP_STATUSES, planBody, type Diagnostic, type Responses } from './responses.ts';

export { loadRequests };
export interface CaseRecord { id: string; status: string; latencyMs: number }
export interface EvalMetrics {
  model: string; requested: number; attempted: number; valid: number; invalidOutput: number;
  failures: Record<string, number>; stoppedBy: string | null; concurrency: number;
  latencyMs: { p50: number | null; p95: number | null; max: number | null }; wallSeconds: number; cases: CaseRecord[];
  stage?: Stage; catalogModels?: string[]; error?: { status: string } & Diagnostic;
}
export type Stage = 'signin' | 'discover_model' | 'responses' | 'interrupted' | 'done';
const pct = (sorted: number[], p: number) => sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!) : null;

export async function runEval(o: { reqs: HoldoutRequest[]; responses: Responses; model: string; concurrency: 1 | 2; timeoutMs: number;
  now?: () => number; onCase?: (done: number, total: number, rec: CaseRecord) => void }): Promise<{ predictions: Record<string, unknown>[]; metrics: EvalMetrics }> {
  const now = o.now ?? (() => performance.now());
  const slots: (Record<string, unknown> | undefined)[] = new Array(o.reqs.length);
  const cases: CaseRecord[] = [];
  const failures: Record<string, number> = {};
  let lastError: ({ status: string } & Diagnostic) | undefined;
  let next = 0, valid = 0, invalidOutput = 0, stoppedBy: string | null = null, finished = 0;
  const start = now();
  async function worker() {
    while (stoppedBy === null) {
      const i = next++;
      if (i >= o.reqs.length) return;
      const r = o.reqs[i]!;
      const t0 = now();
      let diag: Diagnostic = {};
      const res = await o.responses.complete(model => planBody(r.body, model), { model: o.model, deadlineMs: o.timeoutMs, onDiagnostic: x => { diag = x; } });
      const latencyMs = Math.round(now() - t0);
      let status: string = res.status;
      if (res.status === 'completed') {
        let normalized: { ok: true; value: Record<string, any> } | { ok: false; error: string };
        try { normalized = normalizeInterpretation(JSON.parse(res.text), r.transcript, r.allowed) as typeof normalized; }
        catch { normalized = { ok: false, error: 'bad json' }; }
        slots[i] = toPrediction(r.id, normalized);
        if (normalized.ok) valid++; else { invalidOutput++; status = 'invalid_output'; }
      } else if (STOP_STATUSES.includes(res.status)) {
        if (stoppedBy === null) lastError = { status: res.status, ...diag };
        stoppedBy ??= res.status; failures[res.status] = (failures[res.status] ?? 0) + 1; // case not recorded: it was never answered
      } else {
        lastError ??= { status: res.status, ...diag };
        failures[res.status] = (failures[res.status] ?? 0) + 1;
        slots[i] = toPrediction(r.id, { ok: false, error: res.status });
      }
      const rec = { id: r.id, status, latencyMs }; cases.push(rec); o.onCase?.(++finished, o.reqs.length, rec);
    }
  }
  await Promise.all(Array.from({ length: o.concurrency }, worker));
  const lat = cases.map(c => c.latencyMs).sort((a, b) => a - b);
  return { predictions: slots.filter((p): p is Record<string, unknown> => p !== undefined), metrics: {
    model: o.model, requested: o.reqs.length, attempted: cases.length, valid, invalidOutput, failures, stoppedBy, concurrency: o.concurrency,
    latencyMs: { p50: pct(lat, 50), p95: pct(lat, 95), max: lat.length ? lat[lat.length - 1]! : null },
    wallSeconds: Math.round((now() - start) / 100) / 10, cases,
    stage: 'done' as Stage, ...(lastError ? { error: lastError } : {}) } };
}

export function formatSummary(m: EvalMetrics, out: string): string {
  const failed = Object.entries(m.failures).map(([k, v]) => `${k}=${v}`).join(', ') || 'none';
  return [
    '--- ChatGPT-plan holdout eval summary ---',
    `model: ${m.model}   concurrency: ${m.concurrency}   wall: ${m.wallSeconds}s`,
    `requested ${m.requested} | attempted ${m.attempted} | valid ${m.valid} | invalid output ${m.invalidOutput} | failures: ${failed}`,
    `latency ms: p50 ${m.latencyMs.p50 ?? '-'}  p95 ${m.latencyMs.p95 ?? '-'}  max ${m.latencyMs.max ?? '-'}`,
    m.stoppedBy ? `STOPPED EARLY on "${m.stoppedBy}". No retry was made. ${stopHint(m.stoppedBy, m.error)}` : 'Ran to the end of the list.',
    m.valid === m.requested ? 'All cases produced a valid interpretation.' : 'INCOMPLETE or partly invalid: the predictions file holds only attempted cases.',
    `predictions: ${out}   metrics: ${out}.metrics.json`,
    'Next: node tools/matcher-ab-phase2/tools/score.mjs --out <dir> --predictions <file> --label <name>',
  ].join('\n');
}

/** One actionable hint per stop reason (never claims a quota problem for other causes). */
export function stopHint(reason: string, e?: Diagnostic): string {
  switch (reason) {
    case 'quota': return 'Plan allowance or credits look exhausted: check ChatGPT Settings > Usage.';
    case 'unsupported': return `The route or model rejected the request (code=${e?.errorCode ?? '-'} param=${e?.errorParam ?? '-'}): try another listed model with --model <slug>.`;
    case 'forbidden': return `Access was refused (code=${e?.errorCode ?? '-'}): the region, plan, workspace or route is not eligible.`;
    case 'reauth': return 'The sign-in was rejected: run the command again and sign in again.';
    case 'disconnected': return 'The session ended during the run: run the command again.';
    default: return 'See the metrics file for the diagnostic.';
  }
}

const f = (v: unknown) => v === undefined || v === null || v === '' ? '-' : String(v);
/** The single unambiguous last line. Only allowlisted, sanitised values; no upstream text. */
export function resultLine(o: { metrics: EvalMetrics; predictions: Record<string, any>[]; file: string }): string {
  const m = o.metrics;
  if (m.stage === 'done' && !m.error && !m.stoppedBy && m.valid === m.requested) {
    if (m.requested === 1) {
      const p = o.predictions[0] ?? {};
      return `RESULT: ok | model=${m.model} | latency=${f(m.latencyMs.max)}ms | ${f(p.id)}: action=${f(p.action)} amountCents=${f(p.amountCents)} categoryId=${f(p.categoryId)} clarifyReason=${f(p.clarifyReason)} | out=${o.file}`;
    }
    return `RESULT: ok | model=${m.model} | valid=${m.valid}/${m.requested} | p50=${f(m.latencyMs.p50)}ms | out=${o.file}`;
  }
  if (m.stage === 'done' && !m.stoppedBy && m.valid > 0 && !m.error) return `RESULT: partial | model=${m.model} | valid=${m.valid}/${m.requested} | p50=${f(m.latencyMs.p50)}ms | out=${o.file}`;
  const e = m.error;
  return `RESULT: failed | stage=${f(m.stage)} | status=${f(e?.status ?? m.stoppedBy ?? (m.valid < m.requested ? 'invalid_output' : undefined))} | http=${f(e?.httpStatus)} | error=${f(e?.errorCode)} | param=${f(e?.errorParam)} | request-id=${f(e?.requestId)} | reason=${f(e?.reason)} | metrics=${o.file}.metrics.json`;
}

/** Metrics for a run that ended before or outside runEval. */
export function failureMetrics(o: { stage: Stage; model?: string; requested: number; concurrency: number; status: string; diagnostic?: Diagnostic; catalogModels?: string[] }): EvalMetrics {
  return { model: o.model ?? '-', requested: o.requested, attempted: 0, valid: 0, invalidOutput: 0, failures: {}, stoppedBy: null, concurrency: o.concurrency,
    latencyMs: { p50: null, p95: null, max: null }, wallSeconds: 0, cases: [], stage: o.stage,
    ...(o.catalogModels ? { catalogModels: o.catalogModels } : {}), error: { status: o.status, ...o.diagnostic } };
}
