/**
 * Two Cents onboarding model: pure, in-memory, no I/O. The wallet address is held only inside an
 * OnboardingModel instance; it is never serialised, logged, stored, put in a URL or sent anywhere.
 */
export type OnboardingStep = 1 | 2 | 'done';
export type SourceChoice = 'demo' | 'etherfi' | 'wallet';
export type ChainId = 'ethereum' | 'base' | 'arbitrum';

export interface ChainOption {
  readonly id: ChainId;
  readonly label: string;
  readonly chainId: number;
}

/** Fixed, known chain IDs. No default: the user must pick one. */
export const CHAINS: readonly ChainOption[] = Object.freeze([
  Object.freeze({ id: 'ethereum', label: 'Ethereum', chainId: 1 }),
  Object.freeze({ id: 'base', label: 'Base', chainId: 8453 }),
  Object.freeze({ id: 'arbitrum', label: 'Arbitrum One', chainId: 42161 }),
]) as readonly ChainOption[];

export const COPY = Object.freeze({
  demoLabel: 'Use demo data (synthetic)',
  demoNote: 'Synthetic profile. Nothing is connected and nothing leaves this device.',
  etherfiLabel: 'Connect ether.fi (guide only)',
  etherfiGuide: [
    'Open ether.fi and review the Two Cents connection in your system browser.',
    'Approve with your passkey. The first request is read-only Balances only.',
    'Two Cents cannot move funds.',
  ],
  etherfiStatus:
    'Not connected: this build has no ether.fi integration. This is a guide, so the app keeps using demo data.',
  walletLabel: 'Add a public wallet address (draft)',
  walletIntro:
    'Paste a public address only: no wallet login, signing, seed phrase or private key. A public address can identify its owner.',
  chainRequired: 'Choose a chain first.',
  addressInvalid: 'Enter a 0x address with 40 hexadecimal characters.',
  addressRequired: 'Enter a public wallet address.',
  walletNotice:
    'This build does not query or read on-chain balances and does not change the synthetic checkout. Your selection is kept in memory only, so the app keeps using demo data.',
  managedPlan: 'Two Cents managed plan: $2/month or $20/year (save $4)',
  managedStatus: 'Planned, unavailable. No payment or purchase is offered here.',
  chatgptButton: 'Sign in with ChatGPT',
  chatgptStatus:
    'Unavailable in this build: not signed in. It would use your own supported ChatGPT plan, not an API key.',
  noAiButton: 'Continue without AI',
  noAiStatus:
    'Verified facts are explained on this device. No account, payment or network needed. The budget engine decides the verdict.',
  skip: 'Skip setup',
  skipped: 'Setup skipped. Using demo data and on-device explanations.',
});

export type AddressCheck = { ok: true } | { ok: false; error: string };

/** Format check only (0x + 40 hex). Checksum casing is not verified; the zero address is rejected. */
export function validateEvmAddress(raw: string): AddressCheck {
  const v = raw.trim();
  if (v === '') return { ok: false, error: COPY.addressRequired };
  if (!/^0x[0-9a-fA-F]{40}$/.test(v)) return { ok: false, error: COPY.addressInvalid };
  if (/^0x0{40}$/.test(v)) return { ok: false, error: COPY.addressInvalid };
  return { ok: true };
}

export interface OnboardingSummary {
  readonly step: OnboardingStep;
  readonly source: SourceChoice;
  readonly chain: ChainId | null;
  readonly hasAddress: boolean;
  readonly skipped: boolean;
}

export class OnboardingModel {
  step: OnboardingStep = 1;
  source: SourceChoice = 'demo';
  chain: ChainId | null = null;
  skipped = false;
  #address = '';

  setSource(s: SourceChoice): void {
    this.source = s;
  }
  setChain(c: ChainId | null): void {
    this.chain = c !== null && CHAINS.some((x) => x.id === c) ? c : null;
  }
  setAddress(a: string): void {
    this.#address = a;
  }

  /** Validation for leaving step 1. Never echoes the address. */
  validateSource(): { chain?: string; address?: string } {
    if (this.source !== 'wallet') return {};
    const errors: { chain?: string; address?: string } = {};
    if (this.chain === null) errors.chain = COPY.chainRequired;
    const a = validateEvmAddress(this.#address);
    if (!a.ok) errors.address = a.error;
    return errors;
  }

  next(): boolean {
    if (this.step !== 1) return false;
    if (Object.keys(this.validateSource()).length > 0) return false;
    this.step = 2;
    return true;
  }
  back(): void {
    if (this.step === 2) this.step = 1;
    else if (this.step === 'done') {
      this.step = 2;
      this.skipped = false;
    }
  }
  /** Only the keyless choice is available; completes onboarding. */
  continueWithoutAi(): void {
    if (this.step === 2) this.step = 'done';
  }
  skip(): void {
    this.source = 'demo';
    this.chain = null;
    this.#address = '';
    this.skipped = true;
    this.step = 'done';
  }
  reset(): void {
    this.step = 1;
    this.skipped = false;
  }
  /** Data actually used downstream is always the synthetic demo profile in this build. */
  effectiveData(): 'demo' {
    return 'demo';
  }
  summary(): OnboardingSummary {
    return { step: this.step, source: this.source, chain: this.chain, hasAddress: this.#address.trim() !== '', skipped: this.skipped };
  }
  toJSON(): OnboardingSummary {
    return this.summary();
  }
}
