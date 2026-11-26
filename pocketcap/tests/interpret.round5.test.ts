/**
 * Stage 1 interpreter ROUND 5: the GENERAL closed-world gate (`closedWorldAmountGate`, shared by both arms) plus every
 * vector of Neon's round-4 review (Critical #1-#5) and a property-style sweep.
 * Locked policy: a wrong YES is never acceptable; when the amount is not certain the answer is AMBIGUOUS_AMOUNT/CLARIFY.
 *   A = the deterministic local arm (`parseAmountEur` / `parseLocaleAmountEur` / `interpretLocally`)
 *   B = the model-output validator path (`validateModelOutput`) fed the WRONG amount the unfixed code committed
 *       (plus every digit in the utterance), with the FULL transcript AND NARROW amountSpans (every 1..3 token window)
 */
import { describe, expect, it } from 'vitest';
import type { SupportedLocale } from '../src/contracts/index.ts';
import { parseAmountEur } from '../src/checkout/parse.ts';
import { KNOWN_CATEGORY_IDS } from '../src/checkout/categories.ts';
import { parseLocaleAmountEur } from '../src/i18n/checkout/amount.ts';
import { closedWorldAmountGate, countNumericExpressions } from '../src/i18n/checkout/closedWorld.ts';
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

const BASE_CENTS = [100, 200, 500, 520, 1000, 2000, 5000];
const digitAmounts = (t: string): number[] =>
  Array.from(t.normalize('NFKC').matchAll(/\d+/g)).flatMap((m) => [Number(m[0]) * 100, Number(m[0])]).filter((c) => c > 0);

/** Realistic narrow spans: the full transcript plus every 1..3 whitespace-token window and every digit run with its marker. */
function spansOf(t: string): string[] {
  const out = new Set<string>([t]);
  const toks = t.split(/\s+/).filter(Boolean);
  for (let i = 0; i < toks.length; i += 1) {
    for (let n = 1; n <= 3 && i + n <= toks.length; n += 1) out.add(toks.slice(i, i + n).join(' '));
  }
  for (const m of t.matchAll(/\p{Nd}+(?:[.,]\p{Nd}+)?(?:\s*(?:欧元|歐元|欧|歐|€))?/gu)) out.add(m[0]);
  return Array.from(out);
}

/** Never a YES, in either arm, for the full transcript and every narrow span. */
function expectClarifyEverywhere(l: SupportedLocale, t: string, wrong: readonly number[] = []): void {
  expect(armA(t, l).ok, `A parse ${l}: ${t}`).toBe(false);
  expect(local(t, l).kind, `A interpretLocally ${l}: ${t}`).toBe('CLARIFY');
  const cents = new Set([...BASE_CENTS, ...wrong, ...digitAmounts(t)]);
  const spans = spansOf(t);
  for (const c of cents) {
    for (const span of spans) {
      expect(armB(t, l, c, span).kind, `B validator ${l}: ${t} @ ${c} span "${span}"`).toBe('CLARIFY');
    }
  }
}

type V = readonly [SupportedLocale, string];

