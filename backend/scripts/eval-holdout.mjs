#!/usr/bin/env node
// Live eval of the SHIPPED interpret request (same prompt/schema module as the Worker) on the blind
// matcher-ab-phase2 model-input.json (360 cases, no answers). Never reads holdout/.
//
//   node scripts/eval-holdout.mjs                 -> dry run: prints plan and REFUSES (exit 2)
//   OPENAI_API_KEY=... node scripts/eval-holdout.mjs --live [--max-spend 0.50] [--out out/predictions.json] [--label X]
//
// Writes {label, predictions:[...]} (harness format) to --out and run metrics to <out>.metrics.json.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  INTERPRET_MAX_OUTPUT_TOKENS, MODEL, OPENAI_URL, UPSTREAM_TIMEOUT_MS, buildInterpretRequest,
  extractOutputText, normalizeInterpretation,
} from '../src/shared/openai.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const MODEL_INPUT = resolve(HERE, '../../tools/matcher-ab-phase2/model-input.json');
// ASSUMPTION: published gpt-6-luna prices, USD per 1M tokens. Verify against the pricing page before trusting cost figures.
export const PRICE_IN_PER_M = 0.10;
export const PRICE_OUT_PER_M = 0.50;
export const CONCURRENCY = 4;

export function parseArgs(argv) {
  const a = { live: false, maxSpend: 0.5, out: resolve(HERE, '../out/predictions.json'), label: `${MODEL}-backend-prompt` };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--live') a.live = true;
    else if (k === '--max-spend') a.maxSpend = Number(argv[++i]);
    else if (k === '--out') a.out = resolve(argv[++i]);
    else if (k === '--label') a.label = argv[++i];
    else throw new Error(`unknown argument ${k}`);
  }
  if (!Number.isFinite(a.maxSpend) || a.maxSpend <= 0) throw new Error('--max-spend must be a positive number (USD)');
  return a;
}

export function loadRequests(path = MODEL_INPUT) {
  const data = JSON.parse(readFileSync(path, 'utf8'));
  return data.items.map((it) => ({
    id: it.id,
    transcript: it.transcript,
    body: buildInterpretRequest({
      locale: it.locale,
      transcript: it.transcript,
      allowedCategoryIds: data.allowedCategoryIds,
      userCategoryCorrections: (it.userCategoryCorrections ?? []).map((c) => ({
        phraseNormalized: String(c.phraseNormalized ?? c.phrase).trim().toLowerCase(),
        categoryId: c.categoryId,
        updatedAtIso: c.updatedAtIso,
      })),
    }),
    allowed: data.allowedCategoryIds,
  }));
}

/** Rough token estimate (ASSUMPTION: ~1 token per 3 chars of request JSON; multilingual text may be higher). */
export const estimateInputTokens = (reqs) => reqs.reduce((s, r) => s + Math.ceil(JSON.stringify(r.body).length / 3), 0);
export const costUsd = (inTok, outTok) => (inTok * PRICE_IN_PER_M + outTok * PRICE_OUT_PER_M) / 1_000_000;

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] : null);

export function toPrediction(id, n) {
  if (!n.ok) return { id, action: 'CLARIFY', amountCents: null, amountSpan: null, error: n.error };
  const v = n.value;
  return {
    id,
    action: v.action,
    amountCents: v.amountCents ?? null,
    amountSpan: v.amountSpan ?? null,
    ...(v.categoryId ? { categoryId: v.categoryId } : {}),
    ...(v.candidateCategoryIds ? { candidateCategoryIds: v.candidateCategoryIds } : {}),
    ...(v.itemCategoryId ? { itemCategoryId: v.itemCategoryId } : {}),
    ...(v.correctionConflict ? { correctionConflict: true } : {}),
    ...(v.clarifyReason ? { clarifyReason: v.clarifyReason } : {}),
  };
}

