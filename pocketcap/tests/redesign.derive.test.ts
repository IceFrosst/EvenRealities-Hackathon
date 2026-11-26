import { describe, expect, it } from 'vitest';
import { SyntheticSessionState } from '../src/shell/sessionState.ts';
import { SessionPhonePort } from '../src/phone/sessionPort.ts';
import { PhoneController } from '../src/phone/controller.ts';
import { runCheckout } from '../src/checkout/index.ts';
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
