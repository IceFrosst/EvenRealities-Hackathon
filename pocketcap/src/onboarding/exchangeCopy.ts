/**
 * Words for the "Crypto card or exchange" path of the first run and Settings > Money source.
 * Plain sentences, one idea each. No credential, key fragment or amount ever appears here.
 */
import type { ExchangeProvider } from '../app/exchangeKeys.ts';

export type ProviderChoice = 'etherfi' | ExchangeProvider;
export const PROVIDER_CHOICES: readonly ProviderChoice[] = ['etherfi', 'bitpanda', 'coinbase', 'bybit'];
export const isProviderChoice = (v: unknown): v is ProviderChoice => typeof v === 'string' && (PROVIDER_CHOICES as readonly string[]).includes(v);
export const isExchangeChoice = (v: unknown): v is ExchangeProvider => v === 'bitpanda' || v === 'coinbase' || v === 'bybit';

export const BETA_NOTE = 'beta: not yet tested with a real account';

export interface ProviderCopy {
  readonly label: string;
  /** One line on the picker card. */
  readonly detail: string;
  readonly beta: boolean;
  /** Connect step: what Two Cents reads, one sentence. */
  readonly reads: string;
  /** Connect step: three short steps to create a READ-ONLY key. */
  readonly steps: readonly [string, string, string];
}

export const EXCHANGE_COPY = Object.freeze({
  groupLabel: 'Crypto card or exchange',
  groupDetail: 'ether.fi, Bitpanda, Coinbase or Bybit.',
  providerTitle: 'Which one do you use?',
  providerNote: 'You can connect one at a time, read-only.',
  providerRequired: 'Pick one to continue.',
  connect: 'Connect',
  connecting: 'Checking the key…',
  needsEncryption: 'Needs encrypted storage on this phone',
  storedNote: 'The key stays encrypted on this phone. Two Cents signs each request here; the server only passes it on and never stores it.',
  statusIdle: 'Not connected yet: answers keep using sample data until you connect.',
  fieldsMissing: 'Fill in every field.',
  regionRequired: 'Choose your Bybit region.',
  bybitEuNote: 'If you use bybit.eu and see an error, your account may not allow personal API keys.',
  regionLabel: 'Bybit region',
  regionEu: 'EU (bybit.eu)',
  regionGlobal: 'Global (bybit.com)',
  apiKey: 'API key',
  apiSecret: 'API secret',
  keyName: 'API key name',
  keyNameHint: 'It looks like organizations/…/apiKeys/…',
  privateKey: 'Private key (PEM)',
  privateKeyHint: 'The text between the BEGIN and END EC PRIVATE KEY lines, with those lines.',
  reconnectSummary: (name: string): string => `Sample data for now: ${name} isn’t connected. Reconnect to use your balance again.`,
  reconnect: (name: string): string => `Reconnect ${name}`,
  tryAgain: 'Try again',
  signingNote: 'Disconnect deletes the saved key from this phone. It does not revoke it: delete the key at the provider too.',
  balanceNote: 'Counts available fiat and USDC/USDT (as USD). Other crypto is not counted.',
  spendingNote: 'Card spending this month counts only settled card purchases. Pending ones are shown but not counted.',
});

export const PROVIDER_COPY: Readonly<Record<ProviderChoice, ProviderCopy>> = Object.freeze({
  etherfi: {
    label: 'ether.fi',
    detail: 'Use your real balance and card spending.',
    beta: false,
    reads: 'Two Cents reads your ether.fi balance, what you’ve borrowed and this month’s card spending. Nothing else.',
    steps: ['Open ether.fi and approve with your passkey.', 'Allow read-only Balances and card transactions.', 'Come back here.'],
  },
  bitpanda: {
    label: 'Bitpanda Card',
    detail: 'Your Bitpanda balance and card spending.',
    beta: false,
    reads: 'Two Cents reads your Bitpanda balances and this month’s Bitpanda Card spending. Nothing else.',
    steps: [
      'In Bitpanda, open Settings > API keys and create a new key.',
      'Allow read-only access to balances and transactions. No trading, no withdrawals.',
      'Copy the key and paste it here.',
    ],
  },
  coinbase: {
    label: 'Coinbase',
    detail: 'Beta: your Coinbase fiat and USDC balances.',
    beta: true,
    reads: 'Two Cents reads your Coinbase fiat and USDC balances and this month’s card activity. Nothing else.',
    steps: [
      'In the Coinbase Developer Platform, create an API key and choose the ECDSA signature.',
      'Give it View permission only: no Trade, no Transfer.',
      'Paste the key name and the private key here.',
    ],
  },
  bybit: {
    label: 'Bybit Card',
    detail: 'Beta: your Bybit balance and card spending.',
    beta: true,
    reads: 'Two Cents reads your Bybit funding balances and this month’s Bybit Card spending. Nothing else.',
    steps: [
      'In Bybit, open API management and create a system-generated key.',
      'Choose Read-Only. Leave Trade, Withdraw and Transfer off.',
      'Copy the key and the secret, and paste them here.',
    ],
  },
});

export const providerName = (p: ProviderChoice): string => PROVIDER_COPY[p].label;
