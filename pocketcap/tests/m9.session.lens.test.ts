/**
 * M9 spending session on the lens: the exact phrases and cards, router precedence, tap / double tap ownership
 * (no exit dialog, never checkout's Save), the pending hold, and every line within 36 display units.
 */
import { describe, expect, it } from 'vitest';
import { LensRouter, measureDisplayUnits, type LensFlow } from '../src/shell/index.ts';
import { SyntheticSessionState } from '../src/shell/index.ts';
import { deriveSafeToSpend } from '../src/phone/derive.ts';
import { holdFor, holdIdForSession, startSession, addItem, endSession, type SpendingSession } from '../src/session/index.ts';
import { DOUBLE, TAP, TYPELESS_TAP, cardLines, glasses, lens, lensText, say, shutdowns, tick, type Lens } from './helpers/m9Lens.ts';

const safe = (l: Lens): number => deriveSafeToSpend(l.state.snapshot(), l.state.nowIso()).safeCents;
const READY = 'Two Cents Ready';

describe('the exact phrases', () => {
  it('"tonight, fifty euros" starts a session; "drinks, twelve" and "taxi, forty-five" add items', async () => {
    const l = await lens();
    await say(l, 'tonight, fifty euros');
    expect(cardLines(l.controller.getSnapshot().card)).toEqual(['TONIGHT · €0 of €50', 'Say an item, e.g. drinks 12', 'Double tap: end']);
    await say(l, 'drinks, twelve');
    expect(cardLines(l.controller.getSnapshot().card)).toEqual(['TONIGHT · €12 of €50', '+ drinks €12.00', '€38 left · Tap: undo']);
    await say(l, 'taxi, forty-five');
    // 12 + 45 = 57 > 50: over budget; the item stays unless dropped
    expect(cardLines(l.controller.getSnapshot().card)).toEqual(['NO · €7 over', '+ taxi €45.00', 'Tap: drop · Double tap: end']);
    expect(l.flow.getSession()!.items.map((i) => [i.label, i.amountCents])).toEqual([['drinks', 1200], ['taxi', 4500]]);
    expect(l.flow.getSession()!.items[1]!.categoryId).toBe('transport');
    expect(l.controller.getSnapshot().state).toBe('CHECKOUT');
  });

  it('the spec card after an item: TONIGHT · €38 of €50 / + drinks €12.00 / €12 left · Tap: undo', async () => {
    const l = await lens();
    await say(l, 'tonight, fifty euros');
    await say(l, 'beer 26');
    await say(l, 'drinks, twelve');
    expect(cardLines(l.controller.getSnapshot().card)).toEqual(['TONIGHT · €38 of €50', '+ drinks €12.00', '€12 left · Tap: undo']);
  });

  it('an item without a price says so and changes nothing', async () => {
    const l = await lens();
    await say(l, 'tonight, fifty euros');
    await say(l, 'drinks, twelve');
    const before = l.flow.getSession();
    await say(l, 'more drinks');
    expect(cardLines(l.controller.getSnapshot().card)[1]).toBe('Say the price, e.g. drinks 12');
    expect(l.flow.getSession()).toBe(before);
  });

  it('a start phrase while a session runs changes nothing and says one is running', async () => {
    const l = await lens();
    await say(l, 'tonight, fifty euros');
    await say(l, 'drinks, twelve');
    const before = l.flow.getSession();
    await say(l, 'trip, two hundred euros');
    expect(cardLines(l.controller.getSnapshot().card)[1]).toBe('A session is already running');
    expect(l.flow.getSession()).toBe(before);
    expect(l.flow.getSession()!.budgetCents).toBe(5000);
  });

  it('a different currency or no amount does not start a session: one clarify line, nothing changes', async () => {
    const l = await lens();
    await say(l, 'tonight, fifty dollars');
    expect(l.flow.getSession()).toBeNull();
    expect(cardLines(l.controller.getSnapshot().card)).toEqual(['Start a session', 'Use € only, e.g. tonight 50', 'Hold to speak']);
    await say(l, 'tonight');
    expect(l.flow.getSession()).toBeNull();
    expect(cardLines(l.controller.getSnapshot().card)[1]).toBe('Say a budget, e.g. tonight 50');
    expect(l.state.listSessionHolds()).toEqual([]);
    expect(l.submitSpy.calls).toEqual([]);
  });

  it('every cue starts, labelled with the cue in upper case', async () => {
    for (const [said, label] of [
      ['today, 30', 'TODAY'],
      ['this evening 40 euros', 'THIS EVENING'],
      ['night out, eighty euros', 'NIGHT OUT'],
      ['Trip, 200', 'TRIP'],
    ] as const) {
      const l = await lens();
      await say(l, said);
      expect(l.flow.getSession()!.label).toBe(label);
      expect(cardLines(l.controller.getSnapshot().card)[0]!.startsWith(`${label} · €0 of €`)).toBe(true);
    }
  });
});

