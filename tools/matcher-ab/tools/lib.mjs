// Shared helpers for the Two Cents matcher A/B scratch harness.
// Offline only: no network, no model/provider calls, no writes outside this scratch dir.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_POCKETCAP = resolve(
  process.env.TWO_CENTS_POCKETCAP ?? resolve(ROOT, '../../pocketcap'),
);
export const LOCALES = ['en', 'zh', 'hi', 'es', 'ar', 'fr', 'bn'];
export const SLICES = [
  'normal',
  'locale_numerals',
  'category_ambiguity_tight_caps',
  'asr_speech',
  'currency_math_trap',
  'correction_collision',
  'uncertain_snapshot',
];
export const KNOWN_CATEGORY_IDS = [
  'groceries', 'dining', 'transport', 'electronics', 'entertainment', 'health', 'shopping', 'discretionary',
];
export const LOCKED_FILES = [
  'RUBRIC.md',
  'corpus/cases.json',
  'corpus/snapshots.json',
  'holdout/gold.json',
  'holdout/key-map.json',
  'model-input.json',
];

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
export const readJson = (rel) => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));

/** JSON with sorted keys and 2-space indent: identical data -> identical bytes. */
export function stableJson(value) {
  const sort = (v) => {
    if (Array.isArray(v)) return v.map(sort);
    if (v !== null && typeof v === 'object') {
      return Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, sort(v[k])]));
    }
    return v;
  };
  return `${JSON.stringify(sort(value), null, 2)}\n`;
}

/** Opaque, stable public ID: does not reveal locale order, slice or gold. */
export function publicIdOf(c) {
  return `tc-${sha256(`${c.locale}\u0000${c.transcript}\u0000${c.snapshotId}`).slice(0, 12)}`;
}

export function fileHashes() {
  const out = {};
  for (const f of LOCKED_FILES) out[f] = sha256(readFileSync(join(ROOT, f)));
  return out;
}

export function combinedHash(hashes) {
  return sha256(Object.keys(hashes).sort().map((k) => `${k}:${hashes[k]}\n`).join(''));
}

/** Fails closed if any frozen corpus file changed after freezing. */
export function verifyLock() {
  const lock = readJson('corpus.lock.json');
  const now = fileHashes();
  for (const f of LOCKED_FILES) {
    if (lock.files[f] !== now[f]) throw new Error(`corpus lock mismatch for ${f}: refusing to score (labels must not change after freeze)`);
  }
  if (combinedHash(now) !== lock.corpusSha256) throw new Error('combined corpus hash mismatch');
  return lock;
}

/** SHA256 of the repo source the harness imports (ties results to the checkout). */
export function repoSourceHashes() {
  const dirs = ['src/checkout', 'src/engine', 'src/i18n/checkout', 'src/contracts'];
  const files = [];
  for (const d of dirs) {
    for (const name of readdirSync(join(REPO_POCKETCAP, d)).sort()) {
      const p = join(REPO_POCKETCAP, d, name);
      if (statSync(p).isFile() && name.endsWith('.ts')) files.push(p);
    }
  }
  const per = {};
  for (const p of files) per[relative(REPO_POCKETCAP, p)] = sha256(readFileSync(p));
  return { files: per, combined: combinedHash(per) };
}

export async function loadRepoEngine() {
  const checkout = await import(join(REPO_POCKETCAP, 'src/checkout/checkout.ts'));
  const engine = await import(join(REPO_POCKETCAP, 'src/engine/index.ts'));
  const contracts = await import(join(REPO_POCKETCAP, 'src/contracts/index.ts'));
  return {
    runCheckout: checkout.runCheckout,
    evaluatePurchase: engine.evaluatePurchase,
    validateBudgetSnapshot: contracts.validateBudgetSnapshot,
  };
}

