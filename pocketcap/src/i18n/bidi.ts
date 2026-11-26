import { isRtlLocale, type SupportedLocale } from '../contracts/locale.ts';
import { formatMoneyPlain, type SupportedCurrency } from '../contracts/money.ts';

export const LRI = '\u2066';
export const PDI = '\u2069';

/**
 * Strips ASCII/C1 control characters and Unicode bidirectional override/isolate marks
 * from untrusted model or transcript text so arbitrary strings cannot hijack RTL/LTR layout
 * or inject invisible formatting characters.
 */
const CONTROL_AND_BIDI_RE =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

export function sanitizeUntrustedText(raw: string, maxCodePoints = 120): string {
  const stripped = raw.replace(CONTROL_AND_BIDI_RE, ' ').replace(/\s+/g, ' ').trim();
  if (maxCodePoints <= 0) {
    return '';
  }
  const codePoints = Array.from(stripped);
  if (codePoints.length <= maxCodePoints) {
    return stripped;
  }
  if (maxCodePoints === 1) {
    return '…';
  }
  return `${codePoints.slice(0, maxCodePoints - 1).join('').trimEnd()}…`;
}

/**
 * Wraps an LTR token (such as a formatted EUR amount) in Unicode LRI/PDI isolates
 * so digits and currency symbols stay left-to-right inside Arabic RTL lines.
 */
export function wrapLriPdi(ltrToken: string): string {
  const cleaned = sanitizeUntrustedText(ltrToken, 64);
  return `${LRI}${cleaned}${PDI}`;
}

export function formatLocalizedAmount(
  cents: number,
  locale: SupportedLocale,
  currency: SupportedCurrency = 'EUR',
): string {
  const plain = formatMoneyPlain(cents, currency);
  return isRtlLocale(locale) ? wrapLriPdi(plain) : plain;
}

export function formatLocalizedEurAmount(cents: number, locale: SupportedLocale): string {
  return formatLocalizedAmount(cents, locale, 'EUR');
}

const AMOUNT_TOKEN_RE = /-?(?:€|\$|£)\d+(?:\.\d{2})?/g;

/**
 * Sanitizes untrusted text (stripping all control and bidi-override characters first),
 * then wraps any €/$/£ amount tokens in Unicode LRI/PDI isolates when rendering Arabic RTL.
 */
export function formatRtlSafeText(
  rawText: string,
  locale: SupportedLocale,
  maxCodePoints = 120,
): string {
  const clean = sanitizeUntrustedText(rawText, maxCodePoints);
  if (!isRtlLocale(locale)) {
    return clean;
  }
  return clean.replace(AMOUNT_TOKEN_RE, (match) => `${LRI}${match}${PDI}`);
}
