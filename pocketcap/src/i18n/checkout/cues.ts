/**
 * SHARED cue lists for the three amount arms: the live English parser (`checkout/parse.ts`), the locale parser
 * (`lexicons.ts` / `amount.ts`) and the validator/local-interpreter guards (`interpret/guards.ts`).
 * Leaf module (no imports besides a type) so every arm reads the SAME lists and cannot drift apart.
 *
 * Deliberately NOT self-correction cues: "rather" / "plutôt" / "不是" / "enfin" / "بل" (they reject the OTHER
 * price instead of retracting the earlier one) and a bare "no".
 */
import type { SupportedLocale } from '../../contracts/index.ts';

/** Non-EUR currency words/codes (lowercase). Locale-specific scripts stay in `lexicons.ts` (`foreign`). */
export const FOREIGN_CURRENCY_WORDS: readonly string[] = [
  'usd', 'gbp', 'jpy', 'cny', 'rmb', 'inr', 'chf', 'pln', 'sek', 'nok', 'dkk', 'cad', 'aud', 'brl', 'mxn', 'rs',
  'dollar', 'dollars', 'pound', 'pounds', 'sterling', 'quid', 'bucks', 'yen', 'yuan', 'rupee', 'rupees', 'zloty',
  'zlotys', 'krona', 'kronor', 'franc', 'francs', 'peso', 'pesos', 'dolares', 'dólares', 'rand', 'lira', 'riyal',
  'dirham', 'dinar', 'taka', 'livres',
];

/** ASCII quantity multipliers: "2x coffee", "x2". */
export const MULTIPLIER_RE = /(?<![\p{L}\p{M}\p{Nd}])(?:\d+\s*x\s*\d+|\d+\s*x|x\s*\d+)(?![\p{L}\p{M}\p{Nd}])/u;

/** Latin magnitude suffixes glued to digits ("5k", "2bn", "2mn", "3mio"): never an exact amount. */
export const MAGNITUDE_SUFFIXES: readonly string[] = ['k', 'm', 'b', 'bn', 'mn', 'mm', 'mio', 'mrd'];

/**
 * Spelled zero and spoken decimal-point words per locale ("zero point fifty", "cero con cincuenta", 三点五).
 * They are part of MAGNITUDE_WORDS (never rewritten, never guessed): the integer part would otherwise be
 * dropped and the fraction digits committed as whole euros. zh 点/點 is handled structurally (see numerals.ts).
 */
export const ZERO_DECIMAL_WORDS: Readonly<Record<SupportedLocale, readonly string[]>> = {
  en: ['zero', 'nought', 'naught', 'point', 'dot'],
  es: ['cero', 'coma', 'punto'],
  fr: ['zero', 'zéro', 'virgule', 'point'],
  zh: [],
  hi: ['शून्य', 'जीरो', 'ज़िरो', 'ज़ीरो', 'दशमलव', 'पॉइंट', 'पॉइन्ट', 'पाइंट'],
  bn: ['শূন্য', 'জিরো', 'দশমিক', 'পয়েন্ট'],
  ar: ['صفر', 'فاصلة', 'فاصله', 'فاصل', 'نقطة', 'نقطه'],
};

/** Plain function words that may follow "<n> euros <m>" ("18 euros 50 for lunch"). */
export const PAIR_TAIL_WORDS: Readonly<Record<SupportedLocale, readonly string[]>> = {
  en: ['for', 'on', 'at', 'in'],
  es: ['de', 'en', 'por', 'para', 'a', 'el', 'la', 'los', 'las', 'del'],
  fr: ['pour', 'de', 'du', 'des', 'au', 'aux', 'a', 'à', 'en', 'sur', 'chez', 'le', 'la', 'les'],
  zh: [],
  hi: ['का', 'की', 'के', 'में', 'पर', 'से'],
  bn: ['এর', 'র', 'টা'],
  ar: [],
};

/**
 * Spelled self-correction cues per locale (a retraction of the EARLIER amount). Union over locales is used by
 * the guards; `lexicons.ts` and `parse.ts` read their own locale. Entries may carry accents/diacritics.
 */
export const SELF_CORRECTION_CUES: Readonly<Record<SupportedLocale, readonly string[]>> = {
  en: ['actually', 'i mean', 'i meant', 'no wait', 'wait no', 'sorry', 'scratch that', 'make that', 'oops', 'correction'],
  es: ['perdón', 'perdona', 'perdon', 'mejor dicho', 'quiero decir', 'corrección', 'espera no', 'no espera', 'uy'],
  fr: ['pardon', 'non attends', 'attends non', 'je veux dire', 'oups', 'désolé', 'correction'],
  zh: ['不对', '不對', '我是说', '我是說', '哦不', '抱歉', '对不起', '對不起', '更正', '改成'],
  hi: ['मतलब', 'माफ़', 'माफ', 'सॉरी', 'दरअसल', 'नहीं नहीं', 'रुको'],
  bn: ['মানে', 'আসলে', 'দুঃখিত', 'সরি', 'না না'],
  ar: ['اقصد', 'أقصد', 'عفوا', 'آسف', 'لا لا'],
};
export const ALL_SELF_CORRECTION_CUES: readonly string[] = Array.from(
  new Set(Object.values(SELF_CORRECTION_CUES).flat()),
);

