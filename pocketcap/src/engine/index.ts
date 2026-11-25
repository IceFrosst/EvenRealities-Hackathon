import type { BudgetSnapshot, PurchaseIntent, VerdictResult } from '../contracts/index.ts';
import type { EvaluateOptions } from './evaluatePurchase.ts';

export const M2_ENGINE_STATUS = 'READY_M2' as const;

export type PurchaseEvaluator = (
  snapshot: BudgetSnapshot,
  intent: PurchaseIntent,
  options?: EvaluateOptions,
) => VerdictResult;

export { evaluatePurchase, type EvaluateOptions } from './evaluatePurchase.ts';
export {
  reconcileSnapshot,
  summarizeSpend,
  type HoldBillOverlap,
  type ReconciledSnapshot,
  type SpendSummary,
} from './reconcile.ts';
export {
  computeDailyPace,
  evaluateBound,
  type BoundEvaluation,
  type BoundEvaluationInput,
  type DailyPaceResult,
} from './solvency.ts';
export {
  KEYLESS_FIXTURE_SNAPSHOT,
  SYNTHETIC_CLARIFY_SCENARIO,
  SYNTHETIC_HEADPHONES_NO_SCENARIO,
  SYNTHETIC_SESSION_SNAPSHOT,
  SYNTHETIC_YES_SCENARIO,
  type SyntheticScenario,
} from './syntheticFixtures.ts';
