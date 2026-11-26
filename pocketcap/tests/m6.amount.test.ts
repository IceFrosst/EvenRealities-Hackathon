import { describe, expect, it } from 'vitest';
import { formatEurCentsPlain, SUPPORTED_LOCALES, type SupportedLocale } from '../src/contracts/index.ts';
import { LRI, PDI, formatLocalizedEurAmount } from '../src/i18n/index.ts';
import { parseLocaleAmountEur } from '../src/i18n/checkout/index.ts';
import type { ClarifyReason } from '../src/checkout/parse.ts';

type Row = readonly [locale: SupportedLocale, text: string, expected: number | ClarifyReason];

/** Realistic payment phrases. A number = exact cents; a string = required clarification reason. */
const FIXTURES: readonly Row[] = [
  // ---- English: delegated to the M3 parser (behaviour pinned, not changed)
  ['en', 'that is €0.05 for a sweet', 5],
  ['en', '0.50 euros for a coffee', 50],
  ['en', '€0.99 snack', 99],
  ['en', 'eighteen euros fifty for lunch', 1850],
  ['en', 'eighteen fifty for lunch', 'AMBIGUOUS_AMOUNT'],
  ['en', '18 euros 50', 1850],
  ['en', '1,250 euros for the laptop', 125000],
  ['en', '.50 euros', 'AMBIGUOUS_AMOUNT'],
  ['en', '20 or 30 euros', 'AMBIGUOUS_AMOUNT'],
  ['en', '20 dollars', 'NON_EUR_CURRENCY'],
  // ---- Spanish
  ['es', 'Cuesta €18,50 por el almuerzo', 1850],
  ['es', '18,50 euros de café', 1850],
  ['es', '0,05 euros', 5],
  ['es', '0,50 € la bolsa', 50],
  ['es', 'unos auriculares por 0,99 euros', 'AMBIGUOUS_AMOUNT'], // "unos" = approximately
  ['es', '0,99 euros el chicle', 99],
  ['es', '1.234,50 euros el portátil', 123450],
  ['es', '1.500 euros', 150000],
  ['es', '2.500,00 €', 250000],
  ['es', '999.999 euros', 99999900],
  ['es', '1.234.567 euros', 'AMBIGUOUS_AMOUNT'], // 123,456,700 cents exceeds the engine bound
  ['es', '18.50 euros', 1850],
  ['es', '18 euros con 50 céntimos', 1850],
  ['es', '18 euros y 5 céntimos', 1805],
  ['es', '50 céntimos', 50],
  ['es', '5 céntimos', 5],
  ['es', '99 céntimos', 99],
  ['es', '€ 20 el taxi', 2000],
  ['es', 'EUR 20 el taxi', 2000],
  ['es', '20€', 2000],
  ['es', '1,234 euros', 'AMBIGUOUS_AMOUNT'],
  ['es', '1,5 euros', 'AMBIGUOUS_AMOUNT'],
  ['es', '20,5 euros', 'AMBIGUOUS_AMOUNT'],
  ['es', '20 euros 50', 'AMBIGUOUS_AMOUNT'],
  ['es', '18 euros con 5', 'AMBIGUOUS_AMOUNT'],
  ['es', '20 o 30 euros', 'AMBIGUOUS_AMOUNT'],
  ['es', '20 euros o 30 euros', 'AMBIGUOUS_AMOUNT'],
  ['es', 'entre 20 y 30 euros', 'AMBIGUOUS_AMOUNT'],
  // Documented limit: spelled-out counts are ordinary words (only digit counts clarify), so the one
  // marked price wins; "cada"/"each" and similar per-unit words are caught by the unmodelled list.
  ['es', 'dos cafés por 5 euros', 'AMBIGUOUS_AMOUNT'], // count + price (round 5 closed-world gate)
  ['es', 'cafés por 5 euros', 500],
  ['es', 'dos cafés a 5 euros cada uno', 'AMBIGUOUS_AMOUNT'],
  ['es', '2 cafés por 5 euros', 'AMBIGUOUS_AMOUNT'],
  ['es', 'aproximadamente 20 euros', 'AMBIGUOUS_AMOUNT'],
  ['es', '2 mil euros', 'AMBIGUOUS_AMOUNT'],
  ['es', '20 euros con descuento', 'AMBIGUOUS_AMOUNT'],
  ['es', '20 euros más propina', 'AMBIGUOUS_AMOUNT'],
  ['es', '-20 euros', 'AMBIGUOUS_AMOUNT'],
  ['es', '20% de 50 euros', 'AMBIGUOUS_AMOUNT'],
  ['es', '.50 euros', 'AMBIGUOUS_AMOUNT'],
  ['es', '€.99', 'AMBIGUOUS_AMOUNT'],
  ['es', '0 euros', 'AMBIGUOUS_AMOUNT'],
  ['es', '018 euros', 'AMBIGUOUS_AMOUNT'],
  ['es', '18:50 euros', 'AMBIGUOUS_AMOUNT'],
  ['es', '18 euros 50 euros', 'AMBIGUOUS_AMOUNT'],
  ['es', '€20 euros', 'AMBIGUOUS_AMOUNT'],
  ['es', '20 dólares', 'NON_EUR_CURRENCY'],
  ['es', '$20', 'NON_EUR_CURRENCY'],
  ['es', '£20', 'NON_EUR_CURRENCY'],
  ['es', '20 euros y 30 dólares', 'NON_EUR_CURRENCY'],
  ['es', '20 USD', 'NON_EUR_CURRENCY'],
  ['es', 'café', 'MISSING_AMOUNT'],
  ['es', '20 para el café', 'MISSING_AMOUNT'],
  ['es', 'veinte euros', 2000],
  ['es', 'euros', 'MISSING_AMOUNT'],
  ['es', '   ', 'EMPTY_INPUT'],
  ['es', '', 'EMPTY_INPUT'],
  ['es', '123456789012 euros', 'AMBIGUOUS_AMOUNT'],
  ['es', '1.000.000 euros', 'AMBIGUOUS_AMOUNT'], // above the 99,999,999-cent engine bound
  // ---- French
  ['fr', '18,50 € pour le déjeuner', 1850],
  ['fr', '18,50 euros', 1850],
  ['fr', '18€50', 1850],
  ['fr', '18€05', 1805],
  ['fr', '18 € 50', 'AMBIGUOUS_AMOUNT'],
  ['fr', '18€5', 'AMBIGUOUS_AMOUNT'],
  ['fr', '0,05 €', 5],
  ['fr', '0,50 euros', 50],
  ['fr', '0,99 €', 99],
  ['fr', '1\u202f234,50 €', 123450], // narrow no-break space grouping (ICU style)
  ['fr', '1\u00a0234 euros', 123400],
  ['fr', '1 234,50 €', 'AMBIGUOUS_AMOUNT'], // plain-space grouping reads as two numbers
  ['fr', '1.234,50 euros', 123450],
  ['fr', '18 euros et 50 centimes', 1850],
  ['fr', '18 euros 5 centimes', 1805],
  ['fr', '50 centimes', 50],
  ['fr', '99 centimes', 99],
  ['fr', '5 cents', 5],
  ['fr', 'cent euros', 'AMBIGUOUS_AMOUNT'], // "cent" = 100 in French
  ['fr', 'mille euros', 'AMBIGUOUS_AMOUNT'],
  ['fr', 'environ 20 euros', 'AMBIGUOUS_AMOUNT'],
  ['fr', '20 euros chacun', 'AMBIGUOUS_AMOUNT'],
  ['fr', '20 euros ou 30 euros', 'AMBIGUOUS_AMOUNT'],
  ['fr', '20,5 €', 'AMBIGUOUS_AMOUNT'],
  ['fr', '20 euros 50', 'AMBIGUOUS_AMOUNT'],
  ['fr', '20 dollars', 'NON_EUR_CURRENCY'],
  ['fr', '20 CHF', 'NON_EUR_CURRENCY'],
  ['fr', '€20 et $30', 'NON_EUR_CURRENCY'],
  ['fr', 'un café', 'MISSING_AMOUNT'],
  // ---- Mandarin
  ['zh', '午饭18.50欧元', 1850],
  ['zh', '18欧元50分', 1850],
  ['zh', '18欧元5分', 1805],
  ['zh', '50欧分', 50],
  ['zh', '20欧元', 2000],
  ['zh', '欧元20', 2000],
  ['zh', '２０欧元', 2000],
  ['zh', '0.05欧元', 5],
  ['zh', '0.50欧元', 50],
  ['zh', '0.99欧元', 99],
  ['zh', '1,234.50欧元', 123450],
  ['zh', '€18.50', 1850],
  ['zh', '大约20欧元', 'AMBIGUOUS_AMOUNT'],
  ['zh', '20欧元左右', 'AMBIGUOUS_AMOUNT'],
  ['zh', '2万欧元', 'AMBIGUOUS_AMOUNT'],
  ['zh', '20欧元或30欧元', 'AMBIGUOUS_AMOUNT'],
  ['zh', '20到30欧元', 'AMBIGUOUS_AMOUNT'],
  ['zh', '-20欧元', 'AMBIGUOUS_AMOUNT'],
  ['zh', '20欧元打折', 'AMBIGUOUS_AMOUNT'],
  ['zh', '20.5欧元', 'AMBIGUOUS_AMOUNT'],
  ['zh', '1.234欧元', 'AMBIGUOUS_AMOUNT'],
  ['zh', '¥20', 'NON_EUR_CURRENCY'],
  ['zh', '20元', 'NON_EUR_CURRENCY'],
  ['zh', '20块', 'NON_EUR_CURRENCY'],
  ['zh', '20美元', 'NON_EUR_CURRENCY'],
  ['zh', '20欧元和30美元', 'NON_EUR_CURRENCY'],
  ['zh', '20欧洲', 'MISSING_AMOUNT'], // 欧洲 = Europe, not a euro marker
  ['zh', '十八欧元', 1800],
  ['zh', '咖啡', 'MISSING_AMOUNT'],
  // ---- Hindi (Devanagari numerals and Latin digits)
  ['hi', '१८.५० यूरो', 1850],
  ['hi', '18.50 यूरो की चाय', 1850],
  ['hi', '18,50 यूरो', 1850],
  ['hi', '०.०५ यूरो', 5],
  ['hi', '०.५० यूरो', 50],
  ['hi', '०.९९ यूरो', 99],
  ['hi', '१,२३४ यूरो', 123400],
  ['hi', '1,50,000 यूरो', 15000000],
  ['hi', '१,२३४.५० यूरो', 123450],
  ['hi', '५० सेंट', 50],
  ['hi', '१८ यूरो और ५० सेंट', 1850],
  ['hi', '१८ यूरो ५ सेंट', 1805],
  ['hi', '€२०', 2000],
  ['hi', 'लगभग 20 यूरो', 'AMBIGUOUS_AMOUNT'],
  ['hi', '२० हजार यूरो', 'AMBIGUOUS_AMOUNT'],
  ['hi', 'आधा यूरो', 'AMBIGUOUS_AMOUNT'],
  ['hi', '२० या ३० यूरो', 'AMBIGUOUS_AMOUNT'],
  ['hi', '१८.50 यूरो', 'AMBIGUOUS_AMOUNT'], // mixed numeral systems
  ['hi', '१.२३४ यूरो', 'AMBIGUOUS_AMOUNT'],
  ['hi', '२०.५ यूरो', 'AMBIGUOUS_AMOUNT'],
  ['hi', '₹५००', 'NON_EUR_CURRENCY'],
  ['hi', '२० रुपये', 'NON_EUR_CURRENCY'],
  ['hi', '२० डॉलर', 'NON_EUR_CURRENCY'],
  ['hi', 'चाय', 'MISSING_AMOUNT'],
  ['hi', 'बीस यूरो', 2000],
  // ---- Bengali
  ['bn', '১৮.৫০ ইউরো', 1850],
  ['bn', '১৮,৫০ ইউরো', 1850],
  ['bn', '18.50 ইউরো', 1850],
  ['bn', '০.০৫ ইউরো', 5],
  ['bn', '০.৫০ ইউরো', 50],
  ['bn', '০.৯৯ ইউরো', 99],
  ['bn', '১,২৩৪ ইউরো', 123400],
  ['bn', '১৮ ইউরো ৫০ সেন্ট', 1850],
  ['bn', '৫০ সেন্ট', 50],
  ['bn', '€২০', 2000],
  ['bn', 'প্রায় ২০ ইউরো', 'AMBIGUOUS_AMOUNT'],
  ['bn', '২০ হাজার ইউরো', 'AMBIGUOUS_AMOUNT'],
  ['bn', '২০ বা ৩০ ইউরো', 'AMBIGUOUS_AMOUNT'],
  ['bn', '১৮.৫ ইউরো', 'AMBIGUOUS_AMOUNT'],
  ['bn', '২০ টাকা', 'NON_EUR_CURRENCY'],
  ['bn', '$২০', 'NON_EUR_CURRENCY'],
  ['bn', 'কফি', 'MISSING_AMOUNT'],
  // ---- Arabic (Arabic-Indic and extended numerals, Arabic separators)
  ['ar', '١٨٫٥٠ يورو', 1850],
  ['ar', '۱۸٫۵۰ يورو', 1850],
  ['ar', '18,50 يورو', 1850],
  ['ar', '18.50 يورو للغداء', 1850],
  ['ar', '٠٫٠٥ يورو', 5],
  ['ar', '٠٫٥٠ يورو', 50],
  ['ar', '٠٫٩٩ يورو', 99],
  ['ar', '١٬٢٣٤٫٥٠ يورو', 123450],
  ['ar', '١٬٢٣٤ يورو', 123400],
  ['ar', '١,٢٣٤ يورو', 'AMBIGUOUS_AMOUNT'], // "," single group is not an Arabic grouping mark
  ['ar', '٥٠ سنت', 50],
  ['ar', '١٨ يورو و٥٠ سنت', 1850],
  ['ar', '١٨ يورو ٥ سنت', 1805],
  ['ar', '€٢٠', 2000],
  ['ar', '٢٠ يورو', 2000],
  ['ar', 'حوالي ٢٠ يورو', 'AMBIGUOUS_AMOUNT'],
  ['ar', 'ألف يورو', 'AMBIGUOUS_AMOUNT'],
  ['ar', '٢٠ أو ٣٠ يورو', 'AMBIGUOUS_AMOUNT'],
  ['ar', '١٨ يورو 50 سنت', 'AMBIGUOUS_AMOUNT'], // mixed numeral systems
  ['ar', '٢٠٪ خصم ٥٠ يورو', 'AMBIGUOUS_AMOUNT'],
  ['ar', '٢٠٫٥ يورو', 'AMBIGUOUS_AMOUNT'],
  ['ar', '٢٠ دولار', 'NON_EUR_CURRENCY'],
  ['ar', '٢٠ جنيه', 'NON_EUR_CURRENCY'],
  ['ar', '٢٠ ريال', 'NON_EUR_CURRENCY'],
  ['ar', 'قهوة', 'MISSING_AMOUNT'],
  ['ar', 'عشرون يورو', 2000],
];

