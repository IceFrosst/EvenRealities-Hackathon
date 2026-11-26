/**
 * Stage 1 interpreter ROUND 9: currency/cent markers must belong to the utterance's OWN locale vocabulary (the one its
 * downstream parser recognises), and combining marks must fit their base letter's script.
 * Locked policy: a wrong YES is never acceptable; over-clarify is acceptable.
 */
import { describe, expect, it } from 'vitest';
import type { BudgetSnapshot, SupportedLocale } from '../src/contracts/index.ts';
import { KNOWN_CATEGORY_IDS } from '../src/checkout/categories.ts';
import { CENT_WORDS, EURO_WORDS, parseAmountEur, runCheckout } from '../src/checkout/index.ts';
import { SYNTHETIC_SESSION_SNAPSHOT } from '../src/engine/index.ts';
import { amountVocabulary, normalizeText, type NonEnglishLocale } from '../src/i18n/checkout/lexicons.ts';
import { parseLocaleAmountEur } from '../src/i18n/checkout/amount.ts';
import { closedWorldAmountGate, ALL_GATE_LOCALES } from '../src/i18n/checkout/closedWorld.ts';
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

const CENTS = [50, 500, 5000, 5, 100, 1];
/** Never a wrong YES: A-parse / interpretLocally / runCheckout / B validator may only give `allowed` cents (or clarify). */
function expectNeverOtherThan(l: SupportedLocale, t: string, allowed: readonly number[]): void {
  const a = armA(t, l);
  if (a.ok) expect(allowed, `A parse ${l} ${JSON.stringify(t)}`).toContain(a.amountCents);
  const loc = local(t, l);
  if (loc.kind === 'INTENT') expect(allowed, `A local ${l} ${JSON.stringify(t)}`).toContain(loc.intent.amountCents);
  const co = checkout(t, l);
  if (co.decision !== 'CLARIFY') expect(allowed, `A runCheckout ${l} ${JSON.stringify(t)}`).toContain(co.intent?.amountCents);
  for (const c of CENTS) {
    const b = armB(t, l, c);
    if (b.kind === 'INTENT') expect(allowed, `B ${l} ${JSON.stringify(t)} @ ${c}`).toContain(c);
  }
}
function expectClarifyEverywhere(l: SupportedLocale, t: string): void {
  expect(armA(t, l).ok, `A parse ${l}: ${JSON.stringify(t)}`).toBe(false);
  expect(local(t, l).kind, `A interpretLocally ${l}: ${JSON.stringify(t)}`).toBe('CLARIFY');
  expect(checkout(t, l).decision, `A runCheckout ${l}: ${JSON.stringify(t)}`).toBe('CLARIFY');
  for (const c of CENTS) expect(armB(t, l, c).kind, `B ${l}: ${JSON.stringify(t)} @ ${c}`).toBe('CLARIFY');
}

