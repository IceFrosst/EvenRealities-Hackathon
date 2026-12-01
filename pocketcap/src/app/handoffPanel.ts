/**
 * The handoff panel (Even Hub package only; docs/research/EVEN_HUB_PACKAGE_SPEC.md, D5): ONE dialog for the three
 * handoffs of src/app/handoff.ts. It is mounted once inside the phone app's root, so it covers the first run and Settings
 * alike and uses the same tokens, sheet and button styles (src/phone/styles.ts).
 *
 * What it shows while a handoff is pending: what is happening, the match code (ether.fi only), a real link
 * (`<a href target="_blank" rel="noopener noreferrer">`) as the primary control, Copy link, the link again in a read-only
 * field that selects itself (the fallback when nothing opens and the clipboard is not available), "Waiting…" with the
 * time left (ether.fi), Check now (portal: Done) and Cancel. When the handoff is over: one sentence, then it closes
 * itself (success) or offers Close.
 *
 * This file never navigates: no `location.assign`, no `location.href =`, no `window.open`. The only way out of the app
 * is the person tapping the link. Everything is drawn with `textContent` and attributes; the view it draws holds no
 * claim secret, verifier or token.
 */
import { HANDOFF_COPY, isFinalView, type HandoffView } from './handoff.ts';

/** The part of the handoff controller the panel uses. */
export interface HandoffPanelSource {
  view(): HandoffView | null;
  onChange(listener: () => void): () => void;
  markOpened(): void;
  checkNow(): void;
  done(): void;
  cancel(): unknown;
  dismiss(): void;
}

export interface HandoffPanelEnv {
  readonly doc?: Document;
  readonly now?: () => number;
  /** `navigator.clipboard.writeText` when the WebView has it; null (or absent) when it does not. */
  readonly copy?: ((text: string) => Promise<void>) | null;
  readonly setInterval?: (fn: () => void, ms: number) => unknown;
  readonly clearInterval?: (handle: unknown) => void;
  /** Where focus goes when the panel closes and the control that opened it is gone. */
  readonly fallbackFocus?: () => void;
}

export interface HandoffPanelMount {
  readonly element: HTMLElement;
  readonly scrim: HTMLElement;
  destroy(): void;
}

