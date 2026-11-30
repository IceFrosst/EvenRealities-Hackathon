import { formatMoneyPlain, isRtlLocale, type SupportedCurrency, type SupportedLocale } from '../contracts/index.ts';
import { formatLocalizedAmount, wrapLriPdi } from '../i18n/bidi.ts';

/** Headline / left / over amounts: no decimals when the amount is whole (€50), otherwise two (€37.50). */
export function compactMoney(cents: number, currency: SupportedCurrency, locale: SupportedLocale = 'en'): string {
  const plain = formatMoneyPlain(cents, currency).replace(/\.00$/, '');
  return isRtlLocale(locale) ? wrapLriPdi(plain) : plain;
}

/** Item lines: always two decimals (€12.00). */
export function fullMoney(cents: number, currency: SupportedCurrency, locale: SupportedLocale = 'en'): string {
  return formatLocalizedAmount(cents, locale, currency);
}
