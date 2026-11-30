/**
 * The SPENDING SESSION flow on the G2 lens ("tonight, fifty euros" ... "drinks, twelve" ... double tap).
 *
 * A budget for an outing, a running list of what was spent, and at the end ONE pending hold for the total, so
 * the safe-to-spend figure already accounts for it. It is a lens flow registered with the `LensRouter`:
 *  - While no session runs it claims only a start phrase (a cue and a home-currency amount). While one runs
 *    (ACTIVE, or waiting on its END card) it claims EVERY transcript, so checkout never sees what is said.
 *  - It owns taps and double taps while its card (ACTIVE, END or LOGGED) is on the lens: tap = drop the last
 *    item / log / undo the log, double tap = end / discard / dismiss. The shell does not open the exit dialog.
 *  - The session itself is a pure value (src/session/machine.ts). Logging records ONE hold in the shared
 *    `SyntheticSessionState` (`addSessionHold`, idempotent under an id derived from the session id). This flow
 *    never calls the cash ledger and never touches checkout, the wishlist or the verdict engine.
 *  - `collect()` / `restore()` let the app remember the session (including its END card) across launches;
 *    a restored session is shown again once the shell is ready.
 *
 * English only. No network, no model, no secrets.
 */
import { buildG2CardViewModel } from './layout576x288.ts';
import type { LensFlow, TranscriptSource } from './lensRouter.ts';
import type { SpeechSourceInfo } from './checkoutSession.ts';
import type { G2CardViewModel } from './layout576x288.ts';
import type { PocketCapShellController, ShellState } from './shellController.ts';
import type { SyntheticSessionState } from './sessionState.ts';
import {
  activeCard,
  addItem,
  clarifyStartCard,
  discardedCard,
  dropLast,
  endCard,
  endSession,
  holdFor,
  itemLine,
  loggedCard,
  nothingLoggedCard,
  parseItem,
  parseStart,
  removedLine,
  startSession,
  REASON_ALREADY_RUNNING,
  REASON_NEED_PRICE,
  type CardText,
  type SavedSpendingSession,
  type SpendingSession,
} from '../session/index.ts';

export interface SpendingSessionOptions {
  /** Session ids (default: time + random). */
  readonly newId?: () => string;
}

function defaultId(): string {
  const rand = Math.floor(Math.random() * 0x7fffffff).toString(36);
  return `s${Date.now().toString(36)}${rand}`;
}

export class PocketCapSpendingSession implements LensFlow {
  readonly id = 'spending-session';

  private session: SpendingSession | null = null;
  /** The hold the LOGGED card describes (the card a tap can undo), until it is undone, dismissed or replaced. */
  private logged: { readonly holdId: string } | null = null;
  /** The card this flow last put on the lens (confirmed or still being written). */
  private lensCard: G2CardViewModel | null = null;
  private pendingPresents = 0;
  private readonly listeners = new Set<() => void>();
  private readonly newId: () => string;
  private readyListenerOff: (() => void) | null = null;

  constructor(
    private readonly controller: PocketCapShellController,
    private readonly state: SyntheticSessionState,
    options: SpendingSessionOptions = {},
  ) {
    this.newId = options.newId ?? defaultId;
    state.subscribe(() => this.onSharedState());
  }

  // ------------------------------------------------------------------ reads

