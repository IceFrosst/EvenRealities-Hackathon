import { AudioInputSource, OsEventTypeList } from '@evenrealities/even_hub_sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BrowserHarnessBridgeAdapter,
  MicCaptureController,
  PCM_FRAME_BYTES,
  PocketCapShellController,
  SYNTHETIC_SESSION_BANNER,
  createAutoShellAdapter,
  detectEvenHubHost,
} from '../src/shell/index.ts';

function createDeferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('M1 Zero-Network Cold-Launch Shell & Mic Capture', () => {
  const originalFetch = globalThis.fetch;
  const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalWindowDescriptor) {
      Object.defineProperty(globalThis, 'window', originalWindowDescriptor);
    } else {
      delete (globalThis as { window?: unknown }).window;
    }
    vi.restoreAllMocks();
  });

  it('detects EvenHub host only when flutter_inappwebview.callHandler is a function, ignoring _listenEvenAppMessage', () => {
    // Plain browser where SDK creates window._listenEvenAppMessage without Flutter WebView bridge
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        _listenEvenAppMessage: () => {},
      },
    });
    expect(detectEvenHubHost()).toBe(false);
    expect(createAutoShellAdapter().mode).toBe('browser_harness');

    // Flutter WebView host with flutter_inappwebview.callHandler function
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        _listenEvenAppMessage: () => {},
        flutter_inappwebview: {
          callHandler: () => Promise.resolve(true),
        },
      },
    });
    expect(detectEvenHubHost()).toBe(true);
    expect(createAutoShellAdapter().mode).toBe('evenhub_bridge');
  });

  it('boots to PTT_READY with zero network calls, visible synthetic banner, and menuToPttMs timing', async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('Zero network calls allowed at M1 cold launch');
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    let clock = 1000;
    const adapter = new BrowserHarnessBridgeAdapter();
    const controller = new PocketCapShellController({
      adapter,
      locale: 'en',
      dataMode: 'SYNTHETIC_SESSION',
      now: () => {
        clock += 4.5;
        return clock;
      },
    });

    const snap = await controller.boot();

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(snap.state).toBe('PTT_READY');
    expect(snap.card?.bannerLine).toBe(SYNTHETIC_SESSION_BANNER);
    expect(snap.coldStartMetrics).not.toBeNull();
    expect(snap.coldStartMetrics!.menuToPttMs).toBeGreaterThan(0);
    expect(snap.coldStartMetrics!.deviceLabel).toBe('browser_harness');

    // Verify startup container was created before any audioControl call
    expect(adapter.callLog.map((c) => c.method)).toEqual([
      'connect',
      'createStartUpPageContainer',
    ]);

    await controller.dispose();
  });

  it('catches adapter.connect() rejection cleanly into ERROR state and avoids double-subscribing on re-boot', async () => {
    const adapter = new BrowserHarnessBridgeAdapter();
    const connectSpy = vi
      .spyOn(adapter, 'connect')
      .mockRejectedValueOnce(new Error('bridge timeout'));

    const controller = new PocketCapShellController({ adapter });
    const errSnap = await controller.boot();
    expect(errSnap.state).toBe('ERROR');
    expect(errSnap.errorMessage).toBe('bridge timeout');

    connectSpy.mockRestore();
    const okSnap = await controller.boot();
    expect(okSnap.state).toBe('PTT_READY');

    // Calling boot() a second time must not double-subscribe listeners
    await controller.boot();
    const startSpy = vi.spyOn(controller, 'startPttListening');
    adapter.emitTestEvent({
      sysEvent: {
        eventType: OsEventTypeList.LONG_PRESS_EVENT,
      } as never,
    });
    await vi.waitFor(() => {
      expect(controller.getSnapshot().state).toBe('LISTENING');
    });
    expect(startSpy).toHaveBeenCalledTimes(1);

    await controller.dispose();
  });

  it('rejects mic capture before startup page creation', () => {
    const mic = new MicCaptureController();
    expect(() => mic.beginCapture(AudioInputSource.Glasses)).toThrow(
      /createStartUpPageContainer/i,
    );
  });

  it('handles LONG_PRESS_EVENT -> PCM audio frames -> LONG_PRESS_RELEASE_EVENT end to end', async () => {
    const adapter = new BrowserHarnessBridgeAdapter();
    const controller = new PocketCapShellController({ adapter });
    await controller.boot();

    adapter.emitTestEvent({
      sysEvent: {
        eventType: OsEventTypeList.LONG_PRESS_EVENT,
      } as never,
    });
    await vi.waitFor(() => {
      expect(controller.getSnapshot().state).toBe('LISTENING');
    });
    expect(adapter.isMicOpen).toBe(true);

    // Emit two 100ms PCM frames (3200 bytes each = 6400 bytes = 200ms)
    adapter.emitSyntheticPcmFrame(PCM_FRAME_BYTES, AudioInputSource.Glasses);
    adapter.emitSyntheticPcmFrame(PCM_FRAME_BYTES, AudioInputSource.Glasses);

    adapter.emitTestEvent({
      sysEvent: {
        eventType: OsEventTypeList.LONG_PRESS_RELEASE_EVENT,
      } as never,
    });
    await vi.waitFor(() => {
      expect(controller.getSnapshot().state).toBe('CAPTURED');
    });

    expect(adapter.isMicOpen).toBe(false);
    const captured = controller.getSnapshot().lastCapture;
    expect(captured).not.toBeNull();
    expect(captured!.totalBytes).toBe(6400);
    expect(captured!.durationMs).toBe(200);
    expect(captured!.frameCount).toBe(2);

    await controller.dispose();
  });

  it('keeps state at CAPTURED and mic closed if PTT is released while audioControl(true) is mid-await', async () => {
    const adapter = new BrowserHarnessBridgeAdapter();
    const controller = new PocketCapShellController({ adapter });
    await controller.boot();

    const openDeferred = createDeferred<boolean>();
    const origAudioControl = adapter.audioControl.bind(adapter);
    const audioSpy = vi.spyOn(adapter, 'audioControl').mockImplementation(async (isOpen, source) => {
      if (isOpen) {
        await openDeferred.promise;
      }
      return origAudioControl(isOpen, source);
    });

    const startPromise = controller.startPttListening();
    const stopPromise = controller.stopPttListening();
    await stopPromise;
    expect(controller.getSnapshot().state).toBe('CAPTURED');

    // Now audioControl(true) resolves AFTER stopPttListening already ran
    openDeferred.resolve(true);
    const started = await startPromise;

    expect(started).toBe(false);
    expect(controller.getSnapshot().state).toBe('CAPTURED');
    expect(adapter.isMicOpen).toBe(false);
    expect(audioSpy).toHaveBeenCalledWith(false);

    await controller.dispose();
  });

  it('keeps state at CAPTURED and mic closed if PTT is released while the card text update is mid-await', async () => {
    const adapter = new BrowserHarnessBridgeAdapter();
    const controller = new PocketCapShellController({ adapter });
    await controller.boot();

    const rebuildDeferred = createDeferred<boolean>();
    const origRebuild = adapter.textContainerUpgrade.bind(adapter);
    let interceptedFirstRebuild = false;
    vi.spyOn(adapter, 'textContainerUpgrade').mockImplementation(async (container) => {
      if (!interceptedFirstRebuild) {
        interceptedFirstRebuild = true;
        await rebuildDeferred.promise;
      }
      return origRebuild(container);
    });
    const audioSpy = vi.spyOn(adapter, 'audioControl');

    const startPromise = controller.startPttListening();
    await vi.waitFor(() => {
      expect(interceptedFirstRebuild).toBe(true);
    });

    // Bridge calls are serialized: the stop card queues behind the held start card.
    const stopPromise = controller.stopPttListening();
    await new Promise((r) => setTimeout(r, 10));
    expect(adapter.isMicOpen).toBe(false);

    // Now startPttListening's card update resolves
    rebuildDeferred.resolve(true);
    const started = await startPromise;
    await stopPromise;
    expect(controller.getSnapshot().state).toBe('CAPTURED');

    expect(started).toBe(false);
    expect(controller.getSnapshot().state).toBe('CAPTURED');
    expect(adapter.isMicOpen).toBe(false);
    expect(audioSpy).toHaveBeenCalledWith(false);

    await controller.dispose();
  });
});
