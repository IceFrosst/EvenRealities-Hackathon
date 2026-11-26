## Files Reviewed
- [README.md](../../tools/matcher-ab/README.md) (full file)
- [RUBRIC.md](../../tools/matcher-ab/RUBRIC.md) (full file)
- [A-baseline.summary.md](../../tools/matcher-ab/results/A-baseline.summary.md) & [A-baseline.rows.json](../../tools/matcher-ab/results/A-baseline.rows.json) (all 120 rows; 25 decision mismatches inspected)
- [B-Neon.summary.md](../../tools/matcher-ab/results/B-Neon.summary.md) & [B-Neon.rows.json](../../tools/matcher-ab/results/B-Neon.rows.json) (all 120 rows; 2 mismatches inspected)
- [model-input.json](../../tools/matcher-ab/model-input.json) (schema and `zh`/`en`/`bn` collision items)
- [score.mjs](../../tools/matcher-ab/tools/score.mjs) & [lib.mjs](../../tools/matcher-ab/tools/lib.mjs) (`KNOWN_CATEGORY_IDS`, [`validatePrediction`](../../tools/matcher-ab/tools/lib.mjs))

---

## Architecture Decision Record (ADR): Two Cents Purchase Interpretation

> **Authorization Boundary:** This record locks the **target architecture and acceptance gates only**. It is **NOT** authorization to add credentials, enable live provider calls, or transmit user transcripts off-device.

### 1. Shipping Architecture: Default vs. Fallback
- **Target Default (opt-in, provider configured & healthy): Arm B — Blind LLM Interpreter + Deterministic Validator Wrapper -> Deterministic `evaluatePurchase`.**
  - **Why:** On frozen Phase-1 (`n=120`, `corpusSha256: 05f3c1f0...`), Arm B scored **118/120** overall and **107/107 (100%)** on firm labels with **0 false YES**, **0 false NO**, and **0 over-clarify**. Arm A scored **95/120** (87/107 firm) with **1 false YES** (`tc-35bb5d0d1382`, `bn` `"দুটো কফি প্রতিটা ৩ ইউরো"` resolved as EUR 3), **2 false NO**, and **21 over-clarify** (19/23 in `asr_speech` — 0% across `ar`, `bn`, `es`, `fr`, `hi`).
  - **Track 04 alignment:** Using the LLM as the primary multilingual spoken-utterance interpreter (while keeping `evaluatePurchase` as the sole verdict authority with zero financial data sent to the model) is a genuine core integration rather than a thin wrapper.
- **Fallback: Hardened Arm A (Local Deterministic Parser).**
  - Used **only** when keyless, offline, user opted out of cloud egress, or provider times out / returns transport error.
  - **Fail-closed rule:** If Arm B responds but fails a **deterministic validator** (e.g., currency guard, ungrounded amount, schema violation), **fail closed directly to `CLARIFY`** — do **not** fall back to Arm A, which could convert a caught error into a false YES.
- **Hybrid C (A-first, escalate to B on `CLARIFY`): REJECTED.**
  - Verified directly on the row files: Hybrid C scores **115/120**, **inherits Arm A's 1 false YES and 2 false NO** (because A commits silently without returning `CLARIFY`), still escalates **58/120 (48.3%)** of traffic to the LLM, and weakens Track 04's core-integration posture.

### 2. Deterministic Validator Wrapper Around the Model
Every model response MUST pass all five deterministic gates before constructing a `PurchaseIntent` for `evaluatePurchase`. Any failure fails closed to `CLARIFY` (or `AMBIGUOUS_CATEGORY` where specified):

1. **Strict Schema & Allowed Category IDs Guard**
   - Validate strict JSON against the prediction contract (extending [`validatePrediction`](../../tools/matcher-ab/tools/lib.mjs)): `action ∈ {RESOLVE, AMBIGUOUS_CATEGORY, CLARIFY}`; `amountCents` positive safe integer `<= 99_999_999` for `RESOLVE`/`AMBIGUOUS_CATEGORY`; `categoryId` (or `>= 2` unique `candidateCategoryIds`) strictly in `KNOWN_CATEGORY_IDS ∪ snapshot.userCategoryCorrections[*].categoryId`.
