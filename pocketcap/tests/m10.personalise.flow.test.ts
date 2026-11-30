/**
 * M10 personalise by voice on the lens: the exact cards, tap / double tap, the 5 second undo, router precedence,
 * the model path through the flow, the changed ready card and the category-limit NO hint.
 */
import { describe, expect, it, vi } from 'vitest';

// The lens tests boot a harness shell per test; on a busy machine (the whole suite runs in parallel) 5 s is too tight.
vi.setConfig({ testTimeout: 30_000 });
import { measureDisplayUnits, SyntheticSessionState } from '../src/shell/index.ts';
import { deriveBills, deriveProfile, deriveSafeBreakdown, deriveSafeToSpend } from '../src/phone/derive.ts';
import type { BudgetSnapshot } from '../src/contracts/index.ts';
import { SessionPhonePort } from '../src/phone/sessionPort.ts';
import { DOUBLE, TAP, TYPELESS_TAP, cardNow, lens10, say10, shutdowns, tick, type Lens10 } from './helpers/m10Lens.ts';

const NOW = '2026-11-24T18:05:00Z';
const tap = async (l: Lens10, e = TAP): Promise<void> => {
  l.adapter.emitTestEvent(e);
  await tick(5);
};
const double = (l: Lens10): Promise<void> => tap(l, DOUBLE);
const dining = (l: Lens10): number => l.state.getSetup().categoryCaps.find((c) => c.categoryId === 'dining')!.monthlyLimitCents;

const PROPOSED = ['CHANGE · Dining limit €200', 'Cost: €80 more a month', 'Tap: apply · Hold: say again'];
const APPLIED = ['DONE · Dining limit €200', 'Cost: €80 more a month', 'Tap: undo (5 s)'];
const SAY = 'raise my dining limit to 200 euros';

describe('PROPOSED: the lens shows the change and its effect, nothing is saved', () => {
  it('shows the exact card and changes nothing until a tap', async () => {
    const l = await lens10();
    const before = l.state.getSetup();
    let notified = 0;
    l.state.subscribe(() => (notified += 1));
    await say10(l, SAY);
    expect(cardNow(l)).toEqual(PROPOSED);
    expect(l.controller.getSnapshot().state).toBe('CHECKOUT');
    expect(l.state.getSetup()).toBe(before); // the very same object: nothing replaced
    expect(l.replaceCalls.count).toBe(0);
    expect(notified).toBe(0); // so nothing is persisted either
    expect(l.flow.getProposal()?.next.categoryCaps.find((c) => c.categoryId === 'dining')!.monthlyLimitCents).toBe(20000);
    expect(l.flow.ownsInput()).toBe(true);
    expect(l.router.ownsLens()).toBe(true);
    expect(l.submitCalls()).toBe(0);
  });

  it('a TIGHTENING proposal shows the effect, a LOOSENING one shows its cost', async () => {
    const l = await lens10();
    await say10(l, 'lower my dining limit to 100 euros');
    expect(cardNow(l)).toEqual(['CHANGE · Dining limit €100', 'Was €120', 'Tap: apply · Hold: say again']);
    await say10(l, 'pause my laptop goal');
    expect(cardNow(l)).toEqual(['CHANGE · Pause Laptop goal', 'Cost: €450 no longer protected', 'Tap: apply · Hold: say again']);
    await say10(l, 'move my laptop goal to March');
    expect(cardNow(l)).toEqual(['CHANGE · Laptop goal due 31 Mar', 'Cost: goal 106 days later', 'Tap: apply · Hold: say again']);
    await say10(l, 'payday is the 25th');
    expect(cardNow(l)).toEqual(['CHANGE · Payday 25 Nov', 'Cost: bills after 25 Nov not counted', 'Tap: apply · Hold: say again']);
    await say10(l, 'add a goal bike 400 euros by June');
    expect(cardNow(l)).toEqual(['CHANGE · New goal Bike €400', 'Due 30 Jun · nothing saved yet', 'Tap: apply · Hold: say again']);
    expect(l.replaceCalls.count).toBe(0);
  });

  it('a new spoken change replaces the proposal', async () => {
    const l = await lens10();
    await say10(l, SAY);
    await say10(l, 'set my groceries budget to 300 euros');
    expect(cardNow(l)[0]).toBe('CHANGE · Groceries limit €300');
    expect(l.flow.getProposal()!.title).toBe('Groceries limit €300');
    await tap(l);
    expect(l.state.getSetup().categoryCaps.find((c) => c.categoryId === 'groceries')!.monthlyLimitCents).toBe(30000);
    expect(dining(l)).toBe(12000); // the replaced proposal was never applied
    expect(l.replaceCalls.count).toBe(1);
  });

  it('a double tap cancels: the ready card is back, nothing changed, no exit dialog', async () => {
    const l = await lens10();
    await say10(l, SAY);
    await double(l);
    expect(l.controller.getSnapshot().card!.headlineLine).toBe('Two Cents Ready');
    expect(l.flow.getProposal()).toBeNull();
    expect(l.replaceCalls.count).toBe(0);
    expect(dining(l)).toBe(12000);
    expect(shutdowns(l.adapter)).toEqual([]);
    await tap(l); // nothing to apply any more
    expect(l.replaceCalls.count).toBe(0);
  });

  it('a purchase said while the proposal is on the lens is answered by checkout (the card lets go of the lens)', async () => {
    const l = await lens10();
    await say10(l, SAY);
    await say10(l, 'coffee 4 euros');
    expect(l.flow.getProposal()).toBeNull();
    expect(l.router.ownsLens()).toBe(false);
    expect(cardNow(l)[0]).toMatch(/^YES/);
    expect(l.replaceCalls.count).toBe(0);
  });

  it('a card that is not on the lens any more cannot be applied by a tap', async () => {
    const l = await lens10();
    await say10(l, SAY);
    await l.controller.presentReadyCard(); // something else took the lens
    expect(l.flow.ownsInput()).toBe(false);
    await tap(l);
    expect(l.replaceCalls.count).toBe(0);
  });
});

