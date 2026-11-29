# PocketCap — Architecture & Product Specification (M1–M8 Baseline)

> **Status note:** This document preserves the original M1–M8 synthetic EUR baseline specification written under the working codename **PocketCap**. For the current **Two Cents** multi-currency app, Cloudflare Worker backend, live read-only connectors, billing, and AI chat architecture, see [README.md](README.md) and [ARCHITECTURE.md](ARCHITECTURE.md).

**Status:** Accepted for synthetic prototype build (Track 04 — AI Assistants & Work) following blind critiques from OpenAI (`gpt-6.1-sol`, `c4d65beb`) and verified Gemini 4 Neon High (`125b2688`), with explicit owner waiver of the deferred Claude Fable seat on `2026-11-24`. Live Revolut access remains out of scope for this build. Target: **Thu Nov 26** (internal deadline **Fri Nov 27 EOD Vilnius**).

The [local ChatGPT-plan extension](docs/research/TWO_CENTS_SIWC_SPEC.md) has its own accepted design and pending implementation/live gates. The owner has separately expanded the hackathon goal to read-only Revolut testing by judges and users without business verification; the design and access for that part are pending. The original synthetic scope below remains the baseline for the current build.

## 1. Product Promise & Scope

PocketCap is a standalone foreground **Even Hub** app for **Even G2** (`576×288` monochrome green, mic + tap/ring, no speaker/camera) with a phone-sized setup/review UI, isolated cleanly under `pocketcap/`.

- **Checkout loop (G2, read-only):** Menu launch → press-to-talk → parse exact EUR integer-cent amount + category → evaluate deterministic rules/goals → immediately render authoritative `YES`/`NO` + exact EUR amount + goal/rule impact → asynchronously show one short localized trade-off explanation from the user-selected AI provider → on `NO`, one-tap **Save for later** (and later read-only **Recheck**). Neither checkout nor wishlist ever logs spend.
- **Cash entry loop (G2, mutating):** Separate voice flow: `previewCashSpend` (read-only) → explicit `confirmCashSpend(draftId, idempotencyKey)` → compensating `undoCashSpend(entryId, idempotencyKey)`. Reusing an `idempotencyKey` with identical input returns the prior result; reusing it with different input is rejected. Cash debits the cash ledger without double-deducting the bank balance.
- **Phone setup/review UI:** Labeled synthetic EUR profile controls, editable starter categories + remembered category corrections, recurring bill confirmation, wishlist review/recheck, provider & language settings with egress disclosures, and a basic monthly category summary (bars-vs-pie stays non-blocking).
- **Planned onboarding:** Choose a money source, then choose how to use AI. See [Two Cents onboarding](docs/research/TWO_CENTS_ONBOARDING.md); this is a product requirement, not a change to the verified synthetic baseline.
- **Explicit non-goals:** No live bank credentials/Revolut ingestion in contest build, no spreadsheets, no Telegram, no background HUD/alerts, no payments/custody/trading/investment advice, no Lithuanian locale.

## 2. Topology & Council Resolutions

```text
[ Even G2 Lens UI (Even Hub SDK) ] <---> [ Phone Setup / Review UI ]
                 \                                 /
                  v                               v
   +-----------------------------------------------------------+
   |  Local Deterministic Core (Zero Network at Launch)        |
   |  - Integer-cent EUR ledger & event-time solvency engine   |
   |  - Read-only Checkout/Wishlist | Mutating Cash Ledger     |
   |  - Remembered Category Overrides + Local Lexicon Fallback |
   |  - 7-Language Verified-Facts Fallback Templates           |
   |  - Session-Only In-Memory Store ("SYNTHETIC · SESSION")   |
   +----------------------------+------------------------------+
                                | (0 calls in Keyless Fixture Mode)
             +------------------+------------------+
             v                                     v
  [ Disclosed STT Route ]               [ Thin Stateless BFF Proxy ]
  - Short PTT audio -> transcript       - Server-side keys only:
  - Zero server audio retention           claude (default) | openai | openrouter
                                        - POST /v1/explain (strict allowlist)
                                        - Zero silent provider switching
```

