/**
 * Client-safe speech path controller (press-to-talk clip -> consent -> BFF speech route ->
 * transcript -> deterministic checkout). Imports nothing server-only.
 *
 * Boundaries:
 *  - NOTHING here recognises audio. A clip is sent to the app's own BFF through an injected
 *    `SttClient`; the text that comes back is whatever that route returns (with the MOCK route it
 *    is scripted text). The checkout that follows is the same deterministic checkout as for typed text.
 *  - Nothing is sent unless the user opted in for this session (`setConsent(true)`) AND a client
 *    exists. Without either, this controller does nothing and the shell keeps its own
 *    'Captured Audio' card exactly as before.
 *  - One clip is sent once per capture: no retry, at most one in flight. A newer capture, a shell
 *    error, revoked consent, `dispose()` or ANY newer user/session action (a typed or fixture
 *    checkout, a recheck, a save, a phone-side change, a locale switch, a preview card) aborts the
 *    older request; its late result is ignored and never overwrites the newer state.
 *  - The PCM bytes are used only as the request body. They are never logged, stored beyond the
 *    request, or placed in any view.
 */
import type { SupportedLocale } from '../contracts/index.ts';
import type { SttClient } from '../bff/index.ts';
import { VOICE_TEXT } from '../app/byokKeys.ts';
import { BFF_MAX_STT_BYTES } from '../bff/index.ts';
import { buildG2CardViewModel, type G2CardViewModel } from './layout576x288.ts';
import { PCM_BYTES_PER_SAMPLE, PCM_SAMPLE_RATE_HZ } from './constants.ts';
import type { CheckoutView, PocketCapCheckoutSession } from './checkoutSession.ts';
import type { MicCaptureResult } from './micCapture.ts';
import type { TranscriptSink } from './lensRouter.ts';
import type { PocketCapShellController, ShellSnapshot } from './shellController.ts';

/** Same floor the BFF applies (~0.1 s): below it there is nothing to send. */
const MIN_CLIP_BYTES = (PCM_SAMPLE_RATE_HZ * PCM_BYTES_PER_SAMPLE) / 10;
export const DEFAULT_SPEECH_TIMEOUT_MS = 10000;

/** Fields of the session view that change when a newer result, recheck, save or notice lands. */
function sessionKey(v: CheckoutView): string {
  const r = v.result;
  const s = v.savedItem;
  return JSON.stringify([
    r ? [r.kind, r.decision, r.amountCents, r.categoryId, r.locale] : null,
    v.transcript,
    v.inputSource,
    v.saveStatus,
    v.recheckStatus,
    v.savedCount,
    v.notice,
    s ? [s.itemId, s.recheckCount, s.lastRecheckedAtIso, s.lastRecheckVerdict] : null,
    v.syntheticState.snapshotId,
    v.syntheticState.clockIso,
    v.syntheticState.stale,
  ]);
}

/** BLOCKED: live route only; the clip was NOT sent because voice is not set up (no key, provider without speech, consent off). */
export type SpeechStatus = 'IDLE' | 'SENDING' | 'DONE' | 'FAILED' | 'BLOCKED';

export interface SpeechCheckoutView {
  /** True when a speech client was provided (the route can be used once consent is given). */
  readonly available: boolean;
  /** Session-only opt-in; false until the user turns it on. */
  readonly consent: boolean;
  readonly status: SpeechStatus;
  /** The text the route returned for the latest clip (scripted text with the mock route). */
  readonly transcript: string | null;
  /** Plain-words reason; non-null only when status is FAILED. */
  readonly failure: string | null;
  /** Length of the latest clip in milliseconds (never the audio itself). */
  readonly clipMs: number | null;
  /** Live route only: display name of the provider that turned the latest clip into text. Absent otherwise. */
  readonly provider?: string;
}

/** Live route: what is true right now about the saved key. Evaluated at every capture (the key can change any time). */
export type SpeechAvailability =
  | { readonly ok: true; readonly provider: string; /** True on the Two Cents Plan (no key of your own). */ readonly plan?: true }
  | { readonly ok: false; readonly reason: 'no_key' | 'provider_unsupported' };

export interface SpeechLiveOptions {
  /** Display name of the provider ("OpenAI") when a key that supports speech is saved. */
  readonly availability: () => SpeechAvailability;
}