describe('APPLIED: a tap applies through replaceSetup, 5 seconds to undo', () => {
  it('a tap applies at once, once, through replaceSetup', async () => {
    const l = await lens10();
    let notified = 0;
    await say10(l, SAY);
    const before = l.state.getSetup();
    l.state.subscribe(() => (notified += 1));
    await tap(l);
    expect(cardNow(l)).toEqual(APPLIED);
    expect(l.replaceCalls.count).toBe(1);
    expect(dining(l)).toBe(20000);
    expect(l.state.getSetup()).not.toBe(before);
    expect(notified).toBe(1); // the state subscription (persistence) hears it
    expect(l.flow.canUndo()).toBe(true);
    expect(l.flow.ownsInput()).toBe(true);
    expect(l.clock.pending()).toBe(1);
    // the effect really is what the card said: the limit changed, nothing else
    expect(l.state.getSetup().protectedGoals).toEqual(before.protectedGoals);
    expect(l.state.getSetup().nextPaydayIso).toBe(before.nextPaydayIso);
  });

  it('each of the six actions changes the setup the way it says', async () => {
    const l = await lens10();
    const run = async (said: string): Promise<void> => {
      await say10(l, said);
      await tap(l);
    };
    await run('raise my dining limit to 200 euros');
    expect(dining(l)).toBe(20000);
    await run('set my laptop goal to 700 euros');
    expect(l.state.getSetup().protectedGoals[0]!.targetCents).toBe(70000);
    await run('move my laptop goal to the 20th');
    expect(l.state.getSetup().protectedGoals[0]!.dueAtIso).toBe('2026-12-20T00:00:00.000Z');
    await run('payday is the 28th');
    expect(l.state.getSetup().nextPaydayIso).toBe('2026-11-28T08:00:00.000Z');
    await run('add a goal bike 400 euros by June');
    expect(l.state.getSetup().protectedGoals.map((g) => [g.id, g.name, g.targetCents, g.allocatedCents, g.protected])).toEqual([
      ['goal-laptop', 'Laptop', 70000, 45000, true],
      ['goal-voice-1', 'Bike', 40000, 0, true],
    ]);
    await run('pause my laptop goal');
    expect(l.state.getSetup().protectedGoals.map((g) => [g.id, g.protected])).toEqual([['goal-laptop', false], ['goal-voice-1', true]]);
    expect(l.replaceCalls.count).toBe(6);
  });

  it('a tap within 5 seconds undoes it: the exact previous setup is back', async () => {
    const l = await lens10();
    const before = l.state.getSetup();
    const snapshotBefore = structuredClone(before);
    await say10(l, SAY);
    await tap(l);
    l.clock.advance(4000);
    expect(cardNow(l)).toEqual(APPLIED);
    await tap(l);
    expect(cardNow(l)).toEqual(['UNDONE · nothing changed', 'Your setup is as it was', 'Hold to speak']);
    expect(l.state.getSetup()).toEqual(snapshotBefore);
    expect(dining(l)).toBe(12000);
    expect(l.replaceCalls.count).toBe(2);
    expect(l.flow.canUndo()).toBe(false);
    expect(l.clock.pending()).toBe(0);
    await tap(l); // a second tap undoes nothing more
    expect(l.replaceCalls.count).toBe(2);
  });

  it('after 5 seconds the hint becomes "Hold to speak" and the flow lets go of the taps', async () => {
    const l = await lens10();
    await say10(l, SAY);
    await tap(l);
    l.clock.advance(4999);
    expect(cardNow(l)[2]).toBe('Tap: undo (5 s)');
    expect(l.flow.ownsInput()).toBe(true);
    l.clock.advance(1);
    await tick(5);
    expect(cardNow(l)).toEqual(['DONE · Dining limit €200', 'Cost: €80 more a month', 'Hold to speak']);
    expect(l.flow.ownsInput()).toBe(false);
    expect(l.flow.canUndo()).toBe(false);
    await tap(l);
    expect(dining(l)).toBe(20000); // the tap undid nothing
    expect(l.replaceCalls.count).toBe(1);
  });

  it('undo is refused when the 5 seconds are over even if the timer was late, and says so', async () => {
    const l = await lens10();
    await say10(l, SAY);
    await tap(l);
    l.clock.skip(5001); // the clock moved, the timer did not fire yet
    await tap(l);
    expect(cardNow(l)).toEqual(["Can't undo", 'The 5 seconds are over', 'Hold to speak']);
    expect(dining(l)).toBe(20000);
    expect(l.replaceCalls.count).toBe(1);
  });

  it('undo is refused when the setup changed again since, and says so', async () => {
    const l = await lens10();
    await say10(l, SAY);
    await tap(l);
    const next = structuredClone(l.state.getSetup()) as BudgetSnapshot;
    const changed = { ...next, categoryCaps: next.categoryCaps.map((c) => (c.categoryId === 'groceries' ? { ...c, monthlyLimitCents: 31000 } : { ...c })) };
    expect(l.state.replaceSetup(changed)).toEqual({ ok: true }); // e.g. an edit on the phone
    await tap(l);
    expect(cardNow(l)).toEqual(["Can't undo", 'Your setup changed since', 'Hold to speak']);
    expect(dining(l)).toBe(20000);
    expect(l.state.getSetup().categoryCaps.find((c) => c.categoryId === 'groceries')!.monthlyLimitCents).toBe(31000);
  });

  it('a tap on a proposal whose setup changed meanwhile applies nothing and asks to say it again', async () => {
    const l = await lens10();
    await say10(l, SAY);
    const cur = structuredClone(l.state.getSetup());
    expect(l.state.replaceSetup({ ...cur, categoryCaps: cur.categoryCaps.map((c) => ({ ...c })) })).toEqual({ ok: true });
    const calls = l.replaceCalls.count;
    await tap(l);
    expect(cardNow(l)).toEqual(['Setup changed', 'Say the change again', 'Hold to speak']);
    expect(l.replaceCalls.count).toBe(calls);
    expect(dining(l)).toBe(12000);
  });

  it('a double tap on the DONE card keeps the change and shows the ready card', async () => {
    const l = await lens10();
    await say10(l, SAY);
    await tap(l);
    await double(l);
    expect(l.controller.getSnapshot().card!.headlineLine).toBe('Two Cents Ready');
    expect(dining(l)).toBe(20000);
    expect(l.clock.pending()).toBe(0);
    expect(shutdowns(l.adapter)).toEqual([]);
  });

  it('a new change ends the undo window of the last one', async () => {
    const l = await lens10();
    await say10(l, SAY);
    await tap(l);
    await say10(l, 'lower my groceries budget to 200 euros');
    expect(l.flow.canUndo()).toBe(false);
    expect(l.clock.pending()).toBe(0);
    await tap(l); // applies the new proposal, not an undo of the old one
    expect(dining(l)).toBe(20000);
    expect(l.state.getSetup().categoryCaps.find((c) => c.categoryId === 'groceries')!.monthlyLimitCents).toBe(20000);
  });

  it('the change survives a "typeless" protobuf tap too (zero-value click)', async () => {
    const l = await lens10();
    await say10(l, SAY);
    await tap(l, TYPELESS_TAP);
    expect(dining(l)).toBe(20000);
  });
});