describe('M6 locale EUR amount parsing (fixtures)', () => {
  it('covers all seven locales', () => {
    const seen = new Set(FIXTURES.map((r) => r[0]));
    for (const l of SUPPORTED_LOCALES) expect(seen.has(l)).toBe(true);
  });

  for (const [locale, text, expected] of FIXTURES) {
    it(`${locale}: ${JSON.stringify(text)} -> ${expected}`, () => {
      const r = parseLocaleAmountEur(text, locale);
      if (typeof expected === 'number') {
        expect(r).toMatchObject({ ok: true, amountCents: expected });
        expect(Number.isSafeInteger(expected)).toBe(true);
      } else {
        expect(r).toEqual({ ok: false, reason: expected });
      }
    });
  }
});

describe('M6 numerals, bidi and exact units', () => {
  const ZERO: Record<string, number> = { latin: 0x30, ar: 0x660, fa: 0x6f0, hi: 0x966, bn: 0x9e6 };
  const digitsIn = (s: string, base: number): string =>
    s.replace(/\d/g, (d) => String.fromCodePoint(base + Number(d)));
  const euros = (c: number): string => String(Math.floor(c / 100));
  const grouped = (n: string, sep: string): string => n.replace(/\B(?=(\d{3})+(?!\d))/g, sep);

  /** Renders `cents` the way each locale/numeral system conventionally writes EUR. */
  const renderers: ReadonlyArray<readonly [SupportedLocale, string, (c: number) => string]> = [
    ['es', 'latin', (c) => `${grouped(euros(c), '.')},${String(c % 100).padStart(2, '0')} euros`],
    ['fr', 'latin', (c) => `${grouped(euros(c), '\u202f')},${String(c % 100).padStart(2, '0')} €`],
    ['zh', 'latin', (c) => `${grouped(euros(c), ',')}.${String(c % 100).padStart(2, '0')}欧元`],
    ['hi', 'hi', (c) => digitsIn(`${grouped(euros(c), ',')}.${String(c % 100).padStart(2, '0')}`, ZERO.hi!) + ' यूरो'],
    ['bn', 'bn', (c) => digitsIn(`${grouped(euros(c), ',')}.${String(c % 100).padStart(2, '0')}`, ZERO.bn!) + ' ইউরো'],
    ['ar', 'ar', (c) => digitsIn(`${grouped(euros(c), '٬')}٫${String(c % 100).padStart(2, '0')}`, ZERO.ar!).replace(/[٬٫]/g, (m) => m) + ' يورو'],
    ['ar', 'fa', (c) => digitsIn(`${grouped(euros(c), '٬')}٫${String(c % 100).padStart(2, '0')}`, ZERO.fa!).replace(/[٬٫]/g, (m) => m) + ' يورو'],
  ];
  const SAMPLE_CENTS = [
    ...Array.from({ length: 300 }, (_, i) => i + 1),
    999, 1000, 1005, 1850, 9999, 10000, 12345, 99999, 100000, 123456, 999999, 1234567, 99999999,
  ];

  it('round-trips every rendering exactly (0 silent misparses)', () => {
    for (const [locale, , render] of renderers) {
      for (const cents of SAMPLE_CENTS) {
        const text = render(cents);
        const r = parseLocaleAmountEur(`Total ${text}`, locale);
        expect(r, `${locale} ${text}`).toMatchObject({ ok: true, amountCents: cents });
      }
    }
  });

  it('turns any second amount appended to a valid price into a clarification', () => {
    const tails: Record<SupportedLocale, string> = {
      en: ' or 30 euros', es: ' o 30 euros', fr: ' ou 30 euros', zh: '或30欧元',
      hi: ' या 30 यूरो', bn: ' বা 30 ইউরো', ar: ' أو 30 يورو',
    };
    for (const [locale, , render] of renderers) {
      for (const cents of [5, 50, 99, 1850, 123456]) {
        const r = parseLocaleAmountEur(render(cents) + tails[locale], locale);
        expect(r.ok, `${locale} ${render(cents)}`).toBe(false);
      }
    }
  });

  it('rejects every one-digit and three-digit decimal form', () => {
    for (const locale of ['es', 'fr', 'zh', 'hi', 'bn', 'ar'] as const) {
      // "." is es grouping and "," is zh/hi/bn grouping, so 18.505 / 18,505 are thousands there.
      const threeDigit = locale === 'es' ? '18,505' : '18.505';
      for (const bad of ['18,5 euros', '18.5 euros', `${threeDigit} euros`, '18,5050 euros']) {
        expect(parseLocaleAmountEur(bad, locale).ok, `${locale} ${bad}`).toBe(false);
      }
    }
  });

  it('round 6: any \\p{Cf} (bidi marks, zero-width) clarifies, around or inside a number', () => {
    expect(parseLocaleAmountEur('\u200f١٨\u200f يورو\u200f', 'ar')).toEqual({ ok: false, reason: 'AMBIGUOUS_AMOUNT' });
    expect(parseLocaleAmountEur('\u2067١٨٫٥٠ يورو\u2069', 'ar')).toEqual({ ok: false, reason: 'AMBIGUOUS_AMOUNT' });
    expect(parseLocaleAmountEur('١\u200f٨ يورو', 'ar')).toEqual({ ok: false, reason: 'AMBIGUOUS_AMOUNT' });
    expect(parseLocaleAmountEur('1\u200b8 euros', 'es')).toEqual({ ok: false, reason: 'AMBIGUOUS_AMOUNT' });
    expect(parseLocaleAmountEur('18,\u200f50 euros', 'es')).toEqual({ ok: false, reason: 'AMBIGUOUS_AMOUNT' });
    expect(parseLocaleAmountEur('\u200f \u200e', 'ar')).toEqual({ ok: false, reason: 'EMPTY_INPUT' });
  });

  it('reports the numeral system and renders Arabic amounts LTR-isolated', () => {
    expect(parseLocaleAmountEur('١٨٫٥٠ يورو', 'ar')).toMatchObject({ numeralSystem: 'arabic-indic' });
    expect(parseLocaleAmountEur('۱۸٫۵۰ يورو', 'ar')).toMatchObject({ numeralSystem: 'extended-arabic-indic' });
    expect(parseLocaleAmountEur('१८.५० यूरो', 'hi')).toMatchObject({ numeralSystem: 'devanagari' });
    expect(parseLocaleAmountEur('১৮.৫০ ইউরো', 'bn')).toMatchObject({ numeralSystem: 'bengali' });
    expect(parseLocaleAmountEur('18,50 €', 'fr')).toMatchObject({ numeralSystem: 'latin' });
    const r = parseLocaleAmountEur('١٨٫٥٠ يورو', 'ar');
    if (!r.ok) throw new Error('expected ok');
    expect(formatEurCentsPlain(r.amountCents)).toBe('€18.50');
    expect(formatLocalizedEurAmount(r.amountCents, 'ar')).toBe(`${LRI}€18.50${PDI}`);
    expect(formatLocalizedEurAmount(r.amountCents, 'es')).toBe('€18.50');
  });

  it('refuses unsupported numeral systems', () => {
    expect(parseLocaleAmountEur('๑๘ euros', 'es')).toEqual({ ok: false, reason: 'AMBIGUOUS_AMOUNT' });
  });
});

