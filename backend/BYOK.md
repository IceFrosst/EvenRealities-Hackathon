# Bring your own key (BYOK): explanations AND reading what you say

Testers can paste their own **OpenAI**, **Claude (Anthropic)** or **OpenRouter** API key in the phone app
(Settings > Explanation style > Explain with AI). The key is encrypted on the phone and sent only as request
headers to this Worker's `/v1/explain` and `/v1/interpret`; the Worker uses it for exactly one upstream call per request and forgets it.
Whichever key the tester brings powers BOTH the explanation and the interpretation of the spoken purchase (no provider is explanation-only).
It is never logged, stored or echoed. Code: `src/byok.ts`, `src/index.ts` (`handleExplain`).

## Financial-egress policy (decision)

- **Interpretation** (`/v1/interpret`) never sends snapshot amounts: only transcript, locale, home currency and allowed category ids.
- **Explanations** send verified facts (amount, category, safe-spend before/after, shortfalls, goal impact) to a model ONLY while
  the snapshot is sample/synthetic data. With any live source (ether.fi, wallet; the labelled sample ether.fi account included)
  the explanation stays on the device (local template); no explain request is made. Enforced in the phone
  (`planExplanation` in `pocketcap/src/shell/checkoutSession.ts`, tested for all three providers in `pocketcap/tests/byok.test.ts`)
  and stated in Settings (Explanation style).
- A BYOK interpretation that comes back after the state changed is re-evaluated on the current snapshot (currency check repeated);
  it is never published with an old evaluation.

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
- BYOK requests skip the server key and the OpenAI daily cap (the tester pays), but are not free for Worker resources:
  the normal per-IP rate limiter still runs, and then EITHER a separate per-IP limiter (optional binding
  `BYOK_RATE_LIMITER`, used when present) OR, by default, a separate generous daily counter `byok` in `DailyCap`
  (`BYOK_DAILY_CAP`, default 20000/day, independent of the openai/etherfi/connect/fx counters; 429 `daily_cap_reached` when
  spent, fails closed with 503 when neither is available). This bounds Worker/upstream-call volume from random well-formed keys
  (a key is only syntax-checked here, not authenticated). It is a resource bound, not a spend bound.
- `/v1/interpret` works for all three providers (see "Interpretation" below); `provider_unsupported` no longer exists.
- Errors, same for every provider (only when a tester key was used): upstream 401/403 → `401 key_rejected`;
  429 or 402 (credits/billing) → `429 key_quota`; anything else → `502 upstream_error`.
  (Anthropic can also return 400 when a spend limit is reached; its docs say not to match messages, so that
  stays a 502 and the app shows its quiet fallback.)
- Output: plain text for Anthropic/OpenRouter (max_tokens 200, no tools), then the same guard as OpenAI:
  non-empty, ≤ 600 chars, `explainTextAllowed` (closed-world currency/script guard). A truncated reply
  (`stop_reason: max_tokens` / `finish_reason: length`) is rejected. The app then applies its own
  `acceptExplanationText` before showing anything.
- CORS allow-headers: `content-type, authorization, x-user-openai-key, x-user-ai-provider, x-user-ai-key`.

## Interpretation (`/v1/interpret`, all three providers)

Same body (`locale`, `transcript`, `allowedCategoryIds`, `userCategoryCorrections`, optional `homeCurrency`), same key headers,
same key-format checks, same error mapping (`key_rejected` / `key_quota` / 502 `upstream_error`, 504 `upstream_timeout`),
same 2 s upstream timeout, 256 KB response cap, `redirect: 'manual'`, per-IP limiter; BYOK skips the OpenAI daily cap and the server key but uses the BYOK limiter/counter above.
Never a budget, balance or verdict: only the transcript, locale, home currency and allowed category ids are sent.
The request comes from `src/shared/providers.mjs` (also used by `scripts/eval-holdout.mjs`), reusing `interpretSystemPrompt`,
`interpretUserMessage` and `INTERPRET_SCHEMA` from `src/shared/openai.mjs` unchanged. Every provider's reply goes through the
same `normalizeInterpretation`. A reply that is unparseable, whose 2xx body is not JSON or exceeds the 256 KB cap, or that fails it is `502 {"error":"invalid_output"}`: the model answered
but the output is unusable, so the phone CLARIFIES (it must not fall back to the local parser). Any other failure is a transport
error and the phone falls back to the local parser (ADR: validation failure → CLARIFY; transport error/timeout → Arm A).

| Provider | Structured-output mechanism | Request |
| --- | --- | --- |
| OpenAI | Responses API `text.format` json_schema, strict (unchanged) | `gpt-6-luna`, reasoning none |
| Anthropic | **JSON outputs**: `output_config.format = {type:'json_schema', schema}` (GA, no beta header; the old `output_format` param is deprecated). Chosen over forced-tool `tool_choice` because it is the documented constrained-decoding feature for "JSON in a specific format"; strict tool use is the tool-input variant. | `claude-haiku-5-5`, `max_tokens 200`, `thinking: {type:'disabled'}`, no tools |
| OpenRouter | `response_format: {type:'json_schema', json_schema:{name, strict:true, schema}}` plus `provider.require_parameters: true` (route only to backends that honour it) | `google/gemini-2.5-flash-lite`, `max_tokens 200`, `stream:false` |

Docs: <https://platform.claude.com/docs/en/build-with-claude/structured-outputs> (read 2026-11-26: `output_config.format`, supported
`anyOf` for nullables when `anyOf` is not mixed with `type`, `additionalProperties:false`, `stop_reason` `refusal`/`max_tokens` may
break the schema → treated as unusable); <https://openrouter.ai/docs/guides/features/structured-outputs>. OpenRouter model
metadata (`/api/v1/models`, read 2026-11-26): `google/gemini-2.5-flash-lite` lists `response_format` and `structured_outputs` in
`supported_parameters`, so the pinned model stays ($0.10 in / $0.40 out). `anthropic/claude-haiku-5.5` also lists both.
Caveat: Anthropic and Gemini do not guarantee enum casing, and the Gemini backend's JSON-schema subset was not tested live; any
deviation fails `normalizeInterpretation` → 502 `invalid_output` → CLARIFY (safe, never a wrong amount).

### Eval per provider (never run by the agent)
`USER_AI_KEY=… node scripts/eval-holdout.mjs --provider openai|anthropic|openrouter --live [--max-spend 0.50] [--out …]`
(key only from the env var `USER_AI_KEY`, never printed). Dry run (no `--live`) prints the plan and a worst-case cost from the
prices pinned here (OpenAI $0.10/$0.50, Anthropic $0.10/$0.50, OpenRouter $0.10/$0.40 per MTok in/out) and refuses.
Predictions use the harness format, so each file scores with `tools/matcher-ab-phase2/tools/score.mjs`.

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

## Speech to text
`POST /v1/stt` uses the same `x-user-ai-provider` / `x-user-ai-key` headers and key validation for OpenAI and OpenRouter (Anthropic has no
audio input: `400 provider_unsupported`). Pinned URLs, models, formats, the OFF-by-default server-key flag and the open risks are in [STT.md](./STT.md).
