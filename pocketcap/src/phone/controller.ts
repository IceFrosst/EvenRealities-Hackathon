/**
 * Phone setup/review controller: UI state machine over an injected PhonePort.
 * No DOM, no network, no money arithmetic of its own (all balances come from the port).
 *
 * Write-safety rules enforced here, independently of the port:
 *  - one in-flight request per action key; repeated taps while pending are ignored;
 *  - cash: preview (read-only) -> explicit confirm -> undo. Nothing is logged without
 *    `confirmCash()` on a visible preview; a new preview is refused while one awaits a decision;
 *  - idempotency keys are derived from the draft/entry id, so retrying after an unknown
 *    outcome (thrown error) replays instead of logging twice;
 *  - every failure is kept in state with a code and plain-English message.
 */
import { snapshotCurrency, validateCashDraft, type CashDraft, type SupportedCurrency } from '../contracts/index.ts';
import { dateInputToIso, eur, parseMoneyInput } from './format.ts';
import { categoryLabel, deriveCategories, deriveProfile, slugCategoryId } from './derive.ts';
import { GENERIC_RETRY_HINT, SAFE_RETRY_HINT, SAFE_UNDO_RETRY_HINT, failureText } from './messages.ts';
import { recheckFreshness } from './viewModel.ts';
import type {
  BillDecision,
  CashPreviewView,
  CashWriteView,
  PhoneData,
  PhonePort,
  PortFailure,
  PortResult,
  WishlistRecheckView,
} from './port.ts';

export interface Failure {
  readonly code: string;
  readonly message: string;
  /** True when the request may or may not have been applied (port threw / rejected). */
  readonly unknownOutcome: boolean;
}

export type OpStatus =
  | { readonly kind: 'IDLE' }
  | { readonly kind: 'PENDING' }
  | { readonly kind: 'DONE'; readonly message: string }
  | { readonly kind: 'FAILED'; readonly failure: Failure };

export type CashFlow =
  | { readonly step: 'EDIT'; readonly error?: Failure }
  | { readonly step: 'PREVIEW_PENDING' }
  | { readonly step: 'PREVIEW'; readonly preview: CashPreviewView; readonly error?: Failure }
  | { readonly step: 'CONFIRM_PENDING'; readonly preview: CashPreviewView }
  | { readonly step: 'POSTED'; readonly preview: CashPreviewView; readonly write: CashWriteView };

export interface PhoneState {
  readonly load: { readonly kind: 'LOADING' } | { readonly kind: 'READY' } | { readonly kind: 'FAILED'; readonly failure: Failure };
  readonly data?: PhoneData;
  /** Increments on every successful read; forms reset their fields from data when it changes after a save. */
  readonly dataVersion: number;
  readonly cash: CashFlow;
  readonly ops: Readonly<Record<string, OpStatus>>;
  readonly rechecks: Readonly<Record<string, WishlistRecheckView>>;
}

export interface PhoneControllerOptions {
  /** Injected clock (ISO with timezone). */
  readonly now: () => string;
  /** Unique id factory for drafts; must return [A-Za-z0-9._-]{1,100}. */
  readonly newId?: (kind: 'draft') => string;
}

export interface ProfileForm {
  readonly bankBalanceText: string;
  readonly paydayDate: string;
  readonly goalName?: string;
  readonly goalTargetText?: string;
  readonly goalSavedText?: string;
}

export interface CapForm {
  /** Existing category to edit; omitted to add a new category from `label`. */
  readonly categoryId?: string;
  readonly label: string;
  readonly limitText: string;
}

export interface BillForm {
  readonly label: string;
  readonly amountText: string;
  readonly dueDate: string;
  readonly categoryId: string;
}

export const confirmKeyFor = (draftId: string): string => `phone-confirm:${draftId}`;
export const undoKeyFor = (entryId: string): string => `phone-undo:${entryId}`;

