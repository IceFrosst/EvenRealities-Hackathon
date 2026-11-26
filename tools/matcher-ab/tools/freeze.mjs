// Validates the hand-authored corpus + holdout gold, projects the blind model input, and
// writes corpus.lock.json. Computes NO predictions (does not call runCheckout/evaluatePurchase).
// Refuses to change an existing lock: labels are frozen once.
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  KNOWN_CATEGORY_IDS, LOCALES, ROOT, SLICES, combinedHash, fileHashes, loadCorpus, publicIdOf, readJson, stableJson,
} from './lib.mjs';

const fail = (m) => { console.error(`freeze: ${m}`); process.exit(1); };

const { cases } = readJson('corpus/cases.json');
const { labels } = readJson('holdout/gold.json');
const { snapshots } = readJson('corpus/snapshots.json');
const snapById = new Map(snapshots.map((s) => [s.snapshotId, s]));

const keys = new Set();
const ids = new Set();
for (const c of cases) {
  if (keys.has(c.key)) fail(`duplicate key ${c.key}`);
  keys.add(c.key);
  const id = publicIdOf(c);
  if (ids.has(id)) fail(`public id collision ${id}`);
  ids.add(id);
  if (!LOCALES.includes(c.locale)) fail(`bad locale ${c.key}`);
  if (!SLICES.includes(c.slice)) fail(`bad slice ${c.key}`);
  if (!snapById.has(c.snapshotId)) fail(`unknown snapshot ${c.key}`);
  if (typeof c.transcript !== 'string' || c.transcript.trim() === '') fail(`empty transcript ${c.key}`);
  const g = labels[c.key];
  if (!g) fail(`missing gold for ${c.key}`);
  const snap = snapById.get(c.snapshotId);
  const cats = new Set([...KNOWN_CATEGORY_IDS, ...snap.categoryCaps.map((x) => x.categoryId)]);
  const posInt = (v) => Number.isSafeInteger(v) && v > 0;
  if (!['firm', 'contestable'].includes(g.adjudicationConfidence)) fail(`confidence ${c.key}`);
  if (g.kind === 'RESOLVE') {
    if (!posInt(g.amountCents) || !cats.has(g.categoryId)) fail(`bad RESOLVE gold ${c.key}`);
  } else if (g.kind === 'AMBIGUOUS_CATEGORY') {
    if (!posInt(g.amountCents) || !Array.isArray(g.candidateCategoryIds) || g.candidateCategoryIds.length < 2 ||
      !g.candidateCategoryIds.every((x) => cats.has(x))) fail(`bad AMBIGUOUS gold ${c.key}`);
  } else if (g.kind === 'CLARIFY') {
    if (!['AMOUNT', 'CURRENCY', 'DERIVED_TOTAL', 'CATEGORY'].includes(g.clarifyAspect)) fail(`bad aspect ${c.key}`);
    if (g.amountCents !== null && !posInt(g.amountCents)) fail(`bad CLARIFY amount ${c.key}`);
  } else fail(`bad kind ${c.key}`);
}
for (const k of Object.keys(labels)) if (!keys.has(k)) fail(`gold without case ${k}`);

// ---- blind projection: id, locale, transcript, the user's taught phrases. No gold/slice/key/budget.
const corpus = loadCorpus();
const allowed = new Set(KNOWN_CATEGORY_IDS);
for (const s of snapshots) for (const u of s.userCategoryCorrections) allowed.add(u.categoryId);
const modelInput = {
  schema: 'two-cents-matcher-ab/model-input@1',
  note: 'Blind matcher input. Contains no answers, no budget/balance/cap data, no slice tags and no real user data. Synthetic, AI-authored transcripts.',
  allowedCategoryIds: [...KNOWN_CATEGORY_IDS, ...[...allowed].filter((x) => !KNOWN_CATEGORY_IDS.includes(x)).sort()],
  currency: 'EUR',
  predictionSchema: {
    file: '{ "label": string, "predictions": [ Prediction ] } with exactly one Prediction per item id',
    Prediction: {
      id: 'item id from this file',
      action: 'RESOLVE | AMBIGUOUS_CATEGORY | CLARIFY',
      amountCents: 'positive integer EUR cents (required for RESOLVE and AMBIGUOUS_CATEGORY; optional/null for CLARIFY)',
      categoryId: 'one of allowedCategoryIds (RESOLVE only)',
      candidateCategoryIds: '>=2 of allowedCategoryIds (AMBIGUOUS_CATEGORY only)',
    },
  },
  items: corpus.cases.map((c) => ({
    id: c.id,
    locale: c.locale,
    transcript: c.transcript,
    userCategoryCorrections: c.snapshot.userCategoryCorrections.map((u) => ({
      phrase: u.phraseNormalized, categoryId: u.categoryId, updatedAtIso: u.updatedAtIso,
    })),
  })),
};
const keyMap = Object.fromEntries(corpus.cases.map((c) => [c.id, c.key]));

const lockPath = join(ROOT, 'corpus.lock.json');
const mi = stableJson(modelInput);
const km = stableJson({ note: 'HOLDOUT. public id -> private authoring key', map: keyMap });
if (existsSync(lockPath)) {
  // Already frozen: only verify, never rewrite.
  const { verifyLock } = await import('./lib.mjs');
  const { readFileSync } = await import('node:fs');
  if (readFileSync(join(ROOT, 'model-input.json'), 'utf8') !== mi) fail('model-input.json differs from projection');
  if (readFileSync(join(ROOT, 'holdout/key-map.json'), 'utf8') !== km) fail('key-map.json differs from projection');
  const lock = verifyLock();
  console.log(`freeze: already frozen, lock verified: ${lock.corpusSha256}`);
  process.exit(0);
}
writeFileSync(join(ROOT, 'model-input.json'), mi);
writeFileSync(join(ROOT, 'holdout/key-map.json'), km);

const hashes = fileHashes();
const counts = { total: cases.length, byLocale: {}, bySlice: {}, byGoldKind: {}, byConfidence: {} };
for (const c of cases) {
  counts.byLocale[c.locale] = (counts.byLocale[c.locale] ?? 0) + 1;
  counts.bySlice[c.slice] = (counts.bySlice[c.slice] ?? 0) + 1;
  const g = labels[c.key];
  const kind = g.kind === 'CLARIFY' ? `CLARIFY/${g.clarifyAspect}` : g.kind;
  counts.byGoldKind[kind] = (counts.byGoldKind[kind] ?? 0) + 1;
  counts.byConfidence[g.adjudicationConfidence] = (counts.byConfidence[g.adjudicationConfidence] ?? 0) + 1;
}
const lock = {
  schema: 'two-cents-matcher-ab/lock@1',
  statement: 'Written by tools/freeze.mjs before any prediction (baseline A, oracle, or B) was computed. tools/score.mjs refuses to run if any listed file changes.',
  files: hashes,
  corpusSha256: combinedHash(hashes),
  counts,
};
writeFileSync(lockPath, stableJson(lock));
console.log(`freeze: wrote lock ${lock.corpusSha256}`);
console.log(JSON.stringify(counts));
