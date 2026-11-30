/**
 * The effect of a resolved change, shown BEFORE it is saved. Nothing is mutated: the change already carries a cloned
 * setup, and the safe-to-spend figure is derived for the setup before and after (`deriveSafeToSpend`, the same figure
 * Home shows).
 *
 * Tightening and loosening (decision 8). A change is LOOSENING when it raises a limit, lowers a goal target, moves a goal
 * later, pauses a goal, or otherwise raises safe-to-spend; everything else is tightening.
 *  - a loosening proposal shows what is given up:  `Cost: €50 more a month`, `Cost: goal 61 days later`,
 *    `Cost: €300 no longer protected`;
 *  - a tightening proposal shows the effect:  `Safe to spend €50 → €20` or `Was €150`.
 */
import { formatMoneyPlain, snapshotCurrency, type BudgetSnapshot, type SupportedCurrency } from '../contracts/index.ts';
import { deriveSafeToSpend } from '../phone/derive.ts';
import { shortDate } from './dates.ts';
import type { ChangeFacts, ResolvedChange } from './resolve.ts';
import type { PersonaliseAction } from './types.ts';

export interface Proposal {
  readonly action: PersonaliseAction;
  /** What changes, without the verb: `Dining limit €200`. */
  readonly title: string;
  readonly loosening: boolean;
  /** The cost (loosening) or the effect (tightening), one card line. */
  readonly effectLine: string;
  readonly safeBeforeCents: number;
  readonly safeAfterCents: number;
  /** The setup this proposal was made from, and the one it would give. A tap applies `next` only while the setup is still `base`. */
  readonly base: BudgetSnapshot;
  readonly next: BudgetSnapshot;
}

export const compact = (cents: number, currency: SupportedCurrency): string => formatMoneyPlain(cents, currency).replace(/\.00$/, '');

const MAX_NAME_ON_CARD = 14;
/** The lens line is 36 display units (a wide character is 2, a combining mark 0); `CHANGE · ` takes 9 of them. */
const TITLE_UNITS = 36 - 9;
const unitsOf = (ch: string): number => {
  const cp = ch.codePointAt(0)!;
  if ((cp >= 0x0300 && cp <= 0x036f) || cp === 0x200c || cp === 0x200d) return 0;
  const wide = (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe10 && cp <= 0xfe6f) || (cp >= 0xff01 && cp <= 0xff60) || (cp >= 0x20000 && cp <= 0x2fffd);
  return wide ? 2 : 1;
};
const measure = (s: string): number => Array.from(s).reduce((n, ch) => n + unitsOf(ch), 0);
/** `name` in at most `room` display units, with an ellipsis when it was cut. */
const clip = (name: string, room: number): string => {
  if (measure(name) <= room) return name;
  let out = '';
  let used = 0;
  for (const ch of name) {
    if (used + unitsOf(ch) > room - 1) break;
    out += ch;
    used += unitsOf(ch);
  }
  return `${out.trimEnd()}…`;
};
/**
 * `${before}${name}${after}` where only the NAME is shortened (to 14 characters at most and to whatever the line has
 * room for): the amount or date in `before` / `after` is the value being approved and is never cut.
 */
const titled = (before: string, name: string, after: string): string => {
  const room = Math.max(2, Math.min(MAX_NAME_ON_CARD, TITLE_UNITS - measure(before) - measure(after)));
  return `${before}${clip(name, room)}${after}`;
};

const DAY_MS = 86_400_000;
const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

interface Wording {
  readonly action: PersonaliseAction;
  readonly title: string;
  /** Classified by what the change is (the safe-to-spend rise is added by the caller). */
  readonly loosening: boolean;
  readonly cost: string | null;
  readonly was: string;
}

