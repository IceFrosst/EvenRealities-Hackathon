**Verdict: conditional go.** The design below fits the documented open-source flow and the existing loopback backend, but three things can only be settled by the owner's first live sign-in: eligibility, EU serving region, and whether a Windows browser reaches a WSL callback. Nothing was implemented, no account action was taken, and no OpenAI endpoint was called beyond public docs and the public discovery document.

**Output file not written.** This session has no file-write tool and is instructed not to save files, so `siwc-claude.md` does not exist at the required path. The full findings are below for the parent to persist.

## Facts verified today

| Fact | Source |
|---|---|
| Plan usage is "available to all open-source partners and selected private clients"; paid or remotely hosted apps go through an interest form. The open-source flow needs no pre-issued client ID, client secret or partner key. | [quickstart](https://developers.openai.com/siwc/quickstart), [overview](https://developers.openai.com/siwc/token-sharing-open-source) |
| Eligible users are ChatGPT Plus and Pro. | quickstart |
| First sign-in uses `client_id=dynamic_agent_client`, `agent_name_hint`, a required `ext_agent_host_id`, PKCE S256, `state`, `nonce`, and `resource=https://api.openai.com/v1`. | [sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) |
| Scopes are `openid profile email` plus `offline_access resource.invoke chatgpt.tokens.use.direct`. | sign-in |
| Redirect must be `http://127.0.0.1:<port>/auth/callback`; only the port may vary, and "Do not substitute with `localhost`". | sign-in |
| The callback returns `code`, `state` and the issued `client_id`. The ID token must be verified against the JWKS (issuer, audience = issued client ID, expiry, nonce). Granted scopes are read from the token response. | sign-in |
| Docs say to persist the host ID before first sign-in, reuse the issued `client_id`, and store credentials in a `0600` file. | sign-in, overview |
| Access token lasts 1 hour; refresh token 30 days and rotates. Sign-out revokes the refresh token at the revocation endpoint. | [token reference](https://developers.openai.com/siwc/token-sharing-open-source/token-reference), [accounts](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions) |
| Inference is `POST https://api.openai.com/v1/responses` with the bearer token, `store:false`, `stream:true`; success only on `response.completed`. ChatGPT `backend-api` endpoints are forbidden. | [models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) |
| `max_output_tokens`, `temperature`, `metadata`, `user`, `safety_identifier`, `truncation` and system-role messages are rejected; use `instructions`. | [preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) |
| "OpenAI does not silently switch the request to another billing path." Pre-stream 401/403/503 may carry `{"detail":…}`; 403 can mean serving region. There is no notification when a user disconnects. | [errors](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery) |
| The Plus five-hour limit is shared across all apps. ChatGPT settings have a per-app option to use credits after plan limits. | accounts |
| Required UI: "Continue with ChatGPT", a one-time "You're using your ChatGPT plan / Got it", "Using ChatGPT plan" with a "Manage usage" link. | [UI/UX](https://developers.openai.com/siwc/ui-ux-guidelines) |
| Discovery lists RS256, the JWKS and revocation endpoints, but not the plan scopes. | [openid-configuration](https://auth.openai.com/.well-known/openid-configuration) |
| WSL NAT mode documents Windows-to-Linux access via `localhost:port`; mirrored mode (Windows 11 22H2+) documents `127.0.0.1`. | [WSL networking](https://learn.microsoft.com/en-us/windows/wsl/networking), [wsl-config](https://learn.microsoft.com/en-us/windows/wsl/wsl-config) |
| In the repo: the backend is POST-only and refuses any `Origin`; timeouts are 2.5 s backend and 3 s client; the guard rejects text over 160 characters; `mockUpstream.ts` iterates `EXPLAIN_PROVIDERS`; `openai` means API-key `chat/completions`. | `pocketcap/src/bff/*`, `src/checkout/*` |

## 1. Recommended design

1. **Third build mode.** Add `VITE_POCKETCAP_BFF=chatgpt`, dev/preview server only. It offers two routes, `keyless` and a new `chatgpt_plan`, and resets to `keyless` on every load. The default build, the `mock` build and the packaged `.ehpk` stay as they are.
2. **Parallel contract, not a new provider value.** Do not add to `EXPLAIN_PROVIDERS`; that would change the mock tables and tests. Add a small request type `{schemaVersion, route:'chatgpt_plan', locale:'en', facts}` that reuses `validateVerifiedFactsPayload`, `egressCategoryId`, `acceptExplanationText` and `renderFactsTemplate` unchanged.
3. **Separate runner.** A new `scripts/chatgpt-bff.ts` starts the existing loopback server with an empty provider-key environment, so `/v1/explain` answers `provider_unconfigured` even if `OPENAI_API_KEY` is set in the shell. Outbound fetch is limited to five fixed URLs (token, JWKS, revoke, `/v1/models`, `/v1/responses`) with `redirect:'error'`.
4. **Four POST endpoints via the existing same-origin proxy:** `/v1/siwc/start`, `/status`, `/disconnect`, `/explain`. Responses carry only a state value, the model display name and a call counter. They never carry tokens, email, subject, client ID or the authorization URL.
5. **One-shot callback listener.** A separate server on `127.0.0.1`, GET `/auth/callback` only, exact Host check, alive only while an attempt is pending (5 minutes at most). The main backend keeps its POST-only, no-Origin rule.
6. **Sign-in start.** The button asks the backend to start; the backend prints the authorization URL in its own terminal and the owner opens it in the system browser. This keeps `state` out of the webview and works under WSL without launching a browser. Never send `id_token_hint` or `login_hint`, so the URL holds no token or email.
7. **Storage (owner decision).** Access, refresh and ID tokens stay in process memory only. I recommend persisting only the non-secret host ID, issued `client_id` and subject in a `0600` file under `~/.config/two-cents/`, outside the repo. The docs ask for these to be reused. Pure session-only means a new registered agent in the owner's ChatGPT settings on every restart.
8. **No token refresh in v1.** The session lasts one hour. The refresh token is held in memory only to revoke on Disconnect or SIGINT/SIGTERM. After expiry the state becomes `expired` and the on-device explanation continues.
9. **Inference.** The body is exactly `{model, instructions, input:[{role:'user', content:<existing facts prompt>}], store:false, stream:true}`. Because `max_output_tokens` is unsupported, bound output locally: 600 characters of text, 256 KB of stream, and a wall-clock deadline. One call per checkout, one in flight, no retry, and a hard per-session cap of about 40.
10. **Own time budget.** Roughly 8 s backend and 9 s client for this route only; the existing 2.5 s/3 s budget will probably be too short for a streamed plan-route reply. The verdict and the on-device template are already on screen while it waits.
11. **Model.** List models once after sign-in. Use an env override only if it is in the list; otherwise take the first listed model. Show its name next to "Using ChatGPT plan".
12. **Latching states.** `limit_reached`, `not_eligible`, `reauth_required` and `plan_disabled` stop further calls until the user acts. Nothing ever moves a request to another route.
13. **Dependency.** Add `jose` 6.x (zero dependencies, used in OpenAI's own example) on the server side only. Do not add the `openai` SDK; plain fetch plus a small stream parser matches the existing injectable-fetch tests.

## 2. Alternatives rejected

- **Add `chatgpt_plan` to `EXPLAIN_PROVIDERS`:** changes mock mode and its tests, and puts it one typo away from the API-key `openai` route.
- **Callback on the main backend port:** breaks its POST-only, no-Origin invariant.
- **Return the authorization URL to the UI:** leaks `state` and the PKCE challenge to the webview, and the simulator webview is not a system browser. Acceptable only as a desktop-browser polish downgrade.
- **Full credential file as in the docs:** conflicts with "no durable plaintext".
- **OS keychain:** unreliable on WSL and a new dependency.
- **Codex app-server:** documented, but an agent runtime with shell tools is far too large for one sentence.
- **Private Codex endpoint, reusing `~/.codex/auth.json`, or an API-key fallback:** prohibited by the brief and the docs.
- **Browser-side PKCE:** puts tokens in the webview.
- **Hosted callback:** needs approval and is out of scope.
- **Auto-refresh with retry:** rotation races and a second call, for a one-hour demo.

## 3. Failure scenarios and mitigations

| Scenario | Mitigation |
|---|---|
| Registration refused, user not eligible, or region 403 | Fail closed to on-device text; show the restriction; no OAuth loop |
| Consent denied (`error=access_denied`) | Validate `state`, do not exchange, state `denied` |
| Windows browser cannot reach `127.0.0.1` in WSL | Token-free loopback check before any sign-in; fall back to mirrored mode, a Linux browser, or running the backend on Windows |
| Callback port in use | Use an ephemeral port; only the port may vary |
| Forged, replayed or duplicate-parameter callback | Constant-time `state` compare; one-shot attempt consumed before exchange; cap bad hits; static reply page with no reflected input |
| Missing or changed `client_id` in callback | Reject; never save `dynamic_agent_client` |
| `invalid_grant`, token-endpoint timeout, JWKS unreachable, bad ID token | Attempt fails; nothing stored |
| Granted scopes lack `chatgpt.tokens.use.direct` | State `plan_disabled`; zero inference; re-consent only on explicit user action |
| Token expires or user disconnects in ChatGPT settings (401) | State `reauth_required`; drop tokens; no retry |
| 429 limit, or `response.failed` mid-stream | Latch `limit_reached`; show the "Manage usage" link |
| Stream ends without `response.completed`, incomplete, oversize or slow | Abort and fall back; aborting does not refund plan usage |
| Model text fails the strict guard (likely often: over 160 chars, or words like "not" on a YES) | Fall back; tune only the prompt, never the guard; measure the pass rate in the live smoke |
| Unsupported field or unavailable model (400) | Golden-body test; validate the slug against the list |
| Backend killed without revoking | Tokens existed only in memory; the grant stays listed until the owner disconnects it |
| Another local process calls the backend directly | Only fixed-shape facts can be sent; one in flight plus the session cap bound plan burn |
| Token in logs or errors | No request logging; canary test |
| Plan exhausted and credits get charged | The app cannot control this; the owner must check the per-app credits option |
| Deadline is Nov 29 | Timebox; if the live smoke fails, ship behind the flag and label it "implemented, not live-verified" |

## 4. Unresolved assumptions and questions

1. Does "open-source partners" cover a repo that is private today and public at submission? The docs define no criteria. I assume a locally run, source-available app qualifies; that is unverified.
2. Is the route served in Lithuania/EU, and is the owner on Plus or Pro?
3. Does WSL NAT forwarding relay the literal `127.0.0.1`? Microsoft documents only `localhost:port`.
4. What is the default of the "use credits after limits" option?
5. Is a reduced scope set (without `profile email`) accepted? I recommend the documented full set first and discarding email and name after validation.
6. Is `reasoning.effort` accepted on this route, and what is the real latency?
7. Owner decisions: storage (item 7 above), and whether "Two Cents" is the `agent_name_hint`.
8. Is text-only "Continue with ChatGPT" enough without logo assets?
9. `PROJECT_STATUS.md` still says "keep the demo keyless or mock-only"; this request changes that and should be recorded.

## 5. Testable acceptance assertions

All of A1–A14 run offline with injected fetch, a test-generated RSA key, a fake clock and a tripwire on any non-loopback socket.

- **A1.** Existing `tests/m1`–`m8` pass unmodified.
- **A2.** The default `dist/` contains none of `/v1/siwc`, `auth.openai.com`, `api.openai.com`, `chatgpt_plan`, and makes zero `/v1` requests.
- **A3.** The mock build's routes and labels are identical to before.
- **A4.** The authorization URL has exactly the documented parameters, a `127.0.0.1` redirect with path `/auth/callback`, a fresh `state`, `nonce` and verifier per attempt, and no `id_token_hint` or `login_hint`.
- **A5.** The callback rejects, with zero token calls: no pending attempt, wrong `state`, duplicate parameters, wrong Host, an `Origin` header, non-GET, wrong path, replay, missing or changed `client_id`, and an expired attempt.
- **A6.** `access_denied` gives `denied` with zero exchanges.
- **A7.** The ID token is rejected on wrong signature, key ID, algorithm, issuer, audience, nonce or expiry.
- **A8.** A grant without `chatgpt.tokens.use.direct` gives `plan_disabled` and zero Responses calls.
- **A9.** The Responses request has exactly the keys `model, instructions, input, store:false, stream:true` and exactly the existing ten facts lines.
- **A10.** With `OPENAI_API_KEY` set, there are zero calls to `chat/completions` or any other provider.
- **A11.** Each of these yields the on-device template, an unchanged verdict, zero ledger or Save writes and exactly one upstream call: 401, 403, 429, 503, a `{"detail":…}` body, `response.failed`, `response.incomplete`, a truncated stream, an oversize stream, a timeout, guard rejection, and disconnect mid-flight.
- **A12.** Canary strings for the code, verifier and all tokens never appear in stdout, stderr, any backend or proxy response, the DOM, the device-bridge payloads, or any file. The persisted file holds only the host ID, client ID and subject, with mode `0600`.
- **A13.** Disconnect and SIGTERM send one revoke and clear memory.
- **A14.** The per-session cap and the single-in-flight rule hold.
- **A15 (owner-only).** `smoke:chatgpt-live` is outside every `test:*` glob and the rehearsal script. It refuses without a TTY, under `CI`, or without a typed phrase. It runs: loopback check, sign-in, scope names, model slugs, at most three requests, revoke. It prints latency and the guard result, and no tokens.