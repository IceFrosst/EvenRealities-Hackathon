/**
 * M6 integration: the seven-locale parser (src/i18n/checkout) wired into the deterministic
 * checkout core and the glasses checkout session. Every transcript here is SIMULATED text;
 * nothing in this file exercises speech recognition, glyph rendering or a real device.
 */
import { describe, expect, it, vi } from 'vitest';
import { SUPPORTED_LOCALES, type SupportedLocale } from '../src/contracts/index.ts';
import { runCheckout } from '../src/checkout/index.ts';
import { SYNTHETIC_SESSION_SNAPSHOT } from '../src/engine/index.ts';
import { LOCALE_METADATA, LRI, PDI } from '../src/i18n/index.ts';
import { categoryLabel, clarifyLine, verdictShortLine } from '../src/i18n/checkout/index.ts';
import {
  BrowserHarnessBridgeAdapter,
  CHECKOUT_FIXTURE_PHRASES,
  CHECKOUT_FIXTURE_PHRASES_BY_LOCALE,
  MAX_LINE_DISPLAY_UNITS,
  MAX_TEXT_CONTAINER_BYTES,
  PocketCapCheckoutSession,
  PocketCapShellController,
  SYNTHETIC_CLOCK_ISO,
  measureDisplayUnits,
  startCheckoutShell,
} from '../src/shell/index.ts';

const NON_ENGLISH = SUPPORTED_LOCALES.filter((l) => l !== 'en');
const EXPECTED = { yes: 'YES', no: 'NO', clarify: 'CLARIFY' } as const;
/** id -> [amountCents, categoryId] the YES/NO fixture of every locale must resolve to. */
const EXPECTED_PARSE = { yes: [1850, 'groceries'], no: [15000, 'electronics'] } as const;

/** One ambiguous amount per non-English locale, each taken from tests/m6.amount.test.ts. */
const AMBIGUOUS: Record<Exclude<SupportedLocale, 'en'>, string> = {
  zh: '耳机 20.5欧元',
  hi: 'हेडफोन लगभग 20 यूरो',
  es: 'auriculares 20,5 euros',
  ar: 'سماعات حوالي ٢٠ يورو',
  fr: 'casque 18€5',
  bn: 'হেডফোন প্রায় ২০ ইউরো',
};

function phraseOf(locale: SupportedLocale, id: keyof typeof EXPECTED): string {
  const p = CHECKOUT_FIXTURE_PHRASES_BY_LOCALE[locale].find((x) => x.id === id);
  if (!p) throw new Error(`no ${id} fixture for ${locale}`);
  return p.transcript;
}

function check(locale: SupportedLocale, transcript: string) {
  return runCheckout(SYNTHETIC_SESSION_SNAPSHOT, {
    transcript,
    requestId: `m6-${locale}-${transcript.length}`,
    nowIso: SYNTHETIC_CLOCK_ISO,
    locale,
  });
}

async function sessionFor(locale: SupportedLocale) {
  const adapter = new BrowserHarnessBridgeAdapter();
  const shell = new PocketCapShellController({ adapter });
  const session = new PocketCapCheckoutSession(shell);
  await startCheckoutShell(shell, session);
  if (locale !== 'en') await shell.renderSevenScriptSpike(locale);
  return { shell, session };
}

function expectWithinLens(card: { headlineLine: string; reasonLine: string; actionHintLine: string; bannerLine: string; bodyText: string }) {
  for (const line of [card.bannerLine, card.headlineLine, card.reasonLine, card.actionHintLine]) {
    expect(measureDisplayUnits(line), line).toBeLessThanOrEqual(MAX_LINE_DISPLAY_UNITS);
  }
  expect(new TextEncoder().encode(card.bodyText).length).toBeLessThanOrEqual(MAX_TEXT_CONTAINER_BYTES);
  // Nothing was clipped away: the card still has all three body lines.
  expect(card.bodyText.split('\n')).toEqual([card.headlineLine, card.reasonLine, card.actionHintLine]);
}

