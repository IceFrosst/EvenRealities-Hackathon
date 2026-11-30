// Pinned BYOK providers (Anthropic, OpenRouter): URLs, models, prices and the INTERPRET request/response adapters.
// Plain .mjs so the Worker (src/byok.ts, src/index.ts) AND scripts/eval-holdout.mjs use the identical request.
// Same system prompt, same user message and the same strict schema as the OpenAI route (src/shared/openai.mjs).
// Sources: backend/BYOK.md.
import {
  INTERPRET_MAX_OUTPUT_TOKENS, INTERPRET_SCHEMA, interpretSystemPrompt, interpretUserMessage,
  PERSONALISE_MAX_OUTPUT_TOKENS, PERSONALISE_SCHEMA, personaliseSystemPrompt, personaliseUserMessage,
} from './openai.mjs';

/** Pinned upstream URLs: one host per provider, constants only. */
export const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
export const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
/** From platform.claude.com "API versions" (latest listed version). */
export const ANTHROPIC_VERSION = '2026-10-21';
/** Pinned, fast and capable. OpenRouter slug: the user cannot choose. */
export const ANTHROPIC_MODEL = 'claude-haiku-5-5';
export const OPENROUTER_MODEL = 'openai/gpt-6-luna';
/**
 * The deciding /v1/afford call (OpenRouter): measured on the afford eval (tools/afford-eval/COMPARISON.md) at 81% on the hard subset,
 * 0 wrong YES, p50 3.3 s / p95 4.5 s, so too slow for the 3.5 s interpret budget, which stays on OPENROUTER_MODEL (luna).
 */
export const OPENROUTER_AFFORD_MODEL = 'openai/gpt-6.1-terra';
/** No hidden reasoning: keeps latency and cost low (OpenRouter unified `reasoning` parameter). */
export const OPENROUTER_REASONING = { effort: 'none' };
/** OpenRouter adds a routing hop: measured ~1.5-2.0 s end to end for gpt-6-luna, so the interpret call gets 3.5 s. */
export const OPENROUTER_INTERPRET_TIMEOUT_MS = 3500;

/** USD per 1M tokens {input, output} per provider: the prices pinned in BYOK.md (used only by the eval spend estimate). */
export const PRICES_USD_PER_M = {
  openai: { input: 0.10, output: 0.50 },
  anthropic: { input: 0.10, output: 0.50 },
  openrouter: { input: 0.10, output: 0.50 },
};
/** USD per 1M tokens for the OpenRouter afford model (separate from the luna price above). */
export const AFFORD_PRICE_USD_PER_M = { input: 1.0, output: 5.0 };

/**
 * Anthropic Messages + structured outputs: `output_config.format = {type:'json_schema', schema}` (GA, no beta header;
 * https://platform.claude.com/docs/en/build-with-claude/structured-outputs). Thinking stays disabled.
 */
export function buildAnthropicInterpret(input) {
  return {
    model: ANTHROPIC_MODEL,
    max_tokens: INTERPRET_MAX_OUTPUT_TOKENS,
    system: interpretSystemPrompt(input.homeCurrency ?? 'EUR'),
    messages: [{ role: 'user', content: interpretUserMessage(input) }],
    thinking: { type: 'disabled' },
    output_config: { format: { type: 'json_schema', schema: INTERPRET_SCHEMA } },
  };
}

/**
 * OpenRouter chat completions + `response_format: json_schema` (strict). `provider.require_parameters` makes OpenRouter
 * route only to a backend that supports response_format, so the schema is never silently ignored
 * (https://openrouter.ai/docs/guides/features/structured-outputs).
 */
export function buildOpenRouterInterpret(input) {
  return {
    model: OPENROUTER_MODEL,
    max_tokens: INTERPRET_MAX_OUTPUT_TOKENS,
    stream: false,
    messages: [
      { role: 'system', content: interpretSystemPrompt(input.homeCurrency ?? 'EUR') },
      { role: 'user', content: interpretUserMessage(input) },
    ],
    response_format: { type: 'json_schema', json_schema: { name: 'interpretation', strict: true, schema: INTERPRET_SCHEMA } },
    reasoning: OPENROUTER_REASONING,
    provider: { require_parameters: true },
  };
}

/** /v1/personalise on Anthropic: same pinned model/URL/thinking policy as interpret, own prompt and strict schema. */
export function buildAnthropicPersonalise(input) {
  return {
    model: ANTHROPIC_MODEL,
    max_tokens: PERSONALISE_MAX_OUTPUT_TOKENS,
    system: personaliseSystemPrompt(input.homeCurrency ?? 'EUR'),
    messages: [{ role: 'user', content: personaliseUserMessage(input) }],
    thinking: { type: 'disabled' },
    output_config: { format: { type: 'json_schema', schema: PERSONALISE_SCHEMA } },
  };
}

/** /v1/personalise on OpenRouter: same pinned model/routing policy as interpret, own prompt and strict schema. */
export function buildOpenRouterPersonalise(input) {
  return {
    model: OPENROUTER_MODEL,
    max_tokens: PERSONALISE_MAX_OUTPUT_TOKENS,
    stream: false,
    messages: [
      { role: 'system', content: personaliseSystemPrompt(input.homeCurrency ?? 'EUR') },
      { role: 'user', content: personaliseUserMessage(input) },
    ],
    response_format: { type: 'json_schema', json_schema: { name: 'personalise_change', strict: true, schema: PERSONALISE_SCHEMA } },
    reasoning: OPENROUTER_REASONING,
    provider: { require_parameters: true },
  };
}

/** Anthropic reply text of a structured-output call. Null when refused/truncated or empty. */
export function extractAnthropicJsonText(payload) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.content)) return null;
  if (payload.stop_reason === 'max_tokens' || payload.stop_reason === 'refusal') return null;
  const parts = [];
  for (const b of payload.content) if (b && b.type === 'text' && typeof b.text === 'string') parts.push(b.text);
  return parts.length ? parts.join('') : null;
}

/** OpenRouter reply text. Null when truncated (finish_reason length) or empty. */
export function extractOpenRouterJsonText(payload) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.choices)) return null;
  const c = payload.choices[0];
  if (!c || c.finish_reason === 'length' || typeof c.message?.content !== 'string') return null;
  return c.message.content;
}
