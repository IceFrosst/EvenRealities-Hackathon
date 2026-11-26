/**
 * Stage 1 interpreter ROUND 8: Neon's round-7 review (Critical #1-#4).
 * Locked policy: a wrong YES is never acceptable; over-clarify is acceptable.
 *   #1 own-locale spelled grammar only (+ Arabic suffix fractions only in ar with spelled numbers);
 *   #2 ONE closed-world CHARACTER WHITELIST on the raw transcript (replaces per-category blacklists) + script purity per token;
 *   #3 article/classifier/fraction/collective hardening;
 *   #4 MULTIPLIER_RE in the shared gate.
 *   A = parse / interpretLocally / runCheckout; B = validateModelOutput with the full transcript and narrow spans.
 */
import { describe, expect, it } from 'vitest';
import type { BudgetSnapshot, SupportedLocale } from '../src/contracts/index.ts';
import { KNOWN_CATEGORY_IDS } from '../src/checkout/categories.ts';
import { parseAmountEur, runCheckout } from '../src/checkout/index.ts';
import { SYNTHETIC_SESSION_SNAPSHOT } from '../src/engine/index.ts';
import { parseLocaleAmountEur } from '../src/i18n/checkout/amount.ts';
import { closedWorldAmountGate, isWhitelistedChar } from '../src/i18n/checkout/closedWorld.ts';
import { interpretLocally, validateModelOutput } from '../src/interpret/index.ts';

const NOW = '2026-11-25T12:00:00Z';
const IDS = [...KNOWN_CATEGORY_IDS];
const SNAP = structuredClone(SYNTHETIC_SESSION_SNAPSHOT) as BudgetSnapshot;

const armA = (t: string, l: SupportedLocale) => (l === 'en' ? parseAmountEur(t) : parseLocaleAmountEur(t, l));
const local = (t: string, l: SupportedLocale) =>
  interpretLocally({ transcript: t, locale: l, requestId: 'r', nowIso: NOW, userCategoryCorrections: [] });
const checkout = (t: string, l: SupportedLocale) => runCheckout(SNAP, { transcript: t, locale: l, requestId: 'r', nowIso: NOW });
const armB = (t: string, l: SupportedLocale, cents: number, span: string = t) =>
  validateModelOutput(
    { action: 'RESOLVE', amountCents: cents, categoryId: 'dining', amountSpan: span },
    { transcript: t, locale: l, requestId: 'r', nowIso: NOW, allowedCategoryIds: IDS, userCategoryCorrections: [] },
  );

const BASE_CENTS = [50, 100, 500, 1500, 2000, 5000, 501, 5001];
const digitAmounts = (t: string): number[] =>
  Array.from(t.normalize('NFKC').matchAll(/\d+/g)).flatMap((m) => [Number(m[0]) * 100, Number(m[0])]).filter((c) => c > 0);

function spansOf(t: string): string[] {
  const out = new Set<string>([t]);
  const toks = t.split(/\s+/).filter(Boolean);
  for (let i = 0; i < toks.length; i += 1) for (let n = 1; n <= 3 && i + n <= toks.length; n += 1) out.add(toks.slice(i, i + n).join(' '));
  for (const m of t.matchAll(/\p{Nd}+(?:[.,]\p{Nd}+)?(?:\s*(?:欧元|歐元|欧|歐|€))?/gu)) out.add(m[0]);
  return Array.from(out);
}

function expectClarifyEverywhere(l: SupportedLocale, t: string): void {
  expect(armA(t, l).ok, `A parse ${l}: ${JSON.stringify(t)}`).toBe(false);
  expect(local(t, l).kind, `A interpretLocally ${l}: ${JSON.stringify(t)}`).toBe('CLARIFY');
  expect(checkout(t, l).decision, `A runCheckout ${l}: ${JSON.stringify(t)}`).toBe('CLARIFY');
  const cents = new Set([...BASE_CENTS, ...digitAmounts(t)]);
  for (const c of cents) {
    for (const span of spansOf(t)) {
      expect(armB(t, l, c, span).kind, `B validator ${l}: ${JSON.stringify(t)} @ ${c} span "${span}"`).toBe('CLARIFY');
    }
  }
}