2. **Amount Grounding to Transcript & Derived-Total Guard**
   - Require the model to return a verbatim `amountSpan` substring from `transcript`. Deterministically verify normalized substring presence; reject to `CLARIFY` if absent or non-matching (prevents hallucinated amounts while supporting spelled-out multilingual numbers across all 7 locales).
   - Normalize locale numerals (Devanagari, Bengali, Arabic-Indic, fullwidth) to ASCII digits. When explicit digits exist without a self-correction cue, verify `amountCents` matches a single stated numeric token in `amountSpan` (blocks silent arithmetic like `2 * 3 = 6`).
   - Run a deterministic multilingual **derived-total cue detector** (`each`, `per`, `plus tip`, `%`, `chacun`, `cada uno`, `प्रति`, `প্রতিটা`, `لكل`, `每个`, etc.) -> force `CLARIFY (DERIVED_TOTAL)` unless an explicit final total is stated.
3. **Strict EUR Currency Guard**
   - Deterministically reject explicit non-EUR symbols/words (`$`, `£`, `¥`, `₹`, `৳`, `dollar`, `usd`, `gbp`, `pound`, `livres`, `yen`, `rupee`, `taka`, `元`, `人民币`, `美金`, `英镑`, etc.) -> force `CLARIFY (CURRENCY)` unless overridden by an explicit EUR unit.
   - Reject **ambiguous colloquial units** (specifically `zh` `块` / `塊` / `毛` / `角` without an explicit EUR marker `欧`/`欧元`/`€`/`EUR`) -> force `CLARIFY (CURRENCY)`.
   - Permit implicit currency when *no* currency token is spoken (e.g., `"coffee six fifty"`), consistent with EUR-account context.
4. **User Correction Precedence Guard (Deterministic)**
   - Match `userCategoryCorrections` deterministically outside the LLM:
     1. Longest matching phrase wins.
     2. For the same phrase, newest `updatedAtIso` wins.
     3. Same phrase + same newest `updatedAtIso` + `>= 2` distinct `categoryId`s -> **force `AMBIGUOUS_CATEGORY`** with those candidates so `evaluatePurchase` returns `CLARIFY` whenever budget-material.
