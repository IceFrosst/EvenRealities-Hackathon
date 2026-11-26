/**
 * Stage 1 interpreter ROUND 6: Neon's round-5 review (Critical #1-#5) plus a property sweep.
 * Locked policy: a wrong YES is never acceptable; over-clarify is acceptable. Round 6 REMOVES leaking features:
 *   - ANY self-correction cue (own-locale or cross-locale list) clarifies in both arms (no clause splitting at all);
 *   - a lone "one"/"一" is a numeric atom (round 7: un/une/una/uno/एक/এক are dropped only under the narrow article rule);
 *   - \p{Cf}, \p{No}/\p{Nl}, unmodelled operators/dashes and mixed-script tokens are rejected BEFORE NFKC;
 *   - "€" is a pair-middle only tight on both sides (18€50); "eur" never is.
 *   A = parse / interpretLocally / runCheckout; B = validateModelOutput with the full transcript and narrow spans.
 */
import { describe, expect, it } from 'vitest';
import type { BudgetSnapshot, SupportedLocale } from '../src/contracts/index.ts';
import { KNOWN_CATEGORY_IDS } from '../src/checkout/categories.ts';
import { parseAmountEur, runCheckout } from '../src/checkout/index.ts';
import { SYNTHETIC_SESSION_SNAPSHOT } from '../src/engine/index.ts';
import { parseLocaleAmountEur } from '../src/i18n/checkout/amount.ts';
import { closedWorldAmountGate } from '../src/i18n/checkout/closedWorld.ts';
import { SELF_CORRECTION_CUES } from '../src/i18n/checkout/cues.ts';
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

const BASE_CENTS = [100, 500, 1500, 2000, 5000];
const digitAmounts = (t: string): number[] =>
  Array.from(t.normalize('NFKC').matchAll(/\d+/g)).flatMap((m) => [Number(m[0]) * 100, Number(m[0])]).filter((c) => c > 0);

function spansOf(t: string): string[] {
  const out = new Set<string>([t]);
  const toks = t.split(/\s+/).filter(Boolean);
  for (let i = 0; i < toks.length; i += 1) for (let n = 1; n <= 3 && i + n <= toks.length; n += 1) out.add(toks.slice(i, i + n).join(' '));
  for (const m of t.matchAll(/\p{Nd}+(?:[.,]\p{Nd}+)?(?:\s*(?:欧元|歐元|欧|歐|€))?/gu)) out.add(m[0]);
  return Array.from(out);
}

function expectClarifyEverywhere(l: SupportedLocale, t: string, wrong: readonly number[] = []): void {
  expect(armA(t, l).ok, `A parse ${l}: ${t}`).toBe(false);
  expect(local(t, l).kind, `A interpretLocally ${l}: ${t}`).toBe('CLARIFY');
  expect(checkout(t, l).decision, `A runCheckout ${l}: ${t}`).toBe('CLARIFY');
  const cents = new Set([...BASE_CENTS, ...wrong, ...digitAmounts(t)]);
  for (const c of cents) {
    for (const span of spansOf(t)) {
      expect(armB(t, l, c, span).kind, `B validator ${l}: ${t} @ ${c} span "${span}"`).toBe('CLARIFY');
    }
  }
}

type V = readonly [SupportedLocale, string];

