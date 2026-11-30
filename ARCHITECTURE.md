# Two Cents — Architecture & Security Map

App source lives in `pocketcap/` (original working codename). Backend lives in `backend/` (Cloudflare Worker) and `relay/` (Vercel serverless relay).

---

## 1. Core Architectural Invariant: Deterministic Math, Untrusted LLMs

```text
Spoken / Typed Purchase ("coffee 4.50 euros")
        │
        ├──► Voice (/v1/stt) and AI parse (/v1/interpret -> openai/gpt-6-luna), plan or own key
        │      • Receives ONLY: transcript, locale, currency, allowed category IDs
        │      • NEVER receives balances, transactions, goals, or bills
        │      • Validated strictly on-device; transport errors fall back to local parser
        │
        ▼
Local Deterministic Engine (pocketcap/src/engine/)
        │  • Integer minor units (cents) only — rejects floats/NaN
        │  • Event-time solvency check across every bill due before payday
        │  • Protected goal guard (no silent reallocation)
        │  • Bounded reconciliation (safeMin / safeMax -> CLARIFY if verdicts disagree)
        │  • Output: authoritative YES | NO | CLARIFY | REFRESH_REQUIRED
        │
        ├──► Immediate G2 576×288 Lens Render + Phone Display
        │
        └──► Optional async explanation (/v1/explain)
               • English; allowlisted verdict facts only (live and sample), never raw transactions or identifiers
               • Closed-world guard rejects invented/contradictory numbers -> local template fallback
```

---

## 2. Two AI Modes & Egress Matrix

Users pick the **Two Cents Plan** ($2/mo after a 14-day free trial, Stripe test mode) or **their own API key (BYOK)**. Every AI feature works on **real connected live data and on sample data** (sample data is only a preview). There is no third "local" or demo-AI mode: the on-device parser and templates run only as the automatic offline/timeout/error fallback, and answer every purchase when neither mode is set up.

