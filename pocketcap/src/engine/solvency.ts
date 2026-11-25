import {
  assertPositiveSafeInteger,
  assertSafeIntegerCents,
  type CategoryCap,
  type RecurringBill,
  type ScheduledIncome,
  type VerdictReasonCode,
} from '../contracts/index.ts';

export interface DailyPaceResult {
  readonly safeCents: number;
  readonly daysRemaining: number;
  readonly dailyPaceCents: number;
}

export interface BoundEvaluationInput {
  readonly totalLiquidityCents: number;
  readonly holdsCents: number;
  readonly bills: readonly RecurringBill[];
  readonly incomes: readonly ScheduledIncome[];
  readonly protectedGoalFloorCents: number;
  readonly primaryProtectedGoalName?: string;
  readonly categoryCaps: readonly CategoryCap[];
  readonly categoryId: string;
  readonly amountCents: number;
  readonly nowMs: number;
}

export interface BoundEvaluation {
  readonly verdict: 'YES' | 'NO';
  readonly reasonCode: Extract<
    VerdictReasonCode,
    | 'WITHIN_SAFE_SPEND'
    | 'GOAL_AT_RISK'
    | 'EXISTING_SHORTFALL_WORSENED'
    | 'NEW_SHORTFALL'
    | 'CATEGORY_CAP_EXCEEDED'
  >;
  readonly safeBeforeCents: number;
  readonly safeAfterCents: number;
  readonly preExistingShortfallCents: number;
  readonly projectedShortfallCents: number;
  readonly goalImpactCents: number;
  readonly affectedGoalName?: string;
}

/**
 * Pure daily pace helper for context display (never a hidden veto, never creates cents).
 */
export function computeDailyPace(safeCents: number, daysRemaining: number): DailyPaceResult {
  const validSafe = assertSafeIntegerCents(safeCents, 'safeCents');
  const validDays = assertPositiveSafeInteger(daysRemaining, 'daysRemaining');
  const dailyPaceCents = validSafe <= 0 ? 0 : Math.round(validSafe / validDays);
  return {
    safeCents: validSafe,
    daysRemaining: validDays,
    dailyPaceCents,
  };
}

/**
 * Evaluates event-time solvency across `nowMs` and every obligation timestamp
 * (`bill.dueAtIso`), protected goal floors, and category caps for a single bound.
 */
export function evaluateBound(input: BoundEvaluationInput): BoundEvaluation {
  const {
    totalLiquidityCents,
    holdsCents,
    bills,
    incomes,
    protectedGoalFloorCents,
    primaryProtectedGoalName,
    categoryCaps,
    categoryId,
    amountCents,
    nowMs,
  } = input;

  const eventTimeSet = new Set<number>([nowMs]);
  for (const bill of bills) {
    const dueMs = Date.parse(bill.dueAtIso);
    if (dueMs > nowMs) {
      eventTimeSet.add(dueMs);
    }
  }
  const eventTimes = Array.from(eventTimeSet).sort((a, b) => a - b);

  let minSafeBeforeCents = Number.POSITIVE_INFINITY;
  for (const t of eventTimes) {
    let inflowsAtT = 0;
    for (const inc of incomes) {
      if (Date.parse(inc.expectedAtIso) <= t) {
        inflowsAtT += inc.amountCents;
      }
    }

    let billsAtT = 0;
    for (const bill of bills) {
      if (Date.parse(bill.dueAtIso) <= t) {
        billsAtT += bill.amountCents;
      }
    }

    const safeAtT =
      totalLiquidityCents + inflowsAtT - holdsCents - billsAtT - protectedGoalFloorCents;
    if (safeAtT < minSafeBeforeCents) {
      minSafeBeforeCents = safeAtT;
    }
  }

  const safeBeforeCents = minSafeBeforeCents;
  const safeAfterCents = safeBeforeCents - amountCents;

  if (safeBeforeCents < 0) {
    const preExistingShortfallCents = -safeBeforeCents;
    const projectedShortfallCents = -safeAfterCents;
    const goalBreachBefore = Math.min(protectedGoalFloorCents, preExistingShortfallCents);
    const goalBreachAfter = Math.min(protectedGoalFloorCents, projectedShortfallCents);
    const goalDelta = goalBreachAfter - goalBreachBefore;
    const goalImpactCents = goalDelta === 0 ? 0 : -goalDelta;

    return {
      verdict: 'NO',
      reasonCode: 'EXISTING_SHORTFALL_WORSENED',
      safeBeforeCents,
      safeAfterCents,
      preExistingShortfallCents,
      projectedShortfallCents,
      goalImpactCents,
      ...(protectedGoalFloorCents > 0 && primaryProtectedGoalName !== undefined
        ? { affectedGoalName: primaryProtectedGoalName }
        : {}),
    };
  }

  if (safeAfterCents < 0) {
    const projectedShortfallCents = -safeAfterCents;
    if (protectedGoalFloorCents > 0) {
      const goalImpactCents = -Math.min(protectedGoalFloorCents, projectedShortfallCents);
      return {
        verdict: 'NO',
        reasonCode: 'GOAL_AT_RISK',
        safeBeforeCents,
        safeAfterCents,
        preExistingShortfallCents: 0,
        projectedShortfallCents,
        goalImpactCents,
        ...(primaryProtectedGoalName !== undefined
          ? { affectedGoalName: primaryProtectedGoalName }
          : {}),
      };
    }

    return {
      verdict: 'NO',
      reasonCode: 'NEW_SHORTFALL',
      safeBeforeCents,
      safeAfterCents,
      preExistingShortfallCents: 0,
      projectedShortfallCents,
      goalImpactCents: 0,
    };
  }

  const matchingCap = categoryCaps.find((cap) => cap.categoryId === categoryId);
  if (matchingCap && matchingCap.spentCents + amountCents > matchingCap.monthlyLimitCents) {
    const preExistingShortfallCents = Math.max(
      0,
      matchingCap.spentCents - matchingCap.monthlyLimitCents,
    );
    const projectedShortfallCents =
      matchingCap.spentCents + amountCents - matchingCap.monthlyLimitCents;
    return {
      verdict: 'NO',
      reasonCode: 'CATEGORY_CAP_EXCEEDED',
      safeBeforeCents,
      safeAfterCents,
      preExistingShortfallCents,
      projectedShortfallCents,
      goalImpactCents: 0,
    };
  }

  return {
    verdict: 'YES',
    reasonCode: 'WITHIN_SAFE_SPEND',
    safeBeforeCents,
    safeAfterCents,
    preExistingShortfallCents: 0,
    projectedShortfallCents: 0,
    goalImpactCents: 0,
  };
}