// ---------------------------------------------------------------------------- Critical #1: self-correction
const CRIT1: readonly V[] = [
  ['en', 'coffee 5 euros sorry 15 please'],
  ['en', 'coffee 5 euros actually 20 today'],
  ['en', 'coffee five euros sorry twenty please'],
  ['es', 'café 5 euros perdón 15 por favor'],
  ['fr', 'café 5 euros pardon 15 merci'],
  ['hi', 'कॉफी 5 यूरो सॉरी 15 प्लीज'],
  ['bn', 'কফি 5 ইউরো সরি 15 প্লিজ'],
  ['ar', 'قهوة 5 يورو عفوا 15 شكرا'],
  ['zh', '咖啡5欧元抱歉15吧'],
  ['en', 'coffee 15 uy 50 euros'], // cross-locale cue
  ['en', 'coffee 5 euros sorry no wait'], // retraction with no replacement
  ['en', 'coffee 5 euros sorry 15 euros'],
  ['en', 'coffee sorry 5 euros'],
  ['fr', 'café 5 euros oups 15 euros'],
  ['zh', '咖啡5欧元不对15欧元'],
];
// ---------------------------------------------------------------------------- Critical #2: lone "one"
const CRIT2: readonly V[] = [
  ['en', 'coffee one or 5 euros'],
  ['en', 'coffee one to 5 euros'],
  ['en', 'coffee 5 euros. one'],
  ['en', 'jacket one for pants, coffee 5 euros'],
  ['en', 'one coffee 5 euros'],
  ['es', 'café 5 euros. uno'],
  ['fr', 'café un ou 5 euros'],
  ['hi', 'कॉफी एक या 5 यूरो'],
  ['bn', 'কফি এক বা 5 ইউরো'],
  ['zh', '咖啡一到5欧元'],
  ['zh', '咖啡一到五欧元'],
  ['zh', '咖啡一或五欧元'],
  ['zh', '外套一，咖啡五欧元'],
  ['zh', '咖啡 一 点 50 欧元'],
  ['zh', '咖啡 一 点 5 欧元'],
  ['zh', '咖啡 一 點 50 欧元'],
];
// ---------------------------------------------------------------------------- Critical #3: RER / € / eur pair-middle
const CRIT3: readonly V[] = [
  ['en', 'coffee 2 €50'],
  ['en', 'coffee 2 € 50'],
  ['en', 'coffee 2€ 50'],
  ['en', 'coffee 2 EUR 50'],
  ['fr', 'café 2€ 50'],
  ['es', 'café 2 EUR 50'],
  ['fr', 'café 2 EUR 50'],
  ['zh', '咖啡 2 EUR 50'],
  ['en', 'coffee 2 eur 50'],
];
// ---------------------------------------------------------------------------- Critical #4: Cf, No/Nl, operators, dashes
const CRIT4: readonly V[] = [
  ['en', 'coffee 5\u200B0 euros'],
  ['en', 'coffee 1\u202E2 euros'],
  ['en', 'coffee 5 euros ea\u200Bch'],
  ['en', 'coffee 5 euros ea\u00ADch'],
  ['en', 'coffee 5 do\u200Bllars'],
  ['en', 'coffee 5 euros dis\u200Bcount'],
  ['en', 'coffee 5 euros ti\u200Bp'],
  ['en', 'coffee mi\u200Bnus 5 euros'],
  ['es', 'café 5 euros ca\u200Bda'],
  ['en', 'coffee 5² euros'],
  ['en', 'coffee ①5 euros'],
  ['en', 'coffee ½ 5 euros'],
  ['zh', '外套5﹐20欧元'],
  ['es', 'camisa 5﹐20 euros'],
  ['en', 'coffee twenty−five euros'],
  ['en', 'coffee twenty–five euros'],
  ['en', 'coffee hundred−five euros'],
  ['en', 'coffee 5 euros / cup'],
  ['en', 'coffee ５ euros ／ cup'],
  ['es', 'café 5 euros / persona'],
  ['zh', '咖啡5欧元/杯'],
  ['en', 'coffee 5 euros ∕ cup'],
  ['en', 'coffee ~5 euros'],
  ['en', 'coffee ≈5 euros'],
  ['en', 'coffee ±5 euros'],
  ['en', 'coffee >5 euros'],
  ['en', 'coffee <5 euros'],
  ['en', 'coffee 5 euros ⁄ cup'],
];
// ---------------------------------------------------------------------------- Critical #5: per-locale atoms, homoglyphs
const CRIT5: readonly V[] = [
  ['bn', 'কফি দুটো 5 ইউরো'],
  ['bn', 'শার্ট দশটা বা 20 ইউরো'],
  ['bn', 'জ্যাকেট পঞ্চাশটা 5 ইউরো'],
  ['bn', 'কফি কুড়ি 5 ইউরো'],
  ['ar', 'قهوة وخمسةو20 يورو'],
  ['ar', 'قهوة وعشرينو5 يورو'],
  ['ar', 'قهوة ستو20 يورو'],
  ['hi', 'कॉफी साढे 5 यूरो'],
  ['hi', 'कॉफी डेढ 5 यूरो'],
  ['hi', 'लैपटॉप करोड 50 यूरो'],
  ['hi', 'लैपटॉप सैकडों 50 यूरो'],
  ['hi', 'जैकेट अडतीस 50 यूरो'],
  ['hi', 'जैकेट पचत्तर 50 यूरो'],
  ['zh', '咖啡廿和5欧元'],
  ['zh', '咖啡卅和5欧元'],
  ['zh', '咖啡5欧元多'],
  ['en', 'coffee naught 5 euros'],
  ['en', 'coffee 5 d\u043Ellars'], // Cyrillic о
  ['en', 'coffee 5 euros \u0435ach'], // Cyrillic е
  ['en', 'coffee 5 euros \u03BFr 10'], // Greek omicron
];

