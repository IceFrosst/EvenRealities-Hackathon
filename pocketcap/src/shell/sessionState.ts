/**
 * M4: the ONE authoritative in-memory synthetic state of a PocketCap session.
 *
 * Owns, for the whole app (glasses checkout + phone setup/review):
 *  - the editable synthetic setup snapshot (profile, caps, corrections, bills),
 *  - the accepted M4 `CashLedger` (preview/stage, explicit confirm, compensating undo),
 *  - the session `WishlistStore` (Save for later / Recheck),
 *  - the synthetic clock and the labelled synthetic changes (bank deposit, stale data).
 *
 * Everyone reads the same `snapshot()`: the setup snapshot with the ledger applied
 * (`CashLedger.projectSnapshot`), so the checkout verdict, the phone's cash on hand and the
 * monthly summary always agree. Checkout, Save for later and Recheck never write cash; only
 * `confirmCash` / `undoCash` do, and only through the ledger's idempotent API.
 *
 * Optional live layer: `setLiveBank` replaces the first BANK_EUR balance with own money read from a
 * connected money source (ether.fi, see src/sources/), stamped with its fetch time. Bills, payday,
 * goals and limits stay the sample setup, except that `setLiveSpending` replaces each limit's
 * month-to-date spend with real card spending totals (never merchants). While a live balance is applied the session clock also
 * carries the real age of that read (frozen, updated by `checkLiveFreshness`), so the existing
 * freshness rule (REFRESH_REQUIRED) applies to it; a successful refresh makes it fresh again.
 *
 * Session holds: a finished spending session ("log as pending") leaves ONE hold for its total. Holds are kept here,
 * next to (never inside) the cash ledger or the setup, and `snapshot()` shows them to the engine as ordinary ACTIVE
 * `PendingHold`s, so safe-to-spend drops by their total. They survive `replaceSetup`, live-source refreshes and
 * every synthetic change; they are validated and idempotent by id.
 *
 * This class persists nothing and makes no network call itself, no account access. The app may
 * remember the setup, the cash entries and the saved items across launches (src/app/persistence.ts)
 * by reading them here and replaying them through the same validated APIs (`replaceSetup`, the
 * ledger's stage/confirm/undo, `restoreWishlist`); the live balance and the labelled synthetic
 * changes are never part of that.
 */
import { CashLedger, type CashConfirmResult, type CashPreviewResult, type CashUndoResult, type JournalRecord } from '../cash/index.ts';
import {
  ContractValidationError,
  assertIsoTimestamp,
  assertNonEmptyString,
  assertPositiveEurCents,
  formatMoneyPlain,
  snapshotCurrency,
  validateBudgetSnapshot,
  type BudgetSnapshot,
  type CashEntry,
  type PendingHold,
  type SupportedCurrency,
  type WishlistItem,
} from '../contracts/index.ts';
import { isFxStale } from '../fx/convert.ts';
import {
  WishlistStore,
  type WishlistRecord,
  type CheckoutOutcome,
  type WishlistRecheckResult,
  type WishlistSaveResult,
} from '../checkout/index.ts';
import { deepFreeze, fingerprintOf } from '../checkout/util.ts';
import { SYNTHETIC_SESSION_SNAPSHOT } from '../engine/index.ts';
import { MAX_SESSION_HOLDS, parseSessionHold, type SessionHold } from '../session/hold.ts';

export const SHARED_SYNTHETIC_CLOCK_ISO = '2026-11-24T18:05:00Z' as const;
export const SHARED_BANK_DEPOSIT_CENTS = 20000 as const;
export const SHARED_STALE_CLOCK_ADVANCE_MS = 3 * 24 * 3600 * 1000;

/** Labelled synthetic changes the checkout panel may apply to the shared state. */
export type SharedSyntheticChange = 'ADD_BANK_DEPOSIT' | 'GO_STALE' | 'RESET';

