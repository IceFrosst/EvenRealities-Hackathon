import {
  AudioInputSource,
  OsEventTypeList,
  StartUpPageCreateResult,
  type EvenHubEvent,
  type LaunchSource,
} from '@evenrealities/even_hub_sdk';
import type { DataMode, SupportedLocale } from '../contracts/index.ts';
import { LOCALE_METADATA, getM1SpikeFixture } from '../i18n/index.ts';
import { createAutoShellAdapter, type EvenHubShellAdapter } from './bridgeAdapter.ts';
import { ColdStartTracker, type ColdStartMetrics } from './coldStartMetrics.ts';
import {
  buildG2CardViewModel,
  buildG2RebuildPageContainer,
  buildG2StartupPageContainer,
  type G2CardViewModel,
} from './layout576x288.ts';
import { MicCaptureController, type MicCaptureResult } from './micCapture.ts';

export type ShellState =
  | 'BOOTING'
  | 'PTT_READY'
  | 'LISTENING'
  | 'CAPTURED'
  | 'SPIKE_PREVIEW'
  | 'ERROR';

export interface ShellSnapshot {
  readonly state: ShellState;
  readonly locale: SupportedLocale;
  readonly dataMode: DataMode;
  readonly launchSource: LaunchSource | null;
  readonly card: G2CardViewModel | null;
  readonly coldStartMetrics: ColdStartMetrics | null;
  readonly lastCapture: MicCaptureResult | null;
  readonly errorMessage: string | null;
}

export interface ShellControllerOptions {
  readonly adapter?: EvenHubShellAdapter;
  readonly locale?: SupportedLocale;
  readonly dataMode?: DataMode;
  readonly audioSource?: AudioInputSource;
  readonly now?: () => number;
}

export class PocketCapShellController {
  private readonly adapter: EvenHubShellAdapter;
  private locale: SupportedLocale;
  private readonly dataMode: DataMode;
  private readonly audioSource: AudioInputSource;
  private readonly coldStartTracker: ColdStartTracker;
  private readonly micCapture = new MicCaptureController();
  private readonly listeners = new Set<(snapshot: ShellSnapshot) => void>();

  private state: ShellState = 'BOOTING';
  private launchSource: LaunchSource | null = null;
  private currentCard: G2CardViewModel | null = null;
  private coldStartMetrics: ColdStartMetrics | null = null;
  private lastCapture: MicCaptureResult | null = null;
  private errorMessage: string | null = null;
  private unsubHub: (() => void) | null = null;
  private unsubLaunch: (() => void) | null = null;
  private captureSeq = 0;

  constructor(options: ShellControllerOptions = {}) {
    this.adapter = options.adapter ?? createAutoShellAdapter();
    this.locale = options.locale ?? 'en';
    this.dataMode = options.dataMode ?? 'SYNTHETIC_SESSION';
    this.audioSource = options.audioSource ?? AudioInputSource.Glasses;
    this.coldStartTracker = new ColdStartTracker(options.now);
  }

  getAdapter(): EvenHubShellAdapter {
    return this.adapter;
  }

  getSnapshot(): ShellSnapshot {
    return {
      state: this.state,
      locale: this.locale,
      dataMode: this.dataMode,
      launchSource: this.launchSource,
      card: this.currentCard,
      coldStartMetrics: this.coldStartMetrics,
      lastCapture: this.lastCapture,
      errorMessage: this.errorMessage,
    };
  }

