# Bring your own key (BYOK) for explanations

Testers can paste their own **OpenAI**, **Claude (Anthropic)** or **OpenRouter** API key in the phone app
(Settings > Explanation style > Explain with AI). The key is encrypted on the phone and sent only as request
headers to this Worker's `/v1/explain`; the Worker uses it for exactly one upstream call and forgets it.
It is never logged, stored or echoed. Code: `src/byok.ts`, `src/index.ts` (`handleExplain`).

## Worker contract

| Header | Value |
| --- | --- |
| `x-user-ai-provider` | `openai` \| `anthropic` \| `openrouter` |
| `x-user-ai-key` | the tester's key |
| `x-user-openai-key` | legacy alias for provider `openai` (cannot be combined with the two headers above) |

- Key formats (strict, anchored; the prefix must match the declared provider, otherwise `400 invalid_request`
  with no upstream call):
  - openai: `^sk-(?!ant-|or-)[A-Za-z0-9_-]{20,200}$`
  - anthropic: `^sk-ant-[A-Za-z0-9_-]{20,300}$`
  - openrouter: `^sk-or-v1-[0-9a-f]{64}$`
- The body's `provider` must be the matching contract name: `openai`, `claude` (for anthropic), `openrouter`;
  otherwise `400`. Without BYOK headers only the server's OpenAI route exists (unchanged).
- One host per provider, constants in `src/byok.ts` / `src/shared/openai.mjs`. Nothing from the request reaches a
  URL, a model id or any other upstream header. `redirect: 'manual'`, 2.5 s timeout (OpenAI route: 2 s, as before).
- BYOK requests skip the daily cap and the server key; the per-IP rate limiter still runs.
- `/v1/interpret` stays OpenAI-only: Anthropic/OpenRouter keys get `400 {"error":"provider_unsupported"}`.
- Errors, same for every provider (only when a tester key was used): upstream 401/403 → `401 key_rejected`;
  429 or 402 (credits/billing) → `429 key_quota`; anything else → `502 upstream_error`.
  (Anthropic can also return 400 when a spend limit is reached; its docs say not to match messages, so that
  stays a 502 and the app shows its quiet fallback.)
- Output: plain text for Anthropic/OpenRouter (max_tokens 200, no tools), then the same guard as OpenAI:
  non-empty, ≤ 600 chars, `explainTextAllowed` (closed-world currency/script guard). A truncated reply
  (`stop_reason: max_tokens` / `finish_reason: length`) is rejected. The app then applies its own
  `acceptExplanationText` before showing anything.
- CORS allow-headers: `content-type, authorization, x-user-openai-key, x-user-ai-provider, x-user-ai-key`.

## Adapter (explain prompt → provider format)

`buildExplainRequest` (`src/shared/openai.mjs`) is the single source of the prompt: a system text and a user
message with the facts between `<<<FACTS_START>>>`/`<<<FACTS_END>>>`. `plainPrompt()` in `src/byok.ts` reuses
both unchanged except two sentences: "Output only the JSON object required by the schema." becomes "Output only
the explanation as plain text …", and "under 300 characters" becomes "under 160 characters" (the app's text cap).

- Anthropic: `{model, max_tokens: 200, system: <string>, messages: [{role: 'user', content: <facts msg>}], thinking: {type: 'disabled'}}`.
  Reply: concatenation of `content[].text` blocks of `type: "text"`.
- OpenRouter: `{model, max_tokens: 200, stream: false, messages: [{role: 'system', …}, {role: 'user', …}]}`.
  Reply: `choices[0].message.content`.

## Verified against the official docs (read 2026-11-26)

### Anthropic (Claude API)
- Endpoint `POST https://api.anthropic.com/v1/messages`: <https://platform.claude.com/docs/en/api/messages/create>
  (docs.claude.com redirects here).
- Headers: <https://platform.claude.com/docs/en/api/overview> ("Authentication" table): `x-api-key` (API key; the
  page lists it as the "legacy fallback for `Authorization`, still supported"), `anthropic-version` (required),
  `content-type: application/json`. We use `x-api-key` as the owner specified; `Authorization: Bearer` is the
  documented alternative if `x-api-key` is ever dropped.
- Version string `anthropic-version: 2026-10-21`: latest in <https://platform.claude.com/docs/en/api/versioning>
  ("recommends using the latest API version"). That version removes `temperature`/`top_p`/`top_k` (we send none).
- Key prefix `sk-ant-` (`sk-ant-api03-…` in the examples): <https://platform.claude.com/docs/en/manage-claude/authentication>.
- Response: `content: [{type: "text", text}]`, `stop_reason` (`end_turn`, `max_tokens`, …) on the create-message
  page. System prompt is a top-level `system` string or text blocks; `messages` is `[{role, content}]`.
- Errors <https://platform.claude.com/docs/en/api/errors>: 401 authentication_error, 402 billing_error,
  403 permission_error, 429 rate_limit_error (also the monthly spend cap), 400 invalid_request_error (also used when a
  workspace spend limit is reached), 500/504/529 transient.
- Model: **`claude-haiku-5-5`** (Claude Haiku 5.5, "fastest", $0.10 / $0.50 per MTok, the cheapest current model):
  <https://platform.claude.com/docs/en/about-claude/models/overview> and
  <https://platform.claude.com/docs/en/models/haiku-5-5/overview>. Haiku 5.5 has adaptive thinking on by default
  and accepts `thinking: {type: "disabled"}` at default effort
  (<https://platform.claude.com/docs/en/build-with-claude/thinking>), so the 200-token budget goes to the answer.

### OpenRouter
- Endpoint `POST https://openrouter.ai/api/v1/chat/completions`: <https://openrouter.ai/docs/api-reference/overview>
  and <https://openrouter.ai/docs/api-reference/chat-completion>.
- Auth: `Authorization: Bearer <key>`; optional `HTTP-Referer` and `X-Title` (`X-OpenRouter-Title` is the newer name;
  the overview says "`X-Title` also accepted"): <https://openrouter.ai/docs/api-reference/authentication>.
  `HTTP-Referer` is the constant `OPENROUTER_REFERER` in `src/byok.ts` (**placeholder `https://two-cents.app`: set the
  real public URL**); it is attribution only.
- Key format `sk-or-v1-` + 64 lowercase hex characters (73 total): same authentication page.
- Response `choices[0].message.content`, `finish_reason` (`stop`, `length`, …): chat-completion reference.
- Errors <https://openrouter.ai/docs/api-reference/errors>: 401 invalid credentials, 402 insufficient credits,
  403 forbidden (permissions/guardrail/moderation), 429 rate limited.
- Model slug **`google/gemini-2.5-flash-lite`** ($0.10 in / $0.40 out per MTok, `max_tokens` supported; a
  non-thinking-by-default model so the 200 tokens are answer tokens). Verified in the public catalogue
  <https://openrouter.ai/api/v1/models> (read-only listing, `id`, `pricing`, `supported_parameters`) and
  <https://openrouter.ai/google/gemini-2.5-flash-lite>. `anthropic/claude-haiku-5.5` ($0.10/$0.50) is the listed
  alternative. The user cannot choose a model.

### OpenAI (unchanged)
Endpoint `https://api.openai.com/v1/responses`, bearer key, model `gpt-6-luna` (see `src/shared/openai.mjs`); not
re-verified in this change.

## Not verified live
No live provider call was made (no keys). Everything above is from the docs and from fake-fetch tests
(`test/byok.test.ts`, `test/byok.providers.test.ts`). First real use should be a Test key click per provider.
