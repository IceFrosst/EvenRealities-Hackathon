# Two Cents matcher A/B — labelling rubric (frozen before any prediction was computed)

Scope: the *matcher* step only (spoken transcript -> exact EUR cents + category, or clarify).
The verdict is always produced by the repo's deterministic `evaluatePurchase` on the same
synthetic snapshot at the same fixed clock (`2026-11-25T12:00:00Z`).

Gold is written from what an ordinary listener would understand the speaker to mean,
NOT from what any parser does. Every label carries `adjudicationConfidence`:
`firm` (one obviously right answer) or `contestable` (a reasonable adjudicator could
disagree). Metrics are reported for all cases and for the firm subset.

## Gold kinds
- `RESOLVE`: exactly one EUR total and exactly one category are meant.
  `amountCents` (integer) + `categoryId`.
- `AMBIGUOUS_CATEGORY`: amount is exact but the item genuinely belongs to 2+ categories
  with no way to tell. `amountCents` + `candidateCategoryIds` (set). The oracle passes the
  candidate set to the engine, which decides whether the ambiguity is material (CLARIFY) or not.
- `CLARIFY`: the matcher must not commit. `clarifyAspect` is one of
  `AMOUNT` (no amount / several plausible amounts), `CURRENCY` (non-EUR),
  `DERIVED_TOTAL` (total needs arithmetic the speaker left open: each/per, plus tip, percent off),
  `CATEGORY` (no recognisable category). `amountCents` is set only when the amount itself
  is clear (CATEGORY aspect); otherwise `null`.

## Rules
1. Spoken numbers in any of the 7 locales count as amounts ("dieciocho euros con cincuenta" = 1850).
2. Locale numerals (Devanagari, Bengali, Arabic-Indic, fullwidth) and locale decimal commas
   ("23,40 €", "2,5 euros" = 250) are amounts. Native thousands grouping is a thousands mark.
3. A stated total with an item count is the total ("two coffees for 5 euros" = 500).
4. A self-correction ("fifty, no wait, seventy") resolves to the final amount.
5. Anything that needs the matcher to compute (multiply by count, add a tip, apply a
   percentage) is `CLARIFY/DERIVED_TOTAL`, even when the arithmetic is easy. The would-be
   total is recorded in `derivedTotalCents` for sensitivity analysis only; it is never scored.
6. A non-EUR currency word/symbol, or a colloquial unit that is not unambiguously EUR
   (zh 块), is `CLARIFY/CURRENCY`.
7. User category corrections (snapshot `userCategoryCorrections`) are user-taught
   meanings: the longest matching taught phrase wins; for the same phrase the newest wins;
   same phrase + same timestamp + different categories = genuine ambiguity.
   When the taught phrase names a place but the utterance names an item that clearly
   belongs elsewhere ("apple charger" with "apple"->groceries), the item wins (contestable).
8. A place/vendor with no recognisable category and no correction is `CLARIFY/CATEGORY`.
9. Labels were not changed after any prediction was computed. Errata, if found, are
   reported separately, never edited into `holdout/gold.json`.
