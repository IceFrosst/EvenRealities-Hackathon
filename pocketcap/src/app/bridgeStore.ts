/**
 * The saved document inside the Even app (package build only), kept in the SDK bridge's key-value storage because the
 * WebView's own Web Storage and database are documented as unreliable across app restarts there.
 *
 * Layout (all keys start with `tc.v1.`):
 *  - `tc.v1.head`       = `{"v":1,"slot":"a"|"b","n":<chunks>,"sha256":"<hex>"}`: which slot holds the document.
 *  - `tc.v1.a.<i>` / `tc.v1.b.<i>` = the document cut into chunks of at most 1,500 UTF-16 code units (a surrogate pair
 *    is never split), `i` from 0.
 *  - `tc.v1.pending`    = one small opaque JSON string (at most 4,000 characters): the pending handoff.
 *
 * Writing: the INACTIVE slot is written in full and read back, and only then does `head` flip to it (and is read back
 * too). A write that stops anywhere before the flip leaves `head` on the previous revision, which stays readable. After
 * the flip the previous revision is blanked (best effort), so something removed from the document does not linger.
 *
 * Reading: `head` is parsed, exactly `n` chunks are read, and the SHA-256 of the joined text must equal `head.sha256`.
 * Any mismatch, a timeout or a bridge error answers null: nothing here throws, and every bridge call has a timeout so a
 * bridge that never answers cannot hang the app.
 *
 * The document is stored as PLAIN JSON, on purpose (docs/research/EVEN_HUB_PACKAGE_SPEC.md, D6): a non-extractable key
 * cannot be kept in this storage and a key stored beside the data would protect nothing. The hosted website keeps its
 * encrypted envelope (src/app/secureStore.ts). The SHA-256 is an integrity check only.
 *
 * The bridge is injected as a two-method interface, so this module knows nothing about the SDK and tests use a Map.
 */
import type { DocumentStore, OpenResult } from './secureStore.ts';
import { sha256Hex } from './sha256.ts';

/** The bridge storage as this module uses it. `get` answers '' for a key that was never written. */
export interface AsyncKeyValue {
  get(key: string): Promise<string>;
  set(key: string, value: string): Promise<boolean>;
}

export const BRIDGE_HEAD_KEY = 'tc.v1.head';
export const BRIDGE_PENDING_KEY = 'tc.v1.pending';
export const BRIDGE_PROBE_KEY = 'tc.v1.probe';
export const BRIDGE_CHUNK_CHARS = 1500;
export const BRIDGE_PENDING_MAX_CHARS = 4000;
export const BRIDGE_CALL_TIMEOUT_MS = 2000;
/** The same bound the document parser applies (src/app/persistence.ts). */
export const BRIDGE_MAX_DOCUMENT_CHARS = 2_000_000;
/** Every chunk but the last holds at least 1,499 code units, so a document within the bound never needs more. */
const MAX_CHUNKS = Math.ceil(BRIDGE_MAX_DOCUMENT_CHARS / (BRIDGE_CHUNK_CHARS - 1));
const READ_PARALLEL = 4;
/** Written where the host does not keep an empty value: it is neither a head, a chunk in use nor JSON. */
const TOMBSTONE = '-';

export type BridgeSlot = 'a' | 'b';

export interface BridgeHead {
  readonly v: 1;
  readonly slot: BridgeSlot;
  readonly n: number;
  readonly sha256: string;
}

export const bridgeChunkKey = (slot: BridgeSlot, index: number): string => `tc.v1.${slot}.${index}`;

/** Cuts `text` into pieces of at most `size` UTF-16 code units without ever splitting a surrogate pair. */
export function splitChunks(text: string, size: number = BRIDGE_CHUNK_CHARS): string[] {
  if (!Number.isInteger(size) || size < 2) throw new Error('chunk size');
  const out: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + size, text.length);
    if (end < text.length) {
      const last = text.charCodeAt(end - 1);
      // A high surrogate at the cut belongs with the code unit after it: move the cut one back.
      if (last >= 0xd800 && last <= 0xdbff) end -= 1;
    }
    out.push(text.slice(start, end));
    start = end;
  }
  return out;
}

