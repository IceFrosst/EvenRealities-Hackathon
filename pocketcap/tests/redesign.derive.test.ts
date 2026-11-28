import { describe, expect, it } from 'vitest';
import { SyntheticSessionState } from '../src/shell/sessionState.ts';
import { SessionPhonePort } from '../src/phone/sessionPort.ts';
import { PhoneController } from '../src/phone/controller.ts';
import { runCheckout } from '../src/checkout/index.ts';
import type { CashEntry } from '../src/contracts/index.ts';
import type { CardSpending, SpendingRow } from '../src/sources/etherfiSpending.ts';
import {
  buildMonthlySummary,
  deriveBillsOutlook,
  deriveCategoryItems,
  deriveCategoryPace,
  deriveCategoryShares,
  deriveDailyAllowance,
  deriveDailySpend,
  deriveLimitPace,
  deriveSafeBreakdown,
  deriveSafeToSpend,
  deriveWeekSpend,
} from '../src/phone/derive.ts';

describe('Redesign pure derivations', () => {
  it('derives daily allowance and safe-to-spend breakdown that reconciles to exact safe cents', () => {
    const state = new SyntheticSessionState();
    const snap = state.snapshot();
    const now = state.nowIso();
    const safe = deriveSafeToSpend(snap, now);
    const daily = deriveDailyAllowance(safe);
    expect(daily).toBe(Math.floor(safe.safeCents / Math.max(1, safe.daysToPayday)));

    const b = deriveSafeBreakdown(snap, now);
    expect(b.safeCents).toBe(safe.safeCents);
    const sum = b.liquidityCents - b.billsBeforePaydayCents - b.holdsCents - b.protectedGoalCents + b.otherAdjustmentsCents;
    expect(sum).toBe(b.safeCents);
  });

  it('derives bills outlook with paid/to-pay split and balance after bills', () => {
    const state = new SyntheticSessionState();
    const snap = state.snapshot();
    const outlook = deriveBillsOutlook(snap, state.nowIso());
    expect(outlook.toPayCents).toBeGreaterThan(0);
    expect(outlook.balanceAfterBillsCents).toBe(outlook.liquidityCents - outlook.toPayCents);
    expect(outlook.suggestedCount).toBeGreaterThanOrEqual(0);
  });

  it('derives category shares, limit pace, daily spend, category pace, and category items', () => {
    const state = new SyntheticSessionState();
    const snap = state.snapshot();
    const now = state.nowIso();
    const summary = buildMonthlySummary(snap, []);
    const shares = deriveCategoryShares(summary);
    expect(shares.length).toBeGreaterThan(0);
    expect(shares.reduce((s, r) => s + r.cents, 0)).toBe(summary.totalSpentCents);

    const pace = deriveLimitPace(summary, now);
    expect(pace).toBeDefined();
    expect(pace!.limitCents).toBeGreaterThan(0);
    expect(pace!.daysInMonth).toBeGreaterThanOrEqual(28);

    const daily = deriveDailySpend(snap, [], null);
    expect(Array.isArray(daily.days)).toBe(true);

    const groceries = summary.rows.find((r) => r.categoryId === 'groceries')!;
    const catPace = deriveCategoryPace(groceries, summary.monthKey, now);
    expect(catPace.today).toBeGreaterThanOrEqual(1);
    expect(catPace.avgPerDayCents).toBe(Math.floor(groceries.spentCents / catPace.today));

    const items = deriveCategoryItems(snap, [], null, 'groceries');
    expect(Array.isArray(items)).toBe(true);
  });
});

