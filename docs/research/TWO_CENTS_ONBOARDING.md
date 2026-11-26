# Two Cents onboarding

Product requirement recorded 2026-11-26. This is not a claim that the integrations or billing are shipped.

## 1. Choose a money source

- **Connect ether.fi.** Show a short guide: open ether.fi, review the Two Cents connection in the system browser, and approve with a passkey. Initial connection requests only **Balances**. A future spending-history feature may separately request **Transactions** after disclosure; **Cards** stays off unless a feature needs card metadata. Two Cents cannot move funds. A private standalone test successfully read `get_main_account` with `balances:read`, but no app integration is shipped and neither own-funds spendability nor pending authorizations are verified. With unverified, stale, incomplete, or credit-inclusive data, do not issue an affordability YES.
- **Add a public wallet address.** Explain supported chains/assets before entry. Paste an address only: no wallet login, signing, seed phrase, private key, or permissions. Show chain, asset, source and freshness. This is public on-chain data, not card purchase history or necessarily spendable cash. Disclose that a public address can identify its owner and goes to the selected chain data provider; do not send it to AI.
- **Try with demo data.** Let users skip the connection entirely. Label the profile synthetic and never silently substitute it for a real connection.

## 2. Choose how to use AI

- **Two Cents managed plan** — planned paid option. Until pricing, billing and availability are separately approved, show as unavailable or omit it. No charge, card collection, purchase link or obligation in onboarding.
- **Use my ChatGPT plan** — button: **Sign in with ChatGPT**. This is the [local ChatGPT-plan mode](TWO_CENTS_SIWC_SPEC.md), not an OpenAI API key and not a claim that every subscription qualifies. Explain that a qualifying plan's allowance or credits may be used. No private money data is sent: current scope is English synthetic checkout facts only, explicitly triggered by **Explain with ChatGPT**. Hide or disable until a real local sign-in and one synthetic response are verified. Do not put SIWC in the existing provider registry or expose it as hosted OAuth.
- **Continue without AI** — use on-device deterministic explanations with no account, payment or network dependency. The budget engine always determines the verdict.

## Shipping checks

Users can complete both steps using only demo data and on-device explanations. Guides distinguish planned options from connected ones and remain keyboard and touch accessible. Real-data eligibility, balance semantics, wallet support and live ChatGPT verification each need their own evidence before enabling the corresponding option. The independent Revolut testing requirement is unchanged.
