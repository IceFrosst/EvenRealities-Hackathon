# Architecture Review: Two Cents Packaged Even Hub Plugin (v1.0.1)

**Seat:** Security, privacy, contracts, and simplest viable design  
**Input:** [EVEN_HUB_PACKAGE_BRIEF.md](file:///C:/Users/User/Projects/EvenRealities-Hackathon/docs/research/EVEN_HUB_PACKAGE_BRIEF.md) (read-only)

---

## 1. Recommended Design

### 1.1 API Addressing, CORS Policy, and Abuse Protection
- **Addressing:** Set `API_BASE` at runtime: `""` when `window.location.origin === WORKER_ORIGIN` (hosted website unchanged), otherwise `https://two-cents-backend.two-cents-backend.workers.dev` (prefer a developer-owned custom domain such as `https://api.<domain>` to satisfy store domain-traceability review).
- **CORS contract:** Because the app uses no cookies or ambient browser credentials (`fetch(..., { credentials: "omit" })`) and the packaged WebView `Origin` is unknown (possibly `null`), return static headers on `/v1/*` and `/health`:
  - `Access-Control-Allow-Origin: *` (never echo `Origin` with `Access-Control-Allow-Credentials: true`)
  - `Access-Control-Allow-Methods: GET, POST, OPTIONS`
  - `Access-Control-Allow-Headers: Content-Type, Authorization` (explicit; `*` does not cover `Authorization`)
  - `Access-Control-Max-Age: 86400`
  - `Cache-Control: no-store`, `Referrer-Policy: no-referrer`
- **Abuse protection:** Opening CORS enables third-party sites to drive browser-based traffic from residential IPs. Mitigate in the existing Durable Object (DO) without accounts or bundle secrets:
  1. **Free-demo circuit breaker:** Enforce a hard global daily DO cap (e.g., 500 demo AI/STT requests/day) plus per-IP limits, strict audio/prompt byte caps, and server-side enforcement that free-demo uses only the server's immutable sample fixture.
  2. **Exchange relay lockdown:** Enforce an exact upstream host + read-only path allowlist per exchange; remove client-side exchange URL builders.
  3. **Entitlement hardening (replaces raw `sub_...` bearer):** Mint a stateless HMAC-SHA256 entitlement token (`v1.<base64url({sub, iat, jti})>.<sig>`) signed with Worker secret `ENTITLEMENT_HMAC_KEY`, sent via `Authorization: Bearer <token>`. Enforce a per-`sub` daily DO rate cap (e.g., 200 queries/day) so leaked or shared tokens cannot be farmed. Reject raw `sub_...` on all new claims (allow temporary same-origin migration for existing hosted-web users only if needed).
  4. **Eliminate client-chosen DCR `redirectUri`:** Retire public `redirectUri` input on `POST /v1/etherfi/register`. The Worker lazily registers once for its own single fixed callback URL and caches `client_id` in the DO.

### 1.2 ether.fi OAuth Round Trip (Out-of-Band PKCE Handoff)
[RFC 8252](https://oauth.net/2/native-apps/) warns against OAuth in embedded WebViews, and [RFC 9700](https://datatracker.ietf.org/doc/rfc9700/) requires PKCE (`S256`) for public clients. Never redirect back into the packaged WebView; route OAuth strictly through the Worker's HTTPS origin via a short-lived DO handoff record:
1. **Start (`POST /v1/handoff/etherfi/start`):** App generates 256-bit `claimSecret` and PKCE `codeVerifier`/`codeChallenge` (`S256`), writes `{kind:"etherfi", handoffId, claimSecret, codeVerifier, expiresAt}` to `bridge.setLocalStorage("tc_v1_pending", ...)`, and sends `{codeChallenge, codeChallengeMethod:"S256", claimSecretHash: sha256(claimSecret)}`. Worker stores `{handoffId, startCode (8-char Base32), oauthState (128-bit), codeChallenge, claimSecretHash, status:"pending", expiresAt: now+600s}` in DO (TTL **10 min**) and returns `{handoffId, startUrl: "<WORKER>/go/<startCode>", shortCode, expiresAt}`.
2. **User handoff:** App renders a single screen with: (a) 1-tap **Copy link**, (b) short URL + offline-rendered QR code, (c) secondary `<a href=startUrl target="_blank" rel="noopener noreferrer">Open in browser</a>` (never `window.location.assign` in package mode), and (d) auto-poll every 3s while visible + manual "Check connection" button.
3. **Browser redirect (`GET /go/<startCode>`):** Single-use lookup; sets `Set-Cookie: tc_oauth_nonce=<nonce>; HttpOnly; Secure; SameSite=Lax; Path=/v1/etherfi/callback; Max-Age=600` (bound to `oauthState` in DO) and 302-redirects to `https://mcp.ether.fi/oauth2/authorize` with `redirect_uri=<WORKER>/v1/etherfi/callback`, `code_challenge`, `S256`, `state=oauthState`, and `resource=https://mcp.ether.fi/mcp`.
4. **Callback (`GET /v1/etherfi/callback`):** Verifies `state` and `tc_oauth_nonce` cookie (stops OAuth/login CSRF), stores only the one-time `code` on the DO record (`status:"ready"`, TTL capped at **5 min**), clears the cookie, and serves a static HTML page ("Connected! Return to Even Realities") executing `history.replaceState(null, "", "/v1/etherfi/done")` so `code`/`state` leave browser history.
5. **Claim (`POST /v1/handoff/etherfi/claim`):** App sends `{handoffId, claimSecret, codeVerifier}`. Pending -> `202`. Ready -> Worker verifies `claimSecretHash` and PKCE `codeChallenge`, **atomically deletes the DO record**, exchanges `code` + `codeVerifier` with `mcp.ether.fi` in RAM, and returns `{clientId, accessToken, refreshToken, expiresIn}` (`no-store`). App saves credentials and deletes `tc_v1_pending`. **Zero refresh tokens are ever persisted server-side.**

### 1.3 Stripe Checkout and Billing Portal Round Trip
1. **Checkout (`POST /v1/handoff/billing/start`):** App sends `{claimSecretHash}` and saves `{kind:"billing", handoffId, claimSecret, expiresAt}` in `tc_v1_pending`. Worker creates a Stripe Checkout Session with `success_url=<WORKER>/v1/billing/return?result=success` and `cancel_url=<WORKER>/v1/billing/return?result=cancel` (**never places `{CHECKOUT_SESSION_ID}` in URLs**). Worker stores `{handoffId, startCode, stripeSessionId, claimSecretHash, expiresAt: now+3600s}` (TTL **60 min**) in DO and returns `{handoffId, startUrl, shortCode, expiresAt}`.
2. **Claim (`POST /v1/handoff/billing/claim`):** App polls with `{handoffId, claimSecret}`. Worker verifies `claimSecretHash`, retrieves `stripeSessionId` directly from Stripe API, and when `status==="complete"`, **atomically deletes the DO record** (single-use) and returns `{entitlementToken, planStatus, trialEnd}`.
3. **Portal (`POST /v1/handoff/billing/portal`):** Requires `Authorization: Bearer <entitlementToken>`. Worker creates a Billing Portal session returning to `<WORKER>/v1/billing/return?result=portal`, wraps it in `/go/<startCode>` (TTL **15 min**), and returns `{startUrl, shortCode}`. App refreshes plan status via `POST /v1/billing/status` on return; no return secret needed.
- Hosted website keeps its existing same-origin flow (or shares these endpoints with `mode=web`).

### 1.4 Durable On-Device State & Encryption Key
- **Packaged app:** Use `bridge.setLocalStorage` / `bridge.getLocalStorage` exclusively with double-buffered chunking to survive mid-write interruptions:
  - `tc_v1_head`: `{"v":1,"slot":"a"|"b","n":<chunks>,"sha256":"<hex>","ts":<ms>}`
  - `tc_v1_a_0..k` / `tc_v1_b_0..k`: <= 1,500-char UTF-8 chunks written to the inactive slot before flipping `tc_v1_head`.
  - `tc_v1_pending`: single small key (<500 bytes) for in-flight handoffs.
- **No fake encryption:** Do **not** keep an AES-GCM key in IndexedDB (unreliable -> permanent data loss) or place an extractable key next to ciphertext in `bridge.setLocalStorage` (zero cryptographic protection). Rely honestly on OS app-sandbox storage in the package; keep existing AES-GCM + IndexedDB WebCrypto on the hosted website.

### 1.5 Manifest Whitelist, Bundle Hygiene, and Privacy Policy
- **Bundle cleanup:** Remove `mcp.ether.fi` URLs, shared exchange URL builders, and client-side Stripe host `startsWith` checks from the bundle; the Worker owns and validates all upstream URLs.
- **Manifest `whitelist`:** **One origin only:** `["https://two-cents-backend.two-cents-backend.workers.dev"]` (or custom API domain). Keeping OAuth/Stripe out-of-band avoids whitelisting non-developer domains and avoids broken Stripe `js.stripe.com`/3DS subresources.
- **Privacy policy:** Truthfully disclose every origin contacted directly, proxied by the Worker, or opened in the user's browser: Worker backend, Vercel relay, STT/AI providers, `mcp.ether.fi`, `checkout.stripe.com` / `billing.stripe.com` / `api.stripe.com`, Coinbase/Bybit/Bitpanda APIs, and 7 public RPC networks; document DO handoff TTLs (10–60 min), zero persistent server user data, and OS-sandbox storage via Even Hub bridge.

---

## 2. Behavior Under Every Unknown

| Unknown | Outcomes | Behavior & What the User Sees |
|---|---|---|
| **Packaged origin/scheme** | `file://`, `localhost`, custom scheme, `https`, `Origin: null` | Absolute `API_BASE` + static `ACAO: *` (`credentials: "omit"`). Identical working API across all schemes. |
| **External navigation & whitelist** | System browser / blocked / in-WebView | `target="_blank"` opens Safari/Chrome if supported; if blocked, Copy Link + Short URL + QR are already visible. Main WebView never navigates away -> no black screens. |
| **`window.open` / `target="_blank"`** | No-op / system browser / loads in-place | No-op: user copies link right below. System browser: 1-tap flow (with Apple Pay/Google Pay). In-place: `/go/<shortCode>` shows safe interstitial ("Copy into Safari/Chrome or continue") and `tc_v1_pending` survives restart. |
| **WebView history** | Works / lost / page reloaded | Never relies on `history.back()`. Reload/restart reads `tc_v1_pending` and finishes claim automatically. |
| **`sessionStorage`** | Survives / wiped | Unused in package mode; `tc_v1_pending` persists in `bridge.setLocalStorage`. |
| **SDK bridge / glasses session** | Survives / drops on navigation | Out-of-band flow keeps WebView loaded, preserving BLE/glasses session. If restarted, bridge re-inits and reloads `tc_v1_head`. |

---

## 3. Risks (Ranked) & Unsafe/Impossible Requirements

**Unsafe / Impossible Requirements as Stated:**
1. **Non-extractable IndexedDB key + reliable persistence:** Impossible where IndexedDB does not reliably survive app restarts; guarantees unrecoverable data loss.
2. **In-WebView Stripe Checkout & ether.fi OAuth under a wildcard-free whitelist:** Unsafe ([RFC 8252](https://oauth.net/2/native-apps/) forbids embedded-WebView OAuth; Apple Pay/Google Pay frequently fail in WebViews per [Stripe Apple Pay docs](https://docs.stripe.com/apple-pay)) and fragile because Stripe requires `js.stripe.com` and arbitrary bank 3DS domains.

**Most Serious Risks & Mitigations:**
1. **CORS `*` cost & proxy abuse (High):** Third-party sites draining free-demo AI/STT or abusing relays. *Mitigation:* Global daily DO circuit breaker, immutable server-side demo fixture, strict read-only exchange allowlist, per-`sub` caps.
2. **Bearer subscription theft / sharing (High):** Raw `sub_...` leaked/shared; `cs_...` replayed. *Mitigation:* Single-use Checkout claim (no `cs_...` in URLs), HMAC entitlement tokens, per-`sub` daily caps.
3. **OAuth Login CSRF in out-of-band flow (Medium-High):** Attacker injects their `code` into a victim's `state`. *Mitigation:* `HttpOnly; Secure; SameSite=Lax` nonce cookie set on `/go/<startCode>` and checked on `/v1/etherfi/callback`, plus PKCE + `claimSecret`.
4. **Short `mcp.ether.fi` auth-code TTL (Medium):** If `mcp.ether.fi` expires codes in 60s and user switches back slowly, `/claim` fails. *Mitigation:* Immediate poll on `visibilitychange`/focus + 1-tap retry. *(Alternative if observed on real hardware: client sends ephemeral RSA-OAEP public key so callback exchanges immediately and stores only encrypted ciphertext in DO for 5 min.)*
5. **No-account subscription loss on reinstall (Medium):** Wiping app data loses the entitlement token while Stripe keeps billing. *Mitigation:* Clear pre-checkout notice; defer email-OTP restore to 1.1.
6. **Domain traceability (`workers.dev`) & copy-link UX (Medium):** Shared `workers.dev` suffix may draw store scrutiny. *Mitigation:* Prefer a developer-owned custom domain and polish the handoff UI.

---

## 4. Deliberately Left Out of 1.0.1
- User accounts, cloud sync, and email-OTP subscription recovery.
- PIN/passphrase encryption over `bridge.setLocalStorage` (breaks locked-phone glasses UX).
- Stripe webhooks and persistent subscription storage (direct `sessions.retrieve` on claim suffices).
- Server-side ephemeral-pubkey OAuth token wrapping (wait for real-device code-TTL data).
- Embedded Stripe Elements or in-WebView OAuth.

---

## 5. Open Assumptions & Testable Assertions

**Open Assumptions:** `mcp.ether.fi` accepts a single fixed Worker HTTPS `redirect_uri` via DCR with auth-code TTL >= 60s; `bridge.setLocalStorage` reliably persists >= 1,500 chars/key across restarts; Cloudflare DO SQLite free-tier quotas cover low-volume handoffs and rate counters.

**Testable Assertions:**
1. `OPTIONS /v1/*` with `Origin: null` returns `204`, `ACAO: *`, `ACAH: Content-Type, Authorization`, and no `ACAC`.
2. `POST /v1/handoff/etherfi/claim` returns `403` on bad `claimSecret` or mismatched PKCE `codeVerifier`, succeeds once, and returns `404`/`410` on replay.
3. `GET /v1/etherfi/callback` without a matching `tc_oauth_nonce` cookie returns `400`/`403` without mutating DO state.
4. `POST /v1/handoff/billing/claim` succeeds once, never puts `cs_...` in any URL, and rejects forged/unsigned `sub_...` values.
5. Simulated mid-write crash on `tc_v1_b_*` leaves `tc_v1_head` pointing to intact `tc_v1_a_*` with valid SHA-256.
6. Bundle scan reports zero URLs outside the single whitelisted Worker origin and zero secret literals.

---