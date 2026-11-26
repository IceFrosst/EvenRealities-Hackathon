import {
  ContractValidationError,
  assertIsoTimestamp,
  snapshotCurrency,
  validateBudgetSnapshot,
  validatePurchaseIntent,
  validateVerdictResult,
  type BudgetSnapshot,
  type PurchaseIntent,
  type VerdictResult,
} from '../contracts/index.ts';
import { reconcileSnapshot, type ReconciledSnapshot } from './reconcile.ts';
import { evaluateBound, type BoundEvaluation } from './solvency.ts';

export interface EvaluateOptions {
  readonly nowIso?: string;
}

function toVerdictResult(
  intent: PurchaseIntent,
  snapshot: BudgetSnapshot,
  nowIso: string,
  bound: BoundEvaluation,
): VerdictResult {
  return validateVerdictResult({
    schemaVersion: '1',
    verdict: bound.verdict,
    reasonCode: bound.reasonCode,
    amountCents: intent.amountCents,
    currency: intent.currency,
    categoryId: intent.categoryId,
    safeBeforeCents: bound.safeBeforeCents,
    safeAfterCents: bound.safeAfterCents,
    preExistingShortfallCents: bound.preExistingShortfallCents,
    projectedShortfallCents: bound.projectedShortfallCents,
    goalImpactCents: bound.goalImpactCents,
    ...(bound.affectedGoalName !== undefined ? { affectedGoalName: bound.affectedGoalName } : {}),
    saveForLaterEligible: bound.verdict === 'NO',
    evaluatedAtIso: nowIso,
    dataMode: snapshot.dataMode,
  });
}

function toUncertainResult(
  intent: PurchaseIntent,
  snapshot: BudgetSnapshot,
  nowIso: string,
  baseline: BoundEvaluation,
  verdict: 'CLARIFY' | 'REFRESH_REQUIRED',
  reasonCode: 'AMBIGUOUS_INPUT' | 'UNCERTAIN_DATA',
): VerdictResult {
  return validateVerdictResult({
    schemaVersion: '1',
    verdict,
    reasonCode,
    amountCents: intent.amountCents,
    currency: intent.currency,
    categoryId: intent.categoryId,
    safeBeforeCents: baseline.safeBeforeCents,
    safeAfterCents: baseline.safeAfterCents,
    preExistingShortfallCents: Math.max(0, -baseline.safeBeforeCents),
    projectedShortfallCents: Math.max(0, -baseline.safeAfterCents),
    goalImpactCents: 0,
    saveForLaterEligible: false,
    evaluatedAtIso: nowIso,
    dataMode: snapshot.dataMode,
  });
}

function evaluateCategoryWithUncertaintyGate(
  reconciled: ReconciledSnapshot,
  intent: PurchaseIntent,
  categoryId: string,
  nowIso: string,
): VerdictResult {
  const nowMs = Date.parse(nowIso);
  const common = {
    totalLiquidityCents: reconciled.totalLiquidityCents,
    protectedGoalFloorCents: reconciled.protectedGoalFloorCents,
    ...(reconciled.primaryProtectedGoal
      ? { primaryProtectedGoalName: reconciled.primaryProtectedGoal.name }
      : {}),
    categoryCaps: reconciled.snapshot.categoryCaps,
    categoryId,
    amountCents: intent.amountCents,
    nowMs,
  };

  const evalMin = evaluateBound({
    ...common,
    holdsCents: reconciled.pessimisticHoldsCents,
    bills: [...reconciled.unretiredConfirmedBills, ...reconciled.unretiredSuggestedBills],
    incomes: reconciled.confirmedIncomes,
  });

  const evalMax = evaluateBound({
    ...common,
    holdsCents: reconciled.optimisticHoldsCents,
    bills: reconciled.optimisticConfirmedBills,
    incomes: [...reconciled.confirmedIncomes, ...reconciled.unconfirmedIncomes],
  });

  const evalBaseline = evaluateBound({
    ...common,
    holdsCents: reconciled.baselineHoldsCents,
    bills: reconciled.unretiredConfirmedBills,
    incomes: reconciled.confirmedIncomes,
  });

  if (evalMin.verdict !== evalMax.verdict) {
    return toUncertainResult(
      intent,
      reconciled.snapshot,
      nowIso,
      evalBaseline,
      'REFRESH_REQUIRED',
      'UNCERTAIN_DATA',
    );
  }

  return toVerdictResult(intent, reconciled.snapshot, nowIso, evalBaseline);
}

