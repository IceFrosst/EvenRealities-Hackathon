/**
 * TEST/DEMO DOUBLE of PhonePort. NOT the PocketCap cash ledger.
 *
 * Emulates the port contract over an in-memory copy of the labelled synthetic fixture so the
 * phone UI can be exercised (unit tests, isolated demo harness) before integration. It must
 * never be imported by main.ts or the shell: integration replaces it with an adapter over the
 * accepted cash ledger and the session WishlistStore. Its cash bookkeeping exists only to
 * produce plausible port responses; nothing here is authoritative money state.
 *
 * Extras for tests: a call log, a per-call delay, and one-shot failure injection
 * (`failNext('confirmCashSpend', 'throw')` or with a domain failure code).
 */
import {
  validateBudgetSnapshot,
  validatePurchaseIntent,
  validateWishlistItem,
  type BudgetSnapshot,
  type CashConfirmRequest,
  type CashDraft,
  type CashEntry,
  type CashUndoRequest,
  type WishlistItem,
} from '../../contracts/index.ts';
import { evaluatePurchase, SYNTHETIC_SESSION_SNAPSHOT } from '../../engine/index.ts';
import { projectVerifiedFacts } from '../../checkout/facts.ts';
import { normalizePhrase } from '../../checkout/parse.ts';
import { renderFactsTemplate } from '../../checkout/templates.ts';
import { fingerprintOf } from '../../checkout/util.ts';
import { utcMonthKey } from '../format.ts';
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
} from '../port.ts';

export type FixtureMethod = Exclude<keyof PhonePort, 'cancelCashDraft'>;

export interface FixturePortOptions {
  readonly snapshot?: BudgetSnapshot;
  readonly wishlist?: readonly WishlistItem[];
  /** Synthetic clock; defaults to a fixed instant 10 minutes after the fixture's asOfIso. */
  readonly now?: () => string;
  /** Artificial latency per call (ms), to make pending states observable. */
  readonly delayMs?: number;
}

/** Seeded saved item: the rubric's €150 headphones NO (Laptop goal at risk). */
export const FIXTURE_WISHLIST_ITEM: WishlistItem = validateWishlistItem({
  schemaVersion: '1',
  itemId: 'wl-fixture-headphones',
  amountCents: 15000,
  currency: 'EUR',
  categoryId: 'electronics',
  locale: 'en',
  savedAtIso: '2026-11-24T18:05:00Z',
  sourceVerdict: 'NO',
  sourceReasonCode: 'GOAL_AT_RISK',
  recheckCount: 0,
});

export const FIXTURE_CLOCK_ISO = '2026-11-24T18:10:00Z';

const fail = (code: string, message: string): PortFailure => ({ ok: false, code, message });
const ok = <T extends object>(v: T): { readonly ok: true } & T => ({ ok: true as const, ...v });
const clone = <T>(v: T): T => structuredClone(v);

export class FixturePhonePort implements PhonePort {
  readonly calls: string[] = [];
  private snapshot: BudgetSnapshot;
  private wishlist: WishlistItem[];
  private readonly lastRecheck = new Map<string, string>();
  private readonly staged = new Map<string, CashDraft>();
  private readonly entries: CashEntry[] = [];
  private readonly keys = new Map<string, { readonly fp: string; readonly entryId: string }>();
  private readonly failures = new Map<FixtureMethod, 'throw' | PortFailure>();
  private readonly now: () => string;
  private readonly delayMs: number;

  constructor(options: FixturePortOptions = {}) {
    this.snapshot = validateBudgetSnapshot(clone(options.snapshot ?? SYNTHETIC_SESSION_SNAPSHOT));
    this.wishlist = (options.wishlist ?? [FIXTURE_WISHLIST_ITEM]).map((i) => validateWishlistItem(clone(i)));
    this.now = options.now ?? (() => FIXTURE_CLOCK_ISO);
    this.delayMs = options.delayMs ?? 0;
  }

  /** The next call of `method` fails once: thrown error, or the given domain failure. */
  failNext(method: FixtureMethod, how: 'throw' | { readonly code: string; readonly message?: string }): void {
    this.failures.set(method, how === 'throw' ? 'throw' : fail(how.code, how.message ?? how.code));
  }

  /** Fixture-only: entries confirmed so far (to assert "logged exactly once"). */
  postedCount(): number {
    return this.entries.filter((e) => e.status === 'POSTED').length;
  }

