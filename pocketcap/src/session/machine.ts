/**
 * The spending session as a pure state machine: immutable values in, new values out. No DOM, no SDK, no clock,
 * no randomness (ids and times come from the caller), no money state of the app. All amounts are integer minor
 * units; nothing here ever divides or rounds.
 *
 *   start -> ACTIVE --item--> ACTIVE (budget may be exceeded: the item stays unless dropped)
 *            ACTIVE --drop last item--> ACTIVE
 *            ACTIVE --end--> (total 0) cleared | (else) END
 *            END    --item--> ACTIVE (the item is added)
 *            END    --log--> a hold for the total (the caller records it, once, under `holdFor(session).id`)
 *            END    --discard--> cleared
 */
import type { SupportedCurrency } from '../contracts/index.ts';
import { holdIdForSession, type SessionHold } from './hold.ts';
import { MAX_SESSION_ITEMS, type SessionItem, type SessionLabel, type SpendingSession } from './types.ts';

export interface StartInput {
  readonly id: string;
  readonly label: SessionLabel;
  readonly budgetCents: number;
  readonly currency: SupportedCurrency;
  readonly createdAtIso: string;
}

export function startSession(input: StartInput): SpendingSession {
  if (!Number.isSafeInteger(input.budgetCents) || input.budgetCents <= 0) throw new Error('session budget must be a positive integer of minor units');
  return { id: input.id, label: input.label, budgetCents: input.budgetCents, currency: input.currency, phase: 'ACTIVE', items: [], seq: 1, createdAtIso: input.createdAtIso };
}

export function totalCents(s: SpendingSession): number {
  return s.items.reduce((sum, i) => sum + i.amountCents, 0);
}

/** Budget minus total; negative when over. */
export function remainingCents(s: SpendingSession): number {
  return s.budgetCents - totalCents(s);
}

export const isOverBudget = (s: SpendingSession): boolean => totalCents(s) > s.budgetCents;
export const overBudgetCents = (s: SpendingSession): number => Math.max(0, totalCents(s) - s.budgetCents);

export type AddResult =
  | { readonly ok: true; readonly session: SpendingSession; readonly item: SessionItem }
  | { readonly ok: false; readonly code: 'INVALID_AMOUNT' | 'FULL' };

/** Adds an item (an END session goes back to ACTIVE). Over budget is allowed. */
export function addItem(s: SpendingSession, input: { readonly label: string; readonly amountCents: number; readonly categoryId?: string }): AddResult {
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) return { ok: false, code: 'INVALID_AMOUNT' };
  if (s.items.length >= MAX_SESSION_ITEMS) return { ok: false, code: 'FULL' };
  const item: SessionItem = {
    id: `${s.id}:${s.seq}`,
    label: input.label,
    amountCents: input.amountCents,
    ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
  };
  return { ok: true, session: { ...s, phase: 'ACTIVE', items: [...s.items, item], seq: s.seq + 1 }, item };
}

/** Removes the most recent remaining item; with no items nothing changes (`removed` is null). */
export function dropLast(s: SpendingSession): { readonly session: SpendingSession; readonly removed: SessionItem | null } {
  const removed = s.items[s.items.length - 1] ?? null;
  if (removed === null) return { session: s, removed: null };
  return { session: { ...s, items: s.items.slice(0, -1) }, removed };
}

/** Double tap: an empty session is simply cleared, otherwise it waits on the END card. */
export function endSession(s: SpendingSession): { readonly kind: 'CLEARED' } | { readonly kind: 'CONFIRM'; readonly session: SpendingSession } {
  if (s.items.length === 0 || totalCents(s) === 0) return { kind: 'CLEARED' };
  return { kind: 'CONFIRM', session: { ...s, phase: 'END' } };
}

/** The category when EVERY item has the same one, else undefined. */
export function commonCategory(s: SpendingSession): string | undefined {
  const first = s.items[0]?.categoryId;
  if (first === undefined) return undefined;
  return s.items.every((i) => i.categoryId === first) ? first : undefined;
}

/**
 * The ONE hold that logging this session records. Its id derives from the session id, so asking twice (a repeated
 * tap, a replay after a reload) names the same hold and the state records it once. Null when there is nothing to log.
 */
export function holdFor(s: SpendingSession, createdAtIso: string): SessionHold | null {
  const total = totalCents(s);
  if (total <= 0) return null;
  const category = commonCategory(s);
  const label = s.label.charAt(0) + s.label.slice(1).toLowerCase();
  return { id: holdIdForSession(s.id), label, amountCents: total, currency: s.currency, createdAtIso, ...(category !== undefined ? { categoryId: category } : {}) };
}