/** Strict parse of the head value; null for anything else. */
export function parseBridgeHead(raw: string): BridgeHead | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 200) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const h = v as Record<string, unknown>;
  if (Object.keys(h).sort().join(',') !== 'n,sha256,slot,v') return null;
  if (h.v !== 1 || (h.slot !== 'a' && h.slot !== 'b')) return null;
  if (typeof h.n !== 'number' || !Number.isInteger(h.n) || h.n < 0 || h.n > MAX_CHUNKS) return null;
  if (typeof h.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(h.sha256)) return null;
  return { v: 1, slot: h.slot, n: h.n, sha256: h.sha256 };
}

export type BridgeReadResult =
  | { readonly status: 'ok'; readonly document: string }
  /** Nothing was ever saved (or it was erased). */
  | { readonly status: 'empty' }
  /** A head exists but the chunks do not match it (count, size or hash), or the head itself is not readable. */
  | { readonly status: 'corrupt' }
  /** The bridge did not answer (timeout or error): nothing is known about what is saved. */
  | { readonly status: 'unavailable' };

export interface BridgeStoreOptions {
  /** Per bridge call. */
  readonly timeoutMs?: number;
}

const isBlank = (v: string): boolean => v === '' || v === TOMBSTONE;

export class BridgeStore {
  private readonly timeoutMs: number;
  /** The head as last confirmed on the bridge: null = none, undefined = not known (read it before writing). */
  private head: BridgeHead | null | undefined = undefined;
  /** One document operation at a time (a read never sees a half-finished write). */
  private queue: Promise<unknown> = Promise.resolve();
  private blankValue = '';
  private probeSeq = 0;

  constructor(
    private readonly kv: AsyncKeyValue,
    options: BridgeStoreOptions = {},
  ) {
    this.timeoutMs = options.timeoutMs ?? BRIDGE_CALL_TIMEOUT_MS;
  }

  // ------------------------------------------------------------------ bridge calls (each with a timeout)