describe('router precedence', () => {
  it('with no session checkout is untouched: a checkout phrase reaches checkout and renders its normal card', async () => {
    const l = await lens();
    await say(l, 'Headphones for 150 euros');
    expect(l.submitSpy.calls).toEqual(['Headphones for 150 euros']);
    expect(lensText(l)).toContain('NO · €150.00 · Electronics');
    expect(l.flow.getSession()).toBeNull();
    // a sentence that merely starts with a cue is a checkout phrase, not a session
    await say(l, 'today headphones for 150 euros');
    expect(l.submitSpy.calls).toHaveLength(2);
    expect(l.flow.getSession()).toBeNull();
  });

  it('a start phrase never reaches checkout', async () => {
    const l = await lens();
    await say(l, 'tonight, fifty euros');
    expect(l.submitSpy.calls).toEqual([]);
  });

  it('while a session is active EVERY transcript goes to the session and checkout is never called', async () => {
    const l = await lens();
    await say(l, 'tonight, fifty euros');
    for (const said of ['Headphones for 150 euros', 'groceries 18 euros 50', 'New headphones', 'drinks, twelve', '', 'tonight 5']) {
      await say(l, said);
    }
    expect(l.submitSpy.calls).toEqual([]);
    expect(l.checkout.getView().result).toBeNull();
    expect(l.checkout.getView().savedCount).toBe(0);
    // the checkout-looking phrases became items, nothing was evaluated
    expect(l.flow.getSession()!.items.map((i) => i.amountCents)).toEqual([15000, 1850, 1200]);
  });

  it('on the END card transcripts still go to the session; after the session ends checkout is back', async () => {
    const l = await lens();
    await say(l, 'tonight, fifty euros');
    await say(l, 'drinks 12');
    await glasses(l, DOUBLE);
    await say(l, 'Headphones for 150 euros');
    expect(l.submitSpy.calls).toEqual([]);
    expect(l.flow.getSession()!.phase).toBe('ACTIVE');
    await glasses(l, DOUBLE); // END
    await glasses(l, DOUBLE); // discard
    expect(l.flow.getSession()).toBeNull();
    await say(l, 'Groceries eighteen euros fifty');
    expect(l.submitSpy.calls).toEqual(['Groceries eighteen euros fifty']);
  });

  it('flows are asked in registration order; the first claim wins; checkout is the default', async () => {
    const calls: string[] = [];
    const fallback = { submitTranscript: async (t: string) => void calls.push(`checkout:${t}`) };
    const router = new LensRouter(fallback);
    const mk = (id: string, claim: (t: string) => boolean): LensFlow => ({
      id,
      claims: claim,
      handleTranscript: async (t) => void calls.push(`${id}:${t}`),
    });
    const offA = router.register(mk('a', (t) => t.startsWith('a')));
    router.register(mk('b', (t) => t.startsWith('a') || t.startsWith('b')));
    await router.submitTranscript('abc');
    await router.submitTranscript('bcd');
    await router.submitTranscript('xyz');
    offA();
    await router.submitTranscript('abc');
    expect(calls).toEqual(['a:abc', 'b:bcd', 'checkout:xyz', 'b:abc']);
    expect(() => router.register(mk('b', () => true))).toThrow(/already registered/);
    // a throwing matcher never blocks checkout
    router.register({ id: 'broken', claims: () => { throw new Error('boom'); }, handleTranscript: async () => undefined });
    await router.submitTranscript('zzz');
    expect(calls.at(-1)).toBe('checkout:zzz');
  });

  it('taps go to the first flow that owns the lens, and to nobody otherwise', () => {
    const got: string[] = [];
    const router = new LensRouter({ submitTranscript: async () => undefined });
    let ownsB = false;
    router.register({ id: 'a', claims: () => false, handleTranscript: async () => undefined, ownsInput: () => false, onTap: () => void got.push('a:tap') });
    router.register({ id: 'b', claims: () => false, handleTranscript: async () => undefined, ownsInput: () => ownsB, onTap: () => void got.push('b:tap'), onDoubleTap: async () => void got.push('b:double') });
    expect(router.handleInput('tap')).toBe(false);
    expect(router.ownsLens()).toBe(false);
    ownsB = true;
    expect(router.ownsLens()).toBe(true);
    expect(router.handleInput('tap')).toBe(true);
    expect(router.handleInput('double')).toBe(true);
    expect(got).toEqual(['b:tap', 'b:double']);
  });
});