export type SessionHoldResult =
  | { readonly ok: true; readonly hold: SessionHold; readonly replayed: boolean }
  | { readonly ok: false; readonly code: 'INVALID_HOLD' | 'CURRENCY_MISMATCH' | 'HOLD_CONFLICT' | 'TOO_MANY_HOLDS'; readonly message: string };

export type SetupResult = { readonly ok: true } | { readonly ok: false; readonly code: string; readonly message: string };

export interface SharedStateDescription {
  readonly addedCashCents: number;
  readonly bankDepositCents: number;
  readonly stale: boolean;
  readonly description: string;
}

export interface SyntheticSessionStateOptions {
  readonly snapshot?: BudgetSnapshot;
  readonly clockIso?: string;
  /** Real wall clock, used only to age a live balance (default Date.now). */
  readonly realNow?: () => number;
}

/** A live bank balance applied over the sample setup (see `setLiveBank`). */
export interface LiveBank {
  /** Own money in integer cents (>= 0). */
  readonly ownCents: number;
  /** When the source read it (ISO). */
  readonly fetchedAtIso: string;
  /** The labelled sample account of preview builds, not a real one. */
  readonly sample: boolean;
  /** Currency of `ownCents`; when given it must be the profile's home currency. */
  readonly currency?: SupportedCurrency;
  /** Source label the balance was converted from (e.g. 'USD', 'USDC'); null/absent when not converted. */
  readonly convertedFrom?: string | null;
  /** ECB rate publication time used for the conversion (ISO); null/absent when nothing was converted. */
  readonly fxPublishedAtIso?: string | null;
  /** ECB reference date of that rate (YYYY-MM-DD), shown to the person. */
  readonly fxAsOfDate?: string | null;
  /** True when a conversion was needed but no rate could be fetched: the balance is unusable (answers ask to refresh). */
  readonly fxMissing?: boolean;
}

function clean(iso: string): string {
  return iso.replace('.000Z', 'Z');
}

export class SyntheticSessionState {
  private base: BudgetSnapshot;
  private readonly baseClockMs: number;
  private ledger: CashLedger;
  private readonly wishlist = new WishlistStore();
  /** Pending holds of logged spending sessions, in the order they were logged. */
  private sessionHolds: readonly SessionHold[] = [];
  private readonly listeners = new Set<() => void>();
  private setup: BudgetSnapshot;
  private depositCents = 0;
  /** True once the person changed any budget number (setup, confirmed or undone cash, session holds, restored state): no longer the untouched sample profile. Never reset. */
  private personalData = false;
  private stale = false;
  private clockMs: number;
  private revision = 0;
  private live: LiveBank | null = null;
  /** Real age of the live read, frozen once it passed the freshness limit (0 while fresh). */
  private liveAgeMs = 0;
  /** This month's card spending per category (cents) from a connected money source; null while the sample numbers are used. */
  private liveSpend: Readonly<Record<string, number>> | null = null;
  private readonly realNow: () => number;
  private cached: { readonly revision: number; readonly snapshot: BudgetSnapshot } | undefined;

  constructor(options: SyntheticSessionStateOptions = {}) {
    this.base = deepFreeze(structuredClone(validateBudgetSnapshot(options.snapshot ?? SYNTHETIC_SESSION_SNAPSHOT)));
    this.setup = this.base;
    this.baseClockMs = Date.parse(options.clockIso ?? SHARED_SYNTHETIC_CLOCK_ISO);
    if (Number.isNaN(this.baseClockMs)) throw new Error('SyntheticSessionState: invalid clockIso');
    this.clockMs = this.baseClockMs;
    this.realNow = options.realNow ?? (() => Date.now());
    this.ledger = new CashLedger(this.base, { now: () => this.nowIso() });
  }

  // ------------------------------------------------------------------ reads

  nowIso(): string {
    return clean(new Date(this.clockMs + this.liveAgeMs).toISOString());
  }

