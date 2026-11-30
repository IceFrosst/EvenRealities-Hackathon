/**
 * M9 session holds in the shared synthetic state: visible to the engine as ACTIVE pending holds (safe to spend
 * drops by the total), validated, idempotent by id, removable, never touching the cash ledger, and surviving
 * setup edits and live-source refreshes.
 */
import { describe, expect, it } from 'vitest';
import { deriveSafeToSpend } from '../src/phone/derive.ts';
import { runCheckout } from '../src/checkout/index.ts';
import { SyntheticSessionState } from '../src/shell/index.ts';
import type { SessionHold } from '../src/session/index.ts';

const hold = (over: Partial<SessionHold> = {}): SessionHold => ({
  id: 'session-hold:a1',
  label: 'Trip',
  amountCents: 4500,
  currency: 'EUR',
  createdAtIso: '2026-11-24T18:05:00Z',
  ...over,
});
const safe = (s: SyntheticSessionState): number => deriveSafeToSpend(s.snapshot(), s.nowIso()).safeCents;

describe('session holds in the snapshot', () => {
  it('a hold appears in snapshot().activeHolds as an ACTIVE PendingHold and lowers safe to spend by exactly its total', () => {
    const s = new SyntheticSessionState();
    const before = safe(s);
    const idBefore = s.snapshot().snapshotId;
    const r = s.addSessionHold(hold());
    expect(r).toMatchObject({ ok: true, replayed: false });
    const h = s.snapshot().activeHolds.find((x) => x.id === 'session-hold:a1');
    expect(h).toEqual({ id: 'session-hold:a1', amountCents: 4500, createdAtIso: '2026-11-24T18:05:00Z', status: 'ACTIVE' });
    expect(before - safe(s)).toBe(4500);
    expect(s.snapshot().snapshotId).not.toBe(idBefore);
    // the existing sample holds are still there, untouched
    expect(s.snapshot().activeHolds.map((x) => x.id)).toContain('hold-coffee-tab');
  });

  it('the checkout verdict facts see the hold too (safe before drops by the total)', () => {
    const s = new SyntheticSessionState();
    const ask = (): number => {
      const o = runCheckout(s.snapshot(), { transcript: 'groceries for 10 euros', requestId: 'm9-x', nowIso: s.nowIso() });
      return o.facts!.safeBeforeCents;
    };
    const a = ask();
    s.addSessionHold(hold());
    expect(a - ask()).toBe(4500);
  });

  it('removal puts the money back and returns the removed hold; an unknown id changes nothing', () => {
    const s = new SyntheticSessionState();
    const before = safe(s);
    s.addSessionHold(hold());
    expect(s.removeSessionHold('nope')).toBeNull();
    expect(s.removeSessionHold('session-hold:a1')).toMatchObject({ amountCents: 4500 });
    expect(safe(s)).toBe(before);
    expect(s.listSessionHolds()).toEqual([]);
    expect(s.removeSessionHold('session-hold:a1')).toBeNull();
  });

  it('is idempotent by id: the same hold again is a replay and counts once; the same id with another amount is refused', () => {
    const s = new SyntheticSessionState();
    const before = safe(s);
    expect(s.addSessionHold(hold())).toMatchObject({ ok: true, replayed: false });
    expect(s.addSessionHold(hold())).toMatchObject({ ok: true, replayed: true });
    expect(s.addSessionHold(hold({ createdAtIso: '2026-11-24T19:00:00Z' }))).toMatchObject({ ok: true, replayed: true });
    expect(s.listSessionHolds()).toHaveLength(1);
    expect(before - safe(s)).toBe(4500);
    expect(s.addSessionHold(hold({ amountCents: 100 }))).toMatchObject({ ok: false, code: 'HOLD_CONFLICT' });
    expect(before - safe(s)).toBe(4500);
  });

  it('notifies subscribers on add and remove, not on a replay', () => {
    const s = new SyntheticSessionState();
    let n = 0;
    s.subscribe(() => (n += 1));
    s.addSessionHold(hold());
    s.addSessionHold(hold());
    s.removeSessionHold('session-hold:a1');
    expect(n).toBe(2);
  });

  it('keeps a category only when given', () => {
    const s = new SyntheticSessionState();
    s.addSessionHold(hold({ categoryId: 'transport' }));
    s.addSessionHold(hold({ id: 'session-hold:b2' }));
    const holds = s.snapshot().activeHolds;
    expect(holds.find((h) => h.id === 'session-hold:a1')!.categoryId).toBe('transport');
    expect(holds.find((h) => h.id === 'session-hold:b2')).not.toHaveProperty('categoryId');
  });
});

