/**
 * Remembers the app across launches on THIS phone (the Even app WebView may be suspended and its
 * JavaScript state destroyed at any time): the finished first run and its choice, the setup edits
 * (profile, payday, goal, limits, voice shortcuts, confirmed or dismissed bills), the cash you
 * logged and the items saved for later.
 *
 * One versioned localStorage key. Plain JSON, NOT encrypted (the UI says so). Never stored: the
 * ether.fi token, the OAuth verifier/state, any live ether.fi balance or its fetch time, a wallet
 * address, the labelled Demo situations (bank deposit, stale data) and anything typed but not saved.
 * Writes are debounced; `flush()` runs on pagehide / visibility hidden. A corrupt, foreign or
 * unknown-version value is ignored (the app starts from its defaults) and never throws.
 *
 * Restoring replays everything through the session state's own validated APIs on a scratch state
 * first, so a value that does not fit this build (other sample profile, broken entry) changes
 * nothing at all: all-or-nothing.
 */
import type { BudgetSnapshot, WishlistItem } from '../contracts/index.ts';
import type { WishlistRecord } from '../checkout/index.ts';
import { SyntheticSessionState } from '../shell/sessionState.ts';

/** The one key (its name carries the format version, and so does the value). */
export const STORAGE_KEY = 'two-cents:app:v1';
export const STORAGE_VERSION = 1;
export const SAVE_DELAY_MS = 300;

/** The subset of the Web Storage API used here (injected; tests pass an in-memory double). */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type SavedSource = 'demo' | 'etherfi' | 'wallet';
const SOURCES: readonly SavedSource[] = ['demo', 'etherfi', 'wallet'];
const CHAIN_IDS = ['ethereum', 'base', 'arbitrum', 'avalanche', 'robinhood', 'solana', 'ton'] as const;
export type SavedChain = (typeof CHAIN_IDS)[number];

/** The finished first run: the choice only, never an address or a connection. */
export interface SavedOnboarding {
  readonly source: SavedSource;
  readonly chain: SavedChain | null;
  readonly skipped: boolean;
}

/** One logged cash entry, enough to replay it through the ledger. */
export interface SavedCash {
  readonly draftId: string;
  readonly amountCents: number;
  readonly categoryId: string;
  readonly idempotencyKey: string;
  readonly undone: boolean;
}

export interface SavedApp {
  readonly v: typeof STORAGE_VERSION;
  readonly onboarding: SavedOnboarding | null;
  /** The editable setup WITHOUT any live balance, deposit layer or ledger cash (getSetup()). */
  readonly setup: BudgetSnapshot | null;
  readonly cash: readonly SavedCash[];
  readonly saved: readonly WishlistRecord[];
}

/** Undo key the phone controller uses for an entry (kept identical so a retried undo is a replay). */
const undoKeyFor = (entryId: string): string => `phone-undo:${entryId}`;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown, max = 200): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

function parseOnboarding(v: unknown): SavedOnboarding | null | undefined {
  if (v === null) return null;
  if (!isObj(v)) return undefined;
  const { source, chain, skipped } = v;
  if (!SOURCES.includes(source as SavedSource) || typeof skipped !== 'boolean') return undefined;
  if (chain !== null && !CHAIN_IDS.includes(chain as SavedChain)) return undefined;
  return { source: source as SavedSource, chain: chain as SavedChain | null, skipped };
}

function parseCash(v: unknown): SavedCash | undefined {
  if (!isObj(v)) return undefined;
  const { draftId, amountCents, categoryId, idempotencyKey, undone } = v;
  if (!isStr(draftId) || !isStr(categoryId) || !isStr(idempotencyKey) || typeof undone !== 'boolean') return undefined;
  if (typeof amountCents !== 'number' || !Number.isSafeInteger(amountCents) || amountCents <= 0) return undefined;
  return { draftId, amountCents, categoryId, idempotencyKey, undone };
}

function parseRecord(v: unknown): WishlistRecord | undefined {
  if (!isObj(v) || !isStr(v.idempotencyKey) || !isObj(v.item)) return undefined;
  return { idempotencyKey: v.idempotencyKey, item: v.item as unknown as WishlistItem };
}

/**
 * Parses a stored value. Returns null for anything that is not exactly this version's shape
 * (missing, not JSON, another version, wrong types). Deep content checks happen on restore.
 */
export function parseSaved(raw: string | null): SavedApp | null {
  if (raw === null || raw.length === 0 || raw.length > 2_000_000) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(v) || v.v !== STORAGE_VERSION) return null;
  const onboarding = parseOnboarding(v.onboarding);
  if (onboarding === undefined) return null;
  if (v.setup !== null && !isObj(v.setup)) return null;
  if (!Array.isArray(v.cash) || !Array.isArray(v.saved) || v.cash.length > 10_000 || v.saved.length > 10_000) return null;
  const cash = v.cash.map(parseCash);
  const saved = v.saved.map(parseRecord);
  if (cash.some((c) => c === undefined) || saved.some((s) => s === undefined)) return null;
  return {
    v: STORAGE_VERSION,
    onboarding,
    setup: (v.setup ?? null) as BudgetSnapshot | null,
    cash: cash as SavedCash[],
    saved: saved as WishlistRecord[],
  };
}

