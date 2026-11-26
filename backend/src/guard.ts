// Closed-world, FAIL-CLOSED currency guard for model-generated explanation text. Pure; no I/O.
// A wrongly rejected explanation only makes the app show its on-device template, so over-rejection is acceptable.
import { CURRENCY_SYMBOLS } from './shared/openai.mjs';

// Broad ISO list. Matched case-insensitively, whole token. Codes that are also common English words are
// matched upper-case only (the amount-adjacent check in step 5 still catches them in any case).
const ISO_CODES = [
  'EUR', 'USD', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD', 'NZD', 'CNY', 'RMB', 'INR', 'HKD', 'SGD', 'SEK', 'NOK', 'DKK',
  'PLN', 'CZK', 'HUF', 'RON', 'BGN', 'MXN', 'BRL', 'ZAR', 'KRW', 'RUB', 'AED', 'SAR', 'THB', 'ILS',
  'TWD', 'IDR', 'MYR', 'PHP', 'VND', 'EGP', 'NGN', 'KES', 'GHS', 'PKR', 'BDT', 'LKR', 'UAH', 'ARS', 'CLP',
  'QAR', 'KWD', 'BHD', 'OMR', 'JOD', 'TND', 'ISK', 'RSD', 'KZT', 'HRK', 'XAU', 'XAG', 'BTC', 'ETH',
];
const ISO_UPPER_ONLY = ['TRY', 'MAD', 'PEN', 'COP', 'GEL'];

// word -> home currencies that own it. Words with no owner are foreign for every home currency.
const WORD_OWNERS: Record<string, string[]> = {
  euro: ['EUR'], euros: ['EUR'],
  dollar: ['USD'], dollars: ['USD'],
  pound: ['GBP'], pounds: ['GBP'], sterling: ['GBP'], quid: ['GBP'],
  cent: ['EUR', 'USD'], cents: ['EUR', 'USD'],
  penny: ['GBP'], pence: ['GBP'], pennies: ['GBP'],
  // locale words used by the shared prompts (dólar, dólares, dollar, डॉलर, ডলার, دولار, 美元) + euro/pound translations
  'dólar': ['USD'], 'dólares': ['USD'], 'dolar': ['USD'], 'dolares': ['USD'], 'डॉलर': ['USD'], 'ডলার': ['USD'],
  'دولار': ['USD'], '美元': ['USD'],
  'يورو': ['EUR'], 'यूरो': ['EUR'], 'ইউরো': ['EUR'], '欧元': ['EUR'], '歐元': ['EUR'],
  '英镑': ['GBP'], '英鎊': ['GBP'], 'पाउंड': ['GBP'], 'পাউন্ড': ['GBP'],
};
const FOREIGN_WORDS = [
  'yen', 'yenes', 'yuan', 'renminbi', 'rupee', 'rupees', 'rand', 'peso', 'pesos', 'franc', 'francs', 'franco', 'francos',
  'krona', 'krone', 'kronor', 'kroner', 'kronen', 'zloty', 'zlotys', 'zlotych', 'lira', 'lire', 'real', 'reals', 'reais', 'ruble', 'rubles',
  'rouble', 'roubles', 'won', 'dinar', 'dinars', 'dirham', 'dirhams', 'riyal', 'riyals', 'rial', 'rials', 'shekel',
  'shekels', 'sheqel', 'baht', 'ringgit', 'rupiah', 'dong', 'forint', 'koruna', 'koruny', 'korun', 'lev', 'leva', 'leu',
  'lei', 'hryvnia', 'hryvnias', 'taka', 'naira', 'cedi', 'cedis', 'shilling', 'shillings', 'kwacha', 'libra', 'libras',
  'livre', 'livres', 'centavo', 'centavos', 'centime', 'centimes', 'cêntimo', 'céntimo', 'pfund', 'bitcoin',
  'ether', 'ethereum', 'usdt', 'usdc',
  '円', '日元', '日圓', '人民币', '人民幣', '元', '卢比', '盧比', 'रुपये', 'रुपया', 'টাকা', 'روبية', 'ريال', 'درهم', 'دينار',
  '원', '卢布', 'फ्रैंक', 'ফ্র্যাঙ্ক', 'فرنك', 'येन', 'ইয়েন', 'يوان',
  'kč', 'zł',
];
const WORDS: Array<[string, string[]]> = [
  ...Object.entries(WORD_OWNERS),
  ...FOREIGN_WORDS.map((w): [string, string[]] => [w, []]),
];

