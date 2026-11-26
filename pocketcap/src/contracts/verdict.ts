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
  assertBoolean,
  assertEnumValue,
  assertIsoTimestamp,
  assertNonEmptyString,
  assertPlainObject,
} from './validation.ts';

export const CATEGORY_CONFIDENCES = ['HIGH', 'AMBIGUOUS'] as const;
export type CategoryConfidence = (typeof CATEGORY_CONFIDENCES)[number];

export const VERDICT_DECISIONS = ['YES', 'NO', 'CLARIFY', 'REFRESH_REQUIRED'] as const;
export type VerdictDecision = (typeof VERDICT_DECISIONS)[number];

export const VERDICT_REASON_CODES = [
  'WITHIN_SAFE_SPEND',
  'GOAL_AT_RISK',
  'EXISTING_SHORTFALL_WORSENED',
  'NEW_SHORTFALL',
  'CATEGORY_CAP_EXCEEDED',
  'AMBIGUOUS_INPUT',
  'UNCERTAIN_DATA',
] as const;
export type VerdictReasonCode = (typeof VERDICT_REASON_CODES)[number];

export const NO_VERDICT_REASON_CODES = [
  'GOAL_AT_RISK',
  'EXISTING_SHORTFALL_WORSENED',
  'NEW_SHORTFALL',
  'CATEGORY_CAP_EXCEEDED',
] as const;
export type NoVerdictReasonCode = (typeof NO_VERDICT_REASON_CODES)[number];

export const REASON_CODES_BY_VERDICT: Record<VerdictDecision, readonly VerdictReasonCode[]> = {
  YES: ['WITHIN_SAFE_SPEND'],
  NO: NO_VERDICT_REASON_CODES,
  CLARIFY: ['AMBIGUOUS_INPUT', 'UNCERTAIN_DATA'],
  REFRESH_REQUIRED: ['UNCERTAIN_DATA'],
};

export interface PurchaseIntent {
  readonly schemaVersion: '1';
  readonly intentId: string;
  readonly amountCents: number;
  readonly currency: SupportedCurrency;
  readonly categoryId: string;
  readonly categoryConfidence: CategoryConfidence;
  readonly candidateCategoryIds?: readonly string[];
  readonly locale: SupportedLocale;
  readonly spokenTranscript?: string;
  readonly requestedAtIso: string;
}

export interface VerdictResult {
  readonly schemaVersion: '1';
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
  readonly affectedGoalName?: string;
  readonly saveForLaterEligible: boolean;
  readonly evaluatedAtIso: string;
  readonly dataMode: DataMode;
}

export function assertVerdictReasonConsistency(
  verdict: VerdictDecision,
  reasonCode: VerdictReasonCode,
  fieldPrefix = 'verdict',
): void {
  const allowed = REASON_CODES_BY_VERDICT[verdict];
  if (!allowed.includes(reasonCode)) {
    throw new ContractValidationError(
      `${fieldPrefix}.reasonCode`,
      `reasonCode "${reasonCode}" is invalid for verdict "${verdict}" (allowed: ${allowed.join(', ')})`,
      'INCONSISTENT_REASON_CODE',
    );
  }
}