  private async enter(method: FixtureMethod): Promise<PortFailure | undefined> {
    this.calls.push(method);
    if (this.delayMs > 0) await new Promise((r) => setTimeout(r, this.delayMs));
    const f = this.failures.get(method);
    if (f === undefined) return undefined;
    this.failures.delete(method);
    if (f === 'throw') throw new Error(`fixture: injected ${method} failure`);
    return f;
  }

  /** Commits a mutated snapshot only if it still passes the frozen snapshot contract. */
  private commit(next: unknown): PortResult<object> {
    try {
      this.snapshot = validateBudgetSnapshot(next);
      return ok({});
    } catch (err) {
      return fail('INVALID_REQUEST', err instanceof Error ? err.message : 'invalid');
    }
  }

  private cashAccount() {
    return this.snapshot.accounts.find((a) => a.type === 'CASH_EUR');
  }

  private netCash(): number {
    return this.entries.reduce((s, e) => (e.status === 'POSTED' ? s + e.amountCents : s), 0);
  }

  private cashBalance(): number {
    return (this.cashAccount()?.balanceCents ?? 0) - this.netCash();
  }

  /** Same projection rule as the port contract: cash account minus posted cash, caps plus this month's cash. */
  private projected(): BudgetSnapshot {
    const month = utcMonthKey(this.snapshot.asOfIso);
    const byCat = new Map<string, number>();
    for (const e of this.entries) {
      if (e.status === 'POSTED' && utcMonthKey(e.confirmedAtIso) === month) {
        byCat.set(e.categoryId, (byCat.get(e.categoryId) ?? 0) + e.amountCents);
      }
    }
    const cashId = this.cashAccount()?.id;
    const net = this.netCash();
    return validateBudgetSnapshot({
      ...clone(this.snapshot),
      accounts: this.snapshot.accounts.map((a) => (a.id === cashId ? { ...a, balanceCents: a.balanceCents - net } : { ...a })),
      categoryCaps: this.snapshot.categoryCaps.map((c) => ({ ...c, spentCents: c.spentCents + (byCat.get(c.categoryId) ?? 0) })),
    });
  }

  async readData(): Promise<PortResult<{ readonly data: PhoneData }>> {
    const f = await this.enter('readData');
    if (f) return f;
    return ok({ data: { snapshot: this.projected(), cashEntries: clone(this.entries), wishlist: clone(this.wishlist) } });
  }

  async previewCashSpend(draft: CashDraft): Promise<PortResult<CashPreviewView>> {
    const f = await this.enter('previewCashSpend');
    if (f) return f;
    if (!this.cashAccount()) return fail('NO_CASH_ACCOUNT', 'no cash account');
    const before = this.cashBalance();
    if (draft.amountCents > before) return fail('INSUFFICIENT_CASH', 'not enough cash');
    this.staged.set(draft.draftId, clone(draft));
    return ok({ draft: clone(draft), payloadHash: `fixture:${fingerprintOf(draft)}`, balanceBeforeCents: before, balanceAfterCents: before - draft.amountCents });
  }

  async cancelCashDraft(draftId: string): Promise<void> {
    this.calls.push('cancelCashDraft');
    this.staged.delete(draftId);
  }

  private write(entry: CashEntry, replayed: boolean): PortResult<CashWriteView> {
    return ok({ replayed, entry: clone(entry), cashBalanceCents: this.cashBalance() });
  }

  async confirmCashSpend(req: CashConfirmRequest): Promise<PortResult<CashWriteView>> {
    const f = await this.enter('confirmCashSpend');
    if (f) return f;
    const fp = `confirm|${req.draftId}|${req.payloadHash}`;
    const prior = this.keys.get(req.idempotencyKey);
    if (prior) {
      if (prior.fp !== fp) return fail('IDEMPOTENCY_CONFLICT', 'key reused');
      return this.write(this.entries.find((e) => e.entryId === prior.entryId)!, true);
    }
    const draft = this.staged.get(req.draftId);
    if (!draft) return fail('DRAFT_NOT_FOUND', 'no staged draft');
    if (`fixture:${fingerprintOf(draft)}` !== req.payloadHash) return fail('PAYLOAD_HASH_MISMATCH', 'hash');
    if (draft.amountCents > this.cashBalance()) return fail('INSUFFICIENT_CASH', 'not enough cash');
    const entry: CashEntry = {
      schemaVersion: '1',
      entryId: `fixture-entry-${String(this.entries.length + 1).padStart(4, '0')}`,
      draftId: draft.draftId,
      amountCents: draft.amountCents,
      currency: 'EUR',
      categoryId: draft.categoryId,
      confirmedAtIso: this.now(),
      status: 'POSTED',
      idempotencyKey: req.idempotencyKey,
      payloadHash: req.payloadHash,
    };
    this.entries.push(entry);
    this.staged.delete(req.draftId);
    this.keys.set(req.idempotencyKey, { fp, entryId: entry.entryId });
    return this.write(entry, false);
  }