export interface SpeechCheckoutOptions {
  readonly client?: SttClient;
  /** Client-side deadline for the one request (default 10 s). */
  readonly timeoutMs?: number;
  /** Present for the REAL route (hosted Worker + the user's own key). Absent = the MOCK route, exactly as before. */
  readonly live?: SpeechLiveOptions;
  /** Where the heard text goes (the lens router). Default: the checkout session itself, exactly as before. */
  readonly transcripts?: TranscriptSink;
}

/** Plain-words messages of the live route (what the glasses card and the phone say; never a provider's own message). */
export const SPEECH_VOICE_TEXT = VOICE_TEXT;

export const SPEECH_FAILURE_TEXT = {
  empty: 'The clip was empty, so nothing was sent.',
  tooShort: 'The clip was too short, so nothing was sent.',
  tooLong: 'The clip was too long, so nothing was sent.',
  malformed: 'The clip was not valid audio data, so nothing was sent.',
  consent: 'The speech route did not accept the consent.',
  disabled: 'The speech route is switched off.',
  rejected: 'The speech route rejected the clip.',
  timeout: 'The speech route took too long.',
  noText: 'The speech route did not return usable text.',
  network: 'The speech route could not be reached.',
  keyRejected: 'The provider did not accept your API key.',
  keyQuota: 'Your key has no quota left or hit a rate limit.',
  planRequired: 'Voice needs an active Two Cents Plan or trial, or your own API key.',
  shellError: 'Stopped because the glasses session reported an error.',
  checkFailed: 'The check could not run.',
} as const;

function failureForStatus(status: number, code: string | undefined, live: boolean): string {
  if (live) {
    if (status === 401) return SPEECH_FAILURE_TEXT.keyRejected;
    if (status === 429) return SPEECH_FAILURE_TEXT.keyQuota;
    if (status === 400 && code === 'provider_unsupported') return SPEECH_VOICE_TEXT.unsupported;
    if (status === 402) return SPEECH_FAILURE_TEXT.planRequired;
  }
  if (status === 403) return SPEECH_FAILURE_TEXT.consent;
  if (status === 503) return SPEECH_FAILURE_TEXT.disabled;
  if (status === 400 || status === 413 || status === 415) return SPEECH_FAILURE_TEXT.rejected;
  if (status === 504) return SPEECH_FAILURE_TEXT.timeout;
  if (status === 502) return SPEECH_FAILURE_TEXT.noText;
  return SPEECH_FAILURE_TEXT.network;
}

function clipRuleFailure(bytes: number): string | null {
  if (bytes === 0) return SPEECH_FAILURE_TEXT.empty;
  if (bytes < MIN_CLIP_BYTES) return SPEECH_FAILURE_TEXT.tooShort;
  if (bytes > BFF_MAX_STT_BYTES) return SPEECH_FAILURE_TEXT.tooLong;
  if (bytes % PCM_BYTES_PER_SAMPLE !== 0) return SPEECH_FAILURE_TEXT.malformed;
  return null;
}

const NOTICE_NO_TRANSCRIPT = { headline: 'No transcript', reason: 'Nothing was checked', hint: 'Hold to speak again' } as const;
const NOTICE_NO_KEY = {
  message: SPEECH_VOICE_TEXT.noKey,
  card: { headline: 'Voice needs AI', reason: 'Start the trial or add your key', hint: 'Or type what you would buy' },
} as const;
const NOTICE_UNSUPPORTED = {
  message: SPEECH_VOICE_TEXT.unsupported,
  card: { headline: 'Voice needs OpenAI', reason: 'This provider has no voice', hint: 'Use an OpenAI key or switch' },
} as const;
const noticeConsentOff = (provider: string, plan = false) => ({
  message: plan ? SPEECH_VOICE_TEXT.consentOffPlan : SPEECH_VOICE_TEXT.consentOff(provider),
  card: { headline: 'Voice is off', reason: 'Turn it on in Settings', hint: 'Hold to speak again' },
});
const PROVIDER_DISPLAY: Readonly<Record<string, string>> = { openai: 'OpenAI', openrouter: 'OpenRouter' };
const displayProvider = (p: string | undefined): string | null => (p !== undefined ? (PROVIDER_DISPLAY[p] ?? null) : null);

