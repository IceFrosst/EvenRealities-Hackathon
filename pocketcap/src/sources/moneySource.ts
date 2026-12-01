import { ownedBank } from './ownedBank.ts';
/**
 * The ether.fi money source as the UI sees it: availability, connect / refresh / disconnect and one
 * status object. It applies a successful balance read to a target (the shared session state) and
 * removes it again on disconnect. It also loads this month's card transactions after connecting and
 * on Refresh, and applies only their per-category TOTALS to the target. Transactions and merchant
 * names stay in memory here (for the Spending list) and go nowhere else. No storage and no network
 * of its own: everything goes through the injected EtherfiConnector (src/sources/etherfi.ts).
 */
import type { SupportedCurrency } from '../contracts/money.ts';
import { FxError, convertDecimalToHomeMinor, isFxStale, type FxRates } from '../fx/convert.ts';
import { MESSAGES, type CallbackParams, type EtherfiConnector, type EtherfiFailure, type LiveBalance } from './etherfi.ts';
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
  /** Currency the connected account reports (EUR/USD/GBP/USDC/USDT), or null when nothing is connected. */
  readonly sourceCurrency: string | null;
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
  /** The profile's home currency (default EUR when a plain target does not say). */
  homeCurrency?(): SupportedCurrency;
  /** `ownCents` is already converted to the home currency (`currency`); see SyntheticSessionState.setLiveBank. */
  setLiveBank(
    live: {
      readonly ownCents: number;
      readonly fetchedAtIso: string;
      readonly sample: boolean;
      readonly currency?: SupportedCurrency;
      readonly convertedFrom?: string | null;
      readonly fxPublishedAtIso?: string | null;
      readonly fxAsOfDate?: string | null;
      readonly fxMissing?: boolean;
    } | null,
  ): unknown;
  /** Per-category totals only (never transactions or merchants). Optional so a plain balance target still works. */
  setLiveSpending?(byCategory: Readonly<Record<string, number>> | null): unknown;
}

export interface EtherfiSourceOptions {
  readonly now?: () => number;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
  /** Gets the ECB rates (GET /v1/fx/rates); called only when a source currency differs from the home currency. */
  readonly fetchFxRates?: () => Promise<FxRates | null>;
}

