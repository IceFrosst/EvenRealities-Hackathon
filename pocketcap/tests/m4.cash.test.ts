import { describe, expect, it } from 'vitest';
import type { BudgetSnapshot } from '../src/contracts/index.ts';
import { validateCashEntry } from '../src/contracts/index.ts';
import { SYNTHETIC_SESSION_SNAPSHOT } from '../src/engine/index.ts';
import { runCheckout } from '../src/checkout/index.ts';
import {
  CashLedger,
  computeCashPayloadHash,
  sha256Hex,
  type CashConfirmSuccess,
  type CashFailure,
} from '../src/cash/index.ts';

const NOW = '2026-11-24T18:05:00Z';
const base = SYNTHETIC_SESSION_SNAPSHOT; // cash 5000, bank 55000, groceries spent 17000/25000

function draft(over: Record<string, unknown> = {}) {
  return {
    schemaVersion: '1',
    draftId: 'draft-0001',
    amountCents: 1850,
    currency: 'EUR',
    categoryId: 'groceries',
    locale: 'en',
    createdAtIso: '2026-11-24T18:00:00Z',
    ...over,
  };
}
function confirmReq(d: ReturnType<typeof draft>, key = 'key-confirm-0001', over: Record<string, unknown> = {}) {
  return { schemaVersion: '1', draftId: d.draftId, idempotencyKey: key, payloadHash: computeCashPayloadHash(d as never), ...over };
}
const undoReq = (entryId: string, key = 'key-undo-00001', over: Record<string, unknown> = {}) => ({
  schemaVersion: '1', entryId, idempotencyKey: key, ...over,
});

function mk(snapshot: BudgetSnapshot = base, times: string[] = [NOW]) {
  let i = 0;
  return new CashLedger(snapshot, { now: () => times[Math.min(i++, times.length - 1)] as string });
}
function confirmed(l: CashLedger, d = draft(), key = 'key-confirm-0001'): CashConfirmSuccess {
  expect(l.stageDraft(d).ok).toBe(true);
  const r = l.confirm(confirmReq(d, key));
  expect(r.ok).toBe(true);
  return r as CashConfirmSuccess;
}
const code = (r: unknown) => (r as CashFailure).code;

describe('M4 hash', () => {
  it('sha256 matches known vectors and canonical hash is stable', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('a'.repeat(1000))).toHaveLength(64);
    const d = draft();
    expect(computeCashPayloadHash(d as never)).toBe(computeCashPayloadHash({ ...d } as never));
    expect(computeCashPayloadHash(d as never)).not.toBe(computeCashPayloadHash(draft({ amountCents: 1851 }) as never));
  });
});

describe('M4 preview / stage / cancel', () => {
  it('preview is read-only; stage changes no balance; cancel removes the draft', () => {
    const l = mk();
    const p = l.preview(draft());
    expect(p).toMatchObject({ ok: true, balanceBeforeCents: 5000, balanceAfterCents: 3150 });
    expect(l.cashBalanceCents).toBe(5000);
    expect(l.confirm(confirmReq(draft()))).toMatchObject({ ok: false, code: 'DRAFT_NOT_FOUND' });
    // A supported but different currency is a currency mismatch, never silently accepted or relabelled.
    expect(code(l.preview(draft({ currency: 'USD' })))).toBe('CURRENCY_MISMATCH');
    expect(l.stageDraft(draft()).ok).toBe(true);
    expect(l.cashBalanceCents).toBe(5000);
    expect(l.cancelDraft('draft-0001')).toBe(true);
    expect(l.cancelDraft('draft-0001')).toBe(false);
    expect(l.confirm(confirmReq(draft()))).toMatchObject({ ok: false, code: 'DRAFT_NOT_FOUND' });
    expect(l.listEntries()).toEqual([]);
    expect(l.journal()).toEqual([]);
  });

  it('rejects invalid drafts and conflicting restage; staging same draft is idempotent', () => {
    const l = mk();
    for (const bad of [draft({ amountCents: 0 }), draft({ amountCents: -5 }), draft({ amountCents: 1.5 }), draft({ currency: 'CHF' }), draft({ extra: 1 }), 'x', null]) {
      expect(code(l.preview(bad))).toBe('INVALID_REQUEST');
    }
    expect(l.stageDraft(draft()).ok).toBe(true);
    expect(l.stageDraft(draft()).ok).toBe(true);
    expect(code(l.stageDraft(draft({ amountCents: 100 })))).toBe('DRAFT_CONFLICT');
  });
});

