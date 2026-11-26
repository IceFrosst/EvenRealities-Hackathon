/**
 * Stage 1 interpreter ROUND 4 regression vectors (Neon round-3 review, Critical #1-#4 + warnings).
 * Locked policy: a wrong YES is never acceptable; an amount that cannot be determined exactly clarifies.
 * Every vector is checked in BOTH arms:
 *   A = the deterministic local arm (`parseLocaleAmountEur` / English `parseAmountEur` / `interpretLocally`)
 *   B = the model-output validator path (`validateModelOutput`) fed the WRONG amount the unfixed code committed
 *       (plus every digit in the utterance read as whole euros), with the whole transcript as the amount span.
 */
import { describe, expect, it } from 'vitest';
import type { SupportedLocale } from '../src/contracts/index.ts';
import { parseAmountEur } from '../src/checkout/parse.ts';
import { KNOWN_CATEGORY_IDS } from '../src/checkout/categories.ts';
import { parseLocaleAmountEur } from '../src/i18n/checkout/amount.ts';
import { rewriteSpelledAmount } from '../src/i18n/checkout/numerals.ts';
import { interpretLocally, validateModelOutput } from '../src/interpret/index.ts';
import { extractMoney, hasDerivedTotalCue } from '../src/interpret/guards.ts';

const NOW = '2026-11-25T12:00:00Z';
const IDS = [...KNOWN_CATEGORY_IDS];

const armA = (t: string, l: SupportedLocale) => (l === 'en' ? parseAmountEur(t) : parseLocaleAmountEur(t, l));
const local = (t: string, l: SupportedLocale) =>
  interpretLocally({ transcript: t, locale: l, requestId: 'r', nowIso: NOW, userCategoryCorrections: [] });
const armB = (t: string, l: SupportedLocale, cents: number, span: string = t) =>
  validateModelOutput(
    { action: 'RESOLVE', amountCents: cents, categoryId: 'dining', amountSpan: span },
    { transcript: t, locale: l, requestId: 'r', nowIso: NOW, allowedCategoryIds: IDS, userCategoryCorrections: [] },
  );

type V = readonly [SupportedLocale, string, readonly number[]];
const digitAmounts = (t: string): number[] =>
  Array.from(t.normalize('NFKC').matchAll(/\d+/g)).map((m) => Number(m[0]) * 100);

function expectClarifyEverywhere([l, t, wrong]: V): void {
  const a = armA(t, l);
  expect(a.ok, `A parse ${l}: ${t}`).toBe(false);
  expect(local(t, l).kind, `A interpretLocally ${l}: ${t}`).toBe('CLARIFY');
  for (const cents of new Set([...wrong, ...digitAmounts(t)])) {
    expect(armB(t, l, cents).kind, `B validator ${l}: ${t} @ ${cents}`).toBe('CLARIFY');
  }
}

