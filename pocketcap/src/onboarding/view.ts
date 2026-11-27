import { cloneLockup } from '../app/brand.ts';
import { CHAINS, COPY, HOME_CURRENCIES, OnboardingModel, chainById, suggestedHomeCurrency, type SourceChoice } from './model.ts';
import { CURRENCY_SYMBOLS, type SupportedCurrency } from '../contracts/money.ts';
import { neutralBadge, type IconName } from '../phone/icons.ts';
import type { LiveSourceStatus, LiveSourceUi } from '../sources/moneySource.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';
let backdropSeq = 0;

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

/** Concentric hairline coin rings + 48 reeds fading down behind the Welcome mark. */
function welcomeBackdrop(): SVGSVGElement {
  backdropSeq += 1;
  const gradId = `ob-bg-fade-${backdropSeq}`;
  const maskId = `ob-bg-mask-${backdropSeq}`;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'ob-backdrop');
  svg.setAttribute('viewBox', '0 0 360 300');
  svg.setAttribute('preserveAspectRatio', 'xMidYMin slice');
  svg.setAttribute('aria-hidden', 'true');

  const defs = document.createElementNS(SVG_NS, 'defs');
  const grad = document.createElementNS(SVG_NS, 'linearGradient');
  grad.setAttribute('id', gradId);
  grad.setAttribute('x1', '0');
  grad.setAttribute('y1', '0');
  grad.setAttribute('x2', '0');
  grad.setAttribute('y2', '1');
  const stop0 = document.createElementNS(SVG_NS, 'stop');
  stop0.setAttribute('offset', '0%');
  stop0.setAttribute('stop-color', 'white');
  stop0.setAttribute('stop-opacity', '1');
  const stop1 = document.createElementNS(SVG_NS, 'stop');
  stop1.setAttribute('offset', '100%');
  stop1.setAttribute('stop-color', 'white');
  stop1.setAttribute('stop-opacity', '0');
  grad.append(stop0, stop1);
  const mask = document.createElementNS(SVG_NS, 'mask');
  mask.setAttribute('id', maskId);
  const maskRect = document.createElementNS(SVG_NS, 'rect');
  maskRect.setAttribute('x', '0');
  maskRect.setAttribute('y', '0');
  maskRect.setAttribute('width', '360');
  maskRect.setAttribute('height', '300');
  maskRect.setAttribute('fill', `url(#${gradId})`);
  mask.append(maskRect);
  defs.append(grad, mask);
  svg.append(defs);

  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('mask', `url(#${maskId})`);
  const cx = 180;
  const cy = 112;
  for (const rx of [150, 118, 86]) {
    const ell = document.createElementNS(SVG_NS, 'ellipse');
    ell.setAttribute('class', 'ob-backdrop-ring');
    ell.setAttribute('cx', String(cx));
    ell.setAttribute('cy', String(cy));
    ell.setAttribute('rx', String(rx));
    ell.setAttribute('ry', String(rx * 0.5));
    ell.setAttribute('fill', 'none');
    ell.setAttribute('stroke-width', '0.75');
    g.append(ell);
  }
  const reeds = 48;
  for (let i = 0; i < reeds; i += 1) {
    const deg = 200 + (i / (reeds - 1)) * 140;
    const rad = (deg * Math.PI) / 180;
    const rx = 150;
    const ry = 75;
    const px = cx + rx * Math.cos(rad);
    const py = cy + ry * Math.sin(rad);
    const nx = Math.cos(rad) / rx;
    const ny = Math.sin(rad) / ry;
    const angle = (Math.atan2(ny, nx) * 180) / Math.PI + 90;
    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('class', 'ob-backdrop-reed');
    rect.setAttribute('x', (px - 0.6).toFixed(2));
    rect.setAttribute('y', (py - 5).toFixed(2));
    rect.setAttribute('width', '1.2');
    rect.setAttribute('height', '10');
    rect.setAttribute('rx', '0.6');
    rect.setAttribute('transform', `rotate(${angle.toFixed(1)} ${px.toFixed(2)} ${py.toFixed(2)})`);
    g.append(rect);
  }
  svg.append(g);
  return svg;
}

