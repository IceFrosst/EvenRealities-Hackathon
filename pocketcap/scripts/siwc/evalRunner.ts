/**
 * Phase-2 interpreter holdout through the plan token. Same request builder (buildInterpretRequest via
 * backend/scripts/eval-holdout.mjs loadRequests), same output normaliser and the SAME predictions format
 * as the API-key eval: { label, predictions: [...] }. Sequential or concurrency 2, no retries.
 */
import { normalizeInterpretation } from '../../../backend/src/shared/openai.mjs';
import { loadRequests, toPrediction, type HoldoutRequest } from '../../../backend/scripts/eval-holdout.mjs';
import { STOP_STATUSES, planBody, type Responses } from './responses.ts';

export { loadRequests };
export interface CaseRecord { id: string; status: string; latencyMs: number }
export interface EvalMetrics {
  model: string; requested: number; attempted: number; valid: number; invalidOutput: number;
  failures: Record<string, number>; stoppedBy: string | null; concurrency: number;
  latencyMs: { p50: number | null; p95: number | null; max: number | null }; wallSeconds: number; cases: CaseRecord[];
}
const pct = (sorted: number[], p: number) => sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!) : null;

export async function runEval(o: { reqs: HoldoutRequest[]; responses: Responses; model: string; concurrency: 1 | 2; timeoutMs: number;
  now?: () => number; onCase?: (done: number, total: number, rec: CaseRecord) => void }): Promise<{ predictions: Record<string, unknown>[]; metrics: EvalMetrics }> {
  const now = o.now ?? (() => performance.now());
  const slots: (Record<string, unknown> | undefined)[] = new Array(o.reqs.length);
  const cases: CaseRecord[] = [];
  const failures: Record<string, number> = {};
  let next = 0, valid = 0, invalidOutput = 0, stoppedBy: string | null = null, finished = 0;
  const start = now();
  async function worker() {
    while (stoppedBy === null) {
      const i = next++;
      if (i >= o.reqs.length) return;
      const r = o.reqs[i]!;
      const t0 = now();
      const res = await o.responses.complete(model => planBody(r.body, model), { model: o.model, deadlineMs: o.timeoutMs });
      const latencyMs = Math.round(now() - t0);
      let status: string = res.status;
      if (res.status === 'completed') {
        let normalized: { ok: true; value: Record<string, any> } | { ok: false; error: string };
        try { normalized = normalizeInterpretation(JSON.parse(res.text), r.transcript, r.allowed) as typeof normalized; }
        catch { normalized = { ok: false, error: 'bad json' }; }
        slots[i] = toPrediction(r.id, normalized);
        if (normalized.ok) valid++; else { invalidOutput++; status = 'invalid_output'; }
      } else if (STOP_STATUSES.includes(res.status)) {
        stoppedBy ??= res.status; failures[res.status] = (failures[res.status] ?? 0) + 1; // case not recorded: it was never answered
      } else {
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
    wallSeconds: Math.round((now() - start) / 100) / 10, cases } };
}

export function formatSummary(m: EvalMetrics, out: string): string {
  const failed = Object.entries(m.failures).map(([k, v]) => `${k}=${v}`).join(', ') || 'none';
  return [
    '--- ChatGPT-plan holdout eval summary ---',
    `model: ${m.model}   concurrency: ${m.concurrency}   wall: ${m.wallSeconds}s`,
    `requested ${m.requested} | attempted ${m.attempted} | valid ${m.valid} | invalid output ${m.invalidOutput} | failures: ${failed}`,
    `latency ms: p50 ${m.latencyMs.p50 ?? '-'}  p95 ${m.latencyMs.p95 ?? '-'}  max ${m.latencyMs.max ?? '-'}`,
    m.stoppedBy ? `STOPPED EARLY on "${m.stoppedBy}" (auth, plan, route or capability problem). No retry was made. Check ChatGPT Settings > Usage.` : 'Ran to the end of the list.',
    m.valid === m.requested ? 'All cases produced a valid interpretation.' : 'INCOMPLETE or partly invalid: the predictions file holds only attempted cases.',
    `predictions: ${out}   metrics: ${out}.metrics.json`,
    'Next: node tools/matcher-ab-phase2/tools/score.mjs --out <dir> --predictions <file> --label <name>',
  ].join('\n');
}
