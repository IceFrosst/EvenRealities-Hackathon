/**
 * M9 spending session: the PURE parts (src/session/): start phrase, item phrase, the state machine, the card words.
 * No shell, no DOM, no SDK: values in, values out, integer minor units only.
 */
import { describe, expect, it } from 'vitest';
import {
  activeCard,
  addItem,
  clarifyStartCard,
  commonCategory,
  compactMoney,
  discardedCard,
  dropLast,
  endCard,
  endSession,
  fullMoney,
  holdFor,
  holdIdForSession,
  itemLabel,
  loggedCard,
  nothingLoggedCard,
  parseItem,
  parseStart,
  remainingCents,
  startSession,
  totalCents,
  type SpendingSession,
} from '../src/session/index.ts';

const start = (budgetCents = 5000, label: SpendingSession['label'] = 'TONIGHT'): SpendingSession =>
  startSession({ id: 's1', label, budgetCents, currency: 'EUR', createdAtIso: '2026-11-24T18:05:00Z' });
const add = (s: SpendingSession, label: string, amountCents: number, categoryId?: string): SpendingSession => {
  const r = addItem(s, { label, amountCents, ...(categoryId !== undefined ? { categoryId } : {}) });
  if (!r.ok) throw new Error(r.code);
  return r.session;
};

describe('start phrase', () => {
  it.each([
    ['tonight, fifty euros', 'TONIGHT', 5000],
    ['Tonight fifty euros', 'TONIGHT', 5000],
    ['TODAY, 30', 'TODAY', 3000],
    ['this evening, forty euros', 'THIS EVENING', 4000],
    ['Night out, 80 euros', 'NIGHT OUT', 8000],
    ['trip, two hundred euros', 'TRIP', 20000],
    ['tonight, 42.50', 'TONIGHT', 4250],
    ['tonight, a budget of fifty euros', 'TONIGHT', 5000],
  ])('%s starts %s with %i minor units', (said, label, cents) => {
    expect(parseStart(said, 'EUR')).toEqual({ kind: 'START', label, budgetCents: cents });
  });

  it('bare numbers mean the home currency; another currency never starts a session', () => {
    expect(parseStart('tonight, fifty', 'USD')).toEqual({ kind: 'START', label: 'TONIGHT', budgetCents: 5000 });
    expect(parseStart('tonight, fifty dollars', 'USD')).toMatchObject({ kind: 'START', budgetCents: 5000 });
    expect(parseStart('tonight, fifty dollars', 'EUR')).toEqual({ kind: 'CLARIFY', label: 'TONIGHT', reason: 'OTHER_CURRENCY' });
    expect(parseStart('tonight, fifty euros', 'GBP')).toEqual({ kind: 'CLARIFY', label: 'TONIGHT', reason: 'OTHER_CURRENCY' });
  });

  it('a cue without an amount clarifies; other sentences are not claimed', () => {
    expect(parseStart('tonight', 'EUR')).toEqual({ kind: 'CLARIFY', label: 'TONIGHT', reason: 'NO_AMOUNT' });
    expect(parseStart('trip, a lot', 'EUR')).toEqual({ kind: 'NONE' });
    expect(parseStart('today headphones for 150 euros', 'EUR')).toEqual({ kind: 'NONE' });
    expect(parseStart('tonights fifty euros', 'EUR')).toEqual({ kind: 'NONE' });
    expect(parseStart('trips 50', 'EUR')).toEqual({ kind: 'NONE' });
    expect(parseStart('headphones for 150 euros', 'EUR')).toEqual({ kind: 'NONE' });
    expect(parseStart('drinks, twelve', 'EUR')).toEqual({ kind: 'NONE' });
  });
});

