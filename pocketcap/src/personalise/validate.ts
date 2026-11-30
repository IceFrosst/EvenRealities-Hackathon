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
import { parseSpokenDate } from './dates.ts';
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

  if (a.dateSpan !== null) {
    if (MONEY_IN_DATE_RE.test(a.dateSpan)) return fail('DATE_MISMATCH', 'money in the date');
    const said = parseSpokenDate(a.dateSpan);
    if (said === null || said.month !== a.month || said.day !== a.day) return fail('DATE_MISMATCH');
  }

  if (a.amountCents !== null && a.amountSpan !== null) {
    let heard = transcript;
    if (a.dateSpan !== null) heard = heard.split(a.dateSpan).join(' '.repeat(a.dateSpan.length));
    if (PERIOD_RE.test(transcript)) return fail('UNGROUNDED_AMOUNT', 'PERIOD');
    const g = groundAmount(heard, a.amountSpan, a.amountCents, 'en', ctx.home);
    if (!g.ok) return fail('UNGROUNDED_AMOUNT', g.reason);
  }
  return { ok: true, answer: a };
}
