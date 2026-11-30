/**
 * THE validator of "personalise by voice". The device never trusts an answer: not the model's, not its own parser's.
 * Both go through this one function, and a failure means "no change" (never a repair, never a fallback to a guess).
 *
 *  1. strict schema: exactly the eight keys, the right types, the per-action rules (schema.ts);
 *  2. the transcript has no prompt-injection cue (`hasInjectionCue`);
 *  3. every span (goal, amount, date) is a verbatim substring of the transcript;
 *  4. a category must be one of the allowed ids;
 *  5. the amount LITERALLY appears in what was said: `groundAmount` over the transcript, in the home currency, any risk
 *     flag (several prices, another currency, a range, "per", "twice" ...) means no change, and so does a period
 *     ("200 euros a day", "every week": not a plain amount). The words of the date are
 *     blanked first, so a date like "June 5" is not mistaken for a second amount; the date span may not hold money;
 *  6. the date is what the date span says: month and day must equal what the words of `dateSpan` name.
 *
 * Calendar rules (the next future date, 31 February) belong to the resolver, which knows today's date.
 */
import type { SupportedCurrency } from '../contracts/index.ts';
import { groundAmount, hasInjectionCue } from '../interpret/guards.ts';
import { isMonthWord, parseSpokenDate } from './dates.ts';
import { parsePersonaliseOutput } from './schema.ts';
import type { PersonaliseAnswer } from './types.ts';

export interface ValidateContext {
  /** Exactly what was said (and, for a model, what was sent). */
  readonly transcript: string;
  readonly home: SupportedCurrency;
  readonly allowedCategoryIds: readonly string[];
}

export type ValidateReason =
  | 'SCHEMA'
  | 'INJECTION'
  | 'SPAN_NOT_IN_TRANSCRIPT'
  | 'CATEGORY_NOT_ALLOWED'
  | 'UNGROUNDED_AMOUNT'
  | 'DATE_MISMATCH';

export type ValidateResult =
  | { readonly ok: true; readonly answer: PersonaliseAnswer }
  | { readonly ok: false; readonly reason: ValidateReason; readonly detail?: string };

/** An amount "per day", "each week", "every year", "daily"...: not the plain amount a monthly limit or a goal target is. */
const PERIOD_RE = /\b(?:per|each|every|daily|weekly|yearly|annual(?:ly)?|hourly|(?:a|an)\s+(?:day|week|year|hour|fortnight))\b/i;

const MONEY_IN_DATE_RE = /[€$£]|\b(?:euros?|eur|dollars?|usd|pounds?|gbp|quid|bucks|cents?)\b/i;

/**
 * The ONE place `span` stands in `text` on word boundaries (a span inside a longer number or word does not count:
 * "500 euros" is not in "1500 euros", "1" is not in "1500" or "1st"). Null when it stands nowhere or in several places.
 */
const ORDINAL_WORDS: ReadonlySet<string> = new Set([
  'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth',
  'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth', 'thirtieth',
]);
const WORDY = /[\p{L}\p{N}]/u;

function onlyOccurrence(text: string, span: string): { start: number; end: number } | null {
  if (span === '') return null;
  const chars = Array.from(span);
  const first = chars[0]!;
  const last = chars[chars.length - 1]!;
  let found: { start: number; end: number } | null = null;
  for (let at = text.indexOf(span); at >= 0; at = text.indexOf(span, at + 1)) {
    const end = at + span.length;
    const before = text.slice(0, at);
    const after = text.slice(end);
    // Inside a longer word or number ("1500", "1st", "12.5", "1,200") is not the span.
    const inside =
      (WORDY.test(first) && (/[\p{L}\p{N}]$/u.test(before) || /[\p{L}\p{N}][.,]$/u.test(before))) ||
      (WORDY.test(last) && (/^[\p{L}\p{N}]/u.test(after) || /^[.,]\p{N}/u.test(after)));
    if (inside) continue;
    if (found !== null) return null;
    found = { start: at, end };
  }
  return found;
}

const fail = (reason: ValidateReason, detail?: string): ValidateResult => ({ ok: false, reason, ...(detail !== undefined ? { detail } : {}) });

export function validatePersonalise(raw: unknown, ctx: ValidateContext): ValidateResult {
  const parsed = parsePersonaliseOutput(raw);
  if (!parsed.ok) return fail('SCHEMA', parsed.error);
  const a = parsed.answer;
  const transcript = ctx.transcript;

  if (hasInjectionCue(transcript)) return fail('INJECTION');
  for (const span of [a.goalSpan, a.amountSpan, a.dateSpan]) {
    if (span !== null && !transcript.includes(span)) return fail('SPAN_NOT_IN_TRANSCRIPT');
  }
  if (a.categoryId !== null && !ctx.allowedCategoryIds.includes(a.categoryId)) return fail('CATEGORY_NOT_ALLOWED');

  let heard = transcript;
  let leftover: string | null = null;
  if (a.dateSpan !== null) {
    const at = onlyOccurrence(transcript, a.dateSpan);
    if (at === null) return fail('DATE_MISMATCH', 'the date words must stand once in what was said');
    heard = transcript.slice(0, at.start) + ' '.repeat(at.end - at.start) + transcript.slice(at.end);
    // Another date in the sentence ("the 25th not the 5th", "June ... the 2nd"): which one is meant is not clear.
    // The goal's own words ("June trip", "first car") are not a second date: blank them (the one occurrence) first.
    let scan = heard;
    if (a.goalSpan !== null) {
      const g = onlyOccurrence(heard, a.goalSpan);
      if (g !== null) scan = heard.slice(0, g.start) + ' '.repeat(g.end - g.start) + heard.slice(g.end);
    }
    // ... and so is the amount: what is left must not be a bare day number ("the 25 not the 5", "June 15" with span "June").
    let numbers = scan;
    if (a.amountSpan !== null) {
      const m = onlyOccurrence(scan, a.amountSpan);
      if (m !== null) numbers = scan.slice(0, m.start) + ' '.repeat(m.end - m.start) + scan.slice(m.end);
    }
    leftover = numbers;
    const rest = scan.toLowerCase().replace(/[’‘]/g, "'").match(/[a-z0-9]+/g) ?? [];
    if (rest.some((w) => isMonthWord(w) || /^\d{1,2}(?:st|nd|rd|th)$/.test(w) || ORDINAL_WORDS.has(w))) return fail('DATE_MISMATCH', 'a second date');
  }
  if (a.dateSpan !== null) {
    if (MONEY_IN_DATE_RE.test(a.dateSpan)) return fail('DATE_MISMATCH', 'money in the date');
    const said = parseSpokenDate(a.dateSpan);
    if (said === null || said.month !== a.month || said.day !== a.day) return fail('DATE_MISMATCH');
  }

  if (a.amountCents !== null && a.amountSpan !== null) {
    if (onlyOccurrence(heard, a.amountSpan) === null) return fail('UNGROUNDED_AMOUNT', 'the amount words must stand once in what was said');
    if (PERIOD_RE.test(transcript)) return fail('UNGROUNDED_AMOUNT', 'PERIOD');
    const g = groundAmount(heard, a.amountSpan, a.amountCents, 'en', ctx.home);
    if (!g.ok) return fail('UNGROUNDED_AMOUNT', g.reason);
  }
  if (leftover !== null && (leftover.match(/[a-z0-9]+/gi) ?? []).some((w) => /^\d{1,2}$/.test(w) && Number(w) >= 1 && Number(w) <= 31)) {
    return fail('DATE_MISMATCH', 'a second date');
  }
  return { ok: true, answer: a };
}