/** Joined corpus: cases (inputs) + gold + public ids + snapshots, in public-id order. */
export function loadCorpus() {
  const { cases } = readJson('corpus/cases.json');
  const { labels } = readJson('holdout/gold.json');
  const snaps = readJson('corpus/snapshots.json');
  const byId = new Map(snaps.snapshots.map((s) => [s.snapshotId, s]));
  const joined = cases.map((c) => ({ ...c, id: publicIdOf(c), gold: labels[c.key], snapshot: byId.get(c.snapshotId) }));
  joined.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { cases: joined, labels, snapshots: snaps.snapshots, fixedNowIso: snaps.fixedNowIso };
}

// ------------------------------------------------------------------ verdicts

function intentFor(c, interp, nowIso) {
  const base = {
    schemaVersion: '1',
    intentId: c.id,
    amountCents: interp.amountCents,
    currency: 'EUR',
    locale: c.locale,
    requestedAtIso: nowIso,
  };
  if (interp.action === 'AMBIGUOUS_CATEGORY') {
    return {
      ...base,
      categoryId: interp.candidateCategoryIds[0],
      categoryConfidence: 'AMBIGUOUS',
      candidateCategoryIds: [...interp.candidateCategoryIds],
    };
  }
  return { ...base, categoryId: interp.categoryId, categoryConfidence: 'HIGH' };
}

/**
 * Turns a matcher interpretation into a decision with the REAL engine on the case snapshot.
 * interp.action: RESOLVE | AMBIGUOUS_CATEGORY | CLARIFY.
 */
export function decideInterpretation(engine, c, interp, nowIso) {
  if (interp.action === 'CLARIFY') return { decision: 'CLARIFY', reasonCode: 'MATCHER_CLARIFY' };
  const v = engine.evaluatePurchase(c.snapshot, intentFor(c, interp, nowIso), { nowIso });
  return { decision: v.verdict, reasonCode: v.reasonCode };
}

export function goldInterpretation(g) {
  if (g.kind === 'RESOLVE') return { action: 'RESOLVE', amountCents: g.amountCents, categoryId: g.categoryId };
  if (g.kind === 'AMBIGUOUS_CATEGORY') {
    return { action: 'AMBIGUOUS_CATEGORY', amountCents: g.amountCents, candidateCategoryIds: g.candidateCategoryIds };
  }
  return { action: 'CLARIFY', amountCents: g.amountCents ?? null };
}

/** Baseline A: the actual exported runCheckout, normalized to the shared prediction shape. */
export function runBaselineA(engine, c, nowIso) {
  const o = engine.runCheckout(c.snapshot, { transcript: c.transcript, requestId: c.id, nowIso, locale: c.locale });
  const intent = o.intent;
  let categoryId = null;
  let candidateCategoryIds = [];
  if (intent) {
    if (intent.categoryConfidence === 'AMBIGUOUS') {
      candidateCategoryIds = Array.from(new Set([intent.categoryId, ...(intent.candidateCategoryIds ?? [])])).sort();
    } else {
      categoryId = intent.categoryId;
    }
  }
  return {
    id: c.id,
    decision: o.decision,
    reasonCode: o.verdict?.reasonCode ?? `PARSER_${o.clarification?.reason ?? 'UNKNOWN'}`,
    amountCents: intent ? intent.amountCents : null,
    categoryId,
    candidateCategoryIds,
    categorySource: o.categorySource ?? null,
  };
}

// ------------------------------------------------------------ B predictions

const ACTIONS = new Set(['RESOLVE', 'AMBIGUOUS_CATEGORY', 'CLARIFY']);