/** A selectable card: optional icon badge, title, optional one-line detail, optional tag and radio. */
function option(
  group: string,
  value: string,
  title: string,
  detail: string,
  testId: string,
  checked: boolean,
  onPick: () => void,
  tag?: string,
  tagTestId?: string,
  badgeIcon?: IconName,
): HTMLLabelElement {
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
  if (tag) head.append(el('span', 'ob-tag', tag, tagTestId));
  text.append(head);
  if (detail) text.append(el('span', 'ob-option-detail', detail));
  if (badgeIcon) l.append(neutralBadge(badgeIcon, 36));
  l.append(i, text);
  return l;
}

export interface OnboardingProfileDefaults {
  readonly paydayDate: string;
  readonly goalName: string;
  readonly goalTargetText: string;
  readonly todayDate: string;
}

export interface OnboardingPaydayGoalInput {
  readonly paydayDate: string;
  readonly goalName: string;
  readonly goalTargetText: string;
}

export interface OnboardingLimitRow {
  readonly categoryId: string;
  readonly label: string;
  readonly currentText: string;
}

export interface OnboardingLimitInput {
  readonly categoryId: string;
  readonly label: string;
  readonly limitText: string;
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
  /** Open on the Connect step (returning from ether.fi) instead of Welcome. */
  readonly startAtSource?: boolean;
  /** The finished setup changed (finished, skipped, or the source was disconnected): remember it. */
  readonly onSetupChange?: () => void;
  /** The home currency was picked or suggested by a connected source: apply it to the session. */
  readonly onHomeCurrencyChange?: (currency: SupportedCurrency) => void;
  /** Current profile defaults for the Payday and goal step. */
  readonly initialProfile?: () => OnboardingProfileDefaults | null;
  /** Category rows for the Limits step (a few common categories, each with its current limit text if any). */
  readonly initialLimits?: () => readonly OnboardingLimitRow[];
  /** Saves the filled limits via the phone controller; returns an error message or null on success. */
  readonly onLimits?: (inputs: readonly OnboardingLimitInput[]) => Promise<string | null>;
  /** Saves edited payday/goal values (empty fields keep the current value); returns an error message or null on success. */
  readonly onPaydayGoal?: (input: OnboardingPaydayGoalInput) => Promise<string | null>;
}

/** The first-run screens, in order. Connect appears only for ether.fi or a wallet. */
type Screen = 'welcome' | 'source' | 'connect' | 'currency' | 'goal' | 'limits' | 'tip';

/**
 * Mounts the skippable full-screen first run, one decision per screen: Welcome -> Money source ->
 * Connect (ether.fi or wallet only) -> Home currency -> Goal -> Limits -> glasses tip, with Back
 * and Skip on every step and one primary button pinned at the bottom. The model stays on step 1
 * through Money source, Connect and Home currency and moves to step 2 on Goal / Limits / tip.
 * Explanations are made on this phone, so there is no step for them. Performs no network or storage
 * access itself; the host remembers the finished choice through `onSetupChange`. A model that is
 * already done (a remembered setup) shows no first run, only the Settings summary.
 */
