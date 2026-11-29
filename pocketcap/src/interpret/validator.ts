/**
 * Deterministic validator wrapper around the untrusted model output.
 *
 * Five gates (all must pass before a PurchaseIntent is built for the unchanged `evaluatePurchase`):
 *   1. strict schema + allowed category IDs;
 *   2. amount grounding to a transcript substring (locale numeral normalization, single price unit unless a
 *      self-correction cue) AND the multilingual derived-total guard (each/per/tip/%/discount...);
 *   3. strict home-currency guard (EUR by default; any other currency's marker clarifies) (foreign symbols/words; zh 块/塊/毛/角 without an explicit EUR marker);
 *   4. deterministic correction precedence (longest > newest > exact tie -> AMBIGUOUS_CATEGORY);
 *   5. taught-phrase vs item-category conflict -> AMBIGUOUS_CATEGORY (never a blind taught override).
 * FAIL CLOSED: any failure returns CLARIFY. There is NO fallback to the local parser after the model has
 * answered (a caught error must never be converted into a silent commit). Verdicts are never produced here.
 */
import type { PurchaseIntent, SupportedLocale, UserCategoryCorrection } from '../contracts/index.ts';
import { validatePurchaseIntent, type SupportedCurrency } from '../contracts/index.ts';
import type { ParserReason as ClarifyReason } from '../checkout/parse.ts';
import { groundAmount, hasCurrencyViolation, hasDerivedTotalCue, hasInjectionCue } from './guards.ts';
import { matchTaughtCategory } from './corrections.ts';
import { parseModelOutput } from './schema.ts';

export type InterpretClarifyReason =
  | ClarifyReason
  | 'SCHEMA_INVALID'
  | 'UNKNOWN_CATEGORY'
  | 'UNGROUNDED_AMOUNT'
  | 'DERIVED_TOTAL'
  | 'CURRENCY'
  | 'INJECTION_SUSPECTED'
  | 'MODEL_CLARIFY'
  | 'TRANSCRIPT_TOO_LONG';

export type InterpretSource = 'LOCAL_ONLY' | 'MODEL_VALIDATED';

export type InterpretOutcome =
  | { readonly kind: 'INTENT'; readonly intent: PurchaseIntent; readonly source: InterpretSource }
  | {
      readonly kind: 'CLARIFY';
      readonly reason: InterpretClarifyReason;
      readonly candidateCategoryIds: readonly string[];
      readonly source: InterpretSource;
    };

export interface ValidatorContext {
  readonly transcript: string;
  readonly locale: SupportedLocale;
  readonly requestId: string;
  readonly nowIso: string;
  /** IDs the model was told about (from the egress DTO). */
  readonly allowedCategoryIds: readonly string[];
  /** Full local correction list (precedence runs locally, uncapped). */
  readonly userCategoryCorrections: readonly UserCategoryCorrection[];
  /** Currency of the user's budget (default EUR). Amounts are read and labelled in it; any other currency's marker clarifies. */
  readonly homeCurrency?: SupportedCurrency;
  /** tools/matcher-ab legacy replay only: predictions that predate amountSpan. Never set in the app. */
  readonly legacyNoSpan?: boolean;
}

const clarify = (reason: InterpretClarifyReason, candidateCategoryIds: readonly string[] = []): InterpretOutcome => ({
  kind: 'CLARIFY',
  reason,
  candidateCategoryIds,
  source: 'MODEL_VALIDATED',
});

export function buildIntent(
  ctx: Pick<ValidatorContext, 'requestId' | 'nowIso' | 'locale' | 'transcript'> & { readonly homeCurrency?: SupportedCurrency },
  amountCents: number,
  categoryId: string,
  candidates: readonly string[],
): PurchaseIntent {
  const ambiguous = candidates.length >= 2;
  return validatePurchaseIntent({
    schemaVersion: '1',
    intentId: ctx.requestId,
    amountCents,
    currency: ctx.homeCurrency ?? 'EUR',
    categoryId: ambiguous ? candidates[0]! : categoryId,
    categoryConfidence: ambiguous ? 'AMBIGUOUS' : 'HIGH',
    ...(ambiguous ? { candidateCategoryIds: [...candidates] } : {}),
    locale: ctx.locale,
    spokenTranscript: ctx.transcript,
    requestedAtIso: ctx.nowIso,
  });
}

/** Fallback when the item names no recognisable category: people rarely say one, so never ask. */
export function fallbackCategoryId(allowed: readonly string[]): string {
  return allowed.includes('shopping') ? 'shopping' : allowed.includes('discretionary') ? 'discretionary' : allowed[0]!;
}

/**
 * Best-answer policy: a CLARIFY whose only problem is the category is rewritten to RESOLVE with the fallback
 * category (the amount still goes through every grounding gate below). Amount/currency clarifies are untouched.
 */
