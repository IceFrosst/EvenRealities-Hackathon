import { assertSupportedLocale, type SupportedLocale } from './locale.ts';
import {
  assertSupportedCurrency,
  assertNonNegativeEurCents,
  assertPositiveEurCents,
  assertSafeIntegerCents,
  type SupportedCurrency,
} from './money.ts';
import { DATA_MODES, type DataMode } from './snapshot.ts';
import {
  ContractValidationError,
  assertAllowedKeys,
  assertEnumValue,
  assertNonEmptyString,
  assertPlainObject,
} from './validation.ts';
import {
  VERDICT_DECISIONS,
  VERDICT_REASON_CODES,
  assertVerdictReasonConsistency,
  type VerdictDecision,
  type VerdictReasonCode,
} from './verdict.ts';

export const EXPLAIN_PROVIDERS = ['claude', 'openai', 'openrouter'] as const;
export type ExplainProvider = (typeof EXPLAIN_PROVIDERS)[number];
export const DEFAULT_EXPLAIN_PROVIDER: ExplainProvider = 'claude';

export const EXPLAIN_SOURCES = ['provider', 'verified_facts_fallback'] as const;
export type ExplainSource = (typeof EXPLAIN_SOURCES)[number];

export const EXPLAIN_FALLBACK_REASONS = [
  'timeout',
  'provider_error',
  'contradiction',
  'keyless_fixture',
] as const;
export type ExplainFallbackReason = (typeof EXPLAIN_FALLBACK_REASONS)[number];

/**
 * Strictly allowlisted non-PII verified facts sent to POST /v1/explain.
 * Zero raw bank history, merchant strings, account names, IBANs, or transcripts.
 */
export interface VerifiedFactsPayload {
  readonly verdict: VerdictDecision;
  readonly reasonCode: VerdictReasonCode;
  readonly amountCents: number;
  readonly currency: SupportedCurrency;
  readonly categoryId: string;
  readonly safeBeforeCents: number;
  readonly safeAfterCents: number;
  readonly preExistingShortfallCents: number;
  readonly projectedShortfallCents: number;
  readonly goalImpactCents: number;
  readonly dataMode: DataMode;
}

export interface ExplainRequest {
  readonly schemaVersion: '1';
  readonly provider: ExplainProvider;
  readonly locale: SupportedLocale;
  readonly facts: VerifiedFactsPayload;
}

export interface ExplainResponse {
  readonly schemaVersion: '1';
  readonly provider: ExplainProvider;
  readonly locale: SupportedLocale;
  readonly explanationText: string;
  readonly source: ExplainSource;
  readonly fallbackReason?: ExplainFallbackReason;
}

const EXPLAIN_REQUEST_ALLOWED_KEYS = ['schemaVersion', 'provider', 'locale', 'facts'] as const;

const VERIFIED_FACTS_ALLOWED_KEYS = [
  'verdict',
  'reasonCode',
  'amountCents',
  'currency',
  'categoryId',
  'safeBeforeCents',
  'safeAfterCents',
  'preExistingShortfallCents',
  'projectedShortfallCents',
  'goalImpactCents',
  'dataMode',
] as const;

export function validateVerifiedFactsPayload(input: unknown): VerifiedFactsPayload {
  const obj = assertPlainObject(input, 'facts');
  assertAllowedKeys(obj, VERIFIED_FACTS_ALLOWED_KEYS, 'facts');

  const verdict = assertEnumValue(obj.verdict, VERDICT_DECISIONS, 'facts.verdict');
  const reasonCode = assertEnumValue(obj.reasonCode, VERDICT_REASON_CODES, 'facts.reasonCode');
  assertVerdictReasonConsistency(verdict, reasonCode, 'facts');

  return {
    verdict,
    reasonCode,
    amountCents: assertPositiveEurCents(obj.amountCents, 'facts.amountCents'),
    currency: assertSupportedCurrency(obj.currency, 'facts.currency'),
    categoryId: assertNonEmptyString(obj.categoryId, 'facts.categoryId'),
    safeBeforeCents: assertSafeIntegerCents(obj.safeBeforeCents, 'facts.safeBeforeCents'),
    safeAfterCents: assertSafeIntegerCents(obj.safeAfterCents, 'facts.safeAfterCents'),
    preExistingShortfallCents: assertNonNegativeEurCents(
      obj.preExistingShortfallCents,
      'facts.preExistingShortfallCents',
    ),
    projectedShortfallCents: assertNonNegativeEurCents(
      obj.projectedShortfallCents,
      'facts.projectedShortfallCents',
    ),
    goalImpactCents: assertSafeIntegerCents(obj.goalImpactCents, 'facts.goalImpactCents'),
    dataMode: assertEnumValue(obj.dataMode, DATA_MODES, 'facts.dataMode'),
  };
}

export function validateExplainRequest(input: unknown): ExplainRequest {
  const obj = assertPlainObject(input, 'explainRequest');
  assertAllowedKeys(obj, EXPLAIN_REQUEST_ALLOWED_KEYS, 'explainRequest');

  if (obj.schemaVersion !== '1') {
    throw new ContractValidationError(
      'explainRequest.schemaVersion',
      'must equal "1"',
      'INVALID_SCHEMA_VERSION',
    );
  }

  return {
    schemaVersion: '1',
    provider: assertEnumValue(obj.provider, EXPLAIN_PROVIDERS, 'explainRequest.provider'),
    locale: assertSupportedLocale(obj.locale, 'explainRequest.locale'),
    facts: validateVerifiedFactsPayload(obj.facts),
  };
}

export function validateExplainResponse(input: unknown): ExplainResponse {
  const obj = assertPlainObject(input, 'explainResponse');
  assertAllowedKeys(
    obj,
    ['schemaVersion', 'provider', 'locale', 'explanationText', 'source', 'fallbackReason'],
    'explainResponse',
  );

  if (obj.schemaVersion !== '1') {
    throw new ContractValidationError(
      'explainResponse.schemaVersion',
      'must equal "1"',
      'INVALID_SCHEMA_VERSION',
    );
  }

  const source = assertEnumValue(obj.source, EXPLAIN_SOURCES, 'explainResponse.source');
  const fallbackReason =
    obj.fallbackReason !== undefined
      ? assertEnumValue(obj.fallbackReason, EXPLAIN_FALLBACK_REASONS, 'explainResponse.fallbackReason')
      : undefined;

  if (source === 'verified_facts_fallback' && !fallbackReason) {
    throw new ContractValidationError(
      'explainResponse.fallbackReason',
      'required when source is "verified_facts_fallback"',
      'MISSING_FALLBACK_REASON',
    );
  }
  if (source === 'provider' && fallbackReason !== undefined) {
    throw new ContractValidationError(
      'explainResponse.fallbackReason',
      'must be omitted when source is "provider"',
      'UNEXPECTED_FALLBACK_REASON',
    );
  }

  return {
    schemaVersion: '1',
    provider: assertEnumValue(obj.provider, EXPLAIN_PROVIDERS, 'explainResponse.provider'),
    locale: assertSupportedLocale(obj.locale, 'explainResponse.locale'),
    explanationText: assertNonEmptyString(obj.explanationText, 'explainResponse.explanationText'),
    source,
    ...(fallbackReason ? { fallbackReason } : {}),
  };
}