// ---------------------------------------------------------------------------- Critical #1
const CRIT1: readonly V[] = [
  ['hi', 'जैकेट नवासी यूरो 2 बैग'],
  ['bn', 'জ্যাকেট পঁচাত্তর ইউরো 2 ব্যাগ'],
  ['ar', 'قهوة عشر يورو 2'],
  ['en', 'shirt euros 2 bags'],
  ['en', 'shirt few euros 2 bags'],
  ['es', 'camisa euros 2 bolsas'],
  ['fr', 'veste euros 2 sacs'],
];
// ---------------------------------------------------------------------------- Critical #2
const CRIT2: readonly V[] = [
  ['fr', 'veste vingt-cinq et café 5 euros'],
  ['fr', 'veste vingt-cinq pour un café 5 euros'],
  ['fr', 'veste quatre-vingt-dix et café 5 euros'],
  ['fr', 'veste quatre-vingt-cinq pour un café 5 euros'],
  ['en', 'jacket twenty five and coffee 5 euros'],
  ['en', 'jacket twenty-five and coffee 5 euros'],
  ['en', 'jacket twenty five, coffee 5 euros'],
  ['en', 'shirt fifteen or 5 euros'],
  ['en', 'shirt ten to 20 euros'],
  ['en', 'shirt five or 10 euros'],
  ['en', 'shirt between ten and 20 euros'],
  ['en', 'shirt €5 or ten'],
  ['en', 'shirt €5 to twenty'],
  ['en', 'shirt €5 and fifteen'],
  ['es', 'camisa diez o 20 euros'],
  ['es', 'camisa €5 o diez'],
  ['fr', 'chemise dix ou 20 euros'],
  ['fr', 'chemise €5 ou dix'],
  ['hi', 'शर्ट दस या 20 यूरो'],
  ['bn', 'শার্ট দশ বা 20 ইউরো'],
  ['ar', 'قميص عشرة او 20 يورو'],
  ['zh', '外套五十和咖啡5欧元'],
  ['zh', '外套五十或5欧元'],
  ['zh', '外套10欧元或五'],
  ['zh', '外套五到10欧元'],
  ['zh', '外套十或20欧元'],
  ['zh', '外套€10或五'],
  ['es', 'camisa 5 euros. veinte'],
  ['fr', 'veste 5 euros. vingt'],
  ['es', 'camisa 5 euros? veinte'],
  ['fr', 'veste 5 euros? vingt'],
];
// ---------------------------------------------------------------------------- Critical #3
const CRIT3: readonly V[] = [
  ['zh', '外套五十，咖啡五欧元'],
  ['zh', '衬衫五十和咖啡五欧元'],
  ['zh', '外套五十到六十欧元'],
  ['zh', '外套五十或六十欧元'],
  ['zh', '外套五到十欧元'],
  ['zh', '衣服二十还是三十欧元'],
  ['zh', '咖啡零点50欧元'],
  ['zh', '咖啡零点5欧元'],
  ['zh', '咖啡三点5欧元'],
  ['zh', '外套八点5欧元'],
  ['zh', '咖啡壹点五欧元'],
  ['zh', '咖啡贰十五欧元'],
  ['zh', '咖啡3和茶5欧元'],
  ['zh', '衣服3或裤子5欧元'],
];
// ---------------------------------------------------------------------------- Critical #4
const CRIT4: readonly V[] = [
  ['en', 'shirt 5 euros, twenty'],
  ['en', 'shirt 5 euros. twenty'],
  ['en', 'shirt 5 euros! fifteen'],
  ['en', 'shirt five euros, twenty'],
  ['en', 'shirt five euros. twenty'],
  ['en', 'shirt five euros; twenty'],
];
// ---------------------------------------------------------------------------- Critical #5
const CRIT5: readonly V[] = [
  ['hi', 'जैकेट नवासी पचास यूरो'],
  ['hi', 'जैकेट नवासी और पचास यूरो'],
  ['hi', 'जैकेट नवासी और 50 यूरो'],
  ['bn', 'জ্যাকেট পঁচাত্তর পঞ্চাশ ইউরো'],
  ['bn', 'জ্যাকেট পঁচাত্তর এবং পঞ্চাশ ইউরো'],
  ['bn', 'জ্যাকেট পঁচাত্তর এবং 50 ইউরো'],
  ['hi', 'लैपटॉप हज़ारों 50 यूरो'],
  ['hi', 'लैपटॉप लाखों 50 यूरो'],
  ['hi', 'लैपटॉप सैकड़ों पचास यूरो'],
  ['ar', 'قهوة 5 يورو ونص'],
  ['en', 'yacht 1 trillion euros'],
  ['es', 'yate 1 trillón euros'],
  ['fr', 'yacht 1 trillion euros'],
  ['en', 'shirt 5 euros 20 a cup'],
  ['en', 'shirt 5 euros 20 de coffee'],
  ['en', 'each coffee is 3 euros total'],
  ['en', 'jacket 15 for shirt and 50 euros'],
  ['en', 'shirt 15 for pants, coffee 5 euros'],
  ['en', 'jacket 15 then coffee 5 euros'],
  ['es', 'chaqueta 15 luego café 5 euros'],
  ['fr', 'veste 15 puis café 5 euros'],
];

