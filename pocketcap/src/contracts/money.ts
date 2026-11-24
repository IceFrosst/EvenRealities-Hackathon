import { ContractValidationError } from './validation.ts';

export const CURRENCY_EUR = 'EUR' as const;
export type EurCurrency = typeof CURRENCY_EUR;

export function isValidSafeIntegerCents(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isSafeInteger(value);
}

export function assertSafeIntegerCents(value: unknown, field: string): number {
  if (!isValidSafeIntegerCents(value)) {
    throw new ContractValidationError(
      field,
      'must be an integer number of EUR cents (floats, NaN, and Infinity are rejected)',
      'INVALID_INTEGER_CENTS',
    );
  }
  return value;
}

export function assertNonNegativeEurCents(value: unknown, field: string): number {
  const cents = assertSafeIntegerCents(value, field);
  if (cents < 0) {
    throw new ContractValidationError(
      field,
      'must be >= 0 EUR cents',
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
      'must be > 0 EUR cents',
      'NON_POSITIVE_CENTS',
    );
  }
  return cents;
}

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

export function formatEurCentsPlain(cents: number): string {
  assertSafeIntegerCents(cents, 'cents');
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  return `${sign}€${whole}.${String(frac).padStart(2, '0')}`;
}
