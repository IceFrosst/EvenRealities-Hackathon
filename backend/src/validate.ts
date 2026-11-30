// Strict request validation: exact allowed keys, bounded sizes. Mirrors pocketcap/src/contracts (explain.ts, locale.ts, verdict.ts).
import type { InterpretInput, PersonaliseInput } from './shared/openai.mjs';

export const SUPPORTED_LOCALES = ['en', 'zh', 'hi', 'es', 'ar', 'fr', 'bn'] as const;
export const EXPLAIN_PROVIDERS = ['claude', 'openai', 'openrouter'] as const;
export const VERDICT_DECISIONS = ['YES', 'NO', 'CLARIFY', 'REFRESH_REQUIRED'] as const;
export const VERDICT_REASON_CODES = [
  'WITHIN_SAFE_SPEND', 'GOAL_AT_RISK', 'EXISTING_SHORTFALL_WORSENED', 'NEW_SHORTFALL',
  'CATEGORY_CAP_EXCEEDED', 'AMBIGUOUS_INPUT', 'UNCERTAIN_DATA',
] as const;
const REASONS_BY_VERDICT: Record<string, readonly string[]> = {
  YES: ['WITHIN_SAFE_SPEND'],
  NO: ['GOAL_AT_RISK', 'EXISTING_SHORTFALL_WORSENED', 'NEW_SHORTFALL', 'CATEGORY_CAP_EXCEEDED'],
  CLARIFY: ['AMBIGUOUS_INPUT', 'UNCERTAIN_DATA'],
  REFRESH_REQUIRED: ['UNCERTAIN_DATA'],
};
export const DATA_MODES = ['SYNTHETIC_SESSION', 'KEYLESS_FIXTURE'] as const;

export const SUPPORTED_CURRENCIES = ['EUR', 'USD', 'GBP'] as const;

export const MAX_INTERPRET_BODY_BYTES = 16_384;
export const MAX_EXPLAIN_BODY_BYTES = 2_048;
export const MAX_TRANSCRIPT_CHARS = 300;
export const MAX_CORRECTIONS = 50;
export const MAX_CATEGORIES = 32;

export class ValidationError extends Error {}

const CATEGORY_ID = /^[a-z][a-z0-9_-]{0,31}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;

function fail(msg: string): never {
  throw new ValidationError(msg);
}
function obj(v: unknown, name: string): Record<string, unknown> {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) fail(`${name} must be an object`);
  return v as Record<string, unknown>;
}
function exactKeys(o: Record<string, unknown>, keys: readonly string[], name: string, optional: readonly string[] = []): void {
  for (const k of Object.keys(o)) if (!keys.includes(k) && !optional.includes(k)) fail(`${name} has unexpected key`);
  for (const k of keys) if (!(k in o)) fail(`${name}.${k} is required`);
}
function oneOf<T extends string>(v: unknown, list: readonly T[], name: string): T {
  if (typeof v !== 'string' || !(list as readonly string[]).includes(v)) fail(`${name} invalid`);
  return v as T;
}
function str(v: unknown, name: string, max: number): string {
  if (typeof v !== 'string' || v.length === 0 || v.length > max) fail(`${name} invalid`);
  return v;
}
function int(v: unknown, name: string, min: number): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min) fail(`${name} invalid`);
  return v;
}

export function validateInterpretRequest(input: unknown): InterpretInput {
  const o = obj(input, 'body');
  exactKeys(o, ['locale', 'transcript', 'allowedCategoryIds', 'userCategoryCorrections'], 'body', ['homeCurrency']);
  const homeCurrency = o.homeCurrency === undefined ? 'EUR' : oneOf(o.homeCurrency, SUPPORTED_CURRENCIES, 'homeCurrency');
  const locale = oneOf(o.locale, SUPPORTED_LOCALES, 'locale');
  const transcript = str(o.transcript, 'transcript', MAX_TRANSCRIPT_CHARS);
  if (transcript.trim() === '') fail('transcript invalid');
  const ids = o.allowedCategoryIds;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_CATEGORIES) fail('allowedCategoryIds invalid');
  const allowed = ids.map((x) => {
    if (typeof x !== 'string' || !CATEGORY_ID.test(x)) fail('allowedCategoryIds invalid');
    return x;
  });
  if (new Set(allowed).size !== allowed.length) fail('allowedCategoryIds duplicate');
  const cs = o.userCategoryCorrections;
  if (!Array.isArray(cs) || cs.length > MAX_CORRECTIONS) fail('userCategoryCorrections invalid');
  const corrections = cs.map((c) => {
    const co = obj(c, 'correction');
    exactKeys(co, ['phraseNormalized', 'categoryId', 'updatedAtIso'], 'correction');
    const categoryId = str(co.categoryId, 'correction.categoryId', 32);
    if (!allowed.includes(categoryId)) fail('correction.categoryId not allowed');
    const updatedAtIso = str(co.updatedAtIso, 'correction.updatedAtIso', 40);
    if (!ISO.test(updatedAtIso) || Number.isNaN(Date.parse(updatedAtIso))) fail('correction.updatedAtIso invalid');
    return { phraseNormalized: str(co.phraseNormalized, 'correction.phraseNormalized', 80), categoryId, updatedAtIso };
  });
  return { locale, transcript, allowedCategoryIds: allowed, userCategoryCorrections: corrections, homeCurrency };
}