describe('M6 review-fix regressions', () => {
  const amb = { ok: false, reason: 'AMBIGUOUS_AMOUNT' } as const;
  const cases: ReadonlyArray<readonly [SupportedLocale, string, 'AMBIGUOUS_AMOUNT' | 'NON_EUR_CURRENCY' | 'MISSING_AMOUNT']> = [
    // leading minus/dash never dropped
    ['es', '-EUR 20', 'AMBIGUOUS_AMOUNT'], ['es', '-euros 20', 'AMBIGUOUS_AMOUNT'],
    ['es', '-  20 euros', 'AMBIGUOUS_AMOUNT'], ['es', '-  €20', 'AMBIGUOUS_AMOUNT'],
    ['es', '−  20 euros', 'AMBIGUOUS_AMOUNT'], ['fr', '-  20 €', 'AMBIGUOUS_AMOUNT'],
    ['zh', '-欧元20', 'AMBIGUOUS_AMOUNT'], ['ar', '- يورو 20', 'AMBIGUOUS_AMOUNT'],
    // Arabic proclitics
    ['ar', '٢٠ يورو ونصف', 'AMBIGUOUS_AMOUNT'], ['ar', '١٨ يورو ونصف', 'AMBIGUOUS_AMOUNT'],
    ['ar', '٢٠ يورو وخصم', 'AMBIGUOUS_AMOUNT'], ['ar', '٢٠ يورو وبقشيش', 'AMBIGUOUS_AMOUNT'],
    ['ar', '٢٠ يورو وضريبة', 'AMBIGUOUS_AMOUNT'], ['ar', '٢٠ يورو مع الضريبة', 'AMBIGUOUS_AMOUNT'],
    ['ar', '٢٠ يورو بدون الخصم', 'AMBIGUOUS_AMOUNT'], ['ar', '٢٠ يورو وربع', 'AMBIGUOUS_AMOUNT'],
    ['ar', '٢٠ يورو ودولار', 'NON_EUR_CURRENCY'],
    // Chinese boundaries / bare 分 / bare 欧
    ['zh', '50 europe', 'MISSING_AMOUNT'], ['zh', '50 center', 'MISSING_AMOUNT'],
    ['zh', '50分', 'AMBIGUOUS_AMOUNT'], ['zh', '考试得了95分', 'AMBIGUOUS_AMOUNT'],
    ['zh', '20欧式面包', 'MISSING_AMOUNT'], ['zh', '北欧20', 'MISSING_AMOUNT'],
    // Hindi / Bengali fractional prefixes
    ['hi', 'साढ़े 20 यूरो', 'AMBIGUOUS_AMOUNT'], ['hi', 'सवा 20 यूरो', 'AMBIGUOUS_AMOUNT'],
    ['hi', 'पौने 20 यूरो', 'AMBIGUOUS_AMOUNT'],
    ['bn', 'সাড়ে ২০ ইউরো', 'AMBIGUOUS_AMOUNT'], ['bn', 'সোয়া ২০ ইউরো', 'AMBIGUOUS_AMOUNT'],
    ['bn', 'পৌনে ২০ ইউরো', 'AMBIGUOUS_AMOUNT'],
    // private-use delimiter injection
    ['es', '18\uE00050 euros', 'AMBIGUOUS_AMOUNT'],
  ];
  it.each(cases)('%s %j clarifies (%s)', (loc, text, reason) => {
    expect(parseLocaleAmountEur(text, loc)).toEqual({ ok: false, reason });
  });

  it('still accepts legitimate neighbours', () => {
    expect(parseLocaleAmountEur('Starbucks 5欧元', 'zh')).toMatchObject({ ok: true, amountCents: 500 });
    expect(parseLocaleAmountEur('Nike 50欧元', 'zh')).toMatchObject({ ok: true, amountCents: 5000 });
    expect(parseLocaleAmountEur('18欧元50分', 'zh')).toMatchObject({ ok: true, amountCents: 1850 });
    expect(parseLocaleAmountEur('50欧分', 'zh')).toMatchObject({ ok: true, amountCents: 50 });
    expect(parseLocaleAmountEur('20欧', 'zh')).toMatchObject({ ok: true, amountCents: 2000 });
    expect(parseLocaleAmountEur('٢٠ يورو', 'ar')).toMatchObject({ ok: true, amountCents: 2000 });
    expect(parseLocaleAmountEur('١٨ يورو و٥٠ سنت', 'ar')).toMatchObject({ ok: true, amountCents: 1850 });
    expect(parseLocaleAmountEur('18,50 €', 'fr')).toMatchObject({ ok: true, amountCents: 1850 });
    expect(parseLocaleAmountEur('-', 'es')).toMatchObject(amb.ok === false ? { ok: false } : {});
  });
});