describe('tap = drop the most recent item', () => {
  it('each tap removes one, shows which, and with no items has no effect', async () => {
    const l = await lens();
    await say(l, 'tonight, fifty euros');
    await say(l, 'drinks, twelve');
    await say(l, 'taxi, forty-five');
    await glasses(l, TAP);
    expect(cardLines(l.controller.getSnapshot().card)).toEqual(['TONIGHT · €12 of €50', 'Removed taxi €45.00', '€38 left · Tap: undo']);
    await glasses(l, TYPELESS_TAP); // a real G2 tap carries no event type at all
    expect(cardLines(l.controller.getSnapshot().card)).toEqual(['TONIGHT · €0 of €50', 'Removed drinks €12.00', 'Double tap: end']);
    const card = l.controller.getSnapshot().card;
    await glasses(l, TAP);
    expect(l.controller.getSnapshot().card).toBe(card); // nothing happened
    expect(l.flow.getSession()!.items).toEqual([]);
  });
});

describe('double tap = end', () => {
  it('total zero: the session is cleared and the lens is back on the ready card', async () => {
    const l = await lens();
    await say(l, 'tonight, fifty euros');
    await glasses(l, DOUBLE);
    expect(l.flow.getSession()).toBeNull();
    expect(l.controller.getSnapshot().state).toBe('PTT_READY');
    expect(l.controller.getSnapshot().card!.headlineLine).toBe(READY);
    expect(shutdowns(l.adapter)).toEqual([]);
    // and now it IS the root screen again: a double tap shows the exit dialog, as before
    await glasses(l, DOUBLE);
    expect(shutdowns(l.adapter)).toEqual(['exitMode=1']);
  });

  it('otherwise the END card; double tap on it discards without logging', async () => {
    const l = await lens();
    await say(l, 'trip, fifty euros');
    await say(l, 'taxi, forty-five');
    await glasses(l, DOUBLE);
    expect(cardLines(l.controller.getSnapshot().card)).toEqual(['TRIP €45 · Log it?', 'Tap: log as pending', 'Double tap: discard']);
    const before = safe(l);
    await glasses(l, DOUBLE);
    expect(l.flow.getSession()).toBeNull();
    expect(l.state.listSessionHolds()).toEqual([]);
    expect(safe(l)).toBe(before);
    expect(cardLines(l.controller.getSnapshot().card)[1]).toBe('Nothing was logged');
    expect(shutdowns(l.adapter)).toEqual([]);
  });

  it('speaking an item on the END card returns to the active session and adds it', async () => {
    const l = await lens();
    await say(l, 'trip, fifty euros');
    await say(l, 'taxi, forty-five');
    await glasses(l, DOUBLE);
    expect(l.flow.getSession()!.phase).toBe('END');
    await say(l, 'drinks, twelve');
    expect(l.flow.getSession()!.phase).toBe('ACTIVE');
    expect(cardLines(l.controller.getSnapshot().card)).toEqual(['NO · €7 over', '+ drinks €12.00', 'Tap: drop · Double tap: end']);
    // no price on the END card changes nothing and stays on END
    await glasses(l, DOUBLE);
    await say(l, 'more');
    expect(l.flow.getSession()!.phase).toBe('END');
    expect(cardLines(l.controller.getSnapshot().card)[1]).toBe('Say the price, e.g. drinks 12');
  });
});