  /**
   * The authoritative snapshot: setup (+ labelled bank deposit) with the cash ledger applied.
   * Its `snapshotId` is derived from the content, so any change (cash logged, setup edited)
   * yields a new id, and returning to identical content yields the same id again.
   */
  snapshot(): BudgetSnapshot {
    if (this.cached?.revision === this.revision) return this.cached.snapshot;
    const projected = this.withSessionHolds(this.ledger.projectSnapshot(this.withDeposit(this.setup)));
    const { snapshotId: _id, ...content } = projected;
    const snapshot = deepFreeze(
      validateBudgetSnapshot({ ...structuredClone(projected), snapshotId: `${this.base.snapshotId}#${fingerprintOf(content).slice(0, 12)}` }),
    );
    this.cached = { revision: this.revision, snapshot };
    return snapshot;
  }

  /** Editable setup WITHOUT the bank deposit layer and WITHOUT ledger cash. */
  getSetup(): BudgetSnapshot {
    return this.setup;
  }

  getDepositCents(): number {
    return this.depositCents;
  }

  /** Id of the bank account the labelled deposit is applied to (first BANK_EUR). */
  depositAccountId(): string | undefined {
    return this.setup.accounts.find((a) => a.type === 'BANK_EUR')?.id;
  }

  /** The profile's home currency (every figure in this session is in it). */
  homeCurrency(): SupportedCurrency {
    return snapshotCurrency(this.setup);
  }

  /** True while the home currency can still be changed: nothing logged, saved or held yet. */
  canChangeHomeCurrency(): boolean {
    return this.ledger.listEntries().length === 0 && this.wishlist.list().length === 0 && this.sessionHolds.length === 0;
  }

  /**
   * Re-tags the (sample or empty) profile with another home currency. Only before any cash is
   * logged or item saved: money already recorded in a currency is never relabelled. Drops a live
   * balance and spending (they were converted to the old currency); the money source re-applies.
   * Deliberately does NOT set personalData: it only relabels the synthetic sample numbers, and the demo AI
   * sends the chosen currency (documented in PRIVACY.md, owner-side decision 2026-11-30).
   */
  setHomeCurrency(currency: SupportedCurrency): SetupResult {
    if (currency === this.homeCurrency()) return { ok: true };
    if (!this.canChangeHomeCurrency()) {
      return { ok: false, code: 'CURRENCY_LOCKED', message: 'Home currency can only change after Reset app data. Nothing changed.' };
    }
    const retag = (snap: BudgetSnapshot): BudgetSnapshot =>
      validateBudgetSnapshot({ ...structuredClone(snap), currency, accounts: snap.accounts.map((a) => ({ ...a, currency })) });
    this.base = deepFreeze(structuredClone(retag(this.base)));
    this.setup = deepFreeze(structuredClone(retag(this.setup)));
    this.ledger = new CashLedger(this.base, { now: () => this.nowIso() });
    this.live = null;
    this.liveSpend = null;
    this.liveAgeMs = 0;
    this.depositCents = 0;
    this.changed();
    return { ok: true };
  }

  cashBalanceCents(): number {
    return this.ledger.cashBalanceCents;
  }

  cashEntries(): readonly CashEntry[] {
    return this.ledger.listEntries();
  }

  cashJournal(): readonly JournalRecord[] {
    return this.ledger.journal();
  }

  listWishlist(): readonly WishlistItem[] {
    return this.wishlist.list();
  }

  /** Saved items with the keys they were saved under (for remembering them across launches). */
  wishlistRecords(): readonly WishlistRecord[] {
    return this.wishlist.records();
  }

  isStale(): boolean {
    return this.stale || this.liveAgeMs > 0;
  }

  /** The applied live balance, or null while the bank balance is the sample one. */
  liveBank(): LiveBank | null {
    return this.live;
  }

  /** This month's live card spending per category, or null while the sample month spending is used. */
  liveSpending(): Readonly<Record<string, number>> | null {
    return this.liveSpend;
  }

  /** True once anything the person did changed the numbers (setup, cash, session holds, restored state): no longer the built-in sample profile. */
  hasPersonalData(): boolean {
    return this.personalData;
  }

  /** True while a balance from a connected money source is applied (the labelled sample account included). */
  hasLiveBalance(): boolean {
    return this.live !== null;
  }