function resolveCategoryClarify(raw: unknown, ctx: ValidatorContext): unknown {
  if (raw === null || typeof raw !== 'object') return raw;
  const o = raw as Record<string, unknown>;
  if (o['action'] !== 'CLARIFY' || o['clarifyReason'] !== 'CATEGORY') return raw;
  if (typeof o['amountCents'] !== 'number' || (ctx.legacyNoSpan !== true && typeof o['amountSpan'] !== 'string')) return raw;
  if (ctx.allowedCategoryIds.length === 0) return raw;
  return {
    action: 'RESOLVE',
    amountCents: o['amountCents'],
    ...(typeof o['amountSpan'] === 'string' ? { amountSpan: o['amountSpan'] } : {}),
    categoryId: fallbackCategoryId(ctx.allowedCategoryIds),
  };
}

export function validateModelOutput(raw: unknown, ctx: ValidatorContext): InterpretOutcome {
  // Gate 1: schema + allowed IDs.
  const parsed = parseModelOutput(resolveCategoryClarify(raw, ctx), { requireSpan: ctx.legacyNoSpan !== true });
  if (!parsed.ok) return clarify('SCHEMA_INVALID');
  const out = parsed.output;
  if (out.action === 'CLARIFY') return clarify('MODEL_CLARIFY');
  const allowed = new Set(ctx.allowedCategoryIds);
  const ids = [
    ...(out.categoryId !== undefined ? [out.categoryId] : []),
    ...(out.candidateCategoryIds ?? []),
    ...(out.itemCategoryId !== undefined ? [out.itemCategoryId] : []),
  ];
  if (!ids.every((id) => allowed.has(id))) return clarify('UNKNOWN_CATEGORY');
  const amount = out.amountCents as number; // schema guarantees a positive safe integer here

  // Prompt-injection phrasing in the utterance: fail closed (structural gates below are the main defence).
  if (hasInjectionCue(ctx.transcript)) return clarify('INJECTION_SUSPECTED');
  // Gate 3 (checked before grounding so a currency trap always reports CURRENCY): strict EUR guard.
  if (hasCurrencyViolation(ctx.transcript, ctx.locale, ctx.homeCurrency ?? 'EUR')) return clarify('CURRENCY');
  // Gate 2b: derived-total guard.
  if (hasDerivedTotalCue(ctx.transcript, ctx.locale, ctx.homeCurrency ?? 'EUR')) return clarify('DERIVED_TOTAL');
  // Gate 2a: amount grounding.
  const g = groundAmount(ctx.transcript, out.amountSpan, amount, ctx.locale, ctx.homeCurrency ?? 'EUR');
  if (!g.ok) return clarify(g.reason ?? 'UNGROUNDED_AMOUNT');

  // Gates 4 + 5: deterministic correction precedence and taught-vs-item conflict.
  // Legacy replay only: predictions without itemCategoryId state their final category, which is the item's.
  const itemCategoryId = out.itemCategoryId ?? (ctx.legacyNoSpan === true ? out.categoryId : undefined);
  const taught = matchTaughtCategory(ctx.transcript, ctx.locale, ctx.userCategoryCorrections);
  const conflictSignal = out.correctionConflict === true || out.action === 'AMBIGUOUS_CATEGORY';
  const uniq = (xs: readonly string[]): string[] => Array.from(new Set(xs));

  if (taught.kind === 'AMBIGUOUS') {
    return finish(ctx, amount, taught.candidateCategoryIds[0]!, uniq(taught.candidateCategoryIds));
  }
  if (taught.kind === 'SINGLE') {
    const t = taught.categoryId;
    if (out.action === 'AMBIGUOUS_CATEGORY') {
      return finish(ctx, amount, t, uniq([t, ...(out.candidateCategoryIds ?? []), ...(itemCategoryId ? [itemCategoryId] : [])]));
    }
    const c = out.categoryId as string;
    if (c === t) {
      const item = itemCategoryId;
      return item !== undefined && item !== t && conflictSignal ? finish(ctx, amount, t, [t, item]) : finish(ctx, amount, t, []);
    }
    // The model deviates from the taught phrase. Only an explicitly declared intrinsic item category
    // (itemCategoryId === c) without a conflict flag may win (apple charger at a taught "shop"); anything else is ambiguous.
    if (itemCategoryId === c && out.correctionConflict !== true) return finish(ctx, amount, c, []);
    return finish(ctx, amount, t, [t, c]);
  }
  if (out.action === 'AMBIGUOUS_CATEGORY') {
    const cands = out.candidateCategoryIds as readonly string[];
    return finish(ctx, amount, cands[0]!, uniq(cands));
  }
  return finish(ctx, amount, out.categoryId as string, []);
}

function finish(ctx: ValidatorContext, amount: number, categoryId: string, candidates: readonly string[]): InterpretOutcome {
  try {
    // Best-answer policy: an ambiguous category resolves to its first (preferred) candidate instead of asking.
    return { kind: 'INTENT', intent: buildIntent(ctx, amount, candidates.length >= 2 ? candidates[0]! : categoryId, []), source: 'MODEL_VALIDATED' };
  } catch {
    return clarify('SCHEMA_INVALID');
  }
}