const IDLE: OpStatus = { kind: 'IDLE' };

function defaultNewId(kind: 'draft'): string {
  const c = globalThis.crypto;
  const rand =
    c && typeof c.randomUUID === 'function'
      ? c.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `phone-${kind}-${rand}`;
}

/** `hint` says whether a retry is safe; only keyed cash writes can promise "never twice". */
function thrownFailure(hint: string = GENERIC_RETRY_HINT): Failure {
  return { code: 'PORT_ERROR', message: `${failureText('PORT_ERROR')} ${hint}`, unknownOutcome: true };
}

function portFailure(f: PortFailure): Failure {
  return { code: f.code, message: failureText(f.code, f.message), unknownOutcome: false };
}

function inputFailure(message: string): Failure {
  return { code: 'INVALID_INPUT', message, unknownOutcome: false };
}

/** Awaits a port call; a throw/rejection becomes a PORT_ERROR failure with unknown outcome. */
async function call<T extends object>(fn: () => Promise<PortResult<T>>): Promise<PortResult<T> | { ok: false; thrown: true }> {
  try {
    const r = await fn();
    if (r === null || typeof r !== 'object' || typeof (r as { ok?: unknown }).ok !== 'boolean') {
      return { ok: false, thrown: true };
    }
    return r;
  } catch {
    return { ok: false, thrown: true };
  }
}

function toFailure(r: PortFailure | { ok: false; thrown: true }, hint?: string): Failure {
  return 'thrown' in r ? thrownFailure(hint) : portFailure(r);
}

const recheckKey = (itemId: string): string => `recheck:${itemId}`;

/**
 * After a fresh read: drops phone recheck answers the shared item has moved past (rechecked
 * elsewhere, e.g. on the glasses) or that belong to an item that disappeared, together with their
 * finished status notes. A pending recheck keeps its PENDING status. Answers whose read is still
 * behind them (AHEAD) are kept. Returns the same objects when nothing changed.
 */
function pruneRechecks(
  data: PhoneData,
  rechecks: PhoneState['rechecks'],
  ops: PhoneState['ops'],
): { rechecks: PhoneState['rechecks']; ops: PhoneState['ops'] } {
  const items = new Map(data.wishlist.map((i) => [i.itemId, i] as const));
  let nextRechecks: Record<string, WishlistRecheckView> | undefined;
  let nextOps: Record<string, OpStatus> | undefined;
  for (const [itemId, rc] of Object.entries(rechecks)) {
    if (recheckFreshness(rc, items.get(itemId)) !== 'STALE') continue;
    nextRechecks ??= { ...rechecks };
    delete nextRechecks[itemId];
    const op = ops[recheckKey(itemId)];
    if (op?.kind === 'DONE') {
      nextOps ??= { ...ops };
      delete nextOps[recheckKey(itemId)];
    }
  }
  // An item that is gone keeps no finished recheck status (DONE or FAILED) either.
  for (const [key, op] of Object.entries(ops)) {
    if (!key.startsWith('recheck:') || op.kind === 'PENDING' || items.has(key.slice('recheck:'.length))) continue;
    nextOps ??= { ...ops };
    delete nextOps[key];
  }
  return { rechecks: nextRechecks ?? rechecks, ops: nextOps ?? ops };
}

export class PhoneController {
  private state: PhoneState = { load: { kind: 'LOADING' }, dataVersion: 0, cash: { step: 'EDIT' }, ops: {}, rechecks: {} };
  private readonly listeners = new Set<(s: PhoneState) => void>();
  private readonly now: () => string;
  private readonly newId: (kind: 'draft') => string;
  /** The read in flight, if any. Reads never overlap, so a later read can't be overwritten by an older one. */
  private inflight: Promise<void> | undefined;
  /** One queued read that starts after `inflight`; every load() during a read shares it. */
  private trailing: Promise<void> | undefined;

