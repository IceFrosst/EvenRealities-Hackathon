/**
 * Two Cents onboarding model: pure, in-memory, no I/O. The wallet address is held only inside an
 * OnboardingModel instance; it is never serialised, logged, stored, or put in a URL. The view sends it to the read-only balance endpoint on submission.
 * Address checks are local format checks only: nothing here queries a chain or proves ownership.
 */
import { isSupportedCurrency, type SupportedCurrency } from '../contracts/money.ts';
import { fxCurrencyOf, isConvertibleSourceCurrency } from '../fx/convert.ts';

export type OnboardingStep = 1 | 2 | 'done';
/** `exchange` = the group card "Crypto card or exchange" before one provider is picked. */
export type SourceChoice = 'demo' | 'etherfi' | 'bitpanda' | 'coinbase' | 'bybit' | 'exchange' | 'robinhood' | 'wallet';
export type ChainId = 'ethereum' | 'base' | 'arbitrum' | 'avalanche' | 'robinhood' | 'solana' | 'ton';
export type ChainFamily = 'evm' | 'solana' | 'ton';

export interface ChainOption {
  readonly id: ChainId;
  readonly label: string;
  readonly family: ChainFamily;
  /** EVM chain ID; null for non-EVM networks. */
  readonly chainId: number | null;
  /** Radio label suffix, e.g. "ID 1". */
  readonly detail: string;
  readonly placeholder: string;
  /** Format guidance shown under the address field for this network. Never contains user input. */
  readonly hint: string;
}

const evmHint = (label: string, extra = ''): string =>
  `${label} uses an EVM address: 0x followed by 40 hexadecimal characters. The same 0x address can exist on several EVM networks, so Two Cents never guesses the network.${extra}`;

/** Fixed mainnet choices. No default and no inference: the user must pick one explicitly. */
export const CHAINS: readonly ChainOption[] = Object.freeze(
  (
    [
      { id: 'ethereum', label: 'Ethereum', family: 'evm', chainId: 1, detail: 'ID 1', placeholder: '0x…', hint: evmHint('Ethereum') },
      { id: 'base', label: 'Base', family: 'evm', chainId: 8453, detail: 'ID 8453', placeholder: '0x…', hint: evmHint('Base') },
      { id: 'arbitrum', label: 'Arbitrum One', family: 'evm', chainId: 42161, detail: 'ID 42161', placeholder: '0x…', hint: evmHint('Arbitrum One') },
      {
        id: 'avalanche',
        label: 'Avalanche C-Chain',
        family: 'evm',
        chainId: 43114,
        detail: 'ID 43114',
        placeholder: '0x…',
        hint: evmHint('Avalanche C-Chain', ' X-Chain and P-Chain addresses (X-avax1…, P-avax1…) are not supported.'),
      },
      {
        id: 'robinhood',
        label: 'Robinhood Chain',
        family: 'evm',
        chainId: 4663,
        detail: 'ID 4663',
        placeholder: '0x…',
        hint: evmHint('Robinhood Chain', ' This is a public onchain address, not a Robinhood brokerage account.'),
      },
      {
        id: 'solana',
        label: 'Solana',
        family: 'solana',
        chainId: null,
        detail: 'Base58 address',
        placeholder: 'Base58 public key',
        hint: 'Solana Mainnet uses a Base58 public key, usually 32 to 44 characters. Letters are case-sensitive and 0, O, I and l never appear. 0x addresses are not accepted.',
      },
      {
        id: 'ton',
        label: 'TON',
        family: 'ton',
        chainId: null,
        detail: '48-character address',
        placeholder: 'EQ… or UQ…',
        hint: 'TON Mainnet uses a 48-character user-friendly address (Base64 or Base64URL, usually starting EQ or UQ) for a basechain wallet. Testnet and raw 0:… addresses are not accepted.',
      },
    ] as ChainOption[]
  ).map((c) => Object.freeze(c)),
) as readonly ChainOption[];

export function chainById(id: ChainId | null): ChainOption | undefined {
  return id === null ? undefined : CHAINS.find((c) => c.id === id);
}

