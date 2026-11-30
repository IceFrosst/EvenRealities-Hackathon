/**
 * Session-only wishlist: explicit "Save for later" (only from an actual NO) and "Recheck".
 *
 * Invariants:
 *  - never touches balances, ledgers or snapshots; stores only WishlistItem data plus
 *    private bookkeeping (snapshot fingerprints, cached verdict);
 *  - save is idempotent: the default key is derived from the checkout requestId, so a
 *    duplicate tap returns the same item (`replayed: true`) and creates nothing;
 *    reusing a key with a different payload is rejected (`CONFLICT`);
 *  - recheck always re-evaluates at the supplied event time; when the snapshot AND the
 *    resulting verdict are identical to the last ones it returns the cached outcome
 *    (`UNCHANGED`) without incrementing `recheckCount`; a stale snapshot therefore yields
 *    REFRESH_REQUIRED, never a cached YES;
 *  - recheck never auto-removes or auto-buys, whatever the new verdict.
 */
import {
  validateBudgetSnapshot,
  validatePurchaseIntent,
  validateVerdictResult,
  validateWishlistItem,
  validateWishlistSaveRequest,
  type BudgetSnapshot,
  type NoVerdictReasonCode,
  type VerdictResult,
  type WishlistItem,
  type WishlistSaveRequest,
} from '../contracts/index.ts';
import { evaluatePurchase } from '../engine/index.ts';
import { outcomeFromVerdict, snapshotFingerprint, type CheckoutOutcome } from './checkout.ts';
import { deepFreeze, fingerprintOf, stableStringify } from './util.ts';