describe('Stage 1 hardening: derived-total cues and zh colloquial units', () => {
  const clarifies: ReadonlyArray<readonly [SupportedLocale, string, ClarifyReason]> = [
    ['bn', 'দুটো কফি প্রতিটা ৩ ইউরো', 'AMBIGUOUS_AMOUNT'],
    ['bn', 'প্রতিটি ৩ ইউরো', 'AMBIGUOUS_AMOUNT'],
    ['bn', 'প্রত্যেকটা ৩ ইউরো', 'AMBIGUOUS_AMOUNT'],
    ['hi', 'दो कॉफी प्रति 3 यूरो', 'AMBIGUOUS_AMOUNT'],
    ['ar', 'قهوتين للواحد 3 يورو', 'AMBIGUOUS_AMOUNT'],
    ['zh', '两杯咖啡每个3欧元', 'AMBIGUOUS_AMOUNT'],
    ['es', 'dos cafés cada uno 3 euros', 'AMBIGUOUS_AMOUNT'],
    ['fr', 'deux cafés chacun 3 euros', 'AMBIGUOUS_AMOUNT'],
    ['zh', '晚饭6块5', 'NON_EUR_CURRENCY'],
    ['zh', '晚饭6塊', 'NON_EUR_CURRENCY'],
    ['zh', '晚饭六毛', 'NON_EUR_CURRENCY'],
    ['zh', '晚饭5角', 'NON_EUR_CURRENCY'],
    ['zh', '外套一百块', 'NON_EUR_CURRENCY'],
    ['zh', '电脑两千塊', 'NON_EUR_CURRENCY'],
    ['zh', '二十多块', 'NON_EUR_CURRENCY'],
  ];
  it.each(clarifies)('%s "%s" clarifies', (loc, text, reason) => {
    expect(parseLocaleAmountEur(text, loc)).toEqual({ ok: false, reason });
  });

  it('does not clarify non-money 毛/角 compounds when an explicit EUR amount is stated', () => {
    expect(parseLocaleAmountEur('毛衣50欧元', 'zh')).toMatchObject({ ok: true, amountCents: 5000 });
    expect(parseLocaleAmountEur('三角形的贴纸2欧元', 'zh')).toMatchObject({ ok: true, amountCents: 200 });
  });
});