  subscribe(listener: (snapshot: ShellSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  /**
   * Zero-network cold launch sequence:
   * 1. Connect bridge (or labeled browser harness)
   * 2. Register launchSource + EvenHub event listeners immediately
   * 3. Render press-to-talk ready screen with visible SYNTHETIC · SESSION ONLY banner
   * 4. Record menuToPttMs
   */
  async boot(): Promise<ShellSnapshot> {
    this.state = 'BOOTING';
    this.errorMessage = null;
    this.emit();

    try {
      await this.adapter.connect();
    } catch (err) {
      this.state = 'ERROR';
      this.errorMessage = err instanceof Error ? err.message : String(err);
      this.emit();
      return this.getSnapshot();
    }
    this.coldStartTracker.markBridgeReady(this.adapter.mode);

    this.unsubLaunch?.();
    this.unsubLaunch = this.adapter.onLaunchSource((source) => {
      this.launchSource = source;
      this.emit();
    });

    this.unsubHub?.();
    this.unsubHub = this.adapter.onEvenHubEvent((event) => {
      void this.handleEvenHubEvent(event);
    });

    const meta = LOCALE_METADATA[this.locale];
    const readyCard = buildG2CardViewModel({
      locale: this.locale,
      dataMode: this.dataMode,
      categoryLabel: 'PocketCap Ready',
      reasonLine: meta.pttPrompt,
      actionHint: 'Hold to speak',
    });

    const startupContainer = buildG2StartupPageContainer(readyCard);
    const createResult = await this.adapter.createStartUpPageContainer(startupContainer);
    if (createResult !== StartUpPageCreateResult.success) {
      this.state = 'ERROR';
      this.errorMessage = `createStartUpPageContainer failed: ${String(createResult)}`;
      this.emit();
      return this.getSnapshot();
    }

    this.micCapture.markStartupPageReady();
    this.coldStartTracker.markStartupPageCreated();
    this.currentCard = readyCard;
    this.state = 'PTT_READY';
    this.coldStartMetrics = this.coldStartTracker.markPttReady();
    this.emit();
    return this.getSnapshot();
  }

  async startPttListening(): Promise<boolean> {
    if (!this.micCapture.isStartupPageReady || this.micCapture.isListening) {
      return false;
    }
    const seq = ++this.captureSeq;
    this.micCapture.beginCapture(this.audioSource);
    const opened = await this.adapter.audioControl(true, this.audioSource);
    if (seq !== this.captureSeq || !this.micCapture.isListening) {
      if (opened) {
        await this.adapter.audioControl(false);
      }
      return false;
    }
    if (!opened) {
      this.micCapture.endCapture();
      this.state = 'ERROR';
      this.errorMessage = 'audioControl(true) returned false';
      this.emit();
      return false;
    }

    const meta = LOCALE_METADATA[this.locale];
    const listeningCard = buildG2CardViewModel({
      locale: this.locale,
      dataMode: this.dataMode,
      categoryLabel: 'Listening',
      reasonLine: meta.listeningPrompt,
      actionHint: 'Release to check',
    });
    await this.adapter.rebuildPageContainer(buildG2RebuildPageContainer(listeningCard));
    if (seq !== this.captureSeq || !this.micCapture.isListening) {
      return false;
    }
    this.currentCard = listeningCard;
    this.state = 'LISTENING';
    this.emit();
    return true;
  }

  async stopPttListening(): Promise<MicCaptureResult | null> {
    if (!this.micCapture.isListening) {
      return null;
    }
    const seq = ++this.captureSeq;
    await this.adapter.audioControl(false);
    const result = this.micCapture.endCapture();
    this.lastCapture = result;

    const capturedCard = buildG2CardViewModel({
      locale: this.locale,
      dataMode: this.dataMode,
      categoryLabel: 'Captured Audio',
      reasonLine: `${result.durationMs}ms PCM (${result.totalBytes} B)`,
      actionHint: 'M1 shell only (STT in M3)',
    });
    await this.adapter.rebuildPageContainer(buildG2RebuildPageContainer(capturedCard));
    if (seq !== this.captureSeq) {
      return result;
    }
    this.currentCard = capturedCard;
    this.state = 'CAPTURED';
    this.emit();
    return result;
  }

  async renderSevenScriptSpike(locale: SupportedLocale): Promise<G2CardViewModel> {
    this.locale = locale;
    const fixture = getM1SpikeFixture(locale);
    const card = buildG2CardViewModel({
      locale: fixture.locale,
      dataMode: fixture.dataMode,
      verdict: fixture.verdict,
      amountCents: fixture.amountCents,
      categoryLabel: fixture.categoryLabel,
      reasonLine: fixture.reasonLine,
      actionHint: fixture.verdict === 'NO' ? 'Tap: Save for later' : 'Hold to speak',
    });

    if (this.micCapture.isStartupPageReady) {
      await this.adapter.rebuildPageContainer(buildG2RebuildPageContainer(card));
    }
    this.currentCard = card;
    this.state = 'SPIKE_PREVIEW';
    this.emit();
    return card;
  }

  private async handleEvenHubEvent(event: EvenHubEvent): Promise<void> {
    if (event.audioEvent && this.micCapture.isListening) {
      this.micCapture.pushAudioEvent(event.audioEvent);
      return;
    }

    const sysType = event.sysEvent?.eventType;
    const textType = event.textEvent?.eventType;
    const eventType = sysType ?? textType;

    if (eventType === OsEventTypeList.LONG_PRESS_EVENT) {
      await this.startPttListening();
    } else if (eventType === OsEventTypeList.LONG_PRESS_RELEASE_EVENT) {
      await this.stopPttListening();
    }
  }

  async dispose(): Promise<void> {
    this.captureSeq += 1;
    this.unsubHub?.();
    this.unsubLaunch?.();
    this.unsubHub = null;
    this.unsubLaunch = null;
    if (this.micCapture.isListening) {
      await this.adapter.audioControl(false);
      this.micCapture.endCapture();
    }
    this.listeners.clear();
  }
}
