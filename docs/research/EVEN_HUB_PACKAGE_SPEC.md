# Spec: Two Cents 1.0.1 as a working Even Hub package

Date: 2026-12-01. Brief: [`EVEN_HUB_PACKAGE_BRIEF.md`](EVEN_HUB_PACKAGE_BRIEF.md). Critiques: `.pi/council/even-hub-package-claude.md` (Claude Fable 5.2) and `.pi/council/even-hub-package-gemini.md` (requested Gemini 4 Neon high; serving model not verified, the proxy log is not present on this Windows machine). Owner decisions 2026-12-01: fix server reach and deploy production after review; everything must work inside the Even app, including ether.fi sign-in and Stripe.

## Principle

The packaged app never depends on leaving and coming back. Every external step (ether.fi sign-in, Stripe Checkout, Stripe portal) is a pending handoff saved on the phone first; the user completes it in whatever browser the link ends up in; the package finishes by asking the server. Reopening the app is always a valid way to continue. The hosted website keeps its current redirect flows unchanged.

## D1. Two builds from one code base

- Hosted build: `npm run build` in `pocketcap/`, output `dist/`, unchanged behaviour.
- Package build: `npm run build:ehpk` = `vite build --mode ehpk --outDir dist-ehpk`. `vite.config.ts` defines `import.meta.env.VITE_API_BASE` (`https://two-cents-backend.two-cents-backend.workers.dev` in mode `ehpk`, empty otherwise) and `import.meta.env.VITE_PACKAGED` (`'1'` or `''`). No `.env` file: the repository ignores `.env.*`.
- `PACKAGED` is `import.meta.env.VITE_PACKAGED === '1'`; `API_BASE` is `import.meta.env.VITE_API_BASE ?? ''`. One module (`pocketcap/src/app/runtime.ts`) exports `PACKAGED`, `API_BASE`, `apiUrl(path)` and `apiFetch(input, init)`. Every request to `/v1/*` and `/health` goes through it. No other code builds an API URL.

## D2. CORS on the Worker

