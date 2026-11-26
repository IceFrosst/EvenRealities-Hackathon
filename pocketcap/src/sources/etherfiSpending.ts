/**
 * ether.fi card transactions -> this month's card spending (pure; no network, no storage, no DOM).
 *
 * The transaction enum values are not known in advance, so everything is classified defensively:
 *  - ONLY a completed or settled card spend with direction `outflow` counts toward category totals.
 *  - A pending card spend is listed and marked, never counted.
 *  - Top-ups, withdrawals, borrows, repayments and cashback are listed as non-spending.
 *  - Anything else (unknown type, unexpected direction or status, unreadable date or amount, a
 *    currency Two Cents cannot compare) is NEVER counted. It is listed under "Not counted" with its
 *    raw type.
 * Amounts (home currency = the profile's): `localAmount` when `localCurrency` is the home currency;
 * otherwise `amount` when `currency` is the home currency (both exact, rounded up); otherwise EUR, USD,
 * GBP, USDC and USDT (the last two as USD only) are converted as a LIABILITY with the 2% safe margin
 * using ECB rates. Any other currency (DAI, ETH, ...) is excluded and flagged (`hasExcludedSpend`).
 *
 * Transactions and merchant names live in memory in the phone UI only. They are never sent to a
 * model or to the explain route: only the per-category totals reach the session state.
 */
import type { SupportedCurrency } from '../contracts/money.ts';
import { FxError, convertDecimalToHomeMinor, isConvertibleSourceCurrency, type FxRates } from '../fx/convert.ts';
import { parseDecimal } from './etherfi.ts';

export const OTHER_BUCKET = 'other';

/** The small explicit table from ether.fi categories to the app's category ids. */
export const CATEGORY_MAP: Readonly<Record<string, string>> = Object.freeze({
  food_dining: 'dining',
  rideshare_delivery: 'transport',
  groceries: 'groceries',
  gas_fuel: 'transport',
  travel: 'discretionary',
  entertainment: 'entertainment',
  retail: 'shopping',
  health_pharmacy: 'health',
});

/** Unknown, null or missing categories go to the uncategorised bucket. */
export function mapCategory(raw: unknown): string {
  return typeof raw === 'string' && Object.hasOwn(CATEGORY_MAP, raw) ? CATEGORY_MAP[raw]! : OTHER_BUCKET;
}


const SPEND_TYPES: ReadonlySet<string> = new Set(['spend', 'card_spend', 'card_purchase', 'purchase', 'card_payment', 'payment']);
const NON_SPENDING_RE = /top_?up|withdraw|borrow|repay|cashback/;
const COMPLETED: ReadonlySet<string> = new Set(['completed', 'settled']);
const PENDING: ReadonlySet<string> = new Set(['pending', 'authorized', 'authorised', 'processing', 'in_progress']);

export interface EtherfiTransaction {
  readonly id: string;
  readonly date: string;
  readonly type: string;
  readonly direction: string;
  readonly status: string;
  readonly amount: string;
  readonly currency: string;
  readonly merchant: string;
  readonly category: string | null;
  readonly localAmount?: string;
  readonly localCurrency?: string;
}