describe('validation', () => {
  it.each([
    ['zero', { amountCents: 0 }],
    ['negative', { amountCents: -5 }],
    ['float', { amountCents: 12.5 }],
    ['NaN', { amountCents: Number.NaN }],
    ['string amount', { amountCents: '45' }],
    ['unsafe integer', { amountCents: Number.MAX_SAFE_INTEGER + 2 }],
    ['empty id', { id: '' }],
    ['bad id', { id: 'a b/c' }],
    ['empty label', { label: '' }],
    ['control characters in the label', { label: 'a\u0007b' }],
    ['bidi override in the label', { label: 'a\u202Eb' }],
    ['unknown currency', { currency: 'XXX' }],
    ['bad time', { createdAtIso: 'tomorrow' }],
    ['date only', { createdAtIso: '2026-11-24' }],
    ['no zone', { createdAtIso: '2026-11-24T18:05:00' }],
    ['just a digit', { createdAtIso: '1' }],
    ['above the one-amount maximum', { amountCents: 100_000_000 }],
    ['bad category', { categoryId: 'Not A Slug' }],
    ['extra key', { status: 'ACTIVE' }],
  ])('refuses %s', (_name, patch) => {
    const s = new SyntheticSessionState();
    const before = s.snapshot().snapshotId;
    const r = s.addSessionHold({ ...hold(), ...patch });
    expect(r).toMatchObject({ ok: false, code: 'INVALID_HOLD' });
    expect(s.listSessionHolds()).toEqual([]);
    expect(s.snapshot().snapshotId).toBe(before);
    expect(() => s.snapshot()).not.toThrow();
  });

  it('accepts a hold exactly at the one-amount maximum (99,999,999 minor units)', () => {
    const s = new SyntheticSessionState();
    expect(s.addSessionHold(hold({ amountCents: 99_999_999 }))).toMatchObject({ ok: true });
    expect(s.snapshot().activeHolds.find((h) => h.id === 'session-hold:a1')!.amountCents).toBe(99_999_999);
  });

  it('refuses a hold whose id is already a hold of the setup, so the phone never lists what does not count', () => {
    const s = new SyntheticSessionState();
    const setupId = s.snapshot().activeHolds[0]!.id;
    const before = s.snapshot().snapshotId;
    expect(s.addSessionHold(hold({ id: setupId }))).toMatchObject({ ok: false, code: 'INVALID_HOLD' });
    expect(s.listSessionHolds()).toEqual([]);
    expect(s.restoreSessionHolds([hold(), hold({ id: setupId })])).toBe(false);
    expect(s.listSessionHolds()).toEqual([]);
    expect(s.snapshot().snapshotId).toBe(before);
  });

  it('refuses a hold in another currency than the profile', () => {
    const s = new SyntheticSessionState();
    expect(s.addSessionHold(hold({ currency: 'USD' }))).toMatchObject({ ok: false, code: 'CURRENCY_MISMATCH' });
    expect(s.addSessionHold('not an object')).toMatchObject({ ok: false, code: 'INVALID_HOLD' });
    expect(s.addSessionHold(null)).toMatchObject({ ok: false, code: 'INVALID_HOLD' });
  });

  it('is bounded', () => {
    const s = new SyntheticSessionState();
    for (let i = 0; i < 50; i += 1) expect(s.addSessionHold(hold({ id: `session-hold:n${i}`, amountCents: 100 })).ok).toBe(true);
    expect(s.addSessionHold(hold({ id: 'session-hold:one-more', amountCents: 100 }))).toMatchObject({ ok: false, code: 'TOO_MANY_HOLDS' });
  });

  it('the home currency is locked once a hold exists (money is never relabelled)', () => {
    const s = new SyntheticSessionState();
    expect(s.canChangeHomeCurrency()).toBe(true);
    s.addSessionHold(hold());
    expect(s.canChangeHomeCurrency()).toBe(false);
    expect(s.setHomeCurrency('USD')).toMatchObject({ ok: false, code: 'CURRENCY_LOCKED' });
  });
});