describe('item phrase', () => {
  it('"drinks, twelve" and "taxi, forty-five" are items with exact minor units', () => {
    expect(parseItem('drinks, twelve', 'EUR')).toEqual({ label: 'drinks', amountCents: 1200 });
    expect(parseItem('taxi, forty-five', 'EUR')).toEqual({ label: 'taxi', amountCents: 4500, categoryId: 'transport' });
  });

  it('needs an amount; the label is the spoken words without it', () => {
    expect(parseItem('drinks', 'EUR')).toBeNull();
    expect(parseItem('', 'EUR')).toBeNull();
    expect(parseItem('drinks 12.50', 'EUR')).toMatchObject({ label: 'drinks', amountCents: 1250 });
    expect(parseItem('Pizza for 18 euros', 'EUR')).toMatchObject({ label: 'pizza', amountCents: 1800, categoryId: 'dining' });
    expect(parseItem('twelve', 'EUR')).toEqual({ label: 'item', amountCents: 1200 });
    expect(parseItem('drinks twelve dollars', 'EUR')).toBeNull(); // another currency: no amount
  });

  it('labels are short, sanitised and lower case', () => {
    const label = itemLabel('A VERY long description of what we ordered at the bar 12');
    expect(label.length).toBeLessThanOrEqual(14);
    expect(label).toBe(label.toLowerCase());
    expect(itemLabel('drinks\u202E\u2066 evil 12')).not.toMatch(/[\u202E\u2066]/);
  });

  it('a category only when the matcher really matched (corrections count, the general bucket does not)', () => {
    expect(parseItem('drinks, twelve', 'EUR')).not.toHaveProperty('categoryId');
    expect(parseItem('shirt 30', 'EUR')).toMatchObject({ categoryId: 'shopping' });
    expect(
      parseItem('drinks 12', 'EUR', [{ phraseNormalized: 'drinks', categoryId: 'dining', updatedAtIso: '2026-01-01T00:00:00Z' }]),
    ).toMatchObject({ categoryId: 'dining' });
  });
});

describe('the machine', () => {
  it('starts empty and ACTIVE', () => {
    const s = start();
    expect(s).toMatchObject({ label: 'TONIGHT', budgetCents: 5000, phase: 'ACTIVE', items: [] });
    expect(totalCents(s)).toBe(0);
    expect(remainingCents(s)).toBe(5000);
    expect(() => startSession({ id: 'x', label: 'TRIP', budgetCents: 0, currency: 'EUR', createdAtIso: '2026-11-24T18:05:00Z' })).toThrow();
    expect(() => startSession({ id: 'x', label: 'TRIP', budgetCents: 12.5, currency: 'EUR', createdAtIso: '2026-11-24T18:05:00Z' })).toThrow();
  });

  it('items add up in integer minor units and may exceed the budget (they stay)', () => {
    let s = add(start(), 'drinks', 1200);
    s = add(s, 'taxi', 4500);
    expect(totalCents(s)).toBe(5700);
    expect(remainingCents(s)).toBe(-700);
    expect(s.items.map((i) => i.id)).toEqual(['s1:1', 's1:2']);
    expect(addItem(s, { label: 'x', amountCents: 0 })).toEqual({ ok: false, code: 'INVALID_AMOUNT' });
    expect(addItem(s, { label: 'x', amountCents: 1.5 })).toEqual({ ok: false, code: 'INVALID_AMOUNT' });
  });

  it('undo removes the most recent remaining item, one per tap; with no items nothing changes', () => {
    let s = add(add(start(), 'drinks', 1200), 'taxi', 4500);
    const a = dropLast(s);
    expect(a.removed?.label).toBe('taxi');
    s = a.session;
    const b = dropLast(s);
    expect(b.removed?.label).toBe('drinks');
    s = b.session;
    const c = dropLast(s);
    expect(c.removed).toBeNull();
    expect(c.session).toBe(s);
    // an id is never reused after a drop
    expect(add(s, 'again', 100).items[0]!.id).toBe('s1:3');
  });

  it('end: an empty session is cleared, otherwise it waits on END', () => {
    expect(endSession(start())).toEqual({ kind: 'CLEARED' });
    const s = add(start(), 'drinks', 1200);
    const e = endSession(s);
    expect(e.kind).toBe('CONFIRM');
    if (e.kind === 'CONFIRM') expect(e.session.phase).toBe('END');
  });

  it('an item on the END card returns to ACTIVE and is added', () => {
    const e = endSession(add(start(), 'drinks', 1200));
    if (e.kind !== 'CONFIRM') throw new Error('expected END');
    const back = add(e.session, 'taxi', 800);
    expect(back.phase).toBe('ACTIVE');
    expect(totalCents(back)).toBe(2000);
  });

  it('logging names ONE hold derived from the session id, for the total, any number of times', () => {
    const s = add(add(start(5000, 'TRIP'), 'drinks', 1200), 'taxi', 3300);
    const a = holdFor(s, '2026-11-24T18:05:00Z');
    const b = holdFor(s, '2026-11-24T19:00:00Z');
    expect(a).toMatchObject({ id: holdIdForSession('s1'), label: 'Trip', amountCents: 4500, currency: 'EUR' });
    expect(b!.id).toBe(a!.id);
    expect(holdFor(start(), '2026-11-24T18:05:00Z')).toBeNull();
  });

  it('the hold carries a category only when every item has the same one', () => {
    const same = add(add(start(), 'taxi', 1000, 'transport'), 'bus', 300, 'transport');
    expect(commonCategory(same)).toBe('transport');
    expect(holdFor(same, '2026-11-24T18:05:00Z')).toMatchObject({ categoryId: 'transport' });
    const mixed = add(same, 'pizza', 900, 'dining');
    expect(commonCategory(mixed)).toBeUndefined();
    expect(holdFor(mixed, '2026-11-24T18:05:00Z')).not.toHaveProperty('categoryId');
    expect(commonCategory(add(same, 'drinks', 100))).toBeUndefined(); // one item without a category
  });
})
;

