/**
 * Synchronous, immutable PocketCap checkout (M3 core; no UI, no DOM, no network).
 *
 *   transcript --parse--> exact EUR cents + category --evaluatePurchase--> verdict
 *
 * `runCheckout` returns the authoritative deterministic outcome FIRST; the optional
 * explanation is a separate async step (`explainOutcome`) that can never change it.
 * Never mutates the snapshot, never logs, never writes spend (there is no ledger write
 * anywhere in this module).
 *
 * PRIVACY: `outcome.intent` keeps the spoken transcript for local use only. It must never
 * be passed to an explain client: use `outcome.facts` (allowlisted projection).
 */
import {
  snapshotCurrency,
  validateBudgetSnapshot,
  validatePurchaseIntent,
  validateVerdictResult,
  type BudgetSnapshot,
  type PurchaseIntent,
  type SupportedLocale,
  type VerdictDecision,
  type VerdictResult,
  type VerifiedFactsPayload,
} from '../contracts/index.ts';
import { evaluatePurchase } from '../engine/index.ts';
import { isKnownCategoryId } from './categories.ts';
import { parseLocaleTranscript } from '../i18n/checkout/index.ts';
import { explain, type ExplainOptions, type ExplanationResult } from './explain.ts';
import { projectVerifiedFacts } from './facts.ts';
import { normalizePhrase, parseTranscript, type ClarifyReason } from './parse.ts';
import { CLARIFY_PROMPTS, renderFactsTemplate } from './templates.ts';
import { deepFreeze, fingerprintOf } from './util.ts';
import type { InterpretOutcome } from '../interpret/validator.ts';

/** Parser reasons plus the currency fail-closed rule applied in `runCheckout`. */
export type CheckoutClarifyReason = ClarifyReason | 'NON_HOME_CURRENCY';

/**
 * Currency the voice parsers emit. Until they are parameterised by home currency (pass 1b) every
 * parsed amount is EUR, so a non-EUR home currency must fail closed instead of relabelling it.
 */
const PARSER_AMOUNT_CURRENCY = 'EUR' as const;

export interface CheckoutInput {
  /** Speech-to-text result. Kept local; never egressed. */
  readonly transcript: string;
  /** Stable caller-chosen id of this spoken request (also the wishlist idempotency anchor). */
  readonly requestId: string;
  /** Injected clock (ISO with timezone): keeps the core deterministic. */
  readonly nowIso: string;
  readonly locale?: SupportedLocale;
}

export type CheckoutClarification =
  | { readonly source: 'PARSER'; readonly reason: CheckoutClarifyReason; readonly candidateCategoryIds: readonly string[] }
  | {
      readonly source: 'ENGINE';
      readonly reason: 'AMBIGUOUS_INPUT' | 'UNCERTAIN_DATA';
      readonly candidateCategoryIds: readonly string[];
    };

export interface CheckoutOutcome {
  readonly schemaVersion: '1';
  readonly requestId: string;
  /** YES | NO | CLARIFY | REFRESH_REQUIRED. Always comes from deterministic code. */
  readonly decision: VerdictDecision;
  readonly snapshotId: string;
  /** Content fingerprint of the snapshot used (wishlist recheck compares these). */
  readonly snapshotFingerprint: string;
  readonly locale: SupportedLocale;
  /** LOCAL ONLY (contains the transcript). Absent for parser-level CLARIFY. */
  readonly intent?: PurchaseIntent;
  /** Absent for parser-level CLARIFY (no exact amount/category to evaluate). */
  readonly verdict?: VerdictResult;
  /** Allowlisted egress payload; absent when there is no verdict. */
  readonly facts?: VerifiedFactsPayload;
  readonly clarification?: CheckoutClarification;
  readonly categorySource?: 'CORRECTION' | 'LEXICON';
  /** Deterministic text to render immediately (also the fallback for the async explanation). */
  readonly templateText: string;
  /** True only for an actual NO verdict. */
  readonly saveForLaterEligible: boolean;
}

export function snapshotFingerprint(snapshot: BudgetSnapshot): string {
  return fingerprintOf(snapshot);
}

