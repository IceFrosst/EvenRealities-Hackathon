**Not delivered as requested: the findings file was not written.** This session has no write or edit tool, so nothing exists at the `even-hub-package-claude.md` path; the full findings are below for the parent to save.

Nothing here was run on a device. Everything is reasoning from the brief, except one web-search summary (labelled where used); the browser tool failed, so no official page was opened.

# Two Cents 1.0.1: systems and failure-mode review

## 1. Recommended design

**Principle:** the packaged app never depends on leaving and returning. Every external step is a persisted pending handoff that the package finishes by polling, so a relaunch is always a valid recovery.

**API reach**
- Use a build flag `VITE_API_BASE`: empty for the hosted build, the full Worker origin for the package. All fetches go through one wrapper with an 8-second abort (20 seconds for AI).
- Send `Access-Control-Allow-Origin: *` on `/v1/*` and `/health`, with no `Allow-Credentials`. This is the only policy that works for a `null`, `file://`, custom-scheme or localhost origin, and it is safe because there are no cookies.
- Answer `OPTIONS` with 204 before rate limiting: `Allow-Methods: GET,POST,OPTIONS`, `Allow-Headers: content-type`, `Max-Age: 7200`.
- Put CORS headers on every 4xx, 429 and 5xx. Otherwise the app sees "Failed to fetch" instead of the real error.
- **Abuse:** the empty allowlist never stopped curl. What `*` adds is that any website can spend your quota from its visitors' IPs, which defeats per-IP limits. Move the controls to the resource:
  - global daily ceilings in the existing Durable Object for demo AI, speech-to-text and wallet RPC;
  - a per-day counter keyed on `HMAC(subscriptionId)` for plan calls;
  - fixed hosts and a GET-path allowlist on the exchange forwarder;
  - reject any POST that is not `application/json`;
  - return 429 with a typed code such as `demo_exhausted`, so the lens can say "Demo limit reached today".

**ether.fi sign-in (package only; hosted flow unchanged)**
1. The package generates `verifier` and `claimSecret`, then calls `POST /v1/etherfi/start {codeChallenge, claimHash}`.
2. The Worker builds the authorize URL with `redirect_uri=https://<worker>/etherfi/callback`, so the bundle holds no ether.fi strings. It stores `{state, claimHash, shortCode, authorizeUrl, code:null}` in the Durable Object for 15 minutes and returns `{state, url, shortUrl}`.
3. The package writes `tc.v2.pending` to bridge storage before showing anything.
4. The panel shows a plain `<a href>` "Open sign-in", a copyable `https://<worker>/go/<10-char code>`, a QR code, and "Waiting… expires 15:00".
5. `GET /etherfi/callback` stores the code and 303-redirects to a static `/return/etherfi` page (`no-store`, `Referrer-Policy: no-referrer`), which says "Done. Return to Two Cents in the Even app; if you are stuck, close and reopen it."
6. The package polls `POST /v1/etherfi/claim {state, claimSecret}` on launch, on `visibilitychange`/`pageshow`, and every 3 to 5 seconds while visible. The result is 202, 200 `{code}` (single read, row deleted) or 410.
7. It then calls the existing `/v1/etherfi/token`. The verifier never reaches the server before that call, so the stored code is useless on its own.

**Stripe (no new server state)**
- `POST /v1/billing/checkout {client:"ehpk"}` returns `{url, sessionId, shortUrl}`. The server picks the return URLs from an enum; the package gets static `/return/billing` with no `session_id` in the URL.
- The package persists `sessionId` in `tc.v2.pending` and polls the existing `POST /v1/billing/confirm {sessionId}` until it reaches a final state. Stripe is the state store.
- Widen the "recent" window on confirm to at least 24 hours, to match the session lifetime. Otherwise a user who pays and returns late is charged with no plan.
- The portal uses the same panel. On resume, re-check the plan with `POST /v1/billing/status {subscriptionId}`.

**On-device state**
- Use a `StateStore` interface: the hosted build keeps the current localStorage and IndexedDB envelope; the package uses bridge storage as the source of truth.
- Keys: `tc.v2.meta` `{rev, slot, chunks, sha256}`, `tc.v2.<a|b>.c<i>` (chunks of about 2k characters, written to the inactive slot before flipping meta), and `tc.v2.pending`.
- Read back after the first write. If the round trip fails, show "Settings can't be saved on this phone".
- On first run, try once to import the 1.0.0 envelope.
- A non-extractable key cannot be stored in bridge storage. In the package the state is therefore effectively plaintext, protected only by the Even app's sandbox. Do not ship fake encryption; update the privacy policy.
- Draw the first lens frame before awaiting storage or network.

**Manifest whitelist**
- List the Worker origin (the only fetch target) and the three places the user is sent: `https://mcp.ether.fi`, `https://checkout.stripe.com`, `https://billing.stripe.com`.
- Exchanges, RPC endpoints, AI providers and the Vercel relay are server-side only. They go in the privacy policy, not the manifest.
- For the scan: move the exchange URL builder to a server-only module, and replace the `startsWith` template with a `new URL(u).origin` comparison against the two Stripe constants.

**Learning the unknowns in one review cycle**
- Add a Settings → Diagnostics screen showing `location.protocol`, whether `crypto.subtle` exists, the bridge round-trip result, and the last error class.
- Count `Origin` classes per day in the Durable Object, with no IPs.

