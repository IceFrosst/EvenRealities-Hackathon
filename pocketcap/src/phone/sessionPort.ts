/**
 * PRODUCTION PhonePort: the phone setup/review UI over the shared authoritative session state
 * (accepted M4 CashLedger + session WishlistStore + editable synthetic setup).
 *
 * Every read and write goes to `SyntheticSessionState`, the same object the glasses checkout
 * reads, so cash on hand, the monthly summary, checkout verdicts and saved items agree.
 *  - Cash preview stages the draft in the ledger (no balance or spend effect).
 *  - Confirm / undo are the ledger's idempotent operations (same key + same request = replay;
 *    same key + different request = IDEMPOTENCY_CONFLICT). Bank balances are never touched.
 *  - Wishlist recheck is read-only (WishlistStore.recheck): it never buys, logs or removes.
 *  - Setup edits are validated against the frozen snapshot contract before they apply.
 * No network, no account access, no personal data. Domain refusals are `{ ok: false }`.
 */
import { snapshotCurrency, type BudgetSnapshot, type CashConfirmRequest, type CashDraft, type CashUndoRequest } from '../contracts/index.ts';
import { rememberCategoryCorrection } from '../checkout/index.ts';
import type { SyntheticSessionState } from '../shell/sessionState.ts';
import { eur, utcMonthKey } from './format.ts';
import type {
  BillDecision,
  CashPreviewView,
  CashWriteView,
  CategoryCapEdit,
  CorrectionEdit,
  NewBillEdit,
  PhoneData,
  PhonePort,
  PortFailure,
  PortResult,
  ProfileEdit,
  WishlistRecheckView,
} from './port.ts';

const fail = (code: string, message: string): PortFailure => ({ ok: false, code, message });
const ok = <T extends object>(v: T): { readonly ok: true } & T => ({ ok: true as const, ...v });

/** New user category ids are lowercase slugs (see derive.slugCategoryId). */
const CATEGORY_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

/** This month's posted, non-transfer bank debits of one category (what a cap would track). */
function postedMonthSpend(snapshot: BudgetSnapshot, categoryId: string): number {
  const month = utcMonthKey(snapshot.asOfIso);
  let total = 0;
  for (const d of snapshot.postedDebits) {
    if (!d.isOwnTransfer && d.categoryId === categoryId && utcMonthKey(d.postedAtIso) === month) total += d.amountCents;
  }
  return total;
}

export class SessionPhonePort implements PhonePort {
  /** Bills dismissed this session, so a repeated DISMISS is a harmless replay. */
  private readonly dismissedBills = new Set<string>();

  constructor(private readonly state: SyntheticSessionState) {}

  async readData(): Promise<PortResult<{ readonly data: PhoneData }>> {
    const liveSpending = this.state.liveSpending();
    const live = this.state.liveBank();
    const data: PhoneData = {
      snapshot: this.state.snapshot(),
      ...(live?.convertedFrom && live.fxAsOfDate ? { converted: { from: live.convertedFrom, asOfDate: live.fxAsOfDate } } : {}),
      cashEntries: this.state.cashEntries(),
      wishlist: this.state.listWishlist(),
      ...(this.state.listSessionHolds().length > 0 ? { sessionHolds: this.state.listSessionHolds().map((h) => ({ id: h.id, label: h.label, amountCents: h.amountCents })) } : {}),
      ...(liveSpending ? { liveSpending } : {}),
    };
    return ok({ data });
  }

  // ------------------------------------------------------------------ cash

  async previewCashSpend(draft: CashDraft): Promise<PortResult<CashPreviewView>> {
    const r = this.state.stageCashDraft(draft);
    if (!r.ok) return fail(r.code, r.message);
    return ok({
      draft: r.draft,
      payloadHash: r.payloadHash,
      balanceBeforeCents: r.balanceBeforeCents,
      balanceAfterCents: r.balanceAfterCents,
    });
  }

  async cancelCashDraft(draftId: string): Promise<void> {
    this.state.cancelCashDraft(draftId);
  }