describe('card words (exact strings)', () => {
  it('compact money drops .00; full money keeps two decimals', () => {
    expect(compactMoney(5000, 'EUR')).toBe('€50');
    expect(compactMoney(3750, 'EUR')).toBe('€37.50');
    expect(compactMoney(0, 'EUR')).toBe('€0');
    expect(compactMoney(5, 'GBP')).toBe('£0.05');
    expect(fullMoney(1200, 'EUR')).toBe('€12.00');
    expect(fullMoney(1200, 'USD')).toBe('$12.00');
    // right-to-left locales isolate the amount
    expect(compactMoney(5000, 'EUR', 'ar')).toBe('\u2066€50\u2069');
  });

  it('start, item, over budget, end, logged', () => {
    const s0 = start();
    expect(activeCard(s0)).toEqual({ headline: 'TONIGHT · €0 of €50', reason: 'Say an item, e.g. drinks 12', hint: 'Double tap: end' });
    const s1 = add(add(s0, 'beer', 2600), 'drinks', 1200);
    expect(activeCard(s1)).toEqual({ headline: 'TONIGHT · €38 of €50', reason: '+ drinks €12.00', hint: '€12 left · Tap: undo' });
    const s2 = add(s1, 'taxi', 1900);
    expect(activeCard(s2)).toEqual({ headline: 'NO · €7 over', reason: '+ taxi €19.00', hint: 'Tap: drop · Double tap: end' });
    expect(activeCard(add(s0, 'x', 3750)).headline).toBe('TONIGHT · €37.50 of €50');
    const e = endSession(add(start(5000, 'TRIP'), 'a', 4500));
    if (e.kind !== 'CONFIRM') throw new Error('expected END');
    expect(endCard(e.session)).toEqual({ headline: 'TRIP €45 · Log it?', reason: 'Tap: log as pending', hint: 'Double tap: discard' });
    expect(loggedCard(4500, 'EUR')).toEqual({ headline: 'LOGGED · €45 pending', reason: 'Counts against safe to spend', hint: 'Tap: undo' });
    expect(nothingLoggedCard().headline).toBe('Nothing logged');
    expect(discardedCard().reason).toBe('Nothing was logged');
    expect(clarifyStartCard('OTHER_CURRENCY', 'EUR').reason).toBe('Use € only, e.g. tonight 50');
    expect(clarifyStartCard('NO_AMOUNT', 'EUR').reason).toBe('Say a budget, e.g. tonight 50');
  });
});