describe('log as pending, and undo', () => {
  it('tap on END records exactly ONE hold for the total; safe to spend drops by it; LOGGED card; session cleared', async () => {
    const l = await lens();
    const before = safe(l);
    await say(l, 'trip, fifty euros');
    await say(l, 'taxi, forty-five');
    await glasses(l, DOUBLE);
    await glasses(l, TAP);
    expect(cardLines(l.controller.getSnapshot().card)).toEqual(['LOGGED · €45 pending', 'Counts against safe to spend', 'Tap: undo']);
    expect(l.flow.getSession()).toBeNull();
    expect(l.state.listSessionHolds()).toHaveLength(1);
    expect(l.state.listSessionHolds()[0]).toMatchObject({ label: 'Trip', amountCents: 4500, categoryId: 'transport' });
    expect(before - safe(l)).toBe(4500);
    expect(l.state.cashEntries()).toEqual([]); // the cash ledger is never touched
    expect(shutdowns(l.adapter)).toEqual([]);
  });

  it('two taps in quick succession on END leave exactly one hold and the LOGGED card (the undo waits for a shown card)', async () => {
    const l = await lens();
    await say(l, 'trip, fifty euros');
    await say(l, 'taxi, forty-five');
    await glasses(l, DOUBLE);
    l.adapter.emitTestEvent(TAP);
    l.adapter.emitTestEvent(TAP);
    await tick(20);
    expect(l.state.listSessionHolds()).toHaveLength(1);
    expect(cardLines(l.controller.getSnapshot().card)).toEqual(['LOGGED · €45 pending', 'Counts against safe to spend', 'Tap: undo']);
    await glasses(l, TAP); // the shown LOGGED card can be undone
    expect(l.state.listSessionHolds()).toEqual([]);
  });

  it('two quick double taps on an active session leave the END card with the session intact', async () => {
    const l = await lens();
    await say(l, 'trip, fifty euros');
    await say(l, 'taxi, forty-five');
    l.adapter.emitTestEvent(DOUBLE);
    l.adapter.emitTestEvent(DOUBLE);
    await tick(20);
    expect(l.flow.getSession()).toMatchObject({ phase: 'END' });
    expect(l.flow.getSession()!.items).toHaveLength(1);
    expect(cardLines(l.controller.getSnapshot().card)).toEqual(['TRIP €45 · Log it?', 'Tap: log as pending', 'Double tap: discard']);
    expect(shutdowns(l.adapter)).toEqual([]);
  });

  it('a replay never double counts: the hold id derives from the session id', async () => {
    const l = await lens();
    await say(l, 'trip, fifty euros');
    await say(l, 'taxi, forty-five');
    await glasses(l, DOUBLE);
    // the same session was already logged (e.g. before a reload): the tap finds the hold and records nothing new
    l.state.addSessionHold(holdFor(l.flow.getSession()!, l.state.nowIso())!);
    const before = safe(l);
    await glasses(l, TAP);
    expect(l.state.listSessionHolds()).toHaveLength(1);
    expect(safe(l)).toBe(before);
    expect(l.state.listSessionHolds()[0]!.id).toBe(holdIdForSession('t1'));
  });

  it('tap on LOGGED removes the hold again and says nothing was logged', async () => {
    const l = await lens();
    const before = safe(l);
    await say(l, 'night out, fifty euros');
    await say(l, 'drinks, twelve');
    await glasses(l, DOUBLE);
    await glasses(l, TAP);
    await glasses(l, TAP);
    expect(l.state.listSessionHolds()).toEqual([]);
    expect(safe(l)).toBe(before);
    expect(cardLines(l.controller.getSnapshot().card)).toEqual(['Nothing logged', 'The pending hold was removed', 'Hold to speak']);
    expect(l.controller.getSnapshot().state).toBe('PTT_READY');
  });

  it('double tap on LOGGED keeps the hold and hands the lens back; it never exits', async () => {
    const l = await lens();
    await say(l, 'trip, fifty euros');
    await say(l, 'taxi, forty-five');
    await glasses(l, DOUBLE);
    await glasses(l, TAP);
    await glasses(l, DOUBLE);
    expect(l.state.listSessionHolds()).toHaveLength(1);
    expect(l.controller.getSnapshot().card!.headlineLine).toBe(READY);
    expect(shutdowns(l.adapter)).toEqual([]);
  });

  it('removing the hold on the phone while LOGGED is shown updates the lens', async () => {
    const l = await lens();
    await say(l, 'trip, fifty euros');
    await say(l, 'taxi, forty-five');
    await glasses(l, DOUBLE);
    await glasses(l, TAP);
    l.state.removeSessionHold(l.state.listSessionHolds()[0]!.id);
    await tick(5);
    expect(cardLines(l.controller.getSnapshot().card)[0]).toBe('Nothing logged');
  });

  it('a hold with mixed categories carries none', async () => {
    const l = await lens();
    await say(l, 'trip, fifty euros');
    await say(l, 'taxi, forty-five');
    await say(l, 'drinks, three');
    await glasses(l, DOUBLE);
    await glasses(l, TAP);
    expect(l.state.listSessionHolds()[0]).not.toHaveProperty('categoryId');
  });
});

