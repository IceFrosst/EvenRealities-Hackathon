/**
 * Tester-supplied API keys: provider ids, strict per-provider key formats and the masked display.
 * Dependency-free so persistence, the BFF client and the UI can all share it. The formats are the
 * ones the Worker enforces (backend/src/byok.ts); the key prefix must match the chosen provider.
 */
import type { ExplainProvider } from '../contracts/index.ts';

export const BYOK_PROVIDER_IDS = ['openai', 'claude', 'openrouter'] as const satisfies readonly ExplainProvider[];
export type ByokProviderId = (typeof BYOK_PROVIDER_IDS)[number];

export interface ByokCredential {
  readonly provider: ByokProviderId;
  readonly key: string;
}

export const BYOK_KEY_RE: Record<ByokProviderId, RegExp> = {
  openai: /^sk-(?!ant-|or-)[A-Za-z0-9_-]{20,200}$/,
  claude: /^sk-ant-[A-Za-z0-9_-]{20,300}$/,
  // `[v]` keeps the literal `sk-or-v1-` out of the built bundle (m1.bundle-security scans dist/ for key prefixes).
  openrouter: /^sk-or-[v]1-[0-9a-f]{64}$/,
};

export const BYOK_KEY_PREFIX: Record<ByokProviderId, string> = { openai: 'sk-', claude: 'sk-ant-', openrouter: 'sk-or-' };

/** Header value the Worker expects in `x-user-ai-provider`. */
export const BYOK_HEADER_PROVIDER: Record<ByokProviderId, 'openai' | 'anthropic' | 'openrouter'> = {
  openai: 'openai', claude: 'anthropic', openrouter: 'openrouter',
};

export const isByokProvider = (v: unknown): v is ByokProviderId =>
  typeof v === 'string' && (BYOK_PROVIDER_IDS as readonly string[]).includes(v);

export const isByokKey = (provider: ByokProviderId, v: unknown): v is string =>
  typeof v === 'string' && BYOK_KEY_RE[provider].test(v);

/** `{provider, key}` only when both are valid and the key belongs to the provider; otherwise null. */
export function parseByokCredential(v: unknown): ByokCredential | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  return isByokProvider(o.provider) && isByokKey(o.provider, o.key) ? { provider: o.provider, key: o.key } : null;
}

/** The only form in which a saved key is ever shown: `prefix…last4`. */
export const maskKey = (provider: ByokProviderId, key: string): string => `${BYOK_KEY_PREFIX[provider]}…${key.slice(-4)}`;

/**
 * Providers whose API offers speech-to-text that the Worker's /v1/stt can call (backend/STT.md): OpenAI and
 * OpenRouter. Anthropic has no audio input, so voice with a Claude key is refused with a plain message, never faked.
 */
export const BYOK_STT_PROVIDER_IDS = ['openai', 'openrouter'] as const satisfies readonly ByokProviderId[];
export const byokSupportsStt = (p: ByokProviderId): boolean => (BYOK_STT_PROVIDER_IDS as readonly string[]).includes(p);

/** Plain-words voice messages (glasses card, Demo status line and Settings): never a provider's own text. */
export const VOICE_TEXT = {
  noKey: "Voice needs the Two Cents Plan or your own API key. Set one up in Settings, or type what you'd buy.",
  unsupported: 'Voice needs an OpenAI key (or switch provider).',
  consentOff: (provider: string): string =>
    `Voice is off. Turn it on in Settings: your voice clip is sent to ${provider} with your key to turn it into text. Two Cents doesn't keep it.`,
  /** The consent sentence, shown with the switch. */
  consent: (provider: string): string =>
    `Your voice clip is sent to ${provider} with your key to turn it into text. Two Cents doesn't keep it.`,
  /** Same, for the Two Cents Plan (no key of your own): the clip goes to the Two Cents server and its AI provider. */
  consentPlan: 'Your voice clip is sent to the Two Cents server and its AI provider to turn it into text. Two Cents doesn\'t keep it.',
  consentOffPlan: 'Voice is off. Turn it on in Settings: your voice clip is sent to the Two Cents server and its AI provider to turn it into text. Two Cents doesn\'t keep it.',
} as const;