// ---------------------------------------------------------------------------- Critical #1
const POSTFIX_EURO_THEN_NUM: readonly V[] = [
  ['es', 'chaqueta cincuenta euros 2 bolsas', [200]],
  ['fr', 'veste cinquante euros 2 sacs', [200]],
  ['hi', 'जैकेट पचास यूरो 2 बैग', [200]],
  ['bn', 'জ্যাকেট পঞ্চাশ ইউরো 2 ব্যাগ', [200]],
  ['ar', 'جاكيت خمسين يورو 2', [200]],
  ['zh', '外套五十欧元2件', [200]],
  // digitless "<unmodelled number> <euro word> <cents>": the cents were committed as whole euros
  ['es', 'café cero euros cincuenta', [5000]],
  ['fr', 'café zéro euro cinquante', [5000]],
  ['ar', 'قهوة صفر يورو خمسين', [5000]],
  ['hi', 'जैकेट नवासी यूरो पांच', [500]],
  // (hi/bn "<n> euro <m>" with a modelled 10..99 cents word is the same exact pair as es/fr: see round 5 tests)
  // same shape with modelled words (spelled number beside the marker, unmarked digit count)
  ['ar', 'قميص ستون يورو 2', [200]],
  ['ar', 'معطف بخمسين يورو 2', [200]],
  ['es', 'chaqueta dieciocho euros 2 bolsas', [200]],
  ['es', 'chaqueta veintidós euros 2 bolsas', [200]],
  ['hi', 'जैकेट पचहत्तर यूरो 2 बैग', [200]],
  ['bn', 'জ্যাকেট পঁচিশ ইউরো 2 ব্যাগ', [200]],
];
describe('round 4 / critical 1: postfix EUR word followed by a number', () => {
  it.each(POSTFIX_EURO_THEN_NUM)('%s %s clarifies in both arms', (l, t, w) => expectClarifyEverywhere([l, t, w]));
  it('keeps prefix markers and a zh marker that opens the utterance', () => {
    expect(parseLocaleAmountEur('café €18,50', 'es')).toMatchObject({ ok: true, amountCents: 1850 });
    expect(parseLocaleAmountEur('café EUR 18.50', 'fr')).toMatchObject({ ok: true, amountCents: 1850 });
    expect(parseLocaleAmountEur('欧元20', 'zh')).toMatchObject({ ok: true, amountCents: 2000 });
    expect(parseLocaleAmountEur('un café 5 euros', 'es')).toMatchObject({ ok: true, amountCents: 500 }); // round 7: article 'un' before a noun is dropped
    // round 5: a count beside the price ("dos cafés 10 euros") is a closed-world violation: AMBIGUOUS_AMOUNT
    expect(parseLocaleAmountEur('dos cafés 10 euros', 'es')).toMatchObject({ ok: false, reason: 'AMBIGUOUS_AMOUNT' });
    expect(parseLocaleAmountEur('veste cinquante euros', 'fr')).toMatchObject({ ok: true, amountCents: 5000 });
  });
  it('digits + any unmodelled/large spelled number is a closed-world clarification (rewriter returns null)', () => {
    const spec = (locale: 'es' | 'ar'): Parameters<typeof rewriteSpelledAmount>[1] => ({
      locale, euro: ['euros'], cent: [], connectors: [],
      lex: { numbers: { cincuenta: 50 }, articles: [], fracPrefix: {}, wholeFrac: {}, fracSuffix: {}, noCentLinkers: [], tailWords: [] },
    });
    expect(rewriteSpelledAmount('cincuenta euros 2', spec('es'))).toBeNull();
    expect(rewriteSpelledAmount('2 cafes', spec('es'))).toBe('2 cafes');
  });
});

// ---------------------------------------------------------------------------- Critical #2
const ZERO_DECIMAL: readonly V[] = [
  ['es', 'café cero con cincuenta euros', [5000]],
  ['es', 'café cero coma cincuenta euros', [5000]],
  ['fr', 'café zéro virgule cinquante euros', [5000]],
  ['hi', 'कॉफी शून्य दशमलव पचास यूरो', [5000]],
  ['bn', 'কফি শূন্য দশমিক পঞ্চাশ ইউরো', [5000]],
  ['ar', 'قهوة صفر فاصلة خمسين يورو', [5000]],
  ['zh', '咖啡三点五欧元', [500]],
  ['zh', '咖啡一点五欧元', [500]],
  ['zh', '手机九十九点五欧元', [500, 9900]],
  ['zh', '外套八十點五歐元', [500, 8000]],
  ['zh', '电脑壹佰五十欧元', [5000]],
  ['ar', 'يخت مليونين وخمسين يورو', [5000]],
  ['ar', 'يخت 2 مليونين يورو', [200]],
  ['ar', 'يخت مليارين وخمسين يورو', [5000]],
  ['ar', 'يخت بليون وخمسين يورو', [5000]],
  ['ar', 'لابتوب ثمانيمئة وخمسين يورو', [5000]],
  // digits next to zero / decimal-point words
  ['en', 'jacket 18 point 5 euros', [500]],
  ['en', 'coffee 1 point 50 euros', [5000]],
  ['fr', 'veste 15 virgule 5 euros', [500]],
  ['es', 'chaqueta 15 coma 5 euros', [500]],
  ['en', 'coffee zero point fifty euros', [5000]],
];
describe('round 4 / critical 2: zero and decimal words, zh 点 and 佰/仟, Arabic duals and 800', () => {
  it.each(ZERO_DECIMAL)('%s %s clarifies in both arms', (l, t, w) => expectClarifyEverywhere([l, t, w]));
  it('zh 点 inside a normal word is not a decimal point', () => {
    expect(parseLocaleAmountEur('点餐五十欧元', 'zh')).toMatchObject({ ok: true, amountCents: 5000 });
    expect(parseLocaleAmountEur('买一点东西五欧元', 'zh')).toMatchObject({ ok: false, reason: 'AMBIGUOUS_AMOUNT' }); // round 6: lone 一 counts
  });
  it('zh 零食 (snack) next to digits is an ordinary word, not a spelled zero', () => {
    expect(extractMoney('小卖部买零食12欧元', 'zh').flags).toEqual([]);
    expect(parseLocaleAmountEur('小卖部买零食12欧元', 'zh')).toMatchObject({ ok: true, amountCents: 1200 });
  });
  it.each([
    ['غداء اثنتين وعشرين يورو', 2200, [2000]],
    ['غداء ثمان وعشرين يورو', 2800, [2000]],
    ['غداء ثمان عشرة يورو', 1800, [1000]],
  ] as const)('Arabic MSA feminine numeral %s resolves exactly (never drops the units digit)', (t, exact, wrong) => {
    expect(parseLocaleAmountEur(t, 'ar')).toMatchObject({ ok: true, amountCents: exact });
    expect(armB(t, 'ar', exact).kind).toBe('INTENT');
    for (const w of wrong) expect(armB(t, 'ar', w).kind).toBe('CLARIFY');
  });
});

