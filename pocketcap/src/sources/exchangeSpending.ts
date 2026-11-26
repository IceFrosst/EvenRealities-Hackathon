/**
 * Exchange/card data -> the app's numbers (pure; no network, no storage, no DOM).
 *
 *  - Balances: the `available` amount of fiat and stable balances, per currency, converted ONCE into the home
 *    currency in ASSET mode (src/fx/convert.ts). USDC and USDT count as USD. Anything else (other stablecoins,
 *    other fiat, crypto) is not counted and listed by symbol. Missing or stale rates -> `fxMissing` (the caller
 *    makes every answer REFRESH_REQUIRED).
 *  - Card spending: ONLY a `card_spend` with status `settled` counts toward the category totals. `pending` is shown
 *    and marked, never counted. `declined`, `refund` and `other` are listed under "Not counted" and never counted.
 *    Top-ups and transfers are not card activity and are not listed. Converted as LIABILITY (2% safe margin).
 *  - Categories: a small explicit table (MCC first, then the provider's category name); unknown -> Other.
 *
 * The result has the same shape as the ether.fi card spending (`CardSpending`), so Spending, the engine's category
 * limits and "Not counted" work unchanged. Transactions and merchant names stay in memory for the Spending list;
 * only the per-category TOTALS reach the session state. Nothing here is ever sent to a model.
 */
import type { SupportedCurrency } from '../contracts/money.ts';
import { FxError, convertDecimalToHomeMinor, isConvertibleSourceCurrency, type FxRates } from '../fx/convert.ts';
import { parseDecimal } from './etherfi.ts';
import { OTHER_BUCKET, liability, type CardSpending, type Money, type RowKind, type SpendingRow } from './etherfiSpending.ts';
import type { ExchangeBalance, ExchangeTx } from './exchange.ts';

// ------------------------------------------------------------------ categories

/** Card category names (as the Worker normalises them: lowercase, underscores) -> the app's category ids. */
export const EXCHANGE_CATEGORY_MAP: Readonly<Record<string, string>> = Object.freeze({
  groceries: 'groceries',
  supermarkets: 'groceries',
  grocery_stores: 'groceries',
  food_dining: 'dining',
  food_and_drink: 'dining',
  restaurants: 'dining',
  dining: 'dining',
  fast_food: 'dining',
  bars: 'dining',
  transport: 'transport',
  transportation: 'transport',
  taxi: 'transport',
  rideshare: 'transport',
  rideshare_delivery: 'transport',
  public_transport: 'transport',
  fuel: 'transport',
  gas_fuel: 'transport',
  travel: 'discretionary',
  airlines: 'discretionary',
  hotels: 'discretionary',
  lodging: 'discretionary',
  entertainment: 'entertainment',
  recreation: 'entertainment',
  shopping: 'shopping',
  retail: 'shopping',
  clothing: 'shopping',
  health: 'health',
  pharmacy: 'health',
  health_pharmacy: 'health',
  medical: 'health',
});

const MCC_GROUPS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['groceries', ['5411', '5422', '5441', '5451', '5462', '5499']],
  ['dining', ['5811', '5812', '5813', '5814']],
  ['transport', ['4111', '4112', '4121', '4131', '4784', '5541', '5542', '7523']],
  ['discretionary', ['4511', '4722', '7011', '3000', '3001', '3002', '3351', '3501', '3503', '3504']],
  ['entertainment', ['7832', '7841', '7922', '7929', '7932', '7933', '7991', '7993', '7994', '7996', '7997', '7998', '7999']],
  ['shopping', ['5311', '5651', '5691', '5699', '5732', '5734', '5942', '5944', '5945', '5999']],
  ['health', ['5912', '5122', '8011', '8021', '8031', '8041', '8042', '8043', '8049', '8050', '8062', '8071', '8099']],
];
/** MCC -> app category id. */
export const MCC_MAP: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(MCC_GROUPS.flatMap(([cat, codes]) => codes.map((c) => [c, cat] as const))),
);

/** MCC first (more precise), then the provider's category name; anything else is Other. */
export function mapExchangeCategory(category: string | null, mcc: string | undefined): string {
  if (mcc !== undefined && Object.hasOwn(MCC_MAP, mcc)) return MCC_MAP[mcc]!;
  if (category !== null && Object.hasOwn(EXCHANGE_CATEGORY_MAP, category)) return EXCHANGE_CATEGORY_MAP[category]!;
  return OTHER_BUCKET;
}

// ------------------------------------------------------------------ balances

export interface BalanceSummary {
  /** Own money in the home currency (cents, >= 0). 0 with `fxMissing` when a needed rate was missing. */
  readonly ownCents: number;
  /** The first counted currency that needed converting (USDC and USDT show as themselves), else null. */
  readonly convertedFrom: string | null;
  readonly fxMissing: boolean;
  /** Symbols with a non-zero amount that were left out (not fiat or stable money Two Cents can compare). */
  readonly notCounted: readonly string[];
  /** The counted currency holding the most (a hint for the home currency), else null. */
  readonly sourceCurrency: string | null;
}

/**
 * Sums `available` per counted currency (exact, 1e-18 units) and converts each sum once, ASSET mode:
 * same currency exact, otherwise floor with a 2% safe margin. A negative total is floored at zero.
 */
