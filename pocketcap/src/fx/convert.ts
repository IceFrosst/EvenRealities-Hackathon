/**
 * Boundary FX conversion for Two Cents (pure, BigInt only, zero floats, zero hardcoded rates).
 *
 * The engine stays strictly single-currency; money from a source in another currency is converted
 * ONCE at the boundary into the profile's home currency, in the safe direction:
 *  - same currency: exact 1:1, no margin;
 *  - different currency (USDC/USDT count as USD but still differ from a USD label): a 200 bps margin
 *      ASSET     (balances, income):  amount >= 0 -> floor(amount * 0.98 * rate)
 *                                     amount <  0 -> -ceil(|amount| * 1.02 * rate)   (debt grows)
 *      LIABILITY (spend, bills, prices): amount >= 0 -> ceil(amount * 1.02 * rate)
 * Rates are ECB reference rates against EUR (`rates.X` = units of X per 1 EUR), so a cross rate is
 * one exact rational step `amount * rateTo / rateFrom`.
 * Rates older than 96 h from `publishedAtIso` are stale: callers must fail closed (REFRESH_REQUIRED).
 */
import { SUPPORTED_CURRENCIES, isSupportedCurrency, type SupportedCurrency } from '../contracts/money.ts';

export const FX_MARGIN_BPS = 200n;
export const FX_MAX_AGE_MS = 96 * 3600 * 1000;
export const CONVERTIBLE_SOURCE_CURRENCIES = ['EUR', 'USD', 'GBP', 'USDC', 'USDT'] as const;
export type ConvertibleSourceCurrency = (typeof CONVERTIBLE_SOURCE_CURRENCIES)[number];
export type FxMode = 'ASSET' | 'LIABILITY';

const BPS = 10_000n;
const RATE_SCALE_DIGITS = 6;
const RATE_SCALE = 10n ** BigInt(RATE_SCALE_DIGITS);
/** Source amounts are decimals scaled by 1e-18; minor units (cents) are 1e-2. */
const MINOR_DIVISOR = 10n ** 16n;

export interface FxRates {
  readonly base: 'EUR';
  readonly asOfDate: string;
  readonly publishedAtIso: string;
  readonly fetchedAtIso: string;
  readonly rates: Readonly<Record<SupportedCurrency, string>>;
}

export class FxError extends Error {
  readonly code: 'UNSUPPORTED_SOURCE_CURRENCY' | 'INVALID_RATE' | 'MISSING_RATES' | 'INVALID_AMOUNT';
  constructor(code: FxError['code'], message: string) {
    super(message);
    this.name = 'FxError';
    this.code = code;
  }
}

export function isConvertibleSourceCurrency(value: unknown): value is ConvertibleSourceCurrency {
  return typeof value === 'string' && (CONVERTIBLE_SOURCE_CURRENCIES as readonly string[]).includes(value);
}

/** Maps a source label to the currency whose rate applies; only USDC/USDT map to USD. */
export function fxCurrencyOf(source: ConvertibleSourceCurrency): SupportedCurrency {
  return source === 'USDC' || source === 'USDT' ? 'USD' : source;
}

/** "1.0842" -> 1084200n (1e6 scale). Strictly a positive decimal with <= 6 fraction digits. */
export function parseRateScaled(raw: unknown): bigint {
  if (typeof raw !== 'string' || !/^\d{1,6}(?:\.\d{1,6})?$/.test(raw)) {
    throw new FxError('INVALID_RATE', 'rate must be a positive decimal string');
  }
  const [whole, frac = ''] = raw.split('.');
  const scaled = BigInt(whole!) * RATE_SCALE + BigInt(frac.padEnd(RATE_SCALE_DIGITS, '0'));
  if (scaled <= 0n) throw new FxError('INVALID_RATE', 'rate must be positive');
  return scaled;
}

/** True when the rates are older than 96 h (or unparseable / from the future beyond a day). */
export function isFxStale(publishedAtIso: string, nowMs: number): boolean {
  const published = Date.parse(publishedAtIso);
  if (!Number.isFinite(published) || !Number.isFinite(nowMs)) return true;
  return nowMs - published > FX_MAX_AGE_MS;
}

