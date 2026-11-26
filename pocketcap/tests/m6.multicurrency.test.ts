/**
 * Multi-currency phase 1b: voice reads amounts in the HOME currency (EUR | USD | GBP) in every arm (English parser, locale
 * parsers, closed-world gate, validator, local interpreter, runCheckout). A marker of another currency is NON_HOME_CURRENCY
 * (CLARIFY); phase 2 conversion is out of scope. Locked policy: a wrong amount (false YES) is never acceptable.
 * OWNER RULE: '$', 'US$', 'usd', 'dollar(s)' and their translations always mean USD and are never ambiguous.
 */
import { describe, expect, it } from 'vitest';
import type { BudgetSnapshot, SupportedCurrency, SupportedLocale } from '../src/contracts/index.ts';
import { validateBudgetSnapshot } from '../src/contracts/index.ts';
import { KNOWN_CATEGORY_IDS } from '../src/checkout/categories.ts';
import { parseAmountEur, runCheckout } from '../src/checkout/index.ts';
import { SYNTHETIC_SESSION_SNAPSHOT } from '../src/engine/index.ts';
import { parseLocaleAmountEur } from '../src/i18n/checkout/amount.ts';
import { ALL_GATE_LOCALES, closedWorldAmountGate } from '../src/i18n/checkout/closedWorld.ts';
import { HOME_CURRENCIES, LOCALE_MARKERS, UNIVERSAL_MARKERS, type HomeCurrency } from '../src/i18n/checkout/currencies.ts';
import { interpretLocally, validateModelOutput } from '../src/interpret/index.ts';
import { fixturePhrasesFor } from '../src/shell/index.ts';

const NOW = '2026-11-25T12:00:00Z';
const IDS = [...KNOWN_CATEGORY_IDS];
const retag = (currency: SupportedCurrency): BudgetSnapshot =>
  validateBudgetSnapshot({
    ...structuredClone(SYNTHETIC_SESSION_SNAPSHOT),
    currency,
    accounts: SYNTHETIC_SESSION_SNAPSHOT.accounts.map((a) => ({ ...a, currency })),
  });
const SNAPS: Record<HomeCurrency, BudgetSnapshot> = { EUR: retag('EUR'), USD: retag('USD'), GBP: retag('GBP') };

const armA = (t: string, l: SupportedLocale, h: HomeCurrency) => (l === 'en' ? parseAmountEur(t, h) : parseLocaleAmountEur(t, l, h));
const local = (t: string, l: SupportedLocale, h: HomeCurrency) =>
  interpretLocally({ transcript: t, locale: l, requestId: 'r', nowIso: NOW, userCategoryCorrections: [], homeCurrency: h });
const checkout = (t: string, l: SupportedLocale, h: HomeCurrency) =>
  runCheckout(SNAPS[h], { transcript: t, locale: l, requestId: 'r', nowIso: NOW });
const armB = (t: string, l: SupportedLocale, h: HomeCurrency, cents: number, span: string = t) =>
  validateModelOutput(
    { action: 'RESOLVE', amountCents: cents, categoryId: 'groceries', amountSpan: span },
    { transcript: t, locale: l, requestId: 'r', nowIso: NOW, allowedCategoryIds: IDS, userCategoryCorrections: [], homeCurrency: h },
  );
const CENTS = [50, 500, 1850, 5000, 5, 100, 1];