/**
 * Magnitude / fraction / hundred words per locale: never rewritten, never guessed. Used as `unmodelled`
 * (lexicons.ts) and as the MAGNITUDE flag next to digits (guards.ts). Note zh 零 and fr cent are handled
 * structurally (closed-world rewrite) because 零食 / "5 cents" are legitimate.
 */
export const MAGNITUDE_WORDS: Readonly<Record<SupportedLocale, readonly string[]>> = {
  en: ['thousand', 'thousands', 'million', 'millions', 'billion', 'billions', 'trillion', 'trillions', 'grand', 'hundred', 'hundreds', 'half', 'dozen', 'quarter', ...ZERO_DECIMAL_WORDS.en],
  es: [
    'mil', 'miles', 'millon', 'millón', 'millones', 'billón', 'billon', 'billones', 'trillón', 'trillon', 'trillones', 'cien', 'ciento', 'cientos',
    'doscientos', 'doscientas', 'trescientos', 'trescientas', 'cuatrocientos', 'cuatrocientas', 'quinientos',
    'quinientas', 'seiscientos', 'seiscientas', 'setecientos', 'setecientas', 'ochocientos', 'ochocientas',
    'novecientos', 'novecientas', 'medio', 'media', 'mitad', 'cuarto', 'tercio', 'docena', ...ZERO_DECIMAL_WORDS.es,
  ],
  fr: ['mille', 'million', 'millions', 'milliard', 'milliards', 'trillion', 'trillions', 'billion', 'billions', 'demi', 'demie', 'moitié', 'quart', 'tiers', 'douzaine', ...ZERO_DECIMAL_WORDS.fr],
  zh: ['千', '万', '萬', '百', '半', '亿', '億', '佰', '仟', '拾'],
  hi: [
    'हज़ार', 'हजार', 'लाख', 'करोड़', 'अरब', 'सौ', 'सैकड़ा', 'हज़ारों', 'हजारों', 'लाखों', 'करोड़ों', 'सैकड़ों', 'अरबों', 'दोनों', 'तीनों', 'चारों', 'पांचों', 'पाँचों', 'छहों', 'सातों', 'आठों', 'नौओं', 'दसों', 'दर्जनों', 'कई', 'आधा', 'आधे', 'साढ़े', 'सवा', 'पौने', 'डेढ़', 'ढाई', 'दर्जन', ...ZERO_DECIMAL_WORDS.hi,
  ],
  bn: [
    'হাজার', 'লাখ', 'লক্ষ', 'কোটি', 'শত', 'শো', 'একশ', 'একশো', 'দুশো', 'তিনশো', 'চারশো', 'পাঁচশো', 'ছয়শো', 'সাতশো',
    'আটশো', 'নয়শো', 'অর্ধেক', 'আধা', 'ডজন', 'সাড়ে', 'সোয়া', 'পৌনে', 'দেড়', 'আড়াই', ...ZERO_DECIMAL_WORDS.bn,
  ],
  ar: [
    'ألف', 'الف', 'آلاف', 'الاف', 'الفين', 'الفان', 'مليون', 'ملايين', 'مليار', 'مئة', 'مائة', 'مية', 'مئتين', 'مئتان',
    'مائتين', 'مائتان', 'ميتين', 'ثلاثمئة', 'ثلاثمائة', 'اربعمئة', 'اربعمائة', 'خمسمئة', 'خمسمائة', 'ستمئة', 'ستمائة',
    'سبعمئة', 'سبعمائة', 'ثمانمئة', 'ثمانمائة', 'تسعمئة', 'تسعمائة', 'نصف', 'ربع', 'دزينة',
    'مليونين', 'مليونان', 'مليارين', 'ملياران', 'مليارات', 'بليون', 'بليونين', 'بلايين', 'الوف', 'ألوف', 'الفا',
    'تريليون', 'ترليون', 'نص', 'ثمانيمئة', 'ثمانيمائة', 'ثمانمية', 'ثمانميه', 'ثمانيمية', 'مئتي', 'مائتي', 'مئات', 'ميات', ...ZERO_DECIMAL_WORDS.ar,
  ],
};

/** English currency/cent marker words: the ONE list shared by the English parser (`checkout/parse.ts`) and the closed-world gate. */
export const EN_EURO_WORDS: ReadonlySet<string> = new Set(['euro', 'euros', 'eur']);
export const EN_CENT_WORDS: ReadonlySet<string> = new Set(['cent', 'cents']);