  async confirmCashSpend(request: CashConfirmRequest): Promise<PortResult<CashWriteView>> {
    const r = this.state.confirmCash(request);
    if (!r.ok) return fail(r.code, r.message);
    return ok({ replayed: r.replayed, entry: r.entry, cashBalanceCents: r.cashBalanceCents });
  }

  async undoCashSpend(request: CashUndoRequest): Promise<PortResult<CashWriteView>> {
    const r = this.state.undoCash(request);
    if (!r.ok) return fail(r.code, r.message);
    return ok({ replayed: r.replayed, entry: r.entry, cashBalanceCents: r.cashBalanceCents });
  }

  // ------------------------------------------------------------------ setup

  async saveProfile(edit: ProfileEdit): Promise<PortResult<object>> {
    const s = this.state.getSetup();
    const bank = s.accounts.find((a) => a.id === edit.bankAccountId);
    if (!bank || bank.type !== 'BANK_EUR') return fail('NOT_FOUND', 'That bank account no longer exists. Nothing changed.');
    if (!Number.isSafeInteger(edit.bankBalanceCents) || edit.bankBalanceCents < 0) {
      return fail('INVALID_SETUP', 'Bank balance must be zero or more. Nothing changed.');
    }
    const payday = Date.parse(edit.nextPaydayIso);
    if (Number.isNaN(payday) || payday <= Date.parse(s.asOfIso)) {
      return fail('INVALID_SETUP', 'Next payday must be after today. Nothing changed.');
    }
    const goal = edit.goal;
    if (goal) {
      if (!s.protectedGoals.some((g) => g.id === goal.goalId)) return fail('NOT_FOUND', 'That goal no longer exists. Nothing changed.');
      if (
        !Number.isSafeInteger(goal.targetCents) ||
        !Number.isSafeInteger(goal.allocatedCents) ||
        goal.targetCents <= 0 ||
        goal.allocatedCents < 0 ||
        goal.allocatedCents > goal.targetCents
      ) {
        return fail('INVALID_SETUP', 'Goal amounts are not valid. Nothing changed.');
      }
    }
    const created = edit.newGoal;
    if (created) {
      if (goal) return fail('INVALID_SETUP', 'Edit the goal or add a new one, not both. Nothing changed.');
      if (s.protectedGoals.some((g) => g.protected)) return fail('INVALID_SETUP', 'There is already a goal. Nothing changed.');
      const name = typeof created.name === 'string' ? created.name.trim() : '';
      if (name.length === 0 || name.length > 40) return fail('INVALID_SETUP', 'Goal name: use 1 to 40 characters. Nothing changed.');
      if (
        !Number.isSafeInteger(created.targetCents) ||
        !Number.isSafeInteger(created.allocatedCents) ||
        created.targetCents <= 0 ||
        created.allocatedCents < 0 ||
        created.allocatedCents > created.targetCents
      ) {
        return fail('INVALID_SETUP', 'Goal amounts are not valid. Nothing changed.');
      }
    }
    // A live balance from a connected source is read-only here: the sample bank balance under it
    // is kept as it was, so disconnecting brings back exactly the sample numbers.
    const live = this.state.liveBank() !== null;
    const next = {
      ...structuredClone(s),
      nextPaydayIso: edit.nextPaydayIso,
      accounts: s.accounts.map((a) => (a.id === edit.bankAccountId && !live ? { ...a, balanceCents: edit.bankBalanceCents } : { ...a })),
      protectedGoals: s.protectedGoals.map((g) =>
        goal && g.id === goal.goalId ? { ...g, name: goal.name, targetCents: goal.targetCents, allocatedCents: goal.allocatedCents } : { ...g },
      ).concat(
        created
          ? [
              {
                id: 'goal-user',
                name: created.name.trim(),
                targetCents: created.targetCents,
                allocatedCents: created.allocatedCents,
                dueAtIso: edit.nextPaydayIso,
                protected: true,
              },
            ]
          : [],
      ),
    };
    // The typed bank balance is what the form showed, i.e. it already includes any labelled
    // synthetic deposit: fold the deposit in so it is never counted twice.
    return this.state.replaceSetup(next, { absorbDeposit: edit.bankAccountId === this.state.depositAccountId() });
  }

