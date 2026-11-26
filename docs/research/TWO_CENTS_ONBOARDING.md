# Two Cents onboarding

Product requirement recorded 2026-11-26. This is not a claim that the integrations or billing are shipped.

## 1. Choose a money source

- **Connect ether.fi.** Show a short guide: open ether.fi, review the Two Cents connection in the system browser, and approve with a passkey. Initial connection requests only **Balances**. A future spending-history feature may separately request **Transactions** after disclosure; **Cards** stays off unless a feature needs card metadata. Two Cents cannot move funds. A private standalone test successfully read `get_main_account` with `balances:read`, but no app integration is shipped and neither own-funds spendability nor pending authorizations are verified. With unverified, stale, incomplete, or credit-inclusive data, do not issue an affordability YES.
- **Add a public wallet address.** Require an explicit network before accepting the draft: Ethereum (1), Base (8453), or Arbitrum One (42161). The same EVM address can exist on all three; never infer the chain from it. Paste a public address only: no wallet login, signing, seed phrase, private key, or permissions. This build validates a session-only draft; it does not query a chain or change the checkout snapshot. Before enabling live reads, specify supported assets, source, freshness and which data provider receives the address. Public addresses can identify their owners; never send them to AI or treat on-chain balances as private card history or verified available cash.
- **Try with demo data.** Let users skip the connection entirely. Label the profile synthetic and never silently substitute it for a real connection.

## 2. Choose how to use AI

- **Two Cents managed plan** — planned **USD $2/month or $20/year** ($4 off twelve monthly payments). Show both prices paired with **unavailable** until billing is ready. No charge, card collection, purchase link or obligation in onboarding. See the [billing proposal](TWO_CENTS_BILLING.md).
- **Use my ChatGPT plan** — button: **Sign in with ChatGPT**. This is the [local ChatGPT-plan mode](TWO_CENTS_SIWC_SPEC.md), not an OpenAI API key and not a claim that every subscription qualifies. Explain that a qualifying plan's allowance or credits may be used. No private money data is sent: current scope is English synthetic checkout facts only, explicitly triggered by **Explain with ChatGPT**. Hide or disable until a real local sign-in and one synthetic response are verified. Do not put SIWC in the existing provider registry or expose it as hosted OAuth.
- **Continue without AI** — use on-device deterministic explanations with no account, payment or network dependency. The budget engine always determines the verdict.

## Shipping checks

Users can complete both steps using only demo data and on-device explanations. Guides distinguish planned options from connected ones and remain keyboard and touch accessible. Real-data eligibility, balance semantics, wallet support and live ChatGPT verification each need their own evidence before enabling the corresponding option. The independent Revolut testing requirement is unchanged.
