/**
 * Scoped styles for the phone companion. The phone is a calm, neutral daily-spending utility and
 * is deliberately NOT styled like the monochrome green G2 lens preview (that palette stays in the
 * host page's `.g2-lens` rules). Colours come from two token sets that follow the system theme:
 * a cool off-white light theme (default) and a graphite dark theme taken from the Two Cents
 * graphite/silver lockup. One ink-blue accent is used for focus, progress and selection; amber,
 * red and a muted green are reserved for meaning (waiting, failed/over limit, YES).
 * Everything is scoped under `.pc-phone`; no external fonts or assets.
 */
export const PHONE_STYLE_ID = 'pocketcap-phone-styles';

export interface PhoneTheme {
  /** App background behind lists and cards. */
  readonly ground: string;
  /** Cards and grouped lists. */
  readonly surface: string;
  /** Inputs and pressed controls. */
  readonly raised: string;
  /** Body text. */
  readonly ink: string;
  /** Secondary text (labels, meta). */
  readonly muted: string;
  /** Decorative dividers only (never the only boundary of a control). */
  readonly rule: string;
  /** Boundary of inputs and secondary buttons (>= 3:1 against surface). */
  readonly controlBorder: string;
  /** Primary button fill and its text. */
  readonly primary: string;
  readonly onPrimary: string;
  readonly primaryHover: string;
  /** Ink-blue accent: focus ring, progress fill, links. */
  readonly accent: string;
  /** Semantic text colours. */
  readonly pending: string;
  readonly fail: string;
  readonly ok: string;
  /** Semantic tints behind notices. */
  readonly pendingBg: string;
  readonly failBg: string;
  /** Progress-bar track. */
  readonly track: string;
}

export const PHONE_THEMES: { readonly light: PhoneTheme; readonly dark: PhoneTheme } = {
  light: {
    ground: '#f2f3f5',
    surface: '#ffffff',
    raised: '#f6f7f9',
    ink: '#1a1c20',
    muted: '#565c66',
    rule: '#e1e4e8',
    controlBorder: '#868c97',
    primary: '#23262d',
    onPrimary: '#ffffff',
    primaryHover: '#363a43',
    accent: '#2f5fb3',
    pending: '#8a5300',
    fail: '#b3261e',
    ok: '#2c6a4f',
    pendingBg: '#fff5e1',
    failBg: '#fdeceb',
    track: '#e3e6ea',
  },
  dark: {
    ground: '#0e0f11',
    surface: '#17181b',
    raised: '#1f2125',
    ink: '#e7e8e4',
    muted: '#a4a8b0',
    rule: '#2a2d33',
    controlBorder: '#6e737d',
    primary: '#e4e6e9',
    onPrimary: '#16171a',
    primaryHover: '#cfd2d7',
    accent: '#8ab4f8',
    pending: '#e9b964',
    fail: '#f2998e',
    ok: '#8cc9ab',
    pendingBg: '#2a2214',
    failBg: '#2c1a19',
    track: '#2a2d33',
  },
};

const kebab = (k: string): string => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const themeVars = (t: PhoneTheme): string =>
  Object.entries(t)
    .map(([k, v]) => `--pc-${kebab(k)}: ${v};`)
    .join(' ');