function wording(f: ChangeFacts, c: SupportedCurrency, safeBefore: number, safeAfter: number): Wording {
  const m = (cents: number): string => compact(cents, c);
  switch (f.kind) {
    case 'LIMIT': {
      const raised = f.oldCents !== null && f.newCents > f.oldCents;
      return {
        action: 'SET_CATEGORY_LIMIT',
        title: titled('', f.label, ` limit ${m(f.newCents)}`),
        loosening: raised,
        cost: raised ? `Cost: ${m(f.newCents - f.oldCents!)} more a month` : null,
        was: f.oldCents === null ? 'Was no limit' : `Was ${m(f.oldCents)}`,
      };
    }
    case 'GOAL_TARGET': {
      const lowered = f.newCents < f.oldCents;
      return {
        action: 'SET_GOAL_TARGET',
        title: titled('', f.name, ` goal ${m(f.newCents)}`),
        loosening: lowered,
        cost: lowered ? `Cost: goal ${m(f.oldCents - f.newCents)} smaller` : null,
        was: `Was ${m(f.oldCents)}`,
      };
    }
    case 'GOAL_DATE': {
      const later = Date.parse(f.newIso) > Date.parse(f.oldIso);
      const days = Math.round(Math.abs(Date.parse(f.newIso) - Date.parse(f.oldIso)) / DAY_MS);
      return {
        action: 'SET_GOAL_DATE',
        title: titled('', f.name, ` goal due ${shortDate(f.newIso)}`),
        loosening: later,
        cost: later ? `Cost: goal ${plural(days, 'day')} later` : null,
        was: `Was due ${shortDate(f.oldIso)}`,
      };
    }
    case 'ADD_GOAL':
      return {
        action: 'ADD_GOAL',
        title: titled('New goal ', f.name, ` ${m(f.targetCents)}`),
        loosening: false,
        cost: null,
        was: `Due ${shortDate(f.dueIso)} · nothing saved yet`,
      };
    case 'PAUSE_GOAL':
      return {
        action: 'PAUSE_GOAL',
        title: titled('Pause ', f.name, ' goal'),
        loosening: true,
        cost: f.allocatedCents > 0 ? `Cost: ${m(f.allocatedCents)} no longer protected` : 'Cost: goal no longer protected',
        was: 'Was protected',
      };
    case 'PAYDAY':
      return {
        action: 'SET_PAYDAY',
        title: `Payday ${shortDate(f.newIso)}`,
        loosening: safeAfter > safeBefore,
        cost: safeAfter > safeBefore ? `Cost: bills after ${shortDate(f.newIso)} not counted` : null,
        was: `Was ${shortDate(f.oldIso)}`,
      };
  }
}

/**
 * Builds the proposal for a resolved change. `base` is the setup the change was resolved against. `shownSafeCents` is the
 * safe-to-spend figure the person sees now (it includes holds and cash that are not part of the setup); the effect is
 * the DIFFERENCE between the derived figures for the setup before and after, added to it. Without it the setup's own
 * figure is used.
 */
export function buildProposal(change: ResolvedChange, base: BudgetSnapshot, nowIso: string, shownSafeCents?: number): Proposal {
  const currency = snapshotCurrency(base);
  const before = deriveSafeToSpend(base, nowIso).safeCents;
  const after = deriveSafeToSpend(change.next, nowIso).safeCents;
  const safeBeforeCents = shownSafeCents ?? before;
  const safeAfterCents = safeBeforeCents + (after - before);
  const w = wording(change.facts, currency, safeBeforeCents, safeAfterCents);
  const loosening = w.loosening || safeAfterCents > safeBeforeCents;
  let effectLine: string;
  if (loosening) {
    effectLine = w.cost ?? `Cost: ${compact(safeAfterCents - safeBeforeCents, currency)} more to spend`;
  } else if (safeAfterCents !== safeBeforeCents) {
    effectLine = `Safe to spend ${compact(safeBeforeCents, currency)} → ${compact(safeAfterCents, currency)}`;
  } else {
    effectLine = w.was;
  }
  return { action: w.action, title: w.title, loosening, effectLine, safeBeforeCents, safeAfterCents, base, next: change.next };
}