export class PocketCapSpeechCheckout {
  private readonly client: SttClient | undefined;
  private readonly timeoutMs: number;
  private readonly live: SpeechLiveOptions | undefined;
  private transcripts: TranscriptSink;
  private readonly listeners = new Set<(view: SpeechCheckoutView) => void>();
  private readonly unsubShell: () => void;
  private readonly unsubSession: () => void;

  private consent = false;
  private status: SpeechStatus = 'IDLE';
  private transcript: string | null = null;
  private failure: string | null = null;
  private clipMs: number | null = null;
  private provider: string | null = null;

  private lastSeenCapture: MicCaptureResult | null;
  private seq = 0;
  private inflight: AbortController | null = null;
  private disposed = false;
  /** Cards this controller may still replace with its failure card (never a newer card). */
  private ownedCards = new Set<G2CardViewModel>();
  /** Shell locale and session view at the moment the in-flight clip was sent. */
  private sendLocale: SupportedLocale | null = null;
  private baseline: string | null = null;
  /** Shell card epoch right after our own 'Sending clip' card was requested; null when nothing is in flight. */
  private sendCardEpoch: number | null = null;

  constructor(
    private readonly controller: PocketCapShellController,
    private readonly session: PocketCapCheckoutSession,
    options: SpeechCheckoutOptions = {},
  ) {
    this.client = options.client;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_SPEECH_TIMEOUT_MS;
    this.live = options.live;
    this.transcripts = options.transcripts ?? session;
    // A capture that already exists when this controller is created is never sent.
    this.lastSeenCapture = controller.getSnapshot().lastCapture;
    this.unsubShell = controller.subscribe((snap) => this.onShell(snap));
    this.unsubSession = session.subscribe((view) => this.onSession(view));
  }

  /** Routes what is heard through the lens router (a spending session may take it instead of checkout). */
  setTranscriptSink(sink: TranscriptSink): void {
    this.transcripts = sink;
  }

  getView(): SpeechCheckoutView {
    return {
      available: this.client !== undefined,
      consent: this.consent,
      status: this.status,
      transcript: this.transcript,
      failure: this.failure,
      clipMs: this.clipMs,
      ...(this.provider !== null ? { provider: this.provider } : {}),
    };
  }

  subscribe(listener: (view: SpeechCheckoutView) => void): () => void {
    this.listeners.add(listener);
    listener(this.getView());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const v = this.getView();
    for (const l of this.listeners) l(v);
  }

  /** Session-only opt-in. Turning it off aborts a clip that is still being sent. */
  setConsent(value: boolean): void {
    const next = value === true;
    if (next === this.consent) return;
    this.consent = next;
    if (!next) {
      // Aborts a clip in flight, replaces our own 'Sending clip' card, and drops an older outcome.
      if (this.inflight) {
        const expected = this.sendCardEpoch; // read before abortInflight clears it
        this.abortInflight();
        this.presentOwnedReplacement('Speech off', 'Nothing was checked', 'Hold to speak again', expected);
      }
      this.setIdle();
      return;
    }
    // Turning it on clears a "voice is off" notice from an earlier press.
    if (this.status === 'BLOCKED') this.setIdle();
    else this.emit();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abortInflight();
    this.unsubShell();
    this.unsubSession();
    this.listeners.clear();
  }

  private abortInflight(): void {
    this.seq += 1;
    this.inflight?.abort();
    this.inflight = null;
    this.baseline = null;
    this.sendCardEpoch = null;
  }

  /** True when the lens shows nothing or only a card this controller put there. */
  private lensIsOurs(snap: ShellSnapshot): boolean {
    return snap.card === null || this.ownedCards.has(snap.card);
  }

  /**
   * Replaces our own sending/captured card (never a newer one) with a truthful card. Going through
   * presentCard also invalidates a 'Sending clip' render that is still pending.
   */
  private presentOwnedReplacement(headline: string, reason: string, hint: string, expectedEpoch: number | null): void {
    const snap = this.controller.getSnapshot();
    if (snap.state !== 'CAPTURED' || !this.lensIsOurs(snap)) return;
    // A newer card request (its render may still be pending) moved the epoch: leave it alone.
    if (expectedEpoch === null || this.controller.getCardEpoch() !== expectedEpoch) return;
    const card = this.card(snap, headline, reason, hint);
    this.ownedCards.add(card);
    void this.controller.presentCard(card, 'CAPTURED');
  }

