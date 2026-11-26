/**
 * Remembered on this phone across launches (src/app/persistence.ts + src/app/secureStore.ts): one
 * ENCRYPTED envelope under a versioned key (AES-GCM-256, fresh IV per write, non-extractable key in
 * an injected key store), debounced writes, all-or-nothing restore through the session state's own
 * validated APIs, corrupt / tampered / keyless values fall back to defaults and persist nothing, and
 * the ether.fi access token / verifier / live balance / transactions are never written. No DOM, no
 * network: storage, key store and fetch are in-memory doubles; the crypto is Node's WebCrypto.
 */
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  AppPersistence,
  STORAGE_KEY,
  STORAGE_VERSION,
  collectSaved,
  parseDocument,
  parseSaved,
  restoreSaved,
  type SavedApp,
} from '../src/app/persistence.ts';
import { ENVELOPE_KEY, LEGACY_KEY, SecureStore, type CryptoLike, type KeyStore, type StorageLike } from '../src/app/secureStore.ts';
import { runCheckout } from '../src/checkout/index.ts';
import { PhoneController, SessionPhonePort } from '../src/phone/index.ts';
import { SyntheticSessionState } from '../src/shell/index.ts';
import { createEtherfiConnector, createSampleEtherfiConnector } from '../src/sources/etherfi.ts';
import { EtherfiSource } from '../src/sources/moneySource.ts';

const CRYPTO = webcrypto as unknown as CryptoLike;

class MemStorage implements StorageLike {
  readonly map = new Map<string, string>();
  writes = 0;
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.writes += 1;
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
}

/** In-memory key store: keeps the CryptoKey object, like IndexedDB would (never bytes). */
class MemKeys implements KeyStore {
  key: CryptoKey | null = null;
  puts = 0;
  async get(): Promise<CryptoKey | null> {
    return this.key;
  }
  async put(k: CryptoKey): Promise<void> {
    this.puts += 1;
    this.key = k;
  }
  async remove(): Promise<void> {
    this.key = null;
  }
}

const store = (storage: StorageLike | null, keys: KeyStore | null, crypto: CryptoLike | null = CRYPTO): SecureStore => new SecureStore({ storage, keys, crypto });

/** A session with every kind of remembered change: profile, payday, limit, shortcut, bill, cash (+ undo), saved item + recheck. */
async function usedSession(): Promise<SyntheticSessionState> {
  const state = new SyntheticSessionState();
  let n = 0;
  const phone = new PhoneController(new SessionPhonePort(state), { now: () => state.nowIso(), newId: () => `phone-draft-test-${(n += 1)}` });
  await phone.load();
  await phone.saveProfile({ bankBalanceText: '600', paydayDate: '2026-12-01', goalName: 'New laptop', goalTargetText: '600', goalSavedText: '450' });
  await phone.saveCategoryCap({ categoryId: 'dining', label: 'Eating out', limitText: '150' });
  await phone.addCorrection({ phrase: 'corner shop', categoryId: 'groceries' });
  await phone.decideBill('bill-streaming-suggested', 'CONFIRM');
  for (const [amount, cat] of [['12.50', 'dining'], ['4', 'groceries']] as const) {
    await phone.previewCash({ amountText: amount, categoryId: cat });
    await phone.confirmCash();
    await phone.cancelCash();
  }
  const first = state.cashEntries()[0]!;
  await phone.undoCash(first.entryId);
  // Save a NO from the glasses checkout, then recheck it once.
  const outcome = runCheckout(state.snapshot(), { transcript: 'headphones for 150 euros', requestId: 'm3-test-no', nowIso: state.nowIso() });
  expect(outcome.decision).toBe('NO');
  expect(state.saveToWishlist(outcome, state.nowIso()).status).toBe('SAVED');
  state.recheckWishlist(state.listWishlist()[0]!.itemId);
  return state;
}

const ONBOARDING = { source: 'wallet', chain: 'base', skipped: false } as const;
const NEVER = (): SavedApp => {
  throw new Error('not used');
};

