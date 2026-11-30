/**
 * Typed port between the phone setup/review UI and whatever owns the data.
 *
 * The UI never owns money state: every read and every write goes through this port.
 * At integration the port is an adapter over the accepted cash ledger (preview/stage,
 * confirm, undo, projectSnapshot, listEntries) and the session WishlistStore. Until then
 * the UI is exercised with the fixture double in `./fixtures/fixturePort.ts`.
 *
 * Rules every implementation must honour:
 *  - `readData()` is read-only. `snapshot` MUST already include confirmed cash (cash account
 *    balance reduced and category caps' `spentCents` increased for this month), as
 *    `CashLedger.projectSnapshot()` does. The monthly summary relies on that.
 *  - `previewCashSpend` writes nothing to balances or spend (it may stage the draft so a
 *    later confirm can reference it by draftId + payloadHash).
 *  - `confirmCashSpend` / `undoCashSpend` are idempotent per `idempotencyKey`: the same key
 *    with the same request returns the prior result (`replayed: true`); the same key with a
 *    different request is refused. The UI derives keys deterministically from the draft or
 *    entry id, so a retry after an unclear failure can never log twice.
 *  - Wishlist recheck is read-only: it never buys, logs, or removes the item.
 *  - Domain refusals are returned as `{ ok: false, code, message }`. A thrown error or a
 *    rejected promise is treated by the UI as an unknown outcome (retry is offered).
 *  - No network, no account access, no personal data.
 */
import type {
  BudgetSnapshot,
  CashConfirmRequest,
  CashDraft,
  CashEntry,
  CashUndoRequest,
  VerdictDecision,
  WishlistItem,
} from '../contracts/index.ts';

export interface PortFailure {
  readonly ok: false;
  /** Machine code, e.g. INSUFFICIENT_CASH, IDEMPOTENCY_CONFLICT, PORT_ERROR. */
  readonly code: string;
  readonly message: string;
}

export type PortResult<T extends object> = ({ readonly ok: true } & T) | PortFailure;

/** A pending hold left by a finished glasses spending session ("Trip · €45 · pending"). */
export interface SessionHoldView {
  readonly id: string;
  readonly label: string;
  readonly amountCents: number;
}

/** Everything the phone UI renders. Read-only; produced fresh by every `readData()`. */
export interface PhoneData {
  /** Cash-projected synthetic snapshot (see the module rules above). */
  readonly snapshot: BudgetSnapshot;
  /** Cash entries of this session, oldest first, POSTED and UNDONE. */
  readonly cashEntries: readonly CashEntry[];
  /** Saved-for-later items, in save order. */
  readonly wishlist: readonly WishlistItem[];
  /** Pending holds of logged glasses spending sessions, oldest first; absent when there are none. */
  readonly sessionHolds?: readonly SessionHoldView[];
  /** This month's real card spending per category (cents) while a money source provides it; otherwise absent. */
  readonly liveSpending?: Readonly<Record<string, number>>;
  /** Present when the shown balance was converted from another currency (ECB rate date). */
  readonly converted?: { readonly from: string; readonly asOfDate: string };
}

/** Mirrors the cash core's preview result (minus `ok`). */
export interface CashPreviewView {
  readonly draft: CashDraft;
  readonly payloadHash: string;
  readonly balanceBeforeCents: number;
  readonly balanceAfterCents: number;
}

/** Mirrors the cash core's confirm/undo success (minus `ok`). */
export interface CashWriteView {
  readonly replayed: boolean;
  readonly entry: CashEntry;
  readonly cashBalanceCents: number;
}

export interface ProfileEdit {
  /** BANK_EUR account being edited (the first bank account of the snapshot). */
  readonly bankAccountId: string;
  readonly bankBalanceCents: number;
  readonly nextPaydayIso: string;
  /** Protected goal being edited (the first protected goal), when there is one. */
  readonly goal?: {
    readonly goalId: string;
    readonly name: string;
    readonly targetCents: number;
    readonly allocatedCents: number;
  };
  /** Creates the first protected goal when the profile has none (mutually exclusive with `goal`). */
  readonly newGoal?: {
    readonly name: string;
    readonly targetCents: number;
    readonly allocatedCents: number;
  };
}

export interface CategoryCapEdit {
  readonly categoryId: string;
  readonly label: string;
  readonly monthlyLimitCents: number;
}

export interface CorrectionEdit {
  /** Raw phrase as typed; the port normalizes it the same way the checkout parser does. */
  readonly phrase: string;
  readonly categoryId: string;
}

export interface BillDecision {
  readonly billId: string;
  /** CONFIRM reserves a SUGGESTED bill before payday; DISMISS drops the suggestion. */
  readonly decision: 'CONFIRM' | 'DISMISS';
}

export interface NewBillEdit {
  readonly label: string;
  readonly amountCents: number;
  readonly dueAtIso: string;
  readonly categoryId: string;
}

export interface WishlistRecheckView {
  readonly status: 'RECHECKED' | 'UNCHANGED';
  readonly item: WishlistItem;
  readonly decision: VerdictDecision;
  /** Deterministic verified-facts text (never model prose). */
  readonly summaryText: string;
}

export interface PhonePort {
  readData(): Promise<PortResult<{ readonly data: PhoneData }>>;

  previewCashSpend(draft: CashDraft): Promise<PortResult<CashPreviewView>>;
  /** Drops a previewed draft. No ledger effect; safe to call for an unknown draft. */
  cancelCashDraft(draftId: string): Promise<void>;
  confirmCashSpend(request: CashConfirmRequest): Promise<PortResult<CashWriteView>>;
  undoCashSpend(request: CashUndoRequest): Promise<PortResult<CashWriteView>>;

  saveProfile(edit: ProfileEdit): Promise<PortResult<object>>;
  setCategoryCap(edit: CategoryCapEdit): Promise<PortResult<object>>;
  removeCategoryCap(categoryId: string): Promise<PortResult<object>>;
  setCategoryCorrection(edit: CorrectionEdit): Promise<PortResult<object>>;
  removeCategoryCorrection(phraseNormalized: string): Promise<PortResult<object>>;
  decideBill(decision: BillDecision): Promise<PortResult<object>>;
  addRecurringBill?(edit: NewBillEdit): Promise<PortResult<{ readonly billId: string }>>;

  recheckWishlistItem(itemId: string): Promise<PortResult<WishlistRecheckView>>;
  removeWishlistItem?(itemId: string): Promise<PortResult<{ readonly undoToken?: unknown }>>;
  restoreWishlistItem?(undoToken: unknown): Promise<PortResult<object>>;
  /** Removes a pending session hold (safe to spend goes back up). */
  removeSessionHold?(holdId: string): Promise<PortResult<object>>;
}
