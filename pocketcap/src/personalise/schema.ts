/**
 * Strict schema of an (untrusted) personalise answer. Same stance as interpret/schema.ts: a plain object with
 * EXACTLY the eight keys, every field the right type and range, never repaired, never defaulted.
 * The per-action rules (which fields an action needs or forbids) live here too, so that a field an action does not
 * use is null and nothing can ride along.
 */
import { MAX_AMOUNT_CENTS } from '../checkout/parse.ts';
import {
  MAX_SPAN_CHARS,
  PERSONALISE_ACTIONS,
  PERSONALISE_ANSWER_KEYS,
  type PersonaliseAction,
  type PersonaliseAnswer,
} from './types.ts';

const MAX_ID_CHARS = 40;
const CATEGORY_ID_RE = /^[A-Za-z0-9_-]+$/;
const KEYS: ReadonlySet<string> = new Set(PERSONALISE_ANSWER_KEYS);

export type SchemaResult = { readonly ok: true; readonly answer: PersonaliseAnswer } | { readonly ok: false; readonly error: string };

const bad = (error: string): SchemaResult => ({ ok: false, error });

const isSpan = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && Array.from(v).length <= MAX_SPAN_CHARS;

/** Which fields each action requires ('!'), allows ('?') or forbids ('-'). */
type Rule = '!' | '?' | '-';
type Fields = 'categoryId' | 'goalSpan' | 'amount' | 'date' | 'day';
const RULES: Readonly<Record<PersonaliseAction, Readonly<Record<Fields, Rule>>>> = {
  // amount = amountCents + amountSpan; date = dateSpan + (month and/or day); day = day on its own
  SET_CATEGORY_LIMIT: { categoryId: '!', goalSpan: '-', amount: '!', date: '-', day: '-' },
  SET_GOAL_TARGET: { categoryId: '-', goalSpan: '?', amount: '!', date: '-', day: '-' },
  SET_GOAL_DATE: { categoryId: '-', goalSpan: '?', amount: '-', date: '!', day: '?' },
  ADD_GOAL: { categoryId: '-', goalSpan: '!', amount: '!', date: '!', day: '?' },
  PAUSE_GOAL: { categoryId: '-', goalSpan: '?', amount: '-', date: '-', day: '-' },
  SET_PAYDAY: { categoryId: '-', goalSpan: '-', amount: '-', date: '!', day: '!' },
  NONE: { categoryId: '-', goalSpan: '-', amount: '-', date: '-', day: '-' },
};

/** Accepts a parsed object only (callers JSON.parse a model string themselves inside try/catch). */
export function parsePersonaliseOutput(raw: unknown): SchemaResult {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return bad('not an object');
  const proto = Object.getPrototypeOf(raw);
  if (proto !== Object.prototype && proto !== null) return bad('not a plain object');
  const o = raw as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!KEYS.has(k)) return bad(`unknown key ${k}`);
  for (const k of PERSONALISE_ANSWER_KEYS) if (!(k in o)) return bad(`missing key ${k}`);

  const action = o['action'];
  if (!(PERSONALISE_ACTIONS as readonly unknown[]).includes(action)) return bad('bad action');

  const cat = o['categoryId'];
  if (cat !== null && !(typeof cat === 'string' && cat.length > 0 && cat.length <= MAX_ID_CHARS && CATEGORY_ID_RE.test(cat))) {
    return bad('bad categoryId');
  }
  const goalSpan = o['goalSpan'];
  if (goalSpan !== null && !isSpan(goalSpan)) return bad('bad goalSpan');
  const amount = o['amountCents'];
  if (amount !== null && !(typeof amount === 'number' && Number.isSafeInteger(amount) && amount > 0 && amount <= MAX_AMOUNT_CENTS)) {
    return bad('bad amountCents');
  }
  const amountSpan = o['amountSpan'];
  if (amountSpan !== null && !isSpan(amountSpan)) return bad('bad amountSpan');
  const month = o['month'];
  if (month !== null && !(typeof month === 'number' && Number.isInteger(month) && month >= 1 && month <= 12)) return bad('bad month');
  const day = o['day'];
  if (day !== null && !(typeof day === 'number' && Number.isInteger(day) && day >= 1 && day <= 31)) return bad('bad day');
  const dateSpan = o['dateSpan'];
  if (dateSpan !== null && !isSpan(dateSpan)) return bad('bad dateSpan');

  const act = action as PersonaliseAction;
  const rule = RULES[act];
  const present: Record<Fields, boolean> = {
    categoryId: cat !== null,
    goalSpan: goalSpan !== null,
    amount: amount !== null || amountSpan !== null,
    date: dateSpan !== null || month !== null || day !== null,
    day: day !== null,
  };
  for (const f of ['categoryId', 'goalSpan', 'amount', 'date'] as const) {
    if (rule[f] === '!' && !present[f]) return bad(`${act} needs ${f}`);
    if (rule[f] === '-' && present[f]) return bad(`${act} must not carry ${f}`);
  }
  if (rule.amount === '!' && (amount === null || amountSpan === null)) return bad(`${act} needs amountCents and amountSpan`);
  if (rule.date === '!') {
    if (dateSpan === null) return bad(`${act} needs dateSpan`);
    if (month === null && day === null) return bad(`${act} needs month and/or day`);
  }
  if (rule.day === '!' && day === null) return bad(`${act} needs day`);

  return {
    ok: true,
    answer: Object.freeze({
      action: act,
      categoryId: cat as string | null,
      goalSpan: goalSpan as string | null,
      amountCents: amount as number | null,
      amountSpan: amountSpan as string | null,
      month: month as number | null,
      day: day as number | null,
      dateSpan: dateSpan as string | null,
    }),
  };
}
