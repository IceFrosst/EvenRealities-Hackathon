**The output file was not written.** This session has only read-only tools and the task forbids file changes, so nothing exists at `.pi/council/revolut-claude.md`. The full findings are below for the parent to persist.

## Bottom line

The public-linking requirement is blocked by an external approval, not by code. I see no basis to expect it to clear before the deadline unless contracting is already under way.

- **Time left:** the environment clock read 2026-11-25T22:19Z (Wednesday). The deadline is Sunday 2026-11-29 19:59Z, about 93 hours away with two business days in it.
- **What public linking needs:** Enable Banking requires a signed contract, completed KYB "for your company", manual review of the app and its privacy/terms links, and a billing account. No turnaround time is published.
- **Why the owner-only mode cannot substitute:** in restricted mode any account not pre-linked by the Control Panel user is stripped, so a judge gets an empty account list after a successful consent. The Terms of Service also prohibit accessing accounts that do not belong to the Control Panel user.

Plan the contingency as the expected outcome and treat real public linking as upside.

## Verified facts

| Fact | Source |
|---|---|
| Full activation needs manual review, contract, KYB and a billing account; restricted mode returns only whitelisted accounts | https://enablebanking.com/docs/api/control-panel/ |
| "Applications can't be made available to the public before a contract is signed"; pricing is volume-based with an unpublished monthly minimum (contact sales) | https://enablebanking.com/docs/faq/ |
| Non-linked accounts are stripped and the API returns an empty list | https://enablebanking.com/docs/faq/ |
| Production use under the free terms is limited to linked accounts, for evaluation or personal use; no third-party access to the API or Control Panel | https://enablebanking.com/terms/ (updated 2026-01-09) |
| Timeline wording is only "depends on" contract and KYB; you remain a data controller, and so does Enable Banking under its AISP authorisation | https://enablebanking.com/knowledge-base |
| Revolut direct access needs a regulated AISP/PISP with an eIDAS or OBIE certificate | https://developer.revolut.com/docs/guides/build-banking-apps/introduction-to-the-open-banking-api/who-can-access-the-api |
| Revolut LT uses redirect SCA via app or PIN + app + SMS; app switch is supported | https://enablebanking.com/docs/markets/lt/ |
| Revolut Bank UAB is integrated for AIS, personal usage, in production | https://enablebanking.com/open-banking-apis/LT304580906 |
| The app JWT reaches every user's sessions; account IDs change on re-authorisation; `identification_hash` is stable; sessions can expire early | https://enablebanking.com/docs/faq/ |
| Multi-currency accounts can come back with currency `XXX`; `entry_reference` is often missing on pending items; continuation keys must be followed even through empty pages | https://enablebanking.com/docs/faq/ |
| The auth flow cannot run in an iframe; WebViews can break the SCA app switch | https://enablebanking.com/docs/faq/ |
| Background fetches are commonly capped at 4 per day; user-present fetches with PSU headers are exempt | https://enablebanking.com/docs/faq/ |
| `DELETE /sessions/{id}` closes bank consent "if possible"; `GET /application` returns `active` and `environment` | https://enablebanking.com/docs/api/reference/ |

From search summaries only, not opened by me:
- Revolut caps unattended requests at 4 per 24 hours per account, endpoint and consent.
- Revolut EU consent lasts 180 days.
- Revolut history older than 90 days is available only for 5 minutes after consent.
- GoCardless Bank Account Data closed to new signups in July 2025; this comes from third-party sources only.

## 1. Recommended design

**Provider:** Enable Banking AIS under its own AISP authorisation, with ASPSP `Revolut`, country `LT`, `psu_type` personal, and balances plus transactions access only. No payment code or key is deployed.

**Deployment (one EU region):**
- A static Vite bundle for the companion and lens, containing no secrets.
- One small backend that holds the Enable Banking RSA key in a platform secret store and signs short-lived JWTs (minutes, not the 24-hour maximum).
- One encrypted table.
- A kill-switch flag for real mode.
- Logs with no bodies or query strings, kept 14 days or less.
- Privacy, terms and data-protection mailbox on a stable monitored domain, because Enable Banking checks them.

**Stored per connection:**
- opaque random user ID
- encrypted session ID
- encrypted chosen account ID
- keyed HMAC of `identification_hash`
- `valid_until`
- state
- one derived snapshot

**Snapshot contents:** source, available EUR cents, balance type, pending debit cents and count, period booked spend cents, `fetched_at`, and a completeness flag. No transactions, IBANs, names or remittance text are persisted; these stay in request memory only.

**Refresh without sync state:** each refresh refetches balances and transactions from budget-period start to now and recomputes the aggregates. The window is at most about 31 days, which removes cross-refresh de-duplication entirely. Refresh happens only when the user is present (on open or manual), with PSU headers, a per-connection lock and a 60-second floor. There is no background polling.

**Verdict stays local and pure:** `verdict(snapshot, rules, priceCents)`.
- A snapshot that is stale (default over 15 minutes), incomplete, or of unknown balance type returns "unconfirmed", never "OK".
- The lens always shows source and age.
- There is no automatic fall-through from live to synthetic.

**Conservative money rules:**
- Parse decimal strings to integer cents; reject non-EUR.
- Never convert currencies. No EUR balance on an `XXX` account means "unsupported account".
- Use an available-type balance (ITAV, CLAV, XPCD) as is.
- If only a booked-type balance exists, subtract PDNG and HOLD debits.
- Never count pending credits. Ignore CNCL and RJCT.
- Treat OTHR debits as spend.
- De-duplicate within a fetch only by `entry_reference`; without it, over-count.
- Compute period boundaries in Europe/Vilnius and fetch from one day earlier, because `date_from` is UTC.

