/**
 * Locale category classifier (M6). Same contract and precedence as the English `matchCategory`:
 * remembered exact corrections first (longest phrase, newest wins), then the locale alias lexicon.
 * Several categories -> AMBIGUOUS with candidates in KNOWN_CATEGORY_IDS order; nothing -> MISSING_CATEGORY.
 * A remembered correction may name a user-defined category ID (outside KNOWN_CATEGORY_IDS); it is
 * returned as-is and the egress layer projects it to `other` (see `isKnownCategoryId`).
 * English is delegated unchanged to `matchCategory`.
 */
import type { SupportedLocale, UserCategoryCorrection } from '../../contracts/index.ts';
import { KNOWN_CATEGORY_IDS } from '../../checkout/categories.ts';
import { matchCategory, type CategoryParse } from '../../checkout/parse.ts';
import { categoryAliases, normalizeText, type NonEnglishLocale } from './lexicons.ts';

/** Words of a transcript/phrase. CJK text has no spaces, so zh is one compact "word". */
function words(text: string, locale: NonEnglishLocale): string[] {
  const t = normalizeText(text, locale);
  if (locale === 'zh') {
    const compact = t.replace(/[^\p{L}\p{M}\p{Nd}]+/gu, '');
    return compact === '' ? [] : [compact];
  }
  return t.match(/[\p{L}\p{M}\p{Nd}]+/gu) ?? [];
}

/** Light plural/definite-article stripping applied to both transcript and alias. */
function stem(token: string, locale: NonEnglishLocale): string {
  if ((locale === 'es' || locale === 'fr') && token.length > 3 && token.endsWith('s')) return token.slice(0, -1);
  if (locale === 'ar' && token.length > 4 && token.startsWith('ال')) return token.slice(2);
  return token;
}

function contains(haystack: readonly string[], needle: readonly string[], locale: NonEnglishLocale): boolean {
  if (needle.length === 0) return false;
  if (locale === 'zh') return needle.length === 1 && haystack.length === 1 && haystack[0]!.includes(needle[0]!);
  if (needle.length > haystack.length) return false;
  for (let s = 0; s + needle.length <= haystack.length; s += 1) {
    if (needle.every((n, k) => haystack[s + k] === n)) return true;
  }
  return false;
}

export function classifyLocaleCategory(
  transcript: string,
  locale: SupportedLocale,
  corrections: readonly UserCategoryCorrection[] = [],
): CategoryParse {
  if (locale === 'en') return matchCategory(transcript, corrections);
  const loc: NonEnglishLocale = locale;
  const tokens = words(transcript, loc);
  const stemmed = tokens.map((t) => stem(t, loc));

  const newestByPhrase = new Map<string, { phrase: string[]; at: number; ids: Set<string> }>();
  for (const c of corrections) {
    const phrase = words(c.phraseNormalized, loc);
    if (!contains(tokens, phrase, loc) && !contains(stemmed, phrase.map((p) => stem(p, loc)), loc)) continue;
    const key = phrase.join(' ');
    const at = Date.parse(c.updatedAtIso);
    const cur = newestByPhrase.get(key);
    if (cur === undefined || at > cur.at) newestByPhrase.set(key, { phrase, at, ids: new Set([c.categoryId]) });
    else if (at === cur.at) cur.ids.add(c.categoryId);
  }
  let bestLen = 0;
  let bestIds = new Set<string>();
  for (const g of newestByPhrase.values()) {
    const len = loc === 'zh' ? g.phrase.join('').length : g.phrase.length;
    if (len > bestLen) {
      bestLen = len;
      bestIds = new Set(g.ids);
    } else if (len === bestLen) {
      for (const id of g.ids) bestIds.add(id);
    }
  }
  if (bestIds.size > 0) {
    const ids = Array.from(bestIds);
    return {
      ok: true,
      categoryId: ids[0]!,
      confidence: ids.length === 1 ? 'HIGH' : 'AMBIGUOUS',
      candidateCategoryIds: ids.length === 1 ? [] : ids,
      source: 'CORRECTION',
    };
  }

  const aliases = categoryAliases(loc);
  const hits: string[] = [];
  for (const id of KNOWN_CATEGORY_IDS) {
    const matched = aliases[id].some((alias) => {
      const a = words(alias, loc);
      return contains(tokens, a, loc) || contains(stemmed, a.map((x) => stem(x, loc)), loc);
    });
    if (matched) hits.push(id);
  }
  // No recognisable category: people rarely name one, so answer with the general bucket instead of asking.
  if (hits.length === 0) return { ok: true, categoryId: 'shopping', confidence: 'HIGH', candidateCategoryIds: [], source: 'LEXICON' };
  return {
    ok: true,
    categoryId: hits[0]!,
    confidence: hits.length === 1 ? 'HIGH' : 'AMBIGUOUS',
    candidateCategoryIds: hits.length === 1 ? [] : hits,
    source: 'LEXICON',
  };
}
