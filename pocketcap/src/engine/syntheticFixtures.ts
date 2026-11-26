import type { BudgetSnapshot, PurchaseIntent } from '../contracts/index.ts';

export interface SyntheticScenario {
  readonly id: string;
  readonly label: string;
  readonly snapshot: BudgetSnapshot;
  readonly intent: PurchaseIntent;
}

/**
 * Labeled synthetic session snapshot (`SYNTHETIC_SESSION`):
 * - €600.00 spendable (€550.00 bank + €50.00 cash)
 * - €20.00 unmatched active hold + €15.00 settled hold matched to posted debit
 * - €80.00 confirmed internet bill + €350.00 retired rent bill + €30.00 unconfirmed SUGGESTED streaming bill
 * - €450.00 allocated to protected Laptop goal (€600.00 target)
 * Baseline safe-to-spend = €600 - €20 - €80 - €450 = €50.00 (5000 cents).
 */
export const SYNTHETIC_SESSION_SNAPSHOT: BudgetSnapshot = {
  schemaVersion: '1',
  snapshotId: 'synthetic-session-v1',
  dataMode: 'SYNTHETIC_SESSION',
  asOfIso: '2026-11-24T18:00:00Z',
  nextPaydayIso: '2026-11-30T08:00:00Z',
  freshnessMaxAgeSeconds: 86400,
  accounts: [
    {
      id: 'acct-bank-main',
      name: 'Synthetic Checking (Demo)',
      type: 'BANK_EUR',
      currency: 'EUR',
      balanceCents: 55000,
      includedInSpendable: true,
    },
    {
      id: 'acct-cash-wallet',
      name: 'Synthetic Cash Wallet',
      type: 'CASH_EUR',
      currency: 'EUR',
      balanceCents: 5000,
      includedInSpendable: true,
    },
  ],
  activeHolds: [
    {
      id: 'hold-coffee-tab',
      amountCents: 2000,
      createdAtIso: '2026-11-24T12:15:00Z',
      categoryId: 'dining',
      status: 'ACTIVE',
    },
    {
      id: 'hold-lunch-settled',
      amountCents: 1500,
      createdAtIso: '2026-11-23T13:00:00Z',
      categoryId: 'dining',
      matchedDebitId: 'debit-lunch',
      status: 'SETTLED',
    },
  ],
  postedDebits: [
    {
      id: 'debit-lunch',
      amountCents: 1500,
      postedAtIso: '2026-11-23T14:30:00Z',
      categoryId: 'dining',
      isOwnTransfer: false,
      matchedHoldId: 'hold-lunch-settled',
    },
    {
      id: 'debit-rent',
      amountCents: 35000,
      postedAtIso: '2026-11-20T09:00:00Z',
      categoryId: 'housing',
      isOwnTransfer: false,
      matchedBillId: 'bill-rent',
    },
    {
      id: 'debit-atm-transfer',
      amountCents: 10000,
      postedAtIso: '2026-11-21T11:00:00Z',
      categoryId: 'transfer',
      isOwnTransfer: true,
    },
  ],
  recurringBills: [
    {
      id: 'bill-internet',
      label: 'Synthetic Fiber Internet',
      amountCents: 8000,
      dueAtIso: '2026-11-27T08:00:00Z',
      status: 'CONFIRMED',
      categoryId: 'utilities',
    },
    {
      id: 'bill-rent',
      label: 'Synthetic Monthly Rent',
      amountCents: 35000,
      dueAtIso: '2026-11-22T08:00:00Z',
      status: 'CONFIRMED',
      categoryId: 'housing',
      retiredByDebitId: 'debit-rent',
    },
    {
      id: 'bill-streaming-suggested',
      label: 'Suggested Streaming Renewal',
      amountCents: 3000,
      dueAtIso: '2026-11-28T08:00:00Z',
      status: 'SUGGESTED',
      categoryId: 'discretionary',
    },
  ],
  protectedGoals: [
    {
      id: 'goal-laptop',
      name: 'Laptop',
      targetCents: 60000,
      allocatedCents: 45000,
      dueAtIso: '2026-12-15T00:00:00Z',
      protected: true,
    },
  ],
  categoryCaps: [
    {
      categoryId: 'groceries',
      label: 'Groceries',
      monthlyLimitCents: 25000,
      spentCents: 17000,
    },
    {
      categoryId: 'dining',
      label: 'Dining',
      monthlyLimitCents: 12000,
      spentCents: 4500,
    },
    {
      categoryId: 'discretionary',
      label: 'Discretionary',
      monthlyLimitCents: 10000,
      spentCents: 8000,
    },
    {
      categoryId: 'electronics',
      label: 'Electronics',
      monthlyLimitCents: 20000,
      spentCents: 0,
    },
  ],
  userCategoryCorrections: [],
};

/**
 * Labeled keyless fixture snapshot (`KEYLESS_FIXTURE`) for zero-network offline demo.
 * Safe-to-spend = €280.00 - €80.00 = €200.00 (20000 cents).
 */