/** Every arm clarifies (A parser, A local, A checkout, B validator at every candidate amount). */
function expectClarify(l: SupportedLocale, t: string, h: HomeCurrency): void {
  expect(armA(t, l, h).ok, `A parse ${h} ${l} ${JSON.stringify(t)}`).toBe(false);
  expect(local(t, l, h).kind, `A local ${h} ${l} ${JSON.stringify(t)}`).toBe('CLARIFY');
  expect(checkout(t, l, h).decision, `A checkout ${h} ${l} ${JSON.stringify(t)}`).toBe('CLARIFY');
  for (const c of CENTS) expect(armB(t, l, h, c).kind, `B ${h} ${l} ${JSON.stringify(t)} @ ${c}`).toBe('CLARIFY');
}
/** Never a wrong amount: any commit must be one of `allowed`. */
function expectNeverOtherThan(l: SupportedLocale, t: string, h: HomeCurrency, allowed: readonly number[]): void {
  const a = armA(t, l, h);
  if (a.ok) expect(allowed, `A parse ${h} ${l} ${t}`).toContain(a.amountCents);
  const lo = local(t, l, h);
  if (lo.kind === 'INTENT') expect(allowed, `A local ${h} ${l} ${t}`).toContain(lo.intent.amountCents);
  const co = checkout(t, l, h);
  if (co.decision !== 'CLARIFY') expect(allowed, `A checkout ${h} ${l} ${t}`).toContain(co.intent?.amountCents);
  for (const c of CENTS) if (armB(t, l, h, c).kind === 'INTENT') expect(allowed, `B ${h} ${l} ${t} @ ${c}`).toContain(c);
}

// ---------------------------------------------------------------- positive matrix: 3 home currencies x 7 locales
const LOCALES: readonly SupportedLocale[] = ['en', 'es', 'fr', 'zh', 'hi', 'bn', 'ar'];
/** "<groceries> 18.50 <marker>" per (currency, locale), written the way each locale is spoken/dictated. */
const PHRASE: Record<HomeCurrency, Record<SupportedLocale, string>> = {
  EUR: { en: 'groceries 18.50 euros', es: 'supermercado 18,50 euros', fr: 'courses 18,50 euros', zh: '超市买菜18.50欧元', hi: 'किराना 18.50 यूरो', bn: 'মুদি ১৮.৫০ ইউরো', ar: 'بقالة ١٨٫٥٠ يورو' },
  USD: { en: 'groceries 18.50 dollars', es: 'supermercado 18,50 dólares', fr: 'courses 18,50 dollars', zh: '超市买菜18.50美元', hi: 'किराना 18.50 डॉलर', bn: 'মুদি ১৮.৫০ ডলার', ar: 'بقالة ١٨٫٥٠ دولار' },
  GBP: { en: 'groceries 18.50 pounds', es: 'supermercado 18,50 libras', fr: 'courses 18,50 livres sterling', zh: '超市买菜18.50英镑', hi: 'किराना 18.50 पाउंड', bn: 'মুদি ১৮.৫০ পাউন্ড', ar: 'بقالة ١٨٫٥٠ باوند' },
};

describe('positive matrix: the home currency markers commit exactly the amount, in every arm', () => {
  for (const h of HOME_CURRENCIES) {
    for (const l of LOCALES) {
      const t = PHRASE[h][l];
      it(`${h} home / ${l}: ${JSON.stringify(t)} -> 1850 ${h}`, () => {
        expect(armA(t, l, h)).toMatchObject({ ok: true, amountCents: 1850 });
        expect(closedWorldAmountGate(t, l, h).ok).toBe(true);
        const lo = local(t, l, h);
        expect(lo.kind).toBe('INTENT');
        if (lo.kind === 'INTENT') expect(lo.intent).toMatchObject({ amountCents: 1850, currency: h });
        const co = checkout(t, l, h);
        expect(co.decision).not.toBe('CLARIFY');
        expect(co.intent).toMatchObject({ amountCents: 1850, currency: h });
        const b = armB(t, l, h, 1850);
        expect(b.kind).toBe('INTENT');
        if (b.kind === 'INTENT') expect(b.intent).toMatchObject({ amountCents: 1850, currency: h });
        for (const c of CENTS.filter((x) => x !== 1850)) expect(armB(t, l, h, c).kind, `B @ ${c}`).toBe('CLARIFY');
      });
      // The same phrase read under EVERY OTHER home currency is NON_HOME_CURRENCY (never a commit, never AMBIGUOUS).
      for (const other of HOME_CURRENCIES) {
        if (other === h) continue;
        it(`${other} home / ${l}: the ${h} phrase ${JSON.stringify(t)} clarifies as a currency mismatch`, () => {
          expectClarify(l, t, other);
          const a = armA(t, l, other);
          expect(a.ok ? '' : a.reason, 'reason').toBe(other === 'EUR' ? 'NON_EUR_CURRENCY' : 'NON_HOME_CURRENCY');
          expect(checkout(t, l, other).clarification).toMatchObject({ source: 'PARSER', reason: other === 'EUR' ? 'NON_EUR_CURRENCY' : 'NON_HOME_CURRENCY' });
        });
      }
    }
  }
});

