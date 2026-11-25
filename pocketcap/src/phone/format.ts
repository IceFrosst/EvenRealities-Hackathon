/** Strict EUR text input parsing and display formatting for the phone UI (no floats). */
import { formatEurCentsPlain } from '../contracts/index.ts';

export type EurInputResult =
  | { readonly ok: true; readonly cents: number }
  | { readonly ok: false; readonly message: string };

/** Largest amount accepted from a text field: €1,000,000.00. Keeps every sum a safe integer. */
export const MAX_INPUT_CENTS = 100_000_000;

/**
 * Parses "12", "12.5", "12.50", "12,50", "€12.50", "1 250.00" into integer cents.
 * Rejects negatives, more than two decimals, thousands separators that are ambiguous
 * ("1,250.00" or "1.250,00"), exponent notation and anything above MAX_INPUT_CENTS.
 * `allowZero` is for balances and saved amounts; spend amounts must be positive.
 */
export function parseEurInput(raw: string, options: { readonly allowZero?: boolean } = {}): EurInputResult {
  const text = raw.trim().replace(/^€\s*/, '').replace(/\s*(€|eur|euro|euros)$/i, '').replace(/[\s\u00a0\u202f]/g, '');
  if (text === '') return { ok: false, message: 'Enter an amount in euros, for example 12.50.' };
  const m = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(text);
  if (!m) return { ok: false, message: 'Use digits with up to two decimals, for example 12.50.' };
  const whole = Number(m[1]);
  const frac = m[2] === undefined ? 0 : Number(m[2].padEnd(2, '0'));
  const cents = whole * 100 + frac;
  if (cents > MAX_INPUT_CENTS) return { ok: false, message: 'That amount is too large for this preview.' };
  if (cents === 0 && !options.allowZero) return { ok: false, message: 'The amount must be more than €0.00.' };
  return { ok: true, cents };
}

/** "€12.50"; negative values get a leading minus. */
export function eur(cents: number): string {
  return formatEurCentsPlain(cents);
}

/** Editable text for an amount field ("12.50", no symbol). */
export function centsToInput(cents: number): string {
  return formatEurCentsPlain(cents).replace('€', '');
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
