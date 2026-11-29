import { describe, expect, it } from 'vitest';
import { SUPPORTED_LOCALES, type SupportedLocale, type UserCategoryCorrection } from '../src/contracts/index.ts';
import { KNOWN_CATEGORY_IDS, isKnownCategoryId } from '../src/checkout/categories.ts';
import {
  categoryAliases,
  classifyLocaleCategory,
  parseLocaleTranscript,
  type NonEnglishLocale,
} from '../src/i18n/checkout/index.ts';

/** [locale, phrase, expected category]; every phrase is a realistic payment sentence. */
const ALIASES: ReadonlyArray<readonly [SupportedLocale, string, string]> = [
  ['en', '18,50 euros for lunch', 'dining'],
  ['es', 'Almuerzo de 18,50 euros', 'dining'],
  ['es', 'dos cafés', 'dining'],
  ['es', 'la compra en el supermercado', 'groceries'],
  ['es', 'unos auriculares', 'electronics'],
  ['es', 'billete de tren', 'transport'],
  ['es', 'FARMACIA', 'health'],
  ['es', 'un regalo', 'discretionary'],
  ['es', 'camiseta nueva', 'shopping'],
  ['es', 'entradas del cine', 'entertainment'],
  ['fr', 'un café', 'dining'],
  ['fr', 'petit déjeuner', 'dining'],
  ['fr', 'les courses', 'groceries'],
  ['fr', 'des écouteurs', 'electronics'],
  ['fr', 'ticket de métro', 'transport'],
  ['fr', 'à la pharmacie', 'health'],
  ['fr', 'un cadeau', 'discretionary'],
  ['fr', 'des chaussures', 'shopping'],
  ['fr', 'séance de cinéma', 'entertainment'],
  ['zh', '午饭18.50欧元', 'dining'],
  ['zh', '买了耳机', 'electronics'],
  ['zh', '超市买菜', 'groceries'],
  ['zh', '打车去机场', 'transport'],
  ['zh', '药店买药', 'health'],
  ['zh', '给朋友买礼物', 'discretionary'],
  ['zh', '买了一件衬衫', 'shopping'],
  ['zh', '看电影', 'entertainment'],
  ['hi', 'लंच के 18.50 यूरो', 'dining'],
  ['hi', 'किराना सामान', 'groceries'],
  ['hi', 'हेडफोन खरीदे', 'electronics'],
  ['hi', 'मेट्रो का टिकट', 'transport'],
  ['hi', 'दवा खरीदी', 'health'],
  ['hi', 'एक उपहार', 'discretionary'],
  ['hi', 'नए जूते', 'shopping'],
  ['hi', 'फिल्म देखी', 'entertainment'],
  ['bn', 'দুপুরের লাঞ্চ', 'dining'],
  ['bn', 'বাজার করলাম', 'groceries'],
  ['bn', 'নতুন হেডফোন', 'electronics'],
  ['bn', 'ট্যাক্সি ভাড়া', 'transport'],
  ['bn', 'ওষুধ কেনা', 'health'],
  ['bn', 'একটা উপহার', 'discretionary'],
  ['bn', 'নতুন জুতা', 'shopping'],
  ['bn', 'সিনেমা দেখা', 'entertainment'],
  ['ar', 'غداء ١٨٫٥٠ يورو', 'dining'],
  ['ar', 'من السوبرماركت', 'groceries'],
  ['ar', 'سماعات جديدة', 'electronics'],
  ['ar', 'تذكرة القطار', 'transport'],
  ['ar', 'من الصيدلية', 'health'],
  ['ar', 'هدية لصديق', 'discretionary'],
  ['ar', 'قميص جديد', 'shopping'],
  ['ar', 'تذكرة السينما', 'ambiguous:transport,entertainment'],
  ['ar', 'ذهبت إلى السينما', 'entertainment'],
];

