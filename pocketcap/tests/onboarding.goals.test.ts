/** Onboarding multi-goal writer: atomic batch, stable ids on retry/Back, unrelated goals kept, sample placeholder replaced. */
import { describe, expect, it } from 'vitest';
import { evaluatePurchase } from '../src/engine/index.ts';
import { createOnboardingGoalWriter, onboardingGoalDefaults } from '../src/onboarding/goals.ts';
import { SyntheticSessionState } from '../src/shell/index.ts';
import type { PurchaseIntent } from '../src/contracts/index.ts';

const row = (rowId: number, goalName: string, goalTargetText: string, savedId?: string) => ({ rowId, goalName, goalTargetText, ...(savedId ? { savedId } : {}) });
const names = (s: SyntheticSessionState) => s.getSetup().protectedGoals.map((g) => g.name);
const ids = (s: SyntheticSessionState) => s.getSetup().protectedGoals.map((g) => g.id);

describe('onboarding goal writer', () => {
  it('saves three goals at once, drops the untouched sample goal, and the engine sums them', () => {
    const s = new SyntheticSessionState();
    const write = createOnboardingGoalWriter(s);
    const intent = (c: number): PurchaseIntent => ({ schemaVersion: '1', intentId: 'i', amountCents: c, currency: 'EUR', categoryId: 'shopping', categoryConfidence: 'HIGH', locale: 'en', requestedAtIso: s.nowIso() });
    const before = evaluatePurchase(s.snapshot(), intent(100));
    expect(write({ paydayDate: '', goals: [row(1, 'Trip', '1000'), row(2, 'Bike', '200'), row(3, 'Desk', '300')] })).toBeNull();
    expect(names(s)).toEqual(['Trip', 'Bike', 'Desk']);
    expect(new Set(ids(s)).size).toBe(3);
    const after = evaluatePurchase(s.snapshot(), intent(100));
    expect(after.safeBeforeCents).toBeLessThanOrEqual(before.safeBeforeCents);
  });

  it('keeps the sample reserve allocated (safe cents and YES/NO unchanged) and rejects targets below it', () => {
    const s = new SyntheticSessionState();
    const write = createOnboardingGoalWriter(s);
    const alloc = () => s.getSetup().protectedGoals.reduce((n, g) => n + g.allocatedCents, 0);
    const intent = (c: number): PurchaseIntent => ({ schemaVersion: '1', intentId: 'i', amountCents: c, currency: 'EUR', categoryId: 'shopping', categoryConfidence: 'HIGH', locale: 'en', requestedAtIso: s.nowIso() });
    const reserve = alloc();
    expect(reserve).toBeGreaterThan(0);
    const small = evaluatePurchase(s.snapshot(), intent(100));
    const big = evaluatePurchase(s.snapshot(), intent(10_000_000));
    const before = s.getSetup();
    expect(write({ paydayDate: '', goals: [row(1, 'Trip', '1')] })).toEqual({ message: 'The goal amount cannot be less than what is already saved.', rowId: 1 });
    expect(s.getSetup()).toBe(before);
    expect(write({ paydayDate: '', goals: [row(1, 'Trip', '100000'), row(2, 'Bike', '5')] })).toBeNull();
    expect(alloc()).toBe(reserve);
    expect(s.getSetup().protectedGoals.map((g) => g.allocatedCents)).toEqual([reserve, 0]);
    const small2 = evaluatePurchase(s.snapshot(), intent(100));
    const big2 = evaluatePurchase(s.snapshot(), intent(10_000_000));
    expect(small2.safeBeforeCents).toBe(small.safeBeforeCents);
    expect(small2.verdict).toBe(small.verdict);
    expect(big2.verdict).toBe(big.verdict);
    // Removing the goal that now holds the reserve is refused; the reserve cannot vanish.
    expect(write({ paydayDate: '', goals: [row(1, '', ''), row(2, '', '')] })).toMatchObject({ message: 'A goal that already has money saved cannot be removed.' });
    expect(alloc()).toBe(reserve);
  });

  it('a bad row saves nothing (atomic) and names the row', () => {
    const s = new SyntheticSessionState();
    const write = createOnboardingGoalWriter(s);
    const before = s.getSetup();
    expect(write({ paydayDate: '', goals: [row(1, 'Trip', '100'), row(2, 'Bike', 'abc')] })).toMatchObject({ rowId: 2 });
    expect(write({ paydayDate: '', goals: [row(1, 'Trip', '100'), row(2, 'Bike', '')] })).toMatchObject({ rowId: 2 });
    expect(write({ paydayDate: '2000-01-01', goals: [row(1, 'Trip', '100')] })).toMatchObject({ message: 'Choose a payday after today.' });
    expect(s.getSetup()).toBe(before);
  });

  it('retry and Back never duplicate rows; a removed row is deleted; unrelated goals are kept', () => {
    const s = new SyntheticSessionState();
    const keep = { id: 'goal-mine', name: 'Mine', targetCents: 5000, allocatedCents: 100, dueAtIso: s.getSetup().nextPaydayIso, protected: true };
    s.replaceSetup({ ...s.getSetup(), protectedGoals: [keep] });
    const write = createOnboardingGoalWriter(s);
    expect(write({ paydayDate: '', goals: [row(1, 'Trip', '100'), row(2, 'Bike', '200')] })).toBeNull();
    expect(write({ paydayDate: '', goals: [row(1, 'Trip', '100'), row(2, 'Bike', '250')] })).toBeNull();
    expect(names(s)).toEqual(['Mine', 'Trip', 'Bike']);
    expect(s.getSetup().protectedGoals[2]?.targetCents).toBe(25000);
    expect(write({ paydayDate: '', goals: [row(1, 'Trip', '100'), row(3, '', '')] })).toBeNull();
    expect(names(s)).toEqual(['Mine', 'Trip']);
  });

  it('after Change/reload the saved goals fill the rows again and saving edits them in place', () => {
    const s = new SyntheticSessionState();
    createOnboardingGoalWriter(s)({ paydayDate: '', goals: [row(1, 'Trip', '1000'), row(2, 'Bike', '200')] });
    const d = onboardingGoalDefaults(s);
    expect(d.rows.map((r) => r.goalName)).toEqual(['Trip', 'Bike']);
    const fresh = createOnboardingGoalWriter(s);
    expect(fresh({ paydayDate: '', goals: d.rows.map((r, i) => row(10 + i, r.goalName, r.goalTargetText, r.savedId)).concat(row(20, 'Desk', '5')) })).toBeNull();
    expect(names(s)).toEqual(['Trip', 'Bike', 'Desk']);
    expect(new Set(ids(s)).size).toBe(3);
  });

  it('nothing typed changes nothing; the sample goal stays', () => {
    const s = new SyntheticSessionState();
    const before = s.getSetup();
    expect(createOnboardingGoalWriter(s)({ paydayDate: '', goals: [row(1, '', '')] })).toBeNull();
    expect(s.getSetup()).toBe(before);
  });
});
