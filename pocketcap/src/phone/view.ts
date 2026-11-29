import { CHAT_DISCLOSURE, type ChatSession, type ChatContext } from '../app/aiChat.ts';
/**
 * DOM view of the Two Cents phone app: the screen the Even app WebView loads. Safe DOM creation
 * only (createElement + textContent; never HTML string parsing). Persistent forms keep focus and
 * typed text; lists are keyed so a focused button survives re-renders. Action buttons use
 * aria-disabled (not `disabled`) so focus is not lost while a request is pending; the controller
 * ignores taps that are not allowed, so a duplicate tap is always harmless.
 *
 * Layout: an optional full-screen first run, then a compact app bar (its data chip opens a short
 * data-status sheet), three tabs (Home, Spending, Settings), and an inline Saved for later panel on Home.
 * Log cash uses a bottom sheet: amount + live impact, one explicit "Log X cash" button (nothing is logged
 * without it), then an Undo toast. The logged-cash history lives on Spending.
 */
import { CURRENCY_SYMBOLS, snapshotCurrency, type CashEntry, type SupportedCurrency, type VerdictDecision, type WishlistItem } from '../contracts/index.ts';
import { cloneLockup } from '../app/brand.ts';
import { SPENDING_NOTE_MAX, SPENDING_NOTE_PRIVACY, type SpendingNoteHooks } from '../app/spendingNote.ts';
import {
  BYOK_BILLING_NAME, BYOK_COPY, BYOK_PROVIDER_IDS, BYOK_PROVIDER_LABEL, BYOK_TEST_TEXT, VOICE_TEXT, byokSupportsStt, isByokKey, isByokProvider, type ByokHooks, type ByokProviderId,
} from '../app/byok.ts';
import type { HostedAiHooks } from '../app/hostedAi.ts';
import { PLAN_COPY, describePlan, planIsUsable, type PlanHooks } from '../app/plan.ts';
import { PhoneController, type CashFlow, type OpStatus, type PhoneState } from './controller.ts';
import { PHONE_SCREENS, PHONE_TABS, SAVED_REASON, TAB_LABELS, daysText, displayLabel, tabForKey, type PhoneTab, type PhoneTarget } from './copy.ts';
import {
  buildMonthlySummary,
  categoryLabel,
  deriveBills,
  deriveBillsOutlook,
  deriveCategories,
  deriveCategoryItems,
  deriveCategoryPace,
  deriveCategoryShares,
  deriveDailyAllowance,
  deriveDailySpend,
  deriveWeekSpend,
  deriveLimitPace,
  deriveProfile,
  deriveSafeBreakdown,
  deriveSafeToSpend,
  type BillRow,
  type CategoryOption,
  type SummaryRow,
} from './derive.ts';
import { centsToInput, eur as formatMoney, eurCompact as formatMoneyCompact, isoToDateInput, monthLabel, parseMoneyInput, shortDay } from './format.ts';
import { categoryBadge, icon, neutralBadge, tabIcon, toneFor, type IconName } from './icons.ts';
import { billStrip, burnUp, dayCalendar, milledRing, miniRing, ringChart } from './charts.ts';
import {
  EXPLANATION_OPTIONS,
  howToAsk,
  NOT_ADVICE,
  PHONE_LIMITATIONS,
  PLAN_DETAIL,
  PLAN_TITLE,
  RESET_QUESTION,
  STALE_NOTE,
  aboutLines,
  aboutMetaText,
  profileNoteText,
  sourceChipText,
  statusLines,
  type DataSourceView,
} from './messages.ts';

/** What Spending > Month shows about card activity (in memory only; set by the host). */
export type CardSpendingPanel =
  | { readonly state: 'none' }
  /** A balances-only grant, or the read failed: one plain sentence. */
  | { readonly state: 'notShared' | 'error'; readonly message: string }
  | { readonly state: 'ready'; readonly spending: CardSpending; readonly message: string | null };
import { DECISION_WORDS, displayedCashCents, nextSelection, postedCashView, wishlistRowView } from './viewModel.ts';
import { PHONE_CSS, PHONE_STYLE_ID } from './styles.ts';
import type { PhoneData } from './port.ts';
import type { CardSpending, SpendingRow } from '../sources/etherfiSpending.ts';

/** The latest answer the glasses or phone gave, as the Home card shows it (plain words, no codes). */
export interface LastAnswer {
  readonly decision: VerdictDecision;
  /** e.g. "€150.00 · Electronics". */
  readonly title: string;
  /** One sentence. */
  readonly reason: string;
  readonly canSave: boolean;
  readonly saved: boolean;
  readonly origin?: 'glasses' | 'phone';
  /** Optional quiet source label when AI assisted (e.g. "Two Cents demo AI" or "Your OpenRouter key"). */
  readonly aiLabel?: string;
  /** What the speech-to-text heard, with the provider, when this answer came from voice (real route only). */
  readonly heard?: string;
}

/** Where the Home card gets the last answer from (the shared checkout session in the app). */
export interface LastAnswerSource {
  subscribe(listener: (answer: LastAnswer | null) => void): () => void;
  save(): void;
}

export interface MountOptions {
  readonly chat?: { session: ChatSession; context(includeNote: boolean): ChatContext };
  /** Shown above the screens, e.g. for the isolated harness: "actions go to a test fixture". */
  readonly harnessNotice?: string;
  /** Inject the scoped stylesheet into document.head (default true). */
  readonly injectStyles?: boolean;
  /** Start on the full-screen first run (its content is mounted into `firstRunHost`). */
  readonly firstRun?: boolean;
  /** Feeds the Check a purchase sheet. */
  readonly lastAnswer?: LastAnswerSource;
  /** Phone-native "Check a purchase" wired to the same checkout session as the glasses. */
  readonly checkPurchase?: { readonly submit: (text: string) => Promise<void> };
  /** Settings > Demo mode switch. Without it the row is not shown (never inside the Even app). */
  readonly demoMode?: { readonly initial: boolean; readonly onChange: (on: boolean) => void };
  /**
   * "Try a sample check" on the empty Home answer card and the empty Saved tab (browser preview
   * only). Without it those empty states show how to ask on the glasses instead.
   */
  readonly sampleCheck?: () => void;
  /** Settings > About this data > Reset app data (after an in-app confirm). Without it the button is not shown. */
  readonly resetData?: () => void;
  /** Settings > Explanation style > "Explain with AI" (your own OpenAI, Claude or OpenRouter key). Without it the block is not shown. */
  readonly byok?: ByokHooks;
  /** Optional server-funded demo AI discovered via /health. Hidden when unavailable. */
  readonly hostedAi?: HostedAiHooks;
  /** The Two Cents plan (Settings > Plan, and the one-time notices). Hidden until the server says billing is set up. */
  readonly plan?: PlanHooks;
  readonly spendingNote?: SpendingNoteHooks;
}

export interface PhoneMount {
  readonly root: HTMLElement;
  /** Empty container shown full-screen while the first run is active. */
  readonly firstRunHost: HTMLElement;
  /** Body of Settings > Money source (filled by the first-run module). */
  readonly moneySourceHost: HTMLElement;
  showFirstRun(show: boolean): void;
  /** Opens a tab; 'saved' opens Home with Saved for later expanded. */
  goTo(tab: PhoneTarget): void;
  /** Opens Settings > Explanation style on the "Use my own AI key" input and focuses it. */
  openByok(): void;
  /** Opens Settings > Plan. */
  openPlan(): void;
  setDemoMode(on: boolean): void;
  /** Focuses the heading of whatever is showing (the first run or the current tab). */
  focusHeading(): void;
  setMoneySourceSummary(text: string): void;
  /** Where the bank balance comes from: updates the Home chip, About this data and the profile. */
  setDataSource(source: DataSourceView): void;
  /** Card transactions for Spending > Month (merchant names stay in this view; never sent anywhere). */
  setCardSpending(panel: CardSpendingPanel): void;
  /** False when nothing can be saved on this phone: About this data then says so instead of claiming encryption. */
  setSaveStatus(saved: boolean): void;
  destroy(): void;
}

