/**
 * The PERSONALISE flow on the G2 lens: hold, say ONE change to the budget setup ("raise my dining limit to 200 euros",
 * "move my laptop goal to March", "pause my laptop goal", "payday is the 25th", "add a goal bike 400 euros by June"),
 * see the change and its effect, tap to apply it, tap again within 5 seconds to undo it.
 *
 * It is a lens flow registered with the `LensRouter` AFTER the spending session (an active session still wins every
 * transcript):
 *  - English only: `claims` is false for any other locale. `claims` is a local cue matcher (src/personalise/cues.ts) that
 *    must not take purchases.
 *  - Reading the sentence is LOCAL FIRST (the closed English grammar); the model (POST /v1/personalise, plan or own
 *    key) is asked only when the grammar finds no change and an AI mode is on. See src/personalise/interpret.ts.
 *  - The device never trusts an answer: one validator, then a resolver into a concrete change (src/personalise/).
 *  - PROPOSED: the card shows the change and its effect (or its cost, when it loosens something). Nothing is saved:
 *    a proposal lives only here, is never persisted and is never applied without a tap. Tap = apply,
 *    double tap = cancel, a new spoken change replaces the proposal.
 *  - APPLIED: `SyntheticSessionState.replaceSetup(next)` (the existing state subscription then persists it). For 5
 *    seconds a tap undoes it (`replaceSetup(previous)`), but only while the setup has not changed again since. Then the
 *    hint becomes "Hold to speak" and this flow gives up input ownership.
 *  - It owns taps and double taps only while its card is on the lens, so the shell never opens the exit dialog and
 *    checkout's Save is never triggered by them.
 *
 * It never touches checkout, the engine, the cash ledger or the wishlist.
 */
import { buildG2CardViewModel } from './layout576x288.ts';
import type { LensFlow, TranscriptSink, TranscriptSource } from './lensRouter.ts';
import type { SpeechSourceInfo } from './checkoutSession.ts';
import type { G2CardViewModel } from './layout576x288.ts';
import type { PocketCapShellController, ShellState } from './shellController.ts';
import type { SyntheticSessionState } from './sessionState.ts';
import type { BudgetSnapshot } from '../contracts/index.ts';
import { deriveSafeToSpend } from '../phone/derive.ts';
import {
  appliedCard,
  askGoalCard,
  buildProposal,
  claimsPersonalise,
  interpretPersonalise,
  noChangeCard,
  noGoalCard,
  nothingFoundCard,
  notAppliedCard,
  proposedCard,
  resolveChange,
  setupChangedCard,
  undoneCard,
  undoRefusedCard,
  type CardText,
  type PersonaliseAnswer,
  type PersonaliseModelClient,
  type Proposal,
} from '../personalise/index.ts';

export const PERSONALISE_UNDO_WINDOW_MS = 5000;

export interface PersonaliseOptions {
  /** The model transport (POST /v1/personalise). Without one, or without an AI mode, only the local grammar reads. */
  readonly client?: PersonaliseModelClient;
  /** True while an AI mode (Two Cents Plan or own key) is set up; read when the local grammar found no change. */
  readonly aiAvailable?: () => boolean;
  readonly timeoutMs?: number;
  /** Injectable clock and timer (tests). */
  readonly now?: () => number;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
  readonly undoWindowMs?: number;
  /**
   * Where a transcript goes that is NOT a setup change while this flow's card is on the lens (the default flow, checkout).
   * Without it the card would keep owning the lens and checkout's answer would not be shown. This flow releases the lens
   * first, then hands the transcript on unchanged.
   */
  readonly passThrough?: TranscriptSink;
}

type Phase =
  | { readonly kind: 'IDLE' }
  | { readonly kind: 'PROPOSED'; readonly proposal: Proposal }
  | {
      readonly kind: 'APPLIED';
      readonly proposal: Proposal;
      /** The setup before the change, and the one the change produced (identity decides "not changed since"). */
      readonly previous: BudgetSnapshot;
      readonly applied: BudgetSnapshot;
      readonly atMs: number;
      readonly timer: unknown;
    };

