import { describe, expect, it, vi } from 'vitest';
import {
  ContractValidationError,
  type BudgetSnapshot,
  type PurchaseIntent,
} from '../src/contracts/index.ts';
import {
  KEYLESS_FIXTURE_SNAPSHOT,
  SYNTHETIC_CLARIFY_SCENARIO,
  SYNTHETIC_HEADPHONES_NO_SCENARIO,
  SYNTHETIC_YES_SCENARIO,
  computeDailyPace,
  evaluatePurchase,
  summarizeSpend,
} from '../src/engine/index.ts';
import { reconcileSnapshot } from '../src/engine/reconcile.ts';
import { evaluateBound } from '../src/engine/solvency.ts';

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

function makeSnapshot(overrides: Partial<BudgetSnapshot> = {}): BudgetSnapshot {
  return {
    schemaVersion: '1',
    snapshotId: 'test-snap-1',
    dataMode: 'SYNTHETIC_SESSION',
    asOfIso: '2026-11-24T12:00:00Z',
    nextPaydayIso: '2026-11-30T08:00:00Z',
    freshnessMaxAgeSeconds: 3600,
    accounts: [
      {
        id: 'acct-bank',
        name: 'Main Checking',
        type: 'BANK_EUR',
        currency: 'EUR',
        balanceCents: 20000,
        includedInSpendable: true,
      },
    ],
    activeHolds: [],
    postedDebits: [],
    recurringBills: [],
    protectedGoals: [],
    categoryCaps: [],
    userCategoryCorrections: [],
    ...overrides,
  };
}

function makeIntent(overrides: Partial<PurchaseIntent> = {}): PurchaseIntent {
  return {
    schemaVersion: '1',
    intentId: 'intent-1',
    amountCents: 2500,
    currency: 'EUR',
    categoryId: 'groceries',
    categoryConfidence: 'HIGH',
    locale: 'en',
    requestedAtIso: '2026-11-24T12:10:00Z',
    ...overrides,
  };
}

