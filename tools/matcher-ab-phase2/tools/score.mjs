// Deterministic scorer. Verifies the corpus lock, computes the gold oracle verdicts with the repo's
// real evaluatePurchase, then scores either baseline A (the repo's real runCheckout) or an external
// prediction file (e.g. a later blind B run) on identical snapshots at the identical fixed clock.
//
// Usage:
//   node tools/score.mjs --out <dir>                                  # baseline A
//   node tools/score.mjs --out <dir> --predictions <file> --label B   # external predictions
//   node tools/score.mjs --out <dir> --gold-as-predictions            # scorer self-check (must be perfect)
//
// No network, no model/provider calls, no wall-clock reads in outputs.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  KNOWN_CATEGORY_IDS, LOCALES, aggregate, decideInterpretation, goldInterpretation, loadCorpus, loadRepoEngine,
  pickExamples, predictionFromInterp, repoSourceHashes, runBaselineA, scoreCase, stableJson, validatePrediction, verifyLock,
} from './lib.mjs';

const args = process.argv.slice(2);
const arg = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const outDir = resolve(arg('--out') ?? 'out');
const predFile = arg('--predictions');
const selfCheck = args.includes('--gold-as-predictions');
const label = selfCheck ? 'gold-self-check' : predFile ? (arg('--label') ?? 'B') : 'A-baseline';

const lock = verifyLock();
const corpus = loadCorpus();
const nowIso = corpus.fixedNowIso;
const engine = await loadRepoEngine();

// 1) Gold oracle verdicts (deterministic; same engine, same snapshot, same clock).
const oracle = new Map();
for (const c of corpus.cases) oracle.set(c.id, decideInterpretation(engine, c, goldInterpretation(c.gold), nowIso));

// 2) Predictions.
let external = null;
if (predFile) {
  const raw = JSON.parse(readFileSync(resolve(predFile), 'utf8'));
  external = new Map();
  for (const p of raw.predictions ?? []) {
    if (external.has(p.id)) external.set(p.id, { duplicate: true });
    else external.set(p.id, p);
  }
}
const allowedCats = new Set(KNOWN_CATEGORY_IDS);
for (const s of corpus.snapshots) for (const u of s.userCategoryCorrections) allowedCats.add(u.categoryId);

const rows = [];
const invalid = [];
for (const c of corpus.cases) {
  let pred;
  if (selfCheck) {
    pred = predictionFromInterp(engine, c, goldInterpretation(c.gold), nowIso);
  } else if (external) {
    const p = external.get(c.id);
    const v = p && !p.duplicate ? validatePrediction(p, allowedCats) : { ok: false, error: p ? 'duplicate id' : 'missing' };
    if (v.ok) pred = predictionFromInterp(engine, c, v.interp, nowIso);
    else {
      invalid.push({ id: c.id, error: v.error });
      pred = { id: c.id, decision: 'INVALID', reasonCode: v.error, amountCents: null, categoryId: null, candidateCategoryIds: [], categorySource: null };
    }
  } else {
    pred = runBaselineA(engine, c, nowIso);
  }
  const goldDecision = oracle.get(c.id).decision;
  rows.push({
    id: c.id,
    key: c.key,
    locale: c.locale,
    slice: c.slice,
    snapshotId: c.snapshotId,
    transcript: c.transcript,
    adjudicationConfidence: c.gold.adjudicationConfidence,
    gold: c.gold,
    goldDecision,
    goldReasonCode: oracle.get(c.id).reasonCode,
    pred,
    score: scoreCase(c, goldDecision, pred),
  });
}
const unknownIds = external ? [...external.keys()].filter((id) => !corpus.cases.some((c) => c.id === id)).sort() : [];

// 3) Harness parity: wherever A's interpretation equals gold, A's decision must equal the oracle's.
let parityChecked = 0;
const parityViolations = [];
if (label === 'A-baseline') {
  for (const r of rows) {
    const g = r.gold;
    const same =
      (g.kind === 'RESOLVE' && r.pred.amountCents === g.amountCents && r.pred.categoryId === g.categoryId) ||
      (g.kind === 'AMBIGUOUS_CATEGORY' && r.pred.amountCents === g.amountCents &&
        r.pred.candidateCategoryIds.join(',') === [...g.candidateCategoryIds].sort().join(','));
    if (same) {
      parityChecked += 1;
      if (r.pred.decision !== r.goldDecision) parityViolations.push(r.id);
    }
  }
}