| Feature | Two Cents Plan (Worker's OpenRouter key) | BYOK (OpenAI / Anthropic / OpenRouter) | What leaves the device |
|---|---|---|---|
| **Purchase verdict** (`YES`/`NO`/`CLARIFY`) | On-device deterministic engine | On-device deterministic engine | **Nothing** |
| **Purchase parsing** (`/v1/interpret`) | `openai/gpt-6-luna` (`PLAN_GATE` + `DAILY_REQUEST_CAP`) | User's pinned provider | Transcript, locale, currency, allowed category IDs only (never balances) |
| **Personalise by voice** (`/v1/personalise`; branch `feat/lens-flows`, Worker not yet deployed) | `PLAN_GATE` + `DAILY_REQUEST_CAP`, same hosted provider as parsing | User's pinned provider | Exactly four keys: locale, transcript (at most 300 characters, refused rather than cut), the fixed list of known category IDs, home currency. Never balances, goals, bills or limits. Sent only when the on-device grammar finds no change and a plan or own key is set. The reply is validated on the device before anything is proposed, and a tap is needed to apply it. |
| **Demo Speak button** (`#/demo` only) | Not used | Not used | Nothing goes to the Worker. The browser's own speech recognition (Web Speech API) runs; the browser may send the audio to its vendor's speech service. Two Cents does not receive it. The recognised text then follows the typed-text path. |
| **Verdict explanation** (`/v1/explain`) | `openai/gpt-6-luna` (live + sample) | User's pinned provider (live + sample) | Allowlisted verdict facts: amount, category, verdict and derived safe-to-spend / shortfall / goal-impact numbers. Never raw transactions, merchants, account identifiers, keys. A closed-world guard rejects any answer with an invented number. |
| **Read-only AI chat** (`/v1/chat`) | `openai/gpt-6-luna` (live + sample + optional note) | User's pinned provider (live + sample + optional note) | Context the person allowed for that session (balances, recent spending, goals, bills, limits, optional note); credential, IBAN and card-number patterns are rejected on the phone and the Worker |
| **Voice** (`/v1/stt`) | `openai/gpt-transcribe` via OpenRouter (`STT_SERVER_KEY_ENABLED` + `PLAN_GATE`) | OpenAI or OpenRouter + session consent | One 16 kHz s16le mono clip, wrapped in WAV in memory, never stored |
| **FX conversion** (`/v1/fx/rates`) | ECB daily reference rates via the Worker | Same | Currency codes only |
| **Live read-only sources** | `/v1/etherfi/*` (via `relay/`) or `/v1/connect/*` | Same | Read-only credentials only reach their own provider; never stored or logged on the Worker, never sent to an AI |

Operational note: `PLAN_GATE="1"` makes the plan's AI require a trial or plan, but only on a Worker that has Stripe configured (`STRIPE_SECRET_KEY`); without it the server-funded AI is open (still under the daily cap).

---

## 3. Module Map

### `pocketcap/src/` — Even G2 Shell & Phone Companion
| Directory / File | Responsibility |
|---|---|
| `contracts/` | Frozen data types (`BudgetSnapshot`, `VerdictResult`, `ExplainRequest`, `CashOperation`, `WishlistItem`, `SupportedCurrency`) |
| `engine/` | Pure deterministic math: `evaluatePurchase.ts`, `solvency.ts`, `reconcile.ts`, `syntheticFixtures.ts` |
| `checkout/` | Checkout state machine, strict fact projection, closed-world explanation guard, wishlist store |
| `cash/` | Separate mutating cash ledger with payload-hash idempotent `confirm` and compensating `undo` |
| `interpret/` | Optional LLM transcript interpreter client, egress boundary, schema validator, correction overrides |
| `i18n/` | 7-locale (`en`, `zh`, `hi`, `es`, `ar`, `fr`, `bn`) numeral/amount/category parsing and Unicode LRI/PDI bidi isolation |
| `shell/` | Even Hub SDK bridge adapter, `576×288` layout engine, mic PCM capture, checkout & speech controllers. Also `lensRouter.ts` (single entry for transcripts, taps and double taps; asks flows in order), `spendingSession.ts` (spending session lens flow) and `personalise.ts` (personalise lens flow: propose, tap to apply, 5-second undo) |
| `session/` | Pure spending-session logic (no DOM, network or storage): parsing of start cues and items, state machine, cards, one pending hold for the total, saved-session parsing |
| `personalise/` | Pure personalise-by-voice logic: English cue matcher and local grammar, strict schema and validator, date and amount grounding, resolver into a concrete setup change, effect on safe to spend, the four-key egress DTO (`egress.ts`) and the local-first interpreter (`interpret.ts`) |
| `sources/` | Read-only live money connectors (`etherfi.ts`, `exchangeSource.ts`, `exchangeAuth.ts`, `moneySource.ts`) |
| `onboarding/` | First-run flow (`model.ts`, `view.ts`, `goals.ts`): currency, goal, limits, money source, glasses tip, plan/BYOK |
| `app/` | Session orchestration: encrypted `secureStore.ts` + `persistence.ts`, `byok.ts`, `hostedAi.ts`, `plan.ts`, `aiChat.ts`, `route.ts`; demo Speak button (`demoVoice.ts`, `demoVoiceView.ts`) |
| `bff/` | Browser-side Worker client; `createPersonaliseClient` posts to `/v1/personalise` |
| `phone/` | Companion UI (`controller.ts`, `derive.ts`, `format.ts`, `charts.ts`, `styles.ts`, `view.ts`). *Note: `view.ts` is intentionally organized into marked sections (App Bar, Home Hero, Log Cash sheet, Saved panel, Spending/Bills, Settings, AI Chat, and Renderers).* |
| `main.ts` | Top-level composition root wiring `SyntheticSessionState`, G2 shell, phone UI, demo harness (`#/demo`), and Worker health probe |

### `backend/src/` — Cloudflare Worker API & Static Host
| File | Responsibility |
|---|---|
| `index.ts` | Router, CORS allowlist, `DailyCap` Durable Object, `RATE_LIMITER`, `planGate`, and all `/v1/*` handlers (including `handlePersonalise`) |
| `chat.ts` | Strict `/v1/chat` schema validator, secret-pattern scrubber, and upstream provider dispatch |
| `byok.ts` & `shared/providers.mjs` | Pinned model/URL policy (`openai/gpt-6-luna` with `reasoning: { effort: 'none' }`), BYOK header parsing & error mapping |
| `billing.ts` | Stripe Checkout, session confirmation, subscription status cache, cancel, and Customer Portal |
| `etherfi.ts` | OAuth2 PKCE + MCP proxy via `ETHERFI_RELAY_URL` |
| `connect.ts` & `shared/connectors.mjs` | Read-only Bitpanda, Coinbase, and Bybit balance/transaction proxies |
| `stt.ts`, `fx.ts`, `validate.ts`, `guard.ts`, `limits.ts` | PCM→WAV STT, FX cache, strict JSON schema checks, closed-world currency guard, bounded stream reads |

### `relay/api/etherfi.js` — Vercel Egress Relay
Single zero-dependency serverless function pinning outbound targets to `https://mcp.ether.fi/oauth2/register`, `/oauth2/token`, and `/mcp`, authenticated via `x-relay-secret`, with strict 16 KB request / 256 KB response / 4 s timeout bounds and zero logging.

---

## 4. Security & Quality Gates

- **Bundle security (`pocketcap/tests/m1.bundle-security.test.ts`):** Verifies the built frontend bundle contains zero API key prefixes, secret env names, or forbidden bank/open-banking credentials.
- **Submission audit (`pocketcap/scripts/submissionAudit.ts`):** Checks `claims.json` evidence links, secret/PII scans, and disclosure blocks.
- **Worker caps (`backend/wrangler.toml`):** Per-IP rate limit (`20 req / 60 s`), global `DAILY_REQUEST_CAP` (`1500/day` hosted AI), separate `CONNECT_DAILY_CAP`, `BYOK_DAILY_CAP`, and `BILLING_DAILY_CAP` counters, all failing closed.
