import { assertEnumValue } from './validation.ts';

export const SUPPORTED_LOCALES = ['en', 'zh', 'hi', 'es', 'ar', 'fr', 'bn'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export function isSupportedLocale(value: unknown): value is SupportedLocale {
  return typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

export function assertSupportedLocale(value: unknown, field = 'locale'): SupportedLocale {
  return assertEnumValue(value, SUPPORTED_LOCALES, field);
}

export function isRtlLocale(locale: SupportedLocale): boolean {
  return locale === 'ar';
}
