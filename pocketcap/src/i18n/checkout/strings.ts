/**
 * Localized short strings for the G2 lens (M6). Every line is a single line that must measure
 * <= MAX_LINE_DISPLAY_UNITS (36) with the shell's `measureDisplayUnits` (CJK counts double);
 * tests enforce it. None contains amounts, so no LRI/PDI isolates are needed here; amounts are
 * rendered by `formatLocalizedEurAmount` (i18n/bidi.ts).
 *
 * Translations are drafted by the implementing agent and are NOT native-reviewed.
 */
import type { SupportedLocale, VerdictDecision } from '../../contracts/index.ts';
import type { ClarifyReason } from '../../checkout/parse.ts';
import type { KnownCategoryId } from '../../checkout/categories.ts';
import { LOCALE_METADATA } from '../locales.ts';

export const LENS_LINE_LIMIT_UNITS = 36 as const;

export const LOCALE_CLARIFY_LINES: Readonly<Record<SupportedLocale, Readonly<Record<ClarifyReason | 'NON_HOME_CURRENCY', string>>>> = {
  en: {
    EMPTY_INPUT: 'Say the price and what it is for',
    UNSUPPORTED_LOCALE: 'Language not supported yet',
    MISSING_AMOUNT: 'Say the price in euros',
    AMBIGUOUS_AMOUNT: 'Unsure of the price. Say it again',
    NON_EUR_CURRENCY: 'Euro prices only, please',
    NON_HOME_CURRENCY: 'Voice price not supported here yet',
    MISSING_CATEGORY: 'What is it for?',
  },
  zh: {
    EMPTY_INPUT: '请说价格和用途',
    UNSUPPORTED_LOCALE: '暂不支持该语言',
    MISSING_AMOUNT: '请用欧元说出价格',
    AMBIGUOUS_AMOUNT: '价格不确定，请重说',
    NON_EUR_CURRENCY: '仅支持欧元，请重说',
    NON_HOME_CURRENCY: '暂不支持语音报价',
    MISSING_CATEGORY: '这是用来买什么的？',
  },
  hi: {
    EMPTY_INPUT: 'कीमत और उद्देश्य बताएं',
    UNSUPPORTED_LOCALE: 'भाषा अभी उपलब्ध नहीं',
    MISSING_AMOUNT: 'यूरो में कीमत बताएं',
    AMBIGUOUS_AMOUNT: 'कीमत स्पष्ट नहीं, फिर बोलें',
    NON_EUR_CURRENCY: 'केवल यूरो, कृपया फिर बोलें',
    NON_HOME_CURRENCY: 'इस मुद्रा में बोलना अभी नहीं',
    MISSING_CATEGORY: 'यह किसलिए है?',
  },
  es: {
    EMPTY_INPUT: 'Di el precio y para qué es',
    UNSUPPORTED_LOCALE: 'Idioma no disponible aún',
    MISSING_AMOUNT: 'Di el precio en euros',
    AMBIGUOUS_AMOUNT: 'Precio dudoso. Repítelo, por favor',
    NON_EUR_CURRENCY: 'Solo euros. Di el precio en euros',
    NON_HOME_CURRENCY: 'Precio por voz no disponible aún',
    MISSING_CATEGORY: '¿Para qué es?',
  },
  ar: {
    EMPTY_INPUT: 'قل السعر والغرض',
    UNSUPPORTED_LOCALE: 'اللغة غير مدعومة بعد',
    MISSING_AMOUNT: 'قل السعر باليورو',
    AMBIGUOUS_AMOUNT: 'السعر غير واضح، أعد القول',
    NON_EUR_CURRENCY: 'باليورو فقط، أعد القول',
    NON_HOME_CURRENCY: 'السعر الصوتي غير مدعوم بعد',
    MISSING_CATEGORY: 'ما الغرض منه؟',
  },
  fr: {
    EMPTY_INPUT: 'Dites le prix et à quoi il sert',
    UNSUPPORTED_LOCALE: 'Langue non disponible',
    MISSING_AMOUNT: 'Dites le prix en euros',
    AMBIGUOUS_AMOUNT: 'Prix incertain. Répétez, svp',
    NON_EUR_CURRENCY: 'Euros uniquement, svp',
    NON_HOME_CURRENCY: 'Prix vocal pas encore dispo',
    MISSING_CATEGORY: 'C’est pour quoi ?',
  },
  bn: {
    EMPTY_INPUT: 'দাম ও কারণ বলুন',
    UNSUPPORTED_LOCALE: 'ভাষা এখনও সমর্থিত নয়',
    MISSING_AMOUNT: 'ইউরোতে দাম বলুন',
    AMBIGUOUS_AMOUNT: 'দাম স্পষ্ট নয়, আবার বলুন',
    NON_EUR_CURRENCY: 'শুধু ইউরো, আবার বলুন',
    NON_HOME_CURRENCY: 'এই মুদ্রায় বলা এখনও যায় না',
    MISSING_CATEGORY: 'এটি কীসের জন্য?',
  },
};