export async function runLive({ reqs, apiKey, maxSpend, fetchImpl = fetch, concurrency = CONCURRENCY }) {
  const predictions = new Array(reqs.length);
  const latencies = [];
  let inTok = 0, outTok = 0, errors = 0, aborted = false, next = 0;
  // Reserve worst case for in-flight calls so concurrency cannot overshoot the guard.
  const worstCase = (r) => costUsd(Math.ceil(JSON.stringify(r.body).length / 3), INTERPRET_MAX_OUTPUT_TOKENS);
  let spent = 0, reserved = 0;

  async function worker() {
    while (!aborted) {
      const i = next++;
      if (i >= reqs.length) return;
      const r = reqs[i];
      const wc = worstCase(r);
      if (spent + reserved + wc > maxSpend) { aborted = true; return; }
      reserved += wc;
      const t0 = performance.now();
      try {
        const res = await fetchImpl(OPENAI_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
          body: JSON.stringify(r.body),
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        });
        latencies.push(performance.now() - t0);
        if (!res.ok) throw new Error(`http ${res.status}`);
        const payload = await res.json();
        const u = payload?.usage ?? {};
        const i1 = Number(u.input_tokens) || 0, o1 = Number(u.output_tokens) || 0;
        inTok += i1; outTok += o1; spent += costUsd(i1, o1);
        const text = extractOutputText(payload);
        if (text === null) throw new Error('no output text');
        predictions[i] = toPrediction(r.id, normalizeInterpretation(JSON.parse(text), r.transcript, r.allowed));
      } catch (e) {
        errors++;
        predictions[i] = { id: r.id, action: 'CLARIFY', amountCents: null, amountSpan: null, error: String(e?.message ?? e).slice(0, 60) };
      } finally {
        reserved -= wc;
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));

  const done = predictions.filter(Boolean);
  const lat = [...latencies].sort((a, b) => a - b);
  const total = costUsd(inTok, outTok);
  return {
    predictions: done,
    metrics: {
      model: MODEL,
      priceAssumptionUsdPerM: { input: PRICE_IN_PER_M, output: PRICE_OUT_PER_M, note: 'ASSUMPTION - verify' },
      requested: reqs.length,
      completed: done.length,
      errors,
      abortedBySpendGuard: aborted,
      latencyMs: { p50: pct(lat, 50), p95: pct(lat, 95) },
      usage: { inputTokens: inTok, outputTokens: outTok },
      costUsd: { total: total, perCheck: done.length ? total / done.length : null },
    },
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const reqs = loadRequests();
  const estIn = estimateInputTokens(reqs);
  const worst = costUsd(estIn, reqs.length * INTERPRET_MAX_OUTPUT_TOKENS);
  console.log(`requests: ${reqs.length} (concurrency ${CONCURRENCY}, model ${MODEL})`);
  console.log(`estimated input tokens: ~${estIn}; max output tokens: ${reqs.length * INTERPRET_MAX_OUTPUT_TOKENS}`);
  console.log(`worst-case cost: ~$${worst.toFixed(4)} at assumed $${PRICE_IN_PER_M}/M in, $${PRICE_OUT_PER_M}/M out; guard --max-spend $${args.maxSpend}`);
  if (!args.live) {
    console.error('DRY RUN: refusing to call the API. Pass --live (and OPENAI_API_KEY in env) to run.');
    process.exit(2);
  }
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) { console.error('OPENAI_API_KEY is not set in the environment.'); process.exit(2); }
  if (worst > args.maxSpend) { console.error(`Refusing: worst-case cost exceeds --max-spend; raise it explicitly.`); process.exit(2); }
  const { predictions, metrics } = await runLive({ reqs, apiKey, maxSpend: args.maxSpend });
  mkdirSync(dirname(args.out), { recursive: true });
  writeFileSync(args.out, JSON.stringify({ label: args.label, predictions }, null, 2) + '\n');
  writeFileSync(`${args.out}.metrics.json`, JSON.stringify(metrics, null, 2) + '\n');
  console.log(JSON.stringify(metrics, null, 2));
  console.log(`wrote ${predictions.length} predictions to ${args.out}`);
  if (metrics.abortedBySpendGuard || metrics.completed < metrics.requested) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(1); });
}