  constructor(
    private readonly port: PhonePort,
    options: PhoneControllerOptions,
  ) {
    this.now = options.now;
    this.newId = options.newId ?? defaultNewId;
  }

  getState(): PhoneState {
    return this.state;
  }

  /** The session clock the controller was given (read-only; used for "until payday" figures). */
  nowIso(): string {
    return this.now();
  }

  subscribe(fn: (s: PhoneState) => void): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  op(key: string): OpStatus {
    return this.state.ops[key] ?? IDLE;
  }

  private set(patch: Partial<PhoneState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn(this.state);
  }

  private setOp(key: string, status: OpStatus): void {
    this.set({ ops: { ...this.state.ops, [key]: status } });
  }

  private isPending(key: string): boolean {
    return this.op(key).kind === 'PENDING';
  }

  /**
   * Reads fresh data. On failure keeps the last data (if any) and reports the failure.
   * Called while a read is in flight, it queues one trailing read (shared by all such callers)
   * and resolves after it, so a caller that just wrote always gets a read started after its write.
   */
  load(): Promise<void> {
    if (!this.inflight) return this.startLoad();
    this.trailing ??= this.inflight.then(() => {
      this.trailing = undefined;
      return this.startLoad();
    });
    return this.trailing;
  }

  private startLoad(): Promise<void> {
    const run = async (): Promise<void> => {
      if (this.state.data === undefined) this.set({ load: { kind: 'LOADING' } });
      const r = await call(() => this.port.readData());
      if (r.ok) {
        // One update, so no listener ever sees the new data next to a recheck answer it superseded.
        const pruned = pruneRechecks(r.data, this.state.rechecks, this.state.ops);
        this.set({ load: { kind: 'READY' }, data: r.data, dataVersion: this.state.dataVersion + 1, ...pruned });
      } else {
        this.set({ load: { kind: 'FAILED', failure: toFailure(r, 'Reload to try again.') } });
      }
    };
    const p: Promise<void> = run().finally(() => {
      if (this.inflight === p) this.inflight = undefined;
    });
    this.inflight = p;
    return p;
  }

  // ---------------------------------------------------------------- cash

  /** Read-only preview. Refused while another preview awaits a decision or a request is in flight. */
  async previewCash(input: { readonly amountText: string; readonly categoryId: string }): Promise<void> {
    const step = this.state.cash.step;
    if (step !== 'EDIT' && step !== 'POSTED') return;
    const data = this.state.data;
    if (!data) return;
    const currency = snapshotCurrency(data.snapshot);
    const amount = parseMoneyInput(input.amountText, currency);
    if (!amount.ok) {
      this.set({ cash: { step: 'EDIT', error: { code: 'INVALID_AMOUNT', message: amount.message, unknownOutcome: false } } });
      return;
    }
    if (!deriveCategories(data.snapshot).some((c) => c.id === input.categoryId)) {
      this.set({ cash: { step: 'EDIT', error: inputFailure('Pick a category for this cash entry.') } });
      return;
    }
    let draft: CashDraft;
    try {
      draft = validateCashDraft({
        schemaVersion: '1',
        draftId: this.newId('draft'),
        amountCents: amount.cents,
        currency,
        categoryId: input.categoryId,
        locale: 'en',
        createdAtIso: this.now(),
      });
    } catch {
      this.set({ cash: { step: 'EDIT', error: inputFailure('This entry is not valid.') } });
      return;
    }
    this.set({ cash: { step: 'PREVIEW_PENDING' } });
    const r = await call(() => this.port.previewCashSpend(draft));
    if (!r.ok) {
      this.set({ cash: { step: 'EDIT', error: toFailure(r, 'A preview never logs anything; preview again.') } });
      return;
    }
    const preview: CashPreviewView = {
      draft: r.draft,
      payloadHash: r.payloadHash,
      balanceBeforeCents: r.balanceBeforeCents,
      balanceAfterCents: r.balanceAfterCents,
    };
    if (preview.draft.draftId !== draft.draftId || preview.draft.amountCents !== draft.amountCents) {
      void this.port.cancelCashDraft(preview.draft.draftId).catch(() => undefined);
      this.set({ cash: { step: 'EDIT', error: inputFailure('The preview did not match your entry. Nothing was logged.') } });
      return;
    }
    this.set({ cash: { step: 'PREVIEW', preview } });
  }