describe('M6 integration: fixtures per locale', () => {
  it('keeps the English fixture list and offers YES, NO and CLARIFY for every locale', () => {
    expect(CHECKOUT_FIXTURE_PHRASES_BY_LOCALE.en).toBe(CHECKOUT_FIXTURE_PHRASES);
    for (const locale of SUPPORTED_LOCALES) {
      const list = CHECKOUT_FIXTURE_PHRASES_BY_LOCALE[locale];
      expect(list.map((p) => p.id).sort()).toEqual(['clarify', 'no', 'yes']);
      for (const p of list) {
        expect(p.label).toContain(`expect ${EXPECTED[p.id as keyof typeof EXPECTED]}`);
      }
    }
  });

  it.each(SUPPORTED_LOCALES)('%s: every fixture gives its labelled decision with exact cents', (locale) => {
    for (const id of ['yes', 'no'] as const) {
      const out = check(locale, phraseOf(locale, id));
      expect(out.decision, `${locale} ${id}`).toBe(EXPECTED[id]);
      expect(out.locale).toBe(locale);
      expect(out.verdict?.amountCents).toBe(EXPECTED_PARSE[id][0]);
      expect(out.verdict?.categoryId).toBe(EXPECTED_PARSE[id][1]);
      expect(Number.isInteger(out.verdict!.amountCents)).toBe(true);
    }
    const clarify = check(locale, phraseOf(locale, 'clarify'));
    expect(clarify.decision).toBe('CLARIFY');
    expect(clarify.verdict).toBeUndefined();
    expect(clarify.facts).toBeUndefined();
    expect(clarify.clarification).toMatchObject({ source: 'PARSER', reason: 'MISSING_AMOUNT' });
    expect(clarify.saveForLaterEligible).toBe(false);
  });

  it('the same purchase gives the same verdict facts in every locale', () => {
    const en = check('en', phraseOf('en', 'no'));
    for (const locale of NON_ENGLISH) {
      const out = check(locale, phraseOf(locale, 'no'));
      expect(out.verdict?.reasonCode, locale).toBe(en.verdict?.reasonCode);
      expect(out.facts?.safeAfterCents, locale).toBe(en.facts?.safeAfterCents);
    }
  });
});

describe('M6 integration: never guess', () => {
  it.each(NON_ENGLISH)('%s: an ambiguous amount clarifies and produces no number', (locale) => {
    const out = check(locale, AMBIGUOUS[locale]);
    expect(out.decision).toBe('CLARIFY');
    expect(out.clarification).toMatchObject({ source: 'PARSER', reason: 'AMBIGUOUS_AMOUNT' });
    expect(out.verdict).toBeUndefined();
    expect(out.facts).toBeUndefined();
    expect(out.saveForLaterEligible).toBe(false);
  });

  it.each(NON_ENGLISH)('%s: an English phrase still gets an answer for the exact amount (best answer, never ask)', (locale) => {
    const out = check(locale, phraseOf('en', 'no'));
    expect(out.decision).not.toBe('CLARIFY');
    expect(out.verdict?.amountCents).toBe(15000);
  });

  it('an unsupported locale clarifies with UNSUPPORTED_LOCALE', () => {
    const out = check('lt' as never, 'ausinės 150 eurų');
    expect(out.decision).toBe('CLARIFY');
    expect(out.verdict).toBeUndefined();
    expect(out.clarification).toMatchObject({ reason: 'UNSUPPORTED_LOCALE' });
  });
});

