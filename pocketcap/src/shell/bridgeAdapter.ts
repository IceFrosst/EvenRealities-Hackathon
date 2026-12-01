import {
  AudioEvent,
  AudioInputSource,
  AudioSpeakerRole,
  StartUpPageCreateResult,
  waitForEvenAppBridge,
  type CreateStartUpPageContainer,
  type EvenAppBridge,
  type EvenHubEvent,
  type LaunchSource,
  type RebuildPageContainer,
  type TextContainerUpgrade,
} from '@evenrealities/even_hub_sdk';
import type { EnvironmentMode } from './coldStartMetrics.ts';
import { PCM_FRAME_BYTES } from './constants.ts';

export interface EvenHubShellAdapter {
  readonly mode: EnvironmentMode;
  connect(timeoutMs?: number): Promise<void>;
  createStartUpPageContainer(
    container: CreateStartUpPageContainer,
  ): Promise<StartUpPageCreateResult>;
  rebuildPageContainer(container: RebuildPageContainer): Promise<boolean>;
  textContainerUpgrade(upgrade: TextContainerUpgrade): Promise<boolean>;
  audioControl(isOpen: boolean, source?: AudioInputSource): Promise<boolean>;
  shutDownPageContainer(exitMode?: number): Promise<boolean>;
  onEvenHubEvent(handler: (event: EvenHubEvent) => void): () => void;
  onLaunchSource(handler: (source: LaunchSource) => void): () => void;
  /**
   * The Even app's own key-value storage (SDK bridge). Optional: only the real bridge has it; the browser harness does
   * not, so the hosted website never uses it. The value read for a missing key is the empty string.
   */
  getLocalStorage?(key: string): Promise<string>;
  setLocalStorage?(key: string, value: string): Promise<boolean>;
}

/** The storage half of the bridge, as the app's bridge store consumes it (`get` answers '' for a missing key). */
export interface BridgeKeyValue {
  get(key: string): Promise<string>;
  set(key: string, value: string): Promise<boolean>;
}

/** The adapter's bridge storage, or null when this adapter has none (browser harness, tests). */
export function bridgeStorageOf(adapter: EvenHubShellAdapter): BridgeKeyValue | null {
  if (typeof adapter.getLocalStorage !== 'function' || typeof adapter.setLocalStorage !== 'function') return null;
  return {
    get: (key) => adapter.getLocalStorage!(key),
    set: (key, value) => adapter.setLocalStorage!(key, value),
  };
}

export function detectEvenHubHost(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  const win = window as unknown as Record<string, unknown>;
  return (
    typeof (win.flutter_inappwebview as { callHandler?: unknown } | undefined)?.callHandler ===
    'function'
  );
}

/**
 * Production / Simulator WebView adapter backed directly by @evenrealities/even_hub_sdk.
 */
export class EvenHubSdkBridgeAdapter implements EvenHubShellAdapter {
  readonly mode: EnvironmentMode = 'evenhub_bridge';
  private bridge: EvenAppBridge | null = null;

  async connect(timeoutMs = 2500): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      this.bridge = await Promise.race([
        waitForEvenAppBridge(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`EvenAppBridge readiness timed out after ${timeoutMs}ms`));
          }, timeoutMs);
        }),
      ]);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

  private requireBridge(): EvenAppBridge {
    if (!this.bridge) {
      throw new Error('EvenAppBridge is not connected');
    }
    return this.bridge;
  }

  createStartUpPageContainer(
    container: CreateStartUpPageContainer,
  ): Promise<StartUpPageCreateResult> {
    return this.requireBridge().createStartUpPageContainer(container);
  }

  rebuildPageContainer(container: RebuildPageContainer): Promise<boolean> {
    return this.requireBridge().rebuildPageContainer(container);
  }

  textContainerUpgrade(upgrade: TextContainerUpgrade): Promise<boolean> {
    return this.requireBridge().textContainerUpgrade(upgrade);
  }

  audioControl(isOpen: boolean, source?: AudioInputSource): Promise<boolean> {
    return this.requireBridge().audioControl(isOpen, source);
  }

  shutDownPageContainer(exitMode?: number): Promise<boolean> {
    return this.requireBridge().shutDownPageContainer(exitMode);
  }

  onEvenHubEvent(handler: (event: EvenHubEvent) => void): () => void {
    return this.requireBridge().onEvenHubEvent(handler);
  }

  onLaunchSource(handler: (source: LaunchSource) => void): () => void {
    return this.requireBridge().onLaunchSource(handler);
  }

  /** Rejects (never throws synchronously) while the bridge is not connected. */
  async getLocalStorage(key: string): Promise<string> {
    return this.requireBridge().getLocalStorage(key);
  }

  async setLocalStorage(key: string, value: string): Promise<boolean> {
    return this.requireBridge().setLocalStorage(key, value);
  }
}

