import { ownedBank } from './ownedBank.ts';
import { fetchWalletBalance, type WalletChain } from './onchain.ts';
import type { LiveBankTarget } from './moneySource.ts';
import type { SupportedCurrency } from '../contracts/money.ts';
export class WalletSource {
  private generation = 0;
  private active = false;
  private listeners = new Set<() => void>();
  onChange(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit(): void { this.changed(); for (const fn of this.listeners) fn(); }
  private text = 'Connect your wallet for this session.';
  private bank: ReturnType<typeof ownedBank>;
  private verifiedAt: string | null = null;
  constructor(bank: LiveBankTarget, private currency: () => SupportedCurrency, private changed: () => void) { this.bank = ownedBank(bank); }
  matches(bank: Parameters<LiveBankTarget['setLiveBank']>[0]): boolean {
    const age = this.verifiedAt ? Date.now() - Date.parse(this.verifiedAt) : Infinity;
    return this.active && this.bank.owns() && age >= -30000 && age <= 120000 && !!bank && !bank.fxMissing && bank.currency === this.currency() && bank.fetchedAtIso === this.verifiedAt;
  }
  message(): string { return this.text; }
  selected(): boolean { return this.active; }
  disconnect(): void {
    this.generation++; this.verifiedAt = null;
    if (this.active) this.bank.setLiveBank(null);
    this.active = false; this.text = 'Reconnect your wallet for this session.'; this.emit();
  }
  invalidate(): void {
    ++this.generation; this.verifiedAt = null; this.bank.claim(); this.active = true;
    this.text = 'Reconnect your wallet for this session. No sample substituted.';
    this.bank.setLiveBank({ ownCents: 0, fetchedAtIso: new Date().toISOString(), sample: false, currency: this.currency(), fxMissing: true });
    this.emit();
  }
  async connect(chain: WalletChain, address: string): Promise<boolean> {
    this.bank.claim(); this.verifiedAt = null;
    const gen = ++this.generation, currency = this.currency();
    this.active = true;
    this.text = 'Reading wallet balance…';
    this.bank.setLiveBank({ ownCents: 0, fetchedAtIso: new Date().toISOString(), sample: false, currency, fxMissing: true });
    this.emit();
    try {
      const balance = await fetchWalletBalance(chain, address, currency);
      if (gen !== this.generation || currency !== this.currency() || !this.bank.owns()) return false;
      this.verifiedAt = balance.asOfIso;
      this.bank.setLiveBank({ ownCents: balance.balanceMinor, fetchedAtIso: balance.asOfIso, sample: false, currency });
      this.text = `Estimated ${currency} ${(balance.balanceMinor / 100).toFixed(2)} · native coin and tracked ${balance.stableSymbol} only. Other assets excluded; bills and goals remain sample. Address not saved.`;
      this.emit(); return true;
    } catch (error) {
      if (gen !== this.generation || currency !== this.currency() || !this.bank.owns()) return false;
      this.text = error instanceof Error && error.message.includes('Stale')
        ? 'Wallet balance stale. No sample substituted. Retry with Continue.'
        : 'Wallet balance unavailable. No sample substituted. Retry with Continue.';
      this.emit(); return false;
    }
  }
}