describe('M2 Deterministic Money, Event-Time Solvency & Reconciliation Engine', () => {
  it('1. Clean YES (WITHIN_SAFE_SPEND), saveForLaterEligible false, zero input mutation, zero network calls', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const snapshot = deepFreeze(
      makeSnapshot({
        accounts: [
          {
            id: 'acct-bank',
            name: 'Checking',
            type: 'BANK_EUR',
            currency: 'EUR',
            balanceCents: 20000,
            includedInSpendable: true,
          },
          {
            id: 'acct-excluded',
            name: 'Savings Vault',
            type: 'BANK_EUR',
            currency: 'EUR',
            balanceCents: 50000,
            includedInSpendable: false,
          },
        ],
      }),
    );
    const intent = deepFreeze(makeIntent({ amountCents: 4500 }));

    const result = evaluatePurchase(snapshot, intent);

    expect(result.verdict).toBe('YES');
    expect(result.reasonCode).toBe('WITHIN_SAFE_SPEND');
    expect(result.safeBeforeCents).toBe(20000);
    expect(result.safeAfterCents).toBe(15500);
    expect(result.preExistingShortfallCents).toBe(0);
    expect(result.projectedShortfallCents).toBe(0);
    expect(result.goalImpactCents).toBe(0);
    expect(result.saveForLaterEligible).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('2. Goal-driven NO (GOAL_AT_RISK) and rubric €150 headphones putting Laptop goal €100 short', () => {
    const snapshot = makeSnapshot({
      accounts: [
        {
          id: 'acct-bank',
          name: 'Checking',
          type: 'BANK_EUR',
          currency: 'EUR',
          balanceCents: 10000,
          includedInSpendable: true,
        },
      ],
      protectedGoals: [
        {
          id: 'goal-1',
          name: 'Emergency Cushion',
          targetCents: 8000,
          allocatedCents: 8000,
          dueAtIso: '2026-12-01T00:00:00Z',
          protected: true,
        },
      ],
    });
    const intent = makeIntent({ amountCents: 2500 });

    const res = evaluatePurchase(snapshot, intent);
    expect(res.verdict).toBe('NO');
    expect(res.reasonCode).toBe('GOAL_AT_RISK');
    expect(res.safeBeforeCents).toBe(2000);
    expect(res.safeAfterCents).toBe(-500);
    expect(res.preExistingShortfallCents).toBe(0);
    expect(res.projectedShortfallCents).toBe(500);
    expect(res.goalImpactCents).toBe(-500);
    expect(res.affectedGoalName).toBe('Emergency Cushion');
    expect(res.saveForLaterEligible).toBe(true);

    // Rubric headline fixture: NO · €150 headphones putting Laptop goal €100 short
    const rubricRes = evaluatePurchase(
      SYNTHETIC_HEADPHONES_NO_SCENARIO.snapshot,
      SYNTHETIC_HEADPHONES_NO_SCENARIO.intent,
    );
    expect(rubricRes.verdict).toBe('NO');
    expect(rubricRes.reasonCode).toBe('GOAL_AT_RISK');
    expect(rubricRes.amountCents).toBe(15000);
    expect(rubricRes.safeBeforeCents).toBe(5000);
    expect(rubricRes.safeAfterCents).toBe(-10000);
    expect(rubricRes.projectedShortfallCents).toBe(10000);
    expect(rubricRes.goalImpactCents).toBe(-10000);
    expect(rubricRes.affectedGoalName).toBe('Laptop');
    expect(rubricRes.saveForLaterEligible).toBe(true);

    // Also verify NEW_SHORTFALL when no protected goals are present
    const noGoalRes = evaluatePurchase(
      makeSnapshot({
        accounts: [
          {
            id: 'acct-bank',
            name: 'Checking',
            type: 'BANK_EUR',
            currency: 'EUR',
            balanceCents: 2000,
            includedInSpendable: true,
          },
        ],
      }),
      makeIntent({ amountCents: 3500 }),
    );
    expect(noGoalRes.verdict).toBe('NO');
    expect(noGoalRes.reasonCode).toBe('NEW_SHORTFALL');
    expect(noGoalRes.goalImpactCents).toBe(0);
    expect(noGoalRes.projectedShortfallCents).toBe(1500);
  });

  it('3. Existing vs. worsened shortfall (EXISTING_SHORTFALL_WORSENED) reports preexisting and projected distinctly', () => {
    // Case A: Already at -€15.00 safe, €10.00 purchase -> 1500 vs 2500
    const overdrawnSnap = makeSnapshot({
      accounts: [
        {
          id: 'acct-bank',
          name: 'Checking',
          type: 'BANK_EUR',
          currency: 'EUR',
          balanceCents: -1500,
          includedInSpendable: true,
        },
      ],
    });
    const resA = evaluatePurchase(overdrawnSnap, makeIntent({ amountCents: 1000 }));
    expect(resA.verdict).toBe('NO');
    expect(resA.reasonCode).toBe('EXISTING_SHORTFALL_WORSENED');
    expect(resA.safeBeforeCents).toBe(-1500);
    expect(resA.safeAfterCents).toBe(-2500);
    expect(resA.preExistingShortfallCents).toBe(1500);
    expect(resA.projectedShortfallCents).toBe(2500);
    expect(resA.saveForLaterEligible).toBe(true);

    // Case B: Goal needs €200, baseline covers €180 (€20 existing shortfall), €10 worsens to €30
    const goalShortSnap = makeSnapshot({
      accounts: [
        {
          id: 'acct-bank',
          name: 'Checking',
          type: 'BANK_EUR',
          currency: 'EUR',
          balanceCents: 18000,
          includedInSpendable: true,
        },
      ],
      protectedGoals: [
        {
          id: 'goal-200',
          name: 'Laptop',
          targetCents: 20000,
          allocatedCents: 20000,
          dueAtIso: '2026-12-01T00:00:00Z',
          protected: true,
        },
      ],
    });
    const resB = evaluatePurchase(goalShortSnap, makeIntent({ amountCents: 1000 }));
    expect(resB.verdict).toBe('NO');
    expect(resB.reasonCode).toBe('EXISTING_SHORTFALL_WORSENED');
    expect(resB.preExistingShortfallCents).toBe(2000);
    expect(resB.projectedShortfallCents).toBe(3000);
    expect(resB.goalImpactCents).toBe(-1000);
    expect(resB.affectedGoalName).toBe('Laptop');
  });

  it('4. Hold + posted dedup and own-transfer spend accounting without double counting', () => {
    // €200 booked + unreflected €40 active hold must NOT approve €170
    const unreflectedSnap = makeSnapshot({
      accounts: [
        {
          id: 'acct-bank',
          name: 'Checking',
          type: 'BANK_EUR',
          currency: 'EUR',
          balanceCents: 20000,
          includedInSpendable: true,
        },
      ],
      activeHolds: [
        {
          id: 'hold-40',
          amountCents: 4000,
          createdAtIso: '2026-11-24T10:00:00Z',
          categoryId: 'dining',
          status: 'ACTIVE',
        },
      ],
    });
    const blockedRes = evaluatePurchase(unreflectedSnap, makeIntent({ amountCents: 17000 }));
    expect(blockedRes.verdict).toBe('NO');
    expect(blockedRes.safeBeforeCents).toBe(16000);

    // Once €40 hold is matched/settled to a posted debit leaving €160 booked, remaining is €160 (not €120)
    const settledSnap = makeSnapshot({
      accounts: [
        {
          id: 'acct-bank',
          name: 'Checking',
          type: 'BANK_EUR',
          currency: 'EUR',
          balanceCents: 16000,
          includedInSpendable: true,
        },
      ],
      activeHolds: [
        {
          id: 'hold-40',
          amountCents: 4000,
          createdAtIso: '2026-11-24T10:00:00Z',
          categoryId: 'dining',
          matchedDebitId: 'debit-40',
          status: 'SETTLED',
        },
      ],
      postedDebits: [
        {
          id: 'debit-40',
          amountCents: 4000,
          postedAtIso: '2026-11-24T11:00:00Z',
          categoryId: 'dining',
          isOwnTransfer: false,
          matchedHoldId: 'hold-40',
        },
      ],
    });
    const settledRes = evaluatePurchase(settledSnap, makeIntent({ amountCents: 16000 }));
    expect(settledRes.verdict).toBe('YES');
    expect(settledRes.safeBeforeCents).toBe(16000);
    expect(settledRes.safeAfterCents).toBe(0);

    // €40 matched hold+posted + €60 matched confirmed bill+posted + €200 own internal transfer -> effective spend €100
    const mixedSnap = makeSnapshot({
      accounts: [
        {
          id: 'acct-bank',
          name: 'Checking',
          type: 'BANK_EUR',
          currency: 'EUR',
          balanceCents: 30000,
          includedInSpendable: true,
        },
      ],
      activeHolds: [
        {
          id: 'hold-40',
          amountCents: 4000,
          createdAtIso: '2026-11-24T10:00:00Z',
          status: 'ACTIVE',
          // Even if hold status stayed ACTIVE, postedDebit.matchedHoldId retires it
        },
      ],
      recurringBills: [
        {
          id: 'bill-60',
          label: 'Phone',
          amountCents: 6000,
          dueAtIso: '2026-11-26T00:00:00Z',
          status: 'CONFIRMED',
          categoryId: 'utilities',
        },
      ],
      postedDebits: [
        {
          id: 'debit-40',
          amountCents: 4000,
          postedAtIso: '2026-11-24T11:00:00Z',
          categoryId: 'dining',
          isOwnTransfer: false,
          matchedHoldId: 'hold-40',
        },
        {
          id: 'debit-60',
          amountCents: 6000,
          postedAtIso: '2026-11-24T11:30:00Z',
          categoryId: 'utilities',
          isOwnTransfer: false,
          matchedBillId: 'bill-60',
        },
        {
          id: 'debit-transfer-200',
          amountCents: 20000,
          postedAtIso: '2026-11-24T11:45:00Z',
          categoryId: 'transfer',
          isOwnTransfer: true,
        },
      ],
    });
    const summary = summarizeSpend(mixedSnap);
    expect(summary.totalNonTransferSpendCents).toBe(10000);
    expect(summary.totalOwnTransferVolumeCents).toBe(20000);
    expect(summary.transferSpendCents).toBe(0);

    const mixedVerdict = evaluatePurchase(mixedSnap, makeIntent({ amountCents: 30000 }));
    expect(mixedVerdict.verdict).toBe('YES');
    expect(mixedVerdict.safeBeforeCents).toBe(30000);
  });

  it('5. Early rent debit retires matched CONFIRMED bill reserve without double subtraction', () => {
    const snap = makeSnapshot({
      accounts: [
        {
          id: 'acct-bank',
          name: 'Checking',
          type: 'BANK_EUR',
          currency: 'EUR',
          balanceCents: 50000,
          includedInSpendable: true,
        },
      ],
      recurringBills: [
        {
          id: 'bill-rent',
          label: 'Rent',
          amountCents: 40000,
          dueAtIso: '2026-11-28T08:00:00Z',
          status: 'CONFIRMED',
          categoryId: 'housing',
          retiredByDebitId: 'debit-rent-early',
        },
      ],
      postedDebits: [
        {
          id: 'debit-rent-early',
          amountCents: 40000,
          postedAtIso: '2026-11-23T09:00:00Z',
          categoryId: 'housing',
          isOwnTransfer: false,
          matchedBillId: 'bill-rent',
        },
      ],
    });

    const res = evaluatePurchase(snap, makeIntent({ amountCents: 45000 }));
    expect(res.verdict).toBe('YES');
    expect(res.safeBeforeCents).toBe(50000);
    expect(res.safeAfterCents).toBe(5000);
  });

  it('6. Unconfirmed SUGGESTED recurring bill (€50) excluded from baseline until confirmed', () => {
    const baseAccounts = [
      {
        id: 'acct-bank',
        name: 'Checking',
        type: 'BANK_EUR' as const,
        currency: 'EUR' as const,
        balanceCents: 20000,
        includedInSpendable: true,
      },
    ];
    const suggestedSnap = makeSnapshot({
      accounts: baseAccounts,
      recurringBills: [
        {
          id: 'bill-suggested',
          label: 'Suggested Gym',
          amountCents: 5000,
          dueAtIso: '2026-11-27T08:00:00Z',
          status: 'SUGGESTED',
          categoryId: 'health',
        },
      ],
    });

    // Purchase €100 fits under both €150 (with suggested) and €200 (without suggested)
    const suggestedRes = evaluatePurchase(suggestedSnap, makeIntent({ amountCents: 10000 }));
    expect(suggestedRes.verdict).toBe('YES');
    expect(suggestedRes.safeBeforeCents).toBe(20000);

    // Flipping bill to CONFIRMED reduces safe-to-spend by €50 (to €150)
    const confirmedSnap = makeSnapshot({
      accounts: baseAccounts,
      recurringBills: [
        {
          id: 'bill-suggested',
          label: 'Suggested Gym',
          amountCents: 5000,
          dueAtIso: '2026-11-27T08:00:00Z',
          status: 'CONFIRMED',
          categoryId: 'health',
        },
      ],
    });
    const confirmedRes = evaluatePurchase(confirmedSnap, makeIntent({ amountCents: 10000 }));
    expect(confirmedRes.verdict).toBe('YES');
    expect(confirmedRes.safeBeforeCents).toBe(15000);
    expect(confirmedRes.safeAfterCents).toBe(5000);
  });

  it('7. Bounded uncertainty flip gate returns REFRESH_REQUIRED when bounds diverge and deterministic verdict when bounds agree', () => {
    // €1,000 booked, €100 ambiguous hold + €100 confirmed bill (1 or 2 payments), €700 floor, €150 candidate
    // 1 payment -> €750 left vs €700 floor (+€50 safe, YES); 2 payments -> €650 left vs €700 floor (-€50, NO) -> REFRESH_REQUIRED
    const overlapSnap = makeSnapshot({
      accounts: [
        {
          id: 'acct-bank',
          name: 'Checking',
          type: 'BANK_EUR',
          currency: 'EUR',
          balanceCents: 100000,
          includedInSpendable: true,
        },
      ],
      activeHolds: [
        {
          id: 'hold-ambig-100',
          amountCents: 10000,
          createdAtIso: '2026-11-24T11:00:00Z',
          categoryId: 'utilities',
          possibleBillId: 'bill-conf-100',
          status: 'AMBIGUOUS',
        },
      ],
      recurringBills: [
        {
          id: 'bill-conf-100',
          label: 'Electric',
          amountCents: 10000,
          dueAtIso: '2026-11-27T08:00:00Z',
          status: 'CONFIRMED',
          categoryId: 'utilities',
        },
      ],
      protectedGoals: [
        {
          id: 'goal-700',
          name: 'Reserve',
          targetCents: 70000,
          allocatedCents: 70000,
          dueAtIso: '2026-12-01T00:00:00Z',
          protected: true,
        },
      ],
    });

    const overlapRes = evaluatePurchase(overlapSnap, makeIntent({ amountCents: 15000 }));
    expect(overlapRes.verdict).toBe('REFRESH_REQUIRED');
    expect(overlapRes.reasonCode).toBe('UNCERTAIN_DATA');
    expect(overlapRes.saveForLaterEligible).toBe(false);

    // +€20 safe + €30 SUGGESTED bill: €10 flips (REFRESH_REQUIRED), €50 is NO under both bounds -> NO
    const suggestedFlipSnap = makeSnapshot({
      accounts: [
        {
          id: 'acct-bank',
          name: 'Checking',
          type: 'BANK_EUR',
          currency: 'EUR',
          balanceCents: 2000,
          includedInSpendable: true,
        },
      ],
      recurringBills: [
        {
          id: 'bill-sug-30',
          label: 'Suggested Subscription',
          amountCents: 3000,
          dueAtIso: '2026-11-26T08:00:00Z',
          status: 'SUGGESTED',
          categoryId: 'discretionary',
        },
      ],
    });

    const tenRes = evaluatePurchase(suggestedFlipSnap, makeIntent({ amountCents: 1000 }));
    expect(tenRes.verdict).toBe('REFRESH_REQUIRED');
    expect(tenRes.reasonCode).toBe('UNCERTAIN_DATA');

    const fiftyRes = evaluatePurchase(suggestedFlipSnap, makeIntent({ amountCents: 5000 }));
    expect(fiftyRes.verdict).toBe('NO');
    expect(fiftyRes.reasonCode).toBe('NEW_SHORTFALL');
    expect(fiftyRes.safeBeforeCents).toBe(2000);
    expect(fiftyRes.safeAfterCents).toBe(-3000);
    expect(fiftyRes.saveForLaterEligible).toBe(true);
  });

  it('8. Event-time pre-payday solvency prevents later payday from masking an earlier bill deficit', () => {
    // €100 available, €120 confirmed bill due tomorrow, €100 payday scheduled AFTER the bill -> NO
    const timingDeficitSnap = makeSnapshot({
      asOfIso: '2026-11-24T12:00:00Z',
      nextPaydayIso: '2026-11-28T08:00:00Z',
      accounts: [
        {
          id: 'acct-bank',
          name: 'Checking',
          type: 'BANK_EUR',
          currency: 'EUR',
          balanceCents: 10000,
          includedInSpendable: true,
        },
      ],
      recurringBills: [
        {
          id: 'bill-tomorrow',
          label: 'Insurance',
          amountCents: 12000,
          dueAtIso: '2026-11-25T09:00:00Z',
          status: 'CONFIRMED',
          categoryId: 'utilities',
        },
      ],
      scheduledIncomes: [
        {
          id: 'inc-payday',
          label: 'Payday',
          amountCents: 10000,
          expectedAtIso: '2026-11-27T08:00:00Z',
          confirmed: true,
        },
      ],
    });

    const res = evaluatePurchase(timingDeficitSnap, makeIntent({ amountCents: 1000 }));
    expect(res.verdict).toBe('NO');
    expect(res.reasonCode).toBe('EXISTING_SHORTFALL_WORSENED');
    expect(res.safeBeforeCents).toBe(-2000);
    expect(res.safeAfterCents).toBe(-3000);

    // Conversely, if confirmed income arrives BEFORE the €120 bill, solvency at bill time passes
    const incomeBeforeBillSnap = makeSnapshot({
      ...timingDeficitSnap,
      scheduledIncomes: [
        {
          id: 'inc-early',
          label: 'Early Deposit',
          amountCents: 10000,
          expectedAtIso: '2026-11-25T06:00:00Z',
          confirmed: true,
        },
      ],
    });
    const okRes = evaluatePurchase(incomeBeforeBillSnap, makeIntent({ amountCents: 1000 }));
    expect(okRes.verdict).toBe('YES');
    expect(okRes.safeBeforeCents).toBe(8000);
    expect(okRes.safeAfterCents).toBe(7000);
  });

  it('9. Category cap exceeded (CATEGORY_CAP_EXCEEDED) and candidateCategoryIds ambiguity (CLARIFY vs YES)', () => {
    const capSnap = makeSnapshot({
      accounts: [
        {
          id: 'acct-bank',
          name: 'Checking',
          type: 'BANK_EUR',
          currency: 'EUR',
          balanceCents: 50000,
          includedInSpendable: true,
        },
      ],
      categoryCaps: [
        {
          categoryId: 'cat_a',
          label: 'Category A',
          monthlyLimitCents: 5000,
          spentCents: 4500, // €5 left
        },
        {
          categoryId: 'cat_b',
          label: 'Category B',
          monthlyLimitCents: 10000,
          spentCents: 5000, // €50 left
        },
        {
          categoryId: 'groceries',
          label: 'Groceries',
          monthlyLimitCents: 20000,
          spentCents: 12000, // €80 left
        },
        {
          categoryId: 'discretionary',
          label: 'Discretionary',
          monthlyLimitCents: 10000,
          spentCents: 8000, // €20 left
        },
      ],
    });

    // Global safe-to-spend €500 suffices, but cat_a only has €5 left -> NO (CATEGORY_CAP_EXCEEDED)
    const capExceededRes = evaluatePurchase(
      capSnap,
      makeIntent({ amountCents: 1000, categoryId: 'cat_a' }),
    );
    expect(capExceededRes.verdict).toBe('NO');
    expect(capExceededRes.reasonCode).toBe('CATEGORY_CAP_EXCEEDED');
    expect(capExceededRes.preExistingShortfallCents).toBe(0);
    expect(capExceededRes.projectedShortfallCents).toBe(500);
    expect(capExceededRes.saveForLaterEligible).toBe(true);

    // €10 candidate ambiguous between cat_a (€5 left) and cat_b (€50 left) -> CLARIFY
    const clarifyAB = evaluatePurchase(
      capSnap,
      makeIntent({
        amountCents: 1000,
        categoryId: 'cat_a',
        categoryConfidence: 'AMBIGUOUS',
        candidateCategoryIds: ['cat_a', 'cat_b'],
      }),
    );
    expect(clarifyAB.verdict).toBe('CLARIFY');
    expect(clarifyAB.reasonCode).toBe('AMBIGUOUS_INPUT');
    expect(clarifyAB.saveForLaterEligible).toBe(false);

    // €35 groceries (€80 left) vs discretionary (€20 left) -> CLARIFY
    const clarifyGrocDisc = evaluatePurchase(
      capSnap,
      makeIntent({
        amountCents: 3500,
        categoryId: 'groceries',
        categoryConfidence: 'AMBIGUOUS',
        candidateCategoryIds: ['groceries', 'discretionary'],
      }),
    );
    expect(clarifyGrocDisc.verdict).toBe('CLARIFY');
    expect(clarifyGrocDisc.reasonCode).toBe('AMBIGUOUS_INPUT');

    // Also test exported synthetic CLARIFY scenario
    const syntheticClarifyRes = evaluatePurchase(
      SYNTHETIC_CLARIFY_SCENARIO.snapshot,
      SYNTHETIC_CLARIFY_SCENARIO.intent,
    );
    expect(syntheticClarifyRes.verdict).toBe('CLARIFY');
    expect(syntheticClarifyRes.reasonCode).toBe('AMBIGUOUS_INPUT');

    // If BOTH candidate caps allow it (€15 fits groceries €80 left AND discretionary €20 left) -> YES
    const bothAllowRes = evaluatePurchase(
      capSnap,
      makeIntent({
        amountCents: 1500,
        categoryId: 'groceries',
        categoryConfidence: 'AMBIGUOUS',
        candidateCategoryIds: ['groceries', 'discretionary'],
      }),
    );
    expect(bothAllowRes.verdict).toBe('YES');
    expect(bothAllowRes.reasonCode).toBe('WITHIN_SAFE_SPEND');
  });

  it('10. Stale snapshot cannot yield YES and returns REFRESH_REQUIRED (UNCERTAIN_DATA)', () => {
    const snap = makeSnapshot({
      asOfIso: '2026-11-24T10:00:00Z',
      freshnessMaxAgeSeconds: 1800, // 30 minutes
      accounts: [
        {
          id: 'acct-bank',
          name: 'Checking',
          type: 'BANK_EUR',
          currency: 'EUR',
          balanceCents: 50000,
          includedInSpendable: true,
        },
      ],
    });
    const intent = makeIntent({
      amountCents: 1000,
      requestedAtIso: '2026-11-24T10:05:00Z',
    });

    // Fresh when options.nowIso is within 1800s
    const freshRes = evaluatePurchase(snap, intent, { nowIso: '2026-11-24T10:25:00Z' });
    expect(freshRes.verdict).toBe('YES');

    // Stale when options.nowIso is past asOfIso + freshnessMaxAgeSeconds
    const staleRes = evaluatePurchase(snap, intent, { nowIso: '2026-11-24T10:30:01Z' });
    expect(staleRes.verdict).toBe('REFRESH_REQUIRED');
    expect(staleRes.reasonCode).toBe('UNCERTAIN_DATA');
    expect(staleRes.saveForLaterEligible).toBe(false);
  });

  it('11. Daily pace helper computes integer EUR cents without creating cents', () => {
    const before = computeDailyPace(14400, 6);
    expect(before.dailyPaceCents).toBe(2400);

    const after = computeDailyPace(14400 - 8000, 6);
    expect(after.safeCents).toBe(6400);
    expect(after.dailyPaceCents).toBe(1067);

    const deficit = computeDailyPace(-1500, 6);
    expect(deficit.dailyPaceCents).toBe(0);
  });

  it('12. ATM-to-cash own transfer (€100 bank -> cash, then €12 cash debit) reports €0 transfer spend and €12 spend', () => {
    const atmSnap = makeSnapshot({
      accounts: [
        {
          id: 'acct-bank',
          name: 'Checking',
          type: 'BANK_EUR',
          currency: 'EUR',
          balanceCents: 40000, // started at €500, withdrew €100 to cash
          includedInSpendable: true,
        },
        {
          id: 'acct-cash',
          name: 'Cash Wallet',
          type: 'CASH_EUR',
          currency: 'EUR',
          balanceCents: 8800, // received €100, spent €12
          includedInSpendable: true,
        },
      ],
      postedDebits: [
        {
          id: 'debit-atm-100',
          amountCents: 10000,
          postedAtIso: '2026-11-24T09:00:00Z',
          categoryId: 'transfer',
          isOwnTransfer: true,
        },
        {
          id: 'debit-cash-12',
          amountCents: 1200,
          postedAtIso: '2026-11-24T10:30:00Z',
          categoryId: 'dining',
          isOwnTransfer: false,
        },
      ],
    });

    const summary = summarizeSpend(atmSnap);
    expect(summary.totalOwnTransferVolumeCents).toBe(10000);
    expect(summary.transferSpendCents).toBe(0);
    expect(summary.totalNonTransferSpendCents).toBe(1200);
    expect(summary.spendByCategoryCents).toEqual({ dining: 1200 });

    const res = evaluatePurchase(atmSnap, makeIntent({ amountCents: 8800 }));
    expect(res.verdict).toBe('YES');
    expect(res.safeBeforeCents).toBe(48800); // €500 - €12 = €488 consolidated liquidity
    expect(res.safeAfterCents).toBe(40000);
  });

  it('Synthetic & Keyless demo fixtures evaluate deterministically and invalid floats fail validation', () => {
    const yesRes = evaluatePurchase(SYNTHETIC_YES_SCENARIO.snapshot, SYNTHETIC_YES_SCENARIO.intent);
    expect(yesRes.verdict).toBe('YES');
    expect(yesRes.dataMode).toBe('SYNTHETIC_SESSION');

    const keylessRes = evaluatePurchase(
      KEYLESS_FIXTURE_SNAPSHOT,
      makeIntent({ amountCents: 5000, categoryId: 'groceries' }),
    );
    expect(keylessRes.verdict).toBe('YES');
    expect(keylessRes.dataMode).toBe('KEYLESS_FIXTURE');

    expect(() =>
      evaluatePurchase(
        makeSnapshot(),
        makeIntent({ amountCents: 12.5 }),
      ),
    ).toThrow(ContractValidationError);
  });

  describe('review-fix regressions', () => {
    const bill = (o: Record<string, unknown> = {}) => ({
      id: 'b1',
      label: 'Utility',
      amountCents: 10000,
      dueAtIso: '2026-11-27T08:00:00Z',
      status: 'CONFIRMED' as const,
      categoryId: 'utilities',
      ...o,
    });
    const goalOf = (o: Record<string, unknown> = {}) => ({
      id: 'g1',
      name: 'Laptop',
      targetCents: 20000,
      allocatedCents: 8000,
      dueAtIso: '2026-12-31T00:00:00Z',
      protected: true,
      ...o,
    });
    const cap = (categoryId: string, left: number) => ({
      categoryId,
      label: categoryId,
      monthlyLimitCents: 10000,
      spentCents: 10000 - left,
    });

    it('R1. AMBIGUOUS hold larger than its possibleBillId bill never yields YES when both bounds say NO', () => {
      const snap = makeSnapshot({
        activeHolds: [
          { id: 'h1', amountCents: 15000, status: 'AMBIGUOUS', possibleBillId: 'b1', createdAtIso: '2026-11-24T10:00:00Z' },
        ],
        recurringBills: [bill()],
      });
      const res = evaluatePurchase(snap, makeIntent({ amountCents: 7500 }));
      expect(res.verdict).toBe('REFRESH_REQUIRED');
      expect(res.reasonCode).toBe('UNCERTAIN_DATA');
    });

    it('R2. ACTIVE hold paired with a future bill stays reserved now; intervening income cannot mask it', () => {
      const snap = makeSnapshot({
        accounts: [
          { id: 'a', name: 'Main', type: 'BANK_EUR', currency: 'EUR', balanceCents: 10000, includedInSpendable: true },
        ],
        activeHolds: [
          { id: 'h1', amountCents: 10000, status: 'ACTIVE', categoryId: 'utilities', possibleBillId: 'b1', createdAtIso: '2026-11-24T11:00:00Z' },
        ],
        recurringBills: [bill()],
        scheduledIncomes: [
          { id: 'i1', label: 'Pay', amountCents: 10000, expectedAtIso: '2026-11-26T08:00:00Z', confirmed: true },
        ],
      });
      const res = evaluatePurchase(snap, makeIntent({ amountCents: 5000 }));
      expect(res.verdict).toBe('NO');
      expect(res.reasonCode).toBe('NEW_SHORTFALL');
    });

    it('R3. Bound ordering: min <= baseline <= max safe-before across hold/bill/income combos', () => {
      const holdVariants = [
        [],
        [{ id: 'h1', amountCents: 15000, status: 'AMBIGUOUS' as const, possibleBillId: 'b1', createdAtIso: '2026-11-24T10:00:00Z' }],
        [{ id: 'h1', amountCents: 15000, status: 'ACTIVE' as const, possibleBillId: 'b1', createdAtIso: '2026-11-24T10:00:00Z' }],
        [{ id: 'h1', amountCents: 4000, status: 'ACTIVE' as const, possibleBillId: 'b1', createdAtIso: '2026-11-24T10:00:00Z' }],
        [{ id: 'h1', amountCents: 10000, status: 'AMBIGUOUS' as const, createdAtIso: '2026-11-24T10:00:00Z' }],
      ];
      const billVariants = [[], [bill()], [bill({ status: 'SUGGESTED' })]];
      const incomeVariants = [
        [],
        [{ id: 'i1', label: 'Pay', amountCents: 10000, expectedAtIso: '2026-11-26T08:00:00Z', confirmed: true }],
        [{ id: 'i1', label: 'Pay', amountCents: 10000, expectedAtIso: '2026-11-26T08:00:00Z', confirmed: false }],
      ];
      const nowIso = '2026-11-24T12:10:00Z';
      for (const activeHolds of holdVariants)
        for (const recurringBills of billVariants)
          for (const scheduledIncomes of incomeVariants) {
            const snap = makeSnapshot({ activeHolds, recurringBills, scheduledIncomes });
            const r = reconcileSnapshot(snap, nowIso);
            const common = {
              totalLiquidityCents: r.totalLiquidityCents,
              protectedGoalFloorCents: 0,
              categoryCaps: [],
              categoryId: 'groceries',
              amountCents: 1,
              nowMs: Date.parse(nowIso),
            };
            const min = evaluateBound({
              ...common,
              holdsCents: r.pessimisticHoldsCents,
              bills: [...r.unretiredConfirmedBills, ...r.unretiredSuggestedBills],
              incomes: r.confirmedIncomes,
            }).safeBeforeCents;
            const base = evaluateBound({
              ...common,
              holdsCents: r.baselineHoldsCents,
              bills: r.unretiredConfirmedBills,
              incomes: r.confirmedIncomes,
            }).safeBeforeCents;
            const max = evaluateBound({
              ...common,
              holdsCents: r.optimisticHoldsCents,
              bills: r.optimisticConfirmedBills,
              incomes: [...r.confirmedIncomes, ...r.unconfirmedIncomes],
            }).safeBeforeCents;
            expect(min).toBeLessThanOrEqual(base);
            expect(base).toBeLessThanOrEqual(max);
          }
    });

    it('R4. candidateCategoryIds omitting intent.categoryId still evaluates it (CLARIFY, not YES)', () => {
      const snap = makeSnapshot({
        accounts: [
          { id: 'a', name: 'Main', type: 'BANK_EUR', currency: 'EUR', balanceCents: 50000, includedInSpendable: true },
        ],
        categoryCaps: [cap('groceries', 8000), cap('dining', 7500), cap('discretionary', 2000)],
      });
      const res = evaluatePurchase(
        snap,
        makeIntent({
          amountCents: 3500,
          categoryId: 'discretionary',
          categoryConfidence: 'AMBIGUOUS',
          candidateCategoryIds: ['groceries', 'dining'],
        }),
      );
      expect(res.verdict).toBe('CLARIFY');
      expect(res.reasonCode).toBe('AMBIGUOUS_INPUT');
      expect(res.categoryId).toBe('discretionary');
    });

    it('R5. CLARIFY numbers are independent of candidateCategoryIds order', () => {
      const snap = makeSnapshot({
        accounts: [
          { id: 'a', name: 'Main', type: 'BANK_EUR', currency: 'EUR', balanceCents: 50000, includedInSpendable: true },
        ],
        categoryCaps: [cap('cat_a', 500), cap('cat_b', 5000)],
      });
      const mk = (ids: string[]) =>
        evaluatePurchase(
          snap,
          makeIntent({ amountCents: 1000, categoryId: 'cat_a', categoryConfidence: 'AMBIGUOUS', candidateCategoryIds: ids }),
        );
      const fwd = mk(['cat_a', 'cat_b']);
      const rev = mk(['cat_b', 'cat_a']);
      expect(fwd.verdict).toBe('CLARIFY');
      expect(rev).toEqual(fwd);
      expect(fwd.projectedShortfallCents).toBe(0);
      expect(fwd.preExistingShortfallCents).toBe(0);
    });

    it('R6. AMBIGUOUS category with a global-solvency NO stays NO (GOAL_AT_RISK, save-for-later eligible)', () => {
      const snap = makeSnapshot({
        accounts: [
          { id: 'a', name: 'Main', type: 'BANK_EUR', currency: 'EUR', balanceCents: 10000, includedInSpendable: true },
        ],
        protectedGoals: [goalOf()],
      });
      const res = evaluatePurchase(
        snap,
        makeIntent({ amountCents: 5000, categoryId: 'electronics', categoryConfidence: 'AMBIGUOUS' }),
      );
      expect(res.verdict).toBe('NO');
      expect(res.reasonCode).toBe('GOAL_AT_RISK');
      expect(res.goalImpactCents).toBe(-3000);
      expect(res.saveForLaterEligible).toBe(true);
    });

    it('R7. AMBIGUOUS category on a YES still CLARIFYs, also when stale (same precedence as multi-candidate)', () => {
      const fresh = evaluatePurchase(makeSnapshot(), makeIntent({ categoryConfidence: 'AMBIGUOUS' }));
      expect(fresh.verdict).toBe('CLARIFY');
      const stale = evaluatePurchase(
        makeSnapshot(),
        makeIntent({ categoryConfidence: 'AMBIGUOUS', requestedAtIso: '2026-11-25T12:00:00Z' }),
      );
      expect(stale.verdict).toBe('CLARIFY');
    });

    it('R8. Existing shortfall beyond the goal floor reports positive zero goalImpactCents (never -0)', () => {
      const snap = makeSnapshot({
        accounts: [
          { id: 'a', name: 'Main', type: 'BANK_EUR', currency: 'EUR', balanceCents: 1000, includedInSpendable: true },
        ],
        activeHolds: [
          { id: 'h1', amountCents: 2000, status: 'ACTIVE', createdAtIso: '2026-11-24T10:00:00Z' },
        ],
        protectedGoals: [goalOf({ allocatedCents: 1000 })],
      });
      const res = evaluatePurchase(snap, makeIntent({ amountCents: 500 }));
      expect(res.verdict).toBe('NO');
      expect(res.reasonCode).toBe('EXISTING_SHORTFALL_WORSENED');
      expect(Object.is(res.goalImpactCents, 0)).toBe(true);
    });

    it('R9. affectedGoalName prefers the earliest protected goal that actually holds money', () => {
      const snap = makeSnapshot({
        accounts: [
          { id: 'a', name: 'Main', type: 'BANK_EUR', currency: 'EUR', balanceCents: 10000, includedInSpendable: true },
        ],
        protectedGoals: [
          goalOf({ id: 'g0', name: 'Empty', allocatedCents: 0, dueAtIso: '2026-12-01T00:00:00Z' }),
          goalOf({ id: 'g1', name: 'Laptop', allocatedCents: 8000 }),
        ],
      });
      const res = evaluatePurchase(snap, makeIntent({ amountCents: 5000 }));
      expect(res.reasonCode).toBe('GOAL_AT_RISK');
      expect(res.affectedGoalName).toBe('Laptop');
    });
  });
});
