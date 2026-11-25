/**
 * M7 passive latency recorder (client-safe; imports only types from the shell).
 *
 * HONESTY: every number this recorder produces is a pipeline-overhead number measured in whatever
 * runtime hosts it (a Node process or a browser harness page). The provider and speech routes in
 * this repository are MOCKS that answer almost instantly. Nothing here is hardware, simulator,
 * real-provider or real-speech latency, and nothing here compares against a phone.
 *
 * PASSIVE: this class only SUBSCRIBES to the shell controller, the checkout session and
 * (optionally) the speech controller and READS their snapshots. It never calls a mutating method
 * of any of them, never touches audio bytes (only `byteLength`) and never stores transcript text
 * (only its length). Its own listeners are wrapped so a recorder fault can never reach the app.
 *
 * WHAT EACH INTERVAL IS (start event -> end event), and where the closest observable event
 * differs from the ideal one:
 *  - menuToReadyMs: shell `coldStartMetrics.menuToPttMs` (ColdStartTracker constructed with the
 *    controller -> press-to-talk ready screen rendered). Ideal start would be the launcher tap;
 *    that is not observable. In a browser this excludes script download and parse time.
 *  - inputToCardMs (typed / fixture): start = an explicit `markInput()` call made by the driver
 *    right before submitting (a DOM listener in the browser hook, a direct call in the Node bench);
 *    end = the shell shows the result's card in state CHECKOUT. Without a mark the session emits no
 *    view between "submit" and "card presented", so the closest observable start is the first view
 *    that contains the new result, which coincides with the card; `startEvent: 'first_result_view'`
 *    then labels that trial and its interval is ~0 by construction (not a measurement of submit).
 *  - speechEndToCardMs: start = shell reaches CAPTURED with a NEW capture (observed after the
 *    shell has re-rendered its own 'Captured Audio' card; the physical release of the button is not
 *    observable); end = the result's card in state CHECKOUT.
 *    speechEndToTranscriptMs = CAPTURED -> speech view DONE with the (mock) transcript;
 *    transcriptToCardMs = that DONE -> card.
 *  - cardToExplanationMs: card -> session view whose explanation is DONE, only for results whose
 *    explanation was PENDING at card time (a provider route was actually called). The card
 *    intervals are fixed at card time and are never modified when the explanation settles.
 *  - A re-submission of exactly the previous input is only recognised as a new trial if a mark
 *    preceded it (identity is compared by decision/amount/category/locale/source/transcript length).
 */
import type { SupportedLocale, VerdictDecision } from '../contracts/index.ts';
import type {
  CheckoutView,
  ExplainRoute,
  PocketCapCheckoutSession,
  PocketCapShellController,
  PocketCapSpeechCheckout,
  ShellSnapshot,
  SpeechCheckoutView,
} from '../shell/index.ts';

export type TrialOutcome = 'card' | 'speech_failed' | 'superseded' | 'not_presented';
export type TrialStartEvent = 'input_mark' | 'first_result_view' | 'shell_captured';
export type ExplanationState = 'not_applicable' | 'pending' | 'settled' | 'superseded';
export type TrialInputSource = 'typed' | 'fixture' | 'speech';

/** One record per trial. Contains durations, labels and LENGTHS only: never text or audio. */
export interface LatencyTrial {
  readonly trialId: number;
  readonly inputSource: TrialInputSource | null;
  readonly locale: SupportedLocale | null;
  readonly decision: VerdictDecision | null;
  readonly outcome: TrialOutcome;
  readonly startEvent: TrialStartEvent;
  readonly inputToCardMs: number | null;
  readonly speechEndToCardMs: number | null;
  readonly speechEndToTranscriptMs: number | null;
  readonly transcriptToCardMs: number | null;
  readonly cardToExplanationMs: number | null;
  /** True iff the explanation of this result was PENDING at card time (a provider route was called). */
  readonly providerRouteUsed: boolean;
  readonly explainRoute: ExplainRoute | null;
  readonly explanationState: ExplanationState;
  readonly explanationSource: 'provider' | 'verified_facts_fallback' | null;
  readonly fallbackReason: string | null;
  /** Length in characters of the transcript the route returned; the text itself is never kept. */
  readonly transcriptChars: number | null;
  /** Byte length of the captured clip; the audio itself is never kept. */
  readonly clipBytes: number | null;
  /** One of the app's fixed failure sentences (speech trials only). */
  readonly speechFailure: string | null;
}

export interface LatencyColdStart {
  readonly menuToReadyMs: number;
  readonly environmentMode: string;
}