  /** Explicit consent. Only acts on a visible preview; duplicate taps while pending are ignored. */
  async confirmCash(): Promise<void> {
    const flow = this.state.cash;
    if (flow.step !== 'PREVIEW') return;
    const { preview } = flow;
    this.set({ cash: { step: 'CONFIRM_PENDING', preview } });
    const r = await call(() =>
      this.port.confirmCashSpend({
        schemaVersion: '1',
        draftId: preview.draft.draftId,
        idempotencyKey: confirmKeyFor(preview.draft.draftId),
        payloadHash: preview.payloadHash,
      }),
    );
    if (!r.ok) {
      this.set({ cash: { step: 'PREVIEW', preview, error: toFailure(r, SAFE_RETRY_HINT) } });
      return;
    }
    if (r.entry.draftId !== preview.draft.draftId) {
      this.set({
        cash: { step: 'PREVIEW', preview, error: { ...thrownFailure(SAFE_RETRY_HINT), code: 'MISMATCHED_RESPONSE' } },
      });
      return;
    }
    const write: CashWriteView = { replayed: r.replayed, entry: r.entry, cashBalanceCents: r.cashBalanceCents };
    // Stay CONFIRM_PENDING until the post-write read settles, so "Logged" never appears next to
    // the pre-spend balance. If that read fails, the view falls back to `write` (postedCashView).
    await this.load();
    this.set({ cash: { step: 'POSTED', preview, write } });
  }

  /** Drops the preview. Only possible before confirm is sent. */
  async cancelCash(): Promise<void> {
    const flow = this.state.cash;
    if (flow.step === 'PREVIEW') {
      this.set({ cash: { step: 'EDIT' } });
      await this.port.cancelCashDraft(flow.preview.draft.draftId).catch(() => undefined);
    } else if (flow.step === 'POSTED') {
      this.set({ cash: { step: 'EDIT' } });
    }
  }

  async undoCash(entryId: string): Promise<void> {
    const key = `undo:${entryId}`;
    if (this.isPending(key)) return;
    this.setOp(key, { kind: 'PENDING' });
    const r = await call(() =>
      this.port.undoCashSpend({ schemaVersion: '1', entryId, idempotencyKey: undoKeyFor(entryId), reason: 'USER_UNDO' }),
    );
    if (!r.ok) {
      this.setOp(key, { kind: 'FAILED', failure: toFailure(r, SAFE_UNDO_RETRY_HINT) });
      return;
    }
    // Record the undo on the card first: until the read catches up, the view shows this write
    // (UNDONE, restored balance) rather than the stale POSTED read with an active Undo button.
    const flow = this.state.cash;
    if (flow.step === 'POSTED' && flow.write.entry.entryId === entryId) {
      this.set({ cash: { ...flow, write: { replayed: r.replayed, entry: r.entry, cashBalanceCents: r.cashBalanceCents } } });
    }
    await this.load();
    this.setOp(key, { kind: 'DONE', message: `Undone. ${eur(r.entry.amountCents, r.entry.currency)} is back in cash on hand.` });
  }

  // ---------------------------------------------------------------- setup writes

  private homeCurrency(): SupportedCurrency {
    return this.state.data ? snapshotCurrency(this.state.data.snapshot) : 'EUR';
  }

