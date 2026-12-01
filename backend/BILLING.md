# Two Cents plan: $2/month, 14 days free (Stripe Checkout)

Hackathon setup: Stripe **test mode**. No real charge or card needed. Test Checkout uses the fixed demo email `demo@twocents.app`, collects a payment method only if required, and explicitly cancels at trial end if none is present. Card data is typed on Stripe's
hosted pages only; this Worker and the app never see it. Sources: docs.stripe.com (Checkout Sessions, Subscriptions,
Billing Portal sessions, Prices). The test-mode Product/Price exists (`STRIPE_PRICE_ID` in `wrangler.toml` is that sandbox
price); the previous checkout configuration was verified against Stripe test mode; this cardless change is verified locally only. Automated tests use a mocked
`fetch` (`test/billing.test.ts`). Sandbox Checkout explicitly opts out of Stripe Managed Payments for this session: the
account enables it by default, but Stripe rejects this test product without a tax code. Live mode leaves the merchant's
Managed Payments setting unchanged; decide tax configuration as part of live activation. The committed price id belongs to **one** Stripe account: deploying against another account (or live
mode) needs `scripts/stripe-setup.mjs` run with that account's key and the printed id set as `STRIPE_PRICE_ID`, otherwise checkout fails with 502.

## Config (one flag)
| Name | Kind | Meaning |
|---|---|---|
| `STRIPE_SECRET_KEY` | **wrangler secret** | `sk_test_…` or `sk_live_…` (a restricted `rk_…` key also works). Never in a file, never logged. |
| `STRIPE_PRICE_ID` | var | printed by `scripts/stripe-setup.mjs` |
| `STRIPE_MODE` | var | `test` (default) or `live`. The **only** flag behind the app's "Test mode — no real charge or card needed. Trial ends after 14 days without a payment method." line. A key that does not match the mode (live key + `test`) disables billing, so a real charge can never sit behind a "no real charge" label. |
| `PLAN_GATE` | var | `1` = the plan's AI needs a trial/plan (below). `"1"` in `wrangler.toml`; takes effect only with billing configured. |
| `BILLING_DAILY_CAP` | var | separate `billing` daily counter (default 2000) for every Stripe call |

Billing is **off** until the secret and price id are both set and match the mode. Exposure for the app: `GET /health`
adds `"billing": {mode, planRequired, trialDays, priceCents, currency}` **only when configured** (old body otherwise);
`GET /v1/billing/config` returns the same flags plus `configured`. The app reads `/health` (the one probe it already
makes), so a keyless app makes no extra request.

## Routes (all: POST JSON, body ≤ 1 KiB, exact key set, per-IP rate limiter, `billing` daily counter; unknown keys → 400; no ids or bodies are logged)
Any origin may call these routes and read the answer (`access-control-allow-origin: *`, never credentials; see README "CORS"). There is no origin gate: the limiter, the counter and the `metadata.app` check are the controls.

Errors: 400 `invalid_request` · 404 `not_found` (unknown **or not ours**) · 409 · 413 · 429 · 502 `upstream_error` · 503 `unavailable` (unconfigured / limiter down) · 504 `upstream_timeout`. Stripe calls: pinned `https://api.stripe.com`, 4 s timeout, `redirect: 'manual'`, no retry, response ≤ 512 KiB.

