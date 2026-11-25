/**
 * Asynchronous explanation: safe client interface, timeout and fallback.
 *
 * Defaults (CHECKOUT_DEFAULTS): provider `claude`, timeout 3000 ms, text cap 160 chars.
 * The authoritative verdict and amounts are already rendered from deterministic code
 * before this runs; `explain()` can only add one trade-off sentence and NEVER rejects:
 * every failure resolves to the verified-facts template.
 *
 * Egress rules enforced here:
 *  - nothing is sent in KEYLESS_FIXTURE mode or when no client is supplied (0 calls);
 *  - facts are validated first and the category is projected to known IDs + `other`;
 *    non-English locales make zero calls (no verifier until M6);
 *  - only YES/NO verdicts are sent (CLARIFY / REFRESH_REQUIRED use templates locally);
 *  - the request is a validateExplainRequest-checked allowlist (facts only: no
 *    transcript, merchant, label, snapshot/intent/user identifiers);
 *  - exactly the selected provider is called, once; no retry, no silent switching.
 *
 * Model contract (for the BFF/prompt author, M5): reply with ONE short sentence in the
 * requested locale, no figures except those in `facts` (as EUR), no recommendation that
 * differs from `facts.verdict`. Violations are discarded by guard.ts.
 */
import {
  DEFAULT_EXPLAIN_PROVIDER,
  validateExplainRequest,
  validateExplainResponse,
  validateVerifiedFactsPayload,
  type ExplainFallbackReason,
  type ExplainProvider,
  type ExplainRequest,
  type SupportedLocale,
  type VerifiedFactsPayload,
} from '../contracts/index.ts';
import { egressCategoryId } from './facts.ts';
import { acceptExplanationText, MAX_EXPLANATION_CHARS } from './guard.ts';
import { renderFactsTemplate, templateLocaleFor } from './templates.ts';

export const CHECKOUT_DEFAULTS = {
  provider: DEFAULT_EXPLAIN_PROVIDER,
  explainTimeoutMs: 3000,
  maxExplanationChars: MAX_EXPLANATION_CHARS,
} as const;

/**
 * Transport to POST /v1/explain (M5 supplies the real fetch-based client; tests inject fakes).
 * Must resolve with the raw ExplainResponse JSON (unknown: it is validated here) and should
 * honor `signal` (aborted on timeout).
 */
export interface ExplainClient {
  explain(request: ExplainRequest, options: { readonly signal: AbortSignal }): Promise<unknown>;
}

export type ExplanationFallbackReason = ExplainFallbackReason | 'not_applicable';

export interface ExplanationResult {
  readonly text: string;
  readonly source: 'provider' | 'verified_facts_fallback';
  readonly fallbackReason?: ExplanationFallbackReason;
  readonly provider: ExplainProvider;
  /** Locale of `text` (templates are English-only until M6). */
  readonly locale: SupportedLocale;
  /** True iff the client was invoked for this call. */
  readonly providerCalled: boolean;
}

export interface ExplainOptions {
  readonly client?: ExplainClient;
  readonly provider?: ExplainProvider;
  readonly locale?: SupportedLocale;
  readonly timeoutMs?: number;
}

function fallback(
  facts: VerifiedFactsPayload,
  provider: ExplainProvider,
  requested: SupportedLocale,
  reason: ExplanationFallbackReason,
  providerCalled: boolean,
): ExplanationResult {
  return {
    text: renderFactsTemplate(facts),
    source: 'verified_facts_fallback',
    fallbackReason: reason,
    provider,
    locale: templateLocaleFor(requested),
    providerCalled,
  };
}

class TimeoutSignal extends Error {}

/** Shown only when `facts` itself is malformed (no figure can be rendered safely). */
const MALFORMED_FACTS_TEXT = 'The verified figures are unavailable. Please refresh and try again.';

export async function explain(
  rawFacts: VerifiedFactsPayload,
  options: ExplainOptions = {},
): Promise<ExplanationResult> {
  const provider = options.provider ?? CHECKOUT_DEFAULTS.provider;
  const locale = options.locale ?? 'en';
  const timeoutMs =
    typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : CHECKOUT_DEFAULTS.explainTimeoutMs;

  // Validate and project BEFORE anything can leave the device: only the allowlisted
  // category vocabulary (known IDs + "other") is ever sent, whatever the caller passed.
  let facts: VerifiedFactsPayload;
  try {
    const checked = validateVerifiedFactsPayload(rawFacts);
    facts = { ...checked, categoryId: egressCategoryId(checked.categoryId) };
  } catch {
    return {
      text: MALFORMED_FACTS_TEXT,
      source: 'verified_facts_fallback',
      fallbackReason: 'provider_error',
      provider,
      locale: 'en',
      providerCalled: false,
    };
  }

  if (facts.verdict !== 'YES' && facts.verdict !== 'NO') {
    return fallback(facts, provider, locale, 'not_applicable', false);
  }
  if (facts.dataMode === 'KEYLESS_FIXTURE' || options.client === undefined) {
    return fallback(facts, provider, locale, 'keyless_fixture', false);
  }
  // No verifier exists for non-English text yet (M6): never spend a request on text the
  // guard would reject anyway.
  if (locale !== 'en') {
    return fallback(facts, provider, locale, 'not_applicable', false);
  }

  let request: ExplainRequest;
  try {
    request = validateExplainRequest({ schemaVersion: '1', provider, locale, facts });
  } catch {
    return fallback(facts, provider, locale, 'provider_error', false);
  }

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TimeoutSignal('explain timeout'));
    }, timeoutMs);
  });

  let raw: unknown;
  try {
    const call = Promise.resolve().then(() => options.client!.explain(request, { signal: controller.signal }));
    call.catch(() => undefined); // a late rejection after timeout must not be unhandled
    raw = await Promise.race([call, timeout]);
  } catch (err) {
    return fallback(facts, provider, locale, err instanceof TimeoutSignal ? 'timeout' : 'provider_error', true);
  } finally {
    clearTimeout(timer);
  }

  let response;
  try {
    response = validateExplainResponse(raw);
  } catch {
    return fallback(facts, provider, locale, 'provider_error', true);
  }
  if (response.source !== 'provider' || response.provider !== provider || response.locale !== locale) {
    return fallback(facts, provider, locale, 'provider_error', true);
  }

  const verdictCheck = acceptExplanationText(response.explanationText, facts, locale);
  if (!verdictCheck.ok) {
    return fallback(facts, provider, locale, verdictCheck.reason, true);
  }
  return { text: verdictCheck.text, source: 'provider', provider, locale, providerCalled: true };
}