describe('M6 category aliases (all locales, fixed ID set)', () => {
  for (const [locale, text, expected] of ALIASES) {
    it(`${locale}: ${text} -> ${expected}`, () => {
      const r = classifyLocaleCategory(text, locale);
      if (expected.startsWith('ambiguous:')) {
        expect(r).toMatchObject({ ok: true, confidence: 'AMBIGUOUS', candidateCategoryIds: expected.slice(10).split(',') });
      } else {
        expect(r).toMatchObject({ ok: true, categoryId: expected, confidence: 'HIGH', source: 'LEXICON' });
      }
    });
  }

  it('has aliases for every known category in every non-English locale', () => {
    for (const locale of SUPPORTED_LOCALES.filter((l): l is NonEnglishLocale => l !== 'en')) {
      const aliases = categoryAliases(locale);
      for (const id of KNOWN_CATEGORY_IDS) expect(aliases[id].length, `${locale}/${id}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('never resolves one alias to two categories inside the same locale lexicon', () => {
    for (const locale of SUPPORTED_LOCALES.filter((l): l is NonEnglishLocale => l !== 'en')) {
      const owner = new Map<string, string>();
      for (const id of KNOWN_CATEGORY_IDS) {
        for (const a of categoryAliases(locale)[id]) {
          expect(owner.get(a) ?? id, `${locale} alias ${a}`).toBe(id);
          owner.set(a, id);
        }
      }
    }
  });
});

describe('M6 ambiguity and unknown categories', () => {
  it('lists several matching categories in KNOWN order as AMBIGUOUS', () => {
    expect(classifyLocaleCategory('un café y un billete de tren', 'es')).toMatchObject({
      ok: true, confidence: 'AMBIGUOUS', candidateCategoryIds: ['dining', 'transport'], categoryId: 'dining',
    });
    expect(classifyLocaleCategory('咖啡和地铁', 'zh')).toMatchObject({
      ok: true, confidence: 'AMBIGUOUS', candidateCategoryIds: ['dining', 'transport'],
    });
  });

  const FALLBACK = { ok: true, categoryId: 'shopping', confidence: 'HIGH', candidateCategoryIds: [], source: 'LEXICON' };
  it('falls back to shopping (never asks) for unknown words, empty text, and numbers only', () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(classifyLocaleCategory('xyzzy plugh', locale)).toEqual(FALLBACK);
      expect(classifyLocaleCategory('', locale)).toEqual(FALLBACK);
      expect(classifyLocaleCategory('18,50', locale)).toEqual(FALLBACK);
    }
  });

  it('does not match a keyword inside a longer unrelated word (Latin boundaries)', () => {
    expect(classifyLocaleCategory('busqueda', 'es')).toEqual(FALLBACK); // bus-queda: not transport
    expect(classifyLocaleCategory('metrosexual', 'fr')).toEqual(FALLBACK);
  });

  const corr = (phrase: string, categoryId: string, at: string): UserCategoryCorrection => ({
    phraseNormalized: phrase, categoryId, updatedAtIso: at,
  });

  it('prefers remembered corrections (newest, longest) and passes user-defined IDs through', () => {
    const corrections = [
      corr('café', 'groceries', '2026-01-01T00:00:00.000Z'),
      corr('café', 'user-pets', '2026-02-01T00:00:00.000Z'),
      corr('Tienda de mascotas', 'user-pets', '2026-01-01T00:00:00.000Z'),
    ];
    const r = classifyLocaleCategory('un café', 'es', corrections);
    expect(r).toMatchObject({ ok: true, categoryId: 'user-pets', confidence: 'HIGH', source: 'CORRECTION' });
    expect(isKnownCategoryId('user-pets')).toBe(false); // egress projects it to `other`
    expect(classifyLocaleCategory('tienda de mascotas', 'es', corrections)).toMatchObject({ categoryId: 'user-pets' });
    expect(
      classifyLocaleCategory('在宠物店买了咖啡', 'zh', [corr('宠物店', 'user-pets', '2026-01-01T00:00:00.000Z')]),
    ).toMatchObject({ categoryId: 'user-pets', source: 'CORRECTION' });
    expect(
      classifyLocaleCategory('قهوة', 'ar', [corr('قَهْوَة', 'user-bean', '2026-01-01T00:00:00.000Z')]),
    ).toMatchObject({ categoryId: 'user-bean' }); // Arabic diacritics folded on both sides
  });

  it('marks equal-timestamp conflicting corrections AMBIGUOUS', () => {
    const t = '2026-01-01T00:00:00.000Z';
    expect(classifyLocaleCategory('café', 'fr', [corr('café', 'dining', t), corr('café', 'groceries', t)])).toMatchObject({
      ok: true, confidence: 'AMBIGUOUS', candidateCategoryIds: ['dining', 'groceries'],
    });
  });
});

describe('M6 parseLocaleTranscript', () => {
  it('combines amount and category and keeps the amount failure first', () => {
    expect(parseLocaleTranscript('Almuerzo 18,50 euros', 'es')).toMatchObject({ ok: true, amountCents: 1850, category: { categoryId: 'dining' } });
    expect(parseLocaleTranscript('午饭18欧元50分', 'zh')).toMatchObject({ ok: true, amountCents: 1850 });
    expect(parseLocaleTranscript('lunch 20 or 30 euros', 'en')).toMatchObject({ ok: false, reason: 'AMBIGUOUS_AMOUNT' });
    expect(parseLocaleTranscript('almuerzo 20 dólares', 'es')).toMatchObject({ ok: false, reason: 'NON_EUR_CURRENCY' });
    expect(parseLocaleTranscript('20 euros', 'fr')).toMatchObject({ ok: true, amountCents: 2000, category: { categoryId: 'shopping' } });
    expect(parseLocaleTranscript('18 euros', 'de')).toMatchObject({ ok: false, reason: 'UNSUPPORTED_LOCALE' });
    expect(parseLocaleTranscript('18 euros', 'lt')).toMatchObject({ ok: false, reason: 'UNSUPPORTED_LOCALE' });
  });
});
