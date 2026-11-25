# Two Cents: read-only architecture review

**Recommendation:** one-account, EUR-only Revolut Lithuania integration through Enable Banking’s **unrestricted production service**, subject to contract, company onboarding and approval. Keep checkout deterministic and local. Treat unavailable or insufficiently fresh banking evidence as **“cannot verify”**, never “safe to buy.”

**Delivery is conditional:** public documentation establishes an onboarding process, not a guaranteed approval date. Restricted own-account access does **not** meet the requirement.

*No files were changed. The requested artifact could not be saved with the available read-only tools; findings are supplied here.*

## 1. Verified access constraints

Official sources reviewed:

1. [Enable Banking control panel](https://enablebanking.com/docs/api/control-panel/):
   - Production applications relying on its authorization require an application description, data-protection email, privacy policy and terms URLs.
   - Unrestricted activation requires manual review, contract verification, completion of its stated “Know-Your-Customer” process and association with a billing account.
   - Restricted activation permits data retrieval only from explicitly linked accounts.

2. [Enable Banking FAQ](https://enablebanking.com/docs/faq/):
   - Applications cannot be made public before a contract is signed.
   - Production activation requires a signed contract and company KYB.
   - Pricing is volume-based, with minimum monthly invoicing; a quote is required. No numeric price or onboarding SLA was established.
   - Its API does not provide a universal end-user identity.

3. [Lithuania coverage](https://enablebanking.com/docs/markets/lt/):
   - Revolut is documented, including redirect authentication and Revolut-app SCA/app switching.
   - This supports feasibility, but does not establish current personal-EUR field completeness, account eligibility or production reliability.

4. [Revolut access requirements](https://developer.revolut.com/docs/guides/build-banking-apps/introduction-to-the-open-banking-api/who-can-access-the-api):
   - Direct production registration requires appropriate regulated-provider access and a valid eIDAS or OBIE certificate.
   - An already qualified AISP/PISP does not need a separate Revolut contract. This is **not** permission for an unregulated hackathon application to bypass authorization.

**Remaining external gates:** eligible contracting entity; KYB/KYC requirements; executed commercial agreement; unrestricted activation; billing; and written confirmation that this application’s operating model is covered. Establish controller/processor responsibilities, lawful processing, retention, incident response, subprocessors and security requirements. Public documentation does not establish the exact security questionnaire, required documents, fees or review duration.

**Deadline:** Nov 29, 2026, 19:59 UTC. No defensible claim of approval before then can be made from these sources.

## 2. Smallest recommended design

### Deployment and isolation

Use one EU region containing:

- One HTTPS backend serving the companion and same-origin API.
- One encrypted relational database.
- A managed secret store for the aggregator signing key.
- A scheduled job in the same service only if background refresh is enabled.

No separate event bus, data warehouse or transaction-history service is necessary.

The bank/provider still processes data outside this application deployment; “single-region” must not imply otherwise.

Create authenticated application users independently of bank identity. Bind every connection, account selection, snapshot and refresh job to the authenticated user. Provider account/session identifiers are **not authorization credentials for the application**.

Consent initiation uses a short-lived, single-use state bound to the initiating user and browser session. Validate it before exchanging the authorization result server-side. Support only registered redirect URLs. Keep consent codes out of logs and redirect immediately to a clean application URL.

Start with **one explicitly selected personal EUR account**. Reject credit, business and unsupported multicurrency semantics rather than silently aggregating them. Bank consent demonstrates authorized access, not independently verified sole ownership.

### Data minimization

Persist only:

- User/connection ownership and consent state.
- Encrypted provider session information.
- Minimal account reference needed for refresh/reconnect.
- Versioned derived snapshot and coverage/quality metadata.
- User budget rules.

Process raw transaction responses transiently in backend memory. Do not retain merchant descriptions, counterparties, IBANs or statement bodies in logs, analytics, caches, error reports or backups.

Transmit only derived EUR-cent quantities and quality metadata to the companion. Keep those in session memory initially; clear them on logout, disconnect and deletion. The G2 should receive the verdict and short reason, not bank history.

**No payment endpoints or payment permission requests.** Enforce an outbound provider-route allowlist, not merely a UI promise.

## 3. Ledger and verdict correctness

### Exact money and scope

Parse decimal strings directly into integer cents. Reject malformed values, non-EUR values, unsupported precision and unsafe ranges. Never calculate money with floating-point multiplication and rounding.

Normalize debit/credit direction according to the provider schema. Reject contradictory signs/directions instead of guessing.

For the first slice, define a transparent **calendar-month gross debit budget**:

- Count every booked debit in the selected account.
- Count relevant outstanding pending debits conservatively.
- Do not restore budget from refunds or incoming transfers.
- Do not infer discretionary spending, recurring bills or merchant categories.

This can overcount transfers and refunded purchases. That is a disclosed conservative limitation, not an accurate spending-category ledger.

Use `Europe/Vilnius` for the budget period and UTC instants for freshness. Do not confuse booking date, value date and purchase date.

### Two independent limits

Let all quantities be cents:

- `A`: verified usable own-funds available balance.
- `R`: user-designated reserve.
- `B`: monthly gross-debit budget.
- `D`: booked debits in the complete period.
- `P`: outstanding pending debits attributable to that period.
- `p`: proposed purchase price.

Then:

```text
cashHeadroom   = A - R
budgetHeadroom = B - D - P
checkoutLimit  = max(0, min(cashHeadroom, budgetHeadroom))
```

An affirmative verdict requires `p <= checkoutLimit` **and all quality gates to pass**.

**Do not subtract pending debits again from `A` when that available balance already includes their effect.** Deducting them in the separate budget calculation is not double counting: these are different constraints.

Do not assume the first balance, the largest balance or `XPCD` is usable cash. The [API reference](https://enablebanking.com/docs/api/reference/) distinguishes available, booked and other balance types. Verify Revolut’s actual mapping and whether available balance includes credit/overdraft. Without that verification, return unknown.

### Recompute rather than maintain an incremental ledger

For this small slice, fetch the complete current budget window and recompute aggregates on each successful refresh. This avoids retaining raw history and reduces reconnect/deduplication complexity.

Rules:

- Follow pagination until the continuation key is absent—even after an empty page.
- Preserve request filters across pages.
- Detect repeated continuation keys and impose a bounded page/time limit.
- Publish the snapshot atomically only after complete validation.
- A partial fetch must never replace a valid snapshot with deceptively low spending.

The FAQ explicitly warns that `transaction_id` is not a stable deduplication reference. `entry_reference` is intended for matching, but may be absent or defective; pending references are particularly limited.

Therefore:

- Use verified booked-entry references where available.
- Do not merge transactions merely because amount, date and description match.
- Do not merge pending into booked using fuzzy similarity.
- Unresolved duplicates or pending/booked overlap prevent an affirmative verdict.
- Include outstanding holds from before the monthly boundary where required for cash semantics; do not assume a month-filtered history contains every hold.

Balances and transaction pages are not documented as an atomic bank snapshot. Record collection start/end and any source timestamps. A changed balance across bracketing reads detects some races, but does not prove consistency. Never require `balance change = visible transaction sum` without matching cutoffs and complete ledger semantics.

## 4. Freshness, latency and cost

### Proposed policy—not a provider guarantee

- Positive bank-backed verdict requires a complete snapshot fetched within **five minutes**.
- Preserve source “as of” timestamps separately from fetch completion.
- If the bank reports old data, successful retrieval does not make it fresh.
- Unknown source latency must be explicitly disclosed; no “real-time balance” claim.
- If a newly detected refresh fails validation, mark the connection uncertain rather than continue issuing fresh-looking affirmative verdicts.

The five-minute threshold is a product policy requiring validation. Even a one-second-old balance cannot prevent another device from spending immediately afterward. The app is advisory, not a reservation or payment authorization.

### Refresh

Prefer explicit manual refresh plus automatic refresh when the user opens the companion, subject to capability and rate controls.

The [FAQ](https://enablebanking.com/docs/faq/) says:

- Actual user-triggered requests should include the required PSU headers.
- Scheduled requests must not pretend a user is present.
- Many banks limit background access to four fetches daily; this is **not a verified Revolut-specific limit**.
- Consent validity is capability-dependent, and sessions may expire early.

Implement per-connection single-flight refresh, timeout, backoff and capability-derived consent expiry. Interpret provider error codes, not HTTP status alone.

### Quantitative targets and tradeoffs

- **Local checkout:** proposed p95 under 50 ms after snapshot availability; zero bank or AI calls on the verdict path.
- **Refresh:** proposed 20-second interactive timeout, returning an explicit incomplete/error state. This is not a bank latency SLA.
- For `N` users, `r` refreshes/day and `k` transaction pages, basic reads are approximately `N × r × (1 + k)` daily, excluding setup/retries. A second balance read adds `N × r`.
- Example: 100 users, four refreshes/day, three transaction pages yields about **1,600 reads/day**, before retries.
- Full-period recomputation costs more bandwidth than incremental syncing, but substantially simplifies correctness and retention.
- Aggregator minimum monthly billing may dominate small-scale infrastructure costs. Obtain a quote; no defensible numeric operating-cost estimate is available.
- AI expense on the required path: **zero**.

Automatic six-hour refresh cannot satisfy a five-minute positive-verdict policy by itself. Manual refresh remains necessary near checkout.

## 5. Reconnect, revoke and delete

- **Reconnect:** create new hosted consent; explicitly rematch the selected account using the provider’s account-identification mechanism within the same user’s ownership scope. Never silently substitute another account. Clear old affirmative snapshots until validation succeeds.
- **Disconnect/revoke:** immediately disable local use and scheduled refresh. Request provider session deletion and expose completion/failure separately.
- The [session-deletion documentation](https://enablebanking.com/docs/api/reference/#delete-session) says bank consent is closed automatically **“if possible.”** Do not equate local deletion with guaranteed bank-side revocation. Provide provider/bank consent-management instructions.
- **Delete:** invalidate sessions, clear companion state, delete application-derived data and queued work, and enforce documented backup expiry. Prevent an in-flight job from resurrecting deleted data using a connection generation/tombstone check.
- If remote revocation fails, any retained cleanup identifier must be minimal, encrypted and time-bounded, with its purpose disclosed.

## 6. Alternatives rejected

1. **Direct Revolut registration:** not the smallest credible path unless the team already has the required regulated status and certificates. No such status is established.
2. **Restricted owner-only production pilot:** useful integration evidence, but explicitly fails independent-user public access.
3. **Sandbox, fixtures or statement upload:** useful tests or separate demonstrations, not delivery of the required connectivity.
4. **Incremental merchant ledger with fuzzy reconciliation:** greater persistent-data exposure and more pending/posted failure modes than bounded recomputation.
5. **LLM-based accounting, categorization or verdicts:** unnecessary nondeterminism, privacy exposure, latency and cost.

Use deterministic templates for explanations. An optional separately authorized AI route may verbalize allowlisted reason codes, but must not determine amounts, freshness or verdicts. It must receive no identity or raw banking history and must not expose credentials to browser/lens bundles. Subscription-login feasibility belongs to the separate workstream.

## 7. Executable acceptance assertions

These are proposed tests, **not executed results**.

| Test | Required assertion |
|---|---|
| Exact money | `"0.29"` parses to `29`; `"12.345"`, `NaN`, exponent notation and unsupported currencies fail closed. |
| Boundary | With `A=10000, R=2000, B=5000, D=1500, P=500`, limit is `3000`; price `3000` passes, `3001` fails. |
| Pending cash | Available balance `8000` already includes a `2000` hold: cash cap remains `8000-R`, not `6000-R`. |
| Posting transition | A verified pending debit becomes booked: one obligation is counted. Ambiguous simultaneous entries produce unknown, not an optimistic merge. |
| Distinct purchases | Two identical-looking purchases with different valid references both count. |
| Pagination | Empty first page plus continuation still retrieves later debits. Repeated cursor, failed page or truncated coverage prevents publication. |
| Refresh idempotence | Re-fetching the same complete window produces identical totals and no accumulated duplicates. |
| Status semantics | Cancelled/rejected entries are excluded; unsupported statuses trigger defined conservative handling. |
| Coverage | Missing month-start coverage, unknown debit direction or unsupported balance type prevents affirmative verdicts. |
| Time | Vilnius month boundary and DST transitions select the specified period; stale source timestamps remain stale after refetch. |
| Freshness | At the policy threshold, behavior is explicit; expired consent immediately invalidates bank-backed affirmative use. |
| Isolation | User B cannot read, refresh, reconnect or revoke user A’s connection using guessed identifiers or replayed callback state. |
| Delete race | Delete during refresh prevents later snapshot publication and job recreation. |
| Leakage | Bundle, logs, telemetry and outbound AI payload inspection finds no provider secret, bank identity or raw history. |
| Payment prohibition | Every payment-route attempt is rejected by backend policy. |
| Performance | Local verdict benchmark meets the proposed p95 target without network access. |

**Real production proof is a separate gate:** after unrestricted activation, an independent non-owner user must voluntarily link their own eligible account and successfully retrieve real balances and transactions without developer whitelisting. Verify locally against their bank view and retain only consented, redacted operational evidence—not statements.

Fixtures prove algorithm behavior; sandbox proves portions of protocol behavior; owner-linked production proves limited live connectivity. None proves independent-user access. No real-account testing was conducted in this review.

## 8. Launch blockers and unresolved questions

**Launch blockers**

- Executed agreement, KYB/KYC, billing and unrestricted production approval.
- Confirmed regulatory/contractual operating model.
- Real personal-EUR balance semantics, pending completeness and transaction-reference behavior.
- Complete budget-window retrieval and tested isolation/revocation/deletion.
- Independent-user production proof.

**Buildable before approval:** deterministic normalization, adapter interfaces, synthetic mode, consent-state handling, isolation, transient processing, freshness UI and all fixture-based tests. These must remain labeled unproven against production.

**Questions:** Does the team have an eligible company? What security review and minimum charges apply? Which exact Revolut LT account variant is supported? Does available balance exclude borrowing? Are all outstanding holds exposed? How stable are references across booking and reconnect? What source timestamps and refresh limits actually exist?

**Contingency:** ship the truthful synthetic mode and state **“real banking requirement not delivered by deadline”** if production approval or independent-user proof is missing. Do not relabel a restricted pilot as public connectivity.