export class PocketCapPersonalise implements LensFlow {
  readonly id = 'personalise';

  private phase: Phase = { kind: 'IDLE' };
  /** The card this flow last put on the lens (confirmed or still being written). */
  private lensCard: G2CardViewModel | null = null;
  private pendingPresents = 0;
  /** Bumped by every new transcript and by an apply, so a slow model answer never lands on a newer situation. */
  private seq = 0;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private readonly undoWindowMs: number;

  constructor(
    private readonly controller: PocketCapShellController,
    private readonly state: SyntheticSessionState,
    private readonly options: PersonaliseOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    this.undoWindowMs = options.undoWindowMs ?? PERSONALISE_UNDO_WINDOW_MS;
  }

  // ------------------------------------------------------------------ reads

  /** The proposal waiting for a tap, or null. */
  getProposal(): Proposal | null {
    return this.phase.kind === 'PROPOSED' ? this.phase.proposal : null;
  }

  /** True while a tap can still undo the last applied change. */
  canUndo(): boolean {
    return this.phase.kind === 'APPLIED';
  }

  dispose(): void {
    this.dropApplied();
    this.phase = { kind: 'IDLE' };
  }

  // ------------------------------------------------------------------ router: transcripts

  claims(transcript: string): boolean {
    if (this.controller.getSnapshot().locale !== 'en') return false;
    if (claimsPersonalise(transcript)) return true;
    return this.options.passThrough !== undefined && this.ownsInput(); // only to hand it on (see handleTranscript)
  }

  async handleTranscript(transcript: string, source: TranscriptSource, speech?: SpeechSourceInfo): Promise<void> {
    const seq = ++this.seq;
    if (!claimsPersonalise(transcript)) {
      // Claimed only because this flow's card is on the lens: let go of it, then checkout answers as usual.
      this.dropApplied();
      this.phase = { kind: 'IDLE' };
      await this.options.passThrough?.submitTranscript(transcript, source, speech);
      return;
    }
    if (this.phase.kind === 'APPLIED') {
      this.dropApplied(); // a new change ends the undo window of the last one
      this.phase = { kind: 'IDLE' };
    }
    const text = transcript.trim();
    let answer: PersonaliseAnswer | null = null;
    try {
      const setup = this.state.getSetup();
      answer = await interpretPersonalise(
        { transcript: text, home: this.state.homeCurrency(), capCategories: setup.categoryCaps.map((c) => ({ categoryId: c.categoryId, label: c.label })) },
        {
          ...(this.options.client !== undefined ? { client: this.options.client } : {}),
          ...(this.options.aiAvailable !== undefined ? { aiAvailable: this.options.aiAvailable } : {}),
          ...(this.options.timeoutMs !== undefined ? { timeoutMs: this.options.timeoutMs } : {}),
        },
      );
    } catch {
      answer = null;
    }
    if (seq !== this.seq) return; // superseded while waiting (a newer transcript, or the tap on the old proposal)
    if (answer === null) {
      this.phase = { kind: 'IDLE' };
      await this.present(nothingFoundCard(), 'PTT_READY');
      return;
    }
    await this.propose(answer);
  }

  /** Resolves a validated answer against the CURRENT setup and shows it (or says why there is nothing to apply). */
  private async propose(answer: PersonaliseAnswer): Promise<void> {
    const base = this.state.getSetup();
    const nowIso = this.state.nowIso();
    const res = resolveChange(base, answer, nowIso);
    if (res.kind === 'ASK_GOAL') {
      this.phase = { kind: 'IDLE' };
      await this.present(askGoalCard(res.names), 'PTT_READY');
      return;
    }
    if (res.kind === 'NO_GOAL') {
      this.phase = { kind: 'IDLE' };
      await this.present(noGoalCard(), 'PTT_READY');
      return;
    }
    if (res.kind === 'NONE') {
      this.phase = { kind: 'IDLE' };
      await this.present(noChangeCard(res.reason, res.detail), 'PTT_READY');
      return;
    }
    let proposal: Proposal;
    try {
      proposal = buildProposal(res.change, base, nowIso, deriveSafeToSpend(this.state.snapshot(), nowIso).safeCents);
    } catch {
      this.phase = { kind: 'IDLE' };
      await this.present(nothingFoundCard(), 'PTT_READY');
      return;
    }
    this.phase = { kind: 'PROPOSED', proposal };
    await this.present(proposedCard(proposal));
  }

