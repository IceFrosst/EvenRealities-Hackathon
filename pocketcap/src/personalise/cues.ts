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
const LIMIT_NOUNS: ReadonlySet<string> = new Set(['limit', 'limits', 'cap', 'caps', 'budget', 'budgets']);

export function wordsOf(transcript: string): string[] {
  return transcript.toLowerCase().replace(/[’‘]/g, "'").match(/[a-z0-9]+/g) ?? [];
}

const looksLikeDate = (w: string): boolean => isMonthWord(w) || /^\d{1,2}(?:st|nd|rd|th)?$/.test(w) || dayWord(w) !== null;

export function claimsPersonalise(transcript: string): boolean {
  if (typeof transcript !== 'string') return false;
  const words = wordsOf(transcript);
  if (words.length === 0) return false;
  if (words.some((w, i) => CATEGORY_WORDS.has(w) && LIMIT_NOUNS.has(words[i + 1] ?? ''))) return true;
  const setupWords = words.filter((w) => SETUP_WORDS.has(w));
  if (setupWords.length === 0) return false;
  const verbs = words.filter((w) => CHANGE_VERBS.has(w));
  const possessive = words.includes('my');

  const iPay = words.indexOf('payday');
  if (iPay >= 0) {
    if (verbs.length > 0 || possessive) return true;
    return words.slice(iPay + 1).some(looksLikeDate);
  }
  const onlyCap = setupWords.every((w) => w === 'cap' || w === 'caps');
  if (onlyCap) return verbs.some((v) => !NOT_FOR_CAP.has(v));
  return verbs.length > 0 || possessive;
}
