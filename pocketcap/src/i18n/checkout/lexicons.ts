/**
 * Locale vocabularies for M6 (non-English). Every list is normalized at load time with
 * `normalizeText`, so entries may be written with accents / Arabic diacritics.
 *
 * Grammar limits (documented, deliberate): amounts are digit-based ("18,50 euros", "١٨ يورو"). A small,
 * exact spelled-out grammar (1..99, see `spelledLexicon` and `rewriteSpelledAmount`) is accepted ONLY when the
 * utterance has no digits at all and the number sits next to a euro/cent word; magnitudes (hundred, thousand...)
 * and everything else spelled out still clarify. Spelled-out rewriting is CLOSED-WORLD (see `rewriteSpelledAmount`):
 * a number-like token the grammar does not model, sitting inside or next to the numeric span, clarifies.
 * Word lists are starter lexicons for the hackathon demo, not a full language model.
 */
import type { SupportedLocale } from '../../contracts/index.ts';
import { KNOWN_CATEGORY_IDS, type KnownCategoryId } from '../../checkout/categories.ts';
import { MAGNITUDE_SUFFIXES, MAGNITUDE_WORDS, SELF_CORRECTION_CUES } from './cues.ts';
import {
  DEFAULT_HOME_CURRENCY,
  FOREIGN_QUALIFIERS,
  HOME_CURRENCIES,
  LEGACY_FOREIGN_BY_LOCALE,
  LEGACY_FOREIGN_UNIVERSAL,
  LOCALE_MARKERS,
  UNIVERSAL_MARKERS,
  WEIGHT_GUARD_PHRASES,
  hasForeignDollarPrefix,
  isSymbolWord,
  type HomeCurrency,
} from './currencies.ts';

export type NonEnglishLocale = Exclude<SupportedLocale, 'en'>;

/** Lowercases/NFKCs and applies the per-script folding used for matching (accents, Arabic variants). */
export function normalizeText(text: string, locale: SupportedLocale): string {
  let t = text.normalize('NFKC').toLowerCase();
  if (locale === 'es' || locale === 'fr') {
    t = t.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');
  } else if (locale === 'ar') {
    t = t
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي');
  }
  return t;
}

const norm = (locale: SupportedLocale, words: readonly string[]): readonly string[] =>
  words.map((w) => normalizeText(w, locale));

export interface AmountVocabulary {
  /** HOME-currency major markers (symbol, code, words). Named `euro` from the EUR-only era; it follows `homeCurrency`. */
  readonly euro: readonly string[];
  /** HOME-currency minor markers (cent words). */
  readonly cent: readonly string[];
  /** Markers of every OTHER currency (words/codes); other symbols are caught separately. */
  readonly foreign: readonly string[];
  /** Words that change magnitude, sign, approximation or count: never guessed. */
  readonly unmodelled: readonly string[];
  /** Joins "<euros> <connector> <cents> <cent word>". */
  readonly connectors: readonly string[];
}

const UNIVERSAL_UNMODELLED = [
  ...MAGNITUDE_SUFFIXES, 'thousand', 'million', 'billion', 'percent', 'discount', 'tax', 'vat', 'tip', 'free', 'half', 'dozen',
  'minus', 'negative', 'about', 'around', 'approx', 'each', 'per',
];

