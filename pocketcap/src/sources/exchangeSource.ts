import { ownedBank } from './ownedBank.ts';
/**
 * The exchange/card money source (Bitpanda Card, Coinbase, Bybit Card) as the UI sees it: connect (verify first),
 * refresh, disconnect and one status object. Mirrors EtherfiSource (src/sources/moneySource.ts):
 *
 *  - Connect: refuses to start when this phone cannot keep the credential ENCRYPTED; calls the provider's permissions
 *    check (`verify`) first, so a key that can trade or move money is refused with a clear message; only then is the
 *    credential saved (encrypted, separate field of the app document) and the balance and card spending read.
 *  - Balance -> own money in the home currency (ASSET mode; missing or stale rates -> unusable, answers say REFRESH).
 *  - This month's card transactions -> per-category TOTALS for the budget (settled card spend only). Transactions and
 *    merchant names stay in memory for the Spending list.
 *  - Disconnect deletes the stored credential. A key the provider no longer accepts, or that is no longer read-only,
 *    is deleted as well.
 *
 * Network, signing and storage are injected. Nothing here talks to a model, and no balance or transaction is stored.
 */
import type { SupportedCurrency } from '../contracts/money.ts';
import { isFxStale, type FxRates } from '../fx/convert.ts';
import { openExchangeSession, EXCHANGE_MESSAGES, type BalancesRead, type ExchangeEnv, type ExchangeFailure, type ExchangeSession } from './exchange.ts';
import { maskCredential, parseExchangeCredential, type ExchangeCredential, type ExchangeProvider } from './exchangeAuth.ts';
import { balancesNeedFx, buildExchangeSpending, spendingNeedsFx, summariseBalances } from './exchangeSpending.ts';
import { monthRange, type CardSpending } from './etherfiSpending.ts';
import { formatUpdated, type LiveBankTarget, type SpendingPhase } from './moneySource.ts';

export type ExchangePhase = 'idle' | 'connecting' | 'connected';

export interface ExchangeStatus {
  readonly phase: ExchangePhase;
  /** The connected provider (or the one being connected); null when none. */
  readonly provider: ExchangeProvider | null;
  /** fetchedAt of the balance in use. */
  readonly updatedAtIso: string | null;
  readonly refreshing: boolean;
  /** The last failure, one plain sentence; null when the last action worked. */
  readonly message: string | null;
  readonly spending: SpendingPhase;
  readonly spendingMessage: string | null;
  /** Counted currency holding the most (suggests the home currency), or null. */
  readonly sourceCurrency: string | null;
  /** Symbols with a balance that is not counted (not fiat or stable money Two Cents can compare). */
  readonly notCounted: readonly string[];
  /** `Key …abcd` for a saved credential, else null. Never the secret. */
  readonly masked: string | null;
  /** A credential is saved on this phone (even when the last read failed). */
  readonly saved: boolean;
}

export interface ExchangeUi {
  status(): ExchangeStatus;
  onChange(listener: (status: ExchangeStatus) => void): () => void;
  /** Verify (read-only), save encrypted, then read. True when connected. */
  connect(cred: ExchangeCredential): Promise<boolean>;
  /** Reads again with the saved credential (app start, or retry after a transient failure). */
  resume(): Promise<void>;
  refresh(): void;
  /** Deletes the stored credential. False when the stored copy could not be deleted (it stays saved). */
  disconnect(): Promise<boolean>;
  rehome(): void;
  cardSpending(): CardSpending | null;
  formatUpdated(iso: string): string;
}

/** Where the credential is kept (the host owns the encrypted write; see AppPersistence.setExchange). */
export interface ExchangeStoreHooks {
  /** False when nothing can be saved encrypted on this phone (then connecting is refused). */
  canSave(): boolean;
  save(cred: ExchangeCredential): Promise<boolean>;
  remove(): Promise<boolean>;
}

