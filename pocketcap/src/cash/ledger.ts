import {
  ContractValidationError,
  snapshotCurrency,
  validateBudgetSnapshot,
  validateCashConfirmRequest,
  validateCashDraft,
  validateCashUndoRequest,
  type BudgetSnapshot,
  type CashConfirmRequest,
  type CashDraft,
  type CashEntry,
  type CashUndoRequest,
  type SnapshotAccount,
} from '../contracts/index.ts';
import { summarizeSpend } from '../engine/reconcile.ts';
import { PAYLOAD_HASH_PATTERN, computeCashPayloadHash } from './hash.ts';

/**
 * M4 cash ledger core: isolated, in-memory, synthetic EUR only. No persistence,
 * no network, no provider/account access, never imported by checkout. Domain
 * refusals are returned as `{ ok: false }` (never thrown) and never mutate state.
 */

export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

export type CashErrorCode =
  | 'INVALID_REQUEST'
  | 'INVALID_IDEMPOTENCY_KEY'
  | 'INVALID_PAYLOAD_HASH'
  | 'PAYLOAD_HASH_MISMATCH'
  | 'DRAFT_NOT_FOUND'
  | 'DRAFT_CONFLICT'
  | 'DRAFT_ALREADY_CONFIRMED'
  | 'ENTRY_NOT_FOUND'
  | 'ENTRY_ALREADY_UNDONE'
  | 'IDEMPOTENCY_CONFLICT'
  | 'INSUFFICIENT_CASH'
  | 'NO_CASH_ACCOUNT'
  | 'CURRENCY_MISMATCH'
  | 'AMOUNT_OVERFLOW';

export interface CashFailure {
  readonly ok: false;
  readonly code: CashErrorCode;
  readonly message: string;
}

export interface CashPreview {
  readonly ok: true;
  readonly draft: CashDraft;
  readonly payloadHash: string;
  readonly balanceBeforeCents: number;
  readonly balanceAfterCents: number;
  readonly categoryId: string;
}

export interface CashConfirmSuccess {
  readonly ok: true;
  readonly replayed: boolean;
  readonly entry: CashEntry;
  readonly cashBalanceCents: number;
}

export interface CashUndoSuccess {
  readonly ok: true;
  readonly replayed: boolean;
  readonly entry: CashEntry;
  readonly cashBalanceCents: number;
}

export type CashPreviewResult = CashPreview | CashFailure;
export type CashConfirmResult = CashConfirmSuccess | CashFailure;
export type CashUndoResult = CashUndoSuccess | CashFailure;

export interface CashLedgerOptions {
  /** Which CASH_EUR account receives the effect; defaults to the first CASH_EUR account. */
  readonly cashAccountId?: string;
  /** Injected clock (ISO with timezone). Defaults to the real clock. */
  readonly now?: () => string;
}

export interface JournalRecord {
  readonly seq: number;
  readonly kind: 'DEBIT' | 'REVERSAL';
  readonly entryId: string;
  readonly amountCents: number;
  readonly categoryId: string;
  readonly atIso: string;
  readonly idempotencyKey: string;
}

interface StoredEntry {
  readonly entryId: string;
  readonly draft: CashDraft;
  readonly confirmedAtIso: string;
  readonly idempotencyKey: string;
  readonly payloadHash: string;
  status: 'POSTED' | 'UNDONE';
}

interface IdempotencyRecord {
  readonly kind: 'CONFIRM' | 'UNDO';
  readonly fingerprint: string;
  readonly entryId: string;
}

function fail(code: CashErrorCode, message: string): CashFailure {
  return Object.freeze({ ok: false as const, code, message });
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
  }
  return value;
}

function validationFailure(err: unknown): CashFailure {
  if (err instanceof ContractValidationError) return fail('INVALID_REQUEST', err.message);
  throw err;
}

function checkKey(key: unknown): CashFailure | undefined {
  if (typeof key !== 'string' || !IDEMPOTENCY_KEY_PATTERN.test(key)) {
    return fail('INVALID_IDEMPOTENCY_KEY', 'idempotencyKey must match [A-Za-z0-9._:-]{8,128}');
  }
  return undefined;
}

function addTo(map: Map<string, number>, key: string, cents: number): void {
  map.set(key, (map.get(key) ?? 0) + cents);
}

/** Own-property record (safe for keys like `__proto__`); never reads inherited Object.prototype members. */
function toRecord(map: ReadonlyMap<string, number>): Record<string, number> {
  return Object.fromEntries(map);
}