  async undoCashSpend(req: CashUndoRequest): Promise<PortResult<CashWriteView>> {
    const f = await this.enter('undoCashSpend');
    if (f) return f;
    const fp = `undo|${req.entryId}`;
    const prior = this.keys.get(req.idempotencyKey);
    if (prior) {
      if (prior.fp !== fp) return fail('IDEMPOTENCY_CONFLICT', 'key reused');
      return this.write(this.entries.find((e) => e.entryId === prior.entryId)!, true);
    }
    const idx = this.entries.findIndex((e) => e.entryId === req.entryId);
    const entry = this.entries[idx];
    if (!entry) return fail('ENTRY_NOT_FOUND', 'no entry');
    if (entry.status === 'UNDONE') return fail('ENTRY_ALREADY_UNDONE', 'already undone');
    const undone: CashEntry = { ...entry, status: 'UNDONE' };
    this.entries[idx] = undone;
    this.keys.set(req.idempotencyKey, { fp, entryId: entry.entryId });
    return this.write(undone, false);
  }

  async saveProfile(edit: ProfileEdit): Promise<PortResult<object>> {
    const f = await this.enter('saveProfile');
    if (f) return f;
    const s = clone(this.snapshot);
    if (!s.accounts.some((a) => a.id === edit.bankAccountId && a.type === 'BANK_EUR')) return fail('NOT_FOUND', 'bank');
    const goal = edit.goal;
    if (goal && !s.protectedGoals.some((g) => g.id === goal.goalId)) return fail('NOT_FOUND', 'goal');
    const created = edit.newGoal;
    return this.commit({
      ...s,
      nextPaydayIso: edit.nextPaydayIso,
      accounts: s.accounts.map((a) => (a.id === edit.bankAccountId ? { ...a, balanceCents: edit.bankBalanceCents } : a)),
      protectedGoals: s.protectedGoals
        .map((g) => (goal && g.id === goal.goalId ? { ...g, name: goal.name, targetCents: goal.targetCents, allocatedCents: goal.allocatedCents } : g))
        .concat(
          created
            ? [{ id: 'goal-user', name: created.name, targetCents: created.targetCents, allocatedCents: created.allocatedCents, dueAtIso: edit.nextPaydayIso, protected: true }]
            : [],
        ),
    });
  }

  async setCategoryCap(edit: CategoryCapEdit): Promise<PortResult<object>> {
    const f = await this.enter('setCategoryCap');
    if (f) return f;
    const s = clone(this.snapshot);
    const exists = s.categoryCaps.some((c) => c.categoryId === edit.categoryId);
    return this.commit({
      ...s,
      categoryCaps: exists
        ? s.categoryCaps.map((c) => (c.categoryId === edit.categoryId ? { ...c, label: edit.label, monthlyLimitCents: edit.monthlyLimitCents } : c))
        : [...s.categoryCaps, { categoryId: edit.categoryId, label: edit.label, monthlyLimitCents: edit.monthlyLimitCents, spentCents: 0 }],
    });
  }

  async removeCategoryCap(categoryId: string): Promise<PortResult<object>> {
    const f = await this.enter('removeCategoryCap');
    if (f) return f;
    const s = clone(this.snapshot);
    if (!s.categoryCaps.some((c) => c.categoryId === categoryId)) return fail('NOT_FOUND', 'cap');
    return this.commit({ ...s, categoryCaps: s.categoryCaps.filter((c) => c.categoryId !== categoryId) });
  }

  async setCategoryCorrection(edit: CorrectionEdit): Promise<PortResult<object>> {
    const f = await this.enter('setCategoryCorrection');
    if (f) return f;
    const phraseNormalized = normalizePhrase(edit.phrase);
    if (phraseNormalized === '') return fail('INVALID_REQUEST', 'empty phrase');
    const s = clone(this.snapshot);
    return this.commit({
      ...s,
      userCategoryCorrections: [
        ...s.userCategoryCorrections.filter((c) => c.phraseNormalized !== phraseNormalized),
        { phraseNormalized, categoryId: edit.categoryId, updatedAtIso: this.now() },
      ],
    });
  }

  async removeCategoryCorrection(phraseNormalized: string): Promise<PortResult<object>> {
    const f = await this.enter('removeCategoryCorrection');
    if (f) return f;
    const s = clone(this.snapshot);
    if (!s.userCategoryCorrections.some((c) => c.phraseNormalized === phraseNormalized)) return fail('NOT_FOUND', 'correction');
    return this.commit({ ...s, userCategoryCorrections: s.userCategoryCorrections.filter((c) => c.phraseNormalized !== phraseNormalized) });
  }

