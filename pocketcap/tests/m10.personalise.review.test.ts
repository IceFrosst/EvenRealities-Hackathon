/**
 * Review fix card of "personalise by voice": grounded spans, purchase phrases that must not be claimed, and the full
 * value (amount or date) always on the PROPOSED and DONE cards.
 */
import { describe, expect, it } from 'vitest';
import { SyntheticSessionState } from '../src/shell/index.ts';
import { buildG2CardViewModel } from '../src/shell/layout576x288.ts';
import { lens10, say10, tick, TAP } from './helpers/m10Lens.ts';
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

describe('re-review: purchase questions, "at", "for now"', () => {
  it.each([
    'will this fit my groceries budget 20 euros',
    'does this fit in my dining budget 30 euros',
    'is this within my dining budget 30 euros',
    'should I use my dining budget 30 euros',
    'over my dining budget 30 euros',
    'dining budget 30 euros?',
    'dining budget 30 euros?!',
    'my dining budget 30 euros? please',
  ])('"%s" is not claimed and not parsed', (t) => {
    expect(claimsPersonalise(t)).toBe(false);
    expect(parseLocally(t, PCTX)).toBeNull();
  });
  it('plain verbless limits still work', () => {
    for (const t of ['dining limit 200 euros', 'my dining limit is 200 euros', 'my groceries budget is 250']) {
      expect(claimsPersonalise(t), t).toBe(true);
      expect(parseLocally(t, PCTX), t).not.toBeNull();
    }
  });
  it('"at" connects the limit word and the amount', () => {
    const r = parseLocally('set my dining limit at 200 euros', PCTX);
    expect(r).toMatchObject({ action: 'SET_CATEGORY_LIMIT', categoryId: 'dining', amountCents: 20000 });
  });
  it('"for now" after a pause', () => {
    expect(parseLocally('pause my laptop goal for now', PCTX)?.action).toBe('PAUSE_GOAL');
  });
  it('earlier phrases keep working', () => {
    for (const t of ['raise my dining limit to 200 euros', 'set payday to the 25th', 'move my laptop goal to June 1', 'add a goal bike 1500 euros by June 1', 'pause my laptop goal', 'set my budget for dining to 200']) {
      expect(parseLocally(t, PCTX), t).not.toBeNull();
    }
  });
});

describe('re-review: validator date checks', () => {
  it('the goal name is not a second date', () => {
    expect(validatePersonalise(
      ans({ action: 'ADD_GOAL', goalSpan: 'June trip', amountCents: 90000, amountSpan: '900 euros', month: 8, day: 1, dateSpan: 'August 1' }),
      ctx('add a goal June trip 900 euros by August 1'),
    ).ok).toBe(true);
    expect(validatePersonalise(
      ans({ action: 'SET_GOAL_DATE', goalSpan: 'first car', month: 6, day: 1, dateSpan: 'June 1' }),
      ctx('move my first car goal to June 1'),
    ).ok).toBe(true);
  });
  it('a bare day number left over is refused', () => {
    expect(validatePersonalise(ans({ action: 'SET_PAYDAY', month: null, day: 5, dateSpan: 'the 5' }), ctx('payday is the 25 not the 5')).ok).toBe(false);
    expect(validatePersonalise(ans({ action: 'SET_GOAL_DATE', goalSpan: 'laptop', month: 6, day: null, dateSpan: 'June' }), ctx('move my laptop goal to June 15')).ok).toBe(false);
  });
});

describe('re-review: the card measure equals the layout measure', () => {
  it('same units on the samples', async () => {
    const { measureDisplayUnits } = await import('../src/shell/layout576x288.ts');
    const base = new SyntheticSessionState().getSetup();
    for (const name of ['e\u0301e\u0301', '旅行旅行', '👨‍👩‍👧', 'Laptop', 'ab\u2066c']) {
      const p = buildProposal({ facts: { kind: 'LIMIT', label: name, oldCents: null, newCents: 100 }, next: base }, base, NOW);
      expect(p.title.length).toBeGreaterThan(0);
      expect(measureDisplayUnits(proposedCard(p).headline)).toBeLessThanOrEqual(36);
    }
  });
});

describe('re-review: card measure with combining marks and ZWJ emoji', () => {
  const base = new SyntheticSessionState().getSetup();
  const view = (t: string) => buildG2CardViewModel({ locale: 'en', dataMode: 'SYNTHETIC_SESSION', categoryLabel: t, reasonLine: 'x', actionHint: 'y' }).headlineLine;
  const names = ['e\u0301'.repeat(14), '👨‍👩‍👧'.repeat(4)];
  it.each(names)('name %#: the value stays whole on PROPOSED and DONE', (name) => {
    const iso = '2027-12-28T00:00:00Z';
    const m = compact(MAX_AMOUNT_CENTS, 'EUR');
    const cases: [ResolvedChange['facts'], string][] = [
      [{ kind: 'LIMIT', label: name, oldCents: null, newCents: MAX_AMOUNT_CENTS }, m],
      [{ kind: 'GOAL_TARGET', name, oldCents: 1, newCents: MAX_AMOUNT_CENTS }, m],
      [{ kind: 'ADD_GOAL', name, targetCents: MAX_AMOUNT_CENTS, dueIso: iso }, m],
      [{ kind: 'GOAL_DATE', name, oldIso: '2027-01-01T00:00:00Z', newIso: iso }, shortDate(iso)],
    ];
    for (const [facts, want] of cases) {
      const p = buildProposal({ facts, next: base }, base, NOW);
      for (const h of [view(proposedCard(p).headline), view(appliedCard(p).headline)]) expect(h, h).toContain(want);
    }
  });
});

describe('re-review: a second tap while a card is being written is ignored', () => {
  const gate = (l: Awaited<ReturnType<typeof lens10>>) => {
    const real = l.controller.presentCard.bind(l.controller);
    let release: () => void = () => {};
    const open = new Promise<void>((r) => (release = r));
    l.controller.presentCard = (async (...a: Parameters<typeof real>) => {
      await open;
      return real(...a);
    }) as typeof l.controller.presentCard;
    return release;
  };
  it('PROPOSED being written: a tap does nothing', async () => {
    const l = await lens10();
    const release = gate(l);
    const said = say10(l, 'raise my dining limit to 200 euros');
    await tick(5);
    await l.flow.onTap();
    expect(l.replaceCalls.count).toBe(0);
    release();
    await said;
    expect(l.replaceCalls.count).toBe(0);
    expect(l.flow.getProposal()).not.toBeNull();
  });
  it('DONE being written: a second tap does not undo', async () => {
    const l = await lens10();
    await say10(l, 'raise my dining limit to 200 euros');
    const release = gate(l);
    const first = l.flow.onTap();
    await tick(5);
    expect(l.replaceCalls.count).toBe(1);
    await l.flow.onTap();
    expect(l.replaceCalls.count).toBe(1);
    release();
    await first;
    expect(l.replaceCalls.count).toBe(1);
    expect(l.flow.canUndo()).toBe(true);
    void TAP;
  });
});