describe('M4 confirm validation', () => {
  it('rejects invalid keys, hashes and shapes without effect', () => {
    const l = mk();
    const d = draft();
    l.stageDraft(d);
    for (const k of ['', '   ', 'short', 'has space in key', 'x'.repeat(129), 'ключ-ключ-ключ']) {
      expect(code(l.confirm(confirmReq(d, k)))).toMatch(/INVALID_IDEMPOTENCY_KEY|INVALID_REQUEST/);
    }
    for (const h of ['', 'abc', 'sha256:ABC', `sha256:${'g'.repeat(64)}`, computeCashPayloadHash(d as never).toUpperCase()]) {
      expect(code(l.confirm(confirmReq(d, 'key-confirm-0001', { payloadHash: h })))).toMatch(/INVALID_PAYLOAD_HASH|INVALID_REQUEST/);
    }
    expect(code(l.confirm(confirmReq(d, 'key-confirm-0001', { payloadHash: computeCashPayloadHash(draft({ amountCents: 1 }) as never) })))).toBe('PAYLOAD_HASH_MISMATCH');
    expect(code(l.confirm({ ...confirmReq(d), extra: 1 }))).toBe('INVALID_REQUEST');
    expect(code(l.confirm({ ...confirmReq(d), schemaVersion: '2' }))).toBe('INVALID_REQUEST');
    expect(l.listEntries()).toEqual([]);
    expect(l.cashBalanceCents).toBe(5000);
    // failed attempts did not burn the key
    expect(l.confirm(confirmReq(d)).ok).toBe(true);
  });

  it('confirm produces a contract-valid entry and a DEBIT journal record', () => {
    const l = mk();
    const r = confirmed(l);
    expect(validateCashEntry(r.entry)).toEqual(r.entry);
    expect(r).toMatchObject({ replayed: false, cashBalanceCents: 3150, entry: { status: 'POSTED', amountCents: 1850, confirmedAtIso: NOW } });
    expect(l.journal()).toMatchObject([{ seq: 1, kind: 'DEBIT', amountCents: 1850 }]);
  });
});