  private async write(key: string, doneMessage: string, fn: () => Promise<PortResult<object>>): Promise<boolean> {
    if (this.isPending(key)) return false;
    this.setOp(key, { kind: 'PENDING' });
    const r = await call(fn);
    if (!r.ok) {
      this.setOp(key, { kind: 'FAILED', failure: toFailure(r) });
      return false;
    }
    await this.load();
    this.setOp(key, { kind: 'DONE', message: doneMessage });
    return true;
  }

  private fail(key: string, message: string): false {
    this.setOp(key, { kind: 'FAILED', failure: inputFailure(message) });
    return false;
  }

  async saveProfile(form: ProfileForm): Promise<boolean> {
    const key = 'profile';
    if (this.isPending(key) || !this.state.data) return false;
    const profile = deriveProfile(this.state.data.snapshot);
    if (!profile.bank) return this.fail(key, 'This profile has no bank account to edit.');
    const currency = this.homeCurrency();
    const bank = parseMoneyInput(form.bankBalanceText, currency, { allowZero: true });
    if (!bank.ok) return this.fail(key, `Bank balance: ${bank.message}`);
    const paydayIso = dateInputToIso(form.paydayDate, profile.nextPaydayIso);
    if (paydayIso === null) return this.fail(key, 'Next payday: pick a date.');
    if (Date.parse(paydayIso) <= Date.parse(profile.asOfIso)) return this.fail(key, 'Next payday must be after today.');
    let goal: { goalId: string; name: string; targetCents: number; allocatedCents: number } | undefined;
    if (profile.goal) {
      const name = (form.goalName ?? profile.goal.name).trim();
      if (name.length === 0 || name.length > 40) return this.fail(key, 'Goal name: use 1 to 40 characters.');
      const target = parseMoneyInput(form.goalTargetText ?? '', currency);
      if (!target.ok) return this.fail(key, `Goal target: ${target.message}`);
      const saved = parseMoneyInput(form.goalSavedText ?? '', currency, { allowZero: true });
      if (!saved.ok) return this.fail(key, `Saved so far: ${saved.message}`);
      if (saved.cents > target.cents) return this.fail(key, 'Saved so far cannot be more than the goal target.');
      goal = { goalId: profile.goal.id, name, targetCents: target.cents, allocatedCents: saved.cents };
    }
    let newGoal: { name: string; targetCents: number; allocatedCents: number } | undefined;
    if (!profile.goal) {
      const name = (form.goalName ?? '').trim();
      const targetText = (form.goalTargetText ?? '').trim();
      if (name !== '' || targetText !== '') {
        if (name === '' || targetText === '') return this.fail(key, 'Enter both a goal name and an amount.');
        if (name.length > 40) return this.fail(key, 'Goal name: use 1 to 40 characters.');
        const target = parseMoneyInput(targetText, currency);
        if (!target.ok) return this.fail(key, `Goal target: ${target.message}`);
        const saved = parseMoneyInput(form.goalSavedText ?? '', currency, { allowZero: true });
        const savedCents = saved.ok ? saved.cents : 0;
        if (savedCents > target.cents) return this.fail(key, 'Saved so far cannot be more than the goal target.');
        newGoal = { name, targetCents: target.cents, allocatedCents: savedCents };
      }
    }
    return this.write(key, 'Profile saved.', () =>
      this.port.saveProfile({
        bankAccountId: profile.bank!.id,
        bankBalanceCents: bank.cents,
        nextPaydayIso: paydayIso,
        ...(goal ? { goal } : {}),
        ...(newGoal ? { newGoal } : {}),
      }),
    );
  }