/** Said when a handoff answer cannot be used (the existing generic ether.fi failure sentence). */
const HANDOFF_UNUSABLE = MESSAGES.invalid;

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
  private readonly fetchRates: () => Promise<FxRates | null>;
  /** The rates last fetched (kept only in memory; never persisted). */
  private rates: FxRates | null = null;
  /** Increments per balance read: an older read or spending load that finishes late must not apply anything. */
  private gen = 0;

  private readonly target: ReturnType<typeof ownedBank>;
  constructor(
    private readonly connector: EtherfiConnector,
    target: LiveBankTarget,
    options: EtherfiSourceOptions = {},
  ) {
    this.target = ownedBank(target);
    this.now = options.now ?? (() => Date.now());
    this.fetchRates = options.fetchFxRates ?? (async () => null);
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
    this.target.claim();
    this.set({ phase: 'connecting', message: null });
    const gen = this.gen;
    const r = await this.connector.resume();
    if (gen !== this.gen) return;
    if (!r.ok) return this.failConnect(r.failure, r.failure.kind !== 'reconnect');
    await this.read(true, true);
  }

  /** Back from ether.fi: finish the sign-in, then read the balance once. */
  async handleCallback(params: CallbackParams): Promise<void> {
    this.target.claim();
    this.set({ phase: 'connecting', message: null });
    const gen = this.gen;
    const r = await this.connector.completeCallback(params);
    if (gen !== this.gen) return;
    if (!r.ok) return this.failConnect(r.failure);
    await this.read(true);
  }

  /**
   * Even Hub package: the sign-in handoff was approved and claimed. Finishes like `handleCallback` (keeps the connection,
   * reads the balance once). Resolves null when the account is connected, otherwise the one sentence to show.
   */
  async handleHandoff(tokens: unknown): Promise<string | null> {
    this.target.claim();
    this.set({ phase: 'connecting', message: null });
    const gen = this.gen;
    const outcome = (): string | null => (this.phase === 'connected' ? null : (this.message ?? HANDOFF_UNUSABLE));
    const r = this.connector.completeHandoff
      ? await this.connector.completeHandoff(tokens)
      : ({ ok: false, failure: { kind: 'invalid', message: HANDOFF_UNUSABLE } } as const);
    if (gen !== this.gen) return outcome(); // superseded (disconnected meanwhile): say what is true now
    if (!r.ok) {
      this.failConnect(r.failure);
      return r.failure.message;
    }
    await this.read(true);
    return outcome();
  }

  /**
   * Even Hub package: a sign-in handoff ended without a sign-in (`message` null: the person cancelled; otherwise the
   * sentence to show). Only acts while this source is still waiting for that sign-in.
   */
  endHandoff(message: string | null): void {
    if (this.phase !== 'connecting') return;
    // A reconnect that did not happen keeps the balance already shown, exactly as a failed sign-in start does.
    this.set({ phase: this.live ? 'connected' : 'available', refreshing: false, message });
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
      sourceCurrency: this.live?.currency ?? null,
      spending: this.spendingPhase,
      spendingMessage: this.spendingMessage,
    };
  }

  ownsBank(): boolean { return this.target.owns(); }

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
    this.target.claim();
    const wasConnected = this.phase === 'connected';
    this.set({ phase: 'connecting', message: null });
    // A kept sign-in is tried first; only when ether.fi refuses it does the full sign-in start.
    if (!wasConnected && this.connector.hasStoredConnection()) {
      const gen = this.gen;
      void this.connector.resume().then(async (r) => {
        if (gen !== this.gen) return;
        if (r.ok) return this.read(true, true);
        if (r.failure.kind !== 'reconnect') return this.failConnect(r.failure, true);
        return this.beginSignIn(false);
      });
      return;
    }
    this.beginSignIn(wasConnected);
  }

  private beginSignIn(wasConnected: boolean): void {
    const gen = this.gen;
    void this.connector.begin().then(async (r) => {
      if (gen !== this.gen) return;
      if (!r.ok) {
        if (wasConnected && this.live) this.set({ phase: 'connected', message: r.failure.message });
        else this.failConnect(r.failure);
        return;
      }
      // 'redirect': the page is leaving for ether.fi; the callback continues on return.
      // 'handoff' (Even Hub package): the panel is showing; handleHandoff or endHandoff continues.
      if (r.value === 'connected') await this.read(true);
    });
  }

  refresh(): void {
    if (this.phase !== 'connected' || this.refreshing) return;
    this.set({ refreshing: true, message: null });
    void this.read(false);
  }

  disconnect(): void {
    // Withdrawal must not activate an inactive source or take another source's bank.
    this.connector.disconnect();
    this.clearLive();
    this.refreshing = false;
    this.set({ phase: 'available', message: null });
  }

  // ------------------------------------------------------------------ internals

  private clearLive(): void {
    this.gen += 1;
    this.live = null;
    this.card = null;
    this.spendingPhase = 'none';
    this.spendingMessage = null;
    this.cancelRenewal();
    this.target.setLiveSpending?.(null);
    this.target.setLiveBank(null);
  }

  private async read(initial: boolean, keepOnTransient = false): Promise<void> {
    const gen = ++this.gen;
    const r = await this.connector.readBalance();
    if (gen !== this.gen) return; // superseded (the home currency changed meanwhile)
    if (r.ok) {
      this.live = r.value;
      if (!(await this.applyBalance(r.value, gen))) return;
      // `refreshing` stays on until card spending has loaded too (Refresh covers both).
      this.set({ phase: 'connected', message: null });
      this.scheduleRenewal();
      await this.loadSpending(gen);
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

  private home(): SupportedCurrency {
    return this.target.homeCurrency?.() ?? 'EUR';
  }

  /** Fresh rates, or null when they cannot be fetched or are older than 96 h (callers fail closed). */
  private async freshRates(): Promise<FxRates | null> {
    if (this.rates !== null && !isFxStale(this.rates.publishedAtIso, this.now()) && this.now() - Date.parse(this.rates.fetchedAtIso) < 60 * 60 * 1000) {
      return this.rates;
    }
    let r: FxRates | null = null;
    try {
      r = await this.fetchRates();
    } catch {
      r = null;
    }
    this.rates = r !== null && !isFxStale(r.publishedAtIso, this.now()) ? r : null;
    return this.rates;
  }

  /**
   * own money (exact, source currency) -> home currency, ASSET mode (2% safe margin when the currency
   * differs), then into the session state. Rates are fetched only when the currencies differ; missing
   * or stale rates apply no usable figure and make every answer ask for a refresh (never a YES).
   */
  private async applyBalance(live: LiveBalance, gen: number): Promise<boolean> {
    const home = this.home();
    const base = { fetchedAtIso: live.fetchedAtIso, sample: live.sample, currency: home } as const;
    if (live.currency === home) {
      this.target.setLiveBank({ ...base, ownCents: convertDecimalToHomeMinor(live.ownDecimal1e18, live.currency, home, null, 'ASSET') });
      return true;
    }
    const rates = await this.freshRates();
    if (gen !== this.gen) return false;
    if (rates === null) {
      this.target.setLiveBank({ ...base, ownCents: 0, convertedFrom: live.currency, fxMissing: true });
      return true;
    }
    try {
      const ownCents = convertDecimalToHomeMinor(live.ownDecimal1e18, live.currency, home, rates, 'ASSET');
      this.target.setLiveBank({ ...base, ownCents, convertedFrom: live.currency, fxPublishedAtIso: rates.publishedAtIso, fxAsOfDate: rates.asOfDate });
    } catch (e) {
      if (!(e instanceof FxError)) throw e;
      this.target.setLiveBank({ ...base, ownCents: 0, convertedFrom: live.currency, fxMissing: true });
    }
    return true;
  }

  /**
   * The home currency changed (first run): convert the balance and card spending again into it.
   * Re-reads the balance and spending like Refresh, so nothing is shown in the old currency.
   */
  rehome(): void {
    if (this.phase !== 'connected' || this.refreshing) return;
    this.set({ refreshing: true, message: null });
    void this.read(false);
  }

  /** This month's card transactions -> per-category totals for the budget; the list stays here. */
  private async loadSpending(gen: number): Promise<void> {
    this.spendingPhase = this.card ? this.spendingPhase : 'loading';
    this.set({});
    const range = monthRange(this.now());
    const r = await this.connector.readTransactions({ from: range.from, to: range.to });
    if (this.phase !== 'connected' || gen !== this.gen) return; // disconnected meanwhile: nothing to apply
    if (r.ok) {
      const home = this.home();
      // Rates are needed only when some spend is in another currency than the home currency.
      const needsFx = r.value.transactions.some((t) => {
        const local = t.localAmount !== undefined && t.localCurrency?.toUpperCase() === home;
        return !local && t.currency.toUpperCase() !== home;
      });
      const rates = needsFx ? await this.freshRates() : null;
      if (this.phase !== 'connected' || gen !== this.gen) return;
      const card = buildCardSpending(r.value.transactions, {
        monthKey: range.monthKey,
        homeCurrency: home,
        fxRates: rates,
        sample: this.connector.sample,
        incomplete: r.value.incomplete,
        unreadable: r.value.unreadable,
      });
      this.card = card;
      this.target.setLiveSpending?.(card.byCategory);
      // Converted spend is only as good as its rate: a missing rate makes answers ask for a refresh.
      if (card.convertedFrom !== null || card.fxMissing) await this.stampSpendingFx(card, rates);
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

  /** Records the rate the converted card spend used (or its absence) on the live balance so it ages with it. */
  private async stampSpendingFx(card: CardSpending, rates: FxRates | null): Promise<void> {
    const live = this.live;
    if (live === null) return;
    const home = this.home();
    // Re-apply the balance with the spend's rate stamp when the balance itself needed none.
    if (live.currency !== home) return; // balance conversion already carries the (same) rate stamp
    const own = convertDecimalToHomeMinor(live.ownDecimal1e18, live.currency, home, null, 'ASSET');
    const base = { ownCents: own, fetchedAtIso: live.fetchedAtIso, sample: live.sample, currency: home } as const;
    if (card.fxMissing || rates === null) this.target.setLiveBank({ ...base, fxMissing: true });
    else this.target.setLiveBank({ ...base, fxPublishedAtIso: rates.publishedAtIso, fxAsOfDate: rates.asOfDate });
    // setLiveBank drops live spending; put the totals back.
    this.target.setLiveSpending?.(card.byCategory);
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
