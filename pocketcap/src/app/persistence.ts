/**
 * Remembers the app across launches on THIS phone (the Even app WebView may be suspended and its
 * JavaScript state destroyed at any time): the finished first run and its choice, the setup edits
 * (profile, payday, goal, limits, voice shortcuts, confirmed or dismissed bills), the cash you
 * logged, the items saved for later, a running spending session with its pending holds (an optional
 * top-level field, like the plan and the note) and, in a separate field, the ether.fi sign-in that keeps the
 * app connected for up to 90 days.
 *
 * Everything is ENCRYPTED at rest (src/app/secureStore.ts): one AES-GCM envelope under the key
 * `two-cents:app:v2`, the key kept non-extractable in IndexedDB. Never stored: the ether.fi access
 * token, the OAuth verifier/state, any live ether.fi balance or card transaction, a wallet address,
 * the labelled Demo situations and anything typed but not saved. Writes are debounced; `flush()`
 * runs on pagehide / visibility hidden. When encryption is unavailable, the key is missing or the
 * value does not decrypt, nothing is persisted (memory only, defaults) and nothing throws.
 *
 * Restoring replays everything through the session state's own validated APIs on a scratch state
 * first, so a value that does not fit this build (other sample profile, broken entry) changes
 * nothing at all: all-or-nothing.
 */
import { isSupportedCurrency, snapshotCurrency, type BudgetSnapshot, type SupportedCurrency, type WishlistItem } from '../contracts/index.ts';
import type { WishlistRecord } from '../checkout/index.ts';
import { SyntheticSessionState } from '../shell/sessionState.ts';
import { ENVELOPE_KEY, type DocumentStore } from './secureStore.ts';
import { isByokKey, parseByokCredential, type ByokCredential } from './byokKeys.ts';
import { parseStoredPlan, type StoredPlan } from './plan.ts';
import { normalizeSpendingNote, parseSpendingNote, type SpendingNoteResult } from './spendingNote.ts';
import { parseExchangeCredential, type ExchangeCredential } from './exchangeKeys.ts';
import { parseSavedSpending, type SavedSpendingSession } from '../session/saved.ts';

/** The one key (its name carries the format version, and so does the value). */
export const STORAGE_KEY = ENVELOPE_KEY;
/** Version of the app part of the saved document (unchanged since the plaintext v1 format). */
export const STORAGE_VERSION = 1;
/** Version of the whole encrypted document. */
export const DOCUMENT_VERSION = 2;
export const SAVE_DELAY_MS = 300;

export type SavedSource = 'demo' | 'etherfi' | 'bitpanda' | 'coinbase' | 'bybit' | 'wallet';
const SOURCES: readonly SavedSource[] = ['demo', 'etherfi', 'bitpanda', 'coinbase', 'bybit', 'wallet'];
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
  /** Currency the entry was logged in. Entries saved before multi-currency have none and are EUR. */
  readonly currency: SupportedCurrency;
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
  // Legacy entries (before multi-currency) carry no currency: they were EUR. Anything else must be a supported code.
  const currency = v.currency === undefined ? 'EUR' : v.currency;
  if (!isSupportedCurrency(currency)) return undefined;
  if (!isStr(draftId) || !isStr(categoryId) || !isStr(idempotencyKey) || typeof undone !== 'boolean') return undefined;
  if (typeof amountCents !== 'number' || !Number.isSafeInteger(amountCents) || amountCents <= 0) return undefined;
  return { draftId, amountCents, currency, categoryId, idempotencyKey, undone };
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
  return parseSavedValue(v);
}