describe('what the lens says when there is nothing to apply', () => {
  it('nothing found', async () => {
    const l = await lens10();
    await say10(l, 'set my limit to 200 euros'); // a setup phrase, but no category
    expect(cardNow(l)).toEqual(["Didn't catch a change", 'Try: dining limit 200 euros', 'Hold to speak']);
    expect(l.flow.ownsInput()).toBe(false);
    expect(l.replaceCalls.count).toBe(0);
  });

  it('asks which goal when it is ambiguous, and applies nothing', async () => {
    const state = new SyntheticSessionState();
    const s = structuredClone(state.getSetup());
    expect(state.replaceSetup({ ...s, protectedGoals: [...s.protectedGoals, { id: 'goal-b', name: 'Bike', targetCents: 40000, allocatedCents: 0, dueAtIso: '2027-06-30T00:00:00Z', protected: true }] })).toEqual({ ok: true });
    const l = await lens10({ state });
    await say10(l, 'pause my goal');
    expect(cardNow(l)).toEqual(['Which goal?', 'Laptop · Bike', 'Hold to say its name']);
    await say10(l, 'pause my bike goal');
    expect(cardNow(l)[0]).toBe('CHANGE · Pause Bike goal');
    expect(l.replaceCalls.count).toBe(0); // (the test's own setup above was made before the spy)
  });

  it('an impossible goal date is no change', async () => {
    const l = await lens10();
    await say10(l, 'move my laptop goal to February 31');
    expect(cardNow(l)).toEqual(['That date does not work', 'Try: move my goal to March', 'Hold to speak']);
    expect(l.replaceCalls.count).toBe(0);
  });

  it('says so when the limit or goal is already like that', async () => {
    const l = await lens10();
    await say10(l, 'set my dining limit to 120 euros');
    expect(cardNow(l)[0]).toBe('Already set');
    await say10(l, 'pause my laptop goal');
    await tap(l);
    await say10(l, 'pause my laptop goal');
    expect(cardNow(l)[0]).toBe('Already paused');
  });
});