/** /v1/personalise body: exactly locale, transcript, allowedCategoryIds (+ optional homeCurrency); same value rules and cap as interpret. */
export function validatePersonaliseRequest(input: unknown): PersonaliseInput & { homeCurrency: 'EUR' | 'USD' | 'GBP' } {
  const o = obj(input, 'body');
  exactKeys(o, ['locale', 'transcript', 'allowedCategoryIds'], 'body', ['homeCurrency']);
  const homeCurrency = o.homeCurrency === undefined ? 'EUR' : oneOf(o.homeCurrency, SUPPORTED_CURRENCIES, 'homeCurrency');
  const locale = oneOf(o.locale, SUPPORTED_LOCALES, 'locale');
  const transcript = str(o.transcript, 'transcript', MAX_TRANSCRIPT_CHARS);
  if (transcript.trim() === '') fail('transcript invalid');
  const ids = o.allowedCategoryIds;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_CATEGORIES) fail('allowedCategoryIds invalid');
  const allowed = ids.map((x) => {
    if (typeof x !== 'string' || !CATEGORY_ID.test(x)) fail('allowedCategoryIds invalid');
    return x;
  });
  if (new Set(allowed).size !== allowed.length) fail('allowedCategoryIds duplicate');
  return { locale, transcript, allowedCategoryIds: allowed, homeCurrency };
}

export interface ExplainInput {
  provider: (typeof EXPLAIN_PROVIDERS)[number];
  locale: (typeof SUPPORTED_LOCALES)[number];
  facts: Record<string, unknown>;
}

export function validateExplainRequest(input: unknown): ExplainInput {
  const o = obj(input, 'body');
  exactKeys(o, ['schemaVersion', 'provider', 'locale', 'facts'], 'body');
  if (o.schemaVersion !== '1') fail('schemaVersion invalid');
  const provider = oneOf(o.provider, EXPLAIN_PROVIDERS, 'provider');
  const locale = oneOf(o.locale, SUPPORTED_LOCALES, 'locale');
  const f = obj(o.facts, 'facts');
  exactKeys(f, [
    'verdict', 'reasonCode', 'amountCents', 'currency', 'categoryId', 'safeBeforeCents', 'safeAfterCents',
    'preExistingShortfallCents', 'projectedShortfallCents', 'goalImpactCents', 'dataMode',
  ], 'facts');
  const verdict = oneOf(f.verdict, VERDICT_DECISIONS, 'facts.verdict');
  const reasonCode = oneOf(f.reasonCode, VERDICT_REASON_CODES, 'facts.reasonCode');
  if (!REASONS_BY_VERDICT[verdict]!.includes(reasonCode)) fail('facts.reasonCode inconsistent');
  const currency = oneOf(f.currency, SUPPORTED_CURRENCIES, 'facts.currency');
  const facts = {
    verdict,
    reasonCode,
    amountCents: int(f.amountCents, 'facts.amountCents', 1),
    currency,
    categoryId: (() => {
      const c = str(f.categoryId, 'facts.categoryId', 32);
      if (!CATEGORY_ID.test(c)) fail('facts.categoryId invalid');
      return c;
    })(),
    safeBeforeCents: int(f.safeBeforeCents, 'facts.safeBeforeCents', Number.MIN_SAFE_INTEGER),
    safeAfterCents: int(f.safeAfterCents, 'facts.safeAfterCents', Number.MIN_SAFE_INTEGER),
    preExistingShortfallCents: int(f.preExistingShortfallCents, 'facts.preExistingShortfallCents', 0),
    projectedShortfallCents: int(f.projectedShortfallCents, 'facts.projectedShortfallCents', 0),
    goalImpactCents: int(f.goalImpactCents, 'facts.goalImpactCents', Number.MIN_SAFE_INTEGER),
    dataMode: oneOf(f.dataMode, DATA_MODES, 'facts.dataMode'),
  };
  return { provider, locale, facts };
}
