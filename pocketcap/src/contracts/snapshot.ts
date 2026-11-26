import {
  assertSupportedCurrency,
  assertNonNegativeEurCents,
  assertPositiveEurCents,
  assertSafeIntegerCents,
  type SupportedCurrency,
} from './money.ts';
import {
  ContractValidationError,
  assertAllowedKeys,
  assertBoolean,
  assertEnumValue,
  assertIsoTimestamp,
  assertNonEmptyString,
  assertPlainObject,
  assertPositiveSafeInteger,
} from './validation.ts';

export const DATA_MODES = ['SYNTHETIC_SESSION', 'KEYLESS_FIXTURE'] as const;
export type DataMode = (typeof DATA_MODES)[number];

export const ACCOUNT_TYPES = ['BANK_EUR', 'CASH_EUR'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const HOLD_STATUSES = ['ACTIVE', 'SETTLED', 'AMBIGUOUS'] as const;
export type HoldStatus = (typeof HOLD_STATUSES)[number];

export const BILL_STATUSES = ['CONFIRMED', 'SUGGESTED'] as const;
export type BillStatus = (typeof BILL_STATUSES)[number];

export interface SnapshotAccount {
  readonly id: string;
  readonly name: string;
  readonly type: AccountType;
  readonly currency: SupportedCurrency;
  readonly balanceCents: number;
  readonly includedInSpendable: boolean;
}

export interface PendingHold {
  readonly id: string;
  readonly amountCents: number;
  readonly createdAtIso: string;
  readonly categoryId?: string;
  readonly matchedDebitId?: string;
  readonly possibleBillId?: string;
  readonly status: HoldStatus;
}

export interface PostedDebit {
  readonly id: string;
  readonly amountCents: number;
  readonly postedAtIso: string;
  readonly categoryId: string;
  readonly isOwnTransfer: boolean;
  readonly matchedHoldId?: string;
  readonly matchedBillId?: string;
}

export interface RecurringBill {
  readonly id: string;
  readonly label: string;
  readonly amountCents: number;
  readonly dueAtIso: string;
  readonly status: BillStatus;
  readonly categoryId: string;
  readonly retiredByDebitId?: string;
}

export interface ScheduledIncome {
  readonly id: string;
  readonly label: string;
  readonly amountCents: number;
  readonly expectedAtIso: string;
  readonly confirmed: boolean;
}

export interface ProtectedGoal {
  readonly id: string;
  readonly name: string;
  readonly targetCents: number;
  readonly allocatedCents: number;
  readonly dueAtIso: string;
  readonly protected: boolean;
}

export interface CategoryCap {
  readonly categoryId: string;
  readonly label: string;
  readonly monthlyLimitCents: number;
  readonly spentCents: number;
}

export interface UserCategoryCorrection {
  readonly phraseNormalized: string;
  readonly categoryId: string;
  readonly updatedAtIso: string;
}

export interface BudgetSnapshot {
  readonly schemaVersion: '1';
  readonly snapshotId: string;
  readonly dataMode: DataMode;
  readonly asOfIso: string;
  readonly nextPaydayIso: string;
  readonly freshnessMaxAgeSeconds: number;
  /** Home currency of every figure in this snapshot; defaults to accounts[0].currency. */
  readonly currency?: SupportedCurrency;
  readonly accounts: readonly SnapshotAccount[];
  readonly activeHolds: readonly PendingHold[];
  readonly postedDebits: readonly PostedDebit[];
  readonly recurringBills: readonly RecurringBill[];
  readonly scheduledIncomes?: readonly ScheduledIncome[];
  readonly protectedGoals: readonly ProtectedGoal[];
  readonly categoryCaps: readonly CategoryCap[];
  readonly userCategoryCorrections: readonly UserCategoryCorrection[];
}

/** The snapshot's home currency (explicit tag, else its first account's). */
export function snapshotCurrency(snapshot: BudgetSnapshot): SupportedCurrency {
  return snapshot.currency ?? snapshot.accounts[0]!.currency;
}

function assertArray(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new ContractValidationError(field, 'must be an array', 'INVALID_ARRAY');
  }
  return value;
}