export type WishlistSaveResult =
  | { readonly status: 'SAVED' | 'DUPLICATE'; readonly item: WishlistItem; readonly replayed: boolean }
  | { readonly status: 'NOT_ELIGIBLE'; readonly reason: 'VERDICT_IS_NOT_NO' }
  | { readonly status: 'CONFLICT'; readonly reason: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_INPUT' };

export type WishlistRecheckResult =
  | { readonly status: 'NOT_FOUND' }
  | {
      readonly status: 'RECHECKED' | 'UNCHANGED';
      readonly item: WishlistItem;
      readonly outcome: CheckoutOutcome;
    };

interface Entry {
  item: WishlistItem;
  payloadFingerprint: string; // canonical payload string (compared exactly, no hash)
  lastSnapshotFingerprint: string;
  /** Absent for an item restored from an earlier launch: its first recheck always re-evaluates. */
  lastOutcome: CheckoutOutcome | undefined;
}

/** A saved item with the key it was saved under (what a later launch needs to restore it). */
export interface WishlistRecord {
  readonly idempotencyKey: string;
  readonly item: WishlistItem;
}

function payloadOf(request: WishlistSaveRequest): string {
  const { idempotencyKey: _k, itemId: _i, ...payload } = request;
  return stableStringify(payload);
}

function sameVerdict(a: VerdictResult, b: VerdictResult | undefined): boolean {
  if (b === undefined) return false;
  const { evaluatedAtIso: _a, ...ra } = a;
  const { evaluatedAtIso: _b, ...rb } = b;
  return stableStringify(ra) === stableStringify(rb);
}

export class WishlistStore {
  private readonly byKey = new Map<string, Entry>();
  private readonly byId = new Map<string, Entry>();

  /** Frozen copies of all saved items, in save order. */
  list(): readonly WishlistItem[] {
    return deepFreeze(Array.from(this.byId.values(), (e) => ({ ...e.item })));
  }

  save(
    outcome: CheckoutOutcome,
    options: { readonly nowIso: string; readonly idempotencyKey?: string },
  ): WishlistSaveResult {
    const verdict: VerdictResult | undefined =
      outcome.verdict !== undefined ? validateVerdictResult(outcome.verdict) : undefined;
    // An AI NO (the model decided) is saved with the model's amount; the engine verdict at that amount only supplies
    // the bookkeeping reason code (it may itself be YES), so it is not required to be NO.
    const aiNo = outcome.ai !== undefined && outcome.decision === 'NO' && outcome.saveForLaterEligible;
    if (
      verdict === undefined ||
      (!aiNo && (verdict.verdict !== 'NO' || !verdict.saveForLaterEligible)) ||
      outcome.intent === undefined
    ) {
      return { status: 'NOT_ELIGIBLE', reason: 'VERDICT_IS_NOT_NO' };
    }
    const intent = validatePurchaseIntent(outcome.intent);
    if (
      outcome.decision !== 'NO' ||
      !outcome.saveForLaterEligible ||
      intent.amountCents !== verdict.amountCents ||
      intent.categoryId !== verdict.categoryId
    ) {
      return { status: 'NOT_ELIGIBLE', reason: 'VERDICT_IS_NOT_NO' };
    }
    const key = options.idempotencyKey ?? `wishlist-save:${outcome.requestId}`;
    const request: WishlistSaveRequest = validateWishlistSaveRequest({
      schemaVersion: '1',
      itemId: `wl-${fingerprintOf(key)}`,
      amountCents: verdict.amountCents,
      currency: verdict.currency,
      categoryId: intent.categoryId,
      locale: intent.locale,
      sourceReasonCode: verdict.verdict === 'NO' ? verdict.reasonCode : 'NEW_SHORTFALL',
      idempotencyKey: key,
    });
    const payloadFingerprint = payloadOf(request);

    const existing = this.byKey.get(key);
    if (existing) {
      if (existing.payloadFingerprint !== payloadFingerprint) {
        return { status: 'CONFLICT', reason: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_INPUT' };
      }
      return { status: 'DUPLICATE', item: deepFreeze({ ...existing.item }), replayed: true };
    }

    const item = validateWishlistItem({
      schemaVersion: '1',
      itemId: request.itemId,
      amountCents: request.amountCents,
      currency: request.currency,
      categoryId: request.categoryId,
      locale: request.locale,
      savedAtIso: options.nowIso,
      sourceVerdict: 'NO',
      sourceReasonCode: request.sourceReasonCode as NoVerdictReasonCode,
      recheckCount: 0,
    });
    const entry: Entry = {
      item,
      payloadFingerprint,
      lastSnapshotFingerprint: outcome.snapshotFingerprint,
      lastOutcome: outcome,
    };
    this.byKey.set(key, entry);
    this.byId.set(item.itemId, entry);
    return { status: 'SAVED', item: deepFreeze({ ...item }), replayed: false };
  }

  /** Every saved item with its key, in save order (for remembering them across launches). */
  records(): readonly WishlistRecord[] {
    return deepFreeze(Array.from(this.byKey.entries(), ([idempotencyKey, e]) => ({ idempotencyKey, item: { ...e.item } })));
  }

  /**
   * Restores items saved in an earlier launch. All-or-nothing: every record is validated (contract,
   * item id derived from its key, no duplicates) before anything is added; returns false and
   * changes nothing when one is not valid. Only allowed on an empty store.
   */
  restore(records: readonly WishlistRecord[]): boolean {
    if (this.byId.size > 0) return false;
    const entries: Array<[string, Entry]> = [];
    const seen = new Set<string>();
    try {
      for (const r of records) {
        const item = validateWishlistItem(r.item);
        const key = r.idempotencyKey;
        if (typeof key !== 'string' || item.itemId !== `wl-${fingerprintOf(key)}` || seen.has(key)) return false;
        seen.add(key);
        const request = validateWishlistSaveRequest({
          schemaVersion: '1',
          itemId: item.itemId,
          amountCents: item.amountCents,
          currency: item.currency,
          categoryId: item.categoryId,
          locale: item.locale,
          sourceReasonCode: item.sourceReasonCode,
          idempotencyKey: key,
        });
        entries.push([key, { item: deepFreeze({ ...item }), payloadFingerprint: payloadOf(request), lastSnapshotFingerprint: '', lastOutcome: undefined }]);
      }
    } catch {
      return false;
    }
    for (const [key, entry] of entries) {
      this.byKey.set(key, entry);
      this.byId.set(entry.item.itemId, entry);
    }
    return true;
  }

  /** Removes a saved item by id and returns its record (for Undo), or null if absent. */
  remove(itemId: string): WishlistRecord | null {
    const entry = this.byId.get(itemId);
    if (!entry) return null;
    this.byId.delete(itemId);
    for (const [key, value] of this.byKey.entries()) {
      if (value === entry) {
        this.byKey.delete(key);
        return deepFreeze({ idempotencyKey: key, item: { ...entry.item } });
      }
    }
    return null;
  }

  /** Restores a single previously removed record (for Undo), keeping its original id and metadata. */
  restoreItem(record: WishlistRecord): boolean {
    if (this.byId.has(record.item.itemId) || this.byKey.has(record.idempotencyKey)) return false;
    try {
      const item = validateWishlistItem(record.item);
      const key = record.idempotencyKey;
      if (typeof key !== 'string' || item.itemId !== `wl-${fingerprintOf(key)}`) return false;
      const request = validateWishlistSaveRequest({
        schemaVersion: '1',
        itemId: item.itemId,
        amountCents: item.amountCents,
        currency: item.currency,
        categoryId: item.categoryId,
        locale: item.locale,
        sourceReasonCode: item.sourceReasonCode,
        idempotencyKey: key,
      });
      const entry: Entry = {
        item: deepFreeze({ ...item }),
        payloadFingerprint: payloadOf(request),
        lastSnapshotFingerprint: '',
        lastOutcome: undefined,
      };
      this.byKey.set(key, entry);
      this.byId.set(item.itemId, entry);
      return true;
    } catch {
      return false;
    }
  }

  /** Read-only re-evaluation of a saved item against a (new) snapshot. */
  recheck(
    itemId: string,
    snapshot: BudgetSnapshot,
    options: { readonly nowIso: string; /** The AI's answer for this recheck (same request id as the engine's): shown and recorded instead. */ readonly aiOutcome?: CheckoutOutcome },
  ): WishlistRecheckResult {
    const entry = this.byId.get(itemId);
    if (!entry) return { status: 'NOT_FOUND' };
    const snap = validateBudgetSnapshot(snapshot);
    const fp = snapshotFingerprint(snap);

    const requestId = `recheck:${itemId}:${entry.item.recheckCount + 1}`;
    const intent = validatePurchaseIntent({
      schemaVersion: '1',
      intentId: requestId,
      amountCents: entry.item.amountCents,
      currency: entry.item.currency,
      categoryId: entry.item.categoryId,
      categoryConfidence: 'HIGH',
      locale: entry.item.locale,
      requestedAtIso: options.nowIso,
    });
    const verdict = evaluatePurchase(snap, intent, { nowIso: options.nowIso });
    // Always evaluated against the CURRENT event time: a cached YES must never survive
    // the snapshot going stale. Same snapshot + same verdict content = nothing changed.
    const ai = options.aiOutcome;
    if (ai === undefined && entry.lastOutcome !== undefined && entry.lastOutcome.ai === undefined && fp === entry.lastSnapshotFingerprint && sameVerdict(verdict, entry.lastOutcome.verdict)) {
      return { status: 'UNCHANGED', item: deepFreeze({ ...entry.item }), outcome: entry.lastOutcome };
    }
    const outcome = ai ?? outcomeFromVerdict({ requestId, snapshot: snap, intent, verdict });

    const item = validateWishlistItem({
      ...entry.item,
      recheckCount: entry.item.recheckCount + 1,
      lastRecheckedAtIso: options.nowIso,
      lastRecheckVerdict: ai ? ai.decision : verdict.verdict,
    });
    entry.item = item;
    entry.lastSnapshotFingerprint = fp;
    entry.lastOutcome = outcome;
    return { status: 'RECHECKED', item: deepFreeze({ ...item }), outcome };
  }
}