5. **Conflict -> `AMBIGUOUS_CATEGORY` -> `CLARIFY` Guard**
   - Extend the model output schema with optional `itemCategoryId` (the item's intrinsic category independent of taught place) and `correctionConflict: boolean`.
   - If a deterministic taught-phrase match exists (`taughtCat`) and differs from `itemCategoryId`:
     - If the model signals genuine ambiguity (`correctionConflict: true` or returns `AMBIGUOUS_CATEGORY`), pass `AMBIGUOUS_CATEGORY([taughtCat, itemCategoryId])` to `evaluatePurchase` (which returns `CLARIFY` only when the two categories yield different verdicts, avoiding unnecessary friction on roomy budgets).
     - Never force a blind taught-phrase override over an unmistakable unrelated item (which caused Arm A's 2 false NOs on `"apple charger 25 euros"` and `"দোকান থেকে শার্ট ২০ ইউরো"`).

### 3. Ruling on the Two `zh` Failures (`块` and Correction Conflict)
- **`zh` `块` (`tc-be9899b312f9`, `"晚饭六块五"`) -> YES, deterministic guard REQUIRED.**
  - Even Gemini 4 Neon High silently coerced `六块五` to EUR 6.50; fast production models will fail this more often. It avoided `falseYes` solely because `abx-tight` happened to reject 650c; on a roomy cap, misinterpreting RMB as EUR is a silent financial error. A deterministic regex/token guard for `块`/`塊`/`毛`/`角` (without explicit EUR marker) -> `CLARIFY (CURRENCY)` is zero-latency and exact.
- **`zh` correction conflict (`tc-b8cf8baab570`, `"小卖部买零食12欧元"`) -> PARTIAL: deterministic tie/precedence guard REQUIRED; do NOT add a brittle place-vs-item override.**
  - `tc-b8cf8baab570` is a `contestable` borderline case (`小卖部` -> `groceries` vs `零食` -> `discretionary` or `groceries`) that landed conservatively on `NO`. A hardcoded rule forcing `taughtCat` or always forcing `CLARIFY` on taught-place + item utterances would break `"apple charger"` (`en`) and `"দোকান থেকে শার্ট"` (`bn`). Handle via: (a) deterministic longest/newest/exact-tie correction enforcement, (b) prompt guidance + schema `AMBIGUOUS_CATEGORY` / `correctionConflict` surfacing to `evaluatePurchase`.

### 4. Keyless / Offline / No-Provider Behavior
- Run **Hardened Arm A (Local-Only Mode)** cleanly with **zero network calls** and **no silent stubbing**.
- Display an explicit non-intrusive status badge (`Local parser · Offline` / `Keyless`).
- Hardened Arm A MUST include the multilingual derived-total guard (fixing the `bn` `প্রতিটা` false YES) and fail closed to `CLARIFY` on unparseable spoken numerals. Higher `CLARIFY` rate is acceptable in offline fallback; false YES is never acceptable.
- Keep live provider code behind a build/runtime feature flag (default `false`) until all pre-ship gates pass and Owner authorizes activation.

### 5. Privacy Policy Amendment, Disclosure & Consent for Transcript Egress
Current privacy rule forbids off-device transcripts and MUST be formally amended before live activation:
- **Hard Invariants (Unchanged, Non-Negotiable):** Budgets, balances, category caps, bills, goals, transaction history, verdicts, and raw audio **never** leave the device or enter any model prompt. Enforce via a strict allowlist-only egress DTO (`{ locale, transcript, allowedCategoryIds, userCategoryCorrections }`) with compile-time module isolation and unit tests.
- **Consent Model (Default OFF):**
  - Cloud interpretation starts **OFF** (Local-Only mode) until the user explicitly opts in via a plain-language consent dialog.
  - **Mandatory Disclosures:** (1) exact payload sent (single-utterance text transcript, locale, user-taught phrase->category map), (2) explicit statement that no balances/budgets/verdicts leave the device, (3) named provider + **zero-data-retention / no-training API tier requirement**, (4) one-tap opt-out in Settings returning immediately to Local-Only mode.

### 6. Pre-Ship Gating Benchmark for the Fast Production Model
Candidates (`gpt-6-luna` with `reasoning: none` and `claude-haiku-5-5`) MUST pass **all** gates end-to-end (with deterministic validators + `evaluatePurchase`) before live activation:

| Gate | Requirement | Rationale |
|---|---|---|
| **Phase-1 Regression** | Frozen `n=120`: **0 false YES**, **107/107 (100%) firm**, `>= 116/120` overall, `0` uncaught invalid outputs | Must preserve B-Neon safety floor on existing locked benchmark |
| **Phase-2 Holdout Sample Size** | **Unseen frozen corpus `n >= 300`** (`>= 40`/locale across all 7 locales), including **`>= 100` real-STT / native-reviewed transcripts** and **`>= 30` adversarial cases** (currency traps, `块`, per-unit math, prompt injection) | Eliminates AI-template & small-`n` bias; `0/300` bounds true false-YES rate `<= 1.0%` (95% Clopper-Pearson upper bound) |
| **False-YES Bound (Hard Blocker)** | **0 observed false YES** across Phase-1 (`n=120`) AND Phase-2 (`n >= 300`) (`<= 1.0%` 95% upper bound) | Single false YES at checkout violates core safety invariant |
| **Accuracy & Clarify Discipline** | Overall decision accuracy `>= 95%`, firm `>= 97%`, per-locale floor `>= 90%`; false NO `<= 2%`; over-clarify `<= 5%`; validator-caught schema/grounding errors `< 1%` (100% converted to `CLARIFY`) | Ensures fast model actually delivers Arm B's UX lift over Arm A |
| **Checkout Latency (Live)** | Interpreter round-trip **p50 `<= 450 ms`**, **p95 `<= 1,200 ms`** (`>= 100` sequential live calls on mobile-equivalent network); **hard timeout `2,000 ms`** -> Hardened Arm A / `CLARIFY` | Keeps total glasses checkout response within ~2s register tolerance |
| **Cost per Check** | Mean **`<= \$0.001` / check**, p95 **`<= \$0.002` / check** (cap `max_tokens <= 128`, cap `userCategoryCorrections` sent per call e.g. `<= 50`) | Keeps 100 checks/user/month under `\$0.10–\$0.20` |

If neither fast candidate clears all gates, **do not silently promote a slow reasoning model** — keep Hardened Arm A as default and iterate validators/prompting or re-evaluate models.

### 7. Sequencing
1. **Stage 1 (Offline, No Keys, No Network):** Fix Arm A `bn`/multilingual derived-total false-YES bug -> build Deterministic Validator Wrapper (including `zh` `块` currency guard, amount-span grounding, correction precedence/tie guard) -> build strict Egress DTO & Local-Only fallback mode -> draft privacy policy amendment & default-OFF consent UX.
2. **Stage 2 (Gating Eval — Requires Separate Owner Sign-Off for Eval Keys):** Build & freeze Phase-2 holdout (`n >= 300`, native/real-STT + adversarial) -> run blind side-by-side eval of `gpt-6-luna` (`reasoning: none`) and `claude-haiku-5-5` with live latency/cost capture.
3. **Stage 3 (Activation Gate — Requires Explicit Owner Authorization):** Verify all gates green + ZDR/no-training API confirmation + consent UX sign-off -> authorize opt-in live provider flag.

---

## Critical Issues (must fix)
- **Fast production models are unbenchmarked:** Phase-1 Arm B used Gemini 4 Neon High (frontier reasoning model), not `gpt-6-luna` (`reasoning: none`) or `claude-haiku-5-5`; zero live latency or cost data exists.
- **Arm A fallback has a confirmed firm false YES:** `tc-35bb5d0d1382` (`bn`: `"দুটো কফি প্রতিটা ৩ ইউরো"`) silently commits EUR 3 -> `YES`. Must be fixed before Arm A can serve as fallback.
- **Deterministic validator wrapper is not yet built:** [`validatePrediction`](../../tools/matcher-ab/tools/lib.mjs) only checks JSON shape and category allowlist; it lacks amount-span grounding, derived-total blocking, strict EUR/`zh` `块` currency guarding, and deterministic correction precedence/tie enforcement.
- **Privacy rule & consent gate conflict:** Current privacy rule prohibits off-device transcripts; opt-in consent UX, strict egress DTO isolation, and provider ZDR confirmation are required before any live activation.

## Warnings
- **Corpus validity caveats:** Phase-1 (`n=120`) is AI-authored, templated across locales (correlated cells of 1–5), has no native speakers or real STT audio/ASR noise, and its author read Arm A's parser source before authoring. Do not treat `118/120` as a shipping accuracy guarantee.
- **Contestable policy sensitivity:** 13/120 gold labels are contestable and 14 golds depend on Rubric Rule 5 (derived totals -> `CLARIFY`). Both Arm B errors (`tc-be9899b312f9`, `tc-b8cf8baab570`) were contestable `zh` cases that landed on `NO` only because of tight-cap snapshots.
- **Prompt injection untested:** Neither Phase-1 nor [`validatePrediction`](../../tools/matcher-ab/tools/lib.mjs) tests adversarial spoken transcripts attempting to coerce amounts or categories.

## Suggestions
- Cap and pre-filter `userCategoryCorrections` (e.g., deterministic substring/fuzzy candidate pre-selection or hard cap at 50 entries) to prevent prompt bloat from breaking the `\$0.001`/check cost and `1,200 ms` p95 latency budgets for long-lived users.
- Emit structured local-only telemetry counters (no raw transcripts) for validator rejection reasons (`CURRENCY_GUARD`, `UNGROUNDED_AMOUNT`, `DERIVED_TOTAL`, `TIMEOUT_FALLBACK`) so regressions in production models surface immediately without logging user speech.

## Verdict
**NEEDS WORK**

Architecture decision is **locked** (Opt-in Arm B + Deterministic Validators as target default; Hardened Arm A as offline/keyless/opt-out fallback; Hybrid C rejected), but **live provider activation is BLOCKED** pending Stage 1 hardening and Stage 2 fast-model benchmark gates.

### Fix Card (Next Worker — Stage 1 Only, No Live Keys / No Network)
1. **Harden Arm A fallback:** Add multilingual derived-total / per-unit cue detection (including `bn` `প্রতিটা`) to eliminate `tc-35bb5d0d1382` false YES; re-verify `0` false YES on Phase-1 (`n=120`).
2. **Implement Deterministic Validator Wrapper:** Wrap model `Prediction` output with: (a) strict schema + category allowlist, (b) verbatim `amountSpan` grounding + digit/derived-total cross-check, (c) strict EUR + `zh` colloquial currency (`块`/`塊`/`毛`/`角`) -> `CLARIFY (CURRENCY)` guard, (d) deterministic `userCategoryCorrections` longest/newest/exact-tie -> `AMBIGUOUS_CATEGORY` enforcement, and (e) fail-closed-to-`CLARIFY` on any validator rejection (never falling back to Arm A on validator failure).
3. **Enforce Egress Isolation & Keyless Mode:** Build allowlist-only egress DTO (`{ locale, transcript, allowedCategoryIds, userCategoryCorrections }`) with unit tests asserting zero budget/balance/verdict fields, plus default-OFF opt-in consent UX and explicit Local-Only status indicator.
4. **Prepare Stage 2 Benchmark Harness:** Author & lock Phase-2 holdout (`n >= 300`, native/real-STT + adversarial) and latency/cost harness ready for Owner-authorized evaluation of `gpt-6-luna` (`reasoning: none`) and `claude-haiku-5-5`.

---

## Stage 1 Status (offline, no keys, no network) — implemented, branch `two-cents/interpreter`

**Authorization boundary unchanged:** nothing here enables a provider, adds credentials or sends a transcript off-device. `INTERPRETER_CLOUD_ENABLED` is `false`; no provider adapter exists (only an injected `ModelClient` type used by tests).

### What was built
- **Hardened Arm A:** derived-total cues added for `bn` (`প্রতিটা/প্রতিটি/প্রত্যেক*`), `hi` (`प्रति`, `हरेक`), `ar` (`للواحد/للقطعة`), English (`apiece/every/tips/percentage`); `zh` `块/塊/毛/角` after a number without an explicit EUR marker -> `NON_EUR_CURRENCY` clarify (`毛衣`, `三角形` compounds are not affected). Files: `pocketcap/src/checkout/parse.ts`, `pocketcap/src/i18n/checkout/{lexicons,amount}.ts`.
- **`pocketcap/src/interpret/`:** `egress.ts` (4-key allowlist DTO, transcript cap 300 chars -> over-long is rejected not truncated, corrections capped at 50 newest-first), `schema.ts` (strict model output incl. verbatim `amountSpan`, `itemCategoryId`, `correctionConflict`), `guards.ts` (numeral normalization, grounding, derived-total, EUR guard, injection phrasing), `corrections.ts` (longest > newest > tie -> ambiguous), `validator.ts` (all five gates, fail-closed, never falls back to Arm A after a model response), `interpreter.ts` (`Interpreter`, keyless `LocalOnly`, injected-client model interpreter, `selectInterpreter`), `flags.ts`.
- **Replay:** `tools/matcher-ab/tools/replay-validated.mjs` (see README there).

### Measured results (frozen Phase 1, n=120, corpus `05f3c1f0…`; `node tools/replay-validated.mjs`, round 3)
| Arm | decision ok | firm | false YES | false NO | over-clarify | under-clarify |
|---|---|---|---|---|---|---|
| A baseline (6fcd32c) | 95/120 | 87/107 | 1 | 2 | 21 | 2 |
| **A hardened** | **110/120** | **102/107** | **0** | 2 | 7 | 1 |
| B-Neon (raw predictions, unvalidated) | 118/120 | 107/107 | 0 | 0 | 0 | 2 |
| **B validated** (Neon predictions through the wrapper) | **113/120** | **103/107** | **0** | 0 | 6 | 1 |

- **0 false YES in both arms.** A-hardened's confirmed baseline false YES (`bn` `প্রতিটা`) is closed.
- **B-validated now converts 7 of Neon's commits to CLARIFY** (all fail-closed): (1) contestable `en` `coffee six fifty` and (2) fr `ordinateur portable 1 299 €` / zh `晚饭六块五` (policy / unverifiable grouping / RMB colloquial); (3) four FIRM rows - `ar` `... لا سبعين يورو`, `bn` `... না সত্তর ইউরো`, `hi` `... नहीं सत्तर यूरो`, `fr` `... euh non soixante-dix euros` - because a bare "no"/"non" is deliberately NOT a self-correction cue (it can also reject the other price). This costs 4 firm decisions (107 -> 103) and is a product trade-off to revisit with Phase-2 real data, not a bug. Note these were hit by earlier rounds' cue policy, not by round 3.
- **Locked policy (round 3):** an UNMARKED spoken number pair (`eighteen fifty`, `six fifty`, `nine ninety nine`, `eighteen fifty euros`) is 100x magnitude-ambiguous (18.50 vs 1,850) and always CLARIFYs (`AMBIGUOUS_AMOUNT`) in Arm A and (`CLARIFY`) in Arm B; marked forms (`eighteen euros fifty`, `18 euros 50`, `€18.50`) stay exact. Cost on Phase 1: `en-asr-02` (`coffee six fifty`, adjudicated *contestable*) now clarifies: 0 firm regressions, +1 contestable over-clarify. Demo/fixture phrases moved to `Groceries eighteen euros fifty`.
- **Structural fixes (round 3):** (a) spelled-out rewriting is now CLOSED-WORLD (`numerals.ts`): in digitless text a number-like token the grammar does not model inside or adjacent to a numeric span (es `ciento/cien/doscientos/billón`, fr `cent(s)`=100 / `milliard`, hi `सौ`, bn `একশো/শত/লক্ষ`, ar `مئة/مائة/ألفين/مليار`, zh `零/〇/亿/億`), or one unknown token between a number run and its marker, returns `AMBIGUOUS_AMOUNT` instead of silently truncating (`ciento cincuenta euros` was EUR 50). Explicit unmodelled lists are kept as a second layer. French `cent/cents` are never cent words digitless; digit `5 cents` still works. (b) ONE shared cue module `i18n/checkout/cues.ts` (foreign currency words, `2x/x2` multiplier regex, pair-tail words, self-correction cues, magnitude/fraction words) imported by `parse.ts`, `lexicons.ts` and `guards.ts`; `rather/plutôt/不是/enfin/بل` are no longer cues and a cue waives `MULTIPLE` only when it lies strictly between the last two candidates. (c) Boundary-aware EUR marker in spelled corrections (no `eur` in `coiffeur`, no `欧` in `北欧`). (d) Guards: unmerged `1 299 €` digit runs flag, repeated identical prices are MULTIPLE, digits+spelled mixes and Arabic/Hindi/Bengali magnitude words (folded, with proclitics) flag, euros+bare-cents needs an unambiguous tail, unmarked non-count numbers beside a marked price flag, per-unit lift by a stated total never applies with a correction cue or several marked prices. `LOCALE_UNSUPPORTED` now reports `UNSUPPORTED_LOCALE`.
- **Replay caveats (do not over-read):** Neon predictions predate `amountSpan`/`itemCategoryId`; the replay therefore grounds against "predicted cents appear as a price unit in the transcript" and treats the model's final `categoryId` as its `itemCategoryId` (legacy mode, flag `legacyNoSpan`, not available to the app). The strict single-unit span rule and the taught-vs-item rule are unit-tested but not benchmarked until Stage 2 produces real spans. Digitless non-English amounts are now verified by the deterministic locale parser (exact cents or CLARIFY), not by substring presence. Residual limits: the closed-world guard is exact inside the span but only heuristic for the neighbouring token (ordinary item words next to a number must be allowed, so an unlisted/unknown number word that does not match the per-locale number-like patterns could still be skipped); zh/Indic/Arabic coverage is a starter lexicon, not a full grammar. Phase-1 is AI-authored and rules were tuned while looking at it; the Phase-2 holdout is required before any claim. Neon has repeatedly found new unmodelled number words: expect more.
- Stricter than the record: any foreign currency word/symbol -> CLARIFY with no "explicit EUR override" (fail-closed); prompt-injection phrasing -> CLARIFY (`INJECTION_SUSPECTED`, best-effort list, the structural gates are the real defence).
- Tests: `tests/interpret.{egress,validator,interpreter}.test.ts` + `m3.checkout`, `m6.amount` (round-3 regression vectors for every Neon section); combined affected suites: 961 tests passing.

### Default-OFF consent copy (draft; UI out of scope)
> **Smarter purchase understanding (off by default)**
> Turn on to let Two Cents send what you say to **{Provider name}** so it understands more phrasings and languages.
> **What is sent:** the text of that one spoken request, your language, and the phrases you taught Two Cents (for example "corner shop → groceries"). **Nothing financial leaves your phone:** no balances, budgets, limits, bills, goals, history or verdicts, and never audio. Your verdict is always calculated on your device.
> **Provider terms:** {Provider name} processes it under a zero-data-retention, no-training agreement.
> **You are in control:** turn this off any time in Settings with one tap; Two Cents immediately goes back to on-device understanding (it works offline, and may ask you to clarify more often).
> [Keep it off] [Turn on]