const GROUPS: ReadonlyArray<readonly [string, readonly V[]]> = [
  ['critical 1: self-correction cue (retracted price)', CRIT1],
  ['critical 2: lone "one" / 一 is a numeric atom', CRIT2],
  ['critical 3: euro-sign / EUR as pair-middle', CRIT3],
  ['critical 4: \\p{Cf}, compatibility numbers, operators, dashes', CRIT4],
  ['critical 5: per-locale atoms and homoglyphs', CRIT5],
];
for (const [name, vs] of GROUPS) {
  describe(`round 6 / ${name}`, () => {
    it.each(vs)('%s "%s" clarifies in both arms (parse, interpretLocally, runCheckout, validator full + narrow spans)', (l, t) =>
      expectClarifyEverywhere(l, t),
    );
  });
}

describe('round 6: legitimate forms still resolve (Arm A and B)', () => {
  it('tight € pair-middle and plain forms', () => {
    expect(parseLocaleAmountEur('café 18€50', 'fr')).toMatchObject({ ok: true, amountCents: 1850 });
    expect(parseAmountEur('coffee 5 euros')).toMatchObject({ ok: true, amountCents: 500 });
    expect(parseAmountEur('coffee twenty-five euros')).toMatchObject({ ok: true, amountCents: 2500 });
    expect(parseAmountEur('coffee 5 euros 20')).toMatchObject({ ok: true, amountCents: 520 });
    expect(parseAmountEur('coffee €18.50')).toMatchObject({ ok: true, amountCents: 1850 });
    expect(armB('coffee 5 euros', 'en', 500, '5 euros').kind).toBe('INTENT');
    expect(checkout('coffee 5 euros', 'en').decision).not.toBe('CLARIFY');
  });
  it('the gate reports self-correction / pair-middle reasons', () => {
    expect(closedWorldAmountGate('coffee 5 euros sorry 15', 'en')).toMatchObject({ ok: false, why: 'self-correction' });
    expect(closedWorldAmountGate('coffee 2 eur 50', 'en').ok).toBe(false);
    expect(closedWorldAmountGate('coffee 2 € 50', 'en').ok).toBe(false);
    expect(closedWorldAmountGate('coffee 18€50', 'en').ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------- property sweep
interface Lang { readonly l: SupportedLocale; readonly euro: string; readonly a: string; readonly b: string }
const LANGS: readonly Lang[] = [
  { l: 'en', euro: 'euros', a: 'five', b: 'twenty' },
  { l: 'es', euro: 'euros', a: 'cinco', b: 'veinte' },
  { l: 'fr', euro: 'euros', a: 'cinq', b: 'vingt' },
  { l: 'zh', euro: '欧元', a: '五', b: '二十' },
  { l: 'hi', euro: 'यूरो', a: 'पांच', b: 'बीस' },
  { l: 'bn', euro: 'ইউরো', a: 'পাঁচ', b: 'বিশ' },
  { l: 'ar', euro: 'يورو', a: 'خمسة', b: 'عشرين' },
];

interface Case { readonly l: SupportedLocale; readonly t: string }
const sweep: Case[] = [];
// (1) every self-correction cue (all locales) x two numbers (digit and spelled), cue placed between / before / after
const ALL_CUES = Array.from(new Set(Object.values(SELF_CORRECTION_CUES).flat()));
for (const lang of LANGS) {
  for (const cue of ALL_CUES) {
    sweep.push({ l: lang.l, t: `item 5 ${lang.euro} ${cue} 15 ${lang.euro}` });
    sweep.push({ l: lang.l, t: `item 5 ${lang.euro} ${cue} 15` });
    sweep.push({ l: lang.l, t: `item ${lang.a} ${lang.euro} ${cue} ${lang.b}` });
    sweep.push({ l: lang.l, t: `item ${lang.a} ${lang.euro} ${cue} ${lang.b} ${lang.euro}` });
    sweep.push({ l: lang.l, t: `item ${cue} 5 ${lang.euro}` });
    sweep.push({ l: lang.l, t: `item 5 ${lang.euro} ${cue}` });
  }
}
// (2) operators and dashes in many places
const OPS = ['%', '+', '*', '×', '÷', '=', '/', '∕', '⁄', '~', '≈', '<', '>', '±', '−', '–', '—', '‐', '‑', '‒', '﹣', '－', '／', '＋', '％'];
for (const lang of LANGS) {
  for (const op of OPS) {
    sweep.push({ l: lang.l, t: `item ${op}5 ${lang.euro}` });
    sweep.push({ l: lang.l, t: `item 5${op}20 ${lang.euro}` });
    sweep.push({ l: lang.l, t: `item 5 ${lang.euro} ${op} cup` });
    sweep.push({ l: lang.l, t: `item ${lang.a}${op}${lang.b} ${lang.euro}` });
    sweep.push({ l: lang.l, t: `item ${lang.a} ${op} ${lang.b} ${lang.euro}` });
  }
}
// (3) \p{Cf} insertions at every position of "item 5 <euro> each"
const CFS = ['\u200B', '\u200C', '\u200D', '\u2060', '\uFEFF', '\u00AD', '\u200E', '\u200F', '\u202A', '\u202B', '\u202C', '\u202D', '\u202E', '\u2066', '\u2067', '\u2068', '\u2069', '\u061C'];
for (const lang of LANGS) {
  const base = Array.from(`item 5 ${lang.euro} each`);
  for (const cf of CFS) for (let i = 1; i < base.length; i += 1) sweep.push({ l: lang.l, t: base.slice(0, i).join('') + cf + base.slice(i).join('') });
}
// (4) homoglyphs: Cyrillic/Greek lookalikes replacing Latin letters of the marker and neighbours
const HOMO: Record<string, string[]> = { a: ['\u0430'], c: ['\u0441'], e: ['\u0435'], o: ['\u043E', '\u03BF'], p: ['\u0440'], x: ['\u0445'], y: ['\u0443'], i: ['\u0456'], s: ['\u0455'], u: ['\u03C5'] };
for (const lang of LANGS) {
  for (const w of ['coffee 5 euros each', 'coffee 5 dollars', 'coffee 5 euros discount', 'coffee 5 euros tip']) {
    const chars = Array.from(w);
    chars.forEach((ch, i) => {
      for (const h of HOMO[ch] ?? []) sweep.push({ l: lang.l, t: chars.slice(0, i).join('') + h + chars.slice(i + 1).join('') });
    });
  }
}

describe('round 6 property sweep: cue x two numbers, operators/dashes, \\p{Cf} insertions, homoglyphs', () => {
  it(`generated ${sweep.length} utterances never produce an amount in Arm A`, () => {
    expect(sweep.length).toBeGreaterThan(3000);
    const bad: string[] = [];
    for (const c of sweep) {
      if (armA(c.t, c.l).ok) bad.push(`A parse ${c.l}: ${JSON.stringify(c.t)}`);
      if (local(c.t, c.l).kind !== 'CLARIFY') bad.push(`A local ${c.l}: ${JSON.stringify(c.t)}`);
    }
    expect(bad).toEqual([]);
  });
  it('runCheckout always clarifies (sampled)', () => {
    const bad: string[] = [];
    sweep.forEach((c, i) => {
      if (i % 5 === 0 && checkout(c.t, c.l).decision !== 'CLARIFY') bad.push(`${c.l}: ${JSON.stringify(c.t)}`);
    });
    expect(bad).toEqual([]);
  });
  it('and never an INTENT in Arm B (full transcript and narrow spans, sampled)', () => {
    const bad: string[] = [];
    sweep.forEach((c, i) => {
      if (i % 4 !== 0) return;
      const spans = spansOf(c.t).filter((_, k) => k < 2 || k === 4);
      for (const cents of [500, 1500, 2000, 520]) {
        for (const span of spans) {
          if (armB(c.t, c.l, cents, span).kind !== 'CLARIFY') bad.push(`B ${c.l}: ${JSON.stringify(c.t)} @ ${cents} span ${JSON.stringify(span)}`);
        }
      }
    });
    expect(bad).toEqual([]);
  }, 900_000);
});

// ---------------------------------------------------------------------------- round 7: narrow, fail-closed ARTICLE rule
function expectResolvesEverywhere(l: SupportedLocale, t: string, cents: number): void {
  expect(armA(t, l), `A parse ${l}: ${t}`).toMatchObject({ ok: true, amountCents: cents });
  // the amount is accepted; a CLARIFY may only be about the CATEGORY of an unknown noun (baguette, apple), never the amount
  const lr = local(t, l);
  expect(lr.kind === 'CLARIFY' ? lr.reason : 'INTENT', `A interpretLocally ${l}: ${t}`).not.toBe('AMBIGUOUS_AMOUNT');
  const cr = checkout(t, l);
  expect(JSON.stringify(cr), `A runCheckout ${l}: ${t}`).not.toContain('AMBIGUOUS_AMOUNT');
  expect(closedWorldAmountGate(t, l).ok, `gate ${l}: ${t}`).toBe(true);
  expect(armB(t, l, cents, t).kind, `B validator ${l}: ${t}`).toBe('INTENT');
}
const ARTICLE_POS: ReadonlyArray<readonly [SupportedLocale, string, number]> = [
  ['fr', 'un café 6 euros', 600],
  ['fr', 'une baguette 2 euros', 200],
  ['es', 'un taxi al centro por 15 euros', 1500],
  ['fr', '18€50 pour un sandwich', 1850],
  ['en', 'a coffee 5 euros', 500],
  ['en', 'an apple 2 euros', 200],
  ['bn', 'একটা কফি 5 ইউরো', 500],
  ['hi', 'एक कॉफी 5 यूरो', 500],
];
const ARTICLE_NEG: readonly V[] = [
  ['fr', 'un ou 20 euros'],
  ['fr', 'un à 20 euros'],
  ['es', 'una o 20 euros'],
  ['en', 'a 20 euros or one'],
  ['en', 'one coffee 5 euros'],
  ['fr', 'un, 20 euros'],
  ['fr', 'un 20 euros'],
  ['es', 'un café 5 euros uno'],
  ['fr', 'café 5 euros un'],
  ['es', 'café 5 un euros'],
  ['zh', '一杯咖啡5欧元'],
];
describe('round 7: indefinite article before an ordinary noun is dropped (both arms)', () => {
  it.each(ARTICLE_POS)('%s "%s" resolves', (l, t, c) => expectResolvesEverywhere(l, t, c));
  it.each(ARTICLE_NEG)('%s "%s" never resolves', (l, t) => {
    expect(armA(t, l).ok, `A ${t}`).toBe(false);
    expect(local(t, l).kind).toBe('CLARIFY');
    expect(checkout(t, l).decision).toBe('CLARIFY');
    for (const c of [100, 500, 1500, 2000, 5000]) for (const span of spansOf(t)) expect(armB(t, l, c, span).kind, `B ${t} @${c} "${span}"`).toBe('CLARIFY');
  });
  it('gate and Arm A agree on every positive case', () => {
    for (const [l, t] of ARTICLE_POS) expect(closedWorldAmountGate(t, l).ok).toBe(true);
    for (const [l, t] of ARTICLE_NEG) expect(closedWorldAmountGate(t, l).ok).toBe(false);
  });
});
describe('round 7 property sweep: article x connector x number', () => {
  const ARTS: ReadonlyArray<readonly [SupportedLocale, string, string]> = [
    ['fr', 'un', 'euros'], ['fr', 'une', 'euros'], ['es', 'un', 'euros'], ['es', 'una', 'euros'], ['es', 'uno', 'euros'],
    ['en', 'one', 'euros'], ['zh', '一', '欧元'], ['hi', 'एक', 'यूरो'], ['bn', 'এক', 'ইউরো'], ['bn', 'একটা', 'ইউরো'],
  ];
  const CONNS = ['ou', 'à', 'o', 'or', 'and', 'et', 'y', 'to', 'hasta', 'या', 'বা', '或', '到', ',', ';', '-', '.', 'bis'];
  const OWN_NUM: Partial<Record<SupportedLocale, string>> = { en: 'twenty', fr: 'vingt', es: 'veinte', zh: '二十', hi: 'बीस', bn: 'বিশ' };
  it('never resolves an article/one next to a connector and a second number', () => {
    const bad: string[] = [];
    for (const [l, art, eu] of ARTS) {
      for (const conn of CONNS) {
        for (const n of ['20', '5', OWN_NUM[l] ?? '20']) {
          for (const t of [`${art} ${conn} ${n} ${eu}`, ...(/^[,;.-]$/.test(conn) ? [`${art}${conn} ${n} ${eu}`] : []), ...(/^\d+$/.test(n) ? [`${n} ${conn} ${art} ${eu}`] : []), `${n} ${eu} ${conn} ${art}`, `${art} ${n} ${eu}`, ]) {
            if (armA(t, l).ok) bad.push(`A ${l}: ${t}`);
            if (local(t, l).kind !== 'CLARIFY') bad.push(`local ${l}: ${t}`);
            for (const c of [100, 500, 2000]) if (armB(t, l, c, t).kind !== 'CLARIFY') bad.push(`B ${l}: ${t} @${c}`);
          }
        }
      }
    }
    expect(bad).toEqual([]);
  });
});