const RAW: Readonly<Record<NonEnglishLocale, Pick<AmountVocabulary, 'unmodelled' | 'connectors'>>> = {
  es: {
    unmodelled: [
      'mil', 'millón', 'millones', 'medio', 'media', 'docena', 'descuento', 'rebaja', 'oferta', 'propina', 'iva',
      'impuesto', 'porciento', 'cada', 'menos', 'gratis', 'gratuito', 'aproximadamente', 'aprox', 'unos', 'unas',
      'alrededor', 'cerca', 'hasta', 'desde', 'entre', 'máximo', 'mínimo',
      'cien', 'ciento', 'cientos', 'billón', 'billones', 'mitad', 'cuarto',
    ],
    connectors: ['y', 'con', 'e'],
  },
  fr: {
    unmodelled: [
      'mille', 'million', 'millions', 'demi', 'demie', 'douzaine', 'réduction', 'remise', 'rabais', 'promo',
      'pourboire', 'tva', 'taxe', 'pourcent', 'chacun', 'chacune', 'moins', 'gratuit', 'gratuite', 'offert',
      'environ', 'approximativement', 'entre', 'jusque', 'minimum', 'maximum', 'quelque', 'milliard', 'milliards', 'moitié',
    ],
    connectors: ['et', 'avec'],
  },
  zh: {
    unmodelled: ['千', '万', '萬', '百', '半', '折', '优惠', '減', '减', '税', '小费', '免费', '每', '负', '百分', '大约', '大概', '左右', '约', '以上', '以下', '至少', '至多',
      '零', '〇', '亿', '億', '優惠', '稅', '小費', '免費', '負', '大約', '約', '各', '每個'],
    connectors: ['和', '与', '及', '又'],
  },
  hi: {
    unmodelled: [
      'हजार', 'हज़ार', 'लाख', 'करोड़', 'आधा', 'आधे', 'दर्जन', 'छूट', 'डिस्काउंट', 'टैक्स', 'जीएसटी', 'टिप', 'प्रतिशत',
      'फ्री', 'मुफ़्त', 'मुफ्त', 'हर', 'प्रति', 'प्रत्येक', 'हरेक', 'प्रतिनग', 'माइनस', 'डेढ़', 'ढाई', 'साढ़े', 'सवा', 'पौने', 'लगभग', 'करीब', 'तकरीबन',
    ],
    connectors: ['और'],
  },
  bn: {
    unmodelled: [
      'হাজার', 'লাখ', 'কোটি', 'অর্ধেক', 'আধা', 'ডজন', 'ছাড়', 'ডিসকাউন্ট', 'ট্যাক্স', 'টিপ', 'শতাংশ', 'ফ্রি',
      'বিনামূল্যে', 'প্রতি', 'প্রতিটা', 'প্রতিটি', 'প্রতিটার', 'প্রত্যেক', 'প্রত্যেকটা', 'প্রত্যেকটি', 'প্রতিজন', 'মাইনাস', 'দেড়', 'আড়াই', 'সাড়ে', 'সোয়া', 'পৌনে', 'প্রায়', 'আনুমানিক', 'মোটামুটি',
    ],
    connectors: ['এবং'],
  },
  ar: {
    unmodelled: [
      'الف', 'ألف', 'آلاف', 'الاف', 'مليون', 'نصف', 'دزينة', 'خصم', 'تخفيض', 'ضريبة', 'بقشيش', 'بالمئة', 'مجانا', 'مجاني',
      'ناقص', 'ربع', 'لكل', 'للواحد', 'للقطعة', 'للكوب', 'حوالي', 'تقريبا', 'نحو', 'بين',
    ],
    connectors: ['و'],
  },
};

const cache = new Map<string, AmountVocabulary>();

const isPlainWord = (w: string): boolean => !isSymbolWord(w) && !/\s/u.test(w);

/** Home-currency major/minor lists for a locale (universal markers + that locale's words). */
function homeLists(locale: SupportedLocale, home: HomeCurrency): { major: readonly string[]; minor: readonly string[] } {
  const u = UNIVERSAL_MARKERS[home];
  const l = LOCALE_MARKERS[home][locale];
  return { major: [...u.major, ...l.major], minor: [...u.minor, ...l.minor] };
}

/**
 * Foreign words for (locale, home): the pre-registry foreign lists UNION every other currency's markers of that locale,
 * minus the home currency's own words (so USD home drops "dollar(s)", GBP home drops "pound(s)"/"sterling", and
 * "cent(s)" is foreign only where it is not a home minor word).
 */
function foreignList(locale: SupportedLocale, home: HomeCurrency): readonly string[] {
  const homeWords = new Set(norm(locale, [...homeLists(locale, home).major, ...homeLists(locale, home).minor]));
  const others: string[] = [];
  for (const c of HOME_CURRENCIES) {
    if (c === home) continue;
    const l = homeLists(locale, c);
    for (const w of [...l.major, ...l.minor]) if (isPlainWord(w)) others.push(w);
  }
  const legacy = [...LEGACY_FOREIGN_UNIVERSAL, ...(locale === 'en' ? [] : LEGACY_FOREIGN_BY_LOCALE[locale as NonEnglishLocale])];
  // A word that is a HOME marker in ANY locale is never foreign here ("dólares" under the ar/hi/bn scans of a USD home).
  const homeAnyLocale = new Set<string>();
  for (const L of ALL_LOCALES) {
    for (const w of [...homeLists(L, home).major, ...homeLists(L, home).minor]) if (isPlainWord(w)) homeAnyLocale.add(normalizeText(w, locale));
  }
  return Array.from(new Set(norm(locale, [...legacy, ...others]).filter((w) => !homeWords.has(w) && !homeAnyLocale.has(w))));
}

/**
 * Amount vocabulary of a non-English locale for a HOME currency (default EUR = the pre-multi-currency vocabulary).
 * `euro`/`cent` are the home major/minor markers; `foreign` is everything else (see `foreignList`).
 */