// ---------------------------------------------------------------------------- Critical #3
const GUARD_BYPASS: readonly V[] = [
  // 3+ candidates, correction cue only between the last two
  ['en', 'shirt 50 euros and pants 60 euros, sorry 70 euros', [7000]],
  ['en', 'laptop 1500 euros and bag 50 euros, no wait 40 euros', [4000]],
  ['en', 'jacket 500 euros and shoes 60 euros, sorry 70 euros', [7000]],
  ['zh', '电脑1500欧元和包50欧元不对40欧元', [4000]],
  // unmarked 1..20 beside a marked price without a plain-count context
  ['en', 'shirt 5 euros and 20', [500]],
  ['en', 'shirt 5 euros, 20', [500]],
  ['en', 'shirt €5 and 15', [500]],
  ['es', 'camisa 18 euros y 10', [1800]],
  ['ar', 'غداء 10 يورو و5', [1000]],
  // spelled numbers > 20 / in lists or ranges beside a marked price
  ['en', 'jacket ninety and coffee 5 euros', [500]],
  ['en', 'shirt 5 euros or fifty', [500]],
  ['en', 'shirt fifty to 100 euros', [10000]],
  // stated-total window
  ['en', 'total 3 euros for two coffees each', [300]],
  ['en', '3 euros total for two coffees each', [300]],
];
describe('round 4 / critical 3: guards.ts bypasses', () => {
  it.each(GUARD_BYPASS)('%s %s clarifies in both arms', (l, t, w) => expectClarifyEverywhere([l, t, w]));
  it('a correction cue between EVERY adjacent pair still waives (last wins); plain counts still pass', () => {
    expect(extractMoney('shirt 50 euros sorry 60 euros no wait 70 euros', 'en').selfCorrected).toBe(true);
    expect(extractMoney('shirt 50 euros and pants 60 euros, sorry 70 euros', 'en').flags).toContain('MULTIPLE');
    // round 5: count + price combos clarify in both arms (closed-world gate)
    expect(armB('2 coffees for 5 euros', 'en', 500, '5 euros').kind).toBe('CLARIFY');
    expect(armB('coffee 5 euros for 2 people', 'en', 500, '5 euros').kind).toBe('CLARIFY');
    expect(armB('coffee for 5 euros', 'en', 500, '5 euros').kind).toBe('INTENT');
  });
  it('hasDerivedTotalCue reads the request locale (comma decimals)', () => {
    expect(hasDerivedTotalCue('total 3,50 euros pour deux cafés chacun', 'fr')).toBe(true);
    expect(hasDerivedTotalCue('total 3,50 euros', 'fr')).toBe(false);
  });
});

// ---------------------------------------------------------------------------- Critical #4
const SUFFIX_PUNCT: readonly V[] = [
  ['en', 'coffee 2x3 euros', [300]],
  ['en', 'coffee 5x10 euros', [1000]],
  ['en', 'yacht 2bn euros', [200]],
  ['en', 'yacht €2bn', [200]],
  ['en', 'yacht 2mn euros', [200]],
  ['en', 'shirt 5 euros, 20', [520, 500]],
  ['en', 'shirt 5 euros. 20', [520, 500]],
  ['en', 'shirt 5 euros; 20', [520, 500]],
  ['en', 'shirt 5 euros, 20 for pants', [520, 500]],
  ['en', 'lunch 20 less 5 euros', [500]],
];
describe('round 4 / critical 4: 2x3, 2bn/2mn, clause punctuation, "less"', () => {
  it.each(SUFFIX_PUNCT)('%s %s clarifies in both arms', (l, t, w) => expectClarifyEverywhere([l, t, w]));
  it('explicit cents after a comma and plain amounts still work', () => {
    expect(parseAmountEur('coffee 5 euros, 20 cents')).toMatchObject({ ok: true, amountCents: 520 });
    expect(parseAmountEur('coffee 18 euros 50')).toMatchObject({ ok: true, amountCents: 1850 });
    expect(parseAmountEur('2 coffees for 5 euros')).toMatchObject({ ok: false, reason: 'AMBIGUOUS_AMOUNT' });
  });
});
