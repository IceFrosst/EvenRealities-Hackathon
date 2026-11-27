/**
 * Post-confirmation flow of the owner-run eval: sign-in outcome -> model discovery -> requests -> files -> disconnect -> RESULT.
 * Every exit path (including sign-in failure, discovery failure, errors and SIGINT) writes the predictions file and the
 * metrics/diagnostic file, disconnects, then prints exactly one RESULT line last. Only sanitised values are written or printed.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Diagnostic, Responses } from './responses.ts';
import { failureMetrics, formatSummary, resultLine, runEval, type EvalMetrics, type Stage } from './evalRunner.ts';
import type { HoldoutRequest } from '../../../backend/scripts/eval-holdout.mjs';

export interface SessionOptions {
  responses: Pick<Responses, 'discoverModel' | 'complete'>;
  signIn: () => Promise<string>;
  disconnect: () => Promise<void>;
  reqs: HoldoutRequest[]; out: string; requestedModel?: string; concurrency: 1 | 2; timeoutMs: number;
  log: (line: string) => void; print: (line: string) => void;
  /** Registers the interrupt callback (SIGINT); returns an unregister function. */
  onInterrupt?: (fn: () => void) => () => void;
}

/** Returns the process exit code: 0 only when every case produced a valid interpretation. */
export async function runSession(o: SessionOptions): Promise<number> {
  const preds: Record<string, unknown>[] = [];
  let model: string | undefined, catalog: string[] | undefined, stage: Stage = 'signin', finalized = false;
  const fail = (status: string, diagnostic?: Diagnostic): EvalMetrics => failureMetrics({ stage, model, requested: o.reqs.length, concurrency: o.concurrency, status, diagnostic, catalogModels: catalog });
  const finish = async (metrics: EvalMetrics, predictions: Record<string, unknown>[]): Promise<number> => {
    if (finalized) return 1;
    finalized = true;
    try {
      writeFileSync0(o.out, { label: `${model ?? 'unknown'}-siwc-plan`, predictions }, metrics);
    } catch (e) { o.log(`Could not write the output files: reason=${(e as NodeJS.ErrnoException)?.code ?? 'error'}.`); }
    if (metrics.stage === 'done') o.print('\n' + formatSummary(metrics, o.out));
    try { await o.disconnect(); } catch { o.log('Disconnect raised an error: reason=disconnect-error.'); }
    o.print(resultLine({ metrics, predictions: predictions as Record<string, any>[], file: o.out }));
    return metrics.stage === 'done' && !metrics.error && !metrics.stoppedBy && metrics.valid === metrics.requested ? 0 : 1;
  };
  let interrupt!: () => void;
  const interrupted = new Promise<number>(res => { interrupt = () => { o.log('Interrupted: disconnecting and writing the files.'); stage = 'interrupted'; void finish(fail('interrupted', { reason: 'sigint' }), preds).then(res); }; });
  const unregister = o.onInterrupt?.(interrupt);
  const work = async (): Promise<number> => {
    let outcome: string;
    try { outcome = await o.signIn(); } catch { return finish(fail('failed', { reason: 'signin-error' }), preds); }
    if (outcome !== 'ready') { o.print(`Sign-in did not complete (${outcome}). Nothing was sent.`); return finish(fail(outcome, { reason: `signin-${outcome}` }), preds); }
    stage = 'discover_model';
    o.log('Discovering model… (up to 10 s)');
    const found = await o.responses.discoverModel();
    if (found.status !== 'ok') { o.print(`Model discovery failed (${found.status}). Nothing else was sent.`); return finish(fail(found.status, found.diagnostic), preds); }
    catalog = found.models;
    o.log(`Account models (visibility=list): ${found.models.join(', ')}`);
    if (o.requestedModel !== undefined && !found.models.includes(o.requestedModel)) {
      o.print(`--model ${o.requestedModel} is not in this account's list. Nothing else was sent.`);
      return finish(fail('unavailable', { reason: 'model-not-in-catalog' }), preds);
    }
    model = o.requestedModel ?? found.model;
    o.log(`Using model: ${model}`);
    stage = 'responses';
    o.log(`Sending request 1/${o.reqs.length}…`);
    const { predictions, metrics } = await runEval({ reqs: o.reqs, responses: o.responses as Responses, model, concurrency: o.concurrency, timeoutMs: o.timeoutMs,
      onCase: (n, total, rec) => { if (n % 10 === 0 || n === total || rec.status !== 'completed') o.log(`${n}/${total} ${rec.id} ${rec.status} ${rec.latencyMs} ms`); } });
    return finish({ ...metrics, catalogModels: catalog }, predictions);
  };
  try {
    return await Promise.race([work().catch(() => finish(fail('failed', { reason: 'exception' }), preds)), interrupted]);
  } finally { unregister?.(); }
}

function writeFileSync0(out: string, body: unknown, metrics: EvalMetrics) {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(body, null, 2) + '\n');
  writeFileSync(`${out}.metrics.json`, JSON.stringify(metrics, null, 2) + '\n');
}