## 2. Behaviour under each unknown

| Outcome | What happens | What the user sees |
|---|---|---|
| Origin is `null`, `file://`, custom scheme or localhost | `*` works for all of them. If the context is not secure, `crypto.subtle` is missing, so ship a JS SHA-256 fallback for PKCE. | Exchange signing is disabled with a message; nothing crashes. |
| Navigation happens in place | Sign-in or checkout runs in the WebView and ends on the return page. | "Close and reopen Two Cents"; on relaunch the pending handoff completes. |
| Navigation is silently blocked | The panel never leaves. | Copy the link or scan the QR code; the panel flips to "Connected". |
| Navigation goes to the system browser | The user finishes there. | On return, a `visibilitychange` poll completes it. |
| Navigation shows an error page (whitelist applied) | The WebView is dead until relaunch. `navTried:true` was persisted first. | After relaunch, the panel shows only copy and QR, so there is no loop. |
| `window.open` or `_blank` does nothing | Neither is used. | No effect. |
| History or `sessionStorage` is lost | Neither is relied on; `history.go` on the return page is only a courtesy. | No effect. |
| The bridge dies after navigation | Before the tap, push the lens frame "Finish on phone". Relaunch re-initialises. | The lens shows that frame until relaunch. |

## 3. Risks, most serious first

1. **Blind, immutable ship.** One uncaught startup exception under an unexpected origin is a black screen. Feature-detect everything and wrap boot in a catch that renders an error frame.
2. **In-place Stripe or OAuth under a navigation whitelist.** 3-D Secure bank pages and identity-provider sub-origins cannot be listed. Passkeys and wallet payments also often fail in WebViews. Only the out-of-band path is dependable.
3. **Paid but no plan.** State loss drops the bearer subscription id. The user cannot restore it and may buy twice. At minimum, publish Stripe's emailed portal login link so they can always cancel.
4. **Secrets in host-app storage.** Exchange keys, the refresh token and the AI key now sit unencrypted in storage the Even app controls.
5. **Refresh-token rotation with a failed write.** If ether.fi rotates tokens (not stated), a failed persist drops the connection. Persist before use; on `invalid_grant` show "Reconnect ether.fi" and answer from the other sources, marked partial.
6. **Short-code guessing.** A guessed `/go` code allows login confusion or opens someone's portal session. Use 50 bits, a 15-minute lifetime and a per-IP limit; consider no short link for the portal.
7. **Cross-site quota burn** through `*`.

**Requirements that cannot hold as stated**
- "Stripe and ether.fi work inside the Even app" can only be guaranteed as "started and recognised inside the app". Completing them may need another browser.
- "Non-extractable encryption key" and "remembered across launches" exclude each other in the package.
- "Whitelist lists every origin the user is sent to" cannot be met for in-place 3-D Secure.
- "No second redesign" is plausible for the architecture, but expect a 1.0.2 for tuning.
- The OAuth code necessarily appears in the callback URL, as it does today.
- Purchase inside an iOS host app may conflict with "charge outside the store". Ask Even.

## 4. Leave out of 1.0.1

- Any reliance on `window.open`, `history` or `sessionStorage`.
- Purchase restore or accounts.
- A PIN-derived key for bridge storage.
- Web-to-package sync.
- A JS ECDSA fallback.
- A custom-domain migration (it would move the hosted origin and orphan web users' state).
- Push or WebSocket for the handoff.

## 5. Alternatives rejected

- **Echoing an allowlisted `Origin`:** the value is unknown and may be `null`; it gives no protection without cookies.
- **Registering the package origin as the redirect URI:** the origin is unknown and may not be https.
- **A server-side token broker:** it would hold the verifier or the tokens, which breaks the privacy posture.
- **A raw key stored beside the ciphertext in bridge storage:** this is theatre, not encryption.
- **Navigate away and hope to come back:** it depends on four separate unknowns.

## 6. Open questions

- What is the per-value size limit of bridge storage, are multi-key writes atomic, and does Even sync that data off the phone?
- Does the bring-your-own AI key call go through the Worker? I assumed it does; if not, each provider origin needs whitelisting and CORS.
- Does ether.fi rotate refresh tokens, and does its login work in a WebView?
- Does the Workers free-tier request budget cover the polling? I did not check the current limit.
- A search summary of the Even FAQ said "localStorage survives suspension, kill, update". I could not open the page, so I do not know which storage it means; the brief's guidance stands.

## 7. Acceptance assertions

- An `OPTIONS /v1/*` request with `Origin: null` returns 204 with `ACAO: *`.
- A 429 or 500 response carries `ACAO`.
- A grep of the package bundle finds no `https://` string outside the four whitelisted origins.
- Killing the app in the middle of a handoff and relaunching resumes and completes it without re-entering anything.
- A second claim, or a claim after 15 minutes, returns 410, and the Durable Object row is gone.
- A claim with the wrong `claimSecret` returns nothing.
- With `indexedDB`, `localStorage` and `crypto.subtle` stubbed out, the app boots, setup persists through the bridge, and the lens is never blank.
- With the API unreachable, the lens shows an error within 8 seconds.
- A torn chunk write recovers the previous revision.
- A hosted-site regression run passes with no changes.