/**
 * DOM view of the Two Cents phone app: the screen the Even app WebView loads. Safe DOM creation
 * only (createElement + textContent; never HTML string parsing). Persistent forms keep focus and
 * typed text; lists are keyed so a focused button survives re-renders. Action buttons use
 * aria-disabled (not `disabled`) so focus is not lost while a request is pending; the controller
 * ignores taps that are not allowed, so a duplicate tap is always harmless.
 *
 * Layout: an optional full-screen first run, then a compact app bar (its data chip opens a short
 * data-status sheet), four screens (Home, Saved, Spending, Settings) behind a bottom tab bar, and a
 * Log cash bottom sheet: amount + live impact, one explicit "Log X cash" button (nothing is logged
 * without it), then an Undo toast. The logged-cash history lives on Spending.
 */
import { CURRENCY_SYMBOLS, snapshotCurrency, type CashEntry, type SupportedCurrency, type VerdictDecision, type WishlistItem } from '../contracts/index.ts';
import { cloneLockup } from '../app/brand.ts';
import {
  BYOK_BILLING_NAME, BYOK_COPY, BYOK_PROVIDER_IDS, BYOK_PROVIDER_LABEL, BYOK_TEST_TEXT, VOICE_TEXT, byokSupportsStt, isByokKey, isByokProvider, type ByokHooks, type ByokProviderId,
} from '../app/byok.ts';
import { PhoneController, type CashFlow, type OpStatus, type PhoneState } from './controller.ts';
import { PHONE_TABS, SAVED_REASON, TAB_LABELS, daysText, displayLabel, tabForKey, type PhoneTab } from './copy.ts';
import {
  buildMonthlySummary,
  categoryLabel,
  deriveBills,
  deriveCategories,
  deriveNextBill,
  deriveProfile,
  deriveSafeToSpend,
  type BillRow,
  type CategoryOption,
  type SummaryRow,
} from './derive.ts';
import { centsToInput, eur as formatMoney, isoToDateInput, monthLabel, parseMoneyInput, shortDay } from './format.ts';
import {
  EXPLANATION_OPTIONS,
  HOW_TO_ASK,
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

/** The latest answer the glasses gave, as the Home card shows it (plain words, no codes). */
export interface LastAnswer {
  readonly decision: VerdictDecision;
  /** e.g. "€150.00 · Electronics". */
  readonly title: string;
  /** One sentence. */
  readonly reason: string;
  readonly canSave: boolean;
  readonly saved: boolean;
  /** What the speech-to-text heard, with the provider, when this answer came from voice (real route only). */
  readonly heard?: string;
}

/** Where the Home card gets the last glasses answer from (the shared checkout session in the app). */
export interface LastAnswerSource {
  subscribe(listener: (answer: LastAnswer | null) => void): () => void;
  save(): void;
}

export interface MountOptions {
  /** Shown above the screens, e.g. for the isolated harness: "actions go to a test fixture". */
  readonly harnessNotice?: string;
  /** Inject the scoped stylesheet into document.head (default true). */
  readonly injectStyles?: boolean;
  /** Start on the full-screen first run (its content is mounted into `firstRunHost`). */
  readonly firstRun?: boolean;
  /** Feeds the "Last answer from your glasses" card on Home. */
  readonly lastAnswer?: LastAnswerSource;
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
}

export interface PhoneMount {
  readonly root: HTMLElement;
  /** Empty container shown full-screen while the first run is active. */
  readonly firstRunHost: HTMLElement;
  /** Body of Settings > Money source (filled by the first-run module). */
  readonly moneySourceHost: HTMLElement;
  showFirstRun(show: boolean): void;
  goTo(tab: PhoneTab): void;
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

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Outlined tab icons (inactive tabs). */
const ICONS: Readonly<Record<PhoneTab, readonly string[]>> = {
  home: ['M4 10.5 12 4l8 6.5', 'M6 9v10h4.5v-5h3v5H18V9'],
  saved: ['M7 4h10v16l-5-3.6L7 20z'],
  spending: ['M5 20V11', 'M10 20V5', 'M15 20v-7', 'M20 20V8'],
  settings: ['M4 7h10', 'M18 7h2', 'M4 17h4', 'M12 17h8', 'M16 5v4', 'M10 15v4'],
};
/** Filled tab icons (the active tab). */
const FILLED_ICONS: Readonly<Record<PhoneTab, readonly string[]>> = {
  home: ['M3.6 10.3 12 3.6l8.4 6.7V20h-6.1v-5.4h-4.6V20H3.6z'],
  saved: ['M6.2 3.2h11.6v18l-5.8-4.2-5.8 4.2z'],
  spending: ['M3.6 10.4h2.8v10H3.6z', 'M8.6 4.2h2.8v16.2H8.6z', 'M13.6 12h2.8v8.4h-2.8z', 'M18.6 7.2h2.8v13.2h-2.8z'],
  settings: ['M3.5 6h11v2.2h-11z', 'M17.5 6h3v2.2h-3z', 'M14.4 4h3.2v6.2h-3.2z', 'M3.5 15.8h3.6V18H3.5z', 'M11 15.8h9.5V18H11z', 'M7.9 13.8h3.2V20H7.9z'],
};

/** Tab icon in the text colour (decorative; the label names the tab): outlined, or filled when active. */
function icon(name: PhoneTab, filled = false): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '24');
  svg.setAttribute('height', '24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', `pc-tab-icon ${filled ? 'pc-icon-filled' : 'pc-icon-outline'}`);
  for (const d of (filled ? FILLED_ICONS : ICONS)[name]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

/**
 * A settings row that opens in place. The summary holds the row's name (the section's accessible
 * name) and a one-line live overview, so the closed state is still informative.
 */
function disclosure(testId: string, headingId: string, title: string, meta: HTMLElement, ...content: Node[]): HTMLDetailsElement {
  return el(
    'details',
    { className: 'pc-disclosure', testId },
    el(
      'summary',
      {},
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
  const eur = (cents: number): string => formatMoney(cents, cur);
  const moneyLabels: Array<{ readonly node: Text; readonly base: string }> = [];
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
  const firstRunHost = el('div', { className: 'pc-firstrun' });
  firstRunHost.hidden = true;

  // ------------------------------------------------------------ app bar: compact brand + one quiet disclosure
  const brand = el('div', { className: 'pc-brand' });
  const brandIcon = cloneLockup('icon', 'pc-brand-icon');
  if (brandIcon) brand.append(brandIcon);
  brand.append(el('span', { className: 'pc-brand-name', text: 'two cents' }));
  // The one quiet disclosure on Home: opens a short "Your data" sheet (shortcut to Money source).
  const sampleChip = button('', 'phone-banner', () => openStatus(), 'pc-chip');
  sampleChip.append(el('span', { text: 'Sample data' }));
  sampleChip.setAttribute('aria-label', 'Sample data: about your data');
  sampleChip.setAttribute('aria-haspopup', 'dialog');
  const chipText = sampleChip.firstElementChild as HTMLElement;
  let dataSource: DataSourceView = { kind: 'sample' };
  let saveOk = true;
  let cardPanel: CardSpendingPanel = { state: 'none' };
  const appbar = el('header', { className: 'pc-appbar' }, brand, sampleChip);

  const screens = el('div', { className: 'pc-screens' });
  if (options.harnessNotice) screens.append(el('p', { className: 'pc-harness', text: options.harnessNotice, testId: 'harness-notice' }));
  const loadStatus = el('p', { className: 'pc-status', testId: 'load-status', attrs: { role: 'status' } });
  const retryLoad = button('Reload data', 'load-retry', () => void controller.load());
  retryLoad.hidden = true;
  screens.append(el('div', { className: 'pc-row pc-loadrow' }, loadStatus, retryLoad));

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
    return el('p', { className: 'pc-howto', testId: `${prefix}-howto`, text: HOW_TO_ASK });
  };

  // ------------------------------------------------------------ Home
  const homeHeading = el('h1', { text: 'Safe to spend until payday', testId: 'home-heading', attrs: { id: 'pc-h-home', tabindex: '-1' } });
  const homeSafe = el('p', { className: 'pc-hero', testId: 'home-safe' });
  const homePayday = el('p', { className: 'pc-hero-meta', testId: 'home-payday' });
  const homeConverted = el('p', { className: 'pc-note', testId: 'home-converted' });
  homeConverted.hidden = true;
  const homeStale = el('p', { className: 'pc-stale', testId: 'home-stale', text: STALE_NOTE });
  homeStale.hidden = true;
  const goalLine = el('p', { className: 'pc-goal-line' }, el('span', { className: 'pc-goal-name' }), el('span', { className: 'pc-money' }));
  const goalFill = el('div', { className: 'pc-bar-fill' });
  const goalNote = el('p', { className: 'pc-note' });
  const homeGoal = el(
    'div',
    { className: 'pc-goal', testId: 'home-goal' },
    goalLine,
    el('div', { className: 'pc-bar-track', attrs: { 'aria-hidden': 'true' } }, goalFill),
    goalNote,
  );

  const answerVerdict = el('p', { className: 'pc-answer-verdict', testId: 'home-answer-verdict' });
  const answerReason = el('p', { className: 'pc-answer-reason', testId: 'home-answer-reason' });
  const answerEmpty = el(
    'div',
    { className: 'pc-empty-block', testId: 'home-answer-empty' },
    el('p', { className: 'pc-empty', text: 'Ask your glasses “Can I afford this?” and the answer shows up here.' }),
    emptyNext('home-answer'),
  );
  const answerHeard = el('p', { className: 'pc-answer-reason', testId: 'home-answer-heard' });
  const answerSave = button('Save for later', 'home-answer-save', () => options.lastAnswer?.save(), 'pc-primary');
  const answerSavedNote = el('span', { className: 'pc-saved-note', text: 'Saved for later ✓', testId: 'home-answer-saved' });
  const answerOpenSaved = button('See saved', 'home-answer-open-saved', () => goTo('saved', true), 'pc-quiet');
  const answerActions = el('div', { className: 'pc-actions' }, answerSave, answerSavedNote, answerOpenSaved);
  const answerCard = el(
    'section',
    { className: 'pc-card pc-answer', testId: 'home-answer', attrs: { 'aria-labelledby': 'pc-h-answer', 'aria-live': 'polite' } },
    el('h2', { text: 'Last answer from your glasses', attrs: { id: 'pc-h-answer' } }),
    answerEmpty,
    answerVerdict,
    answerReason,
    answerHeard,
    answerActions,
  );

  // Next bill: the bill row, and (when one needs it) a suggested-bill row that carries Review.
  const nextBillTitle = el('span', { className: 'pc-item-title' });
  const nextBillMeta = el('span', { className: 'pc-item-meta' });
  const nextBillRow = el('div', { className: 'pc-row-item', testId: 'home-next-bill-row' }, el('div', { className: 'pc-item' }, nextBillTitle, nextBillMeta));
  const nextBillReview = button('Review', 'home-bill-review', () => {
    goTo('spending', false);
    setSpending('bills');
    billsHeading.focus({ preventScroll: true });
  });
  const reviewTitle = el('span', { className: 'pc-item-title' });
  const reviewMeta = el('span', { className: 'pc-item-meta' });
  const billsToReview = el('div', { className: 'pc-row-item pc-review-row', testId: 'home-bills-review' }, el('div', { className: 'pc-item' }, reviewTitle, reviewMeta));
  const homeNextBill = el(
    'section',
    { className: 'pc-card pc-next-bill', testId: 'home-next-bill', attrs: { 'aria-labelledby': 'pc-h-nextbill' } },
    el('h2', { text: 'Next bill', attrs: { id: 'pc-h-nextbill' } }),
    nextBillRow,
    billsToReview,
  );
  const logCashBtn = button('Log cash', 'home-log-cash', () => openSheet(), 'pc-primary pc-block');
  logCashBtn.setAttribute('aria-haspopup', 'dialog');

  const homeScreen = screen(
    'home',
    el(
      'section',
      { className: 'pc-section pc-home-hero', testId: 'section-home', attrs: { 'aria-labelledby': 'pc-h-home' } },
      homeHeading,
      homeSafe,
      homePayday,
      homeConverted,
      homeStale,
      homeGoal,
    ),
    answerCard,
    homeNextBill,
    logCashBtn,
  );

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

  // ------------------------------------------------------------ Saved
  const wishList = el('ul', { className: 'pc-list', testId: 'wishlist', attrs: { 'aria-label': 'Saved for later' } });
  const wishEmpty = el(
    'div',
    { className: 'pc-empty-block', testId: 'wishlist-empty' },
    el('p', { className: 'pc-empty', text: 'When your glasses say no, save it here and recheck after payday.' }),
    emptyNext('wishlist'),
  );
  const wishSection = el(
    'section',
    { className: 'pc-section', testId: 'section-wishlist', attrs: { 'aria-labelledby': 'pc-h-wish' } },
    el('h1', { text: 'Saved for later', attrs: { id: 'pc-h-wish', tabindex: '-1' } }),
    el('p', { className: 'pc-lede', text: 'Recheck any time to see if the answer has changed.' }),
    wishEmpty,
    wishList,
  );
  const savedScreen = screen('saved', wishSection);

  // ------------------------------------------------------------ Spending: Month | Bills
  const summaryTitle = el('h2', { attrs: { id: 'pc-h-month' } });
  const summaryTotal = el('p', { className: 'pc-lead', testId: 'summary-total' });
  const summaryTransfers = el('p', { className: 'pc-note', testId: 'summary-transfers' });
  const summaryBars = el('ul', { className: 'pc-bars', testId: 'summary', attrs: { 'aria-label': 'Spending by category' } });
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
    summaryTotal,
    summaryBars,
    summaryTransfers,
    cardNote,
    cardBlock,
    el('h3', { text: 'Cash you logged', attrs: { id: 'pc-h-cash-history' } }),
    cashEntriesEmpty,
    cashEntries,
  );
  const billsHeading = el('h2', { text: 'Bills before payday', attrs: { id: 'pc-h-bills', tabindex: '-1' } });
  const billsMeta = el('p', { className: 'pc-note', testId: 'bills-payday' });
  const billsList = el('ul', { className: 'pc-list', testId: 'bills' });
  const billsEmpty = el('p', { className: 'pc-empty', text: 'No recurring bills in this profile.' });
  const billsSection = el(
    'section',
    { className: 'pc-section', testId: 'section-bills', attrs: { 'aria-labelledby': 'pc-h-bills' } },
    billsHeading,
    billsMeta,
    el('p', { className: 'pc-note', text: 'Confirm a bill and Two Cents sets it aside before saying yes.' }),
    billsEmpty,
    billsList,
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
  const spendingScreen = screen(
    'spending',
    el('h1', { text: 'Spending', attrs: { id: 'pc-h-spending', tabindex: '-1' } }),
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
    void controller
      .saveCategoryCap({ ...(id === NEW_CATEGORY ? {} : { categoryId: id }), label: capLabel.value, limitText: capLimit.value })
      .then((saved) => {
        if (saved && id === NEW_CATEGORY) {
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
      el('p', { className: 'pc-note', text: 'These are the words your glasses understand. Add your own or change a limit.' }),
      capList,
      capForm,
      capStatus,
    ),
  );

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
    void controller.saveProfile({
      bankBalanceText: pBank.value,
      paydayDate: pPayday.value,
      goalName: pGoalName.value,
      goalTargetText: pGoalTarget.value,
      goalSavedText: pGoalSaved.value,
    });
  });
  const profileMode = el('p', { className: 'pc-note', testId: 'profile-mode', text: 'Made-up numbers. Change them to see how answers on your glasses change.' });
  const profileMeta = el('span', { className: 'pc-summary-meta', testId: 'profile-overview' });
  const profileSection = el(
    'section',
    { className: 'pc-section', testId: 'section-profile', attrs: { 'aria-labelledby': 'pc-h-profile' } },
    disclosure('settings-profile', 'pc-h-profile', 'Sample profile', profileMeta, profileMode, pForm, pStatus),
  );

  // ------------------------------------------------------------ Settings: money source, explanations, about, demo
  const moneySourceHost = el('div', { className: 'pc-source-body', testId: 'money-source' });
  moneySourceHost.append(el('p', { className: 'pc-note', text: 'This preview uses sample data.' }));
  const sourceMeta = el('span', { className: 'pc-summary-meta', testId: 'source-overview', text: 'Sample data' });
  const sourceSection = el(
    'section',
    { className: 'pc-section pc-static', testId: 'section-source', attrs: { 'aria-labelledby': 'pc-h-source' } },
    disclosure('settings-source', 'pc-h-source', 'Money source', sourceMeta, moneySourceHost),
  );
  const sourceDetails = sourceSection.querySelector('details') as HTMLDetailsElement;

  const explainRows = el(
    'ul',
    { className: 'pc-list pc-options' },
    ...EXPLANATION_OPTIONS.map((o) =>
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

  const explainSection = el(
    'section',
    { className: 'pc-section pc-static', testId: 'section-explain', attrs: { 'aria-labelledby': 'pc-h-explain' } },
    disclosure(
      'settings-explain',
      'pc-h-explain',
      'Explanation style',
      el('span', { className: 'pc-summary-meta', text: 'On this phone' }),
      el('p', { className: 'pc-note', text: BYOK_COPY.sectionNote, testId: 'explain-section-note' }),
      explainRows,
      byokBlock,
      plan,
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
    sampleChip.dataset.source = source.kind === 'sample' ? 'sample' : source.sample ? 'etherfi-sample' : 'etherfi';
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
  };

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
      { className: 'pc-summary-text' },
      el('span', { className: 'pc-summary-title', text: 'Demo mode', attrs: { id: 'pc-h-demo' } }),
      el('span', { className: 'pc-summary-meta', text: 'Show the glasses preview next to this app.' }),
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
      group('money', 'Your money', sourceSection, capsSection, corrSection),
      group('explain', 'Explanations', explainSection),
      group('preview', 'Preview', profileSection, demoSection),
      group('about', 'About', aboutSection),
    ),
  );
  screens.append(homeScreen, savedScreen, spendingScreen, settingsScreen);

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
      el('span', { className: 'pc-tab-glyph' }, icon(t), icon(t, true), ...(t === 'spending' ? [spendingBadge] : [])),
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
  const screenFor: Record<PhoneTab, HTMLElement> = { home: homeScreen, saved: savedScreen, spending: spendingScreen, settings: settingsScreen };
  let currentTab: PhoneTab = 'home';
  function goTo(tab: PhoneTab, focusHeading: boolean): void {
    const changed = tab !== currentTab;
    currentTab = tab;
    app.dataset.tab = tab;
    for (const t of PHONE_TABS) {
      screenFor[t].hidden = t !== tab;
      const b = tabButtons.get(t)!;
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
  function openAbout(): void {
    openSetting(aboutDetails);
  }

  // ------------------------------------------------------------ sheets: open/close (one at a time)
  let sheetOpener: HTMLElement | null = null;
  let statusOpener: HTMLElement | null = null;
  const setInert = (on: boolean): void => {
    for (const n of [appbar, screens, tabbar, cashToast]) {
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
  function openSheet(): void {
    if (!statusSheet.hidden) closeStatus(false);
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
    else closeSheet();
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

  app.append(firstRunHost, appbar, screens, tabbar, cashToast, sheetScrim, sheet, statusSheet);
  root.replaceChildren(app);

  const showFirstRun = (show: boolean, focus = true): void => {
    firstRunHost.hidden = !show;
    app.dataset.firstRun = String(show);
    for (const n of [appbar, screens, tabbar]) n.hidden = show;
    if (show) {
      if (!sheet.hidden) closeSheet();
      if (!statusSheet.hidden) closeStatus(false);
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

  const renderHome = (data: PhoneData): void => {
    const safe = deriveSafeToSpend(data.snapshot, controller.nowIso());
    setText(homeSafe, eur(safe.safeCents));
    setText(homeConverted, data.converted ? convertedNote(data.converted.from, data.converted.asOfDate) : '');
    homeConverted.hidden = !data.converted;
    homeSafe.dataset.negative = String(safe.safeCents < 0);
    homeSafe.dataset.stale = String(safe.isStale);
    homeStale.hidden = !safe.isStale;
    setText(homePayday, `Payday ${shortDay(data.snapshot.nextPaydayIso)} · ${safe.daysToPayday > 0 ? `in ${daysText(safe.daysToPayday)}` : 'today'}`);
    const goal = deriveProfile(data.snapshot).goal;
    homeGoal.hidden = !goal;
    if (goal) {
      const [name, money] = Array.from(goalLine.children) as HTMLElement[];
      setText(name!, goal.name);
      setText(money!, `${eur(goal.allocatedCents)} of ${eur(goal.targetCents)}`);
      goalFill.style.width = `${goal.targetCents > 0 ? Math.min(100, Math.floor((goal.allocatedCents * 100) / goal.targetCents)) : 0}%`;
      setText(goalNote, 'Protected: answers never spend what this goal needs.');
    }
    // The bill row says what is due next; Review sits on the row of the bill that needs it.
    const next = deriveNextBill(data.snapshot);
    const suggested = deriveBills(data.snapshot).filter((r) => r.state === 'SUGGESTED');
    const toReview = next?.state === 'SUGGESTED' ? next : suggested[0];
    homeNextBill.hidden = !next && !toReview;
    nextBillRow.hidden = !next || next === toReview;
    if (next) {
      setText(nextBillTitle, `${displayLabel(next.bill.label)} · ${eur(next.bill.amountCents)}`);
      setText(nextBillMeta, `Due ${shortDay(next.bill.dueAtIso)}${next.state === 'SUGGESTED' ? ' · needs review' : ' · set aside'}`);
      homeNextBill.dataset.state = next.state;
    }
    billsToReview.hidden = !toReview;
    if (toReview) {
      const more = suggested.length - 1;
      setText(reviewTitle, `${displayLabel(toReview.bill.label)} · ${eur(toReview.bill.amountCents)}`);
      setText(
        reviewMeta,
        `Suggested bill, due ${shortDay(toReview.bill.dueAtIso)} · confirm it so answers are sure${more > 0 ? ` · ${more} more to review` : ''}`,
      );
      if (nextBillReview.parentElement !== billsToReview) billsToReview.append(nextBillReview);
      nextBillReview.setAttribute('aria-label', `Review ${displayLabel(toReview.bill.label)}`);
    }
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

  const renderWishlist = (state: PhoneState, data: PhoneData): void => {
    wishEmpty.hidden = data.wishlist.length > 0;
    syncList<WishlistItem>(
      wishList,
      data.wishlist,
      (i) => i.itemId,
      (i) => {
        const btn = button('Recheck', `wish-recheck-${i.itemId}`, () => void controller.recheck(i.itemId));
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
          ),
          el('div', { className: 'pc-actions' }, btn),
        );
      },
      (row, i) => {
        const [item, actions] = Array.from(row.children) as HTMLElement[];
        const [title, meta, result, status] = Array.from(item!.children) as HTMLElement[];
        setText(title!, `${eur(i.amountCents)} · ${categoryLabel(data.snapshot, i.categoryId)}`);
        setText(meta!, `Saved ${shortDay(i.savedAtIso)} · ${SAVED_REASON[i.sourceReasonCode]}`);
        // Never a stale phone answer: once the shared item is rechecked elsewhere (the glasses),
        // text, decision and count all follow the item's own last verdict.
        const rv = wishlistRowView(state, i);
        setText(result!, rv.resultText);
        row.dataset.decision = rv.decision;
        row.dataset.recheckCount = String(rv.recheckCount);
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
    setText(summaryTitle, monthLabel(card && data.liveSpending ? `${card.monthKey}-01T00:00:00Z` : data.snapshot.asOfIso));
    setText(
      summaryTotal,
      `Spent ${eur(s.totalSpentCents)} so far${s.totalCashCents > 0 ? `, ${eur(s.totalCashCents)} of it in cash` : ''}.`,
    );
    setText(
      summaryTransfers,
      data.liveSpending
        ? 'Only completed card purchases count. Top-ups, withdrawals, borrows, repayments and cashback never do.'
        : s.ownTransfersCents > 0
        ? `${eur(s.ownTransfersCents)} moved between your own accounts, like ATM withdrawals, isn’t counted as spending.`
        : 'Moves between your own accounts never count as spending.',
    );
    syncList<SummaryRow>(
      summaryBars,
      s.rows,
      (r) => r.categoryId,
      (r) => {
        const fill = el('div', { className: 'pc-bar-fill' });
        return el(
          'li',
          { testId: `summary-${r.categoryId}` },
          el('div', { className: 'pc-bar-head' }, el('span', { className: 'pc-item-title' }), el('span', { className: 'pc-money' })),
          el('div', { className: 'pc-bar-track', attrs: { 'aria-hidden': 'true' } }, fill),
          el('span', { className: 'pc-item-meta pc-over' }),
        );
      },
      (row, r) => {
        const [head, track, extra] = Array.from(row.children) as HTMLElement[];
        const [name, amount] = Array.from(head!.children) as HTMLElement[];
        setText(name!, r.label);
        setText(amount!, r.limitCents !== undefined ? `${eur(r.spentCents)} of ${eur(r.limitCents)}` : `${eur(r.spentCents)}, no limit`);
        track!.hidden = r.limitCents === undefined;
        (track!.firstElementChild as HTMLElement).style.width = `${Math.min(100, r.percentOfLimit ?? 0)}%`;
        row.dataset.over = String(r.overLimit);
        const parts: string[] = [];
        if (r.overLimit && r.limitCents !== undefined) parts.push(`${eur(r.spentCents - r.limitCents)} over the limit`);
        if (r.cashCents > 0) parts.push(`${eur(r.cashCents)} cash`);
        setText(extra!, parts.join('. '));
        extra!.hidden = parts.length === 0;
      },
    );
  };

  const dayOf = (r: SpendingRow): string => (r.dateIso ? shortDay(r.dateIso) : 'No date');
  const rowAmount = (r: SpendingRow): string => (r.cents === null ? '' : eur(r.cents));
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
    syncList<SpendingRow>(
      cardList,
      [...spending.rows],
      (r) => r.id,
      (r) => {
        const tag = el('span', { className: 'pc-tag', testId: `card-tag-${r.id}` });
        return el('li', { testId: `card-tx-${r.id}` }, el('div', { className: 'pc-item' }, el('span', { className: 'pc-item-title' }), el('span', { className: 'pc-item-meta' })), el('div', { className: 'pc-tx-side' }, el('span', { className: 'pc-money' }), tag));
      },
      (row, r) => {
        row.dataset.kind = r.kind;
        const [item, side] = Array.from(row.children) as HTMLElement[];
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
    if (profileData) renderSummary(profileData);
    renderCard();
  };

  const renderBills = (data: PhoneData): void => {
    setText(billsMeta, `Payday ${shortDay(data.snapshot.nextPaydayIso)}`);
    const rows = deriveBills(data.snapshot);
    billsEmpty.hidden = rows.length > 0;
    syncList<BillRow>(
      billsList,
      rows,
      (r) => r.bill.id,
      (r) => {
        const confirm = button('Confirm bill', `bill-confirm-${r.bill.id}`, () => void controller.decideBill(r.bill.id, 'CONFIRM'), 'pc-primary');
        const dismiss = button('Not a bill', `bill-dismiss-${r.bill.id}`, () => void controller.decideBill(r.bill.id, 'DISMISS'));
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
          ),
          el('div', { className: 'pc-actions pc-wide' }, confirm, dismiss),
        );
      },
      (row, r) => {
        row.dataset.state = r.state;
        const [item, actions] = Array.from(row.children) as HTMLElement[];
        const [title, meta, tag, status] = Array.from(item!.children) as HTMLElement[];
        setText(title!, displayLabel(r.bill.label));
        setText(meta!, `${eur(r.bill.amountCents)} · due ${shortDay(r.bill.dueAtIso)}${r.beforePayday ? '' : ' · after payday'}`);
        setText(tag!, r.state === 'SUGGESTED' ? 'Suggested · not set aside yet' : r.state === 'RESERVED' ? 'Set aside before payday' : 'Paid this cycle');
        const op = controller.op(`bill:${r.bill.id}`);
        renderOp(status!, op, 'Saving…');
        const hadFocus = actions!.contains(document.activeElement);
        actions!.hidden = r.state !== 'SUGGESTED';
        // The decided row keeps focus, so its new state is what is read out next.
        if (hadFocus && actions!.hidden) row.focus({ preventScroll: true });
        for (const b of Array.from(actions!.children)) setBlocked(b as HTMLElement, op.kind === 'PENDING');
      },
    );
  };

  const renderCaps = (categories: readonly CategoryOption[]): void => {
    const limited = categories.filter((c) => c.monthlyLimitCents !== undefined).length;
    setText(capMeta, `${categories.length} categories, ${limited} with a monthly limit`);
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
    setText(corrMeta, corrections.length === 0 ? 'None yet' : corrections.length === 1 ? '1 shortcut' : `${corrections.length} shortcuts`);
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
    answerCard.hidden = !data;
    logCashBtn.hidden = !data;
    if (!data) {
      homeNextBill.hidden = true;
      return;
    }

    cur = snapshotCurrency(data.snapshot);
    for (const l of moneyLabels) l.node.data = `${l.base} (${CURRENCY_SYMBOLS[cur]})`;
    const categories = deriveCategories(data.snapshot);
    renderHome(data);
    renderCash(state, data, categories);
    renderWishlist(state, data);
    renderSummary(data);
    renderCard(data);
    renderBills(data);
    renderCaps(categories);
    renderCorrections(data, categories);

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

  // ------------------------------------------------------------ last glasses answer (Home card)
  const renderAnswer = (a: LastAnswer | null): void => {
    answerCard.dataset.decision = a ? a.decision : 'NONE';
    answerEmpty.hidden = a !== null;
    answerVerdict.hidden = a === null;
    answerReason.hidden = a === null || a.reason === '';
    answerActions.hidden = a === null || (!a.canSave && !a.saved);
    answerHeard.hidden = a === null || a.heard === undefined;
    if (!a) return;
    setText(answerHeard, a.heard ?? '');
    setText(answerVerdict, `${DECISION_WORDS[a.decision]}${a.title ? ` · ${a.title}` : ''}`);
    setText(answerReason, a.reason);
    answerSave.hidden = !a.canSave || a.saved;
    answerSavedNote.hidden = !a.saved;
    answerOpenSaved.hidden = !a.saved;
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
      unsubscribe();
      unsubscribeAnswer?.();
      app.remove();
    },
  };
}
