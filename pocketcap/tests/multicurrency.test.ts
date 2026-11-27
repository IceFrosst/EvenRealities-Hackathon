/**
 * Multi-currency Phase 1a: a profile has ONE home currency (EUR | USD | GBP); the engine, the ledger
 * and every contract stay strictly single-currency and throw / refuse CURRENCY_MISMATCH; checkout
 * reads voice amounts in the home currency (pass 1b); formatting and the
 * explanation guard use the home symbol only; persistence keeps and checks the currency.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectSaved, parseSaved, restoreSaved } from '../src/app/persistence.ts';
import { CashLedger } from '../src/cash/index.ts';
import { acceptExplanationText, renderFactsTemplate, runCheckout } from '../src/checkout/index.ts';
import {
  CURRENCY_SYMBOLS,
  ContractValidationError,
  SUPPORTED_CURRENCIES,
  assertSupportedCurrency,
  formatEurCentsPlain,
  formatMoneyPlain,
  snapshotCurrency,
  validateBudgetSnapshot,
  validateCashDraft,
  validateVerdictResult,
  validateWishlistItem,
  type BudgetSnapshot,
  type PurchaseIntent,
  type SupportedCurrency,
} from '../src/contracts/index.ts';
import { SYNTHETIC_HEADPHONES_NO_SCENARIO, SYNTHETIC_SESSION_SNAPSHOT, SYNTHETIC_YES_SCENARIO, evaluatePurchase } from '../src/engine/index.ts';
import { LRI, PDI, formatLocalizedAmount, formatRtlSafeText } from '../src/i18n/index.ts';
import { OnboardingModel, suggestedHomeCurrency } from '../src/onboarding/index.ts';
import { PhoneController, SessionPhonePort, centsToInput, eur, parseMoneyInput } from '../src/phone/index.ts';
import { buildFactsPrompt, systemPromptFor } from '../src/bff/explainService.ts';
import { SyntheticSessionState } from '../src/shell/index.ts';

const retag = (snap: BudgetSnapshot, currency: SupportedCurrency): BudgetSnapshot =>
  validateBudgetSnapshot({ ...structuredClone(snap), currency, accounts: snap.accounts.map((a) => ({ ...a, currency })) });
const intentIn = (base: PurchaseIntent, currency: SupportedCurrency): PurchaseIntent => ({ ...base, currency });
const NOW = '2026-11-24T18:06:00Z';

describe('contracts: SupportedCurrency, symbols and plain formatting', () => {
  it('is the closed 2-decimal set EUR | USD | GBP with one symbol each', () => {
    expect([...SUPPORTED_CURRENCIES]).toEqual(['EUR', 'USD', 'GBP']);
    expect(CURRENCY_SYMBOLS).toEqual({ EUR: '€', USD: '$', GBP: '£' });
    for (const c of SUPPORTED_CURRENCIES) expect(assertSupportedCurrency(c, 'c')).toBe(c);
    for (const bad of ['CHF', 'JPY', 'usd', '', null, 5]) expect(() => assertSupportedCurrency(bad, 'c')).toThrow(ContractValidationError);
  });
  it('formatMoneyPlain uses the symbol and keeps formatEurCentsPlain as a thin EUR wrapper', () => {
    expect(formatMoneyPlain(1850, 'USD')).toBe('$18.50');
    expect(formatMoneyPlain(-5, 'GBP')).toBe('-£0.05');
    expect(formatMoneyPlain(123456, 'EUR')).toBe('€1234.56');
    expect(formatEurCentsPlain(1850)).toBe(formatMoneyPlain(1850, 'EUR'));
    expect(() => formatMoneyPlain(1.5, 'USD')).toThrow(ContractValidationError);
  });
  it('every tagged contract takes any supported currency and refuses others', () => {
    const draft = { schemaVersion: '1', draftId: 'd1', amountCents: 100, currency: 'USD', categoryId: 'dining', locale: 'en', createdAtIso: NOW };
    expect(validateCashDraft(draft).currency).toBe('USD');
    expect(() => validateCashDraft({ ...draft, currency: 'CHF' })).toThrow(ContractValidationError);
    const item = { schemaVersion: '1', itemId: 'w1', amountCents: 100, currency: 'GBP', categoryId: 'dining', locale: 'en', savedAtIso: NOW, sourceVerdict: 'NO', sourceReasonCode: 'NEW_SHORTFALL', recheckCount: 0 };
    expect(validateWishlistItem(item).currency).toBe('GBP');
    expect(() => validateWishlistItem({ ...item, currency: 'JPY' })).toThrow(ContractValidationError);
  });
});

describe('snapshot currency tag and CURRENCY_MISMATCH', () => {
  it('defaults to accounts[0].currency (legacy snapshots are EUR)', () => {
    const raw = structuredClone(SYNTHETIC_SESSION_SNAPSHOT) as Partial<BudgetSnapshot>;
    delete (raw as { currency?: unknown }).currency;
    expect(validateBudgetSnapshot(raw).currency).toBe('EUR');
    expect(snapshotCurrency(retag(SYNTHETIC_SESSION_SNAPSHOT, 'GBP'))).toBe('GBP');
  });
  it('throws CURRENCY_MISMATCH when an account differs from the snapshot currency', () => {
    const snap = structuredClone(SYNTHETIC_SESSION_SNAPSHOT);
    const mixed = { ...snap, accounts: snap.accounts.map((a, i) => (i === 1 ? { ...a, currency: 'USD' } : a)) };
    expect(() => validateBudgetSnapshot(mixed)).toThrow(expect.objectContaining({ code: 'CURRENCY_MISMATCH' }));
    expect(() => validateBudgetSnapshot({ ...snap, currency: 'USD' })).toThrow(expect.objectContaining({ code: 'CURRENCY_MISMATCH' }));
  });
  it('rejects an unsupported snapshot currency', () => {
    expect(() => validateBudgetSnapshot({ ...structuredClone(SYNTHETIC_SESSION_SNAPSHOT), currency: 'CHF' })).toThrow(ContractValidationError);
  });
});

describe('engine: strictly single-currency per evaluation', () => {
  it('throws CURRENCY_MISMATCH for a USD snapshot with an EUR intent (and the other way round)', () => {
    const usd = retag(SYNTHETIC_SESSION_SNAPSHOT, 'USD');
    expect(() => evaluatePurchase(usd, SYNTHETIC_YES_SCENARIO.intent)).toThrow(expect.objectContaining({ code: 'CURRENCY_MISMATCH' }));
    expect(() => evaluatePurchase(SYNTHETIC_SESSION_SNAPSHOT, intentIn(SYNTHETIC_YES_SCENARIO.intent, 'GBP'))).toThrow(expect.objectContaining({ code: 'CURRENCY_MISMATCH' }));
  });
  for (const currency of ['USD', 'GBP'] as const) {
    const sym = CURRENCY_SYMBOLS[currency];
    describe(`${currency} scenarios give the same answers as the EUR ones and carry ${sym}`, () => {
      const snap = retag(SYNTHETIC_SESSION_SNAPSHOT, currency);
      it('NO: goal at risk (150.00 headphones, Laptop goal 100.00 short)', () => {
        const v = evaluatePurchase(snap, intentIn(SYNTHETIC_HEADPHONES_NO_SCENARIO.intent, currency));
        const eurV = evaluatePurchase(SYNTHETIC_SESSION_SNAPSHOT, SYNTHETIC_HEADPHONES_NO_SCENARIO.intent);
        expect(v).toMatchObject({ verdict: 'NO', reasonCode: 'GOAL_AT_RISK', currency });
        expect(v).toEqual({ ...eurV, currency }); // identical arithmetic, only the tag differs
      });
      it('YES: 18.50 groceries within both bounds and the category cap', () => {
        const v = evaluatePurchase(snap, intentIn(SYNTHETIC_YES_SCENARIO.intent, currency));
        expect(v).toMatchObject({ verdict: 'YES', reasonCode: 'WITHIN_SAFE_SPEND', currency });
        expect(v.safeBeforeCents).toBe(5000);
        expect(v.safeAfterCents).toBe(5000 - 1850);
      });
      it('NO: category cap exceeded', () => {
        const capped = validateBudgetSnapshot({
          ...structuredClone(snap),
          accounts: snap.accounts.map((a) => ({ ...a, balanceCents: a.balanceCents + 100000 })),
          categoryCaps: snap.categoryCaps.map((c) => (c.categoryId === 'groceries' ? { ...c, monthlyLimitCents: 10000, spentCents: 9500 } : c)),
        });
        const v = evaluatePurchase(capped, intentIn(SYNTHETIC_YES_SCENARIO.intent, currency));
        expect(v).toMatchObject({ verdict: 'NO', reasonCode: 'CATEGORY_CAP_EXCEEDED', currency });
      });
      it('NO: new shortfall before payday', () => {
        const v = evaluatePurchase(snap, { ...intentIn(SYNTHETIC_YES_SCENARIO.intent, currency), amountCents: 90000 });
        expect(v.verdict).toBe('NO');
        expect(v.currency).toBe(currency);
      });
      it('the verdict, the facts template and the explanation guard speak the home symbol only', () => {
        const out = runCheckoutIn(snap, currency);
        expect(out.facts!.currency).toBe(currency);
        expect(out.templateText).toContain(sym);
        for (const other of SUPPORTED_CURRENCIES.filter((c) => c !== currency)) expect(out.templateText).not.toContain(CURRENCY_SYMBOLS[other]);
        expect(acceptExplanationText(renderFactsTemplate(out.facts!), out.facts!, 'en').ok).toBe(true);
      });
    });
  }
  it('the verdict contract carries its currency tag', () => {
    const v = evaluatePurchase(SYNTHETIC_SESSION_SNAPSHOT, SYNTHETIC_YES_SCENARIO.intent);
    expect(validateVerdictResult({ ...v, currency: 'GBP' }).currency).toBe('GBP');
  });
});

/** Fail-closed voice rule: runs with an amount the EUR parsers can read, against a snapshot of `currency`. */
function runCheckoutIn(snap: BudgetSnapshot, currency: SupportedCurrency) {
  // Build the outcome through the engine directly (the parsers are EUR-only until pass 1b).
  const intent = intentIn(SYNTHETIC_HEADPHONES_NO_SCENARIO.intent, currency);
  const verdict = evaluatePurchase(snap, intent);
  return outcomeOf(snap, intent, verdict);
}
import { outcomeFromVerdict } from '../src/checkout/index.ts';
function outcomeOf(snap: BudgetSnapshot, intent: PurchaseIntent, verdict: ReturnType<typeof evaluatePurchase>) {
  return outcomeFromVerdict({ requestId: 'mc', snapshot: snap, intent, verdict });
}