export interface ExchangeSourceOptions {
  readonly now?: () => number;
  readonly fetchFxRates?: () => Promise<FxRates | null>;
  /** Test seam: replaces the real session (signing + Worker calls). */
  readonly open?: (cred: ExchangeCredential) => Promise<{ readonly ok: true; readonly value: ExchangeSession } | { readonly ok: false; readonly failure: ExchangeFailure }>;
}

export const DELETE_FAILED_MESSAGE = 'The saved key could not be deleted. It is still saved.';

export class ExchangeSource implements ExchangeUi {
  private phase: ExchangePhase = 'idle';
  private target: ExchangeProvider | null;
  private cred: ExchangeCredential | null;
  private session: ExchangeSession | null = null;
  private refreshing = false;
  private message: string | null = null;
  private spendingPhase: SpendingPhase = 'none';
  private spendingMessage: string | null = null;
  private card: CardSpending | null = null;
  private balance: BalancesRead | null = null;
  private notCounted: readonly string[] = [];
  private sourceCurrency: string | null = null;
  private appliedBank: Parameters<LiveBankTarget['setLiveBank']>[0] = null;
  private rates: FxRates | null = null;
  private gen = 0;
  private readonly listeners = new Set<(s: ExchangeStatus) => void>();
  private readonly now: () => number;
  private readonly fetchRates: () => Promise<FxRates | null>;

  private readonly bank: ReturnType<typeof ownedBank>;
  constructor(
    env: ExchangeEnv,
    bank: LiveBankTarget,
    private readonly hooks: ExchangeStoreHooks,
    stored: ExchangeCredential | null = null,
    options: ExchangeSourceOptions = {},
  ) {
    this.bank = ownedBank(bank);
    this.now = options.now ?? (() => Date.now());
    this.fetchRates = options.fetchFxRates ?? (async () => null);
    this.cred = stored;
    this.target = stored?.provider ?? null;
    this.open = options.open ?? ((c) => openExchangeSession(c, { ...env, now: this.now }));
  }

  private readonly open: NonNullable<ExchangeSourceOptions['open']>;

  /** The provider of the saved credential (for the app start), or null. */
  savedProvider(): ExchangeProvider | null {
    return this.cred?.provider ?? null;
  }

  status(): ExchangeStatus {
    return {
      phase: this.phase,
      provider: this.target,
      updatedAtIso: this.balance?.fetchedAtIso ?? null,
      refreshing: this.refreshing,
      message: this.message,
      spending: this.spendingPhase,
      spendingMessage: this.spendingMessage,
      sourceCurrency: this.sourceCurrency,
      notCounted: this.notCounted,
      masked: this.cred ? maskCredential(this.cred) : null,
      saved: this.cred !== null,
    };
  }

  ownsBank(): boolean { return this.bank.owns(); }

  cardSpending(): CardSpending | null {
    return this.card;
  }