export interface TransactionsPage {
  readonly transactions: readonly EtherfiTransaction[];
  /** Items the response held that could not be read at all (never counted). */
  readonly unreadable: number;
  readonly nextPage: number | null;
  readonly incomplete: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

function parseTransaction(v: unknown): EtherfiTransaction | null {
  if (!isObj(v)) return null;
  const { id, date, type, direction, status, amount, currency, merchant, category, localAmount, localCurrency } = v;
  if (!str(id, 200) || !str(date, 40) || !str(type, 80) || !str(direction, 40) || !str(status, 40)) return null;
  if (parseDecimal(amount) === null || typeof currency !== 'string' || !/^[A-Za-z0-9]{1,10}$/.test(currency)) return null;
  if (typeof merchant !== 'string' || merchant.length > 200) return null;
  if (category !== null && category !== undefined && typeof category !== 'string') return null;
  const hasLocal = localAmount !== undefined && localCurrency !== undefined;
  if (hasLocal && (parseDecimal(localAmount) === null || typeof localCurrency !== 'string' || !/^[A-Za-z0-9]{1,10}$/.test(localCurrency))) return null;
  return {
    id,
    date,
    type,
    direction,
    status,
    amount: amount as string,
    currency,
    merchant,
    category: typeof category === 'string' ? category : null,
    ...(hasLocal ? { localAmount: localAmount as string, localCurrency: localCurrency as string } : {}),
  };
}

/** Validates one /v1/etherfi/transactions body. Items that cannot be read are counted, not guessed at. */
export function parseTransactionsResponse(body: unknown): TransactionsPage | null {
  if (!isObj(body) || !Array.isArray(body.transactions) || body.transactions.length > 1000) return null;
  const { nextPage, incomplete } = body;
  if (nextPage !== null && !(typeof nextPage === 'number' && Number.isInteger(nextPage) && nextPage >= 1 && nextPage <= 200)) return null;
  if (typeof incomplete !== 'boolean') return null;
  const transactions: EtherfiTransaction[] = [];
  let unreadable = 0;
  for (const t of body.transactions) {
    const p = parseTransaction(t);
    if (p) transactions.push(p);
    else unreadable += 1;
  }
  return { transactions, unreadable, nextPage: nextPage as number | null, incomplete };
}

// ------------------------------------------------------------------ classification

export type RowKind = 'counted' | 'pending' | 'nonspending' | 'notcounted';

export interface SpendingRow {
  readonly id: string;
  readonly dateIso: string;
  readonly merchant: string;
  /** App category id (CATEGORY_MAP; `other` when unknown). */
  readonly categoryId: string;
  readonly kind: RowKind;
  /** Home-currency cents (positive), or null when not a readable, convertible amount. */
  readonly cents: number | null;
  /** The raw type as ether.fi sent it. */
  readonly rawType: string;
  /** Why a row is under Not counted (plain words), else null. */
  readonly note: string | null;
}

export interface CardSpending {
  /** UTC month, `YYYY-MM`. */
  readonly monthKey: string;
  /** Counted, pending and non-spending rows, newest first. */
  readonly rows: readonly SpendingRow[];
  /** Everything that is not counted and not a known non-spending type, with its raw type. */
  readonly notCounted: readonly SpendingRow[];
  /** Completed or settled card spend per app category id, in home-currency cents. The only thing that reaches the budget. */
  readonly byCategory: Readonly<Record<string, number>>;
  readonly totalCents: number;
  readonly pendingCents: number;
  /** Items that could not be read at all. */
  readonly unreadable: number;
  /** ether.fi (or the page cap) left more pages unread. */
  readonly incomplete: boolean;
  /** One plain sentence when spend in a currency that cannot be converted was left out; null otherwise. */
  readonly currencyNote: string | null;
  /** The home currency the totals are in. */
  readonly homeCurrency: SupportedCurrency;
  /** True when spend in a currency that cannot be converted (DAI, ETH, ...) was left out of the totals. */
  readonly hasExcludedSpend: boolean;
  /** True when spend in another currency needed an exchange rate that was missing or stale: totals are incomplete. */
  readonly fxMissing: boolean;
  /** The first source currency a counted or pending row was converted from, else null. */
  readonly convertedFrom: string | null;
  /** ECB reference date of the rates used for converted rows; null when nothing was converted. */
  readonly fxAsOfDate: string | null;
  readonly sample: boolean;
}

const norm = (s: string): string => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const cleanText = (s: string): string => s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();

export type Money =
  | { readonly kind: 'home'; readonly cents: number; readonly from: string | null }
  | { readonly kind: 'norates' }
  | { readonly kind: 'excluded'; readonly currency: string }
  | { readonly kind: 'unreadable' };

/** Liability: absolute value, rounded UP, converted with the 2% safe margin when the currency differs. */
export function liability(raw: string, from: string, home: SupportedCurrency, rates: FxRates | null): Money {
  const v = parseDecimal(raw);
  if (v === null) return { kind: 'unreadable' };
  const abs = v < 0n ? -v : v;
  try {
    const cents = convertDecimalToHomeMinor(abs, from, home, rates, 'LIABILITY');
    return { kind: 'home', cents, from: from === home ? null : from };
  } catch (e) {
    if (e instanceof FxError && e.code === 'MISSING_RATES') return { kind: 'norates' };
    return { kind: 'unreadable' };
  }
}

function moneyOf(tx: EtherfiTransaction, home: SupportedCurrency, rates: FxRates | null): Money {
  // 1. The card's own local currency is the home currency: exact, no conversion.
  if (tx.localAmount !== undefined && tx.localCurrency !== undefined && tx.localCurrency.toUpperCase() === home) {
    return liability(tx.localAmount, home, home, null);
  }
  const cur = tx.currency.toUpperCase();
  // 2. The charged currency is the home currency: exact.
  if (cur === home) return liability(tx.amount, home, home, null);
  // 3. Otherwise convert EUR/USD/GBP (and USDC/USDT as USD) with the safe margin. Nothing else (DAI, ETH, ...).
  if (isConvertibleSourceCurrency(cur)) return liability(tx.amount, cur, home, rates);
  return { kind: 'excluded', currency: cur };
}

function monthOf(iso: string): string | null {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 7);
}