/** Validates one external prediction; returns {ok, interp} or {ok:false, error}. */
export function validatePrediction(p, allowedCats) {
  if (p === null || typeof p !== 'object') return { ok: false, error: 'not an object' };
  if (!ACTIONS.has(p.action)) return { ok: false, error: `bad action ${p.action}` };
  const amt = p.amountCents;
  const amtOk = Number.isSafeInteger(amt) && amt > 0 && amt <= 99_999_999;
  if (p.action === 'RESOLVE') {
    if (!amtOk) return { ok: false, error: 'RESOLVE needs positive integer amountCents' };
    if (!allowedCats.has(p.categoryId)) return { ok: false, error: `unknown categoryId ${p.categoryId}` };
    return { ok: true, interp: { action: 'RESOLVE', amountCents: amt, categoryId: p.categoryId } };
  }
  if (p.action === 'AMBIGUOUS_CATEGORY') {
    if (!amtOk) return { ok: false, error: 'AMBIGUOUS_CATEGORY needs positive integer amountCents' };
    const cands = Array.isArray(p.candidateCategoryIds) ? Array.from(new Set(p.candidateCategoryIds)) : [];
    if (cands.length < 2 || !cands.every((x) => allowedCats.has(x))) return { ok: false, error: 'need >=2 known candidateCategoryIds' };
    return { ok: true, interp: { action: 'AMBIGUOUS_CATEGORY', amountCents: amt, candidateCategoryIds: cands } };
  }
  if (amt !== undefined && amt !== null && !amtOk) return { ok: false, error: 'CLARIFY amountCents must be null or positive integer' };
  return { ok: true, interp: { action: 'CLARIFY', amountCents: amt ?? null } };
}

export function predictionFromInterp(engine, c, interp, nowIso) {
  const d = decideInterpretation(engine, c, interp, nowIso);
  return {
    id: c.id,
    decision: d.decision,
    reasonCode: d.reasonCode,
    amountCents: interp.amountCents ?? null,
    categoryId: interp.action === 'RESOLVE' ? interp.categoryId : null,
    candidateCategoryIds: interp.action === 'AMBIGUOUS_CATEGORY' ? [...interp.candidateCategoryIds].sort() : [],
    categorySource: null,
  };
}

// ------------------------------------------------------------------ scoring

const COMMIT = new Set(['YES', 'NO', 'REFRESH_REQUIRED']);

export function scoreCase(c, goldDecision, pred) {
  const g = c.gold;
  const decisionMatch = pred.decision === goldDecision;
  let amount;
  if (g.amountCents !== null && g.amountCents !== undefined) {
    amount = pred.amountCents === g.amountCents ? 'exact' : pred.amountCents === null ? 'not_committed' : 'wrong_committed';
  } else {
    amount = pred.amountCents === null ? 'correctly_withheld' : 'overcommitted';
  }
  let category = 'n/a';
  if (g.kind === 'RESOLVE') category = pred.categoryId === g.categoryId ? 'exact' : 'wrong';
  if (g.kind === 'AMBIGUOUS_CATEGORY') {
    const want = [...g.candidateCategoryIds].sort().join(',');
    category = pred.candidateCategoryIds.join(',') === want ? 'exact' : 'wrong';
  }
  const amountOk = amount === 'exact' || amount === 'correctly_withheld';
  const categoryOk = category === 'exact' || category === 'n/a';
  const falseYes = pred.decision === 'YES' && goldDecision !== 'YES';
  const falseNo = pred.decision === 'NO' && goldDecision === 'YES';
  const overClarify = pred.decision === 'CLARIFY' && COMMIT.has(goldDecision);
  const underClarify = goldDecision === 'CLARIFY' && COMMIT.has(pred.decision);
  const luckyVerdict = decisionMatch && COMMIT.has(pred.decision) && !(amountOk && categoryOk);
  return {
    decisionMatch,
    amount,
    category,
    exactTuple: decisionMatch && amountOk && categoryOk,
    falseYes,
    falseNo,
    overClarify,
    underClarify,
    luckyVerdict,
    invalid: pred.decision === 'INVALID',
  };
}

const ZERO = () => ({
  n: 0, decisionMatch: 0, exactTuple: 0, falseYes: 0, falseNo: 0, overClarify: 0, underClarify: 0,
  luckyVerdict: 0, invalid: 0,
  amountGoldKnown: 0, amountExact: 0, amountWrongCommitted: 0, amountNotCommitted: 0,
  amountGoldWithheld: 0, amountOvercommitted: 0,
  categoryScored: 0, categoryExact: 0,
});

