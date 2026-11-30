/**
 * The words of every spending-session lens card (English only). Pure: it returns the three lines as text; the lens
 * controller (shell/spendingSession.ts) builds the card through `buildG2CardViewModel`, which sanitises and clips
 * every line to 36 display units. Amounts come from the money formatters (integer minor units, bidi isolates for
 * right-to-left locales). Headline, left and over amounts are compact (no decimals when whole); item lines are not.
 */
import type { SupportedCurrency } from '../contracts/index.ts';
import { compactMoney, fullMoney } from './money.ts';
import { overBudgetCents, remainingCents, totalCents } from './machine.ts';
import type { SessionItem, SpendingSession } from './types.ts';

export interface CardText {
  readonly headline: string;
  readonly reason: string;
  readonly hint: string;
}

export const REASON_START = 'Say an item, e.g. drinks 12';
export const REASON_NEED_PRICE = 'Say the price, e.g. drinks 12';
export const REASON_ALREADY_RUNNING = 'A session is already running';
export const HINT_END = 'Double tap: end';

export const itemLine = (item: SessionItem, currency: SupportedCurrency): string => `+ ${item.label} ${fullMoney(item.amountCents, currency)}`;
export const removedLine = (item: SessionItem, currency: SupportedCurrency): string => `Removed ${item.label} ${fullMoney(item.amountCents, currency)}`;

/** The running card of an ACTIVE session; `reason` says what just happened (defaults to what to say next). */
export function activeCard(s: SpendingSession, reason?: string): CardText {
  const total = totalCents(s);
  const over = overBudgetCents(s);
  if (over > 0) {
    return {
      headline: `NO · ${compactMoney(over, s.currency)} over`,
      reason: reason ?? itemLineOfLast(s),
      hint: 'Tap: drop · Double tap: end',
    };
  }
  return {
    headline: `${s.label} · ${compactMoney(total, s.currency)} of ${compactMoney(s.budgetCents, s.currency)}`,
    reason: reason ?? (s.items.length === 0 ? REASON_START : itemLineOfLast(s)),
    hint: s.items.length === 0 ? HINT_END : `${compactMoney(remainingCents(s), s.currency)} left · Tap: undo`,
  };
}

function itemLineOfLast(s: SpendingSession): string {
  const last = s.items[s.items.length - 1];
  return last ? itemLine(last, s.currency) : REASON_START;
}

/** The END card: log the total as a pending hold, or discard. */
export function endCard(s: SpendingSession, reason?: string): CardText {
  return {
    headline: `${s.label} ${compactMoney(totalCents(s), s.currency)} · Log it?`,
    reason: reason ?? 'Tap: log as pending',
    hint: reason === undefined ? 'Double tap: discard' : 'Tap: log · Double tap: discard',
  };
}

export function loggedCard(totalLogged: number, currency: SupportedCurrency): CardText {
  return {
    headline: `LOGGED · ${compactMoney(totalLogged, currency)} pending`,
    reason: 'Counts against safe to spend',
    hint: 'Tap: undo',
  };
}

export function nothingLoggedCard(): CardText {
  return { headline: 'Nothing logged', reason: 'The pending hold was removed', hint: 'Hold to speak' };
}

export function discardedCard(): CardText {
  return { headline: 'Session discarded', reason: 'Nothing was logged', hint: 'Hold to speak' };
}

export function clarifyStartCard(reason: 'NO_AMOUNT' | 'OTHER_CURRENCY', currency: SupportedCurrency): CardText {
  const symbol = compactMoney(100, currency).replace(/[0-9]+/g, '');
  return {
    headline: 'Start a session',
    reason: reason === 'OTHER_CURRENCY' ? `Use ${symbol} only, e.g. tonight 50` : 'Say a budget, e.g. tonight 50',
    hint: 'Hold to speak',
  };
}