export function validateBudgetSnapshot(input: unknown): BudgetSnapshot {
  const obj = assertPlainObject(input, 'snapshot');
  assertAllowedKeys(
    obj,
    [
      'schemaVersion',
      'snapshotId',
      'dataMode',
      'asOfIso',
      'nextPaydayIso',
      'freshnessMaxAgeSeconds',
      'currency',
      'accounts',
      'activeHolds',
      'postedDebits',
      'recurringBills',
      'scheduledIncomes',
      'protectedGoals',
      'categoryCaps',
      'userCategoryCorrections',
    ],
    'snapshot',
  );

  if (obj.schemaVersion !== '1') {
    throw new ContractValidationError('snapshot.schemaVersion', 'must equal "1"', 'INVALID_SCHEMA_VERSION');
  }

  const snapshotId = assertNonEmptyString(obj.snapshotId, 'snapshot.snapshotId');
  const dataMode = assertEnumValue(obj.dataMode, DATA_MODES, 'snapshot.dataMode');
  const asOfIso = assertIsoTimestamp(obj.asOfIso, 'snapshot.asOfIso');
  const nextPaydayIso = assertIsoTimestamp(obj.nextPaydayIso, 'snapshot.nextPaydayIso');
  const freshnessMaxAgeSeconds = assertPositiveSafeInteger(
    obj.freshnessMaxAgeSeconds,
    'snapshot.freshnessMaxAgeSeconds',
  );

  const accountsRaw = assertArray(obj.accounts, 'snapshot.accounts');
  if (accountsRaw.length === 0) {
    throw new ContractValidationError('snapshot.accounts', 'must include at least one account', 'EMPTY_ACCOUNTS');
  }
  const accounts: SnapshotAccount[] = accountsRaw.map((raw, idx) => {
    const f = `snapshot.accounts[${idx}]`;
    const a = assertPlainObject(raw, f);
    assertAllowedKeys(a, ['id', 'name', 'type', 'currency', 'balanceCents', 'includedInSpendable'], f);
    return {
      id: assertNonEmptyString(a.id, `${f}.id`),
      name: assertNonEmptyString(a.name, `${f}.name`),
      type: assertEnumValue(a.type, ACCOUNT_TYPES, `${f}.type`),
      currency: assertSupportedCurrency(a.currency, `${f}.currency`),
      balanceCents: assertSafeIntegerCents(a.balanceCents, `${f}.balanceCents`),
      includedInSpendable: assertBoolean(a.includedInSpendable, `${f}.includedInSpendable`),
    };
  });

  const currency =
    obj.currency !== undefined ? assertSupportedCurrency(obj.currency, 'snapshot.currency') : accounts[0]!.currency;
  accounts.forEach((a, idx) => {
    if (a.currency !== currency) {
      throw new ContractValidationError(
        `snapshot.accounts[${idx}].currency`,
        `must equal snapshot currency ${currency}`,
        'CURRENCY_MISMATCH',
      );
    }
  });

  const activeHolds: PendingHold[] = assertArray(obj.activeHolds, 'snapshot.activeHolds').map((raw, idx) => {
    const f = `snapshot.activeHolds[${idx}]`;
    const h = assertPlainObject(raw, f);
    assertAllowedKeys(
      h,
      ['id', 'amountCents', 'createdAtIso', 'categoryId', 'matchedDebitId', 'possibleBillId', 'status'],
      f,
    );
    return {
      id: assertNonEmptyString(h.id, `${f}.id`),
      amountCents: assertPositiveEurCents(h.amountCents, `${f}.amountCents`),
      createdAtIso: assertIsoTimestamp(h.createdAtIso, `${f}.createdAtIso`),
      ...(h.categoryId !== undefined ? { categoryId: assertNonEmptyString(h.categoryId, `${f}.categoryId`) } : {}),
      ...(h.matchedDebitId !== undefined
        ? { matchedDebitId: assertNonEmptyString(h.matchedDebitId, `${f}.matchedDebitId`) }
        : {}),
      ...(h.possibleBillId !== undefined
        ? { possibleBillId: assertNonEmptyString(h.possibleBillId, `${f}.possibleBillId`) }
        : {}),
      status: assertEnumValue(h.status, HOLD_STATUSES, `${f}.status`),
    };
  });

  const postedDebits: PostedDebit[] = assertArray(obj.postedDebits, 'snapshot.postedDebits').map((raw, idx) => {
    const f = `snapshot.postedDebits[${idx}]`;
    const d = assertPlainObject(raw, f);
    assertAllowedKeys(
      d,
      ['id', 'amountCents', 'postedAtIso', 'categoryId', 'isOwnTransfer', 'matchedHoldId', 'matchedBillId'],
      f,
    );
    return {
      id: assertNonEmptyString(d.id, `${f}.id`),
      amountCents: assertPositiveEurCents(d.amountCents, `${f}.amountCents`),
      postedAtIso: assertIsoTimestamp(d.postedAtIso, `${f}.postedAtIso`),
      categoryId: assertNonEmptyString(d.categoryId, `${f}.categoryId`),
      isOwnTransfer: assertBoolean(d.isOwnTransfer, `${f}.isOwnTransfer`),
      ...(d.matchedHoldId !== undefined
        ? { matchedHoldId: assertNonEmptyString(d.matchedHoldId, `${f}.matchedHoldId`) }
        : {}),
      ...(d.matchedBillId !== undefined
        ? { matchedBillId: assertNonEmptyString(d.matchedBillId, `${f}.matchedBillId`) }
        : {}),
    };
  });

  const recurringBills: RecurringBill[] = assertArray(obj.recurringBills, 'snapshot.recurringBills').map(
    (raw, idx) => {
      const f = `snapshot.recurringBills[${idx}]`;
      const b = assertPlainObject(raw, f);
      assertAllowedKeys(
        b,
        ['id', 'label', 'amountCents', 'dueAtIso', 'status', 'categoryId', 'retiredByDebitId'],
        f,
      );
      return {
        id: assertNonEmptyString(b.id, `${f}.id`),
        label: assertNonEmptyString(b.label, `${f}.label`),
        amountCents: assertPositiveEurCents(b.amountCents, `${f}.amountCents`),
        dueAtIso: assertIsoTimestamp(b.dueAtIso, `${f}.dueAtIso`),
        status: assertEnumValue(b.status, BILL_STATUSES, `${f}.status`),
        categoryId: assertNonEmptyString(b.categoryId, `${f}.categoryId`),
        ...(b.retiredByDebitId !== undefined
          ? { retiredByDebitId: assertNonEmptyString(b.retiredByDebitId, `${f}.retiredByDebitId`) }
          : {}),
      };
    },
  );

  const scheduledIncomes: ScheduledIncome[] | undefined =
    obj.scheduledIncomes !== undefined
      ? assertArray(obj.scheduledIncomes, 'snapshot.scheduledIncomes').map((raw, idx) => {
          const f = `snapshot.scheduledIncomes[${idx}]`;
          const inc = assertPlainObject(raw, f);
          assertAllowedKeys(inc, ['id', 'label', 'amountCents', 'expectedAtIso', 'confirmed'], f);
          return {
            id: assertNonEmptyString(inc.id, `${f}.id`),
            label: assertNonEmptyString(inc.label, `${f}.label`),
            amountCents: assertPositiveEurCents(inc.amountCents, `${f}.amountCents`),
            expectedAtIso: assertIsoTimestamp(inc.expectedAtIso, `${f}.expectedAtIso`),
            confirmed: assertBoolean(inc.confirmed, `${f}.confirmed`),
          };
        })
      : undefined;

  const protectedGoals: ProtectedGoal[] = assertArray(obj.protectedGoals, 'snapshot.protectedGoals').map(
    (raw, idx) => {
      const f = `snapshot.protectedGoals[${idx}]`;
      const g = assertPlainObject(raw, f);
      assertAllowedKeys(g, ['id', 'name', 'targetCents', 'allocatedCents', 'dueAtIso', 'protected'], f);
      return {
        id: assertNonEmptyString(g.id, `${f}.id`),
        name: assertNonEmptyString(g.name, `${f}.name`),
        targetCents: assertPositiveEurCents(g.targetCents, `${f}.targetCents`),
        allocatedCents: assertNonNegativeEurCents(g.allocatedCents, `${f}.allocatedCents`),
        dueAtIso: assertIsoTimestamp(g.dueAtIso, `${f}.dueAtIso`),
        protected: assertBoolean(g.protected, `${f}.protected`),
      };
    },
  );

  const categoryCaps: CategoryCap[] = assertArray(obj.categoryCaps, 'snapshot.categoryCaps').map((raw, idx) => {
    const f = `snapshot.categoryCaps[${idx}]`;
    const c = assertPlainObject(raw, f);
    assertAllowedKeys(c, ['categoryId', 'label', 'monthlyLimitCents', 'spentCents'], f);
    return {
      categoryId: assertNonEmptyString(c.categoryId, `${f}.categoryId`),
      label: assertNonEmptyString(c.label, `${f}.label`),
      monthlyLimitCents: assertPositiveEurCents(c.monthlyLimitCents, `${f}.monthlyLimitCents`),
      spentCents: assertNonNegativeEurCents(c.spentCents, `${f}.spentCents`),
    };
  });

  const userCategoryCorrections: UserCategoryCorrection[] = assertArray(
    obj.userCategoryCorrections,
    'snapshot.userCategoryCorrections',
  ).map((raw, idx) => {
    const f = `snapshot.userCategoryCorrections[${idx}]`;
    const u = assertPlainObject(raw, f);
    assertAllowedKeys(u, ['phraseNormalized', 'categoryId', 'updatedAtIso'], f);
    return {
      phraseNormalized: assertNonEmptyString(u.phraseNormalized, `${f}.phraseNormalized`),
      categoryId: assertNonEmptyString(u.categoryId, `${f}.categoryId`),
      updatedAtIso: assertIsoTimestamp(u.updatedAtIso, `${f}.updatedAtIso`),
    };
  });

  return {
    schemaVersion: '1',
    snapshotId,
    dataMode,
    asOfIso,
    nextPaydayIso,
    freshnessMaxAgeSeconds,
    currency,
    accounts,
    activeHolds,
    postedDebits,
    recurringBills,
    ...(scheduledIncomes !== undefined ? { scheduledIncomes } : {}),
    protectedGoals,
    categoryCaps,
    userCategoryCorrections,
  };
}
