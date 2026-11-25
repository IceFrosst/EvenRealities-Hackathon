/**
 * Exact English transcript parser (M3). Pure and synchronous.
 *
 * Amounts are produced as exact integer EUR cents with no floating point.
 * Anything not provably one amount becomes a CLARIFY result, never a guess:
 *  - several different amounts, a bare "one fifty", a decimal comma ("1,5"),
 *    more than two decimals, or a non-EUR currency word/symbol.
 * Accepted forms: "€18.50", "150 euros", "18 euros 50", "50 cents",
 * "eighteen fifty" (two spoken numbers, both 10..99), "one hundred and fifty euros",
 * "two thousand five hundred". Amounts marked with a euro word win over bare numbers
 * ("2 coffees for 5 euros" -> 500).
 *
 * Category: remembered exact corrections first (longest contiguous token phrase,
 * newest wins), then the starter lexicon. Several categories -> AMBIGUOUS candidates.
 */
import type { UserCategoryCorrection } from '../contracts/index.ts';
import { ENGLISH_CATEGORY_LEXICON, KNOWN_CATEGORY_IDS } from './categories.ts';

export const CLARIFY_REASONS = [
  'EMPTY_INPUT',
  'UNSUPPORTED_LOCALE',
  'MISSING_AMOUNT',
  'AMBIGUOUS_AMOUNT',
  'NON_EUR_CURRENCY',
  'MISSING_CATEGORY',
] as const;
export type ClarifyReason = (typeof CLARIFY_REASONS)[number];

export const MAX_AMOUNT_CENTS = 99_999_999;

export type AmountParse =
  | { readonly ok: true; readonly amountCents: number }
  | { readonly ok: false; readonly reason: ClarifyReason };

export type CategoryParse =
  | {
      readonly ok: true;
      readonly categoryId: string;
      readonly confidence: 'HIGH' | 'AMBIGUOUS';
      readonly candidateCategoryIds: readonly string[];
      readonly source: 'CORRECTION' | 'LEXICON';
    }
  | { readonly ok: false; readonly reason: 'MISSING_CATEGORY' };

export type TranscriptParse =
  | {
      readonly ok: true;
      readonly amountCents: number;
      readonly category: Extract<CategoryParse, { ok: true }>;
    }
  | { readonly ok: false; readonly reason: ClarifyReason; readonly candidateCategoryIds: readonly string[] };

// ---------------------------------------------------------------- tokenizing

const UNITS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
};
const TEENS: Record<string, number> = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const EURO_WORDS = new Set(['euro', 'euros', 'eur']);
const CENT_WORDS = new Set(['cent', 'cents']);
/** Words that change a number's magnitude/sign in ways this parser does not model: never guess. */
const UNMODELLED_NUMBER_WORDS = new Set([
  'thousand', 'million', 'billion', 'k', 'grand', 'half', 'dozen', 'point', 'minus', 'negative',
  'double', 'triple', 'zero', 'percent', 'per', 'off', 'discount', 'discounted', 'plus', 'times',
  'each', 'tax', 'vat', 'tip',
]);
/** Plain function words that may follow "<n> euros <m>" ("18 euros 50 for lunch"). */
const PAIR_TAIL_WORDS = new Set(['for', 'on', 'at', 'in']);
/** Words that join/alternate two numbers ("20 or 30", "between 20 and 30"). */
const CONNECTOR_WORDS = new Set(['or', 'to', 'and', 'plus', 'between', 'through', 'till', 'until', 'either', 'from']);
const FOREIGN_CURRENCY_WORDS = new Set([
  'dollar', 'dollars', 'usd', 'pound', 'pounds', 'gbp', 'quid', 'bucks', 'yen', 'jpy', 'rupee', 'rupees',
  'zloty', 'zlotys', 'pln', 'sek', 'krona', 'kronor', 'chf', 'franc', 'francs',
]);