export const KEYLESS_FIXTURE_SNAPSHOT: BudgetSnapshot = {
  schemaVersion: '1',
  snapshotId: 'keyless-fixture-v1',
  dataMode: 'KEYLESS_FIXTURE',
  asOfIso: '2026-11-24T18:00:00Z',
  nextPaydayIso: '2026-11-30T08:00:00Z',
  freshnessMaxAgeSeconds: 86400,
  accounts: [
    {
      id: 'acct-keyless-bank',
      name: 'Keyless Fixture Checking',
      type: 'BANK_EUR',
      currency: 'EUR',
      balanceCents: 25000,
      includedInSpendable: true,
    },
    {
      id: 'acct-keyless-cash',
      name: 'Keyless Fixture Cash',
      type: 'CASH_EUR',
      currency: 'EUR',
      balanceCents: 3000,
      includedInSpendable: true,
    },
  ],
  activeHolds: [],
  postedDebits: [],
  recurringBills: [],
  protectedGoals: [
    {
      id: 'goal-keyless-laptop',
      name: 'Laptop',
      targetCents: 60000,
      allocatedCents: 8000,
      dueAtIso: '2026-12-15T00:00:00Z',
      protected: true,
    },
  ],
  categoryCaps: [
    {
      categoryId: 'groceries',
      label: 'Groceries',
      monthlyLimitCents: 25000,
      spentCents: 17000,
    },
    {
      categoryId: 'discretionary',
      label: 'Discretionary',
      monthlyLimitCents: 10000,
      spentCents: 8000,
    },
    {
      categoryId: 'electronics',
      label: 'Electronics',
      monthlyLimitCents: 25000,
      spentCents: 0,
    },
  ],
  userCategoryCorrections: [],
};

/**
 * Rubric headline scenario:
 * NO · €150.00 headphones putting Laptop goal €100.00 short.
 */
export const SYNTHETIC_HEADPHONES_NO_SCENARIO: SyntheticScenario = {
  id: 'synthetic-no-headphones',
  label: 'SYNTHETIC_SESSION · NO · €150 headphones (Laptop €100 short)',
  snapshot: SYNTHETIC_SESSION_SNAPSHOT,
  intent: {
    schemaVersion: '1',
    intentId: 'intent-headphones-150',
    amountCents: 15000,
    currency: 'EUR',
    categoryId: 'electronics',
    categoryConfidence: 'HIGH',
    locale: 'en',
    spokenTranscript: 'Headphones for 150 euros',
    requestedAtIso: '2026-11-24T18:05:00Z',
  },
};

/**
 * Clear YES scenario:
 * YES · €18.50 groceries within both safe-to-spend bounds and category cap.
 */
export const SYNTHETIC_YES_SCENARIO: SyntheticScenario = {
  id: 'synthetic-yes-groceries',
  label: 'SYNTHETIC_SESSION · YES · €18.50 groceries',
  snapshot: SYNTHETIC_SESSION_SNAPSHOT,
  intent: {
    schemaVersion: '1',
    intentId: 'intent-groceries-1850',
    amountCents: 1850,
    currency: 'EUR',
    categoryId: 'groceries',
    categoryConfidence: 'HIGH',
    locale: 'en',
    spokenTranscript: 'Groceries eighteen euros fifty',
    requestedAtIso: '2026-11-24T18:06:00Z',
  },
};

/**
 * Clear CLARIFY scenario:
 * €35.00 candidate ambiguous between groceries (€80 left) and discretionary (€20 left).
 */
export const SYNTHETIC_CLARIFY_SCENARIO: SyntheticScenario = {
  id: 'synthetic-clarify-category',
  label: 'SYNTHETIC_SESSION · CLARIFY · €35 groceries vs discretionary',
  snapshot: {
    ...SYNTHETIC_SESSION_SNAPSHOT,
    snapshotId: 'synthetic-session-clarify-v1',
    accounts: [
      {
        id: 'acct-bank-main',
        name: 'Synthetic Checking (Demo)',
        type: 'BANK_EUR',
        currency: 'EUR',
        balanceCents: 65000,
        includedInSpendable: true,
      },
      {
        id: 'acct-cash-wallet',
        name: 'Synthetic Cash Wallet',
        type: 'CASH_EUR',
        currency: 'EUR',
        balanceCents: 5000,
        includedInSpendable: true,
      },
    ],
  },
  intent: {
    schemaVersion: '1',
    intentId: 'intent-clarify-35',
    amountCents: 3500,
    currency: 'EUR',
    categoryId: 'groceries',
    categoryConfidence: 'AMBIGUOUS',
    candidateCategoryIds: ['groceries', 'discretionary'],
    locale: 'en',
    spokenTranscript: 'Thirty five euros at the corner store',
    requestedAtIso: '2026-11-24T18:07:00Z',
  },
};