describe('M4 idempotency and replay conflicts', () => {
  it('same key + identical confirm replays without a second debit', () => {
    const l = mk();
    const first = confirmed(l);
    const again = l.confirm(confirmReq(draft())) as CashConfirmSuccess;
    expect(again).toMatchObject({ ok: true, replayed: true, cashBalanceCents: 3150 });
    expect(again.entry).toEqual(first.entry);
    expect(l.journal()).toHaveLength(1);
  });

  it('alternate key on the same draft never double-debits (even after undo)', () => {
    const l = mk();
    const first = confirmed(l);
    expect(code(l.confirm(confirmReq(draft(), 'key-confirm-0002')))).toBe('DRAFT_ALREADY_CONFIRMED');
    expect(l.cashBalanceCents).toBe(3150);
    expect(l.undo(undoReq(first.entry.entryId)).ok).toBe(true);
    expect(code(l.confirm(confirmReq(draft(), 'key-confirm-0003')))).toBe('DRAFT_ALREADY_CONFIRMED');
    expect(code(l.stageDraft(draft()))).toBe('DRAFT_ALREADY_CONFIRMED');
    expect(l.cashBalanceCents).toBe(5000);
    expect(l.journal()).toHaveLength(2);
  });

  it('same key with different draft/hash is a conflict', () => {
    const l = mk();
    confirmed(l);
    const d2 = draft({ draftId: 'draft-0002', amountCents: 500 });
    l.stageDraft(d2);
    expect(code(l.confirm(confirmReq(d2, 'key-confirm-0001')))).toBe('IDEMPOTENCY_CONFLICT');
    expect(l.listEntries()).toHaveLength(1);
    const wrongHash = confirmReq(draft(), 'key-confirm-0001', { payloadHash: computeCashPayloadHash(d2 as never) });
    expect(code(l.confirm(wrongHash))).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('mixed confirm/undo key reuse is a conflict in both directions', () => {
    const l = mk();
    const c = confirmed(l);
    expect(code(l.undo(undoReq(c.entry.entryId, 'key-confirm-0001')))).toBe('IDEMPOTENCY_CONFLICT');
    expect(l.cashBalanceCents).toBe(3150);
    expect(l.undo(undoReq(c.entry.entryId, 'key-undo-00001')).ok).toBe(true);
    const d2 = draft({ draftId: 'draft-0002', amountCents: 100 });
    l.stageDraft(d2);
    expect(code(l.confirm(confirmReq(d2, 'key-undo-00001')))).toBe('IDEMPOTENCY_CONFLICT');
    expect(l.listEntries()).toHaveLength(1);
  });

  it('undo: replay with same key, alternate key refused, other entry with same key conflicts', () => {
    const l = mk();
    const c = confirmed(l);
    const u1 = l.undo(undoReq(c.entry.entryId)) as CashConfirmSuccess;
    expect(u1).toMatchObject({ ok: true, replayed: false, cashBalanceCents: 5000, entry: { status: 'UNDONE' } });
    expect(l.undo(undoReq(c.entry.entryId))).toMatchObject({ ok: true, replayed: true, cashBalanceCents: 5000 });
    expect(code(l.undo(undoReq(c.entry.entryId, 'key-undo-00002')))).toBe('ENTRY_ALREADY_UNDONE');
    const d2 = draft({ draftId: 'draft-0002', amountCents: 100 });
    const c2 = confirmed(l, d2, 'key-confirm-0002');
    expect(code(l.undo(undoReq(c2.entry.entryId, 'key-undo-00001')))).toBe('IDEMPOTENCY_CONFLICT');
    expect(l.cashBalanceCents).toBe(4900);
    expect(code(l.undo(undoReq('nope-entry', 'key-undo-00008')))).toBe('ENTRY_NOT_FOUND');
    expect(code(l.undo(undoReq(c.entry.entryId, 'bad', {})))).toBe('INVALID_IDEMPOTENCY_KEY');
    expect(code(l.undo(undoReq(c.entry.entryId, 'key-undo-00009', { reason: 'OTHER' })))).toBe('INVALID_REQUEST');
    expect(l.undo(undoReq(c2.entry.entryId, 'key-undo-00003', { reason: 'USER_UNDO' })).ok).toBe(true);
  });

  it('undo is compensating: original DEBIT record untouched, REVERSAL appended', () => {
    const l = mk();
    const c = confirmed(l);
    l.undo(undoReq(c.entry.entryId));
    expect(l.journal().map((r) => r.kind)).toEqual(['DEBIT', 'REVERSAL']);
    expect(l.journal()[0]).toMatchObject({ amountCents: 1850, idempotencyKey: 'key-confirm-0001' });
    expect(l.journal()[1]).toMatchObject({ amountCents: 1850, idempotencyKey: 'key-undo-00001' });
    expect(l.listEntries()[0]).toMatchObject({ status: 'UNDONE' });
    expect(l.cashSpendByCategoryCents()).toEqual({});
  });
});

describe('M4 funds and integer boundaries', () => {
  it('spend exactly the balance succeeds, one cent more fails, nothing mutated', () => {
    const l = mk();
    expect(code(l.preview(draft({ amountCents: 5001 })))).toBe('INSUFFICIENT_CASH');
    l.stageDraft(draft({ amountCents: 5000 }));
    expect(code(l.stageDraft(draft({ draftId: 'd-over', amountCents: 5001 })))).toBe('INSUFFICIENT_CASH');
    const r = l.confirm(confirmReq(draft({ amountCents: 5000 })));
    expect(r).toMatchObject({ ok: true, cashBalanceCents: 0 });
    expect(code(l.preview(draft({ draftId: 'd2', amountCents: 1 })))).toBe('INSUFFICIENT_CASH');
  });

  it('insufficient cash at confirm time (balance consumed after staging) is refused, key reusable later', () => {
    const l = mk();
    const a = draft({ draftId: 'draft-a', amountCents: 3000 });
    const b = draft({ draftId: 'draft-b', amountCents: 3000 });
    l.stageDraft(a);
    l.stageDraft(b);
    expect(l.confirm(confirmReq(a, 'key-confirm-000a')).ok).toBe(true);
    expect(code(l.confirm(confirmReq(b, 'key-confirm-000b')))).toBe('INSUFFICIENT_CASH');
    const u = l.undo(undoReq('cash-entry-0001'));
    expect(u.ok).toBe(true);
    expect(l.confirm(confirmReq(b, 'key-confirm-000b')).ok).toBe(true);
  });

  it('rejects floats, NaN, Infinity, unsafe and non-numeric amounts', () => {
    const l = mk();
    for (const amountCents of [0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, 1e21, '100', null]) {
      expect(code(l.preview(draft({ amountCents })))).toBe('INVALID_REQUEST');
    }
  });

  it('MAX_SAFE_INTEGER balance: spend all works; cap overflow guarded', () => {
    const big: BudgetSnapshot = {
      ...structuredClone(base),
      accounts: base.accounts.map((a) => (a.type === 'CASH_EUR' ? { ...a, balanceCents: Number.MAX_SAFE_INTEGER } : a)),
      categoryCaps: base.categoryCaps.map((c) => (c.categoryId === 'groceries' ? { ...c, spentCents: 10 } : c)),
    };
    const l = mk(big);
    expect(code(l.preview(draft({ amountCents: Number.MAX_SAFE_INTEGER })))).toBe('AMOUNT_OVERFLOW');
    const d = draft({ amountCents: Number.MAX_SAFE_INTEGER - 10 });
    l.stageDraft(d);
    expect(l.confirm(confirmReq(d))).toMatchObject({ ok: true, cashBalanceCents: 10 });
    expect(Number.isSafeInteger(l.projectSnapshot().categoryCaps.find((c) => c.categoryId === 'groceries')!.spentCents)).toBe(true);
  });

  it('no cash account: refused', () => {
    const noCash: BudgetSnapshot = { ...structuredClone(base), accounts: base.accounts.filter((a) => a.type !== 'CASH_EUR') };
    expect(code(new CashLedger(noCash).preview(draft()))).toBe('NO_CASH_ACCOUNT');
  });
});

describe('M4 same-day operations', () => {
  it('multiple confirms and undo on one day keep exact balances and ordered journal', () => {
    const l = mk(base, ['2026-11-24T08:00:00Z', '2026-11-24T09:00:00Z', '2026-11-24T10:00:00Z', '2026-11-24T23:59:59Z']);
    const c1 = confirmed(l, draft({ draftId: 'd1', amountCents: 1000 }), 'key-confirm-0001');
    const c2 = confirmed(l, draft({ draftId: 'd2', amountCents: 2000, categoryId: 'dining' }), 'key-confirm-0002');
    expect(l.cashBalanceCents).toBe(2000);
    l.undo(undoReq(c1.entry.entryId));
    expect(l.cashBalanceCents).toBe(3000);
    expect(l.cashSpendByCategoryCents()).toEqual({ dining: 2000 });
    expect(l.journal().map((r) => [r.seq, r.kind, r.atIso.slice(0, 10)])).toEqual([[1, 'DEBIT', '2026-11-24'], [2, 'DEBIT', '2026-11-24'], [3, 'REVERSAL', '2026-11-24']]);
    expect(c2.entry.entryId).toBe('cash-entry-0002');
  });
});

describe('M4 snapshot projection', () => {
  it('reduces cash balance and raises category spend; bank, debits and ATM transfer untouched; input not mutated', () => {
    const before = structuredClone(base);
    const l = mk();
    confirmed(l);
    const p = l.projectSnapshot();
    expect(p.accounts.find((a) => a.type === 'CASH_EUR')!.balanceCents).toBe(3150);
    expect(p.accounts.find((a) => a.type === 'BANK_EUR')!.balanceCents).toBe(55000);
    expect(p.categoryCaps.find((c) => c.categoryId === 'groceries')!.spentCents).toBe(17000 + 1850);
    expect(p.postedDebits).toEqual(base.postedDebits);
    expect(p.activeHolds).toEqual(base.activeHolds);
    expect(base).toEqual(before);
    expect(Object.isFrozen(p)).toBe(true);
    expect(l.projectSnapshot()).toEqual(p); // deterministic
  });

  it('undo restores the original snapshot exactly', () => {
    const l = mk();
    const c = confirmed(l);
    l.undo(undoReq(c.entry.entryId));
    expect(l.projectSnapshot()).toEqual({ ...base, currency: 'EUR' });
  });

  it('cash spend outside the snapshot month lowers balance but not monthly caps', () => {
    const l = mk(base, ['2026-12-02T10:00:00Z']);
    confirmed(l);
    const p = l.projectSnapshot();
    expect(p.accounts.find((a) => a.type === 'CASH_EUR')!.balanceCents).toBe(3150);
    expect(p.categoryCaps).toEqual(base.categoryCaps);
  });

  it('spend summary: own ATM transfer never counted, cash spend added once, with existing posted debits', () => {
    const l = mk();
    const plain = l.projectSpendSummary();
    expect(plain).toMatchObject({ totalNonTransferSpendCents: 36500, bankSpendCents: 36500, cashSpendCents: 0, totalOwnTransferVolumeCents: 10000 });
    confirmed(l);
    const s = l.projectSpendSummary();
    expect(s.totalNonTransferSpendCents).toBe(36500 + 1850);
    expect(s.totalOwnTransferVolumeCents).toBe(10000);
    expect(s.spendByCategoryCents.groceries).toBe(1850);
    expect(s.spendByCategoryCents.transfer).toBeUndefined();
    // the ATM debit (10000, already inside the 5000 cash balance) is not re-added to cash either
    expect(l.cashBalanceCents).toBe(5000 - 1850);
    expect(l.projectSnapshot().postedDebits.filter((d) => d.isOwnTransfer)).toHaveLength(1);
  });

  it('a ledger-created own-transfer is impossible: ledger never writes postedDebits', () => {
    const l = mk();
    confirmed(l);
    expect(l.projectSnapshot().postedDebits).toHaveLength(base.postedDebits.length);
  });
});

describe('M4 effect on checkout (read-only consumer)', () => {
  it('confirmed cash spend lowers spendable; undo restores the verdict', () => {
    const intent = { transcript: 'Groceries 15 euros', requestId: 'r1', nowIso: NOW };
    expect(runCheckout(base, intent).decision).toBe('YES'); // safe-to-spend 5000
    const l = mk();
    const c = confirmed(l, draft({ amountCents: 4000 }));
    const after = runCheckout(l.projectSnapshot(), intent);
    expect(after.decision).not.toBe('YES');
    expect(after.verdict?.amountCents).toBe(1500);
    l.undo(undoReq(c.entry.entryId));
    expect(runCheckout(l.projectSnapshot(), intent)).toEqual(runCheckout(base, intent));
  });

  it('checkout never imports the cash ledger (no writes from checkout)', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const dir = path.resolve(__dirname, '../src/checkout');
    for (const f of fs.readdirSync(dir)) {
      expect(fs.readFileSync(path.join(dir, f), 'utf8')).not.toMatch(/\.\.\/cash/);
    }
  });
});

describe('M4 hardening regressions', () => {
  it('Object.prototype-named categories keep exact integer-cent math', () => {
    for (const cat of ['toString', 'constructor', '__proto__']) {
      const withCap: BudgetSnapshot = {
        ...structuredClone(base),
        categoryCaps: [...base.categoryCaps, { categoryId: cat, label: 'Odd', monthlyLimitCents: 10000, spentCents: 200 }],
      };
      const l = mk(withCap);
      expect(() => l.projectSnapshot()).not.toThrow();
      const d = draft({ categoryId: cat, amountCents: 100 });
      confirmed(l, d);
      const by = l.cashSpendByCategoryCents();
      expect(Object.hasOwn(by, cat)).toBe(true);
      expect(Object.getOwnPropertyDescriptor(by, cat)?.value).toBe(100);
      const cap = l.projectSnapshot().categoryCaps.find((c) => c.categoryId === cat)!;
      expect(cap.spentCents).toBe(300);
      const sum = l.projectSpendSummary();
      expect(sum.cashSpendCents).toBe(100);
      expect(typeof sum.totalNonTransferSpendCents).toBe('number');
      expect(sum.totalNonTransferSpendCents).toBe(l.projectSpendSummary(base).bankSpendCents + 100);
      expect(Object.getOwnPropertyDescriptor(sum.spendByCategoryCents, cat)?.value).toBe(100);
    }
  });

  it('same-key confirm replay after undo reports UNDONE without re-debit or journal append', () => {
    const l = mk();
    const d = draft({ amountCents: 1000 });
    const c = confirmed(l, d);
    expect(l.undo(undoReq(c.entry.entryId)).ok).toBe(true);
    const journalLen = l.journal().length;
    const r = l.confirm(confirmReq(d));
    expect(r).toMatchObject({ ok: true, replayed: true, entry: { status: 'UNDONE' }, cashBalanceCents: 5000 });
    expect(l.cashBalanceCents).toBe(5000);
    expect(l.journal()).toHaveLength(journalLen);
  });

  it('projectSpendSummary: overlapping dining category sums, excludes ATM transfer, restores after undo', () => {
    const l = mk();
    const before = l.projectSpendSummary();
    const bankDining = before.spendByCategoryCents['dining'] as number;
    expect(bankDining).toBeGreaterThanOrEqual(1500);
    const c = confirmed(l, draft({ categoryId: 'dining', amountCents: 700 }));
    const during = l.projectSpendSummary();
    expect(during.spendByCategoryCents['dining']).toBe(bankDining + 700);
    expect(during.totalNonTransferSpendCents).toBe(before.totalNonTransferSpendCents + 700);
    expect(during.totalOwnTransferVolumeCents).toBe(before.totalOwnTransferVolumeCents);
    expect(during.totalOwnTransferVolumeCents).toBeGreaterThanOrEqual(10000);
    l.undo(undoReq(c.entry.entryId));
    expect(l.projectSpendSummary()).toEqual(before);
  });

  it('cashAccountId on a BANK_EUR account is refused; projection never mutates BANK_EUR', () => {
    const bankId = base.accounts.find((a) => a.type === 'BANK_EUR')!.id;
    const l = new CashLedger(base, { cashAccountId: bankId, now: () => NOW });
    expect(code(l.preview(draft()))).toBe('NO_CASH_ACCOUNT');
    expect(l.projectSnapshot()).toEqual({ ...base, currency: 'EUR' });

    // Real cash ledger projecting onto a foreign snapshot whose same id is a BANK_EUR account.
    const cashL = mk();
    confirmed(cashL, draft({ amountCents: 1000 }));
    const cashId = base.accounts.find((a) => a.type === 'CASH_EUR')!.id;
    const foreign: BudgetSnapshot = {
      ...structuredClone(base),
      accounts: base.accounts.map((a) => (a.type === 'CASH_EUR' ? { ...a, type: 'BANK_EUR' as const } : { ...a })),
    };
    const out = cashL.projectSnapshot(foreign);
    expect(out.accounts.find((a) => a.id === cashId)?.balanceCents).toBe(foreign.accounts.find((a) => a.id === cashId)?.balanceCents);
    expect(out.accounts.filter((a) => a.type === 'BANK_EUR').map((a) => a.balanceCents)).toEqual(
      foreign.accounts.filter((a) => a.type === 'BANK_EUR').map((a) => a.balanceCents),
    );
  });
});
