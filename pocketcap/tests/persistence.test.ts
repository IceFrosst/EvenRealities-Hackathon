/**
 * Remembered on this phone across launches (src/app/persistence.ts): one versioned key, debounced
 * writes, all-or-nothing restore through the session state's own validated APIs, corrupt or
 * unknown-version values fall back to defaults, and the ether.fi token / verifier / live balance
 * are never written. No DOM, no network: storage and fetch are in-memory doubles.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  AppPersistence,
  STORAGE_KEY,
  STORAGE_VERSION,
  collectSaved,
  parseSaved,
  restoreSaved,
  type SavedApp,
  type StorageLike,
} from '../src/app/persistence.ts';
import { runCheckout } from '../src/checkout/index.ts';
import { PhoneController, SessionPhonePort } from '../src/phone/index.ts';
import { SyntheticSessionState } from '../src/shell/index.ts';
import { createEtherfiConnector, createSampleEtherfiConnector } from '../src/sources/etherfi.ts';
import { EtherfiSource } from '../src/sources/moneySource.ts';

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

describe('persistence: round trip', () => {
  it('setup edits, bills, cash (with undo), saved items and the finished first run survive a relaunch', async () => {
    const state = await usedSession();
    const storage = new MemStorage();
    const p = new AppPersistence(storage, () => collectSaved(state, ONBOARDING), { delayMs: 0 });
    p.schedule();
    p.flush();
    const raw = storage.getItem(STORAGE_KEY);
    expect(raw).not.toBeNull();

    // "Relaunch": a fresh state restored from what was written.
    const loaded = new AppPersistence(storage, () => {
      throw new Error('not used');
    }).load();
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

  it('never stores the live layer or the labelled Demo situations', async () => {
    const state = await usedSession();
    const before = JSON.stringify(collectSaved(state, null));
    state.applySyntheticChange('ADD_BANK_DEPOSIT');
    state.applySyntheticChange('GO_STALE');
    expect(JSON.stringify(collectSaved(state, null))).toBe(before);
  });

  it('writes are debounced into one, flush writes a pending change, clear stops writing', () => {
    vi.useFakeTimers();
    try {
      const storage = new MemStorage();
      const state = new SyntheticSessionState();
      const p = new AppPersistence(storage, () => collectSaved(state, null), { delayMs: 300 });
      p.schedule();
      p.schedule();
      p.schedule();
      vi.advanceTimersByTime(299);
      expect(storage.writes).toBe(0);
      vi.advanceTimersByTime(1);
      expect(storage.writes).toBe(1);
      p.flush(); // nothing pending: no write
      expect(storage.writes).toBe(1);
      p.schedule();
      p.flush();
      expect(storage.writes).toBe(2);
      p.schedule();
      p.clear(); // Reset app data
      vi.advanceTimersByTime(1000);
      p.schedule();
      p.flush();
      expect(storage.writes).toBe(2);
      expect(storage.getItem(STORAGE_KEY)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('persistence: corrupt or unknown storage falls back to defaults', () => {
  const good = (): SavedApp => collectSaved(new SyntheticSessionState(), { source: 'demo', chain: null, skipped: true });

  it.each([
    ['nothing saved', null],
    ['empty', ''],
    ['not JSON', '{"v":1,'],
    ['JSON null', 'null'],
    ['an array', '[1,2]'],
    ['unknown version', JSON.stringify({ ...good(), v: 2 })],
    ['no version', JSON.stringify({ ...good(), v: undefined })],
    ['bad onboarding source', JSON.stringify({ ...good(), onboarding: { source: 'bank', chain: null, skipped: false } })],
    ['bad chain', JSON.stringify({ ...good(), onboarding: { source: 'wallet', chain: 'dogechain', skipped: false } })],
    ['cash not a list', JSON.stringify({ ...good(), cash: {} })],
    ['bad cash amount', JSON.stringify({ ...good(), cash: [{ draftId: 'd-1', amountCents: -5, categoryId: 'dining', idempotencyKey: 'phone-confirm:d-1', undone: false }] })],
    ['bad saved item', JSON.stringify({ ...good(), saved: [{ idempotencyKey: 7, item: {} }] })],
  ])('%s -> defaults, no throw', (_name, raw) => {
    expect(parseSaved(raw as string | null)).toBeNull();
    const storage = new MemStorage();
    if (raw !== null) storage.map.set(STORAGE_KEY, raw as string);
    expect(new AppPersistence(storage, good).load()).toBeNull();
  });

  it('a storage that throws (blocked WebView storage, quota) never breaks the app', () => {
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
    const p = new AppPersistence(throwing, good, { delayMs: 0 });
    expect(p.load()).toBeNull();
    expect(() => {
      p.schedule();
      p.flush();
      p.discard();
      p.clear();
    }).not.toThrow();
    expect(new AppPersistence(null, good).load()).toBeNull();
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

describe('persistence: the ether.fi token, verifier and live balance are never stored', () => {
  const ORIGIN = 'https://app.example';
  const TOKEN = ['tok', 'persist', 'test', 'only'].join('_'); // built, so no literal looks like a credential
  const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('a connected real ether.fi source leaves no token, verifier, code or balance in the saved value', async () => {
    const state = await usedSession();
    const session = new MemStorage(); // the connector's own (session) storage
    const navigated: string[] = [];
    let verifier = '';
    const connector = createEtherfiConnector({
      origin: ORIGIN,
      storage: session,
      now: () => Date.parse('2026-11-24T18:00:00Z'),
      navigate: (u) => navigated.push(u),
      fetch: async (url, init) => {
        if (url === '/v1/etherfi/register') return json(200, { clientId: 'client-1' });
        if (url === '/v1/etherfi/token') {
          verifier = JSON.parse(String(init?.body ?? '{}')).codeVerifier ?? '';
          return json(200, { accessToken: TOKEN, expiresIn: 3600 });
        }
        if (url === '/v1/etherfi/balance') {
          return json(200, { hasVault: true, currency: 'EUR', totalBalance: '4321.09', availableBalance: '4321.09', creditLimit: '0', borrowed: '0', tradingPositionsIncluded: false, fetchedAt: '2026-11-24T17:59:00Z' });
        }
        return json(404, {});
      },
    });
    const source = new EtherfiSource(connector, state, { now: () => Date.parse('2026-11-24T18:00:00Z') });
    expect(await connector.begin()).toEqual({ ok: true, value: 'redirect' }); // off to ether.fi
    expect(navigated.length).toBe(1);
    const oauthState = new URL(navigated[0]!).searchParams.get('state')!;
    await source.handleCallback({ code: 'CODE-XYZ-123', state: oauthState, error: null });
    expect(source.status().phase).toBe('connected');
    const live = state.liveBank()!;
    expect(live.ownCents).toBe(432109);
    expect(connector.hasToken()).toBe(true);
    expect(verifier.length).toBeGreaterThan(40);

    const storage = new MemStorage();
    const p = new AppPersistence(storage, () => collectSaved(state, { source: 'etherfi', chain: null, skipped: false }), { delayMs: 0 });
    p.schedule();
    p.flush();
    const written = [...storage.map.entries()].map(([k, v]) => `${k}=${v}`).join('\n');
    expect([...storage.map.keys()]).toEqual([STORAGE_KEY]);
    for (const secret of [TOKEN, verifier, 'CODE-XYZ-123', oauthState, '432109', '4321.09', '2026-11-24T17:59', 'client-1', 'ownCents', 'fetchedAt', 'liveBank', 'accessToken']) {
      expect(written, secret).not.toContain(secret);
    }
    // On the next launch the choice is remembered but the balance needs a new sign-in.
    const next = new SyntheticSessionState();
    expect(restoreSaved(next, parseSaved(storage.getItem(STORAGE_KEY))!)).toBe(true);
    expect(next.liveBank()).toBeNull();
    expect(new EtherfiSource(createSampleEtherfiConnector(), next).status().phase).not.toBe('connected');
  });

  it('the persistence module is the only storage writer and knows nothing about ether.fi', () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname, '../src/app/persistence.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    // 'etherfi' appears only as the remembered source choice (a word), never as an import or a value.
    expect(src.replace(/'etherfi'/g, '')).not.toMatch(/sources\/|etherfi|token|verifier|liveBank|sessionStorage|fetch\(|console\./i);
    expect(src.match(/localStorage/g)?.length).toBe(1); // browserStorage() only
    const main = fs.readFileSync(path.resolve(import.meta.dirname, '../src/main.ts'), 'utf8');
    expect(main).toContain('new AppPersistence(browserStorage(), () => collectSaved(state, rememberedOnboarding))');
  });
});