export function amountVocabulary(locale: NonEnglishLocale, home: HomeCurrency = DEFAULT_HOME_CURRENCY): AmountVocabulary {
  const key = `${locale}|${home}`;
  let v = cache.get(key);
  if (v === undefined) {
    const r = RAW[locale];
    const h = homeLists(locale, home);
    v = {
      euro: norm(locale, h.major),
      cent: norm(locale, h.minor),
      foreign: foreignList(locale, home),
      unmodelled: norm(locale, [...UNIVERSAL_UNMODELLED, ...MAGNITUDE_WORDS[locale], ...r.unmodelled]),
      connectors: norm(locale, r.connectors),
    };
    cache.set(key, v);
  }
  return v;
}

/** English vocabulary for a home currency (en has only the universal markers). */
export function englishVocabulary(home: HomeCurrency = DEFAULT_HOME_CURRENCY): Pick<AmountVocabulary, 'euro' | 'cent' | 'foreign'> {
  const key = `en|${home}`;
  let v = cache.get(key);
  if (v === undefined) {
    const h = homeLists('en', home);
    v = {
      euro: norm('en', h.major),
      cent: norm('en', h.minor),
      foreign: foreignList('en', home),
      unmodelled: [],
      connectors: ['and'],
    };
    cache.set(key, v);
  }
  return v;
}

const LB_ = '(?<![\\p{L}\\p{M}])';
const RB_ = '(?![\\p{L}\\p{M}])';
const reEsc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ALL_LOCALES: readonly SupportedLocale[] = ['en', 'es', 'fr', 'zh', 'hi', 'bn', 'ar'];

const compoundCache = new Map<string, ReadonlyArray<{ readonly re: RegExp; readonly to: string }>>();
/**
 * Collapses COMPOUND home markers ("pounds sterling", "libras esterlinas", "livres sterling", "جنيه استرليني") to their
 * last word (itself a home major word), so token-based arms see ONE marker. `fold` is the same folding the text got.
 */
export function collapseCompoundMarkers(text: string, home: HomeCurrency, foldKey: string, fold: (s: string) => string): string {
  const key = `${home}|${foldKey}`;
  let list = compoundCache.get(key);
  if (list === undefined) {
    const out: Array<{ re: RegExp; to: string }> = [];
    const seen = new Set<string>();
    for (const L of ALL_LOCALES) {
      for (const w of homeLists(L, home).major) {
        if (!/\s/u.test(w)) continue;
        const parts = fold(w).split(/\s+/u).filter((x) => x !== '');
        const f = parts.join(' ');
        if (seen.has(f) || parts.length < 2) continue;
        seen.add(f);
        out.push({ re: new RegExp(`${LB_}${parts.map(reEsc).join('\\s+')}${RB_}`, 'gu'), to: parts[parts.length - 1]! });
      }
    }
    list = out;
    compoundCache.set(key, list);
  }
  let t = text;
  for (const c of list) t = t.replace(c.re, c.to);
  return t;
}

const AR_PRO_ = '(?:وال|فال|بال|كال|لل|ال|[وفبكل])?';
const phraseRegex = (L: SupportedLocale, phrase: string): string => {
  const parts = normalizeText(phrase, L).split(/\s+/u).filter((x) => x !== '').map(reEsc);
  const body = parts.join('\\s+');
  return `${LB_}${L === 'ar' ? AR_PRO_ : ''}${body}${RB_}`;
};
interface PhraseRes {
  readonly L: SupportedLocale;
  readonly weight: RegExp | null;
  readonly qualified: RegExp | null;
}
let phraseRes: readonly PhraseRes[] | undefined;
function foreignPhraseRes(): readonly PhraseRes[] {
  if (phraseRes !== undefined) return phraseRes;
  phraseRes = ALL_LOCALES.map((L) => {
    const wg = WEIGHT_GUARD_PHRASES[L];
    const adj = FOREIGN_QUALIFIERS[L];
    // Every dollar/pound word (USD + GBP markers, single words) of this locale: a qualifier next to one makes it foreign.
    const money = new Set<string>();
    for (const c of ['USD', 'GBP'] as const) {
      for (const w of homeLists(L, c).major) if (isPlainWord(w)) money.add(normalizeText(w, L));
    }
    // Compound heads ("libra esterlina", "pound sterling") are ordinary money words too.
    const moneyAlt = Array.from(money).sort((a, b) => b.length - a.length).map((w) => `${LB_}${L === 'ar' ? AR_PRO_ : ''}${reEsc(w)}${RB_}`).join('|');
    const adjAlt = adj.map((w) => phraseRegex(L, w)).join('|');
    return {
      L,
      weight: wg.length > 0 ? new RegExp(wg.map((p) => phraseRegex(L, p)).join('|'), 'u') : null,
      qualified: adj.length > 0 && moneyAlt !== '' ? new RegExp(`(?:${adjAlt})\\s+(?:${moneyAlt})|(?:${moneyAlt})\\s+(?:${adjAlt})`, 'u') : null,
    };
  });
  return phraseRes;
}

