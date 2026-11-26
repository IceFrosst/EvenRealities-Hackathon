/**
 * Bring your own OpenAI API key (testers). The key is kept ENCRYPTED on this phone (persistence.ts,
 * a separate field of the same AES-GCM document) and is sent nowhere except our same-origin
 * /v1/explain as the `x-user-openai-key` header, for the explanations the person asked for.
 * "Test key" sends one tiny explain request with fixed sample facts (never real balances).
 */
import { BffClientError, type ExplainClient } from '../bff/index.ts';
import { validateExplainRequest, validateExplainResponse, type VerifiedFactsPayload } from '../contracts/index.ts';
import { acceptExplanationText } from '../checkout/guard.ts';

/** Same format the Worker enforces. */
export const OPENAI_KEY_RE = /^sk-[A-Za-z0-9_-]{20,200}$/;

export const isOpenAiKey = (v: unknown): v is string => typeof v === 'string' && OPENAI_KEY_RE.test(v);

/** The only form in which a saved key is ever shown. */
export const maskKey = (key: string): string => `sk-…${key.slice(-4)}`;

export const BYOK_COPY = {
  title: 'Explain with AI',
  row: 'Use your own OpenAI API key',
  privacy:
    'Your key stays encrypted on this phone. Two Cents passes it to OpenAI for each explanation and never stores it on a server. Usage is billed to your OpenAI account.',
  hint: 'ChatGPT Pro and Business plans include monthly API credits (platform.openai.com).',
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
  rejected: 'OpenAI did not accept this key.',
  quota: 'This key has no quota left or hit a rate limit.',
  unavailable: 'Could not reach the explain service. Try again later.',
  error: 'The test did not return a usable answer.',
};

export async function testOpenAiKey(client: ExplainClient, timeoutMs = 15_000): Promise<ByokTestResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const request = validateExplainRequest({ schemaVersion: '1', provider: 'openai', locale: 'en', facts: SAMPLE_FACTS });
    const raw = await client.explain(request, { signal: controller.signal });
    const res = validateExplainResponse(raw);
    if (res.source !== 'provider' || res.provider !== 'openai' || res.locale !== 'en') return 'error';
    return acceptExplanationText(res.explanationText, SAMPLE_FACTS, 'en').ok ? 'ok' : 'error';
  } catch (e) {
    if (e instanceof BffClientError) {
      if (e.status === 401) return 'rejected';
      if (e.status === 429) return 'quota';
      if (e.status === 503 || e.status === 0) return 'unavailable';
    }
    return 'error';
  } finally {
    clearTimeout(timer);
  }
}

/** What Settings talks to. The host (main.ts) owns the key and the encrypted write. */
export interface ByokHooks {
  /** `sk-…last4`, or null when no key is saved. */
  masked(): string | null;
  /** Validates, saves encrypted, and turns "Explain with AI" on. Returns false when it could not be saved. */
  save(key: string): Promise<boolean>;
  test(): Promise<ByokTestResult>;
  remove(): Promise<void>;
}