function utcMonth(iso: string): string {
  return new Date(iso).toISOString().slice(0, 7);
}

export class CashLedger {
  private readonly base: BudgetSnapshot;
  private readonly cashAccount: SnapshotAccount | undefined;
  private readonly now: () => string;
  private readonly staged = new Map<string, CashDraft>();
  private readonly entries = new Map<string, StoredEntry>();
  private readonly confirmedDrafts = new Map<string, string>(); // draftId -> entryId
  private readonly keys = new Map<string, IdempotencyRecord>();
  private readonly journalRecords: JournalRecord[] = [];
  private entrySeq = 0;

  constructor(baseSnapshot: BudgetSnapshot, options: CashLedgerOptions = {}) {
    this.base = deepFreeze(structuredClone(validateBudgetSnapshot(baseSnapshot)));
    this.cashAccount = this.base.accounts.find(
      (a) => a.type === 'CASH_EUR' && (options.cashAccountId === undefined || a.id === options.cashAccountId),
    );
    this.now = options.now ?? (() => new Date().toISOString());
  }

  /** Current cash balance (base cash account minus net POSTED entries). */
  get cashBalanceCents(): number {
    return (this.cashAccount?.balanceCents ?? 0) - this.netSpendCents();
  }

  private netSpendCents(): number {
    let total = 0;
    for (const e of this.entries.values()) if (e.status === 'POSTED') total += e.draft.amountCents;
    return total;
  }

  private categoryNet(categoryId: string): number {
    let total = 0;
    for (const e of this.entries.values()) {
      if (e.status === 'POSTED' && e.draft.categoryId === categoryId) total += e.draft.amountCents;
    }
    return total;
  }

  private checkFunds(draft: CashDraft): CashFailure | undefined {
    if (this.cashAccount === undefined) return fail('NO_CASH_ACCOUNT', 'snapshot has no CASH_EUR account');
    const spent = this.netSpendCents();
    const capBase = this.base.categoryCaps.find((c) => c.categoryId === draft.categoryId)?.spentCents ?? 0;
    if (
      !Number.isSafeInteger(spent + draft.amountCents) ||
      !Number.isSafeInteger(capBase + this.categoryNet(draft.categoryId) + draft.amountCents)
    ) {
      return fail('AMOUNT_OVERFLOW', 'amount would exceed the safe integer range');
    }
    if (draft.amountCents > this.cashAccount.balanceCents - spent) {
      return fail('INSUFFICIENT_CASH', 'amount exceeds the available synthetic cash balance');
    }
    return undefined;
  }

  /** Pure read: validates and shows the effect. Writes nothing (not even the draft). */
  preview(input: unknown): CashPreviewResult {
    let draft: CashDraft;
    try {
      draft = validateCashDraft(input);
    } catch (err) {
      return validationFailure(err);
    }
    if (draft.currency !== snapshotCurrency(this.base)) {
      return fail('CURRENCY_MISMATCH', `draft currency ${draft.currency} does not match ${snapshotCurrency(this.base)}`);
    }
    const funds = this.checkFunds(draft);
    if (funds) return funds;
    const before = this.cashBalanceCents;
    return deepFreeze({
      ok: true as const,
      draft,
      payloadHash: computeCashPayloadHash(draft),
      balanceBeforeCents: before,
      balanceAfterCents: before - draft.amountCents,
      categoryId: draft.categoryId,
    });
  }

  /**
   * Stages a draft so a later confirm can reference it by draftId + payloadHash.
   * Staging never touches balances or spend. Re-staging identical content is a no-op;
   * different content under the same draftId, or a consumed draftId, is refused.
   */
  stageDraft(input: unknown): CashPreviewResult {
    const preview = this.preview(input);
    if (!preview.ok) return preview;
    const id = preview.draft.draftId;
    if (this.confirmedDrafts.has(id)) return fail('DRAFT_ALREADY_CONFIRMED', 'draft was already confirmed');
    const existing = this.staged.get(id);
    if (existing && computeCashPayloadHash(existing) !== preview.payloadHash) {
      return fail('DRAFT_CONFLICT', 'a different draft is already staged under this draftId');
    }
    this.staged.set(id, preview.draft);
    return preview;
  }

  /** Cancel a staged draft (no ledger effect). Returns whether something was removed. */
  cancelDraft(draftId: string): boolean {
    return this.staged.delete(draftId);
  }

