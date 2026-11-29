import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PHONE_CATEGORY_TONES, PHONE_CSS, PHONE_MATERIAL, PHONE_THEMES, type PhoneTheme } from '../src/phone/styles.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8');

function rgb(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`not a 6-digit hex colour: ${hex}`);
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
/** Green-dominant: the green channel clearly above both red and blue (the old phosphor palette). */
const greenish = (hex: string): boolean => {
  const [r, g, b] = rgb(hex);
  return g - Math.max(r, b) > 24;
};

describe.each(Object.entries(PHONE_THEMES) as Array<[string, PhoneTheme]>)('M4 phone UI tokens: %s theme', (_name, t) => {
  it.each([
    ['ink on ground', t.ink, t.ground],
    ['ink on surface', t.ink, t.surface],
    ['ink on raised', t.ink, t.raised],
    ['muted on ground', t.muted, t.ground],
    ['muted on surface', t.muted, t.surface],
    ['muted on raised', t.muted, t.raised],
    ['primary button text', t.onPrimary, t.primary],
    ['primary button hover text', t.onPrimary, t.primaryHover],
    ['pending on surface', t.pending, t.surface],
    ['pending on its tint', t.pending, t.pendingBg],
    ['fail on surface', t.fail, t.surface],
    ['fail on raised', t.fail, t.raised],
    ['ok on surface', t.ok, t.surface],
  ])('text contrast %s >= 4.5:1', (_label, fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ['focus ring on ground', t.accent, t.ground],
    ['focus ring on surface', t.accent, t.surface],
    ['focus ring on raised', t.accent, t.raised],
    ['control border on surface', t.controlBorder, t.surface],
    ['control border on raised', t.controlBorder, t.raised],
    ['progress fill on track', t.accent, t.track],
  ])('non-text contrast %s >= 3:1', (_label, fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(3);
  });

  it('neutral/ink-blue palette: nothing but the YES colour is green', () => {
    const green = Object.entries(t)
      .filter(([k]) => k !== 'ok')
      .filter(([, v]) => greenish(v))
      .map(([k]) => k);
    expect(green).toEqual([]);
  });
});

describe.each(['light', 'dark'] as const)('Redesign category tones: %s theme', (mode) => {
  const tones = PHONE_CATEGORY_TONES[mode];
  const theme = PHONE_THEMES[mode];

  it.each(Object.entries(tones))('%s badge contrast >= 3:1 (fg on bg and fg on surface)', (_id, pair) => {
    expect(contrast(pair.fg, pair.bg)).toBeGreaterThanOrEqual(3);
    expect(contrast(pair.fg, theme.surface)).toBeGreaterThanOrEqual(3);
  });

  it('no category tone is green-dominant (YES keeps sole ownership of green)', () => {
    const bad = Object.entries(tones)
      .filter(([, pair]) => greenish(pair.fg) || greenish(pair.bg))
      .map(([id]) => id);
    expect(bad).toEqual([]);
  });
});

