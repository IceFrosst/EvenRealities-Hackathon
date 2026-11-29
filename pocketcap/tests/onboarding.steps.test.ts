/**
 * Static checks for the stepped first run (one decision per screen): Welcome -> Home currency ->
 * Goal -> Limits -> Money source -> Provider / Connect (ether.fi, exchange or wallet only) -> glasses tip.
 * The live, rendered walk of every path is in tests/browser/onboarding.actions.mjs, etherfi.actions.mjs and shell-ui.actions.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { COPY, OnboardingModel } from '../src/onboarding/index.ts';
import { EXCHANGE_COPY } from '../src/onboarding/exchangeCopy.ts';
import { PHONE_CSS } from '../src/phone/styles.ts';

const root = path.resolve(import.meta.dirname, '..');
const view = fs.readFileSync(path.join(root, 'src/onboarding/view.ts'), 'utf8');
const main = fs.readFileSync(path.join(root, 'src/main.ts'), 'utf8');
/** The source text of one `const name = (...) => { ... };` step builder in view.ts. */
const block = (start: string, end: string): string => {
  const i = view.indexOf(start);
  const j = view.indexOf(end, i + start.length);
  expect(i, start).toBeGreaterThanOrEqual(0);
  expect(j, end).toBeGreaterThan(i);
  return view.slice(i, j);
};
const welcomeStep = block('const welcome = (): HTMLElement =>', '/** Step: where answers come from.');
const sourceStep = block('const source = (): HTMLElement =>', 'const provider = (): HTMLElement =>');
const providerStep = block('const provider = (): HTMLElement =>', 'const connect = (): HTMLElement =>');
const connectStep = block('const connect = (): HTMLElement =>', 'const currency = (): HTMLElement =>');
const currencyStep = block('const currency = (): HTMLElement =>', 'const guide = (');
const summary = block('const renderSummary = (): void =>', 'const back = (): void =>');