describe('round 9: Critical #1 foreign currency/cent markers', () => {
  it('en "coffee 50 centimes" is never 5000', () => {
    expectNeverOtherThan('en', 'coffee 50 centimes', [50]);
    expect(closedWorldAmountGate('coffee 50 centimes', 'en')).toMatchObject({ ok: false, why: 'foreign-marker' });
    expectClarifyEverywhere('en', 'coffee 50 centimes');
  });
  for (const [l, t] of [
    ['es', 'café 5 centimes'], ['fr', 'café 50 céntimos'], ['fr', 'café 50 centavos'], ['es', 'café 50 centimes'],
    ['en', 'coffee 5 euro и'], ['en', 'coffee 50 सेंट'], ['hi', 'कॉफी 50 cents ইউরো'], ['en', 'coffee 50 سنت'], ['en', 'coffee 5 يورو'],
    ['en', 'coffee 5 ইউরো'], ['fr', 'café 5 يورو'], ['es', 'café 50 欧分'], ['en', 'coffee 5 欧元'],
  ] as const) {
    it(`${l}: ${JSON.stringify(t)} clarifies in both arms`, () => {
      expect(closedWorldAmountGate(t, l).ok).toBe(false);
      expectClarifyEverywhere(l, t);
    });
  }

  // The matrix: for EVERY locale and EVERY marker the gate knows, the gate accepts the marker iff that locale's parser lists it.
  const parserMarkers = (l: SupportedLocale): { euro: Set<string>; cent: Set<string> } =>
    l === 'en'
      ? { euro: new Set(EURO_WORDS), cent: new Set(CENT_WORDS) }
      : { euro: new Set(amountVocabulary(l as NonEnglishLocale).euro), cent: new Set(amountVocabulary(l as NonEnglishLocale).cent) };
  const known = new Map<string, 'euro' | 'cent'>();
  for (const w of [...EURO_WORDS]) known.set(w, 'euro');
  for (const w of [...CENT_WORDS]) known.set(w, 'cent');
  for (const S of ['es', 'fr', 'zh', 'hi', 'bn', 'ar'] as const) {
    for (const w of amountVocabulary(S).euro) if (w !== '€') known.set(w, 'euro');
    for (const w of amountVocabulary(S).cent) known.set(w, 'cent');
  }
  it('marker matrix: gate accept == parser recognises (every locale x every marker)', () => {
    let checked = 0;
    for (const l of ALL_GATE_LOCALES) {
      const own = parserMarkers(l);
      for (const [marker, kind] of known) {
        const t = kind === 'euro' ? `coffee 5 ${marker}` : `coffee 50 ${marker}`;
        const isOwn = (kind === 'euro' ? own.euro : own.cent).has(normalizeText(marker, l)) || (kind === 'euro' ? own.euro : own.cent).has(marker);
        const g = closedWorldAmountGate(t, l);
        if (isOwn) {
          expect(g.why, `own marker ${l} ${JSON.stringify(t)}`).not.toBe('foreign-marker');
        } else {
          expect(g, `foreign marker ${l} ${JSON.stringify(t)}`).toMatchObject({ ok: false, why: 'foreign-marker' });
          expectNeverOtherThan(l, t, kind === 'cent' ? [50] : [500]);
          expect(armA(t, l).ok && (armA(t, l) as { amountCents: number }).amountCents === 5000, `${l} ${t}`).toBe(false);
        }
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(100);
  });
  it('universal markers stay universal: €, eur', () => {
    for (const l of ALL_GATE_LOCALES) {
      for (const t of ['coffee €5', 'coffee 5 eur', 'coffee eur 5']) expect(closedWorldAmountGate(t, l).why, `${l} ${t}`).not.toBe('foreign-marker');
    }
  });
  it('own markers still resolve', () => {
    expect(armA('coffee 50 cents', 'en')).toMatchObject({ ok: true, amountCents: 50 });
    expect(armA('café 50 centimes', 'fr')).toMatchObject({ ok: true, amountCents: 50 });
    expect(armA('café 50 céntimos', 'es')).toMatchObject({ ok: true, amountCents: 50 });
    expect(armA('कॉफी 5 यूरो', 'hi')).toMatchObject({ ok: true, amountCents: 500 });
    expect(armA('قهوة 5 يورو', 'ar')).toMatchObject({ ok: true, amountCents: 500 });
  });
});

describe('round 9: Critical #2 combining marks vs base script', () => {
  const U = (s: string): string => s;
  const marks = ['\u093E', '\u093C', '\u0901', '\u09BE', '\u09BC', '\u064E', '\u0651', '\u0652'];
  it('the Devanagari mark in "dollars" clarifies in both arms', () => {
    expectClarifyEverywhere('en', 'coffee 5 do\u093Ellars');
    expect(closedWorldAmountGate('coffee 5 do\u093Ellars', 'en').ok).toBe(false);
  });
  const WORDS = ['dollars', 'euros', 'each', 'total', 'discount', 'per', 'cents', 'euro'];
  for (const w of WORDS) {
    it(`Indic/Arabic marks inserted into "${w}" clarify (never a YES)`, () => {
      for (const m of marks) {
        for (let i = 1; i < w.length; i += 1) {
          const bad = w.slice(0, i) + m + w.slice(i);
          const t = `coffee 5 ${U(bad)}`;
          expect(closedWorldAmountGate(t, 'en').ok, JSON.stringify(t)).toBe(false);
          for (const l of ['en', 'es', 'fr'] as const) expectClarifyEverywhere(l, `${t}`);
        }
        const tail = `coffee 5 ${w}${m}`; // mark on the last letter
        expectClarifyEverywhere('en', tail);
        expectClarifyEverywhere('en', `coffee ${m}5 ${w}`); // mark without base
      }
    });
  }
  it('mark with no base letter is rejected', () => {
    for (const t of ['coffee \u093E 5 euros', "coffee '\u064E 5 euros", '\u0651coffee 5 euros']) expect(closedWorldAmountGate(t, 'en').ok, t).toBe(false);
  });
  it('valid hi/bn/ar text with its own marks still passes the gate', () => {
    for (const [l, t] of [
      ['hi', 'कॉफी 5 यूरो'], ['hi', 'कॉफ़ी 5 यूरो'], ['bn', 'কফি 5 ইউরো'], ['bn', 'চা ৫ ইউরো'],
      ['ar', 'قهوة 5 يورو'], ['ar', 'قَهوة 5 يُورو'],
    ] as const) expect(closedWorldAmountGate(t, l), `${l} ${t}`).toMatchObject({ ok: true });
  });
});
