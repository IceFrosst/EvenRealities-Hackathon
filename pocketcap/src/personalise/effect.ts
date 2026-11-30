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
/**
 * Display units exactly as the layout counts them (`measureDisplayUnits` in shell/layout576x288.ts; a test compares the
 * two). This module may not import the shell.
 */
const isZero = (cp: number): boolean =>
  (cp >= 0x0300 && cp <= 0x036f) || (cp >= 0x064b && cp <= 0x065f) || cp === 0x0670 || (cp >= 0x0900 && cp <= 0x0903) ||
  (cp >= 0x093a && cp <= 0x094f) || (cp >= 0x0951 && cp <= 0x0957) || (cp >= 0x0962 && cp <= 0x0963) ||
  (cp >= 0x0981 && cp <= 0x0983) || (cp >= 0x09bc && cp <= 0x09cd) || (cp >= 0x09e2 && cp <= 0x09e3) ||
  cp === 0x200c || cp === 0x200d || cp === 0x2066 || cp === 0x2069;
const isWide = (cp: number): boolean =>
  (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) ||
  (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe10 && cp <= 0xfe6f) || (cp >= 0xff01 && cp <= 0xff60) ||
  (cp >= 0x20000 && cp <= 0x2fffd);
const measureDisplayUnits = (s: string): number => {
  let n = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (!isZero(cp)) n += isWide(cp) ? 2 : 1;
  }
  return n;
};
const cpLen = (s: string): number => Array.from(s).length;
/** `name` in at most `roomUnits` display units AND `roomCps` code points (the layout cuts by code points), with an ellipsis when cut. */
const clip = (name: string, roomUnits: number, roomCps: number): string => {
  if (measureDisplayUnits(name) <= roomUnits && cpLen(name) <= roomCps) return name;
  let out = '';
  let used = 0;
  let cps = 0;
  for (const ch of name) {
    const u = measureDisplayUnits(ch);
    if (used + u > roomUnits - 1 || cps + 1 > roomCps - 1) break;
    out += ch;
    used += u;
    cps += 1;
  }
  return `${out.trimEnd()}…`;
};
/** Code points the whole headline may have (the layout cuts at 36; `CHANGE · ` takes 9). */
const TITLE_CPS = 36 - 9;
/**
 * `${before}${name}${after}` where only the NAME is shortened (to 14 characters at most and to whatever the line has
 * room for, in display units and in code points): the amount or date in `before` / `after` is the value being approved
 * and is never cut. The name is NFC-normalised and loses joiners (a ZWJ sequence is many code points for one glyph).
 */
const titled = (before: string, rawName: string, after: string): string => {
  const name = rawName.normalize('NFC').replace(/[\u200c\u200d]/g, '');
  const units = Math.max(2, Math.min(MAX_NAME_ON_CARD, TITLE_UNITS - measureDisplayUnits(before) - measureDisplayUnits(after)));
  const cps = Math.max(2, Math.min(MAX_NAME_ON_CARD, TITLE_CPS - cpLen(before) - cpLen(after)));
  return `${before}${clip(name, units, cps)}${after}`;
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
