/**
 * Verified-facts projection: the ONLY data that may leave the device for explanation.
 *
 * Explicit field-by-field allowlist copy of a deterministic VerdictResult.
 * Deliberately excluded: transcript, intent/snapshot/request IDs, goal names, merchant
 * or account labels, timestamps, user-defined category IDs (mapped to `other`).
 * Egress category vocabulary = KNOWN_CATEGORY_IDS + `other`.
 */
import {
  validateVerdictResult,
  validateVerifiedFactsPayload,
  type VerdictResult,
  type VerifiedFactsPayload,
} from '../contracts/index.ts';
import { OTHER_CATEGORY_ID, isKnownCategoryId } from './categories.ts';
import { deepFreeze } from './util.ts';

export function egressCategoryId(categoryId: string): string {
  return isKnownCategoryId(categoryId) ? categoryId : OTHER_CATEGORY_ID;
}

export function projectVerifiedFacts(verdict: VerdictResult): VerifiedFactsPayload {
  const v = validateVerdictResult(verdict);
  return deepFreeze(
    validateVerifiedFactsPayload({
      verdict: v.verdict,
      reasonCode: v.reasonCode,
      amountCents: v.amountCents,
      currency: v.currency,
      categoryId: egressCategoryId(v.categoryId),
      safeBeforeCents: v.safeBeforeCents,
      safeAfterCents: v.safeAfterCents,
      preExistingShortfallCents: v.preExistingShortfallCents,
      projectedShortfallCents: v.projectedShortfallCents,
      goalImpactCents: v.goalImpactCents,
      dataMode: v.dataMode,
    }),
  );
}