// Words allowed directly before an owned (home) currency word / before '$'. Anything else alphabetic is a qualifier.
const FUNCTION_WORDS = new Set([
  'the', 'an', 'of', 'your', 'my', 'our', 'their', 'its', 'this', 'that', 'these', 'those', 'every', 'each', 'per', 'few',
  'more', 'some', 'many', 'less', 'extra', 'only', 'just', 'another', 'and', 'or', 'to', 'than', 'about', 'exactly',
  'roughly', 'approximately', 'around', 'nearly', 'almost', 'over', 'under', 'above', 'below', 'with', 'by', 'for', 'in',
  'is', 'are', 'was', 'were', 'be', 'at', 'from', 'on', 'as', 'it', 'so', 'up', 'out', 'off', 'a', 'total', 'spent',
  'spend', 'cost', 'costs', 'pay', 'paid', 'budget', 'limit', 'left', 'remaining', 'within', 'plus', 'minus', 'past',
  'between', 'into', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'twenty', 'fifty', 'hundred', 'half', 'got', 'has', 'have', 'had', 'but', 'not', 'no', 'if', 'then', 'now', 'still', 'also', 'both',
]);
const HOME_QUALIFIERS: Record<string, string[]> = {
  EUR: ['euro'],
  USD: ['us', 'u.s', 'american'],
  GBP: ['pound', 'pounds', 'british', 'uk', 'u.k'],
};

const NOT_ALNUM_BEFORE = '(?<![\\p{L}\\p{M}\\p{N}])';
const NOT_ALNUM_AFTER = '(?![\\p{L}\\p{M}\\p{N}])';
const NON_LATIN = /[^\u0000-\u024F]/;
const esc = (w: string): string => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = (w: string): RegExp => (NON_LATIN.test(w)
  ? new RegExp(esc(w), 'giu')
  : new RegExp(`${NOT_ALNUM_BEFORE}${esc(w)}${NOT_ALNUM_AFTER}`, 'giu'));

/** The alphabetic token (letters and dots, e.g. "U.S.") directly before `index`, ignoring whitespace/hyphens; null if none. */
function qualifierBefore(t: string, index: number): string | null {
  const m = /([\p{L}\p{M}][\p{L}\p{M}.'’]*)[\s\-–—]*$/u.exec(t.slice(0, index));
  return m ? m[1]!.toLowerCase().replace(/\.+$/, '') : null;
}

/** True when `text` mentions no currency other than `home`. Fails closed. */
export function explainTextAllowed(text: string, home: string): boolean {
  const homeSym = (CURRENCY_SYMBOLS as Record<string, string>)[home];
  if (!homeSym) return false;
  // 1-2. NFKC, then reject any format character (zero-width, bidi, soft hyphen, ...).
  const t = text.normalize('NFKC');
  if (/\p{Cf}/u.test(t)) return false;
  // 3. Any currency symbol other than the home symbol.
  for (const ch of t.match(/\p{Sc}/gu) ?? []) if (ch !== homeSym) return false;
  // 4. Letters before '$' (prefix forms such as C$, A$, R$, "C $"), except 'US' when home is USD.
  for (const m of t.matchAll(/(\p{L}+)(\s*)\$/gu)) {
    const tok = m[1]!;
    const ok = tok === 'US' ? home === 'USD'
      : m[2] !== '' && tok !== tok.toUpperCase() && FUNCTION_WORDS.has(tok.toLowerCase());
    if (!ok) return false;
  }
  // 5. Any 3-letter token touching a digit (optional whitespace either side) unless it is the home ISO code.
  const homeLc = home.toLowerCase();
  const touching = [
    ...t.matchAll(/(?<![\p{L}\p{M}])(\p{L}{3})(?![\p{L}\p{M}])(?=\s*\p{Nd})/gu),
    ...t.matchAll(/(?<=\p{Nd}\s*)(?<![\p{L}\p{M}])(\p{L}{3})(?![\p{L}\p{M}])/gu),
  ];
  for (const m of touching) if (m[1]!.toLowerCase() !== homeLc) return false;
  // 6. Currency words. Foreign words always fail; home words fail when qualified (e.g. "Jamaican dollars").
  const quals = new Set(HOME_QUALIFIERS[home] ?? []);
  const ownSpans: Array<[number, number]> = [];
  for (const [w, owners] of WORDS) {
    if (!owners.includes(home)) continue;
    for (const m of t.matchAll(wordRe(w))) {
      ownSpans.push([m.index!, m.index! + m[0].length]);
      const q = qualifierBefore(t, m.index!);
      if (q !== null && !FUNCTION_WORDS.has(q) && !quals.has(q)) return false;
    }
  }
  for (const [w, owners] of WORDS) {
    if (owners.includes(home)) continue;
    for (const m of t.matchAll(wordRe(w))) {
      const a = m.index!;
      const b = a + m[0].length;
      if (!ownSpans.some(([s, e]) => a >= s && b <= e)) return false; // not just a fragment of an owned word
    }
  }
  // 7. Other ISO codes, case-insensitive (plus ambiguous English-word codes, upper-case only).
  for (const code of ISO_CODES) {
    if (code !== home && new RegExp(`${NOT_ALNUM_BEFORE}${code}${NOT_ALNUM_AFTER}`, 'iu').test(t)) return false;
  }
  for (const code of ISO_UPPER_ONLY) {
    if (code !== home && new RegExp(`${NOT_ALNUM_BEFORE}${code}${NOT_ALNUM_AFTER}`, 'u').test(t)) return false;
  }
  return true;
}
