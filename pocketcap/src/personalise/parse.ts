/**
 * The LOCAL, deterministic English parser of "personalise by voice": a closed grammar for the simple forms of the six
 * actions, with no network. It produces the same eight-key answer a model would, and that answer then goes through
 * the same validator (the device does not trust its own parser either).
 *
 *   dining limit 200 euros            raise my dining limit to 200 euros      my groceries budget is 250
 *   set my laptop goal to 1200 euros  lower my goal to 800 euros
 *   move my laptop goal to March      push my goal to the 15th of June
 *   pause my laptop goal              pause my goal
 *   payday is the 25th                set my payday to March 25
 *   add a goal bike 400 euros by June
 *
 * Anything else (several amounts, "by 50 more", a year, a goal and a limit in one breath ...) is simply not a change:
 * the parser returns null and the caller may ask the model (when an AI mode is on) or says it did not catch one.
 */
import type { SupportedCurrency } from '../contracts/index.ts';
import { findAmount, spanOf, tokenize, type Token } from './amount.ts';
import { LIMIT_CONNECTORS, plainLimitTail, verblessLeadOk, VERBLESS_LIMIT_NOUNS } from './cues.ts';
import { dayWord, isMonthWord, parseSpokenDate } from './dates.ts';
import type { PersonaliseAnswer } from './types.ts';

export interface ParseContext {
  readonly home: SupportedCurrency;
  /** Categories a limit may name: the fixed list plus the ones this setup already has a cap for. */
  readonly categories: readonly { readonly categoryId: string; readonly label?: string }[];
}

const DATE_VERBS: ReadonlySet<string> = new Set(['move', 'push', 'delay', 'postpone', 'bring', 'shift', 'extend']);
const AMOUNT_VERBS: ReadonlySet<string> = new Set(['raise', 'lower', 'increase', 'decrease', 'reduce', 'cut']);
const PAUSE_VERBS: ReadonlySet<string> = new Set(['pause', 'stop', 'suspend', 'freeze', 'unprotect']);
const ADD_VERBS: ReadonlySet<string> = new Set(['add', 'create', 'new']);
const LEAD_WORDS: ReadonlySet<string> = new Set([
  'set', 'change', 'make', 'update', 'raise', 'lower', 'increase', 'decrease', 'reduce', 'cut', 'move', 'push', 'delay', 'postpone', 'bring',
  'shift', 'extend', 'pause', 'stop', 'suspend', 'freeze', 'unprotect', 'add', 'create', 'new',
  'my', 'the', 'a', 'an', 'our', 'please', 'can', 'could', 'you', 'i', 'want', 'to', 'would', 'like', 'lets', "let's", 'let', 'us',
]);
const NAME_LEAD: ReadonlySet<string> = new Set(['called', 'named', 'for', 'a', 'an', 'the', 'my', 'to', 'buy', 'get', 'of', 'new']);
const DATE_LEAD: ReadonlySet<string> = new Set(['by', 'before', 'until', 'till', 'for', 'due', 'on', 'in', 'at', 'around', 'to', 'the', 'is', 'be', 'will']);
const LIMIT_WORDS: ReadonlySet<string> = new Set(['limit', 'limits', 'cap', 'caps', 'budget', 'budgets']);
const MAX_NAME_TOKENS = 4;

const ordinalSuffixed = (w: string): boolean => /^\d{1,2}(?:st|nd|rd|th)$/.test(w);
const dateish = (w: string): boolean => isMonthWord(w) || /^\d{1,2}(?:st|nd|rd|th)?$/.test(w) || dayWord(w) !== null;
const ORDINAL_WORDS: ReadonlySet<string> = new Set([
  'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth',
  'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth', 'thirtieth',
]);
/** A month name, "25th" or an ordinal word: words that can only be a date, never an amount. */
const ordinalOrMonth = (w: string): boolean => isMonthWord(w) || ordinalSuffixed(w) || ORDINAL_WORDS.has(w);

const answer = (a: Partial<PersonaliseAnswer> & Pick<PersonaliseAnswer, 'action'>): PersonaliseAnswer => ({
  categoryId: null,
  goalSpan: null,
  amountCents: null,
  amountSpan: null,
  month: null,
  day: null,
  dateSpan: null,
  ...a,
});

