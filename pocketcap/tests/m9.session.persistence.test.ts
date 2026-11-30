/**
 * M9: the spending session (including its END card) and the pending session holds are remembered as an optional
 * top-level field of the encrypted v2 document, next to `plan` and `note`: backward compatible, no version bump,
 * and a malformed value is dropped on its own without discarding the rest of the document.
 */
import { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AppPersistence, DOCUMENT_VERSION, collectSaved, parseDocument } from '../src/app/persistence.ts';
import { SecureStore, type CryptoLike, type KeyStore, type StorageLike } from '../src/app/secureStore.ts';
import { PocketCapSpendingSession, SyntheticSessionState } from '../src/shell/index.ts';
import { parseSavedSpending, type SavedSpendingSession } from '../src/session/index.ts';
import { DOUBLE, glasses, lens, say, tick } from './helpers/m9Lens.ts';

const CRYPTO = webcrypto as unknown as CryptoLike;
class MemStorage implements StorageLike {
  readonly map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
}
class MemKeys implements KeyStore {
  key: CryptoKey | null = null;
  async get(): Promise<CryptoKey | null> {
    return this.key;
  }
  async put(k: CryptoKey): Promise<void> {
    this.key = k;
  }
  async remove(): Promise<void> {
    this.key = null;
  }
}
const store = (s: MemStorage, k: MemKeys): SecureStore => new SecureStore({ storage: s, keys: k, crypto: CRYPTO });

const HOLD = { id: 'session-hold:old', label: 'Trip', amountCents: 2500, currency: 'EUR', createdAtIso: '2026-11-24T18:05:00Z' };
const SESSION = {
  id: 's9',
  label: 'TRIP',
  budgetCents: 5000,
  currency: 'EUR',
  phase: 'END',
  items: [{ id: 's9:1', label: 'taxi', amountCents: 4500, categoryId: 'transport' }],
  seq: 2,
  createdAtIso: '2026-11-24T18:05:00Z',
};
const doc = (extra: Record<string, unknown>): string =>
  JSON.stringify({
    v: DOCUMENT_VERSION,
    app: null,
    connection: null,
    byok: null,
    exchange: null,
    note: 'remember the milk',
    ...extra,
  });

describe('round trip through the encrypted document', () => {
  it('writes the session (END) and the holds, and a fresh launch restores both', async () => {
    const storage = new MemStorage();
    const keys = new MemKeys();
    const l = await lens();
    await say(l, 'trip, fifty euros');
    await say(l, 'taxi, forty-five');
    await glasses(l, DOUBLE); // END
    l.state.addSessionHold(HOLD);
    const p = new AppPersistence(store(storage, keys), () => collectSaved(l.state, null), { delayMs: 0, collectSpending: () => l.flow.collect() });
    await p.load();
    p.schedule();
    await p.flush();

    const reopened = new AppPersistence(store(storage, keys), () => collectSaved(new SyntheticSessionState(), null), { delayMs: 0 });
    const loaded = await reopened.load();
    expect(loaded.spendingSession?.session).toMatchObject({ id: 't1', label: 'TRIP', phase: 'END', budgetCents: 5000 });
    expect(loaded.spendingSession?.holds).toEqual([HOLD]);

    // a new launch: state + flow restored, the END card is shown once the shell is ready
    const fresh = await lens({ noBoot: true });
    expect(fresh.flow.restore(loaded.spendingSession!)).toBe(true);
    expect(fresh.state.listSessionHolds()).toEqual([HOLD]);
    await fresh.controller.boot();
    await tick(10);
    expect(fresh.controller.getSnapshot().card!.bodyText.split('\n')).toEqual(['TRIP €45 · Log it?', 'Tap: log as pending', 'Double tap: discard']);
  });

  it('writes the field only while there is something to remember, and keeps the rest of the document', async () => {
    const storage = new MemStorage();
    const keys = new MemKeys();
    const s = new SyntheticSessionState();
    const flow = new PocketCapSpendingSession(
      (await lens({ noBoot: true })).controller,
      s,
    );
    const p = new AppPersistence(store(storage, keys), () => collectSaved(s, null), { delayMs: 0, collectSpending: () => flow.collect() });
    await p.load();
    await p.setNote('keep me');
    expect((await new AppPersistence(store(storage, keys), () => collectSaved(s, null)).load()).spendingSession).toBeUndefined();
    s.addSessionHold(HOLD);
    p.schedule();
    await p.flush();
    const again = await new AppPersistence(store(storage, keys), () => collectSaved(s, null)).load();
    expect(again.spendingSession).toEqual({ session: null, holds: [HOLD] });
    expect(again.note).toBe('keep me');
    s.removeSessionHold(HOLD.id);
    p.schedule();
    await p.flush();
    expect((await new AppPersistence(store(storage, keys), () => collectSaved(s, null)).load()).spendingSession).toBeUndefined();
  });

  it('later writes of other fields (the note) keep the session', async () => {
    const storage = new MemStorage();
    const keys = new MemKeys();
    const s = new SyntheticSessionState();
    s.addSessionHold(HOLD);
    const flow = new PocketCapSpendingSession((await lens({ noBoot: true })).controller, s);
    const p = new AppPersistence(store(storage, keys), () => collectSaved(s, null), { delayMs: 0, collectSpending: () => flow.collect() });
    await p.load();
    await p.setNote('later');
    const loaded = await new AppPersistence(store(storage, keys), () => collectSaved(s, null)).load();
    expect(loaded.spendingSession?.holds).toEqual([HOLD]);
    expect(loaded.note).toBe('later');
  });
});

