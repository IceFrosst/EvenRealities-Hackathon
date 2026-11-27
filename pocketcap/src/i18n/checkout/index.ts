/**
 * M6 locale checkout library (en, zh, hi, es, ar, fr, bn). See README.md in this folder.
 * Wired in: `runCheckout` calls `parseLocaleTranscript` for non-English locales and the glasses
 * checkout session renders `clarifyLine` / `categoryLabel` on the lens. English stays on the M3 parser.
 */
import type { SupportedLocale, UserCategoryCorrection } from '../../contracts/index.ts';
import { isSupportedLocale } from '../../contracts/index.ts';
import type { TranscriptParse } from '../../checkout/parse.ts';
import { parseLocaleAmountEur } from './amount.ts';
import { classifyLocaleCategory } from './category.ts';
import { DEFAULT_HOME_CURRENCY, type HomeCurrency } from './currencies.ts';

export * from './amount.ts';
export * from './category.ts';
export * from './strings.ts';
export { categoryAliases, amountVocabulary, normalizeText, type NonEnglishLocale } from './lexicons.ts';
export { HOME_CURRENCIES, type HomeCurrency } from './currencies.ts';
export { parseNumberToken, normalizeDigits } from './numerals.ts';

/** Amount first (an amount failure wins), then category; same result shape as the M3 `parseTranscript`. */
export function parseLocaleTranscript(
  transcript: string,
  locale: string,
  corrections: readonly UserCategoryCorrection[] = [],
  homeCurrency: HomeCurrency = DEFAULT_HOME_CURRENCY,
): TranscriptParse {
  if (!isSupportedLocale(locale)) return { ok: false, reason: 'UNSUPPORTED_LOCALE', candidateCategoryIds: [] };
  const amount = parseLocaleAmountEur(transcript, locale as SupportedLocale, homeCurrency);
  if (!amount.ok) return { ok: false, reason: amount.reason, candidateCategoryIds: [] };
  const category = classifyLocaleCategory(transcript, locale, corrections);
  if (!category.ok) return { ok: false, reason: category.reason, candidateCategoryIds: [] };
  return { ok: true, amountCents: amount.amountCents, category };
}