/** "9:41" for the time left; "0:00" once it is over. */
export function formatTimeLeft(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function mountHandoffPanel(root: HTMLElement, source: HandoffPanelSource, env: HandoffPanelEnv = {}): HandoffPanelMount {
  const doc = env.doc ?? document;
  const now = env.now ?? (() => Date.now());
  const startInterval = env.setInterval ?? ((fn: () => void, ms: number): unknown => globalThis.setInterval(fn, ms));
  const stopInterval = env.clearInterval ?? ((h: unknown): void => globalThis.clearInterval(h as ReturnType<typeof setInterval>));

  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, testId: string, text?: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    node.setAttribute('data-testid', testId);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const setText = (node: HTMLElement, text: string): void => {
    if (node.textContent !== text) node.textContent = text;
  };
  const button = (label: string, testId: string, className: string, onClick: () => void): HTMLButtonElement => {
    const b = make('button', className, testId, label);
    b.type = 'button';
    b.addEventListener('click', () => {
      if (b.getAttribute('aria-disabled') !== 'true') onClick();
    });
    return b;
  };
  const block = (b: HTMLElement, on: boolean): void => {
    if (on) b.setAttribute('aria-disabled', 'true');
    else b.removeAttribute('aria-disabled');
  };

  // ------------------------------------------------------------ the dialog
  const scrim = make('div', 'pc-scrim pc-handoff-scrim', 'handoff-scrim');
  scrim.setAttribute('aria-hidden', 'true');
  const panel = make('div', 'pc-sheet pc-handoff', 'handoff-panel');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'pc-h-handoff');
  panel.setAttribute('aria-describedby', 'pc-handoff-lede');

  const title = make('h2', '', 'handoff-title');
  title.id = 'pc-h-handoff';
  title.tabIndex = -1;
  const head = doc.createElement('div');
  head.className = 'pc-sheet-head pc-handoff-head';
  head.append(title);

  const lede = make('p', 'pc-lede', 'handoff-lede');
  lede.id = 'pc-handoff-lede';

  const codeValue = make('p', 'pc-big pc-handoff-code-value', 'handoff-code');
  const codeBlock = make('div', 'pc-handoff-code', 'handoff-code-block');
  codeBlock.append(make('p', 'pc-label', 'handoff-code-label', HANDOFF_COPY.codeLabel), codeValue, make('p', 'pc-note', 'handoff-code-note', HANDOFF_COPY.codeCheck));

  // The primary control is a real link: the person's tap is the only thing that ever leaves the app.
  const open = make('a', 'pc-handoff-open', 'handoff-open');
  open.target = '_blank';
  open.rel = 'noopener noreferrer';
  open.addEventListener('click', () => source.markOpened());

  const openedHint = make('p', 'pc-note pc-handoff-hint', 'handoff-opened-hint', HANDOFF_COPY.opened);

  // One line, as a "copy this link" field usually is: the whole link is its value, the start of it is what shows.
  const linkField = make('input', 'pc-handoff-link', 'handoff-link');
  linkField.type = 'text';
  linkField.readOnly = true;
  linkField.setAttribute('aria-label', HANDOFF_COPY.linkLabel);
  linkField.setAttribute('spellcheck', 'false');
  linkField.setAttribute('autocapitalize', 'off');
  linkField.setAttribute('autocomplete', 'off');
  const selectLink = (): void => {
    try {
      linkField.select();
      linkField.setSelectionRange(0, linkField.value.length);
    } catch {
      /* nothing to select */
    }
  };
  linkField.addEventListener('focus', selectLink);
  linkField.addEventListener('click', selectLink);

  const copyStatus = make('p', 'pc-note pc-handoff-copy-status', 'handoff-copy-status');
  copyStatus.setAttribute('aria-live', 'polite');
  const copyButton = button(HANDOFF_COPY.copy, 'handoff-copy', '', () => {
    const url = linkField.value;
    const fallback = (): void => {
      linkField.focus();
      selectLink();
      setText(copyStatus, HANDOFF_COPY.copyFailed);
    };
    const copy = env.copy ?? null;
    if (copy === null || url === '') return fallback();
    let done: Promise<void>;
    try {
      done = Promise.resolve(copy(url));
    } catch {
      return fallback();
    }
    done.then(() => setText(copyStatus, HANDOFF_COPY.copied), fallback);
  });
  const linkRow = make('div', 'pc-handoff-linkrow', 'handoff-link-row');
  linkRow.append(linkField, copyButton, copyStatus);

  const status = make('p', 'pc-status pc-handoff-status', 'handoff-status');
  status.id = 'pc-handoff-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  // The countdown is not a live region: it changes every second.
  const timeLeft = make('p', 'pc-note pc-handoff-time', 'handoff-timeleft');

  const check = button(HANDOFF_COPY.checkNow, 'handoff-check', '', () => {
    if (source.view()?.kind === 'portal') source.done();
    else source.checkNow();
  });
  const cancel = button(HANDOFF_COPY.cancel, 'handoff-cancel', 'pc-quiet', () => closeByPerson());
  const actions = make('div', 'pc-actions pc-wide pc-handoff-actions', 'handoff-actions');
  actions.append(check, cancel);

  const body = make('div', 'pc-handoff-body', 'handoff-body');
  body.append(lede, codeBlock, open, openedHint, linkRow, status, timeLeft, actions);
  panel.append(head, body);
  scrim.hidden = true;
  panel.hidden = true;
  root.append(scrim, panel);

  /** Cancel while pending, Close when it is over; nothing while an answer is being applied. */
  const closeByPerson = (): void => {
    const v = source.view();
    if (v === null || v.phase === 'finishing') return;
    if (isFinalView(v)) source.dismiss();
    else void source.cancel();
  };
  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      closeByPerson();
    }
  });

  // ------------------------------------------------------------ open / close: focus and the page behind
  let shown = false;
  let opener: HTMLElement | null = null;
  let openerTestId: string | null = null;
  let inerted: Element[] = [];
  let ticker: unknown = null;

  const stopTicker = (): void => {
    if (ticker !== null) stopInterval(ticker);
    ticker = null;
  };
  const paintTimeLeft = (): void => {
    const v = source.view();
    const expires = v !== null && !isFinalView(v) && v.phase !== 'finishing' ? v.expiresAtMs : null;
    timeLeft.hidden = expires === null;
    setText(timeLeft, expires === null ? '' : HANDOFF_COPY.timeLeft(formatTimeLeft(expires - now())));
  };

  const show = (): void => {
    if (shown) return;
    shown = true;
    const active = doc.activeElement;
    opener = active !== null && active !== doc.body && typeof (active as HTMLElement).focus === 'function' ? (active as HTMLElement) : null;
    openerTestId = opener?.getAttribute('data-testid') ?? null;
    // Everything else in the app is out of reach (pointer, keyboard and assistive tech) while the dialog is open.
    inerted = [];
    for (const n of Array.from(root.children)) {
      if (n === scrim || n === panel || n.hasAttribute('inert')) continue;
      n.setAttribute('inert', '');
      inerted.push(n);
    }
    scrim.hidden = false;
    panel.hidden = false;
    setText(copyStatus, '');
    title.focus();
  };

  const hide = (): void => {
    if (!shown) return;
    shown = false;
    stopTicker();
    scrim.hidden = true;
    panel.hidden = true;
    for (const n of inerted) n.removeAttribute('inert');
    inerted = [];
    // Nothing of the finished handoff stays in the hidden dialog.
    open.removeAttribute('href');
    linkField.value = '';
    setText(codeValue, '');
    // Focus goes back to the control that opened the panel (or the one now standing in its place).
    const again = opener !== null && opener.isConnected ? opener : openerTestId !== null ? (root.querySelector(`[data-testid="${openerTestId}"]`) as HTMLElement | null) : null;
    opener = null;
    openerTestId = null;
    if (again !== null) again.focus();
    else env.fallbackFocus?.();
  };

  // ------------------------------------------------------------ drawing (in place: the link and focus are never rebuilt)
  const render = (): void => {
    const v = source.view();
    if (v === null) {
      hide();
      delete panel.dataset.kind;
      delete panel.dataset.phase;
      return;
    }
    const copy = HANDOFF_COPY[v.kind];
    panel.dataset.kind = v.kind;
    panel.dataset.phase = v.phase;
    setText(title, copy.title);
    if (isFinalView(v)) {
      stopTicker();
      // The control that had focus is about to go: keep focus inside the dialog.
      const focused = doc.activeElement;
      const losesFocus = shown && focused !== null && focused !== cancel && focused !== title && panel.contains(focused);
      for (const n of [lede, codeBlock, open, openedHint, linkRow, timeLeft, check]) n.hidden = true;
      if (losesFocus) title.focus();
      open.removeAttribute('href');
      linkField.value = '';
      setText(codeValue, '');
      setText(status, v.message);
      status.dataset.state = v.phase;
      // What the dialog is about is now its one sentence (the instruction is gone).
      panel.setAttribute('aria-describedby', status.id);
      // Close is the only control left, so it is a plain (bordered) button rather than the quiet one.
      setText(cancel, HANDOFF_COPY.close);
      cancel.className = '';
      block(cancel, false);
      show();
      return;
    }
    lede.hidden = false;
    setText(lede, copy.lede);
    panel.setAttribute('aria-describedby', lede.id);
    codeBlock.hidden = v.matchCode === null;
    setText(codeValue, v.matchCode ?? '');
    open.hidden = false;
    if (open.getAttribute('href') !== v.url) open.setAttribute('href', v.url);
    setText(open, copy.open);
    openedHint.hidden = !v.opened;
    linkRow.hidden = false;
    if (linkField.value !== v.url) linkField.value = v.url;
    setText(status, v.phase === 'finishing' ? HANDOFF_COPY.finishing : v.phase === 'checking' ? HANDOFF_COPY.checking : HANDOFF_COPY.waiting);
    delete status.dataset.state;
    check.hidden = false;
    setText(check, v.kind === 'portal' ? HANDOFF_COPY.done : HANDOFF_COPY.checkNow);
    setText(cancel, HANDOFF_COPY.cancel);
    cancel.className = 'pc-quiet';
    block(check, v.phase !== 'waiting');
    block(cancel, v.phase === 'finishing');
    paintTimeLeft();
    if (v.expiresAtMs !== null && v.phase !== 'finishing') {
      if (ticker === null) ticker = startInterval(paintTimeLeft, 1000);
    } else stopTicker();
    show();
  };

  const unsubscribe = source.onChange(render);
  render();

  return {
    element: panel,
    scrim,
    destroy: () => {
      unsubscribe();
      hide();
      scrim.remove();
      panel.remove();
    },
  };
}