export function validatePurchaseIntent(input: unknown): PurchaseIntent {
  const obj = assertPlainObject(input, 'intent');
  assertAllowedKeys(
    obj,
    [
      'schemaVersion',
      'intentId',
      'amountCents',
      'currency',
      'categoryId',
      'categoryConfidence',
      'candidateCategoryIds',
      'locale',
      'spokenTranscript',
      'requestedAtIso',
    ],
    'intent',
  );

  if (obj.schemaVersion !== '1') {
    throw new ContractValidationError('intent.schemaVersion', 'must equal "1"', 'INVALID_SCHEMA_VERSION');
  }

  let candidateCategoryIds: string[] | undefined;
  if (obj.candidateCategoryIds !== undefined) {
    if (!Array.isArray(obj.candidateCategoryIds)) {
      throw new ContractValidationError(
        'intent.candidateCategoryIds',
        'must be an array of category IDs',
        'INVALID_ARRAY',
      );
    }
    candidateCategoryIds = obj.candidateCategoryIds.map((cat, idx) =>
      assertNonEmptyString(cat, `intent.candidateCategoryIds[${idx}]`),
    );
  }

  return {
    schemaVersion: '1',
    intentId: assertNonEmptyString(obj.intentId, 'intent.intentId'),
    amountCents: assertPositiveEurCents(obj.amountCents, 'intent.amountCents'),
    currency: assertSupportedCurrency(obj.currency, 'intent.currency'),
    categoryId: assertNonEmptyString(obj.categoryId, 'intent.categoryId'),
    categoryConfidence: assertEnumValue(
      obj.categoryConfidence,
      CATEGORY_CONFIDENCES,
      'intent.categoryConfidence',
    ),
    ...(candidateCategoryIds !== undefined ? { candidateCategoryIds } : {}),
    locale: assertSupportedLocale(obj.locale, 'intent.locale'),
    ...(obj.spokenTranscript !== undefined
      ? { spokenTranscript: assertNonEmptyString(obj.spokenTranscript, 'intent.spokenTranscript') }
      : {}),
    requestedAtIso: assertIsoTimestamp(obj.requestedAtIso, 'intent.requestedAtIso'),
  };
}

export function validateVerdictResult(input: unknown): VerdictResult {
  const obj = assertPlainObject(input, 'verdict');
  assertAllowedKeys(
    obj,
    [
      'schemaVersion',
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
      'affectedGoalName',
      'saveForLaterEligible',
      'evaluatedAtIso',
      'dataMode',
    ],
    'verdict',
  );

  if (obj.schemaVersion !== '1') {
    throw new ContractValidationError('verdict.schemaVersion', 'must equal "1"', 'INVALID_SCHEMA_VERSION');
  }

  const verdict = assertEnumValue(obj.verdict, VERDICT_DECISIONS, 'verdict.verdict');
  const reasonCode = assertEnumValue(obj.reasonCode, VERDICT_REASON_CODES, 'verdict.reasonCode');
  assertVerdictReasonConsistency(verdict, reasonCode, 'verdict');

  const saveForLaterEligible = assertBoolean(obj.saveForLaterEligible, 'verdict.saveForLaterEligible');
  if (saveForLaterEligible !== (verdict === 'NO')) {
    throw new ContractValidationError(
      'verdict.saveForLaterEligible',
      'must be true if and only if verdict is "NO"',
      'INVALID_SAVE_FOR_LATER_ELIGIBILITY',
    );
  }

  return {
    schemaVersion: '1',
    verdict,
    reasonCode,
    amountCents: assertPositiveEurCents(obj.amountCents, 'verdict.amountCents'),
    currency: assertSupportedCurrency(obj.currency, 'verdict.currency'),
    categoryId: assertNonEmptyString(obj.categoryId, 'verdict.categoryId'),
    safeBeforeCents: assertSafeIntegerCents(obj.safeBeforeCents, 'verdict.safeBeforeCents'),
    safeAfterCents: assertSafeIntegerCents(obj.safeAfterCents, 'verdict.safeAfterCents'),
    preExistingShortfallCents: assertNonNegativeEurCents(
      obj.preExistingShortfallCents,
      'verdict.preExistingShortfallCents',
    ),
    projectedShortfallCents: assertNonNegativeEurCents(
      obj.projectedShortfallCents,
      'verdict.projectedShortfallCents',
    ),
    goalImpactCents: assertSafeIntegerCents(obj.goalImpactCents, 'verdict.goalImpactCents'),
    ...(obj.affectedGoalName !== undefined
      ? { affectedGoalName: assertNonEmptyString(obj.affectedGoalName, 'verdict.affectedGoalName') }
      : {}),
    saveForLaterEligible,
    evaluatedAtIso: assertIsoTimestamp(obj.evaluatedAtIso, 'verdict.evaluatedAtIso'),
    dataMode: assertEnumValue(obj.dataMode, DATA_MODES, 'verdict.dataMode'),
  };
}
