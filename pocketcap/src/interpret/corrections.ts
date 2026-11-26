/**
 * Deterministic user-correction precedence, executed OUTSIDE the model:
 *   1. per phrase the NEWEST updatedAtIso wins;
 *   2. across matching phrases the LONGEST phrase wins;
 *   3. an exact tie (same phrase and same newest timestamp, or equal-length different phrases) with
 *      >= 2 distinct categoryIds is AMBIGUOUS (never an arbitrary pick).
 */
import type { SupportedLocale, UserCategoryCorrection } from '../contracts/index.ts';
import { normalizeText } from '../i18n/checkout/lexicons.ts';

export type TaughtMatch =
  | { readonly kind: 'NONE' }
  | { readonly kind: 'SINGLE'; readonly categoryId: string; readonly phrase: string }
  | { readonly kind: 'AMBIGUOUS'; readonly candidateCategoryIds: readonly string[] };

const HAN = /\p{Script=Han}/u;
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function containsPhrase(text: string, phrase: string): boolean {
  if (phrase === '') return false;
  if (HAN.test(phrase)) return text.includes(phrase);
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{Nd}])${escapeRe(phrase)}(?![\\p{L}\\p{M}\\p{Nd}])`, 'u').test(text);
}

const squash = (s: string): string => s.replace(/[\p{P}\p{Z}\s]+/gu, ' ').trim();

export function matchTaughtCategory(
  transcript: string,
  locale: SupportedLocale,
  corrections: readonly UserCategoryCorrection[],
): TaughtMatch {
  const text = squash(normalizeText(transcript, locale));
  const newest = new Map<string, { phrase: string; at: number; ids: Set<string> }>();
  for (const c of corrections) {
    const phrase = squash(normalizeText(c.phraseNormalized, locale));
    if (!containsPhrase(text, phrase)) continue;
    const parsed = Date.parse(c.updatedAtIso);
    const at = Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
    const cur = newest.get(phrase);
    if (cur === undefined || at > cur.at) newest.set(phrase, { phrase, at, ids: new Set([c.categoryId]) });
    else if (at === cur.at) cur.ids.add(c.categoryId);
  }
  let bestLen = 0;
  let bestPhrase = '';
  let ids = new Set<string>();
  for (const g of newest.values()) {
    const len = Array.from(g.phrase).length;
    if (len > bestLen) {
      bestLen = len;
      bestPhrase = g.phrase;
      ids = new Set(g.ids);
    } else if (len === bestLen) {
      for (const id of g.ids) ids.add(id);
    }
  }
  if (ids.size === 0) return { kind: 'NONE' };
  const list = Array.from(ids);
  if (list.length === 1) return { kind: 'SINGLE', categoryId: list[0]!, phrase: bestPhrase };
  return { kind: 'AMBIGUOUS', candidateCategoryIds: list };
}