  confirm(input: unknown): CashConfirmResult {
    let req: CashConfirmRequest;
    try {
      req = validateCashConfirmRequest(input);
    } catch (err) {
      return validationFailure(err);
    }
    const badKey = checkKey(req.idempotencyKey);
    if (badKey) return badKey;
    if (!PAYLOAD_HASH_PATTERN.test(req.payloadHash)) {
      return fail('INVALID_PAYLOAD_HASH', 'payloadHash must be sha256:<64 lowercase hex>');
    }

    const fingerprint = `${req.draftId}|${req.payloadHash}`;
    const prior = this.keys.get(req.idempotencyKey);
    if (prior) {
      if (prior.kind !== 'CONFIRM' || prior.fingerprint !== fingerprint) {
        return fail('IDEMPOTENCY_CONFLICT', 'idempotencyKey was already used for a different request');
      }
      return this.confirmView(prior.entryId, true);
    }

    const consumed = this.confirmedDrafts.get(req.draftId);
    if (consumed !== undefined) {
      return fail('DRAFT_ALREADY_CONFIRMED', 'draft was already confirmed under another idempotencyKey');
    }
    const draft = this.staged.get(req.draftId);
    if (!draft) return fail('DRAFT_NOT_FOUND', 'no staged draft with this draftId');
    if (computeCashPayloadHash(draft) !== req.payloadHash) {
      return fail('PAYLOAD_HASH_MISMATCH', 'payloadHash does not match the staged draft');
    }
    const funds = this.checkFunds(draft);
    if (funds) return funds;

    const entryId = `cash-entry-${String(++this.entrySeq).padStart(4, '0')}`;
    const atIso = this.now();
    this.entries.set(entryId, {
      entryId,
      draft,
      confirmedAtIso: atIso,
      idempotencyKey: req.idempotencyKey,
      payloadHash: req.payloadHash,
      status: 'POSTED',
    });
    this.confirmedDrafts.set(req.draftId, entryId);
    this.staged.delete(req.draftId);
    this.keys.set(req.idempotencyKey, { kind: 'CONFIRM', fingerprint, entryId });
    this.journalRecords.push({
      seq: this.journalRecords.length + 1,
      kind: 'DEBIT',
      entryId,
      amountCents: draft.amountCents,
      categoryId: draft.categoryId,
      atIso,
      idempotencyKey: req.idempotencyKey,
    });
    return this.confirmView(entryId, false);
  }

  /** Compensating undo: appends a REVERSAL journal record; the original record is never edited. */
  undo(input: unknown): CashUndoResult {
    let req: CashUndoRequest;
    try {
      req = validateCashUndoRequest(input);
    } catch (err) {
      return validationFailure(err);
    }
    const badKey = checkKey(req.idempotencyKey);
    if (badKey) return badKey;

    const fingerprint = req.entryId;
    const prior = this.keys.get(req.idempotencyKey);
    if (prior) {
      if (prior.kind !== 'UNDO' || prior.fingerprint !== fingerprint) {
        return fail('IDEMPOTENCY_CONFLICT', 'idempotencyKey was already used for a different request');
      }
      return this.confirmView(prior.entryId, true);
    }
    const stored = this.entries.get(req.entryId);
    if (!stored) return fail('ENTRY_NOT_FOUND', 'no entry with this entryId');
    if (stored.status === 'UNDONE') {
      return fail('ENTRY_ALREADY_UNDONE', 'entry was already undone under another idempotencyKey');
    }
    stored.status = 'UNDONE';
    this.keys.set(req.idempotencyKey, { kind: 'UNDO', fingerprint, entryId: stored.entryId });
    this.journalRecords.push({
      seq: this.journalRecords.length + 1,
      kind: 'REVERSAL',
      entryId: stored.entryId,
      amountCents: stored.draft.amountCents,
      categoryId: stored.draft.categoryId,
      atIso: this.now(),
      idempotencyKey: req.idempotencyKey,
    });
    return this.confirmView(stored.entryId, false);
  }

  private confirmView(entryId: string, replayed: boolean): CashConfirmSuccess {
    // Replays report the entry's current state (a replayed confirm after undo shows UNDONE).
    return deepFreeze({
      ok: true as const,
      replayed,
      entry: this.entryView(entryId),
      cashBalanceCents: this.cashBalanceCents,
    });
  }