describe('round 5 / critical 1: postfix EUR word followed by a number', () => {
  it.each(CRIT1)('%s %s clarifies in both arms (full + narrow spans)', (l, t) => expectClarifyEverywhere(l, t, [200]));
  it('keeps prefix markers (€, EUR) and a zh marker that opens the utterance', () => {
    expect(parseLocaleAmountEur('café €18,50', 'es')).toMatchObject({ ok: true, amountCents: 1850 });
    expect(parseLocaleAmountEur('café EUR 18.50', 'fr')).toMatchObject({ ok: true, amountCents: 1850 });
    expect(parseLocaleAmountEur('欧元20', 'zh')).toMatchObject({ ok: true, amountCents: 2000 });
    expect(parseAmountEur('shirt €18.50')).toMatchObject({ ok: true, amountCents: 1850 });
    expect(armB('shirt EUR 18.50', 'en', 1850, 'EUR 18.50').kind).toBe('INTENT');
  });
});
describe('round 5 / critical 2: mixed digits and spelled numbers, ranges, alternatives, punctuation', () => {
  it.each(CRIT2)('%s %s clarifies in both arms (full + narrow spans)', (l, t) => expectClarifyEverywhere(l, t));
});
describe('round 5 / critical 3: zh digitless unconsumed numerals, 点, financial digits, greedy Han', () => {
  it.each(CRIT3)('%s %s clarifies in both arms (full + narrow spans)', (l, t) => expectClarifyEverywhere(l, t));
  it('round 6: Han words containing a numeral character now clarify (over-clarify is acceptable)', () => {
    expect(parseLocaleAmountEur('买一点东西五欧元', 'zh')).toMatchObject({ ok: false, reason: 'AMBIGUOUS_AMOUNT' }); // round 6: lone 一 counts
    expect(parseLocaleAmountEur('零食五欧元', 'zh')).toMatchObject({ ok: true, amountCents: 500 });
    expect(parseLocaleAmountEur('一共五十欧元', 'zh')).toMatchObject({ ok: true, amountCents: 5000 });
  });
});
describe('round 5 / critical 4: clause punctuation before a spelled number', () => {
  it.each(CRIT4)('%s %s clarifies in both arms (full + narrow spans)', (l, t) => expectClarifyEverywhere(l, t));
  it('explicit cents after a comma and plain pairs still work', () => {
    expect(parseAmountEur('coffee 5 euros, 20 cents')).toMatchObject({ ok: true, amountCents: 520 });
    expect(parseAmountEur('coffee 18 euros 50')).toMatchObject({ ok: true, amountCents: 1850 });
  });
});
describe('round 5 / critical 5: hi/bn 1-99, magnitudes, nass, cross-locale tails, per-unit total, count/price clauses', () => {
  it.each(CRIT5)('%s %s clarifies in both arms (full + narrow spans)', (l, t) => expectClarifyEverywhere(l, t));
  it('hi/bn modelled 10..99 pair is the same exact "<n> euro <m>" shape as es/fr', () => {
    expect(parseLocaleAmountEur('जैकेट नवासी यूरो पचास', 'hi')).toMatchObject({ ok: true, amountCents: 8950 });
    expect(parseLocaleAmountEur('জ্যাকেট নিরানব্বই ইউরো দশ', 'bn')).toMatchObject({ ok: true, amountCents: 9910 });
    expect(parseLocaleAmountEur('जैकेट नवासी यूरो', 'hi')).toMatchObject({ ok: true, amountCents: 8900 });
    expect(parseLocaleAmountEur('জ্যাকেট পঁচাত্তর ইউরো', 'bn')).toMatchObject({ ok: true, amountCents: 7500 });
  });
  it('hi/bn 31..99 are modelled words (never silently invisible)', () => {
    for (const [t, l, c] of [['चालीस यूरो', 'hi', 4000], ['निन्यानवे यूरो', 'hi', 9900], ['নব্বই ইউরো', 'bn', 9000], ['পঞ্চাশ ইউরো', 'bn', 5000]] as const) {
      expect(parseLocaleAmountEur(t, l)).toMatchObject({ ok: true, amountCents: c });
    }
  });
  it('"each coffee is 3 euros total" keeps the per-unit flag; a stated total after a comma lifts it', () => {
    expect(hasDerivedTotalCue('each coffee is 3 euros total', 'en')).toBe(true);
    expect(hasDerivedTotalCue('coffees each, total 6 euros', 'en')).toBe(false);
  });
  it('PAIR_TAIL is per locale: es "a" never merges English bare numbers, es still merges its own', () => {
    expect(extractMoney('shirt 5 euros 20 a cup', 'en').units.length).toBe(2);
    expect(extractMoney('camisa 5 euros 20 de café', 'es').units.length).toBe(1);
  });
});