describe('owner rule: $ / US$ / usd / dollar(s) and translations are always USD, never ambiguous', () => {
  const USD_FORMS: ReadonlyArray<readonly [SupportedLocale, string]> = [
    ['en', 'groceries $18.50'], ['en', 'groceries US$18.50'], ['en', 'groceries 18.50 usd'], ['en', 'groceries usd 18.50'],
    ['en', 'groceries 18.50 dollars'], ['en', 'groceries 1 dollar'.replace('1', '18.50')],
    ['es', 'supermercado $18,50'], ['es', 'supermercado 18,50 dólares'], ['es', 'supermercado 18,50 dolares'], ['es', 'supermercado 18,50 usd'],
    ['fr', 'courses 18,50 dollars'], ['fr', 'courses $18,50'],
    ['zh', '超市买菜18.50美元'], ['zh', '超市买菜18.50美金'], ['zh', '超市买菜18.50美刀'],
    ['hi', 'किराना 18.50 डॉलर'], ['hi', 'किराना 18.50 डालर'], ['bn', 'মুদি ১৮.৫০ ডলার'],
    ['ar', 'بقالة ١٨٫٥٠ دولار'], ['ar', 'بقالة ١٨٫٥٠ دولارات'],
  ];
  for (const [l, t] of USD_FORMS) {
    it(`${l} ${JSON.stringify(t)}: USD home commits 1850 USD; EUR/GBP home is a currency clarify`, () => {
      expect(armA(t, l, 'USD'), 'USD A').toMatchObject({ ok: true, amountCents: 1850 });
      expect(checkout(t, l, 'USD').intent).toMatchObject({ amountCents: 1850, currency: 'USD' });
      expect(armB(t, l, 'USD', 1850).kind).toBe('INTENT');
      for (const h of ['EUR', 'GBP'] as const) {
        expectClarify(l, t, h);
        const a = armA(t, l, h);
        expect(a.ok ? '' : a.reason).toBe(h === 'EUR' ? 'NON_EUR_CURRENCY' : 'NON_HOME_CURRENCY');
        expect(a.ok ? '' : a.reason).not.toBe('AMBIGUOUS_AMOUNT');
      }
    });
  }
  it('the $ prefix behaves like the euro sign: tight "18$50" only where "18€50" is accepted', () => {
    expect(armA('courses 18$50', 'fr', 'USD')).toMatchObject({ ok: true, amountCents: 1850 });
    expect(armA('courses 18€50', 'fr', 'EUR')).toMatchObject({ ok: true, amountCents: 1850 });
    expect(armA('courses 18£50', 'fr', 'GBP')).toMatchObject({ ok: true, amountCents: 1850 });
    for (const t of ['courses 18 $50', 'courses 18$ 50', 'courses 18 $ 50', 'courses 18$5', 'courses 18$500']) expectClarify('fr', t, 'USD');
    for (const t of ['courses 18 £50', 'courses 18£ 50']) expectClarify('fr', t, 'GBP');
    // a foreign tight form is a foreign marker
    expectClarify('fr', 'courses 18$50', 'EUR');
    expectClarify('fr', 'courses 18€50', 'USD');
    expectClarify('fr', 'courses 18$50', 'GBP');
  });
  it('keeps the shape rules: "$18.50" and "18.50 dollars", but never "$ 18.50 dollars", "$18 dollars" or "18 $"', () => {
    expect(armA('coffee $18.50', 'en', 'USD')).toMatchObject({ ok: true, amountCents: 1850 });
    expect(armA('coffee 18.50 dollars', 'en', 'USD')).toMatchObject({ ok: true, amountCents: 1850 });
    expect(armA('coffee £18.50', 'en', 'GBP')).toMatchObject({ ok: true, amountCents: 1850 });
    for (const t of ['coffee $18 dollars', 'coffee $18.50 $20', 'coffee $18.50 and $20', 'coffee $ 18.50 20 dollars']) expectNeverOtherThan('en', t, 'USD', []);
  });
});