  async saveCategoryCap(form: CapForm): Promise<boolean> {
    const key = 'cap';
    if (this.isPending(key) || !this.state.data) return false;
    const label = form.label.trim();
    if (label.length === 0 || label.length > 30) return this.fail(key, 'Category name: use 1 to 30 characters.');
    const currency = this.homeCurrency();
    const limit = parseMoneyInput(form.limitText, currency);
    if (!limit.ok) return this.fail(key, `Monthly limit: ${limit.message}`);
    const categories = deriveCategories(this.state.data.snapshot);
    let categoryId = form.categoryId;
    if (categoryId === undefined) {
      const slug = slugCategoryId(label);
      if (slug === null) return this.fail(key, 'Category name needs at least two letters or digits.');
      if (categories.some((c) => c.id === slug || c.label.toLowerCase() === label.toLowerCase())) {
        return this.fail(key, `"${label}" already exists. Pick it from the list to edit it.`);
      }
      categoryId = slug;
    } else if (!categories.some((c) => c.id === categoryId)) {
      return this.fail(key, 'That category no longer exists.');
    }
    const id = categoryId;
    return this.write(key, `${label}: limit ${eur(limit.cents, currency)} a month saved.`, () =>
      this.port.setCategoryCap({ categoryId: id, label, monthlyLimitCents: limit.cents }),
    );
  }

  async removeCategoryCap(categoryId: string): Promise<boolean> {
    return this.write(`cap-remove:${categoryId}`, 'Limit removed.', () => this.port.removeCategoryCap(categoryId));
  }

  async addCorrection(form: { readonly phrase: string; readonly categoryId: string }): Promise<boolean> {
    const key = 'correction';
    if (this.isPending(key) || !this.state.data) return false;
    const phrase = form.phrase.trim().replace(/\s+/g, ' ');
    if (phrase.length < 2 || phrase.length > 40) return this.fail(key, 'Phrase: use 2 to 40 characters.');
    if (/\d/.test(phrase)) return this.fail(key, 'Phrase: leave out amounts; use words like "corner shop".');
    if (!deriveCategories(this.state.data.snapshot).some((c) => c.id === form.categoryId)) {
      return this.fail(key, 'Pick a category for this phrase.');
    }
    const label = categoryLabel(this.state.data.snapshot, form.categoryId);
    return this.write(key, `"${phrase}" will now count as ${label}.`, () =>
      this.port.setCategoryCorrection({ phrase, categoryId: form.categoryId }),
    );
  }

  async removeCorrection(phraseNormalized: string): Promise<boolean> {
    return this.write(`correction-remove:${phraseNormalized}`, 'Correction removed.', () =>
      this.port.removeCategoryCorrection(phraseNormalized),
    );
  }

  async decideBill(billId: string, decision: BillDecision['decision']): Promise<boolean> {
    const dismissMessage = billId.startsWith('bill-user-') ? 'Bill removed.' : 'Suggestion dismissed.';
    return this.write(
      `bill:${billId}`,
      decision === 'CONFIRM' ? 'Bill confirmed. It is now reserved before payday.' : dismissMessage,
      () => this.port.decideBill({ billId, decision }),
    );
  }

  async addBill(form: BillForm): Promise<string | null> {
    const key = 'bill-add';
    if (this.isPending(key) || !this.state.data) return null;
    if (!this.port.addRecurringBill) {
      this.fail(key, 'Adding bills is not available right now.');
      return null;
    }
    const label = form.label.trim();
    if (label.length < 2 || label.length > 60) {
      this.fail(key, 'Bill name: use 2 to 60 characters.');
      return null;
    }
    const currency = this.homeCurrency();
    const amount = parseMoneyInput(form.amountText, currency);
    if (!amount.ok) {
      this.fail(key, `Bill amount: ${amount.message}`);
      return null;
    }
    const dueAtIso = dateInputToIso(form.dueDate, this.state.data.snapshot.nextPaydayIso);
    if (dueAtIso === null) {
      this.fail(key, 'Due date: pick a date.');
      return null;
    }
    const todayDate = this.now().slice(0, 10);
    if (form.dueDate < todayDate) {
      this.fail(key, 'Due date must be today or later.');
      return null;
    }
    if (!deriveCategories(this.state.data.snapshot).some((c) => c.id === form.categoryId)) {
      this.fail(key, 'Pick a category for this bill.');
      return null;
    }
    this.setOp(key, { kind: 'PENDING' });
    const r = await call(() =>
      this.port.addRecurringBill!({ label, amountCents: amount.cents, dueAtIso, categoryId: form.categoryId }),
    );
    if (!r.ok) {
      this.setOp(key, { kind: 'FAILED', failure: toFailure(r) });
      return null;
    }
    await this.load();
    this.setOp(key, { kind: 'DONE', message: `${label} added.` });
    return r.billId;
  }