function parseSavedValue(v: unknown): SavedApp | null {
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

/** The ether.fi sign-in kept on this phone (encrypted) so the app stays connected. Never the access token. */
export interface SavedConnection {
  readonly clientId: string;
  readonly refreshToken: string;
  readonly scope: string;
  /** ISO time of the first connection. */
  readonly connectedAt: string;
  /** Even Hub package only: the redirect URI of the sign-in handoff this connection was made with; it refreshes with it. */
  readonly redirectUri?: string;
}

const CLIENT_ID_RE = /^[A-Za-z0-9._~:-]{1,256}$/;
const REFRESH_RE = /^[A-Za-z0-9\-._~+/]{8,4096}=*$/;
/** A plain https address: a host, an optional port and a short path. No user name, query or fragment is ever kept. */
const REDIRECT_URI_RE = /^https:\/\/[a-z0-9.-]{1,200}(?::\d{1,5})?(?:\/[A-Za-z0-9_-]{1,40}){1,4}$/;

export function parseConnection(v: unknown): SavedConnection | null {
  if (!isObj(v)) return null;
  const { clientId, refreshToken, scope, connectedAt } = v;
  if (typeof clientId !== 'string' || !CLIENT_ID_RE.test(clientId)) return null;
  if (typeof refreshToken !== 'string' || !REFRESH_RE.test(refreshToken)) return null;
  if (typeof scope !== 'string' || !/^[a-z:_ ]{1,100}$/.test(scope)) return null;
  if (typeof connectedAt !== 'string' || Number.isNaN(Date.parse(connectedAt))) return null;
  // Absent on every connection made by the website's redirect flow. A value that is not a plain https address makes the
  // whole connection unusable (it could not be refreshed), so it is dropped rather than refreshed with another address.
  const { redirectUri } = v;
  if (redirectUri === undefined) return { clientId, refreshToken, scope, connectedAt };
  if (typeof redirectUri !== 'string' || !REDIRECT_URI_RE.test(redirectUri)) return null;
  return { clientId, refreshToken, scope, connectedAt, redirectUri };
}

/** The whole encrypted document: the app part and, separately, the ether.fi connection. */
export interface SavedDocument {
  readonly app: SavedApp | null;
  readonly connection: SavedConnection | null;
  /** The tester's own API provider + key (BYOK), encrypted with the rest. Never sent anywhere but our /v1/explain headers. */
  readonly byok: ByokCredential | null;
  /**
   * The read-only exchange/card credential (Bitpanda API key, Coinbase key name + EC private key PEM, or Bybit key +
   * secret + region), a separate encrypted field like `byok`. Never shown except masked, never sent anywhere except as
   * signatures/headers to our /v1/connect routes.
   */
  readonly exchange: ExchangeCredential | null;
  /**
   * The Two Cents plan handle `{subscriptionId, status, trialEnd, …}` (never card data: there is none on this phone).
   * Present only when a plan is kept, so documents without one read exactly as before.
   */
  readonly plan?: StoredPlan;
  /** The optional local-only spending note. Only ever read from the encrypted v2 document, never from the legacy plaintext. */
  readonly note?: string;
  /**
   * The spending session (ACTIVE or on its END card) and the pending holds of logged sessions: an optional top-level field
   * like `plan` and `note`. Absent in older documents; a malformed value is dropped on its own, the rest still loads.
   */
  readonly spendingSession?: SavedSpendingSession;
}

/** `{provider, key}`; a document from the OpenAI-only version holds a bare `openaiKey` string, migrated to provider openai. */
export function parseByok(v: { byok?: unknown; openaiKey?: unknown }): ByokCredential | null {
  const cur = parseByokCredential(v.byok);
  if (cur) return cur;
  return isByokKey('openai', v.openaiKey) ? { provider: 'openai', key: v.openaiKey } : null;
}

/** True when the stored document still has the OpenAI-only `openaiKey` field (to be rewritten as `byok`). */
function hasLegacyKey(plaintext: string | null): boolean {
  if (plaintext === null || !plaintext.includes('"openaiKey"')) return false;
  try {
    const v = JSON.parse(plaintext) as { byok?: unknown; openaiKey?: unknown };
    return parseByokCredential(v.byok) === null && isByokKey('openai', v.openaiKey);
  } catch {
    return false;
  }
}

/** Parses a decrypted document, or a migrated plaintext v1 value (which is just the app part). */
export function parseDocument(plaintext: string | null): SavedDocument {
  const none: SavedDocument = { app: null, connection: null, byok: null, exchange: null };
  if (plaintext === null || plaintext.length === 0 || plaintext.length > 2_000_000) return none;
  let v: unknown;
  try {
    v = JSON.parse(plaintext);
  } catch {
    return none;
  }
  if (!isObj(v)) return none;
  if (v.v === STORAGE_VERSION) return { app: parseSavedValue(v), connection: null, byok: null, exchange: null };
  if (v.v !== DOCUMENT_VERSION) return none;
  const plan = parseStoredPlan(v.plan);
  const note = parseSpendingNote(v.note);
  const spendingSession = parseSavedSpending(v.spendingSession);
  return { app: parseSavedValue(v.app), connection: parseConnection(v.connection), byok: parseByok(v), exchange: parseExchangeCredential(v.exchange), ...(plan ? { plan } : {}), ...(note ? { note } : {}), ...(spendingSession ? { spendingSession } : {}) };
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
      currency: e.currency,
      categoryId: e.categoryId,
      idempotencyKey: e.idempotencyKey,
      undone: e.status === 'UNDONE',
    })),
    saved: state.wishlistRecords().map((r) => ({ idempotencyKey: r.idempotencyKey, item: r.item })),
  };
}

