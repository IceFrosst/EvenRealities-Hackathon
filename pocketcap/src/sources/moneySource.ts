/**
 * The ether.fi money source as the UI sees it: availability, connect / refresh / disconnect and one
 * status object. It applies a successful balance read to a target (the shared session state) and
 * removes it again on disconnect. It also loads this month's card transactions after connecting and
 * on Refresh, and applies only their per-category TOTALS to the target. Transactions and merchant
 * names stay in memory here (for the Spending list) and go nowhere else. No storage and no network
 * of its own: everything goes through the injected EtherfiConnector (src/sources/etherfi.ts).
 */
import type { CallbackParams, EtherfiConnector, EtherfiFailure, LiveBalance } from './etherfi.ts';
import { buildCardSpending, monthRange, type CardSpending } from './etherfiSpending.ts';

export type LiveSourcePhase = 'checking' | 'unavailable' | 'available' | 'connecting' | 'connected';

/** Card spending state: none yet, loading, ready, balances-only grant, or failed. */
export type SpendingPhase = 'none' | 'loading' | 'ready' | 'not_shared' | 'error';

export interface LiveSourceStatus {
  readonly phase: LiveSourcePhase;
  /** The labelled sample account (preview builds), never a real ether.fi account. */
  readonly sample: boolean;
  /** fetchedAt of the balance in use (null when none is applied). */
  readonly updatedAtIso: string | null;
  readonly refreshing: boolean;
  /** The last failure, as one plain sentence; null when the last action worked. */
  readonly message: string | null;
  /** True while a token is held in memory, so Refresh can read again without signing in. */
  readonly canRefresh: boolean;
  readonly tradingPositionsIncluded: boolean;
  readonly spending: SpendingPhase;
  /** One plain sentence about card spending (not shared, failed); null otherwise. */
  readonly spendingMessage: string | null;
}

/** What the first run and Settings > Money source use. */
export interface LiveSourceUi {
  status(): LiveSourceStatus;
  onChange(listener: (status: LiveSourceStatus) => void): () => void;
  connect(): void;
  refresh(): void;
  disconnect(): void;
  /** This month's card spending (in memory), or null. */
  cardSpending?(): CardSpending | null;
  /** "14:05" today, otherwise "24 Nov, 14:05". */
  formatUpdated(iso: string): string;
}

/** Where a balance read lands (SyntheticSessionState.setLiveBank in the app). */
export interface LiveBankTarget {
  setLiveBank(live: { readonly ownCents: number; readonly fetchedAtIso: string; readonly sample: boolean } | null): unknown;
  /** Per-category totals only (never transactions or merchants). Optional so a plain balance target still works. */
  setLiveSpending?(byCategory: Readonly<Record<string, number>> | null): unknown;
}

