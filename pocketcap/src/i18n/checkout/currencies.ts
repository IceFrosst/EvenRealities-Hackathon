/**
 * THE currency-marker registry for voice amounts (multi-currency phase 1b). Leaf module (types only): every arm
 * (English parser, locale parsers, closed-world gate, validator/local-interpreter guards) derives its marker lists
 * from here, so the arms cannot drift apart.
 *
 * Per home currency (EUR, USD, GBP) and per locale: MAJOR words (incl. symbols/codes) and MINOR words. A marker of the
 * home currency in the utterance's OWN locale vocabulary is accepted; a marker of any OTHER currency (words, symbols,
 * ISO codes, minor units, non-US `$` prefixes, country-qualified dollars/pounds) is FOREIGN and clarifies
 * (NON_HOME_CURRENCY). Phase 2 conversion is out of scope.
 *
 * OWNER RULE: '$', 'US$', 'usd', 'dollar(s)' and their translations ALWAYS mean USD and are never ambiguous.
 * Bare French 'livre(s)' (a book / a pound) and weight phrases ('pound(s) of', 'libra(s) de') are never GBP.
 *
 * Entries may carry accents / diacritics and may contain spaces (COMPOUND markers such as "pound sterling",
 * "livres sterling", "libra esterlina"); lexicons.ts normalizes them per locale. Symbols are single characters.
 */
import type { SupportedLocale } from '../../contracts/index.ts';

export type HomeCurrency = 'EUR' | 'USD' | 'GBP';
export const HOME_CURRENCIES: readonly HomeCurrency[] = ['EUR', 'USD', 'GBP'];
export const DEFAULT_HOME_CURRENCY: HomeCurrency = 'EUR';

export const HOME_SYMBOL: Readonly<Record<HomeCurrency, string>> = { EUR: '€', USD: '$', GBP: '£' };
/** Lowercase ISO code; the symbol is read as this code by the English tokenizer ("$18" == "usd 18"). */
export const HOME_CODE: Readonly<Record<HomeCurrency, string>> = { EUR: 'eur', USD: 'usd', GBP: 'gbp' };
/** One plain universal major word per currency (used to re-mark / probe spelled numbers: "<n> euro", "<n> dollar"). */
export const HOME_WORD: Readonly<Record<HomeCurrency, string>> = { EUR: 'euro', USD: 'dollar', GBP: 'pound' };
export const ALL_SYMBOLS = '€$£';
/** Any currency symbol the registry models (regex class body). */
export const SYMBOL_CLASS = '[€$£]';

export interface Markers {
  readonly major: readonly string[];
  readonly minor: readonly string[];
}
const NONE: Markers = { major: [], minor: [] };
export type LocaleMarkers = Readonly<Record<SupportedLocale, Markers>>;

/** Markers recognised in EVERY locale (symbols, ISO codes and the English words, as "euro" always was). */
export const UNIVERSAL_MARKERS: Readonly<Record<HomeCurrency, Markers>> = {
  EUR: { major: ['€', 'eur', 'euro', 'euros'], minor: ['cent', 'cents'] },
  USD: { major: ['$', 'usd', 'dollar', 'dollars'], minor: ['cent', 'cents'] },
  GBP: {
    major: ['£', 'gbp', 'sterling', 'pound', 'pounds', 'pound sterling', 'pounds sterling'],
    minor: ['penny', 'pence', 'pennies'],
  },
};

/** Locale-specific words ('en' only has the universal ones). Bare zh 分 stays a (never accepted alone) minor marker. */
export const LOCALE_MARKERS: Readonly<Record<HomeCurrency, LocaleMarkers>> = {
  EUR: {
    en: NONE,
    es: { major: [], minor: ['centavo', 'centavos', 'céntimo', 'céntimos'] },
    fr: { major: [], minor: ['centime', 'centimes'] },
    zh: { major: ['欧元', '歐元', '欧', '歐'], minor: ['欧分', '歐分', '分'] },
    hi: { major: ['यूरो'], minor: ['सेंट'] },
    bn: { major: ['ইউরো'], minor: ['সেন্ট'] },
    ar: { major: ['يورو'], minor: ['سنت', 'سنتات', 'سنتا'] },
  },
  USD: {
    en: NONE,
    es: { major: ['dólar', 'dólares', 'dolar', 'dolares'], minor: ['centavo', 'centavos', 'céntimo', 'céntimos'] },
    fr: { major: [], minor: ['centime', 'centimes'] },
    zh: { major: ['美元', '美金', '美刀'], minor: ['美分', '分'] },
    hi: { major: ['डॉलर', 'डालर'], minor: ['सेंट'] },
    bn: { major: ['ডলার'], minor: ['সেন্ট'] },
    ar: { major: ['دولار', 'دولارات'], minor: ['سنت', 'سنتات', 'سنتا'] },
  },
  GBP: {
    en: NONE,
    es: {
      major: ['libra', 'libras', 'esterlina', 'esterlinas', 'libra esterlina', 'libras esterlinas'],
      minor: ['penique', 'peniques'],
    },
    fr: { major: ['livre sterling', 'livres sterling'], minor: [] },
    zh: { major: ['英镑', '英鎊'], minor: ['便士', '分'] },
    hi: { major: ['पाउंड', 'पौंड', 'पाउण्ड', 'स्टर्लिंग'], minor: ['पेंस', 'पेनी'] },
    bn: { major: ['পাউন্ড'], minor: ['পেন্স', 'পেনি'] },
    ar: { major: ['باوند', 'استرليني', 'جنيه استرليني', 'جنيه إسترليني'], minor: ['بنس', 'بنسات', 'بيني'] },
  },
};