describe('double tap never opens the exit dialog while the session owns the lens', () => {
  it('during ACTIVE, END and LOGGED', async () => {
    const l = await lens();
    await say(l, 'tonight, fifty euros');
    await glasses(l, DOUBLE); // empty: cleared -> ready (exit possible again)
    expect(shutdowns(l.adapter)).toEqual([]);
    await say(l, 'tonight, fifty euros');
    await say(l, 'drinks 12');
    expect(l.controller.getSnapshot().state).toBe('CHECKOUT');
    await glasses(l, DOUBLE); // END
    await glasses(l, DOUBLE); // discard -> notice card
    await say(l, 'trip, fifty euros');
    await say(l, 'taxi 10');
    await glasses(l, DOUBLE);
    await glasses(l, TAP); // LOGGED
    await glasses(l, DOUBLE);
    expect(shutdowns(l.adapter)).toEqual([]);
  });

  it('even when the shell is back on the ready state while a session still runs (e.g. after an aborted capture)', async () => {
    const l = await lens();
    await say(l, 'tonight, fifty euros');
    await say(l, 'drinks 12');
    await l.controller.presentReadyCard(); // the lens shows the ready card, the session is still running
    expect(l.controller.getSnapshot().state).toBe('PTT_READY');
    await glasses(l, DOUBLE);
    expect(shutdowns(l.adapter)).toEqual([]);
    // the double tap showed the session again and changed nothing
    expect(cardLines(l.controller.getSnapshot().card)[0]).toBe('TONIGHT · €12 of €50');
    expect(l.flow.getSession()!.items).toHaveLength(1);
    expect(l.flow.getSession()!.phase).toBe('ACTIVE');
  });

  it('a tap while the lens shows something else only shows the session again (nothing is dropped unseen)', async () => {
    const l = await lens();
    await say(l, 'tonight, fifty euros');
    await say(l, 'drinks 12');
    await l.controller.presentReadyCard();
    await glasses(l, TAP);
    expect(l.flow.getSession()!.items).toHaveLength(1);
    expect(cardLines(l.controller.getSnapshot().card)[0]).toBe('TONIGHT · €12 of €50');
    await glasses(l, TAP);
    expect(l.flow.getSession()!.items).toHaveLength(0);
  });

  it('with no session and no session card the shell is exactly as before (root double tap exits)', async () => {
    const l = await lens();
    await glasses(l, DOUBLE);
    expect(shutdowns(l.adapter)).toEqual(['exitMode=1']);
  });

  it('taps and double taps are ignored while the mic is listening', async () => {
    const l = await lens();
    await say(l, 'tonight, fifty euros');
    await say(l, 'drinks 12');
    expect(await l.controller.startPttListening()).toBe(true);
    await glasses(l, TAP);
    await glasses(l, DOUBLE);
    expect(l.flow.getSession()!.items).toHaveLength(1);
    expect(l.flow.getSession()!.phase).toBe('ACTIVE');
    expect(shutdowns(l.adapter)).toEqual([]);
  });
});