describe('precedence and language', () => {
  it('an active spending session still wins every transcript', async () => {
    const l = await lens10();
    await say10(l, 'tonight, fifty euros');
    expect(l.session.getSession()).not.toBeNull();
    await say10(l, SAY);
    expect(l.flow.getProposal()).toBeNull();
    expect(l.replaceCalls.count).toBe(0);
    expect(dining(l)).toBe(12000);
    expect(l.session.getSession()).not.toBeNull();
    expect(l.router.inputOwner()?.id).toBe('spending-session');
  });

  it('registered after the session: the session is asked first', async () => {
    const l = await lens10();
    expect(l.session.claims('tonight, fifty euros')).toBe(true);
    expect(l.flow.claims('tonight, fifty euros')).toBe(false);
    expect(l.flow.claims(SAY)).toBe(true);
  });

  it('English only: claims is false for any other locale', async () => {
    for (const locale of ['es', 'fr', 'zh', 'hi', 'ar', 'bn'] as const) {
      const l = await lens10({ locale });
      expect(l.flow.claims(SAY), locale).toBe(false);
      await say10(l, SAY);
      expect(l.flow.getProposal()).toBeNull();
      expect(l.replaceCalls.count).toBe(0);
    }
    const en = await lens10({ locale: 'en' });
    expect(en.flow.claims(SAY)).toBe(true);
  });

  it('a purchase never reaches this flow', async () => {
    const l = await lens10();
    for (const said of ['goalkeeper gloves 30 euros', 'headphones for 150 euros', 'coffee 4.50 euros']) {
      await say10(l, said);
      expect(l.flow.getProposal(), said).toBeNull();
    }
    expect(l.replaceCalls.count).toBe(0);
    expect(l.submitCalls()).toBe(3);
  });
});

