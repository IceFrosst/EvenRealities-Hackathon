# PocketCap architecture council — Gemini seat

Independent blind read-only critique, `antigravity-acp/gemini-4-neon:high`, run `125b2688-09d1-47a4-ae4f-751c19698f92` (`2026-11-24T21:32:28Z`–`21:34:46Z`), on the requirements in [the council brief](POCKETCAP_COUNCIL_BRIEF.md). Verified `gemini-4-neon-high` in `/tmp/agy_acp_server.par.*log.INFO.*` (220/220 entries `gemini-4-neon-high`, matching `23:32:32 EET`) and zero tool calls in the subagent session log. Coordinator’s summary of the completed seat, not a council decision. No SDK, device, provider, or test execution was verified by the reviewer.

## Recommended design and contracts

- **Local-first deterministic core + thin stateless BFF proxy (no cloud DB):** Keep the pure integer-cent EUR ledger/verdict engine, checkout/wishlist/cash separation, category override map + local lexicon fallback, verified-facts templates (7 languages), and labeled synthetic session-only in-memory storage locally so launch needs zero network. Route live explanations through a thin stateless BFF (`POST /v1/explain`) holding Claude, OpenAI, and OpenRouter keys server-side; disable all network in keyless fixture mode.
- **Deterministic money & uncertainty gate (`evaluatePurchase`):** Pure, read-only integer-cent evaluation (`safeBeforeCents = totalLiquidityCents - unmatchedPendingHoldsCents - unmatchedConfirmedBillsCents - protectedGoalFloorCents`). Exclude own internal transfers from spend while keeping them in account liquidity; never auto-reserve unconfirmed `SUGGESTED` recurring bills. Compute pessimistic/optimistic bounds (`safeMin`, `safeMax`) over input and data uncertainty; if `verdict(safeMin) !== verdict(safeMax)` or amount is ambiguous, emit `CLARIFY` or `REFRESH_REQUIRED` rather than guessing. Distinguish `GOAL_AT_RISK`, `EXISTING_SHORTFALL_WORSENED` (reporting pre-existing and projected shortfall separately), `NEW_SHORTFALL`, and `CATEGORY_CAP_EXCEEDED`.
- **Strict read/write separation:** Checkout and wishlist (`Save for later` enabled only after `NO`; `Recheck` read-only) cannot call ledger write methods. Cash spend uses a separate mutating pipeline: read-only `previewCashSpend` → idempotent `confirmCashSpend(draftId, idempotencyKey)` → append-only compensating `undoCashSpend(entryId, idempotencyKey)`.
- **Category resolution:** Deterministic lookup in user corrections first, then local multilingual lexicon/semantic suggestion; never requires an LLM call to pick a category.
- **Strict AI boundary (`POST /v1/explain`):** Render the deterministic verdict card immediately at speech-end + parse; run `/v1/explain` asynchronously so LLM latency cannot breach the speech-end-to-card SLO. Enforce a strict allowlisted `VerifiedFactsPayload` schema (reject unknown properties like raw bank history, merchant strings, names, or IBANs with `400`). Call only the user-selected provider (`claude` default); never silently switch providers on error/timeout—keep the local verified-facts fallback and show provider status. Treat LLM prose as untrusted display-only text (strip control and bidi-override chars, cap length, never parse verdicts/amounts back).
- **Deferred Revolut pilot gate:** Keep live bank ingestion disabled in the contest build. Do not rely on Revolut transaction IDs as sole dedup keys; reconcile via `(amountCents, direction, bookingDateWindow, saltedHash(normalizedDescriptor))`, mark `holdCoverage: "UNPROVEN"`, retain only an approved normalized field allowlist (dropping raw statements, counterparty names, IBANs, and free-text references in memory), and hard-gate activation behind a runtime self-test verifying OS/hardware keystore, AEAD encryption, verified crypto-shred deletion, and zero silent cloud/plaintext fallback.

## Rejected alternatives

- **LLM-first parsing/decisioning:** Violates deterministic money/writes, leaks raw history, couples card latency to LLM jitter, breaks keyless fixture mode.
- **Client-side API keys:** Violates key isolation and risks extraction/logging from bundle/WebView.
- **Cloud DB / server-side ledger:** Adds auth, PII liability, launch latency, and silent cloud fallback risk.
- **Auto-failover across providers:** Violates no-silent-switch and egress consent.
- **App-bundled encryption key in localStorage/SQLite:** False security without verified OS keystore and deletion; use labeled synthetic session-only in-memory mode until proven.