/** The date words from the first date-ish token at or after `from` to the end (a leading "the" is kept). */
function dateTail(text: string, toks: readonly Token[], from: number): { span: string; month: number | null; day: number | null } | null {
  let i = from;
  while (i < toks.length && !dateish(toks[i]!.word)) i += 1;
  if (i >= toks.length) return null;
  if (i > from && toks[i - 1]!.word === 'the') i -= 1;
  const span = spanOf(text, toks, i, toks.length - 1);
  if (Array.from(span).length > 80) return null;
  const d = parseSpokenDate(span);
  return d === null ? null : { span, ...d };
}

/** What names the goal, before the word "goal" ("move my laptop goal ..." gives "laptop"); null when nothing does. */
function goalNameBefore(text: string, toks: readonly Token[], gi: number): { ok: boolean; span: string | null } {
  let s = 0;
  while (s < gi && LEAD_WORDS.has(toks[s]!.word)) s += 1;
  if (s >= gi) return { ok: true, span: null };
  for (let i = s; i < gi; i += 1) {
    const w = toks[i]!.word;
    if (dateish(w) || /\d/.test(w) || LEAD_WORDS.has(w)) return { ok: false, span: null };
  }
  return { ok: true, span: spanOf(text, toks, s, gi - 1) };
}

function parsePayday(text: string, toks: readonly Token[], pi: number): PersonaliseAnswer | null {
  const d = dateTail(text, toks, pi + 1);
  if (d === null || d.day === null) return null;
  return answer({ action: 'SET_PAYDAY', day: d.day, month: d.month, dateSpan: d.span });
}

function parseGoal(text: string, toks: readonly Token[], gi: number, ctx: ParseContext): PersonaliseAnswer | null {
  const words = toks.map((t) => t.word);
  const before = words.slice(0, gi);
  const verb = before.find((w) => DATE_VERBS.has(w) || AMOUNT_VERBS.has(w) || PAUSE_VERBS.has(w) || ADD_VERBS.has(w));

  if (verb !== undefined && PAUSE_VERBS.has(verb)) {
    const name = goalNameBefore(text, toks, gi);
    if (!name.ok) return null;
    // Nothing but "please" / "now" may follow: "pause my laptop goal and my bike goal" is two changes, not one.
    // "for now" is the same as "now".
    if (words.slice(gi + 1).join(' ').replace(/\bfor now\b/g, 'now').split(' ').some((w) => w !== '' && w !== 'please' && w !== 'now')) return null;
    return answer({ action: 'PAUSE_GOAL', goalSpan: name.span });
  }

  if (before.some((w) => ADD_VERBS.has(w))) {
    let k = gi + 1;
    while (k < toks.length && NAME_LEAD.has(toks[k]!.word)) k += 1;
    const amount = findAmount(text, toks, k, ctx.home);
    if (amount === null || amount.first - k < 1 || amount.first - k > MAX_NAME_TOKENS) return null;
    const d = dateTail(text, toks, amount.last + 1);
    if (d === null) return null;
    // Between the amount and the date only date lead words may stand ("by", "for", "due on ...").
    for (let i = amount.last + 1; i < toks.length && !dateish(toks[i]!.word); i += 1) {
      if (!DATE_LEAD.has(toks[i]!.word)) return null;
    }
    return answer({
      action: 'ADD_GOAL',
      goalSpan: spanOf(text, toks, k, amount.first - 1),
      amountCents: amount.cents,
      amountSpan: amount.span,
      month: d.month,
      day: d.day,
      dateSpan: d.span,
    });
  }

  const name = goalNameBefore(text, toks, gi);
  if (!name.ok) return null;
  const tail = words.slice(gi + 1);
  const dateCue = tail.some(ordinalOrMonth);
  const isDateVerb = verb !== undefined && DATE_VERBS.has(verb);
  const isAmountVerb = verb !== undefined && AMOUNT_VERBS.has(verb);
  const amount = findAmount(text, toks, gi + 1, ctx.home);
  const hasCurrencyWord = amount !== null && /[€$£]|euro|dollar|pound|eur|usd|gbp|quid|bucks|cent/i.test(amount.span);

  if (isDateVerb || (!isAmountVerb && dateCue && !hasCurrencyWord)) {
    if (hasCurrencyWord) return null;
    const d = dateTail(text, toks, gi + 1);
    if (d === null) return null;
    return answer({ action: 'SET_GOAL_DATE', goalSpan: name.span, month: d.month, day: d.day, dateSpan: d.span });
  }
  if (amount === null) return null;
  if (dateCue) return null; // an amount and a date in one breath: not one simple change
  return answer({ action: 'SET_GOAL_TARGET', goalSpan: name.span, amountCents: amount.cents, amountSpan: amount.span });
}