  // ------------------------------------------------------------------ router: taps

  ownsInput(): boolean {
    return this.phase.kind !== 'IDLE' && this.lensIsOurs();
  }

  async onTap(): Promise<void> {
    if (this.controller.getSnapshot().state === 'LISTENING') return;
    if (this.pendingPresents > 0) return; // a card is being written: a quick second tap must not apply and then undo
    const p = this.phase;
    if (p.kind === 'PROPOSED') {
      await this.apply(p.proposal);
    } else if (p.kind === 'APPLIED') {
      await this.undo(p);
    }
  }

  async onDoubleTap(): Promise<void> {
    if (this.controller.getSnapshot().state === 'LISTENING') return;
    const p = this.phase;
    if (p.kind === 'IDLE') return;
    this.seq += 1;
    if (p.kind === 'APPLIED') this.dropApplied();
    this.phase = { kind: 'IDLE' };
    if (this.lensIsOurs()) await this.presentReady(); // cancel (PROPOSED) or dismiss (APPLIED: the change stays)
  }

  // ------------------------------------------------------------------ apply / undo

  /** Tap on the proposal: the ONLY way a change is applied. */
  private async apply(proposal: Proposal): Promise<void> {
    this.seq += 1; // a model answer still on its way must not replace what the person just decided
    if (this.state.getSetup() !== proposal.base) {
      this.phase = { kind: 'IDLE' };
      await this.present(setupChangedCard(), 'PTT_READY');
      return;
    }
    const result = this.state.replaceSetup(proposal.next);
    if (!result.ok) {
      this.phase = { kind: 'IDLE' };
      await this.present(notAppliedCard(), 'PTT_READY');
      return;
    }
    const applied = this.state.getSetup();
    const timer = this.setTimer(() => this.expire(applied), this.undoWindowMs);
    this.phase = { kind: 'APPLIED', proposal, previous: proposal.base, applied, atMs: this.now(), timer };
    await this.present(appliedCard(proposal));
  }

  /** Tap on the DONE card: back to the previous setup, within the window and only if nothing changed it since. */
  private async undo(p: Extract<Phase, { kind: 'APPLIED' }>): Promise<void> {
    this.dropApplied();
    this.phase = { kind: 'IDLE' };
    if (this.now() - p.atMs > this.undoWindowMs) {
      await this.present(undoRefusedCard('LATE'), 'PTT_READY');
      return;
    }
    if (this.state.getSetup() !== p.applied) {
      await this.present(undoRefusedCard('CHANGED'), 'PTT_READY');
      return;
    }
    const result = this.state.replaceSetup(p.previous);
    if (!result.ok) {
      await this.present(undoRefusedCard('CHANGED'), 'PTT_READY');
      return;
    }
    await this.present(undoneCard(), 'PTT_READY');
  }

  /** The undo window is over: the hint says so and this flow gives up input ownership. */
  private expire(applied: BudgetSnapshot): void {
    const p = this.phase;
    if (p.kind !== 'APPLIED' || p.applied !== applied) return;
    this.phase = { kind: 'IDLE' };
    if (this.lensIsOurs()) void this.present(appliedCard(p.proposal, true), 'PTT_READY');
  }

  private dropApplied(): void {
    if (this.phase.kind === 'APPLIED') this.clearTimer(this.phase.timer);
  }

  // ------------------------------------------------------------------ lens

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
}
