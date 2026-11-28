/** The encrypted, local-only spending note (src/app/spendingNote.ts + AppPersistence.setNote). No network, no DOM. */
import { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AppPersistence, STORAGE_KEY, collectSaved, parseDocument, type SavedApp } from '../src/app/persistence.ts';
import { LEGACY_KEY, SecureStore, type CryptoLike, type KeyStore, type StorageLike } from '../src/app/secureStore.ts';
import { SPENDING_NOTE_MAX, normalizeSpendingNote, parseSpendingNote } from '../src/app/spendingNote.ts';
import { SyntheticSessionState } from '../src/shell/index.ts';

const CRYPTO = webcrypto as unknown as CryptoLike;
class MemStorage implements StorageLike {
  readonly map = new Map<string, string>();
  failWrites = false;
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    if (this.failWrites) throw new Error('quota');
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
const mk = (storage: StorageLike | null, keys: KeyStore | null): SecureStore => new SecureStore({ storage, keys, crypto: CRYPTO });
const NEVER = (): SavedApp => {
  throw new Error('not used');
};
const ONBOARDING = { source: 'wallet', chain: 'base', skipped: false } as const;
const state = new SyntheticSessionState();
const collect = (): SavedApp => collectSaved(state, ONBOARDING);
const SECRET = 'saving for dentist, shame about takeaways';

async function ready(storage = new MemStorage(), keys = new MemKeys()): Promise<{ p: AppPersistence; storage: MemStorage; keys: MemKeys }> {
  const p = new AppPersistence(mk(storage, keys), collect, { delayMs: 0 });
  await p.load();
  return { p, storage, keys };
}
const reload = async (storage: MemStorage, keys: MemKeys): Promise<ReturnType<typeof parseDocument>> => new AppPersistence(mk(storage, keys), NEVER).load();

describe('spending note: validation', () => {
  it('trims, bounds and rejects control characters', () => {
    expect(normalizeSpendingNote('  hi\r\nthere ')).toBe('hi\nthere');
    expect(normalizeSpendingNote('   ')).toBe('');
    expect(normalizeSpendingNote('x'.repeat(SPENDING_NOTE_MAX))).toHaveLength(SPENDING_NOTE_MAX);
    expect(normalizeSpendingNote('x'.repeat(SPENDING_NOTE_MAX + 1))).toBeNull();
    expect(normalizeSpendingNote('a\u0000b')).toBeNull();
    expect(normalizeSpendingNote(5)).toBeNull();
    expect(parseSpendingNote('')).toBeUndefined();
    expect(parseSpendingNote({})).toBeUndefined();
  });
  it('old documents without a note parse as before; invalid stored notes read as none', () => {
    const base = { v: 2, app: null, connection: null, byok: null, exchange: null };
    expect(parseDocument(JSON.stringify(base)).note).toBeUndefined();
    expect('note' in parseDocument(JSON.stringify(base))).toBe(false);
    expect(parseDocument(JSON.stringify({ ...base, note: 'ok' })).note).toBe('ok');
    expect(parseDocument(JSON.stringify({ ...base, note: 'x'.repeat(SPENDING_NOTE_MAX + 1) })).note).toBeUndefined();
    expect(parseDocument(JSON.stringify({ ...base, note: 7 })).note).toBeUndefined();
  });
});

describe('spending note: encrypted persistence', () => {
  it('saves durably, only encrypted, survives relaunch and preserves other fields', async () => {
    const { p, storage, keys } = await ready();
    expect(await p.setPlan({ subscriptionId: 'sub_1', status: 'trialing', trialEnd: null } as never)).toBeDefined();
    const conn = { clientId: 'client-1', refreshToken: 'REFRESH-TOKEN-1234', scope: 'balances:read', connectedAt: '2026-11-24T18:00:00.000Z' };
    await p.setConnection(conn);
    expect(await p.setNote(`  ${SECRET} `)).toBe('saved');
    expect(p.note()).toBe(SECRET);
    expect(storage.getItem(STORAGE_KEY)).not.toContain('dentist');
    expect([...storage.map.keys()]).toEqual([STORAGE_KEY]);
    const doc = await reload(storage, keys);
    expect(doc.note).toBe(SECRET);
    expect(doc.connection).toEqual(conn);
    expect(doc.app?.onboarding).toEqual(ONBOARDING);
    // Later writes of other fields keep the note.
    await p.setConnection(null);
    expect((await reload(storage, keys)).note).toBe(SECRET);
  });

  it('empty or null input deletes it durably; invalid input changes nothing', async () => {
    const { p, storage, keys } = await ready();
    await p.setNote(SECRET);
    expect(await p.setNote('x'.repeat(SPENDING_NOTE_MAX + 1))).toBe('invalid');
    expect(p.note()).toBe(SECRET);
    expect(await p.setNote('   ')).toBe('saved');
    expect(p.note()).toBeNull();
    expect((await reload(storage, keys)).note).toBeUndefined();
    await p.setNote(SECRET);
    expect(await p.setNote(null)).toBe('saved');
    expect((await reload(storage, keys)).note).toBeUndefined();
  });

  it('a failed encrypted write reports failed and restores the last durable note', async () => {
    const { p, storage, keys } = await ready();
    await p.setNote('first');
    storage.failWrites = true;
    expect(await p.setNote('second')).toBe('failed');
    expect(p.note()).toBe('first');
    expect(await p.setNote(null)).toBe('failed');
    expect(p.note()).toBe('first');
    storage.failWrites = false;
    expect((await reload(storage, keys)).note).toBe('first');
  });

  it('without an encrypted store the note is memory-only and nothing is written', async () => {
    const storage = new MemStorage();
    const p = new AppPersistence(mk(storage, null), collect, { delayMs: 0 });
    await p.load();
    expect(await p.setNote(SECRET)).toBe('memory-only');
    expect(p.note()).toBe(SECRET);
    expect(await p.setNote('')).toBe('memory-only');
    expect(p.note()).toBeNull();
    expect(storage.map.size).toBe(0);
    const none = new AppPersistence(null, collect);
    expect(await none.setNote('x')).toBe('memory-only');
  });

  it('serialises concurrent saves and removes in call order', async () => {
    const { p, storage, keys } = await ready();
    const results = await Promise.all([p.setNote('a'), p.setNote('b'), p.setNote(null), p.setNote('last')]);
    expect(results).toEqual(['saved', 'saved', 'saved', 'saved']);
    expect(p.note()).toBe('last');
    expect((await reload(storage, keys)).note).toBe('last');
    const [, r2] = await Promise.all([p.setNote('c'), p.setNote(null)]);
    expect(r2).toBe('saved');
    expect((await reload(storage, keys)).note).toBeUndefined();
  });

  it('reset clears the note and the ciphertext, and later saves are refused', async () => {
    const { p, storage, keys } = await ready();
    await p.setNote(SECRET);
    await p.clear();
    expect(p.note()).toBeNull();
    expect(storage.map.size).toBe(0);
    expect(keys.key).toBeNull();
    expect(await p.setNote('again')).toBe('failed');
    expect(p.note()).toBeNull();
    expect(storage.map.size).toBe(0);
  });

  it('a note in the legacy plaintext value is never loaded or migrated', async () => {
    const storage = new MemStorage();
    const keys = new MemKeys();
    storage.map.set(LEGACY_KEY, JSON.stringify({ ...collect(), note: SECRET }));
    expect(parseDocument(storage.getItem(LEGACY_KEY)).note).toBeUndefined();
    const p = new AppPersistence(mk(storage, keys), collect, { delayMs: 0 });
    const doc = await p.load();
    expect(doc.app).not.toBeNull(); // the legacy app part did migrate
    expect(doc.note).toBeUndefined();
    expect(p.note()).toBeNull();
    // Even after a later write, the note is not resurrected.
    await p.setConnection(null);
    expect((await reload(storage, keys)).note).toBeUndefined();
  });

  it('a v2-shaped legacy plaintext value is never migrated, not even on later encrypted reloads', async () => {
    const storage = new MemStorage();
    const keys = new MemKeys();
    storage.map.set(LEGACY_KEY, JSON.stringify({ v: 2, app: collect(), connection: null, byok: null, exchange: null, note: SECRET }));
    const p = new AppPersistence(mk(storage, keys), collect, { delayMs: 0 });
    const doc = await p.load();
    expect(doc.note).toBeUndefined();
    expect(p.note()).toBeNull();
    await p.setConnection(null);
    expect((await reload(storage, keys)).note).toBeUndefined();
    expect((await reload(storage, keys)).note).toBeUndefined();
    expect(JSON.stringify([...storage.map.values()])).not.toContain(SECRET);
  });
});
