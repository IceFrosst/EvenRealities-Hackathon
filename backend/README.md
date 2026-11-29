# Two Cents Backend (`two-cents-backend`)

Stateless Cloudflare Worker (zero runtime dependencies) that serves the built `pocketcap/dist` web app via Workers Static Assets and exposes strictly validated, `no-store` API routes under `/v1/*` and `/health`.

- **Production Worker:** `https://two-cents-backend.two-cents-backend.workers.dev`
- **Detailed subsystem specs:** [BYOK.md](BYOK.md) · [CHAT.md](CHAT.md) · [BILLING.md](BILLING.md) · [CONNECTORS.md](CONNECTORS.md) · [STT.md](STT.md)

## Endpoints

| Route | Method | Auth / Gate | Purpose |
|---|---|---|---|
| `/health` | `GET` | Public | Advertises `ok`, `hostedAi` (`openrouter`\|`openai`), `chat`, and `billing` config |
| `/v1/interpret` | `POST` | Hosted (`DAILY_REQUEST_CAP` + optional `PLAN_GATE`) or BYOK | Parses spoken/typed purchase text into `{ amount, currency, category }` (`openai/gpt-6-luna`) |
| `/v1/explain` | `POST` | Hosted or BYOK | Short English explanation from allowlisted verdict facts (never live balances) |
| `/v1/chat` | `POST` | `CHAT_ENABLED=1`; BYOK (live/sample) or Hosted (**sample-only**, no note) | Read-only advisory chat over consented context |
| `/v1/stt` | `POST` | BYOK (`OpenAI` or `OpenRouter`) + `x-pocketcap-stt-consent: granted` | Wraps 16 kHz s16le mono PCM in WAV and transcribes in memory |
| `/v1/fx/rates` | `GET` | Rate-limited + cached | EUR/USD/GBP reference rates |
| `/v1/billing/*` | `GET`/`POST` | Rate-limited + `BILLING_DAILY_CAP` | Stripe Checkout, confirm, status, cancel, and Customer Portal |
| `/v1/etherfi/*` | `POST` | Rate-limited + `ETHERFI_RELAY_URL` | Proxies ether.fi OAuth2/MCP through `relay/` |
| `/v1/connect/:provider/*` | `POST` | Rate-limited + `CONNECT_DAILY_CAP` | Read-only Bitpanda, Coinbase, and Bybit verification/balances/transactions |

## Configuration & Secrets

Public vars live in `wrangler.toml`. Secrets are **never** committed; set them with `wrangler secret put`:

- `OPENROUTER_API_KEY` — Hosted demo AI (`openai/gpt-6-luna`, `reasoning: { effort: 'none' }`; preferred over `OPENAI_API_KEY`)
- `OPENAI_API_KEY` — Optional fallback hosted OpenAI key
- `STRIPE_SECRET_KEY` — Stripe test-mode secret key matching `STRIPE_MODE="test"`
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