export function summariseBalances(balances: readonly ExchangeBalance[], home: SupportedCurrency, rates: FxRates | null): BalanceSummary {
  const sums = new Map<string, bigint>();
  const skipped = new Set<string>();
  for (const b of balances) {
    const amount = parseDecimal(b.available);
    if (amount === null) continue;
    const cur = b.currency.toUpperCase();
    if (isConvertibleSourceCurrency(cur)) sums.set(cur, (sums.get(cur) ?? 0n) + amount);
    else if (amount !== 0n) skipped.add(cur);
  }
  let total = 0;
  let convertedFrom: string | null = null;
  let fxMissing = false;
  let sourceCurrency: string | null = null;
  let best = 0n;
  for (const [cur, amount] of sums) {
    if (amount > best) {
      best = amount;
      sourceCurrency = cur;
    }
    if (amount === 0n) continue;
    if (cur !== home) convertedFrom ??= cur;
    try {
      total += convertDecimalToHomeMinor(amount, cur, home, cur === home ? null : rates, 'ASSET');
    } catch (e) {
      if (!(e instanceof FxError)) throw e;
      fxMissing = true;
    }
  }
  return {
    ownCents: fxMissing ? 0 : Math.max(0, total),
    convertedFrom,
    fxMissing,
    notCounted: [...skipped].sort(),
    sourceCurrency,
  };
}

/** Whether any counted balance needs an exchange rate to reach the home currency. */
export function balancesNeedFx(balances: readonly ExchangeBalance[], home: SupportedCurrency): boolean {
  return balances.some((b) => {
    const cur = b.currency.toUpperCase();
    const amount = parseDecimal(b.available);
    return isConvertibleSourceCurrency(cur) && cur !== home && amount !== null && amount !== 0n;
  });
}

// ------------------------------------------------------------------ spending

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const clean = (s: string): string => s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();

export interface ExchangeSpendingOptions {
  /** `YYYY-MM` (UTC) of the budget month. */
  readonly monthKey: string;
  readonly homeCurrency?: SupportedCurrency;
  readonly fxRates?: FxRates | null;
  readonly incomplete?: boolean;
}

/** Whether any in-month card spend is in a currency other than the home currency (so rates are needed). */
export function spendingNeedsFx(txs: readonly ExchangeTx[], monthKey: string, home: SupportedCurrency): boolean {
  return txs.some((t) => t.kind === 'card_spend' && t.date.slice(0, 7) === monthKey && t.currency !== home);
}

/** Classifies the month's transactions and totals settled card spend per app category (home-currency cents). */
export function buildExchangeSpending(txs: readonly ExchangeTx[], options: ExchangeSpendingOptions): CardSpending {
  const home = options.homeCurrency ?? 'EUR';
  const rates = options.fxRates ?? null;
  const rows: SpendingRow[] = [];
  const notCounted: SpendingRow[] = [];
  const byCategory: Record<string, number> = {};
  let totalCents = 0;
  let pendingCents = 0;
  let currencyNote: string | null = null;
  let hasExcludedSpend = false;
  let fxMissing = false;
  let convertedFrom: string | null = null;
  const seen = new Set<string>();

  for (const tx of txs) {
    if (seen.has(tx.id)) continue;
    seen.add(tx.id);
    if (tx.date.slice(0, 7) !== options.monthKey) continue; // this month only
    // Top-ups and transfers are not card activity.
    if (tx.kind === 'topup' || tx.kind === 'transfer') continue;
    const base = {
      id: tx.id,
      dateIso: tx.date,
      merchant: clip(clean(tx.merchant), 80) || 'Unknown merchant',
      categoryId: mapExchangeCategory(tx.category, tx.mcc),
    };
    const money: Money =
      tx.currency === home
        ? liability(tx.amount, home, home, null)
        : isConvertibleSourceCurrency(tx.currency)
          ? liability(tx.amount, tx.currency, home, rates)
          : { kind: 'excluded', currency: tx.currency };
    const cents = money.kind === 'home' ? money.cents : null;
    const reject = (rawType: string, note: string | null): void => {
      notCounted.push({ ...base, kind: 'notcounted', cents, rawType, note });
    };
    const out = (kind: RowKind): SpendingRow => ({ ...base, kind, cents, rawType: 'card_spend', note: null });

    if (tx.kind === 'refund') {
      reject('refund', 'refunds are not netted');
      continue;
    }
    if (tx.kind === 'other') {
      reject('other', 'not a card purchase');
      continue;
    }
    if (tx.status === 'declined') {
      reject('declined', 'declined');
      continue;
    }
    if (tx.status !== 'settled' && tx.status !== 'pending') {
      reject('card_spend', `status ${tx.status}`);
      continue;
    }
    if (money.kind === 'unreadable') {
      reject('card_spend', 'unreadable amount');
      continue;
    }
    if (money.kind === 'norates') {
      fxMissing = true;
      reject('card_spend', 'needs an exchange rate');
      continue;
    }
    if (money.kind === 'excluded') {
      hasExcludedSpend = true;
      currencyNote ??= `Spending in ${money.currency} can’t be converted, so it isn’t counted.`;
      reject('card_spend', `${money.currency}, not converted`);
      continue;
    }
    if (money.from !== null) convertedFrom ??= money.from;
    if (tx.status === 'settled') {
      byCategory[base.categoryId] = (byCategory[base.categoryId] ?? 0) + money.cents;
      totalCents += money.cents;
      rows.push(out('counted'));
    } else {
      pendingCents += money.cents;
      rows.push(out('pending'));
    }
  }
  const newest = (a: SpendingRow, b: SpendingRow): number => b.dateIso.localeCompare(a.dateIso) || a.id.localeCompare(b.id);
  rows.sort(newest);
  notCounted.sort(newest);
  return {
    monthKey: options.monthKey,
    rows,
    notCounted,
    byCategory,
    totalCents,
    pendingCents,
    unreadable: 0,
    incomplete: options.incomplete ?? false,
    currencyNote,
    homeCurrency: home,
    hasExcludedSpend,
    fxMissing,
    convertedFrom,
    fxAsOfDate: convertedFrom !== null ? rates?.asOfDate ?? null : null,
    sample: false,
  };
}
