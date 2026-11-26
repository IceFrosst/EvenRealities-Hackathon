# Two Cents matcher A/B — phase 1 (synthetic, offline, scratch only)

Not a provider integration, not a shipping/device/live-STT evaluation, no winner chosen.
Baseline A = the repo's real exported `runCheckout` (repo `pocketcap/` at commit 6fcd32c, read-only,
imported in place by Node type-stripping). Verdicts for gold and for any later B come from the repo's
real `evaluatePurchase` on the same synthetic snapshots at the fixed clock `2026-11-25T12:00:00Z`.

## Layout
| path | role | give to B? |
|---|---|---|
| `RUBRIC.md` | labelling rules, written before freeze | parent decides |
| `corpus/cases.json` | 120 inputs (private key, locale, slice, snapshot, transcript), no gold | no |
| `corpus/snapshots.json` | 4 synthetic snapshots (roomy, tight caps/goal, uncertain bills, corrections) | no |
| `holdout/gold.json` | hand-authored gold, keyed by private key | **never** |
| `holdout/key-map.json` | public id -> private key | **never** |
| `model-input.json` | blind projection: `id, locale, transcript, userCategoryCorrections` + allowed categories + prediction schema | **yes (only this)** |
| `corpus.lock.json` | SHA256 of all six files above + combined hash, written before any prediction | yes (hash only) |
| `tools/freeze.mjs` | validates corpus, projects model input, writes lock (never rewrites an existing lock) | |
| `tools/score.mjs` | verifies lock, gold oracle, baseline A or external predictions, metrics | |
| `tools/gold-to-predictions.mjs` | self-check: gold in B format (holdout-derived) | never |
| `out/run1`, `out/run2` | two independent baseline A runs (byte-identical) | no |
| `out/selfcheck` | gold-as-predictions through the external-file path (must be 120/120) | no |

## Reproduce
```
cd tools/matcher-ab && node tools/freeze.mjs && node tools/score.mjs --out out/run1 && node tools/score.mjs --out out/run2 && diff -r out/run1 out/run2 && sha256sum out/run1/* out/run2/*
```
`freeze.mjs` on an already-frozen corpus only re-verifies (it fails if anything differs). Node >= 23 (type
stripping) is required; tested with Node v26.13.0. Override the repo path with `TWO_CENTS_POCKETCAP=...`.

## Scoring a later blind B
```
node tools/score.mjs --out out/B --predictions <b-predictions.json> --label B
```
Prediction file: `{ "label": "...", "predictions": [ { "id", "action": "RESOLVE|AMBIGUOUS_CATEGORY|CLARIFY", "amountCents", "categoryId" | "candidateCategoryIds" } ] }`.
Missing, duplicate or malformed entries are scored as `INVALID` (never as CLARIFY) and listed in the metrics.
B output is converted to a `PurchaseIntent` and passed to the same `evaluatePurchase`; B never sees budgets.

## Holdout separation
1. Inputs (`corpus/cases.json`) and labels (`holdout/gold.json`) were authored as separate files joined only by a private key.
2. `freeze.mjs` derives an opaque public id `tc-<sha256(locale|transcript|snapshotId)[:12]>`, sorts items by it
   (so order reveals nothing), and writes `model-input.json` with no key/slice/snapshot/gold/budget fields.
3. The lock was written before the first `score.mjs` run; `score.mjs` refuses to run if any locked file changes
   (verified with a tampered copy: exit 1 `corpus lock mismatch for holdout/gold.json`).
4. Labels were not edited after the first scoring run. Pre-freeze change disclosed: the seven "corner shop"
   CLARIFY/CATEGORY labels were downgraded from firm to contestable before freeze.

## Metric notes (definitions were written before the first run and not changed)
- `exactTuple` on CLARIFY/CATEGORY gold also requires the clear amount (3500) to be retained; A's parser drops the
  amount on any parser-level clarify, so those 7 cases count as decision-correct but not exact-tuple for A.
- `category exact` counts "not committed" (parser clarify) as not exact.
- `derivedTotalCents` in gold is informational only (rubric rule 5) and never scored.

## Limitations
- Corpus, translations and gold are AI-authored (no human native speakers, no human adjudicator). 13/120 labels are
  marked contestable; metrics are reported for all and firm-only.
- The author read the baseline parser source before writing the corpus (needed to wire the harness), so the corpus is
  not blind to A's design; labels follow RUBRIC.md meaning, not parser behaviour.
- Offline text replay only: no device, no microphone, no live STT; "ASR-like" transcripts are hand-written imitations.
- Cases are largely templated across locales (same scenario translated), so per-locale results are correlated and
  small (15-26 per locale, 1-5 per locale x slice cell); no confidence intervals are claimed.
- Rubric rule 5 (derived totals -> CLARIFY) is a policy choice; a different policy would change 14 golds.
- 4 synthetic snapshots only; amounts chosen to sit on cap/goal boundaries, not a natural distribution.

## Stage 1 replay (hardened A + validator-wrapped B)
```
git archive 6fcd32c pocketcap/src | tar -x -C /tmp/base      # optional: pre-hardening rows for the per-case diff
TWO_CENTS_POCKETCAP=/tmp/base/pocketcap node tools/score.mjs --out /tmp/abase
node tools/replay-validated.mjs --baseline-rows /tmp/abase/A-baseline.rows.json    # writes results/stage1/*, exits 1 on any gate failure
```
Runs the current repo `runCheckout` (A-hardened) and `results/B-Neon.predictions.json` through `pocketcap/src/interpret`
`validateModelOutput` + the unchanged `evaluatePurchase`. The old predictions have no `amountSpan`: legacy mode grounds
`amountCents` against price units found in the whole transcript (after numeral normalization) and uses the model's `categoryId`
as `itemCategoryId`. Required: 0 false YES for both arms, no A decision regressions, zh `晚饭六块五` -> CLARIFY. No network, no keys. Corpus, holdout and lock are untouched.