**Resolved council nuances:**
1. **Event-time solvency (OpenAI):** Check solvency at every obligation timestamp up to next payday, not only end-of-window totals, so an earlier bill before payday cannot be masked by later income.
2. **Preexisting shortfall rule (OpenAI + Gemini):** Any purchase that puts a protected goal at risk (`GOAL_AT_RISK`) or worsens an existing deficit (`EXISTING_SHORTFALL_WORSENED`) is `NO`, reporting preexisting and projected shortfall separately; no silent reallocation across goals or buckets.
3. **Bounded reconciliation & uncertainty gate (OpenAI + Gemini):** Represent ambiguous hold/debit/bill overlaps and unconfirmed `SUGGESTED` bills as bounded alternatives (`safeMin`/`safeMax`). If `verdict(safeMin) !== verdict(safeMax)` or input amount/category is materially ambiguous, return `CLARIFY` or `REFRESH_REQUIRED` instead of guessing; if both bounds agree, return the deterministic verdict.
4. **AI explanation boundary (OpenAI + Gemini):** Deterministic code renders the authoritative verdict, exact EUR amount, and reason code immediately; `POST /v1/explain` runs asynchronously with a strict allowlisted `VerifiedFactsPayload` (zero raw bank history, merchant strings, names, or IBANs; extra fields rejected with `400`). The selected model authors one short localized trade-off line; client strips control/bidi-override chars, caps length, never parses verdict/numbers back from prose, and falls back to localized verified-facts templates on timeout, error, or numeric/verdict contradiction—with zero silent provider switching.

## 3. Frozen Core Contracts (`pocketcap/src/contracts/`)

- **Money:** Integer EUR cents (`number`, `Number.isSafeInteger(v)`). Reject floats, `NaN`, non-EUR, and `<= 0` amounts at parser/API boundaries.
- **Snapshot (`BudgetSnapshot`):** Immutable, versioned, explicitly tagged `dataMode: "SYNTHETIC_SESSION" | "KEYLESS_FIXTURE"`, with `asOfIso`, `nextPaydayIso`, accounts (included EUR liquid + cash), active holds, posted debits, confirmed vs. `SUGGESTED` recurring bills, protected goals, category caps, and `userCategoryCorrections`. Own internal transfers carry `isOwnTransfer: true` (excluded from spend totals, included in per-account liquidity).
- **Evaluation (`evaluatePurchase(snapshot, intent) -> VerdictResult`):** Pure, read-only. Returns `verdict: "YES" | "NO" | "CLARIFY" | "REFRESH_REQUIRED"`, mutually exclusive `reasonCode` (`WITHIN_SAFE_SPEND | GOAL_AT_RISK | EXISTING_SHORTFALL_WORSENED | NEW_SHORTFALL | CATEGORY_CAP_EXCEEDED | AMBIGUOUS_INPUT | UNCERTAIN_DATA`), exact cent deltas (`safeBeforeCents`, `safeAfterCents`, `preExistingShortfallCents`, `projectedShortfallCents`, `goalImpactCents`), and `saveForLaterEligible` (`true` only on `NO`).
- **Explain (`ExplainRequest` / `ExplainResponse`):** Strict allowlist `{ schemaVersion: "1", provider: "claude" | "openai" | "openrouter", locale: "en" | "zh" | "hi" | "es" | "ar" | "fr" | "bn", facts: VerifiedFactsPayload }`.
- **Writes (`CashOperation` & `WishlistItem`):** Separate modules. Wishlist writes never touch spendable funds. Cash confirm/undo require `idempotencyKey` and payload hash verification.
- **Languages & Rendering:** Seven contest locales (`en`, `zh`, `hi`, `es`, `ar`, `fr`, `bn`; no Lithuanian). Wrap EUR numerals in Unicode LRI/PDI isolates (`\u2066...\u2069`) for Arabic RTL; flag any unverified glyph/dialect limitation rather than claiming support.

## 4. Build Milestones (M1–M8)

Every milestone ships with deterministic gates and a fresh, read-only Gemini 4 Neon High review (see [POCKETCAP_SUBMISSION_PLAN.md](docs/research/POCKETCAP_SUBMISSION_PLAN.md#build-milestones-and-independent-review)):

1. **M1 — Workspace, frozen contracts, Even Hub shell & 7-script simulator spike** (boot, cold menu-to-PTT timing, mic `--aid`, `576×288` layout, 7-script glyph/RTL check).
2. **M2 — Deterministic money, event-time solvency, goal & reconciliation engine** (full regression suite).
3. **M3 — Synthetic checkout loop (Claude default + Save for later + fallback)**.
4. **M4 — Cash voice entry, idempotent confirm/undo & phone setup/review UI**.
5. **M5 — Multi-provider BFF routing (Claude/OpenAI/OpenRouter), keyless fixture mode & privacy/key boundaries**.
6. **M6 — Seven-language parsing, category matching, provider grounding & `576×288` rendering matrix**.
7. **M7 — Latency instrumentation & paired cold-start phone-vs-G2 benchmark** (simulator vs. hardware labeled).
8. **M8 — Clean-checkout submission candidate, README disclosures, ~2-min demo recording & claim-to-test audit**.
