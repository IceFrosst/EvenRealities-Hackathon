/** Strict home-currency text input parsing and display formatting for the phone UI (no floats). */
import { CURRENCY_SYMBOLS, formatMoneyPlain, type SupportedCurrency } from '../contracts/index.ts';

export type EurInputResult =
  | { readonly ok: true; readonly cents: number }
  | { readonly ok: false; readonly message: string };
export type MoneyInputResult = EurInputResult;

/** Largest amount accepted from a text field: 1,000,000.00 in the home currency. Keeps every sum a safe integer. */
export const MAX_INPUT_CENTS = 100_000_000;

const CURRENCY_WORDS: Readonly<Record<SupportedCurrency, string>> = {
  EUR: 'euros',
  USD: 'dollars',
  GBP: 'pounds',
};
const WORD_SUFFIX: Readonly<Record<SupportedCurrency, RegExp>> = {
  EUR: /\s*(€|eur|euro|euros)$/i,
  USD: /\s*(\$|usd|dollar|dollars)$/i,
  GBP: /\s*(£|gbp|pound|pounds)$/i,
};

/**
 * Parses "12", "12.5", "12.50", "12,50", "€12.50", "1 250.00" into integer cents of `currency`
 * (the leading symbol and trailing code/word are accepted only for that currency).
 * Rejects negatives, more than two decimals, thousands separators that are ambiguous
 * ("1,250.00" or "1.250,00"), exponent notation and anything above MAX_INPUT_CENTS.
 * `allowZero` is for balances and saved amounts; spend amounts must be positive.
 */
export function parseMoneyInput(
  raw: string,
  currency: SupportedCurrency,
  options: { readonly allowZero?: boolean } = {},
): MoneyInputResult {
  const sym = CURRENCY_SYMBOLS[currency];
  const text = raw.trim();
  const stripped = (text.startsWith(sym) ? text.slice(sym.length) : text).trim().replace(WORD_SUFFIX[currency], '').replace(/[\s\u00a0\u202f]/g, '');
  if (stripped === '') return { ok: false, message: `Enter an amount in ${CURRENCY_WORDS[currency]}, for example 12.50.` };
  const m = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(stripped);
  if (!m) return { ok: false, message: 'Use digits with up to two decimals, for example 12.50.' };
  const whole = Number(m[1]);
  const frac = m[2] === undefined ? 0 : Number(m[2].padEnd(2, '0'));
  const cents = whole * 100 + frac;
  if (cents > MAX_INPUT_CENTS) return { ok: false, message: 'That amount is too large for this preview.' };
  if (cents === 0 && !options.allowZero) return { ok: false, message: `The amount must be more than ${formatMoneyPlain(0, currency)}.` };
  return { ok: true, cents };
}

/** EUR form kept for callers that are EUR-only. */
export function parseEurInput(raw: string, options: { readonly allowZero?: boolean } = {}): EurInputResult {
  return parseMoneyInput(raw, 'EUR', options);
}

/** "€12.50" / "$12.50" / "£12.50"; negative values get a leading minus. EUR unless a currency is given. */
export function eur(cents: number, currency: SupportedCurrency = 'EUR'): string {
  return formatMoneyPlain(cents, currency);
}

/** Hero display amount: drops trailing ".00" on whole units ("€20"), keeps cents when non-zero ("€37.50"). */
export function eurCompact(cents: number, currency: SupportedCurrency = 'EUR'): string {
  const text = formatMoneyPlain(cents, currency);
  return cents % 100 === 0 ? text.replace(/\.00$/, '') : text;
}

/** Editable text for an amount field ("12.50", no symbol). */
export function centsToInput(cents: number): string {
  return formatMoneyPlain(cents, 'EUR').replace('€', '');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/** "27 Nov" in UTC (deterministic across machines and time zones). */
export function shortDay(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()] ?? ''}`;
}

/** "November 2026" in UTC. */
export function monthLabel(iso: string): string {
  const d = new Date(iso);
  return `${MONTHS_LONG[d.getUTCMonth()] ?? ''} ${d.getUTCFullYear()}`;
}

/** "2026-11" in UTC. */
export function utcMonthKey(iso: string): string {
  return new Date(iso).toISOString().slice(0, 7);
}

/** "2026-11-30" (value for <input type="date">), UTC. */
export function isoToDateInput(iso: string): string {
  return new Date(iso).toISOString().slice(0, 10);
}

/** Replaces the date of `baseIso` with `yyyyMmDd`, keeping its UTC time of day. Null if invalid. */
export function dateInputToIso(yyyyMmDd: string, baseIso: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(yyyyMmDd)) return null;
  const time = new Date(baseIso).toISOString().slice(10);
  const out = `${yyyyMmDd}${time}`;
  const ms = Date.parse(out);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== yyyyMmDd) return null;
  return out;
}