describe('Home weekly expenses', () => {
  const cash = (day: string, status: CashEntry['status'] = 'POSTED'): CashEntry => ({
    schemaVersion: '1', entryId: day, draftId: day, amountCents: 250, currency: 'EUR', categoryId: 'dining',
    confirmedAtIso: `${day}T12:00:00Z`, status, idempotencyKey: day, payloadHash: 'fixture',
  });
  const row = (day: string, kind: SpendingRow['kind'], cents: number | null = 500): SpendingRow => ({
    id: day + kind, dateIso: `${day}T12:00:00Z`, merchant: 'Fixture', categoryId: 'dining', kind, cents, rawType: 'test', note: null,
  });
  const card = (rows: readonly SpendingRow[], monthKey = '2026-12'): CardSpending => ({
    monthKey, rows, notCounted: [], byCategory: {}, totalCents: 0, pendingCents: 0, unreadable: 0, incomplete: false,
    currencyNote: null, homeCurrency: 'EUR', hasExcludedSpend: false, fxMissing: false, convertedFrom: null, fxAsOfDate: null, sample: false,
  });

  it('builds the last seven days ending today, adding recorded cash but not transfers, undo, or future data', () => {
    const snapshot = new SyntheticSessionState().snapshot();
    const debits = [...snapshot.postedDebits, { id: 'transfer-in-week', amountCents: 9999, postedAtIso: '2026-11-24T10:00:00Z', categoryId: 'transfer', isOwnTransfer: true }];
    const out = deriveWeekSpend({ ...snapshot, postedDebits: debits }, [cash('2026-11-23'), cash('2026-11-24', 'UNDONE'), cash('2026-11-25')], '2026-11-24T18:00:00Z', { kind: 'sample' });
    expect(out.days.map((d) => d.day)).toEqual(['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24']);
    expect(out.days[3]).toMatchObject({ cents: 0 }); // Own transfer is not spending.
    expect(out.days[5]).toMatchObject({ cents: 1750, cashCents: 250 });
    expect(out.days[6]).toMatchObject({ cents: 0, today: true });
    expect(out.totalCents).toBe(36750);
  });

  it('shows only logged cash if the connected card feed is unavailable', () => {
    const snapshot = new SyntheticSessionState().snapshot();
    const out = deriveWeekSpend(snapshot, [cash('2026-11-24')], '2026-11-24T18:00:00Z', { kind: 'connected', card: null });
    expect(out.totalCents).toBe(250);
    expect(out.cardPartial).toBe(true);
    expect(out.days[0]).toMatchObject({ cents: 0, cardCovered: false });
  });

  it('accepts only settled readable card spend and flags the uncovered part of a cross-month week', () => {
    const snapshot = new SyntheticSessionState().snapshot();
    const rows = [row('2026-12-01', 'counted'), row('2026-12-01', 'pending'), row('2026-12-01', 'nonspending'), row('2026-12-02', 'counted', null), row('2026-12-03', 'counted')];
    const out = deriveWeekSpend(snapshot, [cash('2026-11-30'), cash('2026-12-01')], '2026-12-02T12:00:00Z', { kind: 'connected', card: card(rows) });
    expect(out.totalCents).toBe(1000);
    expect(out.days[0]).toMatchObject({ day: '2026-11-26', cents: 0, cardCovered: false });
    expect(out.days[4]).toMatchObject({ day: '2026-11-30', cents: 250, cardCovered: false });
    expect(out.days[5]).toMatchObject({ day: '2026-12-01', cents: 750, cardCovered: true });
    expect(out.days[6]).toMatchObject({ day: '2026-12-02', today: true, cents: 0 });
    expect(out.cardPartial).toBe(true);
  });
});

describe('Redesign controller mutations (wishlist remove/restore, user bills, recheckAll)', () => {
  it('adds and removes a custom recurring bill without affecting system bills', async () => {
    const state = new SyntheticSessionState();
    const controller = new PhoneController(new SessionPhonePort(state), { now: () => state.nowIso() });
    await controller.load();
    const before = controller.getState().data!.snapshot.recurringBills.length;

    const billId = await controller.addBill({
      label: 'Gym membership',
      amountText: '35',
      dueDate: state.snapshot().nextPaydayIso.slice(0, 10),
      categoryId: 'subscriptions',
    });
    expect(billId).toBeTruthy();
    const bills = controller.getState().data!.snapshot.recurringBills;
    expect(bills.length).toBe(before + 1);
    const added = bills.find((b) => b.id === billId);
    expect(added).toBeDefined();
    expect(added!.id.startsWith('bill-user-')).toBe(true);
    expect(added!.amountCents).toBe(3500);
    expect(added!.status).toBe('CONFIRMED');

    await controller.decideBill(added!.id, 'DISMISS');
    const afterDismiss = controller.getState().data!.snapshot.recurringBills;
    expect(afterDismiss.find((b) => b.id === added!.id)).toBeUndefined();
  });

  it('removes and restores a saved wishlist item and supports recheckAll', async () => {
    const state = new SyntheticSessionState();
    const port = new SessionPhonePort(state);
    const controller = new PhoneController(port, { now: () => state.nowIso() });
    const outcome = runCheckout(state.snapshot(), {
      requestId: 'req-redesign-1',
      transcript: 'headphones for 150 euros',
      locale: 'en',
      nowIso: state.nowIso(),
    });
    const saved = state.saveToWishlist(outcome, state.nowIso());
    expect(saved.status).toBe('SAVED');
    if (saved.status !== 'SAVED') throw new Error('expected SAVED');
    const itemId = saved.item.itemId;

    await controller.load();
    expect(controller.getState().data!.wishlist.some((i) => i.itemId === itemId)).toBe(true);

    await controller.recheckAll();
    expect(controller.getState().rechecks[itemId]).toBeDefined();

    const removed = await controller.removeWishlistItem(itemId);
    expect(removed.ok).toBe(true);
    expect(controller.getState().data!.wishlist.some((i) => i.itemId === itemId)).toBe(false);

    if (removed.ok) {
      const restored = await controller.restoreWishlistItem(removed.undoToken);
      expect(restored).toBe(true);
      expect(controller.getState().data!.wishlist.some((i) => i.itemId === itemId)).toBe(true);
    }
  });
});