  async decideBill(d: BillDecision): Promise<PortResult<object>> {
    const f = await this.enter('decideBill');
    if (f) return f;
    const s = clone(this.snapshot);
    const bill = s.recurringBills.find((b) => b.id === d.billId);
    if (!bill) return fail('NOT_FOUND', 'bill');
    if (bill.status !== 'SUGGESTED' && !(d.decision === 'DISMISS' && bill.id.startsWith('bill-user-'))) return ok({});
    return this.commit({
      ...s,
      recurringBills:
        d.decision === 'CONFIRM'
          ? s.recurringBills.map((b) => (b.id === d.billId ? { ...b, status: 'CONFIRMED' } : b))
          : s.recurringBills.filter((b) => b.id !== d.billId),
    });
  }

  async addRecurringBill(edit: NewBillEdit): Promise<PortResult<{ readonly billId: string }>> {
    const f = await this.enter('addRecurringBill');
    if (f) return f;
    const label = edit.label.trim();
    if (label.length < 2 || label.length > 60) return fail('INVALID_REQUEST', 'Bill name: use 2 to 60 characters.');
    if (!Number.isSafeInteger(edit.amountCents) || edit.amountCents <= 0) return fail('INVALID_REQUEST', 'Bill amount must be positive.');
    const s = clone(this.snapshot);
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20) || 'bill';
    let id = `bill-user-${slug}`;
    let n = 2;
    while (s.recurringBills.some((b) => b.id === id)) {
      id = `bill-user-${slug}-${n}`;
      n += 1;
    }
    const res = this.commit({
      ...s,
      recurringBills: [
        ...s.recurringBills,
        { id, label, amountCents: edit.amountCents, dueAtIso: edit.dueAtIso, status: 'CONFIRMED', categoryId: edit.categoryId },
      ],
    });
    return res.ok ? ok({ billId: id }) : res;
  }

  async recheckWishlistItem(itemId: string): Promise<PortResult<WishlistRecheckView>> {
    const f = await this.enter('recheckWishlistItem');
    if (f) return f;
    const idx = this.wishlist.findIndex((i) => i.itemId === itemId);
    const item = this.wishlist[idx];
    if (!item) return fail('NOT_FOUND', 'item');
    const nowIso = this.now();
    const snap = this.projected();
    const verdict = evaluatePurchase(
      snap,
      validatePurchaseIntent({
        schemaVersion: '1',
        intentId: `fixture-recheck:${itemId}`,
        amountCents: item.amountCents,
        currency: item.currency,
        categoryId: item.categoryId,
        categoryConfidence: 'HIGH',
        locale: item.locale,
        requestedAtIso: nowIso,
      }),
      { nowIso },
    );
    const summaryText = renderFactsTemplate(projectVerifiedFacts(verdict));
    const fp = `${fingerprintOf(snap)}|${verdict.verdict}|${verdict.reasonCode}`;
    if (this.lastRecheck.get(itemId) === fp) {
      return ok({ status: 'UNCHANGED' as const, item: clone(item), decision: verdict.verdict, summaryText });
    }
    this.lastRecheck.set(itemId, fp);
    const next = validateWishlistItem({ ...item, recheckCount: item.recheckCount + 1, lastRecheckedAtIso: nowIso, lastRecheckVerdict: verdict.verdict });
    this.wishlist[idx] = next;
    return ok({ status: 'RECHECKED' as const, item: clone(next), decision: verdict.verdict, summaryText });
  }

  async removeWishlistItem(itemId: string): Promise<PortResult<{ readonly undoToken?: unknown }>> {
    const f = await this.enter('removeWishlistItem');
    if (f) return f;
    const idx = this.wishlist.findIndex((i) => i.itemId === itemId);
    if (idx < 0) return fail('NOT_FOUND', 'item');
    const [removed] = this.wishlist.splice(idx, 1);
    this.lastRecheck.delete(itemId);
    return ok({ undoToken: removed });
  }

  async restoreWishlistItem(undoToken: unknown): Promise<PortResult<object>> {
    const f = await this.enter('restoreWishlistItem');
    if (f) return f;
    try {
      const item = validateWishlistItem(undoToken);
      if (this.wishlist.some((i) => i.itemId === item.itemId)) return ok({});
      this.wishlist.push(item);
      return ok({});
    } catch {
      return fail('INVALID_REQUEST', 'invalid item');
    }
  }
}
