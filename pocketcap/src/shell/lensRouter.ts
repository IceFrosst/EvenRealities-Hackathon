/**
 * The lens router: the ONE entry for what is said (or typed, or picked as a Demo chip) and for what is tapped
 * while a flow's card is on the glasses.
 *
 * Why: the lens runs more than one flow. Checkout ("headphones for 150 euros") is the default and stays
 * read-only; a spending session ("tonight, fifty euros") is another. A transcript must reach exactly one of them,
 * and a tap or double tap must reach the flow whose card is on the lens, never checkout's Save and never the
 * app's exit dialog.
 *
 * REGISTERING A FLOW (the whole API)
 *
 *   const router = new LensRouter(checkoutSession);   // the default flow: anything no flow claims
 *   const off = router.register(myFlow);               // returns an unregister function
 *   router.attach(controller);                         // taps and double taps; returns a detach function
 *
 *   interface LensFlow {
 *     readonly id: string;                             // unique; registering a second flow with it throws
 *     claims(transcript: string): boolean;             // synchronous, pure, cheap, never throws
 *     handleTranscript(transcript, source, speech?): Promise<unknown>;   // runs only when claims() was true
 *     ownsInput?(): boolean;                           // true while this flow's card is the one on the lens
 *     onTap?(): void | Promise<void>;                  // a tap while ownsInput() is true
 *     onDoubleTap?(): void | Promise<void>;            // a double tap while ownsInput() is true
 *   }
 *
 * Rules
 *  - Transcripts: flows are asked in REGISTRATION ORDER and the first whose `claims` returns true gets it
 *    (`handleTranscript`); if none claims, the default (checkout) gets it. A flow that must win while it is
 *    running (a session takes EVERY transcript until it ends) simply returns true from `claims` while running.
 *  - Taps: the first registered flow whose `ownsInput()` is true gets the tap or double tap. If one does, the
 *    shell does not act on the double tap (no exit dialog). If none does, nothing changes for checkout or the shell.
 *  - `inputOwner()` / `ownsLens()` tell others (checkout) that a flow currently owns the lens, so they never
 *    paint over its card or react to its taps.
 *  - A flow never imports another flow. Nothing under src/checkout or src/engine knows the router exists.
 *
 * Order of registration today: the spending session (`PocketCapSpendingSession`), then (later) `personalise`.
 * Registering after the session means the session wins whenever it claims, and `personalise` sees the rest.
 */
import type { PocketCapShellController } from './shellController.ts';
import type { SpeechSourceInfo } from './checkoutSession.ts';

export type TranscriptSource = 'typed' | 'fixture' | 'speech';

/** Anything transcripts can be sent to: the router, or (the default) the checkout session itself. */
export interface TranscriptSink {
  submitTranscript(transcript: string, source?: TranscriptSource, speech?: SpeechSourceInfo): Promise<unknown>;
}

export interface LensFlow {
  readonly id: string;
  claims(transcript: string): boolean;
  handleTranscript(transcript: string, source: TranscriptSource, speech?: SpeechSourceInfo): Promise<unknown>;
  ownsInput?(): boolean;
  onTap?(): void | Promise<void>;
  onDoubleTap?(): void | Promise<void>;
}

export class LensRouter implements TranscriptSink {
  private readonly flows: LensFlow[] = [];

  /** `fallback` is the default flow (checkout): it gets every transcript no registered flow claims. */
  constructor(private readonly fallback: TranscriptSink) {}

  /** Adds a flow after the ones already registered. Returns a function that removes it again. */
  register(flow: LensFlow): () => void {
    if (this.flows.some((f) => f.id === flow.id)) throw new Error(`lens flow already registered: ${flow.id}`);
    this.flows.push(flow);
    return () => {
      const i = this.flows.indexOf(flow);
      if (i >= 0) this.flows.splice(i, 1);
    };
  }

  /** The one entry for transcripts (speech, the typed Say form, Demo chips). */
  submitTranscript(transcript: string, source: TranscriptSource = 'typed', speech?: SpeechSourceInfo): Promise<unknown> {
    for (const flow of this.flows) {
      let claimed = false;
      try {
        claimed = flow.claims(transcript);
      } catch {
        claimed = false; // a broken matcher never blocks checkout
      }
      if (claimed) return flow.handleTranscript(transcript, source, speech);
    }
    return this.fallback.submitTranscript(transcript, source, speech);
  }

  /** The flow that owns taps and double taps right now, or null (then checkout and the shell act as usual). */
  inputOwner(): LensFlow | null {
    for (const flow of this.flows) {
      if (flow.ownsInput?.() === true) return flow;
    }
    return null;
  }

  /** True while some flow's card owns the lens. */
  ownsLens(): boolean {
    return this.inputOwner() !== null;
  }

  /** Offers a tap or double tap to its owner. Returns true when a flow took it (it then runs asynchronously). */
  handleInput(kind: 'tap' | 'double'): boolean {
    const owner = this.inputOwner();
    if (owner === null) return false;
    const act = kind === 'tap' ? owner.onTap : owner.onDoubleTap;
    if (act) {
      try {
        const r = act.call(owner);
        if (r && typeof (r as Promise<void>).catch === 'function') void (r as Promise<void>).catch(() => undefined);
      } catch {
        /* a flow's failure never reaches the shell */
      }
    }
    return true;
  }

  /** Routes the shell's taps and double taps through this router. Returns a function that detaches it. */
  attach(controller: PocketCapShellController): () => void {
    controller.setInputHandler((kind) => this.handleInput(kind));
    return () => controller.setInputHandler(null);
  }
}
