import { ContractValidationError } from './validation.ts';

export const CURRENCY_EUR = 'EUR' as const;
/** Closed set of 2-decimal ISO 4217 home currencies. */
export const SUPPORTED_CURRENCIES = ['EUR', 'USD', 'GBP'] as const;
export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];
/** Legacy alias: EUR was the only currency before multi-currency. */
export type EurCurrency = typeof CURRENCY_EUR;

export const CURRENCY_SYMBOLS: Readonly<Record<SupportedCurrency, string>> = { EUR: '€', USD: '$', GBP: '£' };

export function isSupportedCurrency(value: unknown): value is SupportedCurrency {
  return typeof value === 'string' && (SUPPORTED_CURRENCIES as readonly string[]).includes(value);
}

export function isValidSafeIntegerCents(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isSafeInteger(value);
}

export function assertSafeIntegerCents(value: unknown, field: string): number {
  if (!isValidSafeIntegerCents(value)) {
    throw new ContractValidationError(
      field,
      'must be an integer number of minor units (cents/pence) (floats, NaN, and Infinity are rejected)',
      'INVALID_INTEGER_CENTS',
    );
  }
  return value;
}

export function assertNonNegativeMinorUnits(value: unknown, field: string): number {
  return assertNonNegativeEurCents(value, field);
}

export function assertPositiveMinorUnits(value: unknown, field: string): number {
  return assertPositiveEurCents(value, field);
}

export function assertNonNegativeEurCents(value: unknown, field: string): number {
  const cents = assertSafeIntegerCents(value, field);
  if (cents < 0) {
    throw new ContractValidationError(
      field,
      'must be >= 0 minor units',
      'NEGATIVE_CENTS',
    );
  }
  return cents;
}

export function assertPositiveEurCents(value: unknown, field: string): number {
  const cents = assertSafeIntegerCents(value, field);
  if (cents <= 0) {
    throw new ContractValidationError(
      field,
      'must be > 0 minor units',
      'NON_POSITIVE_CENTS',
    );
  }
  return cents;
}

export function assertSupportedCurrency(value: unknown, field: string): SupportedCurrency {
  if (!isSupportedCurrency(value)) {
    throw new ContractValidationError(
      field,
      'currency must be one of EUR, USD, GBP',
      'UNSUPPORTED_CURRENCY',
    );
  }
  return value;
}

/** Strict EUR-only assertion kept for legacy callers. */
export function assertEurCurrency(value: unknown, field: string): EurCurrency {
  if (value !== CURRENCY_EUR) {
    throw new ContractValidationError(
      field,
      'only EUR currency is supported',
      'UNSUPPORTED_CURRENCY',
    );
  }
  return CURRENCY_EUR;
}

export function formatMoneyPlain(cents: number, currency: SupportedCurrency): string {
  assertSafeIntegerCents(cents, 'cents');
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  return `${sign}${CURRENCY_SYMBOLS[currency]}${whole}.${String(frac).padStart(2, '0')}`;
}

export function formatEurCentsPlain(cents: number): string {
  return formatMoneyPlain(cents, 'EUR');
}