export const PHONE_CSS = `
.pc-phone {
  ${themeVars(PHONE_THEMES.light)}
  color-scheme: light;
  box-sizing: border-box;
  width: 100%;
  max-width: 620px;
  margin: 0 auto;
  padding: 20px 16px 24px;
  border-radius: 20px;
  background: var(--pc-ground);
  color: var(--pc-ink);
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif;
  font-size: 16px;
  line-height: 1.45;
  display: flex;
  flex-direction: column;
  gap: 24px;
  min-width: 0;
  -webkit-font-smoothing: antialiased;
}
@media (prefers-color-scheme: dark) {
  .pc-phone { ${themeVars(PHONE_THEMES.dark)} color-scheme: dark; }
}
.pc-phone *, .pc-phone *::before, .pc-phone *::after { box-sizing: border-box; }
.pc-phone [hidden] { display: none !important; }
.pc-phone h1, .pc-phone h2, .pc-phone h3 { margin: 0; color: var(--pc-ink); letter-spacing: -0.01em; }
.pc-phone h2 { font-size: 19px; font-weight: 650; line-height: 1.25; }
.pc-phone h3 { font-size: 15px; font-weight: 600; }
.pc-phone p { margin: 0; }
.pc-phone ::placeholder { color: var(--pc-muted); opacity: 0.8; }

/* Header: product name, one sentence, and the always-visible synthetic pill. */
.pc-phone .pc-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 8px 12px; }
.pc-phone .pc-head-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1 1 220px; }
.pc-phone .pc-head h2 { font-size: 22px; font-weight: 700; letter-spacing: -0.02em; }
.pc-phone .pc-sub { color: var(--pc-muted); font-size: 15px; }
.pc-phone .pc-banner {
  font-size: 12px; font-weight: 600; letter-spacing: 0.02em; color: var(--pc-muted);
  border: 1px solid var(--pc-control-border); border-radius: 999px; padding: 4px 10px; white-space: nowrap;
}
.pc-phone .pc-harness {
  border-radius: 12px; padding: 10px 12px; color: var(--pc-pending); background: var(--pc-pending-bg); font-size: 14px;
}
.pc-phone .pc-loadrow:has(> .pc-status:empty):has(> button[hidden]) { display: none; }

/* Disclosures: limitations and settings open in place; summary rows are full 48px targets. */
.pc-phone details { min-width: 0; }
.pc-phone summary {
  cursor: pointer; list-style: none; min-height: 48px; display: flex; align-items: center; gap: 12px;
  padding: 8px 14px; border-radius: 12px; -webkit-tap-highlight-color: transparent;
}
.pc-phone summary::-webkit-details-marker { display: none; }
.pc-phone summary::after {
  content: ''; flex: 0 0 auto; width: 8px; height: 8px; margin-left: auto;
  border-right: 2px solid var(--pc-muted); border-bottom: 2px solid var(--pc-muted);
  transform: translateY(-2px) rotate(45deg); transition: transform 160ms ease;
}
.pc-phone details[open] > summary::after { transform: translateY(2px) rotate(-135deg); }
.pc-phone summary:hover { background: var(--pc-raised); }
.pc-phone details.pc-limits { background: var(--pc-surface); border: 1px solid var(--pc-rule); border-radius: 12px; }
.pc-phone details.pc-limits summary { font-size: 14px; font-weight: 500; color: var(--pc-muted); }
.pc-phone details.pc-limits ul { margin: 0; padding: 0 16px 12px 32px; color: var(--pc-muted); font-size: 14px; }
.pc-phone details.pc-limits li + li { margin-top: 6px; }

.pc-phone section.pc-section { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.pc-phone .pc-section-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 2px 12px; padding: 0 2px; }
.pc-phone .pc-note { color: var(--pc-muted); font-size: 14px; overflow-wrap: anywhere; padding: 0 2px; }
.pc-phone .pc-money { font-variant-numeric: tabular-nums; white-space: nowrap; }
.pc-phone .pc-label { color: var(--pc-muted); font-size: 14px; font-weight: 500; }
.pc-phone .pc-big { font-size: 40px; font-weight: 650; letter-spacing: -0.03em; line-height: 1.1; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }

/* Forms and controls. */
.pc-phone form, .pc-phone .pc-row { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; min-width: 0; }
.pc-phone form.pc-stack { flex-direction: column; align-items: stretch; }
.pc-phone form.pc-stack > button { align-self: flex-start; }
.pc-phone label.pc-field { display: flex; flex-direction: column; gap: 6px; flex: 1 1 140px; min-width: 0; font-size: 14px; font-weight: 500; color: var(--pc-muted); }
.pc-phone input, .pc-phone select {
  width: 100%; min-width: 0; min-height: 48px; font-size: 17px; padding: 10px 12px;
  background: var(--pc-raised); color: var(--pc-ink); border: 1px solid var(--pc-control-border); border-radius: 10px;
  font-family: inherit; font-variant-numeric: tabular-nums;
  transition: border-color 120ms ease, background-color 120ms ease;
}
.pc-phone input:disabled, .pc-phone select:disabled { color: var(--pc-muted); cursor: not-allowed; }
.pc-phone input[readonly] { color: var(--pc-muted); border-style: dashed; }
.pc-phone input:focus-visible, .pc-phone select:focus-visible { border-color: var(--pc-accent); }
.pc-phone button {
  min-height: 44px; padding: 10px 16px; font-size: 15px; font-weight: 550; font-family: inherit; line-height: 1.25;
  background: var(--pc-surface); color: var(--pc-ink); border: 1px solid var(--pc-control-border); border-radius: 10px;
  cursor: pointer; max-width: 100%; white-space: normal; overflow-wrap: anywhere;
  -webkit-tap-highlight-color: transparent; touch-action: manipulation;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}
.pc-phone button:hover { background: var(--pc-raised); }
.pc-phone button:active { background: var(--pc-track); }
.pc-phone button.pc-primary { min-height: 48px; background: var(--pc-primary); color: var(--pc-on-primary); border-color: var(--pc-primary); font-weight: 650; }
.pc-phone button.pc-primary:hover { background: var(--pc-primary-hover); border-color: var(--pc-primary-hover); }
.pc-phone button.pc-quiet { background: transparent; border-color: transparent; color: var(--pc-muted); padding-left: 12px; padding-right: 12px; }
.pc-phone button.pc-quiet:hover { background: var(--pc-raised); color: var(--pc-ink); }
.pc-phone button[aria-disabled='true'],
.pc-phone button.pc-primary[aria-disabled='true'] {
  background: var(--pc-raised); color: var(--pc-muted); border-color: var(--pc-rule); border-style: dashed; cursor: not-allowed;
}
.pc-phone :focus-visible { outline: 3px solid var(--pc-accent); outline-offset: 2px; }
.pc-phone summary:focus-visible { outline-offset: -3px; }
/* Programmatic focus targets (card title, section heading, decided rows): ring only for keyboard users. */
.pc-phone [tabindex='-1']:focus { outline: none; }
.pc-phone [tabindex='-1']:focus-visible { outline: 3px solid var(--pc-accent); outline-offset: 4px; border-radius: 6px; }

/* Operation status lines. */
.pc-phone [data-op-state='PENDING'] { color: var(--pc-pending); }
.pc-phone [data-op-state='FAILED'] { color: var(--pc-fail); }
.pc-phone [data-op-state='DONE'] { color: var(--pc-ink); }
.pc-phone .pc-status { font-size: 14px; min-height: 0; overflow-wrap: anywhere; }
.pc-phone .pc-status:empty { display: none; }
.pc-phone .pc-error { color: var(--pc-fail); font-size: 14px; font-weight: 500; overflow-wrap: anywhere; }
.pc-phone .pc-error:empty { display: none; }

/* Log cash: the one emphasised card. */
.pc-phone .pc-cash-card {
  background: var(--pc-surface); border: 1px solid var(--pc-rule); border-radius: 18px; padding: 18px 16px 16px;
  display: flex; flex-direction: column; gap: 16px; min-width: 0;
  box-shadow: 0 1px 2px rgba(17, 19, 23, 0.06), 0 6px 20px rgba(17, 19, 23, 0.05);
}
.pc-phone .pc-balance { display: flex; flex-direction: column; gap: 2px; }
.pc-phone .pc-cash-form > button { flex: 1 1 100%; }
.pc-phone .pc-consent {
  border: 2px solid var(--pc-accent); border-radius: 14px; padding: 14px; display: flex; flex-direction: column; gap: 8px;
  background: var(--pc-raised);
}
.pc-phone .pc-consent[data-step='EDIT'] { display: none; }
.pc-phone .pc-consent[data-step='PREVIEW_PENDING'], .pc-phone .pc-consent[data-step='CONFIRM_PENDING'] { border-color: var(--pc-pending); border-style: dashed; }
.pc-phone .pc-consent[data-step='POSTED'] { border-color: var(--pc-control-border); border-width: 1px; }
.pc-phone .pc-consent h3 { font-size: 18px; line-height: 1.3; }
.pc-phone .pc-consent .pc-change { font-variant-numeric: tabular-nums; font-weight: 550; }
.pc-phone .pc-consent .pc-note { padding: 0; }
.pc-phone .pc-consent .pc-actions { margin-top: 4px; }
@media (prefers-reduced-motion: no-preference) {
  .pc-phone .pc-consent:not([data-step='EDIT']) { animation: pc-reveal 160ms ease-out; }
}
@keyframes pc-reveal { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }

/* Grouped lists: one surface per list, hairlines between rows. */
.pc-phone ul.pc-list {
  list-style: none; margin: 0; padding: 0 14px; display: flex; flex-direction: column;
  background: var(--pc-surface); border: 1px solid var(--pc-rule); border-radius: 14px;
}
.pc-phone ul.pc-list:empty { display: none; }
.pc-phone ul.pc-list > li {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px;
  padding: 12px 0; border-bottom: 1px solid var(--pc-rule); min-width: 0;
}
.pc-phone ul.pc-list > li:last-child { border-bottom: 0; }
.pc-phone .pc-item { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1 1 120px; }
.pc-phone section.pc-section > h3 { margin-top: 8px; padding: 0 2px; }
.pc-phone .pc-item-title { font-weight: 600; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.pc-phone .pc-item-meta { color: var(--pc-muted); font-size: 14px; overflow-wrap: anywhere; }
.pc-phone .pc-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.pc-phone .pc-tag { font-size: 14px; color: var(--pc-muted); }
.pc-phone li[data-state='SUGGESTED'] .pc-tag { color: var(--pc-pending); font-weight: 550; }
.pc-phone li[data-status='UNDONE'] .pc-item-title { text-decoration: line-through; color: var(--pc-muted); }
.pc-phone .pc-empty {
  color: var(--pc-muted); font-size: 14px; padding: 14px; border: 1px dashed var(--pc-rule); border-radius: 14px;
}

/* Saved-item answers keep their meaning colour (phone-scoped, independent of the host page). */
.pc-phone li[data-decision] { --pc-decision: var(--pc-muted); }
.pc-phone li[data-decision='YES'] { --pc-decision: var(--pc-ok); }
.pc-phone li[data-decision='NO'] { --pc-decision: var(--pc-fail); }
.pc-phone li[data-decision='CLARIFY'], .pc-phone li[data-decision='REFRESH_REQUIRED'] { --pc-decision: var(--pc-pending); }
.pc-phone li[data-decision] [data-testid^='wish-result-'] { color: var(--pc-decision); font-weight: 550; }

/* Monthly summary: one bar per category, measured against its own limit. */
.pc-phone .pc-lead { font-size: 17px; font-weight: 550; padding: 0 2px; font-variant-numeric: tabular-nums; }
.pc-phone .pc-bars {
  list-style: none; margin: 0; padding: 14px; display: flex; flex-direction: column; gap: 14px;
  background: var(--pc-surface); border: 1px solid var(--pc-rule); border-radius: 14px;
}
.pc-phone .pc-bars:empty { display: none; }
.pc-phone .pc-bar-head { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 12px; font-size: 15px; }
.pc-phone .pc-bar-head .pc-money { color: var(--pc-muted); font-size: 14px; }
.pc-phone .pc-bar-track { height: 6px; border-radius: 999px; background: var(--pc-track); overflow: hidden; margin-top: 6px; }
.pc-phone .pc-bar-fill { height: 100%; border-radius: 999px; background: var(--pc-accent); }
.pc-phone li[data-over='true'] .pc-bar-fill { background: var(--pc-fail); }
.pc-phone li[data-over='true'] .pc-over { color: var(--pc-fail); font-weight: 550; }

/* Settings: three quiet disclosures; their content opens in place. */
.pc-phone .pc-settings { display: flex; flex-direction: column; gap: 10px; }
.pc-phone details.pc-disclosure { background: var(--pc-surface); border: 1px solid var(--pc-rule); border-radius: 14px; }
.pc-phone details.pc-disclosure > summary { min-height: 56px; }
.pc-phone .pc-summary-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.pc-phone .pc-summary-title { font-weight: 600; font-size: 16px; overflow-wrap: anywhere; }
.pc-phone .pc-summary-meta { color: var(--pc-muted); font-size: 14px; overflow-wrap: anywhere; }
.pc-phone .pc-disclosure-body { display: flex; flex-direction: column; gap: 12px; padding: 4px 14px 16px; border-top: 1px solid var(--pc-rule); padding-top: 14px; min-width: 0; }
.pc-phone .pc-disclosure-body ul.pc-list { border-color: var(--pc-rule); background: var(--pc-raised); }

@media (max-width: 480px) {
  .pc-phone { padding: 16px 12px 20px; gap: 20px; border-radius: 16px; }
  .pc-phone .pc-big { font-size: 36px; }
  .pc-phone .pc-cash-card { padding: 16px 14px 14px; }
  .pc-phone .pc-actions.pc-wide { width: 100%; }
  .pc-phone .pc-actions.pc-wide button { flex: 1 1 auto; }
  .pc-phone form.pc-stack > button { align-self: stretch; }
}
@media (prefers-reduced-motion: reduce) {
  .pc-phone *, .pc-phone *::before, .pc-phone *::after { transition-duration: 0.01ms !important; animation: none !important; }
}
`;