**Isolation:**
- HttpOnly, Secure, SameSite=Lax session cookie.
- `state` is single-use, has a short TTL and is bound to the initiating session.
- The callback refuses to exchange `code` unless the cookie matches.
- Session and account IDs are never accepted from the client.
- Ownership is the user-to-session mapping; `identification_hash` is not identity, since joint accounts share it.
- Linking runs in the system browser, with the Even WebView paired by a one-time code.

**Lifecycle:**
- **Consent length:** request `valid_until` of 30 days or less, not the 180-day maximum.
- **Reconnect:** on `EXPIRED_SESSION` or expiry, start a new session and match by hash. If the account differs, reset the snapshot.
- **Revoke:** purge local derived data immediately, call `DELETE /sessions`, and retry briefly holding only the opaque session ID. Tell the user to confirm in Revolut and at enablebanking.com/data-sharing-consents, because closure is only "if possible".
- **Delete:** revoke, then remove the row and cookie.

**AI boundary:** an allowlisted typed payload of verdict enum plus rule ID. In real mode it carries no amounts, merchant names or remittance text. A schema test rejects unknown keys.

## 2. Alternatives rejected

- **Direct Revolut registration, or Enable Banking's bring-your-own-licence infrastructure:** both need your own AISP authorisation and eIDAS certificates. Enable Banking quotes 3–5 weeks for that onboarding after the contract (search summary of its TPP docs).
- **Tink, Yapily, Salt Edge:** production is sales-led with a commercial agreement, according to secondary sources. There is no evidence they are faster, and switching costs integration time.
- **Stretching restricted mode:** this covers the owner pre-linking judges' accounts, sharing Control Panel access with judges, or lending a demo account. It is technically blocked or against the terms, and it is the owner-only pilot the brief excludes.
- **Statement upload, credential entry or scraping:** this violates the hard constraints and is not connectivity.

## 3. Failure scenarios and mitigations

| Scenario | Mitigation |
|---|---|
| Contract or KYB misses the deadline | Use the contingency below. Set a go/no-go at Friday 27 Nov around 15:00 UTC (assumes no weekend processing). |
| Owner demo works but a judge gets an empty account list | Treat "authorised with 0 accounts" as an explicit "public linking not active" state. The real-mode flag is set only after written activation plus one independent-user proof. |
| Callback session mix-up (an attacker's link binds the victim's bank to the attacker) | The cookie-bound single-use `state` described above. |
| SCA returns to a different browser than the WebView | Link in the system browser and use one-time pairing. |
| Revolut multi-currency or `XXX`, pockets, joint or card accounts | EUR current account only; the user picks one; the rest is discarded in memory. |
| Pending amounts double-counted or missed | The balance-type rule above. Verify Revolut's actual types on the owner's account in restricted mode, which is legitimate evaluation. |
| 429 `ASPSP_RATE_LIMIT_EXCEEDED`, `ASPSP_ERROR`, or a Revolut outage | Backoff with no retry storm; show the last snapshot with its age; verdict "unconfirmed". |
| Early expiry or out-of-band revocation | Move to `needs_reconnect` and purge the snapshot. |
| Pagination cap hit | Mark the snapshot incomplete and return "unconfirmed". |
| RSA key leak, which exposes all users | Secret store only; rotation runbook; delete all sessions. |
| Policy links or mailbox go down and the app is deactivated | Uptime check on those URLs. |
| Monthly minimum billing continues after the hackathon | Read the termination terms before signing; keep an offboarding runbook. |
| Redirect URL changed late | Freeze the production domain now. |

**Contingency if public access misses the deadline.** Ship the synthetic mode, labelled as such. Show real linking as disabled with the text "pending provider approval — not available". State in the submission that the requirement is not met. Describe the evidence as "sandbox plus owner-only evaluation", never as delivered.

## 4. Unresolved questions

- Has Enable Banking sales or KYB contact already started, and when?
- Is there a legal entity to pass KYB? Whether an individual can contract is not stated publicly.
- What are the monthly minimum, contract term and exit terms?
- Where do the judges hold Revolut accounts? Coverage of UK-entity Revolut customers through this route is unverified.
- Does the Even app WebView allow external-browser hand-off? I assumed it does.
- What balance types and pending identifiers does Revolut actually return through Enable Banking?
- Does `GET /application` distinguish restricted from unrestricted? Only `active` is documented.
- Is the Revolut sandbox usable through Enable Banking?
- Is the system clock I read authoritative?
- GDPR controller duties (notice, lawful basis, erasure, processor terms) need legal review; I did not assess them.

## 5. Acceptance assertions

1. A person who is not a Control Panel user, with a non-whitelisted Revolut LT EUR account, completes consent and receives at least one account and a verdict. The same flow before activation yields zero accounts.
2. The real-mode flag cannot be true without recorded written activation; when it is false the UI says "not available".
3. Built browser and lens bundles contain no key, JWT or session ID (grep in CI).
4. A callback with a valid `code` but a mismatched or replayed `state` or cookie is rejected.
5. User A cannot read B's snapshot with any client-supplied ID.
6. The database and logs contain no IBAN, holder name, remittance text or transaction rows after a refresh.
7. The same snapshot, rules and price always yield the same verdict.
8. A stale, incomplete, non-EUR or unknown-balance-type snapshot never yields "OK".
9. Pending credits never increase the spendable amount.
10. Pagination follows empty pages until the key is null.
11. A 429 or `ASPSP_ERROR` triggers no immediate retry loop, and the age is shown.
12. Revoke purges local data even when the upstream delete fails; after delete, no row remains.
13. The AI payload validator rejects any key outside the allowlist.
14. No payment endpoint is reachable in the code.
15. Every lens and phone verdict displays its source (synthetic or live) and its age.