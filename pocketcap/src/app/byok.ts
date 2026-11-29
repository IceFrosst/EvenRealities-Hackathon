/**
 * Bring your own API key (testers): OpenAI, Claude (Anthropic) or OpenRouter. The key is kept ENCRYPTED
 * on this phone (persistence.ts, a separate field of the same AES-GCM document) and is sent nowhere except
 * our same-origin /v1/explain and /v1/interpret as the `x-user-ai-provider` / `x-user-ai-key` headers, for the
 * explanations and for reading the spoken purchase (the amount is always checked on the phone). "Test key" sends one tiny explain request with fixed sample facts (never real balances).
 */
import { BffClientError, type ExplainClient } from '../bff/index.ts';
import { validateExplainRequest, validateExplainResponse, type VerifiedFactsPayload } from '../contracts/index.ts';
import { acceptExplanationText } from '../checkout/guard.ts';
import {
  BYOK_KEY_PREFIX, BYOK_PROVIDER_IDS, VOICE_TEXT, byokSupportsStt, isByokKey, isByokProvider, maskKey, type ByokCredential, type ByokProviderId,
} from './byokKeys.ts';

export { VOICE_TEXT, byokSupportsStt };
export { BYOK_KEY_PREFIX, BYOK_PROVIDER_IDS, isByokKey, isByokProvider, maskKey };
export type { ByokCredential, ByokProviderId };

/** Picker labels (neutral, no model names) and the account name used in the billing sentence. */
export const BYOK_PROVIDER_LABEL: Record<ByokProviderId, string> = {
  openai: 'OpenAI', claude: 'Claude (Anthropic)', openrouter: 'OpenRouter',
};
export const BYOK_BILLING_NAME: Record<ByokProviderId, string> = { openai: 'OpenAI', claude: 'Anthropic', openrouter: 'OpenRouter' };

const KEY_ROW: Record<ByokProviderId, string> = {
  openai: 'Your OpenAI API key', claude: 'Your Anthropic API key', openrouter: 'Your OpenRouter API key',
};

export const BYOK_COPY = {
  title: 'Your own API key',
  providerLabel: 'Provider',
  row: (p: ByokProviderId): string => KEY_ROW[p],
  placeholder: (p: ByokProviderId): string => `${BYOK_KEY_PREFIX[p]}…`,
  privacy: (p: ByokProviderId): string =>
    `Your key stays encrypted on this phone. Two Cents passes it to ${BYOK_BILLING_NAME[p]} for each explanation and each purchase it reads, and never stores it on a server. Usage is billed to your ${BYOK_BILLING_NAME[p]} account.`,
  /** One line, shown with the key: the same key also reads the spoken purchase. */
  interpret: (p: ByokProviderId): string =>
    `Your ${BYOK_BILLING_NAME[p]} key also reads what you say on the glasses; Two Cents still checks every amount itself.`,
  /** The section line above the AI options: the verdict is never the model's. */
  sectionNote: 'The yes or no always comes from your numbers. Choose the Two Cents Plan or your own API key: the AI then reads what you say, words the explanation and can chat; Two Cents checks every amount itself. Without either, answers are made on this phone.',
  /** Financial-egress policy, shown with the key. */
  egress:
    'With AI on, explanations send only the verdict facts: amount, category, verdict and the safe-to-spend, shortfall and goal numbers worked out from your balances. Transactions, account details and keys are never part of them. Reading what you say sends only your words, never your balances or budgets. AI chat and voice ask for your permission each session.',
  /** Shown only when OpenAI is the selected provider. */
  hint: 'ChatGPT Pro and Business plans include monthly API credits (platform.openai.com).',
  badKey: (p: ByokProviderId): string => `That does not look like a valid ${BYOK_PROVIDER_LABEL[p]} key (it should start with ${BYOK_KEY_PREFIX[p]}).`,
} as const;

/** Fixed, made-up facts for "Test key": the same shape the app sends for a sample check. */
export const SAMPLE_FACTS: VerifiedFactsPayload = {
  verdict: 'YES',
  reasonCode: 'WITHIN_SAFE_SPEND',
  amountCents: 1250,
  currency: 'EUR',
  categoryId: 'dining',
  safeBeforeCents: 10000,
  safeAfterCents: 8750,
  preExistingShortfallCents: 0,
  projectedShortfallCents: 0,
  goalImpactCents: 0,
  dataMode: 'SYNTHETIC_SESSION',
};

export type ByokTestResult = 'ok' | 'rejected' | 'quota' | 'unavailable' | 'error';

export const BYOK_TEST_TEXT: Record<ByokTestResult, string> = {
  ok: 'Key works.',
  rejected: 'The provider did not accept this key.',
  quota: 'This key has no quota left or hit a rate limit.',
  unavailable: 'Could not reach the explain service. Try again later.',
  error: 'The test did not return a usable answer.',
};

export async function testByokKey(client: ExplainClient, provider: ByokProviderId, timeoutMs = 15_000): Promise<ByokTestResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const request = validateExplainRequest({ schemaVersion: '1', provider, locale: 'en', facts: SAMPLE_FACTS });
    const raw = await client.explain(request, { signal: controller.signal });
    const res = validateExplainResponse(raw);
    if (res.source !== 'provider' || res.provider !== provider || res.locale !== 'en') return 'error';
    return acceptExplanationText(res.explanationText, SAMPLE_FACTS, 'en').ok ? 'ok' : 'error';
  } catch (e) {
    if (e instanceof BffClientError) {
      if (e.status === 401) return 'rejected';
      if (e.status === 429) return 'quota';
      if (e.status === 503 || e.status === 504 || e.status === 0) return 'unavailable';
    }
    return 'error';
  } finally {
    clearTimeout(timer);
  }
}

/** Voice (speech to text with the saved key): the session-only consent switch in Settings. */
export interface ByokVoiceHooks {
  /** True when voice would run on the Two Cents Plan (no key of your own saved). */
  usingPlan(): boolean;
  consent(): boolean;
  setConsent(on: boolean): void;
  /** Called with the current state now and on every change (consent, or a "voice is not set up" message). */
  subscribe(listener: (s: { readonly consent: boolean; readonly message: string | null }) => void): () => void;
}

/** What Settings talks to. The host (main.ts) owns the key and the encrypted write. */
export interface ByokHooks {
  /** The saved provider and its `prefix…last4` mask, or null when no key is saved. */
  saved(): { readonly provider: ByokProviderId; readonly masked: string } | null;
  /** Validates, saves encrypted, and switches AI to your own key. Returns false when it could not be saved. */
  save(provider: ByokProviderId, key: string): Promise<boolean>;
  test(): Promise<ByokTestResult>;
  /** Deletes the key from this session and the encrypted store. False when the stored copy could not be deleted (the key stays saved). */
  remove(): Promise<boolean>;
  /** Fires whenever a key is saved or removed so Settings and onboarding stay in sync immediately. */
  readonly subscribe?: (listener: () => void) => () => void;
  /** Present on the hosted build: the voice consent switch. Absent = no voice controls. */
  readonly voice?: ByokVoiceHooks;
}
