# Two Cents Backend (`two-cents-backend`)

Cloudflare Worker (zero runtime dependencies) that serves the built `pocketcap/dist` web app via Workers Static Assets and exposes strictly validated, `no-store` API routes under `/v1/*` and `/health`. It keeps no user data; the only stored state is the daily counters, the ether.fi client id cache and, for at most 10 minutes, one record per packaged-app ether.fi sign-in (see [Even Hub package routes](#even-hub-package-routes)).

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
| `/v1/billing/*` | `GET`/`POST` | Rate-limited + `BILLING_DAILY_CAP` | Stripe Checkout, confirm, status, cancel, and Customer Portal (`client: 'ehpk'` variants for the package, see below) |
| `/v1/etherfi/*` | `POST` | Rate-limited + `ETHERFI_RELAY_URL` | Proxies ether.fi OAuth2/MCP through `relay/` |
| `/v1/etherfi/handoff/start`, `/v1/etherfi/handoff/claim` | `POST` | Rate-limited + the ether.fi daily counter | ether.fi sign-in for the Even Hub package (see below) |
| `/etherfi/return`, `/etherfi/return/approve`, `/etherfi/done`, `/billing/return` | `GET`/`POST` | Not API routes | Static pages a person sees in a browser after ether.fi sign-in or Stripe (see below) |
| `/v1/connect/:provider/*` | `POST` | Rate-limited + `CONNECT_DAILY_CAP` | Read-only Bitpanda, Coinbase, and Bybit verification/balances/transactions |

## CORS

`/v1/*` and `/health` answer every origin: each response (success, 4xx, 405, 413, 429, 5xx, unknown `/v1/` route) carries `access-control-allow-origin: *`, never `access-control-allow-credentials`, and no `vary: Origin`. `OPTIONS` on those paths is `204` with `access-control-allow-methods: GET, POST, OPTIONS`, the fixed allowed-header list and `access-control-max-age: 86400`, for any `Origin` (including `null` and none) and before any limiter or counter. There is no `origin_not_allowed` response any more. The reason: the Even Hub package runs in a phone WebView whose origin is unknown. Abuse is bounded per resource (per-IP limiter, daily counters, plan gate), not per origin. `ALLOWED_ORIGINS` has one job left: extra origins whose `/` or `/?etherfi=callback` may be an ether.fi redirect URI on `/v1/etherfi/register|token|refresh`.

## Even Hub package routes

The package cannot be redirected back to, so the two flows that leave the app end on this Worker and the package asks for the result. Design: `docs/research/EVEN_HUB_PACKAGE_SPEC.md` (D2 to D4). Code: `src/handoff.ts` (storage), `src/pages.ts` (pages), `src/index.ts` (routes).

### ether.fi sign-in handoff

| Route | Request | Answer |
|---|---|---|
| `POST /v1/etherfi/handoff/start` | `{codeChallenge, claimHash}`, exact keys, each 43 base64url characters. `codeChallenge` = PKCE S256 of the verifier. `claimHash` = unpadded base64url SHA-256 of the ASCII `claimSecret` string (the same transform as PKCE) | `200 {handoffId, authorizeUrl, matchCode, expiresAtIso}`. `handoffId` 22 base64url characters, `matchCode` 6 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, expiry 10 minutes after the call. `400 invalid_request` · `413` · `429 rate_limited` / `daily_cap_reached` · `502 upstream_error` / `504 upstream_timeout` (client registration) · `503 unavailable` |
| `GET /etherfi/return?code&state` | the browser, sent by ether.fi | Confirmation page with the match code and a Connect / Cancel form (`200`); "link expired" page (`410`) for an unknown, expired or malformed `state` or a missing `code`; "sign-in was cancelled" page (`200`, record removed) when `error` is present; "Done" page when already approved |
| `POST /etherfi/return/approve` | form fields `state`, `approveToken`, `action=connect\|cancel` | `303` to `/etherfi/done?r=ok` (record set ready), `?r=cancel` (record deleted) or `?r=expired` (wrong or missing token, unknown state: nothing changed) |
| `GET /etherfi/done?r=ok\|cancel` | the browser | "Done. Go back to Two Cents in the Even app. If it still says waiting, close and reopen it." / "Cancelled"; any other `r` is the expired page (`410`) |
| `POST /v1/etherfi/handoff/claim` | `{handoffId, claimSecret, codeVerifier}`, exact keys (22 / 43 base64url characters, verifier 43 to 128) | `202 {status:'pending'}` until Connect was pressed · `200` = the `/v1/etherfi/token` body plus `clientId` (`{accessToken, expiresIn, refreshToken?, scope, clientId}`) · `410 {error:'expired'}` (gone, used or older than 10 minutes) · `403 {error:'forbidden'}` (wrong `claimSecret`; the record is not consumed) · `400 invalid_request` (bad shape, or a `codeVerifier` that is not the one from start; not consumed) · after the record was consumed, the usual exchange errors: `400 token_rejected`, `403 scope_not_allowed`, `429 daily_cap_reached`, `502`, `504` · `429 rate_limited` · `503 unavailable` |

- The redirect URI is always `<this Worker's origin>/etherfi/return` (https, or loopback http in local dev). It is chosen by the server and cannot be supplied on any route. `/v1/etherfi/register` and `/v1/etherfi/token` still refuse it; `/v1/etherfi/refresh` accepts exactly that string in `redirectUri` (besides the hosted ones), with the same "clientId must be the one this Worker registered for this redirectUri" check, so a package-connected account can refresh.
- Storage: the existing `DailyCap` Durable Object class, a second instance named `etherfi-handoff` (no new class, no migration). Keys `ho:<handoffId>` = `{state, claimHash, codeChallenge, clientId, matchCode, status, code?, approveHash?, expiresAt}` and `hs:<state>` = `handoffId`. No access or refresh token is ever stored. Expiry is checked on every read and an expired record is deleted on that read; an alarm (set for the earliest expiry plus one second, re-armed while live records remain) deletes the ones nobody reads.
- The approve token is random per page load; only its SHA-256 is stored, next to the authorization code that arrived in the same request, and compared in constant time. A later arrival with another code replaces both, so nobody can approve a code they did not present. On a ready claim the record is deleted before the code is exchanged.
- Limits: start uses the ordinary per-IP limiter key and counts once on the ether.fi daily counter. Claim polls use their own per-IP budget on the same limiter (key `claim:<ip>`) and only the exchange counts on the daily counter. The two pages that touch storage use `page:<ip>`, so the package's polling cannot lock a person out of the confirmation page.
- Nothing in these routes is logged.

### Stripe from the package

`POST /v1/billing/checkout {client:'ehpk'}` -> `{url, sessionId}` and `POST /v1/billing/portal {subscriptionId, client:'ehpk'}` -> `{url}`; Stripe returns to `GET /billing/return?r=success|cancel|portal`. Details in [BILLING.md](BILLING.md).

### Pages

`/etherfi/return`, `/etherfi/return/approve`, `/etherfi/done` and `/billing/return` are server-rendered and fixed: no script, no CORS headers, `cache-control: no-store`, `referrer-policy: no-referrer`, `x-frame-options: DENY`, `x-content-type-options: nosniff` and `content-security-policy: default-src 'none'; style-src 'sha256-…'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`. The only values that vary are the match code and the two hidden form fields, all HTML-escaped. `wrangler.toml` lists `/etherfi/*` and `/billing/*` under `run_worker_first`; without that the static-assets SPA fallback would answer these paths with the web app.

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