export const COPY = Object.freeze({
  welcomeTitle: 'Check purchases against your own budget.',
  welcomeBody: 'Ask your glasses “Can I afford this?” and get a yes or no from your own numbers in a moment.',
  sourceTitle: 'Where should answers come from?',
  demoLabel: 'Sample data',
  demoNote: 'Try Two Cents with a made-up month.',
  walletLabel: 'Public wallet address',
  walletDetail: 'Add one address on one of seven networks.',
  walletTitle: 'Add your wallet address',
  moreSoon: 'More sources soon',
  currencyTitle: 'Home currency',
  currencyBody: 'Every amount in Two Cents is shown and checked in this currency.',
  currencyLocked: 'Set for this profile. To change it, use Reset app data in Settings.',
  currencyFromSource: 'Picked from your ether.fi account.',
  currencyFromSourceTag: 'From ether.fi',
  etherfiLabel: 'Connect ether.fi (read-only)',
  etherfiDetail: 'Use your real balance and card spending.',
  etherfiTitle: 'Connect ether.fi',
  etherfiReads: 'Two Cents reads your ether.fi balance, what you’ve borrowed and this month’s card spending. Nothing else.',
  etherfiConnectedTitle: 'ether.fi is connected',
  etherfiNeedsServer: 'Needs the Two Cents server',
  etherfiChecking: 'Checking the Two Cents server…',
  etherfiSampleTag: 'Sample account',
  etherfiGuide: [
    'Open ether.fi and approve with your passkey.',
    'Allow read-only Balances and card transactions. Two Cents can’t move funds.',
    'Come back here. Bills and goals stay a sample.',
  ],
  etherfiStaysConnected: 'Stays connected on this phone for up to 90 days. Disconnect any time here or in ether.fi > Settings > AI connections.',
  etherfiStatus: 'Not connected yet: answers keep using sample data until you connect.',
  etherfiConnect: 'Connect ether.fi',
  etherfiConnectSample: 'Use the sample ether.fi account',
  etherfiConnecting: 'Connecting to ether.fi…',
  etherfiConnectFirst: 'Connect ether.fi first, or choose Sample data.',
  etherfiSampleNote: 'This preview connects a made-up ether.fi account with a fixed balance. It is not your money.',
  robinhoodLabel: 'Robinhood Wallet',
  robinhoodGuide: [
    'Robinhood brokerage and custodial accounts are not supported: Two Cents cannot see cash, stocks or crypto held in the Robinhood app.',
    'Robinhood Wallet is a separate self-custody wallet with public addresses, including Robinhood Chain.',
    'Add that address as a public wallet address and pick its network yourself.',
  ],
  robinhoodStatus: 'Not connected: there is no Robinhood sign-in here.',
  robinhoodToWallet: 'Add a Robinhood Wallet address',
  robinhoodHandoff: 'Choose the network your Robinhood Wallet address is on; Two Cents does not pick the network for you.',
  howItWorks: 'How it works',
  soon: 'Soon',
  walletIntro: 'Paste a public address only. Never share a seed phrase or private key.',
  chainRequired: 'Choose a chain first.',
  chainHintNone: 'Choose a chain to see which address format it needs.',
  addressInvalid: 'Enter a 0x address with 40 hexadecimal characters.',
  addressRequired: 'Enter a public wallet address.',
  avalancheXP:
    'X-Chain and P-Chain addresses are not supported. Enter your Avalanche C-Chain address: 0x followed by 40 hexadecimal characters.',
  solanaNotEvm: 'Solana Mainnet needs a Base58 public key, not a 0x EVM address.',
  solanaInvalid:
    'Enter a Solana public key: case-sensitive Base58 (no 0, O, I or l) that decodes to exactly 32 bytes.',
  solanaZero: 'That is the all-zero system address, not a wallet. Enter your Solana wallet public key.',
  tonNotEvm: 'TON Mainnet needs a 48-character TON address, not a 0x EVM address.',
  tonRaw: 'Use the 48-character user-friendly TON address (usually starting EQ or UQ), not the raw 0:… form.',
  tonInvalid: 'Enter a 48-character TON address in Base64 or Base64URL.',
  tonChecksum: 'This TON address checksum does not match. Copy the address again from your wallet.',
  tonTestnet: 'That is a TON testnet address. Enter a TON Mainnet address.',
  tonWorkchain: 'Only basechain (workchain 0) TON wallet addresses are supported.',
  tonZero: 'That is the all-zero TON address, not a wallet. Enter your TON wallet address.',
  walletNotice:
    'Estimated fiat value of native coin and the tracked stablecoin only (USDC, or USDG on Robinhood Chain); other tokens, NFTs and positions are excluded. Bills and goals remain sample data. Address held only for this session.',
  goalTitle: 'Save toward a goal',
  goalBody: 'Optional. Name it and set an amount. Add or change it later in Settings.',
  goalNamePlaceholder: 'e.g. New laptop',
  goalAmountPlaceholder: 'e.g. 600',
  limitsTitle: 'Set spending limits',
  limitsBody: 'Optional. Cap a category each month. Add or change limits later in Settings.',
  limitPlaceholder: 'e.g. 100',
  limitPlaceholderGroceries: 'e.g. 300',
  limitPlaceholderDining: 'e.g. 150',
  limitPlaceholderTransport: 'e.g. 80',
  limitPlaceholderEntertainment: 'e.g. 60',
  limitPlaceholderShopping: 'e.g. 200',
  notNow: 'Not now',
  tipTitle: 'Ask from your glasses',
  tipBody: 'Touch the pad on the arm or your Even ring, then say what it is and the price.',
  tipExample: '“Headphones, 150 euros”',
  /** The same example in the home currency (EUR keeps `tipExample`). */
  tipExampleUsd: '“Headphones, 150 dollars”',
  tipExampleGbp: '“Headphones, 150 pounds”',
  tipAfter: 'When the answer is no, save it and recheck after payday.',
  start: 'Get started',
  next: 'Continue',
  finish: 'Start using Two Cents',
  skip: 'Skip',
  skipped: 'Sample data, explained on this phone.',
  summaryDemo: 'Sample data, explained on this phone.',
  etherfiReconnectSummary: 'Sample data for now: ether.fi isn’t connected. Reconnect to use your balance again.',
  etherfiReconnect: 'Reconnect ether.fi',
  change: 'Change',
});