type V = readonly [SupportedLocale, string];
const all = (vs: readonly V[]): void => {
  for (const [l, t] of vs) it(`${l}: ${JSON.stringify(t)} clarifies in both arms`, () => expectClarifyEverywhere(l, t));
};
const U = (...cps: number[]): string => String.fromCodePoint(...cps);

// ---------------------------------------------------------------------------- Critical #1
const CRIT1: readonly V[] = [
  ['en', 'coffee vingt euros and one'],
  ['en', 'coffee vingt euros fifty'],
  ['en', 'coffee veinte euros fifty'],
  ['en', 'coffee 二十 euros fifty'],
  ['en', 'coffee बीस euros fifty'],
  ['en', 'coffee বিশ euros fifty'],
  ['en', 'coffee عشرين euros fifty'],
  ['en', 'coffee vingt euros fifty cents'],
  ['en', 'coffee twenty euros ونصف'],
  ['fr', 'café vingt euros ونصف'],
  ['en', 'coffee 20 euros ونصف'],
  ['fr', 'café 20 euros ونصف'],
];
// ---------------------------------------------------------------------------- Critical #2 (review examples)
const CRIT2: readonly V[] = [
  ['en', 'coffee 5 do\u0000llars'], ['en', 'coffee 5 euros ea\u0000ch'], ['en', 'coffee 5 euros dis\u0007count'],
  ['en', 'coffee 5 euros ti\u0008p'], ['en', 'coffee mi\u0000nus 5 euros'], ['es', 'café 5 euros ca\u0000da'],
  ['en', 'coffee 5 do\uE002llars'], ['en', 'coffee 5 euros ea\uE002ch'], ['en', 'coffee 5 do\u20DDllars'],
  ['en', 'coffee 5 do\u034Fllars'], ['en', 'coffee 5 do\uFE0Fllars'], ['en', 'coffee 5 euros ea\u034Fch'],
  ['hi', 'कॉफी 5 डॉ\u034Fलर'], ['bn', 'কফি 5 টা\u034Fকা'], ['ar', 'قهوة 5 دو\u034Fلار'],
  ['en', 'coffee ㍨'], ['en', 'coffee ㎡'], ['en', 'coffee ㋄'], ['en', 'coffee ㏤'], ['zh', '咖啡㎡'], ['zh', '咖啡㋄'],
  ['en', 'coffee 5\u202420 euros'], ['zh', '外套5\u202420欧元'],
  ['en', 'coffee ∼5 euros'], ['en', 'coffee ≤5 euros'], ['en', 'coffee ≥5 euros'], ['en', 'coffee ∓5 euros'],
  ['en', 'coffee ➖5 euros'], ['en', 'coffee ➕5 euros'], ['zh', '咖啡〜5欧元'], ['en', 'coffee 5 euros ⧸ cup'],
  ['en', 'coffee ⁒5 euros'], ['en', 'coffee 5 euros | cup'], ['en', 'coffee 5 euros ✕ cup'], ['en', 'coffee 5 euros ‱'],
  ['en', 'coffee 5 do\u0627llars'], ['en', 'coffee 5 euros ea\u0648ch'], ['en', 'coffee 5 euros dis\u0648count'], ['en', 'coffee 5 euros ti\u0648p'],
  ['en', 'coffee 5 euros \u0435\u0430\u0441\u04BB'],
  // digit + combining mark, a Latin word split by a Devanagari/Bengali/Han letter, curly apostrophe, math/other symbols
  ['en', 'coffee 5\u0301 euros'], ['en', 'coffee 5 do\u0915llars'], ['en', 'coffee 5 do\u0995llars'], ['en', 'coffee 5 do咖llars'],
  ['en', 'coffee 5 euros\u2019 each'], ['en', 'coffee 5 euros \u00bd'], ['en', 'coffee 5 euros \u00b2'], ['en', 'coffee 5 euros \u200b'],
];
// ---------------------------------------------------------------------------- Critical #3
const CRIT3: readonly V[] = [
  ['fr', '5 cent un café'], ['fr', 'café 5 cents un café'], ['fr', 'café 5 euros un quart'],
  ['fr', 'café 5 euros un café'], ['es', 'café 5 euros un café'], ['hi', 'कॉफी 5 यूरो एक कॉफी'], ['bn', 'কফি 5 ইউরো একটা কফি'],
  ['es', 'café uno cuesta 5 euros'], ['es', 'café uno vale 5 euros'], ['en', 'coffee un café 5 euros'],
  ['hi', 'कॉफी एक का 5 यूरो'], ['hi', 'कॉफी एक के 5 यूरो'], ['hi', 'कॉफी एक पर 5 यूरो'],
  ['bn', 'কফি একটা করে 5 ইউরো'], ['bn', 'কফি একটা দরে 5 ইউরো'],
  ['bn', 'কফি একটার দাম 5 ইউরো'], ['bn', 'কফি দুটোর দাম 5 ইউরো'], ['bn', 'কফি পাঁচটার 5 ইউরো'],
  ['bn', 'কফি দশজনকে 5 ইউরো'], ['bn', 'কফি দুটোই 5 ইউরো'], ['bn', 'কফি একটার 5 ইউরো'],
  ['fr', 'café un quart 5 euros'], ['fr', 'café un tiers 5 euros'], ['es', 'café un tercio 5 euros'],
  ['hi', 'कॉफी दोनों 5 यूरो'], ['hi', 'कॉफी तीनों 5 यूरो'], ['hi', 'कॉफी पांचों 5 यूरो'], ['hi', 'कॉफी दर्जनों 5 यूरो'],
];
// ---------------------------------------------------------------------------- Critical #4
const CRIT4: readonly V[] = [['fr', 'café x 5 euros'], ['es', 'café x 5 euros'], ['hi', 'कॉफी x 5 यूरो'], ['en', 'coffee x 5 euros'], ['fr', 'café 2x 5 euros']];

