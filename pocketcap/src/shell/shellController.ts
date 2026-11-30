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
  buildG2BannerTextUpgrade,
  buildG2BodyTextUpgrade,
  buildG2CardViewModel,
  buildG2StartupPageContainer,
  type G2CardViewModel,
} from './layout576x288.ts';
import { READY_SAY_HINT } from './constants.ts';
import { resolveGlassesEventType } from './glassesEvents.ts';
import { MicCaptureController, type MicCaptureResult } from './micCapture.ts';

export type ShellState =
  | 'BOOTING'
  | 'PTT_READY'
  | 'LISTENING'
  | 'CAPTURED'
  | 'SPIKE_PREVIEW'
  | 'CHECKOUT'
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

/** A glasses tap (CLICK) or double tap (DOUBLE_CLICK) offered to the lens router. Returns true when a flow took it. */
export type LensInputHandler = (kind: 'tap' | 'double') => boolean;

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
  /** Latest card-writing request; an async write commits only while it is still the newest. */
  private cardEpoch = 0;
  private presentChain: Promise<unknown> = Promise.resolve();
  /** The lens router, when one is attached: it decides who owns a tap or double tap before the shell acts on it. */
  private inputHandler: LensInputHandler | null = null;
  /** The card whose text is currently on the glasses (the layout never changes after startup). */
  private renderedCard: G2CardViewModel | null = null;

  constructor(options: ShellControllerOptions = {}) {
    this.adapter = options.adapter ?? createAutoShellAdapter();
    this.locale = options.locale ?? 'en';
    this.dataMode = options.dataMode ?? 'SYNTHETIC_SESSION';
    this.audioSource = options.audioSource ?? AudioInputSource.Glasses;
    this.coldStartTracker = new ColdStartTracker(options.now);
  }

  /** Read-only: the epoch of the newest card-writing request (it moves before that card renders). */
  getCardEpoch(): number {
    return this.cardEpoch;
  }

  /**
   * Installs (or with null removes) the lens router's input handler. A double tap it takes never opens the exit
   * dialog; a tap it takes is the flow's. Without a handler the shell behaves exactly as before.
   */
  setInputHandler(handler: LensInputHandler | null): void {
    this.inputHandler = handler;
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
    this.cardEpoch += 1;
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

    const readyCard = this.buildReadyCard();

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
    this.renderedCard = readyCard;
    this.state = 'PTT_READY';
    this.coldStartMetrics = this.coldStartTracker.markPttReady();
    this.emit();
    return this.getSnapshot();
  }

  private buildReadyCard(): G2CardViewModel {
    return buildG2CardViewModel({
      locale: this.locale,
      dataMode: this.dataMode,
      categoryLabel: 'Two Cents Ready',
      reasonLine: LOCALE_METADATA[this.locale].pttPrompt,
      // Personalise by voice is English only: it is the one place the lens says what else can be said.
      ...(this.locale === 'en' ? { actionHint: READY_SAY_HINT } : {}),
    });
  }

  /** Back to the press-to-talk ready card (a flow that ended hands the lens back). False when it could not be shown. */
  presentReadyCard(): Promise<boolean> {
    return this.presentCard(this.buildReadyCard(), 'PTT_READY');
  }

  async startPttListening(): Promise<boolean> {
    if (!this.micCapture.isStartupPageReady || this.micCapture.isListening) {
      return false;
    }
    const seq = ++this.captureSeq;
    const epoch = ++this.cardEpoch;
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
    await this.writeCard(listeningCard);
    if (seq !== this.captureSeq || !this.micCapture.isListening || epoch !== this.cardEpoch) {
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
    const epoch = ++this.cardEpoch;
    await this.adapter.audioControl(false);
    const result = this.micCapture.endCapture();
    this.lastCapture = result;

    const capturedCard = buildG2CardViewModel({
      locale: this.locale,
      dataMode: this.dataMode,
      categoryLabel: 'Captured Audio',
      reasonLine: `${result.durationMs}ms PCM (${result.totalBytes} B)`,
      actionHint: 'Audio captured · no STT',
    });
    await this.writeCard(capturedCard);
    if (seq !== this.captureSeq || epoch !== this.cardEpoch || this.state === 'ERROR') {
      this.emit();
      return result;
    }
    this.currentCard = capturedCard;
    this.state = 'CAPTURED';
    this.emit();
    return result;
  }

  /**
   * The page layout (banner + body text containers) is fixed after startup, so every card is an
   * in-place text update (no flicker). Banner is only re-sent when its text changed. Callers must
   * serialize via `writeCard` / the present chain; a structural change would use
   * `buildG2RebuildPageContainer` + `rebuildPageContainer` instead.
   */
  private async renderCardNow(card: G2CardViewModel): Promise<boolean> {
    if (this.renderedCard && this.renderedCard.bannerLine !== card.bannerLine) {
      if (!(await this.adapter.textContainerUpgrade(buildG2BannerTextUpgrade(card)))) {
        return false;
      }
    }
    const ok = await this.adapter.textContainerUpgrade(buildG2BodyTextUpgrade(card));
    if (ok) {
      this.renderedCard = card;
    }
    return ok;
  }

  /** Serializes a card write behind any in-flight bridge render (one bridge call at a time). */
  private writeCard(card: G2CardViewModel): Promise<boolean> {
    const run = (): Promise<boolean> => this.renderCardNow(card);
    const result = this.presentChain.then(run, run);
    this.presentChain = result.catch(() => false);
    return result;
  }

  /**
   * Renders an arbitrary card through the same SDK bridge (in-place textContainerUpgrade) and
   * publishes it to subscribers. Serialized so the last requested card always wins.
   * Never opens the mic and never touches PCM state; no-op (false) before the startup
   * page exists, while listening, or after a shell error.
   */
  presentCard(card: G2CardViewModel, state: ShellState = 'CHECKOUT'): Promise<boolean> {
    const blockedNow = (): boolean =>
      !this.micCapture.isStartupPageReady ||
      this.micCapture.isListening ||
      this.state === 'ERROR' ||
      this.state === 'BOOTING';
    if (blockedNow()) {
      return Promise.resolve(false); // a blocked call must not invalidate in-flight PTT transitions
    }
    const epoch = ++this.cardEpoch;
    const blocked = (): boolean =>
      !this.micCapture.isStartupPageReady ||
      this.micCapture.isListening ||
      this.state === 'ERROR' ||
      this.state === 'BOOTING' ||
      epoch !== this.cardEpoch;
    const run = async (): Promise<boolean> => {
      if (blocked()) {
        return false;
      }
      const ok = await this.renderCardNow(card);
      // A newer capture/card/error/dispose may have happened while the bridge call was pending.
      if (!ok || blocked()) {
        return false;
      }
      this.currentCard = card;
      this.state = state;
      this.emit();
      return true;
    };
    const result = this.presentChain.then(run, run);
    this.presentChain = result.catch(() => false);
    return result;
  }

  async renderSevenScriptSpike(locale: SupportedLocale): Promise<G2CardViewModel> {
    this.locale = locale;
    const epoch = ++this.cardEpoch;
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
      await this.writeCard(card);
    }
    if (epoch !== this.cardEpoch) {
      return card;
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

    const eventType = resolveGlassesEventType(event);

    if (eventType === OsEventTypeList.DOUBLE_CLICK_EVENT) {
      // A flow that owns the lens (a spending session, its END or LOGGED card) takes the double tap: no exit dialog.
      if (this.inputHandler?.('double') === true) return;
      // Store QA: double-tap on the root (ready) screen shows the host's exit confirmation.
      if (this.state === 'PTT_READY' && !this.micCapture.isListening) {
        await this.adapter.shutDownPageContainer(1);
      }
    } else if (eventType === OsEventTypeList.CLICK_EVENT) {
      // Checkout's own listener handles Save; the router only offers the tap to the flow that owns the lens.
      this.inputHandler?.('tap');
    } else if (eventType === OsEventTypeList.LONG_PRESS_EVENT) {
      await this.startPttListening();
    } else if (eventType === OsEventTypeList.LONG_PRESS_RELEASE_EVENT) {
      await this.stopPttListening();
    } else if (
      eventType === OsEventTypeList.SYSTEM_EXIT_EVENT ||
      eventType === OsEventTypeList.ABNORMAL_EXIT_EVENT ||
      eventType === OsEventTypeList.FOREGROUND_EXIT_EVENT ||
      eventType === OsEventTypeList.FOREGROUND_ENTER_EVENT
    ) {
      // Background & Lifecycle docs: close the mic when the app exits or leaves the foreground, and never assume a
      // stream is still live after returning (Android may have suspended the WebView). Capture here is press-to-talk:
      // the mic is NEVER reopened on its own; the next long press calls audioControl(true) again with the same source.
      await this.abortCaptureForLifecycle();
    }
  }

  /**
   * Stops a press-to-talk capture that is in progress because the app is leaving (or came back to) the foreground.
   * The half clip is discarded (never sent, never kept as `lastCapture`) and the shell is ready for the next press.
   */
  private async abortCaptureForLifecycle(): Promise<void> {
    if (!this.micCapture.isListening) return;
    this.captureSeq += 1; // a start still waiting for the host sees this and closes the mic itself
    this.cardEpoch += 1;
    try {
      await this.adapter.audioControl(false);
    } catch {
      /* the host is going away: nothing more to do */
    }
    this.micCapture.endCapture();
    if (this.state === 'LISTENING') {
      const readyCard = this.buildReadyCard();
      this.currentCard = readyCard;
      this.state = 'PTT_READY';
      this.emit();
      try {
        await this.writeCard(readyCard);
      } catch {
        /* best effort while backgrounded */
      }
    }
  }

  async dispose(): Promise<void> {
    this.captureSeq += 1;
    this.cardEpoch += 1;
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