function categoryAliases(ctx: ParseContext): { readonly words: readonly string[]; readonly id: string }[] {
  const out: { words: string[]; id: string }[] = [];
  const add = (phrase: string, id: string): void => {
    const w = phrase.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').replace(/[-\s]+/g, ' ').trim().split(' ').filter((x) => x !== '');
    if (w.length > 0 && w.length <= 3) out.push({ words: w, id });
  };
  const EXTRA: Readonly<Record<string, readonly string[]>> = {
    groceries: ['grocery'],
    dining: ['restaurants', 'restaurant', 'eating out'],
    subscriptions: ['subscription'],
    entertainment: ['fun'],
  };
  for (const c of ctx.categories) {
    add(c.categoryId, c.categoryId);
    if (c.label !== undefined) add(c.label, c.categoryId);
    for (const x of EXTRA[c.categoryId] ?? []) add(x, c.categoryId);
  }
  return out.sort((a, b) => b.words.length - a.words.length);
}

const LIMIT_VERBS: ReadonlySet<string> = new Set([...DATE_VERBS, ...AMOUNT_VERBS, ...ADD_VERBS, 'set', 'change', 'make', 'update']);

function findsAmountAt(text: string, toks: readonly Token[], i: number, ctx: ParseContext): boolean {
  return findAmount(text, toks, i, ctx.home)?.first === i;
}

function parseLimit(text: string, toks: readonly Token[], ki: number, ctx: ParseContext): PersonaliseAnswer | null {
  const words = toks.map((t) => t.word);
  if (words.includes('percent') || text.includes('%')) return null;
  let cat: { id: string; start: number; end: number } | null = null;
  for (const a of categoryAliases(ctx)) {
    for (let i = 0; i + a.words.length <= words.length && cat === null; i += 1) {
      if (a.words.every((w, k) => words[i + k] === w)) cat = { id: a.id, start: i, end: i + a.words.length - 1 };
    }
    if (cat !== null) break;
  }
  if (cat === null) return null;
  const from = Math.max(ki, cat.end) + 1;
  // Only connector words may stand between the limit word and the amount ("dining limit to 200 euros").
  for (let i = from; i < toks.length && !findsAmountAt(text, toks, i, ctx); i += 1) {
    if (!LIMIT_CONNECTORS.has(words[i]!)) return null;
  }
  const amount = findAmount(text, toks, from, ctx.home);
  if (amount === null) return null;
  const hasVerb = words.some((w) => LIMIT_VERBS.has(w));
  if (!hasVerb) {
    // No verb: "<category> limit|budget [to|is|of] <amount> [a month|please]" and nothing else ("a travel cap 15 euros" is a hat).
    if (cat.end + 1 !== ki || !VERBLESS_LIMIT_NOUNS.has(words[ki]!) || !plainLimitTail(text, ki) || !verblessLeadOk(text, cat.start)) return null;
  }
  // Another number, a second thing in the sentence, a date or a repeat is not one plain limit.
  for (const w of words.slice(amount.last + 1)) {
    if (w === 'and' || w === 'twice' || w === 'thrice' || ordinalOrMonth(w) || /^\d/.test(w)) return null;
  }
  const prev = words[amount.first - 1];
  if (prev === 'by' || prev === 'plus' || prev === 'minus') return null; // a change BY an amount, not a new limit
  return answer({ action: 'SET_CATEGORY_LIMIT', categoryId: cat.id, amountCents: amount.cents, amountSpan: amount.span });
}

/** The simple forms of the six actions, or null when the transcript is none of them. Pure; never throws. */
export function parseLocally(transcript: string, ctx: ParseContext): PersonaliseAnswer | null {
  try {
    const text = transcript.trim();
    const toks = tokenize(text);
    if (toks.length === 0) return null;
    const words = toks.map((t) => t.word);
    const pi = words.indexOf('payday');
    if (pi >= 0) return parsePayday(text, toks, pi);
    const gi = words.findIndex((w) => w === 'goal' || w === 'goals');
    if (gi >= 0) return parseGoal(text, toks, gi, ctx);
    const ki = words.findIndex((w) => LIMIT_WORDS.has(w));
    if (ki >= 0) return parseLimit(text, toks, ki, ctx);
    return null;
  } catch {
    return null;
  }
}