describe('backward compatible, no version bump', () => {
  it('a document without the field reads exactly as before', () => {
    const d = parseDocument(doc({}));
    expect(d.spendingSession).toBeUndefined();
    expect(d.note).toBe('remember the milk');
    expect(DOCUMENT_VERSION).toBe(2);
  });

  it('a valid field is read from the v2 document', () => {
    const d = parseDocument(doc({ spendingSession: { session: SESSION, holds: [HOLD] } }));
    expect(d.spendingSession?.session?.phase).toBe('END');
    expect(d.spendingSession?.holds).toEqual([HOLD]);
    expect(d.note).toBe('remember the milk');
    expect(parseDocument(doc({ spendingSession: { holds: [HOLD] } })).spendingSession).toEqual({ session: null, holds: [HOLD] });
  });
});

describe('a malformed field is dropped, never the rest of the document', () => {
  const bad: Array<[string, unknown]> = [
    ['a string', 'nope'],
    ['an array', []],
    ['null', null],
    ['an empty object', {}],
    ['an unknown key', { session: null, holds: [HOLD], extra: 1 }],
    ['a float amount', { session: { ...SESSION, items: [{ ...SESSION.items[0], amountCents: 45.5 }] }, holds: [] }],
    ['a negative amount', { session: { ...SESSION, items: [{ ...SESSION.items[0], amountCents: -1 }] }, holds: [] }],
    ['an unknown phase', { session: { ...SESSION, phase: 'DONE' }, holds: [] }],
    ['an unknown label', { session: { ...SESSION, label: 'LUNCH' }, holds: [] }],
    ['a zero budget', { session: { ...SESSION, budgetCents: 0 }, holds: [] }],
    ['an unknown currency', { session: { ...SESSION, currency: 'XXX' }, holds: [] }],
    ['an END session with no items', { session: { ...SESSION, items: [] }, holds: [] }],
    ['a seq that could reuse an id', { session: { ...SESSION, seq: 1 }, holds: [] }],
    ['duplicate item ids', { session: { ...SESSION, items: [SESSION.items[0], SESSION.items[0]], seq: 5 }, holds: [] }],
    ['a bad hold', { session: null, holds: [{ ...HOLD, amountCents: 0 }] }],
    ['a hold that is a string', { session: null, holds: ['x'] }],
    ['duplicate hold ids', { session: null, holds: [HOLD, HOLD] }],
    ['holds that are not an array', { session: null, holds: {} }],
    ['too many holds', { session: null, holds: Array.from({ length: 51 }, (_, i) => ({ ...HOLD, id: `session-hold:${i}` })) }],
    ['one bad hold among good ones', { session: SESSION, holds: [HOLD, { ...HOLD, id: 'x y' }] }],
  ];

  it.each(bad)('%s', (_name, value) => {
    const d = parseDocument(doc({ spendingSession: value, plan: undefined }));
    expect(d.spendingSession).toBeUndefined();
    expect(d.note).toBe('remember the milk'); // the rest of the document survives
    expect(d.app).toBeNull();
  });

  it('the parser itself never throws on hostile input', () => {
    for (const v of [undefined, 0, NaN, 'x', [], {}, { session: {}, holds: [] }, { session: [], holds: [] }, { session: { items: 'x' } }]) {
      expect(() => parseSavedSpending(v)).not.toThrow();
    }
    const ok: SavedSpendingSession | undefined = parseSavedSpending({ session: SESSION, holds: [HOLD] });
    expect(ok).toBeDefined();
  });
});