  describe(): SharedStateDescription {
    const snap = this.snapshot();
    const bank = snap.accounts.filter((a) => a.type === 'BANK_EUR').reduce((s, a) => s + a.balanceCents, 0);
    const cur = snapshotCurrency(snap);
    const parts = [
      `shared session: bank ${formatMoneyPlain(bank, cur)}`,
      `cash on hand ${formatMoneyPlain(this.ledger.cashBalanceCents, cur)}`,
    ];
    if (this.depositCents > 0) parts.push(`incl. +${formatMoneyPlain(this.depositCents, cur)} synthetic bank deposit`);
    if (this.live) parts.push(this.live.sample ? 'bank from the sample ether.fi account' : 'bank from ether.fi (live)');
    parts.push(this.stale ? 'data stale (+3 days)' : this.liveAgeMs > 0 ? 'live balance out of date' : 'data fresh');
    return { addedCashCents: 0, bankDepositCents: this.depositCents, stale: this.isStale(), description: parts.join(', ') };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  // ------------------------------------------------------------------ cash (ledger)

  /** Read-only for balances and spend: stages the draft so a later confirm can reference it. */
  stageCashDraft(draft: unknown): CashPreviewResult {
    return this.ledger.stageDraft(draft);
  }

  cancelCashDraft(draftId: string): boolean {
    return this.ledger.cancelDraft(draftId);
  }

  confirmCash(request: unknown): CashConfirmResult {
    const r = this.ledger.confirm(request);
    if (r.ok) this.personalData = true;
    if (r.ok && !r.replayed) this.changed();
    return r;
  }

  undoCash(request: unknown): CashUndoResult {
    const r = this.ledger.undo(request);
    if (r.ok) this.personalData = true;
    if (r.ok && !r.replayed) this.changed();
    return r;
  }

  // ------------------------------------------------------------------ wishlist (never touches money)

  saveToWishlist(outcome: CheckoutOutcome, nowIso: string): WishlistSaveResult {
    const r = this.wishlist.save(outcome, { nowIso });
    if (r.status === 'SAVED') this.notify();
    return r;
  }

  /** Restores items saved in an earlier launch (all-or-nothing; only into an empty wishlist). */
  restoreWishlist(records: readonly WishlistRecord[]): boolean {
    const ok = this.wishlist.restore(records);
    if (ok && records.length > 0) this.notify();
    return ok;
  }

  /** Read-only re-evaluation against the CURRENT shared snapshot and clock. */
  recheckWishlist(itemId: string, aiOutcome?: CheckoutOutcome): WishlistRecheckResult {
    const r = this.wishlist.recheck(itemId, this.snapshot(), { nowIso: this.nowIso(), ...(aiOutcome ? { aiOutcome } : {}) });
    if (r.status === 'RECHECKED') this.notify();
    return r;
  }

  /** Removes a saved item without touching balances or snapshots; returns its record for Undo. */
  removeWishlistItem(itemId: string): WishlistRecord | null {
    const removed = this.wishlist.remove(itemId);
    if (removed) this.notify();
    return removed;
  }

  /** Restores one previously removed saved item (Undo). */
  restoreWishlistItem(record: WishlistRecord): boolean {
    const ok = this.wishlist.restoreItem(record);
    if (ok) this.notify();
    return ok;
  }

  // ------------------------------------------------------------------ session holds (never touch the ledger)

  /** Pending holds of logged spending sessions. */
  listSessionHolds(): readonly SessionHold[] {
    return this.sessionHolds;
  }

  /**
   * Records ONE pending hold. Validated (positive integer minor units, the home currency, a well-formed id) and
   * idempotent by id: the same hold again is a replay (nothing changes, nothing is counted twice), the same id with
   * another amount is refused. The cash ledger is not touched; the hold shows in `snapshot().activeHolds`.
   */
  addSessionHold(input: unknown): SessionHoldResult {
    const hold = parseSessionHold(input);
    if (hold === null) return { ok: false, code: 'INVALID_HOLD', message: 'That hold is not valid. Nothing changed.' };
    if (hold.currency !== this.homeCurrency()) {
      return { ok: false, code: 'CURRENCY_MISMATCH', message: 'That hold is in another currency than this profile. Nothing changed.' };
    }
    if (!this.sessionHoldCounts(hold)) {
      return { ok: false, code: 'INVALID_HOLD', message: 'That hold cannot be counted (its id is taken or it is not a valid pending hold). Nothing changed.' };
    }
    const existing = this.sessionHolds.find((h) => h.id === hold.id);
    if (existing) {
      if (existing.amountCents !== hold.amountCents) {
        return { ok: false, code: 'HOLD_CONFLICT', message: 'A different hold already uses that id. Nothing changed.' };
      }
      return { ok: true, hold: existing, replayed: true };
    }
    if (this.sessionHolds.length >= MAX_SESSION_HOLDS) {
      return { ok: false, code: 'TOO_MANY_HOLDS', message: 'Too many pending holds. Remove one first. Nothing changed.' };
    }
    const stored: SessionHold = Object.freeze({ ...hold });
    this.sessionHolds = Object.freeze([...this.sessionHolds, stored]);
    this.personalData = true;
    this.changed();
    return { ok: true, hold: stored, replayed: false };
  }

  /**
   * True when the hold would be shown to the engine exactly as it is listed: it passes the same PendingHold checks the
   * snapshot applies (so `snapshot()` can never throw because of it) and its id is not already a hold of the setup
   * (the snapshot would skip a clash while the phone still listed it).
   */
  private sessionHoldCounts(h: SessionHold): boolean {
    try {
      assertNonEmptyString(h.id, 'hold.id');
      assertPositiveEurCents(h.amountCents, 'hold.amountCents');
      assertIsoTimestamp(h.createdAtIso, 'hold.createdAtIso');
      if (h.categoryId !== undefined) assertNonEmptyString(h.categoryId, 'hold.categoryId');
    } catch (err) {
      if (err instanceof ContractValidationError) return false;
      throw err;
    }
    return !this.ledger.projectSnapshot(this.withDeposit(this.setup)).activeHolds.some((x) => x.id === h.id);
  }

  /** Removes a hold by id (safe-to-spend goes back up). Returns the removed hold, or null when there was none. */
  removeSessionHold(id: string): SessionHold | null {
    const removed = this.sessionHolds.find((h) => h.id === id) ?? null;
    if (removed === null) return null;
    this.sessionHolds = Object.freeze(this.sessionHolds.filter((h) => h.id !== id));
    this.personalData = true;
    this.changed();
    return removed;
  }

  /** Restores holds remembered from an earlier launch: all-or-nothing, only into an empty list, home currency only. */
  restoreSessionHolds(holds: readonly unknown[]): boolean {
    if (this.sessionHolds.length > 0 || holds.length > MAX_SESSION_HOLDS) return false;
    const parsed: SessionHold[] = [];
    for (const raw of holds) {
      const h = parseSessionHold(raw);
      if (h === null || h.currency !== this.homeCurrency() || !this.sessionHoldCounts(h) || parsed.some((p) => p.id === h.id)) return false;
      parsed.push(Object.freeze({ ...h }));
    }
    if (parsed.length === 0) return true;
    this.sessionHolds = Object.freeze(parsed);
    this.personalData = true;
    this.changed();
    return true;
  }

  // ------------------------------------------------------------------ setup edits

  /**
   * Replaces the setup snapshot after validation. Refuses edits that would break the shared
   * invariants: accounts keep their ids/types/order and CASH_EUR balances never change here
   * (cash on hand moves only through the ledger), and the snapshot identity/as-of stay fixed.
   * `absorbDeposit` is used by the profile form: the typed bank balance already includes the
   * labelled deposit, so the deposit layer is folded in instead of being added twice.
   */
  replaceSetup(next: unknown, options: { readonly absorbDeposit?: boolean } = {}): SetupResult {
    let snap: BudgetSnapshot;
    try {
      snap = validateBudgetSnapshot(next);
    } catch (err) {
      if (err instanceof ContractValidationError) {
        return { ok: false, code: 'INVALID_SETUP', message: `This change is not valid (${err.message}). Nothing changed.` };
      }
      throw err;
    }
    const cur = this.setup;
    if (snap.snapshotId !== cur.snapshotId || snap.asOfIso !== cur.asOfIso || snap.dataMode !== cur.dataMode) {
      return { ok: false, code: 'INVALID_SETUP', message: 'The synthetic profile identity cannot change. Nothing changed.' };
    }
    if (snapshotCurrency(snap) !== snapshotCurrency(cur)) {
      return { ok: false, code: 'CURRENCY_MISMATCH', message: 'The home currency cannot change here. Nothing changed.' };
    }
    const sameAccounts =
      snap.accounts.length === cur.accounts.length &&
      snap.accounts.every((a, i) => {
        const c = cur.accounts[i]!;
        return a.id === c.id && a.type === c.type && (a.type !== 'CASH_EUR' || a.balanceCents === c.balanceCents);
      });
    if (!sameAccounts) {
      return {
        ok: false,
        code: 'INVALID_SETUP',
        message: 'Accounts cannot be added or removed here, and cash on hand changes only through cash entries. Nothing changed.',
      };
    }
    this.setup = deepFreeze(structuredClone(snap));
    this.personalData = true;
    if (options.absorbDeposit) this.depositCents = 0;
    this.changed();
    return { ok: true };
  }

  // ------------------------------------------------------------------ live bank balance

  /**
   * Applies (or, with null, removes) a live bank balance. Validated: own money is a non-negative
   * safe integer of cents and the fetch time is a real timestamp not in the future. Any labelled
   * synthetic deposit is dropped so a real balance is never inflated.
   */
  setLiveBank(live: LiveBank | null): SetupResult {
    if (live !== null) {
      const fetched = Date.parse(live.fetchedAtIso);
      if (!Number.isSafeInteger(live.ownCents) || live.ownCents < 0 || Number.isNaN(fetched) || typeof live.sample !== 'boolean') {
        return { ok: false, code: 'INVALID_LIVE_BALANCE', message: 'That balance could not be used. Nothing changed.' };
      }
      if (this.depositAccountId() === undefined) {
        return { ok: false, code: 'NO_BANK_ACCOUNT', message: 'This profile has no bank account to show the balance in. Nothing changed.' };
      }
      if (live.currency !== undefined && live.currency !== this.homeCurrency()) {
        return { ok: false, code: 'CURRENCY_MISMATCH', message: 'That balance is in another currency than this profile. Nothing changed.' };
      }
      this.live = Object.freeze({
        ownCents: live.ownCents,
        fetchedAtIso: clean(new Date(fetched).toISOString()),
        sample: live.sample,
        currency: this.homeCurrency(),
        convertedFrom: live.convertedFrom ?? null,
        fxPublishedAtIso: live.fxPublishedAtIso ?? null,
        fxAsOfDate: live.fxAsOfDate ?? null,
        fxMissing: live.fxMissing === true,
      });
    } else {
      this.live = null;
      this.liveSpend = null;
    }
    this.depositCents = 0;
    this.liveAgeMs = 0;
    this.ageLive();
    this.changed();
    return { ok: true };
  }

  /**
   * Applies (or, with null, removes) this month's card spending per category from a connected
   * money source. While applied, each category limit's month-to-date spend is this total (not the
   * sample number), so "can I afford this" respects the limits against real spending; cash logged
   * in the app is still added on top by the ledger. Totals only: no merchant or transaction ever
   * enters this state. Needs a live balance.
   */
  setLiveSpending(byCategory: Readonly<Record<string, number>> | null): SetupResult {
    if (byCategory !== null) {
      if (this.live === null) return { ok: false, code: 'NO_LIVE_SOURCE', message: 'Card spending needs a connected money source. Nothing changed.' };
      const clean: Record<string, number> = {};
      for (const [id, cents] of Object.entries(byCategory)) {
        if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(id) || !Number.isSafeInteger(cents) || cents < 0) {
          return { ok: false, code: 'INVALID_LIVE_SPENDING', message: 'That spending could not be used. Nothing changed.' };
        }
        clean[id] = cents;
      }
      this.liveSpend = Object.freeze(clean);
    } else {
      this.liveSpend = null;
    }
    this.changed();
    return { ok: true };
  }