describe('the model path through the flow', () => {
  const T = 'set my eating-out cap at 150 euros'; // the local grammar does not know "eating-out"
  const good = { action: 'SET_CATEGORY_LIMIT', categoryId: 'dining', goalSpan: null, amountCents: 15000, amountSpan: '150 euros', month: null, day: null, dateSpan: null };

  it('the model is asked only when the grammar finds no change, and its answer is proposed (not applied)', async () => {
    const l = await lens10({ ai: true });
    l.model.reply = () => Promise.resolve({ ...good });
    await say10(l, T);
    expect(l.model.calls).toHaveLength(1);
    expect(Object.keys(l.model.calls[0]!).sort()).toEqual(['allowedCategoryIds', 'homeCurrency', 'locale', 'transcript']);
    expect(l.model.calls[0]).toMatchObject({ locale: 'en', transcript: T, homeCurrency: 'EUR' });
    expect(cardNow(l)).toEqual(['CHANGE · Dining limit €150', 'Cost: €30 more a month', 'Tap: apply · Hold: say again']);
    expect(l.replaceCalls.count).toBe(0);
    await tap(l);
    expect(dining(l)).toBe(15000);
  });

  it('no network call when the local grammar succeeds', async () => {
    const l = await lens10({ ai: true });
    await say10(l, SAY);
    expect(l.model.calls).toHaveLength(0);
    expect(cardNow(l)).toEqual(PROPOSED);
  });

  it('no network call without an AI mode, and the local grammar is all there is', async () => {
    const l = await lens10(); // no client, no aiAvailable
    await say10(l, T);
    expect(cardNow(l)[0]).toBe("Didn't catch a change");
    const off = await lens10({ options: { client: undefined, aiAvailable: () => false } });
    await say10(off, SAY);
    expect(cardNow(off)).toEqual(PROPOSED);
    const noMode = await lens10({ ai: true, options: { aiAvailable: () => false } });
    await say10(noMode, T);
    expect(noMode.model.calls).toHaveLength(0);
    expect(cardNow(noMode)[0]).toBe("Didn't catch a change");
  });

  it('a transport error, a timeout, a 402 or an invalid answer is "didn\'t catch a change"', async () => {
    const replies: [string, () => Promise<unknown>, number][] = [
      ['transport error', () => Promise.reject(new Error('network down')), 1000],
      ['402 plan_required', () => Promise.reject(Object.assign(new Error('plan'), { status: 402 })), 1000],
      ['invalid output (502)', () => Promise.resolve(null), 1000],
      ['not strict', () => Promise.resolve({ ...good, extra: true }), 1000],
      ['ungrounded amount', () => Promise.resolve({ ...good, amountCents: 99900 }), 1000],
      ['timeout', () => new Promise<never>(() => undefined), 40],
    ];
    for (const [name, reply, timeoutMs] of replies) {
      const l = await lens10({ ai: true, timeoutMs });
      l.model.reply = reply;
      await l.router.submitTranscript(T, 'typed');
      await tick(60);
      expect(cardNow(l), name).toEqual(["Didn't catch a change", 'Try: dining limit 200 euros', 'Hold to speak']);
      expect(l.replaceCalls.count, name).toBe(0);
      expect(l.flow.getProposal(), name).toBeNull();
    }
  });

  it('a slow model answer never replaces a decision made in the meantime', async () => {
    const l = await lens10({ ai: true });
    await say10(l, SAY);
    let release: (v: unknown) => void = () => undefined;
    l.model.reply = () => new Promise((r) => (release = r));
    const slow = l.router.submitTranscript(T, 'typed');
    await tick(5);
    await tap(l); // applies the proposal that is on the lens
    expect(dining(l)).toBe(20000);
    release({ ...good });
    await slow;
    await tick(5);
    expect(l.flow.getProposal()).toBeNull(); // the late answer was dropped
    expect(dining(l)).toBe(20000);
    expect(l.replaceCalls.count).toBe(1);
  });
});

