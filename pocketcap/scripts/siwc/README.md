# Two Cents — local "Sign in with ChatGPT" (owner-run, local only)

Status: **implemented and tested offline only.** No agent or CI has ever signed in or called
`auth.openai.com` / `api.openai.com`. A live success is asserted only after *you* complete the
owner steps below (INVARIANTS SIWC-03). Design: `docs/research/TWO_CENTS_SIWC_SPEC.md`.

Scope: one person, their own machine, a private repo, **synthetic demo data only**. Hosted or paid
distribution is out of scope (OpenAI documents a separate interest form for that). Never use real
banking data in this mode.

## Commands (run these yourself, in an interactive terminal)

```bash
# 1. Harmless check, no network call: can this process listen on 127.0.0.1?
npm --prefix pocketcap run dev:chatgpt -- --preflight

# 2. The demo app with "Continue with ChatGPT" in Settings > Explanations
npm --prefix pocketcap run dev:chatgpt                # app http://127.0.0.1:5173, callback port 1455
#    optional: -- --port 5173 --callback-port 1455
#    terminal commands while running: signin | status | disconnect | quit   (Ctrl-C = disconnect + quit)

# 3. Phase-2 interpreter holdout through your plan (sends 360 requests unless --limit)
npm --prefix pocketcap run eval:chatgpt -- --preflight
npm --prefix pocketcap run eval:chatgpt -- --holdout ../tools/matcher-ab-phase2/model-input.json --out out/siwc-predictions.json --limit 5
#    optional: --concurrency 1|2 (default 1)  --timeout-ms 45000  --callback-port 1455  --yes
#    then score: node tools/matcher-ab-phase2/tools/score.mjs --out <dir> --predictions out/siwc-predictions.json --label SIWC
```

The eval asks you to type `run`, signs in, discovers your model once, runs sequentially (or 2 at a
time), records per-case latency in `<out>.metrics.json`, **stops at the first auth / plan-limit /
unsupported-route error and never retries**, prints a summary, then disconnects (revocation attempt).
Predictions use the same `{label, predictions:[...]}` shape as `backend/scripts/eval-holdout.mjs`
(it reuses that script's `loadRequests` and `toPrediction`, and the Worker's `buildInterpretRequest` /
`normalizeInterpretation`). Only transcripts, locale, the taught-corrections already inside
`model-input.json`, and the allowed category ids are sent.

## What you do in the browser

