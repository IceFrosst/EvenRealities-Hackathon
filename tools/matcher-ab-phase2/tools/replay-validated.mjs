// Phase-2 replay: the model's predictions (e.g. from the ChatGPT-plan or any BYOK provider run) go through the SHIPPED
// deterministic validator wrapper (pocketcap/src/interpret) and then the unchanged evaluatePurchase, and are scored on the
// identical holdout, exactly like the app does for Arm B. Also scores A-hardened (the local runCheckout) for comparison.
// NO network, NO keys, NO provider.
//
// Usage: node tools/replay-validated.mjs --predictions <file> --out <dir> [--label <name>]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  REPO_POCKETCAP, aggregate, decideInterpretation, goldInterpretation, loadCorpus, loadRepoEngine, predictionFromInterp,
  runBaselineA, scoreCase, stableJson, verifyLock, LOCALES,
} from './lib.mjs';

const args = process.argv.slice(2);
const arg = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const predFile = arg('--predictions'); if (!predFile) { console.error('--predictions <file> required'); process.exit(2); }
const outDir = resolve(arg('--out') ?? 'out/validated');
const label = arg('--label') ?? 'B-validated';
verifyLock();
const corpus = loadCorpus();
const nowIso = corpus.fixedNowIso;
const engine = await loadRepoEngine();
const interpret = await import(join(REPO_POCKETCAP, 'src/interpret/index.ts'));

const oracle = new Map();
for (const c of corpus.cases) oracle.set(c.id, decideInterpretation(engine, c, goldInterpretation(c.gold), nowIso));
const scoreRows = (preds) => corpus.cases.map((c) => {
  const pred = preds.get(c.id); const goldDecision = oracle.get(c.id).decision;
  return { id: c.id, key: c.key, locale: c.locale, slice: c.slice, transcript: c.transcript, adjudicationConfidence: c.gold.adjudicationConfidence,
    gold: c.gold, goldDecision, pred, score: scoreCase(c, goldDecision, pred) };
});

const aPreds = new Map(corpus.cases.map((c) => [c.id, runBaselineA(engine, c, nowIso)]));
const aRows = scoreRows(aPreds);

const raw = JSON.parse(readFileSync(resolve(predFile), 'utf8'));
const byId = new Map((raw.predictions ?? []).map((p) => [p.id, p]));
const bPreds = new Map(); const converted = []; const missing = [];
for (const c of corpus.cases) {
  const p = byId.get(c.id);
  if (!p) missing.push(c.id);
  const modelOut = p ? Object.fromEntries(Object.entries(p).filter(([k]) => k !== 'id' && k !== 'error')) : null;
  const dto = interpret.buildEgressDto({ locale: c.locale, transcript: c.transcript, userCategoryCorrections: c.snapshot.userCategoryCorrections });
  const outcome = interpret.validateModelOutput(modelOut, {
    transcript: c.transcript, locale: c.locale, requestId: c.id, nowIso,
    allowedCategoryIds: dto.allowedCategoryIds, userCategoryCorrections: c.snapshot.userCategoryCorrections,
  });
  let interp;
  if (outcome.kind === 'INTENT') {
    const i = outcome.intent;
    interp = i.categoryConfidence === 'AMBIGUOUS'
      ? { action: 'AMBIGUOUS_CATEGORY', amountCents: i.amountCents, candidateCategoryIds: [...i.candidateCategoryIds] }
      : { action: 'RESOLVE', amountCents: i.amountCents, categoryId: i.categoryId };
  } else interp = { action: 'CLARIFY', amountCents: null };
  if (outcome.kind === 'CLARIFY' && p && p.action !== 'CLARIFY') converted.push({ id: c.id, locale: c.locale, transcript: c.transcript, modelAction: p.action, modelAmount: p.amountCents ?? null, reason: outcome.reason });
  bPreds.set(c.id, predictionFromInterp(engine, c, interp, nowIso));
}
const bRows = scoreRows(bPreds);
const aggA = aggregate(aRows), aggB = aggregate(bRows);
const brief = (m) => ({ n: m.n, decisionMatch: m.decisionMatch, exactTuple: m.exactTuple, falseYes: m.falseYes, falseNo: m.falseNo, overClarify: m.overClarify, underClarify: m.underClarify });
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'phase2-replay.json'), stableJson({
  schema: 'two-cents-matcher-ab/phase2-replay@1', label, corpusSha256: corpus.corpusSha256 ?? null, missingPredictions: missing,
  aHardened: { overall: brief(aggA.overall), firmOnly: brief(aggA.firmOnly) },
  bValidated: { overall: brief(aggB.overall), firmOnly: brief(aggB.firmOnly), byLocale: Object.fromEntries(LOCALES.map((l) => [l, brief(aggB.byLocale[l])])) },
  validatorConversions: converted,
}));
writeFileSync(join(outDir, 'B-validated.rows.json'), stableJson(bRows));
writeFileSync(join(outDir, 'A-hardened.rows.json'), stableJson(aRows));
const fmt = (m) => `${m.decisionMatch}/${m.n} decision, exact ${m.exactTuple}, falseYES ${m.falseYes}, falseNO ${m.falseNo}, over-clarify ${m.overClarify}, under-clarify ${m.underClarify}`;
console.log(`A-hardened (local):   all ${fmt(brief(aggA.overall))} | firm ${fmt(brief(aggA.firmOnly))}`);
console.log(`${label}: all ${fmt(brief(aggB.overall))} | firm ${fmt(brief(aggB.firmOnly))}`);
console.log(`validator blocked ${converted.length} model commits; missing predictions: ${missing.length}`);
for (const l of LOCALES) console.log(`  ${l}: ${fmt(brief(aggB.byLocale[l]))}`);
process.exit(aggB.overall.falseYes === 0 ? 0 : 1);