/** Writes the state once and returns where it went. */
async function saveOnce(state: SyntheticSessionState, storage: MemStorage, keys: MemKeys): Promise<AppPersistence> {
  const p = new AppPersistence(store(storage, keys), () => collectSaved(state, ONBOARDING), { delayMs: 0 });
  await p.load();
  p.schedule();
  await p.flush();
  return p;
}

describe('persistence: encrypted round trip', () => {
  it('setup edits, bills, cash (with undo), saved items and the finished first run survive a relaunch', async () => {
    const state = await usedSession();
    const storage = new MemStorage();
    const keys = new MemKeys();
    await saveOnce(state, storage, keys);
    const raw = storage.getItem(STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(STORAGE_KEY).toBe('two-cents:app:v2');

    // "Relaunch": a fresh state restored from what was written, through the same key store.
    const reopened = new AppPersistence(store(storage, keys), NEVER);
    const loaded = (await reopened.load()).app;
    expect(reopened.memoryOnly).toBe(false);
    expect(loaded).not.toBeNull();
    expect(loaded!.v).toBe(STORAGE_VERSION);
    expect(loaded!.onboarding).toEqual(ONBOARDING);
    const next = new SyntheticSessionState();
    expect(restoreSaved(next, loaded!)).toBe(true);

    expect(next.getSetup()).toEqual(state.getSetup());
    expect(next.snapshot().snapshotId).toBe(state.snapshot().snapshotId);
    expect(next.cashBalanceCents()).toBe(state.cashBalanceCents());
    expect(next.cashEntries().map((e) => [e.entryId, e.draftId, e.amountCents, e.categoryId, e.status, e.idempotencyKey])).toEqual(
      state.cashEntries().map((e) => [e.entryId, e.draftId, e.amountCents, e.categoryId, e.status, e.idempotencyKey]),
    );
    expect(next.listWishlist()).toEqual(state.listWishlist());
    expect(next.getSetup().userCategoryCorrections.map((c) => c.phraseNormalized)).toEqual(['corner shop']);
    expect(next.getSetup().recurringBills.find((b) => b.id === 'bill-streaming-suggested')?.status).toBe('CONFIRMED');
    // Same verdicts on both sides.
    const ask = (s: SyntheticSessionState) => runCheckout(s.snapshot(), { transcript: 'groceries 40 euros', requestId: 'rt', nowIso: s.nowIso() }).verdict;
    expect(ask(next)).toEqual(ask(state));
    // A restored item rechecks against the current numbers, and a repeated save is a duplicate, not a second item.
    const id = next.listWishlist()[0]!.itemId;
    expect(next.recheckWishlist(id).status).toBe('RECHECKED');
    const again = runCheckout(state.snapshot(), { transcript: 'headphones for 150 euros', requestId: 'm3-test-no', nowIso: state.nowIso() });
    expect(next.saveToWishlist(again, next.nowIso()).status).toBe('DUPLICATE');
    // A retried undo after the relaunch is a replay, never a second reversal.
    const undone = next.cashEntries()[0]!;
    expect(next.undoCash({ schemaVersion: '1', entryId: undone.entryId, idempotencyKey: `phone-undo:${undone.entryId}` })).toMatchObject({ ok: true, replayed: true });
  });

  it('the stored ciphertext contains no plaintext amounts, names or categories', async () => {
    const state = await usedSession();
    const storage = new MemStorage();
    await saveOnce(state, storage, new MemKeys());
    const raw = storage.getItem(STORAGE_KEY)!;
    const envelope = JSON.parse(raw) as Record<string, unknown>;
    expect(Object.keys(envelope).sort()).toEqual(['ct', 'iv', 'v']);
    expect(envelope.v).toBe(2);
    for (const needle of ['New laptop', 'Laptop', 'corner shop', 'Eating out', 'groceries', 'dining', '12.50', '1250', '60000', '45000', 'amountCents', 'categoryCaps', 'headphones', 'wallet', 'base']) {
      expect(raw, needle).not.toContain(needle);
    }
    // base64 of the plaintext would also give it away: decode ct and look for readable JSON.
    const decoded = Buffer.from(String(envelope.ct), 'base64').toString('latin1');
    expect(decoded).not.toMatch(/amountCents|New laptop|"v":/);
  });

  it('a fresh 12-byte IV for every write (same content, different ciphertext)', async () => {
    const state = new SyntheticSessionState();
    const storage = new MemStorage();
    const p = new AppPersistence(store(storage, new MemKeys()), () => collectSaved(state, null), { delayMs: 0 });
    await p.load();
    const ivs = new Set<string>();
    const cts = new Set<string>();
    for (let i = 0; i < 4; i += 1) {
      p.schedule();
      await p.flush();
      const e = JSON.parse(storage.getItem(STORAGE_KEY)!) as { iv: string; ct: string };
      expect(Buffer.from(e.iv, 'base64').length).toBe(12);
      ivs.add(e.iv);
      cts.add(e.ct);
    }
    expect(storage.writes).toBe(4);
    expect(ivs.size).toBe(4);
    expect(cts.size).toBe(4);
  });

  it('the key is created once, non-extractable, and never exported or stored as bytes', async () => {
    const state = await usedSession();
    const storage = new MemStorage();
    const keys = new MemKeys();
    await saveOnce(state, storage, keys);
    await saveOnce(state, storage, keys);
    expect(keys.puts).toBe(1); // generated once, reused afterwards
    expect(keys.key).not.toBeNull();
    expect(keys.key!.extractable).toBe(false);
    expect(keys.key!.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 });
    await expect(webcrypto.subtle.exportKey('raw', keys.key!)).rejects.toThrow();
    expect([...storage.map.keys()]).toEqual([ENVELOPE_KEY]); // nothing else in localStorage, no key bytes
  });

  it('never stores the live layer or the labelled Demo situations', async () => {
    const state = await usedSession();
    const before = JSON.stringify(collectSaved(state, null));
    state.applySyntheticChange('ADD_BANK_DEPOSIT');
    state.applySyntheticChange('GO_STALE');
    expect(JSON.stringify(collectSaved(state, null))).toBe(before);
  });

  it('writes are debounced into one, flush writes a pending change, clear stops writing', async () => {
    vi.useFakeTimers();
    try {
      const storage = new MemStorage();
      const keys = new MemKeys();
      const state = new SyntheticSessionState();
      const p = new AppPersistence(store(storage, keys), () => collectSaved(state, null), { delayMs: 300 });
      await p.load();
      p.schedule();
      p.schedule();
      p.schedule();
      vi.advanceTimersByTime(299);
      await p.flush();
      expect(storage.writes).toBe(1); // flush wrote the pending one; the timer was cancelled
      vi.advanceTimersByTime(1000);
      await p.flush();
      expect(storage.writes).toBe(1);
      p.schedule();
      vi.advanceTimersByTime(300);
      await p.flush();
      expect(storage.writes).toBe(2);
      p.schedule();
      await p.clear(); // Reset app data
      vi.advanceTimersByTime(1000);
      p.schedule();
      await p.flush();
      expect(storage.writes).toBe(2);
      expect(storage.getItem(STORAGE_KEY)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('Reset app data deletes the ciphertext AND the key', async () => {
    const state = await usedSession();
    const storage = new MemStorage();
    const keys = new MemKeys();
    storage.map.set(LEGACY_KEY, 'old');
    const p = await saveOnce(state, storage, keys);
    expect(storage.getItem(STORAGE_KEY)).not.toBeNull();
    expect(keys.key).not.toBeNull();
    await p.clear();
    expect(storage.map.size).toBe(0);
    expect(keys.key).toBeNull();
  });
});

describe('persistence: v1 plaintext migration', () => {
  it('encrypts a v1 value once, then deletes it', async () => {
    const state = await usedSession();
    const storage = new MemStorage();
    const keys = new MemKeys();
    storage.map.set(LEGACY_KEY, JSON.stringify(collectSaved(state, ONBOARDING)));
    const p = new AppPersistence(store(storage, keys), NEVER);
    const doc = await p.load();
    expect(doc.app).not.toBeNull();
    expect(doc.app!.onboarding).toEqual(ONBOARDING);
    expect(p.memoryOnly).toBe(false);
    expect(storage.getItem(LEGACY_KEY)).toBeNull(); // the plaintext is gone
    const raw = storage.getItem(STORAGE_KEY)!;
    expect(raw).not.toBeNull();
    expect(raw).not.toContain('New laptop');
    // The migrated value restores like any other, and a second launch does not migrate again.
    const next = new SyntheticSessionState();
    expect(restoreSaved(next, doc.app!)).toBe(true);
    expect(next.getSetup()).toEqual(state.getSetup());
    const puts = keys.puts;
    const again = await new AppPersistence(store(storage, keys), NEVER).load();
    expect(again.app?.onboarding).toEqual(ONBOARDING);
    expect(keys.puts).toBe(puts);
  });

  it('a v1 value that cannot be encrypted is used in memory and nothing is persisted', async () => {
    const state = await usedSession();
    const storage = new MemStorage();
    storage.map.set(LEGACY_KEY, JSON.stringify(collectSaved(state, ONBOARDING)));
    const p = new AppPersistence(store(storage, null), () => collectSaved(state, null), { delayMs: 0 });
    const doc = await p.load();
    expect(p.memoryOnly).toBe(true);
    expect(doc.app).toBeNull(); // memory-only start: defaults (no key store means the store never opened)
    p.schedule();
    await p.flush();
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
  });
});

describe('persistence: nothing persists when encryption cannot be trusted', () => {
  const written = async (): Promise<{ storage: MemStorage; keys: MemKeys; state: SyntheticSessionState }> => {
    const state = await usedSession();
    const storage = new MemStorage();
    const keys = new MemKeys();
    await saveOnce(state, storage, keys);
    return { storage, keys, state };
  };

  it('tampered ciphertext falls back to defaults and persists nothing', async () => {
    const { storage, keys } = await written();
    const e = JSON.parse(storage.getItem(STORAGE_KEY)!) as { v: number; iv: string; ct: string };
    const bytes = Buffer.from(e.ct, 'base64');
    bytes[5] = bytes[5]! ^ 0x01;
    storage.map.set(STORAGE_KEY, JSON.stringify({ ...e, ct: bytes.toString('base64') }));
    const before = storage.getItem(STORAGE_KEY);
    const p = new AppPersistence(store(storage, keys), () => collectSaved(new SyntheticSessionState(), null), { delayMs: 0 });
    const doc = await p.load();
    expect(doc).toEqual({ app: null, connection: null, byok: null, exchange: null });
    expect(p.memoryOnly).toBe(true);
    const writes = storage.writes;
    p.schedule();
    await p.flush();
    await p.setConnection({ clientId: 'c-1', refreshToken: 'refresh-token-value', scope: 'balances:read', connectedAt: '2026-11-24T18:00:00Z' });
    expect(storage.writes).toBe(writes);
    expect(storage.getItem(STORAGE_KEY)).toBe(before);
  });

  it('with no key (missing from the key store), nothing persists and nothing throws', async () => {
    const { storage, keys } = await written();
    keys.key = null; // the key is gone
    const before = storage.getItem(STORAGE_KEY);
    const p = new AppPersistence(store(storage, keys), () => collectSaved(new SyntheticSessionState(), null), { delayMs: 0 });
    expect(await p.load()).toEqual({ app: null, connection: null, byok: null, exchange: null });
    expect(p.memoryOnly).toBe(true);
    const writes = storage.writes;
    p.schedule();
    await expect(p.flush()).resolves.toBeUndefined();
    expect(storage.writes).toBe(writes);
    expect(storage.getItem(STORAGE_KEY)).toBe(before);
    expect(keys.key).toBeNull(); // no key was invented over existing ciphertext
  });

  it.each([
    ['no IndexedDB (no key store)', (s: MemStorage) => store(s, null)],
    ['no WebCrypto', (s: MemStorage) => store(s, new MemKeys(), null)],
    ['no storage', () => store(null, new MemKeys())],
    [
      'a key store that throws',
      (s: MemStorage) =>
        store(s, {
          get: async () => {
            throw new Error('IndexedDB blocked');
          },
          put: async () => {
            throw new Error('IndexedDB blocked');
          },
          remove: async () => {
            throw new Error('IndexedDB blocked');
          },
        }),
    ],
  ])('%s -> memory only, defaults, no write, no throw', async (_name, make) => {
    const storage = new MemStorage();
    const p = new AppPersistence(make(storage), () => collectSaved(new SyntheticSessionState(), null), { delayMs: 0 });
    expect(await p.load()).toEqual({ app: null, connection: null, byok: null, exchange: null });
    expect(p.memoryOnly).toBe(true);
    const seen: boolean[] = [];
    p.onMemoryOnlyChange((m) => seen.push(m));
    p.schedule();
    await p.flush();
    await p.setConnection(null);
    await p.clear();
    expect(storage.writes).toBe(0);
  });

  it('garbage in the envelope slot (not JSON, wrong shape, wrong IV size) is memory only', async () => {
    for (const junk of ['{"v":2,', 'null', '[]', JSON.stringify({ v: 1, iv: 'AAAA', ct: 'AAAA' }), JSON.stringify({ v: 2, iv: 'AAAA', ct: 'AAAA' }), JSON.stringify({ v: 2, iv: 5, ct: 'x' })]) {
      const { keys } = await written();
      const storage = new MemStorage();
      storage.map.set(STORAGE_KEY, junk);
      const p = new AppPersistence(store(storage, keys), NEVER);
      expect(await p.load()).toEqual({ app: null, connection: null, byok: null, exchange: null });
      expect(p.memoryOnly).toBe(true);
    }
  });
});

describe('persistence: corrupt or unknown content falls back to defaults', () => {
  const good = (): SavedApp => collectSaved(new SyntheticSessionState(), { source: 'demo', chain: null, skipped: true });

  it.each([
    ['nothing saved', null],
    ['empty', ''],
    ['not JSON', '{"v":1,'],
    ['JSON null', 'null'],
    ['an array', '[1,2]'],
    ['unknown version', JSON.stringify({ ...good(), v: 3 })],
    ['no version', JSON.stringify({ ...good(), v: undefined })],
    ['bad onboarding source', JSON.stringify({ ...good(), onboarding: { source: 'bank', chain: null, skipped: false } })],
    ['bad chain', JSON.stringify({ ...good(), onboarding: { source: 'wallet', chain: 'dogechain', skipped: false } })],
    ['cash not a list', JSON.stringify({ ...good(), cash: {} })],
    ['bad cash amount', JSON.stringify({ ...good(), cash: [{ draftId: 'd-1', amountCents: -5, categoryId: 'dining', idempotencyKey: 'phone-confirm:d-1', undone: false }] })],
    ['bad saved item', JSON.stringify({ ...good(), saved: [{ idempotencyKey: 7, item: {} }] })],
  ])('%s -> defaults, no throw', async (_name, raw) => {
    expect(parseSaved(raw as string | null)).toBeNull();
    expect(parseDocument(raw as string | null)).toEqual({ app: null, connection: null, byok: null, exchange: null });
    // The same value, properly encrypted, is also ignored.
    const storage = new MemStorage();
    const keys = new MemKeys();
    const s = store(storage, keys);
    await s.open();
    if (raw !== null) await s.write(raw);
    const p = new AppPersistence(store(storage, keys), good);
    expect((await p.load()).app).toBeNull();
  });

  it('a storage that throws (blocked WebView storage, quota) never breaks the app', async () => {
    const throwing: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };
    const p = new AppPersistence(store(throwing, new MemKeys()), good, { delayMs: 0 });
    expect(await p.load()).toEqual({ app: null, connection: null, byok: null, exchange: null });
    expect(p.memoryOnly).toBe(true);
    p.schedule();
    await p.flush();
    await p.clear();
    expect(await new AppPersistence(null, good).load()).toEqual({ app: null, connection: null, byok: null, exchange: null });
  });

  it.each([
    ['another sample profile', (s: SavedApp) => ({ ...s, setup: { ...s.setup!, snapshotId: 'someone-else' } })],
    ['a setup that breaks the contract', (s: SavedApp) => ({ ...s, setup: { ...s.setup!, accounts: 'none' } })],
    ['more cash than on hand', (s: SavedApp) => ({ ...s, cash: [{ draftId: 'd-big', amountCents: 999_999, categoryId: 'dining', idempotencyKey: 'phone-confirm:d-big', undone: false }] })],
    ['a reused cash key', (s: SavedApp) => ({ ...s, cash: [0, 1].map((i) => ({ draftId: `d-${i}`, amountCents: 100, categoryId: 'dining', idempotencyKey: 'phone-confirm:same', undone: false })) })],
    ['a saved item whose id does not match its key', (s: SavedApp) => ({ ...s, saved: s.saved.map((r) => ({ ...r, idempotencyKey: 'wishlist-save:other' })) })],
  ])('content that does not fit this build (%s) changes nothing at all', async (_name, mutate) => {
    const used = await usedSession();
    const saved = parseSaved(JSON.stringify(mutate(collectSaved(used, ONBOARDING))));
    expect(saved).not.toBeNull();
    const fresh = new SyntheticSessionState();
    const before = { setup: fresh.getSetup(), cash: fresh.cashEntries(), saved: fresh.listWishlist(), snap: fresh.snapshot().snapshotId };
    expect(restoreSaved(fresh, saved!)).toBe(false);
    expect({ setup: fresh.getSetup(), cash: fresh.cashEntries(), saved: fresh.listWishlist(), snap: fresh.snapshot().snapshotId }).toEqual(before);
  });

  it('restores only into a fresh state', async () => {
    const used = await usedSession();
    const saved = collectSaved(used, null);
    expect(restoreSaved(used, saved)).toBe(false);
  });
});

describe('persistence: the ether.fi connection is a separate encrypted field', () => {
  const ORIGIN = 'https://app.example';
  const TOKEN = ['tok', 'persist', 'test', 'only'].join('_'); // built, so no literal looks like a credential
  const REFRESH = ['refresh', 'persist', 'test', 'only'].join('-');
  const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('keeps clientId + refresh token + scope + time, and never the access token, verifier, code, balance or transactions', async () => {
    const state = await usedSession();
    const session = new MemStorage(); // the connector's own (session) storage
    const storage = new MemStorage();
    const keys = new MemKeys();
    const persistence = new AppPersistence(store(storage, keys), () => collectSaved(state, { source: 'etherfi', chain: null, skipped: false }), { delayMs: 0 });
    await persistence.load();
    const navigated: string[] = [];
    let verifier = '';
    const connector = createEtherfiConnector({
      origin: ORIGIN,
      storage: session,
      now: () => Date.parse('2026-11-24T18:00:00Z'),
      navigate: (u) => navigated.push(u),
      onConnection: (c) => void persistence.setConnection(c),
      fetch: async (url, init) => {
        if (url === '/v1/etherfi/register') return json(200, { clientId: 'client-1' });
        if (url === '/v1/etherfi/token') {
          verifier = JSON.parse(String(init?.body ?? '{}')).codeVerifier ?? '';
          return json(200, { accessToken: TOKEN, expiresIn: 3600, refreshToken: REFRESH, scope: 'balances:read transactions:read' });
        }
        if (url === '/v1/etherfi/balance') {
          return json(200, { hasVault: true, currency: 'EUR', totalBalance: '4321.09', availableBalance: '4321.09', creditLimit: '0', borrowed: '0', tradingPositionsIncluded: false, fetchedAt: '2026-11-24T17:59:00Z' });
        }
        if (url === '/v1/etherfi/transactions') {
          return json(200, { transactions: [{ id: 'tx-secret-1', date: '2026-11-20T10:00:00Z', type: 'spend', direction: 'outflow', status: 'completed', amount: '77.77', currency: 'EUR', merchant: 'Secret Merchant', category: 'groceries' }], nextPage: null, incomplete: false, fetchedAt: '2026-11-24T17:59:00Z' });
        }
        return json(404, {});
      },
    });
    const source = new EtherfiSource(connector, state, { now: () => Date.parse('2026-11-24T18:00:00Z') });
    expect(await connector.begin()).toEqual({ ok: true, value: 'redirect' }); // off to ether.fi
    const oauthState = new URL(navigated[0]!).searchParams.get('state')!;
    await source.handleCallback({ code: 'CODE-XYZ-123', state: oauthState, error: null });
    expect(source.status().phase).toBe('connected');
    expect(source.status().spending).toBe('ready');
    expect(state.liveBank()!.ownCents).toBe(432109);
    expect(verifier.length).toBeGreaterThan(40);
    p_assert_connection(persistence);
    persistence.schedule();
    await persistence.flush();

    // On disk: one encrypted key, and not one secret in the clear.
    const written = [...storage.map.entries()].map(([k, v]) => `${k}=${v}`).join('\n');
    expect([...storage.map.keys()]).toEqual([STORAGE_KEY]);
    for (const secret of [TOKEN, REFRESH, 'client-1', verifier, 'CODE-XYZ-123', oauthState, '432109', '4321.09', 'Secret Merchant', 'tx-secret-1', '77.77', 'refreshToken']) {
      expect(written, secret).not.toContain(secret);
    }
    // Decrypted: the connection field holds exactly the four fields; nothing else from ether.fi.
    const reopened = new AppPersistence(store(storage, keys), NEVER);
    const doc = await reopened.load();
    expect(doc.connection).toEqual({ clientId: 'client-1', refreshToken: REFRESH, scope: 'balances:read transactions:read', connectedAt: '2026-11-24T18:00:00.000Z' });
    const plain = JSON.stringify(doc);
    for (const secret of [TOKEN, verifier, 'CODE-XYZ-123', oauthState, '432109', '4321.09', 'Secret Merchant', 'tx-secret-1', 'accessToken', 'ownCents', 'liveBank']) {
      expect(plain, secret).not.toContain(secret);
    }
    // The choice is remembered, and the balance is not: a restored state has none until the refresh runs.
    const next = new SyntheticSessionState();
    expect(restoreSaved(next, doc.app!)).toBe(true);
    expect(next.liveBank()).toBeNull();
    expect(next.liveSpending()).toBeNull();
    expect(new EtherfiSource(createSampleEtherfiConnector(), next).status().phase).not.toBe('connected');

    // Disconnect deletes the field.
    source.disconnect();
    await persistence.flush();
    expect((await new AppPersistence(store(storage, keys), NEVER).load()).connection).toBeNull();
  });

  it('the persistence module is the only storage writer and knows nothing about ether.fi access', () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname, '../src/app/persistence.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    // 'etherfi' appears only as the remembered source choice (a word), never as an import or a value.
    expect(src.replace(/'etherfi'/g, '')).not.toMatch(/sources\/|etherfi|accessToken|verifier|liveBank|sessionStorage|fetch\(|console\./i);
    expect(src).not.toMatch(/localStorage|indexedDB/); // storage and keys only through the injected SecureStore
    const sec = fs.readFileSync(path.resolve(import.meta.dirname, '../src/app/secureStore.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(sec).not.toMatch(/exportKey|extractable:\s*true|jwk/i);
    expect(sec).toMatch(/generateKey\([^)]*,\s*false,/);
    const main = fs.readFileSync(path.resolve(import.meta.dirname, '../src/main.ts'), 'utf8');
    expect(main).toContain('new SecureStore({ storage: browserStorage(), keys: indexedDbKeyStore(), crypto: browserCrypto() })');
  });
});

function p_assert_connection(p: AppPersistence): void {
  expect(p.connection()?.refreshToken).toBeTruthy();
}
