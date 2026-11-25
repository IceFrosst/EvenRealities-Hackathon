# Two Cents — read-only Revolut testing

**Owner scope, 2026-11-26:** This is hackathon testing, not commercial launch or business verification. The target remains independent judges and testers connecting their own real Revolut accounts. Do not conflate that with a synthetic fixture, provider sandbox, or one developer linking their own account. No account action or contract is authorized by this design note.

## Access decision

**Independent real-account linking is blocked on a verified, provider-supported test route.** We have not found one that satisfies these constraints. Enable Banking documents personal own-account evaluation in [restricted mode](https://enablebanking.com/docs/api/linked-accounts/), which returns only linked accounts. Do not share the app's restricted credentials or pre-link other people's accounts. Its [unrestricted mode](https://enablebanking.com/docs/api/control-panel/) needs provider review, a contract, verification and billing. [Direct Revolut production access](https://developer.revolut.com/docs/guides/build-banking-apps/introduction-to-the-open-banking-api/who-can-access-the-api) requires a regulated provider and certificate. [Plaid's live-data trial](https://plaid.com/docs/sandbox/) is US/Canada only. No alternative verified a Lithuania real-data multi-tester exception, or an approval date before Nov 29, 19:59 UTC.

| What can be tested | What it proves | What it does not prove |
|---|---|---|
| Local fixtures | Deterministic calculations, refresh/error UI and source labeling | Provider protocol or bank access |
| Provider sandbox, if approved for testing | Test bank consent, callbacks, isolation and refresh/revoke | Live Revolut payloads or real-account access |
| Owner links own account, with separate consent | Real personal-account data shape and bank consent for that approved account | A judge can connect their own account |
| Independent tester links their real account | The missing access capability, after consent, isolation and real-data checks | Other markets or unsupported account types |

## Minimum design boundary if testing proceeds

One selected personal EUR payment account in Lithuania. Request account information only; no payment permission or execution. Use system-browser consent with single-use, expiry- and session-bound callbacks; server-side allowlisted provider routes and credential storage; no client-supplied account ownership. Recompute only needed current-period quantities from a complete bounded paginated read. Never persist raw transactions or send them, bank identity or banking credentials to AI. Keep ChatGPT-plan explanations synthetic-only until a separately agreed data policy. Track provenance, expiry and freshness; an expired, stale, incomplete, unsupported or ambiguous real snapshot must not produce an affirmative checkout or silently switch to synthetic. Before trusting a balance, verify its type, treatment of overdrafts and whether pending debits are already included. No fuzzy pending/booked matching, and no pending credits counted as spendable. Disconnect removes local access immediately and requests upstream revocation, with honest failure handling.

**Next decision:** if no supported route emerges, choose clearly labeled sandbox testing or an authorized own-account test; neither closes the independent real-account requirement. The current build remains unchanged. [Council record](../../.pi/revolut-testing-council.json).