export type AddressCheck = { ok: true } | { ok: false; error: string };

const MAX_INPUT = 128;
const fail = (error: string): AddressCheck => ({ ok: false, error });

/** Format check only (0x + 40 hex). Checksum casing is not verified; the zero address is rejected. */
export function validateEvmAddress(raw: string): AddressCheck {
  const v = raw.trim();
  if (v === '') return fail(COPY.addressRequired);
  if (!/^0x[0-9a-fA-F]{40}$/.test(v)) return fail(COPY.addressInvalid);
  if (/^0x0{40}$/.test(v)) return fail(COPY.addressInvalid);
  return { ok: true };
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** Strict, case-sensitive Base58 (Bitcoin alphabet) decode. Returns null on any non-alphabet character. */
export function decodeBase58(s: string): Uint8Array | null {
  if (s === '' || s.length > MAX_INPUT) return null;
  let zeros = 0;
  while (zeros < s.length && s[zeros] === '1') zeros += 1;
  const bytes: number[] = []; // little-endian magnitude
  for (const ch of s) {
    let carry = B58.indexOf(ch);
    if (carry < 0) return null;
    for (let i = 0; i < bytes.length; i += 1) {
      carry += (bytes[i] ?? 0) * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  // Leading '1's contributed nothing to the magnitude; each one is a leading zero byte.
  const out = new Uint8Array(zeros + bytes.length);
  for (let i = 0; i < bytes.length; i += 1) out[zeros + i] = bytes[bytes.length - 1 - i] ?? 0;
  return out;
}

/** Base58 encode (used by tests to prove decode is a canonical round trip). */
export function encodeBase58(data: Uint8Array): string {
  let zeros = 0;
  while (zeros < data.length && data[zeros] === 0) zeros += 1;
  const digits: number[] = [];
  for (let k = zeros; k < data.length; k += 1) {
    let carry = data[k] ?? 0;
    for (let i = 0; i < digits.length; i += 1) {
      carry += (digits[i] ?? 0) << 8;
      digits[i] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  return '1'.repeat(zeros) + digits.reverse().map((d) => B58[d]).join('');
}

/** Solana: case-sensitive Base58 that decodes to exactly 32 bytes; the all-zero key is rejected. */
export function validateSolanaAddress(raw: string): AddressCheck {
  const v = raw.trim();
  if (v === '') return fail(COPY.addressRequired);
  if (/^0x/i.test(v)) return fail(COPY.solanaNotEvm);
  if (v.length < 32 || v.length > 44) return fail(COPY.solanaInvalid);
  const bytes = decodeBase58(v);
  if (bytes === null || bytes.length !== 32) return fail(COPY.solanaInvalid);
  if (bytes.every((b) => b === 0)) return fail(COPY.solanaZero);
  return { ok: true };
}

/** CRC16-CCITT (XMODEM variant: poly 0x1021, init 0x0000), as used by TON user-friendly addresses. */
export function crc16Ccitt(data: Uint8Array): number {
  let crc = 0;
  for (const byte of data) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i += 1) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** Strict unpadded decode of exactly 48 chars from one alphabet: standard (+/) or URL-safe (-_), never mixed. */
function decodeTon48(s: string): Uint8Array | null {
  if (s.length !== 48) return null;
  const std = /^[A-Za-z0-9+/]{48}$/.test(s);
  const url = /^[A-Za-z0-9_-]{48}$/.test(s);
  if (!std && !url) return null;
  const out = new Uint8Array(36);
  let o = 0;
  for (let i = 0; i < 48; i += 4) {
    let n = 0;
    for (let j = 0; j < 4; j += 1) {
      const ch = s[i + j] ?? '';
      const idx = ch === '+' || ch === '-' ? 62 : ch === '/' || ch === '_' ? 63 : B64.indexOf(ch);
      n = (n << 6) | idx;
    }
    out[o++] = (n >> 16) & 0xff;
    out[o++] = (n >> 8) & 0xff;
    out[o++] = n & 0xff;
  }
  return out;
}

const TON_BOUNCEABLE = 0x11;
const TON_NON_BOUNCEABLE = 0x51;
const TON_TESTNET = 0x80;

/**
 * TON: 48-char Base64/Base64URL user-friendly form = 36 bytes: flag, workchain, 32-byte account,
 * CRC16-CCITT (big-endian). Mainnet bounceable/non-bounceable basechain (workchain 0) only; the
 * all-zero account is rejected.
 */
export function validateTonAddress(raw: string): AddressCheck {
  const v = raw.trim();
  if (v === '') return fail(COPY.addressRequired);
  if (/^0x/i.test(v)) return fail(COPY.tonNotEvm);
  if (/^-?\d+:/.test(v)) return fail(COPY.tonRaw);
  const bytes = decodeTon48(v);
  if (bytes === null) return fail(COPY.tonInvalid);
  const crc = ((bytes[34] ?? 0) << 8) | (bytes[35] ?? 0);
  if (crc16Ccitt(bytes.subarray(0, 34)) !== crc) return fail(COPY.tonChecksum);
  const flag = bytes[0] ?? 0;
  const base = flag & ~TON_TESTNET;
  if (base !== TON_BOUNCEABLE && base !== TON_NON_BOUNCEABLE) return fail(COPY.tonInvalid);
  if (flag & TON_TESTNET) return fail(COPY.tonTestnet);
  if (bytes[1] !== 0x00) return fail(COPY.tonWorkchain);
  if (bytes.subarray(2, 34).every((b) => b === 0)) return fail(COPY.tonZero);
  return { ok: true };
}

/** Validates against the explicitly chosen network only. Errors are fixed strings and never echo input. */
export function validateAddress(chain: ChainId, raw: string): AddressCheck {
  const opt = chainById(chain);
  if (!opt) return fail(COPY.chainRequired);
  const v = raw.trim();
  if (v === '') return fail(COPY.addressRequired);
  if (v.length > MAX_INPUT) {
    return fail(opt.family === 'solana' ? COPY.solanaInvalid : opt.family === 'ton' ? COPY.tonInvalid : COPY.addressInvalid);
  }
  if (opt.family === 'solana') return validateSolanaAddress(v);
  if (opt.family === 'ton') return validateTonAddress(v);
  if (chain === 'avalanche' && /^[XPC]-/i.test(v)) return fail(COPY.avalancheXP);
  return validateEvmAddress(v);
}

export interface OnboardingSummary {
  readonly step: OnboardingStep;
  readonly source: SourceChoice;
  readonly chain: ChainId | null;
  readonly hasAddress: boolean;
  readonly skipped: boolean;
  readonly homeCurrency: SupportedCurrency;
}

export const HOME_CURRENCIES: readonly { readonly id: SupportedCurrency; readonly label: string }[] = Object.freeze([
  { id: 'EUR', label: 'Euro (€)' },
  { id: 'USD', label: 'US dollar ($)' },
  { id: 'GBP', label: 'Pound sterling (£)' },
]);

/**
 * Home currency a connected source suggests: its own currency when it is EUR/USD/GBP, USD for
 * USDC/USDT, otherwise null (nothing suggested; the person picks).
 */
export function suggestedHomeCurrency(sourceCurrency: string | null): SupportedCurrency | null {
  if (sourceCurrency === null) return null;
  const c = sourceCurrency.toUpperCase();
  return isConvertibleSourceCurrency(c) ? fxCurrencyOf(c) : null;
}

export class OnboardingModel {
  step: OnboardingStep = 1;
  source: SourceChoice = 'demo';
  chain: ChainId | null = null;
  skipped = false;
  /** The profile's home currency. Defaults to EUR, or to what a connected source suggests until the person picks. */
  homeCurrency: SupportedCurrency = 'EUR';
  /** True once the first run is finished (or a finished one was remembered): changing it needs Reset app data. */
  homeCurrencyLocked = false;
  #currencyChosen = false;
  #address = '';

  /** The person picked a currency. Refused once locked or for an unknown code. */
  setHomeCurrency(c: SupportedCurrency): boolean {
    if (this.homeCurrencyLocked || !isSupportedCurrency(c)) return false;
    this.homeCurrency = c;
    this.#currencyChosen = true;
    return true;
  }

  /** The profile's current currency at start-up: shown as the default, but not a choice (a connected source may still suggest one). */
  initHomeCurrency(c: SupportedCurrency): void {
    if (!this.homeCurrencyLocked && isSupportedCurrency(c)) this.homeCurrency = c;
  }

  /** A connected source suggests a currency: used only while the person has not picked one. */
  suggestHomeCurrency(c: SupportedCurrency | null): boolean {
    if (c === null || this.homeCurrencyLocked || this.#currencyChosen || c === this.homeCurrency) return false;
    this.homeCurrency = c;
    return true;
  }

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
    if (this.chain === null) {
      errors.chain = COPY.chainRequired;
      if (this.#address.trim() === '') errors.address = COPY.addressRequired;
      return errors;
    }
    const a = validateAddress(this.chain, this.#address);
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
    if (this.step === 2) {
      this.step = 1;
      this.skipped = false;
    } else if (this.step === 'done') {
      this.step = 2;
      this.skipped = false;
    }
  }
  /** Completes onboarding from step 2 once the final plan or AI-key choice is satisfied. */
  complete(): void {
    if (this.step === 2) {
      this.step = 'done';
      this.homeCurrencyLocked = true;
    }
  }
  /** Alias preserved for tests that call continueWithoutAi directly on step 2. */
  continueWithoutAi(): void {
    this.complete();
  }
  /** Skips earlier setup steps and moves directly to step 2 (the final plan / AI-key step). */
  skipToPlan(): void {
    this.source = 'demo';
    this.chain = null;
    this.#address = '';
    this.skipped = true;
    this.step = 2;
  }
  skip(): void {
    this.source = 'demo';
    this.chain = null;
    this.#address = '';
    this.skipped = true;
    this.step = 'done';
    this.homeCurrencyLocked = true;
  }
  reset(): void {
    this.step = 1;
    this.skipped = false;
  }
  /**
   * A finished first run remembered from an earlier launch: the choice, never an address (the
   * address is not kept, so a remembered wallet choice has no address).
   */
  restore(saved: { readonly source: SourceChoice; readonly chain: ChainId | null; readonly skipped: boolean; readonly homeCurrency?: SupportedCurrency }): void {
    if (saved.homeCurrency !== undefined && isSupportedCurrency(saved.homeCurrency)) this.homeCurrency = saved.homeCurrency;
    this.homeCurrencyLocked = true;
    this.source = saved.skipped ? 'demo' : saved.source;
    this.setChain(saved.skipped ? null : saved.chain);
    this.#address = '';
    this.skipped = saved.skipped;
    this.step = 'done';
  }
  /** Data actually used downstream is always the synthetic demo profile in this build. */
  effectiveData(): 'demo' {
    return 'demo';
  }
  summary(): OnboardingSummary {
    return { step: this.step, source: this.source, chain: this.chain, hasAddress: this.#address.trim() !== '', skipped: this.skipped, homeCurrency: this.homeCurrency };
  }
  toJSON(): OnboardingSummary {
    return this.summary();
  }
}
