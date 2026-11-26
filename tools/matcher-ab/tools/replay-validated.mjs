// Stage 1 replay: (1) A-hardened = the repo's current runCheckout (local parser after Stage-1 hardening);
// (2) B-validated = results/B-Neon.predictions.json passed through the deterministic validator wrapper
// (pocketcap/src/interpret) and then the unchanged evaluatePurchase. NO network, NO keys, NO provider.
//
// The frozen Neon predictions predate `amountSpan` / `itemCategoryId` / `correctionConflict`. Documented
// relaxation (legacy mode, never used by the app): a missing span is treated as "ground against the predicted
// cents appearing in the transcript": amountCents must equal ANY price unit found in the WHOLE transcript
// (after numeral normalization) or the deterministic locale parser result. The other four gates run unchanged.
//
// Usage: node tools/replay-validated.mjs [--out results/stage1] [--baseline-rows <A-baseline.rows.json>]
//   --baseline-rows: rows of the pre-hardening baseline (score.mjs output on commit 6fcd32c) for the per-case
//   regression diff; if omitted, only the aggregate counts of results/A-baseline.metrics.json are compared.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  REPO_POCKETCAP, aggregate, decideInterpretation, goldInterpretation, loadCorpus, loadRepoEngine, predictionFromInterp,
  readJson, runBaselineA, scoreCase, stableJson, verifyLock, ROOT, LOCALES,
} from './lib.mjs';

const args = process.argv.slice(2);
const arg = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const outDir = resolve(ROOT, arg('--out') ?? 'results/stage1');
const baselineRowsFile = arg('--baseline-rows');

verifyLock();
const corpus = loadCorpus();
const nowIso = corpus.fixedNowIso;
const engine = await loadRepoEngine();
const interpret = await import(join(REPO_POCKETCAP, 'src/interpret/index.ts'));

const oracle = new Map();
for (const c of corpus.cases) oracle.set(c.id, decideInterpretation(engine, c, goldInterpretation(c.gold), nowIso));

const scoreRows = (preds) => corpus.cases.map((c) => {
  const pred = preds.get(c.id);
  const goldDecision = oracle.get(c.id).decision;
  return {
    id: c.id, key: c.key, locale: c.locale, slice: c.slice, snapshotId: c.snapshotId, transcript: c.transcript,
    adjudicationConfidence: c.gold.adjudicationConfidence, gold: c.gold, goldDecision, pred, score: scoreCase(c, goldDecision, pred),
  };
});

// ---- A-hardened (current repo runCheckout)
const aPreds = new Map(corpus.cases.map((c) => [c.id, runBaselineA(engine, c, nowIso)]));
const aRows = scoreRows(aPreds);

// ---- B-validated
const raw = JSON.parse(readFileSync(join(ROOT, 'results/B-Neon.predictions.json'), 'utf8'));
const byId = new Map(raw.predictions.map((p) => [p.id, p]));
const bPreds = new Map();
const bValidator = [];
for (const c of corpus.cases) {
  const p = byId.get(c.id);
  const modelOut = p ? Object.fromEntries(Object.entries(p).filter(([k]) => k !== 'id')) : null;
  const dto = interpret.buildEgressDto({ locale: c.locale, transcript: c.transcript, userCategoryCorrections: c.snapshot.userCategoryCorrections });
  const outcome = interpret.validateModelOutput(modelOut, {
    transcript: c.transcript, locale: c.locale, requestId: c.id, nowIso,
    allowedCategoryIds: dto.allowedCategoryIds, userCategoryCorrections: c.snapshot.userCategoryCorrections, legacyNoSpan: true,
  });
  let interp;
  if (outcome.kind === 'INTENT') {
    const i = outcome.intent;
    interp = i.categoryConfidence === 'AMBIGUOUS'
      ? { action: 'AMBIGUOUS_CATEGORY', amountCents: i.amountCents, candidateCategoryIds: [...i.candidateCategoryIds] }
      : { action: 'RESOLVE', amountCents: i.amountCents, categoryId: i.categoryId };
  } else {
    interp = { action: 'CLARIFY', amountCents: null };
  }
  const pred = predictionFromInterp(engine, c, interp, nowIso);
  if (outcome.kind === 'CLARIFY' && p && p.action !== 'CLARIFY') {
    bValidator.push({ id: c.id, locale: c.locale, transcript: c.transcript, modelAction: p.action, modelAmount: p.amountCents ?? null, reason: outcome.reason });
  }
  bPreds.set(c.id, pred);
}
const bRows = scoreRows(bPreds);