  /**
   * Re-checks the age of the live balance against the snapshot's freshness limit. The clock only
   * moves when the balance crosses the limit (never every second), so a shown answer stays current
   * until the data really is out of date. Returns true when something changed.
   */
  checkLiveFreshness(): boolean {
    if (!this.ageLive()) return false;
    this.changed();
    return true;
  }

  private ageLive(): boolean {
    if (!this.live || this.liveAgeMs > 0) return false;
    const limitMs = this.setup.freshnessMaxAgeSeconds * 1000;
    const age = this.realNow() - Date.parse(this.live.fetchedAtIso);
    // A converted figure is also only as good as its ECB rate (96 h from publication); missing rates are never fresh.
    const fxStale =
      this.live.fxMissing === true || (this.live.fxPublishedAtIso != null && isFxStale(this.live.fxPublishedAtIso, this.realNow()));
    if (age <= limitMs && !fxStale) return false;
    this.liveAgeMs = fxStale ? Math.max(age, limitMs + 1000) : age;
    return true;
  }

  // ------------------------------------------------------------------ labelled synthetic changes

  /** ADD_BANK_DEPOSIT: +200 to the synthetic bank (labelled layer). GO_STALE: clock +3 days. RESET: undo both. */
  applySyntheticChange(change: SharedSyntheticChange): void {
    if (change === 'ADD_BANK_DEPOSIT') {
      // A live balance is never topped up with a made-up deposit.
      if (this.depositAccountId() === undefined || this.live !== null) return;
      this.depositCents += SHARED_BANK_DEPOSIT_CENTS;
    } else if (change === 'GO_STALE') {
      this.stale = true;
      this.clockMs = this.baseClockMs + SHARED_STALE_CLOCK_ADVANCE_MS;
    } else {
      this.depositCents = 0;
      this.stale = false;
      this.clockMs = this.baseClockMs;
    }
    this.changed();
  }