describe('round 8: Critical #1 own-locale grammar / Arabic fractions', () => all(CRIT1));
describe('round 8: Critical #2 closed-world character whitelist', () => all(CRIT2));
describe('round 8: Critical #3 articles / classifiers / fractions / collectives', () => all(CRIT3));
describe('round 8: Critical #4 multiplier', () => all(CRIT4));

describe('round 8: positives still resolve', () => {
  const POS: ReadonlyArray<readonly [SupportedLocale, string, number]> = [
    ['fr', 'un café 6 euros', 600], // fr-cap-01
    ['es', 'un taxi al centro por 15 euros', 1500], // es-normal-02
    ['fr', '18€50 pour un sandwich', 1850], // fr-num-01
    ['fr', 'euh un déjeuner à dix-huit euros cinquante', 1850], // fr-asr-01
    ['hi', 'किराना 23.40 यूरो', 2340],
    ['hi', 'एयरपोर्ट के लिए टैक्सी 42 यूरो', 4200],
    ['hi', 'लैपटॉप १२९९ यूरो', 129900],
    ['hi', 'डिनर साढ़े छह यूरो', 650],
    ['bn', 'মুদি ২৩.৪০ ইউরো', 2340],
    ['bn', 'এয়ারপোর্টে ট্যাক্সি 42 ইউরো', 4200],
    ['bn', 'ল্যাপটপ ১,২৯৯ ইউরো', 129900],
    ['bn', 'ডিনার সাড়ে ছয় ইউরো', 650],
    ['zh', '咖啡５．５０欧元', 550],
    ['en', 'coffee twenty euros fifty', 2050],
    ['ar', 'قهوة 20 يورو', 2000],
  ];
  for (const [l, t, c] of POS) {
    it(`${l}: ${t}`, () => {
      expect(closedWorldAmountGate(t, l).ok, `gate ${t}`).toBe(true);
      const a = armA(t, l);
      expect(a.ok && a.amountCents, `A ${t}`).toBe(c);
      expect(armB(t, l, c).kind, `B ${t}`).toBe('INTENT');
    });
  }
});