// ---- metrics + regression diffs
const brief = (m) => ({
  n: m.n, decisionMatch: m.decisionMatch, exactTuple: m.exactTuple, falseYes: m.falseYes, falseNo: m.falseNo,
  overClarify: m.overClarify, underClarify: m.underClarify,
});
const aggA = aggregate(aRows);
const aggB = aggregate(bRows);
const baseMetrics = readJson('results/A-baseline.metrics.json');
let baseRows = null;
if (baselineRowsFile) baseRows = JSON.parse(readFileSync(resolve(baselineRowsFile), 'utf8'));
const decisionRegressions = [];
const decisionFixes = [];
if (baseRows) {
  const prev = new Map(baseRows.map((r) => [r.id, r]));
  for (const r of aRows) {
    const p = prev.get(r.id);
    if (!p) continue;
    if (p.score.decisionMatch && !r.score.decisionMatch) decisionRegressions.push({ id: r.id, locale: r.locale, transcript: r.transcript, was: p.pred.decision, now: r.pred.decision, gold: r.goldDecision });
    if (!p.score.decisionMatch && r.score.decisionMatch) decisionFixes.push({ id: r.id, locale: r.locale, transcript: r.transcript, was: p.pred.decision, now: r.pred.decision });
  }
}
const zh = bRows.find((r) => r.transcript === '晚饭六块五');
const result = {
  schema: 'two-cents-matcher-ab/stage1-replay@1',
  corpusSha256: readJson('corpus.lock.json').corpusSha256,
  aBaselineFromResults: { overall: brief(baseMetrics.overall), firmOnly: brief(baseMetrics.firmOnly) },
  aHardened: { overall: brief(aggA.overall), firmOnly: brief(aggA.firmOnly), byLocale: Object.fromEntries(LOCALES.map((l) => [l, brief(aggA.byLocale[l])])) },
  bValidated: { overall: brief(aggB.overall), firmOnly: brief(aggB.firmOnly), byLocale: Object.fromEntries(LOCALES.map((l) => [l, brief(aggB.byLocale[l])])) },
  aDecisionRegressionsVsBaseline: baseRows ? decisionRegressions : 'baseline rows not supplied',
  aDecisionFixesVsBaseline: baseRows ? decisionFixes : 'baseline rows not supplied',
  bValidatorConversions: bValidator,
  zhLiuKuaiWu: zh ? { transcript: zh.transcript, bValidated: zh.pred.decision, reasonCode: zh.pred.reasonCode } : null,
  bnPerItemFalseYes: (() => { const r = aRows.find((x) => x.transcript === 'দুটো কফি প্রতিটা ৩ ইউরো'); return r ? { aHardened: r.pred.decision, gold: r.goldDecision } : null; })(),
  legacyNote: 'B-Neon predictions have no amountSpan: grounded against predicted cents appearing in the transcript (legacyNoSpan mode).',
};
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'stage1-replay.json'), stableJson(result));
writeFileSync(join(outDir, 'A-hardened.rows.json'), stableJson(aRows));
writeFileSync(join(outDir, 'B-validated.rows.json'), stableJson(bRows));
const fmt = (m) => `${m.decisionMatch}/${m.n} decision, exact ${m.exactTuple}, falseYES ${m.falseYes}, falseNO ${m.falseNo}, over-clarify ${m.overClarify}, under-clarify ${m.underClarify}`;
console.log(`A-baseline (results): all ${fmt(result.aBaselineFromResults.overall)} | firm ${fmt(result.aBaselineFromResults.firmOnly)}`);
console.log(`A-hardened:           all ${fmt(result.aHardened.overall)} | firm ${fmt(result.aHardened.firmOnly)}`);
console.log(`B-validated:          all ${fmt(result.bValidated.overall)} | firm ${fmt(result.bValidated.firmOnly)}`);
console.log(`A decision regressions vs baseline: ${baseRows ? decisionRegressions.length : 'n/a (no --baseline-rows)'}; fixes: ${baseRows ? decisionFixes.length : 'n/a'}`);
for (const r of decisionRegressions) console.log('  REGRESSION', JSON.stringify(r));
console.log(`B validator conversions to CLARIFY (model committed, validator blocked): ${bValidator.length}`);
for (const v of bValidator) console.log('  ', JSON.stringify(v));
console.log(`zh 晚饭六块五 B-validated: ${zh?.pred.decision} (${zh?.pred.reasonCode}); bn প্রতিটা A-hardened: ${result.bnPerItemFalseYes?.aHardened}`);
let fail = false;
if (aggA.overall.falseYes !== 0) { console.log('FAIL: A-hardened false YES'); fail = true; }
if (baseRows && decisionRegressions.length) { console.log('FAIL: A-hardened decision regressions'); fail = true; }
if (aggB.overall.falseYes !== 0) { console.log('FAIL: B-validated false YES'); fail = true; }
if (!zh || zh.pred.decision !== 'CLARIFY') { console.log('FAIL: zh 六块五 not CLARIFY'); fail = true; }
process.exit(fail ? 1 : 0);
