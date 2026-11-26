/**
 * The ether.fi money source as the UI sees it: availability, connect / refresh / disconnect and one
 * status object. It applies a successful balance read to a target (the shared session state) and
 * removes it again on disconnect. No storage and no network of its own: everything goes through the
 * injected EtherfiConnector (src/sources/etherfi.ts).
 */
import type { CallbackParams, EtherfiConnector, EtherfiFailure, LiveBalance } from './etherfi.ts';

export type LiveSourcePhase = 'checking' | 'unavailable' | 'available' | 'connecting' | 'connected';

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
}

/** What the first run and Settings > Money source use. */
export interface LiveSourceUi {
  status(): LiveSourceStatus;
  onChange(listener: (status: LiveSourceStatus) => void): () => void;
  connect(): void;
  refresh(): void;
  disconnect(): void;
  /** "14:05" today, otherwise "24 Nov, 14:05". */
  formatUpdated(iso: string): string;
}

/** Where a balance read lands (SyntheticSessionState.setLiveBank in the app). */
export interface LiveBankTarget {
  setLiveBank(live: { readonly ownCents: number; readonly fetchedAtIso: string; readonly sample: boolean } | null): unknown;
}

export interface EtherfiSourceOptions {
  readonly now?: () => number;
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
  private readonly listeners = new Set<(s: LiveSourceStatus) => void>();
  private readonly now: () => number;

  constructor(
    private readonly connector: EtherfiConnector,
    private readonly target: LiveBankTarget,
    options: EtherfiSourceOptions = {},
  ) {
    this.now = options.now ?? (() => Date.now());
    this.phase = connector.sample ? 'available' : 'checking';
  }

  /** Probes the Two Cents server once (the sample account needs none). */
  async start(): Promise<void> {
    if (this.phase !== 'checking') return;
    const ok = await this.connector.probe();
    if (this.phase !== 'checking') return;
    this.set({ phase: ok ? 'available' : 'unavailable' });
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
    };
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
    this.live = null;
    this.refreshing = false;
    this.target.setLiveBank(null);
    this.set({ phase: 'available', message: null });
  }

  // ------------------------------------------------------------------ internals

  private async read(initial: boolean): Promise<void> {
    const r = await this.connector.readBalance();
    if (r.ok) {
      this.live = r.value;
      this.target.setLiveBank({ ownCents: r.value.ownCents, fetchedAtIso: r.value.fetchedAtIso, sample: r.value.sample });
      this.set({ phase: 'connected', refreshing: false, message: null });
      return;
    }
    if (initial) {
      this.failConnect(r.failure);
      return;
    }
    // A failed refresh keeps the last balance and its time, so freshness keeps ageing it honestly.
    // A non-euro account can never be used: drop it entirely.
    if (r.failure.kind === 'currency') {
      this.connector.disconnect();
      this.live = null;
      this.target.setLiveBank(null);
      this.set({ phase: 'available', refreshing: false, message: r.failure.message });
      return;
    }
    this.set({ refreshing: false, message: r.failure.message });
  }

  private failConnect(failure: EtherfiFailure): void {
    this.connector.disconnect();
    this.live = null;
    this.target.setLiveBank(null);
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
