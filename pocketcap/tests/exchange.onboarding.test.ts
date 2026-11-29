/**
 * The crypto card / exchange path of the first run and Settings: copy, the one grouped source card, the picker step,
 * the connect step's content (what it reads, three read-only steps, beta note, Bybit region + bybit.eu note), the data
 * labels ("Live · <Provider>", About this data) and the model. The rendered walk is tests/browser/exchanges.actions.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { OnboardingModel } from '../src/onboarding/index.ts';
import { BETA_NOTE, EXCHANGE_COPY, PROVIDER_CHOICES, PROVIDER_COPY, isExchangeChoice } from '../src/onboarding/exchangeCopy.ts';
import { aboutLines, aboutMetaText, profileNoteText, sourceChipText, statusLines } from '../src/phone/messages.ts';

const view = fs.readFileSync(path.resolve(import.meta.dirname, '../src/onboarding/view.ts'), 'utf8');

describe('copy', () => {
  it('lists ether.fi, Bitpanda Card, Coinbase (beta) and Bybit Card (beta) behind one group card', () => {
    expect(PROVIDER_CHOICES).toEqual(['etherfi', 'bitpanda', 'coinbase', 'bybit']);
    expect(EXCHANGE_COPY.groupLabel).toBe('Crypto card or exchange');
    expect(PROVIDER_COPY.bitpanda.label).toBe('Bitpanda Card');
    expect(PROVIDER_COPY.coinbase).toMatchObject({ label: 'Coinbase', beta: true });
    expect(PROVIDER_COPY.bybit).toMatchObject({ label: 'Bybit Card', beta: true });
    expect(PROVIDER_COPY.bitpanda.beta).toBe(false);
    expect(BETA_NOTE).toBe('beta: not yet tested with a real account');
  });
  it('each provider says what it reads in one sentence and gives three short steps to a READ-ONLY key', () => {
    for (const id of PROVIDER_CHOICES) {
      const c = PROVIDER_COPY[id];
      expect(c.reads.split(/[.!?](\s|$)/).filter((x) => x.trim()).length, id).toBeLessThanOrEqual(2);
      expect(c.steps).toHaveLength(3);
      for (const step of c.steps) expect(step.length, step).toBeLessThanOrEqual(100);
    }
    for (const id of ['bitpanda', 'coinbase', 'bybit'] as const) expect(PROVIDER_COPY[id].steps.join(' ')).toMatch(/read-only|View permission only|Read-Only/i);
    expect(PROVIDER_COPY.bybit.steps.join(' ')).toMatch(/Withdraw/);
  });
  it('Bybit asks for a region and warns about bybit.eu', () => {
    expect(EXCHANGE_COPY.bybitEuNote).toBe('If you use bybit.eu and see an error, your account may not allow personal API keys.');
    expect(EXCHANGE_COPY.regionEu).toContain('bybit.eu');
    expect(EXCHANGE_COPY.regionGlobal).toContain('bybit.com');
  });
  it('isExchangeChoice only accepts the three key-based providers', () => {
    expect(['bitpanda', 'coinbase', 'bybit'].every(isExchangeChoice)).toBe(true);
    expect(['etherfi', 'wallet', 'demo', 'exchange', undefined].some(isExchangeChoice)).toBe(false);
  });
});

describe('model', () => {
  it('holds the group choice until a provider is picked, and remembers provider choices', () => {
    const m = new OnboardingModel();
    m.setSource('exchange');
    expect(m.summary().source).toBe('exchange');
    m.setSource('coinbase');
    expect(m.summary().source).toBe('coinbase');
    const r = new OnboardingModel();
    r.restore({ source: 'bybit', chain: null, skipped: false });
    expect(r.summary()).toMatchObject({ source: 'bybit', step: 'done' });
  });
  it('the start-up currency is a default, not a choice: a connected source may still suggest one', () => {
    const m = new OnboardingModel();
    m.initHomeCurrency('EUR');
    expect(m.suggestHomeCurrency('USD')).toBe(true);
    expect(m.homeCurrency).toBe('USD');
    const chosen = new OnboardingModel();
    chosen.setHomeCurrency('GBP');
    expect(chosen.suggestHomeCurrency('USD')).toBe(false);
  });
});

describe('first-run view', () => {
  it('has a provider step between Money source and Connect, one decision per screen', () => {
    expect(view).toContain("'currency', 'goal', 'limits', 'source', 'provider', 'connect', 'tip', 'plan'");
    expect(view).toContain("'exchange-connect'");
    expect(view).toContain("'exchange-panel'");
    expect(view).toContain("'exchange-bybit-note'");
    expect(view).toContain('exchange-region-${id}');
  });
  it('the typed secrets are wiped when handed over and never rendered back (masked input types)', () => {
    expect(view).toMatch(/wipeSecrets\(\);\s*void exchange!\.connect\(handed\)/);
    expect(view).toContain("kind === 'password' ? 'password' : 'text'");
    expect(view).not.toMatch(/innerHTML|insertAdjacentHTML/);
  });
});

describe('data labels', () => {
  const src = { kind: 'exchange', provider: 'coinbase', updated: '14:05', spending: true } as const;
  it('the header pill says "Live · <Provider>"', () => {
    expect(sourceChipText({ kind: 'exchange', provider: 'bitpanda' })).toBe('Live · Bitpanda');
    expect(sourceChipText(src)).toBe('Live · Coinbase');
    expect(sourceChipText({ kind: 'exchange', provider: 'bybit' })).toBe('Live · Bybit');
  });
  it('About this data and the Your-data sheet say which parts are real, what counts, and that nothing goes to an AI', () => {
    const about = aboutLines(src).join(' ');
    expect(about).toMatch(/Coinbase account/);
    expect(about).toMatch(/Other crypto is not counted/);
    expect(about).toMatch(/Only settled card purchases count/);
    expect(about).toMatch(/pending ones are shown but not counted/);
    expect(about).toMatch(/Bills, payday, goals and limits are still a sample/);
    expect(about).toMatch(/never saved/);
    expect(about).toMatch(/Keys and account identifiers never go to an AI/);
    expect(about).toMatch(/AI chat sends more, such as recent spending, only after you allow it/);
    expect(about).toMatch(/beta: not yet tested with a real account/);
    expect(aboutLines({ kind: 'exchange', provider: 'bitpanda' }).join(' ')).not.toMatch(/beta/);
    expect(statusLines(src).join(' ')).toMatch(/updated 14:05[^]*never saved/);
    expect(aboutMetaText(src)).toBe('Live balance and card spending · Coinbase');
    expect(profileNoteText(src)).toMatch(/comes from Coinbase and can’t be edited/);
  });
  it('without a saved copy the encryption claim is not made', () => {
    expect(aboutLines(src, false).join(' ')).toContain("Couldn't save on this phone");
    expect(aboutLines(src, true).join(' ')).toContain('encrypted');
  });
});