/**
 * Phrase-level FOREIGN markers, independent of the home currency: a `$` glued to letters other than "us" ("C$50",
 * "KYD$50"), a country-qualified dollar/pound ("Canadian dollars", "Egyptian pound", "dólar canadiense", "دولار كندي")
 * and weight phrases ("2 pounds of coffee", "2 libras de carne"). Checked over EVERY locale (code-switching safe).
 */
export function hasForeignPhrase(text: string): boolean {
  const nfkc = text.normalize('NFKC');
  if (hasForeignDollarPrefix(nfkc)) return true;
  for (const p of foreignPhraseRes()) {
    const t = normalizeText(nfkc, p.L);
    if (p.weight !== null && p.weight.test(t)) return true;
    if (p.qualified !== null && p.qualified.test(t)) return true;
  }
  return false;
}

/** Category aliases per locale (ID set stays fixed; order of KNOWN_CATEGORY_IDS decides candidates). */
const RAW_CATEGORIES: Readonly<Record<NonEnglishLocale, Readonly<Record<KnownCategoryId, readonly string[]>>>> = {
  es: {
    groceries: ['supermercado', 'súper', 'comestibles', 'verduras', 'frutas', 'mercado', 'despensa', 'abarrotes', 'víveres'],
    dining: ['café', 'almuerzo', 'comida', 'cena', 'desayuno', 'restaurante', 'cafetería', 'pizza', 'hamburguesa', 'tapas', 'bocadillo'],
    transport: ['taxi', 'uber', 'autobús', 'bus', 'tren', 'metro', 'tranvía', 'gasolina', 'combustible', 'parking', 'aparcamiento', 'billete'],
    electronics: ['auriculares', 'cascos', 'portátil', 'ordenador', 'laptop', 'teléfono', 'móvil', 'cargador', 'televisión', 'tele', 'cámara', 'teclado', 'monitor'],
    entertainment: ['película', 'cine', 'concierto', 'juego', 'videojuego', 'netflix', 'spotify'],
    health: ['farmacia', 'medicina', 'medicamento', 'médico', 'doctor', 'dentista', 'vitaminas'],
    shopping: ['camisa', 'zapatos', 'zapatillas', 'chaqueta', 'ropa', 'vaqueros', 'vestido', 'camiseta'],
    discretionary: ['regalo', 'capricho', 'antojo', 'golosina', 'snack', 'cosas'],
    home: ['alquiler', 'electricidad', 'agua', 'muebles', 'ferretería', 'hogar'],
    subscriptions: ['suscripción', 'suscripciones', 'membresía', 'gimnasio', 'mensualidad'],
    travel: ['vuelo', 'hotel', 'hostal', 'maleta', 'vacaciones', 'viaje'],
  },
  fr: {
    groceries: ['courses', 'supermarché', 'épicerie', 'légumes', 'fruits', 'marché'],
    dining: ['café', 'déjeuner', 'dîner', 'petit déjeuner', 'restaurant', 'pizza', 'burger', 'sandwich', 'brasserie', 'kebab'],
    transport: ['taxi', 'uber', 'bus', 'train', 'tram', 'métro', 'essence', 'carburant', 'parking', 'billet'],
    electronics: ['écouteurs', 'casque', 'ordinateur', 'portable', 'téléphone', 'chargeur', 'télévision', 'appareil photo', 'clavier', 'écran'],
    entertainment: ['film', 'cinéma', 'concert', 'jeu', 'jeux', 'netflix', 'spotify', 'jeu vidéo'],
    health: ['pharmacie', 'médicament', 'médecin', 'docteur', 'dentiste', 'vitamines'],
    shopping: ['chemise', 'chaussures', 'veste', 'vêtements', 'jean', 'robe', 'baskets'],
    discretionary: ['cadeau', 'plaisir', 'friandise', 'snack', 'bricoles'],
    home: ['loyer', 'électricité', 'eau', 'meubles', 'bricolage', 'maison'],
    subscriptions: ['abonnement', 'abonnements', 'salle de sport', 'forfait', 'cotisation'],
    travel: ['vol', 'hôtel', 'auberge', 'valise', 'vacances', 'voyage'],
  },
  zh: {
    groceries: ['超市', '杂货', '買菜', '买菜', '蔬菜', '水果', '菜市场'],
    dining: ['咖啡', '午饭', '午餐', '晚饭', '晚餐', '早餐', '早饭', '餐厅', '饭馆', '外卖', '披萨', '汉堡', '奶茶', '吃饭'],
    transport: ['出租车', '打车', '滴滴', '公交', '地铁', '火车', '高铁', '汽油', '加油', '停车', '车票', '机票'],
    electronics: ['耳机', '笔记本', '电脑', '手机', '充电器', '电视', '相机', '键盘', '显示器'],
    entertainment: ['电影', '影院', '演唱会', '音乐会', '游戏', 'netflix', 'spotify'],
    health: ['药店', '药', '医生', '牙医', '维生素', '看病'],
    shopping: ['衬衫', '鞋', '夹克', '外套', '衣服', '牛仔裤', '裙子', '运动鞋'],
    discretionary: ['礼物', '零食', '小玩意', '杂项'],
    home: ['房租', '水电', '电费', '家具', '宽带', '物业'],
    subscriptions: ['订阅', '会员', '续费', '健身房', '月卡'],
    travel: ['酒店', '宾馆', '民宿', '旅行', '度假', '行李箱'],
  },
  hi: {
    groceries: ['किराना', 'सब्जी', 'सब्जियां', 'फल', 'राशन', 'सुपरमार्केट'],
    dining: ['कॉफी', 'चाय', 'लंच', 'डिनर', 'नाश्ता', 'खाना', 'रेस्टोरेंट', 'रेस्तरां', 'कैफे', 'पिज़्ज़ा', 'बर्गर', 'समोसा'],
    transport: ['टैक्सी', 'ऑटो', 'उबर', 'बस', 'ट्रेन', 'मेट्रो', 'पेट्रोल', 'डीजल', 'पार्किंग', 'टिकट'],
    electronics: ['हेडफोन', 'लैपटॉप', 'फोन', 'मोबाइल', 'चार्जर', 'टीवी', 'कैमरा', 'कीबोर्ड', 'मॉनिटर'],
    entertainment: ['फिल्म', 'सिनेमा', 'कॉन्सर्ट', 'गेम', 'गेम्स', 'नेटफ्लिक्स', 'स्पॉटिफाई'],
    health: ['दवा', 'दवाई', 'फार्मेसी', 'डॉक्टर', 'डेंटिस्ट', 'विटामिन'],
    shopping: ['शर्ट', 'जूते', 'जैकेट', 'कपड़े', 'जींस', 'ड्रेस', 'स्नीकर्स'],
    discretionary: ['उपहार', 'तोहफा', 'स्नैक', 'ट्रीट', 'मौज'],
    home: ['किराया', 'बिजली', 'पानी', 'फर्नीचर', 'मकान'],
    subscriptions: ['सब्सक्रिप्शन', 'सदस्यता', 'जिम', 'मेंबरशिप'],
    travel: ['फ्लाइट', 'होटल', 'यात्रा', 'छुट्टी', 'सफर'],
  },
  bn: {
    groceries: ['মুদি', 'মুদিখানা', 'বাজার', 'সবজি', 'ফল', 'সুপারমার্কেট'],
    dining: ['কফি', 'চা', 'লাঞ্চ', 'ডিনার', 'নাস্তা', 'রেস্তোরাঁ', 'রেস্টুরেন্ট', 'ক্যাফে', 'পিজ্জা', 'বার্গার', 'খাবার'],
    transport: ['ট্যাক্সি', 'উবার', 'বাস', 'ট্রেন', 'ট্রাম', 'মেট্রো', 'পেট্রোল', 'পার্কিং', 'টিকিট', 'রিকশা'],
    electronics: ['হেডফোন', 'ল্যাপটপ', 'ফোন', 'মোবাইল', 'চার্জার', 'টিভি', 'ক্যামেরা', 'কিবোর্ড', 'মনিটর'],
    entertainment: ['সিনেমা', 'মুভি', 'কনসার্ট', 'গেম', 'নেটফ্লিক্স', 'স্পটিফাই'],
    health: ['ফার্মেসি', 'ওষুধ', 'ডাক্তার', 'ভিটামিন'],
    shopping: ['শার্ট', 'জুতা', 'জ্যাকেট', 'জামাকাপড়', 'জিন্স', 'পোশাক', 'স্নিকার্স'],
    discretionary: ['উপহার', 'স্ন্যাক', 'শখ', 'ট্রিট'],
    home: ['বাড়িভাড়া', 'বিদ্যুৎ', 'আসবাবপত্র', 'গ্যাস বিল', 'ইন্টারনেট'],
    subscriptions: ['সাবস্ক্রিপশন', 'মেম্বারশিপ', 'জিম', 'মাসিক ফি'],
    travel: ['ফ্লাইট', 'হোটেল', 'ভ্রমণ', 'ছুটি', 'স্যুটকেস'],
  },
  ar: {
    groceries: ['بقالة', 'سوبرماركت', 'خضار', 'فواكه', 'خضروات'],
    dining: ['قهوة', 'غداء', 'عشاء', 'فطور', 'مطعم', 'كافيه', 'بيتزا', 'برجر', 'شاي'],
    transport: ['تاكسي', 'اوبر', 'حافلة', 'باص', 'قطار', 'ترام', 'مترو', 'بنزين', 'وقود', 'موقف', 'تذكرة'],
    electronics: ['سماعات', 'سماعة', 'لابتوب', 'حاسوب', 'هاتف', 'جوال', 'شاحن', 'تلفزيون', 'كاميرا', 'لوحة مفاتيح', 'شاشة'],
    entertainment: ['فيلم', 'سينما', 'حفلة', 'حفل موسيقي', 'لعبة', 'العاب', 'نتفليكس', 'سبوتيفاي'],
    health: ['صيدلية', 'دواء', 'طبيب', 'دكتور', 'فيتامينات'],
    shopping: ['قميص', 'حذاء', 'احذية', 'جاكيت', 'ملابس', 'جينز', 'فستان'],
    discretionary: ['هدية', 'تسلية', 'وجبة خفيفة', 'سناك'],
    home: ['إيجار', 'كهرباء', 'ماء', 'أثاث', 'منزل'],
    subscriptions: ['اشتراك', 'اشتراكات', 'عضوية', 'نادي رياضي'],
    travel: ['طيران', 'فندق', 'سفر', 'عطلة', 'حقيبة'],
  },
};