  async setCategoryCap(edit: CategoryCapEdit): Promise<PortResult<object>> {
    const s = this.state.getSetup();
    const label = typeof edit.label === 'string' ? edit.label.trim() : '';
    if (label.length === 0 || label.length > 30) return fail('INVALID_SETUP', 'Category name: use 1 to 30 characters.');
    if (!Number.isSafeInteger(edit.monthlyLimitCents) || edit.monthlyLimitCents <= 0) {
      return fail('INVALID_SETUP', `Monthly limit must be more than ${eur(0, snapshotCurrency(s))}.`);
    }
    const exists = s.categoryCaps.some((c) => c.categoryId === edit.categoryId);
    if (!exists && !CATEGORY_ID_PATTERN.test(edit.categoryId)) return fail('INVALID_SETUP', 'Category name is not usable.');
    if (!exists && edit.categoryId === 'transfer') {
      return fail('INVALID_SETUP', 'Own transfers are never spending, so they cannot get a limit.');
    }
    const next = {
      ...structuredClone(s),
      categoryCaps: exists
        ? s.categoryCaps.map((c) =>
            c.categoryId === edit.categoryId ? { ...c, label, monthlyLimitCents: edit.monthlyLimitCents } : { ...c },
          )
        : [
            ...s.categoryCaps.map((c) => ({ ...c })),
            // A new limit starts from what this category already spent this month at the bank
            // (cash is added by the ledger projection), so the summary stays truthful.
            { categoryId: edit.categoryId, label, monthlyLimitCents: edit.monthlyLimitCents, spentCents: postedMonthSpend(s, edit.categoryId) },
          ],
    };
    return this.state.replaceSetup(next);
  }

  async removeCategoryCap(categoryId: string): Promise<PortResult<object>> {
    const s = this.state.getSetup();
    const cap = s.categoryCaps.find((c) => c.categoryId === categoryId);
    if (!cap) return fail('NOT_FOUND', 'That limit no longer exists.');
    // Starter fixture limits carry month-to-date spending that is not itemized as debits.
    // Removing such a limit would silently drop that spending from the monthly summary.
    const untracked = cap.spentCents - postedMonthSpend(s, categoryId);
    // With real card spending the sample month numbers are not in use, so nothing is dropped.
    if (untracked > 0 && this.state.liveSpending() === null) {
      return fail(
        'CAP_HAS_UNITEMIZED_SPEND',
        `Removing this limit would drop ${eur(untracked, snapshotCurrency(s))} of this month's spending from the summary. Change the limit instead. Nothing changed.`,
      );
    }
    return this.state.replaceSetup({
      ...structuredClone(s),
      categoryCaps: s.categoryCaps.filter((c) => c.categoryId !== categoryId).map((c) => ({ ...c })),
    });
  }

  async setCategoryCorrection(edit: CorrectionEdit): Promise<PortResult<object>> {
    const s = this.state.getSetup();
    let next: BudgetSnapshot;
    try {
      // Same normalization as the checkout parser, and the same known-category check.
      next = rememberCategoryCorrection(s, edit.phrase, edit.categoryId, this.state.nowIso());
    } catch {
      return fail('INVALID_SETUP', 'That phrase or category cannot be remembered. Use words only and pick a listed category.');
    }
    return this.state.replaceSetup(next);
  }

  async removeCategoryCorrection(phraseNormalized: string): Promise<PortResult<object>> {
    const s = this.state.getSetup();
    if (!s.userCategoryCorrections.some((c) => c.phraseNormalized === phraseNormalized)) {
      return fail('NOT_FOUND', 'That correction no longer exists.');
    }
    return this.state.replaceSetup({
      ...structuredClone(s),
      userCategoryCorrections: s.userCategoryCorrections.filter((c) => c.phraseNormalized !== phraseNormalized).map((c) => ({ ...c })),
    });
  }

