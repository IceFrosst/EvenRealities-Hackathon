/**
 * Shared types of "personalise by voice": one spoken change to the budget setup ("raise my dining limit to
 * 200 euros", "payday is the 25th"). Pure: no DOM, no SDK, no network.
 *
 * The same eight-key object comes from two places, the deterministic English grammar (parse.ts) and the optional
 * model (POST /v1/personalise). Neither is trusted: validate.ts checks every field the same way before anything is
 * resolved into a change, and nothing is applied without a tap.
 */

export const PERSONALISE_ACTIONS = [
  'SET_CATEGORY_LIMIT',
  'SET_GOAL_TARGET',
  'SET_GOAL_DATE',
  'ADD_GOAL',
  'PAUSE_GOAL',
  'SET_PAYDAY',
  'NONE',
] as const;
export type PersonaliseAction = (typeof PERSONALISE_ACTIONS)[number];

/** The exact key set of an answer (the Worker route returns a bare object with exactly these eight keys). */
export const PERSONALISE_ANSWER_KEYS = [
  'action',
  'categoryId',
  'goalSpan',
  'amountCents',
  'amountSpan',
  'month',
  'day',
  'dateSpan',
] as const;

export interface PersonaliseAnswer {
  readonly action: PersonaliseAction;
  readonly categoryId: string | null;
  /** Verbatim substring of the transcript naming a goal (or the new goal's name). */
  readonly goalSpan: string | null;
  readonly amountCents: number | null;
  /** Verbatim substring of the transcript that states the amount. */
  readonly amountSpan: string | null;
  /** 1 to 12. */
  readonly month: number | null;
  /** 1 to 31. */
  readonly day: number | null;
  /** Verbatim substring of the transcript that states the date. */
  readonly dateSpan: string | null;
}

export const NO_CHANGE_ANSWER: PersonaliseAnswer = Object.freeze({
  action: 'NONE',
  categoryId: null,
  goalSpan: null,
  amountCents: null,
  amountSpan: null,
  month: null,
  day: null,
  dateSpan: null,
});

/** The longest span (in characters) an answer may carry. */
export const MAX_SPAN_CHARS = 80;