const catCache = new Map<SupportedLocale, Readonly<Record<KnownCategoryId, readonly string[]>>>();

/** Normalized category aliases for a non-English locale. */
export function categoryAliases(locale: NonEnglishLocale): Readonly<Record<KnownCategoryId, readonly string[]>> {
  let v = catCache.get(locale);
  if (v === undefined) {
    const raw = RAW_CATEGORIES[locale];
    const out = {} as Record<KnownCategoryId, readonly string[]>;
    for (const id of KNOWN_CATEGORY_IDS) out[id] = norm(locale, raw[id]);
    v = out;
    catCache.set(locale, v);
  }
  return v;
}

// ------------------------------------------------------------------ spelled-out numbers

export interface SpelledLexicon {
  /** Single number words (1..99 subset); composition (fr, es, ar) lives in `numerals.ts`. */
  readonly numbers: Readonly<Record<string, number>>;
  /** Words meaning "one" that are also articles/counts: rewritten only when glued to a euro/cent word. */
  readonly articles: readonly string[];
  /** Prefix fractions: word -> cents added to (or, if negative, taken from) the whole of the NEXT number. */
  readonly fracPrefix: Readonly<Record<string, number>>;
  /** Standalone fractional amounts that require a euro word ("डेढ़ यूरो" = 1.50): word -> cents. */
  readonly wholeFrac: Readonly<Record<string, number>>;
  /** Suffix fractions after "<n> <euro> [و]word" (Arabic): word -> cents. */
  readonly fracSuffix: Readonly<Record<string, number>>;
  /** Connectors that allow "<n> euros <connector> <m>" (m 10..99) without a cents word. */
  readonly noCentLinkers: readonly string[];
  /** Plain function words that may follow "<n> euros <m>" ("six euros cinquante pour le déjeuner"). */
  readonly tailWords: readonly string[];
  /** Spelled-out self-correction cues (a bare "no" is deliberately NOT a cue). */
  readonly corrections: readonly string[];
}

