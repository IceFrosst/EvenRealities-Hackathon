# Requirements brief: Two Cents as a packaged Even Hub plugin

Date: 2026-12-01. Audience: blind architecture reviewers. You have no access to the repository; everything you need is here. Give your own recommended design, then the failure modes and risks you see. Do not assume facts that are listed under "Unknown".

## Product

Two Cents answers "can I afford this?" on Even Realities G2 smart glasses. The wearer holds a button, says a purchase ("headphones for 150 dollars"), and the lens shows YES, NO or CLARIFY with a short reason. A phone companion screen (the same web app) handles setup: payday, goals, limits, money sources, AI mode.

Money sources, all read-only:
- ether.fi Cash card: OAuth 2 authorization code with PKCE (S256) against `https://mcp.ether.fi`, public client created by dynamic client registration. Refresh tokens last 90 days.
- Exchanges (Coinbase, Bybit, Bitpanda): the user pastes a read-only API key; the phone signs each request and our server forwards it.
- Public wallet address on seven networks: our server reads balances from public RPC endpoints.
- Built-in sample data.

AI modes: a paid plan ($2 per month, 14-day trial, Stripe Checkout hosted page and Stripe billing portal), or the user's own AI provider key, or a capped free demo on the untouched sample data.

## Current architecture

- One TypeScript web app (Vite, single bundle, no framework). The Even Hub SDK bridge drives the glasses (576x288 monochrome lens, touchpad events, microphone PCM).
- One Cloudflare Worker serves both the static app and the API (`/v1/*`, `/health`) from one origin, `https://two-cents-backend.two-cents-backend.workers.dev`. A small Vercel relay exists only for upstreams that block Cloudflare egress.
- The Worker is stateless for user data: responses are `no-store`, no logs of prompts, transcripts, keys or balances. It has one Durable Object used for daily request counters and for caching the ether.fi OAuth `client_id` per redirect URI. Per-IP rate limiting.
- No accounts and no cookies. All user state lives on the phone in the browser's `localStorage` as an AES-GCM envelope; the key is a non-extractable WebCrypto key kept in IndexedDB. State includes the budget setup, exchange API keys, ether.fi `client_id` and refresh token, the user's AI key, and the Stripe subscription id (a bearer value: the server grants plan access to whoever presents an active subscription id).
- Every API call in the app uses a relative URL (`/v1/...`). The Worker's CORS allowlist is empty: a foreign `Origin` gets no `Access-Control-Allow-Origin`, and a preflight gets 403.
- ether.fi sign-in today: the app calls `POST /v1/etherfi/register {redirectUri}` (Worker performs dynamic client registration, caches the client id), stores `{state, verifier, clientId}` in `sessionStorage`, then does `window.location.assign(authorizeUrl)` with `redirect_uri = <app origin>/?etherfi=callback`. On return the app reads `code` and `state` from its own URL and calls `POST /v1/etherfi/token {clientId, code, codeVerifier, redirectUri}`. The Worker accepts a redirect URI only on its own origin or an allowlisted origin.
- Stripe today: `POST /v1/billing/checkout` returns a Checkout URL; the app does `window.location.assign(url)`. Stripe returns to `<worker origin>/?billing=success&session_id=...`; the app then calls `POST /v1/billing/confirm {sessionId}`, which returns the subscription id if the session is complete and recent. The billing portal works the same way with a return URL on the Worker origin.

This works as a hosted website. It was also packed unchanged into an Even Hub package and submitted to the store.

## The problem

Inside the Even Realities phone app the package is not served from our Worker, so:
1. Relative API calls cannot reach the Worker, and the Worker would refuse them anyway (no CORS). On glasses there is no speech-to-text, no AI answer and no balances.
2. ether.fi sign-in and Stripe Checkout navigate the WebView away and return to the Worker's website origin, not to the packaged app.
3. State is kept in browser `localStorage` and IndexedDB, which the platform says are unreliable there.
4. The store's automated bundle scan flagged URL strings that are not in the manifest whitelist: `https://mcp.ether.fi/oauth2/authorize`, `https://mcp.ether.fi/mcp` (an OAuth `resource` parameter value), and two template strings (an exchange URL builder shared with the server, and a `startsWith("https://<host>/")` check on Stripe URLs).