export function clarifyLine(locale: SupportedLocale, reason: ClarifyReason | 'NON_HOME_CURRENCY'): string {
  return LOCALE_CLARIFY_LINES[locale][reason];
}

/** Short verdict word (YES/NO/CLARIFY/REFRESH) for the lens header: the existing locale labels. */
export function verdictShortLine(locale: SupportedLocale, decision: VerdictDecision): string {
  return LOCALE_METADATA[locale].verdictLabels[decision];
}

export type CategoryLabelId = KnownCategoryId | 'other';

/** Short category names for the lens (the fixed ID set; user-defined IDs are shown as `other`). */
export const LOCALE_CATEGORY_LABELS: Readonly<Record<SupportedLocale, Readonly<Record<CategoryLabelId, string>>>> = {
  en: { groceries: 'Groceries', dining: 'Dining', transport: 'Transport', electronics: 'Electronics', entertainment: 'Entertainment', health: 'Health', shopping: 'Shopping', discretionary: 'Treats', home: 'Home & utilities', subscriptions: 'Subscriptions', travel: 'Travel', other: 'Other' },
  zh: { groceries: '杂货', dining: '餐饮', transport: '交通', electronics: '电子产品', entertainment: '娱乐', health: '健康', shopping: '购物', discretionary: '随意消费', home: '居家账单', subscriptions: '订阅', travel: '旅行', other: '其他' },
  hi: { groceries: 'किराना', dining: 'खाना-पीना', transport: 'यातायात', electronics: 'इलेक्ट्रॉनिक्स', entertainment: 'मनोरंजन', health: 'स्वास्थ्य', shopping: 'खरीदारी', discretionary: 'शौक़ खर्च', home: 'घर और बिल', subscriptions: 'सब्सक्रिप्शन', travel: 'यात्रा', other: 'अन्य' },
  es: { groceries: 'Comestibles', dining: 'Comida fuera', transport: 'Transporte', electronics: 'Electrónica', entertainment: 'Ocio', health: 'Salud', shopping: 'Compras', discretionary: 'Caprichos', home: 'Hogar', subscriptions: 'Suscripciones', travel: 'Viajes', other: 'Otros' },
  ar: { groceries: 'بقالة', dining: 'مطاعم', transport: 'مواصلات', electronics: 'إلكترونيات', entertainment: 'ترفيه', health: 'صحة', shopping: 'تسوق', discretionary: 'كماليات', home: 'المنزل', subscriptions: 'اشتراكات', travel: 'سفر', other: 'أخرى' },
  fr: { groceries: 'Courses', dining: 'Restauration', transport: 'Transport', electronics: 'Électronique', entertainment: 'Loisirs', health: 'Santé', shopping: 'Shopping', discretionary: 'Petits plaisirs', home: 'Logement', subscriptions: 'Abonnements', travel: 'Voyages', other: 'Autre' },
  bn: { groceries: 'মুদি', dining: 'খাবার', transport: 'যাতায়াত', electronics: 'ইলেকট্রনিক্স', entertainment: 'বিনোদন', health: 'স্বাস্থ্য', shopping: 'কেনাকাটা', discretionary: 'শখের খরচ', home: 'বাসা ও বিল', subscriptions: 'সাবস্ক্রিপশন', travel: 'ভ্রমণ', other: 'অন্যান্য' },
};

export function categoryLabel(locale: SupportedLocale, categoryId: string): string {
  const labels = LOCALE_CATEGORY_LABELS[locale];
  return Object.hasOwn(labels, categoryId) ? labels[categoryId as CategoryLabelId] : labels.other;
}