/**
 * Other currencies' words that were already rejected before multi-currency (EUR home) and stay foreign for EVERY home
 * unless they are that home's own marker. Bare fr "livre(s)" lives here: never a GBP marker (a book, "un livre 20").
 */
export const LEGACY_FOREIGN_UNIVERSAL: readonly string[] = [
  'usd', 'gbp', 'jpy', 'cny', 'rmb', 'inr', 'chf', 'pln', 'sek', 'nok', 'dkk', 'cad', 'aud', 'brl', 'mxn', 'rs',
  'dollar', 'dollars', 'pound', 'pounds', 'sterling', 'quid', 'bucks', 'yen', 'yuan', 'rupee', 'rupees', 'zloty',
  'zlotys', 'krona', 'kronor', 'franc', 'francs', 'peso', 'pesos', 'dolares', 'dólares', 'rand', 'lira', 'riyal',
  'dirham', 'dinar', 'taka', 'livres',
  // ISO codes added with the registry (non-US dollars and common pound-like codes); no ordinary English/French words.
  'nzd', 'hkd', 'sgd', 'kyd', 'twd', 'krw', 'zar', 'czk', 'huf', 'egp', 'aed',
];

/** Locale foreign words (the pre-registry lists, moved here unchanged). */
export const LEGACY_FOREIGN_BY_LOCALE: Readonly<Record<Exclude<SupportedLocale, 'en'>, readonly string[]>> = {
  es: ['dólar', 'dólares', 'dolar', 'dolares', 'libra', 'libras', 'rupia', 'rupias', 'franco', 'francos'],
  fr: ['dollar', 'dollars', 'livre', 'livres', 'roupie', 'roupies', 'franc', 'francs'],
  zh: ['美元', '美金', '美刀', '英镑', '英鎊', '日元', '日圆', '日圓', '人民币', '人民幣', '港币', '港幣', '台币', '台幣', '新台币', '新台幣', '盧比', '港元', '卢比', '韩元', '加元', '澳元', '元', '块', '塊',
    // country-qualified yuan-style dollars (also matched as substrings by the zh parsers): new in the registry
    '加币', '加幣', '澳币', '澳幣', '新西兰元', '新西蘭元', '纽元', '紐元', '新加坡元', '新币', '新幣', '墨西哥元', '台湾元'],
  hi: ['डॉलर', 'डालर', 'पाउंड', 'रुपये', 'रुपया', 'रुपए', 'रूपये', 'येन', 'युआन', 'दिरहम', 'रियाल', 'दीनार', 'पेसो'],
  bn: ['টাকা', 'ডলার', 'পাউন্ড', 'রুপি', 'রুপী', 'ইয়েন', 'ইউয়ান', 'রিয়াল', 'দিরহাম', 'দিনার'],
  ar: ['دولار', 'دولارات', 'جنيه', 'جنيهات', 'ريال', 'ريالات', 'درهم', 'دراهم', 'دينار', 'دنانير', 'ليرة', 'ليرات', 'ين', 'يوان', 'روبية', 'باوند', 'استرليني'],
};

/**
 * Country qualifiers that turn a dollar/pound word into ANOTHER currency ("Canadian dollars", "Egyptian pound",
 * "dólar canadiense", "دولار كندي", "جنيه مصري"). A qualifier ADJACENT to any dollar/pound word (either order) is a
 * FOREIGN marker. zh/ hi/ bn country words are covered by the single-word foreign lists above plus these.
 */
