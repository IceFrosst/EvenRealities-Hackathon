/**
 * Encryption at rest for everything the app saves on this phone.
 *
 *  - WebCrypto AES-GCM-256, a fresh random 12-byte IV for every write.
 *  - The value in localStorage is an envelope `{ v: 2, iv, ct }` (base64) under `two-cents:app:v2`.
 *  - The key is generated ONCE with `extractable: false` and kept as a CryptoKey object in
 *    IndexedDB (db `two-cents`, store `keys`). It is never exported, never written as bytes and
 *    never put in localStorage, so a copy of the localStorage value alone cannot be read.
 *  - If IndexedDB or WebCrypto is unavailable, the key is missing, or decryption fails, nothing is
 *    persisted (the app runs from memory with its defaults) and nothing throws.
 *  - A plaintext v1 value (`two-cents:app:v1`) is migrated once: encrypted into v2, then deleted.
 *
 * The key store and the crypto are injected, so tests use an in-memory key store and Node's
 * WebCrypto.
 */

export const ENVELOPE_KEY = 'two-cents:app:v2';
export const LEGACY_KEY = 'two-cents:app:v1';
export const ENVELOPE_VERSION = 2;
export const DB_NAME = 'two-cents';
export const KEY_STORE = 'keys';
export const KEY_RECORD = 'app-key';
const IV_BYTES = 12;
const OPEN_TIMEOUT_MS = 4000;
const MAX_ENVELOPE_CHARS = 4_000_000;

/** The subset of the Web Storage API used here (injected; tests pass an in-memory double). */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Where the non-extractable CryptoKey lives. */
export interface KeyStore {
  get(): Promise<CryptoKey | null>;
  put(key: CryptoKey): Promise<void>;
  remove(): Promise<void>;
}

/** The slice of WebCrypto used here. */
export interface CryptoLike {
  getRandomValues<T extends ArrayBufferView>(array: T): T;
  readonly subtle: Pick<SubtleCrypto, 'generateKey' | 'encrypt' | 'decrypt'>;
}

export function browserCrypto(): CryptoLike | null {
  try {
    const c = globalThis.crypto;
    return c && c.subtle && typeof c.subtle.generateKey === 'function' ? c : null;
  } catch {
    return null;
  }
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

// ------------------------------------------------------------------ IndexedDB key store

const request = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('indexeddb'));
  });

function openDb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = factory.open(DB_NAME, 1);
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains(KEY_STORE)) open.result.createObjectStore(KEY_STORE);
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error ?? new Error('indexeddb'));
    open.onblocked = () => reject(new Error('indexeddb blocked'));
  });
}

/** The IndexedDB-backed key store, or null where IndexedDB does not exist. */
export function indexedDbKeyStore(factory: IDBFactory | null | undefined = globalThis.indexedDB): KeyStore | null {
  if (!factory) return null;
  const run = async <T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await openDb(factory);
    try {
      const tx = db.transaction(KEY_STORE, mode);
      const done = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('indexeddb'));
        tx.onabort = () => reject(tx.error ?? new Error('indexeddb'));
      });
      const result = await request(fn(tx.objectStore(KEY_STORE)));
      await done;
      return result;
    } finally {
      db.close();
    }
  };
  return {
    async get() {
      const v = await run('readonly', (s) => s.get(KEY_RECORD));
      return typeof CryptoKey !== 'undefined' && v instanceof CryptoKey ? v : null;
    },
    async put(key) {
      await run('readwrite', (s) => s.put(key, KEY_RECORD));
    },
    async remove() {
      await run('readwrite', (s) => s.delete(KEY_RECORD));
    },
  };
}

// ------------------------------------------------------------------ base64

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
  return out;
}

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

// ------------------------------------------------------------------ the store

export type OpenResult =
  /** Encryption works. `plaintext` is the saved document (migrated from v1 when needed), or null when nothing is saved. */
  | { readonly status: 'ready'; readonly plaintext: string | null }
  /** Nothing will be saved this session. `plaintext` is only set for a v1 value that could not be encrypted. */
  | { readonly status: 'memory-only'; readonly plaintext: string | null };

/**
 * What the app's persistence needs from a store: this encrypted store on the hosted website, and the Even app's bridge
 * store (src/app/bridgeStore.ts) in the package build. `open` and `erase` never throw; `write` answers false on failure.
 */
export interface DocumentStore {
  open(): Promise<OpenResult>;
  write(plaintext: string): Promise<boolean>;
  erase(): Promise<void>;
}

