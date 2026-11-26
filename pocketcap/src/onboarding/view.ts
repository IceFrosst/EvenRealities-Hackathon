import { cloneLockup } from '../app/brand.ts';
import { CHAINS, COPY, OnboardingModel, chainById, type SourceChoice } from './model.ts';
import type { LiveSourceStatus, LiveSourceUi } from '../sources/moneySource.ts';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string, testId?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  if (testId) n.dataset.testid = testId;
  return n;
}

function btn(text: string, testId: string, className: string | undefined, onClick: () => void): HTMLButtonElement {
  const b = el('button', className, text, testId);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

/** A selectable row: radio, title, one-line detail and an optional tag. */
function option(group: string, value: string, title: string, detail: string, testId: string, checked: boolean, onPick: () => void, tag?: string): HTMLLabelElement {
  const l = el('label', 'ob-option');
  const i = el('input');
  i.type = 'radio';
  i.name = group;
  i.value = value;
  i.checked = checked;
  i.dataset.testid = testId;
  i.addEventListener('change', onPick);
  const text = el('span', 'ob-option-text');
  const head = el('span', 'ob-option-head');
  head.append(el('span', 'ob-option-title', title));
  if (tag) head.append(el('span', 'ob-tag', tag));
  text.append(head, el('span', 'ob-option-detail', detail));
  l.append(i, text);
  return l;
}

export interface OnboardingOptions {
  /** Where the finished setup is summarised (Settings > Money source). */
  readonly summaryHost?: HTMLElement;
  /** The first run ended (finished or skipped): show the app. */
  readonly onFinish?: () => void;
  /** The user chose Change in Settings: show the first run again. */
  readonly onRestart?: () => void;
  /** One-line overview for the Settings row, e.g. "Sample data". */
  readonly onSummary?: (text: string) => void;
  /** The ether.fi connection (absent: ether.fi is shown as needing the server). */
  readonly live?: LiveSourceUi;
  /** Open on Money source (returning from ether.fi) instead of Welcome. */
  readonly startAtSource?: boolean;
}

type Screen = 'welcome' | 'model' | 'tip';

/**
 * Mounts the skippable full-screen first run: Welcome -> Money source -> Explanations -> glasses
 * tip. Local and in-memory; performs no network or storage access. When it ends, the host is
 * emptied and the setup summary lives in `summaryHost`.
 */
export function mountOnboarding(host: HTMLElement, model: OnboardingModel = new OnboardingModel(), options: OnboardingOptions = {}): void {
  host.classList.add('onboarding');
  host.dataset.testid = 'onboarding';
  host.setAttribute('aria-label', 'Set up Two Cents');
  let screen: Screen = options.startAtSource ? 'model' : 'welcome';
  const live = options.live;
  const liveStatus = (): LiveSourceStatus | null => (live ? live.status() : null);
  const isLive = (): boolean => liveStatus()?.phase === 'connected';
  let errors: { chain?: string; address?: string } = {};
  let address = '';
  let focusAfter: string | null = null;
  /** True after the in-app Robinhood guide handoff; only changes guidance text. */
  let fromRobinhood = false;
  let etherfiError = false;

  const finish = (): void => {
    screen = 'model';
    render();
    options.onFinish?.();
  };

  const skip = (): void => {
    if (model.step === 2) model.continueWithoutAi();
    else {
      model.skip();
      // Skipping means sample data: a connection made on the way is dropped.
      if (isLive()) live?.disconnect();
    }
    address = '';
    errors = {};
    fromRobinhood = false;
    finish();
  };

  const go = (next: Screen): void => {
    screen = next;
    focusAfter = 'onboarding-heading';
    render();
  };

  const renderSummary = (): void => {
    const target = options.summaryHost;
    const chain = chainById(model.chain);
    const wallet = !model.skipped && model.source === 'wallet';
    const st = liveStatus();
    const connected = !model.skipped && model.source === 'etherfi' && st !== null && st.phase === 'connected' && st.updatedAtIso !== null;
    const updated = connected && live && st?.updatedAtIso ? live.formatUpdated(st.updatedAtIso) : '';
    options.onSummary?.(connected ? `${st?.sample ? 'Sample ether.fi' : 'ether.fi'} · Updated ${updated}` : wallet && chain ? `Sample data · wallet on ${chain.label}` : 'Sample data');
    if (!target) return;
    const done = el('div', 'ob-summary', undefined, 'onboarding-done');
    if (connected && st && live) {
      const sum = el('p', 'ob-summary-text', `${st.sample ? 'Sample ether.fi account' : 'ether.fi'} · Updated ${updated}`, 'onboarding-summary');
      sum.tabIndex = -1;
      done.append(
        sum,
        el('p', 'ob-summary-meta', st.sample ? COPY.etherfiSampleNote : 'Your bank balance is what you own on ether.fi: balance minus what you have borrowed. Bills and goals are still a sample.', 'etherfi-summary-note'),
        el('p', 'ob-summary-meta', COPY.etherfiSignInAgain, 'etherfi-signin-note'),
      );
      if (st.message) {
        const m = el('p', 'ob-error', st.message, 'etherfi-error');
        m.setAttribute('role', 'alert');
        done.append(m);
      }
      const row = el('div', 'ob-actions');
      const refresh = btn(st.refreshing ? 'Refreshing…' : st.canRefresh ? 'Refresh' : 'Reconnect', 'etherfi-refresh', undefined, () => (st.canRefresh ? live.refresh() : live.connect()));
      refresh.disabled = st.refreshing;
      row.append(refresh, btn('Disconnect', 'etherfi-disconnect', undefined, () => live.disconnect()));
      done.append(row);
    } else {
      const summary = el('p', 'ob-summary-text', model.skipped ? COPY.skipped : COPY.summaryDemo, 'onboarding-summary');
      summary.tabIndex = -1;
      done.append(summary);
    }
    if (wallet) {
      done.append(el('p', 'ob-summary-meta', `Wallet on ${chain?.label ?? 'no network'} added for this session. Balances aren’t read yet, so answers use sample data.`, 'onboarding-draft'));
    }
    done.append(
      btn(COPY.change, 'onboarding-edit', undefined, () => {
        model.reset();
        screen = 'model';
        focusAfter = 'onboarding-heading';
        options.onRestart?.();
        render();
      }),
    );
    target.replaceChildren(done);
  };

  const render = (): void => {
    if (model.step === 'done') {
      host.dataset.step = 'done';
      host.replaceChildren();
      renderSummary();
      return;
    }
    const step = screen === 'model' ? String(model.step) : screen;
    host.dataset.step = step;

    const top = el('div', 'ob-top');
    if (screen !== 'welcome') {
      top.append(
        btn('Back', 'onboarding-back', 'ob-quiet', () => {
          errors = {};
          if (screen === 'tip') screen = 'model';
          else if (model.step === 2) model.back();
          else screen = 'welcome';
          focusAfter = 'onboarding-heading';
          render();
        }),
      );
      // Visual progress only; the heading already says what this step is.
      const dots = el('div', 'ob-dots');
      dots.setAttribute('aria-hidden', 'true');
      const at = screen === 'tip' ? 3 : model.step === 2 ? 2 : 1;
      for (const n of [1, 2, 3]) {
        const d = el('span');
        d.dataset.on = String(n <= at);
        dots.append(d);
      }
      top.append(dots);
    } else {
      top.append(el('span'));
    }
    top.append(btn(COPY.skip, 'onboarding-skip', 'ob-quiet', skip));

    const body = screen === 'welcome' ? welcome() : screen === 'tip' ? tip() : model.step === 1 ? source() : explanations();
    host.replaceChildren(top, body);
    if (focusAfter) {
      (host.querySelector(`[data-testid="${focusAfter}"]`) as HTMLElement | null)?.focus();
      focusAfter = null;
    }
  };

  const heading = (text: string): HTMLHeadingElement => {
    const h = el('h1', 'ob-title', text, 'onboarding-heading');
    h.tabIndex = -1;
    return h;
  };

  const welcome = (): HTMLElement => {
    const b = el('div', 'ob-body ob-welcome');
    const lockup = cloneLockup('full', 'ob-lockup');
    const mark = el('div', 'ob-mark');
    if (lockup) mark.append(lockup);
    mark.append(el('span', 'visually-hidden', 'Two Cents'));
    const sample = el('p', 'ob-sample', COPY.welcomeSample, 'welcome-sample-note');
    b.append(mark, heading(COPY.welcomeTitle), el('p', 'ob-lede', COPY.welcomeBody), sample);
    const foot = el('div', 'ob-foot');
    foot.append(btn(COPY.start, 'onboarding-start', 'primary', () => go('model')));
    b.append(foot);
    return b;
  };

  const source = (): HTMLElement => {
    const f = el('form', 'ob-body', undefined, 'onboarding-form');
    f.noValidate = true;
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      errors = model.validateSource();
      etherfiError = false;
      if (model.source === 'etherfi' && !isLive()) {
        etherfiError = true;
        focusAfter = 'etherfi-connect';
        render();
        return;
      }
      if (model.next()) {
        focusAfter = 'onboarding-heading';
        // Sample data or a wallet means sample balances: drop any ether.fi connection.
        if (model.source !== 'etherfi' && isLive()) live?.disconnect();
      } else focusAfter = errors.chain ? 'chain-ethereum' : 'wallet-address';
      render();
    });
    f.append(heading(COPY.sourceTitle));
    const fs = el('fieldset', 'ob-group');
    fs.append(el('legend', 'visually-hidden', 'Money source'));
    const pick = (s: SourceChoice) => (): void => {
      model.setSource(s);
      errors = {};
      etherfiError = false;
      fromRobinhood = false;
      focusAfter = `source-${s}`;
      render();
    };
    fs.append(option('source', 'demo', COPY.demoLabel, COPY.demoNote, 'source-demo', model.source === 'demo', pick('demo'), 'Recommended'));
    const st = liveStatus();
    const usable = st !== null && (st.phase === 'available' || st.phase === 'connecting' || st.phase === 'connected');
    const etherDetail = !st || st.phase === 'unavailable' ? COPY.etherfiNeedsServer : st.phase === 'checking' ? COPY.etherfiChecking : COPY.etherfiDetail;
    const etherOpt = option('source', 'etherfi', COPY.etherfiLabel, etherDetail, 'source-etherfi', model.source === 'etherfi' && usable, pick('etherfi'), st?.sample ? COPY.etherfiSampleTag : undefined);
    if (!usable) {
      (etherOpt.querySelector('input') as HTMLInputElement).disabled = true;
      etherOpt.classList.add('ob-option-soon');
    }
    fs.append(etherOpt);
    fs.append(option('source', 'wallet', COPY.walletLabel, COPY.walletDetail, 'source-wallet', model.source === 'wallet', pick('wallet')));
    f.append(fs);
    if (model.source === 'demo') f.append(el('p', 'ob-note', 'You can change this later in Settings.', 'demo-note'));
    if (model.source === 'wallet') f.append(walletPanel());
    if (model.source === 'etherfi' && usable && st) f.append(etherfiPanel(st));

    // Sources that are not built yet: quiet rows, their guides behind "How it works".
    const soon = el('div', 'ob-soon');
    soon.append(el('h2', 'ob-subtitle', COPY.moreSoon));
    const toWallet = btn(COPY.robinhoodToWallet, 'robinhood-to-wallet', undefined, () => {
      // In-app switch only: no link, no app launch, no network. The network stays unselected.
      model.setSource('wallet');
      errors = {};
      fromRobinhood = true;
      focusAfter = 'wallet-handoff';
      render();
    });
    const robinhood = guide('source-robinhood', COPY.robinhoodLabel, 'robinhood-guide', COPY.robinhoodGuide, el('p', 'ob-note', COPY.robinhoodStatus, 'robinhood-status'), toWallet);
    soon.append(robinhood);
    f.append(soon);

    const foot = el('div', 'ob-foot');
    const next = el('button', 'primary', COPY.next, 'onboarding-next');
    next.type = 'submit';
    foot.append(next);
    f.append(foot);
    return f;
  };

  const guide = (testId: string, title: string, guideId: string, steps: readonly string[], ...extra: HTMLElement[]): HTMLDetailsElement => {
    const d = el('details', 'ob-soon-row', undefined, testId);
    const s = el('summary');
    s.append(el('span', 'ob-option-title', title), el('span', 'ob-tag', COPY.soon), el('span', 'ob-how', COPY.howItWorks));
    const g = el('div', 'ob-guide', undefined, guideId);
    const ol = el('ol');
    for (const t of steps) ol.append(el('li', undefined, t));
    g.append(ol, ...extra);
    d.append(s, g);
    return d;
  };

  const etherfiPanel = (st: LiveSourceStatus): HTMLElement => {
    const w = el('div', 'ob-panel', undefined, 'etherfi-panel');
    const g = el('div', 'ob-guide', undefined, 'etherfi-guide');
    const ol = el('ol');
    for (const t of COPY.etherfiGuide) ol.append(el('li', undefined, t));
    g.append(ol);
    w.append(g, el('p', 'ob-note', COPY.etherfiSignInAgain, 'etherfi-signin-note'));
    if (st.sample) w.append(el('p', 'ob-note', COPY.etherfiSampleNote, 'etherfi-sample-note'));
    const connected = st.phase === 'connected' && st.updatedAtIso !== null;
    const statusText = connected
      ? `Connected${st.sample ? ' to the sample account' : ''} · Updated ${live?.formatUpdated(st.updatedAtIso ?? '') ?? ''}. Continue to use it.`
      : st.phase === 'connecting'
        ? COPY.etherfiConnecting
        : COPY.etherfiStatus;
    const status = el('p', 'ob-note', statusText, 'etherfi-status');
    status.setAttribute('aria-live', 'polite');
    w.append(status);
    const msg = st.message ?? (etherfiError ? COPY.etherfiConnectFirst : '');
    const err = el('p', 'ob-error', msg, 'etherfi-error');
    if (msg) err.setAttribute('role', 'alert');
    w.append(err);
    if (!connected) {
      const c = btn(st.phase === 'connecting' ? COPY.etherfiConnecting : st.sample ? COPY.etherfiConnectSample : COPY.etherfiConnect, 'etherfi-connect', 'primary', () => {
        etherfiError = false;
        focusAfter = 'etherfi-connect';
        live?.connect();
      });
      c.disabled = st.phase === 'connecting';
      w.append(c);
    }
    return w;
  };

  const walletPanel = (): HTMLElement => {
    const w = el('div', 'ob-panel', undefined, 'wallet-draft');
    if (fromRobinhood) {
      const h = el('p', 'ob-note ob-handoff', COPY.robinhoodHandoff, 'wallet-handoff');
      h.tabIndex = -1;
      w.append(h);
    }
    w.append(el('p', 'ob-note', COPY.walletIntro));
    const cf = el('fieldset', 'ob-group ob-chains');
    cf.append(el('legend', 'ob-legend', 'Network'));
    for (const c of CHAINS) {
      const l = el('label', 'ob-choice');
      const i = el('input');
      i.type = 'radio';
      i.name = 'chain';
      i.value = c.id;
      i.checked = model.chain === c.id;
      i.dataset.testid = `chain-${c.id}`;
      i.addEventListener('change', () => {
        model.setChain(c.id);
        delete errors.chain;
        // Re-check only if the user already saw an address error, so guidance matches the new network.
        if (errors.address !== undefined) {
          const next = model.validateSource().address;
          if (next === undefined) delete errors.address;
          else errors.address = next;
        }
        focusAfter = `chain-${c.id}`;
        render();
      });
      l.append(i, el('span', 'ob-chain-name', c.label), document.createTextNode(' '), el('span', 'ob-chain-detail', c.detail));
      cf.append(l);
    }
    if (errors.chain) {
      const e = el('p', 'ob-error', errors.chain, 'chain-error');
      e.setAttribute('role', 'alert');
      cf.append(e);
    }
    w.append(cf);
    const lab = el('label', 'ob-legend', 'Public wallet address');
    lab.htmlFor = 'ob-address';
    const inp = el('input', undefined, undefined, 'wallet-address');
    inp.id = 'ob-address';
    inp.type = 'text';
    inp.value = address;
    inp.autocomplete = 'off';
    inp.spellcheck = false;
    inp.setAttribute('autocapitalize', 'none');
    const selected = chainById(model.chain);
    inp.setAttribute('placeholder', selected?.placeholder ?? '');
    inp.setAttribute('aria-describedby', 'ob-address-hint ob-address-err');
    if (errors.address) inp.setAttribute('aria-invalid', 'true');
    inp.addEventListener('input', () => {
      address = inp.value;
      model.setAddress(address);
    });
    const hint = el('p', 'ob-note', selected?.hint ?? COPY.chainHintNone, 'address-hint');
    hint.id = 'ob-address-hint';
    const err = el('p', 'ob-error', errors.address ?? '', 'address-error');
    err.id = 'ob-address-err';
    if (errors.address) err.setAttribute('role', 'alert');
    w.append(lab, inp, hint, err, el('p', 'ob-note', COPY.walletNotice, 'wallet-notice'));
    return w;
  };

  const explanations = (): HTMLElement => {
    const b = el('form', 'ob-body');
    b.noValidate = true;
    b.addEventListener('submit', (e) => {
      e.preventDefault();
      go('tip');
    });
    b.append(heading(COPY.aiTitle));
    const fs = el('fieldset', 'ob-group');
    fs.append(el('legend', 'visually-hidden', 'Explanations'));
    fs.append(option('ai', 'device', COPY.aiDeviceLabel, COPY.aiDeviceDetail, 'ai-device', true, () => undefined, 'Recommended'));
    // Planned only: no sign-in, no key field, no billing. Rendered as disabled "Soon" rows.
    const soonRow = (panelId: string, title: string, statusId: string, status: string, input: HTMLInputElement): HTMLLabelElement => {
      const l = el('label', 'ob-option ob-option-soon', undefined, panelId);
      const text = el('span', 'ob-option-text');
      const head = el('span', 'ob-option-head');
      head.append(el('span', 'ob-option-title', title), el('span', 'ob-tag', COPY.soon));
      text.append(head, el('span', 'ob-option-detail', status, statusId));
      l.append(input, text);
      return l;
    };
    const gb = el('input', undefined, undefined, 'ai-chatgpt');
    gb.type = 'radio';
    gb.name = 'ai';
    gb.value = 'chatgpt';
    gb.disabled = true;
    const ob = el('input', undefined, undefined, 'ai-openrouter');
    ob.type = 'radio';
    ob.name = 'ai';
    ob.value = 'openrouter';
    ob.disabled = true;
    fs.append(
      soonRow('ai-chatgpt-panel', COPY.chatgptLabel, 'ai-chatgpt-status', COPY.chatgptStatus, gb),
      soonRow('ai-openrouter-panel', COPY.openrouterLabel, 'ai-openrouter-status', COPY.openrouterStatus, ob),
    );
    b.append(fs);
    const foot = el('div', 'ob-foot');
    const next = el('button', 'primary', COPY.next, 'ai-none');
    next.type = 'submit';
    foot.append(next);
    b.append(foot);
    return b;
  };

  const tip = (): HTMLElement => {
    const b = el('div', 'ob-body ob-tip');
    const quote = el('p', 'ob-quote', COPY.tipExample);
    b.append(heading(COPY.tipTitle), el('p', 'ob-lede', COPY.tipBody), quote, el('p', 'ob-note', COPY.tipAfter));
    const foot = el('div', 'ob-foot');
    foot.append(
      btn(COPY.finish, 'onboarding-finish', 'primary', () => {
        model.continueWithoutAi();
        finish();
      }),
    );
    b.append(foot);
    return b;
  };

  render();
  live?.onChange(() => {
    if (model.step === 'done') {
      renderSummary();
      return;
    }
    if (model.step !== 1 || screen !== 'model') return;
    // Keep the focused control focused across the redraw.
    const active = document.activeElement;
    if (focusAfter === null && active instanceof HTMLElement && host.contains(active) && active.dataset.testid) focusAfter = active.dataset.testid;
    render();
  });
}
