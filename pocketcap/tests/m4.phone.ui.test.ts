import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PHONE_CSS, PHONE_THEMES, type PhoneTheme } from '../src/phone/styles.ts';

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
    // The only animation is the consent card reveal, and only without a reduced-motion preference.
    expect(PHONE_CSS.match(/animation:/g)?.length).toBe(2);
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

  it('the phone panel host rule paints nothing of its own (no green frame or fill)', () => {
    const rules = [...html.matchAll(/([^{}]*\.phone-panel[^{}]*)\{([^}]*)\}/g)];
    const last = rules.at(-1);
    expect(last?.[2]).toMatch(/border: 0;/);
    expect(last?.[2]).toMatch(/background: none;/);
    expect(html).not.toMatch(/\.checkout, \.phone-panel \{ background/);
  });
});

describe('M4 phone UI structure (view.ts)', () => {
  const view = read('src/phone/view.ts');

  it('keeps every existing test hook', () => {
    const hooks = [
      'phone-root', 'phone-banner', 'harness-notice', 'limitations', 'load-status', 'load-retry',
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
    for (const prefix of ['cash-entry-undo-', 'wish-recheck-', 'wish-result-', 'wish-status-', 'bill-confirm-', 'bill-dismiss-', 'cap-edit-', 'cap-remove-', 'cap-row-', 'summary-']) {
      expect(view, prefix).toContain(`\`${prefix}\${`);
    }
  });

  it('puts settings behind labelled disclosures with a live overview, after the daily sections', () => {
    for (const id of ['settings-caps', 'settings-corrections', 'settings-profile', 'section-settings', 'caps-overview', 'corrections-overview', 'profile-overview']) {
      expect(view).toContain(`'${id}'`);
    }
    // Daily order: cash, month, saved items, bills, then settings.
    const order = ["testId: 'section-cash'", "testId: 'section-summary'", 'wishSection,', "testId: 'section-bills'", "testId: 'section-settings'"].map((s) => view.indexOf(s));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(view).not.toMatch(/'details',\s*\{[^}]*open/);
  });

  it('keeps focus on the page when a used button hides itself', () => {
    expect(view).toMatch(/\(flow\.step === 'POSTED' && !doneBtn\.hidden \? doneBtn : cashHeading\)\.focus/);
    expect(view).toMatch(/if \(hadFocus && actions!\.hidden\) row\.focus/);
    expect(view).toMatch(/if \(hadFocus && undo\.hidden\) row\.focus/);
  });

  it('still shows the synthetic disclaimer on every screen', () => {
    expect(view).toContain("text: 'SYNTHETIC · SESSION ONLY', testId: 'phone-banner'");
    expect(view).toContain('PHONE_LIMITATIONS.map');
  });
});
