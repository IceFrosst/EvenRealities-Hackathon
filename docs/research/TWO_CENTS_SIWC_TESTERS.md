# Can testers use their own ChatGPT subscription? (Neon research, 2026-11-26, run d2cdb196, proxy-verified gemini-4-neon-high)

## Findings

### Verdict
**No — hackathon judges and beta testers cannot sign in with their own ChatGPT subscriptions inside Two Cents' hosted Cloudflare Worker + Even app WebView setup (nor can this be unlocked before Nov 29, 2026).**

- **Direct evidence:** OpenAI's self-serve Sign in with ChatGPT (SIWC) token-sharing flow (`dynamic_agent_client`) only permits a local IPv4 loopback callback (`http://127.0.0.1:<port>/auth/callback`) and local, user-controlled token storage. Hosted `https://` web apps require enrollment in OpenAI's closed commercial-partner trial via waitlist with no public approval SLA. There is no device-code or mobile custom-scheme SIWC flow.
- **Partial local-only exception:** A tester who clones and runs Two Cents' local open-source SIWC build (`127.0.0.1`) on their own laptop can use their own eligible ChatGPT plan, as scoped in [TWO_CENTS_SIWC_SPEC.md](file:///home/icefrost/Projects/EvenRealities-Hackathon/docs/research/TWO_CENTS_SIWC_SPEC.md#L1-L15). However, this **does not work** inside the Even phone WebView or paired with G2 glasses via our hosted Worker.
- **Best tester alternative by Nov 29:** Keep the existing rate-limited, daily-capped Worker demo key as the zero-friction default ([`handleInterpret`](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/index.ts#L183-L200), [`handleExplain`](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/index.ts#L202-L227)), and add **Rank 1: User-pasted OpenAI API key (BYOK)** (~1–3 hours; ChatGPT Pro/Business testers can claim free monthly OpenAI API credits for this), or **Rank 2: OpenRouter OAuth PKCE** (~3–6 hours) if you want one-click browser sign-in with an `https://` callback.

---

### 1. OpenAI SIWC Investigation

#### A. Variants, redirects, and partner approval
- **Hosted / Commercial Partner flow (`oaiapp_` client ID, `https://` redirect):**
  - Exists only as a **limited trial with selected commercial partners** (currently 12 plan-usage partners such as Notion, Vercel, Warp, Devin, and Kilo Code, plus 5 sign-in-only partners).
  - Requires applying via OpenAI's commercial interest waitlist (`https://openai.com/form/sign-in-with-chatgpt-interest/`) for a pre-registered `oaiapp_` client ID and separate plan-usage approval.
  - Note that `developers.openai.com/siwc/website` documents identity-only scopes (`openid profile email`); hosted plan usage is separately gated through the partner application.
  - **Turnaround time:** OpenAI publishes no approval timeline or SLA (`[UNVERIFIED]` exact turnaround; inference: obtaining partner review and client issuance in <3 days before Nov 29 is not realistic for a hackathon app).
- **Open-source self-serve flow (`dynamic_agent_client`):**
  - Strictly limited to `http://127.0.0.1:<port>/auth/callback` (exact IPv4 loopback; no `https://`, no `localhost`, no custom mobile URI scheme).
- **No Device-Code or Mobile Custom-Scheme flow:**
  - Verified directly from OpenAI's OIDC discovery document (`https://auth.openai.com/.well-known/openid-configuration`): `grant_types_supported` is strictly `["authorization_code", "refresh_token"]` (no `device_code` grant), `response_types_supported` is `["code"]`, and `response_modes_supported` is `["query"]`.
  - Even for headless/remote VMs (`self-hosted-vms.md`), OpenAI instructs running OAuth in a browser on a local computer and copying the credentials file over SSH rather than using a device flow.

#### B. Plan eligibility and regions (including EU / Lithuania)
- **Identity sign-in (`openid profile email`):** Available to all authenticated ChatGPT users, subject to organization admin settings for managed workspaces.
- **Commercial partner plan usage:** Verified directly on `learn.chatgpt.com/docs/sign-in-with-chatgpt` and `help.openai.com/en/articles/20001542` — eligible plans are **Go, Plus, Pro, and Business** (Business requires workspace Admin Console `Tenant settings > External access > Use ChatGPT plan = Allowed` and respects workspace limits). **Free, Enterprise, and Edu** are not eligible for commercial partner plan usage.
- **Open-source token sharing (`dynamic_agent_client`):** `developers.openai.com/siwc/quickstart` and `profiles-and-sessions.md` explicitly cite **eligible Plus and Pro** users (Plus shares a 5-hour usage window across apps; Pro does not), whereas `help.openai.com/en/articles/20001542` states *"Supported open-source tools remain available to all ChatGPT users."* Exact live admission for Free/Go/Business/Edu/Enterprise on `dynamic_agent_client` is `[UNVERIFIED]`.
- **Regions (EU / Lithuania):** **Lithuania** (and EU/EEA member states) is listed on OpenAI's official supported-countries page (`developers.openai.com/api/docs/supported-countries.md`). No EU or Lithuania exclusion is published on any SIWC page; however, `errors-and-recovery.md` notes direct admission can return `403` for *"the permitted serving region,"* so actual live direct-admission behavior from Lithuania remains `[UNVERIFIED]` until tested by a local owner (consistent with [TWO_CENTS_SIWC_SPEC.md](file:///home/icefrost/Projects/EvenRealities-Hackathon/docs/research/TWO_CENTS_SIWC_SPEC.md#L10)).

#### C. Local open-source client on a tester's computer & Terms of distribution
- **Works on a tester's laptop/desktop:** Yes, a tester running Two Cents' local SIWC mode on `127.0.0.1` can sign in with their own eligible ChatGPT account.
- **Does it satisfy "testers try it with their own subscription" for Two Cents?** **No for real phone/G2 judging:** judges run the phone companion inside the Even app WebView over BLE to G2 glasses, not a local Node server + desktop simulator.
- **Terms for distributing an open-source client** (`openai.com/policies/sign-in-with-chatgpt-terms/`, effective Nov 4, 2026; `openai.com/policies/service-terms/` Sec 15):
  - Distributing an open-source local client **is permitted** if you:
    1. Identify your app accurately (`agent_name_hint`) without impersonation (Sec 1–2);
    2. Obtain tokens only via SIWC and keep any persistent token storage **local and under the user's control**, never in a remote or managed backend (Sec 1);
    3. Originate inference requests only from the user's local runtime or a remote runtime solely controlled by that user — **not** our shared Cloudflare Worker (Sec 3.1);
    4. Never pool/share one user's subscription across other users (Sec 3.1);
    5. **Do not charge** users to use their ChatGPT plan via SIWC (Sec 3.1);
    6. Present a legally adequate privacy notice before processing OIDC personal data (name, email, `sub`) and provide consent/revocation controls (Sec 2.3–2.4).
  - **DevKit license caveat:** OpenAI's `@siwc/local` / `@siwc/react` DevKit (`github.com/openai/sign-in-with-chatgpt-devkit/blob/main/LICENSE`) is under the **Sign-in with ChatGPT DevKit Noncommercial License v1.0** (noncommercial experimentation/learning only — OK for a noncommercial hackathon demo, not for commercial productization). Implementing the documented OAuth endpoints directly (as [pocketcap/scripts/siwc](file:///home/icefrost/Projects/EvenRealities-Hackathon/pocketcap/scripts/siwc/README.md) does) avoids the DevKit code license.

#### D. Phone WebView loopback
- **Does not work.** Inside the Even app (Android Chromium WebView / iOS WKWebView), Two Cents is a remote HTTPS web app (`https://two-cents-backend.two-cents-backend.workers.dev`). WebView JavaScript cannot bind a local TCP listener on `127.0.0.1:<port>`, and Even's WebView is not a native app we control. Routing tokens or inference through our shared Cloudflare Worker also violates SIWC Terms Sec 1 & 3.1 and fails the strict `http://127.0.0.1:<port>/auth/callback` redirect check.

---

### 2. Alternatives for Testers to Bring Their Own Model Access (Ranked by Effort & Fit for Nov 29)

*(Context: Two Cents' Worker already ships a rate-limited, daily-capped developer `OPENAI_API_KEY` path in [backend/src/index.ts](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/index.ts#L19-L27), so judges already have zero-setup AI until the daily cap is hit. The options below are ranked for letting testers plug in their **own** model access.)*

| Rank | Option | Feasible by Nov 29? | Effort | Fit for Even WebView + Worker | Key Tradeoffs |
|---|---|---|---|---|---|
| **1** | **User-pasted OpenAI API Key (BYOK)** | **Yes** | **~1–3 hrs** | **Best.** Fits [`callOpenAI`](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/index.ts#L145-L181) and `https://api.openai.com/v1/responses` (`gpt-6-luna`) with zero OAuth redirect risk in Even WebView. Worker already permits `authorization` in CORS ([index.ts](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/index.ts#L346)), and client already has AES-GCM-256 encrypted storage ([secureStore.ts](file:///home/icefrost/Projects/EvenRealities-Hackathon/pocketcap/src/app/secureStore.ts#L1-L26)). | Plus/Go/Free testers without an API account must add API billing (~2 min). **Bonus:** ChatGPT **Pro** and **Business** subscribers can claim **free monthly OpenAI API credits** without adding an API payment method (`chatgpt-api-credits.md`). |
| **2** | **OpenRouter OAuth PKCE** | **Yes** | **~3–6 hrs** | **Good one-click OAuth.** Self-serve (zero approval/client ID), supports `https://` `callback_url`, optional spend `limit` & `expiration`, **headless copy-paste code fallback** (10-min TTL) if Even WebView strands redirects, and a compatible `POST https://openrouter.ai/api/v1/responses` endpoint. Worker already implements PKCE + `https://` redirect for ether.fi ([index.ts](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/index.ts#L232-L291)). | Uses tester's **OpenRouter** account (not ChatGPT plan). OpenRouter docs advise storing exchanged keys encrypted server-side rather than `localStorage`. Exact OpenRouter slug/latency for `gpt-6-luna` within the 2000ms [`UPSTREAM_TIMEOUT_MS`](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/shared/openai.mjs#L8) is `[UNVERIFIED]`. |
| **3** | **ChatGPT Plugins / "Apps SDK" (MCP inside ChatGPT)** | **No** | **Blocked (review) / Wrong surface** | **Poor / incompatible.** Apps SDK is folded into ChatGPT Plugins (MCP server running inside ChatGPT). It **cannot** connect to Even Realities G2 glasses (no Even WebView / BLE SDK bridge). Public directory submission requires identity verification + unscheduled review (and blocks EU data-residency projects). Private custom MCP requires manual setup inside `chatgpt.com/plugins` and still cannot drive G2 glasses. | Cannot replace the Even WebView companion; useful only as an unrelated ChatGPT-only demo. |

---

### 3. Branding Rules: `"Continue with ChatGPT"` & `"Explain with ChatGPT"`

- **`Continue with ChatGPT` / `Sign in with ChatGPT`:**
  - **Allowed ONLY when actually invoking a real SIWC OAuth flow** (e.g., local OSS demo mode), following OpenAI's SIWC UI/UX guidelines (`ui-ux-guidelines.md`) and brand rules (`openai.com/brand/`) without implying OpenAI sponsorship or endorsement.
  - **Not allowed** for BYOK OpenAI API-key or OpenRouter flows (those are not ChatGPT plan sign-in).
- **`Explain with ChatGPT`:**
  - **Not an approved SIWC label and risky under OpenAI's brand guidelines.** `ui-ux-guidelines.md` specifies `Continue with ChatGPT` / `Sign in with ChatGPT` for sign-in, `Using ChatGPT plan` + a `Manage usage` link (`https://chatgpt.com/settings/usage`) while active, and `You're using your ChatGPT plan` for first sign-in. Both `openai.com/brand/` and DevKit `assets/README.md` prohibit using OpenAI/ChatGPT marks outside OpenAI's terms or in ways that imply endorsement/affiliation.
  - **Safe copy for hackathon demo:**
    - Local SIWC mode: keep `Continue with ChatGPT` on the real SIWC button, display `Using ChatGPT plan` + `Manage usage`, and rename `Explain with ChatGPT` (currently in [TWO_CENTS_SIWC_SPEC.md](file:///home/icefrost/Projects/EvenRealities-Hackathon/docs/research/TWO_CENTS_SIWC_SPEC.md#L9)) to **`Explain`** (with the prescribed `Using ChatGPT plan` badge) or **`Explain (ChatGPT plan)`**.
    - Hosted BYOK / OpenRouter mode: use neutral labels such as **`Explain with AI`**, **`Use your OpenAI API key`**, or **`Connect OpenRouter`**.

---

## Evidence Map

*(All web sources accessed **2026-11-26**.)*

### Official OpenAI SIWC, Policy, Branding & Platform Docs
- `https://developers.openai.com/siwc/` & `https://developers.openai.com/siwc/quickstart` — Commercial partner limited trial (`oaiapp_`) vs open-source loopback flow; cites eligible Plus/Pro users.
- `https://developers.openai.com/siwc/request-client-id` & `https://openai.com/form/sign-in-with-chatgpt-interest/` — Commercial waitlist application for `oaiapp_` client ID; no published approval SLA.
- `https://developers.openai.com/siwc/website` — Hosted website flow documents identity-only scopes (`openid profile email`) and `data-oai-siwc-button`.
- `https://developers.openai.com/siwc/token-sharing-open-source/sign-in.md` — `client_id=dynamic_agent_client`, `ext_agent_host_id`, strict `http://127.0.0.1:<port>/auth/callback` redirect, scopes `offline_access resource.invoke chatgpt.tokens.use.direct`.
- `https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions.md` — Plus 5-hour shared usage window vs Pro separate allowance; local session management.
- `https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms.md` — Confirms no device flow: headless/remote VMs require completing OAuth on a local machine with a browser and copying credentials.
- `https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery.md` — Direct-admission `403` can trigger for *"the permitted serving region."*
- `https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference.md`, `token-reference.md`, `codex-app-server.md`, `preview-limitations.md`, `chatgpt-plugin.md`, `account-security-notification.md` — Remaining SIWC pages reviewed; none add hosted self-serve, custom-scheme, or device-code flows.
- `https://auth.openai.com/.well-known/openid-configuration` — `grant_types_supported: ["authorization_code", "refresh_token"]`, `response_types_supported: ["code"]`, `response_modes_supported: ["query"]`.
- `https://learn.chatgpt.com/docs/sign-in-with-chatgpt` — Official partner list (12 plan-usage commercial partners, 5 sign-in-only partners, 4 OSS integrations); Go/Plus/Pro/Business plan usage eligibility and Business Admin Console controls.
- `https://help.openai.com/en/articles/20001542` — Confirms commercial plan usage requires Go, Plus, Pro, or Business (not Free, Enterprise, or Edu), while identity sign-in and supported OSS tools are broadly available; links commercial developers to the interest form.
- `https://developers.openai.com/api/docs/supported-countries.md` — Lists **Lithuania** (and EU/EEA) as a supported country.
- `https://openai.com/policies/sign-in-with-chatgpt-terms/` (effective Nov 4, 2026) & `https://openai.com/policies/service-terms/` (updated Nov 13, 2026, Sec 15) — Local user-controlled token storage (Sec 1), privacy notice/consent (Sec 2.3–2.4), user-controlled runtime, no pooling, no charge (Sec 3.1), brand rules (Sec 5).
- `https://developers.openai.com/siwc/ui-ux-guidelines.md`, `https://openai.com/brand/`, `https://raw.githubusercontent.com/openai/sign-in-with-chatgpt-devkit/main/LICENSE`, `https://raw.githubusercontent.com/openai/sign-in-with-chatgpt-devkit/main/assets/README.md` — Prescribed UI copy (`Continue with ChatGPT`, `Using ChatGPT plan`, `Manage usage`), trademark/non-endorsement rules, and DevKit Noncommercial License v1.0.
- `https://developers.openai.com/api/docs/guides/chatgpt-api-credits.md` — Free monthly OpenAI API credits for ChatGPT Pro (\$100–\$500/mo) and Business (\$20–\$100/seat) subscribers without an API payment method.
- `https://developers.openai.com/plugins.md`, `/plugins/quickstart.md`, `/plugins/deploy/app-review.md`, `/plugins/deploy/connect-chatgpt.md` — ChatGPT Plugins / MCP (Apps SDK successor), review verification/timeline caveats, EU data-residency submission restriction, and private custom MCP setup.

### Third-Party Official Docs
- `https://openrouter.ai/docs/guides/overview/auth/oauth.md` — Self-serve OAuth PKCE with `https://` `callback_url`, `limit`/`expiration`/`state`, headless copy-paste fallback, and `/api/v1/responses` support.

### Local Repository Evidence
- [docs/research/TWO_CENTS_SIWC_SPEC.md](file:///home/icefrost/Projects/EvenRealities-Hackathon/docs/research/TWO_CENTS_SIWC_SPEC.md#L1-L15) — Accepted local-only, single-user `127.0.0.1` SIWC design; currently uses `"Explain with ChatGPT"` at line 9 and flags EU/Lithuania live verification at line 10.
- [backend/src/index.ts](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/index.ts#L19-L27), [`callOpenAI`](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/index.ts#L145-L181), [`handleInterpret`](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/index.ts#L183-L200), [`handleExplain`](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/index.ts#L202-L227), [`handleEtherfi`](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/index.ts#L232-L291), CORS headers at [L339-L350](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/index.ts#L339-L350) — Existing Worker OpenAI proxy, per-IP rate limiter, Durable Object daily cap, `authorization` CORS allowlist, and existing `https://` OAuth PKCE pattern.
- [backend/src/shared/openai.mjs](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/shared/openai.mjs#L4-L8) — `OPENAI_URL = 'https://api.openai.com/v1/responses'`, `MODEL = 'gpt-6-luna'`, `UPSTREAM_TIMEOUT_MS = 2000`.
- [pocketcap/src/app/secureStore.ts](file:///home/icefrost/Projects/EvenRealities-Hackathon/pocketcap/src/app/secureStore.ts#L1-L26) — Existing AES-GCM-256 + non-extractable IndexedDB key client storage for phone companion state.

---

## Risks / Unknowns

- **`[UNVERIFIED]` Commercial SIWC waitlist turnaround:** OpenAI publishes no approval timeline; cannot be assumed to clear before Nov 29.
- **`[UNVERIFIED]` Live EU / Lithuania SIWC direct-admission behavior & non-Plus/Pro plans on `dynamic_agent_client`:** Lithuania is on OpenAI's supported-countries list, and Help Center says OSS tools are available to all ChatGPT users, but `errors-and-recovery.md` flags serving-region `403` errors and `developers.openai.com/siwc/quickstart` only names Plus/Pro. Must be verified once by a live owner sign-in before demoing the local SIWC mode.
- **`[UNVERIFIED]` Even app WebView external OAuth redirect behavior for OpenRouter:** If Rank 2 (OpenRouter PKCE) is chosen, test whether Android Chromium WebView / iOS WKWebView inside the Even app completes a redirect from `openrouter.ai/auth` back to the Worker origin; if not, fall back to OpenRouter's headless copy-paste code mode.
- **`[UNVERIFIED]` OpenRouter model parity & latency for `gpt-6-luna`:** Verify exact OpenRouter model slug and whether Responses API structured outputs meet the 2000ms [`UPSTREAM_TIMEOUT_MS`](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/shared/openai.mjs#L8) budget before choosing Rank 2.
- **Branding risk in current local spec:** `"Explain with ChatGPT"` in [TWO_CENTS_SIWC_SPEC.md](file:///home/icefrost/Projects/EvenRealities-Hackathon/docs/research/TWO_CENTS_SIWC_SPEC.md#L9) is not an approved SIWC label and should be softened before public demoing.

---

## Suggested Worker Start

If implementing **Rank 1 (Optional BYOK OpenAI API key alongside the existing capped demo key)** before Nov 29:

1. **Worker (`backend/src/index.ts`):**
   - Update [`callOpenAI`](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/index.ts#L145-L181), [`handleInterpret`](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/index.ts#L183-L200), and [`handleExplain`](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/index.ts#L202-L227) to accept an optional transient `Authorization: Bearer sk-...` header (already permitted in [CORS `access-control-allow-headers`](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/index.ts#L346)).
   - Validate key format strictly, forward it only to `OPENAI_URL` with zero logging/persistence, keep per-IP [`gate`](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/index.ts#L117-L127), and skip [`dailyCap`](file:///home/icefrost/Projects/EvenRealities-Hackathon/backend/src/index.ts#L129-L142) when a user key is supplied; return a clean `401` on upstream `401` so the UI tells the tester their key was rejected.
2. **Phone companion (`pocketcap/src/phone/view.ts`, `pocketcap/src/app/secureStore.ts`, and AI client callers):**
   - Add an optional "Use your own OpenAI API key" setting (stored in memory or encrypted via [secureStore.ts](file:///home/icefrost/Projects/EvenRealities-Hackathon/pocketcap/src/app/secureStore.ts#L1-L26), with a one-line hint that ChatGPT Pro/Business users can claim free monthly API credits at `platform.openai.com`) using neutral copy (`Explain with AI` — never `Continue with ChatGPT`).
3. **Local SIWC copy fix (if demoing local mode):**
   - Rename `"Explain with ChatGPT"` in [TWO_CENTS_SIWC_SPEC.md](file:///home/icefrost/Projects/EvenRealities-Hackathon/docs/research/TWO_CENTS_SIWC_SPEC.md#L9) and any matching UI copy to `"Explain"` + `"Using ChatGPT plan"` / `"Manage usage"`.