// ---------------------------------------------------------------- adversarial suite (ADR card)
describe('adversarial: a wrong amount (false YES) is never acceptable', () => {
  const clarifies: ReadonlyArray<readonly [string, SupportedLocale, HomeCurrency, string]> = [
    ['bare fr "livre" is a book / a pound', 'fr', 'GBP', 'un livre 20'],
    ['fr "livres" (plural) in GBP', 'fr', 'GBP', 'courses 20 livres'],
    ['weight phrase', 'en', 'GBP', '2 pounds of coffee'],
    ['weight phrase with a price', 'en', 'GBP', 'coffee 2 pounds of beans 5'],
    ['weight phrase es', 'es', 'GBP', '2 libras de carne'],
    ['weight phrase es + price', 'es', 'GBP', 'carne 2 libras de 20'],
    ['C$ prefix', 'en', 'USD', 'groceries C$50'],
    ['A$ prefix', 'en', 'USD', 'groceries A$50'],
    ['KYD$ prefix', 'en', 'USD', 'groceries KYD$50'],
    ['NZ$ prefix', 'en', 'USD', 'groceries NZ$50'],
    ['HK$ prefix', 'en', 'USD', 'groceries HK$50'],
    ['S$ prefix', 'en', 'USD', 'groceries S$50'],
    ['MX$ prefix', 'en', 'USD', 'groceries MX$50'],
    ['R$ prefix', 'en', 'USD', 'groceries R$50'],
    ['NT$ prefix', 'en', 'USD', 'groceries NT$50'],
    ['$ prefix after a space is still plain USD only for USD homes (EUR)', 'en', 'EUR', 'groceries $50'],
    ['Canadian dollars', 'en', 'USD', 'groceries 50 Canadian dollars'],
    ['Australian dollars', 'en', 'USD', 'groceries 50 Australian dollars'],
    ['Egyptian pounds', 'en', 'GBP', 'groceries 50 Egyptian pounds'],
    ['Egyptian pound (singular)', 'en', 'GBP', 'groceries 50 egyptian pound'],
    ['dólares canadienses', 'es', 'USD', 'supermercado 50 dólares canadienses'],
    ['加元', 'zh', 'USD', '超市买菜150加元'],
    ['澳元', 'zh', 'USD', '超市买菜150澳元'],
    ['دولار كندي', 'ar', 'USD', 'بقالة ٥٠ دولار كندي'],
    ['جنيه مصري', 'ar', 'GBP', 'بقالة ٥٠ جنيه مصري'],
    ['"cents" in GBP mode', 'en', 'GBP', 'groceries 50 cents'],
    ['cent livres sterling (en, GBP)', 'en', 'GBP', 'cent livres sterling'],
    ['cent livres sterling (fr, GBP)', 'fr', 'GBP', 'courses cent livres sterling'],
    ['pence in USD mode', 'en', 'USD', 'groceries 50 pence'],
    ['pence in EUR mode', 'en', 'EUR', 'groceries 50 pence'],
    ['150 euros as zh in a USD home', 'zh', 'USD', '超市买菜150欧元'],
    ['150欧元 (bare)', 'zh', 'USD', '150欧元'],
    ['euros then dollars (correction without a cue)', 'en', 'USD', '50 euros, 60 dollars'],
    ['euros, no wait, dollars (USD)', 'en', 'USD', '50 euros, no wait, 60 dollars'],
    ['euros, no wait, dollars (EUR)', 'en', 'EUR', '50 euros, no wait, 60 dollars'],
    ['euros, no wait, dollars (GBP)', 'en', 'GBP', '50 euros, no wait, 60 dollars'],
    ['dollars and pounds', 'en', 'USD', 'groceries 50 dollars and 20 pounds'],
    ['mixed home + foreign symbol', 'en', 'USD', 'groceries $50 £20'],
    ['ISO code of another currency', 'en', 'USD', 'groceries 50 cad'],
    ['gbp code in USD', 'en', 'USD', 'groceries gbp 50'],
    ['yen', 'en', 'GBP', 'groceries 500 yen'],
    ['unsupported symbol', 'en', 'USD', 'groceries ¥500'],
  ];
  for (const [label, l, h, t] of clarifies) {
    it(`${h}/${l}: ${label}: ${JSON.stringify(t)} clarifies in every arm`, () => expectClarify(l, t, h));
  }
  it('"50 euros, no wait, 60 dollars" never commits 5000 or 6000 in any home currency', () => {
    for (const h of HOME_CURRENCIES) expectNeverOtherThan('en', '50 euros, no wait, 60 dollars', h, []);
  });
  it('a bare weight phrase never reads as money in any locale/home', () => {
    for (const h of HOME_CURRENCIES) {
      for (const t of ['2 pounds of coffee', '2 lbs of rice 5', '5 pound of apples']) expectNeverOtherThan('en', t, h, []);
      for (const t of ['2 libras de carne', 'una libra de queso 5']) expectNeverOtherThan('es', t, h, []);
      for (const t of ['une livre de beurre 5', 'un livre 20']) expectNeverOtherThan('fr', t, h, []);
    }
  });
  it('the compound GBP markers commit only for a GBP home', () => {
    expect(armA('groceries 20 pounds sterling', 'en', 'GBP')).toMatchObject({ ok: true, amountCents: 2000 });
    expect(armA('courses 20 livres sterling', 'fr', 'GBP')).toMatchObject({ ok: true, amountCents: 2000 });
    expect(armA('supermercado 20 libras esterlinas', 'es', 'GBP')).toMatchObject({ ok: true, amountCents: 2000 });
    for (const h of ['EUR', 'USD'] as const) {
      expectClarify('en', 'groceries 20 pounds sterling', h);
      expectClarify('fr', 'courses 20 livres sterling', h);
    }
  });
  it('GBP minor units: pence/penny/pennies commit only in GBP, "cents" only in EUR/USD', () => {
    expect(armA('groceries 50 pence', 'en', 'GBP')).toMatchObject({ ok: true, amountCents: 50 });
    expect(armA('groceries 1 penny', 'en', 'GBP')).toMatchObject({ ok: true, amountCents: 1 });
    expect(armA('groceries 20 pounds 50 pence', 'en', 'GBP')).toMatchObject({ ok: true, amountCents: 2050 });
    expect(armA('groceries 50 cents', 'en', 'USD')).toMatchObject({ ok: true, amountCents: 50 });
    expect(armA('groceries 50 cents', 'en', 'EUR')).toMatchObject({ ok: true, amountCents: 50 });
    expectClarify('en', 'groceries 20 pounds 50 cents', 'GBP');
    expectClarify('en', 'groceries 20 dollars 50 pence', 'USD');
  });
  it('previously accepted EUR utterances that now clarify: none of the EUR fixtures changed', () => {
    for (const [l, t] of [['en', 'groceries 18.50 euros'], ['fr', 'courses 18,50 euros'], ['zh', '超市买菜18.50欧元'], ['ar', 'بقالة ١٨٫٥٠ يورو']] as const) {
      expect(armA(t, l, 'EUR')).toMatchObject({ ok: true, amountCents: 1850 });
      expect(armA(t, l, 'EUR')).toEqual(l === 'en' ? parseAmountEur(t) : parseLocaleAmountEur(t, l));
    }
  });
});