describe('every card line is at most 36 display units', () => {
  it('through the whole flow, even with long goal names', async () => {
    const state = new SyntheticSessionState();
    const s = structuredClone(state.getSetup());
    expect(state.replaceSetup({ ...s, protectedGoals: [{ ...s.protectedGoals[0]!, name: 'Extraordinarily long goal name indeed' }] })).toEqual({ ok: true });
    const l = await lens10({ state });
    const seen: string[][] = [];
    const record = (): void => void seen.push(cardNow(l));
    for (const said of [
      SAY, 'lower my dining limit to 100 euros', 'set my limit to 200 euros', 'pause my goal', 'move my goal to March', 'move my goal to February 31',
      'set my goal to 1234567 euros', 'payday is the 25th', 'add a goal bike 400 euros by June', 'add a goal bicycle for the long summer trip 400 euros by June 5',
    ]) {
      await say10(l, said);
      record();
      await tap(l);
      record();
      await tap(l);
      record();
      l.clock.advance(6000);
      await tick(5);
      record();
    }
    expect(seen.length).toBeGreaterThan(30);
    for (const body of seen) {
      expect(body.length).toBeLessThanOrEqual(3);
      for (const line of body) expect(measureDisplayUnits(line), line).toBeLessThanOrEqual(36);
    }
  });
});

describe('the ready card and the category-limit NO hint', () => {
  it('the ready card gets a third line (English); other languages keep their two', async () => {
    const l = await lens10();
    expect(cardNow(l)).toEqual(['Two Cents Ready', 'Hold temple or ring to speak', 'Or say: dining limit 200 euros']);
    for (const line of cardNow(l)) expect(measureDisplayUnits(line)).toBeLessThanOrEqual(36);
    const es = await lens10({ locale: 'es' });
    expect(cardNow(es)).toHaveLength(2);
    await l.controller.presentReadyCard();
    expect(cardNow(l)).toHaveLength(3);
  });

  it('a NO caused by a category limit says: Tap: save · Hold: change limit', async () => {
    const l = await lens10();
    await say10(l, 'set my dining limit to 50 euros'); // 45 already spent: 5 left
    await tap(l);
    l.clock.advance(6000);
    await tick(5);
    await say10(l, 'dinner 10 euros');
    const out = l.controller.getSnapshot().card!;
    expect(out.headlineLine).toMatch(/^NO/);
    expect(out.actionHintLine).toBe('Tap: save · Hold: change limit');
    // and the one tap still saves it for later (checkout's own Save is unchanged)
    await tap(l);
    expect(l.state.listWishlist()).toHaveLength(1);
  });

  it('every other card stays as it was: the goal-driven NO keeps "Tap: Save for later"', async () => {
    const l = await lens10();
    await say10(l, 'headphones for 150 euros');
    expect(cardNow(l)).toEqual([expect.stringMatching(/^NO/), expect.any(String), 'Tap: Save for later']);
    await say10(l, 'coffee 4 euros');
    expect(cardNow(l)[2]).toBe('Hold to ask again');
  });
});

describe('the phone companion with a second goal', () => {
  it('still derives and edits correctly after a goal was added by voice', async () => {
    const l = await lens10();
    await say10(l, 'add a goal bike 400 euros by June');
    await tap(l);
    const setup = l.state.getSetup();
    expect(setup.protectedGoals).toHaveLength(2);
    const snap = l.state.snapshot();
    expect(deriveProfile(snap).goal?.name).toBe('Laptop'); // the first protected goal, as before
    expect(deriveSafeToSpend(snap, NOW).safeCents).toBe(5000); // a goal with nothing set aside reserves nothing
    expect(deriveSafeBreakdown(snap, NOW).protectedGoalCents).toBe(45000);
    expect(() => deriveBills(snap)).not.toThrow();
    // the phone's own profile save still edits the first goal and keeps the second
    const port = new SessionPhonePort(l.state);
    const r = await port.saveProfile({
      bankAccountId: setup.accounts.find((a) => a.type === 'BANK_EUR')!.id,
      bankBalanceCents: setup.accounts.find((a) => a.type === 'BANK_EUR')!.balanceCents,
      nextPaydayIso: setup.nextPaydayIso,
      goal: { goalId: 'goal-laptop', name: 'Laptop', targetCents: 65000, allocatedCents: 45000 },
    });
    expect(r.ok).toBe(true);
    expect(l.state.getSetup().protectedGoals.map((g) => [g.id, g.targetCents])).toEqual([['goal-laptop', 65000], ['goal-voice-1', 40000]]);
  });

  it('a paused goal reserves nothing and the phone then offers no goal to edit (not a crash)', async () => {
    const l = await lens10();
    await say10(l, 'pause my laptop goal');
    await tap(l);
    const snap = l.state.snapshot();
    expect(deriveProfile(snap).goal).toBeUndefined();
    expect(deriveSafeToSpend(snap, NOW).safeCents).toBe(50000);
  });
});