export interface BuildOptions {
  /** `YYYY-MM` (UTC) of the budget month. */
  readonly monthKey: string;
  readonly sample?: boolean;
  readonly incomplete?: boolean;
  readonly unreadable?: number;
  /** The profile's home currency (default EUR). */
  readonly homeCurrency?: SupportedCurrency;
  /** Fresh ECB rates, needed only for spend in another currency; null/absent when not available or stale. */
  readonly fxRates?: FxRates | null;
}

/** Classifies the month's transactions and totals the completed card spend per app category. */
export function buildCardSpending(transactions: readonly EtherfiTransaction[], options: BuildOptions): CardSpending {
  const rows: SpendingRow[] = [];
  const notCounted: SpendingRow[] = [];
  const byCategory: Record<string, number> = {};
  let totalCents = 0;
  let pendingCents = 0;
  let currencyNote: string | null = null;
  let hasExcludedSpend = false;
  let fxMissing = false;
  let convertedFrom: string | null = null;
  const home = options.homeCurrency ?? 'EUR';
  const rates = options.fxRates ?? null;

  const seen = new Set<string>();
  for (const tx of transactions) {
    if (seen.has(tx.id)) continue;
    seen.add(tx.id);
    const parsedDate = Date.parse(tx.date);
    const month = monthOf(tx.date);
    // Outside the requested month: not part of this month's view at all.
    if (month !== null && month !== options.monthKey) continue;
    const type = norm(tx.type);
    const direction = norm(tx.direction);
    const status = norm(tx.status);
    const base = {
      id: tx.id,
      dateIso: month === null ? '' : new Date(parsedDate).toISOString(),
      merchant: clip(cleanText(tx.merchant), 80) || 'Unknown merchant',
      categoryId: mapCategory(tx.category),
      rawType: clip(cleanText(tx.type), 40),
    };
    const money = moneyOf(tx, home, rates);
    const out = (kind: RowKind, cents: number | null, note: string | null): SpendingRow => ({ ...base, kind, cents, note });
    const reject = (note: string): void => {
      notCounted.push(out('notcounted', money.kind === 'home' ? money.cents : null, note));
    };

    if (NON_SPENDING_RE.test(type)) {
      rows.push(out('nonspending', money.kind === 'home' ? money.cents : null, null));
      continue;
    }
    if (month === null) {
      reject('unreadable date');
      continue;
    }
    if (!SPEND_TYPES.has(type)) {
      reject('unknown type');
      continue;
    }
    if (direction !== 'outflow') {
      reject(`direction ${clip(cleanText(tx.direction), 20)}`);
      continue;
    }
    const completed = COMPLETED.has(status);
    const pending = PENDING.has(status);
    if (!completed && !pending) {
      reject(`status ${clip(cleanText(tx.status), 20)}`);
      continue;
    }
    if (money.kind === 'unreadable') {
      reject('unreadable amount');
      continue;
    }
    if (money.kind === 'norates') {
      fxMissing = true;
      reject('needs an exchange rate');
      continue;
    }
    if (money.kind === 'excluded') {
      hasExcludedSpend = true;
      currencyNote ??= `Spending in ${money.currency} can’t be converted, so it isn’t counted.`;
      reject(`${money.currency}, not converted`);
      continue;
    }
    if (money.from !== null) convertedFrom ??= money.from;
    if (completed) {
      byCategory[base.categoryId] = (byCategory[base.categoryId] ?? 0) + money.cents;
      totalCents += money.cents;
      rows.push(out('counted', money.cents, null));
    } else {
      pendingCents += money.cents;
      rows.push(out('pending', money.cents, null));
    }
  }
  const byDateDesc = (a: SpendingRow, b: SpendingRow): number => b.dateIso.localeCompare(a.dateIso) || a.id.localeCompare(b.id);
  rows.sort(byDateDesc);
  notCounted.sort(byDateDesc);
  return {
    monthKey: options.monthKey,
    rows,
    notCounted,
    byCategory,
    totalCents,
    pendingCents,
    unreadable: options.unreadable ?? 0,
    incomplete: options.incomplete ?? false,
    currencyNote,
    homeCurrency: home,
    hasExcludedSpend,
    fxMissing,
    convertedFrom,
    fxAsOfDate: convertedFrom !== null ? rates?.asOfDate ?? null : null,
    sample: options.sample ?? false,
  };
}

/** `from` / `to` for one UTC month, in the forms the server accepts. */
export function monthRange(nowMs: number): { readonly monthKey: string; readonly from: string; readonly to: string } {
  const d = new Date(nowMs);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const monthKey = `${y}-${String(m + 1).padStart(2, '0')}`;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return { monthKey, from: `${monthKey}-01T00:00:00Z`, to: `${monthKey}-${String(last).padStart(2, '0')}T23:59:59Z` };
}
