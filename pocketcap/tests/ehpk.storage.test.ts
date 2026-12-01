/**
 * Which store holds the saved document (spec D6), the adapter seam for the Even app's storage, and the start order of the
 * package build. The decision logic (src/app/storageChoice.ts) is pure and tested directly; the wiring in src/main.ts
 * needs a DOM, so it is checked by reading the source, like the other main.ts wiring tests in this folder.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BridgeDocumentStore, BridgeStore, type AsyncKeyValue } from '../src/app/bridgeStore.ts';
import { AppPersistence, type SavedApp } from '../src/app/persistence.ts';
import { SecureStore, type DocumentStore, type OpenResult } from '../src/app/secureStore.ts';
import { DeferredDocumentStore, STORAGE_NOT_KEPT_LINE, chooseStorage, pendingStoreOf, storageModeOf } from '../src/app/storageChoice.ts';
import { BrowserHarnessBridgeAdapter, EvenHubSdkBridgeAdapter, bridgeStorageOf, createAutoShellAdapter } from '../src/shell/index.ts';
import { stripComments } from './helpers/source.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (p: string): string => fs.readFileSync(path.join(ROOT, p), 'utf8');

function mapBridge(): AsyncKeyValue & { readonly data: Map<string, string>; calls: number } {
  const data = new Map<string, string>();
  const kv = {
    data,
    calls: 0,
    get: async (key: string): Promise<string> => {
      kv.calls += 1;
      return data.get(key) ?? '';
    },
    set: async (key: string, value: string): Promise<boolean> => {
      kv.calls += 1;
      if (value === '') data.delete(key);
      else data.set(key, value);
      return true;
    },
  };
  return kv;
}

function fakeBrowserStore(): DocumentStore & { opened: number; written: string[]; erased: number } {
  const s = {
    opened: 0,
    written: [] as string[],
    erased: 0,
    open: async (): Promise<OpenResult> => {
      s.opened += 1;
      return { status: 'ready', plaintext: s.written.at(-1) ?? null };
    },
    write: async (plaintext: string): Promise<boolean> => {
      s.written.push(plaintext);
      return true;
    },
    erase: async (): Promise<void> => {
      s.erased += 1;
    },
  };
  return s;
}

const emptyApp = (): SavedApp => ({ v: 1, onboarding: null, setup: null, cash: [], saved: [] });

describe('chooseStorage', () => {
  it('hosted build: always the browser store; the bridge is never touched, even when one is offered', async () => {
    const bridge = mapBridge();
    const browser = fakeBrowserStore();
    const choice = await chooseStorage({ packaged: false, bridge, browserStore: () => browser });
    expect(choice.store).toBe(browser);
    expect(choice.bridge).toBeNull();
    expect(choice.bridgeFailed).toBe(false);
    expect(bridge.calls).toBe(0);
    expect(bridge.data.size).toBe(0);
    expect(storageModeOf(choice, false)).toBe('browser');
    expect(storageModeOf(choice, true)).toBe('memory');
    expect(pendingStoreOf(choice)).toBeNull();
  });

  it('package build with a bridge that round-trips: the bridge store, plain JSON, and the pending accessors', async () => {
    const bridge = mapBridge();
    const browser = fakeBrowserStore();
    const choice = await chooseStorage({ packaged: true, bridge, browserStore: () => browser });
    expect(choice.store).toBeInstanceOf(BridgeDocumentStore);
    expect(choice.bridge).toBeInstanceOf(BridgeStore);
    expect(choice.bridgeFailed).toBe(false);
    expect(storageModeOf(choice, false)).toBe('bridge');
    expect(storageModeOf(choice, true)).toBe('memory');
    expect(await choice.store!.write('{"v":2,"app":null}')).toBe(true);
    expect(await new BridgeStore(bridge).read()).toBe('{"v":2,"app":null}');
    expect(browser.written).toEqual([]); // the browser store is not written
    const pending = pendingStoreOf(choice)!;
    expect(await pending.setPending('{"kind":"checkout"}')).toBe(true);
    expect(await pending.getPending()).toBe('{"kind":"checkout"}');
    expect(await pending.clearPending()).toBe(true);
    // Reset app data clears both places.
    await choice.store!.erase();
    expect(browser.erased).toBe(1);
    expect(bridge.data.size).toBe(0);
  });

  it('package build without bridge storage (browser harness, simulator without it): the browser store, flagged', async () => {
    const browser = fakeBrowserStore();
    const choice = await chooseStorage({ packaged: true, bridge: null, browserStore: () => browser });
    expect(choice.store).toBe(browser);
    expect(choice.bridge).toBeNull();
    expect(choice.bridgeFailed).toBe(true);
    expect(storageModeOf(choice, false)).toBe('browser');
    expect(pendingStoreOf(choice)).toBeNull();
  });

  it.each([
    ['accepts a write but does not keep it', { get: async () => '', set: async () => true }],
    ['answers something else', { get: async () => 'not what was written', set: async () => true }],
    ['rejects', { get: () => Promise.reject(new Error('down')), set: () => Promise.reject(new Error('down')) }],
    ['throws', { get: () => { throw new Error('boom'); }, set: () => { throw new Error('boom'); } }],
    ['never answers', { get: () => new Promise<string>(() => undefined), set: () => new Promise<boolean>(() => undefined) }],
  ] as Array<[string, AsyncKeyValue]>)('package build with a bridge that %s: falls back to the browser store, flagged, within the timeout', async (_name, bridge) => {
    const browser = fakeBrowserStore();
    const started = Date.now();
    const choice = await chooseStorage({ packaged: true, bridge, browserStore: () => browser, timeoutMs: 25 });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(choice.store).toBe(browser);
    expect(choice.bridge).toBeNull();
    expect(choice.bridgeFailed).toBe(true);
  });

  it('a browser store that cannot even be built counts as no store, in both builds, and nothing throws', async () => {
    const boom = (): DocumentStore => {
      throw new Error('SecurityError: storage is blocked');
    };
    const hosted = await chooseStorage({ packaged: false, bridge: null, browserStore: boom });
    expect(hosted).toEqual({ store: null, bridge: null, bridgeFailed: false });
    expect(storageModeOf(hosted, false)).toBe('memory');
    const packagedNoBridge = await chooseStorage({ packaged: true, bridge: null, browserStore: boom });
    expect(packagedNoBridge).toEqual({ store: null, bridge: null, bridgeFailed: true });
    expect(storageModeOf(packagedNoBridge, false)).toBe('memory');
    // With a working bridge the package build does not need the browser store at all.
    const packaged = await chooseStorage({ packaged: true, bridge: mapBridge(), browserStore: boom });
    expect(storageModeOf(packaged, false)).toBe('bridge');
    await expect(packaged.store!.erase()).resolves.toBeUndefined();
    expect(storageModeOf(null, false)).toBe('memory');
  });

  it('the Settings line is the agreed sentence', () => {
    expect(STORAGE_NOT_KEPT_LINE).toBe('Settings may not be kept on this phone.');
  });
});

describe('package start without Web Storage, a key database or WebCrypto', () => {
  it('the browser store with every part missing opens as memory only and never throws', async () => {
    const store = new SecureStore({ storage: null, keys: null, crypto: null });
    expect(await store.open()).toEqual({ status: 'memory-only', plaintext: null });
    expect(await store.write('{"v":2}')).toBe(false);
    await expect(store.erase()).resolves.toBeUndefined();
  });

  it('parts that throw on every use also end in memory only', async () => {
    const throwing = new SecureStore({
      storage: {
        getItem: () => {
          throw new Error('SecurityError');
        },
        setItem: () => {
          throw new Error('SecurityError');
        },
        removeItem: () => {
          throw new Error('SecurityError');
        },
      },
      keys: { get: () => Promise.reject(new Error('no database')), put: () => Promise.reject(new Error('no database')), remove: () => Promise.reject(new Error('no database')) },
      crypto: { getRandomValues: <T extends ArrayBufferView>(a: T): T => a, subtle: undefined as unknown as SubtleCrypto },
    });
    expect(await throwing.open()).toEqual({ status: 'memory-only', plaintext: null });
    expect(await throwing.write('{"v":2}')).toBe(false);
    await expect(throwing.erase()).resolves.toBeUndefined();
  });

  it('the whole chain (no bridge, no usable browser store): load() answers the empty document, memory only, and saves are refused quietly', async () => {
    const store = new DeferredDocumentStore(async () => (await chooseStorage({ packaged: true, bridge: null, browserStore: () => new SecureStore({ storage: null, keys: null, crypto: null }) })).store);
    const p = new AppPersistence(store, emptyApp);
    expect(p.memoryOnly).toBe(false); // not known yet
    const doc = await p.load();
    expect(doc).toEqual({ app: null, connection: null, byok: null, exchange: null });
    expect(p.memoryOnly).toBe(true);
    expect(await p.setNote('hello')).toBe('memory-only');
    expect(await p.setByok({ provider: 'openai', key: `sk-${'a'.repeat(48)}` })).toBe(false);
    await expect(p.flush()).resolves.toBeUndefined();
    await expect(p.clear()).resolves.toBeUndefined();
  });
});

describe('DeferredDocumentStore (the package build chooses after the shell has connected the bridge)', () => {
  it('nothing is written before open(); afterwards everything goes to the chosen store', async () => {
    const inner = fakeBrowserStore();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let chosen = 0;
    const store = new DeferredDocumentStore(async () => {
      chosen += 1;
      await gate;
      return inner;
    });
    expect(await store.write('early')).toBe(false);
    expect(inner.written).toEqual([]);
    const opening = store.open();
    expect(await store.write('still early')).toBe(false);
    release();
    expect(await opening).toEqual({ status: 'ready', plaintext: null });
    expect(chosen).toBe(1);
    expect(await store.write('late')).toBe(true);
    expect(inner.written).toEqual(['late']);
    await store.erase();
    expect(inner.erased).toBe(1);
    expect(chosen).toBe(1);
  });

  it('no store, a choice that rejects, or a store that throws: memory only, false, and never an exception', async () => {
    const none = new DeferredDocumentStore(async () => null);
    expect(await none.open()).toEqual({ status: 'memory-only', plaintext: null });
    expect(await none.write('x')).toBe(false);
    await expect(none.erase()).resolves.toBeUndefined();

    const rejecting = new DeferredDocumentStore(() => Promise.reject(new Error('bridge gone')));
    expect(await rejecting.open()).toEqual({ status: 'memory-only', plaintext: null });
    expect(await rejecting.write('x')).toBe(false);
    await expect(rejecting.erase()).resolves.toBeUndefined();

    const bad: DocumentStore = { open: () => Promise.reject(new Error('a')), write: () => Promise.reject(new Error('b')), erase: () => Promise.reject(new Error('c')) };
    const throwing = new DeferredDocumentStore(async () => bad);
    expect(await throwing.open()).toEqual({ status: 'memory-only', plaintext: null });
    expect(await throwing.write('x')).toBe(false);
    await expect(throwing.erase()).resolves.toBeUndefined();
  });

  it('erase before open still reaches the chosen store (Reset app data very early)', async () => {
    const inner = fakeBrowserStore();
    await new DeferredDocumentStore(async () => inner).erase();
    expect(inner.erased).toBe(1);
  });

  it('under the app persistence: restore on load, save afterwards', async () => {
    const bridge = mapBridge();
    expect(await new BridgeStore(bridge).write('{"v":2,"app":null,"connection":null,"byok":null,"exchange":null,"note":"from last time"}')).toBe(true);
    const make = (): AppPersistence =>
      new AppPersistence(new DeferredDocumentStore(async () => (await chooseStorage({ packaged: true, bridge, browserStore: () => null })).store), emptyApp);
    const p = make();
    expect((await p.load()).note).toBe('from last time');
    expect(p.memoryOnly).toBe(false);
    expect(await p.setNote('changed')).toBe('saved');
    expect((await make().load()).note).toBe('changed');
  });
});

describe('the adapter seam for the Even app storage', () => {
  it('the browser harness has no bridge storage (so the website and the tests never use it)', () => {
    const harness = new BrowserHarnessBridgeAdapter();
    expect(bridgeStorageOf(harness)).toBeNull();
    expect('getLocalStorage' in harness).toBe(false);
    expect('setLocalStorage' in harness).toBe(false);
    // Outside the Even app the automatic adapter is the harness.
    expect(bridgeStorageOf(createAutoShellAdapter())).toBeNull();
  });

  it('the SDK adapter offers it, and before the bridge is connected it rejects instead of throwing', async () => {
    const sdk = new EvenHubSdkBridgeAdapter();
    const kv = bridgeStorageOf(sdk)!;
    expect(kv).not.toBeNull();
    const g = kv.get('tc.v1.head');
    const s = kv.set('tc.v1.head', 'x');
    await expect(g).rejects.toThrow(/not connected/);
    await expect(s).rejects.toThrow(/not connected/);
    // So an unconnected bridge simply fails the probe: the package build falls back.
    const choice = await chooseStorage({ packaged: true, bridge: kv, browserStore: () => null, timeoutMs: 25 });
    expect(choice).toEqual({ store: null, bridge: null, bridgeFailed: true });
  });

  it('once connected it calls the real bridge methods with the key and the value', async () => {
    const sdk = new EvenHubSdkBridgeAdapter();
    const data = new Map<string, string>();
    const calls: string[] = [];
    // Stand-in for the SDK's EvenAppBridge (the adapter only keeps a reference to it after connect()).
    (sdk as unknown as { bridge: unknown }).bridge = {
      getLocalStorage: async (key: string): Promise<string> => {
        calls.push(`get ${key}`);
        return data.get(key) ?? '';
      },
      setLocalStorage: async (key: string, value: string): Promise<boolean> => {
        calls.push(`set ${key}`);
        data.set(key, value);
        return true;
      },
    };
    const kv = bridgeStorageOf(sdk)!;
    expect(await kv.set('tc.v1.pending', '{"a":1}')).toBe(true);
    expect(await kv.get('tc.v1.pending')).toBe('{"a":1}');
    expect(await kv.get('missing')).toBe('');
    expect(calls).toEqual(['set tc.v1.pending', 'get tc.v1.pending', 'get missing']);
    const store = new BridgeStore(kv);
    expect(await store.probe()).toBe(true);
    expect(await store.write('{"v":2}')).toBe(true);
    expect(await store.read()).toBe('{"v":2}');
  });
});

describe('main.ts wiring (source)', () => {
  const main = read('src/main.ts');
  const code = stripComments(main);
  const at = (needle: string): number => {
    const i = code.indexOf(needle);
    expect(i, `main.ts should contain: ${needle}`).toBeGreaterThanOrEqual(0);
    return i;
  };

  it('package build: the glasses shell starts before any storage is touched; hosted build: last, as before', () => {
    const shell = at('? startCheckoutShell(controller, session).then(');
    expect(code.slice(code.lastIndexOf('const shellStart', shell), shell)).toMatch(/const shellStart: Promise<void> \| null = PACKAGED\s*$/);
    const store = at('const browserStore = (): DocumentStore | null => {');
    const persistence = at('const persistence = new AppPersistence(');
    const load = at('const loading = persistence.load();');
    expect(shell).toBeLessThan(store);
    expect(store).toBeLessThan(persistence);
    expect(persistence).toBeLessThan(load);
    // No statement of boot() awaits anything before the shell start (boot's own statements are indented two spaces; an
    // await inside a callback defined there runs later): nothing can delay the first lens frame.
    const boot = at('async function boot(root: HTMLElement): Promise<void> {');
    expect(boot).toBeLessThan(shell);
    const bootStatements = (from: number, to: number): string[] =>
      code
        .slice(from, to)
        .split('\n')
        .filter((l) => /^ {2}\S/.test(l) && /\bawait\b/.test(l) && !l.includes('=>'));
    expect(bootStatements(boot, shell)).toEqual([]);
    // The same filter does see the first real await of boot(), which is the read of the saved document.
    expect(bootStatements(boot, code.length)[0]).toBe('  const loaded = await loading;');
    // Hosted: the one start at the very end of boot is kept, and skipped only when the package build already started it.
    const hosted = at('if (shellStart === null) void startCheckoutShell(controller, session);');
    expect(hosted).toBeGreaterThan(load);
    expect(code.match(/startCheckoutShell\(controller, session\)/g)).toHaveLength(2);
    expect(code.slice(hosted).trim()).toBe('if (shellStart === null) void startCheckoutShell(controller, session);\n}'.trim());
  });

  it('package build: a transcript waits for the saved document; hosted: the router directly, as before', () => {
    expect(code).toContain(
      'if (PACKAGED) speech.setTranscriptSink({ submitTranscript: (transcript, source, info) => storageRead.then(() => lensRouter.submitTranscript(transcript, source, info)) });',
    );
    expect(code).toContain('else speech.setTranscriptSink(lensRouter);');
    expect(code).toContain('storageRead = loading.catch(() => undefined);');
  });

  it('the wait for the shell is capped and a shell failure cannot reject the start', () => {
    expect(code).toMatch(/startCheckoutShell\(controller, session\)\.then\(\s*\(\) => undefined,\s*\(\) => undefined,\s*\)/);
    expect(code).toContain('Promise.race([shellStart, new Promise<void>((resolve) => window.setTimeout(resolve, PACKAGED_SHELL_WAIT_MS))])');
    expect(code).toMatch(/const PACKAGED_SHELL_WAIT_MS = \d+;/);
  });

  it('the store: hosted is the encrypted browser store built directly; the package build decides after the shell, through the adapter', () => {
    expect(code).toContain('const documentStore: DocumentStore | null = PACKAGED ? new DeferredDocumentStore(packagedStore) : browserStore();');
    expect(code).toContain('return new SecureStore({ storage: browserStorage(), keys: indexedDbKeyStore(), crypto: browserCrypto() });');
    expect(code).toMatch(/shellSettled\s*\.then\(\(\) => chooseStorage\(\{ packaged: true, bridge: bridgeStorageOf\(controller\.getAdapter\(\)\), browserStore \}\)\)/);
    expect(code.match(/chooseStorage\(/g)).toHaveLength(1);
    expect(code.match(/bridgeStorageOf\(/g)).toHaveLength(1);
    expect(code).toMatch(/new AppPersistence\(\s*documentStore,/);
    // The bridge store classes are not named in main.ts: it only goes through the choice.
    expect(code).not.toMatch(/new BridgeStore|new BridgeDocumentStore/);
  });

  it('the mode, the "may not be kept" flag and the pending-handoff accessors are exposed for the Settings and handoff work', () => {
    expect(code).toContain('mode: () => storageModeOf(chosenStorage, persistence.memoryOnly),');
    expect(code).toContain('notKept: PACKAGED && chosenStorage.bridge === null,');
    expect(code).toContain('pending: pendingStoreOf(chosenStorage),');
    expect(code).toContain('if (memory.storage.notKept) mount.setStorageNotice(STORAGE_NOT_KEPT_LINE);');
    const view = read('src/phone/view.ts');
    expect(view).toContain("testId: 'storage-notice'");
    expect(view).toContain('storageNotice.hidden = true;');
    expect(view).toContain('aboutSection.append(storageNotice);');
  });

  it('the ether.fi connector gets the tab storage through the guarded helper (a WebView without it must not stop the start)', () => {
    expect(code).toContain('storage: safeSessionStorage() ?? NO_STORAGE,');
    expect(code).not.toContain('storage: window.sessionStorage');
    expect(code).toMatch(/function safeSessionStorage\(\): Storage \| null \{\s*try \{\s*return window\.sessionStorage \?\? null;\s*\} catch \{\s*return null;/);
  });

  it('no new way out of the page was added', () => {
    expect(code.match(/window\.location\.assign\(/g)).toHaveLength(2); // the two that were there: Stripe and ether.fi (hosted redirects)
    expect(code).not.toMatch(/window\.open\(|location\.href\s*=/);
  });
});