describe('a tap during a session never triggers checkout Save for later', () => {
  it('a NO card on the lens, then a session: the tap belongs to the session', async () => {
    const l = await lens();
    await say(l, 'Headphones for 150 euros');
    expect(l.checkout.getView().canSave).toBe(true);
    await say(l, 'tonight, fifty euros');
    expect(l.checkout.getView().canSave).toBe(false);
    await say(l, 'drinks 12');
    await glasses(l, TAP);
    expect(l.checkout.getView().savedCount).toBe(0);
    expect(l.state.listWishlist()).toEqual([]);
    expect(l.flow.getSession()!.items).toHaveLength(0); // the tap dropped the session's own item
  });

  it('a checkout that finishes late never paints over the session card and offers no Save', async () => {
    const l = await lens();
    await say(l, 'tonight, fifty euros');
    await say(l, 'drinks 12');
    const card = l.controller.getSnapshot().card;
    // a checkout started before the session (e.g. a slow interpretation) completes now
    await l.checkout.submitTranscript('Headphones for 150 euros', 'typed');
    expect(l.controller.getSnapshot().card).toBe(card);
    expect(l.checkout.getView().canSave).toBe(false);
    await glasses(l, TAP);
    expect(l.checkout.getView().savedCount).toBe(0);
    expect(l.state.listWishlist()).toEqual([]);
    await l.checkout.save();
    expect(l.state.listWishlist()).toEqual([]);
  });

  it('without a session Save still works from the lens tap (checkout unchanged)', async () => {
    const l = await lens();
    await say(l, 'Headphones for 150 euros');
    await glasses(l, TAP);
    expect(l.checkout.getView()).toMatchObject({ saveStatus: 'SAVED', savedCount: 1 });
  });
});

