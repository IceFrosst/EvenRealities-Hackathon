/**
 * Production UX redesign: which surface the page shows (routing), the phone tab model, the plain
 * display helpers, the Home "safe to spend" figure, and how often sample data is disclosed. Pure and
 * static checks (Node, no DOM); the rendered checks are in tests/browser/*.actions.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_HASH, DEMO_HASH, hashForMode, resolveAppMode } from '../src/app/route.ts';
import { DEMO_SCENARIO_LABELS, fixtureChipLabel } from '../src/app/demoCopy.ts';
import { runCheckout } from '../src/checkout/index.ts';
import { SUPPORTED_LOCALES } from '../src/contracts/index.ts';
import { COPY } from '../src/onboarding/index.ts';
import {
  DECISION_WORDS,
  EXPLANATION_OPTIONS,
  INTERNAL_WORDS,
  NOT_ADVICE,
  PHONE_LIMITATIONS,
  STALE_NOTE,
  aboutLines,
  statusLines,
  PHONE_TABS,
  PLAN_DETAIL,
  PLAN_TITLE,
  SAVED_REASON,
  TAB_LABELS,
  daysText,
  deriveNextBill,
  deriveSafeToSpend,
  displayLabel,
  firstSentence,
  isPhoneTab,
  tabForKey,
} from '../src/phone/index.ts';
import { CHECKOUT_FIXTURE_PHRASES, CHECKOUT_FIXTURE_PHRASES_BY_LOCALE, SyntheticSessionState } from '../src/shell/index.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8');
const stripComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
/** User-facing sentences in a source file: string literals that contain a space and a letter. */
const sentences = (src: string): string[] =>
  [...stripComments(src).matchAll(/'((?:[^'\\\n]|\\.)*)'|`([^`]*)`/g)]
    .map((m) => m[1] ?? m[2] ?? '')
    .filter((t) => / /.test(t) && /[A-Za-z]{2}/.test(t) && !/^[.#[:\w-]+( [.#[:\w-]+)+$/.test(t));

describe('routing: production app vs Demo mode', () => {
  const mode = (search: string, hash: string, browserHarness: boolean) => resolveAppMode({ search, hash, browserHarness });

  it('the Even app WebView (no browser harness) shows the phone app only', () => {
    expect(mode('', '', false)).toBe('app');
    expect(mode('?bench=1', '', false)).toBe('app');
  });

  it('the browser harness opens Demo mode by default', () => {
    expect(mode('', '', true)).toBe('demo');
  });

  it('the Even app WebView NEVER enters Demo mode, whatever the hash or query says', () => {
    for (const search of ['', '?demo=1', '?demo=true', '?demo=0', '?bench=1&demo=1']) {
      for (const hash of ['', DEMO_HASH, '#/DEMO', APP_HASH, '#phone-companion']) {
        expect(mode(search, hash, false), `${search} ${hash}`).toBe('app');
      }
    }
  });

  it('in the browser harness #/demo and ?demo=1 open Demo mode; #/app and ?demo=0 show the app only', () => {
    expect(mode('', DEMO_HASH, true)).toBe('demo');
    expect(mode('?demo=1', '', true)).toBe('demo');
    expect(mode('?demo=true', '', true)).toBe('demo');
    expect(mode('', APP_HASH, true)).toBe('app');
    expect(mode('?demo=0', '', true)).toBe('app');
  });

  it('in the browser harness an explicit hash wins over the query', () => {
    expect(mode('?demo=1', APP_HASH, true)).toBe('app');
    expect(mode('?demo=0', DEMO_HASH, true)).toBe('demo');
    expect(mode('?demo=0', '#/DEMO', true)).toBe('demo');
    expect(mode('?demo=0', '#phone-companion', true)).toBe('app');
  });

  it('the Settings switch and the Exit button write the matching hash (browser harness)', () => {
    expect(hashForMode('demo')).toBe('#/demo');
    expect(hashForMode('app')).toBe('#/app');
    for (const m of ['app', 'demo'] as const) expect(mode('', hashForMode(m), true)).toBe(m);
  });

  it('main.ts offers Demo mode and the sample check only in the browser harness, and builds no Demo DOM otherwise', () => {
    const main = read('src/main.ts');
    // demoMode / sampleCheck are spread in only when browserHarness is true.
    expect(main).toMatch(/\.\.\.\(browserHarness\s*\?\s*\{\s*demoMode: \{[^]*?sampleCheck: startSampleCheck,\s*\}\s*:\s*\{\}\)/);
    expect(main.match(/demoMode: \{/g)?.length).toBe(1);
    // The native WebView returns before any lens / Say / walkthrough element is created.
    const ret = main.indexOf('if (!browserHarness) {');
    expect(ret).toBeGreaterThan(0);
    expect(main.slice(ret, ret + 200)).toMatch(/root\.replaceChildren\(phonePanel\);\s*return;/);
    for (const later of ["testId: 'lens'", 'renderCheckoutPanel(session', "testId: 'walkthrough'", "testId: 'demo-bar'"]) {
      expect(main.indexOf(later), later).toBeGreaterThan(ret);
    }
    // "Go to the phone app" focuses the heading of the screen that is actually showing.
    expect(main).toContain(".pc-firstrun:not([hidden]) h1, .pc-screen:not([hidden]) h1");
  });
});

describe('phone tabs', () => {
  it('bottom nav: Home, Spending, AI chat; Settings is the header gear, still a valid target', () => {
    expect([...PHONE_TABS]).toEqual(['home', 'spending', 'chat']);
    expect(PHONE_TABS.map((t) => TAB_LABELS[t])).toEqual(['Home', 'Spending', 'AI chat']);
    expect(TAB_LABELS.settings).toBe('Settings');
    expect(isPhoneTab('settings')).toBe(true);
    expect(isPhoneTab('chat')).toBe(true);
    expect(isPhoneTab('saved')).toBe(true);
    expect(isPhoneTab('demo')).toBe(false);
  });

  it('arrow, Home and End keys move between tabs and wrap around', () => {
    expect(tabForKey(PHONE_TABS, 'home', 'ArrowRight')).toBe('spending');
    expect(tabForKey(PHONE_TABS, 'spending', 'ArrowRight')).toBe('chat');
    expect(tabForKey(PHONE_TABS, 'home', 'ArrowLeft')).toBe('chat');
    expect(tabForKey(PHONE_TABS, 'chat', 'ArrowRight')).toBe('home');
    expect(tabForKey(PHONE_TABS, 'chat', 'Home')).toBe('home');
    expect(tabForKey(PHONE_TABS, 'spending', 'End')).toBe('chat');
    expect(tabForKey(PHONE_TABS, 'spending', 'Enter')).toBe('spending');
    expect(tabForKey(['month', 'bills'] as const, 'month', 'ArrowRight')).toBe('bills');
  });
});

describe('plain words on the phone', () => {
  it('drops "Synthetic" prefixes and "(Demo)" suffixes from sample names', () => {
    expect(displayLabel('Synthetic Fiber Internet')).toBe('Fiber Internet');
    expect(displayLabel('Synthetic Monthly Rent')).toBe('Monthly Rent');
    expect(displayLabel('Synthetic Checking (Demo)')).toBe('Checking');
    expect(displayLabel('Suggested Streaming Renewal')).toBe('Suggested Streaming Renewal');
    expect(displayLabel('Groceries')).toBe('Groceries');
  });

  it('a verdict card shows one reason: the first sentence of the facts text', () => {
    expect(firstSentence('€150.00 would leave a protected goal €100.00 short. Spendable now: €50.00.')).toBe('€150.00 would leave a protected goal €100.00 short.');
    expect(firstSentence('What is it for? For example groceries.')).toBe('What is it for?');
    expect(firstSentence('No full stop')).toBe('No full stop');
  });

  it('decision words and saved reasons are plain, never codes', () => {
    expect(Object.values(DECISION_WORDS)).toEqual(['Yes', 'No', 'Needs details', 'Needs fresh data']);
    for (const t of Object.values(SAVED_REASON)) expect(t).not.toMatch(/[A-Z]{2,}|_/);
    expect(daysText(0)).toBe('today');
    expect(daysText(1)).toBe('1 day');
    expect(daysText(6)).toBe('6 days');
  });

  it('situation chips name the situation, never the verdict, in every locale', () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const p of CHECKOUT_FIXTURE_PHRASES_BY_LOCALE[locale]) {
        const label = fixtureChipLabel(locale, p.id, p.label);
        expect(label, `${locale} ${p.id}`).not.toMatch(/\b(YES|NO|CLARIFY|REFRESH|expect)\b|\(/);
        expect(label.length).toBeGreaterThan(1);
      }
    }
    expect(CHECKOUT_FIXTURE_PHRASES.map((p) => fixtureChipLabel('en', p.id, p.label))).toEqual(['Headphones, €150', 'Groceries, €18.50', '€35, no item said']);
    for (const t of Object.values(DEMO_SCENARIO_LABELS)) expect(t).not.toMatch(/synthetic|\b(YES|NO)\b/i);
  });
});

describe('Home: safe to spend until payday', () => {
  const safeFromCheckout = (state: SyntheticSessionState): number | undefined =>
    runCheckout(state.snapshot(), { transcript: 'groceries 1 euro', requestId: 'home-figure', nowIso: state.nowIso() }).verdict?.safeBeforeCents;

  it('is the same figure the glasses use ("Spendable now"), and follows the shared state', () => {
    const state = new SyntheticSessionState();
    const boot = deriveSafeToSpend(state.snapshot(), state.nowIso());
    expect(boot.safeCents).toBe(5000);
    expect(boot.safeCents).toBe(safeFromCheckout(state));
    expect(boot.billsToReview).toBe(1);
    expect(boot.daysToPayday).toBeGreaterThan(0);
    state.applySyntheticChange('ADD_BANK_DEPOSIT');
    expect(deriveSafeToSpend(state.snapshot(), state.nowIso()).safeCents).toBe(safeFromCheckout(state));
    expect(deriveSafeToSpend(state.snapshot(), state.nowIso()).safeCents).toBe(25000);
  });

  it('says when the numbers are out of date (same freshness rule as the engine)', () => {
    const state = new SyntheticSessionState();
    expect(deriveSafeToSpend(state.snapshot(), state.nowIso()).isStale).toBe(false);
    state.applySyntheticChange('GO_STALE');
    const stale = deriveSafeToSpend(state.snapshot(), state.nowIso());
    expect(stale.isStale).toBe(true);
    // The glasses refuse to answer on the same data: Home must not look current either.
    const v = runCheckout(state.snapshot(), { transcript: 'groceries 1 euro', requestId: 'stale-home', nowIso: state.nowIso() });
    expect(v.decision).toBe('REFRESH_REQUIRED');
    state.applySyntheticChange('RESET');
    expect(deriveSafeToSpend(state.snapshot(), state.nowIso()).isStale).toBe(false);
    expect(STALE_NOTE).toMatch(/out of date/);
    const view = read('src/phone/view.ts');
    expect(view).toContain('homeStale.hidden = !safe.isStale;');
  });

  it('next bill: the earliest unpaid bill before payday', () => {
    const state = new SyntheticSessionState();
    const next = deriveNextBill(state.snapshot());
    expect(next).toBeDefined();
    expect(next!.state).not.toBe('PAID');
    expect(next!.beforePayday).toBe(true);
    for (const b of state.snapshot().recurringBills) {
      if (b.retiredByDebitId === undefined && Date.parse(b.dueAtIso) <= Date.parse(state.snapshot().nextPaydayIso)) {
        expect(Date.parse(next!.bill.dueAtIso)).toBeLessThanOrEqual(Date.parse(b.dueAtIso));
      }
    }
  });
});

describe('sample data is disclosed once per surface', () => {
  const phoneView = read('src/phone/view.ts');
  const onboardingView = read('src/onboarding/view.ts');
  const main = read('src/main.ts');

  it('Welcome has no sample-data line (the Sample data chip and About this data disclose it)', () => {
    expect(COPY).not.toHaveProperty('welcomeSample');
    expect(onboardingView).not.toContain('welcome-sample-note');
    expect(onboardingView).not.toContain('sample money data');
  });

  it('Home: one plain "Sample data" scope label (no header pill) that opens a short data-status sheet with a Money source shortcut', () => {
    expect(phoneView.match(/'home-scope'/g)?.length).toBe(1);
    expect(phoneView.match(/el\('span', \{ text: 'Sample data' \}\)/g)?.length).toBe(1);
    expect(phoneView).toContain("button('', 'home-scope', () => openStatus(), 'pc-scope')");
    expect(phoneView).not.toContain('pc-chip');
    // The scope label, the eye and the Settings gear (rightmost) share the app bar; the bottom nav is Home, Spending, AI chat.
    expect(phoneView).toContain("el('div', { className: 'pc-appbar-right' }, sampleChip, privacyToggle, settingsBtn)");
    expect(phoneView).toContain("button('Settings', 'tab-settings', () => goTo('settings', false), 'pc-iconbtn')");
    expect(phoneView).toContain("'Chat is unavailable on this server. Nothing is sent.'");
    expect(phoneView).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket/);
    expect(phoneView).toMatch(/function openAbout\(\): void \{\s*openSetting\(aboutDetails\);/);
    expect(phoneView).toContain("'data-status-source'");
    for (const src of [statusLines({ kind: 'sample' }), statusLines({ kind: 'etherfi', sample: false, updated: '14:05' })]) {
      expect(src.length).toBeLessThanOrEqual(3);
      expect(src.join(' ')).toMatch(/Saved on this phone, encrypted with a key that stays on this phone\./);
    }
    expect(statusLines({ kind: 'etherfi', sample: false, updated: '14:05' }).join(' ')).toMatch(/updated 14:05[^]*never saved/);
  });

  it('About this data: the single full description, in plain words; honest about storage; not advice', () => {
    expect(phoneView.match(/PHONE_LIMITATIONS\.map/g)?.length).toBe(1);
    expect(phoneView.match(/'About this data'/g)?.length).toBe(2); // the row title + the sheet shortcut
    expect(PHONE_LIMITATIONS.length).toBeLessThanOrEqual(5);
    for (const line of PHONE_LIMITATIONS) expect(line.length).toBeLessThanOrEqual(100);
    for (const lines of [PHONE_LIMITATIONS, aboutLines({ kind: 'etherfi', sample: false })]) {
      const all = lines.join(' ');
      expect(all).toContain('Saved on this phone, encrypted with a key that stays on this phone.');
      expect(all).not.toMatch(/until you close the app|not encrypted/);
    }
    // Nothing saved: the claim is replaced by one quiet line, never both.
    const unsaved = aboutLines({ kind: 'sample' }, false).join(' ');
    expect(unsaved).toContain("Couldn't save on this phone; changes last until you close the app");
    expect(unsaved).not.toContain('encrypted');
    // "Budget arithmetic only, not financial advice." appears once, in About this data.
    expect(NOT_ADVICE).toBe('Budget arithmetic only, not financial advice.');
    expect(phoneView.match(/NOT_ADVICE/g)?.length).toBe(2); // import + one use
    expect(phoneView).toContain("'reset-app-data'");
    expect(phoneView).toContain("'reset-confirm'");
  });

  it('Welcome frames a budget calculator, not advice, and makes no timing claim', () => {
    expect(COPY.welcomeTitle).toBe('Check purchases against your own budget.');
    expect(COPY.welcomeBody).toMatch(/in a moment\.$/);
    expect(JSON.stringify(COPY)).not.toMatch(/about a second|second opinion/i);
  });

  it('the old repeated disclaimers are gone from the app and the first run', () => {
    for (const src of [phoneView, onboardingView]) {
      expect(src).not.toMatch(/SYNTHETIC · SESSION ONLY|KEYLESS ONLY|What this preview can and cannot do|Physical hardware unverified/);
    }
    // Demo mode keeps exactly one page-level line (plus the lens banner, which is the display contract).
    expect(main.match(/'Sample data\. Nothing is connected\.'/g)?.length).toBe(1);
    expect(main).not.toContain("'status-pill'");
  });

  it('build words never appear in phone app or first-run copy', () => {
    const copy: string[] = [
      ...sentences(phoneView),
      ...sentences(onboardingView),
      ...Object.values(COPY).flatMap((v) => (Array.isArray(v) ? v : [v])),
      ...PHONE_LIMITATIONS,
      ...EXPLANATION_OPTIONS.flatMap((o) => [o.title, o.detail, o.status]),
      PLAN_TITLE,
      PLAN_DETAIL,
      ...Object.values(SAVED_REASON),
      ...Object.values(DECISION_WORDS),
    ];
    expect(copy.length).toBeGreaterThan(60);
    const leaks = copy.filter((t) => INTERNAL_WORDS.some((w) => w.test(t)));
    expect(leaks).toEqual([]);
  });

  it('no parenthetical button labels in the app or first run', () => {
    for (const src of [phoneView, onboardingView]) {
      for (const m of src.matchAll(/(?:button|btn)\('([^']*)'/g)) expect(m[1], m[1]).not.toMatch(/\(/);
    }
    for (const k of ['start', 'next', 'finish', 'skip', 'change', 'robinhoodToWallet'] as const) expect(COPY[k]).not.toMatch(/\(/);
  });

  it('the paid plan appears only in Settings > Explanations, as coming soon', () => {
    expect(PLAN_TITLE).toBe('Two Cents plan · coming soon');
    expect(PLAN_DETAIL).toMatch(/\$2\/month or \$20\/year/);
    expect(phoneView.match(/PLAN_TITLE/g)?.length).toBe(2); // import + one use
    expect(JSON.stringify(COPY)).not.toMatch(/\$\d/);
  });
});
