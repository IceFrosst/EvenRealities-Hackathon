/**
 * The browser side of the handoffs (Even Hub package only): builds the controller of src/app/handoff.ts with the real
 * clock, timers, random bytes, SHA-256, `apiFetch` and pending store, mounts the panel, and tells the controller when the
 * app is showing again. src/main.ts calls `createPackagedHandoff` only when `PACKAGED` is true; the website never does.
 *
 * Nothing here navigates. Nothing here reads the address bar, the history or the tab's session storage.
 */
import type { EtherfiHandoffEnv } from '../sources/etherfi.ts';
import type { PendingStore } from './bridgeStore.ts';
import { HandoffController, createHandoffStore, makeSha256, type HandoffHooks, type HandoffKind } from './handoff.ts';
import { mountHandoffPanel, type HandoffPanelMount } from './handoffPanel.ts';
import type { PlanHandoff } from './plan.ts';
import { ETHERFI_HANDOFF_REDIRECT_URI, apiFetch } from './runtime.ts';

export interface PackagedHandoff {
  readonly controller: HandoffController;
  /** What the ether.fi connector gets: Connect starts a handoff, and the connection remembers the handoff redirect URI. */
  readonly etherfi: EtherfiHandoffEnv;
  /** What the plan controller gets: Start free trial and Manage card are handoffs. */
  readonly plan: PlanHandoff;
  /** App start: reads the saved record (no request). Resolves the kind that is pending, or null. */
  restore(): Promise<HandoffKind | null>;
  /** Mounts the one panel inside the phone app's root and starts listening for `pageshow` and `visibilitychange`. */
  mount(root: HTMLElement, options?: { readonly fallbackFocus?: () => void }): HandoffPanelMount;
  /** The app is showing again: ask the server once (also called for the Even app's foreground-enter event). */
  resume(): void;
}

export interface PackagedHandoffOptions {
  /** The Even app's storage when it is in use (`memory.storage.pending`), else null. */
  readonly pending: PendingStore | null;
  readonly hooks: HandoffHooks;
  readonly win?: Window;
  readonly doc?: Document;
}

/** The page's own Web Storage, or null when it is missing or blocked (the record then lives in memory only). */
function guardedLocalStorage(win: Window): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    const storage = win.localStorage;
    if (!storage) return null;
    storage.getItem('two-cents:handoff:probe');
    return storage;
  } catch {
    return null;
  }
}

export function createPackagedHandoff(options: PackagedHandoffOptions): PackagedHandoff {
  const win = options.win ?? window;
  const doc = options.doc ?? document;
  const controller = new HandoffController({
    fetch: apiFetch,
    now: () => Date.now(),
    setTimer: (fn, ms) => win.setTimeout(fn, ms),
    clearTimer: (handle) => win.clearTimeout(handle as number),
    randomBytes: (n) => {
      const source = globalThis.crypto;
      if (!source || typeof source.getRandomValues !== 'function') throw new Error('no random source');
      return source.getRandomValues(new Uint8Array(n));
    },
    sha256: (data) => makeSha256(globalThis.crypto?.subtle ?? null)(data),
    store: createHandoffStore(options.pending, options.pending === null ? guardedLocalStorage(win) : null),
    visible: () => doc.visibilityState !== 'hidden',
    hooks: options.hooks,
  });
  const resume = (): void => controller.resume();
  let listening = false;
  return {
    controller,
    etherfi: { begin: () => controller.startEtherfi(), redirectUri: ETHERFI_HANDOFF_REDIRECT_URI },
    plan: {
      checkout: (from, beforeShow) => controller.startCheckout(from, beforeShow),
      portal: (subscriptionId) => controller.startPortal(subscriptionId),
    },
    restore: () => controller.restore(),
    mount: (root, mountOptions = {}) => {
      if (!listening) {
        listening = true;
        win.addEventListener('pageshow', resume);
        doc.addEventListener('visibilitychange', () => {
          if (doc.visibilityState === 'visible') resume();
        });
      }
      const clipboard = win.navigator?.clipboard;
      return mountHandoffPanel(root, controller, {
        doc,
        copy: clipboard && typeof clipboard.writeText === 'function' ? (text) => clipboard.writeText(text) : null,
        ...(mountOptions.fallbackFocus ? { fallbackFocus: mountOptions.fallbackFocus } : {}),
      });
    },
    resume,
  };
}