export function mountOnboarding(host: HTMLElement, model: OnboardingModel = new OnboardingModel(), options: OnboardingOptions = {}): void {
  host.classList.add('onboarding');
  host.dataset.testid = 'onboarding';
  host.setAttribute('role', 'region');
  host.setAttribute('aria-label', 'Set up Two Cents');
  const live = options.live;
  const liveStatus = (): LiveSourceStatus | null => (live ? live.status() : null);
  const isLive = (): boolean => liveStatus()?.phase === 'connected';
  const needsConnect = (): boolean => model.source === 'etherfi' || model.source === 'wallet';
  /** The steps after Welcome for the chosen source (the progress shows exactly these). */
  const path = (): Screen[] => (needsConnect() ? ['source', 'connect', 'currency', 'goal', 'limits', 'tip'] : ['source', 'currency', 'goal', 'limits', 'tip']);
  // Returning from ether.fi lands back on its Connect step.
  let screen: Screen = options.startAtSource ? (needsConnect() ? 'connect' : 'source') : 'welcome';
  let errors: { chain?: string; address?: string } = {};
  let address = '';
  let monthDraft: { paydayDate: string; goalName: string; goalTargetText: string } | null = null;
  let monthInitial: OnboardingProfileDefaults | null = null;
  let monthError = '';
  let limitsDraft: Record<string, string> | null = null;
  let limitsInitial: readonly OnboardingLimitRow[] = [];
  let limitsError = '';
  let monthSaving = false;
  let focusAfter: string | null = options.startAtSource ? 'onboarding-heading' : null;
  /** The screen drawn last: a new screen gets the (motion-safe) step transition, a redraw does not. */
  let drawn: Screen | null = null;
  /** True after the Settings Robinhood guide handoff; only changes guidance text. */
  let fromRobinhood = false;
  let etherfiError = false;

  const finish = (): void => {
    screen = 'source';
    render();
    options.onSetupChange?.();
    options.onFinish?.();
  };

  const skip = (): void => {
    // On the glasses tip the source is already chosen: Skip keeps it (and the typed address, so
    // Settings > Change shows exactly what the model holds). Earlier, Skip means sample data.
    if (model.step === 2) model.continueWithoutAi();
    else {
      model.skip();
      address = '';
      // Skipping means sample data: a connection made on the way is dropped.
      if (isLive()) live?.disconnect();
    }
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
    const reconnectNeeded = !connected && !model.skipped && model.source === 'etherfi';
    options.onSummary?.(
      connected ? `${st?.sample ? 'Sample ether.fi' : 'ether.fi'} · Updated ${updated}` : reconnectNeeded ? 'Sample data · reconnect ether.fi' : wallet && chain ? `Sample data · wallet on ${chain.label}` : 'Sample data',
    );
    if (!target) return;
    const done = el('div', 'ob-summary', undefined, 'onboarding-done');
    const waiting = !connected && !model.skipped && model.source === 'etherfi' && live !== undefined;
    if (connected && st && live) {
      const sum = el('p', 'ob-summary-text', `${st.sample ? 'Sample ether.fi account' : 'ether.fi'} · Updated ${updated}`, 'onboarding-summary');
      sum.tabIndex = -1;
      done.append(
        sum,
        el('p', 'ob-summary-meta', st.sample ? COPY.etherfiSampleNote : 'Your bank balance is what you own on ether.fi: balance minus what you have borrowed. Bills and goals are still a sample.', 'etherfi-summary-note'),
        el('p', 'ob-summary-meta', COPY.etherfiStaysConnected, 'etherfi-signin-note'),
      );
      const spendingText =
        st.spending === 'ready'
          ? 'Card spending this month is counted from completed card purchases.'
          : st.spending === 'loading'
            ? 'Loading card spending…'
            : st.spendingMessage;
      if (spendingText) done.append(el('p', 'ob-summary-meta', spendingText, 'etherfi-spending-note'));
      if (st.message) {
        const m = el('p', 'ob-error', st.message, 'etherfi-error');
        m.setAttribute('role', 'alert');
        done.append(m);
      }
      const row = el('div', 'ob-actions');
      const refresh = btn(st.refreshing ? 'Refreshing…' : st.canRefresh ? 'Refresh' : 'Reconnect', 'etherfi-refresh', undefined, () => (st.canRefresh ? live.refresh() : live.connect()));
      refresh.disabled = st.refreshing;
      row.append(
        refresh,
        btn('Disconnect', 'etherfi-disconnect', undefined, () => {
          // Disconnecting goes back to sample data, and that choice is remembered.
          model.setSource('demo');
          live.disconnect();
          options.onSetupChange?.();
        }),
      );
      done.append(row);
    } else if (waiting && live) {
      // A remembered ether.fi choice whose kept sign-in is gone or could not be used: sign in again.
      const sum = el('p', 'ob-summary-text', COPY.etherfiReconnectSummary, 'onboarding-summary');
      sum.tabIndex = -1;
      done.append(sum);
      if (st?.message) {
        const m = el('p', 'ob-error', st.message, 'etherfi-error');
        m.setAttribute('role', 'alert');
        done.append(m);
      }
      const reconnect = btn(st?.phase === 'connecting' ? COPY.etherfiConnecting : COPY.etherfiReconnect, 'etherfi-reconnect', 'primary', () => live.connect());
      reconnect.disabled = st === null || st.phase !== 'available';
      done.append(reconnect);
      if (st?.phase === 'unavailable' || st?.phase === 'checking') {
        done.append(el('p', 'ob-summary-meta', st.phase === 'checking' ? COPY.etherfiChecking : COPY.etherfiNeedsServer, 'etherfi-reconnect-note'));
      }
    } else {
      const summary = el('p', 'ob-summary-text', model.skipped ? COPY.skipped : COPY.summaryDemo, 'onboarding-summary');
      summary.tabIndex = -1;
      done.append(summary);
    }
    if (wallet) {
      const where = chain?.label ?? 'no network';
      done.append(
        el(
          'p',
          'ob-summary-meta',
          model.summary().hasAddress
            ? `Wallet on ${where} added for this session. Balances aren’t read yet, so answers use sample data.`
            : `Wallet on ${where} chosen. The address isn’t kept after you close the app, and balances aren’t read yet, so answers use sample data.`,
          'onboarding-draft',
        ),
      );
    }
    done.append(el('p', 'ob-summary-meta', `Home currency: ${model.homeCurrency}. To change it, use Reset app data in Settings.`, 'home-currency-note'));
    done.append(
      btn(COPY.change, 'onboarding-edit', undefined, () => {
        model.reset();
        monthDraft = null;
        monthInitial = null;
        monthError = '';
        limitsDraft = null;
        limitsError = '';
        screen = 'source';
        focusAfter = 'onboarding-heading';
        options.onRestart?.();
        render();
      }),
    );
    // Sources that are not built yet live here, not in the first run: a quiet row, its guide behind "How it works".
    const wasOpen = (target.querySelector('[data-testid="source-robinhood"]') as HTMLDetailsElement | null)?.open === true;
    const soon = el('div', 'ob-soon', undefined, 'money-source-more');
    soon.append(el('h3', 'ob-subtitle', COPY.moreSoon));
    const toWallet = btn(COPY.robinhoodToWallet, 'robinhood-to-wallet', undefined, () => {
      // In-app switch only: no link, no app launch, no network. Reopens the first run on the
      // wallet step with the network still unselected.
      model.reset();
      model.setSource('wallet');
      // A Robinhood Wallet address is a new one: the network and address start empty.
      model.setChain(null);
      model.setAddress('');
      address = '';
      monthDraft = null;
      monthInitial = null;
      monthError = '';
      limitsDraft = null;
      limitsError = '';
      errors = {};
      etherfiError = false;
      fromRobinhood = true;
      screen = 'connect';
      focusAfter = 'wallet-handoff';
      options.onRestart?.();
      render();
    });
    const robinhood = guide('source-robinhood', COPY.robinhoodLabel, 'robinhood-guide', COPY.robinhoodGuide, el('p', 'ob-note', COPY.robinhoodStatus, 'robinhood-status'), toWallet);
    robinhood.open = wasOpen;
    soon.append(robinhood);
    done.append(soon);
    target.replaceChildren(done);
  };


  const back = (): void => {
    errors = {};
    etherfiError = false;
    monthError = '';
    if (screen === 'tip') {
      go('limits');
    } else if (screen === 'limits') {
      go('goal');
    } else if (screen === 'goal') {
      model.back();
      go('currency');
    } else if (screen === 'currency') go(needsConnect() ? 'connect' : 'source');
    else if (screen === 'connect') go('source');
    else go('welcome');
  };

  const render = (): void => {
    if (model.step === 'done') {
      host.dataset.step = 'done';
      host.replaceChildren();
      drawn = null;
      renderSummary();
      return;
    }
    host.dataset.step = screen;

    const top = el('div', 'ob-top');
    if (screen !== 'welcome') {
      top.append(btn('Back', 'onboarding-back', 'ob-quiet', back));
      // Visual progress only; the heading already says what this step is. One dot per step of the
      // chosen path (Sample data skips Connect).
      const steps = path();
      const at = steps.indexOf(screen) + 1;
      const dots = el('div', 'ob-dots', undefined, 'onboarding-progress');
      dots.setAttribute('aria-hidden', 'true');
      dots.dataset.total = String(steps.length);
      dots.dataset.at = String(at);
      for (let n = 1; n <= steps.length; n += 1) {
        const d = el('span');
        d.dataset.on = String(n <= at);
        dots.append(d);
      }
      top.append(dots);
    } else {
      top.append(el('span'));
    }
    top.append(btn(COPY.skip, 'onboarding-skip', 'ob-quiet', skip));

    const body =
      screen === 'welcome'
        ? welcome()
        : screen === 'source'
          ? source()
          : screen === 'connect'
            ? connect()
            : screen === 'currency'
              ? currency()
              : screen === 'goal'
                ? goal()
                : screen === 'limits'
                  ? limits()
                  : tip();
    if (drawn !== screen) body.classList.add('ob-enter');
    drawn = screen;
    host.replaceChildren(top, body);
    if (focusAfter) {
      const target =
        (host.querySelector(`[data-testid="${focusAfter}"]`) as HTMLElement | null) ??
        // The control that had focus is gone (Connect after connecting): the step's primary button.
        (host.querySelector('[data-testid="onboarding-next"]') as HTMLElement | null) ??
        (host.querySelector('[data-testid="onboarding-heading"]') as HTMLElement | null);
      target?.focus();
      focusAfter = null;
    }
  };

  const heading = (text: string): HTMLHeadingElement => {
    const h = el('h1', 'ob-title', text, 'onboarding-heading');
    h.tabIndex = -1;
    return h;
  };

  /** The one primary action of a step, pinned to the bottom of the screen. */
  const foot = (...children: HTMLElement[]): HTMLDivElement => {
    const f = el('div', 'ob-foot');
    f.append(...children);
    return f;
  };

  const nextButton = (): HTMLButtonElement => {
    const next = el('button', 'primary', COPY.next, 'onboarding-next');
    next.type = 'submit';
    return next;
  };

  /** A step form: Enter submits it, like its pinned Continue button. */
  const stepForm = (onSubmit: () => void): HTMLFormElement => {
    const f = el('form', 'ob-body', undefined, 'onboarding-form');
    f.noValidate = true;
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      onSubmit();
    });
    return f;
  };

  const welcome = (): HTMLElement => {
    const b = el('div', 'ob-body ob-welcome');
    const lockup = cloneLockup('full', 'ob-lockup');
    const mark = el('div', 'ob-mark');
    if (lockup) mark.append(lockup);
    mark.append(el('span', 'visually-hidden', 'Two Cents'));
    b.append(welcomeBackdrop(), mark, heading(COPY.welcomeTitle), el('p', 'ob-lede', COPY.welcomeBody));
    b.append(foot(btn(COPY.start, 'onboarding-start', 'primary', () => go('source'))));
    return b;
  };

  /** Step: where answers come from. Only the choice; connecting happens on the next step. */
  const source = (): HTMLElement => {
    const f = stepForm(() => {
      errors = {};
      etherfiError = false;
      // Sample data or a wallet means sample balances: drop any ether.fi connection.
      if (model.source !== 'etherfi' && isLive()) live?.disconnect();
      go(needsConnect() ? 'connect' : 'currency');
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
    fs.append(option('source', 'demo', COPY.demoLabel, COPY.demoNote, 'source-demo', model.source === 'demo', pick('demo'), 'Recommended', undefined, 'discretionary'));
    const st = liveStatus();
    const usable = st !== null && (st.phase === 'available' || st.phase === 'connecting' || st.phase === 'connected');
    const etherDetail = !st || st.phase === 'unavailable' ? COPY.etherfiNeedsServer : st.phase === 'checking' ? COPY.etherfiChecking : COPY.etherfiDetail;
    const etherOpt = option('source', 'etherfi', COPY.etherfiLabel, etherDetail, 'source-etherfi', model.source === 'etherfi' && usable, pick('etherfi'), st?.sample ? COPY.etherfiSampleTag : undefined, undefined, 'link');
    if (!usable) {
      (etherOpt.querySelector('input') as HTMLInputElement).disabled = true;
      etherOpt.classList.add('ob-option-soon');
    }
    fs.append(etherOpt);
    fs.append(option('source', 'wallet', COPY.walletLabel, COPY.walletDetail, 'source-wallet', model.source === 'wallet', pick('wallet'), undefined, undefined, 'key'));
    f.append(fs);
    f.append(foot(nextButton()));
    return f;
  };

  /** Step (ether.fi or wallet only): connect ether.fi, or add the wallet address. */
  const connect = (): HTMLElement => {
    if (model.source === 'wallet') {
      const f = stepForm(() => {
        errors = model.validateSource();
        if (Object.keys(errors).length === 0) go('currency');
        else {
          focusAfter = errors.chain ? 'chain-ethereum' : 'wallet-address';
          render();
        }
      });
      f.append(heading(COPY.walletTitle), walletPanel(), foot(nextButton()));
      return f;
    }
    const st = liveStatus();
    const connected = st !== null && st.phase === 'connected' && st.updatedAtIso !== null;
    const f = stepForm(() => {
      etherfiError = false;
      if (!isLive()) {
        etherfiError = true;
        focusAfter = 'etherfi-connect';
        render();
        return;
      }
      go('currency');
    });
    f.append(heading(connected ? COPY.etherfiConnectedTitle : COPY.etherfiTitle));
    if (st === null || st.phase === 'unavailable' || st.phase === 'checking') {
      f.append(el('p', 'ob-note', st?.phase === 'checking' ? COPY.etherfiChecking : COPY.etherfiNeedsServer, 'etherfi-status'));
      f.append(foot(nextButton()));
      return f;
    }
    f.append(etherfiPanel(st, connected));
    if (connected) f.append(foot(nextButton()));
    else {
      const connecting = st.phase === 'connecting';
      const c = btn(connecting ? COPY.etherfiConnecting : st.sample ? COPY.etherfiConnectSample : COPY.etherfiConnect, 'etherfi-connect', 'primary', () => {
        if (liveStatus()?.phase === 'connecting') return;
        etherfiError = false;
        focusAfter = 'etherfi-connect';
        live?.connect();
      });
      // Waiting stays focusable (aria-disabled, not disabled) so focus is not lost while it connects;
      // once connected, focus moves on to Continue.
      if (connecting) c.setAttribute('aria-disabled', 'true');
      f.append(foot(c));
    }
    return f;
  };

  /** Step: the home currency, suggested by a connected source. */
  const currency = (): HTMLElement => {
    const f = stepForm(() => {
      if (model.next()) {
        // Sample data or a wallet means sample balances: drop any ether.fi connection.
        if (model.source !== 'etherfi' && isLive()) live?.disconnect();
        monthDraft = null;
        monthInitial = null;
        monthError = '';
        limitsDraft = null;
        limitsError = '';
        go('goal');
      } else {
        // The wallet draft no longer validates: back to where it is fixed.
        errors = model.validateSource();
        screen = 'connect';
        focusAfter = errors.chain ? 'chain-ethereum' : 'wallet-address';
        render();
      }
    });
    const st = liveStatus();
    const suggested = st?.phase === 'connected' && model.source === 'etherfi' ? suggestedHomeCurrency(st.sourceCurrency) : null;
    const fromSource = suggested !== null && suggested === model.homeCurrency;
    f.append(heading(COPY.currencyTitle), el('p', 'ob-lede', fromSource ? `${COPY.currencyFromSource} ${COPY.currencyBody}` : COPY.currencyBody, 'currency-lede'));
    const cf = el('fieldset', 'ob-group ob-currency', undefined, 'currency-picker');
    cf.append(el('legend', 'visually-hidden', COPY.currencyTitle));
    for (const c of HOME_CURRENCIES) {
      const card = option(
        'home-currency',
        c.id,
        c.label,
        '',
        `currency-${c.id}`,
        model.homeCurrency === c.id,
        () => {
          if (!model.setHomeCurrency(c.id)) return;
          options.onHomeCurrencyChange?.(c.id);
          focusAfter = `currency-${c.id}`;
          render();
        },
        suggested === c.id ? COPY.currencyFromSourceTag : undefined,
        suggested === c.id ? 'currency-from-source' : undefined,
      );
      card.classList.add('ob-option-compact');
      (card.querySelector('input') as HTMLInputElement).disabled = model.homeCurrencyLocked;
      cf.append(card);
    }
    f.append(cf, el('p', 'ob-note', model.homeCurrencyLocked ? COPY.currencyLocked : COPY.currencyNote, 'currency-note'), foot(nextButton()));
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

  const etherfiPanel = (st: LiveSourceStatus, connected: boolean): HTMLElement => {
    const w = el('div', 'ob-panel', undefined, 'etherfi-panel');
    if (!connected) {
      const g = el('div', 'ob-guide', undefined, 'etherfi-guide');
      const ol = el('ol', 'ob-steps');
      for (const t of COPY.etherfiGuide) ol.append(el('li', undefined, t));
      g.append(el('p', 'ob-lede', COPY.etherfiReads, 'etherfi-reads'), ol);
      w.append(g);
    }
    const statusText = connected
      ? `Connected${st.sample ? ' to the sample account' : ''} · Updated ${live?.formatUpdated(st.updatedAtIso ?? '') ?? ''}. Continue to use it.`
      : st.phase === 'connecting'
        ? COPY.etherfiConnecting
        : COPY.etherfiStatus;
    const status = el('p', connected ? 'ob-status' : 'ob-note', statusText, 'etherfi-status');
    status.dataset.state = connected ? 'connected' : st.phase;
    status.setAttribute('aria-live', 'polite');
    // Connected: the status leads. Before that, it sits just above the Connect button.
    const notes = [el('p', 'ob-note', COPY.etherfiStaysConnected, 'etherfi-signin-note')];
    if (st.sample) notes.push(el('p', 'ob-note', COPY.etherfiSampleNote, 'etherfi-sample-note'));
    if (connected) w.append(status, ...notes);
    else w.append(...notes, status);
    const msg = st.message ?? (etherfiError ? COPY.etherfiConnectFirst : '');
    const err = el('p', 'ob-error', msg, 'etherfi-error');
    if (msg) err.setAttribute('role', 'alert');
    w.append(err);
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

  /** A labelled text field whose example is a native placeholder: it disappears as soon as the user types. */
  const field = (label: string, testId: string, placeholder: string, value: string, onInput: (v: string) => void, numeric = false, hint?: string): HTMLLabelElement => {
    const l = el('label', 'pc-field');
    l.append(document.createTextNode(label));
    const i = el('input', undefined, undefined, testId);
    i.type = 'text';
    if (numeric) i.inputMode = 'decimal';
    i.autocomplete = 'off';
    i.setAttribute('placeholder', placeholder);
    i.value = value;
    i.addEventListener('input', () => onInput(i.value));
    l.append(i);
    if (hint) l.append(el('span', 'ob-field-hint', hint));
    return l;
  };

  /** A step's pinned actions: the primary Continue and a quiet, always-available "Not now". */
  const optionalFoot = (skipTestId: string, onSkip: () => void): HTMLDivElement =>
    foot(nextButton(), btn(COPY.notNow, skipTestId, 'ob-quiet ob-notnow', onSkip));

  /** Step: optional savings goal (name, amount) and an optional next payday. Nothing is required. */
  const goal = (): HTMLElement => {
    if (monthDraft === null) {
      monthInitial = options.initialProfile?.() ?? null;
      monthDraft = { paydayDate: '', goalName: '', goalTargetText: '' };
    }
    const draft = monthDraft;
    const f = stepForm(() => {
      if (monthSaving) return;
      monthError = '';
      const payday = draft.paydayDate.trim();
      const goalName = draft.goalName.trim();
      const goalTargetText = draft.goalTargetText.trim();
      const init = monthInitial;
      if (payday === '' && goalName === '' && goalTargetText === '') {
        go('limits');
        return;
      }
      if ((goalName === '') !== (goalTargetText === '')) {
        monthError = 'Enter both a goal name and an amount, or tap Not now.';
        focusAfter = goalName === '' ? 'ob-goal-name' : 'ob-goal-target';
        render();
        return;
      }
      if (payday !== '' && init?.todayDate && payday <= init.todayDate) {
        monthError = 'Choose a payday after today.';
        focusAfter = 'ob-payday';
        render();
        return;
      }
      if (!options.onPaydayGoal) {
        go('limits');
        return;
      }
      monthSaving = true;
      void options
        .onPaydayGoal({ paydayDate: payday, goalName, goalTargetText })
        .then((err) => {
          monthSaving = false;
          if (err) {
            monthError = err;
            focusAfter = 'ob-goal-name';
            render();
            return;
          }
          go('limits');
        });
    });

    const fields = el('div', 'ob-month-fields');
    fields.append(
      field('Goal name', 'ob-goal-name', COPY.goalNamePlaceholder, draft.goalName, (v) => (draft.goalName = v)),
      field(`Amount (${CURRENCY_SYMBOLS[model.homeCurrency]})`, 'ob-goal-target', COPY.goalAmountPlaceholder, draft.goalTargetText, (v) => (draft.goalTargetText = v), true),
    );
    const paydayLabel = el('label', 'pc-field');
    paydayLabel.append(document.createTextNode('Next payday (optional)'));
    const paydayInput = el('input', undefined, undefined, 'ob-payday');
    paydayInput.type = 'date';
    paydayInput.value = draft.paydayDate;
    paydayInput.addEventListener('input', () => {
      draft.paydayDate = paydayInput.value;
    });
    paydayLabel.append(paydayInput);
    fields.append(paydayLabel);

    const errEl = el('p', 'ob-error', monthError, 'ob-month-error');
    if (monthError) errEl.setAttribute('role', 'alert');

    f.append(heading(COPY.goalTitle), el('p', 'ob-lede', COPY.goalBody), fields, errEl, optionalFoot('onboarding-goal-skip', () => go('limits')));
    return f;
  };

  const limitPlaceholder = (id: string): string =>
    id === 'groceries'
      ? COPY.limitPlaceholderGroceries
      : id === 'dining'
        ? COPY.limitPlaceholderDining
        : id === 'transport'
          ? COPY.limitPlaceholderTransport
          : id === 'entertainment'
            ? COPY.limitPlaceholderEntertainment
            : id === 'shopping'
              ? COPY.limitPlaceholderShopping
              : COPY.limitPlaceholder;

  /** Step: optional monthly limits for a few common categories. Nothing is required. */
  const limits = (): HTMLElement => {
    if (limitsDraft === null) {
      limitsInitial = options.initialLimits?.() ?? [];
      limitsDraft = {};
    }
    const draft = limitsDraft;
    const rows = limitsInitial;
    const f = stepForm(() => {
      if (monthSaving) return;
      limitsError = '';
      const entries = rows.filter((r) => (draft[r.categoryId] ?? '').trim() !== '').map((r) => ({ categoryId: r.categoryId, label: r.label, limitText: (draft[r.categoryId] ?? '').trim() }));
      if (entries.length === 0 || !options.onLimits) {
        go('tip');
        return;
      }
      monthSaving = true;
      void options.onLimits(entries).then((err) => {
        monthSaving = false;
        if (err) {
          limitsError = err;
          focusAfter = 'ob-limits-error';
          render();
          return;
        }
        go('tip');
      });
    });
    const fields = el('div', 'ob-month-fields', undefined, 'ob-limits-fields');
    for (const r of rows) {
      fields.append(
        field(`${r.label} (${CURRENCY_SYMBOLS[model.homeCurrency]} a month)`, `ob-limit-${r.categoryId}`, limitPlaceholder(r.categoryId), draft[r.categoryId] ?? '', (v) => (draft[r.categoryId] = v), true),
      );
    }
    const errEl = el('p', 'ob-error', limitsError, 'ob-limits-error');
    errEl.tabIndex = -1;
    if (limitsError) errEl.setAttribute('role', 'alert');
    f.append(heading(COPY.limitsTitle), el('p', 'ob-lede', COPY.limitsBody), fields, errEl, optionalFoot('onboarding-limits-skip', () => go('tip')));
    return f;
  };

  const tip = (): HTMLElement => {
    const b = el('div', 'ob-body ob-tip');
    const quote = el('p', 'ob-quote', COPY.tipExample);
    b.append(
      heading(COPY.tipTitle),
      el('p', 'ob-lede', COPY.tipBody),
      quote,
      el('p', 'ob-note', COPY.tipAfter),
      el('p', 'ob-note', 'You can set your payday and goal on Home.'),
    );
    b.append(
      foot(
        btn(COPY.finish, 'onboarding-finish', 'primary', () => {
          model.continueWithoutAi();
          finish();
        }),
      ),
    );
    return b;
  };

  render();
  live?.onChange(() => {
    // A connected account suggests its own currency until the person picks one.
    const st = liveStatus();
    if (st?.phase === 'connected' && model.suggestHomeCurrency(suggestedHomeCurrency(st.sourceCurrency))) {
      options.onHomeCurrencyChange?.(model.homeCurrency);
    }
    if (model.step === 'done') {
      renderSummary();
      return;
    }
    if (model.step !== 1 || screen === 'welcome' || screen === 'tip') return;
    // Keep the focused control focused across the redraw.
    const active = document.activeElement;
    if (focusAfter === null && active instanceof HTMLElement && host.contains(active) && active.dataset.testid) focusAfter = active.dataset.testid;
    render();
  });
}
