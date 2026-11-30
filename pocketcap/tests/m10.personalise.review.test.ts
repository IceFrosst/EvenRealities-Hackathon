/**
 * Review fix card of "personalise by voice": grounded spans, purchase phrases that must not be claimed, and the full
 * value (amount or date) always on the PROPOSED and DONE cards.
 */
import { describe, expect, it } from 'vitest';
import { SyntheticSessionState } from '../src/shell/index.ts';
import { buildG2CardViewModel } from '../src/shell/layout576x288.ts';
import { MAX_AMOUNT_CENTS } from '../src/checkout/parse.ts';
import {
  PERSONALISE_ALLOWED_CATEGORY_IDS,
  appliedCard,
  buildProposal,
  claimsPersonalise,
  compact,
  parseLocally,
  proposedCard,
  shortDate,
  validatePersonalise,
  type PersonaliseAnswer,
  type ResolvedChange,
} from '../src/personalise/index.ts';

const NOW = '2026-11-24T18:05:00Z';
const ans = (a: Partial<PersonaliseAnswer> & Pick<PersonaliseAnswer, 'action'>): PersonaliseAnswer => ({
  categoryId: null, goalSpan: null, amountCents: null, amountSpan: null, month: null, day: null, dateSpan: null, ...a,
});
const ctx = (transcript: string) => ({ transcript, home: 'EUR' as const, allowedCategoryIds: PERSONALISE_ALLOWED_CATEGORY_IDS });
const PCTX = { home: 'EUR' as const, categories: PERSONALISE_ALLOWED_CATEGORY_IDS.map((categoryId) => ({ categoryId })) };

