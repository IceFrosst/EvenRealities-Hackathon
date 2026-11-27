#!/usr/bin/env node
// Live eval of the SHIPPED interpret request (same prompt/schema module as the Worker) on the blind
// matcher-ab-phase2 model-input.json (360 cases, no answers). Never reads holdout/.
//
//   node scripts/eval-holdout.mjs [--provider openai|anthropic|openrouter]   -> dry run: prints plan and REFUSES (exit 2)
//   USER_AI_KEY=... node scripts/eval-holdout.mjs --provider anthropic --live [--max-spend 0.50] [--out out/predictions.json] [--label X]
//
// --provider (default openai) picks the SAME request the Worker sends for that BYOK provider. The key comes only from the
// environment variable USER_AI_KEY (never an argument, never printed). Score each run with
// tools/matcher-ab-phase2/tools/score.mjs. --max-spend (USD, default 0.50) uses the prices pinned in BYOK.md for that provider.
//
// Writes {label, predictions:[...]} (harness format) to --out and run metrics to <out>.metrics.json.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  INTERPRET_MAX_OUTPUT_TOKENS, MODEL, OPENAI_URL, UPSTREAM_TIMEOUT_MS, buildInterpretRequest,
  extractOutputText, normalizeInterpretation,
} from '../src/shared/openai.mjs';
import {
  ANTHROPIC_MODEL, ANTHROPIC_URL, ANTHROPIC_VERSION, OPENROUTER_MODEL, OPENROUTER_URL, PRICES_USD_PER_M,
  buildAnthropicInterpret, buildOpenRouterInterpret, extractAnthropicJsonText, extractOpenRouterJsonText,
} from '../src/shared/providers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const MODEL_INPUT = resolve(HERE, '../../tools/matcher-ab-phase2/model-input.json');
export const PROVIDERS = ['openai', 'anthropic', 'openrouter'];
/** Per provider: the pinned model, URL, request builder, auth headers, reply-text extractor and usage field names. */
export const PROVIDER_SPECS = {
  openai: {
    model: MODEL, url: OPENAI_URL, build: buildInterpretRequest, extract: extractOutputText,
    headers: (key) => ({ authorization: `Bearer ${key}` }),
    usage: (u) => [Number(u.input_tokens) || 0, Number(u.output_tokens) || 0],
  },
  anthropic: {
    model: ANTHROPIC_MODEL, url: ANTHROPIC_URL, build: buildAnthropicInterpret, extract: extractAnthropicJsonText,
    headers: (key) => ({ 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION }),
    usage: (u) => [Number(u.input_tokens) || 0, Number(u.output_tokens) || 0],
  },
  openrouter: {
    model: OPENROUTER_MODEL, url: OPENROUTER_URL, build: buildOpenRouterInterpret, extract: extractOpenRouterJsonText,
    headers: (key) => ({ authorization: `Bearer ${key}` }),
    usage: (u) => [Number(u.prompt_tokens) || 0, Number(u.completion_tokens) || 0],
  },
};
// Prices: USD per 1M tokens, the ones pinned in BYOK.md (src/shared/providers.mjs). Verify before trusting cost figures.
export const PRICE_IN_PER_M = PRICES_USD_PER_M.openai.input;
export const PRICE_OUT_PER_M = PRICES_USD_PER_M.openai.output;
export const CONCURRENCY = 4;

export function parseArgs(argv) {
  const a = { live: false, provider: 'openai', maxSpend: 0.5, out: resolve(HERE, '../out/predictions.json'), label: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--live') a.live = true;
    else if (k === '--provider') a.provider = argv[++i];
    else if (k === '--max-spend') a.maxSpend = Number(argv[++i]);
    else if (k === '--out') a.out = resolve(argv[++i]);
    else if (k === '--label') a.label = argv[++i];
    else throw new Error(`unknown argument ${k}`);
  }
  if (!PROVIDERS.includes(a.provider)) throw new Error('--provider must be openai, anthropic or openrouter');
  if (a.label === null) a.label = `${PROVIDER_SPECS[a.provider].model}-backend-prompt`;
  if (!Number.isFinite(a.maxSpend) || a.maxSpend <= 0) throw new Error('--max-spend must be a positive number (USD)');
  return a;
}

export function loadRequests(path = MODEL_INPUT, provider = 'openai') {
  const build = PROVIDER_SPECS[provider].build;
  const data = JSON.parse(readFileSync(path, 'utf8'));
  return data.items.map((it) => ({
    id: it.id,
    transcript: it.transcript,
    body: build({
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
export const costUsd = (inTok, outTok, provider = 'openai') =>
  (inTok * PRICES_USD_PER_M[provider].input + outTok * PRICES_USD_PER_M[provider].output) / 1_000_000;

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

export async function runLive({ reqs, apiKey, maxSpend, provider = 'openai', fetchImpl = fetch, concurrency = CONCURRENCY }) {
  const spec = PROVIDER_SPECS[provider];
  const predictions = new Array(reqs.length);
  const latencies = [];
  let inTok = 0, outTok = 0, errors = 0, aborted = false, next = 0;
  // Reserve worst case for in-flight calls so concurrency cannot overshoot the guard.
  const worstCase = (r) => costUsd(Math.ceil(JSON.stringify(r.body).length / 3), INTERPRET_MAX_OUTPUT_TOKENS, provider);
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
        const res = await fetchImpl(spec.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...spec.headers(apiKey) },
          body: JSON.stringify(r.body),
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        });
        latencies.push(performance.now() - t0);
        if (!res.ok) throw new Error(`http ${res.status}`);
        const payload = await res.json();
        const u = payload?.usage ?? {};
        const [i1, o1] = spec.usage(u);
        inTok += i1; outTok += o1; spent += costUsd(i1, o1, provider);
        const text = spec.extract(payload);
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
  const total = costUsd(inTok, outTok, provider);
  return {
    predictions: done,
    metrics: {
      provider,
      model: spec.model,
      priceAssumptionUsdPerM: { ...PRICES_USD_PER_M[provider], note: 'pinned in BYOK.md - verify' },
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
  const reqs = loadRequests(MODEL_INPUT, args.provider);
  const estIn = estimateInputTokens(reqs);
  const worst = costUsd(estIn, reqs.length * INTERPRET_MAX_OUTPUT_TOKENS, args.provider);
  console.log(`requests: ${reqs.length} (provider ${args.provider}, concurrency ${CONCURRENCY}, model ${PROVIDER_SPECS[args.provider].model})`);
  console.log(`estimated input tokens: ~${estIn}; max output tokens: ${reqs.length * INTERPRET_MAX_OUTPUT_TOKENS}`);
  console.log(`worst-case cost: ~$${worst.toFixed(4)} at pinned $${PRICES_USD_PER_M[args.provider].input}/M in, $${PRICES_USD_PER_M[args.provider].output}/M out; guard --max-spend $${args.maxSpend}`);
  if (!args.live) {
    console.error('DRY RUN: refusing to call the API. Pass --live (and USER_AI_KEY in env) to run.');
    process.exit(2);
  }
  const apiKey = process.env.USER_AI_KEY;
  if (!apiKey) { console.error('USER_AI_KEY is not set in the environment.'); process.exit(2); }
  if (worst > args.maxSpend) { console.error(`Refusing: worst-case cost exceeds --max-spend; raise it explicitly.`); process.exit(2); }
  const { predictions, metrics } = await runLive({ reqs, apiKey, maxSpend: args.maxSpend, provider: args.provider });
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