export interface LatencyRecorderOptions {
  readonly controller: PocketCapShellController;
  readonly session: PocketCapCheckoutSession;
  readonly speech?: PocketCapSpeechCheckout;
  /** Monotonic clock in milliseconds (default `performance.now`). */
  readonly now?: () => number;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type MutableTrial = Mutable<LatencyTrial>;

interface Pending {
  readonly trial: MutableTrial;
  readonly kind: 'input' | 'speech';
  readonly startMs: number;
  transcriptMs: number | null;
  sawSending: boolean;
  resultSeen: boolean;
}

interface Awaiting {
  readonly trial: MutableTrial;
  readonly sig: string;
  readonly cardMs: number;
}

function newTrial(id: number, startEvent: TrialStartEvent, locale: SupportedLocale | null): MutableTrial {
  return {
    trialId: id,
    inputSource: null,
    locale,
    decision: null,
    outcome: 'not_presented',
    startEvent,
    inputToCardMs: null,
    speechEndToCardMs: null,
    speechEndToTranscriptMs: null,
    transcriptToCardMs: null,
    cardToExplanationMs: null,
    providerRouteUsed: false,
    explainRoute: null,
    explanationState: 'not_applicable',
    explanationSource: null,
    fallbackReason: null,
    transcriptChars: null,
    clipBytes: null,
    speechFailure: null,
  };
}

/** Identity of a result for change detection only; it never leaves this module. */
function resultSig(view: CheckoutView): string | null {
  const r = view.result;
  if (!r || r.kind !== 'CHECKOUT') return null;
  return [r.decision, r.amountCents, r.categoryId, r.locale, view.inputSource, view.transcript?.length ?? -1].join('|');
}

export class LatencyRecorder {
  private readonly controller: PocketCapShellController;
  private readonly session: PocketCapCheckoutSession;
  private readonly speech: PocketCapSpeechCheckout | undefined;
  private readonly now: () => number;
  private readonly unsubs: Array<() => void> = [];

  private done: MutableTrial[] = [];
  private pending: Pending | null = null;
  private awaiting: Awaiting | null = null;
  private nextId = 1;
  private cold: LatencyColdStart | null = null;
  private lastCard: unknown = null;
  private lastSig: string | null = null;
  private lastCapture: unknown = null;
  private faults = 0;
  private disposed = false;

  constructor(options: LatencyRecorderOptions) {
    this.controller = options.controller;
    this.session = options.session;
    this.speech = options.speech;
    this.now = options.now ?? ((): number => performance.now());
    // State that exists before the recorder is attached is never a trial.
    const snap = this.controller.getSnapshot();
    this.lastCapture = snap.lastCapture;
    if (snap.state === 'CHECKOUT') this.lastCard = snap.card;
    this.lastSig = resultSig(this.session.getView());
    this.unsubs.push(this.controller.subscribe(() => this.guard(() => this.evaluate())));
    this.unsubs.push(this.session.subscribe(() => this.guard(() => this.evaluate())));
    if (this.speech) {
      this.unsubs.push(this.speech.subscribe((v) => this.guard(() => this.onSpeech(v))));
    }
  }

  /** Number of internal faults swallowed so far (a fault never reaches the app). */
  get internalFaults(): number {
    return this.faults;
  }

  private guard(fn: () => void): void {
    if (this.disposed) return;
    try {
      fn();
    } catch {
      this.faults += 1;
    }
  }

  /**
   * Driver hook: "an input is about to be submitted". Starts the clock for inputToCardMs. It does
   * not touch the app. Without it the trial's start is the first view containing the result.
   */
  markInput(): void {
    this.guard(() => this.startTrial('input', 'input_mark'));
  }

  /** Cold-start number (once per page load / controller), or null before the shell is ready. */
  coldStart(): LatencyColdStart | null {
    this.guard(() => this.readCold());
    return this.cold;
  }

  /** True when no trial is in flight and no explanation is awaited. */
  idle(): boolean {
    return this.pending === null && this.awaiting === null;
  }

  /** Completed records plus a not-yet-resolved trial reported as 'not_presented' (read-only copy). */
  trials(): readonly LatencyTrial[] {
    const out: LatencyTrial[] = this.done.map((t) => ({ ...t }));
    if (this.pending) out.push({ ...this.pending.trial, outcome: 'not_presented' });
    return out.sort((a, b) => a.trialId - b.trialId);
  }

  /** Commits an unresolved trial as 'not_presented' and drops an explanation that is still awaited. */
  settle(): void {
    this.guard(() => {
      this.finalizePending('not_presented');
      this.dropAwaiting();
    });
  }

  /** Clears the trial list only (the cold-start number belongs to the page load and stays). */
  reset(): void {
    this.done = [];
    this.pending = null;
    this.awaiting = null;
    this.nextId = 1;
  }

  dispose(): void {
    this.disposed = true;
    for (const u of this.unsubs.splice(0)) u();
    this.lastCard = null;
    this.lastCapture = null;
  }

  // ---- internals ----

  private readCold(): void {
    if (this.cold) return;
    const m = this.controller.getSnapshot().coldStartMetrics;
    if (m) this.cold = { menuToReadyMs: m.menuToPttMs, environmentMode: m.environmentMode };
  }

