/**
 * Locale vocabularies for M6 (non-English). Every list is normalized at load time with
 * `normalizeText`, so entries may be written with accents / Arabic diacritics.
 *
 * Grammar limits (documented, deliberate): amounts are digit-based ("18,50 euros",
 * "١٨ يورو"); spelled-out number words are NOT parsed outside English and clarify.
 * Word lists are starter lexicons for the hackathon demo, not a full language model.
 */
import type { SupportedLocale } from '../../contracts/index.ts';
import { KNOWN_CATEGORY_IDS, type KnownCategoryId } from '../../checkout/categories.ts';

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
  readonly euro: readonly string[];
  readonly cent: readonly string[];
  /** Currencies other than EUR (words/codes); symbols other than € are caught separately. */
  readonly foreign: readonly string[];
  /** Words that change magnitude, sign, approximation or count: never guessed. */
  readonly unmodelled: readonly string[];
  /** Joins "<euros> <connector> <cents> <cent word>". */
  readonly connectors: readonly string[];
}

const UNIVERSAL_EURO = ['€', 'eur', 'euro', 'euros'];
const UNIVERSAL_CENT = ['cent', 'cents'];
const UNIVERSAL_FOREIGN = [
  'usd', 'gbp', 'jpy', 'cny', 'rmb', 'inr', 'chf', 'pln', 'sek', 'nok', 'dkk', 'cad', 'aud', 'brl', 'mxn', 'rs',
  'dollar', 'dollars', 'pound', 'pounds', 'sterling', 'quid', 'bucks', 'yen', 'yuan', 'rupee', 'rupees', 'zloty',
  'krona', 'kronor', 'franc', 'francs', 'peso', 'pesos', 'rand', 'lira', 'riyal', 'dirham', 'dinar',
];
const UNIVERSAL_UNMODELLED = [
  'k', 'thousand', 'million', 'billion', 'percent', 'discount', 'tax', 'vat', 'tip', 'free', 'half', 'dozen',
  'minus', 'negative', 'about', 'around', 'approx', 'each', 'per',
];

const RAW: Readonly<Record<NonEnglishLocale, AmountVocabulary>> = {
  es: {
    euro: [], cent: ['centavo', 'centavos', 'céntimo', 'céntimos'],
    foreign: ['dólar', 'dólares', 'dolar', 'dolares', 'libra', 'libras', 'rupia', 'rupias', 'franco', 'francos'],
    unmodelled: [
      'mil', 'millón', 'millones', 'medio', 'media', 'docena', 'descuento', 'rebaja', 'oferta', 'propina', 'iva',
      'impuesto', 'porciento', 'cada', 'menos', 'gratis', 'gratuito', 'aproximadamente', 'aprox', 'unos', 'unas',
      'alrededor', 'cerca', 'hasta', 'desde', 'entre', 'máximo', 'mínimo',
    ],
    connectors: ['y', 'con', 'e'],
  },
  fr: {
    euro: [], cent: ['centime', 'centimes'],
    foreign: ['dollar', 'dollars', 'livre', 'livres', 'roupie', 'roupies', 'franc', 'francs'],
    unmodelled: [
      'mille', 'million', 'millions', 'demi', 'demie', 'douzaine', 'réduction', 'remise', 'rabais', 'promo',
      'pourboire', 'tva', 'taxe', 'pourcent', 'chacun', 'chacune', 'moins', 'gratuit', 'gratuite', 'offert',
      'environ', 'approximativement', 'entre', 'jusque', 'minimum', 'maximum', 'quelque',
    ],
    connectors: ['et', 'avec'],
  },
  zh: {
    euro: ['欧元', '歐元', '欧', '歐'], cent: ['欧分', '歐分', '分'],
    foreign: ['美元', '美金', '美刀', '英镑', '英鎊', '日元', '日圆', '人民币', '港币', '港元', '卢比', '韩元', '加元', '澳元', '元', '块', '塊'],
    unmodelled: ['千', '万', '萬', '百', '半', '折', '优惠', '減', '减', '税', '小费', '免费', '每', '负', '百分', '大约', '大概', '左右', '约', '以上', '以下', '至少', '至多'],
    connectors: ['和', '与', '及', '又'],
  },
  hi: {
    euro: ['यूरो'], cent: ['सेंट'],
    foreign: ['डॉलर', 'डालर', 'पाउंड', 'रुपये', 'रुपया', 'रुपए', 'रूपये', 'येन', 'युआन', 'दिरहम', 'रियाल', 'दीनार', 'पेसो'],
    unmodelled: [
      'हजार', 'हज़ार', 'लाख', 'करोड़', 'आधा', 'आधे', 'दर्जन', 'छूट', 'डिस्काउंट', 'टैक्स', 'जीएसटी', 'टिप', 'प्रतिशत',
      'फ्री', 'मुफ़्त', 'मुफ्त', 'हर', 'प्रत्येक', 'माइनस', 'डेढ़', 'ढाई', 'साढ़े', 'सवा', 'पौने', 'लगभग', 'करीब', 'तकरीबन',
    ],
    connectors: ['और'],
  },
  bn: {
    euro: ['ইউরো'], cent: ['সেন্ট'],
    foreign: ['টাকা', 'ডলার', 'পাউন্ড', 'রুপি', 'রুপী', 'ইয়েন', 'ইউয়ান', 'রিয়াল', 'দিরহাম', 'দিনার'],
    unmodelled: [
      'হাজার', 'লাখ', 'কোটি', 'অর্ধেক', 'আধা', 'ডজন', 'ছাড়', 'ডিসকাউন্ট', 'ট্যাক্স', 'টিপ', 'শতাংশ', 'ফ্রি',
      'বিনামূল্যে', 'প্রতি', 'মাইনাস', 'দেড়', 'আড়াই', 'সাড়ে', 'সোয়া', 'পৌনে', 'প্রায়', 'আনুমানিক', 'মোটামুটি',
    ],
    connectors: ['এবং'],
  },
  ar: {
    euro: ['يورو'], cent: ['سنت', 'سنتات', 'سنتا'],
    foreign: ['دولار', 'دولارات', 'جنيه', 'جنيهات', 'ريال', 'ريالات', 'درهم', 'دراهم', 'دينار', 'دنانير', 'ليرة', 'ليرات', 'ين', 'يوان', 'روبية', 'باوند', 'استرليني'],
    unmodelled: [
      'الف', 'ألف', 'آلاف', 'الاف', 'مليون', 'نصف', 'دزينة', 'خصم', 'تخفيض', 'ضريبة', 'بقشيش', 'بالمئة', 'مجانا', 'مجاني',
      'ناقص', 'ربع', 'لكل', 'حوالي', 'تقريبا', 'نحو', 'بين',
    ],
    connectors: ['و'],
  },
};

const cache = new Map<SupportedLocale, AmountVocabulary>();

export function amountVocabulary(locale: NonEnglishLocale): AmountVocabulary {
  let v = cache.get(locale);
  if (v === undefined) {
    const r = RAW[locale];
    v = {
      euro: norm(locale, [...UNIVERSAL_EURO, ...r.euro]),
      cent: norm(locale, [...UNIVERSAL_CENT, ...r.cent]),
      foreign: norm(locale, [...UNIVERSAL_FOREIGN, ...r.foreign]),
      unmodelled: norm(locale, [...UNIVERSAL_UNMODELLED, ...r.unmodelled]),
      connectors: norm(locale, r.connectors),
    };
    cache.set(locale, v);
  }
  return v;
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