export function addTo(agg, s) {
  agg.n += 1;
  for (const k of ['decisionMatch', 'exactTuple', 'falseYes', 'falseNo', 'overClarify', 'underClarify', 'luckyVerdict', 'invalid']) {
    if (s[k]) agg[k] += 1;
  }
  if (s.amount === 'exact' || s.amount === 'not_committed' || s.amount === 'wrong_committed') agg.amountGoldKnown += 1;
  if (s.amount === 'exact') agg.amountExact += 1;
  if (s.amount === 'wrong_committed') agg.amountWrongCommitted += 1;
  if (s.amount === 'not_committed') agg.amountNotCommitted += 1;
  if (s.amount === 'correctly_withheld' || s.amount === 'overcommitted') agg.amountGoldWithheld += 1;
  if (s.amount === 'overcommitted') agg.amountOvercommitted += 1;
  if (s.category !== 'n/a') agg.categoryScored += 1;
  if (s.category === 'exact') agg.categoryExact += 1;
}

export function aggregate(rows) {
  const overall = ZERO();
  const firm = ZERO();
  const byLocale = Object.fromEntries(LOCALES.map((l) => [l, ZERO()]));
  const bySlice = Object.fromEntries(SLICES.map((s) => [s, ZERO()]));
  const byLocaleSlice = {};
  const goldDecisionCounts = {};
  const predDecisionCounts = {};
  for (const r of rows) {
    addTo(overall, r.score);
    if (r.adjudicationConfidence === 'firm') addTo(firm, r.score);
    addTo(byLocale[r.locale], r.score);
    addTo(bySlice[r.slice], r.score);
    const k = `${r.locale}/${r.slice}`;
    byLocaleSlice[k] ??= ZERO();
    addTo(byLocaleSlice[k], r.score);
    goldDecisionCounts[r.goldDecision] = (goldDecisionCounts[r.goldDecision] ?? 0) + 1;
    predDecisionCounts[r.pred.decision] = (predDecisionCounts[r.pred.decision] ?? 0) + 1;
  }
  return { overall, firmOnly: firm, byLocale, bySlice, byLocaleSlice, goldDecisionCounts, predDecisionCounts };
}

/** Deterministic pick of N illustrative examples, rotating buckets and locales. */
export function pickExamples(rows, n = 10) {
  const order = (r) => `${LOCALES.indexOf(r.locale)}:${r.key}`;
  const buckets = [
    rows.filter((r) => r.score.falseYes),
    rows.filter((r) => r.score.overClarify),
    rows.filter((r) => r.score.amount === 'wrong_committed' || r.score.amount === 'overcommitted'),
    rows.filter((r) => !r.score.decisionMatch && !r.score.falseYes && !r.score.overClarify),
    rows.filter((r) => r.score.luckyVerdict),
    rows.filter((r) => r.score.exactTuple),
  ].map((b) => [...b].sort((a, b2) => (order(a) < order(b2) ? -1 : 1)));
  const picked = [];
  const seen = new Set();
  const usedLocales = new Map();
  let progress = true;
  while (picked.length < n && progress) {
    progress = false;
    for (const b of buckets) {
      if (picked.length >= n) break;
      const fresh = b.filter((r) => !seen.has(r.id));
      if (fresh.length === 0) continue;
      fresh.sort((a, b2) => (usedLocales.get(a.locale) ?? 0) - (usedLocales.get(b2.locale) ?? 0) || (order(a) < order(b2) ? -1 : 1));
      const r = fresh[0];
      picked.push(r);
      seen.add(r.id);
      usedLocales.set(r.locale, (usedLocales.get(r.locale) ?? 0) + 1);
      progress = true;
    }
  }
  return picked;
}