// ---------------------------------------------------------------------------- property: any non-whitelisted code point
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('round 8: property — one non-whitelisted code point never yields OK/INTENT', () => {
  const sample = new Set<number>();
  // every code point named in the review's examples
  for (const [, t] of [...CRIT2]) for (const ch of t) if (!isWhitelistedChar(ch)) sample.add(ch.codePointAt(0)!);
  for (const cp of [0x0, 0x7, 0x8, 0x7f, 0x80, 0x9f, 0xad, 0x200b, 0x200e, 0x2060, 0xfeff, 0xe002, 0x20dd, 0x34f, 0xfe0f, 0xe0100, 0x2024, 0x2215, 0x2044, 0x223c, 0x2264, 0x2796, 0x301c, 0x29f8, 0x2052, 0x2715, 0x2030, 0x2031, 0x435, 0x3b1, 0xb2, 0x2460, 0xbd, 0x3007, 0x2019, 0x2013, 0x2212, 0x7c, 0x40, 0x23, 0x5e, 0x26, 0x5f, 0x2d9]) sample.add(cp);
  const rand = rng(8008);
  while (sample.size < 2000 + 80) {
    const cp = Math.floor(rand() * 0x110000);
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    const ch = String.fromCodePoint(cp);
    if (isWhitelistedChar(ch)) continue;
    sample.add(cp);
  }
  const cps = Array.from(sample).filter((cp) => !isWhitelistedChar(String.fromCodePoint(cp)));
  const BASES: ReadonlyArray<readonly [SupportedLocale, string, number]> = [
    ['en', 'coffee 5 euros', 500],
    ['fr', 'un café 6 euros', 600],
    ['zh', '咖啡5欧元', 500],
  ];
  it(`sampled ${cps.length} code points × positions × locales`, () => {
    for (const cp of cps) {
      const ch = String.fromCodePoint(cp);
      for (const [l, base, cents] of BASES) {
        const chars = Array.from(base);
        for (const pos of [Math.floor(chars.length / 2), chars.length - 1, 0, chars.length]) {
          const t = chars.slice(0, pos).join('') + ch + chars.slice(pos).join('');
          const a = armA(t, l);
          expect(a.ok, `A parse U+${cp.toString(16)} ${l} ${JSON.stringify(t)}`).toBe(false);
          expect(local(t, l).kind, `A local U+${cp.toString(16)} ${JSON.stringify(t)}`).toBe('CLARIFY');
          expect(armB(t, l, cents).kind, `B U+${cp.toString(16)} ${JSON.stringify(t)}`).toBe('CLARIFY');
          expect(armB(t, l, cents, base).kind, `B narrow U+${cp.toString(16)} ${JSON.stringify(t)}`).toBe('CLARIFY');
        }
      }
    }
  }, 120_000);
});

describe('round 8: whitelist boundaries', () => {
  it('accepts the documented alphabet', () => {
    for (const ch of ['a', 'Z', '5', ' ', '.', ',', "'", '?', '!', '¿', '¡', '-', ':', '€', '$', '£', 'é', 'œ', 'Ñ', 'क', 'ক', 'ع', '\u064b', '中', '，', '。', '५', '৫', '٥', '۵']) {
      expect(isWhitelistedChar(ch), U(ch.codePointAt(0)!)).toBe(true);
    }
  });
  it('rejects everything else', () => {
    for (const ch of ['%', '*', '/', '+', '=', '~', '<', '>', '@', '“', '½', '²', '\u200b', '\u0640', '\u09f4', '\u0e01', 'д']) {
      expect(isWhitelistedChar(ch), ch).toBe(false);
    }
  });
});

describe('round 8 follow-up: typographic apostrophe from dictation', () => {
  it('fr "l’addition fait 18 euros" resolves like the ASCII apostrophe', async () => {
    const { parseLocaleAmountEur } = await import('../src/i18n/checkout/amount');
    const curly = parseLocaleAmountEur('l’addition fait 18 euros', 'fr');
    const ascii = parseLocaleAmountEur("l'addition fait 18 euros", 'fr');
    expect(curly).toEqual(ascii);
    expect(curly.ok).toBe(true);
    expect(isWhitelistedChar('\u2019')).toBe(true);
  });
});
