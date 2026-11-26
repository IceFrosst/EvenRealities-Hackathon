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

export const CASH_ENTRY_STATUSES = ['POSTED', 'UNDONE'] as const;
export type CashEntryStatus = (typeof CASH_ENTRY_STATUSES)[number];

/**
 * Mutating Cash Ledger contracts — strictly isolated from read-only checkout/wishlist.
 * Confirm and undo operations require idempotencyKey + payloadHash verification.
 */
export interface CashDraft {
  readonly schemaVersion: '1';
  readonly draftId: string;
  readonly amountCents: number;
  readonly currency: SupportedCurrency;
  readonly categoryId: string;
  readonly locale: SupportedLocale;
  readonly createdAtIso: string;
}

export interface CashConfirmRequest {
  readonly schemaVersion: '1';
  readonly draftId: string;
  readonly idempotencyKey: string;
  readonly payloadHash: string;
}

export interface CashUndoRequest {
  readonly schemaVersion: '1';
  readonly entryId: string;
  readonly idempotencyKey: string;
  readonly reason?: 'USER_UNDO';
}

export interface CashEntry {
  readonly schemaVersion: '1';
  readonly entryId: string;
  readonly draftId: string;
  readonly amountCents: number;
  readonly currency: SupportedCurrency;
  readonly categoryId: string;
  readonly confirmedAtIso: string;
  readonly status: CashEntryStatus;
  readonly idempotencyKey: string;
  readonly payloadHash: string;
}

export function validateCashDraft(input: unknown): CashDraft {
  const obj = assertPlainObject(input, 'cashDraft');
  assertAllowedKeys(
    obj,
    ['schemaVersion', 'draftId', 'amountCents', 'currency', 'categoryId', 'locale', 'createdAtIso'],
    'cashDraft',
  );

  if (obj.schemaVersion !== '1') {
    throw new ContractValidationError('cashDraft.schemaVersion', 'must equal "1"', 'INVALID_SCHEMA_VERSION');
  }

  return {
    schemaVersion: '1',
    draftId: assertNonEmptyString(obj.draftId, 'cashDraft.draftId'),
    amountCents: assertPositiveEurCents(obj.amountCents, 'cashDraft.amountCents'),
    currency: assertSupportedCurrency(obj.currency, 'cashDraft.currency'),
    categoryId: assertNonEmptyString(obj.categoryId, 'cashDraft.categoryId'),
    locale: assertSupportedLocale(obj.locale, 'cashDraft.locale'),
    createdAtIso: assertIsoTimestamp(obj.createdAtIso, 'cashDraft.createdAtIso'),
  };
}

export function validateCashConfirmRequest(input: unknown): CashConfirmRequest {
  const obj = assertPlainObject(input, 'cashConfirmRequest');
  assertAllowedKeys(obj, ['schemaVersion', 'draftId', 'idempotencyKey', 'payloadHash'], 'cashConfirmRequest');

  if (obj.schemaVersion !== '1') {
    throw new ContractValidationError(
      'cashConfirmRequest.schemaVersion',
      'must equal "1"',
      'INVALID_SCHEMA_VERSION',
    );
  }

  return {
    schemaVersion: '1',
    draftId: assertNonEmptyString(obj.draftId, 'cashConfirmRequest.draftId'),
    idempotencyKey: assertNonEmptyString(obj.idempotencyKey, 'cashConfirmRequest.idempotencyKey'),
    payloadHash: assertNonEmptyString(obj.payloadHash, 'cashConfirmRequest.payloadHash'),
  };
}

export function validateCashUndoRequest(input: unknown): CashUndoRequest {
  const obj = assertPlainObject(input, 'cashUndoRequest');
  assertAllowedKeys(obj, ['schemaVersion', 'entryId', 'idempotencyKey', 'reason'], 'cashUndoRequest');

  if (obj.schemaVersion !== '1') {
    throw new ContractValidationError(
      'cashUndoRequest.schemaVersion',
      'must equal "1"',
      'INVALID_SCHEMA_VERSION',
    );
  }

  const reason =
    obj.reason !== undefined
      ? assertEnumValue(obj.reason, ['USER_UNDO'] as const, 'cashUndoRequest.reason')
      : undefined;

  return {
    schemaVersion: '1',
    entryId: assertNonEmptyString(obj.entryId, 'cashUndoRequest.entryId'),
    idempotencyKey: assertNonEmptyString(obj.idempotencyKey, 'cashUndoRequest.idempotencyKey'),
    ...(reason ? { reason } : {}),
  };
}

export function validateCashEntry(input: unknown): CashEntry {
  const obj = assertPlainObject(input, 'cashEntry');
  assertAllowedKeys(
    obj,
    [
      'schemaVersion',
      'entryId',
      'draftId',
      'amountCents',
      'currency',
      'categoryId',
      'confirmedAtIso',
      'status',
      'idempotencyKey',
      'payloadHash',
    ],
    'cashEntry',
  );

  if (obj.schemaVersion !== '1') {
    throw new ContractValidationError('cashEntry.schemaVersion', 'must equal "1"', 'INVALID_SCHEMA_VERSION');
  }

  return {
    schemaVersion: '1',
    entryId: assertNonEmptyString(obj.entryId, 'cashEntry.entryId'),
    draftId: assertNonEmptyString(obj.draftId, 'cashEntry.draftId'),
    amountCents: assertPositiveEurCents(obj.amountCents, 'cashEntry.amountCents'),
    currency: assertSupportedCurrency(obj.currency, 'cashEntry.currency'),
    categoryId: assertNonEmptyString(obj.categoryId, 'cashEntry.categoryId'),
    confirmedAtIso: assertIsoTimestamp(obj.confirmedAtIso, 'cashEntry.confirmedAtIso'),
    status: assertEnumValue(obj.status, CASH_ENTRY_STATUSES, 'cashEntry.status'),
    idempotencyKey: assertNonEmptyString(obj.idempotencyKey, 'cashEntry.idempotencyKey'),
    payloadHash: assertNonEmptyString(obj.payloadHash, 'cashEntry.payloadHash'),
  };
}
