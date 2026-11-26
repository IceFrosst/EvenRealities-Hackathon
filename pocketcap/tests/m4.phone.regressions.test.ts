/**
 * Regression tests for the M4 phone review blockers:
 *  1. stale/contradictory cash balance + undo state, and post-write reloads dropped while a read
 *     was in flight;
 *  2. removing the selected category must not leave its name/limit in the cap form;
 *  plus retry hints that only promise "never twice" for keyed cash writes.
 */
import { describe, expect, it } from 'vitest';
import {
  PhoneController,
  SAFE_RETRY_HINT,
  SAFE_UNDO_RETRY_HINT,
  displayedCashCents,
  nextSelection,
  postedCashView,
  recheckFreshness,
  wishlistRowView,
  type PhoneData,
  type PhonePort,
  type PhoneState,
  type PortResult,
} from '../src/phone/index.ts';
import { FIXTURE_CLOCK_ISO, FixturePhonePort } from '../src/phone/fixtures/fixturePort.ts';

type ReadResult = PortResult<{ readonly data: PhoneData }>;

/**
 * Fixture whose readData() can be held open: a held read captures the data at call time (like a
 * real round trip whose response is computed before a later write) and resolves only on release.
 */
function gatedPort() {
  const base = new FixturePhonePort();
  const held: { resolve: (r: ReadResult) => void; result: ReadResult }[] = [];
  let hold = false;
  let failNextRead = false;
  let reads = 0;
  const readData = async (): Promise<ReadResult> => {
    reads += 1;
    if (failNextRead) {
      failNextRead = false;
      throw new Error('read failed');
    }
    const result = await base.readData();
    if (!hold) return result;
    return new Promise<ReadResult>((resolve) => held.push({ result, resolve }));
  };
  // Every other method runs on the fixture itself (`this` = base), so writes and reads share state.
  const port = new Proxy(base, {
    get(target, prop) {
      if (prop === 'readData') return readData;
      const v = Reflect.get(target, prop, target) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  }) as PhonePort;
  return {
    base,
    port,
    holdReads: (on: boolean) => {
      hold = on;
    },
    failNextRead: () => {
      failNextRead = true;
    },
    heldCount: () => held.length,
    releaseNext: async () => {
      const h = held.shift();
      if (!h) throw new Error('no held read');
      h.resolve(h.result);
      await flush();
    },
    reads: () => reads,
  };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

function make(port: PhonePort) {
  let n = 0;
  return new PhoneController(port, { now: () => FIXTURE_CLOCK_ISO, newId: () => `phone-draft-${String(++n).padStart(4, '0')}` });
}

function postedView(s: PhoneState) {
  if (s.cash.step !== 'POSTED') throw new Error(`expected POSTED, got ${s.cash.step}`);
  return postedCashView(s, s.cash);
}

describe('M4 phone regressions: cash card never pairs a write with a stale read', () => {
  it('confirm stays pending until the post-write read settles; card and header show the new balance', async () => {
    const g = gatedPort();
    const c = make(g.port);
    await c.load();
    await c.previewCash({ amountText: '12.50', categoryId: 'dining' });
    g.holdReads(true);
    const confirming = c.confirmCash();
    await flush();
    expect(g.base.postedCount()).toBe(1);
    // Write applied, read still in flight: not yet "Logged" next to the old €50.00.
    expect(c.getState().cash.step).toBe('CONFIRM_PENDING');
    expect(displayedCashCents(c.getState())).toBe(5000);
    await g.releaseNext();
    await confirming;
    const v = postedView(c.getState());
    expect(v).toMatchObject({ fromWrite: false, cashBalanceCents: 3750, entry: { status: 'POSTED' } });
    expect(displayedCashCents(c.getState())).toBe(3750);
  });

  it('confirm succeeded but the refresh failed: card and header use the write, not the pre-spend read', async () => {
    const g = gatedPort();
    const c = make(g.port);
    await c.load();
    await c.previewCash({ amountText: '12.50', categoryId: 'dining' });
    g.failNextRead();
    await c.confirmCash();
    const s = c.getState();
    expect(s.load.kind).toBe('FAILED');
    expect(s.data?.cashEntries).toHaveLength(0); // last read predates the write
    expect(postedView(s)).toMatchObject({ fromWrite: true, cashBalanceCents: 3750, entry: { status: 'POSTED', amountCents: 1250 } });
    expect(displayedCashCents(s)).toBe(3750);
  });

  it('undo with a slow refresh shows the undone write at once; op becomes DONE only after the read', async () => {
    const g = gatedPort();
    const c = make(g.port);
    await c.load();
    await c.previewCash({ amountText: '12.50', categoryId: 'dining' });
    await c.confirmCash();
    const entryId = postedView(c.getState()).entry.entryId;
    g.holdReads(true);
    const undoing = c.undoCash(entryId);
    await flush();
    const mid = c.getState();
    expect(mid.data?.cashEntries[0]?.status).toBe('POSTED'); // read not back yet
    expect(postedView(mid)).toMatchObject({ fromWrite: true, cashBalanceCents: 5000, entry: { status: 'UNDONE' } });
    expect(displayedCashCents(mid)).toBe(5000);
    expect(c.op(`undo:${entryId}`).kind).toBe('PENDING');
    await g.releaseNext();
    await undoing;
    expect(postedView(c.getState())).toMatchObject({ fromWrite: false, cashBalanceCents: 5000, entry: { status: 'UNDONE' } });
    expect(c.op(`undo:${entryId}`).kind).toBe('DONE');
  });

  it('undo succeeded but the refresh failed: card shows UNDONE and the restored balance', async () => {
    const g = gatedPort();
    const c = make(g.port);
    await c.load();
    await c.previewCash({ amountText: '12.50', categoryId: 'dining' });
    await c.confirmCash();
    const entryId = postedView(c.getState()).entry.entryId;
    g.failNextRead();
    await c.undoCash(entryId);
    const s = c.getState();
    expect(s.load.kind).toBe('FAILED');
    expect(postedView(s)).toMatchObject({ fromWrite: true, cashBalanceCents: 5000, entry: { status: 'UNDONE' } });
    expect(displayedCashCents(s)).toBe(5000);
  });
});

describe('M4 phone regressions: reads are serialized with a trailing refresh', () => {
  it('a write that finishes while an older read is in flight still ends on post-write data', async () => {
    const g = gatedPort();
    const c = make(g.port);
    await c.load();
    g.holdReads(true);
    const olderRead = c.load(); // captures pre-write data, held open
    await flush();
    expect(g.heldCount()).toBe(1);
    g.holdReads(false);
    const saving = c.saveCategoryCap({ categoryId: 'dining', label: 'Dining', limitText: '150' });
    await flush();
    // The write is applied, but its refresh must wait for (not be swallowed by) the older read.
    expect(g.reads()).toBe(2);
    await g.releaseNext();
    await olderRead;
    expect(await saving).toBe(true);
    expect(g.reads()).toBe(3);
    expect(c.getState().data?.snapshot.categoryCaps.find((x) => x.categoryId === 'dining')?.monthlyLimitCents).toBe(15000);
    expect(c.op('cap').kind).toBe('DONE');
  });

  it('many loads during one read share a single trailing read', async () => {
    const g = gatedPort();
    const c = make(g.port);
    g.holdReads(true);
    const first = c.load();
    await flush();
    const a = c.load();
    const b = c.load();
    expect(a).toBe(b);
    g.holdReads(false);
    await g.releaseNext();
    await Promise.all([first, a, b]);
    expect(g.reads()).toBe(2);
    expect(c.getState().load.kind).toBe('READY');
  });
});

describe('M4 phone regressions: select fallback never keeps a removed category', () => {
  it('keeps a value that still exists', () => {
    expect(nextSelection('pets', ['groceries', 'pets', '__new__'])).toEqual({ value: 'pets', lost: false });
  });
  it('reports a removed selection so the cap form is refilled', () => {
    expect(nextSelection('pets', ['groceries', 'dining', '__new__'])).toEqual({ value: 'groceries', lost: true });
  });
  it('first fill of an empty select is not a loss', () => {
    expect(nextSelection('', ['groceries'])).toEqual({ value: 'groceries', lost: false });
  });
});

describe('M4 phone regressions: wishlist recheck answers vs. reads', () => {
  const id = 'wl-fixture-headphones';

  it('a read that started before the phone recheck does not drop the fresh answer (AHEAD is kept)', async () => {
    const g = gatedPort();
    const c = make(g.port);
    await c.load();
    g.holdReads(true);
    const early = c.load(); // captures the item before the recheck (recheckCount 0)
    await flush();
    const rechecking = c.recheck(id);
    await flush();
    expect(c.getState().rechecks[id]).toMatchObject({ status: 'RECHECKED', item: { recheckCount: 1 } });
    await g.releaseNext();
    await early;
    const mid = c.getState();
    expect(mid.data!.wishlist[0]!.recheckCount).toBe(0);
    expect(mid.rechecks[id]).toBeDefined();
    expect(wishlistRowView(mid, mid.data!.wishlist[0]!)).toMatchObject({ decision: 'NO', recheckCount: 1 });
    await g.releaseNext(); // trailing read after the recheck
    await rechecking;
    const s = c.getState();
    expect(s.data!.wishlist[0]!.recheckCount).toBe(1);
    expect(s.rechecks[id]).toMatchObject({ decision: 'NO' });
    expect(c.op(`recheck:${id}`).kind).toBe('DONE');
  });

  it('the refresh after a phone recheck failed: the answer and its count are still shown together', async () => {
    const g = gatedPort();
    const c = make(g.port);
    await c.load();
    g.failNextRead();
    await c.recheck(id);
    const s = c.getState();
    expect(s.load.kind).toBe('FAILED');
    expect(s.data!.wishlist[0]!.recheckCount).toBe(0);
    const row = wishlistRowView(s, s.data!.wishlist[0]!);
    expect(row).toMatchObject({ decision: 'NO', recheckCount: 1 });
    expect(row.resultText).toMatch(/^Now No: /);
  });

  it('recheckFreshness: newer item copy -> STALE; older copy -> AHEAD; gone -> STALE', async () => {
    const c = make(new FixturePhonePort());
    await c.load();
    await c.recheck(id);
    const rc = c.getState().rechecks[id]!;
    const item = rc.item;
    expect(recheckFreshness(rc, item)).toBe('CURRENT');
    expect(recheckFreshness(rc, { ...item, recheckCount: 2, lastRecheckVerdict: 'YES' })).toBe('STALE');
    expect(recheckFreshness(rc, { ...item, recheckCount: 0 })).toBe('AHEAD');
    expect(recheckFreshness(rc, { ...item, lastRecheckVerdict: 'REFRESH_REQUIRED' })).toBe('STALE');
    expect(recheckFreshness(rc, undefined)).toBe('STALE');
  });
});

describe('M4 phone regressions: retry hints', () => {
  it('"never twice" is promised only for keyed cash confirm and undo', async () => {
    const base = new FixturePhonePort();
    const c = make(base);
    await c.load();
    await c.previewCash({ amountText: '1', categoryId: 'dining' });
    base.failNext('confirmCashSpend', 'throw');
    await c.confirmCash();
    const s = c.getState().cash;
    expect(s.step === 'PREVIEW' && s.error?.message.endsWith(SAFE_RETRY_HINT)).toBe(true);
    await c.confirmCash();
    const flow = c.getState().cash;
    if (flow.step !== 'POSTED') throw new Error('expected POSTED');
    base.failNext('undoCashSpend', 'throw');
    await c.undoCash(flow.write.entry.entryId);
    const undoOp = c.op(`undo:${flow.write.entry.entryId}`);
    expect(undoOp.kind === 'FAILED' && undoOp.failure.message.endsWith(SAFE_UNDO_RETRY_HINT)).toBe(true);

    base.failNext('setCategoryCap', 'throw');
    await c.saveCategoryCap({ categoryId: 'dining', label: 'Dining', limitText: '1' });
    const capOp = c.op('cap');
    expect(capOp.kind).toBe('FAILED');
    if (capOp.kind === 'FAILED') expect(capOp.failure.message).not.toMatch(/never/);
    base.failNext('previewCashSpend', 'throw');
    await c.cancelCash();
    await c.previewCash({ amountText: '1', categoryId: 'dining' });
    const p = c.getState().cash;
    expect(p.step === 'EDIT' && /never logs anything/.test(p.error?.message ?? '')).toBe(true);
  });
});
