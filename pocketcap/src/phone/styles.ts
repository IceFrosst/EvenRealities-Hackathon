/**
 * Scoped styles for the Two Cents phone app.
 * Material-led graphite, sterling silver, reeded slate and alabaster derived from the brand lockup,
 * with jewel/alloy category tones (none green-dominant so YES keeps sole ownership of green).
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
  /** Tempered blue accent: focus ring, progress fill, links. */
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
    ground: '#eef0f2',
    surface: '#ffffff',
    raised: '#f5f6f8',
    ink: '#16171a',
    muted: '#555961',
    rule: '#dde0e5',
    controlBorder: '#7b7e85',
    primary: '#1d1f23',
    onPrimary: '#ffffff',
    primaryHover: '#2b2d32',
    accent: '#2b59a8',
    pending: '#875800',
    fail: '#a6313b',
    ok: '#1d6b4b',
    pendingBg: '#fbf1dc',
    failBg: '#fbe9ea',
    track: '#e1e4e8',
  },
  dark: {
    ground: '#121316',
    surface: '#1b1d21',
    raised: '#24262b',
    ink: '#eceeef',
    muted: '#a9acb2',
    rule: '#2c2f35',
    controlBorder: '#7b7e85',
    primary: '#d5d8dc',
    onPrimary: '#111214',
    primaryHover: '#e6e6e3',
    accent: '#93b4f5',
    pending: '#e3b65e',
    fail: '#f4a3a8',
    ok: '#82d3a9',
    pendingBg: '#2b2416',
    failBg: '#2e1b1e',
    track: '#2e3137',
  },
};

/** Logo-derived material tokens (theme-independent). */
export const PHONE_MATERIAL = {
  tileTop: '#2b2d32',
  tileBottom: '#111214',
  silverHi: '#ffffff',
  silverMid: '#d5d8dc',
  silverLo: '#8f939a',
  reedDark: '#3e4146',
  reed: '#4c4f55',
  reedMid: '#7b7e85',
  reedLight: '#a9acb2',
  reedShadow: '#2a2c31',
  alabaster: '#e6e6e3',
  tileInk: '#eceeef',
  tileMuted: '#a9acb2',
  tileAccent: '#93b4f5',
  tileOk: '#82d3a9',
  tilePending: '#e3b65e',
  tileFail: '#f4a3a8',
} as const;

/** Extra per-theme semantic tints outside PhoneTheme. */
export const PHONE_TINTS = {
  light: { okBg: '#e0f1e8' },
  dark: { okBg: '#16291f' },
} as const;

export interface CategoryTonePair {
  readonly fg: string;
  readonly bg: string;
}

export type CategoryToneMap = Readonly<Record<string, CategoryTonePair>>;

/** Jewel and alloy category badge and chart tones (every pair >= 3:1; none green-dominant). */
export const PHONE_CATEGORY_TONES: { readonly light: CategoryToneMap; readonly dark: CategoryToneMap } = {
  light: {
    groceries: { fg: '#0f7468', bg: '#dcf1ee' },
    dining: { fg: '#a8542a', bg: '#f8e6dc' },
    transport: { fg: '#2f5bb0', bg: '#e1e9f8' },
    electronics: { fg: '#5a49b8', bg: '#e9e5f8' },
    entertainment: { fg: '#a83467', bg: '#f8e2ec' },
    health: { fg: '#1d6e93', bg: '#dcedf5' },
    shopping: { fg: '#7d6410', bg: '#f3ecd2' },
    discretionary: { fg: '#5d6168', bg: '#e8eaed' },
    home: { fg: '#8a5a28', bg: '#f3e7da' },
    subscriptions: { fg: '#4453a8', bg: '#e3e6f7' },
    travel: { fg: '#11707a', bg: '#d9eff1' },
    other: { fg: '#6b6f77', bg: '#eceef0' },
  },
  dark: {
    groceries: { fg: '#5cc8b8', bg: '#15302d' },
    dining: { fg: '#e59a6e', bg: '#33231a' },
    transport: { fg: '#7fa6f0', bg: '#18243a' },
    electronics: { fg: '#a99cf0', bg: '#221f3a' },
    entertainment: { fg: '#ec8fb7', bg: '#36202b' },
    health: { fg: '#79c4e6', bg: '#162b36' },
    shopping: { fg: '#d9be6a', bg: '#2f2a17' },
    discretionary: { fg: '#c4c8ce', bg: '#2a2d32' },
    home: { fg: '#d4a373', bg: '#30241a' },
    subscriptions: { fg: '#93a3ee', bg: '#1c2138' },
    travel: { fg: '#6fcfd6', bg: '#142d30' },
    other: { fg: '#9a9ea6', bg: '#26282d' },
  },
};

const kebab = (k: string): string => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const tokenVars = (map: Readonly<Record<string, string>>): string =>
  Object.entries(map)
    .map(([k, v]) => `--pc-${kebab(k)}: ${v};`)
    .join(' ');
const categoryVars = (tones: CategoryToneMap): string =>
  Object.entries(tones)
    .map(([id, pair]) => `--pc-cat-${id}: ${pair.fg}; --pc-cat-${id}-bg: ${pair.bg};`)
    .join(' ');
const categoryClasses = Object.keys(PHONE_CATEGORY_TONES.light)
  .map((id) => `.pc-phone .pc-cat-${id} { --pc-cat-fg: var(--pc-cat-${id}); --pc-cat-bg: var(--pc-cat-${id}-bg); }`)
  .join('\n');