describe('validator: spans stand once, on word boundaries', () => {
  it('a date span inside the amount cannot change the amount (1500 euros by June 1, span "1")', () => {
    const r = validatePersonalise(
      ans({ action: 'ADD_GOAL', goalSpan: 'bike', amountCents: 50000, amountSpan: '500 euros', month: 6, day: 1, dateSpan: '1' }),
      ctx('add a goal bike 1500 euros by June 1'),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(['UNGROUNDED_AMOUNT', 'DATE_MISMATCH']).toContain(r.reason);
  });

  it('2500 euros by the 2nd with span "2" is refused', () => {
    const r = validatePersonalise(
      ans({ action: 'ADD_GOAL', goalSpan: 'bike', amountCents: 50000, amountSpan: '500 euros', month: null, day: 2, dateSpan: '2' }),
      ctx('add a goal bike 2500 euros by the 2nd'),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(['UNGROUNDED_AMOUNT', 'DATE_MISMATCH']).toContain(r.reason);
  });

  it('an amount span inside a longer number is refused, the honest one passes', () => {
    const bad = validatePersonalise(ans({ action: 'SET_CATEGORY_LIMIT', categoryId: 'dining', amountCents: 20000, amountSpan: '200 euros' }), ctx('dining limit 1200 euros'));
    expect(bad.ok).toBe(false);
    const good = validatePersonalise(
      ans({ action: 'ADD_GOAL', goalSpan: 'bike', amountCents: 150000, amountSpan: '1500 euros', month: 6, day: 1, dateSpan: 'June 1' }),
      ctx('add a goal bike 1500 euros by June 1'),
    );
    expect(good.ok).toBe(true);
  });

  it('a span that stands twice is refused', () => {
    const r = validatePersonalise(
      ans({ action: 'SET_GOAL_DATE', month: 6, day: null, dateSpan: 'June' }),
      ctx('move my goal to June not June'),
    );
    expect(r.ok).toBe(false);
  });

  it('a second date left in the sentence is refused ("the 25th not the 5th")', () => {
    const r = validatePersonalise(ans({ action: 'SET_PAYDAY', day: 5, dateSpan: 'the 5th' }), ctx('payday is the 25th not the 5th'));
    expect(r.ok).toBe(false);
    expect(validatePersonalise(ans({ action: 'SET_PAYDAY', day: 25, dateSpan: 'the 25th' }), ctx('payday is the 25th')).ok).toBe(true);
  });
});

describe('purchase phrases are not setup changes', () => {
  const NOT = [
    'a travel cap 15 euros',
    'groceries budget pack 20 euros',
    'dining budget friendly lunch 14 euros',
    'my dining budget 30 euros tonight?',
    'my budget headphones 50 euros',
    'can I afford dinner for 60 euros given my budget',
  ];
  it.each(NOT)('does not claim "%s"', (t) => {
    expect(claimsPersonalise(t)).toBe(false);
  });
  it.each(NOT.slice(0, 4))('the grammar returns null for "%s"', (t) => {
    expect(parseLocally(t, PCTX)).toBeNull();
  });
  it.each([
    'dining limit 200 euros',
    'dining limit 200 euros please',
    'groceries budget is 250',
    'my groceries budget is 250',
    'raise my dining limit to 200 euros',
    'set my transport cap to 80 euros',
    'payday is the 25th',
    'my goal is 800 euros',
  ])('still claims "%s"', (t) => {
    expect(claimsPersonalise(t)).toBe(true);
  });
  it('the grammar refuses and / twice / for <month> and "and" in a pause', () => {
    for (const t of ['dining limit 200 euros twice', 'set my dining limit to 200 euros for june', 'set my dining limit to 200 euros and my transport limit to 50 euros', 'pause my laptop goal and my bike goal']) {
      expect(parseLocally(t, PCTX), t).toBeNull();
    }
    expect(parseLocally('dining limit 200 euros', PCTX)).not.toBeNull();
    expect(parseLocally('raise my dining limit to 200 euros', PCTX)).not.toBeNull();
    expect(parseLocally('pause my laptop goal', PCTX)).not.toBeNull();
  });
});

describe('cards: the full value is always on the headline', () => {
  const base = new SyntheticSessionState().getSetup();
  const headline = (text: string): string =>
    buildG2CardViewModel({ locale: 'en', dataMode: 'SYNTHETIC_SESSION', categoryLabel: text, reasonLine: 'x', actionHint: 'y' }).headlineLine;
  const proposal = (facts: ResolvedChange['facts']) => buildProposal({ facts, next: base }, base, NOW);
  const NAME = 'Entertainmentxx'.slice(0, 14);

  it('14-character names with amounts up to MAX_AMOUNT_CENTS (all kinds)', () => {
    for (const cents of [1, 1234, 100_000, 12_345_678, MAX_AMOUNT_CENTS]) {
      const m = compact(cents, 'EUR');
      for (const p of [
        proposal({ kind: 'LIMIT', label: NAME, oldCents: null, newCents: cents }),
        proposal({ kind: 'GOAL_TARGET', name: NAME, oldCents: 1, newCents: cents }),
        proposal({ kind: 'ADD_GOAL', name: NAME, targetCents: cents, dueIso: '2027-05-05T00:00:00Z' }),
      ]) {
        for (const h of [headline(proposedCard(p).headline), headline(appliedCard(p).headline)]) {
          expect(h, h).toContain(m);
          expect(h).not.toContain('…' + m);
        }
      }
    }
  });

  it('every date, with 14-character goal names', () => {
    for (let d = 0; d < 366; d += 1) {
      const iso = new Date(Date.UTC(2028, 0, 1 + d)).toISOString();
      const sd = shortDate(iso);
      for (const p of [
        proposal({ kind: 'GOAL_DATE', name: 'Emergency funds', oldIso: '2027-01-01T00:00:00Z', newIso: iso }),
        proposal({ kind: 'ADD_GOAL', name: 'Emergency funds', targetCents: 1_000_000, dueIso: iso }),
      ]) {
        if (p.action === 'SET_GOAL_DATE') {
          expect(headline(proposedCard(p).headline)).toContain(sd);
          expect(headline(appliedCard(p).headline)).toContain(sd);
        } else {
          expect(headline(proposedCard(p).headline)).toContain('€10000');
        }
      }
      const pay = proposal({ kind: 'PAYDAY', oldIso: '2027-01-01T00:00:00Z', newIso: iso });
      expect(headline(proposedCard(pay).headline)).toContain(sd);
    }
  });

  it('wide-character names still leave the value whole', () => {
    const p = proposal({ kind: 'LIMIT', label: '旅行旅行旅行旅行旅行旅行旅行', oldCents: null, newCents: MAX_AMOUNT_CENTS });
    expect(headline(proposedCard(p).headline)).toContain(compact(MAX_AMOUNT_CENTS, 'EUR'));
  });
});
