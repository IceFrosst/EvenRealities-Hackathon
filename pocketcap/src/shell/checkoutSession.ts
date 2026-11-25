/**
 * M3 shell integration: connects a SIMULATED transcript (typed text or a labeled fixture
 * phrase) to the deterministic checkout core and renders the authoritative outcome through
 * the shell controller's SDK render bridge.
 *
 * Boundaries:
 *  - There is NO speech-to-text here. Every transcript is typed or a fixture and is labeled
 *    as simulated in the view model and on the glasses hint line. Captured PCM is never
 *    transcribed.
 *  - No network, no provider/explain call, no secrets: text comes from the deterministic
 *    verified-facts template (`outcome.templateText`).
 *  - Checkout, Save for later and Recheck never write spend, balances or ledgers. The
 *    snapshot is only replaced by an explicit synthetic state change (never by checkout).
 *  - Save is explicit (button or glasses tap) and only for an actual NO checkout result;
 *    saving twice is idempotent (`DUPLICATE`, no second item).
 *  - Recheck is read-only: it re-evaluates a saved item against the current synthetic
 *    state and never removes the item or buys anything.
 */
import { OsEventTypeList, type EvenHubEvent } from '@evenrealities/even_hub_sdk';
import {
  formatEurCentsPlain,
  type BudgetSnapshot,
  type DataMode,
  type VerdictDecision,
  type WishlistItem,
} from '../contracts/index.ts';
import {
  WishlistStore,
  runCheckout,
  type CheckoutOutcome,
  type WishlistRecheckResult,
  type WishlistSaveResult,
} from '../checkout/index.ts';
import { SYNTHETIC_SESSION_SNAPSHOT } from '../engine/index.ts';
import { LOCALE_METADATA } from '../i18n/index.ts';
import { buildG2CardViewModel, type G2CardViewModel } from './layout576x288.ts';
import type { PocketCapShellController, ShellSnapshot } from './shellController.ts';

export const SIMULATED_TRANSCRIPT_LABEL = 'Simulated transcript: no live speech recognition' as const;
export const SYNTHETIC_CLOCK_ISO = '2026-11-24T18:05:00Z' as const;
export const SYNTHETIC_ADD_CASH_CENTS = 20000 as const;
const STALE_CLOCK_ADVANCE_MS = 3 * 24 * 3600 * 1000;

export interface CheckoutFixturePhrase {
  readonly id: string;
  readonly label: string;
  readonly transcript: string;
}

/** Labeled fixture phrases (simulated speech, not recognized audio). */
export const CHECKOUT_FIXTURE_PHRASES: readonly CheckoutFixturePhrase[] = [
  { id: 'no', label: 'Headphones €150 (expect NO)', transcript: 'Headphones for 150 euros' },
  { id: 'yes', label: 'Groceries €18.50 (expect YES)', transcript: 'Groceries eighteen fifty euros' },
  { id: 'clarify', label: 'Missing category (expect CLARIFY)', transcript: '35 euros' },
];

export type SyntheticChange = 'ADD_CASH' | 'GO_STALE' | 'RESET';
export type SaveStatus = 'NONE' | WishlistSaveResult['status'];
export type RecheckStatus = 'NONE' | WishlistRecheckResult['status'];

export interface CheckoutView {
  readonly inputLabel: typeof SIMULATED_TRANSCRIPT_LABEL;
  readonly dataMode: DataMode;
  readonly transcript: string | null;
  readonly inputSource: 'typed' | 'fixture' | null;
  /** Result being displayed; `kind` says whether it came from a checkout or a recheck. */
  readonly result: null | {
    readonly kind: 'CHECKOUT' | 'RECHECK';
    readonly decision: VerdictDecision;
    readonly amountCents: number | null;
    readonly amountText: string | null;
    readonly categoryId: string | null;
    readonly detailText: string;
  };
  readonly canSave: boolean;
  readonly saveStatus: SaveStatus;
  readonly savedItem: WishlistItem | null;
  readonly savedCount: number;
  readonly canRecheck: boolean;
  readonly recheckStatus: RecheckStatus;
  readonly syntheticState: {
    readonly snapshotId: string;
    readonly addedCashCents: number;
    readonly stale: boolean;
    readonly clockIso: string;
    readonly description: string;
  };
  readonly notice: string;
}

function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function eur(cents: number): string {
  return formatEurCentsPlain(Math.abs(cents));
}

function titleCase(id: string): string {
  return id.length === 0 ? id : id.charAt(0).toUpperCase() + id.slice(1);
}

