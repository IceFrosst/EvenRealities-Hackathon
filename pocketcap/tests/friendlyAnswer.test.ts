import { describe, expect, it } from 'vitest';
import { friendlyAnswer, friendlyHeadline } from '../src/app/friendlyAnswer.ts';
import type { VerifiedFactsPayload } from '../src/contracts/index.ts';

const base: VerifiedFactsPayload = {
  verdict: 'NO', reasonCode: 'GOAL_AT_RISK', amountCents: 60000, currency: 'EUR', categoryId: 'electronics',
  safeBeforeCents: 15000, safeAfterCents: -45000, preExistingShortfallCents: 0, projectedShortfallCents: 0,
  goalImpactCents: 45000, dataMode: 'SYNTHETIC_SESSION',
};

describe('friendly phone-card answer', () => {
  it('softens the headline', () => {
    expect(friendlyHeadline('NO')).toBe('Better to wait');
    expect(friendlyHeadline('YES')).toBe('Yes, you can');
  });
  it('goal at risk: coherent, with the free amount and the goal impact', () => {
    const t = friendlyAnswer(base);
    expect(t).toContain('€150.00 free to spend before payday');
    expect(t).toContain('€600.00 on electronics');
    expect(t).toContain('€450.00 into the money you’re setting aside for your goal');
    expect(t).not.toMatch(/\bNO\b/);
  });
  it('goal at risk beyond the goal: the numbers add up (free + goal + bills short = price)', () => {
    const t = friendlyAnswer({ ...base, safeBeforeCents: 5000, safeAfterCents: -55000, projectedShortfallCents: 55000, goalImpactCents: -45000 });
    expect(t).toBe('You have €50.00 free to spend before payday, so €600.00 on electronics would use up all €450.00 you’re setting aside for your goal and still leave you €100.00 short for bills. If it can wait, save it for later and check again after payday.');
  });
  it('every reason code yields text that carries the amount', () => {
    for (const reasonCode of ['WITHIN_SAFE_SPEND', 'GOAL_AT_RISK', 'EXISTING_SHORTFALL_WORSENED', 'NEW_SHORTFALL', 'CATEGORY_CAP_EXCEEDED', 'AMBIGUOUS_INPUT', 'UNCERTAIN_DATA'] as const) {
      const t = friendlyAnswer({ ...base, reasonCode, safeAfterCents: 2000, projectedShortfallCents: 3000, preExistingShortfallCents: 1000 });
      expect(t.length, reasonCode).toBeGreaterThan(40);
      expect(t, reasonCode).toMatch(/€/);
    }
  });
});