/** What would be written for this state right now (pure read; no live balance by construction). */
export function collectSaved(state: SyntheticSessionState, onboarding: SavedOnboarding | null): SavedApp {
  return {
    v: STORAGE_VERSION,
    onboarding: onboarding ? { source: onboarding.source, chain: onboarding.chain, skipped: onboarding.skipped } : null,
    setup: state.getSetup(),
    cash: state.cashEntries().map((e) => ({
      draftId: e.draftId,
      amountCents: e.amountCents,
      categoryId: e.categoryId,
      idempotencyKey: e.idempotencyKey,
      undone: e.status === 'UNDONE',
    })),
    saved: state.wishlistRecords().map((r) => ({ idempotencyKey: r.idempotencyKey, item: r.item })),
  };
}

function replay(state: SyntheticSessionState, saved: SavedApp): boolean {
  try {
    if (saved.setup && !state.replaceSetup(saved.setup).ok) return false;
    for (const c of saved.cash) {
      const staged = state.stageCashDraft({
        schemaVersion: '1',
        draftId: c.draftId,
        amountCents: c.amountCents,
        currency: 'EUR',
        categoryId: c.categoryId,
        locale: 'en',
        createdAtIso: state.nowIso(),
      });
      if (!staged.ok) return false;
      const done = state.confirmCash({ schemaVersion: '1', draftId: c.draftId, idempotencyKey: c.idempotencyKey, payloadHash: staged.payloadHash });
      if (!done.ok || done.replayed) return false;
      if (c.undone && !state.undoCash({ schemaVersion: '1', entryId: done.entry.entryId, idempotencyKey: undoKeyFor(done.entry.entryId), reason: 'USER_UNDO' }).ok) {
        return false;
      }
    }
    return state.restoreWishlist(saved.saved);
  } catch {
    return false;
  }
}

/**
 * Applies a saved value to a FRESH session state. Tried on a scratch state first, so an invalid
 * value changes nothing. Returns false when it could not be applied (the state stays default).
 */
export function restoreSaved(state: SyntheticSessionState, saved: SavedApp): boolean {
  if (state.cashEntries().length > 0 || state.listWishlist().length > 0) return false;
  let scratch: SyntheticSessionState;
  try {
    scratch = new SyntheticSessionState({ snapshot: state.getSetup(), clockIso: state.nowIso() });
  } catch {
    return false;
  }
  if (!replay(scratch, saved)) return false;
  return replay(state, saved);
}

/** `window.localStorage`, or null where it is unavailable or blocked. */
export function browserStorage(): StorageLike | null {
  try {
    const s = globalThis.localStorage;
    return s ?? null;
  } catch {
    return null;
  }
}

export interface PersistenceOptions {
  readonly delayMs?: number;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

/** Debounced writer for the one key. Every storage error is swallowed (the app keeps working). */
export class AppPersistence {
  private timer: unknown = null;
  private disabled = false;
  private readonly delayMs: number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(
    private readonly storage: StorageLike | null,
    private readonly collect: () => SavedApp,
    options: PersistenceOptions = {},
  ) {
    this.delayMs = options.delayMs ?? SAVE_DELAY_MS;
    this.setTimer = options.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  /** The saved value, or null (nothing saved, unreadable, corrupt or another version). */
  load(): SavedApp | null {
    if (!this.storage) return null;
    try {
      return parseSaved(this.storage.getItem(STORAGE_KEY));
    } catch {
      return null;
    }
  }

  /** Schedules one write after the quiet period (repeated calls collapse into one). */
  schedule(): void {
    if (this.disabled || !this.storage) return;
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = this.setTimer(() => {
      this.timer = null;
      this.write();
    }, this.delayMs);
  }

  /** Writes now if a write is pending (page hidden / closing). */
  flush(): void {
    if (this.timer === null) return;
    this.clearTimer(this.timer);
    this.timer = null;
    this.write();
  }

  /** Reset app data: drops the key and stops writing until the next launch. */
  clear(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
    this.disabled = true;
    this.remove();
  }

  /** Drops an unreadable value without disabling later writes. */
  discard(): void {
    this.remove();
  }

  private remove(): void {
    try {
      this.storage?.removeItem(STORAGE_KEY);
    } catch {
      /* storage blocked */
    }
  }

  private write(): void {
    if (this.disabled || !this.storage) return;
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(this.collect()));
    } catch {
      /* quota or blocked storage: keep working without saving */
    }
  }
}
