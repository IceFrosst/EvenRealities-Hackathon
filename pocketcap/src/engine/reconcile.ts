import {
  validateBudgetSnapshot,
  type BudgetSnapshot,
  type PendingHold,
  type ProtectedGoal,
  type RecurringBill,
  type ScheduledIncome,
} from '../contracts/index.ts';

export interface SpendSummary {
  readonly totalNonTransferSpendCents: number;
  readonly totalOwnTransferVolumeCents: number;
  readonly transferSpendCents: 0;
  readonly spendDebitCount: number;
  readonly ownTransferCount: number;
  readonly spendByCategoryCents: Readonly<Record<string, number>>;
}

export interface HoldBillOverlap {
  readonly hold: PendingHold;
  readonly bill: RecurringBill;
}

export interface ReconciledSnapshot {
  readonly snapshot: BudgetSnapshot;
  readonly totalLiquidityCents: number;
  readonly unmatchedActiveHolds: readonly PendingHold[];
  readonly unmatchedAmbiguousHolds: readonly PendingHold[];
  readonly holdBillOverlaps: readonly HoldBillOverlap[];
  readonly unretiredConfirmedBills: readonly RecurringBill[];
  readonly unretiredSuggestedBills: readonly RecurringBill[];
  readonly confirmedIncomes: readonly ScheduledIncome[];
  readonly unconfirmedIncomes: readonly ScheduledIncome[];
  readonly pessimisticHoldsCents: number;
  readonly baselineHoldsCents: number;
  readonly optimisticHoldsCents: number;
  /** Confirmed bills with each ACTIVE-hold-paired bill reduced by the hold amount (omitted at 0). */
  readonly optimisticConfirmedBills: readonly RecurringBill[];
  readonly protectedGoalFloorCents: number;
  readonly protectedGoalFundingGapCents: number;
  readonly primaryProtectedGoal?: ProtectedGoal;
}

/**
 * Computes net non-transfer spend vs. internal transfer volume using the exact
 * PocketCap rule: own transfers (`isOwnTransfer: true`) never inflate spend.
 */
export function summarizeSpend(snapshot: BudgetSnapshot): SpendSummary {
  const validated = validateBudgetSnapshot(snapshot);
  let totalNonTransferSpendCents = 0;
  let totalOwnTransferVolumeCents = 0;
  let spendDebitCount = 0;
  let ownTransferCount = 0;
  const spendByCategory: Record<string, number> = {};

  for (const debit of validated.postedDebits) {
    if (debit.isOwnTransfer) {
      totalOwnTransferVolumeCents += debit.amountCents;
      ownTransferCount += 1;
    } else {
      totalNonTransferSpendCents += debit.amountCents;
      spendDebitCount += 1;
      spendByCategory[debit.categoryId] = (spendByCategory[debit.categoryId] ?? 0) + debit.amountCents;
    }
  }

  return {
    totalNonTransferSpendCents,
    totalOwnTransferVolumeCents,
    transferSpendCents: 0,
    spendDebitCount,
    ownTransferCount,
    spendByCategoryCents: spendByCategory,
  };
}

/**
 * Reconciles accounts, active/ambiguous holds, posted debits, recurring bills,
 * scheduled incomes, and protected goals without mutating inputs.
 */