## Key risks, assumptions, and unknowns to measure

- **Assumptions requiring early proof:** Even Hub menu launch / PTT audio / one-tap input behavior; Even G2 font coverage and RTL/bidi shaping across `en`, `zh`, `hi`, `es`, `ar`, `fr`, `bn`; stateless BFF hosting with rate limits and `< 2 KB` payload cap; multilingual STT accuracy/latency within 5 s; lack of verified hardware keystore on Even Hub WebView today.
- **Preflight measurements:**
  - **M1:** Cold menu-to-PTT latency (p50/p95, offline) on G2 simulator/hardware paired against identical phone cold-start baseline.
  - **M2:** Multilingual STT latency and exact EUR numeric WER (including `.05`, `.50`, `.99`, `1000+` and non-Latin numerals).
  - **M3:** Actual G2 rendered glyph/shaping/RTL captures (wrapping EUR numerals in Unicode LRI/PDI isolates for Arabic).
  - **M4:** Per-provider (`claude`, `openai`, `openrouter`) explanation latency and timeout rate measured separately from the verdict card.
  - **M5 (pre-pilot):** Revolut API audit for hold coverage, ID stability, and own-transfer metadata.

## Falsifiable preflight and implementation acceptance tests (proposed, not run)

- **PF-1 (Glyph & RTL matrix):** Render `YES`/`NO`, `€42.50`, category, and 1-line reason in all 7 declared locales on G2 simulator/hardware; 0 tofu boxes, intact Indic conjuncts (`hi`, `bn`), joined Arabic RTL with unreversed `€42.50`.
- **PF-2 (Cold-start independence):** 20 offline launches (network blocked); launches cleanly with p95 menu-to-PTT `<= 1.0 s`, paired with phone baseline and labeled simulator vs. hardware.
- **PF-3 (Exact spoken EUR parsing):** 10 amounts per language across all 7 locales; 100% exact integer-cent match or explicit `CLARIFY`, 0 silent misparses.
- **AT-01 / AT-02 (Goal protection & shortfall distinction):** `€100` liquid, `€80` goal, `€25` check → `NO` (`GOAL_AT_RISK`), 0 writes, `Save for later` shown; existing `-€15` + `€10` check → `NO` (`EXISTING_SHORTFALL_WORSENED`) reporting `1500` vs. `2500` cents separately.
- **AT-03 (Material uncertainty flip gate):** `+€20` safe with `€30` unconfirmed `SUGGESTED` bill or overlap → `€10` check returns `CLARIFY`/`REFRESH_REQUIRED`, while `€50` check (NO under both bounds) returns `NO`.
- **AT-04 / AT-05 (Dedup, own transfers & recurring gate):** Matched `€40` hold+posted + matched `€60` confirmed bill+posted + `€200` own internal transfer → effective spend `€100`, liquidity updated without spend inflation; unconfirmed `€50` `SUGGESTED` bill excluded until confirmed.
- **AT-06 / AT-07 / AT-08 (Wishlist, idempotent cash & category overrides):** Wishlist save + recheck write 0 spend entries and flip `NO → YES` when balance suffices; double `confirmCashSpend` and double `undoCashSpend` with same `idempotencyKey` debit/reverse `€12.50` exactly once; remembered category corrections override suggestions and are removable.
- **AT-09 / AT-10 / AT-11 (AI isolation, keyless fixture & latency separation):** 0 API key matches in built client; BFF rejects extra fields (`rawHistory`) with `400`; tampered BFF text cannot alter UI verdict/amount; injecting 503/timeout on `claude` makes 0 calls to OpenAI/OpenRouter and falls back to local verified facts; keyless fixture mode makes 0 network calls with byte-identical outputs and visible `"SYNTHETIC · SESSION ONLY"` / `"KEYLESS FIXTURE"` banners; 4 s `/v1/explain` delay does not breach speech-end-to-card p95 `<= 5.0 s`.
- **AT-12 (Pre-pilot persistence & Revolut gate):** Unavailable keystore refuses live Revolut activation with 0 plaintext/cloud writes; verified pilot store retains 0 raw statements/names/IBANs and is unrecoverable after deletion and cold restart.

Full council acceptance remains pending until the Claude seat completes (or is waived) and `SPEC.md` + `.pi/INVARIANTS.md` are synthesized.