  async decideBill(d: BillDecision): Promise<PortResult<object>> {
    const s = this.state.getSetup();
    const bill = s.recurringBills.find((b) => b.id === d.billId);
    if (!bill) {
      // A repeated "Not a bill" for a suggestion already dismissed is a replay, not an error.
      if (d.decision === 'DISMISS' && this.dismissedBills.has(d.billId)) return ok({});
      return fail('NOT_FOUND', 'That bill no longer exists.');
    }
    if (bill.status !== 'SUGGESTED') {
      if (d.decision === 'CONFIRM') return ok({}); // already confirmed: replay-safe no-op
      if (!bill.id.startsWith('bill-user-')) {
        return fail('BILL_ALREADY_CONFIRMED', 'This bill is already confirmed and stays reserved. Nothing changed.');
      }
    }
    if (d.decision === 'CONFIRM') {
      return this.state.replaceSetup({
        ...structuredClone(s),
        recurringBills: s.recurringBills.map((b) => (b.id === d.billId ? { ...b, status: 'CONFIRMED' } : { ...b })),
      });
    }
    const r = this.state.replaceSetup({
      ...structuredClone(s),
      recurringBills: s.recurringBills.filter((b) => b.id !== d.billId).map((b) => ({ ...b })),
    });
    if (r.ok) this.dismissedBills.add(d.billId);
    return r;
  }

  async addRecurringBill(edit: NewBillEdit): Promise<PortResult<{ readonly billId: string }>> {
    const s = this.state.getSetup();
    const label = typeof edit.label === 'string' ? edit.label.trim() : '';
    if (label.length < 2 || label.length > 60) return fail('INVALID_SETUP', 'Bill name: use 2 to 60 characters.');
    if (!Number.isSafeInteger(edit.amountCents) || edit.amountCents <= 0) {
      return fail('INVALID_SETUP', `Bill amount must be more than ${eur(0, snapshotCurrency(s))}.`);
    }
    if (Number.isNaN(Date.parse(edit.dueAtIso))) return fail('INVALID_SETUP', 'Due date is not valid.');
    if (!CATEGORY_ID_PATTERN.test(edit.categoryId)) return fail('INVALID_SETUP', 'Pick a valid category for this bill.');
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20) || 'bill';
    let id = `bill-user-${slug}`;
    let n = 2;
    while (s.recurringBills.some((b) => b.id === id)) {
      id = `bill-user-${slug}-${n}`;
      n += 1;
    }
    const res = this.state.replaceSetup({
      ...structuredClone(s),
      recurringBills: [
        ...s.recurringBills.map((b) => ({ ...b })),
        { id, label, amountCents: edit.amountCents, dueAtIso: edit.dueAtIso, status: 'CONFIRMED', categoryId: edit.categoryId },
      ],
    });
    return res.ok ? ok({ billId: id }) : res;
  }

  // ------------------------------------------------------------------ wishlist

  async recheckWishlistItem(itemId: string): Promise<PortResult<WishlistRecheckView>> {
    const r = this.state.recheckWishlist(itemId);
    if (r.status === 'NOT_FOUND') return fail('NOT_FOUND', 'That saved item no longer exists.');
    return ok({ status: r.status, item: r.item, decision: r.outcome.decision, summaryText: r.outcome.templateText });
  }

  async removeWishlistItem(itemId: string): Promise<PortResult<{ readonly undoToken?: unknown }>> {
    const removed = this.state.removeWishlistItem(itemId);
    if (!removed) return fail('NOT_FOUND', 'That saved item no longer exists.');
    return ok({ undoToken: removed });
  }

  async removeSessionHold(holdId: string): Promise<PortResult<object>> {
    if (!this.state.removeSessionHold(holdId)) return fail('NOT_FOUND', 'That pending item no longer exists.');
    return ok({});
  }

  async restoreWishlistItem(undoToken: unknown): Promise<PortResult<object>> {
    if (!undoToken || typeof undoToken !== 'object') return fail('INVALID_REQUEST', 'Nothing to restore.');
    const restored = this.state.restoreWishlistItem(undoToken as Parameters<SyntheticSessionState['restoreWishlistItem']>[0]);
    if (!restored) return fail('INVALID_REQUEST', 'Could not restore that saved item.');
    return ok({});
  }
}