describe('ledger: CURRENCY_MISMATCH refusal', () => {
  const usd = retag(SYNTHETIC_SESSION_SNAPSHOT, 'USD');
  const mk = (snap: BudgetSnapshot) => new CashLedger(snap, { now: () => NOW });
  const draft = (currency: string) => ({ schemaVersion: '1', draftId: 'd-1', amountCents: 500, currency, categoryId: 'dining', locale: 'en', createdAtIso: NOW });
  it('a USD ledger accepts USD drafts and refuses an EUR draft without staging anything', () => {
    const l = mk(usd);
    expect(l.preview(draft('USD')).ok).toBe(true);
    expect(l.preview(draft('EUR'))).toMatchObject({ ok: false, code: 'CURRENCY_MISMATCH' });
    expect(l.stageDraft(draft('GBP'))).toMatchObject({ ok: false, code: 'CURRENCY_MISMATCH' });
    expect(l.listEntries()).toEqual([]);
  });
  it('projecting another currency snapshot throws CURRENCY_MISMATCH', () => {
    expect(() => mk(usd).projectSnapshot(SYNTHETIC_SESSION_SNAPSHOT)).toThrow(expect.objectContaining({ code: 'CURRENCY_MISMATCH' }));
  });
});

describe('checkout: voice amounts are read in the home currency (pass 1b)', () => {
  const run = (snap: BudgetSnapshot, transcript: string, locale: 'en' | 'es' = 'en') =>
    runCheckout(snap, { transcript, requestId: 'fc', nowIso: NOW, locale });
  for (const currency of ['USD', 'GBP'] as const) {
    const snap = retag(SYNTHETIC_SESSION_SNAPSHOT, currency);
    const mine = currency === 'USD' ? 'dollars' : 'pounds';
    const other = currency === 'USD' ? 'pounds' : 'dollars';
    it(`${currency} home: an unmarked or home-marked amount evaluates in ${currency}`, () => {
      for (const text of ['groceries 20', `groceries 20 ${mine}`, `groceries ${currency === 'USD' ? '$' : '£'}20`]) {
        const out = run(snap, text);
        expect(out.decision, text).not.toBe('CLARIFY');
        expect(out.intent!.currency).toBe(currency);
        expect(out.intent!.amountCents).toBe(2000);
      }
    });
    it(`${currency} home: euro and ${other} markers are CLARIFY / NON_HOME_CURRENCY, never relabelled and never evaluated`, () => {
      for (const text of ['groceries 20 euros', `groceries 20 ${other}`, 'groceries €20']) {
        const out = run(snap, text);
        expect(out.decision, text).toBe('CLARIFY');
        expect(out.clarification).toMatchObject({ source: 'PARSER', reason: 'NON_HOME_CURRENCY' });
        expect(out.verdict).toBeUndefined();
        expect(out.intent).toBeUndefined();
        expect(out.facts).toBeUndefined();
        expect(out.saveForLaterEligible).toBe(false);
      }
    });
    it(`${currency} home: other locales behave the same way`, () => {
      expect(run(snap, 'supermercado 20 euros', 'es').clarification).toMatchObject({ reason: 'NON_HOME_CURRENCY' });
    });
  }
  it('an EUR home is unchanged: the same transcript evaluates', () => {
    const out = run(SYNTHETIC_SESSION_SNAPSHOT, 'groceries 18.50 euros');
    expect(out.decision).toBe('YES');
    expect(out.intent!.currency).toBe('EUR');
  });
  it('checkout.ts builds the intent in exactly one place, in the home currency, with no hard-coded currency', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../src/checkout/checkout.ts'), 'utf8');
    expect(src.match(/validatePurchaseIntent\(\{/g)?.length).toBe(1);
    expect(src).toMatch(/currency: homeCurrency,/);
    expect(src).not.toMatch(/currency: 'EUR',/);
    expect(src).not.toMatch(/PARSER_AMOUNT_CURRENCY/);
  });
});

describe('explanation guard: only the home symbol', () => {
  const facts = (currency: SupportedCurrency) => {
    const snap = retag(SYNTHETIC_SESSION_SNAPSHOT, currency);
    const verdict = evaluatePurchase(snap, intentIn(SYNTHETIC_YES_SCENARIO.intent, currency));
    return outcomeOf(snap, intentIn(SYNTHETIC_YES_SCENARIO.intent, currency), verdict).facts!;
  };
  it('accepts $18.50 for USD facts and rejects €18.50 and £18.50', () => {
    const f = facts('USD');
    expect(acceptExplanationText('$18.50 leaves you $31.50 safe to spend.', f, 'en')).toMatchObject({ ok: true });
    expect(acceptExplanationText('€18.50 leaves you €31.50 safe to spend.', f, 'en').ok).toBe(false);
    expect(acceptExplanationText('£18.50 leaves you £31.50 safe to spend.', f, 'en').ok).toBe(false);
    expect(acceptExplanationText('$18.50 leaves you €31.50 safe to spend.', f, 'en').ok).toBe(false);
  });
  it('GBP facts accept £ only; EUR facts accept € only', () => {
    expect(acceptExplanationText('£18.50 leaves you £31.50.', facts('GBP'), 'en').ok).toBe(true);
    expect(acceptExplanationText('$18.50 leaves you $31.50.', facts('GBP'), 'en').ok).toBe(false);
    expect(acceptExplanationText('€18.50 leaves you €31.50.', facts('EUR'), 'en').ok).toBe(true);
    expect(acceptExplanationText('$18.50 leaves you $31.50.', facts('EUR'), 'en').ok).toBe(false);
  });
  it('still rejects wrong amounts, signs, words and unit glue with the home symbol', () => {
    const f = facts('USD');
    for (const text of ['$18.51 leaves you $31.50.', 'It costs -$18.50.', '$18.50k is a lot.', '18.50 dollars leaves you $31.50.', '$18.50 USD leaves you $31.50.', '$18.5 leaves $31.50.']) {
      expect(acceptExplanationText(text, f, 'en').ok, text).toBe(false);
    }
  });
  it('the explain prompt names the home currency and symbol', () => {
    const f = facts('USD');
    expect(systemPromptFor('USD')).toContain('USD amounts');
    expect(systemPromptFor('USD')).toContain('$12.50');
    expect(systemPromptFor('GBP')).toContain('£12.50');
    const prompt = buildFactsPrompt({ schemaVersion: '1', provider: 'claude', locale: 'en', facts: f } as never);
    expect(prompt).toContain('purchase: $18.50');
    expect(prompt).not.toContain('€');
  });
});

describe('RTL isolation covers $ and £ (and €)', () => {
  it('formatLocalizedAmount isolates in Arabic for every currency and leaves LTR alone', () => {
    expect(formatLocalizedAmount(1850, 'ar', 'USD')).toBe(`${LRI}$18.50${PDI}`);
    expect(formatLocalizedAmount(1850, 'ar', 'GBP')).toBe(`${LRI}£18.50${PDI}`);
    expect(formatLocalizedAmount(1850, 'ar')).toBe(`${LRI}€18.50${PDI}`);
    expect(formatLocalizedAmount(1850, 'en', 'USD')).toBe('$18.50');
  });
  it('formatRtlSafeText wraps $ and £ tokens (and negatives) in Arabic only', () => {
    expect(formatRtlSafeText('الهدف ينقص $12.50 و £3.00 و -€4.00', 'ar')).toBe(`الهدف ينقص ${LRI}$12.50${PDI} و ${LRI}£3.00${PDI} و ${LRI}-€4.00${PDI}`);
    expect(formatRtlSafeText('short $12.50', 'en')).toBe('short $12.50');
  });
});

describe('phone input and display follow the home currency', () => {
  it('parseMoneyInput accepts the home symbol/word only and says the right currency', () => {
    expect(parseMoneyInput('$12.50', 'USD')).toEqual({ ok: true, cents: 1250 });
    expect(parseMoneyInput('12,5 usd', 'USD')).toEqual({ ok: true, cents: 1250 });
    expect(parseMoneyInput('£1 250.00', 'GBP')).toEqual({ ok: true, cents: 125000 });
    expect(parseMoneyInput('€12.50', 'USD').ok).toBe(false);
    expect(parseMoneyInput('$12.50', 'EUR').ok).toBe(false);
    expect(parseMoneyInput('', 'GBP')).toMatchObject({ ok: false, message: expect.stringContaining('pounds') });
    expect(parseMoneyInput('0', 'USD')).toMatchObject({ ok: false, message: expect.stringContaining('$0.00') });
    expect(parseMoneyInput('0', 'USD', { allowZero: true })).toEqual({ ok: true, cents: 0 });
  });
  it('eur() keeps EUR by default and formats other currencies; field text has no symbol', () => {
    expect(eur(1234)).toBe('€12.34');
    expect(eur(1234, 'GBP')).toBe('£12.34');
    expect(centsToInput(1234)).toBe('12.34');
  });
  it('the phone controller logs cash and saves limits in the profile currency, with matching copy', async () => {
    const state = new SyntheticSessionState();
    expect(state.setHomeCurrency('USD').ok).toBe(true);
    const phone = new PhoneController(new SessionPhonePort(state), { now: () => state.nowIso(), newId: () => 'phone-draft-usd-1' });
    await phone.load();
    expect(phone.getState().data!.snapshot.currency).toBe('USD');
    await phone.previewCash({ amountText: '$12.50', categoryId: 'dining' });
    await phone.confirmCash();
    expect(state.cashEntries()[0]).toMatchObject({ amountCents: 1250, currency: 'USD' });
    expect(await phone.saveCategoryCap({ categoryId: 'dining', label: 'Eating out', limitText: '150' })).toBe(true);
    expect(phone.op('cap')).toMatchObject({ kind: 'DONE', message: expect.stringContaining('$150.00') });
    // A euro-marked amount is not the home currency.
    await phone.previewCash({ amountText: '€5', categoryId: 'dining' });
    expect(phone.getState().cash).toMatchObject({ step: 'EDIT', error: { code: 'INVALID_AMOUNT' } });
  });
});

describe('SyntheticSessionState home currency', () => {
  it('re-tags the sample profile consistently and only before anything is logged', async () => {
    const state = new SyntheticSessionState();
    expect(state.homeCurrency()).toBe('EUR');
    expect(state.setHomeCurrency('GBP')).toEqual({ ok: true });
    expect(state.snapshot().currency).toBe('GBP');
    expect(state.snapshot().accounts.every((a) => a.currency === 'GBP')).toBe(true);
    expect(state.describe().description).toContain('£');
    const phone = new PhoneController(new SessionPhonePort(state), { now: () => state.nowIso(), newId: () => 'phone-draft-gbp-1' });
    await phone.load();
    await phone.previewCash({ amountText: '1', categoryId: 'dining' });
    await phone.confirmCash();
    expect(state.canChangeHomeCurrency()).toBe(false);
    expect(state.setHomeCurrency('USD')).toMatchObject({ ok: false, code: 'CURRENCY_LOCKED' });
    expect(state.homeCurrency()).toBe('GBP');
  });
  it('replaceSetup cannot change the currency', () => {
    const state = new SyntheticSessionState();
    expect(state.replaceSetup(retag(state.getSetup(), 'USD'))).toMatchObject({ ok: false, code: 'CURRENCY_MISMATCH' });
  });
});

describe('persistence keeps the currency and rejects a mismatch', () => {
  async function usedIn(currency: SupportedCurrency): Promise<SyntheticSessionState> {
    const state = new SyntheticSessionState();
    expect(state.setHomeCurrency(currency).ok).toBe(true);
    const phone = new PhoneController(new SessionPhonePort(state), { now: () => state.nowIso(), newId: () => `phone-draft-${currency}-1` });
    await phone.load();
    await phone.saveCategoryCap({ categoryId: 'dining', label: 'Eating out', limitText: '150' });
    await phone.previewCash({ amountText: '12.50', categoryId: 'dining' });
    await phone.confirmCash();
    // a NO saved for later, in the home currency
    const snap = state.snapshot();
    const verdict = evaluatePurchase(snap, intentIn({ ...SYNTHETIC_HEADPHONES_NO_SCENARIO.intent, requestedAtIso: state.nowIso() }, currency), { nowIso: state.nowIso() });
    const outcome = outcomeFromVerdict({ requestId: 'wl-1', snapshot: snap, intent: intentIn({ ...SYNTHETIC_HEADPHONES_NO_SCENARIO.intent, requestedAtIso: state.nowIso() }, currency), verdict });
    expect(state.saveToWishlist(outcome, state.nowIso()).status).toBe('SAVED');
    return state;
  }
  for (const currency of ['USD', 'GBP'] as const) {
    it(`${currency}: setup, cash and wishlist round-trip into a fresh (EUR) state`, async () => {
      const used = await usedIn(currency);
      const saved = collectSaved(used, null);
      expect(saved.cash[0]).toMatchObject({ amountCents: 1250, currency });
      const parsed = parseSaved(JSON.stringify(saved))!;
      const fresh = new SyntheticSessionState();
      expect(restoreSaved(fresh, parsed)).toBe(true);
      expect(fresh.homeCurrency()).toBe(currency);
      expect(fresh.snapshot().currency).toBe(currency);
      expect(fresh.cashEntries()[0]).toMatchObject({ amountCents: 1250, currency });
      expect(fresh.listWishlist()[0]).toMatchObject({ currency });
      expect(fresh.cashBalanceCents()).toBe(used.cashBalanceCents());
    });
  }
  it('legacy saved data (no currency anywhere) restores as EUR', async () => {
    const used = await usedIn('EUR');
    const legacy = JSON.parse(JSON.stringify(collectSaved(used, null)));
    delete legacy.setup.currency;
    for (const c of legacy.cash) delete c.currency;
    const parsed = parseSaved(JSON.stringify(legacy))!;
    expect(parsed.cash[0]!.currency).toBe('EUR');
    const fresh = new SyntheticSessionState();
    expect(restoreSaved(fresh, parsed)).toBe(true);
    expect(fresh.homeCurrency()).toBe('EUR');
    expect(fresh.cashEntries()).toHaveLength(1);
  });
  it('a cash entry in another currency than the profile is refused: nothing is restored', async () => {
    const used = await usedIn('USD');
    const bad = JSON.parse(JSON.stringify(collectSaved(used, null)));
    bad.cash[0].currency = 'EUR';
    const fresh = new SyntheticSessionState();
    expect(restoreSaved(fresh, parseSaved(JSON.stringify(bad))!)).toBe(false);
    expect(fresh.homeCurrency()).toBe('EUR');
    expect(fresh.cashEntries()).toEqual([]);
  });
  it('a saved item in another currency than the profile is refused; so is an unsupported cash currency', async () => {
    const used = await usedIn('GBP');
    const badItem = JSON.parse(JSON.stringify(collectSaved(used, null)));
    badItem.saved[0].item.currency = 'EUR';
    expect(restoreSaved(new SyntheticSessionState(), parseSaved(JSON.stringify(badItem))!)).toBe(false);
    const badCash = JSON.parse(JSON.stringify(collectSaved(used, null)));
    badCash.cash[0].currency = 'CHF';
    expect(parseSaved(JSON.stringify(badCash))).toBeNull();
  });
  it('setup in one currency with accounts in another is refused', async () => {
    const used = await usedIn('USD');
    const bad = JSON.parse(JSON.stringify(collectSaved(used, null)));
    bad.setup.accounts[0].currency = 'EUR';
    expect(restoreSaved(new SyntheticSessionState(), parseSaved(JSON.stringify(bad))!)).toBe(false);
  });
});

describe('onboarding: home currency picker model', () => {
  it('defaults to EUR, can be picked, and is locked once the first run is done', () => {
    const m = new OnboardingModel();
    expect(m.homeCurrency).toBe('EUR');
    expect(m.setHomeCurrency('USD')).toBe(true);
    expect(m.summary().homeCurrency).toBe('USD');
    m.skip();
    expect(m.homeCurrencyLocked).toBe(true);
    expect(m.setHomeCurrency('GBP')).toBe(false);
    expect(m.homeCurrency).toBe('USD');
  });
  it('a connected source suggests its currency until the person picks one', () => {
    expect(suggestedHomeCurrency('USD')).toBe('USD');
    expect(suggestedHomeCurrency('USDC')).toBe('USD');
    expect(suggestedHomeCurrency('USDT')).toBe('USD');
    expect(suggestedHomeCurrency('gbp')).toBe('GBP');
    expect(suggestedHomeCurrency('DAI')).toBeNull();
    expect(suggestedHomeCurrency(null)).toBeNull();
    const m = new OnboardingModel();
    expect(m.suggestHomeCurrency('USD')).toBe(true);
    expect(m.homeCurrency).toBe('USD');
    m.setHomeCurrency('GBP');
    expect(m.suggestHomeCurrency('USD')).toBe(false);
    expect(m.homeCurrency).toBe('GBP');
  });
  it('a remembered setup restores its currency and stays locked', () => {
    const m = new OnboardingModel();
    m.restore({ source: 'demo', chain: null, skipped: false, homeCurrency: 'GBP' });
    expect(m.homeCurrency).toBe('GBP');
    expect(m.homeCurrencyLocked).toBe(true);
    expect(m.setHomeCurrency('EUR')).toBe(false);
  });
});
