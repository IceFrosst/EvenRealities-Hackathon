# Two Cents — Architecture & Security Map

App source lives in `pocketcap/` (original working codename). Backend lives in `backend/` (Cloudflare Worker) and `relay/` (Vercel serverless relay).

---

## 1. Decision flow: AI first, deterministic engine as the fallback

The purchase answer is **AI-first**. When an AI route is available (the demo AI on the demo page's sample data, the Two Cents Plan, or the person's own key plus the purchase consent), ONE `/v1/afford` call decides: verdict (`YES`/`NO`/`CLARIFY`), amount, item label, lens line and explanation are the model's, and the app shows them as received. There is no deterministic override of that answer. What still guards it: the strict reply schema (`validateAffordReply` on the Worker, `validateAffordReplyClient` on the phone) and the secret/PII scrubbers on every text. The model can be wrong; see the numbers in `tools/afford-eval/COMPARISON.md`.

```text
Spoken / Typed Purchase ("headphones for $150")
        │
        ├── snapshot stale (older than its freshness window)? ── yes ──► NO /v1/afford call; the engine's card shows
        │      (REFRESH · "Data uncertain: refresh first" for a purchase it could afford). A data PRECONDITION, not a veto
        │      of an AI answer: a verdict on numbers known to be out of date is not an AI judgement call.
        │
        ├── AI route available? ── yes ──► POST /v1/afford (ONE call; no /v1/interpret, no /v1/explain first)
        │      • Model: openai/gpt-6.1-terra, reasoning none (OPENROUTER_AFFORD_MODEL); BYOK keeps its own pinned model
        │      • Sends: the question + a bounded budget summary (safe to spend, daily allowance, days to payday,
        │        bills, goals, limits (each with its label and the words it covers) + itemCategory (the purchase category as the on-device
        │        matcher read it when confident, else null; a category limit applies only to that category), optional note) + live FX rates when the question names another currency
        │      • Reply: verdict, lensLine, explanation, parsedAmountMinor, itemLabel, quotedPrice (strict schema)
        │      • Foreign price: the model converts with the ECB rates the Worker adds, decides on the converted
        │        amount and shows both ("NO · $150 ≈ €138"); no rates -> it asks for the price in the home currency
        │      • Shown as-is on the lens (verdict line, wrapped explanation, hint) and on the phone (full text)
        │
        └── no AI route, or the call failed (network, timeout, 429/402/5xx, invalid reply) ──► silent fallback
               Local parser + deterministic engine (pocketcap/src/engine/)
               • Integer minor units (cents), event-time solvency, protected goals, bounded reconciliation
               • Labelled on-device; no error card; no second AI call
```

