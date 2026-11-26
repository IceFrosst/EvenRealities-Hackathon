/**
 * Bring-your-own-key (BYOK) providers for /v1/explain. Sources: backend/BYOK.md.
 *
 * Security shape: the tester's key is read from a request header, validated against a strict per-provider
 * regex whose prefix must match the declared provider, and used as the credential for exactly ONE call to
 * the provider's pinned URL below. Nothing user-controlled reaches a URL, a model id or any other header.
 * Keys are never logged, stored or echoed.
 */
import { buildExplainRequest } from './shared/openai.mjs';

export type ByokProvider = 'openai' | 'anthropic' | 'openrouter';
/** The `provider` field in the /v1/explain body (contract name) for each BYOK provider. */
export type BodyProvider = 'openai' | 'claude' | 'openrouter';

export const BYOK_PROVIDERS = ['openai', 'anthropic', 'openrouter'] as const;

export const BODY_PROVIDER: Record<ByokProvider, BodyProvider> = {
  openai: 'openai', anthropic: 'claude', openrouter: 'openrouter',
};

/** Strict key formats. The prefix is part of each regex, so a key can only ever match its own provider. */
export const KEY_RE: Record<ByokProvider, RegExp> = {
  openai: /^sk-(?!ant-|or-)[A-Za-z0-9_-]{20,200}$/,
  anthropic: /^sk-ant-[A-Za-z0-9_-]{20,300}$/,
  // docs: `sk-or-v1-` followed by 64 lowercase hex characters (73 characters in total).
  openrouter: /^sk-or-v1-[0-9a-f]{64}$/,
};

/** Pinned upstream URLs: one host per provider, constants only. */
export const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
export const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
/** From docs.claude.com "API versions" (latest listed version). */
export const ANTHROPIC_VERSION = '2026-10-21';
/** Pinned, small and cheap. OpenRouter slug: the user cannot choose. See BYOK.md for the sources. */
export const ANTHROPIC_MODEL = 'claude-haiku-5-5';
export const OPENROUTER_MODEL = 'google/gemini-2.5-flash-lite';
/** Optional OpenRouter attribution headers (constants; owner may replace the referer with the public app URL). */
export const OPENROUTER_REFERER = 'https://two-cents.app';
export const OPENROUTER_TITLE = 'Two Cents';
export const PLAIN_MAX_TOKENS = 200;
export const PLAIN_UPSTREAM_TIMEOUT_MS = 2500;

export interface UserAi { readonly provider: ByokProvider; readonly key: string }

/**
 * Reads the BYOK headers. null = none; false = malformed (caller returns 400).
 * `x-user-ai-provider` + `x-user-ai-key`, or the legacy `x-user-openai-key` alias (provider openai).
 * Mixing the alias with the new headers, a provider without a key, or a key without a provider are all malformed.
 */
export function readUserAi(headers: Headers): UserAi | null | false {
  const legacy = headers.get('x-user-openai-key');
  const prov = headers.get('x-user-ai-provider');
  const key = headers.get('x-user-ai-key');
  if (legacy === null && prov === null && key === null) return null;
  let provider: string | null;
  let k: string | null;
  if (legacy !== null) {
    if (prov !== null || key !== null) return false;
    provider = 'openai';
    k = legacy;
  } else {
    provider = prov;
    k = key;
  }
  if (provider === null || k === null) return false;
  if (!(BYOK_PROVIDERS as readonly string[]).includes(provider)) return false;
  const p = provider as ByokProvider;
  return KEY_RE[p].test(k) ? { provider: p, key: k } : false;
}

/** Plain-text variant of the shared explain prompt (system text + facts), keeping every other rule. */
function plainPrompt(locale: string, facts: unknown): { system: string; user: string } {
  const base = buildExplainRequest(locale, facts as never) as { input: Array<{ role: string; content: string }> };
  const system0 = base.input[0]!.content;
  const user = base.input[1]!.content;
  const system = system0
    .replace('Output only the JSON object required by the schema.', 'Output only the explanation as plain text: no JSON, no markdown, no quotation marks, no preamble.')
    .replace('under 300 characters', 'under 160 characters');
  return { system, user };
}

/** Anthropic Messages request: system string + one user message, no tools, thinking off, plain text out. */
export function buildAnthropicExplain(locale: string, facts: unknown): Record<string, unknown> {
  const { system, user } = plainPrompt(locale, facts);
  return {
    model: ANTHROPIC_MODEL,
    max_tokens: PLAIN_MAX_TOKENS,
    system,
    messages: [{ role: 'user', content: user }],
    thinking: { type: 'disabled' },
  };
}

/** OpenRouter chat-completions request: system + user messages, no tools, plain text out. */
export function buildOpenRouterExplain(locale: string, facts: unknown): Record<string, unknown> {
  const { system, user } = plainPrompt(locale, facts);
  return {
    model: OPENROUTER_MODEL,
    max_tokens: PLAIN_MAX_TOKENS,
    stream: false,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
  };
}

/** Anthropic reply: join the `text` blocks. Null when truncated (stop_reason max_tokens) or empty. */
export function extractAnthropicText(payload: unknown): string | null {
  const p = payload as { content?: unknown; stop_reason?: unknown } | null;
  if (!p || typeof p !== 'object' || !Array.isArray(p.content) || p.stop_reason === 'max_tokens') return null;
  const parts: string[] = [];
  for (const b of p.content as Array<{ type?: unknown; text?: unknown }>) {
    if (b && b.type === 'text' && typeof b.text === 'string') parts.push(b.text);
  }
  return parts.length ? parts.join('') : null;
}

/** OpenRouter reply: choices[0].message.content as a string. Null when truncated (finish_reason length) or empty. */
export function extractOpenRouterText(payload: unknown): string | null {
  const p = payload as { choices?: unknown } | null;
  if (!p || typeof p !== 'object' || !Array.isArray(p.choices)) return null;
  const c = p.choices[0] as { finish_reason?: unknown; message?: { content?: unknown } } | undefined;
  if (!c || c.finish_reason === 'length' || typeof c.message?.content !== 'string') return null;
  return c.message.content;
}

/** Upstream status -> our error. The same codes for every provider. */
export function mapUpstreamStatus(status: number): { status: number; error: 'key_rejected' | 'key_quota' | 'upstream_error' } {
  if (status === 401 || status === 403) return { status: 401, error: 'key_rejected' };
  if (status === 429 || status === 402) return { status: 429, error: 'key_quota' };
  return { status: 502, error: 'upstream_error' };
}
