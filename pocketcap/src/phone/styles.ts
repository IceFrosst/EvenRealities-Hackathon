/**
 * Scoped styles for the phone app. The phone is a calm, neutral daily-spending utility and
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
  position: relative;
  width: 100%;
  min-height: 100%;
  flex: 1 0 auto;
  margin: 0;
  background: var(--pc-ground);
  color: var(--pc-ink);
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif;
  font-size: 16px;
  line-height: 1.45;
  display: flex;
  flex-direction: column;
  min-width: 0;
  -webkit-font-smoothing: antialiased;
}
@media (prefers-color-scheme: dark) {
  .pc-phone { ${themeVars(PHONE_THEMES.dark)} color-scheme: dark; }
}
.pc-phone *, .pc-phone *::before, .pc-phone *::after { box-sizing: border-box; }
.pc-phone [hidden] { display: none !important; }
.pc-phone .visually-hidden {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden;
  clip: rect(0 0 0 0); white-space: nowrap; border: 0;
}
/* Type scale: 28 screen title / 18 card title / 16 body / 14 meta; one hero figure on Home. */
.pc-phone h1, .pc-phone h2, .pc-phone h3 { margin: 0; color: var(--pc-ink); letter-spacing: -0.01em; }
.pc-phone h1 { font-size: 28px; font-weight: 700; line-height: 1.15; letter-spacing: -0.02em; }
.pc-phone h2 { font-size: 18px; font-weight: 650; line-height: 1.3; }
.pc-phone h3 { font-size: 16px; font-weight: 600; line-height: 1.35; }
.pc-phone p { margin: 0; }
.pc-phone ::placeholder { color: var(--pc-muted); opacity: 1; }

/* App bar: compact brand and the one quiet "Sample data" disclosure. */
.pc-phone .pc-appbar {
  position: sticky; top: 0; z-index: 2; display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 6px max(16px, calc((100% - 560px) / 2 + 16px)) 6px max(20px, calc((100% - 560px) / 2 + 20px)); background: var(--pc-ground);
}
.pc-phone .pc-brand { display: flex; align-items: center; gap: 8px; min-width: 0; }
.pc-phone .pc-brand-icon { width: 28px; height: 28px; border-radius: 7px; flex: 0 0 auto; }
.pc-phone .pc-brand-name { font-size: 17px; font-weight: 650; letter-spacing: -0.015em; white-space: nowrap; }
.pc-phone button.pc-chip {
  min-height: 44px; padding: 0 4px; background: transparent; border: 0; color: var(--pc-muted); font-size: 13px; font-weight: 600;
}
.pc-phone button.pc-chip > span {
  display: inline-flex; align-items: center; min-height: 28px; padding: 0 12px; border-radius: 999px;
  background: var(--pc-surface); border: 1px solid var(--pc-rule); line-height: 1.2;
}
/* The longest pill ("Live balance and card spending · ether.fi") wraps to two lines inside its own rounded box. */
.pc-phone button.pc-chip { min-width: 0; text-align: center; }
.pc-phone button.pc-chip > span { padding-top: 3px; padding-bottom: 3px; border-radius: 14px; }
.pc-phone button.pc-chip:hover { background: transparent; color: var(--pc-ink); }
.pc-phone button.pc-chip:hover > span { border-color: var(--pc-control-border); }
.pc-phone .pc-harness {
  border-radius: 12px; padding: 10px 12px; color: var(--pc-pending); background: var(--pc-pending-bg); font-size: 14px;
}
.pc-phone .pc-loadrow:has(> .pc-status:empty):has(> button[hidden]) { display: none; }