  // ---------------------------------------------------------------- wishlist

  /** Read-only recheck; never buys, logs or removes the item. */
  async recheck(itemId: string): Promise<void> {
    const key = recheckKey(itemId);
    if (this.isPending(key)) return;
    this.setOp(key, { kind: 'PENDING' });
    const r = await call(() => this.port.recheckWishlistItem(itemId));
    if (!r.ok) {
      this.setOp(key, { kind: 'FAILED', failure: toFailure(r, 'A recheck never buys or logs anything; try again.') });
      return;
    }
    const view: WishlistRecheckView = { status: r.status, item: r.item, decision: r.decision, summaryText: r.summaryText };
    this.set({ rechecks: { ...this.state.rechecks, [itemId]: view } });
    await this.load();
    if (this.state.rechecks[itemId] !== view) {
      // Superseded while the refresh ran (the item was rechecked elsewhere or removed): the
      // answer was dropped, so no note about it (e.g. "No change") may outlive it.
      this.setOp(key, IDLE);
      return;
    }
    this.setOp(key, {
      kind: 'DONE',
      // The answer itself is rendered (and announced) from `rechecks`; only "no change" needs a note.
      message: r.status === 'UNCHANGED' ? 'No change since the last check.' : '',
    });
  }

  async recheckAll(): Promise<void> {
    const key = 'recheck-all';
    if (this.isPending(key) || !this.state.data) return;
    const ids = this.state.data.wishlist.map((i) => i.itemId);
    if (ids.length === 0) return;
    this.setOp(key, { kind: 'PENDING' });
    for (const id of ids) {
      await this.recheck(id);
    }
    this.setOp(key, { kind: 'DONE', message: 'Checked all saved items.' });
  }

  async removeWishlistItem(itemId: string): Promise<{ readonly ok: true; readonly undoToken?: unknown } | { readonly ok: false }> {
    const key = `remove:${itemId}`;
    if (this.isPending(key)) return { ok: false };
    if (!this.port.removeWishlistItem) {
      this.fail(key, 'Removing saved items is not available right now.');
      return { ok: false };
    }
    this.setOp(key, { kind: 'PENDING' });
    const r = await call(() => this.port.removeWishlistItem!(itemId));
    if (!r.ok) {
      this.setOp(key, { kind: 'FAILED', failure: toFailure(r) });
      return { ok: false };
    }
    if (itemId in this.state.rechecks) {
      const next = { ...this.state.rechecks };
      delete next[itemId];
      this.set({ rechecks: next });
    }
    await this.load();
    this.setOp(key, { kind: 'DONE', message: 'Removed from Saved.' });
    return { ok: true, undoToken: r.undoToken };
  }

  /** Removes a pending glasses-session hold (the money counts as free again). */
  async removeSessionHold(holdId: string): Promise<boolean> {
    const key = `remove-hold:${holdId}`;
    if (!this.port.removeSessionHold) return this.fail(key, 'Removing pending items is not available right now.');
    return this.write(key, 'Removed.', () => this.port.removeSessionHold!(holdId));
  }

  async restoreWishlistItem(undoToken: unknown): Promise<boolean> {
    const key = 'wish-restore';
    if (this.isPending(key)) return false;
    if (!this.port.restoreWishlistItem) return this.fail(key, 'Undo is not available right now.');
    return this.write(key, 'Returned to Saved.', () => this.port.restoreWishlistItem!(undoToken));
  }
}