describe('Traditional Chinese non-EUR currency names', () => {
  it.each(['外套100人民幣', '外套100港幣', '外套100台幣', '外套100新台幣', '外套100日圓'])('%s -> NON_EUR_CURRENCY', (t) => {
    expect(parseLocaleAmountEur(t, 'zh')).toEqual({ ok: false, reason: 'NON_EUR_CURRENCY' });
  });
});

// ---------------------------------------------------------------------------- spelled-out amounts (digitless)
type Spoken = readonly [locale: SupportedLocale, text: string, expected: number | ClarifyReason];
const SPOKEN: readonly Spoken[] = [
  // en
  ['en', 'coffee six fifty', 'AMBIGUOUS_AMOUNT'],
  ['en', 'six euros fifty', 650],
  ['en', 'a euro fifty', 150],
  ['en', 'nine ninety nine', 'AMBIGUOUS_AMOUNT'],
  ['en', 'eighteen fifty euros', 'AMBIGUOUS_AMOUNT'],
  ['en', 'laptop for eighteen fifty', 'AMBIGUOUS_AMOUNT'],
  ['en', 'twelve euros and thirty cents', 1230],
  ['en', 'one fifty', 'AMBIGUOUS_AMOUNT'],
  ['en', 'five fifty euros', 'AMBIGUOUS_AMOUNT'],
  ['en', 'ten euros twenty coffees', 'AMBIGUOUS_AMOUNT'],
  ['en', 'fifty euros no wait seventy euros', 'AMBIGUOUS_AMOUNT'],
  ['en', 'fifty euros actually seventy', 'AMBIGUOUS_AMOUNT'],
  ['en', 'fifty euros then seventy euros', 'AMBIGUOUS_AMOUNT'],
  ['en', 'fifty euros no seventy euros', 'AMBIGUOUS_AMOUNT'],
  // fr
  ['fr', 'six euros cinquante', 650],
  ['fr', 'dix-huit euros cinquante', 1850],
  ['fr', 'vingt-cinq euros', 2500],
  ['fr', 'vingt et un euros', 2100],
  ['fr', 'soixante-dix euros', 7000],
  ['fr', 'quatre-vingt-quinze euros', 9500],
  ['fr', 'euh un déjeuner à dix-huit euros cinquante', 1850],
  ['fr', 'un euro cinquante', 150],
  ['fr', 'six euros cinquante centimes', 650],
  ['fr', 'cinquante euros non pardon soixante-dix', 'AMBIGUOUS_AMOUNT'],
  ['fr', 'cinquante euros non pardon soixante-dix euros', 'AMBIGUOUS_AMOUNT'],
  ['fr', 'cinquante euros euh non soixante-dix euros', 'AMBIGUOUS_AMOUNT'], // no cue -> no commit
  ['fr', 'dix euros vingt cafés', 'AMBIGUOUS_AMOUNT'],
  ['fr', 'dix-huit cinquante', 'AMBIGUOUS_AMOUNT'],
  ['fr', 'quarante - cinquante euros', 'AMBIGUOUS_AMOUNT'],
  ['fr', 'cent euros', 'AMBIGUOUS_AMOUNT'],
  ['fr', 'mille euros', 'AMBIGUOUS_AMOUNT'],
  ['fr', 'vingt dollars', 'NON_EUR_CURRENCY'],
  // es
  ['es', 'seis euros con cincuenta', 650],
  ['es', 'veinte euros', 2000],
  ['es', 'treinta y cinco euros', 3500],
  ['es', 'veintiún euros', 2100],
  ['es', 'un euro con cincuenta', 150],
  ['es', 'eh pues unas zapatillas de dieciocho euros con cincuenta', 1850],
  ['es', 'seis euros con cincuenta céntimos', 650],
  ['es', 'farmacia cincuenta no perdón setenta euros', 'AMBIGUOUS_AMOUNT'],
  ['es', 'cincuenta euros setenta euros', 'AMBIGUOUS_AMOUNT'],
  ['es', 'unos veinte euros', 'AMBIGUOUS_AMOUNT'],
  ['es', 'veinte euros con descuento', 'AMBIGUOUS_AMOUNT'],
  ['es', 'seis euros y cincuenta', 'AMBIGUOUS_AMOUNT'],
  ['es', 'dos cafés seis euros', 'AMBIGUOUS_AMOUNT'],
  ['es', 'cien euros', 'AMBIGUOUS_AMOUNT'],
  ['es', 'veinte dólares', 'NON_EUR_CURRENCY'],
  // hi
  ['hi', 'साढ़े छह यूरो', 650],
  ['hi', 'सवा दो यूरो', 225],
  ['hi', 'पौने तीन यूरो', 275],
  ['hi', 'डेढ़ यूरो', 150],
  ['hi', 'ढाई यूरो', 250],
  ['hi', 'बारह यूरो', 1200],
  ['hi', 'पच्चीस यूरो', 2500],
  ['hi', 'अं वो पिज़्ज़ा बारह यूरो का', 1200],
  ['hi', 'छह यूरो पचास सेंट', 650],
  ['hi', 'पचास यूरो मतलब सत्तर यूरो', 'AMBIGUOUS_AMOUNT'],
  ['hi', 'पचास यूरो नहीं सत्तर यूरो', 'AMBIGUOUS_AMOUNT'], // bare नहीं is not a cue
  ['hi', 'साढ़े छह', 'AMBIGUOUS_AMOUNT'],
  ['hi', 'साढ़े तीन सौ यूरो', 'AMBIGUOUS_AMOUNT'],
  ['hi', 'बीस हजार यूरो', 'AMBIGUOUS_AMOUNT'],
  ['hi', 'बीस डॉलर', 'NON_EUR_CURRENCY'],
  // bn
  ['bn', 'সাড়ে ছয় ইউরো', 650],
  ['bn', 'সোয়া দুই ইউরো', 225],
  ['bn', 'পৌনে তিন ইউরো', 275],
  ['bn', 'দেড় ইউরো', 150],
  ['bn', 'আড়াই ইউরো', 250],
  ['bn', 'বারো ইউরো', 1200],
  ['bn', 'পঁচিশ ইউরো', 2500],
  ['bn', 'পঞ্চাশ ইউরো মানে সত্তর ইউরো', 'AMBIGUOUS_AMOUNT'],
  ['bn', 'পঞ্চাশ ইউরো না সত্তর ইউরো', 'AMBIGUOUS_AMOUNT'],
  ['bn', 'সাড়ে ছয়', 'AMBIGUOUS_AMOUNT'],
  ['bn', 'বিশ টাকা', 'NON_EUR_CURRENCY'],
  // ar
  ['ar', 'ستة يورو ونصف', 650],
  ['ar', 'ستة ونصف يورو', 650],
  ['ar', 'ستة يورو وربع', 625],
  ['ar', 'خمسة وعشرون يورو', 2500],
  ['ar', 'ثمانية عشر يورو', 1800],
  ['ar', 'اه بيتزا باثني عشر يورو', 1200],
  ['ar', 'ستة يورو وخمسين سنت', 650],
  ['ar', 'ستة يورو وخمسين', 'AMBIGUOUS_AMOUNT'],
  ['ar', 'نصف يورو', 'AMBIGUOUS_AMOUNT'],
  ['ar', 'خمسين يورو لا سبعين يورو', 'AMBIGUOUS_AMOUNT'],
  ['ar', 'خمسين يورو اقصد سبعين يورو', 'AMBIGUOUS_AMOUNT'],
  ['ar', 'عشرين دولار', 'NON_EUR_CURRENCY'],
  // zh
  ['zh', '六欧元五十', 650],
  ['zh', '十八欧元五十分', 1850],
  ['zh', '二十五欧元', 2500],
  ['zh', '嗯那个午餐十八欧元五十分', 1850],
  ['zh', '三明治十八欧元', 1800],
  ['zh', '药店五十欧元不对七十欧元', 'AMBIGUOUS_AMOUNT'],
  ['zh', '晚饭六块五', 'NON_EUR_CURRENCY'], // 块 is RMB: must stay a currency clarification
  ['zh', '六欧元五', 'AMBIGUOUS_AMOUNT'],
  ['zh', '两杯咖啡六欧元', 'AMBIGUOUS_AMOUNT'],
  ['zh', '一百欧元', 'AMBIGUOUS_AMOUNT'],
  ['zh', '五十欧元七十欧元', 'AMBIGUOUS_AMOUNT'],
];

