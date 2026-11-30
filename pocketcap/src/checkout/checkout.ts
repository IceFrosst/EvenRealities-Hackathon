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
import { nonHomeReason, normalizePhrase, parseTranscript, type ParserReason } from './parse.ts';
import { clarifyPromptFor, renderFactsTemplate } from './templates.ts';
import { deepFreeze, fingerprintOf } from './util.ts';
import type { InterpretOutcome } from '../interpret/validator.ts';

/** Parser reasons plus the currency fail-closed rule applied in `runCheckout`. */
export type CheckoutClarifyReason = ParserReason;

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

/**
 * An answer decided by the AI (/v1/afford): the verdict, amount, lens line and explanation are the model's. The engine
 * verdict kept in `CheckoutOutcome.verdict` is only the bookkeeping the wishlist needs; it never overrides `decision`.
 */
export interface AiAnswer {
  /** Who answered ('openai' | 'claude' | 'openrouter'). */
  readonly provider: string;
  /** True when the server-funded demo AI answered (no key on this phone). */
  readonly hosted: boolean;
  readonly lensLine: string;
  readonly explanation: string;
  readonly itemLabel: string | null;
  /** The price as quoted when it was in another currency (e.g. "$150"); null for the home currency. */
  readonly quotedPrice: string | null;
}

export interface CheckoutOutcome {
  /** Present only when the AI decided this outcome. */
  readonly ai?: AiAnswer;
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
  const homeCurrency = snapshotCurrency(snap);
  const parsed = locale === 'en'
    ? parseTranscript(input.transcript, locale, snap.userCategoryCorrections, homeCurrency)
    : parseLocaleTranscript(input.transcript, locale, snap.userCategoryCorrections, homeCurrency);

  if (!parsed.ok) {
    return deepFreeze({
      schemaVersion: '1',
      requestId: input.requestId,
      decision: 'CLARIFY',
      snapshotId: snap.snapshotId,
      snapshotFingerprint: snapshotFingerprint(snap),
      locale,
      clarification: { source: 'PARSER', reason: parsed.reason, candidateCategoryIds: parsed.candidateCategoryIds },
      templateText: clarifyPromptFor(parsed.reason, homeCurrency),
      saveForLaterEligible: false,
    });
  }

  // The single place the intent is built: the parsers read unmarked amounts in the home currency and reject every other
  // currency's marker, so the parsed amount is in the home currency.
  const intent = validatePurchaseIntent({
    schemaVersion: '1',
    intentId: input.requestId,
    amountCents: parsed.amountCents,
    currency: homeCurrency,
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

type HomeCurrencyCode = ReturnType<typeof snapshotCurrency>;

/** Model/validator clarify reasons mapped onto the reasons the clarify copy (every locale) already has. */
const CLARIFY_FROM_INTERPRET: Readonly<Record<string, ParserReason>> = {
  UNKNOWN_CATEGORY: 'MISSING_CATEGORY',
};
const KNOWN_CLARIFY: ReadonlySet<string> = new Set(['EMPTY_INPUT', 'UNSUPPORTED_LOCALE', 'MISSING_AMOUNT', 'AMBIGUOUS_AMOUNT', 'NON_EUR_CURRENCY', 'NON_HOME_CURRENCY', 'MISSING_CATEGORY']);
const clarifyReasonFor = (reason: string, home: HomeCurrencyCode): ParserReason =>
  reason === 'CURRENCY'
    ? nonHomeReason(home)
    : KNOWN_CLARIFY.has(reason)
      ? (reason as ParserReason)
      : (CLARIFY_FROM_INTERPRET[reason] ?? 'AMBIGUOUS_AMOUNT');

/**
 * Checkout from an interpreter outcome (Arm B: model proposal already through the deterministic validator and the
 * closed-world gate, or the local Arm A fallback). An INTENT goes to the unchanged `evaluatePurchase`; a CLARIFY
 * becomes a parser-level CLARIFY with no verdict. The interpreter never sees the snapshot; only this function does.
 */
export function checkoutFromInterpretation(snapshot: BudgetSnapshot, input: CheckoutInput, interp: InterpretOutcome): CheckoutOutcome {
  const snap = validateBudgetSnapshot(snapshot);
  const locale = input.locale ?? 'en';
  if (interp.kind === 'CLARIFY') {
    const homeCurrency = snapshotCurrency(snap);
    const reason = clarifyReasonFor(interp.reason, homeCurrency);
    return deepFreeze({
      schemaVersion: '1',
      requestId: input.requestId,
      decision: 'CLARIFY',
      snapshotId: snap.snapshotId,
      snapshotFingerprint: snapshotFingerprint(snap),
      locale,
      clarification: { source: 'PARSER', reason, candidateCategoryIds: interp.candidateCategoryIds },
      templateText: clarifyPromptFor(reason, homeCurrency),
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