1. After the listener on `http://127.0.0.1:<port>/auth/callback` is ready, the terminal writes the
   sign-in link to the private one-line file `~/.config/two-cents/siwc-link.txt` (0600, deleted when the
   attempt finishes) and prints how to open it: `cat ~/.config/two-cents/siwc-link.txt | clip.exe`
   (WSL with `clip.exe` on PATH; paste into the Windows browser) or just `cat ~/.config/two-cents/siwc-link.txt`.
   The link is never printed in the logs (it holds this attempt's state/nonce) and never shown in the app.
   While waiting, the terminal prints `Still waiting for the browser sign-in (Ns left). Click Continue on the OpenAI page.` every 30 s.
2. First time: sign in, name the agent ("Two Cents" is suggested), approve ChatGPT plan usage.
   The callback returns the issued `oaiapp_...` client ID, which is saved and reused.
3. Open `http://127.0.0.1:5173/` (not `localhost`). In **Settings > Explanations** the card
   "Use your ChatGPT plan" appears only while this local backend answers; the hosted/default build
   never shows it. Tick the consent box, run a demo check, then press **Explain** (shown with "Using ChatGPT plan")
   on the result. Failure keeps the local explanation and verdict untouched.
4. **Manage usage** opens https://chatgpt.com/settings/usage. Requests can consume plan allowance or
   credits; there is no claim of free usage or hard cost caps. **Disconnect** drops tokens and tries
   revocation; if unconfirmed it tells you to disconnect the app in ChatGPT Settings.

## Troubleshooting (real failure modes)

Every stage logs a line (`Callback request received`, `Callback validated`, `Exchanging authorization code`,
`Token exchange ok`, `ID token verified`, `Granted scopes ok`, then model discovery and `Sending request 1/N…`).
Logs contain only stage names, query parameter names, error codes, HTTP status and request ids, never codes,
state, tokens or the link. The last line you see tells you where it stopped.

- **Nothing after "Listening…" / only heartbeats**: no callback reached the listener. On the OpenAI
  "Connect Two Cents to ChatGPT" page you must click **Continue**; signing in alone is not enough.
- **Browser says "Return to the local terminal" but the terminal shows `Callback rejected -> 400` / `state_mismatch`**:
  that is a stale tab from an earlier run (its `state` belongs to a listener that is gone). Close all older
  OpenAI tabs and re-open the link from the current run. The listener keeps waiting for the right one.
- **`Sign-in did not complete` / `EADDRINUSE` on port 1455**: an earlier run still holds the port (or Windows
  does). Run `--preflight`, stop the old process (`ss -ltnp | grep 1455`), or use `--callback-port N`.
- **Wrapped link / "invalid state" after pasting**: terminal line wrapping broke the long URL. Do not copy it from
  the screen; use `cat ~/.config/two-cents/siwc-link.txt | clip.exe` (or `cat` the file) which is a single line.
- **`Sign-in failed at stage "..."`**: the reason after it (HTTP status, `error=` code, `request-id=`, timeout ms or a jose
  `ERR_...` code) is the only detail kept; quote it when reporting.

## Persistence and security

- Tokens, ID token, identity and PKCE values live in process memory only; there is no refresh in v1
  (an access token lasts about an hour; sign in again).
- Persisted: `~/.config/two-cents/siwc.json` (dir `0700`, file `0600`, atomic write) with only
  `hostId` (`urn:uuid:...`, noncredential) and the issued `clientId`. Override the directory with
  `TWO_CENTS_CONFIG_DIR`. Delete the file to forget the registration.
- Control surface (served by the same Vite dev server): exact single `Host`, exact `Origin` on
  mutations, custom `X-Two-Cents-Siwc: 1` header, `application/json` body ≤ 4096 bytes counted while
  reading, fixed routes, no CORS, no redirects. `GET /__siwc/status`, `POST /__siwc/{signin,explain,disconnect}`.
- Callback listener: `127.0.0.1` only, `GET /auth/callback` only, one use, 5 min expiry, static response
  that never echoes parameters. `boundary.ts` enforces state/PKCE/nonce/client-ID rules.
- The local client is compiled only when `dev:chatgpt` sets `VITE_POCKETCAP_SIWC=local`. SIWC-02 is
  enforced by `tests/m5.siwc.bundle.test.ts` (default `dist/` has no `auth.openai.com`, `api.openai.com`,
  `__siwc`, scopes, `oaiapp_`, UI strings; a positive-control build with the flag proves the scan works).

## WSL2 notes (the main PC)

`dev:chatgpt` listens on WSL's `127.0.0.1`; the browser that finishes the sign-in runs on Windows.
It must reach that listener at `http://127.0.0.1:<port>`.

1. Windows 11 / recent WSL2 normally forwards `localhost` automatically. Check:
   in WSL run `python3 -m http.server 8765 --bind 127.0.0.1`, then open `http://127.0.0.1:8765/`
   in the **Windows** browser. A directory listing means forwarding works; stop the server.
2. If it fails: `wsl --update`, `wsl --shutdown`, retry; confirm `%UserProfile%\.wslconfig` does not
   set `networkingMode=nat` with `localhostForwarding=false`; `networkingMode=mirrored` also works.
   Do **not** substitute `localhost` or a WSL IP in the redirect URI: the doc requires `127.0.0.1`
   exactly. A port already used on Windows can shadow the WSL one: choose another with
   `--callback-port` (the redirect URI's port may vary).
3. `--preflight` only proves the Linux side can bind. The Windows-browser check above is the real test.
4. Alternatively run the browser inside WSL (WSLg) so both ends are the same loopback.

## Documentation facts verified (2026-11-26, OpenAI developers site)

| Fact used | Source |
|---|---|
| `https://auth.openai.com/api/accounts/authorize`; first registration `client_id=dynamic_agent_client` + `agent_name_hint` + `ext_agent_host_id`; issued `oaiapp_...` client ID returned in callback and reused (omit `agent_name_hint` afterwards); `redirect_uri` exactly `http://127.0.0.1:<port>/auth/callback`, listener first, never `localhost`; scopes `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`; `resource=https://api.openai.com/v1`; `state`, `nonce`, S256 PKCE; `error=access_denied` stops; a different callback `client_id` is rejected | https://developers.openai.com/siwc/token-sharing-open-source/sign-in |
| Code exchange: form POST to `https://auth.openai.com/api/accounts/oauth/token` with `grant_type=authorization_code`, `client_id`, `code`, `code_verifier`, `redirect_uri`, `resource`; no secret; response has `access_token`, `refresh_token`, `id_token`, `token_type`, `expires_in` (3600), `scope` | same page; https://developers.openai.com/siwc/token-sharing-open-source/token-reference |
| ID token: verify signature against OpenAI's JWKS; check issuer, audience = issued client ID, expiry, nonce; `sub` = identity; gate inference on granted scope `chatgpt.tokens.use.direct` (a valid ID token alone is not permission) | sign-in page §4 |
| Issuer `https://auth.openai.com`, JWKS `https://auth.openai.com/.well-known/jwks.json`, discovery `https://auth.openai.com/.well-known/openid-configuration` | https://developers.openai.com/siwc/website |
| Host ID formats `urn:uuid:<uuid4>` (used), `urn:ietf:params:oauth:jwk-thumbprint:...`, `did:key:...`; opaque, not a credential | https://developers.openai.com/siwc/token-sharing-open-source |
| Revocation: take `revocation_endpoint` from the discovery document; form POST `token`, `token_type_hint=refresh_token`, `client_id`; empty HTTP 200 = success; if unconfirmed, clear locally and tell the user to disconnect in ChatGPT Settings | https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions |
| Models: `GET https://api.openai.com/v1/models` with the same bearer token; `models[]` with `visibility == "list"`, `slug`, `display_name` | https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference |
| Inference: `POST https://api.openai.com/v1/responses`, `Authorization: Bearer <access token>`, `store:false`, `stream:true`, success only at `response.completed`; not ChatGPT `backend-api`; usage errors may arrive as `response.failed` | same page |
| Responses restrictions: `input` is an array; use `instructions`, system-role items rejected; omit `max_output_tokens`, `metadata`, `temperature`, `user`, `previous_response_id`, etc. | https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations |
| Error codes (`subscription_sharing_usage_limit_exceeded` 429, `..._user_not_eligible` 403, `..._unsupported_capability` 400, 401/403/503 admission); no automatic switch to another billing path | https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery |
| UI: button label **Continue with ChatGPT**, "Using ChatGPT plan" + **Manage usage** → https://chatgpt.com/settings/usage; no-refresh v1 is a design choice (refresh is documented in profiles-and-sessions but not implemented) | https://developers.openai.com/siwc/ui-ux-guidelines |

### Changes versus the earlier offline foundations (because the docs differ)

- Revocation URL is no longer a hard-coded guess; it comes from the discovery document, pinned to the
  `https://auth.openai.com` origin (a foreign endpoint is refused and the token is never sent there).
- Host IDs now use the documented `urn:uuid:` form (the old regex rejected it).
- `input` is now an array and instructions go in `instructions` (documented requirement).

## Undocumented gaps and open risks (stopped at the boundary, not guessed)

- `text.format` (strict JSON schema) and the Worker's prompts are reused for explain and interpret
  because the code needs structured output. The docs list neither support nor rejection for `text`
  on this route. If it is refused, the eval/explain stops with `unsupported` (HTTP 400,
  `subscription_sharing_unsupported_capability`); use `--limit 1` first.
- The model is whatever `/v1/models` lists first with `visibility: "list"`; the docs do not say which to pick,
  and result quality/latency may differ from `gpt-6-luna` in the API-key eval. Metrics record the model.
- Whether `agent_name_hint=Two+Cents` (form-style `+`) vs `%20` matters is not documented (both are standard).
- Eligibility of a private repo / local use, your plan and region, and the Windows-browser-to-WSL
  loopback are unverified owner questions. The preview docs may change; nothing here is a live claim.
- A client-ID callback format (`oaiapp_...`) is only an example in the docs; the strict regex may need relaxing.
- Rate limits for 360 sequential requests and the ChatGPT Plus five-hour shared limit are not documented
  in numbers; the run stops on the first limit error and does not retry.