| Route | Body | Does | 200 body |
|---|---|---|---|
| `POST /v1/billing/checkout` | `{returnUrl?}` (string ≤ 512, **ignored**) | `POST /v1/checkout/sessions`: `mode=subscription`, `line_items[0][price]=STRIPE_PRICE_ID`, `quantity=1`, `subscription_data[trial_period_days]=14`, `subscription_data[metadata][app]=two-cents`, `payment_method_collection=always` in live mode; test mode uses `if_required`, `customer_email=demo@twocents.app`, `managed_payments[enabled]=false`, and `subscription_data[trial_settings][end_behavior][missing_payment_method]=cancel`, `success_url=<self origin>/?billing=success&session_id={CHECKOUT_SESSION_ID}`, `cancel_url=<self origin>/?billing=cancel`. Both URLs use the Worker's own origin; client hosts are never used. | `{url}` (must start `https://checkout.stripe.com/`, else 502) |
| `POST /v1/billing/confirm` | `{sessionId}` `cs_(test\|live)_…` matching the mode | `GET /v1/checkout/sessions/{id}?expand[]=subscription`; needs `status=complete`, `mode=subscription`, a session **created within the last 24 h** (else 409 `session_expired`), an expanded subscription with `metadata.app=two-cents` (a subscription that is not ours is 404 `not_found`, like the other routes) and status `trialing`\|`active` (else 409 `session_incomplete` / `subscription_inactive`) | `{subscriptionId, status, trialEndIso, currentPeriodEndIso, cancelAtPeriodEnd}` |
| `POST /v1/billing/status` | `{subscriptionId}` `sub_…` | `GET /v1/subscriptions/{id}`; refused (404) unless `metadata.app=two-cents` | same fields (an ended plan is returned with its status) |
| `POST /v1/billing/cancel` | `{subscriptionId}` | same check, 409 if not trialing/active, then `POST /v1/subscriptions/{id}` `cancel_at_period_end=true` | same fields |
| `POST /v1/billing/portal` | `{subscriptionId, returnUrl}` (returnUrl ignored) | same check, then `POST /v1/billing_portal/sessions` `customer=<the subscription's customer>`, `return_url=<self origin>/?billing=portal` | `{url}` (must start `https://billing.stripe.com/`) |
| `GET /v1/billing/config` | – | no Stripe call | `{configured, mode, planRequired, trialDays, priceCents, currency}` |

`currentPeriodEndIso` is read from the subscription or, on newer API versions, from its first item. During the trial it equals `trialEndIso`.

### Even Hub package (`client: 'ehpk'`)
The package cannot be redirected back to, so Stripe returns to a fixed page on this Worker and the package asks for the result. `client` must be exactly `'ehpk'` (anything else → 400) and cannot be combined with `returnUrl`.

| Route | Body | Differs from the hosted shape in | 200 body |
|---|---|---|---|
| `POST /v1/billing/checkout` | `{client:'ehpk'}` | `success_url=<self origin>/billing/return?r=success`, `cancel_url=<self origin>/billing/return?r=cancel`. No session id (and no `{CHECKOUT_SESSION_ID}` placeholder) in any URL | `{url, sessionId}`; `sessionId` is Stripe's `cs_(test\|live)_…` id for the current mode (anything else → 502). The package polls `POST /v1/billing/confirm {sessionId}` with it: 200 is the plan, 409 `session_incomplete` means keep waiting |
| `POST /v1/billing/portal` | `{subscriptionId, client:'ehpk'}` | `return_url=<self origin>/billing/return?r=portal` | `{url}` |
| `GET /billing/return?r=success\|cancel\|portal` | – | Not an API route: a fixed page with no script and no Stripe call ("Checkout complete", "Checkout cancelled", "Done"), each ending "Go back to Two Cents in the Even app."; any other `r` shows only that sentence | HTML |

Each `confirm` poll is one Stripe call and one count on the `billing` daily counter (default 2000 per day, shared by all users), and one request on the per-IP limiter (20 per minute).

`cancelAtPeriodEnd` is true when Stripe reports `cancel_at_period_end` **or** a `cancel_at` date (flexible billing records Customer Portal / dashboard cancellations that way).

### The bearer-handle model (no accounts)
There are no user accounts. The subscription id (`sub_…`) **is** the credential: whoever holds it can read the plan status, cancel it, open the Customer Portal (which shows billing details and allows card changes) and use the hosted AI on that plan. It lives only in the phone's encrypted document and is sent only to our own `/v1/billing/*` routes and as `x-two-cents-sub`; it is never logged. Consequences, accepted for this design:
- Copying it to another device shares the plan; there is no per-device binding.
- The checkout `session_id` in the return URL is only a short-lived way to learn the handle: `confirm` refuses sessions older than 24 h, and the app removes `session_id` from the address bar (`history.replaceState`) before anything else. A session id captured earlier (history, proxy logs) works for at most 24 h after checkout.
- Losing the phone's data loses the handle, not the subscription (it stays in Stripe; cancel it there).
- Possession of a handle is checked against Stripe on every gated call (cached 10 min), so a cancelled or ended plan stops working even though the id is still known.