/** Short (<= ~30 char) glasses reason line built only from verified facts. */
function shortReason(outcome: CheckoutOutcome): string {
  const f = outcome.facts;
  if (!f) {
    return 'Say amount + what it is for';
  }
  switch (f.reasonCode) {
    case 'WITHIN_SAFE_SPEND':
      return `Leaves ${eur(f.safeAfterCents)} safe`;
    case 'GOAL_AT_RISK':
      return `Goal ${eur(f.goalImpactCents)} short`;
    case 'EXISTING_SHORTFALL_WORSENED':
      return `Shortfall -> ${eur(f.projectedShortfallCents)}`;
    case 'NEW_SHORTFALL':
      return `${eur(f.projectedShortfallCents)} short pre-payday`;
    case 'CATEGORY_CAP_EXCEEDED':
      return 'Over category limit';
    case 'AMBIGUOUS_INPUT':
      return 'Category unclear';
    case 'UNCERTAIN_DATA':
      return 'Data uncertain: refresh first';
  }
}

export interface CheckoutSessionOptions {
  readonly snapshot?: BudgetSnapshot;
  readonly clockIso?: string;
}

export class PocketCapCheckoutSession {
  private readonly baseSnapshot: BudgetSnapshot;
  private readonly baseClockMs: number;
  private snapshot: BudgetSnapshot;
  private clockMs: number;
  private addedCashCents = 0;
  private stale = false;

  private readonly wishlist = new WishlistStore();
  private readonly listeners = new Set<(view: CheckoutView) => void>();
  private unsubHub: (() => void) | null = null;
  private unsubShell: (() => void) | null = null;

  private transcript: string | null = null;
  private inputSource: 'typed' | 'fixture' | null = null;
  private shown: {
    kind: 'CHECKOUT' | 'RECHECK';
    outcome: CheckoutOutcome;
  } | null = null;
  /** Bumped whenever `shown` is replaced; late render completions of older results are ignored. */
  private shownSeq = 0;
  /** `snapshotId|clock` the shown checkout was evaluated against; a synthetic change makes it stale. */
  private shownStateKey: string | null = null;
  /** The lens card confirmed on the glasses for `shown`; null while pending, dropped or superseded. */
  private presentedCard: G2CardViewModel | null = null;
  private readonly savedByRequest = new Map<string, string>();
  private saveStatus: SaveStatus = 'NONE';
  private savedItem: WishlistItem | null = null;
  private recheckStatus: RecheckStatus = 'NONE';
  private notice = 'Enter or pick a simulated transcript to check a purchase.';

  constructor(
    private readonly controller: PocketCapShellController,
    options: CheckoutSessionOptions = {},
  ) {
    this.baseSnapshot = options.snapshot ?? SYNTHETIC_SESSION_SNAPSHOT;
    this.snapshot = this.baseSnapshot;
    this.baseClockMs = Date.parse(options.clockIso ?? SYNTHETIC_CLOCK_ISO);
    this.clockMs = this.baseClockMs;
  }

  /**
   * Subscribes to glasses tap (CLICK) events for one-tap Save and mirrors shell state changes
   * into the view. MUST be called only after `controller.boot()` has connected the bridge
   * (the production SDK adapter throws before connect); use `startCheckoutShell`.
   */
  attach(): void {
    this.unsubHub?.();
    this.unsubShell?.();
    this.unsubHub = this.controller.getAdapter().onEvenHubEvent((event: EvenHubEvent) => {
      const type = event.sysEvent?.eventType ?? event.textEvent?.eventType;
      if (type === OsEventTypeList.CLICK_EVENT) {
        // Lens taps only save the active, unsaved NO card; anything else is ignored silently.
        if (this.canSave() && this.saveStatus !== 'SAVED' && this.saveStatus !== 'DUPLICATE') {
          void this.save();
        }
      }
    });
    this.unsubShell = this.controller.subscribe(() => this.emit());
  }

  detach(): void {
    this.unsubHub?.();
    this.unsubShell?.();
    this.unsubHub = null;
    this.unsubShell = null;
    this.listeners.clear();
  }

