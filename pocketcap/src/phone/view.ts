/**
 * DOM view of the phone setup/review UI. Safe DOM creation only (createElement +
 * textContent; never HTML string parsing). Persistent forms keep focus and typed text; lists are
 * keyed so a focused button survives re-renders. Action buttons use aria-disabled (not
 * `disabled`) so focus is not lost while a request is pending; the controller ignores taps
 * that are not allowed, so a duplicate tap is always harmless.
 */
import type { CashEntry, NoVerdictReasonCode, WishlistItem } from '../contracts/index.ts';
import { PhoneController, type CashFlow, type OpStatus, type PhoneState } from './controller.ts';
import {
  buildMonthlySummary,
  categoryLabel,
  deriveBills,
  deriveCategories,
  deriveProfile,
  type BillRow,
  type CategoryOption,
  type SummaryRow,
} from './derive.ts';
import { centsToInput, eur, isoToDateInput, monthLabel, shortDay } from './format.ts';
import { PHONE_LIMITATIONS } from './messages.ts';
import { displayedCashCents, nextSelection, postedCashView, wishlistRowView } from './viewModel.ts';
import { PHONE_CSS, PHONE_STYLE_ID } from './styles.ts';
import type { PhoneData } from './port.ts';

export interface MountOptions {
  /** Shown above everything, e.g. for the isolated harness: "actions go to a test fixture". */
  readonly harnessNotice?: string;
  /** Inject the scoped stylesheet into document.head (default true). */
  readonly injectStyles?: boolean;
}

export interface PhoneMount {
  readonly root: HTMLElement;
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
 * A settings group that opens in place. The summary holds the group's name (the section's
 * accessible name) and a one-line live overview, so the closed state is still informative.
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

const REASON_TEXT: Record<NoVerdictReasonCode, string> = {
  GOAL_AT_RISK: 'it would have put a protected goal at risk',
  EXISTING_SHORTFALL_WORSENED: 'it would have deepened an existing shortfall',
  NEW_SHORTFALL: 'it would have left you short before payday',
  CATEGORY_CAP_EXCEEDED: 'it was over the category limit',
};

const NEW_CATEGORY = '__new__';

/** Taps on consent-card buttons are ignored this long after the card changes step. */
export const CONSENT_ARM_MS = 600;