/** Wraps a verdict in the outcome shape shared by checkout and wishlist recheck. */
export function outcomeFromVerdict(args: {
  readonly requestId: string;
  readonly snapshot: BudgetSnapshot;
  readonly intent: PurchaseIntent;
  readonly verdict: VerdictResult;
  readonly categorySource?: 'CORRECTION' | 'LEXICON';
}): CheckoutOutcome {
  const verdict = validateVerdictResult(args.verdict);
  const facts = projectVerifiedFacts(verdict);
  const clarification: CheckoutClarification | undefined =
    verdict.verdict === 'CLARIFY' || verdict.verdict === 'REFRESH_REQUIRED'
      ? {
          source: 'ENGINE',
          reason: verdict.reasonCode as 'AMBIGUOUS_INPUT' | 'UNCERTAIN_DATA',
          candidateCategoryIds: args.intent.candidateCategoryIds ?? [],
        }
      : undefined;
  return deepFreeze({
    schemaVersion: '1',
    requestId: args.requestId,
    decision: verdict.verdict,
    snapshotId: args.snapshot.snapshotId,
    snapshotFingerprint: snapshotFingerprint(args.snapshot),
    locale: args.intent.locale,
    intent: args.intent,
    verdict,
    facts,
    ...(clarification ? { clarification } : {}),
    ...(args.categorySource ? { categorySource: args.categorySource } : {}),
    templateText: renderFactsTemplate(facts),
    saveForLaterEligible: verdict.verdict === 'NO' && verdict.saveForLaterEligible,
  });
}

export function runCheckout(snapshot: BudgetSnapshot, input: CheckoutInput): CheckoutOutcome {
  const snap = validateBudgetSnapshot(snapshot);
  const locale = input.locale ?? 'en';
  const parsed = locale === 'en'
    ? parseTranscript(input.transcript, locale, snap.userCategoryCorrections)
    : parseLocaleTranscript(input.transcript, locale, snap.userCategoryCorrections);

  if (!parsed.ok) {
    return deepFreeze({
      schemaVersion: '1',
      requestId: input.requestId,
      decision: 'CLARIFY',
      snapshotId: snap.snapshotId,
      snapshotFingerprint: snapshotFingerprint(snap),
      locale,
      clarification: { source: 'PARSER', reason: parsed.reason, candidateCategoryIds: parsed.candidateCategoryIds },
      templateText: CLARIFY_PROMPTS[parsed.reason] ?? CLARIFY_PROMPTS.MISSING_AMOUNT!,
      saveForLaterEligible: false,
    });
  }

  // The single place the intent is built: a parsed amount keeps the currency it was parsed in and
  // is never silently relabelled as the home currency.
  const homeCurrency = snapshotCurrency(snap);
  if (PARSER_AMOUNT_CURRENCY !== homeCurrency) {
    return deepFreeze({
      schemaVersion: '1',
      requestId: input.requestId,
      decision: 'CLARIFY',
      snapshotId: snap.snapshotId,
      snapshotFingerprint: snapshotFingerprint(snap),
      locale,
      clarification: { source: 'PARSER', reason: 'NON_HOME_CURRENCY', candidateCategoryIds: parsed.category.candidateCategoryIds },
      templateText: CLARIFY_PROMPTS.NON_HOME_CURRENCY!,
      saveForLaterEligible: false,
    });
  }
  const intent = validatePurchaseIntent({
    schemaVersion: '1',
    intentId: input.requestId,
    amountCents: parsed.amountCents,
    currency: PARSER_AMOUNT_CURRENCY,
    categoryId: parsed.category.categoryId,
    categoryConfidence: parsed.category.confidence,
    ...(parsed.category.candidateCategoryIds.length > 0
      ? { candidateCategoryIds: [...parsed.category.candidateCategoryIds] }
      : {}),
    locale,
    spokenTranscript: input.transcript,
    requestedAtIso: input.nowIso,
  });
  const verdict = evaluatePurchase(snap, intent, { nowIso: input.nowIso });
  return outcomeFromVerdict({
    requestId: input.requestId,
    snapshot: snap,
    intent,
    verdict,
    categorySource: parsed.category.source,
  });
}