describe('closed-world gate (unit)', () => {
  it('counts numeric expressions across locales and spellings', () => {
    expect(countNumericExpressions('shirt twenty five and coffee 5 euros', 'en')).toBe(2);
    expect(countNumericExpressions('5 euros 20 cents', 'en')).toBe(2); // one modelled pair
    expect(closedWorldAmountGate('5 euros 20 cents', 'en').ok).toBe(true);
    expect(closedWorldAmountGate('coffee 5 euros', 'en').ok).toBe(true);
    expect(closedWorldAmountGate('hello there', 'en').ok).toBe(true); // nothing numeric: MISSING_AMOUNT elsewhere
    expect(closedWorldAmountGate('2 bags 50 euros', 'en').ok).toBe(false);
    expect(closedWorldAmountGate('5-10 euros', 'en').ok).toBe(false);
    expect(closedWorldAmountGate('5k euros', 'en').ok).toBe(false);
  });
  it('accepts exactly the modelled marker shapes', () => {
    for (const [t, l] of [
      ['€18,50', 'es'], ['EUR 18.50', 'fr'], ['18,50 €', 'fr'], ['18€50', 'fr'], ['欧元20', 'zh'], ['20欧元', 'zh'],
      ['cinq euros cinquante', 'fr'], ['vingt et un euros', 'fr'], ['خمسة وعشرين يورو', 'ar'], ['ستة يورو ونصف', 'ar'],
      ['one hundred and fifty euros', 'en'], ['a euro fifty', 'en'], ['un euro cincuenta', 'es'], ['साढ़े छह यूरो', 'hi'],
    ] as const) {
      expect(closedWorldAmountGate(t, l).ok, `${l}: ${t}`).toBe(true);
    }
  });
  it('round 6: any self-correction cue fails the gate (no clause splitting)', () => {
    expect(closedWorldAmountGate('shirt 50 euros sorry 60 euros', 'en').ok).toBe(false);
    expect(closedWorldAmountGate('shirt 50 euros and pants 60 euros sorry 70 euros', 'en').ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------- property-style sweep
interface Lang {
  readonly l: SupportedLocale;
  readonly euro: string;
  readonly a: string; // spelled 5
  readonly b: string; // spelled 20
}
const LANGS: readonly Lang[] = [
  { l: 'en', euro: 'euros', a: 'five', b: 'twenty' },
  { l: 'es', euro: 'euros', a: 'cinco', b: 'veinte' },
  { l: 'fr', euro: 'euros', a: 'cinq', b: 'vingt' },
  { l: 'zh', euro: '欧元', a: '五', b: '二十' },
  { l: 'hi', euro: 'यूरो', a: 'पांच', b: 'बीस' },
  { l: 'bn', euro: 'ইউরো', a: 'পাঁচ', b: 'বিশ' },
  { l: 'ar', euro: 'يورو', a: 'خمسة', b: 'عشرين' },
];
/** Connectors / punctuation between two numbers, every locale (plus pure punctuation and operators). */
const CONNECTORS: readonly string[] = [
  ' and ', ' or ', ' to ', ', ', ' , ', '. ', '? ', '! ', '; ', ': ', ' - ', '-', ' – ', ' / ', '/', ' then ', ' for ', ' with ',
  ' plus ', ' minus ', ' x ', ' + ', ' ~ ', ' vs ', ' y ', ' o ', ' et ', ' ou ', ' con ', ' avec ', ' luego ', ' puis ', ' pero ',
  ' या ', ' और ', ' বা ', ' এবং ', ' او ', ' أو ', ' و', 'و', ' 和 ', '和', '或', '到', '至', '还是', '，', '；', '。', '、', ' ',
  ' a ', ' de ', ' para ', ' pour ', ' sur ', ' del ', ' to the ', ' ou bien ', ' between ',
];
/** Glue the pair grammar models (digits "5 euros 20", "5 euros and 20" ...): with it the pair is a legitimate amount. */
const PAIR_GLUE = new Set([' ', ' and ', ' y ', ' et ', ' con ', ' avec ', ' e ', ' و', ' 和 ', ' और ', ' এবং ', ' o ']);

interface Num {
  readonly text: string;
  readonly cents: number;
  readonly kind: 'dig' | 'sp';
}
function numbers(lang: Lang): { a: Num[]; b: Num[] } {
  return {
    a: [{ text: '5', cents: 500, kind: 'dig' }, { text: lang.a, cents: 500, kind: 'sp' }],
    b: [{ text: '20', cents: 2000, kind: 'dig' }, { text: lang.b, cents: 2000, kind: 'sp' }],
  };
}

describe('property: two numbers + any connector/punctuation in any locale is never a YES (Arm A and Arm B)', () => {
  const cases: Array<{ l: SupportedLocale; t: string; cents: number[] }> = [];
  for (const lang of LANGS) {
    const { a, b } = numbers(lang);
    for (const na of a) {
      for (const nb of b) {
        for (const conn of CONNECTORS) {
          const sameKind = na.kind === nb.kind;
          const cents = [na.cents, nb.cents, na.cents + 20, 520];
          // Arabic "<5> و<20>" is the modelled compound "خمسة وعشرين" (25): a legitimate single number
          if (lang.l === 'ar' && na.kind === 'sp' && nb.kind === 'sp' && conn === ' و') continue;
          // T1: both numbers before the marker ("item A <conn> B euros")
          cases.push({ l: lang.l, t: `item ${na.text}${conn}${nb.text} ${lang.euro}`, cents });
          // T2: marker between them ("item A euros <conn> B"): a same-kind pair with modelled glue is a legit amount
          if (!(sameKind && PAIR_GLUE.has(conn))) cases.push({ l: lang.l, t: `item ${na.text} ${lang.euro}${conn}${nb.text}`, cents });
          // T3: prefix symbol on the first, the second after the connector ("€A <conn> B")
          if (!PAIR_GLUE.has(conn)) cases.push({ l: lang.l, t: `item €${na.kind === 'dig' ? na.text : ' ' + na.text}${conn}${nb.text}`, cents });
          // T4: marker after the second, the first with its own marker ("A euros <conn> B euros")
          cases.push({ l: lang.l, t: `${na.text} ${lang.euro}${conn}${nb.text} ${lang.euro}`, cents });
        }
      }
    }
  }
  it(`generated ${cases.length}+ combinations never produce an amount in Arm A`, () => {
    expect(cases.length).toBeGreaterThan(2000);
    const bad: string[] = [];
    for (const c of cases) {
      if (armA(c.t, c.l).ok) bad.push(`A parse ${c.l}: ${c.t}`);
      if (local(c.t, c.l).kind !== 'CLARIFY') bad.push(`A local ${c.l}: ${c.t}`);
    }
    expect(bad).toEqual([]);
  });
  it('and never an INTENT in Arm B (full transcript and narrow spans)', () => {
    const bad: string[] = [];
    cases.forEach((c, idx) => {
      if (idx % 3 !== 0) return; // sampled: Arm B is the slow path (every case is covered in Arm A above)
      const spans = spansOf(c.t).filter((_, i) => i < 2 || i === 4);
      for (const cents of c.cents.slice(0, 2)) {
        for (const span of spans) {
          if (armB(c.t, c.l, cents, span).kind !== 'CLARIFY') bad.push(`B ${c.l}: ${c.t} @ ${cents} span "${span}"`);
        }
      }
    });
    expect(bad).toEqual([]);
  }, 600_000);
});