/* Screens: one column, room for the tab bar below. */
.pc-phone .pc-screens {
  flex: 1 0 auto; width: 100%; max-width: 560px; margin: 0 auto;
  padding: 8px 20px calc(104px + env(safe-area-inset-bottom, 0px));
  display: flex; flex-direction: column; gap: 20px; min-width: 0;
}
.pc-phone .pc-screen { display: flex; flex-direction: column; gap: 20px; min-width: 0; }
.pc-phone section.pc-section { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.pc-phone .pc-lede { color: var(--pc-muted); font-size: 16px; margin-top: -4px; }
.pc-phone .pc-note { color: var(--pc-muted); font-size: 14px; overflow-wrap: anywhere; }
.pc-phone .pc-money { font-variant-numeric: tabular-nums; white-space: nowrap; }
.pc-phone .pc-label { color: var(--pc-muted); font-size: 14px; font-weight: 500; }
.pc-phone .pc-big { font-size: 32px; font-weight: 650; letter-spacing: -0.03em; line-height: 1.1; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }

/* Home: the answer to "what can I safely spend?" leads. */
.pc-phone .pc-home-hero { gap: 2px; padding-top: 12px; }
.pc-phone .pc-home-hero h1 { font-size: 15px; font-weight: 600; color: var(--pc-muted); letter-spacing: 0; line-height: 1.4; }
.pc-phone .pc-hero {
  font-size: 56px; font-weight: 700; letter-spacing: -0.045em; line-height: 1.05; font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere; margin-top: 2px;
}
.pc-phone .pc-hero[data-negative='true'] { color: var(--pc-fail); }
.pc-phone .pc-hero-meta { color: var(--pc-muted); font-size: 15px; font-variant-numeric: tabular-nums; }
.pc-phone .pc-hero[data-stale='true'] { color: var(--pc-muted); }
.pc-phone .pc-stale {
  margin-top: 8px; padding: 8px 12px; border-radius: 10px; font-size: 14px; font-weight: 550;
  color: var(--pc-pending); background: var(--pc-pending-bg);
}
.pc-phone .pc-goal { display: flex; flex-direction: column; gap: 6px; margin-top: 18px; }
.pc-phone .pc-goal-line { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 12px; font-size: 15px; font-weight: 600; }
.pc-phone .pc-goal-line .pc-money { color: var(--pc-muted); font-weight: 500; }
.pc-phone .pc-goal .pc-bar-track { margin-top: 0; }
.pc-phone .pc-goal .pc-bar-fill { background: var(--pc-ink); }

/* Cards: one level only, never a card inside a card. */
.pc-phone .pc-card {
  background: var(--pc-surface); border: 1px solid var(--pc-rule); border-radius: 16px; padding: 16px;
  display: flex; flex-direction: column; gap: 6px; min-width: 0;
}
.pc-phone .pc-card > h2 { font-size: 14px; font-weight: 600; color: var(--pc-muted); letter-spacing: 0; }
.pc-phone .pc-answer { --pc-decision: var(--pc-ink); }
.pc-phone .pc-answer[data-decision='YES'] { --pc-decision: var(--pc-ok); }
.pc-phone .pc-answer[data-decision='NO'] { --pc-decision: var(--pc-fail); }
.pc-phone .pc-answer[data-decision='CLARIFY'], .pc-phone .pc-answer[data-decision='REFRESH_REQUIRED'] { --pc-decision: var(--pc-pending); }
.pc-phone .pc-answer-verdict { font-size: 22px; font-weight: 700; letter-spacing: -0.015em; color: var(--pc-decision); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.pc-phone .pc-answer-reason { font-size: 15px; overflow-wrap: anywhere; }
.pc-phone .pc-answer .pc-actions { margin-top: 8px; align-items: center; }
.pc-phone .pc-saved-note { font-weight: 600; color: var(--pc-ok); font-size: 15px; }
.pc-phone .pc-row-item { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.pc-phone .pc-review-row .pc-item-meta { color: var(--pc-pending); }
.pc-phone .pc-row-item + .pc-review-row { padding-top: 10px; margin-top: 4px; border-top: 1px solid var(--pc-rule); }
.pc-phone .pc-empty-block { display: flex; flex-direction: column; gap: 10px; align-items: flex-start; }
.pc-phone .pc-howto { color: var(--pc-ink); font-size: 14px; padding: 10px 12px; border-radius: 10px; background: var(--pc-raised); }
.pc-phone button.pc-block { width: 100%; min-height: 52px; font-size: 16px; }

/* Settings rows open in place; summary rows are full 56px targets. */
.pc-phone details { min-width: 0; }
.pc-phone summary {
  cursor: pointer; list-style: none; min-height: 48px; display: flex; align-items: center; gap: 12px;
  padding: 8px 16px; -webkit-tap-highlight-color: transparent;
}
.pc-phone summary::-webkit-details-marker { display: none; }
.pc-phone summary::after {
  content: ''; flex: 0 0 auto; width: 8px; height: 8px; margin-left: auto;
  border-right: 2px solid var(--pc-muted); border-bottom: 2px solid var(--pc-muted);
  transform: translateY(-2px) rotate(45deg); transition: transform 160ms ease;
}
.pc-phone details[open] > summary::after { transform: translateY(2px) rotate(-135deg); }
@media (hover: hover) {
  .pc-phone summary:hover { background: var(--pc-raised); }
}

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
.pc-phone input:is([type='radio'], [type='checkbox']) {
  flex: 0 0 auto; width: 22px; height: 22px; min-height: 0; padding: 0; margin: 0; accent-color: var(--pc-accent);
}
.pc-phone input:disabled, .pc-phone select:disabled { color: var(--pc-muted); cursor: not-allowed; }
.pc-phone input[readonly] { color: var(--pc-muted); background: var(--pc-ground); border-color: var(--pc-rule); }
.pc-phone input:focus-visible, .pc-phone select:focus-visible { border-color: var(--pc-accent); }
.pc-phone button {
  min-height: 44px; padding: 10px 16px; font-size: 15px; font-weight: 550; font-family: inherit; line-height: 1.25;
  background: var(--pc-surface); color: var(--pc-ink); border: 1px solid var(--pc-control-border); border-radius: 12px;
  cursor: pointer; max-width: 100%; white-space: normal; overflow-wrap: anywhere;
  -webkit-tap-highlight-color: transparent; touch-action: manipulation;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}
@media (hover: hover) {
  .pc-phone button:hover { background: var(--pc-raised); }
}
.pc-phone button:active { background: var(--pc-track); }
.pc-phone button.pc-primary, .pc-phone button.primary { min-height: 48px; background: var(--pc-primary); color: var(--pc-on-primary); border-color: var(--pc-primary); font-weight: 650; }
.pc-phone button.pc-primary:is(:hover, :active), .pc-phone button.primary:is(:hover, :active) { background: var(--pc-primary-hover); border-color: var(--pc-primary-hover); color: var(--pc-on-primary); }
.pc-phone button.pc-quiet { background: transparent; border-color: transparent; color: var(--pc-muted); padding-left: 12px; padding-right: 12px; }
@media (hover: hover) {
  .pc-phone button.pc-quiet:hover { background: var(--pc-raised); color: var(--pc-ink); }
}
/* Unavailable or waiting: muted and solid, never a broken outline. */
.pc-phone button[aria-disabled='true'],
.pc-phone button.pc-primary[aria-disabled='true'] {
  background: var(--pc-raised); color: var(--pc-muted); border-color: var(--pc-rule); cursor: not-allowed;
}
.pc-phone :focus-visible { outline: 3px solid var(--pc-accent); outline-offset: 2px; }
.pc-phone summary:focus-visible { outline-offset: -3px; }
/* Programmatic focus targets (screen headings, card title, decided rows): ring only for keyboard users. */
.pc-phone [tabindex='-1']:focus { outline: none; }
.pc-phone [tabindex='-1']:focus-visible { outline: 3px solid var(--pc-accent); outline-offset: 4px; border-radius: 6px; }
/* Headings that receive focus only to move the reading position never draw a box; keyboard users
   still see where they are (accent underline), pointer and touch users see nothing. */
.pc-phone :is(h1, h2, h3)[tabindex='-1']:focus-visible {
  outline: none; text-decoration: underline; text-decoration-color: var(--pc-accent);
  text-decoration-thickness: 2px; text-underline-offset: 5px;
}

/* Operation status lines. */
.pc-phone [data-op-state='PENDING'] { color: var(--pc-pending); }
.pc-phone [data-op-state='FAILED'] { color: var(--pc-fail); }
.pc-phone [data-op-state='DONE'] { color: var(--pc-ink); }
.pc-phone .pc-status { font-size: 14px; min-height: 0; overflow-wrap: anywhere; }
.pc-phone .pc-status:empty { display: none; }
.pc-phone .pc-error { color: var(--pc-fail); font-size: 14px; font-weight: 500; overflow-wrap: anywhere; }
.pc-phone .pc-error:empty { display: none; }

/* Bottom tab bar. */
.pc-phone .pc-tabbar {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 3;
  display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px;
  padding: 6px max(8px, calc((100% - 560px) / 2)) calc(6px + env(safe-area-inset-bottom, 0px));
  background: var(--pc-surface); border-top: 1px solid var(--pc-rule);
}
.pc-phone .pc-tabbar button {
  min-height: 56px; padding: 4px 2px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
  background: transparent; border: 0; border-radius: 12px; color: var(--pc-muted); font-size: 12px; font-weight: 600;
}
/* Active = filled icon + ink label; inactive = outlined icon. No pill or hover box behind the icon. */
.pc-phone .pc-tabbar button:hover, .pc-phone .pc-tabbar button:active { background: transparent; color: var(--pc-ink); }
.pc-phone .pc-tabbar button[aria-current='page'] { color: var(--pc-ink); }
.pc-phone .pc-tabbar button:focus-visible { outline-offset: -3px; }
.pc-phone .pc-tab-glyph { position: relative; display: inline-flex; width: 24px; height: 24px; }
.pc-phone .pc-tab-icon { width: 24px; height: 24px; }
.pc-phone .pc-icon-outline path { fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.pc-phone .pc-icon-filled path { fill: currentColor; stroke: none; }
.pc-phone .pc-tabbar button .pc-icon-filled, .pc-phone .pc-tabbar button[aria-current='page'] .pc-icon-outline { display: none; }
.pc-phone .pc-tabbar button[aria-current='page'] .pc-icon-filled { display: block; }
.pc-phone .pc-badge {
  position: absolute; top: -4px; right: -10px; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px;
  background: var(--pc-pending); color: var(--pc-surface); font-size: 11px; font-weight: 700; line-height: 18px; text-align: center;
  box-shadow: 0 0 0 2px var(--pc-surface);
}
.pc-phone .pc-badge::after { content: attr(data-count); }

/* Spending: Month | Bills segmented control. */
.pc-phone .pc-segmented { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; padding: 4px; border-radius: 14px; background: var(--pc-track); }
.pc-phone .pc-segmented button { min-height: 44px; border: 0; background: transparent; border-radius: 10px; color: var(--pc-muted); font-weight: 600; }
.pc-phone .pc-segmented button[aria-selected='true'] { background: var(--pc-surface); color: var(--pc-ink); box-shadow: 0 1px 2px rgba(17, 19, 23, 0.12); }
.pc-phone .pc-tabpanel { display: flex; flex-direction: column; gap: 16px; }
.pc-phone .pc-tabpanel h2 { font-size: 20px; }

/* Log cash: bottom sheet over the app (inert behind it). */
.pc-phone .pc-scrim { position: fixed; inset: 0; z-index: 4; background: rgba(10, 11, 13, 0.45); }
.pc-phone .pc-sheet {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 5; max-width: 560px; margin: 0 auto; max-height: 60%;
  overflow-y: auto; overscroll-behavior: contain; background: var(--pc-surface); border-radius: 20px 20px 0 0;
  border-top: 1px solid var(--pc-rule);
  padding: 0 20px calc(20px + env(safe-area-inset-bottom, 0px)); box-shadow: 0 -8px 32px rgba(10, 11, 13, 0.2);
}
.pc-phone .pc-sheet-head {
  position: sticky; top: 0; z-index: 1; display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 2px 0 8px; background: var(--pc-surface);
}
.pc-phone .pc-grabber { display: flex; justify-content: center; padding: 8px 0 6px; cursor: grab; touch-action: none; }
.pc-phone .pc-grabber > span { width: 40px; height: 5px; border-radius: 999px; background: var(--pc-control-border); }
.pc-phone .pc-impact { flex: 1 1 100%; font-size: 16px; font-weight: 550; font-variant-numeric: tabular-nums; }
.pc-phone .pc-impact[data-over='true'] { color: var(--pc-fail); }
.pc-phone .pc-cash-form > .pc-note { flex: 1 1 100%; margin-top: -6px; }
.pc-phone .pc-consent-slot { display: contents; }
.pc-phone .pc-toast {
  position: fixed; left: 12px; right: 12px; bottom: calc(80px + env(safe-area-inset-bottom, 0px)); z-index: 3;
  max-width: 536px; margin: 0 auto; box-shadow: 0 8px 28px rgba(10, 11, 13, 0.22); border-radius: 16px;
  background: var(--pc-surface);
}
.pc-phone[data-toast='open'] .pc-screens { padding-bottom: calc(240px + env(safe-area-inset-bottom, 0px)); }
.pc-phone .pc-toast .pc-consent { background: var(--pc-surface); border-radius: 16px; padding: 12px 14px; gap: 4px; }
.pc-phone .pc-toast .pc-consent h3 { font-size: 16px; }
.pc-phone .pc-toast .pc-consent .pc-note { display: none; }
.pc-phone .pc-toast .pc-actions { margin-top: 6px; }
.pc-phone .pc-sheet-head h2 { font-size: 22px; }
.pc-phone .pc-sheet-body { gap: 14px; padding-top: 4px; }
.pc-phone .pc-cash-form > button { flex: 1 1 100%; }
.pc-phone .pc-consent {
  border: 2px solid var(--pc-accent); border-radius: 14px; padding: 14px; display: flex; flex-direction: column; gap: 8px;
  background: var(--pc-raised);
}
.pc-phone .pc-consent[data-step='EDIT'] { display: none; }
.pc-phone .pc-consent[data-step='PREVIEW_PENDING'], .pc-phone .pc-consent[data-step='CONFIRM_PENDING'] { border-color: var(--pc-pending); }
.pc-phone .pc-consent[data-step='POSTED'] { border-color: var(--pc-control-border); border-width: 1px; }
.pc-phone .pc-consent h3 { font-size: 18px; line-height: 1.3; }
.pc-phone .pc-consent .pc-change { font-variant-numeric: tabular-nums; font-weight: 550; }
.pc-phone .pc-consent .pc-actions { margin-top: 4px; }
@media (prefers-reduced-motion: no-preference) {
  .pc-phone .pc-consent:not([data-step='EDIT']) { animation: pc-reveal 160ms ease-out; }
  .pc-phone .pc-sheet:not([hidden]) { animation: pc-sheet-in 180ms ease-out; }
  .pc-phone .pc-toast:not([hidden]) { animation: pc-toast-in 180ms ease-out; }
}
@keyframes pc-reveal { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
@keyframes pc-sheet-in { from { transform: translateY(24px); opacity: 0.6; } to { transform: none; opacity: 1; } }
/* The toast slides in fully opaque, and its card does not fade (nothing shows through it). */
@keyframes pc-toast-in { from { transform: translateY(16px); } to { transform: none; } }
.pc-phone .pc-toast .pc-consent { animation: none; }

/* Grouped lists: one surface per list, hairlines between rows. */
.pc-phone ul.pc-list {
  list-style: none; margin: 0; padding: 0 16px; display: flex; flex-direction: column;
  background: var(--pc-surface); border: 1px solid var(--pc-rule); border-radius: 16px;
}
.pc-phone ul.pc-list:empty { display: none; }
.pc-phone ul.pc-list > li {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px;
  padding: 14px 0; border-bottom: 1px solid var(--pc-rule); min-width: 0;
}
.pc-phone ul.pc-list > li:last-child { border-bottom: 0; }
.pc-phone .pc-item { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1 1 120px; }
.pc-phone section.pc-section > h3 { margin-top: 8px; }
.pc-phone .pc-item-title { font-weight: 600; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.pc-phone .pc-item-meta { color: var(--pc-muted); font-size: 14px; overflow-wrap: anywhere; }
.pc-phone .pc-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.pc-phone .pc-byok { display: flex; flex-direction: column; gap: 10px; padding-top: 12px; }
.pc-phone .pc-byok > p { margin: 0; }
.pc-phone .pc-nowrap { white-space: nowrap; }
.pc-phone .pc-byok > label.pc-field { flex: 0 0 auto; }
.pc-phone .pc-tag { font-size: 13px; font-weight: 550; color: var(--pc-muted); }
.pc-phone li[data-state='SUGGESTED'] .pc-tag { color: var(--pc-pending); }
.pc-phone .pc-card-block > p.pc-note { margin-top: 10px; }
.pc-phone .pc-card-block > h3 { margin-top: 18px; }
.pc-phone .pc-tx-side { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; text-align: right; }
.pc-phone .pc-tx-side .pc-money { font-weight: 600; }
.pc-phone li[data-kind='pending'] .pc-tag { color: var(--pc-pending); }
.pc-phone li[data-kind='pending'] .pc-item-title, .pc-phone li[data-kind='nonspending'] .pc-item-title { color: var(--pc-muted); font-weight: 500; }
.pc-phone [data-testid='card-not-counted'] .pc-money { color: var(--pc-muted); font-size: 14px; }
.pc-phone li[data-status='UNDONE'] .pc-item-title { text-decoration: line-through; color: var(--pc-muted); }
/* Empty states invite the next step: a quiet solid surface. */
.pc-phone .pc-empty {
  color: var(--pc-muted); font-size: 15px; padding: 16px; background: var(--pc-surface); border: 1px solid var(--pc-rule); border-radius: 16px;
}
.pc-phone .pc-card .pc-empty { padding: 0; background: none; border: 0; }

/* Saved-item answers keep their meaning colour (phone-scoped, independent of the host page). */
.pc-phone li[data-decision] { --pc-decision: var(--pc-muted); }
.pc-phone li[data-decision='YES'] { --pc-decision: var(--pc-ok); }
.pc-phone li[data-decision='NO'] { --pc-decision: var(--pc-fail); }
.pc-phone li[data-decision='CLARIFY'], .pc-phone li[data-decision='REFRESH_REQUIRED'] { --pc-decision: var(--pc-pending); }
.pc-phone li[data-decision] [data-testid^='wish-result-'] { color: var(--pc-decision); font-weight: 550; }

/* Monthly summary: one bar per category, measured against its own limit. */
.pc-phone .pc-lead { font-size: 17px; font-weight: 550; font-variant-numeric: tabular-nums; }
.pc-phone .pc-bars {
  list-style: none; margin: 0; padding: 16px; display: flex; flex-direction: column; gap: 16px;
  background: var(--pc-surface); border: 1px solid var(--pc-rule); border-radius: 16px;
}
.pc-phone .pc-bars:empty { display: none; }
.pc-phone .pc-bar-head { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 12px; font-size: 15px; }
.pc-phone .pc-bar-head .pc-money { color: var(--pc-muted); font-size: 14px; }
.pc-phone .pc-bar-track { height: 6px; border-radius: 999px; background: var(--pc-track); overflow: hidden; margin-top: 6px; }
.pc-phone .pc-bar-fill { height: 100%; border-radius: 999px; background: var(--pc-accent); }
.pc-phone li[data-over='true'] .pc-bar-fill { background: var(--pc-fail); }
.pc-phone li[data-over='true'] .pc-over { color: var(--pc-fail); font-weight: 550; }

/* Settings: titled groups of rows; each row opens in place (content is flat, no nested cards). */
.pc-phone .pc-settings { gap: 16px; }
.pc-phone .pc-settings-group { display: flex; flex-direction: column; gap: 8px; }
.pc-phone .pc-settings-group > h2.pc-group-title { font-size: 13px; font-weight: 650; color: var(--pc-muted); letter-spacing: 0.02em; text-transform: uppercase; padding: 0 4px; }
.pc-phone .pc-not-advice { font-weight: 600; font-size: 15px; }
.pc-phone .pc-reset { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; padding-top: 4px; }
.pc-phone .pc-reset-confirm { display: flex; flex-direction: column; gap: 10px; width: 100%; padding: 12px; border-radius: 12px; background: var(--pc-fail-bg); }
.pc-phone .pc-reset-q { font-size: 15px; }
.pc-phone button.pc-danger { background: var(--pc-fail); border-color: var(--pc-fail); color: var(--pc-surface); font-weight: 650; }
.pc-phone button.pc-danger:is(:hover, :active) { background: var(--pc-fail); border-color: var(--pc-fail); color: var(--pc-surface); filter: brightness(0.92); }
.pc-phone .pc-settings-list {
  display: flex; flex-direction: column; background: var(--pc-surface); border: 1px solid var(--pc-rule); border-radius: 16px; overflow: hidden;
}
.pc-phone .pc-settings-list > section { gap: 0; }
.pc-phone .pc-settings-list > section + section { border-top: 1px solid var(--pc-rule); }
.pc-phone details.pc-disclosure > summary { min-height: 60px; }
.pc-phone .pc-summary-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.pc-phone .pc-summary-title { font-weight: 600; font-size: 16px; overflow-wrap: anywhere; }
.pc-phone .pc-summary-meta { color: var(--pc-muted); font-size: 14px; overflow-wrap: anywhere; }
.pc-phone .pc-disclosure-body { display: flex; flex-direction: column; gap: 12px; padding: 4px 16px 18px; min-width: 0; }
.pc-phone .pc-disclosure-body ul.pc-list { background: none; border: 0; border-radius: 0; padding: 0; border-top: 1px solid var(--pc-rule); border-bottom: 1px solid var(--pc-rule); }
.pc-phone .pc-disclosure-body .pc-empty { padding: 0; background: none; border: 0; font-size: 14px; }
.pc-phone .pc-options li[data-status='current'] .pc-tag { color: var(--pc-ok); }
.pc-phone .pc-plan { display: flex; flex-direction: column; gap: 2px; }
.pc-phone .pc-about { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 6px; font-size: 15px; }
.pc-phone section.pc-setting-row { flex-direction: row; align-items: center; justify-content: space-between; gap: 12px; min-height: 64px; padding: 8px 16px; }
.pc-phone button.pc-switch { min-width: 72px; border-radius: 999px; font-weight: 600; }
.pc-phone button.pc-switch[aria-checked='true'] { background: var(--pc-primary); color: var(--pc-on-primary); border-color: var(--pc-primary); }

/* First run: full screen, one decision per step, the recommended option first and selected. */
.pc-phone .pc-firstrun { flex: 1 0 auto; width: 100%; max-width: 560px; margin: 0 auto; display: flex; flex-direction: column; padding: 8px 20px calc(24px + env(safe-area-inset-bottom, 0px)); }
.pc-phone .onboarding:not([data-step='done']) { min-height: 100%; }
.pc-phone .onboarding .ob-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 52px; }
.pc-phone .onboarding button.ob-quiet { background: transparent; border-color: transparent; color: var(--pc-muted); padding: 10px 12px; }
@media (hover: hover) {
  .pc-phone .onboarding button.ob-quiet:hover { background: var(--pc-raised); color: var(--pc-ink); }
}
.pc-phone .onboarding .ob-top button.ob-quiet:first-child { margin-left: -12px; }
.pc-phone .onboarding .ob-top button.ob-quiet:last-child { margin-right: -12px; }
.pc-phone .onboarding .ob-dots { display: flex; gap: 6px; }
.pc-phone .onboarding .ob-dots span { width: 20px; height: 4px; border-radius: 999px; background: var(--pc-track); }
.pc-phone .onboarding .ob-dots span[data-on='true'] { background: var(--pc-ink); }
.pc-phone .onboarding .ob-body { flex: 1 0 auto; display: flex; flex-direction: column; flex-wrap: nowrap; align-items: stretch; gap: 16px; padding-top: 12px; min-width: 0; }
.pc-phone .onboarding .ob-welcome { padding-top: 24px; gap: 18px; }
.pc-phone .onboarding .ob-mark { line-height: 0; color: var(--pc-ink); margin-bottom: 12px; }
.pc-phone .onboarding .ob-lockup { height: 72px; width: auto; }
.pc-phone .onboarding .ob-title { font-size: 30px; line-height: 1.12; }
.pc-phone .onboarding .ob-lede { font-size: 17px; }
.pc-phone .onboarding .ob-sample { color: var(--pc-muted); font-size: 15px; }
.pc-phone .onboarding .ob-note { color: var(--pc-muted); font-size: 14px; overflow-wrap: anywhere; }
.pc-phone .onboarding .ob-foot { margin-top: auto; padding-top: 20px; display: flex; flex-direction: column; }
/* The step's one primary button stays pinned to the bottom when a step (the wallet networks) is taller than the screen. */
.pc-phone .onboarding .ob-body > .ob-foot {
  position: sticky; bottom: 0; z-index: 1; padding-top: 12px; padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px));
  margin-bottom: calc(-12px - env(safe-area-inset-bottom, 0px)); background: var(--pc-ground);
}
.pc-phone .onboarding .ob-foot button.primary { width: 100%; min-height: 52px; font-size: 16px; }
.pc-phone .onboarding .ob-group { margin: 0; padding: 0; border: 0; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.pc-phone .onboarding .ob-option {
  display: flex; align-items: center; gap: 14px; min-height: 64px; padding: 12px 16px; cursor: pointer;
  background: var(--pc-surface); border: 1px solid var(--pc-rule); border-radius: 14px;
}
.pc-phone .onboarding .ob-option:has(input:checked) { border-color: var(--pc-accent); box-shadow: inset 0 0 0 1px var(--pc-accent); }
.pc-phone .onboarding .ob-option-soon { background: transparent; cursor: default; }
.pc-phone .onboarding .ob-option-compact { min-height: 56px; }
.pc-phone .onboarding .ob-option:has(input:disabled) { cursor: default; }
.pc-phone .onboarding .ob-option-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1 1 auto; }
.pc-phone .onboarding .ob-option-head { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
.pc-phone .onboarding .ob-option-title { font-weight: 600; font-size: 16px; }
.pc-phone .onboarding .ob-option-detail { color: var(--pc-muted); font-size: 14px; overflow-wrap: anywhere; }
.pc-phone .onboarding .ob-option-soon .ob-option-title { color: var(--pc-muted); }
.pc-phone :is(.onboarding, .ob-summary) .ob-tag {
  flex: 0 0 auto; font-size: 12px; font-weight: 600; color: var(--pc-muted); background: var(--pc-track); border-radius: 999px; padding: 3px 9px;
}
.pc-phone :is(.onboarding, .ob-summary) .ob-subtitle { font-size: 15px; font-weight: 600; color: var(--pc-muted); margin-top: 8px; }
.pc-phone :is(.onboarding, .ob-summary) .ob-soon { display: flex; flex-direction: column; gap: 4px; }
.pc-phone :is(.onboarding, .ob-summary) .ob-soon-row { border-bottom: 1px solid var(--pc-rule); }
.pc-phone :is(.onboarding, .ob-summary) .ob-soon-row > summary { padding: 8px 6px 8px 0; min-height: 52px; }
.pc-phone :is(.onboarding, .ob-summary) .ob-soon-row > summary::after { margin-left: 0; }
.pc-phone :is(.onboarding, .ob-summary) .ob-soon-row > summary .ob-option-title { color: var(--pc-muted); font-weight: 550; }
.pc-phone :is(.onboarding, .ob-summary) .ob-how { margin-left: auto; color: var(--pc-accent); font-size: 14px; font-weight: 550; }
.pc-phone :is(.onboarding, .ob-summary) .ob-guide { display: flex; flex-direction: column; gap: 10px; padding: 0 0 14px; }
.pc-phone :is(.onboarding, .ob-summary) .ob-guide ol { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 4px; font-size: 15px; }
.pc-phone :is(.onboarding, .ob-summary) .ob-guide > button { align-self: flex-start; }
.pc-phone .onboarding .ob-panel { display: flex; flex-direction: column; gap: 10px; min-width: 0; padding: 4px 2px 8px; }
.pc-phone .onboarding .ob-handoff { color: var(--pc-ink); }
.pc-phone .onboarding .ob-legend { padding: 0; font-size: 14px; font-weight: 600; color: var(--pc-muted); margin-bottom: 2px; }
.pc-phone .onboarding .ob-chains { gap: 0; }
.pc-phone .onboarding .ob-choice {
  display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 4px 0; cursor: pointer; font-size: 16px;
  border-bottom: 1px solid var(--pc-rule); overflow-wrap: anywhere;
}
.pc-phone .onboarding .ob-chain-detail { color: var(--pc-muted); font-size: 14px; }
.pc-phone .onboarding .ob-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.pc-phone .onboarding .ob-field :is(input, textarea) {
  width: 100%; box-sizing: border-box; min-height: 48px; padding: 10px 12px; font: inherit; font-size: 16px; color: var(--pc-ink);
  background: var(--pc-surface); border: 1px solid var(--pc-rule); border-radius: 12px;
}
.pc-phone .onboarding .ob-field textarea { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; resize: vertical; -webkit-text-security: disc; }
.pc-phone .onboarding .ob-beta { color: var(--pc-ink); font-weight: 550; }
.pc-phone .onboarding .ob-error { color: var(--pc-fail); font-size: 14px; font-weight: 500; }
.pc-phone .onboarding .ob-error:empty { display: none; }
.pc-phone .onboarding .ob-status {
  display: flex; align-items: center; gap: 10px; padding: 12px 16px; font-size: 15px; font-weight: 550; overflow-wrap: anywhere;
  background: var(--pc-surface); border: 1px solid var(--pc-rule); border-radius: 14px;
}
.pc-phone .onboarding .ob-status::before {
  content: ''; flex: 0 0 auto; width: 6px; height: 12px; margin: 0 4px 4px 2px;
  border-right: 2.5px solid var(--pc-ok); border-bottom: 2.5px solid var(--pc-ok); transform: rotate(45deg);
}
/* A new step slides in once, only when it answers Continue/Back and motion is welcome. */
@media (prefers-reduced-motion: no-preference) {
  .pc-phone .onboarding .ob-body.ob-enter { animation: ob-step-in 180ms ease-out; }
}
@keyframes ob-step-in { from { opacity: 0; transform: translateX(8px); } to { opacity: 1; transform: none; } }
.pc-phone .onboarding .ob-quote {
  font-size: 24px; font-weight: 650; letter-spacing: -0.015em; line-height: 1.25; padding: 18px 16px;
  background: var(--pc-surface); border: 1px solid var(--pc-rule); border-radius: 16px;
}
.pc-phone .ob-summary { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
.pc-phone .ob-summary-meta { color: var(--pc-muted); font-size: 14px; }
.pc-phone .ob-summary .ob-error { color: var(--pc-fail); font-size: 14px; font-weight: 500; }
.pc-phone .ob-summary .ob-error:empty { display: none; }
.pc-phone .ob-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.pc-phone .ob-summary .ob-soon { align-self: stretch; margin-top: 8px; }
.pc-phone .ob-summary .ob-option-title { font-weight: 600; font-size: 16px; }
.pc-phone .ob-summary .ob-soon-row > summary { padding-left: 0; gap: 8px; }
/* Narrow Settings row: the chevron already says it opens, so "How it works" is not repeated. */
.pc-phone .ob-summary .ob-how { display: none; }
.pc-phone .ob-summary .ob-soon-row > summary::after { margin-left: auto; }
.pc-phone .ob-summary .ob-subtitle { margin-top: 0; }
.pc-phone .onboarding .ob-panel > button.primary { align-self: stretch; }

@media (max-width: 480px) {
  .pc-phone .pc-screens { padding-left: 16px; padding-right: 16px; }
  .pc-phone .pc-appbar { padding-left: 16px; padding-right: 12px; }
  .pc-phone .pc-tabbar { padding-left: 8px; padding-right: 8px; }
  .pc-phone .pc-firstrun { padding-left: 16px; padding-right: 16px; }
  .pc-phone .pc-hero { font-size: 52px; }
  .pc-phone .pc-actions.pc-wide { width: 100%; }
  .pc-phone .pc-actions.pc-wide button { flex: 1 1 auto; }
  .pc-phone form.pc-stack > button { align-self: stretch; }
}
@media (prefers-reduced-motion: reduce) {
  .pc-phone *, .pc-phone *::before, .pc-phone *::after { transition-duration: 0.01ms !important; animation: none !important; }
}
`;