/** Lowercases, NFKC-normalizes and splits to word / number tokens. Exported for tests and corrections. */
export function tokenize(text: string): string[] {
  const prepared = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/€/g, ' euro ')
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1');
  return prepared.match(/\d+(?:[.,]\d+)?|[a-z]+(?:'[a-z]+)?/g) ?? [];
}

/** Normalizes a remembered phrase exactly like transcript tokens (words/digits only). */
export function normalizePhrase(text: string): string {
  return tokenize(text).join(' ');
}

type Item =
  | { kind: 'num'; cents: number; decimal: boolean; words: boolean; whole: number }
  | { kind: 'euro' }
  | { kind: 'cent' }
  | { kind: 'and' }
  | { kind: 'word'; text: string };

/** Parses 0..999 starting at i. Returns null when no number word starts there. */
function under1000(t: readonly string[], start: number): { value: number; next: number } | null {
  let i = start;
  let value = 0;
  let consumed = false;
  const first = t[i];
  if (first !== undefined && first in UNITS && t[i + 1] === 'hundred') {
    value = UNITS[first]! * 100;
    i += 2;
    consumed = true;
  } else if (first === 'hundred') {
    value = 100;
    i += 1;
    consumed = true;
  }
  if (consumed && t[i] === 'and') {
    const after = t[i + 1];
    if (after !== undefined && (after in UNITS || after in TEENS || after in TENS)) {
      i += 1;
    }
  }
  const w = t[i];
  if (w !== undefined && w in TENS) {
    value += TENS[w]!;
    i += 1;
    const u = t[i];
    if (u !== undefined && u in UNITS) {
      value += UNITS[u]!;
      i += 1;
    }
    return { value, next: i };
  }
  if (w !== undefined && w in TEENS) {
    return { value: value + TEENS[w]!, next: i + 1 };
  }
  if (w !== undefined && w in UNITS) {
    return { value: value + UNITS[w]!, next: i + 1 };
  }
  return consumed ? { value, next: i } : null;
}

function wordNumber(t: readonly string[], i: number): { value: number; next: number } | null {
  const head = under1000(t, i);
  if (head === null) return null;
  if (t[head.next] === 'thousand') {
    let value = head.value * 1000;
    let next = head.next + 1;
    let tailStart = next;
    if (t[tailStart] === 'and') tailStart += 1; // "one thousand and fifty"
    const tail = under1000(t, tailStart);
    if (tail !== null) {
      next = tailStart;
      value += tail.value;
      next = tail.next;
    }
    return { value, next };
  }
  return head;
}

function toItems(tokens: readonly string[]): Item[] | { error: ClarifyReason } {
  const items: Item[] = [];
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i]!;
    if (/^\d/.test(tok)) {
      if (tok.includes(',')) return { error: 'AMBIGUOUS_AMOUNT' }; // decimal comma: never guess
      const [whole, frac = ''] = tok.split('.');
      if (whole!.length > 9 || frac.length > 2) return { error: 'AMBIGUOUS_AMOUNT' };
      const wholeN = Number(whole);
      items.push({
        kind: 'num',
        cents: wholeN * 100 + (frac === '' ? 0 : Number(frac.padEnd(2, '0'))),
        decimal: frac !== '',
        words: false,
        whole: wholeN,
      });
      i += 1;
      continue;
    }
    const wn = wordNumber(tokens, i);
    if (wn !== null) {
      items.push({ kind: 'num', cents: wn.value * 100, decimal: false, words: true, whole: wn.value });
      i = wn.next;
      continue;
    }
    if (EURO_WORDS.has(tok)) items.push({ kind: 'euro' });
    else if (CENT_WORDS.has(tok)) items.push({ kind: 'cent' });
    else if (tok === 'and') items.push({ kind: 'and' });
    else if (FOREIGN_CURRENCY_WORDS.has(tok)) return { error: 'NON_EUR_CURRENCY' };
    else if (UNMODELLED_NUMBER_WORDS.has(tok)) return { error: 'AMBIGUOUS_AMOUNT' };
    else items.push({ kind: 'word', text: tok });
    i += 1;
  }
  return items;
}

// -------------------------------------------------------------------- amount

/** Syntax that must never be silently "cleaned up" into a positive amount. */
function malformedAmountSyntax(normalized: string): boolean {
  const n = normalized.toLowerCase();
  if (/\p{Nd}/u.test(n.replace(/[0-9]/g, ''))) return true; // non-ASCII digits: unverifiable
  if (/[-\u2010-\u2015\u2212]/.test(n) && /(\d|€)\s*[-\u2010-\u2015\u2212]|[-\u2010-\u2015\u2212]\s*(\d|€)/.test(n)) return true; // negative, range, "18-50"
  if (/(^|\s)[-\u2010-\u2015\u2212]\s?[a-z]/.test(n)) return true; // "-twenty euros"
  if (/[%+*\u00d7\u00f7=\/]/.test(n)) return true; // percentages, discounts, arithmetic, alternatives
  if (/(^|[^\d])[.,]\d/.test(n)) return true; // ".50", ",5"
  if (/\d[.,]\d+[.,]\d/.test(n.replace(/(\d),(?=\d{3}(?!\d))/g, '$1'))) return true; // "18.50.25", "1.5.2"
  return false;
}

