/**
 * Strict egress DTO builder for the (not yet wired) cloud interpreter.
 *
 * ALLOWLIST ONLY: the returned object has exactly four keys and nothing can be added by a caller:
 *   { locale, transcript (length-capped), allowedCategoryIds, userCategoryCorrections (<= 50) }
 * Budgets, balances, caps, bills, goals, transactions, verdicts and raw audio have no code path in or out
 * of this module: the builder takes a narrow input type, copies named scalar fields only, and ignores any
 * extra property a caller (or a hostile object spread) might carry. Module isolation: this file imports
 * only the fixed category-ID list and TYPES from contracts (no engine, snapshot or checkout code).
 */
import { isSupportedLocale, type SupportedLocale, type UserCategoryCorrection } from '../contracts/index.ts';
import { KNOWN_CATEGORY_IDS } from '../checkout/categories.ts';

export const MAX_TRANSCRIPT_CHARS = 300;
export const MAX_CORRECTIONS = 50;
export const MAX_PHRASE_CHARS = 80;
export const MAX_CATEGORY_ID_CHARS = 40;
const CATEGORY_ID_RE = /^[A-Za-z0-9_-]+$/;

export interface EgressCorrection {
  readonly phraseNormalized: string;
  readonly categoryId: string;
  readonly updatedAtIso: string;
}

export interface EgressDto {
  readonly locale: SupportedLocale;
  readonly transcript: string;
  readonly allowedCategoryIds: readonly string[];
  readonly userCategoryCorrections: readonly EgressCorrection[];
}

/** The only exact key set that may ever leave the device in an interpreter request. */
export const EGRESS_DTO_KEYS = ['locale', 'transcript', 'allowedCategoryIds', 'userCategoryCorrections'] as const;
export const EGRESS_CORRECTION_KEYS = ['phraseNormalized', 'categoryId', 'updatedAtIso'] as const;

export interface EgressInput {
  readonly locale: SupportedLocale;
  readonly transcript: string;
  readonly userCategoryCorrections?: readonly UserCategoryCorrection[];
}

export class EgressRejectedError extends Error {
  readonly code: 'TRANSCRIPT_EMPTY' | 'TRANSCRIPT_TOO_LONG' | 'LOCALE_UNSUPPORTED';
  constructor(code: 'TRANSCRIPT_EMPTY' | 'TRANSCRIPT_TOO_LONG' | 'LOCALE_UNSUPPORTED') {
    super(code);
    this.code = code;
  }
}

const isSafeId = (id: unknown): id is string =>
  typeof id === 'string' && id.length > 0 && id.length <= MAX_CATEGORY_ID_CHARS && CATEGORY_ID_RE.test(id);

/** Newest first, then phrase, then category: deterministic cap selection. */
function capCorrections(list: readonly UserCategoryCorrection[]): EgressCorrection[] {
  const clean: EgressCorrection[] = [];
  for (const c of list) {
    const phrase = typeof c?.phraseNormalized === 'string' ? c.phraseNormalized.trim() : '';
    const at = typeof c?.updatedAtIso === 'string' ? c.updatedAtIso : '';
    if (phrase === '' || phrase.length > MAX_PHRASE_CHARS || !isSafeId(c.categoryId) || Number.isNaN(Date.parse(at))) {
      continue; // malformed entries are dropped, never forwarded
    }
    clean.push({ phraseNormalized: phrase, categoryId: c.categoryId, updatedAtIso: at });
  }
  clean.sort((a, b) => {
    const d = Date.parse(b.updatedAtIso) - Date.parse(a.updatedAtIso);
    if (d !== 0) return d;
    if (a.phraseNormalized !== b.phraseNormalized) return a.phraseNormalized < b.phraseNormalized ? -1 : 1;
    return a.categoryId < b.categoryId ? -1 : a.categoryId > b.categoryId ? 1 : 0;
  });
  return clean.slice(0, MAX_CORRECTIONS);
}

/**
 * Builds the request DTO. Throws EgressRejectedError for an empty or over-long transcript: an over-long
 * utterance is never silently truncated (the unseen tail could change the meaning); the caller clarifies.
 */
export function buildEgressDto(input: EgressInput): EgressDto {
  if (!isSupportedLocale(input.locale)) throw new EgressRejectedError('LOCALE_UNSUPPORTED');
  const transcript = typeof input.transcript === 'string' ? input.transcript.trim() : '';
  if (transcript === '') throw new EgressRejectedError('TRANSCRIPT_EMPTY');
  if (Array.from(transcript).length > MAX_TRANSCRIPT_CHARS) throw new EgressRejectedError('TRANSCRIPT_TOO_LONG');
  const corrections = capCorrections(input.userCategoryCorrections ?? []);
  const allowed = Array.from(new Set<string>([...KNOWN_CATEGORY_IDS, ...corrections.map((c) => c.categoryId)]));
  const dto: EgressDto = {
    locale: input.locale,
    transcript,
    allowedCategoryIds: Object.freeze(allowed),
    userCategoryCorrections: Object.freeze(corrections.map((c) => Object.freeze(c))),
  };
  return Object.freeze(dto);
}
