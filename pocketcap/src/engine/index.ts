import type { BudgetSnapshot, PurchaseIntent, VerdictResult } from '../contracts/index.ts';

/**
 * M2 Deterministic Engine Boundary (Interface Only in M1).
 * M2 will implement pure, read-only event-time solvency, goal protection,
 * hold/posted/bill reconciliation, and bounded uncertainty checks here.
 */
export const M2_ENGINE_STATUS = 'PENDING_M2' as const;

export type PurchaseEvaluator = (
  snapshot: BudgetSnapshot,
  intent: PurchaseIntent,
) => VerdictResult;