export function parseAmountEur(transcript: string): AmountParse {
  const normalized = transcript.normalize('NFKC');
  if (/(?!€)\p{Sc}/u.test(normalized)) return { ok: false, reason: 'NON_EUR_CURRENCY' };
  const tokens = tokenize(transcript);
  if (tokens.length === 0) return { ok: false, reason: 'EMPTY_INPUT' };
  if (malformedAmountSyntax(normalized)) return { ok: false, reason: 'AMBIGUOUS_AMOUNT' };
  const items = toItems(tokens);
  if ('error' in items) return { ok: false, reason: items.error };
  // One price carries at most one euro marker: "20 euros and 30 euros", "€20, €30",
  // "€20 euros" are several/repeated/double-marked prices, never merged into cents.
  if (items.filter((x) => x.kind === 'euro').length > 1) return { ok: false, reason: 'AMBIGUOUS_AMOUNT' };

  interface Bare {
    readonly cents: number;
    readonly whole: number;
    readonly decimal: boolean;
    readonly prev: Item | undefined;
    readonly next: Item | undefined;
  }
  const marked: number[] = [];
  const bare: Bare[] = [];
  const pushMarked = (cents: number): void => {
    marked.push(cents);
  };
  const pushBare = (it: Extract<Item, { kind: 'num' }>, cents: number, from: number, to: number): void => {
    bare.push({ cents, whole: it.whole, decimal: it.decimal, prev: items[from - 1], next: items[to] });
  };

  let i = 0;
  while (i < items.length) {
    const it = items[i]!;
    if (it.kind !== 'num') {
      i += 1;
      continue;
    }
    const prevEuro = i > 0 && items[i - 1]!.kind === 'euro';
    const next = items[i + 1];

    if (next?.kind === 'cent') {
      if (it.decimal) return { ok: false, reason: 'AMBIGUOUS_AMOUNT' };
      pushMarked(it.whole);
      i += 2;
      continue;
    }

    // "<euros> [euro] [and] <cents> [cents]"
    let j = i + 1;
    let sawEuro = false;
    if (items[j]?.kind === 'euro') {
      sawEuro = true;
      j += 1;
    }
    let sawAnd = false;
    if (items[j]?.kind === 'and') {
      sawAnd = true;
      j += 1;
    }
    const second = items[j];
    if (!it.decimal && second?.kind === 'num' && !second.decimal) {
      const centWord = items[j + 1]?.kind === 'cent';
      // Cents are paired only when explicitly marked: a "cents" word, or "<n> euros <m>" with
      // nothing but end/a plain preposition after <m>. "and" without "cents" never pairs.
      const after = items[j + 1];
      const unambiguousTail =
        !sawAnd && (after === undefined || (after.kind === 'word' && PAIR_TAIL_WORDS.has(after.text)));
      if (sawEuro && (centWord || unambiguousTail)) {
        if (second.whole >= 10 && second.whole <= 99) {
          pushMarked(it.whole * 100 + second.whole);
          i = centWord ? j + 2 : j + 1;
          continue;
        }
        if (centWord && second.whole >= 1 && second.whole <= 9) {
          pushMarked(it.whole * 100 + second.whole);
          i = j + 2;
          continue;
        }
        if (second.whole >= 1 && second.whole <= 9) {
          // "18 euros 5": 18.05 or 18 euros plus an unrelated 5? Never guess.
          return { ok: false, reason: 'AMBIGUOUS_AMOUNT' };
        }
      } else if (sawEuro && sawAnd) {
        return { ok: false, reason: 'AMBIGUOUS_AMOUNT' }; // "20 euros and 10 coffees"
      } else if (
        it.words && second.words && j === i + 1 &&
        it.whole >= 10 && it.whole <= 99 && second.whole >= 10 && second.whole <= 99
      ) {
        // spoken "eighteen fifty" -> 18.50 (marked when a euro word follows it)
        const cents = it.whole * 100 + second.whole;
        if (items[j + 1]?.kind === 'euro') {
          pushMarked(cents);
          i = j + 2;
        } else {
          pushBare(it, cents, i, j + 1);
          i = j + 1;
        }
        continue;
      }
    }
    if (sawEuro || prevEuro) {
      pushMarked(it.cents);
    } else {
      pushBare(it, it.cents, i, i + 1);
    }
    i += sawEuro ? 2 : 1;
  }

  let amount: number;
  if (marked.length > 0) {
    // Bare numbers next to a marked amount are only tolerated as a plain item count
    // ("2 coffees for 5 euros"): a small integer directly followed by an ordinary word.
    // Anything else (ranges, alternatives, "one fifty euros", "18 euros and 50") is ambiguous.
    for (const b of bare) {
      const nextOk = b.next?.kind === 'word' && !CONNECTOR_WORDS.has(b.next.text);
      const prevOk = b.prev === undefined || (b.prev.kind === 'word' && !CONNECTOR_WORDS.has(b.prev.text));
      const isCount = !b.decimal && b.whole >= 1 && b.whole <= 20 && b.cents === b.whole * 100;
      if (!(nextOk && prevOk && isCount)) return { ok: false, reason: 'AMBIGUOUS_AMOUNT' };
    }
    // Exactly one marked price: repeated identical prices ("10 euros plus 10 euros") are not collapsed.
    if (marked.length !== 1) return { ok: false, reason: 'AMBIGUOUS_AMOUNT' };
    amount = marked[0]!;
  } else {
    if (bare.length === 0) return { ok: false, reason: 'MISSING_AMOUNT' };
    if (bare.length > 1) return { ok: false, reason: 'AMBIGUOUS_AMOUNT' };
    amount = bare[0]!.cents;
  }
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_AMOUNT_CENTS) {
    return { ok: false, reason: 'AMBIGUOUS_AMOUNT' };
  }
  return { ok: true, amountCents: amount };
}