describe('first run: one decision per step', () => {
  it('has a data-step for every screen, with Connect only on the ether.fi and wallet paths and plan always last', () => {
    expect(view).toContain("type Screen = 'welcome' | 'currency' | 'goal' | 'limits' | 'source' | 'provider' | 'connect' | 'tip' | 'plan';");
    expect(view).toContain('host.dataset.step = screen;');
    expect(view).toContain("host.dataset.step = 'done';");
    expect(view).toContain("const needsConnect = (): boolean => model.source === 'wallet' || inGroup();");
    // Welcome starts on Home currency, Money source + Connect sit near the end before tip -> mandatory plan.
    expect(welcomeStep).toContain("go('currency')");
    expect(currencyStep).toContain("go('goal')");
    expect(sourceStep).toContain("if (inGroup()) go('provider');");
    expect(sourceStep).toContain("else if (model.source === 'wallet') go('connect');");
    expect(sourceStep).toContain("else if (model.next()) go('tip');");
    expect(connectStep).toContain("go('tip')");
    // The four crypto card / exchange options sit behind ONE source card and a picker step; plan is always last.
    expect(view).toContain("['currency', 'goal', 'limits', 'source', 'provider', 'connect', 'tip', 'plan']");
    expect(view).toContain("['currency', 'goal', 'limits', 'source', 'connect', 'tip', 'plan']");
    expect(view).toContain("['currency', 'goal', 'limits', 'source', 'tip', 'plan']");
    expect(view).toContain("if (screen !== 'plan') top.append(btn(COPY.skip, 'onboarding-skip', 'ob-quiet', skip));");
    expect(view).not.toContain('plan-skip');
    expect(view).toContain("go('plan');");
  });

  it('Goal and Limits are separate, optional steps, each with a Not now action', () => {
    const goalStep = block('const goal = (): HTMLElement =>', 'const limits = (): HTMLElement =>');
    const limitsStep = block('const limits = (): HTMLElement =>', 'const planStep = (): HTMLElement =>');
    for (const id of ["'ob-payday'", '`ob-goal-${key}`', "'ob-goal-add'", '`ob-goal-remove-${position + 1}`', "'ob-month-error'", "'onboarding-goal-skip'"]) expect(goalStep).toContain(id);
    for (const id of ['`ob-limit-${r.categoryId}`', "'ob-limits-error'", "'ob-limits-toggle'", "'onboarding-limits-skip'", 'Set hard limits by category']) expect(limitsStep).toContain(id);
    // The category list exists only while the box is checked; unchecked never saves typed values.
    expect(limitsStep).toContain('if (limitsOn) {');
    expect(limitsStep).toContain('const entries = limitsOn');
    expect(goalStep).not.toContain('limits-fields');
    expect(limitsStep).not.toContain('ob-goal-');
    // Rows are validated and saved as one batch by the writer; Not now skips without saving.
    expect(goalStep).toContain('options.onPaydayGoal?.(');
    expect(limitsStep).toContain('entries.length > 0 && options.onLimits ? options.onLimits(entries) : null');
    expect(limitsStep).toContain("go('source')");
    expect(COPY.notNow).toBe('Not now');
  });

  it('every onboarding text input shows an example as a native placeholder and keeps a visible label', () => {
    expect(COPY.goalNamePlaceholder).toBe('e.g. New laptop');
    expect(COPY.goalAmountPlaceholder).toBe('e.g. 600');
    expect(COPY.limitPlaceholderGroceries).toBe('e.g. 300');
    expect(view).toContain("i.setAttribute('placeholder', placeholder);");
    expect(view).toContain("l.append(document.createTextNode(label));");
    // Fields start empty (placeholder, not prefilled values).
    expect(view).toContain("goalName: '', goalTargetText: ''");
    expect(view).toContain("limitsDraft = {};");
    expect(view).toContain("inp.setAttribute('placeholder', 'Public address');");
  });

  it('the removed onboarding lines are gone', () => {
    expect(view).not.toContain('You can change this later in Settings.');
    expect(view).not.toContain("'demo-note'");
    expect(JSON.stringify(COPY)).not.toContain('You can change this later in Settings.');
    expect(JSON.stringify(COPY)).not.toContain('sample money data');
  });

  it('progress shows the real number of steps for the chosen path and stays decorative', () => {
    expect(view).toContain("const dots = el('div', 'ob-dots', undefined, 'onboarding-progress');");
    expect(view).toContain("dots.setAttribute('aria-hidden', 'true');");
    expect(view).toContain('dots.dataset.total = String(steps.length);');
    expect(view).toContain('for (let n = 1; n <= steps.length; n += 1)');
  });

  it('Money source asks only for the source: no currency, no connect panel, no Robinhood row', () => {
    for (const id of ['source-demo', 'source-exchange', 'source-wallet']) expect(sourceStep).toContain(id);
    for (const id of ['provider-${id}', 'provider-error']) expect(providerStep).toContain(id);
    expect(sourceStep).not.toContain('source-etherfi');
    expect(sourceStep).toContain('foot(nextButton())');
    expect(sourceStep).not.toMatch(/currency-|HOME_CURRENCIES|HomeCurrency|etherfiPanel|walletPanel|robinhood-|robinhoodGuide|guide\(/i);
    expect(sourceStep).not.toContain('etherfi-connect');
  });

  it('Connect holds the ether.fi panel or the wallet network + address, and one primary button', () => {
    expect(connectStep).toContain('walletPanel()');
    expect(connectStep).toContain('etherfiPanel(st, connected)');
    expect(connectStep).toContain("'etherfi-connect'");
    // Connected: Continue replaces Connect; before that, Connect is the step's one primary button.
    expect(connectStep).toMatch(/if \(connected\) f\.append\(foot\(nextButton\(\)\)\);/);
    expect(connectStep).not.toMatch(/HOME_CURRENCIES|currency-picker/);
  });

  it('Home currency is its own step: EUR/USD/GBP cards, one sentence, the ether.fi default, one small Reset line', () => {
    for (const id of ["'currency-picker'", '`currency-${c.id}`', "'currency-note'", "'currency-lede'", "'currency-from-source'"]) expect(currencyStep).toContain(id);
    expect(currencyStep).toContain('suggestedHomeCurrency(st.sourceCurrency)');
    expect(COPY.currencyBody.split(/[.!?](\s|$)/).filter((x) => x.trim()).length).toBe(1);
    // The first run carries no Reset note; only a finished (locked) profile explains it.
    expect(currencyStep).toContain('model.homeCurrencyLocked ? [');
    expect(COPY.currencyLocked).toMatch(/Reset app data in Settings\.$/);
    expect(COPY.tipBody).toBe('Touch the pad on the arm or your Even ring, then say what it is and the price.');
  });

  it('source cards carry one short line each', () => {
    for (const line of [COPY.demoNote, COPY.etherfiDetail, COPY.walletDetail, EXCHANGE_COPY.groupDetail]) expect(line.length).toBeLessThanOrEqual(45);
  });

  it('the Robinhood "Soon" row moved to Settings > Money source', () => {
    for (const id of ["'source-robinhood'", "'robinhood-guide'", "'robinhood-status'", "'robinhood-to-wallet'", "'money-source-more'"]) {
      expect(summary, id).toContain(id);
      expect(view.indexOf(id)).toBe(view.lastIndexOf(id));
    }
  });

  it('each step moves focus to its heading; ether.fi returns to its Connect step', () => {
    expect(view).toMatch(/const go = \(next: Screen\): void => \{\s*screen = next;\s*focusAfter = 'onboarding-heading';/);
    expect(view).toContain("let screen: Screen = options.startAtPlan ? 'plan' : options.startAtSource ? (needsConnect() ? 'connect' : 'source') : 'welcome';");
    expect(main).toContain('if (returning) {');
    expect(main).toContain("onboardingModel.setSource('etherfi');");
    expect(main).toContain('startAtSource: returning,');
  });

  it('the model stays on step 1 until Money source / Connect moves on to the glasses tip, and Skip still completes the first run', () => {
    const m = new OnboardingModel();
    m.setSource('wallet');
    expect(m.step).toBe(1);
    m.skip();
    expect(m.summary()).toMatchObject({ step: 'done', source: 'demo', skipped: true });
    expect(m.homeCurrencyLocked).toBe(true);
  });
});

describe('first run styles', () => {
  const rule = (selector: string): string => {
    const i = PHONE_CSS.indexOf(`${selector} {`);
    expect(i, selector).toBeGreaterThanOrEqual(0);
    return PHONE_CSS.slice(i, PHONE_CSS.indexOf('}', i));
  };

  it('the primary button is pinned to the bottom of each step', () => {
    expect(rule('.pc-phone .onboarding .ob-body > .ob-foot')).toMatch(/position: sticky; bottom: 0;/);
    expect(rule('.pc-phone .onboarding .ob-foot button.primary')).toMatch(/min-height: 52px/);
  });

  it('cards and rows stay at least 44px tall', () => {
    expect(rule('.pc-phone .onboarding .ob-option-compact')).toMatch(/min-height: 56px/);
    expect(rule('.pc-phone .onboarding .ob-choice')).toMatch(/min-height: 48px/);
  });

  it('the step transition exists only when motion is welcome', () => {
    const i = PHONE_CSS.indexOf('.ob-enter');
    const media = PHONE_CSS.lastIndexOf('@media (prefers-reduced-motion: no-preference)', i);
    expect(media).toBeGreaterThanOrEqual(0);
    expect(PHONE_CSS.slice(media, i)).not.toContain('}\n}');
    expect(PHONE_CSS.match(/\.ob-enter/g)?.length).toBe(1);
    expect(PHONE_CSS).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.pc-phone \*, \.pc-phone \*::before, \.pc-phone \*::after \{ transition-duration: 0\.01ms !important; animation: none !important; \}/);
  });
});

it('locks wallet identity while reading and restores chain picker focus on dismissal', () => {
  expect(view).toContain('inp.disabled = walletBusy');
  expect(view).toContain('choose.disabled = walletBusy');
  expect(view).toContain("chainPicker = false; focusAfter = 'choose-chain'; render();");
  expect(view).toContain("focusAfter = errors.chain ? 'choose-chain' : 'wallet-address'");
});
