/**
 * Resolves a VALIDATED answer into ONE concrete change of the setup (pure functions, integer minor units).
 * Nothing here touches the shared state: it reads a setup and returns a NEW setup plus the facts the card words need.
 *
 *  - SET_CATEGORY_LIMIT edits the cap of that category, or adds one (the way the phone's setCategoryCap does).
 *  - Goals: the goal span is matched, case-insensitively, against the goal names; EXACTLY one match is needed. With no
 *    goal span there must be exactly one goal. Otherwise there is no change and the card asks which goal.
 *  - Dates: the next future occurrence (dates.ts). A goal date that does not exist (31 February) is no change; a payday
 *    beyond the month's length is the month's last day.
 *  - ADD_GOAL: a short sanitised name, the target, the due date, nothing set aside, protected.
 *  - PAUSE_GOAL: the goal's `protected` becomes false (its money is no longer reserved).
 */
import type { BudgetSnapshot, ProtectedGoal } from '../contracts/index.ts';
import { displayCategoryLabel } from '../phone/copy.ts';
import { dateInputToIso, utcMonthKey } from '../phone/format.ts';
import { nextGoalDate, nextPaydayDate, todayOf, toDateInput } from './dates.ts';
import type { PersonaliseAnswer } from './types.ts';

export const MAX_GOAL_NAME_CHARS = 30;
export const GOAL_ID_PREFIX = 'goal-voice-';
const CATEGORY_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

export type ChangeFacts =
  | { readonly kind: 'LIMIT'; readonly label: string; readonly oldCents: number | null; readonly newCents: number }
  | { readonly kind: 'GOAL_TARGET'; readonly name: string; readonly oldCents: number; readonly newCents: number }
  | { readonly kind: 'GOAL_DATE'; readonly name: string; readonly oldIso: string; readonly newIso: string }
  | { readonly kind: 'ADD_GOAL'; readonly name: string; readonly targetCents: number; readonly dueIso: string }
  | { readonly kind: 'PAUSE_GOAL'; readonly name: string; readonly allocatedCents: number }
  | { readonly kind: 'PAYDAY'; readonly oldIso: string; readonly newIso: string };

export interface ResolvedChange {
  readonly facts: ChangeFacts;
  /** The whole setup as it would be after the change (a fresh object; the input is never touched). */
  readonly next: BudgetSnapshot;
}

export type NoneReason = 'SAME' | 'ALREADY_PAUSED' | 'BELOW_SAVED' | 'BAD_DATE' | 'BAD_NAME' | 'DUPLICATE_GOAL' | 'NOT_A_CHANGE' | 'INVALID';

export type Resolution =
  | { readonly kind: 'CHANGE'; readonly change: ResolvedChange }
  | { readonly kind: 'ASK_GOAL'; readonly names: readonly string[] }
  | { readonly kind: 'NO_GOAL' }
  | { readonly kind: 'NONE'; readonly reason: NoneReason; readonly detail?: string };

const none = (reason: NoneReason, detail?: string): Resolution => ({ kind: 'NONE', reason, ...(detail !== undefined ? { detail } : {}) });

// ---------------------------------------------------------------------------------------------- goals

const DETERMINERS: ReadonlySet<string> = new Set(['my', 'the', 'a', 'an', 'our']);

function nameWords(s: string): string[] {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter((w) => w !== '');
}

/** The words of a spoken goal reference without "my", "the" and a trailing "goal"; empty when nothing names a goal. */
function spokenGoalWords(span: string): string[] {
  const w = nameWords(span);
  while (w.length > 0 && DETERMINERS.has(w[0]!)) w.shift();
  while (w.length > 0 && (w[w.length - 1] === 'goal' || w[w.length - 1] === 'goals')) w.pop();
  return w;
}

const containsRun = (hay: readonly string[], needle: readonly string[]): boolean => {
  if (needle.length === 0 || needle.length > hay.length) return false;
  for (let i = 0; i + needle.length <= hay.length; i += 1) if (needle.every((w, k) => hay[i + k] === w)) return true;
  return false;
};