/** Model/validator clarify reasons mapped onto the reasons the clarify copy (every locale) already has. */
const CLARIFY_FROM_INTERPRET: Readonly<Record<string, ClarifyReason>> = {
  CURRENCY: 'NON_EUR_CURRENCY',
  UNKNOWN_CATEGORY: 'MISSING_CATEGORY',
};
const KNOWN_CLARIFY: ReadonlySet<string> = new Set(['EMPTY_INPUT', 'UNSUPPORTED_LOCALE', 'MISSING_AMOUNT', 'AMBIGUOUS_AMOUNT', 'NON_EUR_CURRENCY', 'MISSING_CATEGORY']);
const clarifyReasonFor = (reason: string): ClarifyReason =>
  KNOWN_CLARIFY.has(reason) ? (reason as ClarifyReason) : (CLARIFY_FROM_INTERPRET[reason] ?? 'AMBIGUOUS_AMOUNT');

/**
 * Checkout from an interpreter outcome (Arm B: model proposal already through the deterministic validator and the
 * closed-world gate, or the local Arm A fallback). An INTENT goes to the unchanged `evaluatePurchase`; a CLARIFY
 * becomes a parser-level CLARIFY with no verdict. The interpreter never sees the snapshot; only this function does.
 */
export function checkoutFromInterpretation(snapshot: BudgetSnapshot, input: CheckoutInput, interp: InterpretOutcome): CheckoutOutcome {
  const snap = validateBudgetSnapshot(snapshot);
  const locale = input.locale ?? 'en';
  if (interp.kind === 'CLARIFY') {
    const reason = clarifyReasonFor(interp.reason);
    return deepFreeze({
      schemaVersion: '1',
      requestId: input.requestId,
      decision: 'CLARIFY',
      snapshotId: snap.snapshotId,
      snapshotFingerprint: snapshotFingerprint(snap),
      locale,
      clarification: { source: 'PARSER', reason, candidateCategoryIds: interp.candidateCategoryIds },
      templateText: CLARIFY_PROMPTS[reason] ?? CLARIFY_PROMPTS.MISSING_AMOUNT!,
      saveForLaterEligible: false,
    });
  }
  const verdict = evaluatePurchase(snap, interp.intent, { nowIso: input.nowIso });
  return outcomeFromVerdict({ requestId: input.requestId, snapshot: snap, intent: interp.intent, verdict });
}

/**
 * Async trade-off sentence for an outcome. Resolves (never rejects) to provider text or the
 * verified-facts template. Outcomes without a verdict resolve to their clarify prompt.
 */
export async function explainOutcome(
  outcome: CheckoutOutcome,
  options: ExplainOptions = {},
): Promise<ExplanationResult> {
  if (outcome.facts === undefined) {
    return {
      text: outcome.templateText,
      source: 'verified_facts_fallback',
      fallbackReason: 'not_applicable',
      provider: options.provider ?? 'claude',
      locale: 'en',
      providerCalled: false,
    };
  }
  return explain(outcome.facts, { locale: outcome.locale, ...options });
}

/**
 * Returns a NEW snapshot remembering that `phrase` means `categoryId` (replacing an earlier
 * correction of the same normalized phrase). The input snapshot is untouched.
 * `categoryId` must be a known ID or one of the snapshot's category caps.
 */
export function rememberCategoryCorrection(
  snapshot: BudgetSnapshot,
  phrase: string,
  categoryId: string,
  nowIso: string,
): BudgetSnapshot {
  const snap = validateBudgetSnapshot(snapshot);
  const phraseNormalized = normalizePhrase(phrase);
  if (phraseNormalized === '' || /\d/.test(phraseNormalized)) {
    throw new Error('rememberCategoryCorrection: phrase must contain words and no digits');
  }
  if (!isKnownCategoryId(categoryId) && !snap.categoryCaps.some((c) => c.categoryId === categoryId)) {
    throw new Error(`rememberCategoryCorrection: unknown category "${categoryId}"`);
  }
  const rest = snap.userCategoryCorrections.filter((c) => normalizePhrase(c.phraseNormalized) !== phraseNormalized);
  return deepFreeze(
    validateBudgetSnapshot({
      ...snap,
      userCategoryCorrections: [...rest, { phraseNormalized, categoryId, updatedAtIso: nowIso }],
    }),
  );
}