  private call<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('bridge timeout')), this.timeoutMs);
      const settle = (): void => clearTimeout(timer);
      // A synchronous throw from the bridge becomes a rejection like any other failure.
      Promise.resolve()
        .then(fn)
        .then(
          (v) => {
            settle();
            resolve(v);
          },
          (e) => {
            settle();
            reject(e instanceof Error ? e : new Error('bridge error'));
          },
        );
    });
  }

  private async get(key: string): Promise<string> {
    const v = await this.call(() => this.kv.get(key));
    if (typeof v !== 'string') throw new Error('bridge value');
    return v;
  }

  /**
   * Resolves when the bridge accepted the call. The boolean the SDK reports is NOT relied on (a host that answers
   * nothing is reported as false): every value that matters is read back instead.
   */
  private async set(key: string, value: string): Promise<void> {
    await this.call(() => this.kv.set(key, value));
  }

  private async readChunks(slot: BridgeSlot, n: number): Promise<string[]> {
    const out: string[] = new Array<string>(n);
    for (let from = 0; from < n; from += READ_PARALLEL) {
      const batch: Promise<void>[] = [];
      for (let i = from; i < Math.min(from + READ_PARALLEL, n); i += 1) {
        batch.push(
          this.get(bridgeChunkKey(slot, i)).then((v) => {
            out[i] = v;
          }),
        );
      }
      await Promise.all(batch);
    }
    return out;
  }

  /** Empties one key and checks it; a host that does not keep '' gets a marker instead. False when neither sticks. */
  private async blankChecked(key: string): Promise<boolean> {
    await this.set(key, this.blankValue);
    if ((await this.get(key)) === this.blankValue) return true;
    if (this.blankValue === TOMBSTONE) return false;
    this.blankValue = TOMBSTONE;
    await this.set(key, TOMBSTONE);
    return (await this.get(key)) === TOMBSTONE;
  }

  /** Best effort: blanks chunks 0..n-1 and then any further non-blank ones. Stops at the first bridge error. */
  private async blankSlot(slot: BridgeSlot, n: number, sweep: boolean): Promise<void> {
    try {
      let i = 0;
      for (; i < n; i += 1) await this.set(bridgeChunkKey(slot, i), this.blankValue);
      if (!sweep) return;
      for (; i <= MAX_CHUNKS; i += 1) {
        if (isBlank(await this.get(bridgeChunkKey(slot, i)))) return;
        await this.set(bridgeChunkKey(slot, i), this.blankValue);
      }
    } catch {
      /* the previous revision stays until the next write or erase */
    }
  }

  private enqueue<T>(run: () => Promise<T>): Promise<T> {
    const next = this.queue.then(run, run);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  // ------------------------------------------------------------------ probe

  /**
   * Writes a fresh value and reads it back. True only when the bridge storage really round-trips; false (never a throw)
   * on any error or timeout. The probe key is emptied afterwards.
   */
  async probe(): Promise<boolean> {
    try {
      this.probeSeq += 1;
      const value = `probe-${Date.now().toString(36)}-${this.probeSeq}`;
      await this.set(BRIDGE_PROBE_KEY, value);
      if ((await this.get(BRIDGE_PROBE_KEY)) !== value) return false;
      try {
        await this.blankChecked(BRIDGE_PROBE_KEY);
      } catch {
        /* a leftover probe value is harmless */
      }
      return true;
    } catch {
      return false;
    }
  }

  // ------------------------------------------------------------------ the document

  /** Reads and verifies the saved document, saying why when there is none. Never throws. */
  load(): Promise<BridgeReadResult> {
    return this.enqueue(() => this.loadNow());
  }

  /** The saved document, or null on anything else (nothing saved, count or hash mismatch, timeout, bridge error). */
  async read(): Promise<string | null> {
    const r = await this.load();
    return r.status === 'ok' ? r.document : null;
  }

  private async loadNow(): Promise<BridgeReadResult> {
    let raw: string;
    try {
      raw = await this.get(BRIDGE_HEAD_KEY);
    } catch {
      return { status: 'unavailable' };
    }
    if (isBlank(raw)) {
      this.head = null;
      return { status: 'empty' };
    }
    const head = parseBridgeHead(raw);
    if (head === null) {
      this.head = null;
      return { status: 'corrupt' };
    }
    this.head = head;
    let chunks: string[];
    try {
      chunks = await this.readChunks(head.slot, head.n);
    } catch {
      return { status: 'unavailable' };
    }
    if (chunks.some((c) => c.length === 0 || c.length > BRIDGE_CHUNK_CHARS)) return { status: 'corrupt' };
    const document = chunks.join('');
    if (document.length > BRIDGE_MAX_DOCUMENT_CHARS || sha256Hex(document) !== head.sha256) return { status: 'corrupt' };
    return { status: 'ok', document };
  }

  /** Saves a new revision. True only when it was written, read back and made current. Never throws. */
  write(document: string): Promise<boolean> {
    return this.enqueue(() => this.writeNow(document));
  }

  private async writeNow(document: string): Promise<boolean> {
    if (typeof document !== 'string' || document.length > BRIDGE_MAX_DOCUMENT_CHARS) return false;
    try {
      if (this.head === undefined) {
        const raw = await this.get(BRIDGE_HEAD_KEY);
        this.head = isBlank(raw) ? null : parseBridgeHead(raw);
      }
      const previous = this.head;
      const slot: BridgeSlot = previous?.slot === 'a' ? 'b' : 'a';
      const chunks = splitChunks(document);
      for (let i = 0; i < chunks.length; i += 1) await this.set(bridgeChunkKey(slot, i), chunks[i]!);
      const back = await this.readChunks(slot, chunks.length);
      if (back.some((c, i) => c !== chunks[i])) return false;
      const next: BridgeHead = { v: 1, slot, n: chunks.length, sha256: sha256Hex(document) };
      const headText = JSON.stringify(next);
      // From here until the flip is confirmed the head on the bridge is not known: a failure makes the next write re-read it.
      this.head = undefined;
      await this.set(BRIDGE_HEAD_KEY, headText);
      if ((await this.get(BRIDGE_HEAD_KEY)) !== headText) return false;
      this.head = next;
      if (previous) await this.blankSlot(previous.slot, previous.n, false);
      return true;
    } catch {
      return false;
    }
  }

  /** Reset app data: the head, both slots, the pending handoff. True when the head is confirmed gone. Never throws. */
  erase(): Promise<boolean> {
    return this.enqueue(() => this.eraseNow());
  }

  private async eraseNow(): Promise<boolean> {
    let known: BridgeHead | null = null;
    try {
      const raw = await this.get(BRIDGE_HEAD_KEY);
      known = isBlank(raw) ? null : parseBridgeHead(raw);
    } catch {
      /* erase what can be erased */
    }
    let ok: boolean;
    try {
      ok = await this.blankChecked(BRIDGE_HEAD_KEY);
    } catch {
      ok = false;
    }
    this.head = ok ? null : undefined;
    await this.blankSlot('a', known?.slot === 'a' ? known.n : 0, true);
    await this.blankSlot('b', known?.slot === 'b' ? known.n : 0, true);
    try {
      await this.set(BRIDGE_PENDING_KEY, this.blankValue);
      await this.set(BRIDGE_PROBE_KEY, this.blankValue);
    } catch {
      /* nothing more can be done */
    }
    return ok;
  }

  // ------------------------------------------------------------------ the pending handoff (one small key)

  /** The pending handoff as it was saved (a JSON string), or null when there is none or it cannot be read. */
  async getPending(): Promise<string | null> {
    try {
      const raw = await this.get(BRIDGE_PENDING_KEY);
      if (isBlank(raw) || raw.length > BRIDGE_PENDING_MAX_CHARS) return null;
      JSON.parse(raw);
      return raw;
    } catch {
      return null;
    }
  }

  /** Saves the pending handoff (a JSON string of at most 4,000 characters). True only when it reads back identical. */
  async setPending(json: string): Promise<boolean> {
    if (typeof json !== 'string' || json.length === 0 || json.length > BRIDGE_PENDING_MAX_CHARS) return false;
    try {
      JSON.parse(json);
      await this.set(BRIDGE_PENDING_KEY, json);
      return (await this.get(BRIDGE_PENDING_KEY)) === json;
    } catch {
      return false;
    }
  }

  /** Forgets the pending handoff. True when it is confirmed gone. */
  async clearPending(): Promise<boolean> {
    try {
      return await this.blankChecked(BRIDGE_PENDING_KEY);
    } catch {
      return false;
    }
  }
}