describe('Redesign struck graphite hero material tokens', () => {
  it('hero ink and muted text meet WCAG AA on both top and bottom tile gradients', () => {
    for (const bg of [PHONE_MATERIAL.tileTop, PHONE_MATERIAL.tileBottom]) {
      expect(contrast(PHONE_MATERIAL.tileInk, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(PHONE_MATERIAL.tileMuted, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('M4 phone UI stylesheet', () => {
  it('follows the system theme and declares the matching native color-scheme', () => {
    expect(PHONE_CSS).toMatch(/\.pc-phone \{[^}]*color-scheme: light;/);
    expect(PHONE_CSS).toMatch(/@media \(prefers-color-scheme: dark\) \{\s*\.pc-phone \{[^}]*color-scheme: dark;/);
    for (const v of Object.values(PHONE_THEMES.dark)) expect(PHONE_CSS).toContain(v);
  });

  it('honours reduced motion and keeps motion modest', () => {
    expect(PHONE_CSS).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[^]*transition-duration: 0\.01ms !important; animation: none !important;/);
    const durations = [...PHONE_CSS.matchAll(/(\d+)ms/g)].map((m) => Number(m[1]));
    expect(Math.max(...durations)).toBeLessThanOrEqual(200);
    // The only animations answer an action (result card reveal, a sheet, the logged toast, an onboarding step change), and only
    // without a reduced-motion preference; the reduced-motion block turns everything off.
    expect(PHONE_CSS.match(/animation:/g)?.length).toBe(6); // incl. the toast card opting out of the reveal
    expect(PHONE_CSS).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{[^}]*\}\s*\.pc-phone \.pc-sheet:not\(\[hidden\]\) \{ animation: pc-sheet-in/);
    expect(PHONE_CSS).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{\s*\.pc-phone \.pc-consent/);
  });

  it('uses no external fonts or assets', () => {
    for (const banned of ['@import', 'url(', '@font-face', 'http:', 'https:']) expect(PHONE_CSS).not.toContain(banned);
  });

  it('keeps every control at least 44px tall and shows a 3px keyboard focus ring', () => {
    const minHeight = (selector: RegExp): number => {
      const rule = new RegExp(`${selector.source}[^}]*min-height: (\\d+)px`).exec(PHONE_CSS);
      return Number(rule?.[1] ?? 0);
    };
    expect(minHeight(/\.pc-phone button \{/)).toBeGreaterThanOrEqual(44);
    expect(minHeight(/\.pc-phone input, \.pc-phone select \{/)).toBeGreaterThanOrEqual(44);
    expect(minHeight(/\.pc-phone summary \{/)).toBeGreaterThanOrEqual(44);
    expect(PHONE_CSS).toContain('.pc-phone :focus-visible { outline: 3px solid var(--pc-accent);');
  });

  it('never carries the lens palette: no hard-coded colours outside the tokens', () => {
    const outsideTokens = PHONE_CSS.replace(/--pc-[a-z-]+: #[0-9a-f]{6};/gi, '');
    expect(outsideTokens.match(/#[0-9a-f]{3,8}\b/gi) ?? []).toEqual([]);
    for (const lens of ['#7dff9b', '#041106', '#2c6e38', '#49b864', '#59c973', '#0b0f0c', '#2d6a3e', '#d7f5dc']) {
      expect(PHONE_CSS.toLowerCase()).not.toContain(lens);
    }
  });

  it('colours saved-item answers from phone tokens, not the host page decision colours', () => {
    expect(PHONE_CSS).toContain(".pc-phone li[data-decision='YES'] { --pc-decision: var(--pc-ok); }");
    expect(PHONE_CSS).toContain(".pc-phone li[data-decision='NO'] { --pc-decision: var(--pc-fail); }");
    expect(PHONE_CSS).not.toMatch(/var\(--decision/);
  });
});

describe('M4 phone UI host separation (index.html)', () => {
  const html = read('index.html');

  it('the G2 lens preview stays intentionally monochrome green', () => {
    expect(html).toMatch(/\.g2-lens \{[^}]*color: #7dff9b;/);
  });

  it('the phone panel host rules paint nothing of their own (no green frame or fill)', () => {
    const rules = [...html.matchAll(/([^{}]*\.phone-panel[^{}]*)\{([^}]*)\}/g)];
    expect(rules.length).toBeGreaterThan(0);
    const own = rules.find((r) => r[1]!.trim() === '.phone-panel');
    expect(own?.[2]).toMatch(/border: 0;/);
    expect(own?.[2]).toMatch(/background: none;/);
    for (const r of rules) {
      expect(r[2], r[1]).not.toMatch(/(background|border)(-color)?: (?!none|0)/);
    }
    expect(html).not.toMatch(/\.checkout, \.phone-panel \{ background/);
  });
});

describe('M4 phone UI structure (view.ts)', () => {
  const view = read('src/phone/view.ts');

  it('keeps every existing test hook', () => {
    const hooks = [
      'phone-root', 'home-scope', 'harness-notice', 'limitations', 'load-status', 'load-retry',
      'home-heading', 'home-safe', 'home-payday', 'home-goal', 'home-saved', 'home-nudge-toggle', 'renewals-review', 'renewals-sheet', 'home-next-bill',
      'home-log-cash', 'section-home', 'cash-sheet', 'cash-sheet-close', 'cash-sheet-scrim', 'tabbar',
      'home-stale', 'home-next-bill-row', 'cash-impact', 'cash-impact-after', 'cash-toast', 'data-status-sheet',
      'data-status-lines', 'data-status-close', 'data-status-source', 'data-status-about', 'tab-spending-badge',
      'about-not-advice', 'reset-app-data', 'reset-confirm', 'reset-cancel', 'reset-confirm-panel', 'reset-block',
      'spending-tabs', 'bills-payday', 'money-source', 'source-overview', 'section-source', 'settings-source',
      'section-explain', 'settings-explain', 'plan-managed', 'plan-managed-status', 'section-about', 'section-demo',
      'settings-demo-toggle',
      'cash-balance', 'cash-amount', 'cash-category', 'cash-preview', 'cash-form', 'cash-error',
      'cash-flow-title', 'cash-flow-change', 'cash-flow-note', 'cash-flow-error', 'cash-confirm', 'cash-cancel',
      'cash-undo', 'cash-done', 'cash-flow', 'cash-entries', 'cash-entries-empty', 'section-cash',
      'wishlist', 'wishlist-empty', 'section-wishlist', 'summary-total', 'summary', 'section-summary',
      'bills', 'section-bills', 'caps', 'cap-select', 'cap-label', 'cap-limit', 'cap-save', 'cap-status', 'cap-form',
      'section-caps', 'corrections', 'corrections-empty', 'corr-phrase', 'corr-category', 'corr-add', 'corr-status',
      'corr-form', 'section-corrections', 'profile-bank', 'profile-cash', 'profile-payday', 'profile-goal-name',
      'profile-goal-target', 'profile-goal-saved', 'profile-save', 'profile-status', 'profile-form', 'profile-mode',
      'section-profile',
    ];
    for (const h of hooks) expect(view, h).toMatch(new RegExp(`'${h}'`));
    // Empty-state next steps: a sample check (browser preview) or how to ask on the glasses.
    expect(view).toContain('`${prefix}-try`');
    expect(view).toContain('`${prefix}-howto`');
    for (const prefix of ['settings-group-', 'cash-entry-undo-', 'wish-recheck-', 'wish-result-', 'wish-status-', 'renewal-confirm-', 'renewal-dismiss-', 'cap-edit-', 'cap-remove-', 'cap-row-', 'summary-', 'screen-', 'tab-', 'spending-', 'panel-']) {
      expect(view, prefix).toContain(`\`${prefix}\${`);
    }
  });

  it('bottom nav (Home, Spending, AI chat) with Settings as the header gear; Saved for later is a Home action; renewals are decided in a sheet', () => {
    expect(view).toContain('screens.append(homeScreen, spendingScreen, chatScreen, settingsScreen);');
    expect(view).not.toContain('answerCard');
    expect(view).not.toContain('home-review');
    expect(view).not.toContain('Make it yours');
    expect(view).toContain("'Personalize your experience'");
    expect(view).toContain("el('nav', { className: 'pc-tabbar', testId: 'tabbar', attrs: { 'aria-label': 'Main' } })");
    expect(view).toContain("if (t === tab) b.setAttribute('aria-current', 'page');");
    expect(view).toContain("const b = t === 'settings' ? settingsBtn : tabButtons.get(t)!;");
    expect(view).toContain("attrs: { role: 'tablist', 'aria-label': 'Spending view' }");
    expect(view).toContain("v === 'month' ? summarySection : billsSection");
    // Home keeps the budget hero before the quick actions, Saved panel and next bill.
    expect(view).toMatch(/screen\(\s*'home',[^;]*homeHeading,\s*homeSafe,\s*homePayday,[^;]*homeHeroFooter,[^;]*homeGoal,[^;]*\),\s*homeQuick,\s*savedPanel,[^;]*homeNextBill,\s*\)/);
    expect(view).toContain("const homeQuick = el('div', { className: 'pc-quick', testId: 'home-quick' }, homeCheck, logCashBtn, homeSavedBtn);");
    expect(view).toContain("button('Log cash', 'home-log-cash', () => openSheet(), 'pc-primary pc-block')");
    expect(view).not.toContain('pc-fab');
    expect(PHONE_CSS).not.toMatch(/pc-fab/);
  });

  it('Log cash is a short bottom sheet: live impact, one explicit Log button, then an Undo toast; app inert behind it', () => {
    expect(view).toContain("attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'pc-h-cash' }");
    expect(view).toMatch(/testId: 'section-cash'[^;]*cashForm,\s*cashFormError,\s*sheetConsentSlot,/);
    // The impact line sits under the amount, inside the form, before the one primary button.
    expect(view).toMatch(/moneyField\('Amount', cashAmount\),\s*field\('Category', cashCategory\),\s*cashImpact,[^;]*cashPreviewBtn,\s*\)/);
    // Nothing is logged on typing: the only path to confirmCash is the submit of that button.
    expect(view.match(/controller\.confirmCash\(\)/g)?.length).toBe(2); // logEntry + the retry button
    expect(view).toMatch(/cashForm\.addEventListener\('submit'[^]*?void logEntry\(\);/);
    expect(view).toContain("const cashToast = el('div', { className: 'pc-toast', testId: 'cash-toast'");
    expect(view).toContain('grabber(() => closeSheet())');
    // The logged-cash history lives on Spending > Month, not in the sheet.
    expect(view).toMatch(/testId: 'section-summary'[^;]*'Cash you logged'[^;]*cashEntriesEmpty,\s*cashEntries,/);
    expect(view).toContain("if (on) n.setAttribute('inert', '');");
    expect(view).toContain("if (e.key === 'Escape' && !e.defaultPrevented)");
  });

  it('puts settings behind labelled rows with a live overview, in the agreed order', () => {
    for (const id of ['settings-source', 'settings-caps', 'settings-corrections', 'settings-profile', 'settings-explain', 'limitations', 'section-settings', 'caps-overview', 'corrections-overview', 'profile-overview']) {
      expect(view).toContain(`'${id}'`);
    }
    expect(view).toContain("group('money', 'Your money', sourceSection, capsSection, ...(noteHooks ? [noteSection] : []), corrSection),");
    expect(view).toContain("group('explain', 'AI', explainSection, purchaseLabel, purchaseNoteLabel),");
    expect(view).toContain("group('preview', 'Preview', profileSection, demoSection),");
    expect(view).toContain("group('about', 'About', aboutSection),");
    expect(view).not.toContain("'Phrases'");
    for (const title of ["'Money source'", "'Categories & limits'", "'Voice shortcuts'", "'Sample profile'", "'AI mode'", "'About this data'", "'Demo mode'"]) {
      expect(view).toContain(title);
    }
    expect(view).not.toMatch(/'details',\s*\{[^}]*open/);
  });

  it('keeps focus on the page when a used button hides itself', () => {
    expect(view).toMatch(/\(flow\.step === 'POSTED' && !doneBtn\.hidden \? doneBtn : !sheet\.hidden \? cashHeading : logCashBtn\)\.focus/);
    expect(view).toMatch(/if \(hadFocus && undo\.hidden\) row\.focus/);
  });

  it('discloses sample data once: a plain scope label in the app bar that opens a short "Your data" sheet', () => {
    expect(view).toContain("const sampleChip = button('', 'home-scope', () => openStatus(), 'pc-scope');");
    expect(view).toMatch(/button\('Money source', 'data-status-source', \(\) => \{\s*closeStatus\(false\);\s*openSetting\(sourceDetails\);/);
    expect(view).toContain("sampleChip.append(el('span', { text: 'Sample data' }));");
    expect(view.match(/PHONE_LIMITATIONS\.map/g)?.length).toBe(1);
    expect(view).not.toMatch(/SYNTHETIC|What this preview can and cannot do/);
  });

  it('no dashed outlines for disabled, pending, read-only or empty states', () => {
    expect(PHONE_CSS).not.toMatch(/dashed/);
  });
});

describe('owner UI cleanup: removed texts stay removed', () => {
  const read = (f: string): string => fs.readFileSync(path.join(import.meta.dirname, '..', f), 'utf8');
  it('no goal-protected line, demo placeholder card text or Demo mode badge', () => {
    const view = read('src/phone/view.ts');
    const main = read('src/main.ts');
    const index = read('index.html');
    expect(view).not.toContain('Protected: answers never spend what this goal needs.');
    expect(main).not.toContain('No result yet');
    expect(main).not.toContain('Pick a situation or type one above.');
    expect(main).not.toContain("text: 'Demo mode'");
    expect(index).not.toContain('.demo-label');
  });
  it('nothing is covered by floating chrome: Log cash is inline and every screen clears the tab bar', () => {
    const css = read('src/phone/styles.ts');
    // Tab bar: 12px from the bottom + 66px pill; every screen keeps at least a 30px margin above it.
    const m = css.match(/\.pc-phone \.pc-screens \{[^}]*padding: \d+px \d+px calc\((\d+)px \+ env\(safe-area-inset-bottom/);
    expect(Number(m?.[1])).toBeGreaterThanOrEqual(108);
    // No per-tab override can shrink it, and no floating Log cash button.
    expect(css).not.toMatch(/\[data-tab='\w+'\] \.pc-screens \{ padding-bottom/);
    expect(css).not.toMatch(/pc-fab/);
  });
});

it('lets the long wallet data chip shrink and wrap without pushing appbar controls off-screen', () => {
  const css = read('src/phone/styles.ts');
  expect(css).toContain('.pc-phone .pc-appbar-right { flex: 1 1 0;');
  expect(css).toMatch(/\.pc-phone button\.pc-scope \{[^}]*flex: 0 1 auto;[^}]*white-space: normal; overflow-wrap: anywhere;/);
});