A subscription id is bearer-like, so `status`/`cancel`/`portal` (and the AI gate) only accept subscriptions whose `metadata.app == 'two-cents'`; anything else looks like an unknown id.

## What is gated (exactly)
Gate (`planGate` in `src/index.ts`) is active **only when** billing is configured **and** `PLAN_GATE=1`. It applies to the
server-funded AI key, nothing else:
- `POST /v1/interpret` without BYOK headers (hosted OpenRouter or OpenAI key);
- `POST /v1/explain` without BYOK headers when it would use the server key (`provider: openrouter` or `openai`);
- `POST /v1/chat` without BYOK headers (the plan's AI, live and sample data);
- `POST /v1/stt` on its server-key branch, which exists only if `STT_SERVER_KEY_ENABLED=1` (BYOK speech is never gated).

Needs header `x-two-cents-sub: sub_…` of a Two Cents subscription that is `trialing` or `active`; otherwise `402 {"error":"plan_required"}` (a missing/malformed header, an unknown/foreign/ended subscription). Stripe failure while checking → 502/504. The gate runs before the daily-cap counter, so refused requests do not use the AI cap. Status is cached **10 minutes** in `caches.default`, keyed by Stripe mode and subscription id (so a test-mode entry is never used in live mode). An unknown or foreign id is remembered as a **negative entry for 5 minutes**, so repeating a bogus `x-two-cents-sub` makes one Stripe call, not one per request. A Stripe call happens only on a miss and is counted on the `billing` counter; `status`, `confirm` and `cancel` refresh the cache. Note `caches.default` is a no-op on `*.workers.dev` hostnames; it caches only on a custom domain, where the cap above is otherwise the only limit.

Never gated: requests with the user's own key (BYOK headers, including BYOK `/v1/stt`), `/v1/fx/rates`, `/v1/etherfi/*`, `/v1/connect/*`, `/health`, and the app's local reader / sample data (no request at all).
**Judge demo:** there is no separate "judge" route and no free demo AI: judges either start the test-mode trial (no card needed, no real charge) or use their own API key. With `PLAN_GATE=1` and billing configured, the app never calls the plan's AI without a usable plan (it answers on-device), so users do not see 402s.

## Deploy
1. `cd backend && STRIPE_SECRET_KEY=sk_test_… node scripts/stripe-setup.mjs` → prints only the price id (idempotent; finds/creates Product "Two Cents plan" and a USD 200-cent monthly Price with lookup key `two-cents-monthly`; refuses an existing price with other terms).
2. `wrangler secret put STRIPE_SECRET_KEY`; set vars `STRIPE_PRICE_ID` (from step 1) and `STRIPE_MODE=test` in `wrangler.toml` (or the dashboard).
3. Stripe dashboard (test mode): Settings > Billing > Customer portal: save a configuration (allow payment-method updates; cancellation is done in-app), else `portal` fails with 502.
4. `PLAN_GATE=1` (the committed default) requires a trial or plan for the plan's AI; it only works once the Stripe secret above is set on that Worker. `npm --prefix ../pocketcap run build && wrangler deploy`.
5. Preview deployments must explicitly target `two-cents-preview`, stay in `STRIPE_MODE=test` (use `PLAN_GATE=0` only for an open scratch demo), and use a separate rate-limit namespace (reserved for this preview: `731127`, not production's `7311`). Use a temporary copy of `wrangler.toml` in `backend/` with that namespace replaced, and pass it as `wrangler deploy --config <copy> --name two-cents-preview`; do not deploy the temporary config to production.
6. Going live later requires owner approval: new live key + `node scripts/stripe-setup.mjs` with it, secret, `STRIPE_PRICE_ID`, `STRIPE_MODE=live` (the label disappears; tax/terms/refund policy are outside this change).

## Known limits
- No webhook: entitlement is the live subscription status (10-minute cache), so a cancel/expiry reaches the gate within 10 minutes. Failed renewals show as `past_due`/`unpaid` (not entitled).
- The phone keeps the subscription id encrypted; losing it (Reset app data) loses the plan handle (the subscription itself stays in Stripe).
- Trial abuse (new card = new trial) is not addressed.