/** The pending-handoff accessors on their own (what the handoff flows need; `BridgeStore` implements it). */
export type PendingStore = Pick<BridgeStore, 'getPending' | 'setPending' | 'clearPending'>;

/**
 * The bridge store behind the interface the app's persistence uses.
 *  - Nothing saved, or a saved value that no longer matches its head: the app starts fresh and the next save replaces it.
 *  - The bridge did not answer: memory only for this session, so an unread document is never overwritten.
 * `alsoErase` (the browser store, when one exists) is erased too on Reset app data, so an older fallback copy cannot stay.
 */
export class BridgeDocumentStore implements DocumentStore {
  constructor(
    private readonly bridge: BridgeStore,
    private readonly alsoErase: DocumentStore | null = null,
  ) {}

  async open(): Promise<OpenResult> {
    const r = await this.bridge.load();
    if (r.status === 'unavailable') return { status: 'memory-only', plaintext: null };
    return { status: 'ready', plaintext: r.status === 'ok' ? r.document : null };
  }

  write(plaintext: string): Promise<boolean> {
    return this.bridge.write(plaintext);
  }

  async erase(): Promise<void> {
    await this.bridge.erase();
    try {
      await this.alsoErase?.erase();
    } catch {
      /* nothing more can be done */
    }
  }
}