  /** A newer user/session action wins: abort, ignore the late result, go back to IDLE. */
  private supersede(): void {
    const expected = this.sendCardEpoch; // read before abortInflight clears it
    this.abortInflight();
    this.presentOwnedReplacement('Clip not used', 'A newer change was kept', 'Hold to speak again', expected);
    this.setIdle();
  }

  private onSession(view: CheckoutView): void {
    if (this.disposed || !this.inflight || this.baseline === null) return;
    // Echoes of the controller presenting our own card leave these fields unchanged.
    if (sessionKey(view) !== this.baseline) this.supersede();
  }

  /** The key or the provider changed in Settings: clears a "voice is not set up" message and tells subscribers to repaint. */
  refresh(): void {
    if (this.disposed) return;
    if (this.status === 'BLOCKED') this.setIdle();
    else this.emit();
  }

  private setIdle(): void {
    this.status = 'IDLE';
    this.provider = null;
    this.transcript = null;
    this.failure = null;
    this.clipMs = null;
    this.emit();
  }

  private onShell(snap: ShellSnapshot): void {
    if (this.disposed) return;
    if (snap.state === 'ERROR') {
      if (this.inflight) {
        this.abortInflight();
        this.status = 'FAILED';
        this.failure = SPEECH_FAILURE_TEXT.shellError;
        this.emit();
      }
      return;
    }
    if (snap.state === 'LISTENING') {
      // A newer capture has started: the older request must not land in the middle of it.
      if (this.inflight) {
        this.abortInflight();
        this.setIdle();
      }
      return;
    }
    if (snap.state === 'CAPTURED' && snap.lastCapture !== null && snap.lastCapture !== this.lastSeenCapture) {
      this.lastSeenCapture = snap.lastCapture;
      void this.handleCapture(snap.lastCapture, snap.card);
      return;
    }
    if (this.inflight && this.supersededByShell(snap)) this.supersede();
  }

  private supersededByShell(snap: ShellSnapshot): boolean {
    return (
      snap.locale !== this.sendLocale ||
      (this.sendCardEpoch !== null && this.controller.getCardEpoch() !== this.sendCardEpoch) ||
      snap.state === 'CHECKOUT' ||
      snap.state === 'SPIKE_PREVIEW' ||
      !this.lensIsOurs(snap)
    );
  }

  private card(snap: ShellSnapshot, categoryLabel: string, reasonLine: string, actionHint: string): G2CardViewModel {
    return buildG2CardViewModel({
      locale: snap.locale,
      dataMode: snap.dataMode,
      categoryLabel,
      reasonLine,
      actionHint,
    });
  }