type Props = {
  className?: string;
  text?: string;
  testId?: string;
  attrs?: Record<string, string>;
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Node[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.className) node.className = props.className;
  if (props.text !== undefined) node.textContent = props.text;
  if (props.testId) node.dataset.testid = props.testId;
  for (const [k, v] of Object.entries(props.attrs ?? {})) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

function button(text: string, testId: string, onClick: () => void, className?: string): HTMLButtonElement {
  const b = el('button', { text, testId, attrs: { type: 'button' }, ...(className ? { className } : {}) });
  b.addEventListener('click', () => {
    if (b.getAttribute('aria-disabled') === 'true') return;
    onClick();
  });
  return b;
}

/** Moves a button's plain label into a visually-hidden span and appends a decorative SVG icon. */
function setIconButton(b: HTMLButtonElement, iconName: IconName, size = 20): HTMLButtonElement {
  const label = b.textContent ?? '';
  b.replaceChildren(el('span', { className: 'visually-hidden', text: label }), icon(iconName, { size }));
  return b;
}

function maskMoney(currency: SupportedCurrency): string {
  return `${CURRENCY_SYMBOLS[currency]}••••`;
}

function setBlocked(b: HTMLElement, blocked: boolean): void {
  if (blocked) b.setAttribute('aria-disabled', 'true');
  else b.removeAttribute('aria-disabled');
}

function setText(node: Node, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

/**
 * The drag handle at the top of a bottom sheet. Dragging it down far enough dismisses the sheet;
 * it is decorative for assistive tech (Close and Escape do the same).
 */
function grabber(onDismiss: () => void): HTMLElement {
  const g = el('div', { className: 'pc-grabber', attrs: { 'aria-hidden': 'true' } }, el('span'));
  let startY: number | null = null;
  let dy = 0;
  const sheetOf = (): HTMLElement | null => g.parentElement;
  g.addEventListener('pointerdown', (e) => {
    startY = e.clientY;
    dy = 0;
    try {
      g.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic pointer */
    }
  });
  g.addEventListener('pointermove', (e) => {
    if (startY === null) return;
    dy = Math.max(0, e.clientY - startY);
    const sheet = sheetOf();
    if (sheet) sheet.style.transform = dy > 0 ? `translateY(${dy}px)` : '';
  });
  const end = (dismiss: boolean): void => {
    if (startY === null) return;
    startY = null;
    const sheet = sheetOf();
    if (sheet) sheet.style.transform = '';
    if (dismiss && dy > 64) onDismiss();
    dy = 0;
  };
  g.addEventListener('pointerup', () => end(true));
  g.addEventListener('pointercancel', () => end(false));
  return g;
}

/**
 * A settings row that opens in place. The summary holds a neutral 32px icon badge, the row's name
 * (the section's accessible name) and a one-line live overview, so the closed state is informative.
 */
function disclosure(testId: string, headingId: string, title: string, meta: HTMLElement, iconName: IconName, ...content: Node[]): HTMLDetailsElement {
  return el(
    'details',
    { className: 'pc-disclosure', testId },
    el(
      'summary',
      {},
      neutralBadge(iconName, 32),
      el('span', { className: 'pc-summary-text' }, el('span', { className: 'pc-summary-title', text: title, attrs: { id: headingId } }), meta),
    ),
    el('div', { className: 'pc-disclosure-body' }, ...content),
  );
}

function field(label: string, control: HTMLElement): HTMLLabelElement {
  return el('label', { className: 'pc-field' }, document.createTextNode(label), control);
}

let fieldSeq = 0;
function input(testId: string, attrs: Record<string, string> = {}): HTMLInputElement {
  fieldSeq += 1;
  return el('input', { testId, attrs: { type: 'text', autocomplete: 'off', id: `pc-${testId}-${fieldSeq}`, ...attrs } });
}

/** Replaces the options; returns true when the previously selected value disappeared. */
function setOptions(select: HTMLSelectElement, options: readonly { value: string; label: string }[]): boolean {
  const prev = select.value;
  const sig = options.map((o) => `${o.value}\u0000${o.label}`).join('\u0001');
  if (select.dataset.sig === sig) return false;
  select.replaceChildren(...options.map((o) => el('option', { text: o.label, attrs: { value: o.value } })));
  select.dataset.sig = sig;
  const next = nextSelection(prev, options.map((o) => o.value));
  select.value = next.value;
  return next.lost;
}

/** Renders an op status into a role=status element. */
function renderOp(node: HTMLElement, op: OpStatus, pendingText: string): void {
  node.dataset.opState = op.kind;
  setText(
    node,
    op.kind === 'PENDING' ? pendingText : op.kind === 'DONE' ? op.message : op.kind === 'FAILED' ? op.failure.message : '',
  );
}

/** Keyed list reconciliation: rows are created once per key and updated in place. */
function syncList<T>(
  list: HTMLElement,
  items: readonly T[],
  key: (t: T) => string,
  create: (t: T) => HTMLElement,
  update: (row: HTMLElement, t: T) => void,
): void {
  const existing = new Map<string, HTMLElement>();
  for (const child of Array.from(list.children)) {
    const k = (child as HTMLElement).dataset.key;
    if (k !== undefined) existing.set(k, child as HTMLElement);
  }
  const wanted: HTMLElement[] = [];
  for (const item of items) {
    const k = key(item);
    let row = existing.get(k);
    if (!row) {
      row = create(item);
      row.dataset.key = k;
    }
    existing.delete(k);
    update(row, item);
    wanted.push(row);
  }
  for (const stale of existing.values()) stale.remove();
  wanted.forEach((row, i) => {
    if (list.children[i] !== row) list.insertBefore(row, list.children[i] ?? null);
  });
}

/** Nearest scrolling ancestor (the phone frame in Demo mode, else the page). */
function scroller(node: HTMLElement): HTMLElement {
  for (let p = node.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

const NEW_CATEGORY = '__new__';

/** Taps on consent-card buttons are ignored this long after the card changes step. */
export const CONSENT_ARM_MS = 600;

/** The one quiet line under a converted figure (balance or card spending). */
export function convertedNote(from: string, asOfDate: string): string {
  return `≈ converted from ${from} at the ECB rate of ${asOfDate}, with a 2% safety margin`;
}

export function mountPhoneSetup(root: HTMLElement, controller: PhoneController, options: MountOptions = {}): PhoneMount {
  // Every amount on screen is in the profile's home currency (set from the data on each render).
  let cur: SupportedCurrency = 'EUR';
  let privacy = false;
  const eur = (cents: number): string => (privacy ? maskMoney(cur) : formatMoney(cents, cur));
  const eurHero = (cents: number): string => (privacy ? maskMoney(cur) : formatMoneyCompact(cents, cur));
  const moneyLabels: Array<{ readonly node: Text; readonly base: string }> = [];
  const howtoNodes: HTMLElement[] = [];
  /** A field whose label carries the home currency symbol, e.g. "Amount ($)". */
  const moneyField = (base: string, control: HTMLElement): HTMLLabelElement => {
    const node = document.createTextNode(`${base} (${CURRENCY_SYMBOLS[cur]})`);
    moneyLabels.push({ node, base });
    return el('label', { className: 'pc-field' }, node, control);
  };
  if (options.injectStyles !== false && !document.getElementById(PHONE_STYLE_ID)) {
    const style = el('style', { attrs: { id: PHONE_STYLE_ID } });
    style.textContent = PHONE_CSS;
    document.head.append(style);
  }

  const app = el('div', { className: 'pc-phone', testId: 'phone-root' });
  app.dataset.freshness = 'sample';
  const firstRunHost = el('div', { className: 'pc-firstrun' });
  firstRunHost.hidden = true;

  // ------------------------------------------------------------ app bar: compact brand + data chip + privacy eye
  const brand = el('div', { className: 'pc-brand' });
  const brandIcon = cloneLockup('icon', 'pc-brand-icon');
  if (brandIcon) brand.append(brandIcon);
  brand.append(el('span', { className: 'pc-brand-name', text: 'two cents' }));
  // The scope label in the app bar (plain text, not a pill): says whether the numbers are sample or live
  // and opens a short "Your data" sheet (shortcut to Money source).
  const sampleChip = button('', 'home-scope', () => openStatus(), 'pc-scope');
  sampleChip.append(el('span', { text: 'Sample data' }));
  sampleChip.setAttribute('aria-label', 'Sample data: about your data');
  sampleChip.setAttribute('aria-haspopup', 'dialog');
  const chipText = sampleChip.firstElementChild as HTMLElement;
  // Settings is the header gear, beside the privacy eye (rightmost). Programmatic navigation still goes through goTo.
  const settingsBtn = button('Settings', 'tab-settings', () => goTo('settings', false), 'pc-iconbtn');
  setIconButton(settingsBtn, 'settings', 22);
  const privacyToggle = button('Hide amounts', 'privacy-toggle', () => setPrivacy(!privacy), 'pc-iconbtn');
  privacyToggle.setAttribute('aria-pressed', 'false');
  setIconButton(privacyToggle, 'eye', 20);
  let dataSource: DataSourceView = { kind: 'sample' };
  let saveOk = true;
  let cardPanel: CardSpendingPanel = { state: 'none' };
  let lastAnswerState: LastAnswer | null = null;
  const appbar = el('header', { className: 'pc-appbar' }, brand, el('div', { className: 'pc-appbar-right' }, sampleChip, privacyToggle, settingsBtn));

  const screens = el('div', { className: 'pc-screens' });
  if (options.harnessNotice) screens.append(el('p', { className: 'pc-harness', text: options.harnessNotice, testId: 'harness-notice' }));
  const loadStatus = el('p', { className: 'pc-status', testId: 'load-status', attrs: { role: 'status' } });
  const retryLoad = button('Reload data', 'load-retry', () => void controller.load());
  retryLoad.hidden = true;
  screens.append(el('div', { className: 'pc-row pc-loadrow' }, loadStatus, retryLoad));

  // One quiet, dismissible plan notice (trial started, or the included AI needs a plan). Shown once, in context.
  const planNoticeText = el('p', { testId: 'plan-notice-text', attrs: { role: 'status' } });
  const planNoticeBar = el(
    'div',
    { className: 'pc-plan-notice', testId: 'plan-notice' },
    planNoticeText,
    el(
      'div',
      { className: 'pc-actions' },
      button(PLAN_COPY.requiredAction, 'plan-notice-open', () => openPlan(), 'pc-quiet'),
      button(PLAN_COPY.checkAgain, 'plan-notice-retry', () => void options.plan?.refresh(), 'pc-quiet'),
      button(PLAN_COPY.dismiss, 'plan-notice-dismiss', () => options.plan?.dismissNotice(), 'pc-quiet'),
    ),
  );
  planNoticeBar.hidden = true;
  screens.append(planNoticeBar);

  const screen = (tab: PhoneTab, ...children: Node[]): HTMLElement =>
    el('section', { className: 'pc-screen', testId: `screen-${tab}`, attrs: { 'aria-label': TAB_LABELS[tab] } }, ...children);

  /**
   * What an empty state offers next: a sample check in the browser preview, otherwise how to ask
   * on the glasses (the Even app never shows Demo mode).
   */
  const emptyNext = (prefix: string): HTMLElement => {
    if (options.sampleCheck) {
      const start = options.sampleCheck;
      return el('div', { className: 'pc-actions pc-empty-actions' }, button('Try a sample check', `${prefix}-try`, () => start()));
    }
    const node = el('p', { className: 'pc-howto', testId: `${prefix}-howto`, text: howToAsk(cur) });
    howtoNodes.push(node);
    return node;
  };

  // ------------------------------------------------------------ Home
  const homeHeading = el('h1', { text: 'Safe to spend', testId: 'home-heading', attrs: { id: 'pc-h-home', tabindex: '-1' } });
  const homeSafe = el('p', { className: 'pc-hero', testId: 'home-safe' });
  const homePayday = el('p', { className: 'pc-hero-meta', testId: 'home-payday' });
  const homeConverted = el('p', { className: 'pc-note', testId: 'home-converted' });
  homeConverted.hidden = true;
  const homeStale = el('p', { className: 'pc-stale', testId: 'home-stale', text: STALE_NOTE });
  homeStale.hidden = true;
  const homeRing = el('div', { className: 'pc-hero-ring', testId: 'home-ring', attrs: { role: 'img' } });
  const homeDaily = el('p', { className: 'pc-hero-daily', testId: 'home-daily' });
  homeDaily.hidden = true;
  const homeFreshness = el('p', { className: 'pc-hero-fresh', testId: 'home-freshness' });
  homeFreshness.hidden = true;
  const homeSafeWhy = button('Breakdown', 'home-safe-why', () => openSafeSheet(), 'pc-hero-why');
  homeSafeWhy.append(icon('chevron-right', { size: 14 }));
  homeSafeWhy.setAttribute('aria-label', 'Breakdown of safe to spend');
  homeSafeWhy.setAttribute('aria-haspopup', 'dialog');
  const homeHeroFooter = el('div', { className: 'pc-hero-footer' }, homeDaily, homeSafeWhy);
  const homeEditPayday = button('Edit payday', 'home-edit-payday', () => {
    openSetting(profileDetails);
    pPayday.focus({ preventScroll: true });
  }, 'pc-hero-payday-hit');
  homeEditPayday.replaceChildren(el('span', { className: 'visually-hidden', text: 'Edit payday' }));
  const goalLine = el('p', { className: 'pc-goal-line' }, el('span', { className: 'pc-goal-name' }), el('span', { className: 'pc-money' }));
  const goalFill = el('div', { className: 'pc-bar-fill' });
  const homeEditGoal = button('Edit goal', 'home-edit-goal', () => {
    openSetting(profileDetails);
    pGoalTarget.focus({ preventScroll: true });
  }, 'pc-goal-hit');
  homeEditGoal.replaceChildren(el('span', { className: 'visually-hidden', text: 'Edit goal' }));
  const homeGoal = el(
    'div',
    { className: 'pc-goal', testId: 'home-goal' },
    goalLine,
    el('div', { className: 'pc-bar-track', attrs: { 'aria-hidden': 'true' } }, goalFill),
    homeEditGoal,
  );

  // Phone-native "Check a purchase" pill bar (wired to the same checkout session as the glasses).
  const homeCheck = button('Check a purchase', 'home-check', () => openCheckSheet(), 'pc-checkbar pc-quick-tile');
  homeCheck.prepend(icon('discretionary', { size: 22 }));
  homeCheck.setAttribute('aria-haspopup', 'dialog');
  homeCheck.hidden = !options.checkPurchase;

  // One concise entry button (no "sample" wording: Home discloses sample data once in the app-bar chip).
  // It reveals the three things worth personalising; each opens the same place the old pills did.
  let nudgeDismissed = false;
  const nudgeEdited = { payday: false, goal: false, limit: false };
  const nudgeDismiss = setIconButton(
    button('Dismiss personalization', 'home-nudge-dismiss', () => {
      nudgeDismissed = true;
      homeNudge.hidden = true;
      homeCheck.focus({ preventScroll: true });
    }, 'pc-iconbtn'),
    'close',
    18,
  );
  const nudgePaydayBtn = button('Payday', 'home-nudge-payday', () => {
    openSetting(profileDetails);
    pPayday.focus({ preventScroll: true });
  }, 'pc-nudge-pill');
  const nudgeGoalBtn = button('Goal', 'home-nudge-goal', () => {
    openSetting(profileDetails);
    pGoalTarget.focus({ preventScroll: true });
  }, 'pc-nudge-pill');
  const nudgeLimitBtn = button('A limit', 'home-nudge-limit', () => {
    goTo('spending', false);
    setSpending('month');
    openCategorySheet(null);
  }, 'pc-nudge-pill');
  const nudgeOptions = el(
    'div',
    { className: 'pc-nudge-chips', testId: 'home-nudge-options', attrs: { id: 'pc-nudge-options', role: 'group', 'aria-label': 'Personalize your experience' } },
    nudgePaydayBtn,
    nudgeGoalBtn,
    nudgeLimitBtn,
  );
  nudgeOptions.hidden = true;
  const nudgeToggle = button('Personalize your experience', 'home-nudge-toggle', () => {
    const open = nudgeOptions.hidden;
    nudgeOptions.hidden = !open;
    nudgeToggle.setAttribute('aria-expanded', String(open));
    homeNudge.dataset.open = String(open);
  }, 'pc-nudge-toggle');
  nudgeToggle.prepend(icon('limits', { size: 20 }));
  nudgeToggle.setAttribute('aria-expanded', 'false');
  nudgeToggle.setAttribute('aria-controls', 'pc-nudge-options');
  const homeNudge = el(
    'section',
    { className: 'pc-nudge', testId: 'home-nudge', attrs: { 'aria-label': 'Personalize' } },
    el('div', { className: 'pc-nudge-head' }, nudgeToggle, nudgeDismiss),
    nudgeOptions,
  );
  homeNudge.dataset.open = 'false';
  homeNudge.hidden = true;

  // Category pace strip (top 3 capped categories ranked by spent/limit).
  const homePaceList = el('ul', { className: 'pc-pace-list', testId: 'home-pace-list' });
  const homePace = el(
    'section',
    { className: 'pc-pace-card', testId: 'home-pace', attrs: { 'aria-labelledby': 'pc-h-pace' } },
    el(
      'div',
      { className: 'pc-pace-head' },
      el('h2', { text: 'Category limits', attrs: { id: 'pc-h-pace' } }),
      button('See all', 'home-pace-all', () => {
        goTo('spending', false);
        setSpending('month');
      }, 'pc-quiet'),
    ),
    homePaceList,
  );
  homePace.hidden = true;

  // Home previews only confirmed bills. Renewal decisions belong to Spending.
  const nextBillTitle = el('span', { className: 'pc-item-title' });
  const nextBillMeta = el('span', { className: 'pc-item-meta' });
  const nextBillRow = el('div', { className: 'pc-row-item', testId: 'home-next-bill-row' }, el('div', { className: 'pc-item' }, nextBillTitle, nextBillMeta));
  const homeBalanceAfterAmount = el('span', { className: 'pc-money' });
  const homeBalanceAfter = el(
    'p',
    { className: 'pc-balance-after', testId: 'home-balance-after' },
    el('span', { className: 'pc-note', text: 'Balance after bills' }),
    homeBalanceAfterAmount,
  );
  homeBalanceAfter.hidden = true;
  const homeNextBill = el(
    'section',
    { className: 'pc-card pc-next-bill', testId: 'home-next-bill', attrs: { 'aria-labelledby': 'pc-h-nextbill' } },
    el('h2', { text: 'Next bill', attrs: { id: 'pc-h-nextbill' } }),
    nextBillRow,
    homeBalanceAfter,
  );
  const logCashBtn = button('Log cash', 'home-log-cash', () => openSheet(), 'pc-primary pc-block');
  logCashBtn.classList.add('pc-quick-tile');
  logCashBtn.prepend(icon('plus', { size: 22 }));
  logCashBtn.setAttribute('aria-haspopup', 'dialog');
  // Three inline quick actions; Saved for later expands its list below the row.
  const savedBadge = el('span', { className: 'pc-badge-dot', testId: 'home-saved-badge', attrs: { 'aria-hidden': 'true' } });
  savedBadge.hidden = true;
  const homeSavedBtn = button('Saved for later', 'home-saved', () => setSavedOpen(!savedOpen, false), 'pc-checkbar pc-quick-tile');
  homeSavedBtn.prepend(el('span', { className: 'pc-quick-glyph' }, icon('bookmark', { size: 22 }), savedBadge));
  homeSavedBtn.setAttribute('aria-expanded', 'false');
  homeSavedBtn.setAttribute('aria-controls', 'pc-saved-panel');
  const homeQuick = el('div', { className: 'pc-quick', testId: 'home-quick' }, homeCheck, logCashBtn, homeSavedBtn);
  for (const tile of [homeCheck, logCashBtn, homeSavedBtn]) {
    const label = Array.from(tile.childNodes).find((node) => node.nodeType === Node.TEXT_NODE);
    if (label) label.replaceWith(el('span', { className: 'pc-quick-label', text: label.textContent ?? '' }));
  }

  // ------------------------------------------------------------ Saved
  const wishRecheckAll = button('Recheck all', 'wish-recheck-all', () => void controller.recheckAll(), 'pc-quiet');
  wishRecheckAll.hidden = true;
  const wishList = el('ul', { className: 'pc-list pc-cards', testId: 'wishlist', attrs: { 'aria-label': 'Saved for later' } });
  const wishEmpty = el(
    'div',
    { className: 'pc-empty-block', testId: 'wishlist-empty' },
    el('p', { className: 'pc-empty', text: 'When your glasses say no, save it here and recheck after payday.' }),
    emptyNext('wishlist'),
  );
  const wishHeading = el('h2', { text: 'Saved for later', attrs: { id: 'pc-h-wish', tabindex: '-1' } });
  const wishFitStatus = el('p', { className: 'pc-saved-fit', testId: 'wish-fit-status', attrs: { role: 'status' } });
  wishFitStatus.hidden = true;
  const savedPanel = el(
    'section',
    { className: 'pc-saved-panel', testId: 'section-wishlist', attrs: { id: 'pc-saved-panel', 'aria-labelledby': 'pc-h-wish' } },
    el('div', { className: 'pc-saved-head' }, wishHeading, wishRecheckAll),
    el('p', { className: 'pc-lede', text: 'Recheck any time to see if the answer has changed.' }),
    wishFitStatus,
    wishEmpty,
    wishList,
  );
  savedPanel.hidden = true;
  let savedOpen = false;
  function setSavedOpen(open: boolean, focusHeading: boolean): void {
    savedOpen = open;
    savedPanel.hidden = !open;
    homeSavedBtn.setAttribute('aria-expanded', String(open));
    app.dataset.saved = String(open);
    if (open && focusHeading) {
      wishHeading.focus({ preventScroll: true });
      savedPanel.scrollIntoView({ block: 'nearest' });
    }
  }

  // Seven static columns, oldest first, ending today. Every amount is visible without a tap.
  const weekCoverage = el('p', { className: 'pc-week-coverage', testId: 'home-week-coverage' });
  const weekNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const dayNumber = new Intl.NumberFormat('en', { maximumFractionDigits: 2, useGrouping: false });
  const compactDayNumber = new Intl.NumberFormat('en', { notation: 'compact', maximumSignificantDigits: 3 });
  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const amount = el('span', { className: 'pc-week-amount', attrs: { 'aria-hidden': 'true' } });
    const bar = el('span', { className: 'pc-week-bar' });
    const label = el('span', { className: 'pc-week-label', attrs: { 'aria-hidden': 'true' } });
    const accessible = el('span', { className: 'visually-hidden' });
    const cell = el('li', { className: 'pc-week-day', testId: `home-week-day-${i}` },
      el('span', { className: 'pc-week-plot', attrs: { 'aria-hidden': 'true' } }, amount, el('span', { className: 'pc-week-track' }, bar)), label, accessible,
    );
    return { cell, amount, bar, label, accessible };
  });
  const homeWeek = el('section', { className: 'pc-card pc-week', testId: 'home-week', attrs: { 'aria-labelledby': 'pc-h-week' } },
    el('h2', { text: 'Spent in the last 7 days', attrs: { id: 'pc-h-week' } }),
    weekCoverage,
    el('ul', { className: 'pc-week-days', attrs: { role: 'list', 'aria-label': 'Daily spending, oldest to today' } }, ...weekDays.map(({ cell }) => cell)),
  );
  homeWeek.hidden = true;

  function renderWeek(data: PhoneData): void {
    const card = dataSource.kind !== 'sample' && dataSource.spending && data.liveSpending && cardPanel.state === 'ready'
      ? cardPanel.spending : null;
    const connected = dataSource.kind !== 'sample';
    const weekData = deriveWeekSpend(data.snapshot, data.cashEntries, controller.nowIso(), connected ? { kind: 'connected', card } : { kind: 'sample' });
    const coverage = connected && !card ? 'Logged cash only' : weekData.cardPartial ? 'Card data incomplete' : '';
    setText(weekCoverage, coverage);
    weekCoverage.hidden = coverage === '';
    const peak = Math.max(1, ...weekData.days.map((day) => day.cents));
    for (const [i, { cell, amount, bar, label, accessible }] of weekDays.entries()) {
      const day = weekData.days[i]!;
      const iso = `${day.day}T00:00:00Z`;
      const name = weekNames[new Date(iso).getUTCDay()]!;
      const noCoverage = !day.cardCovered && day.cashCents === 0;
      const value = day.cents / 100;
      const shown = privacy ? '•••' : noCoverage ? '—' : day.cents === 0 ? '' : `${CURRENCY_SYMBOLS[cur]}${(value >= 100 ? compactDayNumber : dayNumber).format(value)}`;
      setText(amount, shown);
      amount.hidden = shown === '';
      setText(label, day.today ? 'Today' : name.slice(0, 3));
      setText(accessible, `${day.today ? 'Today, ' : ''}${name}, ${shortDay(iso)}: ${privacy ? 'amount hidden' : noCoverage ? 'card data unavailable, no cash logged' : `${eur(day.cents)}${day.cardCovered ? '' : ' in logged cash'}`}`);
      if (day.today) cell.setAttribute('aria-current', 'date');
      else cell.removeAttribute('aria-current');
      bar.hidden = privacy || day.cents === 0;
      cell.style.setProperty('--pc-week-ratio', bar.hidden ? '0' : String(Math.max(0.08, day.cents / peak)));
    }
    homeWeek.hidden = false;
  }

  const homeScreen = screen(
    'home',
    el(
      'section',
      { className: 'pc-section pc-home-hero', testId: 'section-home', attrs: { 'aria-labelledby': 'pc-h-home' } },
      homeHeading,
      homeSafe,
      homePayday,
      homeEditPayday,
      homeRing,
      homeHeroFooter,
      homeFreshness,
      homeConverted,
      homeStale,
      homeGoal,
    ),
    homeQuick,
    savedPanel,
    homeWeek,
    homeNudge,
    homePace,
    homeNextBill,
  );
  const homeHero = homeScreen.firstElementChild as HTMLElement;

  // ------------------------------------------------------------ Log cash (bottom sheet)
  // Amount and category, a live impact line under them, and one explicit "Log X cash" button:
  // nothing is logged until it is pressed. A logged entry shows as a toast with Undo.
  const cashHeading = el('h2', { text: 'Log cash', attrs: { id: 'pc-h-cash', tabindex: '-1' } });
  const cashBalance = el('span', { className: 'pc-money', testId: 'cash-balance' });
  const cashImpactAfter = el('span', { className: 'pc-money', testId: 'cash-impact-after' });
  const cashImpactLabel = el('span', { text: 'Cash on hand ' });
  const cashImpact = el(
    'p',
    { className: 'pc-impact', testId: 'cash-impact', attrs: { id: 'pc-cash-impact' } },
    cashImpactLabel,
    cashBalance,
    cashImpactAfter,
  );
  const cashAmount = input('cash-amount', { inputmode: 'decimal', placeholder: '12.50', enterkeyhint: 'go', 'aria-describedby': 'pc-cash-impact' });
  const cashCategory = el('select', { testId: 'cash-category' });
  const cashPreviewBtn = el('button', { text: 'Log cash', testId: 'cash-preview', className: 'pc-primary', attrs: { type: 'submit' } });
  const cashForm = el(
    'form',
    { className: 'pc-cash-form', testId: 'cash-form', attrs: { 'aria-label': 'Log a cash payment' } },
    moneyField('Amount', cashAmount),
    field('Category', cashCategory),
    cashImpact,
    el('p', { className: 'pc-note', text: 'Bank balance stays the same. You can undo right after.' }),
    cashPreviewBtn,
  );
  /** The one explicit action: check the entry, then log it. Nothing happens on typing alone. */
  const logEntry = async (): Promise<void> => {
    await controller.previewCash({ amountText: cashAmount.value, categoryId: cashCategory.value });
    const f = controller.getState().cash;
    if (f.step !== 'PREVIEW' || f.error) return;
    // Closed while it was being checked: drop the entry instead of logging it unseen.
    if (sheet.hidden) await controller.cancelCash();
    else await controller.confirmCash();
  };
  cashForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (cashPreviewBtn.getAttribute('aria-disabled') === 'true') return;
    void logEntry();
  });
  const cashFormError = el('p', { className: 'pc-error', testId: 'cash-error', attrs: { role: 'alert' } });
  const updateImpact = (): void => {
    const cash = displayedCashCents(controller.getState());
    const step = controller.getState().cash.step;
    const busy = step === 'PREVIEW_PENDING' || step === 'CONFIRM_PENDING';
    const amount = parseMoneyInput(cashAmount.value, cur);
    const valid = amount.ok && cash !== undefined;
    setText(cashImpactAfter, valid ? ` → ${eur(cash - amount.cents)}` : '');
    cashImpact.dataset.over = String(valid && amount.cents > cash);
    setText(cashPreviewBtn, busy ? 'Logging…' : amount.ok ? `Log ${eur(amount.cents)} cash` : 'Log cash');
  };
  cashAmount.addEventListener('input', updateImpact);

  const consentTitle = el('h3', { testId: 'cash-flow-title', attrs: { tabindex: '-1' } });
  const consentChange = el('p', { className: 'pc-change', testId: 'cash-flow-change' });
  const consentNote = el('p', { className: 'pc-note', testId: 'cash-flow-note' });
  const consentError = el('p', { className: 'pc-error', testId: 'cash-flow-error', attrs: { role: 'alert' } });
  // Buttons of the result card swap in place (Try again -> Undo/Done). A double tap must not land
  // on the button that replaces it, so new buttons ignore taps for a moment.
  let consentArmedAt = 0;
  const armed = (fn: () => void) => (): void => {
    if (performance.now() >= consentArmedAt) fn();
  };
  const confirmBtn = button('Confirm', 'cash-confirm', armed(() => void controller.confirmCash()), 'pc-primary');
  const cancelBtn = button('Cancel', 'cash-cancel', armed(() => void controller.cancelCash()));
  const undoBtn = button(
    'Undo',
    'cash-undo',
    armed(() => {
      const f = controller.getState().cash;
      if (f.step === 'POSTED') void controller.undoCash(f.write.entry.entryId);
    }),
  );
  // Done dismisses the toast (or closes the sheet): back to Home with the new figures.
  const doneBtn = button(
    'Done',
    'cash-done',
    armed(
      () =>
        void controller.cancelCash().then(() => {
          if (!sheet.hidden) closeSheet();
          else logCashBtn.focus({ preventScroll: true });
        }),
    ),
    'pc-quiet',
  );
  const consent = el(
    'div',
    { className: 'pc-consent', testId: 'cash-flow', attrs: { 'aria-live': 'polite' } },
    consentTitle,
    consentChange,
    consentNote,
    consentError,
    el('div', { className: 'pc-actions pc-wide' }, confirmBtn, cancelBtn, undoBtn, doneBtn),
  );
  consent.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && controller.getState().cash.step === 'PREVIEW') {
      e.preventDefault();
      void controller.cancelCash().then(() => cashAmount.focus());
    }
  });
  // The toast that holds the logged entry (with Undo) once the sheet has closed.
  const cashToast = el('div', { className: 'pc-toast', testId: 'cash-toast', attrs: { role: 'region', 'aria-label': 'Cash logged' } });
  cashToast.hidden = true;
  const sheetConsentSlot = el('div', { className: 'pc-consent-slot' }, consent);
  const sheetClose = button('Close', 'cash-sheet-close', () => closeSheet(), 'pc-quiet');
  const sheetScrim = el('div', { className: 'pc-scrim', testId: 'cash-sheet-scrim', attrs: { 'aria-hidden': 'true' } });
  sheetScrim.hidden = true;
  sheetScrim.addEventListener('click', () => closeAnySheet());
  const sheet = el(
    'div',
    { className: 'pc-sheet', testId: 'cash-sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'pc-h-cash' } },
    grabber(() => closeSheet()),
    el('div', { className: 'pc-sheet-head' }, cashHeading, sheetClose),
    el(
      'section',
      { className: 'pc-section pc-sheet-body', testId: 'section-cash', attrs: { 'aria-labelledby': 'pc-h-cash' } },
      cashForm,
      cashFormError,
      sheetConsentSlot,
    ),
  );
  sheet.hidden = true;
  sheet.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      closeSheet();
    }
  });

  // ------------------------------------------------------------ Your data (sheet from the app-bar chip)
  const statusLinesList = el(
    'ul',
    { className: 'pc-about', testId: 'data-status-lines' },
    ...statusLines({ kind: 'sample' }).map((t) => el('li', { text: t })),
  );
  const statusSheet = el(
    'div',
    { className: 'pc-sheet pc-status-sheet', testId: 'data-status-sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'pc-h-status' } },
    grabber(() => closeStatus()),
    el(
      'div',
      { className: 'pc-sheet-head' },
      el('h2', { text: 'Your data', attrs: { id: 'pc-h-status', tabindex: '-1' } }),
      button('Close', 'data-status-close', () => closeStatus(), 'pc-quiet'),
    ),
    el(
      'section',
      { className: 'pc-section pc-sheet-body', attrs: { 'aria-labelledby': 'pc-h-status' } },
      statusLinesList,
      el(
        'div',
        { className: 'pc-actions pc-wide' },
        button('Money source', 'data-status-source', () => {
          closeStatus(false);
          openSetting(sourceDetails);
        }, 'pc-primary'),
        button('About this data', 'data-status-about', () => {
          closeStatus(false);
          openAbout();
        }),
      ),
    ),
  );
  statusSheet.hidden = true;
  statusSheet.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      closeStatus();
    }
  });

  // Saved-item remove undo toast (6-second window).
  let lastRemovedToken: unknown = undefined;
  let wishToastTimer: ReturnType<typeof setTimeout> | null = null;
  const hideWishToast = (): void => {
    if (wishToastTimer !== null) {
      clearTimeout(wishToastTimer);
      wishToastTimer = null;
    }
    lastRemovedToken = undefined;
    wishToast.hidden = true;
  };
  const wishToastMsg = el('span', { className: 'pc-item-meta', text: 'Removed from Saved' });
  const wishUndoBtn = button('Undo', 'wish-remove-undo', () => {
    const token = lastRemovedToken;
    hideWishToast();
    if (token !== undefined) void controller.restoreWishlistItem(token);
  });
  const wishToast = el(
    'div',
    { className: 'pc-toast pc-wish-toast', testId: 'wish-toast', attrs: { role: 'region', 'aria-label': 'Removed from Saved', 'aria-live': 'polite' } },
    wishToastMsg,
    wishUndoBtn,
  );
  wishToast.hidden = true;
  const removeSavedItem = (item: WishlistItem): void => {
    void controller.removeWishlistItem(item.itemId).then((res) => {
      if (!res.ok) return;
      if (wishToastTimer !== null) clearTimeout(wishToastTimer);
      lastRemovedToken = res.undoToken;
      setText(wishToastMsg, `Removed ${categoryLabel(controller.getState().data!.snapshot, item.categoryId)}`);
      wishUndoBtn.hidden = res.undoToken === undefined;
      wishToast.hidden = false;
      wishToastTimer = setTimeout(() => hideWishToast(), 6000);
    });
  };

  // ------------------------------------------------------------ Spending: Month | Bills
  const summaryTitle = el('h2', { attrs: { id: 'pc-h-month' } });
  const summaryTotal = el('p', { className: 'pc-lead', testId: 'summary-total' });
  const summaryDonutHost = el('div', { testId: 'summary-donut' });
  const summaryLegend = el('ul', { className: 'pc-legend', testId: 'summary-legend' });
  const summaryBurnUpHost = el('div', { testId: 'summary-burnup' });
  const summaryBurnUpBox = el(
    'div',
    { className: 'pc-burnup-box' },
    el('p', { className: 'pc-burnup-title', text: 'Pace against monthly limits' }),
    summaryBurnUpHost,
  );
  summaryBurnUpBox.hidden = true;
  const monthSummaryCard = el(
    'div',
    { className: 'pc-month-summary', testId: 'month-summary-card' },
    el('div', { className: 'pc-donut-row' }, summaryDonutHost, el('div', { className: 'pc-donut-side' }, summaryTotal, summaryLegend)),
    summaryBurnUpBox,
  );

  let summaryUnit: 'amount' | 'percent' = 'amount';
  const summaryUnitPct = button('%', 'summary-unit-percent', () => setSummaryUnit('percent'));
  const summaryUnitAmt = button('Amount', 'summary-unit-amount', () => setSummaryUnit('amount'));
  const setSummaryUnit = (u: 'amount' | 'percent'): void => {
    summaryUnit = u;
    summaryUnitPct.setAttribute('aria-pressed', String(u === 'percent'));
    summaryUnitAmt.setAttribute('aria-pressed', String(u === 'amount'));
    if (profileData) renderSummary(profileData);
  };
  summaryUnitPct.setAttribute('aria-pressed', 'false');
  summaryUnitAmt.setAttribute('aria-pressed', 'true');
  const summaryUnitToggle = el('div', { className: 'pc-unit-toggle', attrs: { role: 'group', 'aria-label': 'Display unit' } }, summaryUnitPct, summaryUnitAmt);

  const summaryTransfers = el('p', { className: 'pc-note', testId: 'summary-transfers' });
  const summaryBars = el('ul', { className: 'pc-bars', testId: 'summary', attrs: { 'aria-label': 'Spending by category' } });
  const spendingAddBudget = button('Add a budget', 'spending-add-budget', () => openCategorySheet(null), 'pc-add-row');
  spendingAddBudget.prepend(icon('plus', { size: 18 }));
  spendingAddBudget.setAttribute('aria-haspopup', 'dialog');

  const monthCalendarHost = el('div', { testId: 'month-calendar-grid' });
  const monthCalendarNote = el('p', { className: 'pc-note', testId: 'month-calendar-note' });
  const monthCalendarCard = el(
    'div',
    { className: 'pc-cal-card', testId: 'month-calendar' },
    el('h3', { text: 'Day by day' }),
    monthCalendarHost,
    monthCalendarNote,
  );
  monthCalendarCard.hidden = true;

  const cardNote = el('p', { className: 'pc-note', testId: 'card-note' });
  cardNote.hidden = true;
  const cardHeading = el('h3', { text: 'Card transactions', attrs: { id: 'pc-h-card' } });
  const cardList = el('ul', { className: 'pc-list', testId: 'card-transactions', attrs: { 'aria-labelledby': 'pc-h-card' } });
  const cardFoot = el('p', { className: 'pc-note', testId: 'card-foot' });
  const notCountedHeading = el('h3', { text: 'Not counted', attrs: { id: 'pc-h-notcounted' } });
  const notCountedNote = el('p', { className: 'pc-note', text: 'These did not count toward your spending.' });
  const notCountedList = el('ul', { className: 'pc-list', testId: 'card-not-counted', attrs: { 'aria-labelledby': 'pc-h-notcounted' } });
  const cardBlock = el('div', { className: 'pc-card-block', testId: 'card-block' }, cardHeading, cardList, cardFoot, notCountedHeading, notCountedNote, notCountedList);
  cardBlock.hidden = true;
  const cashEntries = el('ul', { className: 'pc-list', testId: 'cash-entries', attrs: { 'aria-labelledby': 'pc-h-cash-history' } });
  const cashEntriesEmpty = el('p', { className: 'pc-empty', text: 'No cash logged yet. Use Log cash on Home.', testId: 'cash-entries-empty' });
  const summarySection = el(
    'section',
    { className: 'pc-section', testId: 'section-summary', attrs: { 'aria-labelledby': 'pc-h-month' } },
    summaryTitle,
    monthSummaryCard,
    el('div', { className: 'pc-section-bar' }, el('h3', { text: 'By category' }), summaryUnitToggle),
    summaryBars,
    spendingAddBudget,
    monthCalendarCard,
    summaryTransfers,
    cardNote,
    cardBlock,
    el('h3', { text: 'Cash you logged', attrs: { id: 'pc-h-cash-history' } }),
    cashEntriesEmpty,
    cashEntries,
  );

  const billsHeading = el('h2', { text: 'Bills before payday', attrs: { id: 'pc-h-bills', tabindex: '-1' } });
  const billsMeta = el('p', { className: 'pc-note', testId: 'bills-payday' });
  const billsPaidAmount = el('span', { className: 'pc-bills-fig', testId: 'bills-paid-amount' });
  const billsToPayAmount = el('span', { className: 'pc-bills-fig', testId: 'bills-topay-amount' });
  const billsRingPair = el('div', { className: 'pc-bills-ring-pair' });
  const billsRingCount = el('span', { className: 'pc-note', testId: 'bills-ring-count' });
  const billsBalanceAfterVal = el('span', { className: 'pc-money', testId: 'bills-balance-after-val' });
  const billsBalanceAfterBody = el('div', { className: 'pc-inline-body' });
  const billsBalanceDetails = el(
    'details',
    { className: 'pc-inline', testId: 'bills-balance-after' },
    el('summary', {}, el('span', { text: 'Balance after bills' }), billsBalanceAfterVal),
    billsBalanceAfterBody,
  );
  const billsSummary = el(
    'div',
    { className: 'pc-bills-summary', testId: 'bills-summary' },
    el(
      'div',
      { className: 'pc-bills-totals' },
      el('div', { className: 'pc-bills-col' }, el('span', { className: 'pc-label', text: 'Paid so far' }), billsPaidAmount),
      el('div', { className: 'pc-bills-rings' }, billsRingPair, billsRingCount),
      el('div', { className: 'pc-bills-col pc-bills-col-right' }, el('span', { className: 'pc-label', text: 'To pay' }), billsToPayAmount),
    ),
    billsBalanceDetails,
  );
  const billsStripHost = el('div', { testId: 'bills-calendar' });
  const billsSuggestedHeading = el('h3', { text: 'Suggested bills', testId: 'bills-suggested-heading' });
  billsSuggestedHeading.hidden = true;
  const billsList = el('ul', { className: 'pc-list pc-bills-list', testId: 'bills' });
  const billsEmpty = el('p', { className: 'pc-empty', text: 'No recurring bills in this profile.' });
  const billsAddBtn = button('Add a bill', 'bills-add', () => openBillSheet(), 'pc-add-row');
  billsAddBtn.prepend(icon('plus', { size: 18 }));
  billsAddBtn.setAttribute('aria-haspopup', 'dialog');
  const billsSection = el(
    'section',
    { className: 'pc-section', testId: 'section-bills', attrs: { 'aria-labelledby': 'pc-h-bills' } },
    billsHeading,
    billsMeta,
    billsSummary,
    billsStripHost,
    el('p', { className: 'pc-note', text: 'Confirm a bill and Two Cents sets it aside before saying yes.' }),
    billsSuggestedHeading,
    billsEmpty,
    billsList,
    billsAddBtn,
  );
  type SpendingView = 'month' | 'bills';
  const SPENDING_VIEWS: readonly SpendingView[] = ['month', 'bills'];
  let spendingView: SpendingView = 'month';
  const segTabs = new Map<SpendingView, HTMLButtonElement>();
  const segPanels = new Map<SpendingView, HTMLElement>();
  const segmented = el('div', { className: 'pc-segmented', testId: 'spending-tabs', attrs: { role: 'tablist', 'aria-label': 'Spending view' } });
  for (const v of SPENDING_VIEWS) {
    const tab = el('button', {
      text: v === 'month' ? 'Month' : 'Bills',
      testId: `spending-${v}`,
      attrs: { type: 'button', role: 'tab', id: `pc-seg-${v}`, 'aria-controls': `pc-panel-${v}` },
    });
    tab.addEventListener('click', () => setSpending(v));
    tab.addEventListener('keydown', (e) => {
      const next = tabForKey(SPENDING_VIEWS, v, e.key);
      if (next === v) return;
      e.preventDefault();
      setSpending(next);
      segTabs.get(next)?.focus();
    });
    segTabs.set(v, tab);
    segmented.append(tab);
    const panel = el(
      'div',
      { className: 'pc-tabpanel', testId: `panel-${v}`, attrs: { role: 'tabpanel', id: `pc-panel-${v}`, 'aria-labelledby': `pc-seg-${v}` } },
      v === 'month' ? summarySection : billsSection,
    );
    segPanels.set(v, panel);
  }
  const setSpending = (v: SpendingView): void => {
    spendingView = v;
    for (const [k, tab] of segTabs) {
      tab.setAttribute('aria-selected', String(k === v));
      tab.tabIndex = k === v ? 0 : -1;
    }
    for (const [k, panel] of segPanels) panel.hidden = k !== v;
    app.dataset.spending = v;
  };
  // A small count-trigger for suggested bills ("renewals") waiting for a decision. Hidden when none.
  const renewalsCount = el('span', { className: 'pc-renewals-count', testId: 'renewals-count', attrs: { 'aria-hidden': 'true' } });
  const renewalsTrigger = button('Review renewals', 'renewals-review', () => openRenewalsSheet(), 'pc-renewals-trigger');
  renewalsTrigger.append(renewalsCount);
  renewalsTrigger.setAttribute('aria-haspopup', 'dialog');
  renewalsTrigger.hidden = true;
  const spendingHeading = el('h1', { text: 'Spending', attrs: { id: 'pc-h-spending', tabindex: '-1' } });
  const spendingScreen = screen(
    'spending',
    el('div', { className: 'pc-spending-head' }, spendingHeading, renewalsTrigger),
    segmented,
    ...segPanels.values(),
  );

  // ------------------------------------------------------------ Settings: categories + limits
  const capList = el('ul', { className: 'pc-list', testId: 'caps' });
  const capSelect = el('select', { testId: 'cap-select' });
  const capLabel = input('cap-label', { maxlength: '30' });
  const capLimit = input('cap-limit', { inputmode: 'decimal', placeholder: '100.00' });
  const capSave = el('button', { text: 'Save limit', testId: 'cap-save', attrs: { type: 'submit' } });
  const capStatus = el('p', { className: 'pc-status', testId: 'cap-status', attrs: { role: 'status' } });
  const capForm = el(
    'form',
    { testId: 'cap-form', attrs: { 'aria-label': 'Set a monthly limit' } },
    field('Category', capSelect),
    field('Name', capLabel),
    moneyField('Monthly limit', capLimit),
    capSave,
  );
  const fillCapForm = (): void => {
    const data = controller.getState().data;
    if (!data) return;
    const id = capSelect.value;
    if (id === NEW_CATEGORY) {
      capLabel.value = '';
      capLimit.value = '';
      return;
    }
    const cat = deriveCategories(data.snapshot).find((c) => c.id === id);
    capLabel.value = cat?.label ?? '';
    capLimit.value = cat?.monthlyLimitCents !== undefined ? centsToInput(cat.monthlyLimitCents) : '';
  };
  capSelect.addEventListener('change', fillCapForm);
  capForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const id = capSelect.value;
    const rawLabel = capLabel.value.trim();
    void controller
      .saveCategoryCap({ ...(id === NEW_CATEGORY ? {} : { categoryId: id }), label: capLabel.value, limitText: capLimit.value })
      .then((saved) => {
        if (!saved) return;
        nudgeEdited.limit = true;
        if (id === NEW_CATEGORY) {
          const fresh = controller.getState().data;
          const created = fresh ? deriveCategories(fresh.snapshot).find((c) => !c.starter && c.label.toLowerCase() === rawLabel.toLowerCase()) : undefined;
          if (created && rawLabel.length >= 2 && !/\d/.test(rawLabel)) {
            void controller.addCorrection({ phrase: rawLabel, categoryId: created.id });
          }
          capLabel.value = '';
          capLimit.value = '';
        }
      });
  });
  const capMeta = el('span', { className: 'pc-summary-meta', testId: 'caps-overview' });
  const capsSection = el(
    'section',
    { className: 'pc-section', testId: 'section-caps', attrs: { 'aria-labelledby': 'pc-h-caps' } },
    disclosure(
      'settings-caps',
      'pc-h-caps',
      'Categories & limits',
      capMeta,
      'limits',
      el('p', { className: 'pc-note', text: 'These are the words your glasses understand. Add your own or change a limit.' }),
      capList,
      capForm,
      capStatus,
    ),
  );

  // The private note is not part of any checkout or provider request.
  const noteHooks = options.spendingNote;
  const noteText = el('textarea', { className: 'pc-spending-note', testId: 'settings-spending-note-input', attrs: { maxlength: String(SPENDING_NOTE_MAX), rows: '3', autocomplete: 'off', spellcheck: 'false', 'aria-describedby': 'pc-note-privacy' } });
  const noteMeta = el('span', { className: 'pc-summary-meta' });
  const noteStatus = el('p', { className: 'pc-status', testId: 'settings-spending-note-status', attrs: { role: 'status' } });
  let noteBusy = false;
  async function saveNote(value: string | null): Promise<void> {
    if (!noteHooks || noteBusy) return;
    noteBusy = true;
    noteText.readOnly = true;
    setBlocked(noteSave, true);
    setBlocked(noteRemove, true);
    try {
      const outcome = await noteHooks.setNote(value);
      if (outcome === 'saved' || outcome === 'memory-only') {
        noteText.value = noteHooks.note() ?? '';
        setText(noteMeta, outcome === 'memory-only' ? 'This session only' : noteText.value ? 'Saved on this device' : 'Optional');
      }
      setText(noteStatus, outcome === 'saved' ? (noteText.value ? 'Note saved.' : 'Note removed.') : outcome === 'memory-only' ? 'Encrypted storage is unavailable. This change lasts only for this session.' : outcome === 'invalid' ? 'Use plain text, up to 500 characters.' : 'Could not save the change. Try again.');
    } catch {
      setText(noteStatus, 'Could not save the change. Try again.');
    } finally {
      noteBusy = false;
      noteText.readOnly = false;
      setBlocked(noteSave, false);
      setBlocked(noteRemove, false);
    }
  }
  const noteSave = el('button', { text: 'Save note', testId: 'settings-spending-note-save', className: 'pc-primary', attrs: { type: 'submit' } });
  const noteRemove = button('Remove note', 'settings-spending-note-remove', () => void saveNote(null), 'pc-quiet');
  const noteForm = el('form', { className: 'pc-stack', testId: 'settings-spending-note-form' }, field('Spending note', noteText),
    el('p', { className: 'pc-note', text: SPENDING_NOTE_PRIVACY, attrs: { id: 'pc-note-privacy' } }),
    el('div', { className: 'pc-actions' }, noteSave, noteRemove), noteStatus);
  noteForm.addEventListener('submit', (event) => { event.preventDefault(); void saveNote(noteText.value); });
  const noteDetails = disclosure('settings-spending-note', 'pc-h-spending-note', 'Spending note', noteMeta, 'limits', noteForm);
  noteDetails.querySelector('summary')?.addEventListener('click', () => {
    if (noteDetails.open || noteBusy) return;
    noteText.value = noteHooks?.note() ?? '';
    setText(noteStatus, '');
  });
  setText(noteMeta, noteHooks?.note() ? 'Saved on this device' : 'Optional');
  const noteSection = el('section', { className: 'pc-section pc-static', attrs: { 'aria-labelledby': 'pc-h-spending-note' } }, noteDetails);

  // ------------------------------------------------------------ Settings: voice shortcuts (phrase -> category)
  const corrList = el('ul', { className: 'pc-list', testId: 'corrections' });
  const corrEmpty = el('p', { className: 'pc-empty', text: 'No shortcuts yet.', testId: 'corrections-empty' });
  const corrPhrase = input('corr-phrase', { maxlength: '40', placeholder: 'corner shop', autocapitalize: 'none' });
  const corrCategory = el('select', { testId: 'corr-category' });
  const corrAdd = el('button', { text: 'Remember', testId: 'corr-add', attrs: { type: 'submit' } });
  const corrStatus = el('p', { className: 'pc-status', testId: 'corr-status', attrs: { role: 'status' } });
  const corrForm = el(
    'form',
    { testId: 'corr-form', attrs: { 'aria-label': 'Remember a phrase' } },
    field('When I say', corrPhrase),
    field('Use category', corrCategory),
    corrAdd,
  );
  corrForm.addEventListener('submit', (e) => {
    e.preventDefault();
    void controller.addCorrection({ phrase: corrPhrase.value, categoryId: corrCategory.value }).then((saved) => {
      if (saved) corrPhrase.value = '';
    });
  });
  const corrMeta = el('span', { className: 'pc-summary-meta', testId: 'corrections-overview' });
  const corrSection = el(
    'section',
    { className: 'pc-section', testId: 'section-corrections', attrs: { 'aria-labelledby': 'pc-h-corr' } },
    disclosure(
      'settings-corrections',
      'pc-h-corr',
      'Voice shortcuts',
      corrMeta,
      'voice',
      el('p', { className: 'pc-note', text: 'Teach your glasses your own words, like “corner shop” for groceries.' }),
      corrEmpty,
      corrList,
      corrForm,
      corrStatus,
    ),
  );

  // ------------------------------------------------------------ Settings: sample profile
  const pBank = input('profile-bank', { inputmode: 'decimal' });
  const pCash = input('profile-cash', { readonly: '' });
  const pPayday = input('profile-payday', { type: 'date' });
  const pGoalName = input('profile-goal-name', { maxlength: '40' });
  const pGoalTarget = input('profile-goal-target', { inputmode: 'decimal' });
  const pGoalSaved = input('profile-goal-saved', { inputmode: 'decimal' });
  const goalFields = el(
    'div',
    { className: 'pc-row' },
    field('Protected goal', pGoalName),
    moneyField('Goal target', pGoalTarget),
    moneyField('Saved so far', pGoalSaved),
  );
  const pSave = el('button', { text: 'Save profile', testId: 'profile-save', attrs: { type: 'submit' } });
  const pStatus = el('p', { className: 'pc-status', testId: 'profile-status', attrs: { role: 'status' } });
  const pForm = el(
    'form',
    { className: 'pc-stack', testId: 'profile-form', attrs: { 'aria-label': 'Sample profile' } },
    el('div', { className: 'pc-row' }, moneyField('Bank balance', pBank), moneyField('Cash on hand', pCash)),
    el('p', { className: 'pc-note', text: 'Cash on hand changes when you log cash.' }),
    el('div', { className: 'pc-row' }, field('Next payday', pPayday)),
    goalFields,
    pSave,
  );
  pForm.addEventListener('submit', (e) => {
    e.preventDefault();
    void controller
      .saveProfile({
        bankBalanceText: pBank.value,
        paydayDate: pPayday.value,
        goalName: pGoalName.value,
        goalTargetText: pGoalTarget.value,
        goalSavedText: pGoalSaved.value,
      })
      .then((saved) => {
        if (saved) {
          nudgeEdited.payday = true;
          nudgeEdited.goal = true;
        }
      });
  });
  const profileMode = el('p', { className: 'pc-note', testId: 'profile-mode', text: 'Made-up numbers. Change them to see how answers on your glasses change.' });
  const profileMeta = el('span', { className: 'pc-summary-meta', testId: 'profile-overview' });
  const profileSection = el(
    'section',
    { className: 'pc-section', testId: 'section-profile', attrs: { 'aria-labelledby': 'pc-h-profile' } },
    disclosure('settings-profile', 'pc-h-profile', 'Sample profile', profileMeta, 'preview', profileMode, pForm, pStatus),
  );
  const profileDetails = profileSection.querySelector('details') as HTMLDetailsElement;

  // ------------------------------------------------------------ Settings: money source, explanations, about, demo
  const moneySourceHost = el('div', { className: 'pc-source-body', testId: 'money-source' });
  moneySourceHost.append(el('p', { className: 'pc-note', text: 'This preview uses sample data.' }));
  const sourceMeta = el('span', { className: 'pc-summary-meta', testId: 'source-overview', text: 'Sample data' });
  const sourceSection = el(
    'section',
    { className: 'pc-section pc-static', testId: 'section-source', attrs: { 'aria-labelledby': 'pc-h-source' } },
    disclosure('settings-source', 'pc-h-source', 'Money source', sourceMeta, 'source', moneySourceHost),
  );
  const sourceDetails = sourceSection.querySelector('details') as HTMLDetailsElement;

  const explainSummaryMeta = el('span', { className: 'pc-summary-meta', testId: 'explain-overview', text: 'On this phone' });
  const deviceOptionTag = el('span', { className: 'pc-tag', text: EXPLANATION_OPTIONS[0]!.status });
  const deviceOptionRow = el(
    'li',
    { testId: `explain-option-${EXPLANATION_OPTIONS[0]!.id}`, attrs: { 'data-status': 'current' } },
    el(
      'div',
      { className: 'pc-item' },
      el('span', { className: 'pc-item-title', text: EXPLANATION_OPTIONS[0]!.title }),
      el('span', { className: 'pc-item-meta', text: EXPLANATION_OPTIONS[0]!.detail }),
    ),
    deviceOptionTag,
  );
  const hostedAiMeta = el('span', {
    className: 'pc-item-meta',
    text: 'Funded for this demo. Reads what you say and words sample explanations; your numbers still decide.',
  });
  const hostedAiSwitch = el('button', {
    className: 'pc-switch',
    testId: 'hosted-ai-toggle',
    text: 'On',
    attrs: { type: 'button', role: 'switch', 'aria-checked': 'true', 'aria-labelledby': 'pc-h-hosted-ai' },
  });
  hostedAiSwitch.addEventListener('click', () => {
    if (!options.hostedAi || options.byok?.saved() !== null) return;
    options.hostedAi.setEnabled(!options.hostedAi.enabled());
  });
  const hostedAiRow = el(
    'li',
    { testId: 'hosted-ai-row', attrs: { 'data-status': 'current' } },
    el(
      'div',
      { className: 'pc-item' },
      el('span', { className: 'pc-item-title', text: 'Included demo AI', attrs: { id: 'pc-h-hosted-ai' } }),
      hostedAiMeta,
    ),
    hostedAiSwitch,
  );
  hostedAiRow.hidden = true;
  const explainRows = el(
    'ul',
    { className: 'pc-list pc-options' },
    hostedAiRow,
    deviceOptionRow,
    ...EXPLANATION_OPTIONS.slice(1).map((o) =>
      el(
        'li',
        { testId: `explain-option-${o.id}`, attrs: { 'data-status': o.status === 'In use' ? 'current' : 'soon' } },
        el('div', { className: 'pc-item' }, el('span', { className: 'pc-item-title', text: o.title }), el('span', { className: 'pc-item-meta', text: o.detail })),
        el('span', { className: 'pc-tag', text: o.status }),
      ),
    ),
  );
  const plan = el(
    'div',
    { className: 'pc-plan', testId: 'plan-managed' },
    el('p', { className: 'pc-item-title', text: PLAN_TITLE }),
    el('p', { className: 'pc-item-meta', text: PLAN_DETAIL, testId: 'plan-managed-status' }),
  );
  // Bring your own API key (OpenAI, Claude or OpenRouter): provider picker, password input, Save/Test/Remove.
  // The key is never rendered back: once saved the field is emptied and only "prefix…last4" is shown.
  const byokProvider = el('select', { testId: 'byok-provider', attrs: { name: 'byok-provider' } });
  for (const id of BYOK_PROVIDER_IDS) byokProvider.append(el('option', { text: BYOK_PROVIDER_LABEL[id], attrs: { value: id } }));
  const chosenProvider = (): ByokProviderId => {
    const v: string = byokProvider.value;
    return isByokProvider(v) ? v : 'openai';
  };
  const byokInput = input('byok-input', {
    type: 'password', name: 'api-key', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', maxlength: '310', placeholder: 'sk-…',
  });
  const byokKeyField = field('', byokInput);
  const byokSaved = el('p', { className: 'pc-item-meta', testId: 'byok-saved' });
  const byokStatus = el('p', { className: 'pc-status', testId: 'byok-status', attrs: { role: 'status' } });
  const byokPrivacy = el('p', { className: 'pc-note', testId: 'byok-privacy' });
  const byokInterpret = el('p', { className: 'pc-note', testId: 'byok-interpret' });
  const byokEgress = el('p', { className: 'pc-note', text: BYOK_COPY.egress, testId: 'byok-egress' });
  const byokHint = el('p', { className: 'pc-note', text: BYOK_COPY.hint, testId: 'byok-hint' });
  const byokSave = button('Save key', 'byok-save', () => {
    const provider = chosenProvider();
    const v = byokInput.value.trim();
    if (!isByokKey(provider, v)) {
      setText(byokStatus, BYOK_COPY.badKey(provider));
      return;
    }
    setBlocked(byokSave, true);
    void (async () => {
      const ok = await options.byok!.save(provider, v);
      setBlocked(byokSave, false);
      if (ok) byokInput.value = '';
      renderByok();
      setText(byokStatus, ok ? 'Saved on this phone, encrypted.' : 'The key could not be saved encrypted on this phone, so it was not kept or used.');
    })();
  });
  const byokTest = button('Test key', 'byok-test', () => {
    setBlocked(byokTest, true);
    setText(byokStatus, 'Testing with a sample check…');
    void options.byok!.test().then((r) => {
      setBlocked(byokTest, false);
      setText(byokStatus, BYOK_TEST_TEXT[r]);
    });
  });
  const byokRemove = button('Remove key', 'byok-remove', () => {
    void options.byok!.remove().then((ok) => {
      if (ok) byokInput.value = '';
      renderByok();
      setText(byokStatus, ok ? 'Key removed.' : 'Could not delete the saved key from this phone. It is still saved; try again.');
    });
  });
  /** Provider-specific words (field label, placeholder, billing sentence, the OpenAI-only credits hint). */
  const renderByokCopy = (): void => {
    const p = chosenProvider();
    byokKeyField.firstChild!.textContent = BYOK_COPY.row(p);
    byokInput.placeholder = BYOK_COPY.placeholder(p);
    setText(byokPrivacy, BYOK_COPY.privacy(p));
    setText(byokInterpret, BYOK_COPY.interpret(p));
    byokHint.hidden = p !== 'openai';
  };
  const renderExplainMode = (): void => {
    const saved = options.byok?.saved() ?? null;
    const hostedProv = options.hostedAi?.provider() ?? null;
    const pv = options.plan?.view();
    // PLAN_GATE: the included AI is paused (answers are read on this phone) until a trial/plan or the person's own key.
    const planPaused = pv?.config?.planRequired === true && !planIsUsable(pv.plan, Date.now());
    const hostedOn = hostedProv !== null && (options.hostedAi?.enabled() ?? false) && !planPaused;
    hostedAiRow.hidden = hostedProv === null;
    if (hostedProv !== null) {
      const activeHosted = saved === null && hostedOn;
      hostedAiRow.dataset.status = activeHosted ? 'current' : 'soon';
      hostedAiSwitch.setAttribute('aria-checked', String(activeHosted));
      setBlocked(hostedAiSwitch, saved !== null);
      setText(hostedAiSwitch, saved !== null ? 'Paused' : planPaused ? 'Needs plan' : hostedOn ? 'On' : 'Off');
      setText(
        hostedAiMeta,
        saved !== null
          ? 'Paused while your own key is saved.'
          : planPaused
            ? 'Needs the Two Cents plan or your own key. Until then answers are read on this phone.'
            : hostedOn
            ? 'Funded for this demo. Reads what you say and words sample explanations; your numbers still decide.'
            : 'Off. Everything stays on this phone.',
      );
    }
    const localOnly = saved === null && !hostedOn;
    deviceOptionRow.dataset.status = localOnly ? 'current' : 'soon';
    setText(deviceOptionTag, localOnly ? 'In use' : 'Fallback');
    setText(
      explainSummaryMeta,
      saved !== null ? BYOK_PROVIDER_LABEL[saved.provider] : hostedOn ? 'Included demo AI' : 'On this phone',
    );
  };
  // Voice with the saved key: one session-only switch (the clip goes to the provider with the user's key, never kept).
  const voice = options.byok?.voice;
  const byokVoiceNote = el('p', { className: 'pc-note', testId: 'byok-voice-note' });
  const byokVoiceSwitch = el('button', {
    className: 'pc-switch',
    testId: 'byok-voice-switch',
    attrs: { type: 'button', role: 'switch', 'aria-checked': 'false', 'aria-label': 'Voice: turn speech to text on' },
  });
  const byokVoiceStatus = el('p', { className: 'pc-status', testId: 'byok-voice-status', attrs: { role: 'status' } });
  const byokVoice = el(
    'div',
    { className: 'pc-byok-voice', testId: 'byok-voice', attrs: { role: 'group', 'aria-label': 'Voice' } },
    el('p', { className: 'pc-item-title', text: 'Voice' }),
    byokVoiceNote,
    byokVoiceSwitch,
    byokVoiceStatus,
  );
  byokVoice.hidden = voice === undefined;
  const paintVoice = (consent: boolean, message: string | null): void => {
    const saved = options.byok?.saved() ?? null;
    const supported = saved !== null && byokSupportsStt(saved.provider);
    setText(
      byokVoiceNote,
      saved === null
        ? 'Voice needs your own API key. Add one above, or type what you’d buy.'
        : supported
          ? VOICE_TEXT.consent(BYOK_BILLING_NAME[saved.provider])
          : VOICE_TEXT.unsupported,
    );
    byokVoiceSwitch.hidden = !supported;
    byokVoiceSwitch.setAttribute('aria-checked', String(supported && consent));
    setText(byokVoiceSwitch, supported && consent ? 'On' : 'Off');
    setText(byokVoiceStatus, message ?? '');
    byokVoiceStatus.hidden = message === null;
  };
  let voiceState = { consent: false, message: null as string | null };
  byokVoiceSwitch.addEventListener('click', () => voice?.setConsent(byokVoiceSwitch.getAttribute('aria-checked') !== 'true'));
  voice?.subscribe((st) => {
    voiceState = { consent: st.consent, message: st.message };
    paintVoice(st.consent, st.message);
  });
  const renderByok = (): void => {
    const saved = options.byok?.saved() ?? null;
    paintVoice(voiceState.consent, voiceState.message);
    if (saved && saved.provider !== chosenProvider() && byokInput.value === '') {
      byokProvider.value = saved.provider;
    }
    renderByokCopy();
    if (saved) {
      // The mask never wraps mid-way ("sk-ant-…" / "WXYZ" on two lines).
      byokSaved.replaceChildren(
        document.createTextNode(`Key saved: ${BYOK_PROVIDER_LABEL[saved.provider]} `),
        el('span', { className: 'pc-nowrap', text: saved.masked }),
      );
    } else setText(byokSaved, 'No key saved.');
    byokTest.hidden = saved === null;
    byokRemove.hidden = saved === null;
    renderExplainMode();
  };
  byokProvider.addEventListener('change', () => {
    setText(byokStatus, '');
    renderByokCopy();
  });
  const byokBlock = el(
    'div',
    { className: 'pc-byok', testId: 'byok', attrs: { role: 'group', 'aria-label': BYOK_COPY.title } },
    el('p', { className: 'pc-item-title', text: BYOK_COPY.title }),
    field(BYOK_COPY.providerLabel, byokProvider),
    byokKeyField,
    el('div', { className: 'pc-actions pc-wide' }, byokSave, byokTest, byokRemove),
    byokSaved,
    byokPrivacy,
    byokInterpret,
    byokEgress,
    byokHint,
    byokStatus,
    byokVoice,
  );
  byokBlock.hidden = !options.byok;
  renderByok();
  const unsubscribeByok = options.byok?.subscribe?.(renderByok);
  const unsubscribeHostedAi = options.hostedAi?.subscribe(renderExplainMode);

  // ------------------------------------------------------------ Settings > Plan (Stripe Checkout; no card data here)
  const planHooks = options.plan;
  const planMeta = el('span', { className: 'pc-summary-meta', testId: 'plan-overview', text: 'Not started' });
  const planHeadline = el('p', { className: 'pc-item-title', testId: 'plan-headline' });
  const planDetail = el('p', { className: 'pc-item-meta', testId: 'plan-detail' });
  const planTestNote = el('p', { className: 'pc-note', testId: 'plan-test-note' });
  planTestNote.append(document.createTextNode(PLAN_COPY.testModeParts[0]), el('span', { className: 'pc-nowrap', text: PLAN_COPY.testModeParts[1] }), document.createTextNode(PLAN_COPY.testModeParts[2]));
  const planStatus = el('p', { className: 'pc-status', testId: 'plan-status', attrs: { role: 'status' } });
  const planStart = button(PLAN_COPY.start, 'plan-settings-start', () => void planHooks?.startCheckout(), 'pc-primary');
  const planRefresh = button(PLAN_COPY.checkAgain, 'plan-refresh', () => void planHooks?.refresh());
  const planManage = button(PLAN_COPY.manageCard, 'plan-manage', () => void planHooks?.manageCard());
  const planCancelKeep = button(PLAN_COPY.cancelKeep, 'plan-cancel-keep', () => {
    planCancelPanel.hidden = true;
    planCancelStart.hidden = false;
    planCancelStart.focus({ preventScroll: true });
  });
  const planCancelStart = button(PLAN_COPY.cancelPlan, 'plan-cancel', () => {
    planCancelPanel.hidden = false;
    planCancelStart.hidden = true;
    planCancelKeep.focus({ preventScroll: true });
  });
  const planCancelPanel = el(
    'div',
    { className: 'pc-reset-confirm', testId: 'plan-cancel-panel', attrs: { role: 'group', 'aria-labelledby': 'pc-plan-cancel-q' } },
    el('p', { className: 'pc-reset-q', text: PLAN_COPY.cancelQuestion, attrs: { id: 'pc-plan-cancel-q' } }),
    el(
      'div',
      { className: 'pc-actions pc-wide' },
      button(PLAN_COPY.cancelConfirm, 'plan-cancel-confirm', () => {
        // Keep keyboard focus on a control that stays visible when the confirm panel closes.
        planManage.focus({ preventScroll: true });
        planCancelPanel.hidden = true;
        void planHooks?.cancel();
      }, 'pc-danger'),
      planCancelKeep,
    ),
  );
  planCancelPanel.hidden = true;
  const planOwnKey = button(PLAN_COPY.switchToKey, 'plan-own-key', () => openByok());
  const planOwnKeyNote = el('p', { className: 'pc-note', text: PLAN_COPY.switchNote, testId: 'plan-own-key-note' });
  const planBody = el(
    'div',
    { className: 'pc-plan', testId: 'plan-live' },
    planHeadline,
    planDetail,
    planTestNote,
    el('div', { className: 'pc-actions pc-wide' }, planStart, planRefresh, planManage, planCancelStart),
    planCancelPanel,
    planStatus,
    el('div', { className: 'pc-actions pc-wide' }, planOwnKey),
    planOwnKeyNote,
  );
  const planSection = el(
    'section',
    { className: 'pc-section pc-static', testId: 'section-plan', attrs: { 'aria-labelledby': 'pc-h-plan' } },
    disclosure('settings-plan', 'pc-h-plan', PLAN_COPY.settingsTitle, planMeta, 'key', planBody),
  );
  const planDetails = planSection.querySelector('details') as HTMLDetailsElement;
  const renderPlan = (): void => {
    const v = planHooks?.view();
    const live = v?.config?.configured === true;
    // The Plan row exists in Settings only while the server offers billing (nothing to count or tab through otherwise).
    if (live && !planSection.isConnected) planHost?.prepend(planSection);
    if (!live && planSection.isConnected) planSection.remove();
    // Until billing is set up on the server the older "coming soon" line stays.
    plan.hidden = live;
    const showBar = live && v?.notice != null && (v.notice.kind === 'trial' || v.notice.kind === 'required' || v.notice.kind === 'retry');
    planNoticeBar.hidden = !showBar;
    setText(planNoticeText, showBar && v?.notice ? v.notice.text : '');
    const openBtn = planNoticeBar.querySelector('[data-testid="plan-notice-open"]') as HTMLElement;
    openBtn.hidden = v?.notice?.kind !== 'required';
    const retryBtn = planNoticeBar.querySelector('[data-testid="plan-notice-retry"]') as HTMLElement;
    retryBtn.hidden = v?.notice?.kind !== 'retry';
    setBlocked(retryBtn, v?.busy != null);
    if (!live || !v) return;
    const d = describePlan(v.plan, v.config, Date.now());
    const usable = planIsUsable(v.plan, Date.now());
    setText(planMeta, d.overview);
    setText(planHeadline, d.headline);
    setText(planDetail, d.detail);
    planTestNote.hidden = v.config?.mode !== 'test';
    planStart.hidden = usable;
    planRefresh.hidden = v.plan === null && !v.hasPendingConfirm;
    planManage.hidden = v.plan === null;
    planCancelStart.hidden = !(usable && v.plan?.cancelAtPeriodEnd !== true) || !planCancelPanel.hidden;
    if (!(usable && v.plan?.cancelAtPeriodEnd !== true)) planCancelPanel.hidden = true;
    const busy = v.busy !== null;
    for (const b of [planStart, planRefresh, planManage, planCancelStart]) setBlocked(b, busy);
    setText(planStart, v.busy === 'checkout' ? PLAN_COPY.starting : PLAN_COPY.start);
    setText(planStatus, v.notice && v.notice.kind !== 'required' ? v.notice.text : v.busy === 'status' || v.busy === 'confirm' ? PLAN_COPY.checking : '');
    planOwnKeyNote.hidden = false;
  };
  let planHost: HTMLElement | null = null;
  const unsubscribePlan = planHooks?.onChange(() => {
    renderPlan();
    renderExplainMode(); // a plan starting or ending changes whether the included AI is on
  });

  const explainSection = el(
    'section',
    { className: 'pc-section pc-static', testId: 'section-explain', attrs: { 'aria-labelledby': 'pc-h-explain' } },
    disclosure(
      'settings-explain',
      'pc-h-explain',
      'Explanation style',
      explainSummaryMeta,
      'explain',
      el('p', { className: 'pc-note', text: BYOK_COPY.sectionNote, testId: 'explain-section-note' }),
      explainRows,
      byokBlock,
      plan,
      // Empty by default; filled only by the opt-in local ChatGPT-plan mode (owner-run dev server).
      el('div', { testId: 'slot-explain-settings', attrs: { hidden: '' } }),
    ),
  );

  // Reset app data: an in-app confirm (no browser dialog), then the host wipes the saved state.
  const resetStart = button('Reset app data', 'reset-app-data', () => {
    resetConfirm.hidden = false;
    resetStart.hidden = true;
    resetCancel.focus({ preventScroll: true });
  });
  const resetCancel = button('Keep my data', 'reset-cancel', () => {
    resetConfirm.hidden = true;
    resetStart.hidden = false;
    resetStart.focus({ preventScroll: true });
  });
  const resetConfirm = el(
    'div',
    { className: 'pc-reset-confirm', testId: 'reset-confirm-panel', attrs: { role: 'group', 'aria-labelledby': 'pc-reset-q' } },
    el('p', { className: 'pc-reset-q', text: RESET_QUESTION, attrs: { id: 'pc-reset-q' } }),
    el('div', { className: 'pc-actions pc-wide' }, button('Erase and start over', 'reset-confirm', () => options.resetData?.(), 'pc-danger'), resetCancel),
  );
  resetConfirm.hidden = true;
  const resetBlock = el('div', { className: 'pc-reset', testId: 'reset-block' }, resetStart, resetConfirm);
  resetBlock.hidden = !options.resetData;

  const aboutSection = el(
    'section',
    { className: 'pc-section pc-static', testId: 'section-about', attrs: { 'aria-labelledby': 'pc-h-about' } },
    disclosure(
      'limitations',
      'pc-h-about',
      'About this data',
      el('span', { className: 'pc-summary-meta', testId: 'about-overview', text: 'Sample month, nothing connected' }),
      'info',
      el('ul', { className: 'pc-about', testId: 'about-lines' }, ...PHONE_LIMITATIONS.map((t) => el('li', { text: t }))),
      el('p', { className: 'pc-not-advice', testId: 'about-not-advice', text: NOT_ADVICE }),
      resetBlock,
    ),
  );
  const aboutDetails = aboutSection.querySelector('details') as HTMLDetailsElement;
  const aboutMeta = aboutSection.querySelector('[data-testid="about-overview"]') as HTMLElement;
  const aboutList = aboutSection.querySelector('[data-testid="about-lines"]') as HTMLElement;

  /** The real/sample split is stated at once in the chip, its sheet, About and the profile. */
  const setSaveStatus = (saved: boolean): void => {
    saveOk = saved;
    setDataSource(dataSource);
  };
  const setDataSource = (source: DataSourceView): void => {
    dataSource = source;
    const chip = sourceChipText(source);
    setText(chipText, chip);
    sampleChip.setAttribute('aria-label', `${chip}: about your data`);
    sampleChip.dataset.source = source.kind === 'sample' ? 'sample' : source.kind === 'exchange' ? source.provider : source.sample ? 'etherfi-sample' : 'etherfi';
    const stale = profileData ? deriveSafeToSpend(profileData.snapshot, controller.nowIso()).isStale : false;
    app.dataset.freshness = stale ? 'stale' : (source.kind === 'etherfi' && !source.sample) || source.kind === 'exchange' ? 'live' : 'sample';
    setText(aboutMeta, aboutMetaText(source));
    const lines = aboutLines(source, saveOk);
    if (Array.from(aboutList.children).map((li) => li.textContent).join('\n') !== lines.join('\n')) {
      aboutList.replaceChildren(...lines.map((t) => el('li', { text: t })));
    }
    const status = statusLines(source, saveOk);
    if (Array.from(statusLinesList.children).map((li) => li.textContent).join('\n') !== status.join('\n')) {
      statusLinesList.replaceChildren(...status.map((t) => el('li', { text: t })));
    }
    setText(profileMode, profileNoteText(source));
    pBank.disabled = source.kind !== 'sample' || !(profileData && deriveProfile(profileData.snapshot).bank);
    if (profileData) renderHome(profileData);
    if (options.chat?.session.mode === 'hosted' && source.kind !== 'sample' && !(source.kind === 'etherfi' && source.sample)) {
      options.chat.session.revoke();
    }
    renderChat();
    // The caller applies the matching card panel immediately after changing source.
  };

  // Settings privacy row (synced with the app-bar eye toggle). Uses pc-row-title, outside the 4 groups.
  const privacySwitch = el('button', {
    className: 'pc-switch',
    testId: 'settings-privacy-toggle',
    text: 'Off',
    attrs: { type: 'button', role: 'switch', 'aria-checked': 'false', 'aria-labelledby': 'pc-h-privacy' },
  });
  const setPrivacy = (on: boolean): void => {
    privacy = on;
    app.dataset.private = String(on);
    privacyToggle.setAttribute('aria-pressed', String(on));
    privacyToggle.replaceChildren(
      el('span', { className: 'visually-hidden', text: on ? 'Show amounts' : 'Hide amounts' }),
      icon(on ? 'eye-off' : 'eye', { size: 20 }),
    );
    privacySwitch.setAttribute('aria-checked', String(on));
    setText(privacySwitch, on ? 'On' : 'Off');
    if (on) homeSafe.setAttribute('aria-label', 'Amount hidden');
    else homeSafe.removeAttribute('aria-label');
    if (controller.getState().data) render(controller.getState());
    renderAnswer(lastAnswerState);
  };
  privacySwitch.addEventListener('click', () => setPrivacy(!privacy));
  const privacyCard = el(
    'div',
    { className: 'pc-privacy-card', testId: 'section-privacy' },
    el(
      'section',
      { className: 'pc-section pc-static pc-setting-row', attrs: { 'aria-labelledby': 'pc-h-privacy' } },
      el(
        'div',
        { className: 'pc-setting-lead' },
        neutralBadge('eye', 32),
        el(
          'div',
          { className: 'pc-summary-text' },
          el('span', { className: 'pc-row-title', text: 'Hide amounts', attrs: { id: 'pc-h-privacy' } }),
          el('span', { className: 'pc-summary-meta', text: 'Mask balances and prices on screen.' }),
        ),
      ),
      privacySwitch,
    ),
  );

  const demoSwitch = el('button', {
    className: 'pc-switch',
    testId: 'settings-demo-toggle',
    attrs: { type: 'button', role: 'switch', 'aria-checked': 'false', 'aria-labelledby': 'pc-h-demo' },
  });
  const setDemoMode = (on: boolean): void => {
    demoSwitch.setAttribute('aria-checked', String(on));
    setText(demoSwitch, on ? 'On' : 'Off');
  };
  demoSwitch.addEventListener('click', () => {
    const on = demoSwitch.getAttribute('aria-checked') !== 'true';
    setDemoMode(on);
    options.demoMode?.onChange(on);
  });
  const demoSection = el(
    'section',
    { className: 'pc-section pc-static pc-setting-row', testId: 'section-demo', attrs: { 'aria-labelledby': 'pc-h-demo' } },
    el(
      'div',
      { className: 'pc-setting-lead' },
      neutralBadge('preview', 32),
      el(
        'div',
        { className: 'pc-summary-text' },
        el('span', { className: 'pc-summary-title', text: 'Demo mode', attrs: { id: 'pc-h-demo' } }),
        el('span', { className: 'pc-summary-meta', text: 'Show the glasses preview next to this app.' }),
      ),
    ),
    demoSwitch,
  );
  demoSection.hidden = !options.demoMode;
  setDemoMode(options.demoMode?.initial ?? false);

  /** A titled group of settings rows. */
  const group = (id: string, title: string, ...rows: HTMLElement[]): HTMLElement =>
    el(
      'section',
      { className: 'pc-settings-group', testId: `settings-group-${id}`, attrs: { 'aria-labelledby': `pc-h-group-${id}` } },
      el('h2', { className: 'pc-group-title', text: title, attrs: { id: `pc-h-group-${id}` } }),
      el('div', { className: 'pc-settings-list' }, ...rows),
    );
  const settingsScreen = screen(
    'settings',
    el(
      'section',
      { className: 'pc-section pc-static pc-settings', testId: 'section-settings', attrs: { 'aria-labelledby': 'pc-h-settings' } },
      el('h1', { text: 'Settings', attrs: { id: 'pc-h-settings', tabindex: '-1' } }),
      privacyCard,
      group('money', 'Your money', sourceSection, capsSection, ...(noteHooks ? [noteSection] : []), corrSection),
      group('explain', 'Explanations', explainSection),
      group('preview', 'Preview', profileSection, demoSection),
      group('about', 'About', aboutSection),
    ),
  );
  planHost = settingsScreen.querySelector('[data-testid="settings-group-explain"] .pc-settings-list');
  renderPlan();
  const chatHeading = el('h1', { text: 'AI chat', testId: 'chat-heading', attrs: { id: 'pc-h-chat', tabindex: '-1' } });
  const chatBody = el('div', { className: 'pc-stack' });
  let includeNote = false;
  let sending = false;
  const renderChat = (): void => {
    const session = options.chat?.session;
    chatBody.replaceChildren();
    const saved = options.byok?.saved() ?? null;
    const hostedProv = options.hostedAi?.provider() ?? null;
    const hostedEnabled = options.hostedAi?.enabled() ?? false;
    const isLiveSource = dataSource.kind !== 'sample' && !(dataSource.kind === 'etherfi' && dataSource.sample);
    const pv = options.plan?.view();
    const planPaused = pv?.config?.planRequired === true && !planIsUsable(pv.plan, Date.now());
    const hostedOn = saved === null && hostedProv !== null && hostedEnabled && !planPaused && !isLiveSource;
    if (saved === null && !hostedOn) {
      if (isLiveSource && hostedProv !== null) {
        chatBody.append(
          el('p', { text: 'Your live connected data stays private. Save your own AI key in Settings to use AI chat with connected accounts (included AI chat works with sample data only).' }),
          button('Set up AI key', 'chat-setup', () => openByok(), 'pc-primary'),
        );
      } else if (hostedProv !== null && planPaused) {
        chatBody.append(
          el('p', { text: 'Start your 14-day free trial to use included AI chat on sample data, or save your own AI key in Settings.' }),
          button(PLAN_COPY.start, 'chat-plan-setup', () => openPlan(), 'pc-primary'),
          button('Set up AI key', 'chat-setup', () => openByok()),
        );
      } else if (hostedProv !== null && !hostedEnabled) {
        chatBody.append(
          el('p', { text: 'Included AI is turned off in Settings. Turn it on or save your own AI key to use chat.' }),
          button('Open Settings', 'chat-setup', () => goTo('settings', false)),
        );
      } else {
        chatBody.append(el('p', { text: 'Save your own AI key in Settings to set up chat.' }), button('Set up AI key', 'chat-setup', () => goTo('settings', false)));
      }
      return;
    }
    if (!session?.available) { chatBody.append(el('p', { text: 'Chat is unavailable on this server. Nothing is sent.' })); return; }
    const label = saved !== null
      ? `Your ${BYOK_BILLING_NAME[saved.provider]} key · Informational only`
      : `Two Cents AI (${BYOK_BILLING_NAME[hostedProv!]}) · Sample data only · Informational only`;
    chatBody.append(el('p', { text: label }));
    if (!session.consented) {
      includeNote = false;
      const noteChildren: Node[] = [];
      if (saved !== null) {
        const note = el('input', { testId: 'chat-note', attrs: { type: 'checkbox' } });
        note.addEventListener('change', () => { includeNote = note.checked; });
        noteChildren.push(el('label', {}, note, document.createTextNode('Include remembered note (optional)')));
      }
      chatBody.append(el('p', { text: CHAT_DISCLOSURE }), ...noteChildren,
        button('Allow for this session', 'chat-allow', () => { session.consent(saved !== null && includeNote); renderChat(); }, 'pc-primary'),
        button('Not now', 'chat-deny', () => { session.revoke(); goTo('home', false); }));
      return;
    }
    for (const message of session.messages) chatBody.append(el('p', { text: message.question }), el('p', { text: message.reply, className: 'pc-chat-reply' }));
    const question = el('textarea', { testId: 'chat-question', attrs: { maxlength: '2000', 'aria-label': 'One question', rows: '3' } });
    const status = el('p', { attrs: { role: 'status' } });
    let reviewed: ReturnType<NonNullable<typeof options.chat>['context']> | null = null;
    const fingerprint = (c: NonNullable<typeof reviewed>): string => JSON.stringify({ ...c, asOf: '' });
    const review = el('p', { testId: 'chat-context-review', attrs: { 'aria-live': 'polite' } });
    chatBody.append(question, button('Review context for this question', 'chat-review', () => {
      reviewed = options.chat!.context(includeNote);
      const missing = reviewed.coverage.missing;
      const categories = ['balances', 'cash', 'spending', 'goals', 'bills', 'payday', 'limits', 'note'];
      const present = categories.filter(k => !missing.includes(k as typeof missing[number]));
      review.textContent = `${present.length ? 'Present: ' + present.join(', ') : 'No connected data'}. Missing: ${missing.length ? missing.join(', ') : 'none'}. Range: ${reviewed.coverage.from} to ${reviewed.coverage.to}. Source: ${present.length ? reviewed.coverage.source : 'none connected'}. Truncated: ${reviewed.coverage.truncated ? 'yes' : 'no'}. History is session-only; reloading clears it.`;
    }), review, button('Send question', 'chat-send', () => {
      if (sending || !session.consented) return;
      const current = options.chat!.context(includeNote);
      if (!reviewed || fingerprint(current) !== fingerprint(reviewed)) {
        reviewed = null;
        status.textContent = 'Review current context before sending. Context may have changed.';
        return;
      }
      const approved = reviewed;
      reviewed = null;
      sending = true;
      status.textContent = 'Sending…';
      void (async () => {
        try { await session.send(question.value, approved); }
        catch { status.textContent = 'Chat unavailable or question unsafe. Nothing was changed.'; return; }
        finally { sending = false; }
        renderChat();
      })();
    }, 'pc-primary'), status,
    button('Clear history', 'chat-clear', () => { session.clear(); renderChat(); }),
    button('Revoke consent', 'chat-revoke', () => { session.revoke(); renderChat(); }));
  };
  const chatScreen = screen('chat', el('section', { className: 'pc-section pc-static pc-chat', attrs: { 'aria-labelledby': 'pc-h-chat' } }, chatHeading, chatBody));
  const onChatVisibility = (): void => {
    if (document.visibilityState === 'hidden') { options.chat?.session.revoke(); renderChat(); }
  };
  document.addEventListener('visibilitychange', onChatVisibility);
  const unsubscribeChatByok = options.byok?.subscribe?.(renderChat);
  const unsubscribeChatHostedAi = options.hostedAi?.subscribe(renderChat);
  const unsubscribeChatPlan = options.plan?.onChange(renderChat);
  const unsubscribeChatSession = options.chat?.session.subscribe?.(renderChat);
  renderChat();
  screens.append(homeScreen, spendingScreen, chatScreen, settingsScreen);

  // ------------------------------------------------------------ tab bar
  const tabButtons = new Map<PhoneTab, HTMLButtonElement>();
  const tabbar = el('nav', { className: 'pc-tabbar', testId: 'tabbar', attrs: { 'aria-label': 'Main' } });
  // A small count on Spending while suggested bills wait for a decision (decorative; the button's
  // accessible name carries it).
  const spendingBadge = el('span', { className: 'pc-badge', testId: 'tab-spending-badge', attrs: { 'aria-hidden': 'true' } });
  spendingBadge.hidden = true;
  for (const t of PHONE_TABS) {
    const b = el(
      'button',
      { testId: `tab-${t}`, attrs: { type: 'button' } },
      el(
        'span',
        { className: 'pc-tab-glyph' },
        tabIcon(t),
        tabIcon(t, true),
        ...(t === 'spending' ? [spendingBadge] : []),
      ),
      el('span', { text: TAB_LABELS[t] }),
    );
    b.addEventListener('click', () => goTo(t, false));
    tabButtons.set(t, b);
    tabbar.append(b);
  }
  const setReviewCount = (n: number): void => {
    spendingBadge.hidden = n === 0;
    spendingBadge.dataset.count = String(n);
    const b = tabButtons.get('spending')!;
    if (n === 0) b.removeAttribute('aria-label');
    else b.setAttribute('aria-label', `Spending, ${n === 1 ? '1 bill' : `${n} bills`} to review`);
  };
  const setSavedYesCount = (n: number): void => {
    savedBadge.hidden = n === 0;
    if (n === 0) homeSavedBtn.removeAttribute('aria-label');
    else homeSavedBtn.setAttribute('aria-label', `Saved for later, ${n === 1 ? '1 item fits' : `${n} items fit`} now`);
    wishFitStatus.hidden = n === 0;
    setText(wishFitStatus, n === 0 ? '' : n === 1 ? '1 saved item now fits your safe to spend.' : `${n} saved items now fit your safe to spend.`);
  };
  const screenFor: Record<PhoneTab, HTMLElement> = { home: homeScreen, spending: spendingScreen, chat: chatScreen, settings: settingsScreen };
  let currentTab: PhoneTab = 'home';
  function goTo(target: PhoneTarget, focusHeading: boolean): void {
    if (target === 'chat') renderChat();
    const tab: PhoneTab = target === 'saved' ? 'home' : target;
    const changed = tab !== currentTab;
    currentTab = tab;
    app.dataset.tab = tab;
    for (const t of PHONE_SCREENS) {
      screenFor[t].hidden = t !== tab;
      const b = t === 'settings' ? settingsBtn : tabButtons.get(t)!;
      if (t === tab) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
    if (changed) {
      // The "logged" toast belongs to the moment of logging; the entry (and its Undo) stays on Spending.
      if (controller.getState().cash.step === 'POSTED') void controller.cancelCash();
      // A new screen starts at its top: inside the Demo phone frame, or the page in the app.
      const s = scroller(app);
      if (s !== document.documentElement && s !== document.scrollingElement) s.scrollTop = 0;
      else if (app.getBoundingClientRect().top < 0) app.scrollIntoView({ block: 'start' });
    }
    if (target === 'saved') {
      // Saved for later lives on Home: open it in place (never recreate a tab) and land on its heading.
      setSavedOpen(true, focusHeading);
      return;
    }
    if (focusHeading) (screenFor[tab].querySelector('h1') as HTMLElement | null)?.focus({ preventScroll: true });
  }

  /** Opens one Settings row in place and focuses its summary. */
  function openSetting(details: HTMLDetailsElement): void {
    goTo('settings', false);
    details.open = true;
    const summary = details.querySelector('summary') as HTMLElement;
    summary.focus({ preventScroll: true });
    details.scrollIntoView({ block: 'nearest' });
  }
  const explainDetails = explainSection.querySelector('details') as HTMLDetailsElement;
  function openByok(): void {
    goTo('settings', false);
    explainDetails.open = true;
    byokInput.scrollIntoView({ block: 'center' });
    byokInput.focus({ preventScroll: true });
  }
  function openPlan(): void {
    openSetting(planDetails);
  }
  function openAbout(): void {
    openSetting(aboutDetails);
  }

  // ------------------------------------------------------------ Safe-to-spend breakdown sheet
  const safeSheetHeading = el('h2', { text: 'How safe to spend works', attrs: { id: 'pc-h-safe', tabindex: '-1' } });
  const safeReceipt = el('div', { className: 'pc-receipt', testId: 'safe-receipt' });
  const safeDailyNote = el('p', { className: 'pc-note', testId: 'safe-daily-note' });
  const safeSheet = el(
    'div',
    { className: 'pc-sheet', testId: 'safe-sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'pc-h-safe' } },
    grabber(() => closeExtraSheet(safeSheet)),
    el('div', { className: 'pc-sheet-head' }, safeSheetHeading, button('Close', 'safe-sheet-close', () => closeExtraSheet(safeSheet), 'pc-quiet')),
    el(
      'section',
      { className: 'pc-section pc-sheet-body', attrs: { 'aria-labelledby': 'pc-h-safe' } },
      safeReceipt,
      safeDailyNote,
      el(
        'div',
        { className: 'pc-actions pc-wide' },
        button('Edit payday', 'safe-edit-payday', () => {
          closeExtraSheet(safeSheet, false);
          openSetting(profileDetails);
          pPayday.focus({ preventScroll: true });
        }),
        button('Edit goal', 'safe-edit-goal', () => {
          closeExtraSheet(safeSheet, false);
          openSetting(profileDetails);
          pGoalTarget.focus({ preventScroll: true });
        }),
        button('Done', 'safe-sheet-done', () => closeExtraSheet(safeSheet), 'pc-primary'),
      ),
    ),
  );
  safeSheet.hidden = true;
  safeSheet.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      closeExtraSheet(safeSheet);
    }
  });

  // ------------------------------------------------------------ Phone-native "Check a purchase" sheet
  const checkSheetHeading = el('h2', { text: 'Check a purchase', attrs: { id: 'pc-h-check', tabindex: '-1' } });
  const checkInput = input('check-text', { placeholder: 'Headphones, 150 euros', enterkeyhint: 'go', maxlength: '120' });
  const checkSubmitBtn = el('button', { text: 'Check', testId: 'check-submit', className: 'pc-primary', attrs: { type: 'submit' } });
  const checkStatus = el('p', { className: 'pc-status', testId: 'check-status', attrs: { role: 'status' } });
  const checkResultVerdict = el('p', { className: 'pc-check-verdict', testId: 'check-result-verdict' });
  const checkResultReason = el('p', { className: 'pc-check-reason', testId: 'check-result-reason' });
  const checkResultAi = el('p', { className: 'pc-note', testId: 'check-result-ai' });
  checkResultAi.hidden = true;
  const checkResultSave = button('Save for later', 'check-result-save', () => options.lastAnswer?.save(), 'pc-primary');
  const checkResultSavedNote = el('span', { className: 'pc-saved-note', text: 'Saved for later ✓', testId: 'check-result-saved' });
  const checkResultOpenSaved = button('See saved', 'check-result-open-saved', () => {
    closeExtraSheet(checkSheet, false);
    goTo('saved', true);
  }, 'pc-quiet');
  const checkResultActions = el('div', { className: 'pc-actions' }, checkResultSave, checkResultSavedNote, checkResultOpenSaved);
  const checkResultCard = el(
    'div',
    { className: 'pc-check-result', testId: 'check-result', attrs: { 'aria-live': 'polite' } },
    checkResultVerdict,
    checkResultReason,
    checkResultAi,
    checkResultActions,
  );
  checkResultCard.hidden = true;
  let checkSubmittedHere = false;
  let checkBusy = false;
  const checkForm = el(
    'form',
    { className: 'pc-stack', testId: 'check-form', attrs: { 'aria-label': 'Check a purchase' } },
    field('What are you thinking of buying?', checkInput),
    checkSubmitBtn,
  );
  checkForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (checkBusy || !options.checkPurchase) return;
    const text = checkInput.value.trim();
    if (text.length < 2) {
      setText(checkStatus, 'Enter an item and price, like “Shoes, 80 euros”.');
      return;
    }
    checkBusy = true;
    checkSubmittedHere = true;
    setBlocked(checkSubmitBtn, true);
    setText(checkSubmitBtn, 'Checking…');
    setText(checkStatus, '');
    void options.checkPurchase
      .submit(text)
      .catch(() => setText(checkStatus, 'Could not check that purchase. Try again.'))
      .finally(() => {
        checkBusy = false;
        setBlocked(checkSubmitBtn, false);
        setText(checkSubmitBtn, 'Check');
      });
  });
  const checkSheet = el(
    'div',
    { className: 'pc-sheet', testId: 'check-sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'pc-h-check' } },
    grabber(() => closeExtraSheet(checkSheet)),
    el('div', { className: 'pc-sheet-head' }, checkSheetHeading, button('Close', 'check-sheet-close', () => closeExtraSheet(checkSheet), 'pc-quiet')),
    el(
      'section',
      { className: 'pc-section pc-sheet-body', attrs: { 'aria-labelledby': 'pc-h-check' } },
      checkForm,
      checkStatus,
      checkResultCard,
      el('p', { className: 'pc-note', text: 'Uses the same budget rules as your glasses. Asking never logs spending.' }),
    ),
  );
  checkSheet.hidden = true;
  checkSheet.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      closeExtraSheet(checkSheet);
    }
  });

  // ------------------------------------------------------------ Category detail & limit sheet
  let activeCategoryId: string | null = null;
  const catSheetBadgeHost = el('span');
  const catSheetTitle = el('h2', { text: 'Category', attrs: { id: 'pc-h-cat', tabindex: '-1' } });
  const catSheetSpent = el('p', { className: 'pc-lead', testId: 'cat-sheet-spent' });
  const catSheetBarFill = el('div', { className: 'pc-bar-fill' });
  const catSheetTrack = el('div', { className: 'pc-bar-track', attrs: { 'aria-hidden': 'true' } }, catSheetBarFill);
  const catSheetLeftVal = el('span', { className: 'pc-money', testId: 'cat-sheet-left-day' });
  const catSheetAvgVal = el('span', { className: 'pc-money', testId: 'cat-sheet-avg-day' });
  const catSheetLeftCard = el('div', { className: 'pc-pace-metric' }, el('span', { className: 'pc-label', text: 'Left per day' }), catSheetLeftVal);
  const catSheetAvgCard = el('div', { className: 'pc-pace-metric' }, el('span', { className: 'pc-label', text: 'Avg per day' }), catSheetAvgVal);
  const catSheetPacePair = el('div', { className: 'pc-pace-pair' }, catSheetLeftCard, catSheetAvgCard);
  const catSheetOverview = el('div', { className: 'pc-stack', testId: 'cat-sheet-overview' }, catSheetSpent, catSheetTrack, catSheetPacePair);

  const catSheetName = input('cat-sheet-name', { maxlength: '30', placeholder: 'Pets' });
  const catSheetNameField = field('Category name', catSheetName);
  const catSheetLimit = input('cat-sheet-limit', { inputmode: 'decimal', placeholder: '100.00' });
  const catSheetSave = el('button', { text: 'Save limit', testId: 'cat-sheet-save', className: 'pc-primary', attrs: { type: 'submit' } });
  const catSheetRemove = button('Remove limit', 'cat-sheet-remove', () => {
    if (!activeCategoryId) return;
    const id = activeCategoryId;
    void controller.removeCategoryCap(id).then((ok) => {
      if (ok && profileData && !deriveCategories(profileData.snapshot).some((c) => c.id === id)) {
        closeExtraSheet(categorySheet);
      }
    });
  }, 'pc-quiet');
  const catSheetStatus = el('p', { className: 'pc-status', testId: 'cat-sheet-status', attrs: { role: 'status' } });
  const catSheetForm = el(
    'form',
    { className: 'pc-stack', testId: 'cat-sheet-form', attrs: { 'aria-label': 'Category limit' } },
    catSheetNameField,
    moneyField('Monthly limit', catSheetLimit),
    el('div', { className: 'pc-actions pc-wide' }, catSheetSave, catSheetRemove),
  );
  catSheetForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const isNew = activeCategoryId === null;
    const rawLabel = isNew ? catSheetName.value.trim() : catSheetName.value.trim() || (profileData ? categoryLabel(profileData.snapshot, activeCategoryId!) : '');
    void controller
      .saveCategoryCap({
        ...(isNew ? {} : { categoryId: activeCategoryId! }),
        label: rawLabel,
        limitText: catSheetLimit.value,
      })
      .then((saved) => {
        if (!saved) return;
        nudgeEdited.limit = true;
        if (isNew) {
          const fresh = controller.getState().data;
          const created = fresh ? deriveCategories(fresh.snapshot).find((c) => !c.starter && c.label.toLowerCase() === rawLabel.toLowerCase()) : undefined;
          if (created && rawLabel.length >= 2 && !/\d/.test(rawLabel)) {
            void controller.addCorrection({ phrase: rawLabel, categoryId: created.id });
          }
          closeExtraSheet(categorySheet);
        }
      });
  });

  const catSheetWords = el('div', { className: 'pc-word-chips', testId: 'cat-sheet-words' });
  const catSheetWordInput = input('cat-sheet-word', { maxlength: '40', placeholder: 'corner shop', autocapitalize: 'none' });
  const catSheetWordAdd = el('button', { text: 'Add word', testId: 'cat-sheet-word-add', attrs: { type: 'submit' } });
  const catSheetWordStatus = el('p', { className: 'pc-status', testId: 'cat-sheet-word-status', attrs: { role: 'status' } });
  const catSheetWordForm = el(
    'form',
    { testId: 'cat-sheet-word-form', attrs: { 'aria-label': 'Add a voice shortcut' } },
    field('Word for your glasses', catSheetWordInput),
    catSheetWordAdd,
  );
  catSheetWordForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!activeCategoryId) return;
    void controller.addCorrection({ phrase: catSheetWordInput.value, categoryId: activeCategoryId }).then((saved) => {
      if (saved) catSheetWordInput.value = '';
    });
  });
  const catSheetWordsBlock = el(
    'div',
    { className: 'pc-stack', testId: 'cat-sheet-words-block' },
    el('h3', { text: 'Voice shortcuts' }),
    catSheetWords,
    catSheetWordForm,
    catSheetWordStatus,
  );

  const catSheetTxList = el('ul', { className: 'pc-list', testId: 'cat-sheet-tx' });
  const catSheetTxEmpty = el('p', { className: 'pc-note', text: 'No spending recorded in this category yet.' });
  const catSheetTxBlock = el(
    'div',
    { className: 'pc-stack', testId: 'cat-sheet-tx-block' },
    el('h3', { text: 'This month' }),
    catSheetTxEmpty,
    catSheetTxList,
  );

  const categorySheet = el(
    'div',
    { className: 'pc-sheet', testId: 'category-sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'pc-h-cat' } },
    grabber(() => closeExtraSheet(categorySheet)),
    el(
      'div',
      { className: 'pc-sheet-head' },
      el('div', { className: 'pc-cat-sheet-head' }, catSheetBadgeHost, catSheetTitle),
      button('Close', 'cat-sheet-close', () => closeExtraSheet(categorySheet), 'pc-quiet'),
    ),
    el(
      'section',
      { className: 'pc-section pc-sheet-body', attrs: { 'aria-labelledby': 'pc-h-cat' } },
      catSheetOverview,
      catSheetForm,
      catSheetStatus,
      catSheetWordsBlock,
      catSheetTxBlock,
    ),
  );
  categorySheet.hidden = true;
  categorySheet.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      closeExtraSheet(categorySheet);
    }
  });

  // ------------------------------------------------------------ Add a bill sheet
  const billSheetHeading = el('h2', { text: 'Add a bill', attrs: { id: 'pc-h-bill-add', tabindex: '-1' } });
  const billAddLabel = input('bill-add-label', { maxlength: '60', placeholder: 'Phone plan' });
  const billAddAmount = input('bill-add-amount', { inputmode: 'decimal', placeholder: '25.00' });
  const billAddDue = input('bill-add-due', { type: 'date' });
  const billAddCategory = el('select', { testId: 'bill-add-category' });
  const billAddImpact = el('p', { className: 'pc-note', testId: 'bill-add-impact' });
  const billAddNote = el('p', { className: 'pc-note', testId: 'bill-add-note' });
  const billAddSave = el('button', { text: 'Add bill', testId: 'bill-add-save', className: 'pc-primary', attrs: { type: 'submit' } });
  const billAddStatus = el('p', { className: 'pc-status', testId: 'bill-add-status', attrs: { role: 'status' } });
  const updateBillAddImpact = (): void => {
    const data = controller.getState().data;
    if (!data) return;
    const safe = deriveSafeToSpend(data.snapshot, controller.nowIso());
    const amt = parseMoneyInput(billAddAmount.value, cur);
    const paydayDate = isoToDateInput(data.snapshot.nextPaydayIso);
    const beforePayday = billAddDue.value !== '' && billAddDue.value <= paydayDate;
    if (amt.ok && beforePayday) {
      setText(billAddImpact, `Safe to spend ${eur(safe.safeCents)} → ${eur(safe.safeCents - amt.cents)}`);
    } else if (amt.ok) {
      setText(billAddImpact, `After payday ${shortDay(data.snapshot.nextPaydayIso)} · safe to spend stays ${eur(safe.safeCents)}.`);
    } else {
      setText(billAddImpact, `Safe to spend now ${eur(safe.safeCents)}.`);
    }
    setText(
      billAddNote,
      billAddDue.value ? `Due once on ${shortDay(`${billAddDue.value}T00:00:00Z`)}. Confirmed bills are set aside before payday.` : 'Confirmed bills are set aside before payday.',
    );
  };
  billAddAmount.addEventListener('input', updateBillAddImpact);
  billAddDue.addEventListener('input', updateBillAddImpact);
  const billAddForm = el(
    'form',
    { className: 'pc-stack', testId: 'bill-add-form', attrs: { 'aria-label': 'Add a bill' } },
    field('Bill name', billAddLabel),
    moneyField('Amount', billAddAmount),
    field('Due date', billAddDue),
    field('Category', billAddCategory),
    billAddImpact,
    billAddNote,
    billAddSave,
  );
  billAddForm.addEventListener('submit', (e) => {
    e.preventDefault();
    void controller
      .addBill({
        label: billAddLabel.value,
        amountText: billAddAmount.value,
        dueDate: billAddDue.value,
        categoryId: billAddCategory.value,
      })
      .then((billId) => {
        if (!billId) return;
        billAddLabel.value = '';
        billAddAmount.value = '';
        closeExtraSheet(billSheet, false);
        const row = billsList.querySelector<HTMLElement>(`[data-testid="bill-${billId}"]`);
        (row ?? billsAddBtn).focus({ preventScroll: true });
      });
  });
  const billSheet = el(
    'div',
    { className: 'pc-sheet', testId: 'bill-sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'pc-h-bill-add' } },
    grabber(() => closeExtraSheet(billSheet)),
    el('div', { className: 'pc-sheet-head' }, billSheetHeading, button('Close', 'bill-sheet-close', () => closeExtraSheet(billSheet), 'pc-quiet')),
    el('section', { className: 'pc-section pc-sheet-body', attrs: { 'aria-labelledby': 'pc-h-bill-add' } }, billAddForm, billAddStatus),
  );
  billSheet.hidden = true;
  billSheet.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      closeExtraSheet(billSheet);
    }
  });

  // ------------------------------------------------------------ Review renewals sheet
  // The one place suggested bills are decided: compact name, value and due date, explicit Confirm / Dismiss.
  const renewalsHeading = el('h2', { text: 'Review renewals', attrs: { id: 'pc-h-renewals', tabindex: '-1' } });
  const renewalsList = el('ul', { className: 'pc-list pc-renewals-list', testId: 'renewals-list', attrs: { 'aria-labelledby': 'pc-h-renewals' } });
  const renewalsSheet = el(
    'div',
    { className: 'pc-sheet', testId: 'renewals-sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'pc-h-renewals' } },
    grabber(() => closeExtraSheet(renewalsSheet)),
    el('div', { className: 'pc-sheet-head' }, renewalsHeading, button('Close', 'renewals-sheet-close', () => closeExtraSheet(renewalsSheet), 'pc-quiet')),
    el(
      'section',
      { className: 'pc-section pc-sheet-body', attrs: { 'aria-labelledby': 'pc-h-renewals' } },
      el('p', { className: 'pc-note', text: 'Confirm a bill and Two Cents sets it aside before saying yes.' }),
      renewalsList,
    ),
  );
  renewalsSheet.hidden = true;
  renewalsSheet.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      closeExtraSheet(renewalsSheet);
    }
  });

  // ------------------------------------------------------------ sheets: open/close (one at a time)
  let sheetOpener: HTMLElement | null = null;
  let statusOpener: HTMLElement | null = null;
  const extraSheetOpener = new WeakMap<HTMLElement, HTMLElement>();
  const extraSheets = [safeSheet, checkSheet, categorySheet, billSheet, renewalsSheet] as const;
  const setInert = (on: boolean): void => {
    for (const n of [appbar, screens, tabbar, cashToast, wishToast]) {
      if (on) n.setAttribute('inert', '');
      else n.removeAttribute('inert');
    }
  };
  const showScrim = (on: boolean): void => {
    sheetScrim.hidden = !on;
    if (on) app.dataset.sheet = 'open';
    else delete app.dataset.sheet;
    setInert(on);
  };
  const closeOtherSheets = (except?: HTMLElement): void => {
    if (except !== sheet && !sheet.hidden) closeSheet();
    if (except !== statusSheet && !statusSheet.hidden) closeStatus(false);
    for (const s of extraSheets) {
      if (s !== except && !s.hidden) closeExtraSheet(s, false);
    }
  };
  function openExtraSheet(target: HTMLElement, focusTarget: HTMLElement, fallbackOpener: HTMLElement): void {
    closeOtherSheets(target);
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : fallbackOpener;
    extraSheetOpener.set(target, opener);
    target.hidden = false;
    showScrim(true);
    focusTarget.focus({ preventScroll: true });
  }
  function closeExtraSheet(target: HTMLElement, restoreFocus = true): void {
    if (target.hidden) return;
    target.hidden = true;
    showScrim(false);
    if (restoreFocus) {
      const opener = extraSheetOpener.get(target);
      if (opener && app.contains(opener) && !opener.closest('[hidden]')) opener.focus({ preventScroll: true });
    }
    extraSheetOpener.delete(target);
  }
  function openSafeSheet(): void {
    if (profileData) renderSafeSheet(profileData);
    openExtraSheet(safeSheet, safeSheetHeading, homeSafeWhy);
  }
  function openCheckSheet(): void {
    checkSubmittedHere = false;
    checkResultCard.hidden = true;
    setText(checkStatus, '');
    openExtraSheet(checkSheet, checkInput, homeCheck);
  }
  function openCategorySheet(categoryId: string | null): void {
    activeCategoryId = categoryId;
    if (profileData) renderCategorySheet(profileData, true);
    openExtraSheet(categorySheet, categoryId === null ? catSheetName : catSheetTitle, spendingAddBudget);
  }
  function openRenewalsSheet(): void {
    if (renewalsTrigger.hidden) return;
    openExtraSheet(renewalsSheet, renewalsHeading, renewalsTrigger);
  }
  function openBillSheet(): void {
    const data = controller.getState().data;
    if (data) {
      const cats = deriveCategories(data.snapshot);
      setOptions(billAddCategory, cats.map((c) => ({ value: c.id, label: c.label })));
      if (!billAddDue.value) billAddDue.value = isoToDateInput(data.snapshot.nextPaydayIso);
      updateBillAddImpact();
    }
    openExtraSheet(billSheet, billAddLabel, billsAddBtn);
  }
  function openSheet(): void {
    closeOtherSheets(sheet);
    sheetOpener = document.activeElement instanceof HTMLElement ? document.activeElement : logCashBtn;
    // A new entry replaces the toast of the previous one.
    if (controller.getState().cash.step === 'POSTED') void controller.cancelCash();
    sheet.hidden = false;
    showScrim(true);
    updateImpact();
    cashAmount.focus({ preventScroll: true });
  }
  /** `keepResult`: the entry was just logged, so its result moves to the toast instead of being dropped. */
  function closeSheet(keepResult = false): void {
    if (sheet.hidden) return;
    const step = controller.getState().cash.step;
    if (step === 'PREVIEW' || (step === 'POSTED' && !keepResult)) void controller.cancelCash();
    sheet.hidden = true;
    showScrim(false);
    const back = sheetOpener && app.contains(sheetOpener) && !sheetOpener.closest('[hidden]') ? sheetOpener : logCashBtn;
    back.focus({ preventScroll: true });
    sheetOpener = null;
  }
  function openStatus(): void {
    if (!sheet.hidden) return;
    closeOtherSheets(statusSheet);
    statusOpener = document.activeElement instanceof HTMLElement ? document.activeElement : sampleChip;
    statusSheet.hidden = false;
    showScrim(true);
    (statusSheet.querySelector('h2') as HTMLElement).focus({ preventScroll: true });
  }
  function closeStatus(restoreFocus = true): void {
    if (statusSheet.hidden) return;
    statusSheet.hidden = true;
    showScrim(false);
    if (restoreFocus) (statusOpener && app.contains(statusOpener) && !statusOpener.closest('[hidden]') ? statusOpener : sampleChip).focus({ preventScroll: true });
    statusOpener = null;
  }
  function closeAnySheet(): void {
    if (!statusSheet.hidden) closeStatus();
    else if (!sheet.hidden) closeSheet();
    else {
      for (const s of extraSheets) {
        if (!s.hidden) {
          closeExtraSheet(s);
          return;
        }
      }
    }
  }

  // Right after an entry is logged the sheet closes under the finger: a second tap of a double tap
  // must not land on whatever Home shows there, so taps are swallowed for a moment.
  let swallowTapsUntil = 0;
  app.addEventListener(
    'click',
    (e) => {
      if (performance.now() < swallowTapsUntil && !cashToast.contains(e.target as Node)) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );

  app.append(firstRunHost, appbar, screens, tabbar, cashToast, wishToast, sheetScrim, sheet, statusSheet, safeSheet, checkSheet, categorySheet, billSheet, renewalsSheet);
  root.replaceChildren(app);

  const showFirstRun = (show: boolean, focus = true): void => {
    firstRunHost.hidden = !show;
    app.dataset.firstRun = String(show);
    for (const n of [appbar, screens, tabbar]) n.hidden = show;
    if (show) {
      closeOtherSheets();
      hideWishToast();
      if (controller.getState().cash.step === 'POSTED') void controller.cancelCash();
      return;
    }
    goTo('home', false);
    // Finishing the first run lands on Home with focus on its heading (never on page load).
    if (focus) homeHeading.focus({ preventScroll: true });
  };

  // ------------------------------------------------------------ render
  let lastStep: CashFlow['step'] = 'EDIT';
  // Forms are filled from data once on first load and again only right after their own save
  // succeeds (a new DONE op object), never on unrelated refreshes that would clobber typing.
  let profileFilled = false;
  let profileDoneSeen: OpStatus | undefined;
  // The shared session can change the profile from elsewhere (e.g. a labelled bank deposit in
  // Demo mode). Fields the user has not edited follow the data; edited fields keep the text.
  let profileData: PhoneData | undefined;
  const profileShown = new Map<HTMLInputElement, string>();
  let capFilled = false;
  let capDoneSeen: OpStatus | undefined;

  const fillProfile = (data: PhoneData, force: boolean): void => {
    profileData = data;
    const p = deriveProfile(data.snapshot);
    // A connected balance is shown but never edited here.
    pBank.disabled = !p.bank || dataSource.kind !== 'sample';
    goalFields.hidden = !p.goal;
    const values: Array<[HTMLInputElement, string]> = [
      [pBank, p.bank ? centsToInput(p.bank.balanceCents) : ''],
      [pPayday, isoToDateInput(p.nextPaydayIso)],
    ];
    if (p.goal) {
      values.push(
        [pGoalName, p.goal.name],
        [pGoalTarget, centsToInput(p.goal.targetCents)],
        [pGoalSaved, centsToInput(p.goal.allocatedCents)],
      );
    }
    for (const [field, value] of values) {
      const shown = profileShown.get(field);
      if (force || shown === undefined || field.value === shown) field.value = value;
      profileShown.set(field, value);
    }
  };

  let lastRingSig = '';
  const renderHome = (data: PhoneData): void => {
    const nowIso = controller.nowIso();
    const safe = deriveSafeToSpend(data.snapshot, nowIso);
    app.dataset.freshness = safe.isStale ? 'stale' : dataSource.kind === 'etherfi' && !dataSource.sample ? 'live' : 'sample';
    homeHero.dataset.glow = safe.safeCents < 0 ? 'fail' : safe.isStale ? 'pending' : 'ok';
    setText(homeSafe, eurHero(safe.safeCents));
    setText(homeConverted, data.converted ? convertedNote(data.converted.from, data.converted.asOfDate) : '');
    homeConverted.hidden = !data.converted;
    homeSafe.dataset.negative = String(safe.safeCents < 0);
    homeSafe.dataset.stale = String(safe.isStale);
    homeStale.hidden = !safe.isStale;
    setText(homePayday, `Until payday, ${shortDay(data.snapshot.nextPaydayIso)}`);

    // Milled coin-reeding ring
    const nowD = new Date(nowIso);
    const daysInMonth = new Date(Date.UTC(nowD.getUTCFullYear(), nowD.getUTCMonth() + 1, 0)).getUTCDate();
    const today = nowD.getUTCDate();
    const payD = new Date(data.snapshot.nextPaydayIso);
    const sameMonth = payD.getUTCFullYear() === nowD.getUTCFullYear() && payD.getUTCMonth() === nowD.getUTCMonth();
    const paydayDay = sameMonth ? payD.getUTCDate() : null;
    const nextMonth = !sameMonth && payD.getTime() > nowD.getTime();
    const ringSig = `${daysInMonth}:${today}:${paydayDay ?? 'x'}:${safe.daysToPayday}:${nextMonth}`;
    if (ringSig !== lastRingSig) {
      lastRingSig = ringSig;
      homeRing.setAttribute('aria-label', safe.daysToPayday > 0 ? `${daysText(safe.daysToPayday)} until payday` : 'Payday is today');
      homeRing.replaceChildren(milledRing({ daysInMonth, today, paydayDay, daysToPayday: safe.daysToPayday, nextMonth, size: 96 }));
    }

    // Per-day allowance & live freshness line
    const daily = deriveDailyAllowance(safe);
    homeDaily.hidden = daily === undefined;
    if (daily !== undefined) setText(homeDaily, `≈ ${eur(daily)}/day`);
    const updatedText = dataSource.kind === 'etherfi' && dataSource.updated ? `Updated ${dataSource.updated}` : '';
    homeFreshness.hidden = updatedText === '';
    if (updatedText) setText(homeFreshness, updatedText);

    const goal = deriveProfile(data.snapshot).goal;
    homeGoal.hidden = !goal;
    if (goal) {
      const [name, money] = Array.from(goalLine.children) as HTMLElement[];
      setText(name!, goal.name);
      setText(money!, `${eur(goal.allocatedCents)} of ${eur(goal.targetCents)}`);
      goalFill.style.width = `${goal.targetCents > 0 ? Math.min(100, Math.floor((goal.allocatedCents * 100) / goal.targetCents)) : 0}%`;
    }

    // Setup nudge (quiet, dismissible, never says "sample")
    homeNudge.hidden = dataSource.kind !== 'sample' || nudgeDismissed || (nudgeEdited.payday && nudgeEdited.goal && nudgeEdited.limit);

    // Bills (suggested ones are decided in the Review renewals sheet on Spending, not on Home)
    const bills = deriveBills(data.snapshot);
    const next = bills.find((r) => r.state === 'RESERVED' && r.beforePayday);
    const suggested = bills.filter((r) => r.state === 'SUGGESTED');

    // Category pace strip (top 3 capped categories ranked by spent/limit)
    const summary = buildMonthlySummary(data.snapshot, data.cashEntries, data.liveSpending);
    const topCapped = summary.rows
      .filter((r) => r.limitCents !== undefined && r.limitCents > 0)
      .sort((a, b) => b.spentCents / b.limitCents! - a.spentCents / a.limitCents!)
      .slice(0, 3);
    homePace.hidden = topCapped.length === 0;
    const evenPct = Math.min(98, Math.max(2, Math.round((today / daysInMonth) * 100)));
    syncList<SummaryRow>(
      homePaceList,
      topCapped,
      (r) => r.categoryId,
      (r) => {
        const badge = categoryBadge(r.categoryId, 28);
        const name = el('span', { className: 'pc-pace-name' });
        const val = el('span', { className: 'pc-pace-val' });
        const fill = el('div', { className: 'pc-pace-fill' });
        const tick = el('span', { className: 'pc-pace-tick', attrs: { 'aria-hidden': 'true' } });
        const track = el('div', { className: 'pc-pace-track', attrs: { 'aria-hidden': 'true' } }, fill, tick);
        return el('li', { className: `pc-pace-row pc-cat-${toneFor(r.categoryId)}`, testId: `home-pace-${r.categoryId}` }, badge, name, val, track);
      },
      (row, r) => {
        row.dataset.over = String(r.overLimit);
        const [, name, val, track] = Array.from(row.children) as HTMLElement[];
        setText(name!, r.label);
        setText(val!, `${eur(r.spentCents)} / ${eur(r.limitCents!)}`);
        const [fill, tick] = Array.from(track!.children) as HTMLElement[];
        fill!.style.width = `${Math.min(100, r.percentOfLimit ?? 0)}%`;
        tick!.style.left = `${evenPct}%`;
      },
    );

    homeNextBill.hidden = !next;
    if (next) {
      setText(nextBillTitle, `${displayLabel(next.bill.label)} · ${eur(next.bill.amountCents)}`);
      setText(nextBillMeta, `Due ${shortDay(next.bill.dueAtIso)} · set aside`);
    }
    const outlook = deriveBillsOutlook(data.snapshot, nowIso);
    homeBalanceAfter.hidden = outlook.toPayCount === 0 && outlook.paidCount === 0;
    setText(homeBalanceAfterAmount, eur(outlook.balanceAfterBillsCents));
    setReviewCount(suggested.length);
  };

  const renderCash = (state: PhoneState, data: PhoneData, categories: readonly CategoryOption[]): void => {
    const consentFocus = document.activeElement instanceof HTMLElement && consent.contains(document.activeElement) ? document.activeElement : null;
    const shownCash = displayedCashCents(state);
    setText(cashBalance, shownCash !== undefined ? eur(shownCash) : 'No cash wallet in this profile');
    cashImpactLabel.hidden = shownCash === undefined;
    pCash.value = shownCash !== undefined ? centsToInput(shownCash) : '';
    setOptions(cashCategory, categories.map((c) => ({ value: c.id, label: c.label })));

    const flow = state.cash;
    consent.dataset.step = flow.step;
    setText(cashFormError, flow.step === 'EDIT' && flow.error ? flow.error.message : '');
    const awaitingDecision = flow.step === 'PREVIEW_PENDING' || flow.step === 'PREVIEW' || flow.step === 'CONFIRM_PENDING';
    setBlocked(cashPreviewBtn, awaitingDecision);
    cashPreviewBtn.title = flow.step === 'PREVIEW' && flow.error ? 'Try again or cancel the entry below first.' : '';
    cashAmount.readOnly = awaitingDecision;
    cashCategory.disabled = awaitingDecision;

    // The result card lives in the sheet while something needs a decision (a retry after an unknown
    // outcome); once the entry is logged it moves to the toast above the tab bar.
    const home = flow.step === 'POSTED' ? cashToast : sheetConsentSlot;
    if (consent.parentElement !== home) home.append(consent);
    cashToast.hidden = flow.step !== 'POSTED';
    if (cashToast.hidden) delete app.dataset.toast;
    else app.dataset.toast = 'open';
    sheetConsentSlot.hidden = !(flow.step === 'PREVIEW' && flow.error);

    confirmBtn.hidden = !(flow.step === 'PREVIEW' || flow.step === 'CONFIRM_PENDING');
    cancelBtn.hidden = confirmBtn.hidden;
    // Visibility is decided once per render: hiding and re-showing a focused button blurs it.
    let showUndo = false;
    doneBtn.hidden = flow.step !== 'POSTED';
    setText(consentError, '');

    if (flow.step === 'PREVIEW_PENDING') {
      setText(consentTitle, 'Checking the entry…');
      setText(consentChange, '');
      setText(consentNote, 'Nothing is logged yet.');
    } else if (flow.step === 'PREVIEW' || flow.step === 'CONFIRM_PENDING') {
      const d = flow.preview.draft;
      const label = categoryLabel(data.snapshot, d.categoryId);
      setText(consentTitle, `Log ${eur(d.amountCents)} cash for ${label}?`);
      setText(consentChange, `Cash on hand ${eur(flow.preview.balanceBeforeCents)} → ${eur(flow.preview.balanceAfterCents)}`);
      setText(consentNote, 'Bank balance stays the same. Nothing is logged until you confirm.');
      const pending = flow.step === 'CONFIRM_PENDING';
      setBlocked(confirmBtn, pending);
      setBlocked(cancelBtn, pending);
      const retry = flow.step === 'PREVIEW' && flow.error?.unknownOutcome === true;
      setText(confirmBtn, pending ? 'Logging…' : retry ? `Try again: log ${eur(d.amountCents)}` : `Log ${eur(d.amountCents)} cash`);
      if (flow.step === 'PREVIEW' && flow.error) {
        setText(consentError, flow.error.unknownOutcome ? flow.error.message : `${flow.error.message}`);
      }
    } else if (flow.step === 'POSTED') {
      const posted = postedCashView(state, flow);
      const entry = posted.entry;
      consent.dataset.source = posted.fromWrite ? 'write' : 'read';
      const label = categoryLabel(data.snapshot, entry.categoryId);
      const undoOp = controller.op(`undo:${entry.entryId}`);
      if (entry.status === 'UNDONE') {
        setText(consentTitle, `Undone: ${eur(entry.amountCents)} cash for ${label}`);
        setText(consentNote, `${eur(entry.amountCents)} is back in cash on hand.`);
      } else {
        setText(consentTitle, `Logged ${eur(entry.amountCents)} cash for ${label}`);
        setText(consentNote, flow.write.replayed ? 'This entry was already logged; it counts once.' : 'Changed your mind? Undo puts it back.');
        showUndo = true;
        setBlocked(undoBtn, undoOp.kind === 'PENDING');
        setText(undoBtn, undoOp.kind === 'PENDING' ? 'Undoing…' : undoOp.kind === 'FAILED' ? 'Try undo again' : 'Undo');
        if (undoOp.kind === 'FAILED') setText(consentError, undoOp.failure.message);
      }
      setText(consentChange, `Cash on hand now ${eur(posted.cashBalanceCents)}`);
    } else {
      setText(consentTitle, '');
      setText(consentChange, '');
      setText(consentNote, '');
    }
    const stepChanged = flow.step !== lastStep;
    if (stepChanged && flow.step === 'POSTED') {
      // Logged: the sheet closes, the toast takes over with Undo, and the next entry starts clean.
      consentArmedAt = performance.now() + CONSENT_ARM_MS;
      swallowTapsUntil = performance.now() + CONSENT_ARM_MS;
      cashAmount.value = '';
      closeSheet(true);
      consentTitle.focus({ preventScroll: true });
    } else if (stepChanged && flow.step === 'PREVIEW' && flow.error && !sheet.hidden) {
      consentArmedAt = performance.now() + CONSENT_ARM_MS;
      consentTitle.focus({ preventScroll: false });
    }
    undoBtn.hidden = !showUndo;
    lastStep = flow.step;
    // A result-card button that just hid itself (Undo after undoing, Done) must not drop focus to
    // the page: keep it on the card's next action, the sheet heading, or Log cash.
    if (consentFocus && (flow.step === 'EDIT' || consentFocus.hidden) && document.activeElement !== consentTitle) {
      (flow.step === 'POSTED' && !doneBtn.hidden ? doneBtn : !sheet.hidden ? cashHeading : logCashBtn).focus({ preventScroll: true });
    }
    updateImpact();

    const entries = [...data.cashEntries].reverse();
    cashEntriesEmpty.hidden = entries.length > 0;
    syncList<CashEntry>(
      cashEntries,
      entries,
      (e) => e.entryId,
      (e) => {
        const title = el('span', { className: 'pc-item-title' });
        const meta = el('span', { className: 'pc-item-meta' });
        const status = el('span', { className: 'pc-status', attrs: { role: 'status' } });
        const undo = button('Undo', `cash-entry-undo-${e.entryId}`, () => void controller.undoCash(e.entryId));
        return el(
          'li',
          { testId: `cash-entry-${e.entryId}`, attrs: { tabindex: '-1' } },
          el('div', { className: 'pc-item' }, title, meta, status),
          el('div', { className: 'pc-actions' }, undo),
        );
      },
      (row, e) => {
        row.dataset.status = e.status;
        const [item, actions] = Array.from(row.children) as HTMLElement[];
        const [title, meta, status] = Array.from(item!.children) as HTMLElement[];
        setText(title!, `${eur(e.amountCents)} · ${categoryLabel(data.snapshot, e.categoryId)}`);
        setText(meta!, e.status === 'POSTED' ? `Logged ${shortDay(e.confirmedAtIso)}` : 'Undone, not counted');
        const op = controller.op(`undo:${e.entryId}`);
        renderOp(status!, op.kind === 'DONE' ? { kind: 'IDLE' } : op, 'Undoing…');
        const undo = actions!.firstElementChild as HTMLButtonElement;
        const hadFocus = document.activeElement === undo;
        undo.hidden = e.status !== 'POSTED';
        if (hadFocus && undo.hidden) row.focus({ preventScroll: true });
        setBlocked(undo, op.kind === 'PENDING');
      },
    );
  };

  const verdictPillText = (d: string): string => {
    if (d === 'YES') return 'Now yes';
    if (d === 'NO') return 'Still no';
    if (d === 'CLARIFY') return 'Needs details';
    if (d === 'REFRESH_REQUIRED') return 'Needs refresh';
    return 'Saved';
  };

  const renderWishlist = (state: PhoneState, data: PhoneData): void => {
    wishEmpty.hidden = data.wishlist.length > 0;
    wishRecheckAll.hidden = data.wishlist.length < 2;
    const allOp = controller.op('recheck-all');
    setBlocked(wishRecheckAll, allOp.kind === 'PENDING');
    setText(wishRecheckAll, allOp.kind === 'PENDING' ? 'Rechecking…' : 'Recheck all');

    const safe = deriveSafeToSpend(data.snapshot, controller.nowIso());
    const decisionRank = (d: string): number => (d === 'YES' ? 0 : d === 'CLARIFY' || d === 'REFRESH_REQUIRED' ? 1 : 2);
    const ordered = data.wishlist
      .map((item) => ({ item, rv: wishlistRowView(state, item) }))
      .sort((a, b) => decisionRank(a.rv.decision) - decisionRank(b.rv.decision) || Date.parse(b.item.savedAtIso) - Date.parse(a.item.savedAtIso));
    const nowYesCount = ordered.filter((x) => x.rv.decision === 'YES').length;
    setSavedYesCount(nowYesCount);

    syncList(
      wishList,
      ordered,
      (x) => x.item.itemId,
      ({ item: i }) => {
        const btn = button('Recheck', `wish-recheck-${i.itemId}`, () => void controller.recheck(i.itemId), 'pc-primary');
        const remove = setIconButton(button('Remove saved item', `wish-remove-${i.itemId}`, () => removeSavedItem(i), 'pc-iconbtn'), 'close', 18);
        const badge = categoryBadge(i.categoryId, 40);
        const pill = el('span', { className: 'pc-verdict', testId: `wish-pill-${i.itemId}` });
        const fit = el('div', { className: 'pc-impact-fit' });
        const over = el('div', { className: 'pc-impact-over' });
        const tick = el('span', { className: 'pc-impact-safe-tick', attrs: { 'aria-hidden': 'true' } });
        const bar = el('div', { className: 'pc-impact-bar', attrs: { 'aria-hidden': 'true' } }, fit, over, tick);
        const impactNote = el('span', { className: 'pc-item-meta' });
        const impactWrap = el('div', { className: 'pc-impact-wrap' }, bar, impactNote);
        return el(
          'li',
          { testId: `wish-${i.itemId}` },
          el(
            'div',
            { className: 'pc-item' },
            el('span', { className: 'pc-item-title' }),
            el('span', { className: 'pc-item-meta' }),
            el('span', { className: 'pc-item-meta', testId: `wish-result-${i.itemId}`, attrs: { role: 'status' } }),
            el('span', { className: 'pc-status', testId: `wish-status-${i.itemId}`, attrs: { role: 'status' } }),
            badge,
            pill,
            impactWrap,
          ),
          el('div', { className: 'pc-actions' }, btn, remove),
        );
      },
      (row, { item: i, rv }) => {
        const [item, actions] = Array.from(row.children) as HTMLElement[];
        const [title, meta, result, status, , pill, impactWrap] = Array.from(item!.children) as HTMLElement[];
        setText(title!, `${eur(i.amountCents)} · ${categoryLabel(data.snapshot, i.categoryId)}`);
        setText(meta!, `Saved ${shortDay(i.savedAtIso)} · ${SAVED_REASON[i.sourceReasonCode]}`);
        // Never a stale phone answer: once the shared item is rechecked elsewhere (the glasses),
        // text, decision and count all follow the item's own last verdict.
        setText(result!, rv.resultText);
        row.dataset.decision = rv.decision;
        row.dataset.recheckCount = String(rv.recheckCount);

        // Verdict pill
        const pillText = verdictPillText(rv.decision);
        if (rv.decision === 'YES') {
          pill!.replaceChildren(icon('check', { size: 13 }), el('span', { text: pillText }));
        } else {
          pill!.replaceChildren(el('span', { text: pillText }));
        }

        // Budget impact bar against current safe-to-spend
        const [bar, impactNote] = Array.from(impactWrap!.children) as HTMLElement[];
        const [fit, over, tick] = Array.from(bar!.children) as HTMLElement[];
        bar!.dataset.stale = String(safe.isStale);
        if (safe.isStale) {
          fit!.style.width = '0%';
          over!.style.width = '0%';
          tick!.hidden = true;
          setText(impactNote!, 'Balances are out of date.');
        } else {
          const safePos = Math.max(0, safe.safeCents);
          if (i.amountCents <= safePos && safePos > 0) {
            fit!.style.width = `${Math.min(100, Math.round((i.amountCents / safePos) * 100))}%`;
            over!.style.width = '0%';
            tick!.hidden = true;
            setText(impactNote!, `Fits in your ${eur(safe.safeCents)} safe to spend.`);
          } else {
            const denom = Math.max(i.amountCents, 1);
            const fitPct = Math.round((safePos / denom) * 100);
            fit!.style.width = `${fitPct}%`;
            over!.style.width = `${100 - fitPct}%`;
            tick!.hidden = fitPct <= 0 || fitPct >= 100;
            tick!.style.left = `${fitPct}%`;
            setText(impactNote!, `${eur(i.amountCents - safePos)} above your ${eur(safe.safeCents)} safe to spend.`);
          }
        }

        const op = controller.op(`recheck:${i.itemId}`);
        renderOp(status!, op.kind === 'DONE' && !rv.current ? { kind: 'IDLE' } : op, 'Rechecking…');
        const btn = actions!.firstElementChild as HTMLButtonElement;
        setBlocked(btn, op.kind === 'PENDING');
        setText(btn, op.kind === 'PENDING' ? 'Rechecking…' : 'Recheck');
      },
    );
  };

  const renderSummary = (data: PhoneData): void => {
    const s = buildMonthlySummary(data.snapshot, data.cashEntries, data.liveSpending);
    const card = cardPanel.state === 'ready' ? cardPanel.spending : null;
    const nowIso = controller.nowIso();
    setText(summaryTitle, monthLabel(card && data.liveSpending ? `${card.monthKey}-01T00:00:00Z` : data.snapshot.asOfIso));
    setText(
      summaryTotal,
      `Spent ${eur(s.totalSpentCents)} so far${s.totalCashCents > 0 ? `, ${eur(s.totalCashCents)} of it in cash` : ''}.`,
    );

    // Donut chart + top-3/Other legend
    const shares = deriveCategoryShares(s);
    const topShares = shares.slice(0, 3);
    const restCents = shares.slice(3).reduce((acc, x) => acc + x.cents, 0);
    const ringInputs = [
      ...topShares.map((x) => ({ id: x.categoryId, value: x.cents })),
      ...(restCents > 0 ? [{ id: 'other', value: restCents }] : []),
    ];
    summaryDonutHost.replaceChildren(ringChart(ringInputs, { size: 120, centerLabel: eur(s.totalSpentCents) }));
    const legendItems = [
      ...topShares.map((x) => ({
        id: x.categoryId,
        label: categoryLabel(data.snapshot, x.categoryId),
        pct: Math.round(x.share * 100),
      })),
      ...(restCents > 0 && s.totalSpentCents > 0
        ? [{ id: 'other', label: 'Other', pct: Math.max(1, Math.round((restCents / s.totalSpentCents) * 100)) }]
        : []),
    ];
    summaryLegend.replaceChildren(
      ...legendItems.map((it) =>
        el(
          'li',
          { className: `pc-cat-${toneFor(it.id)}` },
          el('span', { className: 'pc-legend-dot', attrs: { 'aria-hidden': 'true' } }),
          el('span', { className: 'pc-legend-name', text: it.label }),
          el('span', { className: 'pc-legend-pct', text: `${it.pct}%` }),
        ),
      ),
    );

    // Burn-up pace chart
    const daily = deriveDailySpend(data.snapshot, data.cashEntries, card);
    const pace = deriveLimitPace(s, nowIso);
    summaryBurnUpBox.hidden = !pace;
    if (pace) {
      const caption =
        pace.today < 3
          ? 'Pace chart starts on day 3 of the month.'
          : pace.overLimit
            ? `${eur(pace.spentCents)} spent across limits · ${eur(pace.spentCents - pace.limitCents)} over.`
            : pace.overPace
              ? `Ahead of even pace · projected ${eur(pace.projectedCents)} against ${eur(pace.limitCents)} in limits.`
              : `On pace · ${eur(pace.limitCents - pace.spentCents)} left across limits.`;
      summaryBurnUpHost.replaceChildren(
        burnUp({
          pace,
          days: daily.days,
          reconciles: daily.reconciles,
          caption,
          limitLabel: eur(pace.limitCents),
          privateMode: privacy,
        }),
      );
    }

    setText(
      summaryTransfers,
      data.liveSpending
        ? dataSource.kind === 'exchange'
          ? 'Only settled card purchases count. Pending ones are shown but not counted; declined, refunded and other activity never counts.'
          : 'Only completed card purchases count. Top-ups, withdrawals, borrows, repayments and cashback never do.'
        : '',
    );
    summaryTransfers.hidden = !data.liveSpending;

    syncList<SummaryRow>(
      summaryBars,
      s.rows,
      (r) => r.categoryId,
      (r) => {
        const fill = el('div', { className: 'pc-bar-fill' });
        const hit = button(`Open ${r.label}`, `summary-open-${r.categoryId}`, () => openCategorySheet(r.categoryId), 'pc-row-hit');
        hit.replaceChildren(el('span', { className: 'visually-hidden', text: `Open ${r.label}` }));
        hit.setAttribute('aria-haspopup', 'dialog');
        return el(
          'li',
          { className: `pc-cat-${toneFor(r.categoryId)}`, testId: `summary-${r.categoryId}` },
          el('div', { className: 'pc-bar-head' }, categoryBadge(r.categoryId, 32), el('span', { className: 'pc-item-title pc-bar-name' }), el('span', { className: 'pc-money' })),
          el('div', { className: 'pc-bar-track', attrs: { 'aria-hidden': 'true' } }, fill),
          el('span', { className: 'pc-item-meta pc-over' }),
          hit,
        );
      },
      (row, r) => {
        const [head, track, extra, hit] = Array.from(row.children) as HTMLElement[];
        const [, name, amount] = Array.from(head!.children) as HTMLElement[];
        setText(name!, r.label);
        const amountText =
          r.limitCents !== undefined
            ? summaryUnit === 'percent'
              ? `${r.percentOfLimit ?? 0}% · ${eur(r.spentCents)}`
              : `${eur(r.spentCents)} of ${eur(r.limitCents)}`
            : `${eur(r.spentCents)}, no limit`;
        setText(amount!, amountText);
        track!.hidden = r.limitCents === undefined;
        (track!.firstElementChild as HTMLElement).style.width = `${Math.min(100, r.percentOfLimit ?? 0)}%`;
        row.dataset.over = String(r.overLimit);
        const parts: string[] = [];
        if (r.overLimit && r.limitCents !== undefined) parts.push(`${eur(r.spentCents - r.limitCents)} over the limit`);
        else if (r.limitCents !== undefined && summaryUnit === 'amount') parts.push(`${eur(r.limitCents - r.spentCents)} left`);
        if (r.cashCents > 0) parts.push(`${eur(r.cashCents)} cash`);
        setText(extra!, parts.join('. '));
        extra!.hidden = parts.length === 0;
        const sr = hit?.firstElementChild;
        if (sr) setText(sr, `Open ${r.label}`);
      },
    );

    // Daily spend calendar
    monthCalendarCard.hidden = daily.days.length === 0 && s.totalSpentCents === 0;
    if (!monthCalendarCard.hidden) {
      const todayDay = Number(nowIso.slice(8, 10)) || 1;
      monthCalendarHost.replaceChildren(
        dayCalendar({
          monthKey: s.monthKey,
          todayDay,
          days: daily.days,
          formatAmount: eur,
          formatDayLabel: (d) => shortDay(`${d}T00:00:00Z`),
        }),
      );
      setText(
        monthCalendarNote,
        daily.days.length === 0 ? 'No dated purchases recorded this month yet.' : '',
      );
      monthCalendarNote.hidden = daily.days.length > 0;
    }
  };

  const dayOf = (r: SpendingRow): string => (r.dateIso ? shortDay(r.dateIso) : 'No date');
  const rowAmount = (r: SpendingRow): string => (r.cents === null ? '' : eur(r.cents));
  type CardFeedItem = { readonly kind: 'day'; readonly key: string; readonly label: string } | { readonly kind: 'tx'; readonly row: SpendingRow };
  const renderCard = (fresh?: PhoneData): void => {
    const data = fresh ?? profileData;
    const panel = cardPanel;
    const message = panel.state === 'none' ? '' : panel.state === 'ready' ? (panel.message ?? '') : panel.message;
    setText(cardNote, message);
    cardNote.hidden = message === '';
    cardNote.dataset.state = panel.state;
    const spending = panel.state === 'ready' ? panel.spending : null;
    cardBlock.hidden = !spending || !data;
    if (!spending || !data) return;
    const label = (id: string): string => categoryLabel(data.snapshot, id);
    const feed: CardFeedItem[] = [];
    let lastDayKey = '';
    for (const r of spending.rows) {
      const dk = r.dateIso ? r.dateIso.slice(0, 10) : 'nodate';
      if (dk !== lastDayKey) {
        lastDayKey = dk;
        feed.push({ kind: 'day', key: `day-${dk}`, label: dayOf(r) });
      }
      feed.push({ kind: 'tx', row: r });
    }
    syncList<CardFeedItem>(
      cardList,
      feed,
      (entry) => (entry.kind === 'day' ? entry.key : entry.row.id),
      (entry) => {
        if (entry.kind === 'day') return el('li', { className: 'pc-day', text: entry.label });
        const r = entry.row;
        const tag = el('span', { className: 'pc-tag', testId: `card-tag-${r.id}` });
        return el(
          'li',
          { testId: `card-tx-${r.id}` },
          categoryBadge(r.categoryId, 32),
          el('div', { className: 'pc-item' }, el('span', { className: 'pc-item-title' }), el('span', { className: 'pc-item-meta' })),
          el('div', { className: 'pc-tx-side' }, el('span', { className: 'pc-money' }), tag),
        );
      },
      (row, entry) => {
        if (entry.kind === 'day') {
          setText(row, entry.label);
          return;
        }
        const r = entry.row;
        row.dataset.kind = r.kind;
        const [, item, side] = Array.from(row.children) as HTMLElement[];
        const [title, meta] = Array.from(item!.children) as HTMLElement[];
        const [amount, tag] = Array.from(side!.children) as HTMLElement[];
        setText(title!, r.merchant);
        setText(meta!, r.kind === 'nonspending' ? `${dayOf(r)} · ${r.rawType}` : `${dayOf(r)} · ${label(r.categoryId)}`);
        setText(amount!, rowAmount(r));
        setText(tag!, r.kind === 'pending' ? 'Pending' : r.kind === 'nonspending' ? 'Not spending' : '');
        tag!.hidden = r.kind === 'counted';
      },
    );
    cardList.hidden = spending.rows.length === 0;
    const foot: string[] = [];
    if (spending.rows.length === 0 && spending.notCounted.length === 0) foot.push('No card transactions this month yet.');
    if (spending.pendingCents > 0) foot.push(`${eur(spending.pendingCents)} pending is not counted until it completes.`);
    if (spending.incomplete) foot.push('Only the most recent card activity was loaded.');
    if (spending.currencyNote) foot.push(spending.currencyNote);
    if (spending.convertedFrom !== null && spending.fxAsOfDate !== null) foot.push(convertedNote(spending.convertedFrom, spending.fxAsOfDate));
    setText(cardFoot, foot.join(' '));
    cardFoot.hidden = foot.length === 0;
    const unread = spending.unreadable;
    notCountedHeading.hidden = notCountedNote.hidden = notCountedList.hidden = spending.notCounted.length === 0 && unread === 0;
    syncList<SpendingRow>(
      notCountedList,
      [...spending.notCounted],
      (r) => r.id,
      () => el('li', { testId: 'card-nc' }, el('div', { className: 'pc-item' }, el('span', { className: 'pc-item-title' }), el('span', { className: 'pc-item-meta' })), el('span', { className: 'pc-money' })),
      (row, r) => {
        const [item, amount] = Array.from(row.children) as HTMLElement[];
        const [title, meta] = Array.from(item!.children) as HTMLElement[];
        row.dataset.rawType = r.rawType;
        setText(title!, r.merchant);
        setText(meta!, `${dayOf(r)} · ${r.rawType}${r.note ? ` (${r.note})` : ''}`);
        setText(amount!, rowAmount(r));
      },
    );
    if (unread > 0) {
      notCountedNote.textContent = `These did not count toward your spending.${unread > 0 ? ` ${unread === 1 ? '1 item' : `${unread} items`} could not be read.` : ''}`;
    } else {
      notCountedNote.textContent = 'These did not count toward your spending.';
    }
  };
  const setCardSpending = (panel: CardSpendingPanel): void => {
    cardPanel = panel;
    if (profileData) {
      renderSummary(profileData);
      renderWeek(profileData);
    }
    renderCard();
  };

  const renderBills = (data: PhoneData): void => {
    const nowIso = controller.nowIso();
    setText(billsMeta, `Payday ${shortDay(data.snapshot.nextPaydayIso)}`);
    const rows = deriveBills(data.snapshot);
    const outlook = deriveBillsOutlook(data.snapshot, nowIso);
    billsEmpty.hidden = rows.length > 0;
    const suggestedRows = rows.filter((r) => r.state === 'SUGGESTED');
    billsSuggestedHeading.hidden = suggestedRows.length === 0;
    renewalsTrigger.hidden = suggestedRows.length === 0;
    setText(renewalsCount, String(suggestedRows.length));
    renewalsTrigger.setAttribute('aria-label', `Review renewals, ${suggestedRows.length === 1 ? '1 bill' : `${suggestedRows.length} bills`} to confirm`);
    const renewalsHadFocus = renewalsList.contains(document.activeElement);
    syncList<BillRow>(
      renewalsList,
      suggestedRows,
      (r) => r.bill.id,
      (r) => {
        const name = displayLabel(r.bill.label);
        const dismiss = button('Dismiss', `renewal-dismiss-${r.bill.id}`, () => void controller.decideBill(r.bill.id, 'DISMISS'), 'pc-renewal-btn');
        dismiss.setAttribute('aria-label', `Dismiss ${name}`);
        const confirm = button('Confirm', `renewal-confirm-${r.bill.id}`, () => void controller.decideBill(r.bill.id, 'CONFIRM'), 'pc-renewal-btn pc-primary');
        confirm.setAttribute('aria-label', `Confirm ${name}`);
        return el(
          'li',
          { testId: `renewal-${r.bill.id}` },
          el(
            'div',
            { className: 'pc-item' },
            el('span', { className: 'pc-item-title' }),
            el('span', { className: 'pc-item-meta' }),
            el('span', { className: 'pc-status', attrs: { role: 'status' } }),
          ),
          el('div', { className: 'pc-actions' }, dismiss, confirm),
        );
      },
      (row, r) => {
        const [item, actions] = Array.from(row.children) as HTMLElement[];
        const [title, meta, status] = Array.from(item!.children) as HTMLElement[];
        setText(title!, displayLabel(r.bill.label));
        setText(meta!, `${eur(r.bill.amountCents)} · due ${shortDay(r.bill.dueAtIso)}`);
        const op = controller.op(`bill:${r.bill.id}`);
        renderOp(status!, op, 'Saving…');
        for (const b of Array.from(actions!.children)) setBlocked(b as HTMLElement, op.kind === 'PENDING');
      },
    );
    if (!renewalsSheet.hidden) {
      if (suggestedRows.length === 0) {
        // Everything is decided: the sheet has nothing left to ask, so it closes onto the Spending heading.
        closeExtraSheet(renewalsSheet, false);
        spendingHeading.focus({ preventScroll: true });
      } else if (renewalsHadFocus && !renewalsList.contains(document.activeElement)) {
        renewalsHeading.focus({ preventScroll: true });
      }
    }

    // Bills summary card
    setText(billsPaidAmount, eur(outlook.paidCents));
    setText(billsToPayAmount, eur(outlook.toPayCents));
    const totalConfirmed = outlook.paidCount + outlook.toPayCount;
    const paidFrac = totalConfirmed > 0 ? outlook.paidCount / totalConfirmed : 0;
    const toPayFrac = totalConfirmed > 0 ? outlook.toPayCount / totalConfirmed : 0;
    billsRingPair.replaceChildren(miniRing(paidFrac, 44), miniRing(toPayFrac, 44));
    setText(billsRingCount, totalConfirmed > 0 ? `${outlook.paidCount} of ${totalConfirmed} paid` : 'No confirmed bills');
    setText(billsBalanceAfterVal, eur(outlook.balanceAfterBillsCents));
    const inlineRows: HTMLElement[] = [
      el('div', { className: 'pc-inline-line' }, el('span', { text: 'Bank & cash' }), el('span', { className: 'pc-money', text: eur(outlook.liquidityCents) })),
      el('div', { className: 'pc-inline-line' }, el('span', { text: 'Confirmed bills to pay' }), el('span', { className: 'pc-money', text: `− ${eur(outlook.toPayCents)}` })),
    ];
    if (outlook.suggestedCount > 0) {
      inlineRows.push(
        el(
          'div',
          { className: 'pc-inline-line' },
          el('span', { text: 'Suggested, not set aside yet' }),
          el('span', { className: 'pc-money', text: eur(outlook.suggestedCents) }),
        ),
      );
    }
    billsBalanceAfterBody.replaceChildren(...inlineRows);

    // Reeded bill calendar strip
    const nowD = new Date(nowIso);
    const monthPrefix = nowIso.slice(0, 7);
    const daysInMonth = new Date(Date.UTC(nowD.getUTCFullYear(), nowD.getUTCMonth() + 1, 0)).getUTCDate();
    const today = nowD.getUTCDate();
    const paydayDay = data.snapshot.nextPaydayIso.startsWith(monthPrefix) ? Number(data.snapshot.nextPaydayIso.slice(8, 10)) : null;
    const markers = rows
      .filter((r) => r.bill.dueAtIso.startsWith(monthPrefix))
      .map((r) => ({
        day: Number(r.bill.dueAtIso.slice(8, 10)),
        state: r.state,
        srText: `${displayLabel(r.bill.label)}, ${eur(r.bill.amountCents)}, due ${shortDay(r.bill.dueAtIso)}`,
      }));
    billsStripHost.replaceChildren(billStrip({ daysInMonth, today, paydayDay, markers }));

    syncList<BillRow>(
      billsList,
      rows,
      (r) => r.bill.id,
      (r) => {
        const paidMark = el('span', { className: 'pc-bill-paid-mark', attrs: { 'aria-hidden': 'true' } }, icon('check', { size: 18 }));
        const removeUser = button('Remove', `bill-remove-${r.bill.id}`, () => void controller.decideBill(r.bill.id, 'DISMISS'), 'pc-quiet');
        const trail = el('div', { className: 'pc-actions' }, paidMark, removeUser);
        return el(
          'li',
          { testId: `bill-${r.bill.id}`, attrs: { tabindex: '-1' } },
          el(
            'div',
            { className: 'pc-item' },
            el('span', { className: 'pc-item-title' }),
            el('span', { className: 'pc-item-meta' }),
            el('span', { className: 'pc-tag' }),
            el('span', { className: 'pc-status', attrs: { role: 'status' } }),
            categoryBadge(r.bill.categoryId, 36),
          ),
          trail,
        );
      },
      (row, r) => {
        row.dataset.state = r.state;
        const [item, trail] = Array.from(row.children) as HTMLElement[];
        const [title, meta, tag, status] = Array.from(item!.children) as HTMLElement[];
        setText(title!, displayLabel(r.bill.label));
        setText(meta!, `${eur(r.bill.amountCents)} · due ${shortDay(r.bill.dueAtIso)}${r.beforePayday ? '' : ' · after payday'}`);
        setText(tag!, r.state === 'SUGGESTED' ? 'Suggested · review renewals to decide' : r.state === 'RESERVED' ? 'Set aside before payday' : 'Paid this cycle');
        const op = controller.op(`bill:${r.bill.id}`);
        renderOp(status!, op, 'Saving…');
        const [paidMark, removeUser] = Array.from(trail!.children) as HTMLElement[];
        const isUserBill = r.state === 'RESERVED' && r.bill.id.startsWith('bill-user-');
        paidMark!.hidden = r.state !== 'PAID';
        removeUser!.hidden = !isUserBill;
        if (isUserBill) setBlocked(removeUser!, op.kind === 'PENDING');
        trail!.hidden = paidMark!.hidden && removeUser!.hidden;
      },
    );
  };

  const renderSafeSheet = (data: PhoneData): void => {
    const b = deriveSafeBreakdown(data.snapshot, controller.nowIso());
    const rows: HTMLElement[] = [
      el('div', { className: 'pc-receipt-row' }, el('span', { text: 'Bank & cash' }), el('span', { className: 'pc-money', text: eur(b.liquidityCents) })),
      el('div', { className: 'pc-receipt-row' }, el('span', { text: 'Confirmed bills before payday' }), el('span', { className: 'pc-money', text: `− ${eur(b.billsBeforePaydayCents)}` })),
    ];
    if (b.holdsCents > 0) {
      rows.push(el('div', { className: 'pc-receipt-row' }, el('span', { text: 'Pending holds' }), el('span', { className: 'pc-money', text: `− ${eur(b.holdsCents)}` })));
    }
    if (b.protectedGoalCents > 0) {
      rows.push(
        el(
          'div',
          { className: 'pc-receipt-row' },
          el('span', { text: b.protectedGoalName ? `Protected goal · ${b.protectedGoalName}` : 'Protected goal' }),
          el('span', { className: 'pc-money', text: `− ${eur(b.protectedGoalCents)}` }),
        ),
      );
    }
    if (b.otherAdjustmentsCents !== 0) {
      const sign = b.otherAdjustmentsCents > 0 ? '+' : '−';
      rows.push(
        el(
          'div',
          { className: 'pc-receipt-row' },
          el('span', { text: 'Other timing adjustments' }),
          el('span', { className: 'pc-money', text: `${sign} ${eur(Math.abs(b.otherAdjustmentsCents))}` }),
        ),
      );
    }
    rows.push(
      el(
        'div',
        { className: 'pc-receipt-row pc-receipt-total' },
        el('span', { text: 'Safe to spend' }),
        el('span', { className: 'pc-money', text: eur(b.safeCents) }),
      ),
    );
    safeReceipt.replaceChildren(...rows);
    safeDailyNote.hidden = b.dailyAllowanceCents === undefined;
    if (b.dailyAllowanceCents !== undefined) {
      setText(safeDailyNote, `About ${eur(b.dailyAllowanceCents)}/day for ${daysText(b.daysToPayday)} until payday.`);
    }
  };

  const renderCategorySheet = (data: PhoneData, resetInputs: boolean): void => {
    const categories = deriveCategories(data.snapshot);
    const isNew = activeCategoryId === null;
    const cat = isNew ? undefined : categories.find((c) => c.id === activeCategoryId);
    if (!isNew && !cat) {
      closeExtraSheet(categorySheet);
      return;
    }
    catSheetOverview.hidden = isNew;
    catSheetWordsBlock.hidden = isNew;
    catSheetTxBlock.hidden = isNew;
    catSheetNameField.hidden = !isNew && (cat?.starter ?? false);
    catSheetRemove.hidden = isNew || cat?.monthlyLimitCents === undefined;

    if (isNew) {
      catSheetBadgeHost.replaceChildren(neutralBadge('limits', 36));
      setText(catSheetTitle, 'Add a budget');
      if (resetInputs) {
        catSheetName.value = '';
        catSheetLimit.value = '';
      }
    } else if (cat) {
      catSheetBadgeHost.replaceChildren(categoryBadge(cat.id, 36));
      setText(catSheetTitle, cat.label);
      if (resetInputs) {
        catSheetName.value = cat.label;
        catSheetLimit.value = cat.monthlyLimitCents !== undefined ? centsToInput(cat.monthlyLimitCents) : '';
      }
      const s = buildMonthlySummary(data.snapshot, data.cashEntries, data.liveSpending);
      const row = s.rows.find((r) => r.categoryId === cat.id) ?? {
        categoryId: cat.id,
        label: cat.label,
        spentCents: cat.spentCents ?? 0,
        cashCents: 0,
        ...(cat.monthlyLimitCents !== undefined ? { limitCents: cat.monthlyLimitCents } : {}),
        overLimit: false,
      };
      setText(
        catSheetSpent,
        row.limitCents !== undefined ? `${eur(row.spentCents)} of ${eur(row.limitCents)}` : `${eur(row.spentCents)} spent, no monthly limit`,
      );
      catSheetTrack.hidden = row.limitCents === undefined;
      catSheetBarFill.style.width = `${Math.min(100, row.percentOfLimit ?? 0)}%`;
      catSheetBarFill.className = `pc-bar-fill pc-cat-${toneFor(cat.id)}`;

      const pace = deriveCategoryPace(row, s.monthKey, controller.nowIso());
      catSheetLeftCard.hidden = pace.leftPerDayCents === undefined;
      if (pace.leftPerDayCents !== undefined) setText(catSheetLeftVal, `${eur(pace.leftPerDayCents)}/day`);
      setText(catSheetAvgVal, `${eur(pace.avgPerDayCents)}/day`);

      // Voice shortcuts for this category
      const words = data.snapshot.userCategoryCorrections
        .filter((w) => w.categoryId === cat.id)
        .sort((a, b) => a.phraseNormalized.localeCompare(b.phraseNormalized));
      catSheetWords.replaceChildren(
        ...words.map((w) => {
          const b = button(`Remove “${w.phraseNormalized}”`, `cat-word-remove-${w.phraseNormalized}`, () => void controller.removeCorrection(w.phraseNormalized), 'pc-word-chip');
          b.replaceChildren(el('span', { text: `“${w.phraseNormalized}”` }), icon('close', { size: 14 }));
          return b;
        }),
      );

      // Transactions in this category
      const card = cardPanel.state === 'ready' ? cardPanel.spending : null;
      const items = deriveCategoryItems(data.snapshot, data.cashEntries, card, cat.id);
      catSheetTxEmpty.hidden = items.length > 0;
      catSheetTxList.replaceChildren(
        ...items.map((it) =>
          el(
            'li',
            {},
            el('div', { className: 'pc-item' }, el('span', { className: 'pc-item-title', text: it.label }), el('span', { className: 'pc-item-meta', text: shortDay(it.dateIso) })),
            el('span', { className: 'pc-money', text: eur(it.amountCents) }),
          ),
        ),
      );
    }

    const capOp = controller.op('cap');
    setBlocked(catSheetSave, capOp.kind === 'PENDING');
    renderOp(catSheetStatus, capOp, 'Saving…');
    const wordOp = controller.op('correction');
    setBlocked(catSheetWordAdd, wordOp.kind === 'PENDING');
    renderOp(catSheetWordStatus, wordOp, 'Saving…');
  };

  const renderCaps = (categories: readonly CategoryOption[]): void => {
    const limited = categories.filter((c) => c.monthlyLimitCents !== undefined).length;
    setText(capMeta, `${categories.length} categories, ${limited} with a monthly limit · Also on Spending`);
    syncList<CategoryOption>(
      capList,
      categories,
      (c) => c.id,
      (c) => {
        const edit = button('Edit', `cap-edit-${c.id}`, () => {
          capSelect.value = c.id;
          fillCapForm();
          capLimit.focus();
        });
        const remove = button('', `cap-remove-${c.id}`, () => void controller.removeCategoryCap(c.id), 'pc-quiet');
        return el(
          'li',
          { testId: `cap-row-${c.id}` },
          el(
            'div',
            { className: 'pc-item' },
            el('span', { className: 'pc-item-title' }),
            el('span', { className: 'pc-item-meta' }),
            el('span', { className: 'pc-status', attrs: { role: 'status' } }),
          ),
          el('div', { className: 'pc-actions' }, edit, remove),
        );
      },
      (row, c) => {
        const [item, actions] = Array.from(row.children) as HTMLElement[];
        const [title, meta, status] = Array.from(item!.children) as HTMLElement[];
        setText(title!, c.label);
        setText(
          meta!,
          `${c.monthlyLimitCents !== undefined ? `Limit ${eur(c.monthlyLimitCents)} a month` : 'No limit'}${c.starter ? '' : ' · your category'}`,
        );
        const op = controller.op(`cap-remove:${c.id}`);
        renderOp(status!, op.kind === 'DONE' ? { kind: 'IDLE' } : op, 'Removing…');
        actions!.children[0]!.setAttribute('aria-label', `Edit ${c.label}`);
        const remove = actions!.children[1] as HTMLButtonElement;
        remove.hidden = c.monthlyLimitCents === undefined;
        setText(remove, 'Remove');
        remove.setAttribute('aria-label', c.starter ? `Remove the limit for ${c.label}` : `Remove category ${c.label}`);
        setBlocked(remove, op.kind === 'PENDING');
      },
    );
    // If the selected category was removed, the select falls back to another one; refill the
    // fields so a stale name/limit is never saved onto that other category.
    const selectionLost = setOptions(capSelect, [
      ...categories.map((c) => ({ value: c.id, label: c.label })),
      { value: NEW_CATEGORY, label: 'New category…' },
    ]);
    const capOp = controller.op('cap');
    if (!capFilled || selectionLost || (capOp.kind === 'DONE' && capOp !== capDoneSeen && capSelect.value !== NEW_CATEGORY)) {
      fillCapForm();
      capFilled = true;
    }
    if (capOp.kind === 'DONE') capDoneSeen = capOp;
    setBlocked(capSave, capOp.kind === 'PENDING');
    renderOp(capStatus, capOp, 'Saving…');
  };

  const renderCorrections = (data: PhoneData, categories: readonly CategoryOption[]): void => {
    setOptions(corrCategory, categories.map((c) => ({ value: c.id, label: c.label })));
    const corrections = [...data.snapshot.userCategoryCorrections].sort((a, b) => a.phraseNormalized.localeCompare(b.phraseNormalized));
    corrEmpty.hidden = corrections.length > 0;
    const countText = corrections.length === 0 ? 'None yet' : corrections.length === 1 ? '1 shortcut' : `${corrections.length} shortcuts`;
    setText(corrMeta, `${countText} · Also on Spending`);
    syncList(
      corrList,
      corrections,
      (c) => c.phraseNormalized,
      (c) =>
        el(
          'li',
          { testId: 'corr-row', attrs: { 'data-phrase': c.phraseNormalized } },
          el('div', { className: 'pc-item' }, el('span', { className: 'pc-item-title' }), el('span', { className: 'pc-status', attrs: { role: 'status' } })),
          el('div', { className: 'pc-actions' }, button('Remove', 'corr-remove', () => void controller.removeCorrection(c.phraseNormalized), 'pc-quiet')),
        ),
      (row, c) => {
        const [item, actions] = Array.from(row.children) as HTMLElement[];
        const [title, status] = Array.from(item!.children) as HTMLElement[];
        setText(title!, `“${c.phraseNormalized}” → ${categoryLabel(data.snapshot, c.categoryId)}`);
        const op = controller.op(`correction-remove:${c.phraseNormalized}`);
        renderOp(status!, op.kind === 'DONE' ? { kind: 'IDLE' } : op, 'Removing…');
        setBlocked(actions!.firstElementChild as HTMLElement, op.kind === 'PENDING');
      },
    );
    const op = controller.op('correction');
    setBlocked(corrAdd, op.kind === 'PENDING');
    renderOp(corrStatus, op, 'Saving…');
  };

  const render = (state: PhoneState): void => {
    const load = state.load;
    loadStatus.dataset.opState = load.kind === 'LOADING' ? 'PENDING' : load.kind === 'FAILED' ? 'FAILED' : 'IDLE';
    setText(
      loadStatus,
      load.kind === 'LOADING'
        ? 'Loading…'
        : load.kind === 'FAILED'
          ? `${state.data ? 'Could not refresh; showing the last loaded data.' : 'Could not load your numbers.'} ${load.failure.code === 'PORT_ERROR' ? '' : load.failure.message}`.trim()
          : '',
    );
    retryLoad.hidden = load.kind !== 'FAILED';
    app.dataset.load = load.kind;
    const data = state.data;
    for (const s of Array.from(app.querySelectorAll<HTMLElement>('section.pc-section:not(.pc-static)'))) s.hidden = !data;
    logCashBtn.hidden = !data;
    if (!data) {
      homeNextBill.hidden = true;
      homeWeek.hidden = true;
      homeNudge.hidden = true;
      homePace.hidden = true;
      return;
    }

    cur = snapshotCurrency(data.snapshot);
    for (const l of moneyLabels) l.node.data = `${l.base} (${CURRENCY_SYMBOLS[cur]})`;
    for (const n of howtoNodes) n.textContent = howToAsk(cur);
    const categories = deriveCategories(data.snapshot);
    renderHome(data);
    renderWeek(data);
    renderCash(state, data, categories);
    renderWishlist(state, data);
    renderSummary(data);
    renderCard(data);
    renderBills(data);
    renderCaps(categories);
    renderCorrections(data, categories);

    if (!safeSheet.hidden) renderSafeSheet(data);
    if (!categorySheet.hidden) renderCategorySheet(data, false);
    if (!billSheet.hidden) {
      setOptions(billAddCategory, categories.map((c) => ({ value: c.id, label: c.label })));
      updateBillAddImpact();
    }
    const billOp = controller.op('bill-add');
    setBlocked(billAddSave, billOp.kind === 'PENDING');
    renderOp(billAddStatus, billOp, 'Adding…');

    const profile = deriveProfile(data.snapshot);
    setText(
      profileMeta,
      `${profile.bank ? `Bank ${eur(profile.bank.balanceCents)}, ` : ''}next payday ${shortDay(profile.nextPaydayIso)}`,
    );
    const pOp = controller.op('profile');
    if (!profileFilled || (pOp.kind === 'DONE' && pOp !== profileDoneSeen)) {
      fillProfile(data, true);
      profileFilled = true;
    } else if (data !== profileData) {
      fillProfile(data, false);
    }
    if (pOp.kind === 'DONE') profileDoneSeen = pOp;
    setBlocked(pSave, pOp.kind === 'PENDING');
    renderOp(pStatus, pOp, 'Saving…');
  };

  // ------------------------------------------------------------ last answer (Home card & Check sheet)
  const maskInline = (text: string): string => (privacy ? text.replace(/[€$£]\d[\d,.]*/g, maskMoney(cur)) : text);
  const renderAnswer = (a: LastAnswer | null): void => {
    lastAnswerState = a;
    if (a) {
      const verdictText = maskInline(`${DECISION_WORDS[a.decision]}${a.title ? ` · ${a.title}` : ''}`);
      const reasonText = maskInline(a.reason);

      if (checkSubmittedHere && !checkSheet.hidden) {
        const checkSaveHadFocus = document.activeElement === checkResultSave;
        checkResultCard.hidden = false;
        checkResultCard.dataset.decision = a.decision;
        setText(checkResultVerdict, verdictText);
        setText(checkResultReason, reasonText);
        checkResultAi.hidden = !a.aiLabel;
        if (a.aiLabel) setText(checkResultAi, a.aiLabel);
        checkResultActions.hidden = !a.canSave && !a.saved;
        checkResultSave.hidden = !a.canSave || a.saved;
        checkResultSavedNote.hidden = !a.saved;
        checkResultOpenSaved.hidden = !a.saved;
        if (checkSaveHadFocus && checkResultSave.hidden) {
          (!checkResultOpenSaved.hidden ? checkResultOpenSaved : checkSheetHeading).focus({ preventScroll: true });
        }
      }
    } else {
      checkResultCard.hidden = true;
    }
  };
  renderAnswer(null);
  const unsubscribeAnswer = options.lastAnswer?.subscribe(renderAnswer);

  setSpending(spendingView);
  goTo('home', false);
  showFirstRun(options.firstRun === true, false);
  const unsubscribe = controller.subscribe(render);
  return {
    root: app,
    firstRunHost,
    moneySourceHost,
    showFirstRun: (show) => showFirstRun(show, true),
    goTo: (tab) => goTo(tab, true),
    openByok,
    openPlan,
    setDemoMode,
    focusHeading: () => {
      const h = !firstRunHost.hidden ? firstRunHost.querySelector('h1') : screenFor[currentTab].querySelector('h1');
      (h as HTMLElement | null)?.focus({ preventScroll: true });
    },
    setMoneySourceSummary: (text) => setText(sourceMeta, text),
    setDataSource,
    setCardSpending,
    setSaveStatus,
    destroy: () => {
      hideWishToast();
      document.removeEventListener('visibilitychange', onChatVisibility);
      unsubscribe();
      unsubscribeAnswer?.();
      unsubscribeByok?.();
      unsubscribeHostedAi?.();
      unsubscribeChatByok?.();
      unsubscribeChatHostedAi?.();
      unsubscribeChatPlan?.();
      unsubscribeChatSession?.();
      unsubscribePlan?.();
      app.remove();
    },
  };
}