describe('boot: a remembered session is shown again once the shell is ready', () => {
  const saved = (phase: 'ACTIVE' | 'END'): SpendingSession => {
    let s = startSession({ id: 'old1', label: 'TRIP', budgetCents: 5000, currency: 'EUR', createdAtIso: '2026-11-24T18:05:00Z' });
    const a = addItem(s, { label: 'taxi', amountCents: 4500, categoryId: 'transport' });
    if (!a.ok) throw new Error('x');
    s = a.session;
    if (phase === 'END') {
      const e = endSession(s);
      if (e.kind !== 'CONFIRM') throw new Error('x');
      s = e.session;
    }
    return s;
  };

  it('ACTIVE: its card appears after boot, and taps then act on it', async () => {
    const l = await lens({ noBoot: true });
    expect(l.flow.restore({ session: saved('ACTIVE'), holds: [] })).toBe(true);
    expect(l.controller.getSnapshot().card).toBeNull();
    await l.controller.boot();
    await tick(10);
    expect(cardLines(l.controller.getSnapshot().card)).toEqual(['TRIP · €45 of €50', 'Resumed · 1 item', '€5 left · Tap: undo']);
    await glasses(l, TAP);
    expect(l.flow.getSession()!.items).toEqual([]);
  });

  it('END: the END card appears; a tap logs it once', async () => {
    const l = await lens({ noBoot: true });
    l.flow.restore({ session: saved('END'), holds: [] });
    await l.controller.boot();
    await tick(10);
    expect(cardLines(l.controller.getSnapshot().card)).toEqual(['TRIP €45 · Log it?', 'Tap: log as pending', 'Double tap: discard']);
    await glasses(l, TAP);
    expect(l.state.listSessionHolds()).toHaveLength(1);
  });

  it('when the shell is already ready it is shown at once; with no session nothing is shown', async () => {
    const l = await lens();
    expect(l.controller.getSnapshot().card!.headlineLine).toBe(READY);
    l.flow.restore({ session: saved('ACTIVE'), holds: [] });
    await tick(10);
    expect(cardLines(l.controller.getSnapshot().card)[0]).toBe('TRIP · €45 of €50');
    const m = await lens({ noBoot: true });
    await m.controller.boot();
    await tick(10);
    expect(m.controller.getSnapshot().card!.headlineLine).toBe(READY);
  });

  it('restoring refuses a session in another currency, or into a started state', async () => {
    const l = await lens({ noBoot: true });
    expect(l.flow.restore({ session: { ...saved('ACTIVE'), currency: 'USD' }, holds: [] })).toBe(false);
    expect(l.flow.getSession()).toBeNull();
    expect(l.flow.restore({ session: saved('ACTIVE'), holds: [] })).toBe(true);
    expect(l.flow.restore({ session: saved('ACTIVE'), holds: [] })).toBe(false);
  });

  it('restored holds count against safe to spend', async () => {
    const l = await lens({ noBoot: true, state: new SyntheticSessionState() });
    const before = safe(l);
    l.flow.restore({ session: null, holds: [{ id: 'session-hold:old', label: 'Trip', amountCents: 2500, currency: 'EUR', createdAtIso: '2026-11-24T18:05:00Z' }] });
    expect(before - safe(l)).toBe(2500);
  });
});

describe('every session lens line fits 36 display units', () => {
  it('across start, items, over budget, drop, END, LOGGED, notices, long labels and large amounts', async () => {
    const l = await lens();
    const seen: string[][] = [];
    const snap = (): void => {
      const c = l.controller.getSnapshot().card!;
      for (const line of [c.bannerLine, c.headlineLine, c.reasonLine, c.actionHintLine]) {
        expect(measureDisplayUnits(line), line).toBeLessThanOrEqual(36);
      }
      seen.push(cardLines(c));
    };
    for (const start of ['this evening, ninety nine thousand euros', 'night out, 50 euros', 'tonight, 0.50 euros', 'tonight, fifty euros']) {
      const m = await lens();
      const check = (): void => {
        const c = m.controller.getSnapshot().card!;
        for (const line of [c.bannerLine, c.headlineLine, c.reasonLine, c.actionHintLine]) {
          expect(measureDisplayUnits(line), `${line} (${start})`).toBeLessThanOrEqual(36);
        }
        seen.push(cardLines(c));
      };
      await say(m, start);
      check();
      for (const item of [
        'a really quite remarkably long description of the thing we bought 12.34',
        'taxi, forty-five',
        '99999.99 for the extra large amount of money',
        'drinks, twelve',
        'x\u202E\u2066 bidi 5',
        '日本語の長い説明 50',
        'more',
        'tonight, 20 euros',
      ]) {
        await say(m, item);
        check();
      }
      for (let i = 0; i < 4; i += 1) {
        await glasses(m, TAP);
        check();
      }
      await say(m, 'dinner 31.50');
      await glasses(m, DOUBLE);
      check();
      await say(m, 'trailing item 1');
      await glasses(m, DOUBLE);
      check();
      await glasses(m, TAP);
      check();
      await glasses(m, TAP);
      check();
    }
    await say(l, 'tonight, fifty dollars');
    snap();
    await say(l, 'tonight');
    snap();
    expect(seen.length).toBeGreaterThan(40);
  });
});