  private startTrial(kind: 'input' | 'speech', startEvent: TrialStartEvent): Pending {
    this.finalizePending(this.pending?.resultSeen ? 'not_presented' : 'superseded');
    const trial = newTrial(this.nextId, startEvent, this.controller.getSnapshot().locale);
    this.nextId += 1;
    const p: Pending = { trial, kind, startMs: this.now(), transcriptMs: null, sawSending: false, resultSeen: false };
    this.pending = p;
    return p;
  }

  private finalizePending(outcome: TrialOutcome): void {
    const p = this.pending;
    if (!p) return;
    p.trial.outcome = outcome;
    this.done.push(p.trial);
    this.pending = null;
  }

  private dropAwaiting(): void {
    if (this.awaiting) {
      this.awaiting.trial.explanationState = 'superseded';
      this.awaiting = null;
    }
  }

  private evaluate(): void {
    this.readCold();
    const snap = this.controller.getSnapshot();
    this.checkCapture(snap);
    const view = this.session.getView();
    const sig = resultSig(view);
    const presentedNow = snap.state === 'CHECKOUT' && snap.card !== null && snap.card !== this.lastCard;
    if (snap.state === 'CHECKOUT') this.lastCard = snap.card;

    // The explanation of an older result can no longer land once another result is shown.
    if (this.awaiting && sig !== this.awaiting.sig) this.dropAwaiting();

    if (sig !== null) {
      const p = this.pending;
      const expectsResult = p !== null && (p.kind === 'input' || p.transcriptMs !== null);
      if (sig !== this.lastSig || (presentedNow && expectsResult)) {
        this.onResult(view, sig, presentedNow);
      }
    }

    // Explanation settle: only fills cardToExplanationMs and the source fields.
    const aw = this.awaiting;
    const x = view.explanation;
    if (aw && sig === aw.sig && x && x.status === 'DONE') {
      aw.trial.cardToExplanationMs = this.now() - aw.cardMs;
      aw.trial.explanationSource = x.source;
      aw.trial.fallbackReason = x.fallbackReason ?? null;
      aw.trial.explanationState = 'settled';
      this.awaiting = null;
    }
  }

  private checkCapture(snap: ShellSnapshot): void {
    if (snap.state !== 'CAPTURED' || snap.lastCapture === null || snap.lastCapture === this.lastCapture) return;
    this.lastCapture = snap.lastCapture;
    const sv = this.speech?.getView();
    if (!sv || !sv.available || !sv.consent) return; // a clip that is never sent is not a speech trial
    const p = this.startTrial('speech', 'shell_captured');
    p.trial.inputSource = 'speech';
    p.trial.clipBytes = snap.lastCapture.pcmBytes.byteLength;
  }

  private onSpeech(v: SpeechCheckoutView): void {
    this.checkCapture(this.controller.getSnapshot());
    const p = this.pending;
    if (!p || p.kind !== 'speech') return;
    if (v.status === 'SENDING') {
      p.sawSending = true;
    } else if (v.status === 'DONE' && v.transcript !== null) {
      if (p.transcriptMs === null) {
        p.transcriptMs = this.now();
        p.trial.transcriptChars = v.transcript.length;
      }
    } else if (v.status === 'FAILED') {
      p.trial.speechFailure = v.failure;
      this.finalizePending('speech_failed');
    } else if (v.status === 'IDLE' && (p.sawSending || p.transcriptMs !== null)) {
      this.finalizePending('superseded');
    }
  }

  private onResult(view: CheckoutView, sig: string, presentedNow: boolean): void {
    const r = view.result;
    if (!r) return;
    const t = this.now();
    // A typed/fixture result that arrives while a clip is in flight supersedes that clip.
    if (this.pending && this.pending.kind === 'speech' && view.inputSource !== 'speech') {
      this.finalizePending('superseded');
    }
    let p = this.pending;
    if (!p) {
      p = this.startTrial('input', 'first_result_view');
    }
    this.lastSig = sig;
    // A new result replaces whatever explanation was awaited for an older one.
    this.dropAwaiting();
    p.trial.decision = r.decision;
    p.trial.locale = r.locale;
    p.trial.inputSource = view.inputSource;
    p.resultSeen = true;
    if (!presentedNow) return; // result visible but not (yet) on the lens: resolved later or at settle()

    if (p.kind === 'speech') {
      p.trial.speechEndToCardMs = t - p.startMs;
      if (p.transcriptMs !== null) {
        p.trial.speechEndToTranscriptMs = p.transcriptMs - p.startMs;
        p.trial.transcriptToCardMs = t - p.transcriptMs;
      }
    } else {
      p.trial.inputToCardMs = t - p.startMs;
    }
    const x = view.explanation;
    p.trial.explainRoute = view.explainRoute;
    if (x && x.status === 'PENDING') {
      p.trial.providerRouteUsed = true;
      p.trial.explanationState = 'pending';
      this.awaiting = { trial: p.trial, sig, cardMs: t };
    } else {
      p.trial.providerRouteUsed = false;
      p.trial.explanationState = 'not_applicable';
    }
    this.finalizePending('card');
  }
}