describe('M6 integration: glasses session and lens', () => {
  it('English lens output is unchanged', async () => {
    const { shell, session } = await sessionFor('en');
    const clarify = await session.submitTranscript(phraseOf('en', 'clarify'), 'fixture');
    expect(clarify.result).toMatchObject({ decision: 'CLARIFY', locale: 'en' });
    expect(shell.getSnapshot().card).toMatchObject({
      headlineLine: LOCALE_METADATA.en.verdictLabels.CLARIFY,
      reasonLine: 'Say the price, e.g. 40 euros',
      actionHintLine: 'Hold to ask again',
    });
    await session.submitTranscript(phraseOf('en', 'no'), 'fixture');
    expect(shell.getSnapshot().card).toMatchObject({ headlineLine: 'NO · €150.00 · Electronics', actionHintLine: 'Tap: Save for later' });
    await session.submitTranscript(phraseOf('en', 'yes'), 'fixture');
    expect(shell.getSnapshot().card!.headlineLine).toBe('YES · €18.50 · Groceries');
    expect(shell.getSnapshot().card!.reasonLine).toMatch(/^Leaves €\d+\.\d{2} safe$/);
  });

  it('English discretionary category stays identical through save and recheck', async () => {
    const { shell, session } = await sessionFor('en');
    const view = await session.submitTranscript('gift 150 euros');
    expect(view.result).toMatchObject({ decision: 'NO', categoryId: 'discretionary', locale: 'en' });
    expect(shell.getSnapshot().card!.headlineLine).toBe('NO · €150.00 · Discretionary');
    expect((await session.save()).saveStatus).toBe('SAVED');
    expect(shell.getSnapshot().card!.headlineLine).toBe('NO · €150.00 · Discretionary');
    await session.recheck();
    expect(shell.getSnapshot().card!.headlineLine).toBe('NO · €150.00 · Discretionary');
  });

  it('the same phrase valid in two locales never collides in the wishlist', async () => {
    const phrase = 'taxi 150 euros';
    const { shell, session } = await sessionFor('en');
    const en = await session.submitTranscript(phrase);
    expect(en.result).toMatchObject({ decision: 'NO', locale: 'en' });
    expect((await session.save()).saveStatus).toBe('SAVED');

    await shell.renderSevenScriptSpike('fr');
    const fr = await session.submitTranscript(phrase);
    expect(fr.result).toMatchObject({ decision: 'NO', locale: 'fr' });
    expect(fr.saveStatus).toBe('NONE');
    expect(fr.canSave).toBe(true);
    const frSaved = await session.save();
    expect(frSaved.saveStatus).toBe('SAVED');
    expect(frSaved.savedCount).toBe(2);
    expect(frSaved.savedItem!.locale).toBe('fr');

    await shell.renderSevenScriptSpike('en');
    const again = await session.submitTranscript(phrase);
    expect(again.saveStatus).toBe('DUPLICATE');
    expect(again.savedItem!.locale).toBe('en');
    expect(again.savedCount).toBe(2);
  });

  it.each([
    ['fr', 'en first'],
    ['fr', 'fr first'],
    ['es', 'en first'],
  ] as const)('a "|" in an English transcript cannot collide with the %s request id (%s)', async (other, order) => {
    // Pre-fix, "fr|taxi 150 euros" under en hashed the same input as "taxi 150 euros" under fr.
    const plain = 'taxi 150 euros';
    const english = `${other}|${plain}`;
    const { shell, session } = await sessionFor('en');
    const steps = order === 'en first' ? (['en', other] as const) : ([other, 'en'] as const);
    let saved = 0;
    for (const locale of steps) {
      await shell.renderSevenScriptSpike(locale);
      const view = await session.submitTranscript(locale === 'en' ? english : plain);
      if (locale === 'en') {
        // Round 8: "|" is outside the closed-world character whitelist, so the English utterance clarifies (never a wrong YES/NO),
        // and it must not be served the other locale's cached result for the same words.
        expect(view.result, locale).toMatchObject({ decision: 'CLARIFY', locale });
        expect(view.canSave, locale).toBe(false);
        continue;
      }
      expect(view.result, locale).toMatchObject({ decision: 'NO', locale, amountCents: 15000, categoryId: 'transport' });
      expect(view.saveStatus, locale).toBe('NONE');
      expect(view.canSave, locale).toBe(true);
      const after = await session.save();
      saved += 1;
      expect(after.saveStatus, locale).toBe('SAVED');
      expect(after.savedCount).toBe(saved);
      expect(after.savedItem!.locale).toBe(locale);
    }
  });

  it('an invalid runtime locale renders an English clarify card and does not throw', async () => {
    // PocketCapShellController itself throws at boot() for an unsupported locale (meta is
    // undefined), so the session is never reached that way. Smallest reachable seam: boot a
    // normal shell, then make the snapshot the session reads report the invalid locale.
    const { shell, session } = await sessionFor('en');
    const real = shell.getSnapshot.bind(shell);
    vi.spyOn(shell, 'getSnapshot').mockImplementation(() => ({ ...real(), locale: 'lt' as never }));
    const view = await session.submitTranscript('headphones 150 euros');
    expect(view.result).toMatchObject({ decision: 'CLARIFY', amountCents: null });
    expect(view.canSave).toBe(false);
    const card = real().card!;
    expect(card.locale).toBe('en');
    expect(card.headlineLine).toBe(LOCALE_METADATA.en.verdictLabels.CLARIFY);
    expect(card.reasonLine).toBe('Say the price, e.g. 40 euros');
  });

  it.each(NON_ENGLISH)('%s: YES, NO and CLARIFY cards are localized and fit the lens', async (locale) => {
    const { shell, session } = await sessionFor(locale);
    const meta = LOCALE_METADATA[locale];
    for (const id of ['yes', 'no'] as const) {
      const view = await session.submitTranscript(phraseOf(locale, id), 'fixture');
      expect(view.result).toMatchObject({ kind: 'CHECKOUT', decision: EXPECTED[id], locale, amountCents: EXPECTED_PARSE[id][0] });
      const snap = shell.getSnapshot();
      expect(snap.state).toBe('CHECKOUT');
      const card = snap.card!;
      expect(card.locale).toBe(locale);
      expect(card.direction).toBe(meta.direction);
      expect(card.headlineLine.startsWith(`${meta.verdictLabels[EXPECTED[id]]} · `)).toBe(true);
      expect(card.headlineLine.endsWith(` · ${categoryLabel(locale, EXPECTED_PARSE[id][1])}`)).toBe(true);
      expect(card.headlineLine).toContain(id === 'yes' ? '€18.50' : '€150.00');
      expect(card.reasonLine).toBe(verdictShortLine(locale, EXPECTED[id]));
      expectWithinLens(card);
    }
    const view = await session.submitTranscript(phraseOf(locale, 'clarify'), 'fixture');
    expect(view.result).toMatchObject({ decision: 'CLARIFY', locale, amountCents: null });
    expect(view.canSave).toBe(false);
    const card = shell.getSnapshot().card!;
    expect(card.headlineLine).toBe(meta.verdictLabels.CLARIFY);
    expect(card.reasonLine).toBe(clarifyLine(locale, 'MISSING_AMOUNT'));
    expectWithinLens(card);

    const ambiguous = await session.submitTranscript(AMBIGUOUS[locale], 'typed');
    expect(ambiguous.result).toMatchObject({ decision: 'CLARIFY', amountCents: null, amountText: null });
    expect(shell.getSnapshot().card!.reasonLine).toBe(clarifyLine(locale, 'AMBIGUOUS_AMOUNT'));
    expect(shell.getSnapshot().card!.bodyText).not.toMatch(/€/);
    expectWithinLens(shell.getSnapshot().card!);
  });

  it('Arabic: the amount is bidi-isolated on the lens; left-to-right locales are not wrapped', async () => {
    const ar = await sessionFor('ar');
    await ar.session.submitTranscript(phraseOf('ar', 'no'), 'fixture');
    const arCard = ar.shell.getSnapshot().card!;
    expect(arCard.direction).toBe('rtl');
    expect(arCard.headlineLine).toContain(`${LRI}€150.00${PDI}`);

    const fr = await sessionFor('fr');
    await fr.session.submitTranscript(phraseOf('fr', 'no'), 'fixture');
    const frCard = fr.shell.getSnapshot().card!;
    expect(frCard.direction).toBe('ltr');
    expect(frCard.headlineLine).toContain('€150.00');
    expect(frCard.headlineLine).not.toContain(LRI);
  });

  it.each(NON_ENGLISH)('%s: a saved NO keeps its locale and Recheck shows the localized category', async (locale) => {
    const { shell, session } = await sessionFor(locale);
    const no = await session.submitTranscript(phraseOf(locale, 'no'), 'fixture');
    expect(no.canSave).toBe(true);
    const saved = await session.save();
    expect(saved.saveStatus).toBe('SAVED');
    expect(saved.savedItem).toMatchObject({ locale, amountCents: 15000, categoryId: 'electronics', recheckCount: 0 });
    expectWithinLens(shell.getSnapshot().card!);

    const unchanged = await session.recheck();
    expect(unchanged).toMatchObject({ recheckStatus: 'UNCHANGED', result: { kind: 'RECHECK', decision: 'NO', locale } });
    expect(shell.getSnapshot().card!.headlineLine.endsWith(` · ${categoryLabel(locale, 'electronics')}`)).toBe(true);

    session.applySyntheticChange('ADD_CASH');
    const yes = await session.recheck();
    expect(yes).toMatchObject({ recheckStatus: 'RECHECKED', result: { kind: 'RECHECK', decision: 'YES', locale, amountCents: 15000 } });
    expect(yes.savedItem).toMatchObject({ locale, recheckCount: 1, lastRecheckVerdict: 'YES' });
    expect(yes.savedCount).toBe(1);
    const card = shell.getSnapshot().card!;
    expect(card.locale).toBe(locale);
    expect(card.headlineLine.startsWith(`${LOCALE_METADATA[locale].verdictLabels.YES} · `)).toBe(true);
    expect(card.headlineLine.endsWith(` · ${categoryLabel(locale, 'electronics')}`)).toBe(true);
    expectWithinLens(card);
  });

  it('English recheck keeps the English title-case category label', async () => {
    const { shell, session } = await sessionFor('en');
    await session.submitTranscript(phraseOf('en', 'no'), 'fixture');
    await session.save();
    await session.recheck();
    expect(shell.getSnapshot().card!.headlineLine).toBe('NO · €150.00 · Electronics');
  });

  it('switching the shell locale between two checkouts switches parsing and the lens language', async () => {
    const { shell, session } = await sessionFor('es');
    const es = await session.submitTranscript(phraseOf('es', 'yes'), 'fixture');
    expect(es.result).toMatchObject({ decision: 'YES', locale: 'es' });
    expect(shell.getSnapshot().card!.headlineLine).toBe(`${LOCALE_METADATA.es.verdictLabels.YES} · €18.50 · ${categoryLabel('es', 'groceries')}`);

    await shell.renderSevenScriptSpike('zh');
    expect(shell.getSnapshot().locale).toBe('zh');
    // The Spanish phrase parses under zh rules now: exact amount, general category (best answer, never ask).
    const stale = await session.submitTranscript(phraseOf('es', 'yes'), 'fixture');
    expect(stale.result).toMatchObject({ locale: 'zh' });
    const zh = await session.submitTranscript(phraseOf('zh', 'yes'), 'fixture');
    expect(zh.result).toMatchObject({ decision: 'YES', locale: 'zh', amountCents: 1850 });
    expect(shell.getSnapshot().card!.headlineLine).toBe(`${LOCALE_METADATA.zh.verdictLabels.YES} · €18.50 · ${categoryLabel('zh', 'groceries')}`);
  });

  it('the view carries the result locale so the panel can label the English explanation', async () => {
    const fr = await sessionFor('fr');
    const frView = await fr.session.submitTranscript(phraseOf('fr', 'no'), 'fixture');
    expect(frView.result?.locale).toBe('fr');
    const en = await sessionFor('en');
    const enView = await en.session.submitTranscript(phraseOf('en', 'no'), 'fixture');
    expect(enView.result?.locale).toBe('en');
    // The long explanation is the same English verified-facts template for both.
    expect(frView.result?.detailText).toBe(enView.result?.detailText);
  });
});