// ------------------------------------------------------------------ category

function stem(token: string): string {
  return token.length > 3 && token.endsWith('s') ? token.slice(0, -1) : token;
}

function containsPhrase(tokens: readonly string[], phrase: readonly string[]): boolean {
  if (phrase.length === 0 || phrase.length > tokens.length) return false;
  for (let s = 0; s + phrase.length <= tokens.length; s += 1) {
    if (phrase.every((p, k) => tokens[s + k] === p)) return true;
  }
  return false;
}

export function matchCategory(
  transcript: string,
  corrections: readonly UserCategoryCorrection[] = [],
): CategoryParse {
  const tokens = tokenize(transcript);

  // 1. Remembered exact corrections: newest per phrase, then longest phrase; distinct
  //    categories at the winning length (or an exact timestamp tie) -> ambiguous.
  const newestByPhrase = new Map<string, { phrase: string[]; at: number; ids: Set<string> }>();
  for (const c of corrections) {
    const phrase = normalizePhrase(c.phraseNormalized).split(' ').filter(Boolean);
    if (!containsPhrase(tokens, phrase)) continue;
    const key = phrase.join(' ');
    const at = Date.parse(c.updatedAtIso);
    const cur = newestByPhrase.get(key);
    if (cur === undefined || at > cur.at) newestByPhrase.set(key, { phrase, at, ids: new Set([c.categoryId]) });
    else if (at === cur.at) cur.ids.add(c.categoryId);
  }
  let bestLen = 0;
  let bestIds = new Set<string>();
  for (const g of newestByPhrase.values()) {
    if (g.phrase.length > bestLen) {
      bestLen = g.phrase.length;
      bestIds = new Set(g.ids);
    } else if (g.phrase.length === bestLen) {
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

  // 2. Starter lexicon (single words with plural stripping, or multi-word phrases).
  const stemmed = tokens.map(stem);
  const hits: string[] = [];
  for (const id of KNOWN_CATEGORY_IDS) {
    const matched = ENGLISH_CATEGORY_LEXICON[id].some((kw) => {
      const kwTokens = kw.split(' ');
      return containsPhrase(tokens, kwTokens) || containsPhrase(stemmed, kwTokens.map(stem));
    });
    if (matched) hits.push(id);
  }
  if (hits.length === 0) return { ok: false, reason: 'MISSING_CATEGORY' };
  return {
    ok: true,
    categoryId: hits[0]!,
    confidence: hits.length === 1 ? 'HIGH' : 'AMBIGUOUS',
    candidateCategoryIds: hits.length === 1 ? [] : hits,
    source: 'LEXICON',
  };
}

export function parseTranscript(
  transcript: string,
  locale: string,
  corrections: readonly UserCategoryCorrection[] = [],
): TranscriptParse {
  if (locale !== 'en') return { ok: false, reason: 'UNSUPPORTED_LOCALE', candidateCategoryIds: [] };
  const amount = parseAmountEur(transcript);
  if (!amount.ok) return { ok: false, reason: amount.reason, candidateCategoryIds: [] };
  const category = matchCategory(transcript, corrections);
  if (!category.ok) return { ok: false, reason: category.reason, candidateCategoryIds: [] };
  return { ok: true, amountCents: amount.amountCents, category };
}