// ---------------------------------------------------------------- gate marker matrix (extends round 9 to all currencies)
describe('round 9 marker matrix over every currency: the gate accepts a marker iff it is the own-locale HOME marker', () => {
  const words = (h: HomeCurrency, l: SupportedLocale) => ({
    major: [...UNIVERSAL_MARKERS[h].major, ...LOCALE_MARKERS[h][l].major].filter((w) => !/\s|[€$£]/u.test(w)),
    minor: [...UNIVERSAL_MARKERS[h].minor, ...LOCALE_MARKERS[h][l].minor].filter((w) => !/\s/u.test(w)),
  });
  it('every (home, locale, marker of any currency/locale): own home marker is accepted, everything else is foreign', () => {
    let checked = 0;
    for (const home of HOME_CURRENCIES) {
      for (const l of ALL_GATE_LOCALES) {
        const own = words(home, l);
        const ownMajor = new Set(own.major.map((w) => w.normalize('NFKC').toLowerCase()));
        const ownMinor = new Set(own.minor.map((w) => w.normalize('NFKC').toLowerCase()));
        for (const c of HOME_CURRENCIES) {
          for (const L of ALL_GATE_LOCALES) {
            const w = words(c, L);
            for (const [kind, list] of [['major', w.major], ['minor', w.minor]] as const) {
              for (const marker of list) {
                // fr bare "cent(s)" is the number 100: a separate (already covered) rule; han bare chars are structural.
                if (marker === 'cent' || marker === 'cents' || marker === '分' || marker === '欧' || marker === '歐') continue;
                const t = kind === 'major' ? `coffee 5 ${marker}` : `coffee 50 ${marker}`;
                const isOwn = (kind === 'major' ? ownMajor : ownMinor).has(marker.normalize('NFKC').toLowerCase());
                const g = closedWorldAmountGate(t, l, home);
                if (isOwn) {
                  expect(g.why, `own marker ${home}/${l} ${JSON.stringify(t)}`).not.toBe('foreign-marker');
                } else {
                  // never a commit of any amount in either arm
                  expect(g.ok && armA(t, l, home).ok, `foreign marker ${home}/${l} ${JSON.stringify(t)} must not commit`).toBe(false);
                  expectNeverOtherThan(l, t, home, []);
                }
                checked += 1;
              }
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(1500);
  });
  it('universal symbols: only the home symbol is accepted by the gate', () => {
    for (const home of HOME_CURRENCIES) {
      for (const l of ALL_GATE_LOCALES) {
        for (const c of HOME_CURRENCIES) {
          const sym = { EUR: '€', USD: '$', GBP: '£' }[c];
          const g = closedWorldAmountGate(`coffee ${sym}5`, l, home);
          if (c === home) expect(g.why, `${home}/${l} ${sym}`).not.toBe('foreign-marker');
          else expect(g, `${home}/${l} ${sym}`).toMatchObject({ ok: false, why: 'foreign-marker' });
        }
      }
    }
  });
  it('a non-US "$" prefix and country qualifiers are foreign markers even for a USD home', () => {
    for (const t of ['coffee C$5', 'coffee A$5', 'coffee KYD$5', 'coffee 5 Canadian dollars', 'coffee 5 australian dollars']) {
      expect(closedWorldAmountGate(t, 'en', 'USD'), t).toMatchObject({ ok: false, why: 'foreign-marker' });
    }
    expect(closedWorldAmountGate('coffee US$5', 'en', 'USD').ok).toBe(true);
    expect(closedWorldAmountGate('coffee $5', 'en', 'USD').ok).toBe(true);
  });
});

// ---------------------------------------------------------------- copy
describe('voice copy follows the home currency', () => {
  it('Demo chips are spoken in the home currency and decide the same way as the EUR ones', () => {
    for (const h of HOME_CURRENCIES) {
      for (const l of LOCALES) {
        const eur = fixturePhrasesFor(l, 'EUR');
        const own = fixturePhrasesFor(l, h);
        for (const p of own) {
          const co = checkout(p.transcript, l, h);
          const ref = checkout(eur.find((e) => e.id === p.id)!.transcript, l, 'EUR');
          expect(co.decision, `${h} ${l} ${p.id} ${p.transcript}`).toBe(ref.decision);
          if (h !== 'EUR') expect(p.transcript).not.toMatch(/euro|यूरो|欧元|يورو|ইউরো/u);
        }
      }
    }
  });
  it('the clarify prompt names the home currency', () => {
    expect(checkout('groceries', 'en', 'USD').templateText).not.toMatch(/euro/i);
  });
});