  subscribe(listener: (view: CheckoutView) => void): () => void {
    this.listeners.add(listener);
    listener(this.getView());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private nowIso(): string {
    return new Date(this.clockMs).toISOString().replace('.000Z', 'Z');
  }

  getView(): CheckoutView {
    const shown = this.shown;
    const v = shown?.outcome.verdict;
    const descParts: string[] = [];
    if (this.addedCashCents > 0) descParts.push(`+${eur(this.addedCashCents)} synthetic cash`);
    if (this.stale) descParts.push('data stale (+3 days)');
    return {
      inputLabel: SIMULATED_TRANSCRIPT_LABEL,
      dataMode: this.snapshot.dataMode,
      transcript: this.transcript,
      inputSource: this.inputSource,
      result: shown
        ? {
            kind: shown.kind,
            decision: shown.outcome.decision,
            amountCents: v ? v.amountCents : null,
            amountText: v ? eur(v.amountCents) : null,
            categoryId: v ? v.categoryId : null,
            detailText: shown.outcome.templateText,
          }
        : null,
      canSave: this.canSave(),
      saveStatus: this.saveStatus,
      savedItem: this.savedItem,
      savedCount: this.wishlist.list().length,
      canRecheck: this.savedItem !== null,
      recheckStatus: this.recheckStatus,
      syntheticState: {
        snapshotId: this.snapshot.snapshotId,
        addedCashCents: this.addedCashCents,
        stale: this.stale,
        clockIso: this.nowIso(),
        description: descParts.length > 0 ? descParts.join(', ') : 'baseline synthetic session',
      },
      notice: this.notice,
    };
  }

  /**
   * Save is allowed only for the NO checkout card that is currently active on the lens:
   * confirmed presented, still the shell's card, shell in CHECKOUT, and evaluated against the
   * current synthetic state.
   */
  private canSave(): boolean {
    const shown = this.shown;
    if (
      !shown ||
      shown.kind !== 'CHECKOUT' ||
      shown.outcome.decision !== 'NO' ||
      !shown.outcome.saveForLaterEligible ||
      this.presentedCard === null ||
      this.shownStateKey !== this.stateKey()
    ) {
      return false;
    }
    const snap = this.controller.getSnapshot();
    return snap.state === 'CHECKOUT' && snap.card === this.presentedCard;
  }

  private stateKey(): string {
    return `${this.snapshot.snapshotId}|${this.nowIso()}`;
  }

  private emit(): void {
    const view = this.getView();
    for (const l of this.listeners) l(view);
  }

  private async render(
    outcome: CheckoutOutcome,
    hint: string,
    categoryLabel?: string,
  ): Promise<boolean> {
    const v = outcome.verdict;
    const card = buildG2CardViewModel({
      locale: 'en',
      dataMode: this.snapshot.dataMode,
      ...(v
        ? {
            verdict: outcome.decision,
            amountCents: v.amountCents,
            categoryLabel: categoryLabel ?? titleCase(v.categoryId),
          }
        : { categoryLabel: LOCALE_METADATA.en.verdictLabels[outcome.decision] }),
      reasonLine: shortReason(outcome),
      actionHint: hint,
    });
    const seq = this.shownSeq;
    const ok = await this.controller.presentCard(card, 'CHECKOUT');
    if (seq === this.shownSeq) {
      this.presentedCard = ok ? card : null;
    }
    return ok;
  }

  /** Runs a SIMULATED transcript through the deterministic checkout and renders the result. */
  async submitTranscript(
    transcript: string,
    source: 'typed' | 'fixture' = 'typed',
  ): Promise<CheckoutView> {
    const text = transcript.trim();
    this.transcript = text;
    this.inputSource = source;
    this.saveStatus = 'NONE';
    this.recheckStatus = 'NONE';
    // The same phrase on the same state maps to the same request, so a repeated checkout
    // can never create a second wishlist item.
    const requestId = `m3-${fnv1a(`${this.snapshot.snapshotId}|${this.nowIso()}|${text.toLowerCase()}`)}`;
    const outcome = runCheckout(this.snapshot, {
      transcript: text,
      requestId,
      nowIso: this.nowIso(),
      locale: 'en',
    });
    this.shown = { kind: 'CHECKOUT', outcome };
    this.shownSeq += 1;
    this.shownStateKey = this.stateKey();
    this.presentedCard = null;
    const existing = this.savedByRequest.get(requestId);
    if (existing && outcome.decision === 'NO') {
      this.savedItem = this.wishlist.list().find((i) => i.itemId === existing) ?? null;
      this.saveStatus = 'DUPLICATE';
    }
    this.notice =
      outcome.decision === 'NO'
        ? existing
          ? 'Already saved for later. Nothing was spent.'
          : 'Checkout is read-only: nothing was spent. You may Save for later.'
        : 'Checkout is read-only: nothing was spent.';
    const mySeq = this.shownSeq;
    const presented = await this.render(
      outcome,
      outcome.decision === 'NO'
        ? existing
          ? 'Saved · simulated input'
          : 'Tap: Save · simulated input'
        : 'Simulated input · no STT',
    );
    if (!presented && mySeq === this.shownSeq) {
      this.notice =
        'Result not shown on the glasses (capture active or superseded). Save is unavailable; run the check again.';
    }
    this.emit();
    return this.getView();
  }

  /** Explicit one-tap Save for later. Only an actual NO checkout result is saved; idempotent. */
  async save(): Promise<CheckoutView> {
    const shown = this.shown;
    if (!shown || !this.canSave()) {
      this.notice =
        shown && shown.kind === 'CHECKOUT' && shown.outcome.decision === 'NO'
          ? 'This NO result is no longer the active card. Run the check again to save it.'
          : 'Save for later is only available after a NO result.';
      this.emit();
      return this.getView();
    }
    const result = this.wishlist.save(shown.outcome, { nowIso: this.nowIso() });
    this.saveStatus = result.status;
    if (result.status === 'SAVED' || result.status === 'DUPLICATE') {
      this.savedItem = result.item;
      this.savedByRequest.set(shown.outcome.requestId, result.item.itemId);
      const what = `${eur(result.item.amountCents)} ${titleCase(result.item.categoryId)}`;
      this.notice =
        result.status === 'SAVED'
          ? `Saved for later: ${what}. Nothing was spent.`
          : `Already saved for later: ${what}. No duplicate created.`;
      await this.render(shown.outcome, 'Saved · simulated input');
    } else {
      this.notice = 'Could not save: this result is not eligible.';
    }
    this.emit();
    return this.getView();
  }

  /** Explicit synthetic state change. Does NOT re-evaluate anything; use Recheck for that. */
  applySyntheticChange(change: SyntheticChange): CheckoutView {
    if (change === 'ADD_CASH') {
      this.addedCashCents += SYNTHETIC_ADD_CASH_CENTS;
    } else if (change === 'GO_STALE') {
      this.stale = true;
      this.clockMs = this.baseClockMs + STALE_CLOCK_ADVANCE_MS;
    } else {
      this.addedCashCents = 0;
      this.stale = false;
      this.clockMs = this.baseClockMs;
    }
    this.snapshot = this.deriveSnapshot();
    this.notice =
      this.savedItem !== null
        ? 'Synthetic state changed. Press Recheck to re-evaluate the saved item.'
        : 'Synthetic state changed. Run a checkout to see the effect.';
    this.emit();
    return this.getView();
  }

  private deriveSnapshot(): BudgetSnapshot {
    if (this.addedCashCents === 0) {
      return this.baseSnapshot;
    }
    const added = this.addedCashCents;
    let applied = false;
    const accounts = this.baseSnapshot.accounts.map((a) => {
      if (!applied && a.type === 'CASH_EUR') {
        applied = true;
        return { ...a, balanceCents: a.balanceCents + added };
      }
      return a;
    });
    return {
      ...this.baseSnapshot,
      snapshotId: `${this.baseSnapshot.snapshotId}+cash${added}`,
      accounts,
    };
  }

  /** Read-only re-evaluation of the saved item against the current synthetic state. */
  async recheck(): Promise<CheckoutView> {
    const item = this.savedItem;
    if (!item) {
      this.notice = 'Nothing saved yet: Recheck needs a saved item.';
      this.emit();
      return this.getView();
    }
    const result = this.wishlist.recheck(item.itemId, this.snapshot, { nowIso: this.nowIso() });
    this.recheckStatus = result.status;
    if (result.status === 'NOT_FOUND') {
      this.notice = 'Saved item not found.';
      this.emit();
      return this.getView();
    }
    this.savedItem = result.item;
    this.shown = { kind: 'RECHECK', outcome: result.outcome };
    this.shownSeq += 1;
    this.shownStateKey = null;
    this.presentedCard = null;
    this.notice =
      result.status === 'UNCHANGED'
        ? 'Recheck: nothing changed since the last check. Read-only; nothing bought.'
        : `Recheck: now ${result.outcome.decision}. Read-only; the item stays saved and nothing was bought.`;
    await this.render(result.outcome, 'Recheck · read-only', titleCase(result.item.categoryId));
    this.emit();
    return this.getView();
  }
}

/**
 * Production initialization order: boot (connect the bridge, register shell listeners, create
 * the startup page) FIRST, and only then attach the checkout session's SDK event listener.
 * The real Even Hub adapter throws on `onEvenHubEvent` before `connect()`; on a boot error
 * nothing is attached and the shell snapshot carries the error.
 */
export async function startCheckoutShell(
  controller: PocketCapShellController,
  session: PocketCapCheckoutSession,
): Promise<ShellSnapshot> {
  const snap = await controller.boot();
  if (snap.state !== 'ERROR') {
    session.attach();
  }
  return snap;
}