export const FOREIGN_QUALIFIERS: Readonly<Record<SupportedLocale, readonly string[]>> = {
  en: [
    'canadian', 'australian', 'new zealand', 'nz', 'hong kong', 'singapore', 'singaporean', 'taiwan', 'taiwanese', 'mexican',
    'jamaican', 'bahamian', 'barbadian', 'belizean', 'bermudian', 'brunei', 'cayman', 'cayman islands', 'fijian', 'guyanese',
    'liberian', 'namibian', 'surinamese', 'trinidad', 'zimbabwean', 'east caribbean', 'caribbean', 'solomon islands',
    'egyptian', 'lebanese', 'syrian', 'sudanese', 'south sudanese', 'cypriot', 'falkland', 'falkland islands', 'gibraltar',
    'saint helena', 'st helena', 'irish', 'israeli', 'maltese', 'scottish', 'manx', 'jersey', 'guernsey', 'turkish', 'libyan',
  ],
  es: [
    'canadiense', 'canadienses', 'australiano', 'australianos', 'australiana', 'neozelandes', 'neozelandesa', 'neozelandeses', 'mexicano',
    'mexicanos', 'hongkonés', 'hongkones', 'singapurense', 'singapurenses', 'taiwanes', 'jamaiquino', 'egipcia', 'egipcias', 'libanesa',
    'libanesas', 'siria', 'sirias', 'sudanesa', 'irlandesa', 'irlandesas', 'israeli', 'maltesa', 'chipriota',
  ],
  fr: [
    'canadien', 'canadiens', 'canadienne', 'canadiennes', 'australien', 'australiens', 'australienne', 'australiennes', 'neo-zelandais',
    'neozelandais', 'mexicain', 'mexicains', 'egyptien', 'egyptiens', 'egyptienne', 'egyptiennes', 'libanais', 'libanaise', 'libanaises',
    'syrien', 'syrienne', 'syriennes', 'irlandais', 'irlandaise', 'hongkongais', 'singapourien', 'taiwanais', 'chypriote',
  ],
  zh: [],
  hi: ['कनाडाई', 'कैनेडियन', 'ऑस्ट्रेलियाई', 'ऑस्ट्रेलियन', 'ऑस्ट्रेलिया', 'कनाडा', 'मिस्र', 'मिस्री', 'न्यूज़ीलैंड', 'न्यूजीलैंड', 'सिंगापुर', 'हांगकांग', 'हॉन्गकॉन्ग'],
  bn: ['কানাডিয়ান', 'কানাডীয়', 'অস্ট্রেলিয়ান', 'অস্ট্রেলীয়', 'মিশরীয়', 'নিউজিল্যান্ড', 'সিঙ্গাপুর', 'হংকং'],
  ar: [
    'كندي', 'كندية', 'كنديه', 'استرالي', 'استرالية', 'استراليه', 'نيوزيلندي', 'نيوزيلندية', 'سنغافوري', 'سنغافورية', 'مكسيكي', 'مصري',
    'مصرية', 'مصريه', 'لبناني', 'لبنانية', 'لبنانيه', 'سوري', 'سورية', 'سوداني', 'سودانية', 'ليبي', 'ليبية', 'ايرلندي', 'هونغ',
  ],
};

/** Weight / non-money senses that must never read as money ("2 pounds of coffee", "2 libras de carne"). */
export const WEIGHT_GUARD_PHRASES: Readonly<Record<SupportedLocale, readonly string[]>> = {
  en: ['pound of', 'pounds of', 'lb of', 'lbs of'],
  es: ['libra de', 'libras de', 'libra del', 'libras del'],
  fr: ['livre de', 'livres de', 'livre du', 'livres du'],
  zh: [],
  hi: [],
  bn: [],
  ar: [],
};

/**
 * Non-US dollar prefixes glued to `$` ("C$50", "A$50", "NZ$", "HK$", "S$", "MX$", "R$", "NT$", "KYD$", any
 * letters + `$`). Only "US$" is the US dollar. True when the text contains a `$` directly preceded by letters that are
 * not exactly "us".
 */
export function hasForeignDollarPrefix(text: string): boolean {
  for (const m of text.matchAll(/([\p{L}\p{M}]*)\$/gu)) {
    const run = m[1]!;
    if (run !== '' && run.toLowerCase() !== 'us') return true;
  }
  return false;
}

/** Rewrites a glued "US$" prefix to a plain "$" (the same US-dollar symbol). Letters before "us" keep it foreign. */
export function normalizeUsPrefix(text: string): string {
  return text.replace(/(?<![\p{L}\p{M}])us\$/giu, '$');
}

export const isSymbolWord = (w: string): boolean => w.length === 1 && ALL_SYMBOLS.includes(w);
