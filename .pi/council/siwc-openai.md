**Recommendation: conditional go for a local-only, explicitly enabled adapter—not a replacement for deterministic explanations.** Public-source eligibility and session-only registration lifecycle remain unresolved. No implementation or account actions were performed.

**Artifact limitation:** I cannot write the requested `siwc-openai.md`: this session exposes no file-writing tool, and the reviewer instructions prohibit saving files. Findings follow for the parent to place at the authoritative path.

## 1. Recommended design

### Verified provider contract

Current official documentation establishes:

- Eligible Plus/Pro users can authorize open-source clients without an API key or client secret. Identity-only sign-in does **not** authorize inference. [Quickstart](https://developers.openai.com/siwc/quickstart)
- Documentation covers open-source and locally hosted apps; paid or remotely hosted offerings are directed to an interest form. This is not blanket hosted approval. [Overview](https://developers.openai.com/siwc/token-sharing-open-source)
- Initial registration uses `dynamic_agent_client`; token exchange uses the **issued** client ID. Authorization requires fresh state, nonce and S256 PKCE, followed by signature/issuer/audience/expiry/nonce validation and granted-scope checks. [Sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)
- Inference uses `POST https://api.openai.com/v1/responses`, with `store:false`, `stream:true`, an account-available model, and success only after `response.completed`. Partial output can precede a usage-limit failure. [Inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)

### Smallest safe architecture

1. Leave default and mock entry points unchanged. Enable a separate local backend/provider mode explicitly; absence of configuration means no authentication or inference traffic.
2. Render the deterministic verdict and existing on-device explanation immediately. Provide a separate, English panel-only explanation action after browser consent and clear disclosure that requests consume the owner’s ChatGPT plan/credits.
3. Keep OAuth credentials exclusively in backend memory. The UI receives only coarse connection status and validated explanation content—not tokens, identity claims or authorization URLs.
4. Start the `127.0.0.1` callback listener **before** opening the system browser. Use the exact redirect URI in authorization and exchange; documentation forbids substituting `localhost`. Only the port may change between attempts.
5. Serialize authentication attempts. Reject stale, replayed, ambiguous or mismatched callbacks. Verify ID tokens with a maintained OIDC/JWT library, not handwritten cryptography.
6. Backend derives outbound facts from the existing synthetic session and existing allowlist. Do not trust a UI-supplied arbitrary facts object. Never attach identity, transcript, additional budgets, tools or conversation history.
7. Use the current strict explanation contract and output guard. Buffer the stream privately; publish only after terminal completion and validation. Keep partial or rejected text invisible.
8. Bind each request to immutable session revision, purchase and authentication generation. Cancel/discard results after purchase change, Save, disconnect or timeout. The explanation adapter has no money-write capability.

**Lifecycle caveat:** documentation requires a stable persisted host ID and reuse of issued registrations. Persisting a noncredential UUID host ID is compatible with memory-only tokens. However, retaining account/client mapping without durable identity storage needs a decision; repeatedly registering on every restart is not a documented substitute.

## 2. Rejected alternatives

- **LLM arithmetic or verdict selection:** unnecessary nondeterminism; a fluent explanation cannot establish exact financial correctness.
- **Direct browser/webview OAuth-token inference:** exposes credentials and expands the security boundary.
- **Codex app-server:** unnecessary process, tool and history machinery for one bounded explanation.
- **Visible streamed prose:** unsafe because apparently valid deltas can terminate in failure.
- **Automatic retries, alternate endpoints or paid-key fallback:** potentially duplicate consumption and violate the explicit route/consent boundary.
- **Mandatory durable token files:** conflicts with the requested security posture; documentation examples showing credential files do not establish that plaintext persistence is necessary.

## 3. Quantitative constraints and failure modes

### Financial correctness

Use integer euro cents. Require `Number.isSafeInteger` for every relevant operand **and intermediate result**, plus existing domain bounds. JavaScript’s maximum safe integer is \(2^{53}-1\); exact-cent safety is lost if inputs are first parsed through rounded binary-float euro arithmetic.

Preserve existing formulas, comparison boundaries and rounding rules. No formulas were supplied, so their correctness cannot be independently attested. Test equality boundaries and one-cent differences explicitly.

Prefer explanations that select verified fact identifiers or reuse exact preformatted amounts. Free-form prose cannot be proven semantically faithful by schema validation alone. Deterministic rendering remains preferable wherever exact numerical statements are required.

### Latency and consumption

Proposed engineering limits—not provider guarantees:

- Zero network dependency on verdict/Save paths.
- One concurrent explanation request.
- Eight-second end-to-end explanation deadline.
- A bounded response buffer, for example 16 KiB, and the existing contract’s smaller display limit.
- No automatic inference retry; another explicit owner action is required.

The preview currently **rejects `max_output_tokens`**, along with `temperature` and several ordinary Responses fields. A short prompt and client abort therefore do **not** establish a hard generation-token or quota ceiling. A byte cap bounds local memory, not provider-side consumption. [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)

No verified fixed per-request euro price or latency guarantee applies here. Describe usage as consuming plan allowance or available credits, not “free.” Plus users share a five-hour allowance across participating apps; do not invent a remaining balance or reset time. [Sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions)

Important failures include:

- Terminal failure after valid-looking text.
- Unsupported request fields copied from generic API examples.
- Quota exhaustion, policy denial, expired credentials and malformed error bodies.
- Late completion replacing an explanation for a different purchase.
- Loopback CSRF/DNS-rebinding attacks: require exact allowed Host/Origin checks and protected control endpoints; callback security relies on pending state/PKCE.
- Backend logs, exception serialization, crash dumps or environment inspection leaking credentials. “Memory-only” is not absolute secrecy or guaranteed zeroization.

## 4. Unresolved assumptions and blockers

1. **“Open-source-in-intent” is not confirmed eligibility.** The reviewed pages do not settle whether unpublished source qualifies. Publish appropriately licensed source or obtain provider clarification before claiming policy compliance.
2. **Session-only operation needs lifecycle clarification.** Documentation describes retained identity/client registrations and protected token storage; it does not explicitly document this stripped-down restart model.
3. **WSL/system-browser loopback is unverified.** A Windows browser’s `127.0.0.1` must reach the actual listener. Test on the owner’s machine; never fix failure by binding publicly or introducing remote callbacks.
4. Existing allowlist, numerical ranges, schema and output guard were supplied only descriptively, not inspected.
5. Disconnect is not immediately observable remotely: documentation says there is no current disconnect notification. Stop on local disconnect immediately and on confirmed provider invalidation when observed. [Errors](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery)

## 5. Testable acceptance assertions

Offline deterministic tests should establish:

- Default build emits no auth/model/inference requests; existing mock fixtures remain unchanged.
- Auth absence, denial, missing permission and every provider failure preserve identical verdict, cents and Save behavior.
- Callback matrix rejects wrong/missing state, duplicate parameters, replay, expired attempt, wrong path, missing issued ID, returning-client mismatch and invalid ID-token claims/signature.
- Outbound requests contain only existing allowlisted facts and supported fields; destination and method are fixed.
- Fragmented SSE, oversized output, malformed JSON, refusal, `response.failed`, `response.incomplete`, timeout and EOF without completion never publish AI text.
- Race tests discard results after session change, Save, timeout or disconnect.
- No credential appears in UI/device messages, URLs returned to the UI, logs, browser storage or filesystem writes.
- Disconnect aborts work and clears local credentials. Attempt documented refresh-session revocation; if unconfirmed, report that honestly rather than claiming remote logout.
- Money invariants remain unchanged under arbitrary explanation content.

**Separate owner-only smoke:** after explicit interactive consent, verify actual eligibility, system-browser callback, model discovery, one completed allowlisted request, validated panel output, and disconnect. No agent login or live usage belongs in automated acceptance.