export interface SecureStoreEnv {
  readonly storage: StorageLike | null;
  readonly keys: KeyStore | null;
  readonly crypto: CryptoLike | null;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

export class SecureStore implements DocumentStore {
  private key: CryptoKey | null = null;

  constructor(private readonly env: SecureStoreEnv) {}

  /** Reads (and, once, migrates) the saved document. Never throws. */
  async open(): Promise<OpenResult> {
    const { storage, keys, crypto } = this.env;
    this.key = null;
    if (!storage || !keys || !crypto) return { status: 'memory-only', plaintext: null };
    try {
      return await withTimeout(this.openInner(storage, keys, crypto), OPEN_TIMEOUT_MS);
    } catch {
      this.key = null;
      return { status: 'memory-only', plaintext: null };
    }
  }

  private async openInner(storage: StorageLike, keys: KeyStore, crypto: CryptoLike): Promise<OpenResult> {
    const envelope = storage.getItem(ENVELOPE_KEY);
    const legacy = storage.getItem(LEGACY_KEY);
    let key = await keys.get();
    if (envelope !== null) {
      // Existing ciphertext: it needs its key. A missing key or a failed decrypt means memory only
      // (the ciphertext is left alone; Reset app data removes it).
      if (!key) return { status: 'memory-only', plaintext: null };
      const plaintext = await decryptEnvelope(crypto, key, envelope);
      if (plaintext === null) return { status: 'memory-only', plaintext: null };
      this.key = key;
      if (legacy !== null) removeQuietly(storage, LEGACY_KEY); // already migrated earlier
      return { status: 'ready', plaintext };
    }
    if (!key) {
      key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      await keys.put(key);
    }
    this.key = key;
    if (legacy === null || !isLegacyV1(legacy)) return { status: 'ready', plaintext: null };
    // One-time migration: encrypt the old plaintext, and only then delete it.
    if (await this.write(legacy)) {
      removeQuietly(storage, LEGACY_KEY);
      return { status: 'ready', plaintext: legacy };
    }
    this.key = null;
    return { status: 'memory-only', plaintext: legacy };
  }

  /** Encrypts and stores a document with a fresh IV. False when it could not be saved. */
  async write(plaintext: string): Promise<boolean> {
    const { storage, crypto } = this.env;
    const key = this.key;
    if (!storage || !crypto || !key) return false;
    try {
      const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext)));
      storage.setItem(ENVELOPE_KEY, JSON.stringify({ v: ENVELOPE_VERSION, iv: toBase64(iv), ct: toBase64(ct) }));
      return true;
    } catch {
      return false;
    }
  }

  /** Reset app data: the ciphertext (and any old plaintext) AND the key. Never throws. */
  async erase(): Promise<void> {
    this.key = null;
    const { storage, keys } = this.env;
    if (storage) {
      removeQuietly(storage, ENVELOPE_KEY);
      removeQuietly(storage, LEGACY_KEY);
    }
    try {
      await keys?.remove();
    } catch {
      /* nothing more can be done */
    }
  }
}

/** Only a plaintext `{v:1,...}` value is the legacy app part; anything else (e.g. a v2-shaped value) is never imported. */
function isLegacyV1(raw: string): boolean {
  try {
    const v = JSON.parse(raw) as unknown;
    return typeof v === 'object' && v !== null && !Array.isArray(v) && (v as { v?: unknown }).v === 1;
  } catch {
    return false;
  }
}

function removeQuietly(storage: StorageLike, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    /* storage blocked */
  }
}

async function decryptEnvelope(crypto: CryptoLike, key: CryptoKey, raw: string): Promise<string | null> {
  try {
    if (raw.length === 0 || raw.length > MAX_ENVELOPE_CHARS) return null;
    const e = JSON.parse(raw) as unknown;
    if (typeof e !== 'object' || e === null || Array.isArray(e)) return null;
    const { v, iv, ct } = e as Record<string, unknown>;
    if (v !== ENVELOPE_VERSION || typeof iv !== 'string' || typeof ct !== 'string') return null;
    if (!BASE64_RE.test(iv) || !BASE64_RE.test(ct)) return null;
    const ivBytes = fromBase64(iv);
    if (ivBytes.length !== IV_BYTES) return null;
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ivBytes as BufferSource }, key, fromBase64(ct) as BufferSource);
    return new TextDecoder('utf-8', { fatal: true }).decode(plain);
  } catch {
    return null;
  }
}