describe('M6 spelled-out amounts (digitless, exact cents)', () => {
  it.each(SPOKEN)('%s: "%s" -> %s', (locale, text, expected) => {
    const r = parseLocaleAmountEur(text, locale);
    if (typeof expected === 'number') expect(r).toMatchObject({ ok: true, amountCents: expected });
    else expect(r).toEqual({ ok: false, reason: expected });
  });
  it('never rewrites spelled words when digits are present', () => {
    expect(parseLocaleAmountEur('साढ़े 6 यूरो', 'hi')).toEqual({ ok: false, reason: 'AMBIGUOUS_AMOUNT' });
  });
});

// ---------------------------------------------------------------------------- closed-world spelled rewriting (round 3)
describe('closed-world spelled-out rewriting: unmodelled number-like tokens clarify, never truncate', () => {
  const ambiguous: ReadonlyArray<readonly [SupportedLocale, string]> = [
    ['es', 'portátil ciento cincuenta euros'], ['es', 'portátil novecientos veinte euros'], ['es', 'portátil doscientas cincuenta euros'],
    ['es', 'yate un billón cincuenta euros'], ['es', 'portátil cien euros'],
    ['fr', 'veste trois cents'], ['fr', 'ordinateur dix-huit cents'], ['fr', 'veste trois cents euros'],
    ['fr', 'yacht un milliard cinquante euros'],
    ['hi', 'लैपटॉप एक सौ पचास यूरो'], ['hi', 'लैपटॉप दो सौ पचास यूरो'],
    ['bn', 'ল্যাপটপ একশো পঞ্চাশ ইউরো'], ['bn', 'ল্যাপটপ পাঁচশো বিশ ইউরো'], ['bn', 'ল্যাপটপ দুশো পঞ্চাশ ইউরো'],
    ['ar', 'لابتوب مئة وخمسين يورو'], ['ar', 'لابتوب مائة وخمسين يورو'], ['ar', 'لابتوب ألفين وخمسين يورو'],
    ['ar', 'لابتوب ثلاثمئة وخمسين يورو'],
    ['zh', '电脑一零五欧元'], ['zh', '电脑二零五欧元'], ['zh', '游艇一亿五十欧元'], ['zh', '游艇一億五十歐元'],
    ['zh', '外套80歐元小費'], ['zh', '外套80欧元各'], ['zh', '外套80歐元每個'], ['zh', '外套優惠80歐元'], ['zh', '外套80歐元稅'],
  ];
  it.each(ambiguous)('%s "%s" -> AMBIGUOUS_AMOUNT (never a smaller amount)', (loc, t) => {
    expect(parseLocaleAmountEur(t, loc)).toEqual({ ok: false, reason: 'AMBIGUOUS_AMOUNT' });
  });
  it('digit "5 cents" in French stays exact; centime words still work digitless', () => {
    expect(parseLocaleAmountEur('5 cents', 'fr')).toMatchObject({ ok: true, amountCents: 5 });
    expect(parseLocaleAmountEur('six euros cinquante centimes', 'fr')).toMatchObject({ ok: true, amountCents: 650 });
  });
  it('legit modelled forms and ordinary neighbours still resolve exactly', () => {
    expect(parseLocaleAmountEur('portátil cincuenta euros', 'es')).toMatchObject({ ok: true, amountCents: 5000 });
    expect(parseLocaleAmountEur('غداء خمس وعشرين يورو', 'ar')).toMatchObject({ ok: true, amountCents: 2500 });
    expect(parseLocaleAmountEur('غداء خمس عشرة يورو', 'ar')).toMatchObject({ ok: true, amountCents: 1500 });
    expect(parseLocaleAmountEur('买一欧式沙发五十欧元', 'zh')).toEqual({ ok: false, reason: 'AMBIGUOUS_AMOUNT' }); // round 6: lone 一 counts
    expect(parseLocaleAmountEur('零食五欧元', 'zh')).toMatchObject({ ok: true, amountCents: 500 });
    expect(parseLocaleAmountEur('零食5欧元', 'zh')).toMatchObject({ ok: true, amountCents: 500 });
  });
  it('a single unknown token between a number run and its marker is inside the span', () => {
    expect(parseLocaleAmountEur('cincuenta xyzzy euros', 'es')).toEqual({ ok: false, reason: 'AMBIGUOUS_AMOUNT' });
  });
  it('spelled correction needs a boundary-aware EUR marker (no "eur" inside coiffeur/ordinateur, no 欧 inside 北欧)', () => {
    for (const t of ['coiffeur cinquante pardon soixante-dix', 'ordinateur cinquante pardon soixante-dix', 'chargeur cinquante pardon soixante-dix']) {
      expect(parseLocaleAmountEur(t, 'fr'), t).not.toMatchObject({ ok: true });
    }
    expect(parseLocaleAmountEur('北欧五十不对七十', 'zh')).not.toMatchObject({ ok: true });
    expect(parseLocaleAmountEur('cinquante euros pardon soixante-dix', 'fr')).toEqual({ ok: false, reason: 'AMBIGUOUS_AMOUNT' }); // round 6: any cue clarifies
  });
});