  private async handleCapture(capture: MicCaptureResult, capturedCard: G2CardViewModel | null): Promise<void> {
    // A newer capture always replaces whatever was in flight.
    if (this.inflight) this.abortInflight();
    const mySeq = ++this.seq;
    if (this.live !== undefined && this.client !== undefined) {
      const a = this.live.availability();
      const blocked =
        !a.ok ? (a.reason === 'no_key' ? NOTICE_NO_KEY : NOTICE_UNSUPPORTED) : !this.consent ? noticeConsentOff(a.provider, a.plan === true) : null;
      if (blocked !== null) {
        const epoch = this.controller.getCardEpoch(); // captured before emitting
        this.clipMs = capture.durationMs;
        this.transcript = null;
        this.provider = null;
        this.status = 'BLOCKED';
        this.failure = blocked.message;
        this.emit();
        void this.presentFailure(capturedCard, epoch, blocked.card);
        return;
      }
    }
    if (!this.consent || this.client === undefined) {
      // Not opted in (or no route): send nothing and change nothing on the shell.
      if (this.status !== 'IDLE' || this.transcript !== null || this.failure !== null) this.setIdle();
      return;
    }
    const client = this.client;
    const liveProvider = this.live !== undefined ? this.live.availability() : null;
    this.clipMs = capture.durationMs;
    this.transcript = null;
    this.provider = null;
    const ruleFailure = clipRuleFailure(capture.pcmBytes.byteLength);
    if (ruleFailure !== null) {
      const ruleEpoch = this.controller.getCardEpoch(); // captured before emitting
      this.status = 'FAILED';
      this.failure = ruleFailure;
      this.emit();
      void this.presentFailure(capturedCard, ruleEpoch);
      return;
    }

    const ctl = new AbortController();
    this.inflight = ctl;
    this.sendLocale = this.controller.getSnapshot().locale;
    this.baseline = sessionKey(this.session.getView());
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctl.abort();
    }, this.timeoutMs);
    this.status = 'SENDING';
    this.failure = null;
    this.emit();
    const sending = this.card(
      this.controller.getSnapshot(),
      'Sending clip',
      liveProvider !== null && liveProvider.ok ? `To ${liveProvider.provider} with your key` : 'Mock speech route · scripted text',
      liveProvider !== null ? 'Two Cents does not keep it' : 'No audio is recognised',
    );
    this.ownedCards = new Set([sending]);
    if (capturedCard) this.ownedCards.add(capturedCard);
    void this.controller.presentCard(sending, 'CAPTURED');
    this.sendCardEpoch = this.controller.getCardEpoch();

    const current = (): boolean => !this.disposed && mySeq === this.seq && !ctl.signal.aborted;
    try {
      const res = await client.transcribe(capture.pcmBytes, {
        signal: ctl.signal,
        consent: true,
        ...(this.sendLocale !== null ? { locale: this.sendLocale } : {}),
      });
      if (!current()) return;
      // Anything newer than this clip wins, before an empty text counts as a failure or the checkout runs.
      if (this.supersededNow()) {
        this.supersede();
        return;
      }
      const text = typeof res?.transcript === 'string' ? res.transcript.trim() : '';
      if (text === '') {
        this.fail(SPEECH_FAILURE_TEXT.noText);
        return;
      }
      this.inflight = null;
      this.baseline = null;
      this.sendCardEpoch = null;
      this.status = 'DONE';
      this.transcript = text;
      this.failure = null;
      const shownProvider = liveProvider !== null ? (displayProvider(res?.provider) ?? (liveProvider.ok ? liveProvider.provider : null)) : null;
      this.provider = shownProvider;
      this.emit();
      try {
        // The same pipeline as typed text: closed-world gate and validator (Arm B) or the local parser (Arm A), then the engine.
        await this.transcripts.submitTranscript(text, 'speech', shownProvider !== null ? { mode: 'live', provider: shownProvider } : undefined);
      } catch {
        if (mySeq === this.seq && !this.disposed) this.fail(SPEECH_FAILURE_TEXT.checkFailed);
      }
    } catch (e) {
      if (this.disposed || mySeq !== this.seq) return;
      if (ctl.signal.aborted && !timedOut) return;
      if (this.supersededNow()) {
        this.supersede();
        return;
      }
      const status = (e as { status?: unknown } | null)?.status;
      const code = (e as { code?: unknown } | null)?.code;
      this.fail(
        timedOut
          ? SPEECH_FAILURE_TEXT.timeout
          : failureForStatus(typeof status === 'number' ? status : 0, typeof code === 'string' ? code : undefined, this.live !== undefined),
      );
    } finally {
      clearTimeout(timer);
      if (this.inflight === ctl) {
        this.inflight = null;
        this.sendCardEpoch = null;
      }
    }
  }

  /** True when the shell or the session moved on since this clip was sent. */
  private supersededNow(): boolean {
    return (
      this.baseline === null ||
      this.supersededByShell(this.controller.getSnapshot()) ||
      sessionKey(this.session.getView()) !== this.baseline
    );
  }

  private fail(reason: string): void {
    const expected = this.sendCardEpoch; // read before it is cleared
    this.inflight = null;
    this.sendCardEpoch = null;
    this.status = 'FAILED';
    this.transcript = null;
    this.provider = null;
    this.failure = reason;
    this.emit();
    void this.presentFailure(null, expected);
  }

  /** Truthful failure card; skipped when something newer than our own cards is on the lens. */
  private async presentFailure(
    capturedCard: G2CardViewModel | null,
    expectedEpoch: number | null,
    texts: { readonly headline: string; readonly reason: string; readonly hint: string } = NOTICE_NO_TRANSCRIPT,
  ): Promise<void> {
    const snap = this.controller.getSnapshot();
    if (capturedCard) this.ownedCards.add(capturedCard);
    if (snap.state !== 'CAPTURED' || !this.lensIsOurs(snap)) return;
    if (expectedEpoch === null || this.controller.getCardEpoch() !== expectedEpoch) return;
    const card = this.card(snap, texts.headline, texts.reason, texts.hint);
    await this.controller.presentCard(card, 'CAPTURED');
  }
}