export function mountPhoneSetup(root: HTMLElement, controller: PhoneController, options: MountOptions = {}): PhoneMount {
  if (options.injectStyles !== false && !document.getElementById(PHONE_STYLE_ID)) {
    const style = el('style', { attrs: { id: PHONE_STYLE_ID } });
    style.textContent = PHONE_CSS;
    document.head.append(style);
  }

  const app = el('div', { className: 'pc-phone', testId: 'phone-root' });

  // ------------------------------------------------------------ header + limitations
  const header = el(
    'header',
    { className: 'pc-head' },
    el(
      'div',
      { className: 'pc-head-text' },
      el('h2', { text: 'Phone companion' }),
      el('p', { className: 'pc-sub', text: 'Log cash, see your month and review saved items.' }),
    ),
    el('span', { className: 'pc-banner', text: 'SYNTHETIC · SESSION ONLY', testId: 'phone-banner' }),
  );
  app.append(header);
  if (options.harnessNotice) app.append(el('p', { className: 'pc-harness', text: options.harnessNotice, testId: 'harness-notice' }));
  const limits = el(
    'details',
    { className: 'pc-limits', testId: 'limitations' },
    el('summary', { text: 'What this preview can and cannot do' }),
    el('ul', {}, ...PHONE_LIMITATIONS.map((t) => el('li', { text: t }))),
  );
  const loadStatus = el('p', { className: 'pc-status', testId: 'load-status', attrs: { role: 'status' } });
  const retryLoad = button('Reload data', 'load-retry', () => void controller.load());
  retryLoad.hidden = true;
  app.append(limits, el('div', { className: 'pc-row pc-loadrow' }, loadStatus, retryLoad));

  // ------------------------------------------------------------ cash
  const cashHeading = el('h2', { text: 'Log cash', attrs: { id: 'pc-h-cash', tabindex: '-1' } });
  const cashBalance = el('p', { className: 'pc-big', testId: 'cash-balance' });
  const cashAmount = input('cash-amount', { inputmode: 'decimal', placeholder: '12.50', enterkeyhint: 'go' });
  const cashCategory = el('select', { testId: 'cash-category' });
  const cashPreviewBtn = el('button', { text: 'Preview entry', testId: 'cash-preview', className: 'pc-primary', attrs: { type: 'submit' } });
  const cashForm = el(
    'form',
    { className: 'pc-cash-form', testId: 'cash-form', attrs: { 'aria-label': 'Log a cash payment' } },
    field('Amount (€)', cashAmount),
    field('Category', cashCategory),
    cashPreviewBtn,
  );
  cashForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (cashPreviewBtn.getAttribute('aria-disabled') === 'true') return;
    void controller.previewCash({ amountText: cashAmount.value, categoryId: cashCategory.value });
  });
  const cashFormError = el('p', { className: 'pc-error', testId: 'cash-error', attrs: { role: 'alert' } });

  const consentTitle = el('h3', { testId: 'cash-flow-title', attrs: { tabindex: '-1' } });
  const consentChange = el('p', { className: 'pc-change', testId: 'cash-flow-change' });
  const consentNote = el('p', { className: 'pc-note', testId: 'cash-flow-note' });
  const consentError = el('p', { className: 'pc-error', testId: 'cash-flow-error', attrs: { role: 'alert' } });
  // Buttons of the consent card swap in place (Confirm -> Undo/Done). A double tap on Confirm
  // must not land on the button that replaces it, so new buttons ignore taps for a moment.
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
  const doneBtn = button('Done', 'cash-done', armed(() => void controller.cancelCash()), 'pc-quiet');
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
  const cashEntries = el('ul', { className: 'pc-list', testId: 'cash-entries', attrs: { 'aria-label': 'Cash logged this session' } });
  const cashEntriesEmpty = el('p', { className: 'pc-empty', text: 'No cash logged yet this session.', testId: 'cash-entries-empty' });
  app.append(
    el(
      'section',
      { className: 'pc-section', testId: 'section-cash', attrs: { 'aria-labelledby': 'pc-h-cash' } },
      cashHeading,
      el(
        'div',
        { className: 'pc-cash-card' },
        el('div', { className: 'pc-balance' }, el('p', { className: 'pc-label', text: 'Cash on hand' }), cashBalance),
        cashForm,
        cashFormError,
        consent,
      ),
      el('h3', { text: 'Logged this session' }),
      cashEntriesEmpty,
      cashEntries,
    ),
  );

  // ------------------------------------------------------------ wishlist
  const wishList = el('ul', { className: 'pc-list', testId: 'wishlist', attrs: { 'aria-label': 'Saved for later' } });
  const wishEmpty = el('p', {
    className: 'pc-empty',
    testId: 'wishlist-empty',
    text: 'Nothing saved yet. When the glasses say NO, tap Save for later and the item appears here.',
  });
  const wishSection = el(
    'section',
    { className: 'pc-section', testId: 'section-wishlist', attrs: { 'aria-labelledby': 'pc-h-wish' } },
    el('h2', { text: 'Saved for later', attrs: { id: 'pc-h-wish' } }),
    el('p', { className: 'pc-note', text: 'Recheck only looks: it never buys, logs or removes anything.' }),
    wishEmpty,
    wishList,
  );

  // ------------------------------------------------------------ monthly summary
  const summaryTitle = el('h2', { attrs: { id: 'pc-h-month' } });
  const summaryTotal = el('p', { className: 'pc-lead', testId: 'summary-total' });
  const summaryTransfers = el('p', { className: 'pc-note', testId: 'summary-transfers' });
  const summaryBars = el('ul', { className: 'pc-bars', testId: 'summary', attrs: { 'aria-label': 'Spending by category' } });
  // Daily order: log cash, see the month, then saved items and bills; settings come last.
  app.append(
    el(
      'section',
      { className: 'pc-section', testId: 'section-summary', attrs: { 'aria-labelledby': 'pc-h-month' } },
      summaryTitle,
      summaryTotal,
      summaryBars,
      summaryTransfers,
    ),
    wishSection,
  );

  // ------------------------------------------------------------ bills
  const billsTitle = el('h2', { attrs: { id: 'pc-h-bills' } });
  const billsList = el('ul', { className: 'pc-list', testId: 'bills' });
  const billsEmpty = el('p', { className: 'pc-empty', text: 'No recurring bills in this profile.' });
  app.append(
    el(
      'section',
      { className: 'pc-section', testId: 'section-bills', attrs: { 'aria-labelledby': 'pc-h-bills' } },
      billsTitle,
      el('p', {
        className: 'pc-note',
        text: 'Suggested bills are not reserved until you confirm them. Confirmed bills are set aside before the glasses say YES.',
      }),
      billsEmpty,
      billsList,
    ),
  );

  // ------------------------------------------------------------ categories + caps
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
    field('Monthly limit (€)', capLimit),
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
      'Categories and monthly limits',
      capMeta,
      el('p', { className: 'pc-note', text: 'Starter categories match what you say on the glasses. Add your own or change a limit here.' }),
      capList,
      capForm,
      capStatus,
    ),
  );

  // ------------------------------------------------------------ corrections
  const corrList = el('ul', { className: 'pc-list', testId: 'corrections' });
  const corrEmpty = el('p', { className: 'pc-empty', text: 'No corrections yet.', testId: 'corrections-empty' });
  const corrPhrase = input('corr-phrase', { maxlength: '40', placeholder: 'corner shop', autocapitalize: 'none' });
  const corrCategory = el('select', { testId: 'corr-category' });
  const corrAdd = el('button', { text: 'Remember', testId: 'corr-add', attrs: { type: 'submit' } });
  const corrStatus = el('p', { className: 'pc-status', testId: 'corr-status', attrs: { role: 'status' } });
  const corrForm = el(
    'form',
    { testId: 'corr-form', attrs: { 'aria-label': 'Remember a category correction' } },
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
      'Category corrections',
      corrMeta,
      el('p', { className: 'pc-note', text: 'When you enter a matching phrase, Two Cents uses your category instead of guessing.' }),
      corrEmpty,
      corrList,
      corrForm,
      corrStatus,
    ),
  );

  // ------------------------------------------------------------ profile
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
    field('Goal target (€)', pGoalTarget),
    field('Saved so far (€)', pGoalSaved),
  );
  const pSave = el('button', { text: 'Save profile', testId: 'profile-save', attrs: { type: 'submit' } });
  const pStatus = el('p', { className: 'pc-status', testId: 'profile-status', attrs: { role: 'status' } });
  const pForm = el(
    'form',
    { className: 'pc-stack', testId: 'profile-form', attrs: { 'aria-label': 'Synthetic profile' } },
    el('div', { className: 'pc-row' }, field('Bank balance (€)', pBank), field('Cash on hand (€)', pCash)),
    el('p', { className: 'pc-note', text: 'Cash on hand changes only when you log or undo cash above.' }),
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
  const profileMode = el('p', { className: 'pc-note', testId: 'profile-mode' });
  const profileMeta = el('span', { className: 'pc-summary-meta', testId: 'profile-overview' });
  const profileSection = el(
    'section',
    { className: 'pc-section', testId: 'section-profile', attrs: { 'aria-labelledby': 'pc-h-profile' } },
    disclosure('settings-profile', 'pc-h-profile', 'Synthetic profile', profileMeta, profileMode, pForm, pStatus),
  );
  // Settings change rarely, so they open in place instead of crowding the daily view.
  app.append(
    el(
      'section',
      { className: 'pc-section pc-settings', testId: 'section-settings', attrs: { 'aria-labelledby': 'pc-h-settings' } },
      el('h2', { text: 'Settings', attrs: { id: 'pc-h-settings' } }),
      capsSection,
      corrSection,
      profileSection,
    ),
  );

  root.replaceChildren(app);

  // ------------------------------------------------------------ render
  let lastStep: CashFlow['step'] = 'EDIT';
  // Forms are filled from data once on first load and again only right after their own save
  // succeeds (a new DONE op object), never on unrelated refreshes that would clobber typing.
  let profileFilled = false;
  let profileDoneSeen: OpStatus | undefined;
  // The shared session can change the profile from elsewhere (e.g. a labelled bank deposit on the
  // checkout panel). Fields the user has not edited follow the data; edited fields keep the text.
  let profileData: PhoneData | undefined;
  const profileShown = new Map<HTMLInputElement, string>();
  let capFilled = false;
  let capDoneSeen: OpStatus | undefined;

  const fillProfile = (data: PhoneData, force: boolean): void => {
    profileData = data;
    const p = deriveProfile(data.snapshot);
    pBank.disabled = !p.bank;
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

  const renderCash = (state: PhoneState, data: PhoneData, categories: readonly CategoryOption[]): void => {
    const consentFocus = document.activeElement instanceof HTMLElement && consent.contains(document.activeElement) ? document.activeElement : null;
    const shownCash = displayedCashCents(state);
    setText(cashBalance, shownCash !== undefined ? eur(shownCash) : 'No cash wallet');
    pCash.value = shownCash !== undefined ? centsToInput(shownCash) : '';
    setOptions(cashCategory, categories.map((c) => ({ value: c.id, label: c.label })));

    const flow = state.cash;
    consent.dataset.step = flow.step;
    setText(cashFormError, flow.step === 'EDIT' && flow.error ? flow.error.message : '');
    const awaitingDecision = flow.step === 'PREVIEW_PENDING' || flow.step === 'PREVIEW' || flow.step === 'CONFIRM_PENDING';
    setBlocked(cashPreviewBtn, awaitingDecision);
    cashPreviewBtn.title = awaitingDecision ? 'Confirm or cancel the entry below first.' : '';
    cashAmount.readOnly = awaitingDecision;
    cashCategory.disabled = awaitingDecision;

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
      setText(confirmBtn, pending ? 'Logging…' : retry ? `Try again: log ${eur(d.amountCents)}` : `Confirm and log ${eur(d.amountCents)}`);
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
    if (flow.step !== lastStep && (flow.step === 'PREVIEW' || flow.step === 'POSTED')) {
      consentArmedAt = performance.now() + CONSENT_ARM_MS;
      consentTitle.focus({ preventScroll: false });
    }
    undoBtn.hidden = !showUndo;
    lastStep = flow.step;
    // A consent-card button that just hid itself (Undo after undoing, Done) must not drop focus
    // to the page: keep it on the card's next action, or on the section heading.
    if (consentFocus && (flow.step === 'EDIT' || consentFocus.hidden) && document.activeElement !== consentTitle) {
      (flow.step === 'POSTED' && !doneBtn.hidden ? doneBtn : cashHeading).focus({ preventScroll: true });
    }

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
        setText(meta!, `Saved ${shortDay(i.savedAtIso)} because ${REASON_TEXT[i.sourceReasonCode]}.`);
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
    const s = buildMonthlySummary(data.snapshot, data.cashEntries);
    setText(summaryTitle, `Spending in ${monthLabel(data.snapshot.asOfIso)}`);
    setText(
      summaryTotal,
      `Spent ${eur(s.totalSpentCents)} so far${s.totalCashCents > 0 ? `, ${eur(s.totalCashCents)} of it in cash` : ''}.`,
    );
    setText(
      summaryTransfers,
      s.ownTransfersCents > 0
        ? `${eur(s.ownTransfersCents)} moved between your own accounts (like ATM withdrawals) is not counted as spending.`
        : 'Moves between your own accounts are never counted as spending.',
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

  const renderBills = (data: PhoneData): void => {
    setText(billsTitle, `Bills before payday (${shortDay(data.snapshot.nextPaydayIso)})`);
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
        setText(title!, r.bill.label);
        setText(meta!, `${eur(r.bill.amountCents)} · due ${shortDay(r.bill.dueAtIso)}${r.beforePayday ? '' : ' (after payday)'}`);
        setText(
          tag!,
          r.state === 'SUGGESTED' ? 'Suggested: not reserved yet' : r.state === 'RESERVED' ? 'Confirmed: reserved before payday' : 'Paid this cycle',
        );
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
    setText(corrMeta, corrections.length === 0 ? 'None yet' : corrections.length === 1 ? '1 phrase remembered' : `${corrections.length} phrases remembered`);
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
        ? 'Loading synthetic profile…'
        : load.kind === 'FAILED'
          ? `${state.data ? 'Could not refresh; showing the last loaded data.' : 'Could not load the profile.'} ${load.failure.code === 'PORT_ERROR' ? '' : load.failure.message}`.trim()
          : '',
    );
    retryLoad.hidden = load.kind !== 'FAILED';
    app.dataset.load = load.kind;
    const data = state.data;
    for (const s of Array.from(app.querySelectorAll<HTMLElement>('section.pc-section'))) s.hidden = !data;
    if (!data) return;

    const categories = deriveCategories(data.snapshot);
    renderCash(state, data, categories);
    renderWishlist(state, data);
    renderSummary(data);
    renderBills(data);
    renderCaps(categories);
    renderCorrections(data, categories);

    const profile = deriveProfile(data.snapshot);
    setText(
      profileMeta,
      `${profile.bank ? `Bank ${eur(profile.bank.balanceCents)}, ` : ''}next payday ${shortDay(profile.nextPaydayIso)}`,
    );
    setText(
      profileMode,
      `Made-up numbers (${profile.dataMode === 'KEYLESS_FIXTURE' ? 'keyless fixture' : 'synthetic session'}). Edit them to see how answers on the glasses change.`,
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

  const unsubscribe = controller.subscribe(render);
  return {
    root: app,
    destroy: () => {
      unsubscribe();
      app.remove();
    },
  };
}
