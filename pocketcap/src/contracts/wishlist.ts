import { assertSupportedLocale, type SupportedLocale } from './locale.ts';
import { assertSupportedCurrency, assertPositiveEurCents, type SupportedCurrency } from './money.ts';
import {
  ContractValidationError,
  assertAllowedKeys,
  assertEnumValue,
  assertIsoTimestamp,
  assertNonEmptyString,
  assertPlainObject,
} from './validation.ts';
import {
  VERDICT_DECISIONS,
  VERDICT_REASON_CODES,
  assertVerdictReasonConsistency,
  type NoVerdictReasonCode,
  type VerdictDecision,
} from './verdict.ts';

/**
 * Wishlist items are strictly read-only relative to spendable funds.
 * Saving or rechecking a wishlist item MUST NEVER mutate bank or cash balances.
 */
export interface WishlistItem {
  readonly schemaVersion: '1';
  readonly itemId: string;
  readonly amountCents: number;
  readonly currency: SupportedCurrency;
  readonly categoryId: string;
  readonly locale: SupportedLocale;
  readonly savedAtIso: string;
  readonly sourceVerdict: 'NO';
  readonly sourceReasonCode: NoVerdictReasonCode;
  readonly recheckCount: number;
  readonly lastRecheckedAtIso?: string;
  readonly lastRecheckVerdict?: VerdictDecision;
}

export interface WishlistSaveRequest {
  readonly schemaVersion: '1';
  readonly itemId: string;
  readonly amountCents: number;
  readonly currency: SupportedCurrency;
  readonly categoryId: string;
  readonly locale: SupportedLocale;
  readonly sourceReasonCode: NoVerdictReasonCode;
  readonly idempotencyKey: string;
}

export function validateWishlistItem(input: unknown): WishlistItem {
  const obj = assertPlainObject(input, 'wishlistItem');
  assertAllowedKeys(
    obj,
    [
      'schemaVersion',
      'itemId',
      'amountCents',
      'currency',
      'categoryId',
      'locale',
      'savedAtIso',
      'sourceVerdict',
      'sourceReasonCode',
      'recheckCount',
      'lastRecheckedAtIso',
      'lastRecheckVerdict',
    ],
    'wishlistItem',
  );

  if (obj.schemaVersion !== '1') {
    throw new ContractValidationError(
      'wishlistItem.schemaVersion',
      'must equal "1"',
      'INVALID_SCHEMA_VERSION',
    );
  }
  if (obj.sourceVerdict !== 'NO') {
    throw new ContractValidationError(
      'wishlistItem.sourceVerdict',
      'wishlist items can only be saved from a "NO" verdict',
      'INVALID_SOURCE_VERDICT',
    );
  }
  if (
    typeof obj.recheckCount !== 'number' ||
    !Number.isSafeInteger(obj.recheckCount) ||
    obj.recheckCount < 0
  ) {
    throw new ContractValidationError(
      'wishlistItem.recheckCount',
      'must be a non-negative safe integer',
      'INVALID_RECHECK_COUNT',
    );
  }

  const sourceReasonCode = assertEnumValue(
    obj.sourceReasonCode,
    VERDICT_REASON_CODES,
    'wishlistItem.sourceReasonCode',
  );
  assertVerdictReasonConsistency('NO', sourceReasonCode, 'wishlistItem');

  return {
    schemaVersion: '1',
    itemId: assertNonEmptyString(obj.itemId, 'wishlistItem.itemId'),
    amountCents: assertPositiveEurCents(obj.amountCents, 'wishlistItem.amountCents'),
    currency: assertSupportedCurrency(obj.currency, 'wishlistItem.currency'),
    categoryId: assertNonEmptyString(obj.categoryId, 'wishlistItem.categoryId'),
    locale: assertSupportedLocale(obj.locale, 'wishlistItem.locale'),
    savedAtIso: assertIsoTimestamp(obj.savedAtIso, 'wishlistItem.savedAtIso'),
    sourceVerdict: 'NO',
    sourceReasonCode: sourceReasonCode as NoVerdictReasonCode,
    recheckCount: obj.recheckCount,
    ...(obj.lastRecheckedAtIso !== undefined
      ? { lastRecheckedAtIso: assertIsoTimestamp(obj.lastRecheckedAtIso, 'wishlistItem.lastRecheckedAtIso') }
      : {}),
    ...(obj.lastRecheckVerdict !== undefined
      ? {
          lastRecheckVerdict: assertEnumValue(
            obj.lastRecheckVerdict,
            VERDICT_DECISIONS,
            'wishlistItem.lastRecheckVerdict',
          ),
        }
      : {}),
  };
}

export function validateWishlistSaveRequest(input: unknown): WishlistSaveRequest {
  const obj = assertPlainObject(input, 'wishlistSaveRequest');
  assertAllowedKeys(
    obj,
    [
      'schemaVersion',
      'itemId',
      'amountCents',
      'currency',
      'categoryId',
      'locale',
      'sourceReasonCode',
      'idempotencyKey',
    ],
    'wishlistSaveRequest',
  );

  if (obj.schemaVersion !== '1') {
    throw new ContractValidationError(
      'wishlistSaveRequest.schemaVersion',
      'must equal "1"',
      'INVALID_SCHEMA_VERSION',
    );
  }

  const sourceReasonCode = assertEnumValue(
    obj.sourceReasonCode,
    VERDICT_REASON_CODES,
    'wishlistSaveRequest.sourceReasonCode',
  );
  assertVerdictReasonConsistency('NO', sourceReasonCode, 'wishlistSaveRequest');

  return {
    schemaVersion: '1',
    itemId: assertNonEmptyString(obj.itemId, 'wishlistSaveRequest.itemId'),
    amountCents: assertPositiveEurCents(obj.amountCents, 'wishlistSaveRequest.amountCents'),
    currency: assertSupportedCurrency(obj.currency, 'wishlistSaveRequest.currency'),
    categoryId: assertNonEmptyString(obj.categoryId, 'wishlistSaveRequest.categoryId'),
    locale: assertSupportedLocale(obj.locale, 'wishlistSaveRequest.locale'),
    sourceReasonCode: sourceReasonCode as NoVerdictReasonCode,
    idempotencyKey: assertNonEmptyString(obj.idempotencyKey, 'wishlistSaveRequest.idempotencyKey'),
  };
}