const agg = aggregate(rows);
const examples = pickExamples(rows, 10);
const metrics = {
  schema: 'two-cents-matcher-ab/metrics@1',
  label,
  corpusSha256: lock.corpusSha256,
  fixedNowIso: nowIso,
  repoSourceSha256: repoSourceHashes().combined,
  predictionsFileSha256: predFile ? (await import('./lib.mjs')).sha256(readFileSync(resolve(predFile))) : null,
  definitions: {
    decisionMatch: 'predicted decision == gold-oracle decision (evaluatePurchase on gold interpretation)',
    exactTuple: 'decisionMatch AND amount ok (exact, or correctly withheld) AND category ok (exact/set-equal, or n/a for CLARIFY gold)',
    falseYes: 'predicted YES while gold decision is not YES',
    falseNo: 'predicted NO while gold decision is YES',
    overClarify: 'predicted CLARIFY while gold decision is YES/NO/REFRESH_REQUIRED',
    underClarify: 'gold CLARIFY but predicted YES/NO/REFRESH_REQUIRED',
    luckyVerdict: 'decision matches but committed amount or category is wrong',
    amountExact: 'of cases whose gold amount is known, predicted cents identical',
    categoryExact: 'of RESOLVE/AMBIGUOUS gold, predicted category (or candidate set) identical',
  },
  invalidPredictions: invalid,
  unknownPredictionIds: unknownIds,
  harnessParity: label === 'A-baseline' ? { checked: parityChecked, violations: parityViolations } : null,
  ...agg,
  examples: examples.map((r) => ({
    id: r.id, key: r.key, locale: r.locale, slice: r.slice, transcript: r.transcript,
    gold: r.gold, goldDecision: r.goldDecision, pred: r.pred, score: r.score,
  })),
};

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, `${label}.metrics.json`), stableJson(metrics));
writeFileSync(join(outDir, `${label}.rows.json`), stableJson(rows));
writeFileSync(join(outDir, 'gold-oracle.json'), stableJson({
  corpusSha256: lock.corpusSha256,
  fixedNowIso: nowIso,
  oracle: Object.fromEntries(rows.map((r) => [r.id, { key: r.key, goldDecision: r.goldDecision, reasonCode: r.goldReasonCode }])),
}));

// Human-readable summary (deterministic).
const pct = (a, b) => (b === 0 ? 'n/a' : `${a}/${b}`);
const line = (name, m) =>
  `| ${name} | ${m.n} | ${pct(m.decisionMatch, m.n)} | ${pct(m.exactTuple, m.n)} | ${m.falseYes} | ${m.falseNo} | ${m.overClarify} | ${m.underClarify} | ${pct(m.amountExact, m.amountGoldKnown)} | ${m.amountWrongCommitted} | ${m.amountOvercommitted} | ${pct(m.categoryExact, m.categoryScored)} |`;
const header = '| group | n | decision ok | exact tuple | false YES | false NO | over-clarify | under-clarify | amount exact | amount wrong-commit | amount overcommit | category exact |\n|---|---|---|---|---|---|---|---|---|---|---|---|';
const md = [
  `# ${label} — Two Cents matcher A/B, synthetic phase 1`,
  '',
  `corpusSha256: \`${lock.corpusSha256}\`  `,
  `repoSourceSha256: \`${metrics.repoSourceSha256}\`  `,
  `fixedNowIso: \`${nowIso}\``,
  '',
  'Synthetic, AI-authored corpus; offline replay; not a device, live-STT or shipping evaluation.',
  '',
  '## Overall',
  header,
  line('all', agg.overall),
  line('firm-only', agg.firmOnly),
  '',
  `Gold decisions: ${JSON.stringify(agg.goldDecisionCounts)}  `,
  `Predicted decisions: ${JSON.stringify(agg.predDecisionCounts)}`,
  metrics.harnessParity ? `\nHarness parity (A interpretation == gold => same decision): ${metrics.harnessParity.checked} checked, ${metrics.harnessParity.violations.length} violations` : '',
  invalid.length ? `\nInvalid predictions: ${invalid.length}` : '',
  '',
  '## By locale',
  header,
  ...LOCALES.map((l) => line(l, agg.byLocale[l])),
  '',
  '## By slice',
  header,
  ...Object.keys(agg.bySlice).map((s) => line(s, agg.bySlice[s])),
  '',
  '## By locale x slice',
  header,
  ...Object.keys(agg.byLocaleSlice).sort().map((k) => line(k, agg.byLocaleSlice[k])),
  '',
  '## 10 examples (deterministic pick)',
  '',
  ...examples.map((r, i) => {
    const g = r.gold;
    const gs = g.kind === 'RESOLVE' ? `RESOLVE ${g.amountCents}c ${g.categoryId}` :
      g.kind === 'AMBIGUOUS_CATEGORY' ? `AMBIGUOUS ${g.amountCents}c {${g.candidateCategoryIds.join(',')}}` :
      `CLARIFY/${g.clarifyAspect}`;
    const p = r.pred;
    const ps = `${p.decision} (${p.reasonCode}) amount=${p.amountCents ?? '-'} cat=${p.categoryId ?? (p.candidateCategoryIds.length ? `{${p.candidateCategoryIds.join(',')}}` : '-')}`;
    const flags = ['falseYes', 'falseNo', 'overClarify', 'underClarify', 'luckyVerdict'].filter((f) => r.score[f]);
    return `${i + 1}. \`${r.id}\` [${r.locale}/${r.slice}] "${r.transcript}"\n   - gold: ${gs} -> ${r.goldDecision} (${g.adjudicationConfidence})\n   - ${label}: ${ps}\n   - flags: ${flags.join(', ') || 'none'}; amount=${r.score.amount}; category=${r.score.category}`;
  }),
  '',
].join('\n');
writeFileSync(join(outDir, `${label}.summary.md`), md);
console.log(md.split('\n## By locale')[0]);
