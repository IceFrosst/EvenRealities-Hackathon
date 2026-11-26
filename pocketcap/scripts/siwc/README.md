# SIWC boundary foundations — incomplete, offline only

This directory is **not an enabled integration**. There is no `dev:chatgpt` command,
listener, authorization URL generator, token exchange, provider transport or UI wiring.
Do not interpret the offline tests as evidence of successful live sign-in or inference.
Default, mock, speech and device paths do not import these server-only primitives.

`boundary.ts` supplies an exact IPv4 mutation predicate, single-use expiring callback
parser, PKCE/state/nonce generation, static callback response metadata, and a generation
fence. Callers must still enforce request limits while reading bytes (not merely trust a
reported length), raw header uniqueness, fixed listener binding, no CORS and response
headers. These helpers alone are not a functioning or audited HTTP boundary.

Run `npm --prefix pocketcap run test:siwc` for the five deterministic offline tests.
They perform no outbound calls, create no credentials and write no files.

The accepted full design is in `docs/research/TWO_CENTS_SIWC_SPEC.md`. Future work
must implement and review all of that design before enabling this mode, including
JOSE validation, consent and scopes, bounded completed Responses streaming, strict
synthetic egress, terminal-only owner link, safe noncredential config, revocation and
expiry, and explicit per-result UI with stale-result fencing. The callback's `oaiapp_`
format restriction is conservative and needs confirmation against the preview before
provider integration; the official guide gives it as an example, not a formal grammar.

Official registration guide inspected:
https://developers.openai.com/siwc/token-sharing-open-source/sign-in
It specifies a public client, S256, nonce, state, exact IPv4 callback and the issued
client ID for exchange. The other required provider guides have not been verified in
this implementation pass. No model or inference endpoint contract is implemented.

Live use remains untested and disabled. Eligibility, private/local distribution terms,
plan/region availability, and same-OS system-browser loopback (particularly WSL) remain
owner verification questions. No account-existence or live-integration claim is made.
