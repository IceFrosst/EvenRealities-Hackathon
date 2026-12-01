/**
 * Where the saved document lives.
 *
 *  - Hosted website: always the encrypted browser store (src/app/secureStore.ts), exactly as before. The Even app's
 *    bridge storage is never looked at, even when a bridge is present.
 *  - Even Hub package: the Even app's bridge storage (src/app/bridgeStore.ts) when the adapter offers it AND a probe
 *    value written to it reads back. Otherwise the browser store is used as on the website and Settings says that
 *    settings may not be kept, because Web Storage is documented as unreliable inside the Even app.
 *
 * Nothing here throws: a browser store that cannot even be constructed counts as "no store" (memory only).
 */
import { BridgeDocumentStore, BridgeStore, type AsyncKeyValue, type PendingStore } from './bridgeStore.ts';
import type { DocumentStore, OpenResult } from './secureStore.ts';

/** `bridge`: the Even app's storage. `browser`: the encrypted browser store. `memory`: nothing is saved this session. */
export type StorageMode = 'bridge' | 'browser' | 'memory';

/** The one plain line Settings shows in the package build when the Even app's storage could not be used. */
export const STORAGE_NOT_KEPT_LINE = 'Settings may not be kept on this phone.';

export interface StorageChoice {
  /** The store the app's persistence writes to, or null when there is none at all (memory only). */
  readonly store: DocumentStore | null;
  /** The bridge store when it was chosen (it also holds the pending handoff), else null. */
  readonly bridge: BridgeStore | null;
  /** Package build only: the Even app's storage was missing or did not round-trip, so the browser store is the fallback. */
  readonly bridgeFailed: boolean;
}

export interface StorageChoiceEnv {
  /** `PACKAGED` from src/app/runtime.ts. */
  readonly packaged: boolean;
  /** The adapter's bridge storage (null when it has none). Never touched when `packaged` is false. */
  readonly bridge: AsyncKeyValue | null;
  /** Builds the browser store (hosted: the store; package: the fallback). May throw or answer null. */
  readonly browserStore: () => DocumentStore | null;
  /** Per bridge call. */
  readonly timeoutMs?: number;
}

function safeBrowserStore(make: () => DocumentStore | null): DocumentStore | null {
  try {
    return make();
  } catch {
    return null;
  }
}

/** Decides once, at start. Never throws. */
export async function chooseStorage(env: StorageChoiceEnv): Promise<StorageChoice> {
  const browser = safeBrowserStore(env.browserStore);
  if (!env.packaged) return { store: browser, bridge: null, bridgeFailed: false };
  if (env.bridge !== null) {
    const bridge = new BridgeStore(env.bridge, env.timeoutMs === undefined ? {} : { timeoutMs: env.timeoutMs });
    if (await bridge.probe()) return { store: new BridgeDocumentStore(bridge, browser), bridge, bridgeFailed: false };
  }
  return { store: browser, bridge: null, bridgeFailed: true };
}

/** The mode to report: nothing is being saved (`memory`), or which store is in use. */
export function storageModeOf(choice: Pick<StorageChoice, 'store' | 'bridge'> | null, memoryOnly: boolean): StorageMode {
  if (choice === null || choice.store === null || memoryOnly) return 'memory';
  return choice.bridge !== null ? 'bridge' : 'browser';
}

/**
 * A store whose real store is decided later (the package build has to wait for the bridge before it can choose, but the
 * app's persistence object is created at once). Until `open()` has run, nothing is written. Never throws.
 */
export class DeferredDocumentStore implements DocumentStore {
  private inner: DocumentStore | null = null;
  private opened = false;

  constructor(private readonly choose: () => Promise<DocumentStore | null>) {}

  private async resolve(): Promise<DocumentStore | null> {
    try {
      return await this.choose();
    } catch {
      return null;
    }
  }

  async open(): Promise<OpenResult> {
    this.inner = await this.resolve();
    this.opened = true;
    if (this.inner === null) return { status: 'memory-only', plaintext: null };
    try {
      return await this.inner.open();
    } catch {
      return { status: 'memory-only', plaintext: null };
    }
  }

  async write(plaintext: string): Promise<boolean> {
    if (!this.opened || this.inner === null) return false;
    try {
      return (await this.inner.write(plaintext)) === true;
    } catch {
      return false;
    }
  }

  async erase(): Promise<void> {
    const store = this.opened ? this.inner : await this.resolve();
    try {
      await store?.erase();
    } catch {
      /* nothing more can be done */
    }
  }
}

/** The pending-handoff accessors of a choice (the Even app's storage only), or null when that storage is not in use. */
export function pendingStoreOf(choice: StorageChoice | null): PendingStore | null {
  return choice?.bridge ?? null;
}
