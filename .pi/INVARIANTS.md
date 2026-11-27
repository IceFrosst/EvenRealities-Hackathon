# PocketCap — Executable Invariants

Project-specific invariants derived from [SPEC.md](../SPEC.md) and the completed OpenAI (`c4d65beb`) + verified Gemini 4 Neon High (`125b2688`) council critiques. Design preflight checks run before coding; implementation assertions remain `pending` until their milestone exists and is executed.

## Design Preflight Assertions (Pre-Code)

- **DP-1 (`council-json-valid`):** `.pi/architecture-council.json` parses cleanly, matches the requirements digest of `docs/research/POCKETCAP_COUNCIL_BRIEF.md`, records both completed seats (`openai`, `gemini`) with non-pending run IDs/artifacts, and records the explicit owner waiver for the pending `claude` seat without relabeling `claude` completed.
  - Command:
    ```bash
    node -e 'const fs=require("fs"),c=require("crypto");const j=JSON.parse(fs.readFileSync(".pi/architecture-council.json","utf8"));const d="sha256:"+c.createHash("sha256").update(fs.readFileSync(j.briefPath)).digest("hex");if(j.requirementsDigest!==d)throw new Error("digest mismatch");const by=Object.fromEntries(j.seats.map(s=>[s.seat,s]));if(by.openai.status!=="completed"||by.gemini.status!=="completed")throw new Error("missing completed seats");if(by.claude.status!=="pending")throw new Error("claude must remain pending");if(!j.ownerWaiver||!j.ownerWaiver.waivedBy||!j.ownerWaiver.timestamp)throw new Error("missing ownerWaiver");console.log("DP-1 OK",d);'
    ```
- **DP-2 (`spec-and-milestones-present`):** `SPEC.md`, `.pi/INVARIANTS.md`, and the M1–M8 milestones in `docs/research/POCKETCAP_SUBMISSION_PLAN.md` all exist and pass `git diff --check`.
  - Command:
    ```bash
    test -s SPEC.md && test -s .pi/INVARIANTS.md && grep -q "M8 —" docs/research/POCKETCAP_SUBMISSION_PLAN.md && git diff --check && echo "DP-2 OK"
    ```

## Implementation Assertions (Pending Until Built)

All commands run from `pocketcap/` once scaffolded in M1+.

| ID | Milestone | Invariant | Exact Command | Status |
|---|---|---|---|---|
| **IA-01** | M1 | Typecheck + build of frozen contracts, Even Hub shell, and 7-script (`en,zh,hi,es,ar,fr,bn`) layout/bidi isolation checks pass with zero secrets in built client assets. | `npm --prefix pocketcap run typecheck && npm --prefix pocketcap run build && npm --prefix pocketcap run test:m1` | `passed` |
| **IA-02** | M2 | Deterministic EUR integer-cent engine passes goal protection (`GOAL_AT_RISK`), preexisting vs. worsened shortfall (`EXISTING_SHORTFALL_WORSENED`), event-time pre-payday solvency, hold+posted and confirmed-bill+debit dedup, own-transfer exclusion from spend (not liquidity), unconfirmed `SUGGESTED` bill exclusion, bounded uncertainty flip gate (`CLARIFY`/`REFRESH_REQUIRED`), and zero-write check invariant. | `npm --prefix pocketcap run test:engine` | `passed` |
| **IA-03** | M3 | End-to-end synthetic checkout loop passes YES, goal-driven NO, clarification, one-tap `Save for later` + `Recheck` (zero spend mutation, duplicate-tap idempotent), remembered category corrections, and verified-facts fallback when explanation provider times out or attempts to contradict verdict/amounts. | `npm --prefix pocketcap run test:checkout` | `passed (keyless preview)` |
| **IA-04** | M4 | Cash voice flow passes read-only preview, double `confirmCashSpend` and double `undoCashSpend` idempotency (same `idempotencyKey`), conflict rejection on reused key with different payload, ATM-to-cash non-double-count, and phone setup/review UI checks. | `npm --prefix pocketcap run test:cash` | `passed (keyless preview; typed cash entry, no voice)` |
| **IA-05** | M5 | BFF rejects extra/PII fields (`rawHistory`, names, IBANs) with `400`, enforces zero silent provider switching when selected provider fails, isolates all API keys server-side (0 secret patterns in built client bundle), and keyless fixture mode makes 0 outbound network calls with deterministic output. | `npm --prefix pocketcap run test:privacy` | `partial: passed with MOCK provider routes only; live provider verification pending` |
| **IA-06** | M6 | All 7 contest languages (`en,zh,hi,es,ar,fr,bn`, excluding Lithuanian) pass exact EUR numeric parsing (0 silent misparses; ambiguous → `CLARIFY`), localized rendering/bidi checks, and provider grounding checks. | `npm --prefix pocketcap run test:i18n` | `partial: parsing + rendering passed (keyless, browser only); provider grounding pending M5` |
| **IA-07** | M7 | Latency harness records cold menu-to-PTT, speech-end-to-card (decoupled from async `/v1/explain`), AI explanation latency, fallback rate, and paired phone-vs-G2 trials with explicit simulator vs. hardware labeling. | `npm --prefix pocketcap run test:bench` | `partial: harness only; hardware, simulator, live provider and paired phone trials not done` |
| **IA-08** | M8 | Clean-checkout reproducibility, secret/PII scan, live-Revolut-disabled guard, and README/claim-to-test audit pass. | `npm --prefix pocketcap run test:submission` | `pending` |

## Local ChatGPT-plan mode

- **SIWC-01 — pending:** Offline callback/PKCE/ID-token/scope tests, replay and loopback protection, no credential egress, approved fixed Responses request, bounded terminal-stream verification, and unchanged verdict/fallback under disconnect and failure. Command: `npm --prefix pocketcap run test:siwc`. Offline implementation and tests exist (`pocketcap/scripts/siwc/README.md`); still pending the owner live check.
- **SIWC-02 — pending:** Default bundle contains no SIWC endpoints and does not call providers; mock checkout still works. Commands: `env -u VITE_POCKETCAP_BFF -u POCKETCAP_BFF_PROXY_TARGET npm --prefix pocketcap run build` and `npm --prefix pocketcap run test:privacy` (bundle scan: `tests/m5.siwc.bundle.test.ts`).
- **SIWC-03 — pending / owner only:** Start `npm --prefix pocketcap run dev:chatgpt`; after policy/eligibility and loopback preflight, the owner completes sign-in, requests one synthetic panel explanation, verifies fallback and disconnects. This must never run in CI.