export const PHONE_CSS = `
.pc-phone .pc-payday-pill { display: inline-block; width: fit-content; border: 1px solid currentColor; border-radius: 999px; padding: 4px 10px; font-size: 12px; }
.pc-phone {
  ${tokenVars(PHONE_THEMES.light as unknown as Readonly<Record<string, string>>)}
  ${tokenVars(PHONE_MATERIAL)}
  ${tokenVars(PHONE_TINTS.light)}
  ${categoryVars(PHONE_CATEGORY_TONES.light)}
  --pc-font-serif: ui-serif, 'New York', 'Noto Serif', 'Droid Serif', Cambria, 'Times New Roman', serif;
  --pc-frosted: rgba(255, 255, 255, 0.82);
  --pc-card-border: 1px solid var(--pc-rule);
  --pc-card-inset: none;
  --pc-float-shadow: 0 10px 30px rgba(17, 18, 20, 0.14);
  --pc-sheet-shadow: 0 -10px 36px rgba(17, 18, 20, 0.16);
  --pc-hero-shadow: 0 10px 28px rgba(17, 18, 20, 0.18);
  --pc-ease: cubic-bezier(0.2, 0.8, 0.2, 1);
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
  .pc-phone { ${tokenVars(PHONE_THEMES.dark as unknown as Readonly<Record<string, string>>)} ${tokenVars(PHONE_TINTS.dark)} ${categoryVars(PHONE_CATEGORY_TONES.dark)} --pc-frosted: rgba(27, 29, 33, 0.80); --pc-card-border: 1px solid transparent; --pc-card-inset: inset 0 1px 0 rgba(255, 255, 255, 0.04); --pc-float-shadow: 0 12px 32px rgba(0, 0, 0, 0.45); --pc-sheet-shadow: 0 -12px 40px rgba(0, 0, 0, 0.5); --pc-hero-shadow: none; color-scheme: dark; }
}
.pc-phone *, .pc-phone *::before, .pc-phone *::after { box-sizing: border-box; }
.pc-phone [hidden] { display: none !important; }
.pc-phone .visually-hidden {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden;
  clip: rect(0 0 0 0); white-space: nowrap; border: 0;
}
${categoryClasses}

/* Type scale: 28 screen title / 19 card title / 16 body / 14 meta; struck serif numerals. */
.pc-phone h1, .pc-phone h2, .pc-phone h3 { margin: 0; color: var(--pc-ink); letter-spacing: -0.01em; }
.pc-phone h1 { font-size: 28px; font-weight: 700; line-height: 1.15; letter-spacing: -0.02em; }
.pc-phone h2 { font-size: 19px; font-weight: 650; line-height: 1.3; }
.pc-phone h3 { font-size: 16px; font-weight: 600; line-height: 1.35; }
.pc-phone p { margin: 0; }
.pc-phone ::placeholder { color: var(--pc-muted); opacity: 1; }
.pc-phone .pc-serif { font-family: var(--pc-font-serif); font-variant-numeric: lining-nums tabular-nums; }

/* App bar: brand, privacy eye and Settings gear (rightmost). */
.pc-phone .pc-appbar {
  position: sticky; top: 0; z-index: 2; display: flex; align-items: center; justify-content: space-between; gap: 4px;
  min-height: 56px;
  padding: 6px max(12px, calc((100% - 560px) / 2 + 12px)) 6px max(20px, calc((100% - 560px) / 2 + 20px));
  background: var(--pc-ground);
}
.pc-phone .pc-brand { flex: 0 1 auto; display: flex; align-items: center; gap: 6px; min-width: 0; }
.pc-phone .pc-brand-icon { width: 28px; height: 28px; border-radius: 7px; flex: 0 0 auto; }
.pc-phone .pc-brand-name { font-size: 17px; font-weight: 650; letter-spacing: -0.015em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pc-phone .pc-appbar-right { flex: 1 1 0; justify-content: flex-end; display: flex; align-items: center; gap: 4px; min-width: 0; }
.pc-phone button.pc-scope {
  flex: 0 1 auto; min-height: 44px; min-width: 44px; padding: 0 4px;
  display: inline-flex; align-items: center; gap: 5px; background: transparent; border: 0; border-radius: 10px;
  color: var(--pc-muted); font-size: 13px; font-weight: 600; letter-spacing: 0.01em; text-align: left; white-space: normal; overflow-wrap: anywhere;
}
.pc-phone button.pc-scope > span { text-decoration: underline; text-decoration-style: dotted; text-underline-offset: 4px; text-decoration-color: var(--pc-muted); }
.pc-phone button.pc-scope::before {
  content: ''; width: 8px; height: 8px; border-radius: 2px; flex: 0 0 auto; transform: rotate(45deg);
  background: var(--pc-muted);
}
.pc-phone[data-freshness='live'] button.pc-scope::before { background: var(--pc-ok); border-radius: 999px; transform: none; }
.pc-phone[data-freshness='stale'] button.pc-scope::before { background: var(--pc-pending); }
.pc-phone button.pc-scope:hover { background: transparent; }
.pc-phone .pc-chat-empty { display: grid; justify-items: center; gap: 8px; text-align: center; padding: 40px 16px; }
.pc-phone .pc-chat-glyph { display: inline-flex; width: 56px; height: 56px; align-items: center; justify-content: center; border-radius: 999px; background: var(--pc-raised); color: var(--pc-muted); }
.pc-phone .pc-chat-glyph .pc-tab-icon { width: 28px; height: 28px; }
.pc-phone .pc-chat-title { font-size: 17px; font-weight: 650; }
.pc-phone .pc-chat-empty .pc-note { max-width: 36ch; }
.pc-phone button.pc-iconbtn {
  position: relative; overflow: hidden;
  width: 44px; height: 44px; min-width: 44px; min-height: 44px; padding: 0; border-radius: 999px;
  display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto;
  background: transparent; border: 1px solid transparent; color: var(--pc-muted);
}
.pc-phone button.pc-iconbtn[aria-pressed='true'], .pc-phone button.pc-iconbtn[aria-current='page'] { color: var(--pc-ink); background: var(--pc-raised); border-color: var(--pc-rule); }
@media (hover: hover) {
  .pc-phone button.pc-iconbtn:hover { background: var(--pc-raised); color: var(--pc-ink); }
}
.pc-phone .pc-harness {
  border-radius: 12px; padding: 10px 12px; color: var(--pc-pending); background: var(--pc-pending-bg); font-size: 14px;
}
.pc-phone .pc-loadrow:has(> .pc-status:empty):has(> button[hidden]) { display: none; }

/* Screens: single column, bottom clearance for the floating nav (12px offset + 66px pill + 34px margin). */
.pc-phone .pc-screens {
  flex: 1 0 auto; width: 100%; max-width: 560px; margin: 0 auto;
  padding: 8px 20px calc(112px + env(safe-area-inset-bottom, 0px));
  display: flex; flex-direction: column; gap: 24px; min-width: 0;
}
.pc-phone .pc-screen { display: flex; flex-direction: column; gap: 24px; min-width: 0; }
.pc-phone section.pc-section { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.pc-phone .pc-lede { color: var(--pc-muted); font-size: 16px; margin-top: -4px; }
.pc-phone .pc-note { color: var(--pc-muted); font-size: 14px; overflow-wrap: anywhere; }
.pc-phone .pc-money { font-variant-numeric: tabular-nums; white-space: nowrap; }
.pc-phone .pc-label { color: var(--pc-muted); font-size: 14px; font-weight: 500; }
.pc-phone .pc-big { font-size: 30px; font-weight: 600; letter-spacing: -0.02em; line-height: 1.1; font-family: var(--pc-font-serif); font-variant-numeric: lining-nums tabular-nums; overflow-wrap: anywhere; }

/* Category and neutral badges. */
.pc-phone .pc-badge-cat, .pc-phone .pc-badge-neutral {
  display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto;
}
.pc-phone .pc-badge-cat { background: var(--pc-cat-bg, var(--pc-raised)); color: var(--pc-cat-fg, var(--pc-ink)); }
.pc-phone .pc-badge-neutral { background: var(--pc-raised); color: var(--pc-muted); }
.pc-phone .pc-badge-40 { width: 40px; height: 40px; border-radius: 11px; }
.pc-phone .pc-badge-36 { width: 36px; height: 36px; border-radius: 10px; }
.pc-phone .pc-badge-32 { width: 32px; height: 32px; border-radius: 9px; }
.pc-phone .pc-badge-28 { width: 28px; height: 28px; border-radius: 8px; }
.pc-phone .pc-svg-icon { display: block; flex: 0 0 auto; }

/* Home hero: the struck graphite coin tile (same material in light and dark). */
.pc-phone section.pc-home-hero {
  position: relative; overflow: hidden; color-scheme: dark;
  --pc-accent: var(--pc-tile-accent);
  --pc-glow: var(--pc-silver-mid);
  background: linear-gradient(180deg, var(--pc-tile-top), var(--pc-tile-bottom));
  color: var(--pc-tile-ink);
  border-radius: 28px; padding: 18px 20px;
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.10), var(--pc-hero-shadow);
  display: grid;
  grid-template-columns: minmax(0, 1fr) 96px;
  grid-template-areas:
    "head ring"
    "safe ring"
    "payday ring"
    "footer footer"
    "fresh fresh"
    "conv conv"
    "stale stale"
    "goal goal";
  column-gap: 12px; row-gap: 2px; align-items: start;
}
.pc-phone section.pc-home-hero[data-glow='fail'] { --pc-glow: var(--pc-tile-fail); }
.pc-phone section.pc-home-hero[data-glow='pending'] { --pc-glow: var(--pc-tile-pending); }
.pc-phone section.pc-home-hero::before {
  content: ''; position: absolute; inset: 0; pointer-events: none; opacity: 0.18;
  background: radial-gradient(120% 70% at 50% -10%, var(--pc-glow), transparent 70%);
}
.pc-phone section.pc-home-hero > * { position: relative; z-index: 1; }
.pc-phone section.pc-home-hero button { color: var(--pc-tile-ink); }
.pc-phone section.pc-home-hero h1 { grid-area: head; font-size: 15px; font-weight: 600; color: var(--pc-tile-muted); letter-spacing: 0; line-height: 1.35; }
.pc-phone .pc-hero {
  grid-area: safe;
  font-family: var(--pc-font-serif); font-size: 56px; font-weight: 600; letter-spacing: -0.02em; line-height: 1.05;
  font-variant-numeric: lining-nums tabular-nums; overflow-wrap: anywhere; margin-top: 2px; color: var(--pc-tile-ink);
}
.pc-phone .pc-hero[data-negative='true'] { color: var(--pc-tile-fail); }
.pc-phone .pc-hero[data-stale='true'] { color: var(--pc-tile-muted); }
.pc-phone .pc-hero-meta { grid-area: payday; color: var(--pc-tile-muted); font-size: 15px; font-variant-numeric: tabular-nums; padding: 2px 0 0; }
.pc-phone .pc-hero-footer { grid-area: footer; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 8px; margin-top: 2px; }
.pc-phone .pc-hero-daily { color: var(--pc-tile-muted); font-size: 14px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.pc-phone .pc-hero-fresh { grid-area: fresh; color: var(--pc-tile-muted); font-size: 13px; }
.pc-phone section.pc-home-hero > .pc-note { grid-area: conv; color: var(--pc-tile-muted); }
.pc-phone .pc-stale {
  grid-area: stale; margin-top: 8px; padding: 8px 12px; border-radius: 12px; font-size: 14px; font-weight: 550;
  color: var(--pc-tile-pending); background: rgba(227, 182, 94, 0.14);
}
.pc-phone .pc-hero-ring { grid-area: ring; justify-self: end; align-self: center; }
.pc-phone button.pc-hero-why {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  margin: -10px -4px -10px auto;
  background: transparent; border: 0; padding: 0 4px 0 8px; border-radius: 10px;
  min-height: 44px; min-width: 44px; font-size: 14px; font-weight: 600;
}
.pc-phone button.pc-hero-why:hover, .pc-phone button.pc-hero-why:active { background: rgba(255, 255, 255, 0.05); }
.pc-phone .pc-hero-payday-hit {
  grid-area: payday; align-self: center; justify-self: stretch; z-index: 2; overflow: hidden;
  background: transparent; border: 0; padding: 0; border-radius: 10px; min-height: 44px; min-width: 44px;
  margin: -11px -4px;
}
.pc-phone .pc-hero-payday-hit:hover, .pc-phone .pc-hero-payday-hit:active { background: rgba(255, 255, 255, 0.05); }
.pc-phone .pc-goal {
  grid-area: goal; display: flex; flex-direction: column; gap: 6px;
  margin-top: 8px; padding-top: 12px; border-top: 1px solid var(--pc-reed-shadow);
  position: relative;
}
.pc-phone .pc-goal-line { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 12px; font-size: 15px; font-weight: 600; color: var(--pc-tile-ink); }
.pc-phone .pc-goal-line .pc-money { color: var(--pc-tile-muted); font-weight: 500; }
.pc-phone .pc-goal .pc-note { color: var(--pc-tile-muted); }
.pc-phone .pc-goal .pc-bar-track { margin-top: 2px; height: 4px; background: var(--pc-reed); }
.pc-phone .pc-goal .pc-bar-fill { background: var(--pc-silver-mid); }
.pc-phone .pc-goal-hit {
  position: absolute; inset: 8px -6px -4px -6px; min-height: 44px; min-width: 44px;
  background: transparent; border: 0; border-radius: 12px; padding: 0; overflow: hidden;
}
.pc-phone .pc-goal-hit:hover, .pc-phone .pc-goal-hit:active { background: rgba(255, 255, 255, 0.05); }

/* Milled coin-reeding ring. */
.pc-phone .pc-milled { position: relative; display: grid; place-items: center; }
.pc-phone .pc-milled-svg { display: block; }
.pc-phone .pc-milled-inner { stroke: var(--pc-reed-shadow); }
.pc-phone .pc-reed-past, .pc-phone .pc-reed-future { fill: var(--pc-reed); }
.pc-phone .pc-reed-lit { fill: var(--pc-silver-mid); }
.pc-phone .pc-reed-today { fill: var(--pc-tile-ink); }
.pc-phone .pc-reed-payday, .pc-phone .pc-reed-coin { fill: var(--pc-alabaster); }
.pc-phone .pc-reed-notch { stroke: var(--pc-alabaster); }
.pc-phone .pc-milled-center { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; line-height: 1.05; }
.pc-phone .pc-milled-num { font-family: var(--pc-font-serif); font-size: 24px; font-weight: 600; color: var(--pc-tile-ink); font-variant-numeric: lining-nums tabular-nums; }
.pc-phone .pc-milled-unit { font-size: 12px; font-weight: 500; color: var(--pc-tile-muted); }
.pc-phone .pc-milled-today { font-family: var(--pc-font-serif); font-size: 16px; font-weight: 600; color: var(--pc-tile-ink); }

/* Three equally sized quick actions in one row. Nothing floats over the Home list. */
.pc-phone .pc-quick { display: flex; gap: 8px; }
.pc-phone .pc-quick > button { flex: 1 1 0; min-width: 0; }
.pc-phone .pc-quick:not(:has(> button:not([hidden]))) { display: none; }
.pc-phone button.pc-checkbar {
  background: var(--pc-surface); border: 1px solid var(--pc-control-border); color: var(--pc-ink);
  box-shadow: var(--pc-card-inset);
}
@media (hover: hover) {
  .pc-phone button.pc-checkbar:hover { background: var(--pc-raised); }
}

/* Home personalize entry (one button that reveals Payday, Goal, A limit). */
.pc-phone .pc-nudge {
  display: flex; flex-direction: column; gap: 10px;
  background: var(--pc-surface); border: var(--pc-card-border); box-shadow: var(--pc-card-inset);
  border-radius: 20px; padding: 14px 16px;
}
.pc-phone .pc-nudge-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
/* The 44px dismiss target overhangs the card padding so it does not push the body text down. */
.pc-phone button.pc-nudge-toggle {
  display: flex; flex-direction: row; align-items: center; flex: 1 1 auto; min-width: 0; min-height: 44px; padding: 8px 4px; justify-content: flex-start; gap: 10px;
  background: transparent; border: 0; box-shadow: none; color: var(--pc-ink); font-size: 15px; font-weight: 650; text-align: left;
}
.pc-phone button.pc-nudge-toggle::after {
  content: ''; margin-left: auto; width: 8px; height: 8px; border-right: 2px solid var(--pc-muted); border-bottom: 2px solid var(--pc-muted);
  transform: rotate(45deg) translateY(-2px); transition: transform 160ms var(--pc-ease); flex: 0 0 auto;
}
.pc-phone button.pc-nudge-toggle[aria-expanded='true']::after { transform: rotate(-135deg) translateY(-2px); }
.pc-phone .pc-nudge { padding-top: 8px; padding-bottom: 8px; }
.pc-phone .pc-nudge[data-open='true'] { padding-bottom: 14px; }
.pc-phone .pc-nudge-head > button.pc-nudge-toggle { margin: 0; }
@media (hover: hover) { .pc-phone button.pc-nudge-toggle:hover, .pc-phone button.pc-nudge-toggle:active { background: transparent; } }
.pc-phone .pc-nudge-head > button.pc-iconbtn { margin: 0 -10px 0 0; }
.pc-phone .pc-nudge-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.pc-phone button.pc-nudge-pill {
  min-height: 44px; padding: 8px 14px; border-radius: 999px; font-size: 14px; font-weight: 600;
  background: var(--pc-raised); border: 1px solid var(--pc-control-border); color: var(--pc-ink);
}

/* Round 44px confirm/dismiss buttons. */
.pc-phone button.pc-round {
  position: relative; overflow: hidden;
  width: 44px; height: 44px; min-width: 44px; min-height: 44px; padding: 0; border-radius: 999px;
  display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto;
}
.pc-phone button.pc-round-yes { background: var(--pc-ok-bg); color: var(--pc-ok); border: 1px solid var(--pc-ok); }
.pc-phone button.pc-round-no { background: var(--pc-fail-bg); color: var(--pc-fail); border: 1px solid var(--pc-fail); }
@media (hover: hover) {
  .pc-phone button.pc-round-yes:hover { filter: brightness(0.95); }
  .pc-phone button.pc-round-no:hover { filter: brightness(0.95); }
}

/* Home category pace strip. */
.pc-phone .pc-pace-card {
  background: var(--pc-surface); border: var(--pc-card-border); box-shadow: var(--pc-card-inset);
  border-radius: 20px; padding: 16px; display: flex; flex-direction: column; gap: 12px;
}
.pc-phone .pc-pace-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.pc-phone .pc-pace-head h2 { font-size: 15px; font-weight: 650; color: var(--pc-ink); }
.pc-phone .pc-pace-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 12px; }
.pc-phone .pc-pace-row { display: grid; grid-template-columns: 28px minmax(0, 1fr) auto; align-items: center; gap: 4px 10px; }
.pc-phone .pc-pace-row .pc-badge-cat { grid-row: 1 / span 2; }
.pc-phone .pc-pace-name { font-size: 14px; font-weight: 600; color: var(--pc-ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pc-phone .pc-pace-val { font-size: 13px; color: var(--pc-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.pc-phone .pc-pace-row[data-over='true'] .pc-pace-val { color: var(--pc-fail); font-weight: 600; }
.pc-phone .pc-pace-track {
  grid-column: 2 / span 2; position: relative; height: 6px; border-radius: 999px; background: var(--pc-track); overflow: visible;
}
.pc-phone .pc-pace-fill {
  height: 100%; border-radius: 999px; background: var(--pc-cat-fg, var(--pc-accent));
  transition: width 200ms var(--pc-ease);
}
.pc-phone .pc-pace-row[data-over='true'] .pc-pace-fill { background: var(--pc-fail); }
.pc-phone .pc-pace-tick {
  position: absolute; top: -2px; bottom: -2px; width: 2px; border-radius: 1px;
  background: var(--pc-ink); transform: translateX(-1px); pointer-events: none;
}

/* Inset cards: flat elevation level 1 (surface + inset top rim in dark, rule border in light). */
.pc-phone .pc-card {
  background: var(--pc-surface); border: var(--pc-card-border); box-shadow: var(--pc-card-inset);
  border-radius: 20px; padding: 16px; display: flex; flex-direction: column; gap: 8px; min-width: 0;
}
.pc-phone .pc-card > h2 { font-size: 14px; font-weight: 600; color: var(--pc-muted); letter-spacing: 0; }
/* Home week: static columns have room to read every number even at phone widths. */
.pc-phone .pc-week { gap: 6px; }
.pc-phone .pc-week-coverage { color: var(--pc-muted); font-size: 13px; }
.pc-phone ul.pc-week-days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 1px; padding: 0; margin: 6px 0 0; list-style: none; }
.pc-phone .pc-week-day { position: relative; min-width: 0; display: grid; grid-template-rows: 64px auto; justify-items: center; gap: 4px; color: var(--pc-muted); font-size: 11px; font-weight: 600; }
.pc-phone .pc-week-plot { --pc-week-height: calc(var(--pc-week-ratio, 0) * 38px); position: relative; width: 100%; display: grid; justify-items: center; align-items: end; }
.pc-phone .pc-week-amount { position: absolute; inset-inline: 0; bottom: calc(var(--pc-week-height) + 4px); overflow-wrap: anywhere; text-align: center; line-height: 1.15; color: var(--pc-ink); font-variant-numeric: tabular-nums; }
.pc-phone .pc-week-day[aria-current='date'] .pc-week-label { color: var(--pc-ink); }
.pc-phone .pc-week-track { display: flex; align-items: end; width: min(70%, 28px); height: 100%; border-bottom: 1px solid var(--pc-control-border); }
.pc-phone .pc-week-bar { display: block; width: 100%; height: var(--pc-week-height); border-radius: 4px 4px 0 0; background: var(--pc-control-border); }
.pc-phone .pc-week-day[aria-current='date'] .pc-week-bar { background: var(--pc-ink); }
.pc-phone .pc-saved-note { font-weight: 600; color: var(--pc-ok); font-size: 15px; }
.pc-phone .pc-row-item { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.pc-phone .pc-row-item + .pc-balance-after { padding-top: 10px; margin-top: 4px; border-top: 1px solid var(--pc-rule); }
.pc-phone .pc-balance-after { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 14px; }
.pc-phone .pc-balance-after .pc-money { font-weight: 650; color: var(--pc-ink); }
.pc-phone .pc-empty-block { display: flex; flex-direction: column; gap: 10px; align-items: flex-start; }
.pc-phone .pc-howto { color: var(--pc-ink); font-size: 14px; padding: 10px 12px; border-radius: 12px; background: var(--pc-raised); }
.pc-phone button.pc-block { width: 100%; min-height: 52px; font-size: 16px; border-radius: 999px; }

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
  transform: translateY(-2px) rotate(45deg); transition: transform 160ms var(--pc-ease);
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
.pc-phone textarea.pc-spending-note {
  width: 100%; min-height: 82px; resize: vertical; padding: 10px 12px; border: 1px solid var(--pc-control-border);
  border-radius: 12px; background: var(--pc-surface); color: var(--pc-ink); font: inherit;
}
.pc-phone form.pc-stack > label.pc-field,
.pc-phone .ob-month-fields > label.pc-field,
.pc-phone .ob-goal-row > label.pc-field { flex: 0 0 auto; }
.pc-phone input, .pc-phone select {
  width: 100%; min-width: 0; min-height: 48px; font-size: 17px; padding: 10px 12px;
  background: var(--pc-raised); color: var(--pc-ink); border: 1px solid var(--pc-control-border); border-radius: 12px;
  font-family: inherit; font-variant-numeric: tabular-nums;
  transition: border-color 120ms var(--pc-ease), background-color 120ms var(--pc-ease);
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
  transition: background-color 120ms var(--pc-ease), border-color 120ms var(--pc-ease), color 120ms var(--pc-ease);
}
@media (hover: hover) {
  .pc-phone button:hover { background: var(--pc-raised); }
}
.pc-phone button:active { background: var(--pc-track); }
.pc-phone button.pc-primary, .pc-phone button.primary {
  min-height: 48px; border-radius: 999px; background: var(--pc-primary); color: var(--pc-on-primary);
  border-color: var(--pc-primary); font-weight: 650;
}
.pc-phone button.pc-primary:is(:hover, :active), .pc-phone button.primary:is(:hover, :active) {
  background: var(--pc-primary-hover); border-color: var(--pc-primary-hover); color: var(--pc-on-primary);
}
.pc-phone button.pc-quiet { background: transparent; border-color: transparent; color: var(--pc-muted); padding-left: 12px; padding-right: 12px; }
@media (hover: hover) {
  .pc-phone button.pc-quiet:hover { background: var(--pc-raised); color: var(--pc-ink); }
}
/* Unavailable or waiting: solid and muted. */
.pc-phone button[aria-disabled='true'],
.pc-phone button.pc-primary[aria-disabled='true'] {
  background: var(--pc-raised); color: var(--pc-muted); border-color: var(--pc-rule); cursor: not-allowed;
}
.pc-phone :focus-visible { outline: 3px solid var(--pc-accent); outline-offset: 2px; }
.pc-phone button.pc-primary:focus-visible,
.pc-phone button.primary:focus-visible,
.pc-phone button.pc-quick-tile:focus-visible { outline-offset: 3px; }
.pc-phone summary:focus-visible { outline-offset: -3px; }
.pc-phone [tabindex='-1']:focus { outline: none; }
.pc-phone [tabindex='-1']:focus-visible { outline: 3px solid var(--pc-accent); outline-offset: 4px; border-radius: 6px; }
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

/* Floating frosted pill tab bar and extended Log cash FAB. */
.pc-phone .pc-tabbar {
  position: fixed; left: 12px; right: 12px; bottom: calc(12px + env(safe-area-inset-bottom, 0px)); z-index: 3;
  max-width: 520px; margin: 0 auto;
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 2px; padding: 4px;
  border-radius: 999px;
  background: var(--pc-frosted);
  -webkit-backdrop-filter: saturate(140%) blur(18px);
  backdrop-filter: saturate(140%) blur(18px);
  border: 1px solid var(--pc-rule);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08), var(--pc-float-shadow);
}
@supports not (backdrop-filter: blur(1px)) {
  .pc-phone .pc-tabbar { background: var(--pc-surface); }
}
.pc-phone .pc-tabbar button {
  position: relative; min-height: 56px; padding: 4px 2px;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
  background: transparent; border: 0; border-radius: 999px; color: var(--pc-muted); font-size: 12px; font-weight: 600;
}
.pc-phone .pc-tabbar button::before {
  content: ''; position: absolute; inset: 2px; border-radius: 999px; background: transparent;
  transition: background-color 160ms var(--pc-ease); z-index: 0;
}
.pc-phone .pc-tabbar button > * { position: relative; z-index: 1; }
.pc-phone .pc-tabbar button:hover, .pc-phone .pc-tabbar button:active { background: transparent; color: var(--pc-ink); }
.pc-phone .pc-tabbar button[aria-current='page'] { color: var(--pc-ink); }
.pc-phone .pc-tabbar button[aria-current='page']::before { background: var(--pc-raised); }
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
.pc-phone .pc-badge-dot {
  position: absolute; top: -2px; right: -4px; width: 10px; height: 10px; border-radius: 999px;
  background: var(--pc-ok); box-shadow: 0 0 0 2px var(--pc-surface);
}

/* Quick-action tile shape (after .pc-block / .pc-primary so it wins on equal specificity). */
.pc-phone button.pc-quick-tile {
  width: auto; min-width: 0; min-height: 76px; padding: 10px 6px; border-radius: 16px;
  display: grid; grid-template-rows: 20px minmax(2.4em, auto); justify-items: center; align-content: center; gap: 5px;
  text-align: center; font-size: 14px; font-weight: 650; line-height: 1.2;
}
.pc-phone .pc-quick-tile > svg, .pc-phone .pc-quick-tile .pc-quick-glyph, .pc-phone .pc-quick-tile .pc-quick-glyph > svg {
  width: 20px; height: 20px;
}
.pc-phone .pc-quick-label { align-self: center; max-width: 100%; text-wrap: balance; }
@media (max-width: 360px) {
  .pc-phone .pc-quick { gap: 6px; }
  .pc-phone button.pc-quick-tile { font-size: 13px; }
}
.pc-phone button.pc-quick-tile.pc-primary { box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.12); }

/* Saved for later: the third Home quick action opens its list in place below the row. */
.pc-phone .pc-quick-glyph { position: relative; display: inline-flex; }
.pc-phone .pc-quick-glyph .pc-badge-dot { top: -3px; right: -5px; }
.pc-phone button.pc-quick-tile[aria-expanded='true'] { background: var(--pc-raised); }
.pc-phone .pc-saved-panel { display: flex; flex-direction: column; gap: 12px; min-width: 0; scroll-margin-top: 12px; }
.pc-phone .pc-saved-panel > .pc-saved-head h2 { font-size: 19px; }
.pc-phone .pc-saved-fit { font-size: 14px; font-weight: 600; color: var(--pc-ok); }

/* Spending header: title plus the small Review renewals count-trigger; decisions live in its sheet. */
.pc-phone .pc-spending-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.pc-phone .pc-spending-head > h1 { min-width: 0; }
.pc-phone button.pc-renewals-trigger {
  display: inline-flex; align-items: center; flex: 0 0 auto; min-height: 44px; padding: 6px 12px; border-radius: 999px; gap: 8px; font-size: 14px; font-weight: 600;
  background: var(--pc-surface); border: 1px solid var(--pc-control-border); color: var(--pc-ink); box-shadow: var(--pc-card-inset);
}
.pc-phone .pc-renewals-count {
  min-width: 22px; height: 22px; padding: 0 6px; border-radius: 999px; background: var(--pc-pending); color: var(--pc-surface);
  font-size: 12px; font-weight: 700; line-height: 22px; text-align: center;
}
.pc-phone ul.pc-renewals-list > li { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.pc-phone ul.pc-renewals-list > li > .pc-item { flex: 1 1 140px; min-width: 0; }
.pc-phone ul.pc-renewals-list .pc-actions { flex: 0 0 auto; }
.pc-phone button.pc-renewal-btn { min-height: 44px; min-width: 44px; padding: 8px 16px; }

/* Spending: Month | Bills segmented control & Month summary visualizations. */
.pc-phone .pc-segmented { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; padding: 4px; border-radius: 12px; background: var(--pc-track); }
.pc-phone .pc-segmented button { min-height: 44px; border: 0; background: transparent; border-radius: 9px; color: var(--pc-muted); font-weight: 600; }
.pc-phone .pc-segmented button[aria-selected='true'] { background: var(--pc-surface); color: var(--pc-ink); box-shadow: 0 1px 2px rgba(17, 19, 23, 0.12); }
.pc-phone .pc-tabpanel { display: flex; flex-direction: column; gap: 16px; }
.pc-phone .pc-tabpanel h2 { font-size: 20px; }

.pc-phone .pc-month-summary {
  background: var(--pc-surface); border: var(--pc-card-border); box-shadow: var(--pc-card-inset);
  border-radius: 20px; padding: 16px; display: flex; flex-direction: column; gap: 16px;
}
.pc-phone .pc-donut-row { display: grid; grid-template-columns: 120px minmax(0, 1fr); gap: 16px; align-items: center; }
.pc-phone .pc-ring-wrap { position: relative; display: grid; place-items: center; flex: 0 0 auto; }
.pc-phone .pc-ring-svg { display: block; }
.pc-phone .pc-ring-track { stroke: var(--pc-track); }
.pc-phone .pc-seg { stroke: var(--pc-cat-fg, var(--pc-accent)); transition: stroke-dasharray 200ms var(--pc-ease), stroke-dashoffset 200ms var(--pc-ease); }
.pc-phone .pc-ring-center {
  position: absolute; inset: 0; display: grid; place-items: center; padding: 12px; text-align: center;
  font-family: var(--pc-font-serif); font-size: 18px; font-weight: 600; color: var(--pc-ink); font-variant-numeric: lining-nums tabular-nums;
}
.pc-phone .pc-donut-side { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.pc-phone .pc-legend { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.pc-phone .pc-legend li { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--pc-muted); font-variant-numeric: tabular-nums; }
.pc-phone .pc-legend-dot { width: 8px; height: 8px; border-radius: 3px; flex: 0 0 auto; background: var(--pc-cat-fg, var(--pc-muted)); }
.pc-phone .pc-legend-name { color: var(--pc-ink); font-weight: 550; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pc-phone .pc-legend-pct { margin-left: auto; color: var(--pc-muted); }

/* Burn-up pace chart. */
.pc-phone .pc-burnup-box { padding-top: 14px; border-top: 1px solid var(--pc-rule); display: flex; flex-direction: column; gap: 8px; }
.pc-phone .pc-burnup-title { font-size: 14px; font-weight: 650; color: var(--pc-ink); }
.pc-phone .pc-burnup { display: flex; flex-direction: column; gap: 6px; }
.pc-phone .pc-burnup-svg { width: 100%; height: auto; display: block; }
.pc-phone .pc-burnup-base { stroke: var(--pc-rule); stroke-width: 1; }
.pc-phone .pc-cap { stroke: var(--pc-reed-mid); stroke-width: 1.25; }
.pc-phone .pc-even { stroke: var(--pc-track); stroke-width: 1.5; }
.pc-phone .pc-actual { stroke: var(--pc-ink); stroke-width: 2.25; stroke-linecap: round; stroke-linejoin: round; }
.pc-phone .pc-proj { stroke: var(--pc-ink); stroke-width: 2; opacity: 0.7; }
.pc-phone .pc-today-dot { fill: var(--pc-surface); stroke: var(--pc-ink); stroke-width: 2; }
.pc-phone .pc-burnup-warn .pc-actual, .pc-phone .pc-burnup-warn .pc-proj, .pc-phone .pc-burnup-warn .pc-today-dot { stroke: var(--pc-pending); }
.pc-phone .pc-burnup-over .pc-actual, .pc-phone .pc-burnup-over .pc-proj, .pc-phone .pc-burnup-over .pc-today-dot { stroke: var(--pc-fail); }
.pc-phone .pc-axis { fill: var(--pc-muted); font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; }

/* Unit toggle (% | Amount) & clickable category rows. */
.pc-phone .pc-section-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.pc-phone .pc-unit-toggle { display: inline-grid; grid-template-columns: 1fr 1fr; gap: 2px; padding: 3px; border-radius: 10px; background: var(--pc-track); }
.pc-phone .pc-unit-toggle button {
  min-height: 44px; min-width: 48px; padding: 6px 12px; border: 0; border-radius: 8px;
  background: transparent; color: var(--pc-muted); font-size: 13px; font-weight: 600;
}
.pc-phone .pc-unit-toggle button[aria-pressed='true'] { background: var(--pc-surface); color: var(--pc-ink); box-shadow: 0 1px 2px rgba(17, 19, 23, 0.12); }

.pc-phone .pc-lead { font-size: 16px; font-weight: 600; font-variant-numeric: tabular-nums; text-wrap: balance; }
.pc-phone .pc-bars {
  list-style: none; margin: 0; padding: 12px 16px; display: flex; flex-direction: column; gap: 4px;
  background: var(--pc-surface); border: var(--pc-card-border); box-shadow: var(--pc-card-inset); border-radius: 20px;
}
.pc-phone .pc-bars:empty { display: none; }
.pc-phone .pc-bars > li { position: relative; padding: 10px 4px; border-radius: 12px; }
.pc-phone .pc-bars > li + li { border-top: 1px solid var(--pc-rule); border-top-left-radius: 0; border-top-right-radius: 0; }
.pc-phone .pc-bar-head { display: flex; align-items: center; gap: 10px; font-size: 15px; }
.pc-phone .pc-bar-head > .pc-bar-name { font-weight: 600; color: var(--pc-ink); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pc-phone .pc-bar-head > .pc-money { margin-left: auto; color: var(--pc-muted); font-size: 14px; text-align: right; }
.pc-phone .pc-bar-track { height: 8px; border-radius: 999px; background: var(--pc-track); overflow: hidden; margin-top: 8px; }
.pc-phone .pc-bar-fill { height: 100%; border-radius: 999px; background: var(--pc-cat-fg, var(--pc-accent)); transition: width 200ms var(--pc-ease); }
.pc-phone li[data-over='true'] .pc-bar-fill { background: var(--pc-fail); }
.pc-phone li[data-over='true'] .pc-over { color: var(--pc-fail); font-weight: 600; }
.pc-phone button.pc-row-hit {
  position: absolute; inset: 0; min-height: 44px; min-width: 44px; padding: 0; border: 0; border-radius: 12px;
  background: transparent; color: var(--pc-ink); overflow: hidden;
}
@media (hover: hover) {
  .pc-phone button.pc-row-hit:hover { background: rgba(128, 128, 128, 0.06); }
}
.pc-phone button.pc-add-row {
  width: 100%; min-height: 48px; display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  border-radius: 16px; background: var(--pc-surface); border: 1px solid var(--pc-control-border);
  color: var(--pc-ink); font-weight: 600;
}

/* Daily spend calendar. */
.pc-phone .pc-cal-card {
  background: var(--pc-surface); border: var(--pc-card-border); box-shadow: var(--pc-card-inset);
  border-radius: 20px; padding: 16px; display: flex; flex-direction: column; gap: 10px;
}
.pc-phone .pc-cal { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
.pc-phone .pc-cal-wd { text-align: center; font-size: 12px; font-weight: 600; color: var(--pc-muted); padding-bottom: 4px; }
.pc-phone .pc-cal-blank { height: 40px; }
.pc-phone .pc-cal-cell {
  height: 40px; border-radius: 8px; padding: 3px 2px;
  display: flex; flex-direction: column; align-items: center; justify-content: space-between;
  background: var(--pc-raised);
}
.pc-phone .pc-cal-cell[data-future='true'] { opacity: 0.45; }
.pc-phone .pc-cal-cell[data-today='true'] { box-shadow: inset 0 0 0 1px var(--pc-ink); }
.pc-phone .pc-cal-day { font-size: 12px; font-weight: 600; color: var(--pc-muted); font-variant-numeric: tabular-nums; line-height: 1; }
.pc-phone .pc-cal-cell[data-today='true'] .pc-cal-day { color: var(--pc-ink); }
.pc-phone .pc-cal-bar { width: 12px; border-radius: 2px; background: var(--pc-accent); transition: height 200ms var(--pc-ease); }
.pc-phone .pc-cal-bar[data-cash='true'] { border-top: 2px solid var(--pc-ink); }

/* Bills summary card and reeded bill calendar strip. */
.pc-phone .pc-bills-summary {
  background: var(--pc-surface); border: var(--pc-card-border); box-shadow: var(--pc-card-inset);
  border-radius: 20px; padding: 16px; display: flex; flex-direction: column; gap: 12px;
}
.pc-phone .pc-bills-totals { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); gap: 12px; align-items: center; }
.pc-phone .pc-bills-col { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.pc-phone .pc-bills-col-right { text-align: right; align-items: flex-end; }
.pc-phone .pc-bills-fig { font-family: var(--pc-font-serif); font-size: 26px; font-weight: 600; color: var(--pc-ink); font-variant-numeric: lining-nums tabular-nums; line-height: 1.1; }
.pc-phone .pc-bills-rings { display: flex; flex-direction: column; align-items: center; gap: 4px; }
.pc-phone .pc-bills-ring-pair { display: flex; align-items: center; gap: 6px; }
.pc-phone .pc-mini-ring { display: block; }
.pc-phone .pc-mini-ring-arc { stroke: var(--pc-ok); transition: stroke-dasharray 200ms var(--pc-ease); }
.pc-phone details.pc-inline { border-top: 1px solid var(--pc-rule); margin: 0 -16px -16px; }
.pc-phone details.pc-inline > summary { min-height: 48px; padding: 8px 16px; font-size: 14px; font-weight: 600; }
.pc-phone details.pc-inline > summary .pc-money { margin-left: auto; margin-right: 8px; font-weight: 650; }
.pc-phone .pc-inline-body { padding: 0 16px 14px; display: flex; flex-direction: column; gap: 6px; font-size: 14px; color: var(--pc-muted); }
.pc-phone .pc-inline-line { display: flex; justify-content: space-between; gap: 12px; }

.pc-phone .pc-bill-strip {
  background: var(--pc-surface); border: var(--pc-card-border); box-shadow: var(--pc-card-inset);
  border-radius: 20px; padding: 12px 14px;
}
.pc-phone .pc-bill-strip-svg { width: 100%; height: auto; display: block; }
.pc-phone .pc-strip-reed { fill: var(--pc-rule); }
.pc-phone .pc-strip-today { fill: var(--pc-ink); }
.pc-phone .pc-strip-payday { fill: var(--pc-accent); }
.pc-phone .pc-strip-reserved { fill: var(--pc-ink); }
.pc-phone .pc-strip-suggested { fill: var(--pc-surface); stroke: var(--pc-pending); }
.pc-phone .pc-strip-paid { stroke: var(--pc-ok); }

/* Bottom sheets (Log cash, Status, Category, Safe breakdown, Check a purchase, Add bill). */
.pc-phone .pc-scrim { position: fixed; inset: 0; z-index: 4; background: rgba(10, 11, 13, 0.50); }
.pc-phone .pc-sheet {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 5; max-width: 560px; margin: 0 auto; max-height: 76%;
  overflow-y: auto; overscroll-behavior: contain; background: var(--pc-surface); border-radius: 28px 28px 0 0;
  border-top: 1px solid var(--pc-silver-mid);
  padding: 0 20px calc(24px + env(safe-area-inset-bottom, 0px));
  box-shadow: var(--pc-sheet-shadow);
}
@media (prefers-color-scheme: dark) {
  .pc-phone .pc-sheet {
    border-top: 1px solid rgba(255, 255, 255, 0.12);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), var(--pc-sheet-shadow);
  }
}
.pc-phone .pc-sheet-head {
  position: sticky; top: 0; z-index: 1; display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 2px 0 10px; background: var(--pc-surface);
}
.pc-phone .pc-sheet-head > h2, .pc-phone .pc-sheet-head > .pc-cat-sheet-head { min-width: 0; }
.pc-phone .pc-sheet-head > button { flex: 0 0 auto; white-space: nowrap; }
.pc-phone .pc-grabber { display: flex; justify-content: center; padding: 10px 0 6px; cursor: grab; touch-action: none; }
.pc-phone .pc-grabber > span { width: 40px; height: 5px; border-radius: 999px; background: var(--pc-control-border); }
.pc-phone .pc-impact {
  flex: 1 1 100%; display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 4px;
  font-size: 15px; font-weight: 550; font-variant-numeric: tabular-nums;
}
.pc-phone .pc-impact > span:first-child { margin-right: auto; }
.pc-phone .pc-impact .pc-money { font-family: var(--pc-font-serif); font-size: 20px; font-weight: 600; }
.pc-phone .pc-impact[data-over='true'] { color: var(--pc-fail); }
.pc-phone .pc-cash-form > .pc-note { flex: 1 1 100%; margin-top: -6px; }
.pc-phone .pc-consent-slot { display: contents; }
.pc-phone .pc-toast {
  position: fixed; left: 12px; right: 12px; bottom: calc(88px + env(safe-area-inset-bottom, 0px)); z-index: 3;
  max-width: 520px; margin: 0 auto; box-shadow: var(--pc-float-shadow); border-radius: 20px;
  background: var(--pc-surface); border: 1px solid var(--pc-rule);
}
.pc-phone[data-toast='open'] .pc-screens { padding-bottom: calc(240px + env(safe-area-inset-bottom, 0px)); }
.pc-phone .pc-toast .pc-consent { background: var(--pc-surface); border-radius: 20px; padding: 12px 14px; gap: 4px; }
.pc-phone .pc-toast .pc-consent h3 { font-size: 16px; }
.pc-phone .pc-toast .pc-consent .pc-note { display: none; }
.pc-phone .pc-toast .pc-actions { margin-top: 6px; }
.pc-phone .pc-wish-toast {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 14px;
}
.pc-phone .pc-sheet-head h2 { font-size: 21px; }
.pc-phone .pc-sheet-body { gap: 14px; padding-top: 4px; }

/* Handoff panel (Even Hub package only): the sheet above everything, with a real link as its primary button. */
.pc-phone .pc-handoff-scrim { z-index: 8; }
.pc-phone .pc-sheet.pc-handoff { z-index: 9; max-height: 92%; padding-top: 18px; }
.pc-phone .pc-handoff-head { padding-top: 0; }
.pc-phone .pc-handoff-body { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.pc-phone .pc-handoff-body > .pc-lede { margin-top: 0; }
.pc-phone .pc-handoff-code {
  display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 14px 16px; text-align: center;
  border-radius: 16px; background: var(--pc-raised); border: 1px solid var(--pc-rule);
}
.pc-phone .pc-handoff-code-value { letter-spacing: 0.14em; padding-left: 0.14em; user-select: all; -webkit-user-select: all; }
.pc-phone a.pc-handoff-open {
  display: flex; align-items: center; justify-content: center; width: 100%; min-height: 52px; padding: 10px 16px;
  border-radius: 999px; background: var(--pc-primary); color: var(--pc-on-primary); border: 1px solid var(--pc-primary);
  font-size: 16px; font-weight: 650; line-height: 1.25; text-align: center; text-decoration: none; overflow-wrap: anywhere;
  -webkit-tap-highlight-color: transparent; touch-action: manipulation;
  transition: background-color 120ms var(--pc-ease), border-color 120ms var(--pc-ease);
}
.pc-phone a.pc-handoff-open:is(:hover, :active) { background: var(--pc-primary-hover); border-color: var(--pc-primary-hover); }
.pc-phone a.pc-handoff-open:focus-visible { outline-offset: 3px; }
.pc-phone .pc-handoff-linkrow { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
.pc-phone input.pc-handoff-link {
  flex: 1 1 160px; width: auto; font-size: 14px; font-variant-numeric: normal; text-overflow: ellipsis;
  border-color: var(--pc-control-border);
}
.pc-phone .pc-handoff-linkrow > button { flex: 0 0 auto; min-height: 48px; }
.pc-phone .pc-handoff-copy-status { flex: 1 1 100%; }
.pc-phone .pc-handoff-copy-status:empty { display: none; }
.pc-phone .pc-handoff-status { font-size: 16px; font-weight: 600; color: var(--pc-ink); }
.pc-phone .pc-handoff-status[data-state='failed'] { color: var(--pc-fail); }
.pc-phone .pc-handoff-status[data-state='success'] { color: var(--pc-ok); }
.pc-phone .pc-handoff-time { margin-top: -8px; font-variant-numeric: tabular-nums; }
.pc-phone .pc-handoff-actions { padding-top: 2px; }
.pc-phone .pc-handoff-actions > button { flex: 1 1 140px; }
.pc-phone .pc-cash-form > button { flex: 1 1 100%; }
.pc-phone .pc-consent {
  border: 2px solid var(--pc-accent); border-radius: 16px; padding: 14px; display: flex; flex-direction: column; gap: 8px;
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
@keyframes pc-toast-in { from { transform: translateY(16px); } to { transform: none; } }
.pc-phone .pc-toast .pc-consent { animation: none; }

/* Sheet receipt, pace pair, voice chips, and struck check result card. */
.pc-phone .pc-receipt { display: flex; flex-direction: column; gap: 10px; }
.pc-phone .pc-receipt-row { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; font-size: 15px; }
.pc-phone .pc-receipt-row .pc-money { font-family: var(--pc-font-serif); font-size: 17px; font-weight: 600; }
.pc-phone .pc-receipt-total { padding-top: 10px; border-top: 1px solid var(--pc-rule); font-weight: 650; }
.pc-phone .pc-receipt-total .pc-money { font-size: 22px; }
.pc-phone .pc-cat-sheet-head { display: flex; align-items: center; gap: 12px; }
.pc-phone .pc-pace-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.pc-phone .pc-pace-metric { background: var(--pc-raised); border-radius: 14px; padding: 10px 12px; display: flex; flex-direction: column; gap: 2px; }
.pc-phone .pc-pace-metric .pc-money { font-family: var(--pc-font-serif); font-size: 20px; font-weight: 600; color: var(--pc-ink); }
.pc-phone .pc-word-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.pc-phone button.pc-word-chip {
  min-height: 44px; padding: 6px 12px; border-radius: 999px; display: inline-flex; align-items: center; gap: 6px;
  font-size: 14px; background: var(--pc-raised); border: 1px solid var(--pc-rule);
}
.pc-phone .pc-check-result {
  background: linear-gradient(180deg, var(--pc-tile-top), var(--pc-tile-bottom)); color: var(--pc-tile-ink);
  color-scheme: dark; border-radius: 20px; padding: 16px;
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.10);
  display: flex; flex-direction: column; gap: 8px;
}
.pc-phone .pc-check-result[data-decision='YES'] .pc-check-verdict { color: var(--pc-tile-ok); }
.pc-phone .pc-check-result[data-decision='NO'] .pc-check-verdict { color: var(--pc-tile-fail); }
.pc-phone .pc-check-result[data-decision='CLARIFY'] .pc-check-verdict,
.pc-phone .pc-check-result[data-decision='REFRESH_REQUIRED'] .pc-check-verdict { color: var(--pc-tile-pending); }
.pc-phone .pc-check-verdict { font-size: 24px; font-weight: 700; letter-spacing: -0.02em; }
.pc-phone .pc-check-reason { font-size: 15px; color: var(--pc-tile-ink); }
.pc-phone .pc-check-result .pc-saved-note { color: var(--pc-tile-ok); }
.pc-phone .pc-check-result button.pc-primary { background: var(--pc-silver-mid); border-color: var(--pc-silver-mid); color: var(--pc-tile-bottom); }
.pc-phone .pc-check-result button.pc-primary:is(:hover, :active) { background: var(--pc-alabaster); border-color: var(--pc-alabaster); color: var(--pc-tile-bottom); }
.pc-phone .pc-check-result button.pc-quiet { color: var(--pc-tile-muted); }
@media (hover: hover) {
  .pc-phone .pc-check-result button.pc-quiet:hover { background: rgba(255, 255, 255, 0.08); color: var(--pc-tile-ink); }
}

/* Grouped lists: flat inset surface, hairlines between rows. */
.pc-phone ul.pc-list {
  list-style: none; margin: 0; padding: 0 16px; display: flex; flex-direction: column;
  background: var(--pc-surface); border: var(--pc-card-border); box-shadow: var(--pc-card-inset); border-radius: 20px;
}
.pc-phone ul.pc-list:empty { display: none; }
.pc-phone ul.pc-list > li {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px;
  padding: 14px 0; border-bottom: 1px solid var(--pc-rule); min-width: 0;
}
.pc-phone ul.pc-list > li:last-child { border-bottom: 0; }
.pc-phone .pc-item { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1 1 120px; }
/* Bill items grid the leading badge (appended last in .pc-item so positional destructuring stays intact). */
.pc-phone ul.pc-bills-list > li { gap: 8px 10px; }
.pc-phone ul.pc-bills-list > li .pc-item {
  display: grid; grid-template-columns: 36px minmax(0, 1fr); column-gap: 10px; row-gap: 2px; align-items: start;
  flex: 1 1 150px;
}
.pc-phone ul.pc-bills-list > li .pc-item > .pc-badge-cat { grid-column: 1; grid-row: 1 / span 4; align-self: center; }
.pc-phone ul.pc-bills-list > li .pc-item > :not(.pc-badge-cat) { grid-column: 2; }
.pc-phone .pc-bill-paid-mark { color: var(--pc-ok); display: inline-flex; align-items: center; }

.pc-phone section.pc-section > h3 { margin-top: 8px; }
.pc-phone .pc-item-title { font-weight: 600; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.pc-phone .pc-item-meta { color: var(--pc-muted); font-size: 14px; overflow-wrap: anywhere; }
.pc-phone .pc-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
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
.pc-phone li.pc-day {
  padding: 10px 0 6px; font-size: 13px; font-weight: 650; color: var(--pc-muted);
  border-bottom: 1px solid var(--pc-rule);
}
.pc-phone li[data-kind='pending'] .pc-tag { color: var(--pc-pending); }
.pc-phone li[data-kind='pending'] .pc-item-title, .pc-phone li[data-kind='nonspending'] .pc-item-title { color: var(--pc-muted); font-weight: 500; }
.pc-phone [data-testid='card-not-counted'] .pc-money { color: var(--pc-muted); font-size: 14px; }
.pc-phone li[data-status='UNDONE'] .pc-item-title { text-decoration: line-through; color: var(--pc-muted); }
.pc-phone .pc-empty {
  color: var(--pc-muted); font-size: 15px; padding: 16px; background: var(--pc-surface);
  border: var(--pc-card-border); box-shadow: var(--pc-card-inset); border-radius: 20px;
}
.pc-phone .pc-card .pc-empty { padding: 0; background: none; border: 0; box-shadow: none; }

/* Saved decision cards: each item is its own elevated card with verdict pill and budget impact bar. */
.pc-phone .pc-saved-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.pc-phone .pc-saved-head > h1 { min-width: 0; }
.pc-phone .pc-saved-head > button { flex: 0 0 auto; white-space: nowrap; }
.pc-phone ul.pc-list.pc-cards { background: transparent; border: 0; box-shadow: none; padding: 0; gap: 12px; border-radius: 0; }
.pc-phone ul.pc-list.pc-cards > li {
  background: var(--pc-surface); border: var(--pc-card-border); box-shadow: var(--pc-card-inset);
  border-radius: 20px; padding: 16px; border-bottom: var(--pc-card-border);
  flex-direction: column; align-items: stretch; gap: 12px;
}
.pc-phone ul.pc-list.pc-cards > li .pc-item {
  display: grid; grid-template-columns: 40px minmax(0, 1fr) auto; column-gap: 12px; row-gap: 4px; align-items: start;
}
.pc-phone ul.pc-list.pc-cards > li .pc-item > .pc-badge-cat { grid-column: 1; grid-row: 1 / span 2; }
.pc-phone ul.pc-list.pc-cards > li .pc-item > .pc-item-title { grid-column: 2; grid-row: 1; }
.pc-phone ul.pc-list.pc-cards > li .pc-item > .pc-item-meta:not([data-testid^='wish-result-']) { grid-column: 2 / span 2; grid-row: 2; }
.pc-phone ul.pc-list.pc-cards > li .pc-item > .pc-verdict { grid-column: 3; grid-row: 1; justify-self: end; }
.pc-phone ul.pc-list.pc-cards > li .pc-item > [data-testid^='wish-result-'] { grid-column: 1 / span 3; grid-row: 3; margin-top: 6px; }
.pc-phone ul.pc-list.pc-cards > li .pc-item > [data-testid^='wish-result-']:empty { display: none; }
.pc-phone ul.pc-list.pc-cards > li .pc-item > [data-testid^='wish-status-'] { grid-column: 1 / span 3; grid-row: 4; }
.pc-phone ul.pc-list.pc-cards > li .pc-item > .pc-impact-wrap { grid-column: 1 / span 3; grid-row: 5; margin-top: 6px; }
.pc-phone ul.pc-list.pc-cards > li .pc-actions { justify-content: space-between; flex-wrap: nowrap; }
.pc-phone ul.pc-list.pc-cards > li .pc-actions > button.pc-primary { flex: 1 1 auto; }

.pc-phone .pc-verdict {
  display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px; border-radius: 999px;
  font-size: 12px; font-weight: 650; background: var(--pc-raised); color: var(--pc-decision); white-space: nowrap;
}
.pc-phone li[data-decision='YES'] .pc-verdict { background: var(--pc-ok-bg); }
.pc-phone li[data-decision='NO'] .pc-verdict { background: var(--pc-fail-bg); }
.pc-phone li[data-decision='CLARIFY'] .pc-verdict,
.pc-phone li[data-decision='REFRESH_REQUIRED'] .pc-verdict { background: var(--pc-pending-bg); }

.pc-phone .pc-impact-wrap { display: flex; flex-direction: column; gap: 4px; }
.pc-phone .pc-impact-bar { position: relative; height: 8px; border-radius: 999px; background: var(--pc-track); overflow: hidden; display: flex; }
.pc-phone .pc-impact-fit { height: 100%; background: var(--pc-ok); transition: width 200ms var(--pc-ease); }
.pc-phone .pc-impact-over { height: 100%; background: var(--pc-fail); transition: width 200ms var(--pc-ease); }
.pc-phone .pc-impact-safe-tick { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--pc-ink); }
.pc-phone .pc-impact-bar[data-stale='true'] .pc-impact-fit,
.pc-phone .pc-impact-bar[data-stale='true'] .pc-impact-over { background: var(--pc-silver-lo); }

/* Saved-item answers keep their meaning colour (phone-scoped, independent of the host page). */
.pc-phone li[data-decision] { --pc-decision: var(--pc-muted); }
.pc-phone li[data-decision='YES'] { --pc-decision: var(--pc-ok); }
.pc-phone li[data-decision='NO'] { --pc-decision: var(--pc-fail); }
.pc-phone li[data-decision='CLARIFY'], .pc-phone li[data-decision='REFRESH_REQUIRED'] { --pc-decision: var(--pc-pending); }
.pc-phone li[data-decision] [data-testid^='wish-result-'] { color: var(--pc-decision); font-weight: 550; }

/* Settings: privacy card, sentence-case groups, 32px row icons, lifted open disclosures. */
.pc-phone .pc-settings { gap: 18px; }
.pc-phone .pc-privacy-card {
  background: var(--pc-surface); border: var(--pc-card-border); box-shadow: var(--pc-card-inset);
  border-radius: 20px; overflow: hidden;
}
.pc-phone .pc-row-title { font-weight: 600; font-size: 16px; color: var(--pc-ink); }
.pc-phone .pc-settings-group { display: flex; flex-direction: column; gap: 8px; }
.pc-phone .pc-settings-group > h2.pc-group-title { font-size: 15px; font-weight: 600; color: var(--pc-muted); letter-spacing: 0; padding: 0 4px; }
.pc-phone .pc-not-advice { font-weight: 600; font-size: 15px; }
.pc-phone .pc-reset { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; padding-top: 4px; }
.pc-phone .pc-reset-confirm { display: flex; flex-direction: column; gap: 10px; width: 100%; padding: 12px; border-radius: 12px; background: var(--pc-fail-bg); }
.pc-phone .pc-reset-q { font-size: 15px; }
.pc-phone button.pc-danger { background: var(--pc-fail); border-color: var(--pc-fail); color: var(--pc-surface); font-weight: 650; }
.pc-phone button.pc-danger:is(:hover, :active) { background: var(--pc-fail); border-color: var(--pc-fail); color: var(--pc-surface); filter: brightness(0.92); }
.pc-phone .pc-settings-list {
  display: flex; flex-direction: column; background: var(--pc-surface);
  border: var(--pc-card-border); box-shadow: var(--pc-card-inset); border-radius: 20px; overflow: hidden;
}
.pc-phone .pc-settings-list > section { gap: 0; }
.pc-phone .pc-settings-list > section > .pc-storage-notice { margin: 0; padding: 0 16px 14px; }
.pc-phone .pc-settings-list > section + section { border-top: 1px solid var(--pc-rule); }
.pc-phone details.pc-disclosure { position: relative; }
.pc-phone details.pc-disclosure[open] { background: var(--pc-raised); border-top: 1px solid var(--pc-rule); }
@media (prefers-color-scheme: dark) {
  .pc-phone details.pc-disclosure[open]::before {
    content: ''; position: absolute; inset: 0 0 auto 0; height: 72px; pointer-events: none;
    background: radial-gradient(90% 100% at 50% 0%, rgba(213, 216, 220, 0.06), transparent 75%);
  }
}
.pc-phone details.pc-disclosure > summary { min-height: 60px; position: relative; z-index: 1; }
.pc-phone .pc-summary-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.pc-phone .pc-summary-title { font-weight: 600; font-size: 16px; overflow-wrap: anywhere; }
.pc-phone .pc-summary-meta { color: var(--pc-muted); font-size: 14px; overflow-wrap: anywhere; }
.pc-phone .pc-disclosure-body { position: relative; z-index: 1; display: flex; flex-direction: column; gap: 12px; padding: 4px 16px 18px; min-width: 0; }
.pc-phone .pc-disclosure-body ul.pc-list { background: none; border: 0; box-shadow: none; border-radius: 0; padding: 0; border-top: 1px solid var(--pc-rule); border-bottom: 1px solid var(--pc-rule); }
.pc-phone .pc-disclosure-body .pc-empty { padding: 0; background: none; border: 0; box-shadow: none; font-size: 14px; }
.pc-phone .pc-options li[data-status='current'] .pc-tag { color: var(--pc-ok); }
.pc-phone .pc-plan { display: flex; flex-direction: column; gap: 2px; }
.pc-phone .pc-plan[data-testid='plan-live'] { gap: 10px; }
.pc-phone .pc-plan-notice {
  display: flex; flex-direction: column; gap: 6px; margin: 0 0 12px; padding: 12px 14px; border-radius: 14px;
  background: var(--pc-surface); border: 1px solid var(--pc-rule); font-size: 15px;
}
.pc-phone .pc-plan-notice[hidden] { display: none; }
.pc-phone .pc-plan-notice > p { margin: 0; overflow-wrap: anywhere; }
.pc-phone .pc-about { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 6px; font-size: 15px; }
.pc-phone section.pc-setting-row { flex-direction: row; align-items: center; justify-content: space-between; gap: 12px; min-height: 64px; padding: 10px 16px; }
.pc-phone .pc-setting-lead { display: flex; align-items: center; gap: 12px; min-width: 0; }
.pc-phone button.pc-switch { min-width: 72px; border-radius: 999px; font-weight: 600; }
.pc-phone button.pc-switch[aria-checked='true'] { background: var(--pc-primary); color: var(--pc-on-primary); border-color: var(--pc-primary); }

/* First run (onboarding): welcome backdrop, segmented bar, icon option cards, struck tip card. */
.pc-phone .pc-firstrun { flex: 1 0 auto; width: 100%; max-width: 560px; margin: 0 auto; display: flex; flex-direction: column; padding: 8px 20px calc(24px + env(safe-area-inset-bottom, 0px)); }
.pc-phone .onboarding:not([data-step='done']) { min-height: 100%; position: relative; }
.pc-phone .onboarding .ob-top { position: relative; z-index: 1; display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 52px; }
.pc-phone .onboarding button.ob-quiet { background: transparent; border-color: transparent; color: var(--pc-muted); padding: 10px 12px; }
@media (hover: hover) {
  .pc-phone .onboarding button.ob-quiet:hover { background: var(--pc-raised); color: var(--pc-ink); }
}
.pc-phone .onboarding .ob-top button.ob-quiet:first-child { margin-left: -12px; }
.pc-phone .onboarding .ob-top button.ob-quiet:last-child { margin-right: -12px; }
.pc-phone .onboarding .ob-top-spacer { flex: 0 0 48px; }
.pc-phone .onboarding .ob-dots { flex: 1 1 auto; display: flex; gap: 4px; max-width: 180px; }
.pc-phone .onboarding .ob-dots span { flex: 1; height: 4px; border-radius: 999px; background: var(--pc-track); }
.pc-phone .onboarding .ob-dots span[data-on='true'] { background: var(--pc-ink); }
.pc-phone .onboarding .ob-body { position: relative; flex: 1 0 auto; display: flex; flex-direction: column; flex-wrap: nowrap; align-items: stretch; gap: 16px; padding-top: 12px; min-width: 0; }
.pc-phone .onboarding .ob-welcome { padding-top: 24px; gap: 18px; overflow: hidden; }
.pc-phone .onboarding .ob-welcome > *:not(.ob-backdrop) { position: relative; z-index: 1; }
.pc-phone .onboarding .ob-backdrop { position: absolute; inset: 0 0 auto 0; width: 100%; height: 300px; z-index: 0; pointer-events: none; }
.pc-phone .onboarding .ob-backdrop-ring { stroke: var(--pc-reed-mid); opacity: 0.25; }
.pc-phone .onboarding .ob-backdrop-reed { fill: var(--pc-reed-mid); opacity: 0.25; }
@media (prefers-color-scheme: dark) {
  .pc-phone .onboarding .ob-backdrop-ring { stroke: var(--pc-silver-lo); opacity: 0.35; }
  .pc-phone .onboarding .ob-backdrop-reed { fill: var(--pc-reed-light); opacity: 0.30; }
}
.pc-phone .onboarding .ob-mark { line-height: 0; color: var(--pc-ink); margin-bottom: 12px; }
.pc-phone .onboarding .ob-lockup { height: 72px; width: auto; }
.pc-phone .onboarding .ob-title { font-size: 30px; line-height: 1.12; }
.pc-phone .onboarding .ob-lede { font-size: 17px; }
.pc-phone .onboarding .ob-note { color: var(--pc-muted); font-size: 14px; overflow-wrap: anywhere; }
.pc-phone .onboarding .ob-foot { margin-top: auto; padding-top: 20px; display: flex; flex-direction: column; }
.pc-phone .onboarding .ob-body > .ob-foot {
  position: sticky; bottom: 0; z-index: 1; padding-top: 12px; padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px));
  margin-bottom: calc(-12px - env(safe-area-inset-bottom, 0px)); background: var(--pc-ground);
}
.pc-phone .onboarding .ob-foot button.primary { width: 100%; min-height: 52px; font-size: 16px; border-radius: 999px; }
.pc-phone .onboarding .ob-group { margin: 0; padding: 0; border: 0; min-width: 0; display: flex; flex-direction: column; gap: 10px; }
.pc-phone .onboarding .ob-option {
  display: flex; align-items: center; gap: 12px; min-height: 64px; padding: 12px 16px; cursor: pointer;
  background: var(--pc-surface); border: 1px solid var(--pc-rule); border-radius: 16px;
}
.pc-phone .onboarding .ob-option > input[type='radio'] { order: 2; }
.pc-phone .onboarding .ob-option:has(input:checked) { border-color: var(--pc-accent); background: var(--pc-raised); box-shadow: inset 0 0 0 2px var(--pc-accent); }
.pc-phone .onboarding .ob-plan { gap: 12px; }
.pc-phone .onboarding .ob-plancard {
  display: flex; flex-direction: column; gap: 8px; padding: 14px 16px; background: var(--pc-surface); border: 1px solid var(--pc-rule); border-radius: 16px;
}
.pc-phone .onboarding .ob-plancard[data-featured='true'] { border-color: var(--pc-accent); box-shadow: inset 0 0 0 2px var(--pc-accent); }
.pc-phone .onboarding .ob-plancard h2 { margin: 0; }
.pc-phone .onboarding .ob-plan-price { margin: 0; font-size: 28px; font-weight: 650; line-height: 1.1; font-variant-numeric: tabular-nums; }
.pc-phone .onboarding .ob-nowrap { white-space: nowrap; }
.pc-phone .onboarding .ob-plan-test { color: var(--pc-ink); background: var(--pc-track); border-radius: 10px; padding: 8px 10px; }
.pc-phone .onboarding .ob-plancard :is(button, .ob-own-form > button) { width: 100%; min-height: 48px; font-size: 16px; }
.pc-phone .onboarding .ob-plancard :is(button.primary, .ob-own-form > button.primary) { min-height: 52px; border-radius: 999px; }
.pc-phone .onboarding .ob-plancard button[aria-disabled='true'] { opacity: 0.6; }
.pc-phone .onboarding .ob-own-form { display: flex; flex-direction: column; align-items: stretch; gap: 10px; margin-top: 2px; min-width: 0; }
.pc-phone .onboarding .ob-own-form .ob-field { font-size: 14px; font-weight: 600; color: var(--pc-ink); }
.pc-phone .onboarding .ob-own-form .ob-field :is(select, input) {
  width: 100%; box-sizing: border-box; min-height: 48px; padding: 10px 12px; font: inherit; font-weight: 400; font-size: 16px;
  color: var(--pc-ink); background: var(--pc-ground); border: 1px solid var(--pc-rule); border-radius: 12px;
}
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
.pc-phone .onboarding .ob-month-fields { display: flex; flex-direction: column; gap: 12px; }
.pc-phone .onboarding fieldset.ob-goal-row { display: flex; flex-direction: column; gap: 10px; margin: 0; padding: 12px 0 0; min-width: 0; border: 0; border-top: 1px solid var(--pc-rule); }
.pc-phone .onboarding fieldset.ob-goal-row:first-of-type { border-top: 0; padding-top: 0; }
.pc-phone .onboarding button.ob-goal-remove { align-self: flex-start; min-height: 44px; margin-left: -12px; margin-top: -4px; }
.pc-phone .onboarding button.ob-goal-add { align-self: flex-start; min-height: 48px; }
.pc-phone .onboarding .ob-limits-extra:empty { display: none; }
.pc-phone .onboarding .ob-limits-toggle { border-bottom: 0; }
.pc-phone .onboarding .ob-field-hint { font-size: 13px; font-weight: 400; color: var(--pc-muted); }
.pc-phone .onboarding .ob-foot button.ob-notnow { margin-top: 4px; min-height: 48px; width: 100%; font-size: 16px; }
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
  background: var(--pc-surface); border: 1px solid var(--pc-rule); border-radius: 16px;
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
  font-family: var(--pc-font-serif); font-size: 24px; font-weight: 600; letter-spacing: -0.015em; line-height: 1.25;
  padding: 20px 18px; border-radius: 20px; color: var(--pc-tile-ink);
  background: linear-gradient(180deg, var(--pc-tile-top), var(--pc-tile-bottom));
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.10);
}
.pc-phone .ob-summary { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
.pc-phone .ob-summary-meta { color: var(--pc-muted); font-size: 14px; }
.pc-phone .ob-summary .ob-error { color: var(--pc-fail); font-size: 14px; font-weight: 500; }
.pc-phone .ob-summary .ob-error:empty { display: none; }
.pc-phone .ob-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.pc-phone .ob-summary .ob-soon { align-self: stretch; margin-top: 8px; }
.pc-phone .ob-summary .ob-option-title { font-weight: 600; font-size: 16px; }
.pc-phone .ob-summary .ob-soon-row > summary { padding-left: 0; gap: 8px; }
.pc-phone .ob-summary .ob-how { display: none; }
.pc-phone .ob-summary .ob-soon-row > summary::after { margin-left: auto; }
.pc-phone .ob-summary .ob-subtitle { margin-top: 0; }
.pc-phone .onboarding .ob-panel > button.primary { align-self: stretch; }

@media (max-width: 480px) {
  /* The demo frame is narrower than the viewport; reserve room for the live-source label. */
  body[data-mode="demo"] .pc-phone .pc-brand-name { display: none; }
  .pc-phone .pc-screens { padding-left: 16px; padding-right: 16px; }
  .pc-phone .pc-appbar { padding-left: 16px; padding-right: 8px; }
  .pc-phone .pc-firstrun { padding-left: 16px; padding-right: 16px; }
  .pc-phone .pc-hero { font-size: 52px; }
  .pc-phone .pc-actions.pc-wide { width: 100%; }
  .pc-phone .pc-actions.pc-wide button { flex: 1 1 auto; }
  .pc-phone form.pc-stack > button { align-self: stretch; }
}
/* Very narrow phones: the icon alone stands for the brand so the sample/live label never truncates. */
@media (max-width: 359px) {
  .pc-phone .pc-brand-name { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
}
.pc-phone .pc-chat .pc-stack { display: flex; flex-direction: column; gap: 16px; align-items: stretch; }
.pc-phone .pc-chat p { margin: 0; line-height: 1.5; overflow-wrap: anywhere; }
.pc-phone .pc-chat textarea { width: 100%; min-height: 96px; box-sizing: border-box; }
.pc-phone .pc-chat label { display: flex; gap: 10px; align-items: center; }
.pc-phone .pc-chat-reply { white-space: pre-wrap; }
@media (prefers-reduced-motion: reduce) {
  .pc-phone *, .pc-phone *::before, .pc-phone *::after { transition-duration: 0.01ms !important; animation: none !important; }
}
`;