/** Validates a `GET /v1/fx/rates` JSON body. Returns null for anything that is not exactly the contract. */
export function parseFxRates(input: unknown): FxRates | null {
  if (typeof input !== 'object' || input === null) return null;
  const o = input as Record<string, unknown>;
  const rates = o.rates;
  if (o.base !== 'EUR' || typeof rates !== 'object' || rates === null) return null;
  if (typeof o.asOfDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.asOfDate)) return null;
  if (typeof o.publishedAtIso !== 'string' || !Number.isFinite(Date.parse(o.publishedAtIso))) return null;
  if (typeof o.fetchedAtIso !== 'string' || !Number.isFinite(Date.parse(o.fetchedAtIso))) return null;
  const r = rates as Record<string, unknown>;
  const out: Partial<Record<SupportedCurrency, string>> = {};
  try {
    for (const c of SUPPORTED_CURRENCIES) {
      parseRateScaled(r[c]);
      out[c] = r[c] as string;
    }
    if (parseRateScaled(out.EUR) !== RATE_SCALE) return null;
  } catch {
    return null;
  }
  return {
    base: 'EUR',
    asOfDate: o.asOfDate,
    publishedAtIso: o.publishedAtIso,
    fetchedAtIso: o.fetchedAtIso,
    rates: out as Record<SupportedCurrency, string>,
  };
}

function ceilDiv(n: bigint, d: bigint): bigint {
  return (n + d - 1n) / d;
}

/**
 * Converts `decimal1e18` (source amount x 1e18, e.g. USD) into integer minor units of `to`.
 * `rates` may be null only when the source label equals `to` (exact 1:1, nothing to fetch).
 * Callers check staleness (`isFxStale`) before using non-identity conversions.
 */
export function convertDecimalToHomeMinor(
  decimal1e18: bigint,
  from: string,
  to: SupportedCurrency,
  rates: FxRates | null,
  mode: FxMode,
): number {
  if (!isConvertibleSourceCurrency(from)) {
    throw new FxError('UNSUPPORTED_SOURCE_CURRENCY', `${String(from)} cannot be converted`);
  }
  if (!isSupportedCurrency(to)) throw new FxError('UNSUPPORTED_SOURCE_CURRENCY', `${String(to)} is not a home currency`);
  if (typeof decimal1e18 !== 'bigint') throw new FxError('INVALID_AMOUNT', 'amount must be a bigint');

  const negative = decimal1e18 < 0n;
  const abs = negative ? -decimal1e18 : decimal1e18;
  if (mode === 'LIABILITY' && negative) throw new FxError('INVALID_AMOUNT', 'a liability cannot be negative');

  let result: bigint;
  if (from === to) {
    // Same currency: exact 1:1. Fractions of a minor unit round in the safe direction.
    result = mode === 'LIABILITY' ? ceilDiv(abs, MINOR_DIVISOR) : negative ? -ceilDiv(abs, MINOR_DIVISOR) : abs / MINOR_DIVISOR;
  } else {
    if (rates === null) throw new FxError('MISSING_RATES', 'FX rates are required');
    const rateFrom = parseRateScaled(rates.rates[fxCurrencyOf(from)]);
    const rateTo = parseRateScaled(rates.rates[to]);
    const den = rateFrom * BPS * MINOR_DIVISOR;
    if (mode === 'LIABILITY') {
      result = ceilDiv(abs * rateTo * (BPS + FX_MARGIN_BPS), den);
    } else if (negative) {
      result = -ceilDiv(abs * rateTo * (BPS + FX_MARGIN_BPS), den);
    } else {
      result = (abs * rateTo * (BPS - FX_MARGIN_BPS)) / den;
    }
  }
  if (result > BigInt(Number.MAX_SAFE_INTEGER) || result < -BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new FxError('INVALID_AMOUNT', 'converted amount is not a safe integer');
  }
  return Number(result);
}
