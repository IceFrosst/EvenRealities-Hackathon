// Closed-world currency guard for model-generated explanation text. Pure; no I/O.
import { CURRENCY_SYMBOLS } from './shared/openai.mjs';

const ISO_CODES = [
  'EUR', 'USD', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD', 'NZD', 'CNY', 'INR', 'HKD', 'SGD', 'SEK', 'NOK', 'DKK',
  'PLN', 'CZK', 'HUF', 'RON', 'BGN', 'TRY', 'MXN', 'BRL', 'ZAR', 'KRW', 'RUB', 'AED', 'SAR', 'THB', 'ILS',
];

// Currency words (whole words, case-insensitive) owned by each home currency. Other words are always foreign.
const HOME_WORDS: Record<string, string[]> = {
  EUR: ['euro', 'euros'],
  USD: ['dollar', 'dollars'],
  GBP: ['pound', 'pounds', 'pound sterling', 'pounds sterling', 'quid'],
};
const ALL_WORDS = [
  'euro', 'euros', 'dollar', 'dollars', 'pound', 'pounds', 'pound sterling', 'pounds sterling', 'quid', 'yen', 'franc', 'francs',
  'yuan', 'renminbi', 'rupee', 'rupees', 'krona', 'kronor', 'krone', 'kroner', 'peso', 'pesos', 'rouble',
  'roubles', 'ruble', 'rubles', 'zloty', 'rand', 'lira', 'forint', 'shekel', 'shekels', 'baht', 'dirham', 'riyal',
];
// Qualified dollars are foreign even when home is USD.
const QUALIFIED_DOLLAR = /(?<![a-z])(?:canadian|australian|new zealand|hong kong|singapore|mexican|taiwan|brazilian)\s+dollars?(?![a-z])/i;

const wordRe = (w: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/ /g, '\\s+')}(?![\\p{L}\\p{N}])`, 'iu');

/** True when `text` mentions no currency other than `home`. */
export function explainTextAllowed(text: string, home: string): boolean {
  const homeSym = (CURRENCY_SYMBOLS as Record<string, string>)[home];
  if (!homeSym) return false;
  const t = text.normalize('NFKC').replace(/\p{Cf}/gu, '');
  for (const ch of t.match(/\p{Sc}/gu) ?? []) if (ch !== homeSym) return false;
  if (home === 'USD') {
    for (const m of t.matchAll(/([A-Za-z]{1,3})\$/g)) if (m[1]!.toUpperCase() !== 'US' || m[1] !== m[1]!.toUpperCase()) return false;
  }
  for (const code of ISO_CODES) {
    if (code !== home && new RegExp(`(?<![A-Za-z0-9])${code}(?![A-Za-z0-9])`).test(t)) return false;
  }
  if (QUALIFIED_DOLLAR.test(t)) return false;
  const own = new Set(HOME_WORDS[home] ?? []);
  for (const w of ALL_WORDS) {
    if (!own.has(w) && wordRe(w).test(t)) return false;
  }
  return true;
}