export interface EtherfiSourceOptions {
  readonly now?: () => number;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

export function formatUpdated(iso: string, nowMs: number): string {
  const d = new Date(iso);
  const n = new Date(nowMs);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const sameDay = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  return sameDay ? time : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${time}`;
}

export class EtherfiSource implements LiveSourceUi {
  private phase: LiveSourcePhase;
  private live: LiveBalance | null = null;
  private refreshing = false;
  private message: string | null = null;
  private spendingPhase: SpendingPhase = 'none';
  private spendingMessage: string | null = null;
  private card: CardSpending | null = null;
  private renewTimer: unknown = null;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private readonly listeners = new Set<(s: LiveSourceStatus) => void>();
  private readonly now: () => number;

  constructor(
    private readonly connector: EtherfiConnector,
    private readonly target: LiveBankTarget,
    options: EtherfiSourceOptions = {},
  ) {
    this.now = options.now ?? (() => Date.now());
    this.setTimer = options.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.clearTimer = options.clearTimer ?? ((h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>));
    this.phase = connector.sample ? 'available' : 'checking';
  }

  /** Probes the Two Cents server once (the sample account needs none). */
  async start(): Promise<void> {
    if (this.phase !== 'checking') return;
    const ok = await this.connector.probe();
    if (this.phase !== 'checking') return;
    this.set({ phase: ok ? 'available' : 'unavailable' });
  }

  /** True when the app can sign back in on its own (a refresh token was kept from an earlier launch). */
  canResume(): boolean {
    return this.connector.hasStoredConnection();
  }

  /**
   * App start with a kept sign-in: refresh the access token (the rotated refresh token is kept by
   * the connector), then read the balance and card spending. `token_rejected` has already deleted
   * the stored connection and shows Reconnect; a transient failure keeps it so Retry can resume.
   */
  async resume(): Promise<void> {
    if (this.phase === 'connecting' || this.phase === 'connected') return;
    this.set({ phase: 'connecting', message: null });
    const r = await this.connector.resume();
    if (!r.ok) return this.failConnect(r.failure, r.failure.kind !== 'reconnect');
    await this.read(true, true);
  }

  /** Back from ether.fi: finish the sign-in, then read the balance once. */
  async handleCallback(params: CallbackParams): Promise<void> {
    this.set({ phase: 'connecting', message: null });
    const r = await this.connector.completeCallback(params);
    if (!r.ok) return this.failConnect(r.failure);
    await this.read(true);
  }

  status(): LiveSourceStatus {
    return {
      phase: this.phase,
      sample: this.connector.sample,
      updatedAtIso: this.live?.fetchedAtIso ?? null,
      refreshing: this.refreshing,
      message: this.message,
      canRefresh: this.connector.hasToken(),
      tradingPositionsIncluded: this.live?.tradingPositionsIncluded ?? false,
      spending: this.spendingPhase,
      spendingMessage: this.spendingMessage,
    };
  }

  cardSpending(): CardSpending | null {
    return this.card;
  }

  onChange(listener: (s: LiveSourceStatus) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  formatUpdated(iso: string): string {
    return formatUpdated(iso, this.now());
  }

  connect(): void {
    if (this.phase === 'checking' || this.phase === 'unavailable' || this.phase === 'connecting' || this.refreshing) return;
    const wasConnected = this.phase === 'connected';
    this.set({ phase: 'connecting', message: null });
    // A kept sign-in is tried first; only when ether.fi refuses it does the full sign-in start.
    if (!wasConnected && this.connector.hasStoredConnection()) {
      void this.connector.resume().then(async (r) => {
        if (r.ok) return this.read(true, true);
        if (r.failure.kind !== 'reconnect') return this.failConnect(r.failure, true);
        return this.beginSignIn(false);
      });
      return;
    }
    this.beginSignIn(wasConnected);
  }

  private beginSignIn(wasConnected: boolean): void {
    void this.connector.begin().then(async (r) => {
      if (!r.ok) {
        if (wasConnected && this.live) this.set({ phase: 'connected', message: r.failure.message });
        else this.failConnect(r.failure);
        return;
      }
      // 'redirect': the page is leaving for ether.fi; the callback continues on return.
      if (r.value === 'connected') await this.read(true);
    });
  }

  refresh(): void {
    if (this.phase !== 'connected' || this.refreshing) return;
    this.set({ refreshing: true, message: null });
    void this.read(false);
  }

  disconnect(): void {
    this.connector.disconnect();
    this.clearLive();
    this.refreshing = false;
    this.set({ phase: 'available', message: null });
  }

  // ------------------------------------------------------------------ internals

  private clearLive(): void {
    this.live = null;
    this.card = null;
    this.spendingPhase = 'none';
    this.spendingMessage = null;
    this.cancelRenewal();
    this.target.setLiveSpending?.(null);
    this.target.setLiveBank(null);
  }

  private async read(initial: boolean, keepOnTransient = false): Promise<void> {
    const r = await this.connector.readBalance();
    if (r.ok) {
      this.live = r.value;
      this.target.setLiveBank({ ownCents: r.value.ownCents, fetchedAtIso: r.value.fetchedAtIso, sample: r.value.sample });
      // `refreshing` stays on until card spending has loaded too (Refresh covers both).
      this.set({ phase: 'connected', message: null });
      this.scheduleRenewal();
      await this.loadSpending();
      return;
    }
    if (initial) {
      this.failConnect(r.failure, keepOnTransient && r.failure.kind !== 'reconnect' && r.failure.kind !== 'currency' && r.failure.kind !== 'scope');
      return;
    }
    // A failed refresh keeps the last balance and its time, so freshness keeps ageing it honestly.
    // A non-euro account can never be used: drop it entirely.
    if (r.failure.kind === 'currency') {
      this.connector.disconnect();
      this.clearLive();
      this.set({ phase: 'available', refreshing: false, message: r.failure.message });
      return;
    }
    this.set({ refreshing: false, message: r.failure.message });
  }

  /** This month's card transactions -> per-category totals for the budget; the list stays here. */
  private async loadSpending(): Promise<void> {
    this.spendingPhase = this.card ? this.spendingPhase : 'loading';
    this.set({});
    const range = monthRange(this.now());
    const r = await this.connector.readTransactions({ from: range.from, to: range.to });
    if (this.phase !== 'connected') return; // disconnected meanwhile: nothing to apply
    if (r.ok) {
      const card = buildCardSpending(r.value.transactions, {
        monthKey: range.monthKey,
        sample: this.connector.sample,
        incomplete: r.value.incomplete,
        unreadable: r.value.unreadable,
      });
      this.card = card;
      this.target.setLiveSpending?.(card.byCategory);
      this.spendingPhase = 'ready';
      this.spendingMessage = null;
      this.set({ refreshing: false });
      return;
    }
    if (r.failure.kind === 'spending_scope') {
      // A balances-only grant: the balance stays, card spending is not shared.
      this.card = null;
      this.target.setLiveSpending?.(null);
      this.spendingPhase = 'not_shared';
      this.spendingMessage = r.failure.message;
      this.set({ refreshing: false });
      return;
    }
    // Anything else keeps the balance and the last card spending (if any), and says what happened.
    this.spendingPhase = this.card ? 'ready' : 'error';
    this.spendingMessage = r.failure.message;
    this.set({ refreshing: false });
  }

  private scheduleRenewal(): void {
    this.cancelRenewal();
    const ms = this.connector.msUntilRenewal();
    if (ms === null) return;
    this.renewTimer = this.setTimer(() => {
      this.renewTimer = null;
      void this.connector.renew().then((r) => {
        if (r.ok) this.scheduleRenewal();
        else if (r.failure.kind === 'reconnect') this.sessionEnded(r.failure);
        else this.renewTimer = this.setTimer(() => this.scheduleRenewal(), 60_000); // transient: try again shortly
      });
    }, Math.min(ms, 2_000_000_000));
  }

  private cancelRenewal(): void {
    if (this.renewTimer !== null) this.clearTimer(this.renewTimer);
    this.renewTimer = null;
  }

  /** ether.fi refused the kept sign-in while connected: keep what is shown, ask to reconnect. */
  private sessionEnded(failure: EtherfiFailure): void {
    this.set({ message: failure.message });
  }

  private failConnect(failure: EtherfiFailure, keepConnection = false): void {
    if (keepConnection) this.connector.pause();
    else this.connector.disconnect();
    this.clearLive();
    this.set({ phase: 'available', refreshing: false, message: failure.message });
  }

  private set(patch: { phase?: LiveSourcePhase; refreshing?: boolean; message?: string | null }): void {
    if (patch.phase !== undefined) this.phase = patch.phase;
    if (patch.refreshing !== undefined) this.refreshing = patch.refreshing;
    if (patch.message !== undefined) this.message = patch.message;
    const s = this.status();
    for (const l of [...this.listeners]) l(s);
  }
}