Save for later works on an AI NO (the model's amount and label; the category comes from the local parser, else `shopping`) and Recheck asks the AI again on the current numbers (same fallback). Without the purchase consent the phone sends only the words to `/v1/interpret` (never balances) and the engine decides.

The earlier deterministic guards were removed on purpose (owner decision): server `enforceAfford`, the client price-mismatch -> CLARIFY veto, "YES over safe -> NO" and the single-currency-price regex. The engine keeps its tested rules for the fallback, the wishlist bookkeeping and the phone's own recheck.

---

## 2. Two AI Modes & Egress Matrix

Users pick the **Two Cents Plan** ($2/mo after a 14-day free trial, Stripe test mode) or **their own API key (BYOK)**. Every AI feature works on **real connected live data and on sample data** (sample data is only a preview). The one exception is the public demo page (`#/demo`): on its **sample data** the hosted AI answers without a plan, a key or the consent step, but only while the built-in sample profile is untouched (any change you made, setup, cash or session holds, or restored saved data, needs the consent, like the plan route; the chosen home currency only relabels the sample and is sent), under its own `DEMO_AI_DAILY_CAP` counter. On the server `source: "sample"` is client-asserted and that branch is unauthenticated: it is limited by `DEMO_AI_DAILY_CAP`, the per-IP limiter and an allowlist of the sample profile's names (empty note; any other name takes the plan route). A plan user on the untouched sample also uses this demo counter. The own key is never sent to the demo route. The on-device parser, engine and templates run as the automatic offline/timeout/error fallback, and answer every purchase when no AI route is set up.

| Feature | Two Cents Plan (Worker's OpenRouter key) | BYOK (OpenAI / Anthropic / OpenRouter) | What leaves the device |
|---|---|---|---|
| **Purchase answer** (`/v1/afford`: verdict, amount, label, lens line, explanation) | `openai/gpt-6.1-terra` (reasoning none; `PLAN_GATE` + `DAILY_REQUEST_CAP`). Demo page, sample data only: no plan needed, `DEMO_AI_DAILY_CAP` (default 300) + per-IP limiter | User's pinned provider (needs the purchase consent). Fenced or text-wrapped JSON is accepted; the pinned model ids are unchanged | The question and a bounded budget summary: safe to spend, daily allowance, days to payday, payday date, bill names/dates/amounts, goal names/targets/saved, limits, optional note. No transactions, balances per account or identifiers. When the question names another currency the Worker adds ECB rates. If the call fails the on-device engine answers and nothing more is sent |
| **Purchase parsing** (`/v1/interpret`) | `openai/gpt-6-luna` (`PLAN_GATE` + `DAILY_REQUEST_CAP`) | User's pinned provider | Transcript, locale, currency, allowed category IDs only (never balances) |
| **Personalise by voice** (`/v1/personalise`) | `PLAN_GATE` + `DAILY_REQUEST_CAP`, same hosted provider as parsing | User's pinned provider | Exactly four keys: locale, transcript (at most 300 characters, refused rather than cut), the fixed list of known category IDs, home currency. Never balances, goals, bills or limits. Sent only when the on-device grammar finds no change and a plan or own key is set. The reply is validated on the device before anything is proposed, and a tap is needed to apply it. |
| **Demo Speak button** (`#/demo` only) | Not used | Not used | Nothing goes to the Worker. The browser's own speech recognition (Web Speech API) runs; the browser may send the audio to its vendor's speech service. Two Cents does not receive it. The recognised text then follows the typed-text path. |
| **Verdict explanation** (`/v1/explain`) | `openai/gpt-6-luna` (live + sample) | User's pinned provider (live + sample) | Allowlisted verdict facts: amount, category, verdict and derived safe-to-spend / shortfall / goal-impact numbers. Never raw transactions, merchants, account identifiers, keys. A closed-world guard rejects any answer with an invented number. |
| **Read-only AI chat** (`/v1/chat`) | `openai/gpt-6-luna` (live + sample + optional note) | User's pinned provider (live + sample + optional note) | Context the person allowed for that session (balances, recent spending, goals, bills, limits, optional note); credential, IBAN and card-number patterns are rejected on the phone and the Worker |
| **Voice** (`/v1/stt`) | `openai/gpt-transcribe` via OpenRouter (`STT_SERVER_KEY_ENABLED` + `PLAN_GATE`) | OpenAI or OpenRouter + session consent | One 16 kHz s16le mono clip, wrapped in WAV in memory, never stored |
| **FX conversion** (`/v1/fx/rates`, and inside `/v1/afford`) | ECB daily reference rates via the Worker (cached 1 h) | Same | Currency codes only; `/v1/afford` reads the cached rates server-side and gives them to the model |
| **Live read-only sources** | `/v1/etherfi/*` (via `relay/`) or `/v1/connect/*` | Same | Read-only credentials only reach their own provider; never stored or logged on the Worker, never sent to an AI |

Operational note: `PLAN_GATE="1"` makes the plan's AI require a trial or plan, but only on a Worker that has Stripe configured (`STRIPE_SECRET_KEY`); without it the server-funded AI is open (still under the daily cap).

---

## 3. Module Map

### `pocketcap/src/` — Even G2 Shell & Phone Companion
| Directory / File | Responsibility |
|---|---|
| `contracts/` | Frozen data types (`BudgetSnapshot`, `VerdictResult`, `ExplainRequest`, `CashOperation`, `WishlistItem`, `SupportedCurrency`) |
| `engine/` | Pure deterministic math (the fallback answer and the bookkeeping behind the AI answer): `evaluatePurchase.ts`, `solvency.ts`, `reconcile.ts`, `syntheticFixtures.ts` |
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
| `afford.ts` | `/v1/afford`: strict request/reply schemas, the decision prompt, FX hand-off, tolerant single-JSON extraction |
| `byok.ts` & `shared/providers.mjs` | Pinned model/URL policy (`openai/gpt-6-luna` for interpret/explain/chat and `openai/gpt-6.1-terra` for afford, both with `reasoning: { effort: 'none' }`), BYOK header parsing & error mapping |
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
- **Worker caps (`backend/wrangler.toml`):** Per-IP rate limit (`20 req / 60 s`), global `DAILY_REQUEST_CAP` (`1500/day` hosted AI), separate `CONNECT_DAILY_CAP`, `BYOK_DAILY_CAP`, `BILLING_DAILY_CAP` and `DEMO_AI_DAILY_CAP` (default 300) counters, all failing closed.