  getSession(): SpendingSession | null {
    return this.session;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const l of [...this.listeners]) l();
  }

  // ------------------------------------------------------------------ router: transcripts

  claims(transcript: string): boolean {
    if (this.session !== null) return true;
    return parseStart(transcript, this.state.homeCurrency()).kind !== 'NONE';
  }

  async handleTranscript(transcript: string, _source: TranscriptSource, _speech?: SpeechSourceInfo): Promise<void> {
    const home = this.state.homeCurrency();
    const text = transcript.trim();
    const s = this.session;
    if (s === null) {
      const start = parseStart(text, home);
      if (start.kind === 'START') {
        this.logged = null;
        this.session = startSession({ id: this.newId(), label: start.label, budgetCents: start.budgetCents, currency: home, createdAtIso: this.state.nowIso() });
        this.emit();
        await this.present(activeCard(this.session));
      } else if (start.kind === 'CLARIFY') {
        await this.present(clarifyStartCard(start.reason, home));
      }
      return;
    }
    // A running session: a start phrase changes nothing and says so.
    if (parseStart(text, home).kind === 'START') {
      await this.present(this.cardOf(s, REASON_ALREADY_RUNNING));
      return;
    }
    const item = parseItem(text, home, this.state.snapshot().userCategoryCorrections);
    if (item === null) {
      await this.present(this.cardOf(s, REASON_NEED_PRICE));
      return;
    }
    const added = addItem(s, item);
    if (!added.ok) {
      await this.present(this.cardOf(s, added.code === 'FULL' ? 'Too many items. Double tap: end' : REASON_NEED_PRICE));
      return;
    }
    this.session = added.session; // an item on the END card brings the session back to ACTIVE
    this.emit();
    await this.present(activeCard(added.session, itemLine(added.item, added.session.currency)));
  }

  // ------------------------------------------------------------------ router: taps

  ownsInput(): boolean {
    if (this.session !== null) return true;
    return this.logged !== null && this.lensIsOurs();
  }

  async onTap(): Promise<void> {
    if (this.controller.getSnapshot().state === 'LISTENING') return;
    if (this.pendingPresents > 0) return; // a card is still being written: an action only applies to a card that was shown
    const s = this.session;
    if (s === null) {
      if (this.logged !== null && this.lensIsOurs()) await this.undoLog();
      return;
    }
    if (!this.lensIsOurs()) {
      await this.present(this.cardOf(s)); // the lens showed something else: show the session again, change nothing
      return;
    }
    if (s.phase === 'END') {
      await this.log(s);
      return;
    }
    const { session, removed } = dropLast(s);
    if (removed === null) return; // no items: a tap has no effect
    this.session = session;
    this.emit();
    await this.present(activeCard(session, removedLine(removed, session.currency)));
  }

  async onDoubleTap(): Promise<void> {
    if (this.controller.getSnapshot().state === 'LISTENING') return;
    if (this.pendingPresents > 0) return; // see onTap
    const s = this.session;
    if (s === null) {
      if (this.logged !== null && this.lensIsOurs()) {
        this.logged = null;
        await this.presentReady();
      }
      return;
    }
    if (!this.lensIsOurs()) {
      await this.present(this.cardOf(s));
      return;
    }
    if (s.phase === 'END') {
      this.session = null; // discard: nothing is logged
      this.emit();
      await this.present(discardedCard(), 'PTT_READY');
      return;
    }
    const ended = endSession(s);
    if (ended.kind === 'CLEARED') {
      this.session = null;
      this.emit();
      await this.presentReady();
      return;
    }
    this.session = ended.session;
    this.emit();
    await this.present(endCard(ended.session));
  }

  // ------------------------------------------------------------------ log / undo

  /** Tap on the END card: ONE pending hold for the total (id from the session id), then the session is cleared. */
  private async log(s: SpendingSession): Promise<void> {
    const hold = holdFor(s, this.state.nowIso());
    const result = hold === null ? null : this.state.addSessionHold(hold);
    if (result === null || !result.ok) {
      await this.present(endCard(s, 'Could not log this'));
      return;
    }
    this.logged = { holdId: result.hold.id };
    this.session = null;
    this.emit();
    await this.present(loggedCard(result.hold.amountCents, result.hold.currency));
  }

  /** Tap on the LOGGED card: the hold goes away again and the lens says nothing was logged. */
  private async undoLog(): Promise<void> {
    const l = this.logged;
    if (l === null) return;
    this.logged = null; // first, so the state notification below is not mistaken for a removal elsewhere
    this.state.removeSessionHold(l.holdId);
    await this.present(nothingLoggedCard(), 'PTT_READY');
  }

  // ------------------------------------------------------------------ remembering

  /** What the app remembers: the session (ACTIVE or END) and the pending holds. Null when there is nothing. */
  collect(): SavedSpendingSession | null {
    const holds = this.state.listSessionHolds();
    if (this.session === null && holds.length === 0) return null;
    return { session: this.session, holds: [...holds] };
  }

  /**
   * Applies what `collect` saved, on a fresh start only. The holds are all-or-nothing (false, and nothing applied,
   * when they do not fit this profile). A session in another currency than the profile is dropped on its own; the
   * holds are still restored. A restored session is shown on the lens once the shell is ready.
   */
  restore(saved: SavedSpendingSession): boolean {
    if (this.session !== null || this.state.listSessionHolds().length > 0) return false;
    if (!this.state.restoreSessionHolds(saved.holds)) return false;
    const keepSession = saved.session !== null && saved.session.currency === this.state.homeCurrency();
    if (keepSession) {
      this.session = saved.session;
      this.logged = null;
      this.emit();
      this.presentWhenReady();
    }
    return keepSession || saved.holds.length > 0;
  }

  /** Shows the running session's card again (a no-op without a session). */
  represent(): Promise<boolean> {
    const s = this.session;
    if (s === null) return Promise.resolve(false);
    return this.present(this.cardOf(s, s.phase === 'ACTIVE' && s.items.length > 0 ? `Resumed · ${s.items.length} item${s.items.length === 1 ? '' : 's'}` : undefined));
  }

  private presentWhenReady(): void {
    this.readyListenerOff?.();
    let settled = false;
    const decide = (state: ShellState): void => {
      if (settled || state === 'BOOTING') return;
      settled = true;
      queueMicrotask(() => {
        this.readyListenerOff?.();
        this.readyListenerOff = null;
        if (state !== 'ERROR') void this.represent();
      });
    };
    this.readyListenerOff = this.controller.subscribe((snap) => decide(snap.state));
  }

  // ------------------------------------------------------------------ lens

  private cardOf(s: SpendingSession, reason?: string): CardText {
    return s.phase === 'END' ? endCard(s, reason) : activeCard(s, reason);
  }

  /** True while the card on the lens is the one this flow wrote last (or its write is still in flight). */
  private lensIsOurs(): boolean {
    if (this.pendingPresents > 0) return true;
    const snap = this.controller.getSnapshot();
    return this.lensCard !== null && snap.card === this.lensCard;
  }

  private presentReady(): Promise<boolean> {
    this.lensCard = null;
    return this.controller.presentReadyCard();
  }

  private async present(text: CardText, state: ShellState = 'CHECKOUT'): Promise<boolean> {
    const card = buildG2CardViewModel({
      locale: 'en',
      dataMode: this.state.snapshot().dataMode,
      categoryLabel: text.headline,
      reasonLine: text.reason,
      actionHint: text.hint,
    });
    this.lensCard = card;
    this.pendingPresents += 1;
    try {
      return await this.controller.presentCard(card, state);
    } finally {
      this.pendingPresents -= 1;
    }
  }

  // ------------------------------------------------------------------ shared state

  /** The home currency changed under a running session, or a logged hold was removed elsewhere (the phone). */
  private onSharedState(): void {
    if (this.session !== null && this.session.currency !== this.state.homeCurrency()) {
      this.session = null;
      this.emit();
      return;
    }
    const l = this.logged;
    if (l !== null && !this.state.listSessionHolds().some((h) => h.id === l.holdId)) {
      this.logged = null;
      if (this.lensIsOurs()) void this.present(nothingLoggedCard(), 'PTT_READY');
    }
  }
}