export function reconcileSnapshot(snapshot: BudgetSnapshot, nowIso: string): ReconciledSnapshot {
  const nowMs = Date.parse(nowIso);
  const asOfMs = Date.parse(snapshot.asOfIso);
  const nextPaydayMs = Date.parse(snapshot.nextPaydayIso);

  let totalLiquidityCents = 0;
  for (const acct of snapshot.accounts) {
    if (acct.includedInSpendable) {
      totalLiquidityCents += acct.balanceCents;
    }
  }

  const matchedHoldIdsFromDebits = new Set<string>();
  const matchedBillIdsFromDebits = new Set<string>();
  for (const debit of snapshot.postedDebits) {
    if (debit.matchedHoldId !== undefined) {
      matchedHoldIdsFromDebits.add(debit.matchedHoldId);
    }
    if (debit.matchedBillId !== undefined) {
      matchedBillIdsFromDebits.add(debit.matchedBillId);
    }
  }

  const unmatchedHolds: PendingHold[] = [];
  const unmatchedActiveHolds: PendingHold[] = [];
  const unmatchedAmbiguousHolds: PendingHold[] = [];

  for (const hold of snapshot.activeHolds) {
    const isMatched =
      hold.status === 'SETTLED' ||
      hold.matchedDebitId !== undefined ||
      matchedHoldIdsFromDebits.has(hold.id);
    if (isMatched) {
      continue;
    }
    unmatchedHolds.push(hold);
    if (hold.status === 'AMBIGUOUS') {
      unmatchedAmbiguousHolds.push(hold);
    } else {
      unmatchedActiveHolds.push(hold);
    }
  }

  const unretiredConfirmedBills: RecurringBill[] = [];
  const unretiredSuggestedBills: RecurringBill[] = [];

  for (const bill of snapshot.recurringBills) {
    const isRetired = bill.retiredByDebitId !== undefined || matchedBillIdsFromDebits.has(bill.id);
    if (isRetired) {
      continue;
    }
    const dueMs = Date.parse(bill.dueAtIso);
    const inActiveWindow = dueMs <= nextPaydayMs || dueMs <= nowMs;
    if (!inActiveWindow) {
      continue;
    }
    if (bill.status === 'CONFIRMED') {
      unretiredConfirmedBills.push(bill);
    } else {
      unretiredSuggestedBills.push(bill);
    }
  }

  // Pair holds that may overlap with an unretired confirmed bill (1-to-1).
  const claimedBillIds = new Set<string>();
  const pairedHoldToBill = new Map<string, RecurringBill>();
  const holdBillOverlaps: HoldBillOverlap[] = [];

  // Pass 1: explicit possibleBillId links
  for (const hold of unmatchedHolds) {
    if (hold.possibleBillId === undefined) {
      continue;
    }
    const matchingBill = unretiredConfirmedBills.find(
      (b) => b.id === hold.possibleBillId && !claimedBillIds.has(b.id),
    );
    if (matchingBill) {
      claimedBillIds.add(matchingBill.id);
      pairedHoldToBill.set(hold.id, matchingBill);
      holdBillOverlaps.push({ hold, bill: matchingBill });
    }
  }

  // Pass 2: same amountCents + matching categoryId (or AMBIGUOUS hold without categoryId)
  for (const hold of unmatchedHolds) {
    if (pairedHoldToBill.has(hold.id)) {
      continue;
    }
    const matchingBill = unretiredConfirmedBills.find((b) => {
      if (claimedBillIds.has(b.id) || b.amountCents !== hold.amountCents) {
        return false;
      }
      if (hold.categoryId !== undefined) {
        return hold.categoryId === b.categoryId;
      }
      return hold.status === 'AMBIGUOUS';
    });
    if (matchingBill) {
      claimedBillIds.add(matchingBill.id);
      pairedHoldToBill.set(hold.id, matchingBill);
      holdBillOverlaps.push({ hold, bill: matchingBill });
    }
  }

  let pessimisticHoldsCents = 0;
  let baselineHoldsCents = 0;
  // Optimistic bound: ACTIVE holds stay reserved at `now` (they already block
  // liquidity and cannot be deferred past intervening income); AMBIGUOUS holds
  // contribute 0. The paired bill shrinks by the hold amount instead, so the
  // same obligation is not counted twice at its due time.
  let optimisticHoldsCents = 0;
  const optimisticBillAmounts = new Map<string, number>();

  for (const hold of unmatchedHolds) {
    pessimisticHoldsCents += hold.amountCents;
    if (hold.status === 'ACTIVE') {
      baselineHoldsCents += hold.amountCents;
      optimisticHoldsCents += hold.amountCents;
      const pairedBill = pairedHoldToBill.get(hold.id);
      if (pairedBill) {
        optimisticBillAmounts.set(
          pairedBill.id,
          Math.max(0, pairedBill.amountCents - hold.amountCents),
        );
      }
    }
  }

  const optimisticConfirmedBills: RecurringBill[] = [];
  for (const bill of unretiredConfirmedBills) {
    const amountCents = optimisticBillAmounts.get(bill.id) ?? bill.amountCents;
    if (amountCents > 0) {
      optimisticConfirmedBills.push(amountCents === bill.amountCents ? bill : { ...bill, amountCents });
    }
  }

  const confirmedIncomes: ScheduledIncome[] = [];
  const unconfirmedIncomes: ScheduledIncome[] = [];
  for (const inc of snapshot.scheduledIncomes ?? []) {
    const expectedMs = Date.parse(inc.expectedAtIso);
    if (expectedMs <= asOfMs) {
      continue;
    }
    if (inc.confirmed) {
      confirmedIncomes.push(inc);
    } else {
      unconfirmedIncomes.push(inc);
    }
  }

  const protectedGoals = snapshot.protectedGoals
    .filter((g) => g.protected)
    .slice()
    .sort((a, b) => {
      const dueDiff = Date.parse(a.dueAtIso) - Date.parse(b.dueAtIso);
      return dueDiff !== 0 ? dueDiff : a.id.localeCompare(b.id);
    });

  let protectedGoalFloorCents = 0;
  let protectedGoalFundingGapCents = 0;
  for (const goal of protectedGoals) {
    protectedGoalFloorCents += goal.allocatedCents;
    protectedGoalFundingGapCents += Math.max(0, goal.targetCents - goal.allocatedCents);
  }

  const primaryProtectedGoal = protectedGoals.find((g) => g.allocatedCents > 0) ?? protectedGoals[0];

  return {
    snapshot,
    totalLiquidityCents,
    unmatchedActiveHolds,
    unmatchedAmbiguousHolds,
    holdBillOverlaps,
    unretiredConfirmedBills,
    unretiredSuggestedBills,
    confirmedIncomes,
    unconfirmedIncomes,
    pessimisticHoldsCents,
    baselineHoldsCents,
    optimisticHoldsCents,
    optimisticConfirmedBills,
    protectedGoalFloorCents,
    protectedGoalFundingGapCents,
    ...(primaryProtectedGoal ? { primaryProtectedGoal } : {}),
  };
}
