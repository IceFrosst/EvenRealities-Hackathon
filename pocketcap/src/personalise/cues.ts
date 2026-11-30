/**
 * The cue matcher of the personalise flow: "does this sound like a change to the budget setup?".
 *
 * Local, pure, cheap, never throws, English words only. It runs on EVERY transcript (the lens router asks each flow
 * in turn) so it must stay narrow: a purchase ("headphones for 150 euros", "goalkeeper gloves 30 euros") must reach
 * checkout. A phrase is claimed only when it has BOTH
 *   - a change word: a change verb (set, raise, lower, increase, decrease, change, move, add, pause, make ...) or the
 *     possessive "my", and
 *   - a setup word: limit, cap, budget, goal or payday (whole words, so "goalkeeper" never matches),
 * or when it names the payday together with a date ("payday is the 25th"), or when a category word is directly followed
 * by its limit ("dining limit 200 euros": the phrase the lens suggests needs no verb). "cap" is also a thing people buy,
 * so it needs a real change verb, not just "my".
 */
import { KNOWN_CATEGORY_IDS } from '../checkout/categories.ts';
import { findAmount, tokenize } from './amount.ts';
import { dayWord, isMonthWord } from './dates.ts';

const CHANGE_VERBS: ReadonlySet<string> = new Set([
  'set', 'raise', 'lower', 'increase', 'decrease', 'change', 'move', 'push', 'add', 'create', 'new', 'pause', 'make',
  'update', 'reduce', 'cut', 'stop', 'delay', 'postpone', 'bring', 'shift', 'extend',
]);
const SETUP_WORDS: ReadonlySet<string> = new Set(['limit', 'limits', 'cap', 'caps', 'budget', 'budgets', 'goal', 'goals', 'payday']);
/** "add a cap" and "make a cap" are shopping; with a limit-like noun only. */
const NOT_FOR_CAP: ReadonlySet<string> = new Set(['add', 'make', 'new', 'create']);

/** A category word, as people say it. "dining limit 200 euros" needs no verb: a category and its limit is a setup phrase. */
const CATEGORY_WORDS: ReadonlySet<string> = new Set([...KNOWN_CATEGORY_IDS, 'grocery', 'restaurant', 'restaurants', 'subscription']);
/** Without a verb only these may follow a category ("a travel cap 15 euros" is a hat). */
export const VERBLESS_LIMIT_NOUNS: ReadonlySet<string> = new Set(['limit', 'limits', 'budget', 'budgets']);
/** The only words between a limit word and its amount ("dining limit to 200 euros", "groceries budget is 250"). */
export const LIMIT_CONNECTORS: ReadonlySet<string> = new Set(['to', 'is', 'of', 'at']);
/** The only words that may follow the amount of a verbless limit phrase. */
const AFTER_AMOUNT = ['a month', 'per month', 'please'];

/**
 * True when the words after the limit word are: connectors, ONE amount, then nothing but "a month" / "per month" /
 * "please". Used for the phrase without a change verb ("dining limit 200 euros").
 */
export function plainLimitTail(text: string, limitWordIndex: number): boolean {
  const toks = tokenize(text);
  let from = limitWordIndex + 1;
  while (from < toks.length && LIMIT_CONNECTORS.has(toks[from]!.word)) from += 1;
  for (const home of ['EUR', 'USD', 'GBP'] as const) {
    const amount = findAmount(text, toks, from, home);
    if (amount === null || amount.first !== from) continue;
    let rest = toks.slice(amount.last + 1).map((t) => t.word).filter((w) => w !== '').join(' ');
    for (let n = 0; n < 4 && rest !== ''; n += 1) {
      const hit = AFTER_AMOUNT.find((x) => rest === x || rest.startsWith(`${x} `));
      if (hit === undefined) break;
      rest = rest.slice(hit.length).trim();
    }
    return rest === '';
  }
  return false;
}

/** The only words that may come before the category of a verbless limit phrase ("my dining limit is 200 euros"). */
const VERBLESS_LEAD: ReadonlySet<string> = new Set(['my', 'the', 'set', 'ok', 'so']);

/**
 * True when a verbless limit phrase ("dining limit 200 euros") reads as a setup phrase and not as a purchase question:
 * no question mark anywhere, and nothing but my / the / set / ok / so before the category ("will this fit my dining budget 20
 * euros", "is this within my dining budget", "over my dining budget" all have other words there).
 */
export function verblessLeadOk(text: string, categoryStart: number): boolean {
  if (/[?¿？]/.test(text)) return false;
  const toks = tokenize(text);
  return toks.slice(0, categoryStart).every((t) => t.word === '' || VERBLESS_LEAD.has(t.word));
}

/** Words that make a phrase a purchase ("can I afford dinner for 60 euros given my budget"). */
function purchaseCue(words: readonly string[]): boolean {
  if (words.includes('afford')) return true;
  return words.some((w, i) => w === 'for' && /^[€$£]?\d/.test(words[i + 1] ?? ''));
}

export function wordsOf(transcript: string): string[] {
  return transcript.toLowerCase().replace(/[’‘]/g, "'").match(/[a-z0-9]+/g) ?? [];
}

const looksLikeDate = (w: string): boolean => isMonthWord(w) || /^\d{1,2}(?:st|nd|rd|th)?$/.test(w) || dayWord(w) !== null;

export function claimsPersonalise(transcript: string): boolean {
  if (typeof transcript !== 'string') return false;
  const words = wordsOf(transcript);
  if (words.length === 0) return false;
  if (words.includes('afford')) return false;
  const tokWords = tokenize(transcript).map((t) => t.word);
  if (tokWords.some((w, i) => CATEGORY_WORDS.has(w) && VERBLESS_LIMIT_NOUNS.has(tokWords[i + 1] ?? '') && plainLimitTail(transcript, i + 1) && verblessLeadOk(transcript, i))) return true;
  const setupWords = words.filter((w) => SETUP_WORDS.has(w));
  if (setupWords.length === 0) return false;
  const verbs = words.filter((w) => CHANGE_VERBS.has(w));
  const possessive = words.includes('my');

  const iPay = words.indexOf('payday');
  if (iPay >= 0) {
    if (verbs.length > 0 || (possessive && !purchaseCue(words))) return true;
    return words.slice(iPay + 1).some(looksLikeDate);
  }
  const onlyCap = setupWords.every((w) => w === 'cap' || w === 'caps');
  if (onlyCap) return verbs.some((v) => !NOT_FOR_CAP.has(v));
  if (verbs.length > 0) return true;
  // "my" alone: a goal is the wearer's own word for it; a limit or budget with "my" is often a purchase ("my budget
  // headphones 50 euros"), so it needs a category and its plain amount (claimed above) and is not claimed here.
  if (!possessive || purchaseCue(words)) return false;
  return setupWords.some((w) => w === 'goal' || w === 'goals');
}