function replay(state: SyntheticSessionState, saved: SavedApp): boolean {
  try {
    // The saved profile's currency (legacy data has none and is EUR). The home currency can only be
    // re-tagged on a state that holds no cash or saved items yet, which is what a restore starts from.
    const currency = saved.setup ? snapshotCurrency(saved.setup) : state.homeCurrency();
    if (currency !== state.homeCurrency() && !state.setHomeCurrency(currency).ok) return false;
    if (saved.setup && !state.replaceSetup(saved.setup).ok) return false;
    for (const c of saved.cash) {
      // Money logged in another currency than the profile's is never relabelled: the whole restore is refused.
      if (c.currency !== state.homeCurrency()) return false;
      const staged = state.stageCashDraft({
        schemaVersion: '1',
        draftId: c.draftId,
        amountCents: c.amountCents,
        currency: c.currency,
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
    if (saved.saved.some((r) => (r.item as { currency?: unknown }).currency !== state.homeCurrency())) return false;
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

export interface PersistenceOptions {
  /** What to remember of the spending session at each write (null/absent = nothing). Called only when a document is written. */
  readonly collectSpending?: () => SavedSpendingSession | null;
  readonly delayMs?: number;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

/**
 * Debounced, serialised, encrypting writer. Every storage or crypto error is swallowed (the app
 * keeps working from memory). Without a working store (`memoryOnly`) nothing is ever written.
 */
export class AppPersistence {
  private timer: unknown = null;
  private disabled = false;
  private memory: boolean;
  private conn: SavedConnection | null = null;
  private cred: ByokCredential | null = null;
  private xcred: ExchangeCredential | null = null;
  private splan: StoredPlan | null = null;
  private snote: string | null = null;
  private noteChain: Promise<void> = Promise.resolve();
  private planChain: Promise<void> = Promise.resolve();
  private xchain: Promise<void> = Promise.resolve();
  private byokChain: Promise<void> = Promise.resolve();
  private chain: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<(memoryOnly: boolean) => void>();
  private readonly collectSpending: (() => SavedSpendingSession | null) | undefined;
  private readonly delayMs: number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(
    private readonly store: DocumentStore | null,
    private readonly collect: () => SavedApp,
    options: PersistenceOptions = {},
  ) {
    this.memory = store === null;
    this.collectSpending = options.collectSpending;
    this.delayMs = options.delayMs ?? SAVE_DELAY_MS;
    this.setTimer = options.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  /** True when nothing can be saved on this phone this session. */
  get memoryOnly(): boolean {
    return this.memory;
  }

  onMemoryOnlyChange(listener: (memoryOnly: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** The saved document (decrypted; migrated once from v1), or empty. Never throws. */
  async load(): Promise<SavedDocument> {
    if (!this.store) return { app: null, connection: null, byok: null, exchange: null };
    let opened;
    try {
      opened = await this.store.open();
    } catch {
      opened = { status: 'memory-only' as const, plaintext: null };
    }
    this.setMemory(opened.status !== 'ready');
    const doc = parseDocument(opened.plaintext);
    this.conn = this.memory ? null : doc.connection;
    this.cred = this.memory ? null : doc.byok;
    this.xcred = this.memory ? null : doc.exchange;
    this.splan = this.memory ? null : (doc.plan ?? null);
    this.snote = this.memory ? null : (doc.note ?? null);
    // One-time migration: rewrite the OpenAI-only field as {provider, key} so the old field does not linger.
    if (this.cred && hasLegacyKey(opened.plaintext)) this.schedule();
    return doc;
  }

  /** The ether.fi connection as currently kept (null when none). */
  connection(): SavedConnection | null {
    return this.conn;
  }

  /** Keeps (or with null deletes) the ether.fi connection and writes at once. */
  setConnection(c: SavedConnection | null): Promise<void> {
    this.conn = c;
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    return this.enqueue().then(() => undefined);
  }

  /** The saved exchange/card credential (null when none). */
  exchange(): ExchangeCredential | null {
    return this.xcred;
  }

  /**
   * Keeps (or with null deletes) the exchange/card credential and writes at once, encrypted. False, and nothing kept,
   * when this phone cannot save encrypted data (a credential is never held unencrypted) or it is not a valid credential.
   * Serialised like `setByok`: a failed save restores the last durable value.
   */
  setExchange(cred: ExchangeCredential | null): Promise<boolean> {
    const op = this.xchain.then(() => this.setExchangeNow(cred), () => this.setExchangeNow(cred));
    this.xchain = op.then(() => undefined, () => undefined);
    return op;
  }

  private async setExchangeNow(cred: ExchangeCredential | null): Promise<boolean> {
    const clean = cred === null ? null : parseExchangeCredential(cred);
    if (cred !== null && (clean === null || this.memory || this.disabled || !this.store)) return false;
    if (cred === null && (this.memory || this.disabled || !this.store)) {
      this.xcred = null;
      return true;
    }
    const previous = this.xcred;
    this.xcred = clean;
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    if (await this.enqueue()) return true;
    this.xcred = previous;
    return false;
  }

  /** The kept plan handle (null when none). */
  plan(): StoredPlan | null {
    return this.splan;
  }

  /**
   * Keeps (or with null deletes) the plan handle and writes at once, encrypted. False when this phone cannot save it
   * (the session keeps it in memory only); a failed write restores the last durable value. Serialised like `setByok`.
   */
  setPlan(plan: StoredPlan | null): Promise<boolean> {
    const op = this.planChain.then(() => this.setPlanNow(plan), () => this.setPlanNow(plan));
    this.planChain = op.then(() => undefined, () => undefined);
    return op;
  }

  private async setPlanNow(plan: StoredPlan | null): Promise<boolean> {
    const clean = plan === null ? null : parseStoredPlan(plan);
    if (plan !== null && clean === null) return false;
    if (this.memory || this.disabled || !this.store) {
      if (plan === null) this.splan = null;
      return false;
    }
    const previous = this.splan;
    this.splan = clean;
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    if (await this.enqueue()) return true;
    this.splan = previous;
    return false;
  }

  /** The spending note as currently kept (null when none). */
  note(): string | null {
    return this.snote;
  }

  /**
   * Keeps the spending note (blank or null deletes it) and writes at once, encrypted, preserving every other field.
   * 'saved' = durably written; 'memory-only' = this phone cannot store encrypted data, so it is kept for this session
   * only (never written unencrypted); 'failed' = the encrypted write failed (or app data was reset), the last durable
   * value is restored; 'invalid' = not a string, too long or has control characters, nothing changed. Serialised.
   */
  setNote(input: string | null): Promise<SpendingNoteResult> {
    const op = this.noteChain.then(() => this.setNoteNow(input), () => this.setNoteNow(input));
    this.noteChain = op.then(() => undefined, () => undefined);
    return op;
  }

  private async setNoteNow(input: string | null): Promise<SpendingNoteResult> {
    const clean = input === null ? '' : normalizeSpendingNote(input);
    if (clean === null) return 'invalid';
    const next = clean === '' ? null : clean;
    if (this.disabled) return 'failed';
    if (this.memory || !this.store) {
      this.snote = next;
      return 'memory-only';
    }
    const previous = this.snote;
    this.snote = next;
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    if (await this.enqueue()) return 'saved';
    this.snote = previous;
    return 'failed';
  }

  /** The saved provider + API key (null when none). */
  byok(): ByokCredential | null {
    return this.cred;
  }

  /**
   * Keeps (or with null deletes) the provider + API key and writes at once. False, and nothing kept,
   * when this phone cannot save encrypted data (the key is never held unencrypted) or the key does not
   * match the provider's format.
   */
  setByok(cred: ByokCredential | null): Promise<boolean> {
    // Credential operations are serialized: a save/remove never starts until the previous one has finished
    // (including its rollback), so `previous` is always the last durable value and a failed operation can never
    // restore a value that a later, successful operation already replaced.
    const op = this.byokChain.then(() => this.setByokNow(cred), () => this.setByokNow(cred));
    this.byokChain = op.then(() => undefined, () => undefined);
    return op;
  }

  private async setByokNow(cred: ByokCredential | null): Promise<boolean> {
    if (cred !== null && (this.memory || this.disabled || !this.store || parseByokCredential(cred) === null)) return false;
    // Nothing durable can exist on a phone that cannot store: removal is trivially complete.
    if (cred === null && (this.memory || this.disabled || !this.store)) {
      this.cred = null;
      return true;
    }
    const previous = this.cred;
    this.cred = cred === null ? null : { provider: cred.provider, key: cred.key };
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    // True only when the encrypted write really succeeded. On failure the old credential is restored so memory and
    // storage agree (a failed save is not kept; a failed removal is reported, and the saved key is still shown).
    if (await this.enqueue()) return true;
    this.cred = previous;
    return false;
  }

  /** Schedules one write after the quiet period (repeated calls collapse into one). */
  schedule(): void {
    if (this.disabled || this.memory || !this.store) return;
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.enqueue();
    }, this.delayMs);
  }

  /** Writes now if a write is pending (page hidden / closing). */
  flush(): Promise<void> {
    if (this.timer === null) return this.chain.then(() => undefined);
    this.clearTimer(this.timer);
    this.timer = null;
    return this.enqueue().then(() => undefined);
  }

  /** Reset app data: deletes the ciphertext AND the key (and the connection), and stops writing. */
  async clear(): Promise<void> {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
    this.disabled = true;
    this.conn = null;
    this.cred = null;
    this.xcred = null;
    this.splan = null;
    this.snote = null;
    await this.chain.catch(() => undefined);
    await this.store?.erase();
  }

  /** Queues one write; resolves true when the document was durably written, false when it was not (never throws). */
  private enqueue(): Promise<boolean> {
    if (this.disabled || this.memory || !this.store) return Promise.resolve(false);
    const run = async (): Promise<boolean> => {
      if (this.disabled || this.memory || !this.store) return false;
      try {
        const spending = this.collectSpending?.() ?? null;
        const doc = { v: DOCUMENT_VERSION, app: this.collect(), connection: this.conn, byok: this.cred, exchange: this.xcred, ...(this.splan ? { plan: this.splan } : {}), ...(this.snote ? { note: this.snote } : {}), ...(spending ? { spendingSession: spending } : {}) };
        // SecureStore.write reports failure by returning false (encrypt/storage error), not by throwing.
        return (await this.store.write(JSON.stringify(doc))) === true;
      } catch {
        /* keep working without saving */
        return false;
      }
    };
    const next = this.chain.then(run, run);
    this.chain = next.then(() => undefined);
    return next;
  }

  private setMemory(on: boolean): void {
    if (this.memory === on) return;
    this.memory = on;
    for (const l of [...this.listeners]) l(on);
  }
}