  // ------------------------------------------------------------------ internals

  private withDeposit(snap: BudgetSnapshot): BudgetSnapshot {
    const id = snap.accounts.find((a) => a.type === 'BANK_EUR')?.id;
    const live = this.live;
    if (live) {
      const spend = this.liveSpend;
      return {
        ...snap,
        accounts: snap.accounts.map((a) => (a.id === id ? { ...a, balanceCents: live.ownCents } : a)),
        ...(spend ? { categoryCaps: snap.categoryCaps.map((c) => ({ ...c, spentCents: spend[c.categoryId] ?? 0 })) } : {}),
      };
    }
    if (this.depositCents === 0) return snap;
    return {
      ...snap,
      accounts: snap.accounts.map((a) => (a.id === id ? { ...a, balanceCents: a.balanceCents + this.depositCents } : a)),
    };
  }

  /** The engine sees each session hold as an ordinary ACTIVE pending hold (an id clash with a setup hold is skipped). */
  private withSessionHolds(snap: BudgetSnapshot): BudgetSnapshot {
    if (this.sessionHolds.length === 0) return snap;
    const taken = new Set(snap.activeHolds.map((h) => h.id));
    const extra: PendingHold[] = this.sessionHolds
      .filter((h) => !taken.has(h.id))
      .map((h) => ({ id: h.id, amountCents: h.amountCents, createdAtIso: h.createdAtIso, ...(h.categoryId !== undefined ? { categoryId: h.categoryId } : {}), status: 'ACTIVE' as const }));
    return extra.length === 0 ? snap : { ...snap, activeHolds: [...snap.activeHolds, ...extra] };
  }

  private changed(): void {
    this.revision += 1;
    this.notify();
  }

  private notify(): void {
    for (const l of [...this.listeners]) l();
  }
}