const table = (locale: SupportedLocale, entries: Readonly<Record<string, number>>): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const [w, v] of Object.entries(entries)) out[normalizeText(w, locale)] = v;
  return out;
};

const RAW_SPELLED: Readonly<Record<NonEnglishLocale, SpelledLexicon>> = {
  es: {
    numbers: {
      uno: 1, un: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
      once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciséis: 16, diecisiete: 17, dieciocho: 18,
      diecinueve: 19, veinte: 20, veintiuno: 21, veintiún: 21, veintiuna: 21, veintidós: 22, veintitrés: 23,
      veinticuatro: 24, veinticinco: 25, veintiséis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
      treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90,
    },
    articles: ['uno', 'un', 'una'],
    fracPrefix: {}, wholeFrac: {}, fracSuffix: {},
    noCentLinkers: ['con'],
    tailWords: ['de', 'en', 'por', 'para', 'a', 'el', 'la', 'los', 'las', 'del'],
    corrections: SELF_CORRECTION_CUES.es,
  },
  fr: {
    numbers: {}, // composed in numerals.ts
    articles: ['un', 'une'],
    fracPrefix: {}, wholeFrac: {}, fracSuffix: {},
    noCentLinkers: ['avec'],
    tailWords: ['pour', 'de', 'du', 'des', 'au', 'aux', 'a', 'à', 'en', 'sur', 'chez', 'le', 'la', 'les'],
    corrections: SELF_CORRECTION_CUES.fr,
  },
  zh: {
    numbers: {}, // composed in numerals.ts
    articles: [], fracPrefix: {}, wholeFrac: {}, fracSuffix: {},
    noCentLinkers: [], tailWords: [],
    corrections: SELF_CORRECTION_CUES.zh,
  },
  hi: {
    numbers: {
      एक: 1, दो: 2, तीन: 3, चार: 4, पांच: 5, पाँच: 5, छह: 6, छः: 6, छे: 6, सात: 7, आठ: 8, नौ: 9, दस: 10,
      ग्यारह: 11, बारह: 12, तेरह: 13, चौदह: 14, पंद्रह: 15, पन्द्रह: 15, सोलह: 16, सत्रह: 17, अठारह: 18, उन्नीस: 19,
      बीस: 20, इक्कीस: 21, बाईस: 22, तेईस: 23, चौबीस: 24, पच्चीस: 25, छब्बीस: 26, सत्ताईस: 27, अट्ठाईस: 28,
      अठाईस: 28, उनतीस: 29, तीस: 30, इकतीस: 31, बत्तीस: 32, तैंतीस: 33, चौंतीस: 34, पैंतीस: 35, छत्तीस: 36,
      सैंतीस: 37, अड़तीस: 38, उनतालीस: 39, चालीस: 40, इकतालीस: 41, बयालीस: 42, तैंतालीस: 43, तेंतालीस: 43,
      चौवालीस: 44, चवालीस: 44, पैंतालीस: 45, छियालीस: 46, सैंतालीस: 47, अड़तालीस: 48, उनचास: 49, पचास: 50,
      इक्यावन: 51, बावन: 52, तिरपन: 53, तिरेपन: 53, चौवन: 54, पचपन: 55, छप्पन: 56, सत्तावन: 57, अट्ठावन: 58,
      अठावन: 58, उनसठ: 59, साठ: 60, इकसठ: 61, बासठ: 62, तिरसठ: 63, चौंसठ: 64, पैंसठ: 65, छियासठ: 66,
      सड़सठ: 67, अड़सठ: 68, उनहत्तर: 69, सत्तर: 70, इकहत्तर: 71, बहत्तर: 72, तिहत्तर: 73, चौहत्तर: 74,
      पचहत्तर: 75, छिहत्तर: 76, सतहत्तर: 77, अठहत्तर: 78, उनासी: 79, उन्यासी: 79, अस्सी: 80, इक्यासी: 81,
      बयासी: 82, तिरासी: 83, चौरासी: 84, पचासी: 85, छियासी: 86, सतासी: 87, अठासी: 88, नवासी: 89, नब्बे: 90,
      इक्यानवे: 91, बानवे: 92, तिरानवे: 93, चौरानवे: 94, पंचानवे: 95, छियानवे: 96, सत्तानवे: 97, अट्ठानवे: 98,
      अठानवे: 98, निन्यानवे: 99,
    },    articles: ['एक'],
    fracPrefix: { साढ़े: 50, सवा: 25, पौने: -25 },
    wholeFrac: { डेढ़: 150, ढाई: 250 },
    fracSuffix: {},
    noCentLinkers: [],
    tailWords: ['का', 'की', 'के', 'में', 'पर', 'से'],
    corrections: SELF_CORRECTION_CUES.hi,
  },
  bn: {
    numbers: {
      এক: 1, দুই: 2, তিন: 3, চার: 4, পাঁচ: 5, ছয়: 6, সাত: 7, আট: 8, নয়: 9, দশ: 10, এগারো: 11, বারো: 12,
      তেরো: 13, চৌদ্দ: 14, পনেরো: 15, ষোলো: 16, সতেরো: 17, আঠারো: 18, উনিশ: 19, ঊনিশ: 19, বিশ: 20, একুশ: 21,
      বাইশ: 22, তেইশ: 23, চব্বিশ: 24, পঁচিশ: 25, ছাব্বিশ: 26, সাতাশ: 27, আটাশ: 28, ঊনত্রিশ: 29, উনত্রিশ: 29,
      ত্রিশ: 30, একত্রিশ: 31, বত্রিশ: 32, তেত্রিশ: 33, চৌত্রিশ: 34, পঁয়ত্রিশ: 35, ছত্রিশ: 36, সাঁইত্রিশ: 37,
      আটত্রিশ: 38, ঊনচল্লিশ: 39, উনচল্লিশ: 39, চল্লিশ: 40, একচল্লিশ: 41, বিয়াল্লিশ: 42, তেতাল্লিশ: 43,
      চুয়াল্লিশ: 44, পঁয়তাল্লিশ: 45, ছেচল্লিশ: 46, সাতচল্লিশ: 47, আটচল্লিশ: 48, ঊনপঞ্চাশ: 49, উনপঞ্চাশ: 49,
      পঞ্চাশ: 50, একান্ন: 51, বায়ান্ন: 52, তিপ্পান্ন: 53, চুয়ান্ন: 54, পঞ্চান্ন: 55, ছাপ্পান্ন: 56, সাতান্ন: 57,
      আটান্ন: 58, ঊনষাট: 59, উনষাট: 59, ষাট: 60, একষট্টি: 61, বাষট্টি: 62, তেষট্টি: 63, চৌষট্টি: 64,
      পঁয়ষট্টি: 65, ছেষট্টি: 66, সাতষট্টি: 67, আটষট্টি: 68, ঊনসত্তর: 69, উনসত্তর: 69, সত্তর: 70, একাত্তর: 71,
      বাহাত্তর: 72, তিয়াত্তর: 73, চুয়াত্তর: 74, পঁচাত্তর: 75, ছিয়াত্তর: 76, সাতাত্তর: 77, আটাত্তর: 78,
      ঊনআশি: 79, উনআশি: 79, আশি: 80, একাশি: 81, বিরাশি: 82, তিরাশি: 83, চুরাশি: 84, পঁচাশি: 85, ছিয়াশি: 86,
      সাতাশি: 87, অষ্টাশি: 88, আটাশি: 88, ঊননব্বই: 89, উননব্বই: 89, নব্বই: 90, একানব্বই: 91, বিরানব্বই: 92,
      তিরানব্বই: 93, চুরানব্বই: 94, পঁচানব্বই: 95, ছিয়ানব্বই: 96, সাতানব্বই: 97, আটানব্বই: 98, নিরানব্বই: 99,
    },    articles: ['এক'],
    fracPrefix: { সাড়ে: 50, সোয়া: 25, পৌনে: -25 },
    wholeFrac: { দেড়: 150, আড়াই: 250 },
    fracSuffix: {},
    noCentLinkers: [],
    tailWords: ['এর', 'র', 'টা'],
    corrections: SELF_CORRECTION_CUES.bn,
  },
  ar: {
    numbers: {
      واحد: 1, احد: 1, اثنان: 2, اثنين: 2, اثنا: 2, اثني: 2, ثلاثة: 3, ثلاث: 3, اربعة: 4, أربعة: 4, خمسة: 5,
      ستة: 6, سبعة: 7, ثمانية: 8, ثماني: 8, تسعة: 9, عشرة: 10, عشر: 10,
      اربع: 4, أربع: 4, خمس: 5, ست: 6, سبع: 7, تسع: 9, احدى: 1, إحدى: 1, اثنتا: 2, اثنتي: 2, واحدة: 1, اثنتين: 2, اثنتان: 2, ثمان: 8,
      عشرين: 20, عشرون: 20, ثلاثين: 30, ثلاثون: 30, اربعين: 40, أربعين: 40, اربعون: 40, أربعون: 40,
      خمسين: 50, خمسون: 50, ستين: 60, ستون: 60, سبعين: 70, سبعون: 70, ثمانين: 80, ثمانون: 80, تسعين: 90, تسعون: 90,
    },
    articles: [],
    fracPrefix: {}, wholeFrac: {},
    fracSuffix: { نصف: 50, ربع: 25 },
    noCentLinkers: [],
    tailWords: [],
    corrections: SELF_CORRECTION_CUES.ar,
  },
};

const spelledCache = new Map<NonEnglishLocale, SpelledLexicon>();

/** Normalized spelled-out number lexicon (see `rewriteSpelledAmount`). */
export function spelledLexicon(locale: NonEnglishLocale): SpelledLexicon {
  let v = spelledCache.get(locale);
  if (v === undefined) {
    const r = RAW_SPELLED[locale];
    const list = (ws: readonly string[]): readonly string[] => norm(locale, ws);
    v = {
      numbers: table(locale, r.numbers),
      articles: list(r.articles),
      fracPrefix: table(locale, r.fracPrefix),
      wholeFrac: table(locale, r.wholeFrac),
      fracSuffix: table(locale, r.fracSuffix),
      noCentLinkers: list(r.noCentLinkers),
      tailWords: list(r.tailWords),
      corrections: list(r.corrections),
    };
    spelledCache.set(locale, v);
  }
  return v;
}
