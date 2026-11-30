/**
 * Finds the span of ONE amount in a transcript ("200 euros", "€1,200", "four hundred euros"), for the local English
 * parser. The cents come from the existing exact amount parser of checkout (`parseAmountEur`, home currency aware).
 * This only LOCATES the words; the validator then grounds the amount again over the whole transcript like it does for
 * a model answer, so a mistake here can only ever mean "no change", never a wrong number.
 */
import { parseAmountEur } from '../checkout/parse.ts';
import type { SupportedCurrency } from '../contracts/index.ts';

export interface Token {
  /** The token exactly as spoken (no surrounding whitespace). */
  readonly raw: string;
  /** Lower case with surrounding punctuation removed (a currency symbol is kept). */
  readonly word: string;
  readonly start: number;
  readonly end: number;
}

export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(/\S+/g)) {
    const raw = m[0];
    const word = raw.toLowerCase().replace(/^[^a-z0-9€$£]+/, '').replace(/[^a-z0-9€$£]+$/, '');
    out.push({ raw, word, start: m.index!, end: m.index! + raw.length });
  }
  return out;
}

/** The verbatim text from the first to the last of `tokens`, without trailing punctuation (never empty tokens). */
export function spanOf(text: string, tokens: readonly Token[], first: number, last: number): string {
  const a = tokens[first]!;
  const b = tokens[last]!;
  return text.slice(a.start, b.start + b.raw.replace(/[^\p{L}\p{N}€$£]+$/u, '').length);
}

const NUMBER_WORDS: ReadonlySet<string> = new Set([
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
  'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty', 'thirty', 'forty', 'fifty', 'sixty',
  'seventy', 'eighty', 'ninety', 'hundred', 'thousand',
]);
const CURRENCY_WORDS: ReadonlySet<string> = new Set([
  'euro', 'euros', 'eur', 'dollar', 'dollars', 'usd', 'pound', 'pounds', 'gbp', 'quid', 'bucks', 'cent', 'cents',
]);
const DIGITS_RE = /^[€$£]?\d[\d.,]*[€$£]?$/;

const isNumberish = (w: string): boolean => DIGITS_RE.test(w) || NUMBER_WORDS.has(w.replace(/-/g, ' ').split(' ')[0]!) || /^(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)-[a-z]+$/.test(w);
const isAmountWord = (w: string): boolean => isNumberish(w) || CURRENCY_WORDS.has(w) || w === '€' || w === '$' || w === '£';

export interface AmountFound {
  readonly span: string;
  readonly cents: number;
  /** Token indexes of the span (inclusive). */
  readonly first: number;
  readonly last: number;
}

/**
 * The first amount at or after token `from`: a run of number / currency words ("and" only between number words), at
 * least one number in it. Null when there is none or the exact amount parser does not accept it.
 */
export function findAmount(text: string, tokens: readonly Token[], from: number, home: SupportedCurrency): AmountFound | null {
  for (let i = from; i < tokens.length; i += 1) {
    if (!isNumberish(tokens[i]!.word) && !(tokens[i]!.word.length === 1 && '€$£'.includes(tokens[i]!.word))) continue;
    let j = i;
    while (j + 1 < tokens.length) {
      const next = tokens[j + 1]!.word;
      if (isAmountWord(next)) {
        j += 1;
        continue;
      }
      if (next === 'and' && j + 2 < tokens.length && isNumberish(tokens[j + 2]!.word) && NUMBER_WORDS.has(tokens[j]!.word)) {
        j += 2;
        continue;
      }
      break;
    }
    const span = spanOf(text, tokens, i, j);
    const parsed = parseAmountEur(span, home);
    return parsed.ok ? { span, cents: parsed.amountCents, first: i, last: j } : null;
  }
  return null;
}
