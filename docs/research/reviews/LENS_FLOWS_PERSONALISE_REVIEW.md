# Personalise by voice (app side): independent review, 2026-11-30

Reviewer: Claude Opus 5.5, read-only. Scope: `git diff 57600c3..8b958fd` on `feat/lens-flows`. **Verdict: NEEDS WORK.** The fix card at the end has not been applied yet.

## Files Reviewed
- `git diff 57600c3..8b958fd`: everything under `pocketcap/src/personalise/*`, `shell/personalise.ts`, `checkoutSession.ts` (lines 1036–1047), `shellController.ts`, `constants.ts`, `bff/index.ts`, `main.ts` and the three m10 test files.
- I re-ran `npx vitest run tests/m10.personalise*`: 171 pass. I also fed hostile inputs to the validator, grammar and claims with `node --experimental-strip-types`.

## Critical Issues (must fix)
1. **Blanking the date lets the model change the amount** (`validate.ts:369`). `split(dateSpan)` blanks every match of the date text, even inside numbers. Two passing examples:
   - Transcript `add a goal bike 1500 euros by June 1`, model answer `{ADD_GOAL, amountCents:50000, amountSpan:'500 euros', dateSpan:'1', day:1}`: accepted. The wearer said 1500 euros and the card shows €500.
   - The same happens with `2500 euros by the 2nd` and dateSpan `'2'`.

   **Fix:** `dateSpan` and `amountSpan` must each occur exactly once, on word boundaries. Blank only that one occurrence and refuse otherwise.
   **Proving test:** both cases above must give `UNGROUNDED_AMOUNT` or `DATE_MISMATCH`.

2. **claims() takes purchase phrases, and the grammar turns them into limit changes** (`cues.ts:100,108–113`, `parse.ts:175`). Checked with `interpretPersonalise`, no model involved:
   - `a travel cap 15 euros` (a hat) becomes travel limit €15.
   - `groceries budget pack 20 euros` becomes groceries limit €20.
   - `dining budget friendly lunch 14 euros` becomes dining limit €14.
   - `my dining budget 30 euros tonight?` becomes dining limit €30.
   - Claimed and then shown as "Didn't catch a change", never reaching checkout: `my budget headphones 50 euros`, `can I afford dinner for 60 euros given my budget`.

   A wearer used to checkout's "Tap: save" can apply one of these by habit. This breaks criterion 2.

   **Fix:**
   - Rule with no verb: only `limit`/`budget` (not `cap`) right after the category, then nothing but `,`, `to`, `is` or `of` before the amount. Nothing may follow the amount except `a/per month` or `please`.
   - `parseLimit`: apply the same rule to the words between the limit word and the amount.
   - `my` plus a setup word alone must not claim when a purchase cue is present (`afford`, `for <amount>`).

   **Proving test:** the six phrases above go into the "does not claim" list, and `parseLocally` returns null for the first four.

3. **The value being approved gets cut off the PROPOSED card** (`effect.ts:59,69,80,89`, `cards.ts:157`). I measured the real `buildG2CardViewModel` output:
   - `CHANGE · Entertainment limit €12,34…`
   - `CHANGE · New goal Holiday in Sp… €1…`
   - A goal named `Emergency fund` loses its new due date.

   The existing 36-unit test passes while the meaning is lost.

   **Fix:** shorten the name to whatever room is left after `CHANGE · ` and the full amount or date, or put the amount or date on its own line.
   **Proving test:** with a 14-character label or goal name, amounts up to `MAX_AMOUNT_CENTS` and every date, the headline contains the full `compact(amount)` or `shortDate`.

## Warnings
- **Dates are not checked against the rest of the sentence.** `payday is the 25th not the 5th` accepts a model answer of day 5. Amounts get an ambiguity check; dates have none. Refuse when the transcript, with `dateSpan` removed, still contains a month word or an ordinal (recommended).
- **The action and the category are never checked against what was said.** A model answer of `PAUSE_GOAL` for `how is my laptop goal doing` passes, and `I may pause my goal` passes as `SET_GOAL_DATE` May. The tap protects against this. Suggest requiring the category word (or an alias) and a pause or move verb in the transcript.
- **The grammar quietly drops part of what was said:**
  - `pause my laptop goal and my bike goal` pauses only the laptop goal.
  - `dining limit 200 euros for june` sets the limit permanently.
  - `dining limit 200 euros twice` is accepted.
- **A quick second tap on PROPOSED applies and then undoes straight away.** This fails safe, but it differs from the spending session's "ignore taps while a card is being written".
- **The limit-NO card loses part of its old hint.** `CAP_NO_HINT` replaces the `voice` / `mock speech` tag that used to appear there.

## Rulings on the builder's points
- **a.** Acceptable as a recorded follow-up. A paused goal cannot be resumed, and a voice-added goal is invisible on the phone. Log this.
- **b.** Acceptable. The session still wins, and the phase goes to IDLE before the transcript is handed on.
- **c.** Acceptable.
- **d.** Acceptable (but see `twice` above).
- **e.** Must fix: this is Critical 1.
- **f.** Acceptable.
- **g.** Acceptable.
- **h.** Acceptable.

Checked and fine:
- No network call when the grammar succeeds or no AI mode is set.
- The request carries exactly the four fields.
- Over-long transcripts are refused, never cut.
- Undo checks that the setup is the same object it applied, and refuses if anything changed it or the 5 s are over. A failed `replaceSetup` is handled.
- Dates are UTC; a payday past the month's end becomes the last day; 31 February is refused; the year rolls over.
- Nothing under `src/checkout` or `src/engine` changed. `bff/index.ts` is the app-side client, not the backend, and the backend `/v1/personalise` route already exists.

## Verdict
**NEEDS WORK**

### Fix Card
**Must fix:**
1. `validate.ts:356–372`: `dateSpan` and `amountSpan` must occur exactly once on word boundaries, and only that occurrence is blanked. Tests: `1500 euros by June 1` / `dateSpan '1'` and `2500 euros by the 2nd` / `'2'` are rejected.
2. `cues.ts:100–113` and `parse.ts:164–180`: tighten the no-verb category rule (no `cap`, only connector words before the amount, nothing after it) and stop `my` alone from claiming. Tests: the six purchase phrases are not claimed, and the grammar returns null for the first four.
3. `effect.ts` and `cards.ts`: the full amount or date always shows on the PROPOSED and DONE cards. Test: 14-character names with the largest amounts and dates.

**Optional:**
4. Refuse a second date in the transcript.
5. Require the category word and the action verb in the transcript.
6. Refuse `and`, `for <month>` and `twice` in the grammar.
7. Ignore taps while a card is being written.
8. Keep the speech tag on the limit-NO hint.