  onChange(listener: (s: ExchangeStatus) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  formatUpdated(iso: string): string {
    return formatUpdated(iso, this.now());
  }

  // ------------------------------------------------------------------ actions

  async connect(input: ExchangeCredential): Promise<boolean> {
    this.bank.claim();
    if (this.phase === 'connecting' || this.refreshing) return false;
    const wasConnected = this.phase === 'connected';
    const cred = parseExchangeCredential(input);
    if (!cred) {
      this.message = EXCHANGE_MESSAGES.bad_key;
      this.set({});
      return false;
    }
    // Credentials are never held unencrypted: without encryption nothing is sent anywhere and nothing is kept.
    if (!this.hooks.canSave()) {
      this.message = EXCHANGE_MESSAGES.cannot_save;
      this.set({});
      return false;
    }
    const previous = this.target;
    this.target = cred.provider;
    this.message = null;
    this.set({ phase: 'connecting' });
    const stop = (failure: ExchangeFailure): false => {
      this.target = wasConnected ? previous : null;
      this.set({ phase: wasConnected ? 'connected' : 'idle', message: failure.message });
      return false;
    };
    const gen = this.gen;
    const opened = await this.open(cred);
    if (gen !== this.gen) return false;
    if (!opened.ok) return stop(opened.failure);
    // Verify first: a key that can trade or move money is refused here, before anything is saved or read.
    const verified = await opened.value.verify();
    if (gen !== this.gen) return false;
    if (!verified.ok) return stop(verified.failure);
    if (!(await this.hooks.save(cred))) return stop({ kind: 'cannot_save', message: EXCHANGE_MESSAGES.cannot_save });
    if (gen !== this.gen) return false;
    this.clearLive();
    this.cred = cred;
    this.session = opened.value;
    return this.read(true, false);
  }

  async resume(): Promise<void> {
    this.bank.claim();
    if (this.phase === 'connecting' || this.phase === 'connected' || !this.cred) return;
    const cred = this.cred;
    this.target = cred.provider;
    this.set({ phase: 'connecting', message: null });
    const gen = this.gen;
    const opened = await this.open(cred);
    if (gen !== this.gen) return;
    if (!opened.ok) {
      await this.dropCredential(opened.failure.message);
      return;
    }
    this.session = opened.value;
    await this.read(true, true);
  }

  refresh(): void {
    if (this.phase !== 'connected' || this.refreshing) return;
    this.set({ refreshing: true, message: null });
    void this.read(false, false);
  }

  rehome(): void {
    this.refresh();
  }

  async disconnect(): Promise<boolean> {
    this.gen++;
    if (!(await this.hooks.remove())) {
      this.set({ message: DELETE_FAILED_MESSAGE, refreshing: false });
      return false;
    }
    this.clearLive();
    this.cred = null;
    this.session = null;
    this.target = null;
    this.refreshing = false;
    this.set({ phase: 'idle', message: null });
    return true;
  }

  // ------------------------------------------------------------------ internals

  private clearLive(): void {
    this.gen += 1;
    // Only withdraw what THIS source applied (another source's live balance is never touched).
    const hadLive = this.appliedBank !== null || this.card !== null;
    this.balance = null;
    this.card = null;
    this.notCounted = [];
    this.sourceCurrency = null;
    this.appliedBank = null;
    this.spendingPhase = 'none';
    this.spendingMessage = null;
    if (hadLive) {
      this.bank.setLiveSpending?.(null);
      this.bank.setLiveBank(null);
    }
  }

  /** The provider no longer accepts the key (or it is no longer read-only): delete it and say why. */
  private async dropCredential(message: string): Promise<void> {
    await this.hooks.remove();
    this.clearLive();
    this.cred = null;
    this.session = null;
    this.target = null;
    this.refreshing = false;
    this.set({ phase: 'idle', message });
  }

  private home(): SupportedCurrency {
    return this.bank.homeCurrency?.() ?? 'EUR';
  }

  /** Fresh rates, or null when they cannot be fetched or are older than 96 h (callers fail closed). */
  private async freshRates(): Promise<FxRates | null> {
    if (this.rates !== null && !isFxStale(this.rates.publishedAtIso, this.now()) && this.now() - Date.parse(this.rates.fetchedAtIso) < 60 * 60 * 1000) return this.rates;
    let r: FxRates | null = null;
    try {
      r = await this.fetchRates();
    } catch {
      r = null;
    }
    this.rates = r !== null && !isFxStale(r.publishedAtIso, this.now()) ? r : null;
    return this.rates;
  }

  private async read(initial: boolean, keepOnTransient: boolean): Promise<boolean> {
    const gen = ++this.gen;
    const session = this.session;
    if (!session) return false;
    const r = await session.balances();
    if (gen !== this.gen) return false;
    if (!r.ok) {
      const k = r.failure.kind;
      // Refused for good: the key is revoked, expired, or no longer read-only.
      if (k === 'rejected' || k === 'not_read_only') {
        await this.dropCredential(r.failure.message);
        return false;
      }
      if (initial) {
        if (keepOnTransient) {
          this.session = null;
          this.target = this.cred?.provider ?? null;
          this.set({ phase: 'idle', refreshing: false, message: r.failure.message });
        } else await this.dropCredential(r.failure.message);
        return false;
      }
      // A failed refresh keeps the last balance and its time, so freshness keeps ageing it honestly.
      this.set({ refreshing: false, message: r.failure.message });
      return false;
    }
    this.balance = r.value;
    if (!(await this.applyBalance(r.value, gen))) return false;
    this.set({ phase: 'connected', message: null });
    await this.loadSpending(gen);
    return true;
  }

  /** own money -> home currency, ASSET mode; rates only when a counted currency differs from the home currency. */
  private async applyBalance(read: BalancesRead, gen: number): Promise<boolean> {
    const home = this.home();
    const rates = balancesNeedFx(read.balances, home) ? await this.freshRates() : null;
    if (gen !== this.gen) return false;
    const sum = summariseBalances(read.balances, home, rates);
    this.notCounted = sum.notCounted;
    this.sourceCurrency = sum.sourceCurrency;
    this.appliedBank = {
      ownCents: sum.ownCents,
      fetchedAtIso: read.fetchedAtIso,
      sample: false,
      currency: home,
      convertedFrom: sum.convertedFrom,
      ...(sum.convertedFrom !== null && rates !== null && !sum.fxMissing ? { fxPublishedAtIso: rates.publishedAtIso, fxAsOfDate: rates.asOfDate } : {}),
      ...(sum.fxMissing ? { fxMissing: true } : {}),
    };
    this.bank.setLiveBank(this.appliedBank);
    return true;
  }

  /** This month's card transactions -> per-category totals for the budget; the list stays here. */
  private async loadSpending(gen: number): Promise<void> {
    const session = this.session;
    if (!session || !this.balance) return;
    this.spendingPhase = this.card ? this.spendingPhase : 'loading';
    this.set({});
    const range = monthRange(this.now());
    const accountIds = this.balance.balances.flatMap((b) => (b.accountId ? [b.accountId] : []));
    const r = await session.transactions(range, accountIds);
    if (this.phase !== 'connected' || gen !== this.gen) return;
    if (r.ok) {
      const home = this.home();
      const rates = spendingNeedsFx(r.value.transactions, range.monthKey, home) ? await this.freshRates() : null;
      if (this.phase !== 'connected' || gen !== this.gen) return;
      const card = buildExchangeSpending(r.value.transactions, { monthKey: range.monthKey, homeCurrency: home, fxRates: rates, incomplete: r.value.incomplete });
      this.card = card;
      this.bank.setLiveSpending?.(card.byCategory);
      // Converted spend is only as good as its rate: record it (or its absence) on the balance so it ages with it.
      const bank = this.appliedBank;
      if (bank !== null && (card.convertedFrom !== null || card.fxMissing) && !bank.fxMissing && bank.fxPublishedAtIso == null) {
        this.appliedBank = rates === null || card.fxMissing
          ? { ...bank, fxMissing: true }
          : { ...bank, fxPublishedAtIso: rates.publishedAtIso, fxAsOfDate: rates.asOfDate };
        this.bank.setLiveBank(this.appliedBank);
        this.bank.setLiveSpending?.(card.byCategory);
      }
      this.spendingPhase = 'ready';
      this.spendingMessage = null;
      this.set({ refreshing: false });
      return;
    }
    if (r.failure.kind === 'rejected' || r.failure.kind === 'not_read_only') {
      await this.dropCredential(r.failure.message);
      return;
    }
    // Anything else keeps the balance and the last card spending (if any), and says what happened.
    this.spendingPhase = this.card ? 'ready' : 'error';
    this.spendingMessage = r.failure.message;
    this.set({ refreshing: false });
  }

  private set(patch: { phase?: ExchangePhase; refreshing?: boolean; message?: string | null }): void {
    if (patch.phase !== undefined) this.phase = patch.phase;
    if (patch.refreshing !== undefined) this.refreshing = patch.refreshing;
    if (patch.message !== undefined) this.message = patch.message;
    const s = this.status();
    for (const l of [...this.listeners]) l(s);
  }
}