describe('what a hold must survive', () => {
  it('replaceSetup keeps it', () => {
    const s = new SyntheticSessionState();
    s.addSessionHold(hold());
    const setup = structuredClone(s.getSetup()) as unknown as { nextPaydayIso: string };
    setup.nextPaydayIso = '2026-12-05T08:00:00Z';
    expect(s.replaceSetup(setup)).toEqual({ ok: true });
    expect(s.listSessionHolds()).toHaveLength(1);
    expect(s.snapshot().activeHolds.some((h) => h.id === 'session-hold:a1')).toBe(true);
  });

  it('a live balance (and its removal) and the labelled synthetic changes keep it', () => {
    const s = new SyntheticSessionState();
    s.addSessionHold(hold());
    expect(s.setLiveBank({ ownCents: 300_000, fetchedAtIso: s.nowIso(), sample: true, currency: 'EUR' })).toEqual({ ok: true });
    expect(s.snapshot().activeHolds.some((h) => h.id === 'session-hold:a1')).toBe(true);
    expect(s.setLiveSpending({ dining: 1000 })).toEqual({ ok: true });
    s.applySyntheticChange('GO_STALE');
    s.applySyntheticChange('RESET');
    expect(s.snapshot().activeHolds.some((h) => h.id === 'session-hold:a1')).toBe(true);
    s.setLiveBank(null);
    expect(s.snapshot().activeHolds.some((h) => h.id === 'session-hold:a1')).toBe(true);
    expect(s.listSessionHolds()).toHaveLength(1);
  });

  it('never touches the cash ledger', () => {
    const s = new SyntheticSessionState();
    const cash = s.cashBalanceCents();
    const journal = s.cashJournal().length;
    s.addSessionHold(hold());
    s.removeSessionHold('session-hold:a1');
    expect(s.cashBalanceCents()).toBe(cash);
    expect(s.cashEntries()).toEqual([]);
    expect(s.cashJournal()).toHaveLength(journal);
  });
});

describe('restore', () => {
  it('is all-or-nothing, only into an empty list, home currency only', () => {
    const s = new SyntheticSessionState();
    expect(s.restoreSessionHolds([hold(), hold({ id: 'session-hold:b2', amountCents: 100 })])).toBe(true);
    expect(s.listSessionHolds().map((h) => h.id)).toEqual(['session-hold:a1', 'session-hold:b2']);
    expect(s.restoreSessionHolds([hold({ id: 'session-hold:c3' })])).toBe(false); // not empty

    const t = new SyntheticSessionState();
    expect(t.restoreSessionHolds([hold(), { ...hold({ id: 'session-hold:b2' }), amountCents: -1 }])).toBe(false);
    expect(t.listSessionHolds()).toEqual([]);
    expect(t.restoreSessionHolds([hold(), hold()])).toBe(false); // duplicate id
    expect(t.restoreSessionHolds([hold({ currency: 'GBP' })])).toBe(false);
    expect(t.restoreSessionHolds([hold({ createdAtIso: '2026-11-24' })])).toBe(false); // would not pass the snapshot
    expect(t.restoreSessionHolds([hold({ createdAtIso: '2026-11-24T18:05:00' })])).toBe(false);
    expect(t.listSessionHolds()).toEqual([]);
    expect(() => t.snapshot()).not.toThrow();
    expect(t.restoreSessionHolds([])).toBe(true);
  });
});