## Platform facts (from the official Even Hub documentation)

- A plugin is a web app packed into an `.ehpk` file and run in a Flutter WebView inside the Even Realities phone app (Chromium on Android, WKWebView on iOS). The SDK bridge is available to the page.
- The manifest declares a `network` permission with a `whitelist` of full origins (no wildcards). The phone app blocks requests to any origin not listed. The whitelist is not a CORS bypass: the remote server must also send correct CORS headers, including for preflights. The docs suggest `Access-Control-Allow-Origin: *` "or specifically the WebView origin if you can identify it".
- There is currently no way to open a link in the system browser (FAQ: "TBD. Currently no `window.open(url, '_system')` equivalent").
- Official guidance: browser IndexedDB and `localStorage` "do NOT reliably persist across app restarts" in this WebView. The SDK offers `bridge.setLocalStorage(key, value)` and `bridge.getLocalStorage(key)` (string values, stored by the phone app, sent over the same Bluetooth-era bridge; large values should be chunked) and calls it the only reliable persistence.
- The app is foreground-only. Reviewers test with the phone locked and the phone app in the background, expect setup to be remembered across launches, no black screens, and every flow to work end to end. Published versions are immutable; a fix means a higher version.
- Review also checks that every whitelisted domain is documented in the privacy policy and traceable to the developer, and that no secrets are in the bundle.
- Payments: the store has no paid distribution; developers who charge do so outside the store.

## Unknown (cannot be tested: we have no glasses and no access to the phone app before review)

- The origin and URL scheme of the packaged page inside the WebView (`file://`, `http://localhost:port`, a custom scheme, or an https asset host). The `Origin` header value on API calls may be `null`.
- Whether a top-level navigation of the WebView to an external https page is allowed, blocked, or handed to the system browser, and whether the whitelist applies to navigations.
- Whether `window.open` or `target="_blank"` do anything.
- Whether WebView history survives so that `history.back()` or `history.go(-n)` can return to the packaged page, and whether the page is restored or reloaded.
- Whether `sessionStorage` survives leaving and returning.
- Whether the SDK bridge and the glasses session survive the page being navigated away and back.

## Owner requirements

- The packaged app must be a full product inside the Even app: voice, AI answers, all money-source connections including ether.fi sign-in, and plan purchase and management through Stripe must all work there.
- The hosted website must keep working as it does now, from the same code base.
- Keep the privacy posture as close as possible to today: no accounts, no long-lived user data on the server, secrets never in the bundle, credentials never in logs or URLs. Any new server-side state must be minimal, short-lived and documented.
- The manifest whitelist and the privacy policy must truthfully list every origin the packaged app contacts or sends the user to, and the bundle scan must come back clean.
- One developer, Cloudflare Workers free-tier style infrastructure (Durable Objects with SQLite available; no KV configured today). No native code; only what a web page and the SDK bridge can do.
- The fix ships as version 1.0.1 for store review. It should not need a second redesign once the unknowns are learned on a real device; it should degrade gracefully whichever way each unknown turns out, and tell the user what to do instead of leaving a dead end.

## What we want from you

1. A recommended design for: reaching the API from the package (addressing, CORS policy and what it means for abuse protection that today leans on per-IP limits and an origin that only our site used); ether.fi OAuth round trip; Stripe Checkout and portal round trip; durable on-device state given the storage guidance and the non-extractable encryption key; manifest whitelist contents.
2. For each part, how it behaves under every outcome of the unknowns above, and what the user sees.
3. The risks you consider most serious, in order, and any requirement above you think is unsafe or impossible as stated.
4. What you would deliberately leave out of 1.0.1.

Keep the answer under about 1,200 words. Be concrete: name endpoints, storage keys, headers, lifetimes.
