import { snapshotCurrency, type ProtectedGoal } from '../contracts/index.ts';
import { KEYLESS_FIXTURE_SNAPSHOT, SYNTHETIC_SESSION_SNAPSHOT } from '../engine/syntheticFixtures.ts';
import { centsToInput, dateInputToIso, parseMoneyInput } from '../phone/format.ts';
import type { SyntheticSessionState } from '../shell/sessionState.ts';

/** Goals created by this step carry this id prefix, so a later pass can find and edit them instead of duplicating them. */
export const ONBOARDING_GOAL_PREFIX = 'goal-onboarding-';

export interface OnboardingGoalRow {
  /** Unique per row for the life of the page; never reused after a row is removed. */
  readonly rowId: number;
  /** Id of an onboarding goal this row was filled from (saved earlier), if any. */
  readonly savedId?: string;
  readonly goalName: string;
  readonly goalTargetText: string;
}

export interface OnboardingPaydayGoalInput {
  readonly paydayDate: string;
  readonly goals: readonly OnboardingGoalRow[];
}

export type GoalSaveError = { readonly message: string; readonly rowId?: number };

export interface OnboardingGoalDefaults {
  readonly paydayDate: string;
  readonly rows: readonly { readonly savedId: string; readonly goalName: string; readonly goalTargetText: string }[];
}

const sampleGoals = [...KEYLESS_FIXTURE_SNAPSHOT.protectedGoals, ...SYNTHETIC_SESSION_SNAPSHOT.protectedGoals];
const untouchedSample = (goal: ProtectedGoal): boolean =>
  sampleGoals.some(
    (s) => goal.id === s.id && goal.name === s.name && goal.targetCents === s.targetCents && goal.allocatedCents === s.allocatedCents,
  );

/** Previously saved onboarding goals, to fill the step again (Change / reload) without making copies. */
export function onboardingGoalDefaults(state: SyntheticSessionState): OnboardingGoalDefaults {
  return {
    paydayDate: '',
    rows: state
      .getSetup()
      .protectedGoals.filter((g) => g.id.startsWith(ONBOARDING_GOAL_PREFIX))
      .map((g) => ({ savedId: g.id, goalName: g.name, goalTargetText: centsToInput(g.targetCents) })),
  };
}

/**
 * Validates every row first, then applies ONE setup replacement (the same validated path the encrypted
 * store follows), so a bad row saves nothing. Rows keep their goal id across Back/retry; goals this step
 * did not create are untouched; the untouched sample goal is dropped only when authored goals replace it.
 */
export function createOnboardingGoalWriter(state: SyntheticSessionState) {
  const owned = new Map<number, string>();
  return ({ paydayDate, goals }: OnboardingPaydayGoalInput): GoalSaveError | null => {
    const setup = state.getSetup();
    const due = paydayDate ? dateInputToIso(paydayDate, setup.nextPaydayIso) : setup.nextPaydayIso;
    if (due === null || (paydayDate && Date.parse(due) <= Date.parse(state.nowIso()))) {
      return { message: 'Choose a payday after today.' };
    }
    const current = new Map(setup.protectedGoals.map((g) => [g.id, g]));
    const taken = new Set(current.keys());
    const used = new Set<string>();
    const nextOwned = new Map<number, string>();
    const batch: ProtectedGoal[] = [];
    let candidate = 1;
    for (const { rowId, savedId, goalName, goalTargetText } of goals) {
      const name = goalName.trim();
      const target = goalTargetText.trim();
      if (!name && !target) continue;
      if (!name || !target) return { message: 'Enter both a goal name and an amount.', rowId };
      if (name.length > 40) return { message: 'Use 40 characters or fewer for each goal name.', rowId };
      const amount = parseMoneyInput(target, snapshotCurrency(setup));
      if (!amount.ok) return { message: 'Enter a valid goal amount greater than zero.', rowId };
      let id = owned.get(rowId) ?? (savedId !== undefined && savedId.startsWith(ONBOARDING_GOAL_PREFIX) && current.has(savedId) ? savedId : undefined);
      if (id !== undefined && used.has(id)) id = undefined;
      if (id === undefined) {
        while (taken.has(`${ONBOARDING_GOAL_PREFIX}${candidate}`)) candidate += 1;
        id = `${ONBOARDING_GOAL_PREFIX}${candidate++}`;
        taken.add(id);
      }
      used.add(id);
      const allocatedCents = current.get(id)?.allocatedCents ?? 0;
      if (allocatedCents > amount.cents) return { message: 'The goal amount cannot be less than what is already saved.', rowId };
      batch.push({ id, name, targetCents: amount.cents, allocatedCents, dueAtIso: due, protected: true });
      nextOwned.set(rowId, id);
    }
    const hadOnboardingGoals = setup.protectedGoals.some((g) => g.id.startsWith(ONBOARDING_GOAL_PREFIX));
    // Nothing typed and nothing of ours to change: leave every goal (and the payday) as it is.
    if (batch.length === 0 && !hadOnboardingGoals && !paydayDate) return null;
    const kept = setup.protectedGoals.filter(
      (g) => !g.id.startsWith(ONBOARDING_GOAL_PREFIX) && (batch.length === 0 || !untouchedSample(g)),
    );
    // Money already set aside is never lost or invented: what the dropped sample goal (or a removed onboarding goal)
    // held moves onto the first authored goal, so safe-to-spend is unchanged. If no authored goal remains, removal
    // of a goal that holds money is refused.
    const keptIds = new Set(kept.map((g) => g.id));
    const batchIds = new Set(batch.map((g) => g.id));
    const released = setup.protectedGoals
      .filter((g) => !keptIds.has(g.id) && !batchIds.has(g.id))
      .reduce((sum, g) => sum + g.allocatedCents, 0);
    const first = batch[0];
    if (released > 0) {
      if (!first) return { message: 'A goal that already has money saved cannot be removed.' };
      const moved = first.allocatedCents + released;
      if (moved > first.targetCents) return { message: 'The goal amount cannot be less than what is already saved.', rowId: [...nextOwned].find(([, id]) => id === first.id)?.[0] as number };
      batch[0] = { ...first, allocatedCents: moved };
    }
    const protectedGoals = [...kept, ...batch];
    const total = protectedGoals.reduce((sum, g) => sum + BigInt(g.targetCents), 0n);
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) return { message: 'The combined goal amounts are too large.' };
    const result = state.replaceSetup({ ...setup, nextPaydayIso: due, protectedGoals });
    if (!result.ok) return { message: result.message };
    for (const [row, id] of nextOwned) owned.set(row, id);
    return null;
  };
}