export interface HarnessCallLogEntry {
  readonly method: string;
  readonly detail?: string;
}

/**
 * Deterministic Browser / Unit-Test Harness Fallback Adapter.
 * Clearly labeled "browser_harness" — never masquerades as G2 hardware or official simulator.
 */
export class BrowserHarnessBridgeAdapter implements EvenHubShellAdapter {
  readonly mode: EnvironmentMode = 'browser_harness';
  private connected = false;
  private startupCreated = false;
  private micOpen = false;
  private readonly eventHandlers = new Set<(event: EvenHubEvent) => void>();
  private readonly launchHandlers = new Set<(source: LaunchSource) => void>();

  readonly callLog: HarnessCallLogEntry[] = [];
  lastStartupPage: CreateStartUpPageContainer | null = null;
  lastRebuiltPage: RebuildPageContainer | null = null;
  lastTextUpgrade: TextContainerUpgrade | null = null;

  async connect(): Promise<void> {
    this.connected = true;
    this.callLog.push({ method: 'connect' });
  }

  async createStartUpPageContainer(
    container: CreateStartUpPageContainer,
  ): Promise<StartUpPageCreateResult> {
    if (!this.connected) {
      return StartUpPageCreateResult.invalid;
    }
    this.startupCreated = true;
    this.lastStartupPage = container;
    this.callLog.push({
      method: 'createStartUpPageContainer',
      detail: `containers=${container.containerTotalNum ?? 0}`,
    });
    return StartUpPageCreateResult.success;
  }

  async rebuildPageContainer(container: RebuildPageContainer): Promise<boolean> {
    if (!this.connected || !this.startupCreated) {
      return false;
    }
    this.lastRebuiltPage = container;
    this.callLog.push({
      method: 'rebuildPageContainer',
      detail: `containers=${container.containerTotalNum ?? 0}`,
    });
    return true;
  }

  async textContainerUpgrade(upgrade: TextContainerUpgrade): Promise<boolean> {
    if (!this.connected || !this.startupCreated) {
      return false;
    }
    this.lastTextUpgrade = upgrade;
    this.callLog.push({
      method: 'textContainerUpgrade',
      detail: `containerID=${upgrade.containerID ?? 0}`,
    });
    return true;
  }

  async audioControl(isOpen: boolean, source: AudioInputSource = AudioInputSource.Glasses): Promise<boolean> {
    this.callLog.push({
      method: 'audioControl',
      detail: `isOpen=${String(isOpen)},source=${source}`,
    });
    if (!this.connected || !this.startupCreated) {
      return false;
    }
    this.micOpen = isOpen;
    return true;
  }

  async shutDownPageContainer(exitMode = 0): Promise<boolean> {
    this.callLog.push({ method: 'shutDownPageContainer', detail: `exitMode=${exitMode}` });
    this.micOpen = false;
    return true;
  }

  onEvenHubEvent(handler: (event: EvenHubEvent) => void): () => void {
    this.eventHandlers.add(handler);
    return () => {
      this.eventHandlers.delete(handler);
    };
  }

  onLaunchSource(handler: (source: LaunchSource) => void): () => void {
    this.launchHandlers.add(handler);
    return () => {
      this.launchHandlers.delete(handler);
    };
  }

  get isMicOpen(): boolean {
    return this.micOpen;
  }

  emitTestEvent(event: EvenHubEvent): void {
    for (const handler of this.eventHandlers) {
      handler(event);
    }
  }

  emitTestLaunchSource(source: LaunchSource): void {
    for (const handler of this.launchHandlers) {
      handler(source);
    }
  }

  emitSyntheticPcmFrame(
    byteLength: number = PCM_FRAME_BYTES,
    source: AudioInputSource = AudioInputSource.Glasses,
  ): void {
    const pcm = new Uint8Array(byteLength);
    for (let i = 0; i < byteLength; i += 2) {
      pcm[i] = 0x10;
      pcm[i + 1] = 0x01;
    }
    this.emitTestEvent({
      audioEvent: new AudioEvent({
        audioPcm: pcm,
        source,
        direction: null,
        speakerRole: AudioSpeakerRole.Unknown,
      }),
    });
  }
}

export function createAutoShellAdapter(preferSdkIfHostDetected = true): EvenHubShellAdapter {
  if (preferSdkIfHostDetected && detectEvenHubHost()) {
    return new EvenHubSdkBridgeAdapter();
  }
  return new BrowserHarnessBridgeAdapter();
}