function toOverrideVerdict(
  base: VerdictResult,
  verdict: 'CLARIFY' | 'REFRESH_REQUIRED',
  reasonCode: 'AMBIGUOUS_INPUT' | 'UNCERTAIN_DATA',
): VerdictResult {
  return validateVerdictResult({
    schemaVersion: base.schemaVersion,
    verdict,
    reasonCode,
    amountCents: base.amountCents,
    currency: base.currency,
    categoryId: base.categoryId,
    safeBeforeCents: base.safeBeforeCents,
    safeAfterCents: base.safeAfterCents,
    preExistingShortfallCents: Math.max(0, -base.safeBeforeCents),
    projectedShortfallCents: Math.max(0, -base.safeAfterCents),
    goalImpactCents: 0,
    saveForLaterEligible: false,
    evaluatedAtIso: base.evaluatedAtIso,
    dataMode: base.dataMode,
  });
}

/**
 * Pure, deterministic, read-only single-currency purchase evaluation engine.
 * Performs zero writes, zero network calls, and zero input mutation.
 */
export function evaluatePurchase(
  snapshot: BudgetSnapshot,
  intent: PurchaseIntent,
  options?: EvaluateOptions,
): VerdictResult {
  const validSnapshot = validateBudgetSnapshot(snapshot);
  const validIntent = validatePurchaseIntent(intent);
  if (validIntent.currency !== snapshotCurrency(validSnapshot)) {
    throw new ContractValidationError(
      'intent.currency',
      `intent currency ${validIntent.currency} does not match snapshot currency ${snapshotCurrency(validSnapshot)}`,
      'CURRENCY_MISMATCH',
    );
  }
  const nowIso =
    options?.nowIso !== undefined
      ? assertIsoTimestamp(options.nowIso, 'options.nowIso')
      : validIntent.requestedAtIso;

  const nowMs = Date.parse(nowIso);
  const ageSeconds = (nowMs - Date.parse(validSnapshot.asOfIso)) / 1000;
  const isStale = ageSeconds > validSnapshot.freshnessMaxAgeSeconds;

  const reconciled = reconcileSnapshot(validSnapshot, nowIso);
  const declaredCandidates = validIntent.candidateCategoryIds ?? [];
  // intent.categoryId is always evaluated; it is never silently dropped.
  const uniqueCandidates =
    declaredCandidates.length > 0
      ? Array.from(new Set([validIntent.categoryId, ...declaredCandidates]))
      : [];

  if (uniqueCandidates.length >= 2) {
    const candidateResults = uniqueCandidates.map((catId) =>
      evaluateCategoryWithUncertaintyGate(reconciled, validIntent, catId, nowIso),
    );
    const first = candidateResults[0]!;
    const allSameVerdict = candidateResults.every((res) => res.verdict === first.verdict);

    if (!allSameVerdict) {
      return toOverrideVerdict(first, 'CLARIFY', 'AMBIGUOUS_INPUT');
    }

    const chosenIdx = uniqueCandidates.indexOf(validIntent.categoryId);
    const chosen = chosenIdx >= 0 ? candidateResults[chosenIdx]! : first;

    if (isStale && chosen.verdict !== 'NO') {
      return toOverrideVerdict(chosen, 'REFRESH_REQUIRED', 'UNCERTAIN_DATA');
    }

    return chosen;
  }

  const primaryResult = evaluateCategoryWithUncertaintyGate(
    reconciled,
    validIntent,
    validIntent.categoryId,
    nowIso,
  );

  if (validIntent.categoryConfidence === 'AMBIGUOUS') {
    // Category ambiguity is material only if a category choice can change the
    // outcome: a YES or a category-cap NO. Global-solvency NO and
    // REFRESH_REQUIRED are independent of category and stay as computed.
    const categoryMaterial =
      primaryResult.verdict === 'YES' ||
      (primaryResult.verdict === 'NO' && primaryResult.reasonCode === 'CATEGORY_CAP_EXCEEDED');
    if (categoryMaterial) {
      // Same precedence as the multi-candidate path: CLARIFY before staleness.
      return toOverrideVerdict(primaryResult, 'CLARIFY', 'AMBIGUOUS_INPUT');
    }
  }

  if (isStale && primaryResult.verdict !== 'NO') {
    return toOverrideVerdict(primaryResult, 'REFRESH_REQUIRED', 'UNCERTAIN_DATA');
  }

  return primaryResult;
}