  private entryView(entryId: string): CashEntry {
    const e = this.entries.get(entryId) as StoredEntry;
    return {
      schemaVersion: '1',
      entryId: e.entryId,
      draftId: e.draft.draftId,
      amountCents: e.draft.amountCents,
      currency: e.draft.currency,
      categoryId: e.draft.categoryId,
      confirmedAtIso: e.confirmedAtIso,
      status: e.status,
      idempotencyKey: e.idempotencyKey,
      payloadHash: e.payloadHash,
    };
  }

  listEntries(): readonly CashEntry[] {
    return deepFreeze([...this.entries.keys()].map((id) => this.entryView(id)));
  }

  /** Append-only audit trail (DEBIT on confirm, REVERSAL on undo). */
  journal(): readonly JournalRecord[] {
    return deepFreeze(this.journalRecords.map((r) => ({ ...r })));
  }

  /** Net POSTED cash spend per category (ledger entries only; ATM transfers are not spend). */
  cashSpendByCategoryCents(): Readonly<Record<string, number>> {
    const out = new Map<string, number>();
    for (const e of this.entries.values()) {
      if (e.status === 'POSTED') addTo(out, e.draft.categoryId, e.draft.amountCents);
    }
    return deepFreeze(toRecord(out));
  }

  /**
   * Returns a NEW synthetic snapshot with the ledger applied: the cash account balance drops by
   * net POSTED spend, and category caps in the same UTC month as `asOfIso` gain that spend.
   * Bank balances, posted debits (including own ATM transfers), holds, bills and goals are untouched.
   * Never mutates the base snapshot or the input.
   */
  projectSnapshot(snapshot: BudgetSnapshot = this.base): BudgetSnapshot {
    const snap = validateBudgetSnapshot(snapshot);
    if (snapshotCurrency(snap) !== snapshotCurrency(this.base)) {
      throw new ContractValidationError(
        'snapshot.currency',
        `snapshot currency ${snapshotCurrency(snap)} does not match ledger currency ${snapshotCurrency(this.base)}`,
        'CURRENCY_MISMATCH',
      );
    }
    if (this.cashAccount === undefined) return deepFreeze(structuredClone(snap));
    const month = utcMonth(snap.asOfIso);
    const monthly = new Map<string, number>();
    for (const e of this.entries.values()) {
      if (e.status === 'POSTED' && utcMonth(e.confirmedAtIso) === month) {
        addTo(monthly, e.draft.categoryId, e.draft.amountCents);
      }
    }
    const net = this.netSpendCents();
    const targetId = this.cashAccount.id;
    return deepFreeze(
      validateBudgetSnapshot({
        ...structuredClone(snap),
        accounts: snap.accounts.map((a) =>
          a.id === targetId && a.type === 'CASH_EUR' ? { ...a, balanceCents: a.balanceCents - net } : { ...a },
        ),
        categoryCaps: snap.categoryCaps.map((c) => ({
          ...c,
          spentCents: c.spentCents + (monthly.get(c.categoryId) ?? 0),
        })),
      }),
    );
  }

  /** Spend summary: bank non-transfer debits + confirmed cash spend; own transfers (ATM) never counted. */
  projectSpendSummary(snapshot: BudgetSnapshot = this.base): {
    readonly totalNonTransferSpendCents: number;
    readonly totalOwnTransferVolumeCents: number;
    readonly bankSpendCents: number;
    readonly cashSpendCents: number;
    readonly spendByCategoryCents: Readonly<Record<string, number>>;
  } {
    const bank = summarizeSpend(snapshot);
    const byCategory = new Map<string, number>();
    for (const d of validateBudgetSnapshot(snapshot).postedDebits) {
      if (!d.isOwnTransfer) addTo(byCategory, d.categoryId, d.amountCents);
    }
    let cashTotal = 0;
    for (const e of this.entries.values()) {
      if (e.status === 'POSTED') {
        addTo(byCategory, e.draft.categoryId, e.draft.amountCents);
        cashTotal += e.draft.amountCents;
      }
    }
    return deepFreeze({
      totalNonTransferSpendCents: bank.totalNonTransferSpendCents + cashTotal,
      totalOwnTransferVolumeCents: bank.totalOwnTransferVolumeCents,
      bankSpendCents: bank.totalNonTransferSpendCents,
      cashSpendCents: cashTotal,
      spendByCategoryCents: toRecord(byCategory),
    });
  }
}
