/**
 * Onboarding goal creation: a goal typed on a profile that has none is validated, saved through
 * the same phone controller + session path Settings uses, kept by the encrypted store, and
 * protected by the engine exactly like a sample goal. No DOM, no network.
 */
import { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AppPersistence, STORAGE_KEY, collectSaved, restoreSaved } from '../src/app/persistence.ts';
import { SecureStore, type CryptoLike, type KeyStore, type StorageLike } from '../src/app/secureStore.ts';
import { evaluatePurchase } from '../src/engine/index.ts';
import { PhoneController, SessionPhonePort } from '../src/phone/index.ts';
import { SyntheticSessionState } from '../src/shell/index.ts';
import { validateBudgetSnapshot, type PurchaseIntent } from '../src/contracts/index.ts';
import { COPY } from '../src/onboarding/model.ts';

function noGoalSession() {
  const state = new SyntheticSessionState();
  const setup = state.getSetup();
  expect(state.replaceSetup({ ...structuredClone(setup), protectedGoals: [] }).ok).toBe(true);
  let n = 0;
  const phone = new PhoneController(new SessionPhonePort(state), { now: () => state.nowIso(), newId: () => `d-${(n += 1)}` });
  return { state, phone };
}

const form = (extra: Record<string, string>) => ({ bankBalanceText: '600', paydayDate: '2026-12-01', ...extra });

function intent(amountCents: number): PurchaseIntent {
  return {
    schemaVersion: '1',
    intentId: 'intent-goal',
    amountCents,
    currency: 'EUR',
    categoryId: 'shopping',
    categoryConfidence: 'HIGH',
    locale: 'en',
    requestedAtIso: '2026-11-24T18:05:00Z',
  };
}

describe('onboarding goal creation on a profile with no goal', () => {
  it('saves a typed goal (valid snapshot, protected, saved so far 0)', async () => {
    const { state, phone } = noGoalSession();
    await phone.load();
    expect(state.snapshot().protectedGoals).toHaveLength(0);
    expect(await phone.saveProfile(form({ goalName: ' Weekend trip ', goalTargetText: '600' }))).toBe(true);
    const goals = state.snapshot().protectedGoals;
    expect(goals).toHaveLength(1);
    expect(goals[0]).toMatchObject({ name: 'Weekend trip', targetCents: 60000, allocatedCents: 0, protected: true });
    expect(() => validateBudgetSnapshot(state.snapshot())).not.toThrow();
  });

  it('refuses half a goal and saves nothing', async () => {
    const { state, phone } = noGoalSession();
    await phone.load();
    expect(await phone.saveProfile(form({ goalName: 'Weekend trip' }))).toBe(false);
    expect(await phone.saveProfile(form({ goalTargetText: '600' }))).toBe(false);
    expect(await phone.saveProfile(form({ goalName: 'x', goalTargetText: 'abc' }))).toBe(false);
    expect(phone.getState().ops.profile).toMatchObject({ kind: 'FAILED' });
    expect(state.snapshot().protectedGoals).toHaveLength(0);
    // No goal typed at all is still fine and creates nothing.
    expect(await phone.saveProfile(form({}))).toBe(true);
    expect(state.snapshot().protectedGoals).toHaveLength(0);
  });

  it('the onboarding step asks for both inline and never calls save for a half goal', async () => {
    const fs = await import('node:fs');
    const view = fs.readFileSync(new URL('../src/onboarding/view.ts', import.meta.url), 'utf8');
    expect(view).toContain("(goalName === '') !== (goalTargetText === '')");
    expect(view).toContain('Enter both a goal name and an amount, or tap Not now.');
    expect(view.indexOf("(goalName === '') !== (goalTargetText === '')")).toBeLessThan(view.indexOf('.onPaydayGoal({ paydayDate'));
  });

  it('survives the encrypted store round trip', async () => {
    const { state, phone } = noGoalSession();
    await phone.load();
    expect(await phone.saveProfile(form({ goalName: 'Weekend trip', goalTargetText: '600' }))).toBe(true);
    const map = new Map<string, string>();
    const storage: StorageLike = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
    let key: CryptoKey | null = null;
    const keys: KeyStore = { get: async () => key, put: async (k: CryptoKey) => void (key = k), delete: async () => void (key = null) } as unknown as KeyStore;
    const crypto = webcrypto as unknown as CryptoLike;
    const ONB = { source: 'wallet', chain: 'base', skipped: false } as const;
    const p = new AppPersistence(new SecureStore({ storage, keys, crypto }), () => collectSaved(state, ONB), { delayMs: 0 });
    await p.load();
    p.schedule();
    await p.flush();
    expect(map.get(STORAGE_KEY)).not.toContain('Weekend trip');
    const reopened = new AppPersistence(new SecureStore({ storage, keys, crypto }), () => {
      throw new Error('unused');
    });
    const loaded = (await reopened.load()).app;
    expect(loaded).not.toBeNull();
    const next = new SyntheticSessionState();
    expect(next.replaceSetup({ ...structuredClone(next.getSetup()), protectedGoals: [] }).ok).toBe(true);
    expect(restoreSaved(next, loaded!)).toBe(true);
    expect(next.snapshot().protectedGoals).toEqual(state.snapshot().protectedGoals);
    expect(next.snapshot().protectedGoals[0]?.name).toBe('Weekend trip');
  });

  it('the engine protects the created goal like a sample goal', async () => {
    const { state, phone } = noGoalSession();
    await phone.load();
    expect(await phone.saveProfile(form({}))).toBe(true);
    const before = evaluatePurchase(state.snapshot(), intent(1000));
    expect(await phone.saveProfile(form({ goalName: 'Weekend trip', goalTargetText: '600', goalSavedText: '300' }))).toBe(true);
    const after = evaluatePurchase(state.snapshot(), intent(1000));
    expect(after.safeBeforeCents).toBe(before.safeBeforeCents - 30000);
    // Spending into the goal floor is reported against the created goal, by name.
    const into = evaluatePurchase(state.snapshot(), intent(after.safeBeforeCents + 1000));
    expect(into.verdict).toBe('NO');
    expect(into.reasonCode).toBe('GOAL_AT_RISK');
    expect(into.affectedGoalName).toBe('Weekend trip');
    expect(into.goalImpactCents).toBeLessThan(0);
  });

  it('per-field limit placeholders are realistic examples', () => {
    expect([COPY.limitPlaceholderGroceries, COPY.limitPlaceholderDining, COPY.limitPlaceholderTransport, COPY.limitPlaceholderEntertainment, COPY.limitPlaceholderShopping]).toEqual([
      'e.g. 300',
      'e.g. 150',
      'e.g. 80',
      'e.g. 60',
      'e.g. 200',
    ]);
  });
});
