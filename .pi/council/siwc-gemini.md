# Independent Security, Privacy, Contract & Design Review: Sign in with ChatGPT (Two Cents)

> **Scope & Method**: Strictly read-only review of the supplied requirements against verified public OpenAI Sign in with ChatGPT (SIWC) documentation, OIDC discovery metadata, and WSL2 loopback documentation. No repository files, peer reports, or secrets were read; no files were modified, no commands executed, and no account actions performed.

---

## 1. Verified Official Policy, Protocol & Environment Facts

### A. Local Distribution vs. Hosted Approval & Public-Source Eligibility
* **Commercial / remotely hosted apps** require waitlist approval and a partner-issued client ID ([Request a client ID](https://developers.openai.com/siwc/request-client-id), [On your website](https://developers.openai.com/siwc/website), [Overview](https://developers.openai.com/siwc/token-sharing-open-source)).
* **Open-source & locally run apps** use dynamic public-client registration (`client_id=dynamic_agent_client`) with PKCE (`S256`), requiring **no client secret and no partner API key** ([Quickstart](https://developers.openai.com/siwc/quickstart), [Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)).
* **Eligibility wording nuance**:
  * The [SIWC Cookbook](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt) explicitly states: *"At launch, ChatGPT plan usage is available to open-source projects, personal projects that run locally, and selected private apps."*
  * The [Overview](https://developers.openai.com/siwc/token-sharing-open-source) states it covers *"open-source and locally hosted apps"*, while [Quickstart](https://developers.openai.com/siwc/quickstart) emphasizes *"open-source developers"* and eligible **ChatGPT Plus and Pro** users.
  * The [Sign in with ChatGPT Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) (effective Nov 4, 2026; summarized via search because direct headless fetch returned Cloudflare HTTP 403) prohibit pooling, transferring, reselling, gifting, or sharing plan usage or tokens, and require requests to originate from a user-controlled runtime with any persistent tokens stored locally under the user's control.
* **Implication for Two Cents**: A single-user, locally run, open-source-in-intent hackathon prototype fits the documented local/OSS path **provided** it is never remotely hosted, never pools/shares one account across judges/users, and the owner reviews the full [SIWC Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) directly before live testing (especially if the repository is temporarily private before submission).

### B. Verified OAuth / OIDC & Responses API Technical Contract
* **OIDC Discovery** ([`https://auth.openai.com/.well-known/openid-configuration`](https://auth.openai.com/.well-known/openid-configuration)):
  * `issuer`: `https://auth.openai.com`
  * `authorization_endpoint`: `https://auth.openai.com/api/accounts/authorize`
  * `token_endpoint`: `https://auth.openai.com/api/accounts/oauth/token`
  * `revocation_endpoint`: `https://auth.openai.com/api/accounts/oauth/revoke`
  * `jwks_uri`: `https://auth.openai.com/.well-known/jwks.json` (`RS256`, `code_challenge_methods_supported: ["S256"]`, `token_endpoint_auth_methods_supported` includes `"none"`).
* **Registration & Callback** ([Sign-in guide](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)):
  * First-time registration sends `client_id=dynamic_agent_client`, `agent_name_hint` (consistent app name, e.g., `Two Cents`, omitted on reauthorization), `ext_agent_host_id` (`urn:uuid:<v4>` or RFC 9278 JWK thumbprint — opaque, non-PII, non-credential), `response_type=code`, `resource=https://api.openai.com/v1`, `state`, `nonce`, `code_challenge`, `code_challenge_method=S256`.
  * `redirect_uri` **must** use IPv4 loopback `http://127.0.0.1:<port><path>` (e.g., `http://127.0.0.1:<port>/auth/callback`). **Do not substitute `localhost`.** On later sign-ins only the port may vary; scheme, `127.0.0.1`, and path must remain identical.
  * Scopes documented: `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`.
  * First-time callback returns `code`, `state`, and an issued `client_id` (e.g., `oaiapp_...`), which must be used for code exchange and subsequent sign-ins/refreshes/revocations (never store or exchange with `dynamic_agent_client`).
  * Must validate ID token signature via JWKS (`RS256`), `iss`, `aud` (issued `client_id`), `exp`/`iat`, `nonce`, and non-empty `sub` ([Website OIDC guide](https://developers.openai.com/siwc/website)).
  * Must verify the **token response's** granted `scope` includes `chatgpt.tokens.use.direct` before enabling inference ([Errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery)).
* **Token Lifetimes & Revocation** ([Token reference](https://developers.openai.com/siwc/token-sharing-open-source/token-reference), [Accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions)):
  * Access token: 1 hour (`expires_in: 3600`). Refresh token (when `offline_access` granted): 30 days, rotating on each refresh (must serialize refreshes to prevent race conditions).
  * Sign-out revokes via `POST https://auth.openai.com/api/accounts/oauth/revoke` (`token=<refresh_token>&token_type_hint=refresh_token&client_id=<issued_client_id>`; HTTP 200 empty body = success).
* **Responses API Strict Constraints** ([Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference), [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)):
  * **Model discovery**: `GET https://api.openai.com/v1/models` with `Authorization: Bearer <access_token>`, filtering `.models[]` where `visibility === "list"` and using `slug` (display `display_name`).
  * **Endpoint**: `POST https://api.openai.com/v1/responses` ONLY (never `backend-api`, never private Codex endpoints).
  * **Mandatory fields**: `store: false`, `stream: true`, `input` array. Use `instructions` or `role: "developer"` — explicit `{ type: "message", role: "system" }` items are **rejected**.
  * **Unsupported fields (cause HTTP 400 `subscription_sharing_unsupported_capability`)**: **must omit** `max_output_tokens`, `temperature`, `top_p`, `top_logprobs`, `metadata`, `user`, `safety_identifier`, `truncation`, `prompt`, `prompt_cache_retention`, `background`, `conversation`, `previous_response_id`, `max_tool_calls`, `moderation`, `multi_agent`.
  * **Completion semantics**: `maxRetries: 0`. Consume SSE stream through `response.completed`; treat `response.failed` (including mid-stream `subscription_sharing_usage_limit_exceeded` / `subscription_sharing_usage_unavailable`), `response.incomplete`, or premature EOF as errors. Do not silently switch routes.
* **UI/UX Policy Requirements** ([UI/UX guidelines](https://developers.openai.com/siwc/ui-ux-guidelines)):
  * Use **Continue with ChatGPT** (or **Sign in with ChatGPT**) with approved branding (`data-oai-siwc-button`).
  * First-sign-in confirmation once: **"You're using your ChatGPT plan"** + **Got it** action + mention of ChatGPT settings.
  * Active indicator near the explanation panel/settings: **Using ChatGPT plan** + **Manage usage** link to `https://chatgpt.com/settings/usage`.
  * On usage limit (`429` / `subscription_sharing_usage_limit_exceeded`): compact limit state with primary action **Manage usage** → `https://chatgpt.com/settings/usage`.

### C. WSL2 & System-Browser Loopback (`127.0.0.1`) Reality
* OpenAI strictly forbids `localhost` in `redirect_uri`, requiring IPv4 `127.0.0.1`.
* In WSL2, binding to IPv6 (`::`) breaks Windows-to-WSL2 forwarding ([WSL Networking](https://learn.microsoft.com/en-us/windows/wsl/networking), [WSL localhost docs](https://github.com/microsoft/WSL/blob/master/doc/docs/technical-documentation/localhost.md), [OpenCode #30013](https://github.com/anomalyco/opencode/issues/30013)). Even on IPv4 `127.0.0.1`, NAT-mode relay and ephemeral ports have documented failure modes from a Windows host browser to a WSL2 listener ([OpenCode #9081](https://github.com/anomalyco/opencode/issues/9081), [Claude Code #35740](https://github.com/anthropics/claude-code/issues/35740)).
* **Design takeaway**: Bind the callback listener explicitly to IPv4 `127.0.0.1` on a configurable fixed loopback port (defaulting to a known non-privileged port, e.g., `1455`, with explicit override), launch authorization from a user click in the already-open system browser (avoiding fragile `xdg-open` / `wslview` subprocesses), and verify reachability of `http://127.0.0.1:<port>/auth/ping` from the user's browser before attempting live OAuth. If WSL2 NAT blocks `127.0.0.1`, require either WSL2 `networkingMode=mirrored` (Windows 11 22H2+) or running the local BFF directly on the same OS as the browser.

---

## 2. Recommended Simplest Viable Design

Keep the **default build completely keyless/offline** and **mock mode completely untouched**. Add an explicit opt-in third backend mode (e.g., `chatgpt` / `siwc`, disabled by default) on the **existing guarded loopback BFF**.

### Architecture & Trust Boundaries

```text
[Even G2 / Simulator UI & Phone Companion]
  - Deterministic euro-cent math, verdict, explicit Save/cash writes
  - Immediate local on-device explanation (always rendered first)
  - NEVER holds tokens, client_id, sub, email, or OAuth state
  - Receives only safe status DTO + optional guarded English panel text
        │
        │ Loopback HTTP (guarded Origin + Host + CSRF header)
        ▼
[Opt-in Guarded Loopback BFF on 127.0.0.1]
  ├── siwcAuth (in-memory token vault)
  │     • Ephemeral PKCE/state/nonce tx store (single-use, 10m TTL)
  │     • GET http://127.0.0.1:<port>/auth/callback (strict IPv4 bind)
  │     • Token exchange + JWKS RS256 ID-token verification + scope gate
  │     • Serialized refresh (if refresh_token held) + revoke on sign-out/exit
  │     • Optional non-secret client-id/host-id file outside repo (see below)
  └── siwcExplain (strict contract + guard)
        • Strict allowlist serializer (ONLY existing verified facts)
        • GET /v1/models (cached per session, visibility==="list")
        • POST /v1/responses (store:false, stream:true, maxRetries:0,
          instructions/developer only, zero unsupported params, no tools)
        • AbortController wall-clock timeout + streaming char/byte budget
        • Terminal event check (response.completed only)
        • Existing deterministic output guard → else immediate local fallback
```

### Minimal Contract Specification

1. **BFF Control & Status Endpoints (mounted ONLY when SIWC mode is explicitly enabled)**:
   * `GET /api/siwc/status` → returns **non-secret DTO only**:
     ```ts
     type SiwcStatusDto = {
       enabled: boolean;
       state: "disconnected" | "pending" | "connected" | "disabled_no_scope" | "limit_reached" | "reauth_required";
       planUsageEnabled: boolean;
       firstConnectNoticePending: boolean;
       modelSlug?: string;
       modelDisplayName?: string;
       manageUsageUrl: "https://chatgpt.com/settings/usage";
       lastErrorCode?: string; // safe coarse enum/code only, never raw upstream PII/tokens
     };
     ```
     *Note*: Omit raw `email`, `sub`, `client_id`, `id_token`, `access_token`, and `refresh_token` from the UI/device DTO entirely.
   * `POST /api/siwc/start` → creates a single-use pending OAuth transaction (`state`, `nonce`, `code_verifier`, `redirect_uri`, `expiresAt`), returns `{ authorizeUrl }` so the user's browser opens `https://auth.openai.com/api/accounts/authorize?...` directly on explicit user click (**Continue with ChatGPT**).
   * `GET /auth/callback` (on `127.0.0.1:<port>`) → validates `state` first (including on `error=access_denied`), verifies issued `client_id` (rejecting `dynamic_agent_client` or unexpected swaps), exchanges code with PKCE `code_verifier` + identical `redirect_uri` + `resource=https://api.openai.com/v1`, validates ID token against `https://auth.openai.com/.well-known/jwks.json` (`RS256`, `iss`, `aud`, `exp`/`iat`, `nonce`, `sub`), checks granted `scope` for `chatgpt.tokens.use.direct`, stores tokens **in memory only**, and responds with a static `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `Content-Security-Policy: default-src 'none'` confirmation page (never echoing `code`/`state` into HTML/JS).
   * `POST /api/siwc/disconnect` → stops in-flight requests, calls `POST https://auth.openai.com/api/accounts/oauth/revoke` with `refresh_token` (if present) and `client_id`, clears all in-memory tokens and model cache, resets status to `disconnected`. Hook the same cleanup into BFF `SIGINT`/`SIGTERM`.

2. **Credential Storage Split (Session-Only Tokens + Non-Secret Host/Client ID)**:
   * **Tokens (`access_token`, `id_token`, `refresh_token`)**: **Strictly in-memory only** on the BFF. Zero durable plaintext, zero browser `localStorage`/`sessionStorage`/cookies, zero logs, zero device-bridge exposure.
   * **Non-secret identifiers (`ext_agent_host_id` + issued `client_id`)**: OpenAI docs classify `ext_agent_host_id` (`urn:uuid:<v4>`) as non-credential metadata and expect reuse of `ext_agent_host_id` + issued `client_id` across sign-ins so the user's ChatGPT Settings are not cluttered with duplicate dynamic client registrations on every BFF restart.
     * **Recommended**: Persist **only** `{ ext_agent_host_id, issued_client_id }` (zero tokens, zero email/name/`sub`) in an out-of-repo user config path (e.g., `$XDG_CONFIG_HOME/two-cents/siwc-client.json`, mode `0600`), with an opt-in `--ephemeral-client` mode for clean-room tests. Even if you prefer zero disk files for the hackathon demo, document that restarting the BFF registers a new `oaiapp_*` entry in ChatGPT Settings.

3. **Explanation Contract & Invariants**:
   * **Non-blocking UX**: Local deterministic code computes exact euro-cent verdict, updates state, and renders the deterministic on-device explanation **immediately**.
   * **Strict Facts-Only Serialization**: The BFF validates the incoming explanation request against the existing allowlisted verified-facts schema with **additional properties rejected**. Never accept or forward raw purchase text/merchant transcripts, account identity, bank records, or extra budget fields.
   * **Responses API Request Shape**:
     ```json
     {
       "model": "<selected_slug_from_v1_models>",
       "instructions": "Explain the already-decided purchase check in 1-2 short, plain English sentences (max 180 chars) using ONLY the provided verified facts. Do not invent numbers, give financial advice, or change the verdict.",
       "input": [
         { "role": "user", "content": "<canonical JSON of allowlisted verified facts only>" }
       ],
       "store": false,
       "stream": true
     }
     ```
     *Note*: Omit every unsupported field (`max_output_tokens`, `temperature`, `top_p`, `metadata`, `user`, `tools`, etc.).
   * **Bounded Streaming & Guard**:
     * Enforce a hard wall-clock timeout (e.g., `5–8s`) via `AbortController` and a hard assembled-text cap (e.g., `512` chars / `64 KB` SSE buffer) since `max_output_tokens` is unsupported.
     * Require terminal `response.completed` event; reject `response.failed`, `response.incomplete`, or early EOF.
     * Pass assembled English text through the **existing deterministic output guard** (verifying numeric/euro-cent fidelity, panel length, English-only/formatting constraints, no verdict contradiction).
     * On **any** failure (unauthenticated, declined consent, missing scope, `401`/`403`/`429`/`503`, `subscription_sharing_*` error, timeout, overflow, guard failure, disconnect), return a typed fallback signal so the UI **keeps the immediate local explanation** untouched and never silently switches to mock mode or an API key.
     * On `429` / `subscription_sharing_usage_limit_exceeded`, flip BFF state to `limit_reached` (pausing further automatic ChatGPT calls until explicit user retry/re-enable) and display the **Manage usage** link (`https://chatgpt.com/settings/usage`).

4. **Loopback BFF Hardening**:
   * Bind strictly to `127.0.0.1` (IPv4 only).
   * On all `/api/siwc/*` and `/api/explain` routes, validate:
     * `Host` matches `127.0.0.1:<port>` (prevents DNS rebinding).
     * `Origin` matches the exact local Two Cents UI origin (or same-origin via Vite proxy) + require a non-simple custom header (e.g., `X-Two-Cents-Client: 1`) on all `POST` endpoints (blocks cross-site CSRF from other browser tabs).
   * Redact `Authorization`, `code`, `code_verifier`, `id_token`, `id_token_hint`, `access_token`, and `refresh_token` in all logs and error wrappers.

---

## 3. Key Risks, Blockers & Mitigations

| Severity | Risk / Blocker | Mitigation |
|---|---|---|
| **Blocker** | **Policy / Terms ambiguity on non-public hackathon repo**: Full text of [SIWC Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) could not be fetched verbatim (Cloudflare 403); cookbook allows "open-source projects, personal projects that run locally". | Owner must read the full SIWC Terms directly before live smoke; ensure strict single-user local execution (no hosted URL, no account sharing/pooling). |
| **Blocker** | **WSL2 `127.0.0.1` callback unreachability**: OpenAI forbids `localhost`; Windows browser → WSL2 IPv4 `127.0.0.1` can fail in NAT mode or IPv6 bind. | Bind explicitly to IPv4 `127.0.0.1` on a fixed configurable port; add a pre-auth loopback reachability check; run BFF on the same OS as the browser or enable WSL2 `networkingMode=mirrored`. |
| **Blocker** | **HTTP 400 from unsupported Responses fields**: Sending `max_output_tokens`, `temperature`, `top_p`, `role: "system"`, `store: true`, or `stream: false` fails with `subscription_sharing_unsupported_capability`. | Enforce a strict outbound request builder/test asserting exact allowed keys (`model`, `instructions`, `input`, `store: false`, `stream: true`) and zero unsupported fields; replace `max_output_tokens` with SSE byte/char cap + `AbortController` timeout. |
| **High** | **Loopback CSRF / DNS rebinding**: Any malicious webpage open in the user's browser could trigger `POST /api/siwc/start`, `/disconnect`, or spend the user's ChatGPT plan via `/api/explain`. | Enforce strict `Host` header check, exact `Origin` allowlist, and a custom request header (or per-boot CSRF token) on all mutating BFF routes. |
| **High** | **Account / region ineligibility or Plus 5h limit during live judging**: `403 subscription_sharing_user_not_eligible` or `429 subscription_sharing_usage_limit_exceeded` halts live inference. | Treat AI explanation as strictly optional; immediate verdict + local explanation always work; pause calls on `429` with `Manage usage` link; never auto-retry (`maxRetries: 0`). |
| **High** | **Token / PII leakage to UI, device bridge, logs, or disk**: Accidental inclusion of tokens, `code`, `id_token_hint`, `email`, or `sub` in UI state, bridge payloads, or error logs. | Keep tokens strictly in BFF memory; expose only `SiwcStatusDto`; centralize log redaction; revoke refresh token on sign-out and `SIGINT`/`SIGTERM`. |
| **Medium** | **`offline_access` scope vs. session-only preference**: Docs list `offline_access` in plan-usage scopes; omitting it might be rejected by OpenAI's auth server. | Test omitting `offline_access` during owner live smoke. If required by OpenAI, keep `refresh_token` strictly in memory, serialize refresh calls, and always revoke on disconnect/exit. |
| **Medium** | **Dynamic `client_id` clutter in ChatGPT Settings**: Ephemeral `client_id` creates a new `oaiapp_*` registration on every BFF restart. | Persist only non-secret `{ ext_agent_host_id, issued_client_id }` outside the repo (`0600`), keeping all tokens strictly in memory. |
| **Medium** | **Hallucinated / contradictory explanation text**: Model ignores instructions and outputs wrong euro-cent numbers or contradicts verdict. | Enforce existing deterministic output guard on the completed stream text before sending to UI; any guard failure immediately falls back to deterministic local explanation. |

---

## 4. Alternatives Considered

1. **Recommended — Minimal Direct SIWC Module on Existing Loopback BFF (`fetch` + `jose`)**:
   * Smallest footprint (~250–350 LOC), zero unwanted disk persistence, total control over allowlisted payload, SSE budgeting, loopback guards, and offline test doubles.
2. **OpenAI `@siwc/local` Devkit (`openai/sign-in-with-chatgpt-devkit`) on the BFF**:
   * *Pros*: Official helper for host ID, OAuth callback, and token refresh.
   * *Cons*: Defaults to disk persistence (`~/.config/...`), adds preview dependency surface, and still requires custom wiring for strict in-memory token storage, loopback CSRF guards, and Responses SSE/output-guard integration. Viable only if it exposes a clean in-memory storage adapter and passes dependency audit.
3. **Disk-Persisted Token File (`0600` under `~/.config/two-cents/`)**:
   * *Pros*: Survives BFF restarts without re-login, matches OpenAI's desktop/CLI guide.
   * *Cons*: Conflicts with the requirement to avoid durable plaintext credentials for this prototype.
4. **Rejected — Browser-Only PKCE SPA / Webview OAuth**:
   * Violates OpenAI's explicit security guidance (*"Keep tokens out of browser storage"*), exposes bearer tokens to frontend/webview/extensions, and breaks the zero-credential UI/device-bridge boundary.
5. **Rejected — Codex App-Server Bridge (`codex-app-server`)**:
   * Adds unnecessary subprocess/stdio/session complexity for a single-turn, tool-free, verified-facts panel explanation.

---

## 5. Open Assumptions Requiring Verification

1. **Full SIWC Legal Terms**: Owner must read [https://openai.com/policies/sign-in-with-chatgpt-terms/](https://openai.com/policies/sign-in-with-chatgpt-terms/) directly to verify whether a temporarily private hackathon repo qualifies under "personal projects that run locally" or requires a public OSS repository/license before live use.
2. **Optionality of `offline_access` / `profile` / `email` scopes**: OpenAI docs present `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct` together; whether `auth.openai.com` accepts a narrower scope set (e.g., `openid resource.invoke chatgpt.tokens.use.direct` without `offline_access` or `email`/`profile`) is undocumented and must be checked in the owner-only live smoke.
3. **Structured Output (`text.format`) support**: [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) does not explicitly confirm or deny `text.format`; default to plain English text + existing deterministic output guard rather than depending on JSON-schema response formatting.
4. **Existing Repository Contracts**: Exact field names of the verified-facts schema, existing loopback BFF routes/guards, and deterministic output guard rules were not inspected (read-only requirement review) and must be matched exactly during implementation.
5. **Owner Runtime Topology**: Whether the hackathon demo runs browser + BFF on native Linux/macOS/Windows or across Windows browser + WSL2 BFF determines whether WSL2 mirrored-networking verification is required.

---

## 6. Testable Assertions

### Offline Deterministic Suite (runs in CI, zero network / zero live OpenAI calls)
1. **Auth Start & Callback Validation**:
   * First-time start uses `client_id=dynamic_agent_client`, non-empty `ext_agent_host_id` (`urn:uuid:...`), `agent_name_hint`, `redirect_uri=http://127.0.0.1:<port>/auth/callback` (never `localhost`), `resource=https://api.openai.com/v1`, `code_challenge_method=S256`, and unique 256-bit `state` and `nonce`.
   * Reauthorization omits `agent_name_hint` and uses the previously issued `oaiapp_*` client ID.
   * Callback rejects missing/mismatched/replayed/expired `state`, `error=access_denied` (without calling token endpoint), missing issued `client_id` or `client_id=dynamic_agent_client` on new registration, and mismatched `client_id` on returning sign-in.
   * Callback response sets `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `Content-Security-Policy: default-src 'none'`, and never reflects `code` or `state` in the HTML body.
2. **ID Token & Scope Enforcement (local mock JWKS/OIDC server)**:
   * Rejects invalid RS256 signature, wrong `iss`, wrong `aud`, expired `exp`, mismatched `nonce`, or missing `sub`.
   * Valid ID token **without** `chatgpt.tokens.use.direct` in the token response's `scope` sets `planUsageEnabled: false`, state `disabled_no_scope`, and blocks any call to `/v1/responses`.
3. **Session Lifecycle, Revocation & Credential Hygiene**:
   * `GET /api/siwc/status`, UI props, device-bridge payloads, and log outputs contain zero occurrences of `access_token`, `refresh_token`, `id_token`, `code`, `code_verifier`, `sub`, or `email`.
   * No token files are written anywhere on disk during connect, refresh, inference, or disconnect.
   * Concurrent refresh triggers serialize to a single `grant_type=refresh_token` POST with `resource=https://api.openai.com/v1` and no `scope`, updating rotating tokens atomically.
   * `POST /api/siwc/disconnect` posts `token=<refresh_token>&token_type_hint=refresh_token&client_id=<issued_client_id>` to `revocation_endpoint` (handling HTTP 200 and network failure gracefully) and wipes all in-memory tokens.
   * Loopback guard rejects requests with non-loopback `Host`, disallowed `Origin`, or missing custom header on mutating `POST` routes.
4. **Data Bounds & Outbound Responses Contract**:
   * Passing extra keys (raw transcript, merchant name, email, account ID, extra budget fields) to the explanation endpoint fails strict schema validation (HTTP 400) before any upstream call.
   * Outbound `POST /v1/responses` body strictly contains `model` (from `/v1/models` `visibility==="list"`), `instructions` (or `developer` role — never `role: "system"`), `input` (serialized solely from allowlisted verified facts), `store: false`, `stream: true`, and **zero** unsupported keys (`max_output_tokens`, `temperature`, `top_p`, `metadata`, `user`, `tools`, etc.).
5. **Streaming, Error Recovery & Deterministic Fallback**:
   * Valid SSE stream ending in `response.completed` passes through the deterministic output guard and updates only the panel explanation text (verdict, euro-cent totals, and Save/cash state remain byte-for-byte unchanged).
   * Mid-stream `response.failed` (`subscription_sharing_usage_limit_exceeded` / `subscription_sharing_usage_unavailable`), `response.incomplete`, truncated EOF, HTTP `401`/`403`/`429`/`503`, wall-clock timeout, SSE byte-cap overflow, and output-guard rejection all leave the deterministic verdict and local explanation intact, perform zero retries, and never fall back to mock mode or `OPENAI_API_KEY`.
   * `429` / `subscription_sharing_usage_limit_exceeded` transitions state to `limit_reached` and suppresses further automatic upstream calls until explicitly resumed.
6. **Keyless Default & Mock Mode Regression**:
   * Default build starts and completes full purchase-check + Save/cash flows offline with zero BFF calls, zero OpenAI endpoints loaded, and SIWC routes unmounted.
   * Existing mock mode preserves identical request/response behavior and fallback semantics.

### Separate Owner-Only Live Smoke (manual interactive run; never in CI or agent-executed)
1. **Preflight**: Confirm owner reviewed [SIWC Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/), has an eligible Plus/Pro account, and verifies `http://127.0.0.1:<port>/auth/ping` from the system browser (confirming WSL2 loopback if applicable).
2. **Interactive Consent**: Click **Continue with ChatGPT**, complete manual browser consent, confirm first-time **"You're using your ChatGPT plan"** notice, **Using ChatGPT plan** indicator, and **Manage usage** link.
3. **Live Request & Guard Check**: Run one synthetic purchase check; verify `GET /v1/models` returns at least one `visibility === "list"` slug, `POST /v1/responses` completes with `response.completed`, output guard passes, and verdict/Save values remain untouched.
4. **Scope / Disconnect Check**: Click **Disconnect**, confirm revocation HTTP 200 (or manual disconnect via `https://chatgpt.com/settings/usage`), confirm subsequent purchase check immediately renders deterministic local explanation with zero upstream calls, and verify zero token artifacts exist on disk or in logs.