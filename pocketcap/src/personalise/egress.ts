/**
 * Strict egress DTO builder for POST /v1/personalise (the optional model reading of a spoken setup change).
 *
 * ALLOWLIST ONLY: the returned object has exactly four keys and nothing can be added by a caller:
 *   { locale, transcript (never truncated), allowedCategoryIds (the fixed list below), homeCurrency }
 * Balances, goals (and their names), bills, limits, transactions, holds and raw audio have no code path in or out of
 * this module: the builder takes a narrow input type and copies named scalar fields only. An over-long transcript is
 * REFUSED, never cut (the unseen tail could change the meaning). The category list is a constant of this module: it
 * does not come from the person's setup, so a custom category name never leaves the phone.
 */
import { isSupportedCurrency, isSupportedLocale, type SupportedCurrency, type SupportedLocale } from '../contracts/index.ts';
import { KNOWN_CATEGORY_IDS } from '../checkout/categories.ts';

export const PERSONALISE_MAX_TRANSCRIPT_CHARS = 300;

/** The only category ids a personalise request may carry. */
export const PERSONALISE_ALLOWED_CATEGORY_IDS: readonly string[] = Object.freeze([...KNOWN_CATEGORY_IDS]);

/** The only exact key set that may ever leave the device in a personalise request. */
export const PERSONALISE_EGRESS_KEYS = ['locale', 'transcript', 'allowedCategoryIds', 'homeCurrency'] as const;

export interface PersonaliseDto {
  readonly locale: SupportedLocale;
  readonly transcript: string;
  readonly allowedCategoryIds: readonly string[];
  readonly homeCurrency: SupportedCurrency;
}

export interface PersonaliseEgressInput {
  readonly locale: SupportedLocale;
  readonly transcript: string;
  readonly homeCurrency: SupportedCurrency;
}

export type PersonaliseEgressCode = 'TRANSCRIPT_EMPTY' | 'TRANSCRIPT_TOO_LONG' | 'LOCALE_UNSUPPORTED' | 'CURRENCY_UNSUPPORTED';

export class PersonaliseEgressRejectedError extends Error {
  readonly code: PersonaliseEgressCode;
  constructor(code: PersonaliseEgressCode) {
    super(code);
    this.code = code;
  }
}

/** Builds the request DTO. Throws PersonaliseEgressRejectedError for an empty or over-long transcript. */
export function buildPersonaliseDto(input: PersonaliseEgressInput): PersonaliseDto {
  if (!isSupportedLocale(input.locale)) throw new PersonaliseEgressRejectedError('LOCALE_UNSUPPORTED');
  if (!isSupportedCurrency(input.homeCurrency)) throw new PersonaliseEgressRejectedError('CURRENCY_UNSUPPORTED');
  const transcript = typeof input.transcript === 'string' ? input.transcript.trim() : '';
  if (transcript === '') throw new PersonaliseEgressRejectedError('TRANSCRIPT_EMPTY');
  if (Array.from(transcript).length > PERSONALISE_MAX_TRANSCRIPT_CHARS) throw new PersonaliseEgressRejectedError('TRANSCRIPT_TOO_LONG');
  return Object.freeze({
    locale: input.locale,
    transcript,
    allowedCategoryIds: PERSONALISE_ALLOWED_CATEGORY_IDS,
    homeCurrency: input.homeCurrency,
  });
}

/** Injected transport. Resolves to the model's parsed JSON; rejects on a transport failure. (The BFF client is in bff/index.ts.) */
export type PersonaliseModelClient = (dto: PersonaliseDto, opts: { readonly signal: AbortSignal }) => Promise<unknown>;
