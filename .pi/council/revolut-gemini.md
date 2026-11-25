# Independent Council Review: Two Cents Real Read-Only Revolut (LT) Connectivity

> **Review Scope & Constraints:** Blind, strictly read-only security, privacy, provider-contract, and minimal-architecture review based solely on the supplied requirements and verified public documentation (as of **2026-11-26**, **~94 hours / 2 EU business days** before the **2026-11-29 19:59 UTC** hackathon deadline). No repository files, peer reports, secrets, commands, file writes, or account actions were touched.

---

## 1. Executive Verdict & Regulatory Reality Check

1. **Direct Revolut Open Banking API is a non-starter for an unlicensed app.** Revolut explicitly requires production callers to be regulated PSD2 TPPs (AISP/PISP in the EU or UK) with a valid **eIDAS certificate** (from an EU QTSP) or OBIE certificate ([Revolut Developer Docs: Who can access the API](https://developer.revolut.com/docs/guides/build-banking-apps/introduction-to-the-open-banking-api/who-can-access-the-api)).
2. **A regulated AISP aggregator (Enable Banking) is the cleanest path, *but* Unrestricted Production is a hard external launch blocker.**
   - Enable Banking Oy (FIN-FSA registered AISP, EBA register `FI_FIN_FSA!29884997`) supports Revolut in Lithuania (`LT`) with redirect + Revolut app-switch SCA ([Enable Banking LT Market Docs](https://enablebanking.com/docs/markets/lt/)).
   - However, **Unrestricted Mode (public/multi-user production)** requires: (a) a **signed commercial/partnership contract** (volume-based pricing with monthly minimum via sales), (b) completed **company KYB/KYC**, (c) **billing account association**, (d) live, continuously monitored **Privacy Policy URL**, **Terms of Service URL**, and reachable **Data Protection email**, and (e) **manual personnel review** ([Control Panel Overview](https://enablebanking.com/docs/api/control-panel/), [FAQ](https://enablebanking.com/docs/faq/)).
   - No aggregator publishes a guaranteed turnaround SLA that clears contract + KYB + manual review within **2 EU business days** (Thu Nov 26 – Fri Nov 27, 2026).
3. **Restricted Production ("Linked Accounts") cannot legally or functionally satisfy the hackathon requirement.**
   - Enable Banking's Terms of Service (*Restriction of Use*, updated Jan 9, 2026) restrict Linked Accounts production access strictly to personal use or internal evaluation of the Control Panel user's **own** accounts and explicitly prohibit *"accessing account information that does not belong to the Control Panel user who associated the Linked Accounts"* or making the API accessible to third parties—declaring violations a **material breach** ([Enable Banking Terms](https://enablebanking.com/terms/), [Linked Accounts Docs](https://enablebanking.com/docs/api/linked-accounts/)).
   - Therefore, whitelisting judges' accounts or running a pilot on Restricted Mode violates both the hackathon requirement and provider Terms.

---

## 2. Provider Contracts, Onboarding Requirements & Viable Alternatives

| Option | Revolut LT Personal EUR AIS | Required Steps for Public Multi-User Access | Verified Timeline / Reality | Verdict |
|---|---|---|---|---|
| **Enable Banking** *(Primary Recommendation)* | **Yes** — redirect + automatic Revolut app switch on mobile; PIN + app approval + SMS on desktop ([LT Docs](https://enablebanking.com/docs/markets/lt/)). | Legal entity KYB/KYC; signed contract (`info@enablebanking.com`); billing setup (monthly minimum + per-account volume); Control Panel production app with RSA key, app description, valid Privacy Policy URL, ToS URL, Data Protection email; manual review ([Control Panel](https://enablebanking.com/docs/api/control-panel/), [FAQ](https://enablebanking.com/docs/faq/)). | **No public SLA** for non-TPP Unrestricted activation (TPP IaaS onboarding is 3–5 weeks post-kickoff per [TPP Getting Started](https://enablebanking.com/docs/tpp/getting-started/)). Unlikely to complete KYB + contract + review in 2 business days unless an already-contracted entity exists. | **Best technical & simplest contract fit** for the product slice; clean REST/JWT, `DELETE /sessions/{id}`, and built-in end-user consent portal (`enablebanking.com/data-sharing-consents/`). |
| **Salt Edge** *(Partners Account Information API)* | **Yes** — lists Revolut LT via PSD2 AIS ([Salt Edge LT Coverage](https://www.saltedge.com/products/account_information/coverage/lt)). | Sales eligibility & bespoke contract; legal entity registration/KYB; 2FA; incident-reporting email; end-user terms; mandatory integration review with test account before Account Manager upgrades to Live ([Salt Edge Docs v5](https://docs.saltedge.com/general/v5/), [AIS v5](https://docs.saltedge.com/account_information/v5/), [Partners v1](https://docs.saltedge.com/partners/v1/)). | Docs explicitly recommend submitting for Live review **at least 7 days** before planned release ([General v5](https://docs.saltedge.com/general/v5/)). | Viable post-hackathon alternative; **cannot beat Nov 29**. |
| **Tink (Visa)** *(Standard under Tink AISP license)* | **Yes** — Revolut (LT) listed on Baltic status page ([Tink Baltics Status](https://tinkbaltics.statuspage.io/)). | Custom Sales contract ([Tink Pricing](https://www.tink.com/pricing/)); business due diligence + sanctions/PEP screening ([Tink Legal FAQ](https://tink.com/legal/faq)); individual production app verification ([Tink Docs](https://docs.tink.com/entries/articles/start-payment)). | Enterprise sales + KYB + per-app verification; no self-serve instant production. | Heavier enterprise commercial path; **cannot beat Nov 29**. |
| **Yapily** *(Agent / Non-regulated Partner)* | **Yes** — Revolut EU under Lithuania ([Yapily Status](https://status-institutions.yapily.com/)). | Tailored commercial contract ([Yapily Pricing](https://www.yapily.com/pricing)); onboarding as supervised agent or non-regulated partner ([Yapily AISP Guide](https://www.yapily.com/blog/how-to-become-an-aisp)). | Commercial + regulatory onboarding; no self-serve instant production. | Viable enterprise alternative; **cannot beat Nov 29**. |
| **Direct Revolut Open Banking API** | Yes (native). | Regulated EU/UK PSD2 AISP authorization + QTSP eIDAS or OBIE certificate ([Revolut Docs](https://developer.revolut.com/docs/guides/build-banking-apps/introduction-to-the-open-banking-api/who-can-access-the-api)). | Months (regulatory licensing). | **Not viable** for an unlicensed app. |
| **GoCardless Bank Account Data** *(formerly Nordigen)* | Historically `REVOLUT_REVOLT21`. | **Closed to new standalone signups** since mid-2025 (only available bundled into sales-led payment journeys; verified via [Actual Budget Docs](https://github.com/actualbudget/docs/blob/master/docs/advanced/bank-sync/gocardless.md) & [GoCardless Support report](https://github.com/we-promise/sure/discussions/366)). | Unavailable for new standalone AIS apps. | **Ruled out.** |

---

## 3. Recommended Smallest Viable Design

### 3.1 Single-Region Minimal Topology
Keep the Even G2 lens + TypeScript/Vite companion completely credential-free, and introduce **one minimal single-region EU Backend-for-Frontend (BFF)** (e.g., Frankfurt `eu-central-1` or Stockholm `eu-north-1` for GDPR residency and low latency to Vilnius/Helsinki):

```text
[Even G2 Lens] <--BLE/Companion Bridge--> [Vite Companion App (Browser/Phone)]
                                                |
                   (Local deterministic EUR-cent verdict + user budget rules)
                   (Separate opt-in AI Explanation: strict numeric DTO ONLY)
                                                |
                                  HTTPS + HttpOnly Session Cookie
                                                v
                       [Two Cents Single-Region EU BFF (TS/Node)]
                         - Holds Enable Banking RSA private key (secret store)
                         - Enforces per-user tenant & ownership boundary
                         - Transient in-memory balance/tx aggregation ONLY
                         - Ephemeral encrypted session store (TTL-bounded)
                                                |
                                  Short-lived RS256 App JWT (<= 5m)
                                                v
                       [Enable Banking API] <---> [Revolut Bank UAB (LT)]
```

### 3.2 Truthful Mode Separation
Never blend or disguise modes. Expose an explicit runtime mode enum returned by the BFF and rendered prominently in both companion and G2 UI:
- **`SYNTHETIC_DEMO`**: Existing keyless local prototype; zero banking BFF traffic.
- **`OPEN_BANKING_SANDBOX`**: Real BFF + Enable Banking Sandbox/Mock ASPSP; labeled clearly as test data.
- **`REVOLUT_LT_LIVE`**: Real BFF + Enable Banking **Unrestricted** Production; enabled *only* when the BFF boots with an unrestricted production app config and verified legal URLs.

### 3.3 User/Session Isolation & Ownership Model
**Critical provider contract fact:** Enable Banking's JWT identifies the **application**, not the end user—*"With one authorisation token you are able to access all account information sessions... Multiple sessions may belong to different users. Authorisation tokens can't be shared with end users"* ([Enable Banking FAQ](https://enablebanking.com/docs/faq/)).

Therefore, the BFF **is** the tenant boundary:
1. **Authenticated Two Cents User Session**: Every companion browser establishes an opaque server-issued session (`Set-Cookie: tc_sid=<256-bit random>; HttpOnly; Secure; SameSite=Lax; Path=/api/bank`). Store only `SHA-256(tc_sid)` server-side as the key, encrypted at rest with a bounded idle/absolute TTL (e.g., 7 days idle, max `valid_until`).
2. **Strict Ownership Binding (Zero Client-Supplied Bank IDs)**: Server stores:
   `sessionHash -> { ebSessionId, selectedAccountUid, accountIdentificationHash, maskedLabel, currency: "EUR", validUntil, status, derivedSnapshot, lastRefreshAt }`.
   Client endpoints (`GET /api/bank/snapshot`, `POST /api/bank/refresh`, `POST /api/bank/disconnect`, `POST /api/bank/select-account`) take **no `session_id` or `account_id`** from client input (for multi-account selection on initial link, use a server-scoped ephemeral index or opaque selection token bound to `sessionHash`).
3. **Consent Flow & CSRF Binding**:
   - `POST /api/bank/connect` (requires active `tc_sid` + custom header/Origin check against exact allowed origin):
     - Queries/caches `GET /aspsps?country=LT&psu_type=personal&service=AIS` to resolve exact Revolut LT metadata and `maximum_consent_validity`.
     - Calls `POST /auth` with:
       - `aspsp: { name: "Revolut", country: "LT" }` (exact catalog name)
       - `psu_type: "personal"`
       - `access: { balances: true, transactions: true, valid_until: min(now + 90d, aspsp.maximum_consent_validity) }` (AIS read-only; no payment scopes)
       - `state`: 256-bit cryptographic nonce stored server-side bound to `(sessionHash, nonce, expiresAt = now + 10m)`
       - `redirect_url`: exact registered HTTPS BFF callback URL
     - Returns `{ authorizeUrl }` to the companion after validating `authorizeUrl` origin matches Enable Banking's expected host.
   - **System Browser Requirement (Critical for Revolut LT & Even Companion)**: Open `authorizeUrl` in the **OS default browser** (Safari/Chrome), **never** in an embedded WebView or `<iframe>`. Enable Banking warns WebViews break Revolut automatic app switching / SCA deep links ([Enable Banking FAQ](https://enablebanking.com/docs/faq/)).
   - `GET /api/bank/callback?code=...&state=...`:
     - Validate `tc_sid` cookie is present, `state` exists, is unexpired, has not been used, and is bound to **this exact `sessionHash`** (blocks consent CSRF / session fixation). Immediately delete `state`.
     - On bank/user cancellation error params, redirect to companion with a sanitized status code (never echo raw provider errors into HTML).
     - Call `POST /sessions` with `{ code }` -> receive `session_id` and `accounts[]`.
     - Filter to personal `EUR` payment accounts (`currency === "EUR"`). Note: Revolut LT credit card accounts only appear if consent was done in the Revolut mobile app, not web flow ([LT Docs](https://enablebanking.com/docs/markets/lt/)). If 1 EUR payment account is returned, bind it immediately; if >1, require explicit user pick before fetching balances/transactions.

### 3.4 Transient Processing, Data Minimization & AI Firewall
- **Zero raw banking storage**: During sync, BFF fetches balances and transactions **strictly in memory**, computes the compact EUR-cent summary, and immediately discards raw payloads, merchant strings, counterparty names/IBANs, and transaction arrays.
- **Bounded transaction window**: Fetch only `[budgetPeriodStart - 7d_overlap, today]` using `strategy=default` with pagination (`continuation_key`) capped at a strict safety bound (e.g., max 10 pages, max 90 days). Revolut restricts >90-day history to the first 5 minutes post-SCA anyway ([Revolut Usage & Limits search result](https://developer.revolut.com/docs/guides/build-banking-apps/usage-and-limits))—Two Cents does not need >90-day history.
- **Minimal Derived Snapshot DTO** (the *only* bank-derived data returned to companion or stored ephemerally):
  ```ts
  type DerivedBankSnapshot = {
    mode: "OPEN_BANKING_SANDBOX" | "REVOLUT_LT_LIVE";
    currency: "EUR";
    accountLabel: string; // e.g. "Revolut EUR (••1234)" — never full IBAN or holder name
    availableCents: number | null; // integer EUR cents
    bookedCents: number | null;
    balanceSourceType: "ITAV" | "CLAV" | "XPCD" | "CLBD" | "ITBD" | "DERIVED_CONSERVATIVE" | "UNAVAILABLE";
    periodBookedDebitCents: number;
    periodPendingDebitCents: number;
    pendingTxCount: number;
    fetchedAtIso: string;
    balanceReferenceDate: string | null;
    consentValidUntilIso: string;
    freshness: "FRESH" | "AGING" | "STALE" | "EXPIRED_CONSENT";
    reconciliationFlags: Array<
      | "BALANCE_DERIVED_CONSERVATIVE"
      | "PENDING_INCLUDED_AS_HOLD"
      | "DEDUP_FALLBACK_USED"
      | "PAGINATION_TRUNCATED"
      | "RATE_LIMITED_STALE"
      | "BALANCE_UNAVAILABLE"
    >;
  };
  ```
- **Deterministic Checkout & AI Privacy Boundary**:
  - Local companion executes the deterministic EUR-cent verdict using `DerivedBankSnapshot` + local user budget rules.
  - The separate opt-in explanation route (including the parallel local ChatGPT subscription workstream) MUST accept only a hard-typed **`ExplainInput` allowlist**: `{ purchaseAmountCents, verdict, ruleTriggerCode, remainingBudgetCents, freshnessStatus, hasPendingHolds }` — zero account identifiers, zero IBANs/hashes, zero raw transactions, zero merchant names, zero bank/AI tokens.

### 3.5 Conservative Balance, Pending/Posted & Reconciliation Rules
1. **Integer-cent parsing only**: Parse ISO amount strings (e.g., `"123.45"`) via exact string/decimal arithmetic to signed integer cents; reject malformed strings or non-`EUR` currencies (fail-closed, never coerce floats or silently drop currencies).
2. **Balance precedence & conservative floor**:
   - Prefer available balance types (`ITAV`, `CLAV`) when present.
   - If only booked balances (`CLBD`, `ITBD`) are returned, compute conservative spendable balance as `bookedCents - periodPendingDebitCents` and emit `BALANCE_DERIVED_CONSERVATIVE`.
   - If both available (`ITAV`/`CLAV`) and booked (`CLBD`/`ITBD`) are returned, take `min(availableCents, bookedCents)` if available unexpectedly exceeds booked without explanation, OR use `ITAV`/`CLAV` and verify `(bookedCents - availableCents)` against `periodPendingDebitCents` (flagging discrepancy without double-subtracting pending holds from `availableCents`).
   - If balances array is empty or lacks EUR, return `availableCents: null`, `balanceSourceType: "UNAVAILABLE"`, and degrade the deterministic checkout verdict to **cannot confirm / refresh required** (fail-closed).
3. **Pending (`PDNG`) vs Posted (`BOOK`) handling**:
   - Enable Banking documents that `entry_reference` is guaranteed mainly for `BOOK` transactions and only populated on `PDNG` when the ASPSP preserves the ID across settlement; otherwise pending items should not be matched by ID ([Enable Banking FAQ](https://enablebanking.com/docs/faq/)).
   - Separate pipelines:
     - **Booked spend**: `status === "BOOK" && credit_debit_indicator === "DBIT"`. Deduplicate within fetch by `entry_reference` (if missing, fall back to deterministic tuple `(booking_date, amount_cents, credit_debit_indicator, transaction_id_or_index)` and emit `DEDUP_FALLBACK_USED`).
     - **Pending holds**: `status === "PDNG" && credit_debit_indicator === "DBIT"`. Recompute from scratch every fetch; **never** persist pending IDs across syncs.
   - **No double-counting**: Apply `periodPendingDebitCents` conservatively against **budget headroom** (`remainingBudget = budgetLimit - periodBookedDebitCents - periodPendingDebitCents`), while **not** subtracting it a second time from `ITAV`/`CLAV` available balance.

### 3.6 Refresh Policy, PSU Headers & Rate-Limit Compliance
- **No unattended background polling in MVP.** Revolut enforces **4 requests per 24 hours** per account/endpoint/consent for unattended background access ([Revolut Usage & Limits search summary](https://developer.revolut.com/docs/guides/build-banking-apps/usage-and-limits)); Enable Banking forwards `Psu-Ip-Address` and `Psu-User-Agent` to signal active PSU presence ([Enable Banking FAQ](https://enablebanking.com/docs/faq/)).
- **Strict PSU-header integrity**: Attach `Psu-Ip-Address` (derived from trusted reverse-proxy peer IP, never untrusted client spoofable headers) and `Psu-User-Agent` **only** during live user-triggered syncs (initial connect, explicit manual "Refresh", or active checkout-open refresh when snapshot age > 15m). Never replay cached PSU headers on background jobs.
- **Server-side refresh throttle**: Cooldown of 60 seconds per user session + daily cap (e.g., 20 refreshes/session/day).
- **Freshness degradation**:
  - `<= 15 min`: `FRESH`
  - `15–60 min`: `AGING` (show timestamp + warning)
  - `> 60 min` or `429 ASPSP_RATE_LIMIT_EXCEEDED`: `STALE` (conservative checkout downgrades `APPROVED/SAFE` to `CAUTION: STALE DATA`; back off per Enable Banking's 6h recommendation if unattended or 15m cooldown on user-triggered 429).
  - `valid_until <= now` or `401` with error code `EXPIRED_SESSION` (inspect JSON error code, not HTTP 401 alone, as Enable Banking warns sessions can expire prematurely due to KYC checks, cert rotation, or single-session eviction): `EXPIRED_CONSENT` -> prompt explicit reconnect.

### 3.7 Explicit Reconnect, Revoke & Delete Lifecycle
- **Reconnect**: Runs a fresh `POST /auth` -> `POST /sessions`. Because Enable Banking assigns a **new `session_id` and new `account_id` (`uid`)** on re-authorization, match the re-linked account to the existing budget binding via `identification_hash` ([Enable Banking FAQ](https://enablebanking.com/docs/faq/)), atomically swap the server session record, and call `DELETE /sessions/{old_session_id}` on the superseded session.
- **Revoke / Disconnect (`POST /api/bank/disconnect`)**:
  1. Call Enable Banking `DELETE /sessions/{eb_session_id}` (automatically closes ASPSP consent where supported per [API Reference](https://enablebanking.com/docs/api/reference/)).
  2. Regardless of upstream `401 EXPIRED_SESSION` / `404` / transient failure (queue one bounded retry on 5xx, never block local deletion), **immediately hard-delete** the server session record, `eb_session_id`, `account_uid`, `identification_hash`, and derived snapshot; clear `tc_sid` cookie; purge companion local snapshot cache.
  3. Always show users direct external revocation links: Enable Banking Consent Portal (`https://enablebanking.com/data-sharing-consents/`) and Revolut app (`Security / Connected Apps`).
- **Delete All Data**: One-click action combining Revoke + clearing local companion budget rules (`localStorage`) so zero state remains on server or device.

---

## 4. Risks & Mitigations

| ID | Risk | Severity | Concrete Mitigation |
|---|---|---|---|
| **R1** | **Unrestricted Production misses Nov 29 19:59 UTC** (contract + KYB + manual review takes >2 business days). | **Critical** | Treat as external blocker; build full BFF against Sandbox first; execute honest contingency (§7) without mislabeling Sandbox/Restricted mode as delivered. |
| **R2** | **ToS violation / termination via Restricted Mode misuse** (using Linked Accounts for judges or third parties). | **Critical** | Hard policy & CI/boot guard: never expose a Restricted-mode app URL to third parties; enforce environment flag separating `SANDBOX` vs `UNRESTRICTED_LIVE`. |
| **R3** | **Cross-tenant data exposure via shared App JWT** (Enable Banking JWT accesses all app sessions; IDOR if client passes `session_id`/`uid`). | **Critical** | Server-only RSA key in secret manager; short JWT TTL (`<= 5 min`); derive `ebSessionId`/`accountUid` exclusively from authenticated `HttpOnly` `tc_sid` server record. |
| **R4** | **Consent CSRF / Session Fixation** (attacker binds victim's Revolut account to attacker's Two Cents session). | **High** | 256-bit single-use `state` nonce bound to `(sessionHash, ttl=10m)` verified strictly against caller's `tc_sid` on callback. |
| **R5** | **Raw financial data or credentials leaking into browser/lens bundle, logs, or AI explanations**. | **High** | Zero `VITE_*` secrets; `Cache-Control: no-store` on `/api/bank/*`; in-memory aggregation with immediate discard; strict `ExplainInput` allowlist DTO; structured log redaction for tokens, `code`, `state`, IBANs, PSU headers, and payloads. |
| **R6** | **Abuse / billing amplification** (bots spamming `/connect` to rack up unique monthly accessed accounts or hitting Revolut 429s). | **High** | Per-IP + per-session rate limits on `/connect` (e.g., 5/hr) and `/refresh` (1/60s, 20/day); global active-session cap / invite gate during hackathon judging; fail-closed circuit breaker on quota anomalies. |
| **R7** | **Mobile WebView breaks Revolut SCA app-switching** (even companion WebView blocks deep links). | **Medium-High** | Launch `authorizeUrl` explicitly in OS default browser (Safari/Chrome) with HTTPS universal-link / web callback back to companion; never embed in `<iframe>` or WebView. |
| **R8** | **Wrong purchase verdict from balance/pending double-counting or stale snapshot**. | **Medium-High** | Integer-cent parsing; conservative `ITAV`/`CLAV` vs `CLBD - pending` policy; `BOOK`/`PDNG` separation; fail-closed on missing/non-EUR balance; downgrade verdict when `STALE` or `EXPIRED_CONSENT`. |
| **R9** | **Sudden Revolut upstream disruption / cert rotation** (Revolut had a documented AIS disruption Oct 20–23, 2026 across multiple aggregators). | **Medium** | Detect `ASPSP_ERROR` and `EXPIRED_SESSION` explicitly; degrade gracefully to clear "Bank temporarily unavailable" banner rather than fabricating €0 or stale `SAFE` verdicts. |

---

## 5. Proof Tiers: Distinguishing Fixture/Sandbox vs Real Independent-User Proof

| Tier | What It Uses | What It Proves | Satisfies Hackathon Requirement? |
|---|---|---|---|
| **Tier 0: Synthetic Demo** | Local hardcoded fixtures, no backend. | Deterministic EUR-cent rule engine & Even G2 UI ergonomics. | **No** (keep as separate truthfully badged mode). |
| **Tier 1: Aggregator Sandbox** | Real single-region EU BFF + Enable Banking Sandbox / Mock ASPSP. | End-to-end hosted redirect, `state` CSRF, `POST /sessions`, JWT signing, normalization, `BOOK`/`PDNG` math, `429`/`EXPIRED_SESSION` handling, `DELETE /sessions`, tenant isolation. | **No** (mock bank, not real Revolut LT). |
| **Tier 2: Restricted Production (Owner-Linked)** | Enable Banking Restricted Mode with owner's own whitelisted Revolut LT account. | Real Revolut LT payload schema, balance types (`ITAV`/`CLBD`), and reconciliation against owner's actual account. | **No** — strictly owner-only per Enable Banking ToS and explicitly excluded by requirements. |
| **Tier 3: Unrestricted Production (Independent User)** | Approved Enable Banking Unrestricted Production app + independent judge/user linking their own Revolut LT personal EUR account. | Full public multi-user consent, live Revolut LT SCA, tenant isolation across ≥2 independent users, live verdict accuracy, and clean revoke/delete. | **Yes — ONLY Tier 3 satisfies the requirement.** |

---

## 6. Launch Blockers vs Buildable Work (Before 2026-11-29 19:59 UTC)

### External Launch Blockers (Cannot Be Coded Around)
1. **Legal entity & commercial contract** with Enable Banking (or an alternative regulated EU AISP).
2. **Completed KYB / AML due diligence & billing account setup**.
3. **Live, publicly accessible legal compliance artifacts** required for production registration & ongoing monitoring: Privacy Policy URL, Terms of Service URL, and active Data Protection email.
4. **Enable Banking manual review & Unrestricted Production activation** of the registered application.

### Buildable & Verifiable Engineering Work (Can Ship Immediately)
1. Single-region EU BFF (`connect`, `callback`, `select-account`, `snapshot`, `refresh`, `disconnect`, `health`) with server-side RSA JWT signing (`TTL <= 5m`), encrypted ephemeral session store, and rate limiting.
2. `BankingProvider` adapter interface + Enable Banking v1 client + strict runtime schema validation (Zod).
3. Integer EUR-cent parser, conservative balance selector, `BOOK`/`PDNG` aggregator, freshness state machine, and `EXPIRED_SESSION` / `429` error handling.
4. Companion + Even G2 UI updates: truthful mode badges, system-browser redirect handoff, explicit reconnect/revoke/delete controls, and `ExplainInput` AI privacy firewall.
5. Automated test suite + bundle secret scan covering all assertions in §9.

---

## 7. Honest Contingency Plan If Production Access Misses Deadline

If Unrestricted Production activation is **not** granted by **2026-11-29 19:59 UTC**:
1. **Do not claim real multi-user Revolut connectivity is delivered.** Explicitly report live Revolut multi-user access as **blocked on external AISP KYB/contract approval**.
2. **Do not expose a Restricted Mode app to judges** or ask judges to share credentials/whitelist accounts (violates Enable Banking ToS and security/privacy rules).
3. **Ship two truthfully labeled modes**:
   - **`OPEN BANKING SANDBOX (LIVE APPROVAL PENDING)`**: Deployed single-region EU BFF connected to Enable Banking Sandbox/Mock ASPSP so judges can independently exercise the complete hosted consent redirect, session isolation, deterministic verdict, refresh, and revoke/delete flow.
   - **`SYNTHETIC DEMO`**: Instant offline/keyless demonstration mode.
4. Optionally attach a separate, explicitly labeled *"Owner-Only Revolut LT Schema Verification"* note/log (redacted of all PII/amounts) if the developer validated response shapes on their own Restricted Linked Account—never representing it as judge-accessible live banking.

---

## 8. Open Assumptions

1. **Legal Entity Readiness**: It is unknown whether the team already operates a registered legal entity (UAB/OÜ/Oy/etc.) able to pass AISP KYB and sign a B2B commercial agreement, or is a group of individuals.
2. **Revolut LT Exact Payload Shapes via Enable Banking**: Exact presence rates of `ITAV` vs `CLBD`, `PDNG` `entry_reference` stability, `cash_account_type`, and `maximum_consent_validity` for Revolut LT must be confirmed against Enable Banking Control Panel's **Data Insights** and `GET /aspsps?country=LT&psu_type=personal&service=AIS` (which require authenticated Control Panel/API access).
3. **Companion Runtime Environment**: Whether the phone companion runs in a standard mobile browser or inside an Even G2 native wrapper/WebView determines how the external OS browser handoff and return deep-link/callback must be wired.
4. **Multi-Account / Multi-Currency Revolut Users**: Revolut personal users commonly hold multiple currency pockets (EUR, USD, GBP) and Savings/Vaults; this design assumes filtering strictly to EUR payment accounts and requiring explicit single-account selection if more than one EUR account is authorized.
5. **Budget Period Semantics**: Assumes the user's budget rules define a bounded window (e.g., daily/weekly/monthly) within the last 90 days so >90-day Revolut history (only accessible within 5 minutes of SCA) is never required.

---

## 9. Testable Assertions

1. **Zero Client Secrets (Build Check)**: Static scan of built Vite browser/lens bundles and `VITE_*` env vars finds zero RSA private keys, Enable Banking JWTs, `application_id` secrets, or AI credentials.
2. **Tenant Isolation / Anti-IDOR**: Authenticated Session A cannot read, refresh, select accounts for, or disconnect Session B's Enable Banking session—even when injecting Session B's `eb_session_id` or `account_uid` into request params/bodies (all client-supplied bank IDs are ignored or rejected with `400/403`).
3. **Consent CSRF Protection**: Calling `GET /api/bank/callback?code=valid&state=<sessionA_state>` with Session B's cookie (or no cookie), an expired state (>10 min), or a replayed state returns `403`, never calls `POST /sessions`, and never modifies either session.
4. **Zero Raw History Persistence**: After a successful connect and refresh returning 50 transactions with merchant names and IBANs, inspecting the BFF session store, database, disk, and application logs yields **zero** raw transaction records, merchant descriptions, counterparty IBANs, or account holder names.
5. **AI Firewall Enforcement**: Unit/integration tests verify the explanation route rejects or strips any payload outside the `ExplainInput` allowlist; zero bank identifiers, raw transactions, or credentials can reach the AI prompt builder.
6. **EUR-Cent Precision & Currency Guard**: Decimal parsing tests (`"0.10"`, `"19.99"`, `"1000.00"`, `"-5.50"`) produce exact integer cents without float drift; non-`EUR` balances/transactions are rejected/excluded and never summed into EUR totals.
7. **Conservative Balance & Pending Non-Double-Counting**:
   - Given `ITAV = 100.00 EUR`, `CLBD = 120.00 EUR`, `PDNG DBIT = 20.00 EUR`, `BOOK DBIT = 50.00 EUR`: `availableCents === 10000` (not `8000`), `periodBookedDebitCents === 5000`, `periodPendingDebitCents === 2000`, and budget headroom deducts both `5000 + 2000`.
   - Given only `CLBD = 120.00 EUR` and `PDNG DBIT = 20.00 EUR`: `availableCents === 10000` with `BALANCE_DERIVED_CONSERVATIVE` flag.
   - Given empty balances: `availableCents === null`, `BALANCE_UNAVAILABLE` flag, and deterministic checkout fails closed (never approves as if balance were valid).
8. **Freshness & Error Degradation**:
   - Snapshot age `> 60m` or upstream `429 ASPSP_RATE_LIMIT_EXCEEDED` sets `freshness: "STALE"` and downgrades `SAFE` checkout verdicts to conservative warning.
   - Upstream `401` with `EXPIRED_SESSION` transitions session to `EXPIRED_CONSENT`, blocks stale `SAFE` verdicts, and triggers reconnect UX.
   - Unattended/scheduled calls (if ever added) send **zero** `Psu-*` headers; manual refresh sends live caller `Psu-Ip-Address` and `Psu-User-Agent`.
9. **Reconnect Continuity & Clean Revoke/Delete**:
   - Re-authorizing the same account with a new `session_id` and new `account_uid` matches via `identification_hash`, preserves local budget rules, and calls `DELETE /sessions/{old_session_id}`.
   - Calling `POST /api/bank/disconnect` invokes `DELETE /sessions/{session_id}` and purges server session state + cookie even if upstream returns `401 EXPIRED_SESSION` or `404`.
10. **Tier 3 Independent-User Proof Gate**: Before marking the hackathon requirement complete, at least **two independent users** (neither whitelisted in Enable Banking Control Panel) complete Revolut LT personal EUR consent via system browser, verify live EUR balance/spend reflection and tenant isolation, and complete clean revocation with zero residual server data.