- Every response on `/v1/*` and `/health` (success, 4xx, 429, 5xx, 405) carries `access-control-allow-origin: *`. Never `access-control-allow-credentials`.
- `OPTIONS` on those paths: `204` with `access-control-allow-methods: GET, POST, OPTIONS`, the explicit allowed-header list (today's list; a test asserts every header the client sends is in it), `access-control-max-age: 86400`. Answered before rate limiting.
- The `origin_not_allowed` 403 gate is removed. `ALLOWED_ORIGINS` keeps its one remaining job: extra origins for the hosted ether.fi redirect URI.
- Abuse controls stay on the resource, not the origin: the per-IP limiter and the Durable Object daily caps (hosted AI, demo AI, connect, BYOK, billing, ether.fi) already apply to every caller. The demo AI keeps its sample-names check.
- Static pages (`/etherfi/return`, `/billing/return`) are not API routes: no CORS headers, `cache-control: no-store`, `referrer-policy: no-referrer`, `x-frame-options: DENY`, a strict `content-security-policy` (no scripts).

## D3. ether.fi sign-in from the package (handoff)

1. `POST /v1/etherfi/handoff/start {codeChallenge, claimHash}`. `codeChallenge` is the PKCE S256 challenge; `claimHash` is base64url SHA-256 of a random 32-byte `claimSecret` that never leaves the phone before the claim. The Worker gets or registers the public client for the fixed redirect URI `<self origin>/etherfi/return`, creates `handoffId` (128-bit), `state` (128-bit) and `matchCode` (6 characters from an unambiguous alphabet, shown to the user on both sides), stores one record for 10 minutes, and returns `{handoffId, authorizeUrl, matchCode, expiresAtIso}`. Counted on the ether.fi daily cap and the per-IP limiter.
2. The package saves `{kind:'etherfi', handoffId, claimSecret, codeVerifier, matchCode, authorizeUrl, expiresAtIso}` as the pending handoff, then shows the handoff panel (D5).
3. `GET /etherfi/return?code&state` (any browser). Unknown or expired `state`: a page saying the link expired. `error=` from ether.fi: record removed, a page saying sign-in was cancelled. Otherwise the Worker stores the code on the record (status `arrived`), mints an `approveToken` (only its hash is stored) and returns a confirmation page: "Connect ether.fi to Two Cents?", the match code, the instruction to continue only if the same code is on the Two Cents screen, and a plain HTML form (`POST /etherfi/return/approve`, hidden `state` and `approveToken`) with Connect and Cancel buttons. No script.
4. `POST /etherfi/return/approve`: valid token and Connect sets status `ready`; Cancel deletes the record. Responds `303` to `/etherfi/done?r=ok|cancel`, a static page: "Done. Go back to Two Cents in the Even app. If it still says waiting, close and reopen it."
5. `POST /v1/etherfi/handoff/claim {handoffId, claimSecret, codeVerifier}`. Wrong secret: `403`. Record gone or expired: `410 {error:'expired'}`. Not yet approved: `202 {status:'pending'}`. Ready: the record is deleted first, then the Worker exchanges the code with the verifier and returns exactly the body `/v1/etherfi/token` returns today plus `clientId`. An upstream failure after deletion returns the usual upstream error and the user starts again.
6. The package polls claim every 5 seconds while the panel is visible (the per-IP limiter is 20 a minute; a 429 counts as still waiting), and once on launch, `pageshow`, `visibilitychange` to visible and the SDK foreground-enter event.

Why the confirmation step: with a handoff, someone could send a victim a sign-in link they started themselves and then claim the victim's read-only data. The match code and the explicit Connect button are the standard mitigation for device-style flows; the record lives 10 minutes and is single use. Refresh tokens are never stored on the server.

## D4. Stripe from the package

- `POST /v1/billing/checkout {client:'ehpk'}` creates the session with `success_url=<self>/billing/return?r=success` and `cancel_url=<self>/billing/return?r=cancel` (no session id in any URL) and returns `{url, sessionId}`. The hosted request shape and response are unchanged.
- The package saves `{kind:'checkout', sessionId, url, startedAtIso}` and shows the handoff panel. It asks the existing `POST /v1/billing/confirm {sessionId}` on launch, on resume, on Check now, and every 15 seconds while the panel is visible (each call costs a Stripe request and counts on the shared limits): `200` is the plan, `409 session_incomplete` keeps waiting, anything final ends the handoff with a message. Stripe is the state store; the Worker stores nothing new.
- `POST /v1/billing/portal {subscriptionId, client:'ehpk'}` returns `{url}` with `return_url=<self>/billing/return?r=portal`. The package shows the panel and re-reads `POST /v1/billing/status` on resume.
- `/billing/return` is a static page: payment complete, cancelled, or done, each ending with "Go back to Two Cents in the Even app."

## D5. Handoff panel (package only)

One component for all three handoffs: what is happening, the match code (ether.fi only), a primary link `<a href target="_blank" rel="noopener noreferrer">Open</a>`, a Copy link button with a selectable read-only field as fallback, "Waiting…" with the expiry, a "Check now" button and Cancel. After the first Open tap the panel adds "If nothing opened, copy the link into your browser." The package never calls `location.assign`, `location.href =` or `window.open` with an external URL.

## D6. State on the phone (package only)

- Source of truth is the SDK bridge storage (`setLocalStorage` / `getLocalStorage`), because browser `localStorage` and IndexedDB are documented as unreliable in the Even app.
- Keys: `tc.v1.head` = `{v:1, slot:'a'|'b', n, sha256}`; `tc.v1.a.<i>` / `tc.v1.b.<i>` = chunks of at most 1,500 characters, written to the inactive slot before `head` flips; `tc.v1.pending` = the pending handoff.
- The document is stored as plain JSON. A non-extractable key cannot be kept in bridge storage, and a key stored beside the data would not protect it; the privacy policy says so. The hosted build keeps the encrypted `localStorage` envelope.
- After the first write the package reads it back. If bridge storage does not round-trip, it falls back to the hosted store and Settings shows "Settings may not be kept on this phone".
- Boot never throws when `localStorage`, `indexedDB` or `crypto.subtle` is missing: the lens always gets its first frame. PKCE and the claim hash fall back to a small JS SHA-256 when `crypto.subtle` is missing.

## D7. Manifest, bundle, privacy

- `app.json`: version `1.0.1`; whitelist `https://two-cents-backend.two-cents-backend.workers.dev`, `https://mcp.ether.fi`, `https://checkout.stripe.com`, `https://billing.stripe.com`. The Worker is the only fetch target; the other three are where the Open link can take the user, and are listed so the declaration is complete whichever way the Even app treats links.
- The exchange URL builder moves out of the module the phone imports, and the Stripe check compares `new URL(u).origin` with a constant. `npm run check:ehpk` fails if `dist-ehpk` contains an `http(s)://` literal whose origin is not in the whitelist (XML namespaces excepted) or any `https://${` template.
- `PRIVACY.md` and the permission text name every origin, the 10-minute sign-in record, and the plain storage inside the Even app.

## Not in 1.0.1

QR codes and short links; signed entitlement tokens and per-subscription caps; purchase restore; a PIN-derived storage key; server-side token wrapping for short-lived ether.fi codes; a custom domain.

## Known limits to state plainly

- Nothing here can be tested in the real Even app before review. The official simulator on Windows is the closest check.
- Stripe is in test mode in production; real charges need the owner's live Stripe setup.
- If ether.fi's authorization code expires faster than the user can approve and return, sign-in fails with "That took too long, try again".
