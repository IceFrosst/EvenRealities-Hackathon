/**
 * Spoken input of a spending session: the start phrase ("tonight, fifty euros") and an item ("drinks, twelve").
 * Pure. The AMOUNT is always read by the existing exact parser (`parseAmountEur`, bare numbers mean the home
 * currency, another currency never parses); this file only decides what the words around it mean.
 * English only. Nothing here calls the network or a model.
 */
import type { SupportedCurrency, UserCategoryCorrection } from '../contracts/index.ts';
import { ENGLISH_CATEGORY_LEXICON } from '../checkout/categories.ts';
import { matchCategory, parseAmountEur } from '../checkout/parse.ts';
import { sanitizeUntrustedText } from '../i18n/bidi.ts';
import type { SessionLabel } from './types.ts';

/** Cue (case-insensitive, optional comma after it) then the rest. "trips" or "today's" are not cues. */
const START_RE = /^(tonight|today|this\s+evening|night\s+out|trip)(?:[\s,.:;-]+|$)([\s\S]*)$/iu;

const UNITS = new Set(
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand'.split(' '),
);
const CURRENCY_WORDS = new Set(['euro', 'euros', 'eur', 'dollar', 'dollars', 'usd', 'buck', 'bucks', 'pound', 'pounds', 'gbp', 'sterling', 'quid', 'cent', 'cents']);
/** Words that may sit between a cue and its amount ("tonight, a budget of fifty euros"). */
const BUDGET_FILLER = new Set(['a', 'the', 'budget', 'of', 'is', 'for', 'with', 'about', 'around', 'limit', 'max', 'maximum', 'up', 'to', 'spend', 'my', 'at']);
/** Connectors trimmed from both ends of an item label ("headphones for 150" -> "headphones"). */
const LABEL_EDGE = new Set(['a', 'an', 'the', 'for', 'of', 'at', 'on', 'to', 'and', 'with', 'is', 'was', 'cost', 'costs', 'about', 'around', 'just', 'like', 'only']);

export const MAX_LABEL_CHARS = 14;
export const FALLBACK_LABEL = 'item';

export function sessionLabelOf(cue: string): SessionLabel {
  return cue.toUpperCase().replace(/\s+/g, ' ') as SessionLabel;
}

/** The words of `text` that are not part of an amount expression (digits, number words, currency words, symbols). */
export function wordsWithoutAmount(text: string): string[] {
  const tokens = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[€$£]/gu, ' ')
    .replace(/\d+(?:[.,]\d+)*/gu, ' 0 ')
    .split(/[^\p{L}\p{N}']+/u)
    .filter((t) => t.length > 0);
  const isNum = (t: string | undefined): boolean => t !== undefined && (t === '0' || UNITS.has(t));
  const out: string[] = [];
  tokens.forEach((t, i) => {
    if (isNum(t) || CURRENCY_WORDS.has(t)) return;
    if ((t === 'and' || t === 'point') && (isNum(tokens[i - 1]) || isNum(tokens[i + 1]))) return;
    out.push(t);
  });
  return out;
}

export type StartParse =
  | { readonly kind: 'START'; readonly label: SessionLabel; readonly budgetCents: number }
  /** A cue with a missing/ambiguous amount, or an amount in another currency: ONE clarify line, nothing starts. */
  | { readonly kind: 'CLARIFY'; readonly label: SessionLabel; readonly reason: 'NO_AMOUNT' | 'OTHER_CURRENCY' }
  | { readonly kind: 'NONE' };

/**
 * `<cue>[,] <amount>` in the home currency. Anything with other words after the cue ("today headphones for 150
 * euros") is a normal checkout phrase and is NOT claimed (`NONE`).
 */
export function parseStart(transcript: string, home: SupportedCurrency): StartParse {
  const m = START_RE.exec(transcript.normalize('NFKC').trim());
  if (!m) return { kind: 'NONE' };
  const label = sessionLabelOf(m[1]!);
  const rest = m[2]!;
  if (wordsWithoutAmount(rest).some((w) => !BUDGET_FILLER.has(w))) return { kind: 'NONE' };
  const amount = parseAmountEur(rest, home);
  if (amount.ok) return { kind: 'START', label, budgetCents: amount.amountCents };
  return { kind: 'CLARIFY', label, reason: amount.reason === 'NON_EUR_CURRENCY' || amount.reason === 'NON_HOME_CURRENCY' ? 'OTHER_CURRENCY' : 'NO_AMOUNT' };
}

export interface ItemParse {
  readonly label: string;
  readonly amountCents: number;
  readonly categoryId?: string;
}

/** The spoken words without the amount: short, sanitised, lower case. Never empty. */
export function itemLabel(transcript: string): string {
  const words = wordsWithoutAmount(transcript);
  while (words.length > 0 && LABEL_EDGE.has(words[0]!)) words.shift();
  while (words.length > 0 && LABEL_EDGE.has(words[words.length - 1]!)) words.pop();
  const clean = sanitizeUntrustedText(words.join(' '), MAX_LABEL_CHARS);
  return clean.length > 0 ? clean : FALLBACK_LABEL;
}

/** True only for a REAL lexicon hit on `shopping` (the matcher answers `shopping` for "nothing recognised"). */
function shoppingWordPresent(label: string): boolean {
  const words = label.split(' ');
  return ENGLISH_CATEGORY_LEXICON.shopping.some((kw) => words.includes(kw) || words.map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)).includes(kw));
}

/** Category through the existing matcher, only when it really matched (not the "general bucket" fallback, not ambiguous). */
export function itemCategory(label: string, corrections: readonly UserCategoryCorrection[]): string | undefined {
  const c = matchCategory(label, corrections);
  if (!c.ok || c.confidence !== 'HIGH') return undefined;
  if (c.categoryId === 'shopping' && c.source === 'LEXICON' && !shoppingWordPresent(label)) return undefined;
  return c.categoryId;
}

/** An item needs an amount (exact parser, home currency). `null` when there is none. */
export function parseItem(transcript: string, home: SupportedCurrency, corrections: readonly UserCategoryCorrection[] = []): ItemParse | null {
  const amount = parseAmountEur(transcript.normalize('NFKC').trim(), home);
  if (!amount.ok) return null;
  const label = itemLabel(transcript);
  const categoryId = itemCategory(label === FALLBACK_LABEL ? '' : label, corrections);
  return { label, amountCents: amount.amountCents, ...(categoryId !== undefined ? { categoryId } : {}) };
}