export type GoalMatch = { readonly kind: 'ONE'; readonly goal: ProtectedGoal } | { readonly kind: 'ASK' };

/** Exactly one goal, or "ask which". Case-insensitive. No span: exactly one goal must exist. */
export function matchGoal(goals: readonly ProtectedGoal[], goalSpan: string | null): GoalMatch {
  const spoken = goalSpan === null ? [] : spokenGoalWords(goalSpan);
  if (spoken.length === 0) return goals.length === 1 ? { kind: 'ONE', goal: goals[0]! } : { kind: 'ASK' };
  const hits = goals.filter((g) => {
    const n = spokenGoalWords(g.name);
    return containsRun(n, spoken) || containsRun(spoken, n);
  });
  return hits.length === 1 ? { kind: 'ONE', goal: hits[0]! } : { kind: 'ASK' };
}

/** A short, safe goal name from spoken words: letters, digits, spaces and a few marks; capitalised; at most 30 characters. */
export function cleanGoalName(span: string): string {
  const cleaned = span
    .replace(/[^\p{L}\p{N} '&.-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = cleaned.split(' ').filter((w) => w !== '');
  while (words.length > 0 && DETERMINERS.has(words[0]!.toLowerCase())) words.shift();
  let out = '';
  for (const w of words) {
    const next = out === '' ? w : `${out} ${w}`;
    if (Array.from(next).length > MAX_GOAL_NAME_CHARS) break;
    out = next;
  }
  if (out === '' && words.length > 0) out = Array.from(words[0]!).slice(0, MAX_GOAL_NAME_CHARS).join('');
  const first = Array.from(out)[0];
  return first === undefined ? '' : first.toUpperCase() + Array.from(out).slice(1).join('');
}

// ---------------------------------------------------------------------------------------------- helpers

function postedMonthSpend(snapshot: BudgetSnapshot, categoryId: string): number {
  const month = utcMonthKey(snapshot.asOfIso);
  let total = 0;
  for (const d of snapshot.postedDebits) {
    if (!d.isOwnTransfer && d.categoryId === categoryId && utcMonthKey(d.postedAtIso) === month) total += d.amountCents;
  }
  return total;
}

const clone = (s: BudgetSnapshot): BudgetSnapshot => structuredClone(s) as BudgetSnapshot;

function withGoals(setup: BudgetSnapshot, goals: readonly ProtectedGoal[]): BudgetSnapshot {
  return { ...clone(setup), protectedGoals: goals.map((g) => ({ ...g })) };
}

// ---------------------------------------------------------------------------------------------- resolve

/** `answer` MUST have passed validatePersonalise. `nowIso` is today's date for "the next future occurrence". */
export function resolveChange(setup: BudgetSnapshot, answer: PersonaliseAnswer, nowIso: string): Resolution {
  const today = todayOf(nowIso);

  switch (answer.action) {
    case 'NONE':
      return none('NOT_A_CHANGE');

    case 'SET_CATEGORY_LIMIT': {
      const id = answer.categoryId;
      const cents = answer.amountCents;
      if (id === null || cents === null) return none('INVALID');
      const existing = setup.categoryCaps.find((c) => c.categoryId === id);
      if (existing === undefined && (!CATEGORY_ID_PATTERN.test(id) || id === 'transfer')) return none('INVALID');
      if (existing !== undefined && existing.monthlyLimitCents === cents) return none('SAME', existing.label);
      const label = existing !== undefined ? existing.label : displayCategoryLabel(id);
      const next: BudgetSnapshot = {
        ...clone(setup),
        categoryCaps:
          existing !== undefined
            ? setup.categoryCaps.map((c) => (c.categoryId === id ? { ...c, monthlyLimitCents: cents } : { ...c }))
            : [...setup.categoryCaps.map((c) => ({ ...c })), { categoryId: id, label, monthlyLimitCents: cents, spentCents: postedMonthSpend(setup, id) }],
      };
      return { kind: 'CHANGE', change: { facts: { kind: 'LIMIT', label, oldCents: existing?.monthlyLimitCents ?? null, newCents: cents }, next } };
    }

    case 'SET_PAYDAY': {
      if (answer.day === null) return none('INVALID');
      const d = nextPaydayDate(today, answer.month, answer.day);
      if (d === null) return none('BAD_DATE');
      const iso = dateInputToIso(toDateInput(d), setup.nextPaydayIso);
      if (iso === null || Date.parse(iso) <= Date.parse(setup.asOfIso)) return none('BAD_DATE');
      if (Date.parse(iso) === Date.parse(setup.nextPaydayIso)) return none('SAME');
      return { kind: 'CHANGE', change: { facts: { kind: 'PAYDAY', oldIso: setup.nextPaydayIso, newIso: iso }, next: { ...clone(setup), nextPaydayIso: iso } } };
    }

    case 'ADD_GOAL': {
      const name = cleanGoalName(answer.goalSpan ?? '');
      if (name === '' || answer.amountCents === null) return none('BAD_NAME');
      const wanted = nameWords(name).join(' ');
      if (setup.protectedGoals.some((g) => nameWords(g.name).join(' ') === wanted)) return none('DUPLICATE_GOAL', name);
      const d = nextGoalDate(today, answer.month, answer.day);
      if (d === null) return none('BAD_DATE');
      const dueIso = dateInputToIso(toDateInput(d), setup.nextPaydayIso);
      if (dueIso === null) return none('BAD_DATE');
      const taken = new Set(setup.protectedGoals.map((g) => g.id));
      let n = 1;
      while (taken.has(`${GOAL_ID_PREFIX}${n}`)) n += 1;
      const goal: ProtectedGoal = { id: `${GOAL_ID_PREFIX}${n}`, name, targetCents: answer.amountCents, allocatedCents: 0, dueAtIso: dueIso, protected: true };
      return {
        kind: 'CHANGE',
        change: { facts: { kind: 'ADD_GOAL', name, targetCents: answer.amountCents, dueIso }, next: withGoals(setup, [...setup.protectedGoals, goal]) },
      };
    }

    case 'SET_GOAL_TARGET':
    case 'SET_GOAL_DATE':
    case 'PAUSE_GOAL': {
      if (setup.protectedGoals.length === 0) return { kind: 'NO_GOAL' };
      const m = matchGoal(setup.protectedGoals, answer.goalSpan);
      if (m.kind === 'ASK') return { kind: 'ASK_GOAL', names: setup.protectedGoals.map((g) => g.name) };
      const goal = m.goal;
      const replace = (g: ProtectedGoal): BudgetSnapshot => withGoals(setup, setup.protectedGoals.map((x) => (x.id === goal.id ? g : x)));
      if (answer.action === 'PAUSE_GOAL') {
        if (!goal.protected) return none('ALREADY_PAUSED', goal.name);
        return {
          kind: 'CHANGE',
          change: { facts: { kind: 'PAUSE_GOAL', name: goal.name, allocatedCents: goal.allocatedCents }, next: replace({ ...goal, protected: false }) },
        };
      }
      if (answer.action === 'SET_GOAL_TARGET') {
        const cents = answer.amountCents;
        if (cents === null) return none('INVALID');
        if (cents < goal.allocatedCents) return none('BELOW_SAVED', goal.name);
        if (cents === goal.targetCents) return none('SAME', goal.name);
        return {
          kind: 'CHANGE',
          change: { facts: { kind: 'GOAL_TARGET', name: goal.name, oldCents: goal.targetCents, newCents: cents }, next: replace({ ...goal, targetCents: cents }) },
        };
      }
      const d = nextGoalDate(today, answer.month, answer.day);
      if (d === null) return none('BAD_DATE');
      const iso = dateInputToIso(toDateInput(d), goal.dueAtIso);
      if (iso === null) return none('BAD_DATE');
      if (Date.parse(iso) === Date.parse(goal.dueAtIso)) return none('SAME', goal.name);
      return {
        kind: 'CHANGE',
        change: { facts: { kind: 'GOAL_DATE', name: goal.name, oldIso: goal.dueAtIso, newIso: iso }, next: replace({ ...goal, dueAtIso: iso }) },
      };
    }
  }
}
