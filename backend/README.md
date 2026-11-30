# Two Cents Backend (`two-cents-backend`)

Stateless Cloudflare Worker (zero runtime dependencies) that serves the built `pocketcap/dist` web app via Workers Static Assets and exposes strictly validated, `no-store` API routes under `/v1/*` and `/health`.

- **Production Worker:** `https://two-cents-backend.two-cents-backend.workers.dev`
- **Detailed subsystem specs:** [BYOK.md](BYOK.md) · [CHAT.md](CHAT.md) · [BILLING.md](BILLING.md) · [CONNECTORS.md](CONNECTORS.md) · [STT.md](STT.md)

## Endpoints

| Route | Method | Auth / Gate | Purpose |
|---|---|---|---|
| `/health` | `GET` | Public | Advertises `ok`, `hostedAi` (`openrouter`\|`openai`), `chat`, and `billing` config |
| `/v1/interpret` | `POST` | Plan (`PLAN_GATE` + `DAILY_REQUEST_CAP`) or BYOK | Parses spoken/typed purchase text into `{ amount, currency, category }` (`openai/gpt-6-luna`); never receives balances |
| `/v1/personalise` | `POST` | Plan (`PLAN_GATE` + the same `DAILY_REQUEST_CAP` counter as interpret) or BYOK | Turns one spoken budget-setup change (category limit, goal target/date, new goal, pause goal, payday) into exactly one closed-list change object `{ action, categoryId, goalSpan, amountCents, amountSpan, month, day, dateSpan }`; receives only transcript, locale, home currency and allowed category ids, never applies anything, never receives balances, goals, bills or transactions (the app re-validates and applies it on the device); invalid model output is `502 invalid_output` |
| `/v1/explain` | `POST` | Plan or BYOK | Short English explanation from allowlisted verdict facts (live and sample data; no raw transactions or identifiers) |
| `/v1/afford` | `POST` | Plan (`PLAN_GATE` + `DAILY_REQUEST_CAP`) or BYOK for live data; a request claiming **sample data** (`context.source: "sample"`, client-asserted) needs no plan or key ONLY when it carries an empty `spendingNote` and nothing but the built-in sample profile's bill, goal and limit names (`AFFORD_SAMPLE_NAMES`, kept equal to the app fixture by a test); that unauthenticated branch runs under its own `DEMO_AI_DAILY_CAP` (default 300) plus the per-IP limiter (a plan user on the untouched sample uses it too). Any other content takes the plan route (`402 plan_required` without a plan) | The deciding purchase call: question + bounded budget summary in, `{ verdict, lensLine, explanation, parsedAmountMinor, itemLabel, quotedPrice }` out (strict schema, secret/PII scrub, one JSON object tolerated inside a code fence or sentence). Hosted/OpenRouter model `openai/gpt-6.1-terra` (reasoning none, `OPENROUTER_AFFORD_MODEL`). When the question names a foreign currency the cached ECB rates are added for the model; no rates means the model asks for the home-currency price. No deterministic override of the reply; invalid replies (including a converted `quotedPrice` when no rates were given) are `502`; the upstream call ends after 7.5 s, before the app's 8 s and the app falls back to its on-device engine |
| `/v1/chat` | `POST` | `CHAT_ENABLED=1`; Plan or BYOK (live and sample data, optional note) | Read-only advisory chat over consented context |
| `/v1/stt` | `POST` | Plan (`STT_SERVER_KEY_ENABLED=1`, plan-gated) or BYOK, plus mic consent | Wraps 16 kHz s16le mono PCM in WAV and transcribes in memory (`openai/gpt-transcribe`) |
| `/v1/fx/rates` | `GET` | Rate-limited + cached | EUR/USD/GBP reference rates |
| `/v1/billing/*` | `GET`/`POST` | Rate-limited + `BILLING_DAILY_CAP` | Stripe Checkout, confirm, status, cancel, and Customer Portal |
| `/v1/etherfi/*` | `POST` | Rate-limited + `ETHERFI_RELAY_URL` | Proxies ether.fi OAuth2/MCP through `relay/` |
| `/v1/connect/:provider/*` | `POST` | Rate-limited + `CONNECT_DAILY_CAP` | Read-only Bitpanda, Coinbase, and Bybit verification/balances/transactions |

## Configuration & Secrets

Public vars live in `wrangler.toml`. Secrets are **never** committed; set them with `wrangler secret put`:

- `OPENROUTER_API_KEY` — The Two Cents Plan's AI (`openai/gpt-6-luna` + `openai/gpt-transcribe`, `reasoning: { effort: 'none' }`; preferred over `OPENAI_API_KEY`)
- `OPENAI_API_KEY` — Optional fallback hosted OpenAI key
- `STRIPE_SECRET_KEY` — Stripe test-mode secret key matching `STRIPE_MODE="test"`. **Required for `PLAN_GATE="1"` to take effect:** without it the plan's AI is not gated
- `ETHERFI_RELAY_SECRET` — Shared secret matching `RELAY_SECRET` in `relay/`

## Development, Testing & Deploy

```bash
npm --prefix backend install
npm --prefix backend run typecheck
npm --prefix backend test

# Local dev (copy .dev.vars.example -> .dev.vars first)
npm --prefix backend run dev

# Production deploy (build frontend assets first so ../pocketcap/dist is fresh)
npm --prefix pocketcap run build
npm --prefix backend run deploy
```
