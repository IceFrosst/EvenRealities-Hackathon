/**
 * Pure view decisions for the phone UI (no DOM), so they can be tested deterministically.
 */
import type { CashEntry, VerdictDecision, WishlistItem } from '../contracts/index.ts';
import type { CashFlow, PhoneState } from './controller.ts';
import { deriveProfile } from './derive.ts';
import type { WishlistRecheckView } from './port.ts';

/**
 * How a phone-cached recheck relates to the shared item as last read. `recheckCount` only grows
 * (every RECHECKED result increments it, UNCHANGED leaves the item untouched), so:
 *  - CURRENT: same count, time and verdict; the cached answer describes this item;
 *  - AHEAD: the read predates the phone's own recheck (a refresh is still on its way);
 *  - STALE: the item was rechecked elsewhere (e.g. the glasses checkout session) after the
 *    phone's answer, or it disappeared; the cached answer must not be shown any more.
 */
export type RecheckFreshness = 'CURRENT' | 'AHEAD' | 'STALE';

export function recheckFreshness(rc: WishlistRecheckView, item: WishlistItem | undefined): RecheckFreshness {
  if (item === undefined || rc.item.itemId !== item.itemId) return 'STALE';
  if (item.recheckCount > rc.item.recheckCount) return 'STALE';
  if (item.recheckCount < rc.item.recheckCount) return 'AHEAD';
  return rc.item.lastRecheckedAtIso === item.lastRecheckedAtIso && rc.item.lastRecheckVerdict === item.lastRecheckVerdict
    ? 'CURRENT'
    : 'STALE';
}

/** Plain words for a verdict on the phone (the lens keeps its own short localized labels). */
export const DECISION_WORDS: Readonly<Record<VerdictDecision, string>> = {
  YES: 'Yes',
  NO: 'No',
  CLARIFY: 'Needs details',
  REFRESH_REQUIRED: 'Needs fresh data',
};

export interface WishlistRowView {
  /** The phone's own recheck answer, only while it is not stale. */
  readonly current?: WishlistRecheckView;
  readonly resultText: string;
  /** Always agrees with `resultText`: the current answer, else the item's last verdict, else NONE. */
  readonly decision: VerdictDecision | 'NONE';
  /** Recheck count of whichever item copy `resultText` describes. */
  readonly recheckCount: number;
}

/** Text, decision and count for a wishlist row; a stale phone recheck is never shown. */
export function wishlistRowView(state: PhoneState, item: WishlistItem): WishlistRowView {
  const cached = state.rechecks[item.itemId];
  const current = cached && recheckFreshness(cached, item) !== 'STALE' ? cached : undefined;
  if (current) {
    return {
      current,
      resultText: `Now ${DECISION_WORDS[current.decision]}: ${current.summaryText}`,
      decision: current.decision,
      recheckCount: current.item.recheckCount,
    };
  }
  if (item.lastRecheckVerdict) {
    return { resultText: `Last answer: ${DECISION_WORDS[item.lastRecheckVerdict]}.`, decision: item.lastRecheckVerdict, recheckCount: item.recheckCount };
  }
  return { resultText: 'Not rechecked yet.', decision: 'NONE', recheckCount: item.recheckCount };
}

export interface PostedCashView {
  /** The entry as best known: the refreshed read if it already reflects the write, else the write itself. */
  readonly entry: CashEntry;
  /** Cash on hand matching `entry` (never a pre-write snapshot next to a post-write entry). */
  readonly cashBalanceCents: number;
  /** True when the refreshed read lags behind the write (refresh failed or not yet reflected). */
  readonly fromWrite: boolean;
}

/**
 * What the consent card shows after a confirmed cash entry. The last read is used only when it
 * already reflects the latest write (same entry, same status) and the last refresh succeeded;
 * otherwise the port's write response is authoritative, so the card never pairs "Logged" with a
 * pre-spend balance or keeps "Undo" on an entry that was already undone.
 */
export function postedCashView(state: PhoneState, flow: Extract<CashFlow, { step: 'POSTED' }>): PostedCashView {
  const write = flow.write;
  const data = state.data;
  const read = data?.cashEntries.find((e) => e.entryId === write.entry.entryId);
  const readCash = data ? deriveProfile(data.snapshot).cash?.balanceCents : undefined;
  const fresh = state.load.kind === 'READY' && read !== undefined && read.status === write.entry.status && readCash !== undefined;
  return fresh
    ? { entry: read, cashBalanceCents: readCash, fromWrite: false }
    : { entry: write.entry, cashBalanceCents: write.cashBalanceCents, fromWrite: true };
}

/**
 * Cash on hand for the header: the posted card's balance while it is showing (so both agree),
 * otherwise the last read.
 */
export function displayedCashCents(state: PhoneState): number | undefined {
  const flow = state.cash;
  if (flow.step === 'POSTED') return postedCashView(state, flow).cashBalanceCents;
  return state.data ? deriveProfile(state.data.snapshot).cash?.balanceCents : undefined;
}

/**
 * Selection after a <select>'s options change: keeps the previous value when it still exists;
 * otherwise falls back to the first option and reports `lost` so dependent fields are refilled
 * (never left describing a category that no longer exists).
 */
export function nextSelection(prev: string, values: readonly string[]): { readonly value: string; readonly lost: boolean } {
  if (values.includes(prev)) return { value: prev, lost: false };
  return { value: values[0] ?? '', lost: prev !== '' };
}
