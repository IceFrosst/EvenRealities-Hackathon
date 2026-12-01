import { chainIcon } from './chainIcons.ts';
import { cloneLockup } from '../app/brand.ts';
import { SPENDING_NOTE_MAX, SPENDING_NOTE_PRIVACY, type SpendingNoteHooks } from '../app/spendingNote.ts';
import type { GoalSaveError, OnboardingGoalDefaults, OnboardingGoalRow, OnboardingPaydayGoalInput } from './goals.ts';
import { CHAINS, COPY, HOME_CURRENCIES, OnboardingModel, chainById, suggestedHomeCurrency, type SourceChoice } from './model.ts';
import { CURRENCY_SYMBOLS, type SupportedCurrency } from '../contracts/money.ts';
import { neutralBadge, type IconName } from '../phone/icons.ts';
import type { LiveSourceStatus, LiveSourceUi } from '../sources/moneySource.ts';
import type { ExchangeStatus, ExchangeUi } from '../sources/exchangeSource.ts';
import { BYBIT_KEY_RE, BYBIT_SECRET_RE, parseExchangeCredential, type ExchangeCredential, type ExchangeProvider } from '../app/exchangeKeys.ts';
import { PLAN_COPY, describePlan, planIsUsable, priceText, type PlanHooks } from '../app/plan.ts';
import { BYOK_COPY, BYOK_PROVIDER_IDS, BYOK_PROVIDER_LABEL, isByokKey, isByokProvider, type ByokHooks, type ByokProviderId } from '../app/byok.ts';
import { BETA_NOTE, EXCHANGE_COPY, PROVIDER_CHOICES, PROVIDER_COPY, isExchangeChoice, isProviderChoice, providerName } from './exchangeCopy.ts';
import { storedCopy, type StoredCopy } from '../app/storageCopy.ts';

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
  readonly wallet?: { connect(chain: import('./model.ts').ChainId, address: string): Promise<boolean>; disconnect(): void; onChange(fn: () => void): () => void; message(): string };
  /** The Bitpanda Card / Coinbase / Bybit Card connection (absent: those are not offered). */
  readonly exchange?: ExchangeUi;
  /** Open on the Connect step (returning from ether.fi) instead of Welcome. */
  readonly startAtSource?: boolean;
  /** The finished setup changed (finished, skipped, or the source was disconnected): remember it. */
  readonly onSetupChange?: () => void | Promise<void>;
  /** The home currency was picked or suggested by a connected source: apply it to the session. */
  readonly onHomeCurrencyChange?: (currency: SupportedCurrency) => void;
  /** The person explicitly picked a home currency (even if it matches the default EUR). */
  readonly onHomeCurrencyChosen?: () => void;
  /** Goals this step saved earlier, to fill the rows again instead of making copies. */
  readonly initialGoals?: () => OnboardingGoalDefaults;
  /** Category rows for the Limits step (a few common categories, each with its current limit text if any). */
  readonly initialLimits?: () => readonly OnboardingLimitRow[];
  /** Saves the filled limits via the phone controller; returns an error message or null on success. */
  readonly onLimits?: (inputs: readonly OnboardingLimitInput[]) => Promise<string | null>;
  readonly spendingNote?: SpendingNoteHooks;
  /** Saves the optional payday and every goal row as one validated batch; null on success. */
  readonly onPaydayGoal?: (input: OnboardingPaydayGoalInput) => GoalSaveError | null;
  /**
   * The mandatory final step, "How should Two Cents think?": the Two Cents plan (hosted trial) or the
   * person's own AI key saved encrypted on this phone.
   */
  readonly plan?: PlanHooks;
  /** Saves and reads the person's own AI key inline on the final onboarding step. */
  readonly byok?: ByokHooks;
  /** Open on the plan step (returning from a canceled checkout). */
  readonly startAtPlan?: boolean;
  /**
   * True when the saved document lives in the Even app's storage (package build): the sentences that say a key is kept
   * "encrypted" then say "Saved in the Even app on this phone" instead (src/app/storageCopy.ts).
   */
  readonly storedInEvenApp?: () => boolean;
}

/**
 * What the app can ask of the mounted first run. Used by the Even Hub package build, where starting the plan does not
 * leave the page: the website gets the same two results by reloading (on the app, or back on the plan step).
 */
export interface OnboardingMount {
  /** The plan started while the plan step was showing: finish the first run exactly as "Finish" does. */
  planStarted(): void;
  /** A checkout started from the plan step ended without a plan: show the plan step again. */
  reopenPlan(): void;
}

/** The first-run screens, in order. Connect appears only for crypto card/exchange or a wallet; plan is always last. */
type GoalDraftRow = { -readonly [K in keyof OnboardingGoalRow]: OnboardingGoalRow[K] };
type Screen = 'welcome' | 'currency' | 'goal' | 'limits' | 'source' | 'provider' | 'connect' | 'plan';

/**
 * Mounts the stepped full-screen first run, one decision per screen: Welcome -> Home currency ->
 * Goal -> Limits -> Money source -> Connect (ether.fi, exchange or wallet only) -> glasses tip ->
 * Two Cents plan / AI key (mandatory), with Back on every step after Welcome, Skip on earlier steps
 * jumping to the final plan/AI-key step, and one primary button pinned at the bottom.
 */
export function mountOnboarding(host: HTMLElement, model: OnboardingModel = new OnboardingModel(), options: OnboardingOptions = {}): OnboardingMount {
  host.classList.add('onboarding');
  host.dataset.testid = 'onboarding';
  host.setAttribute('role', 'region');
  host.setAttribute('aria-label', 'Set up Two Cents');
  const live = options.live;
  /** Where a saved key lives: the encrypted browser store, or (package build) the Even app's storage. */
  const keyCopy = (): StoredCopy => storedCopy(options.storedInEvenApp?.() === true);
  const liveStatus = (): LiveSourceStatus | null => (live ? live.status() : null);
  const isLive = (): boolean => liveStatus()?.phase === 'connected';
  const exchange = options.exchange;
  const xStatus = (): ExchangeStatus | null => (exchange ? exchange.status() : null);
  /** The "Crypto card or exchange" group: ether.fi, Bitpanda Card, Coinbase, Bybit Card (or none picked yet). */
  const inGroup = (): boolean => model.source === 'exchange' || model.source === 'etherfi' || isExchangeChoice(model.source);
  const xConnectedNow = (): boolean => {
    const x = xStatus();
    return x !== null && x.phase === 'connected' && x.provider === model.source;
  };
  const needsConnect = (): boolean => model.source === 'wallet' || inGroup();
  /** The steps after Welcome for the chosen source (the progress shows exactly these). */
  const path = (): Screen[] =>
    inGroup()
      ? ['currency', 'goal', 'limits', 'source', 'provider', 'connect', 'plan']
      : model.source === 'wallet'
        ? ['currency', 'goal', 'limits', 'source', 'connect', 'plan']
        : ['currency', 'goal', 'limits', 'source', 'plan'];
  /** What the Connect step asks for while no key is saved: held in memory only, wiped on success, Back and Skip. */
  const draft: { apiKey: string; apiSecret: string; keyName: string; pem: string; region: 'eu' | 'global' | null } = { apiKey: '', apiSecret: '', keyName: '', pem: '', region: null };
  const clearDraft = (): void => {
    draft.apiKey = draft.apiSecret = draft.keyName = draft.pem = '';
    draft.region = null;
  };
  /** After an attempt only the secrets are wiped; the region and the key name (not secrets) stay for a retry. */
  const wipeSecrets = (): void => {
    draft.apiKey = draft.apiSecret = draft.pem = '';
  };
  let exchangeError: string | null = null;
  let providerError = false;
  /** The connected provider other than the chosen one is dropped (one money source at a time). */
  const dropOtherSources = (): void => {
    if (model.source !== 'wallet') options.wallet?.disconnect();
    if (model.source !== 'etherfi') live?.disconnect();
    const x = xStatus();
    if (x !== null && x.provider !== null && x.provider !== model.source) void exchange?.disconnect();
  };
  // Returning from ether.fi lands back on its Connect step.
  let screen: Screen = options.startAtPlan ? 'plan' : options.startAtSource ? (needsConnect() ? 'connect' : 'source') : 'welcome';
  let errors: { chain?: string; address?: string } = {};
  let address = '';
  let walletBusy = false;
  let chainPicker = false;
  let monthDraft: { paydayDate: string; goals: GoalDraftRow[] } | null = null;
  let goalRowSeq = 0;
  let limitsOn = false;
  let monthError = '';
  let limitsDraft: Record<string, string> | null = null;
  let limitsInitial: readonly OnboardingLimitRow[] = [];
  let limitsError = '';
  let monthSaving = false;
  let spendingNoteDraft: string | null = null;
  let ownKeyOpen = false;
  let ownKeyProvider: ByokProviderId = 'openai';
  let ownKeyValue = '';
  let ownKeyError = '';
  let ownKeySaving = false;
  const clearOwnKey = (): void => {
    ownKeyOpen = false;
    ownKeyValue = '';
    ownKeyError = '';
    ownKeySaving = false;
  };
  let focusAfter: string | null = options.startAtSource ? 'onboarding-heading' : null;
  /** The screen drawn last: a new screen gets the (motion-safe) step transition, a redraw does not. */
  let drawn: Screen | null = null;
  /** True after the Settings Robinhood guide handoff; only changes guidance text. */
  let fromRobinhood = false;
  let etherfiError = false;

  const finish = (): void => {
    clearOwnKey();
    screen = 'source';
    render();
    options.onSetupChange?.();
    options.onFinish?.();
  };

  const skip = (): void => {
    if (screen === 'plan') return;
    // Earlier steps reset to Sample data and jump to the final plan/AI-key choice. On the glasses tip,
    // Skip keeps the chosen source and draft and moves directly to that final step.
    if (model.step !== 2) {
      options.wallet?.disconnect();
      model.skipToPlan();
      address = '';
      clearDraft();
      // Skipping means sample data: a connection made on the way is dropped.
      if (isLive()) live?.disconnect();
      if (xStatus()?.saved) void exchange?.disconnect();
    }
    errors = {};
    fromRobinhood = false;
    clearOwnKey();
    go('plan');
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
    const xs = xStatus();
    const xProv: ExchangeProvider | null = !model.skipped && isExchangeChoice(model.source) ? model.source : null;
    const xConnected = xProv !== null && xs !== null && xs.phase === 'connected' && xs.provider === xProv && xs.updatedAtIso !== null;
    const xUpdated = xConnected && exchange && xs?.updatedAtIso ? exchange.formatUpdated(xs.updatedAtIso) : '';
    const xWaiting = xProv !== null && !xConnected && exchange !== undefined;
    options.onSummary?.(
      xConnected && xProv
        ? `${providerName(xProv)} · Updated ${xUpdated}`
        : xWaiting && xProv
          ? `Sample data · reconnect ${providerName(xProv)}`
          : connected
            ? `${st?.sample ? 'Sample ether.fi' : 'ether.fi'} · Updated ${updated}`
            : reconnectNeeded
              ? 'Sample data · reconnect ether.fi'
              : wallet && chain
                ? `Wallet · ${chain.label}`
                : 'Sample data',
    );
    if (!target) return;
    const done = el('div', 'ob-summary', undefined, 'onboarding-done');
    const waiting = !connected && !model.skipped && model.source === 'etherfi' && live !== undefined;
    if (xConnected && xs && exchange && xProv) {
      const sum = el('p', 'ob-summary-text', `${providerName(xProv)} · Updated ${xUpdated}`, 'onboarding-summary');
      sum.tabIndex = -1;
      done.append(sum);
      if (xs.masked) done.append(el('p', 'ob-summary-meta', `${xs.masked} · ${keyCopy().exchangeMaskedNote}`, 'exchange-masked'));
      done.append(el('p', 'ob-summary-meta', EXCHANGE_COPY.balanceNote, 'exchange-summary-note'));
      if (xs.notCounted.length > 0) done.append(el('p', 'ob-summary-meta', `Not counted: ${xs.notCounted.join(', ')}.`, 'exchange-not-counted'));
      const spendingText = xs.spending === 'ready' ? EXCHANGE_COPY.spendingNote : xs.spending === 'loading' ? 'Loading card spending…' : xs.spendingMessage;
      if (spendingText) done.append(el('p', 'ob-summary-meta', spendingText, 'exchange-spending-note'));
      if (PROVIDER_COPY[xProv].beta) done.append(el('p', 'ob-summary-meta', BETA_NOTE, 'exchange-beta'));
      if (xs.message) {
        const m = el('p', 'ob-error', xs.message, 'exchange-error');
        m.setAttribute('role', 'alert');
        done.append(m);
      }
      const row = el('div', 'ob-actions');
      const refresh = btn(xs.refreshing ? 'Refreshing…' : 'Refresh', 'exchange-refresh', undefined, () => exchange.refresh());
      refresh.disabled = xs.refreshing;
      row.append(
        refresh,
        btn('Disconnect', 'exchange-disconnect', undefined, () => {
          // Disconnecting deletes the saved key and goes back to sample data, and that choice is remembered.
          const previous = model.source;
          model.setSource('demo');
          void exchange.disconnect().then((ok) => {
            if (ok) options.onSetupChange?.();
            else {
              model.setSource(previous);
              renderSummary();
            }
          });
        }),
      );
      done.append(row, el('p', 'ob-summary-meta', EXCHANGE_COPY.signingNote, 'exchange-disconnect-note'));
    } else if (xWaiting && xProv && exchange) {
      const name = providerName(xProv);
      const sum = el('p', 'ob-summary-text', EXCHANGE_COPY.reconnectSummary(name), 'onboarding-summary');
      sum.tabIndex = -1;
      done.append(sum);
      if (xs?.message) {
        const m = el('p', 'ob-error', xs.message, 'exchange-error');
        m.setAttribute('role', 'alert');
        done.append(m);
      }
      // A key that is still saved (a temporary failure) can simply be tried again; otherwise connect again.
      const again = xs?.saved === true;
      const reconnect = btn(xs?.phase === 'connecting' ? EXCHANGE_COPY.connecting : again ? EXCHANGE_COPY.tryAgain : EXCHANGE_COPY.reconnect(name), 'exchange-reconnect', 'primary', () => {
        if (again) void exchange.resume();
        else {
          options.wallet?.disconnect();
        model.reset();
          screen = 'connect';
          focusAfter = 'onboarding-heading';
          options.onRestart?.();
          render();
        }
      });
      reconnect.disabled = xs?.phase === 'connecting';
      done.append(reconnect);
    } else if (connected && st && live) {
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
      const summary = el('p', 'ob-summary-text', wallet ? `Wallet · ${chain?.label ?? 'Choose a chain'}` : model.skipped ? COPY.skipped : COPY.summaryDemo, 'onboarding-summary');
      summary.tabIndex = -1;
      done.append(summary);
    }
    if (wallet) {
      done.append(btn('Reconnect / retry', 'wallet-retry', undefined, () => { model.back(); model.back(); screen = 'connect'; options.onRestart?.(); render(); }));
      done.append(
        el(
          'p',
          'ob-summary-meta',
          options.wallet?.message() ?? 'Reconnect your wallet for this session.',
          'onboarding-draft',
        ),
      );
    }
    done.append(el('p', 'ob-summary-meta', `Home currency: ${model.homeCurrency}. To change it, use Reset app data in Settings.`, 'home-currency-note'));
    done.append(
      btn(COPY.change, 'onboarding-edit', undefined, () => {
        options.wallet?.disconnect();
        model.reset();
        clearOwnKey();
        monthDraft = null;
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
      options.wallet?.disconnect();
        model.reset();
      clearOwnKey();
      model.setSource('wallet');
      // A Robinhood Wallet address is a new one: the network and address start empty.
      model.setChain(null);
      model.setAddress('');
      address = '';
      monthDraft = null;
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
    exchangeError = null;
    providerError = false;
    ownKeyError = '';
    clearDraft();
    if (screen === 'plan') {
      model.back();
      go(needsConnect() ? 'connect' : 'source');
    } else if (screen === 'connect') go(inGroup() ? 'provider' : 'source');
    else if (screen === 'provider') go('source');
    else if (screen === 'source') go('limits');
    else if (screen === 'limits') go('goal');
    else if (screen === 'goal') go('currency');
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
    if (screen !== 'plan') top.append(btn(COPY.skip, 'onboarding-skip', 'ob-quiet', skip));
    else top.append(el('span', 'ob-top-spacer'));

    const body =
      screen === 'welcome'
        ? welcome()
        : screen === 'source'
          ? source()
          : screen === 'provider'
            ? provider()
            : screen === 'connect'
            ? connect()
            : screen === 'currency'
              ? currency()
              : screen === 'goal'
                ? goal()
                : screen === 'limits'
                  ? limits()
                  : screen === 'plan'
                    ? planStep()
                    : planStep();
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
    b.append(foot(btn(COPY.start, 'onboarding-start', 'primary', () => go('currency'))));
    return b;
  };

  /** Step: where answers come from. Only the choice; connecting happens on the next step. */
  const source = (): HTMLElement => {
    const f = stepForm(() => {
      errors = {};
      etherfiError = false;
      // Sample data or a wallet means sample balances: drop any connection (ether.fi or exchange).
      if (!inGroup()) dropOtherSources();
      if (inGroup()) go('provider');
      else if (model.source === 'wallet') go('connect');
      else if (model.next()) go('plan');
    });
    f.append(heading(COPY.sourceTitle));
    const fs = el('fieldset', 'ob-group');
    fs.append(el('legend', 'visually-hidden', 'Money source'));
    const pick = (s: SourceChoice) => (): void => {
      // The group card keeps a provider that is already chosen; otherwise the next step asks.
      if (s !== 'wallet') options.wallet?.disconnect();
      model.setSource(s === 'exchange' && inGroup() ? model.source : s);
      errors = {};
      etherfiError = false;
      fromRobinhood = false;
      focusAfter = `source-${s}`;
      render();
    };
    fs.append(option('source', 'demo', COPY.demoLabel, COPY.demoNote, 'source-demo', model.source === 'demo', pick('demo'), 'Recommended', undefined, 'discretionary'));
    // One card for the four crypto card / exchange options: the next step picks one.
    fs.append(option('source', 'exchange', EXCHANGE_COPY.groupLabel, EXCHANGE_COPY.groupDetail, 'source-exchange', inGroup(), pick('exchange'), undefined, undefined, 'link'));
    fs.append(option('source', 'wallet', COPY.walletLabel, COPY.walletDetail, 'source-wallet', model.source === 'wallet', pick('wallet'), undefined, undefined, 'key'));
    f.append(fs);
    f.append(foot(nextButton()));
    return f;
  };

  /** Step (crypto card or exchange only): which one. */
  const provider = (): HTMLElement => {
    const f = stepForm(() => {
      if (!isProviderPicked()) {
        providerError = true;
        focusAfter = 'provider-etherfi';
        render();
        return;
      }
      providerError = false;
      dropOtherSources();
      go('connect');
    });
    f.append(heading(EXCHANGE_COPY.providerTitle));
    const fs = el('fieldset', 'ob-group');
    fs.append(el('legend', 'visually-hidden', EXCHANGE_COPY.groupLabel));
    const st = liveStatus();
    const etherUsable = st !== null && (st.phase === 'available' || st.phase === 'connecting' || st.phase === 'connected');
    for (const id of PROVIDER_CHOICES) {
      const c = PROVIDER_COPY[id];
      const detail = id === 'etherfi' ? (!st || st.phase === 'unavailable' ? COPY.etherfiNeedsServer : st.phase === 'checking' ? COPY.etherfiChecking : c.detail) : c.detail;
      const tag = id === 'etherfi' ? (st?.sample ? COPY.etherfiSampleTag : undefined) : c.beta ? 'Beta' : undefined;
      const opt = option('provider', id, c.label, detail, `provider-${id}`, model.source === id && (id !== 'etherfi' || etherUsable), () => {
        model.setSource(id);
        providerError = false;
        focusAfter = `provider-${id}`;
        render();
      }, tag);
      const unavailable = id === 'etherfi' ? !etherUsable : exchange === undefined;
      if (unavailable) {
        (opt.querySelector('input') as HTMLInputElement).disabled = true;
        opt.classList.add('ob-option-soon');
      }
      fs.append(opt);
    }
    f.append(fs);
    if (providerError) {
      const e = el('p', 'ob-error', EXCHANGE_COPY.providerRequired, 'provider-error');
      e.setAttribute('role', 'alert');
      f.append(e);
    }
    f.append(el('p', 'ob-note', EXCHANGE_COPY.providerNote, 'provider-note'), foot(nextButton()));
    return f;
  };

  const isProviderPicked = (): boolean => isProviderChoice(model.source);

  /** Step (crypto card, exchange or wallet): connect the provider, or add the wallet address. */
  const connect = (): HTMLElement => {
    if (isExchangeChoice(model.source) && exchange) return exchangeStep(model.source);
    if (model.source === 'wallet') {
      const f = stepForm(() => {
        if (walletBusy) return;
        errors = model.validateSource();
        if (Object.keys(errors).length) { focusAfter = errors.chain ? 'choose-chain' : 'wallet-address'; render(); return; }
        walletBusy = true;
        render();
        void (async () => {
          const ok = await options.wallet?.connect(model.chain!, address);
          walletBusy = false;
          if (ok && model.source === 'wallet' && model.next()) go('plan');
          else { focusAfter = 'wallet-status'; render(); }
        })();
      });
      const next = nextButton();
      next.disabled = walletBusy;
      f.append(heading(COPY.walletTitle), walletPanel(), foot(next));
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
      if (model.next()) go('plan');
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
      monthError = '';
      limitsDraft = null;
      limitsError = '';
      go('goal');
    });
    const st = liveStatus();
    const xs = xStatus();
    const suggested =
      st?.phase === 'connected' && model.source === 'etherfi'
        ? suggestedHomeCurrency(st.sourceCurrency)
        : xs !== null && xs.phase === 'connected' && xs.provider === model.source && isExchangeChoice(model.source)
          ? suggestedHomeCurrency(xs.sourceCurrency)
          : null;
    const srcName = isExchangeChoice(model.source) ? providerName(model.source) : 'ether.fi';
    const fromSource = suggested !== null && suggested === model.homeCurrency;
    f.append(heading(COPY.currencyTitle), el('p', 'ob-lede', fromSource ? `Picked from your ${srcName} account. ${COPY.currencyBody}` : COPY.currencyBody, 'currency-lede'));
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
          options.onHomeCurrencyChosen?.();
          focusAfter = `currency-${c.id}`;
          render();
        },
        suggested === c.id ? `From ${srcName}` : undefined,
        suggested === c.id ? 'currency-from-source' : undefined,
      );
      card.classList.add('ob-option-compact');
      const input = card.querySelector('input') as HTMLInputElement;
      input.disabled = model.homeCurrencyLocked;
      input.addEventListener('click', () => {
        if (model.homeCurrency === c.id && model.setHomeCurrency(c.id)) options.onHomeCurrencyChosen?.();
      });
      cf.append(card);
    }
    f.append(cf, ...(model.homeCurrencyLocked ? [el('p', 'ob-note', COPY.currencyLocked, 'currency-note')] : []), foot(nextButton()));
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

  /** One labelled input; the typed value lives in `draft` only until the key is saved. */
  const keyField = (id: string, label: string, testId: string, kind: 'password' | 'text' | 'pem', get: () => string, set: (v: string) => void, hint?: string): HTMLElement => {
    const w = el('div', 'ob-field');
    const lab = el('label', 'ob-legend', label);
    lab.htmlFor = id;
    const inp = kind === 'pem' ? el('textarea', 'ob-secret', undefined, testId) : el('input', kind === 'password' ? 'ob-secret' : undefined, undefined, testId);
    inp.id = id;
    if (inp instanceof HTMLInputElement) inp.type = kind === 'password' ? 'password' : 'text';
    if (inp instanceof HTMLTextAreaElement) inp.rows = 4;
    inp.value = get();
    inp.setAttribute('autocomplete', kind === 'text' ? 'off' : 'new-password');
    inp.setAttribute('autocapitalize', 'none');
    inp.setAttribute('autocorrect', 'off');
    inp.spellcheck = false;
    inp.addEventListener('input', () => {
      set(inp.value);
      exchangeError = null;
    });
    w.append(lab, inp);
    if (hint) w.append(el('p', 'ob-note', hint));
    return w;
  };

  const exchangeStep = (p: ExchangeProvider): HTMLElement => {
    const copy = PROVIDER_COPY[p];
    const x = xStatus();
    const connected = x !== null && x.phase === 'connected' && x.provider === p && x.updatedAtIso !== null;
    const connecting = x !== null && x.phase === 'connecting';
    const f = stepForm(() => {
      if (connected) {
        if (model.next()) go('plan');
        return;
      }
      if (connecting) return;
      const cred = assembleCredential(p);
      if (typeof cred === 'string') {
        exchangeError = cred;
        focusAfter = 'exchange-connect';
        render();
        return;
      }
      exchangeError = null;
      focusAfter = 'exchange-connect';
      // The values are wiped as soon as they are handed over; they are never put back into the page.
      const handed = cred;
      wipeSecrets();
      void exchange!.connect(handed);
    });
    f.append(heading(connected ? `${copy.label} is connected` : `Connect ${copy.label}`));
    const w = el('div', 'ob-panel', undefined, 'exchange-panel');
    w.dataset.provider = p;
    if (copy.beta) w.append(el('p', 'ob-note ob-beta', BETA_NOTE, 'exchange-beta'));
    if (!connected) {
      const g = el('div', 'ob-guide', undefined, 'exchange-guide');
      const ol = el('ol', 'ob-steps');
      for (const t of copy.steps) ol.append(el('li', undefined, t));
      g.append(el('p', 'ob-lede', copy.reads, 'exchange-reads'), ol);
      w.append(g);
      if (p === 'bitpanda') w.append(keyField('ob-x-key', EXCHANGE_COPY.apiKey, 'exchange-field-apikey', 'password', () => draft.apiKey, (v) => (draft.apiKey = v)));
      if (p === 'coinbase') {
        w.append(
          keyField('ob-x-name', EXCHANGE_COPY.keyName, 'exchange-field-keyname', 'text', () => draft.keyName, (v) => (draft.keyName = v), EXCHANGE_COPY.keyNameHint),
          keyField('ob-x-pem', EXCHANGE_COPY.privateKey, 'exchange-field-pem', 'pem', () => draft.pem, (v) => (draft.pem = v), EXCHANGE_COPY.privateKeyHint),
        );
      }
      if (p === 'bybit') {
        const rf = el('fieldset', 'ob-group ob-region', undefined, 'exchange-region');
        rf.append(el('legend', 'ob-legend', EXCHANGE_COPY.regionLabel));
        for (const [id, text] of [['eu', EXCHANGE_COPY.regionEu], ['global', EXCHANGE_COPY.regionGlobal]] as const) {
          const l = el('label', 'ob-choice');
          const i = el('input');
          i.type = 'radio';
          i.name = 'bybit-region';
          i.value = id;
          i.checked = draft.region === id;
          i.dataset.testid = `exchange-region-${id}`;
          i.addEventListener('change', () => {
            draft.region = id;
            exchangeError = null;
          });
          l.append(i, el('span', 'ob-chain-name', text));
          rf.append(l);
        }
        w.append(
          rf,
          el('p', 'ob-note', EXCHANGE_COPY.bybitEuNote, 'exchange-bybit-note'),
          keyField('ob-x-key', EXCHANGE_COPY.apiKey, 'exchange-field-apikey', 'password', () => draft.apiKey, (v) => (draft.apiKey = v)),
          keyField('ob-x-secret', EXCHANGE_COPY.apiSecret, 'exchange-field-secret', 'password', () => draft.apiSecret, (v) => (draft.apiSecret = v)),
        );
      }
      w.append(el('p', 'ob-note', keyCopy().exchangeStoredNote, 'exchange-stored-note'));
    }
    const statusText = connected
      ? `Connected · ${x?.masked ?? ''} · Updated ${exchange?.formatUpdated(x?.updatedAtIso ?? '') ?? ''}. Continue to use it.`
      : connecting
        ? EXCHANGE_COPY.connecting
        : EXCHANGE_COPY.statusIdle;
    const status = el('p', connected ? 'ob-status' : 'ob-note', statusText, 'exchange-status');
    status.dataset.state = connected ? 'connected' : connecting ? 'connecting' : 'idle';
    status.setAttribute('aria-live', 'polite');
    if (connected) w.prepend(status);
    else w.append(status);
    const msg = (connecting ? null : x?.message) ?? exchangeError ?? '';
    const err = el('p', 'ob-error', msg, 'exchange-error');
    if (msg) err.setAttribute('role', 'alert');
    w.append(err);
    f.append(w);
    if (connected) f.append(foot(nextButton()));
    else {
      const c = el('button', 'primary', connecting ? EXCHANGE_COPY.connecting : EXCHANGE_COPY.connect, 'exchange-connect');
      c.type = 'submit';
      if (connecting) c.setAttribute('aria-disabled', 'true');
      f.append(foot(c));
    }
    return f;
  };

  /** Typed fields -> a credential, or one plain sentence saying what is missing. Never echoes input. */
  const assembleCredential = (p: ExchangeProvider): ExchangeCredential | string => {
    if (p === 'bybit' && draft.region === null) return EXCHANGE_COPY.regionRequired;
    const fields = p === 'bitpanda' ? [draft.apiKey] : p === 'coinbase' ? [draft.keyName, draft.pem] : [draft.apiKey, draft.apiSecret];
    if (fields.some((v) => v.trim() === '')) return EXCHANGE_COPY.fieldsMissing;
    const raw =
      p === 'bitpanda'
        ? { provider: p, apiKey: draft.apiKey.trim() }
        : p === 'coinbase'
          ? { provider: p, keyName: draft.keyName.trim(), privateKeyPem: draft.pem }
          : { provider: p, apiKey: draft.apiKey.trim(), apiSecret: draft.apiSecret.trim(), region: draft.region };
    const cred = parseExchangeCredential(raw);
    if (cred) return cred;
    if (p === 'bybit' && (!BYBIT_KEY_RE.test(draft.apiKey.trim()) || !BYBIT_SECRET_RE.test(draft.apiSecret.trim()))) return 'That key or secret does not look right. Check you pasted all of it.';
    return 'That key does not look right. Check you pasted all of it.';
  };

  const walletPanel = (): HTMLElement => {
    const w = el('div', 'ob-panel', undefined, 'wallet-draft');
    if (fromRobinhood) {
      const h = el('p', 'ob-note ob-handoff', COPY.robinhoodHandoff, 'wallet-handoff');
      h.tabIndex = -1;
      w.append(h);
    }
    w.append(el('p', 'ob-note', COPY.walletIntro));
    const chosen = chainById(model.chain);
    const choose = btn(chosen?.label ?? 'Choose a chain', 'choose-chain', undefined, () => { chainPicker = true; render(); });
    choose.disabled = walletBusy;
    choose.setAttribute('aria-haspopup', 'dialog');
    if (chosen) choose.prepend(chainIcon(chosen.id));
    choose.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:10px';
    w.append(choose);
    if (chainPicker) {
      const sheet = document.createElement('dialog');
      sheet.setAttribute('aria-label', 'Choose a chain');
      sheet.style.cssText = 'width:min(420px,calc(100vw - 32px));border:1px solid #999;border-radius:20px;padding:20px;max-height:85vh;overflow:auto';
      for (const c of CHAINS) {
        const item = btn(c.label, `chain-${c.id}`, undefined, () => {
          options.wallet?.disconnect();
          model.setChain(c.id); chainPicker = false; focusAfter = 'choose-chain'; render();
        });
        item.prepend(chainIcon(c.id));
        item.style.cssText = 'display:flex;align-items:center;gap:12px;width:100%;margin:4px 0;text-align:left';
        sheet.append(item);
      }
      sheet.append(btn('Close', 'chain-close', undefined, () => { chainPicker = false; focusAfter = 'choose-chain'; render(); }));
      sheet.addEventListener('cancel', event => { event.preventDefault(); chainPicker = false; focusAfter = 'choose-chain'; render(); });
      w.append(sheet);
      queueMicrotask(() => { if (sheet.isConnected) sheet.showModal(); });
    }
    if (errors.chain) w.append(el('p', 'ob-error', errors.chain));
    const status = el('p', 'ob-note', walletBusy ? 'Reading wallet balance…' : options.wallet?.message() ?? '', 'wallet-status');
    status.tabIndex = -1;
    status.setAttribute('role', 'status');
    w.append(status);
    const lab = el('label', 'ob-legend', 'Public wallet address');
    lab.htmlFor = 'ob-address';
    const inp = el('input', undefined, undefined, 'wallet-address');
    inp.disabled = walletBusy;
    inp.id = 'ob-address';
    inp.type = 'text';
    inp.value = address;
    inp.autocomplete = 'off';
    inp.spellcheck = false;
    inp.setAttribute('autocapitalize', 'none');
    inp.setAttribute('placeholder', 'Public address');
    inp.setAttribute('aria-describedby', 'ob-address-err');
    if (errors.address) inp.setAttribute('aria-invalid', 'true');
    inp.addEventListener('input', () => {
      address = inp.value;
      model.setAddress(address);
    });
    const err = el('p', 'ob-error', errors.address ?? '', 'address-error');
    err.id = 'ob-address-err';
    if (errors.address) err.setAttribute('role', 'alert');
    w.append(lab, inp, err, el('p', 'ob-note', COPY.walletNotice, 'wallet-notice'));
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

  /** Step: optional savings goals (any number of name + amount rows) and an optional next payday. Nothing is required. */
  const goal = (): HTMLElement => {
    const newRow = (r?: { savedId: string; goalName: string; goalTargetText: string }): GoalDraftRow => ({
      rowId: ++goalRowSeq,
      ...(r ? { savedId: r.savedId, goalName: r.goalName, goalTargetText: r.goalTargetText } : { goalName: '', goalTargetText: '' }),
    });
    if (monthDraft === null) {
      const saved = options.initialGoals?.();
      const rows = (saved?.rows ?? []).map((r) => newRow(r));
      monthDraft = { paydayDate: saved?.paydayDate ?? '', goals: rows.length > 0 ? rows : [newRow()] };
    }
    const draft = monthDraft;
    const idOf = (key: 'name' | 'target', position: number): string => (position === 0 ? `ob-goal-${key}` : `ob-goal-${key}-${position + 1}`);
    const f = stepForm(() => {
      const payday = draft.paydayDate.trim();
      const error = options.onPaydayGoal?.({ paydayDate: payday, goals: draft.goals.map((r) => ({ ...r })) }) ?? null;
      if (error) {
        const at = draft.goals.findIndex((r) => r.rowId === error.rowId);
        monthError = at >= 0 ? `Goal ${at + 1}: ${error.message}` : error.message;
        const row = draft.goals[at];
        focusAfter = row ? idOf(row.goalName.trim() ? 'target' : 'name', at) : error.message.startsWith('Choose a payday') ? 'ob-payday' : 'ob-month-error';
        render();
        return;
      }
      monthError = '';
      go('limits');
    });

    const fields = el('div', 'ob-month-fields', undefined, 'ob-goal-rows');
    for (const [position, row] of draft.goals.entries()) {
      const group = el('fieldset', 'ob-goal-row', undefined, `ob-goal-row-${position + 1}`);
      group.append(
        el('legend', 'ob-legend', `Goal ${position + 1}`),
        field('Goal name', idOf('name', position), COPY.goalNamePlaceholder, row.goalName, (v) => (row.goalName = v)),
        field(`Amount (${CURRENCY_SYMBOLS[model.homeCurrency]})`, idOf('target', position), COPY.goalAmountPlaceholder, row.goalTargetText, (v) => (row.goalTargetText = v), true),
      );
      if (draft.goals.length > 1) {
        const remove = btn('Remove', `ob-goal-remove-${position + 1}`, 'ob-quiet ob-goal-remove', () => {
          draft.goals.splice(draft.goals.indexOf(row), 1);
          monthError = '';
          focusAfter = idOf('name', Math.min(position, draft.goals.length - 1));
          render();
        });
        remove.setAttribute('aria-label', `Remove goal ${position + 1}`);
        group.append(remove);
      }
      fields.append(group);
    }
    const add = btn('Add another goal', 'ob-goal-add', 'ob-goal-add', () => {
      draft.goals.push(newRow());
      monthError = '';
      focusAfter = idOf('name', draft.goals.length - 1);
      render();
    });
    fields.append(add);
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
    errEl.tabIndex = -1;
    if (monthError) errEl.setAttribute('role', 'alert');

    f.append(heading(COPY.goalTitle), el('p', 'ob-lede', COPY.goalBody), errEl, fields, optionalFoot('onboarding-goal-skip', () => go('limits')));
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

  /** Step: optional monthly limits. The category list stays hidden until "Set hard limits by category" is checked. */
  const limits = (): HTMLElement => {
    if (limitsDraft === null) {
      limitsInitial = options.initialLimits?.() ?? [];
      limitsDraft = {};
      limitsOn = false;
    }
    const draft = limitsDraft;
    const rows = limitsInitial;
    const f = stepForm(() => {
      if (monthSaving) return;
      limitsError = '';
      // Unchecked means "leave my limits alone": typed values are only used while the box is checked.
      const entries = limitsOn
        ? rows.filter((r) => (draft[r.categoryId] ?? '').trim() !== '').map((r) => ({ categoryId: r.categoryId, label: r.label, limitText: (draft[r.categoryId] ?? '').trim() }))
        : [];
      const note = options.spendingNote;
      const draftNote = spendingNoteDraft?.trim() ?? '';
      monthSaving = true;
      void (async (): Promise<string | null> => {
        if (note && spendingNoteDraft !== null && draftNote !== (note.note() ?? '')) {
          const result = await note.setNote(draftNote);
          if (result === 'invalid') return 'Use plain text, up to 500 characters.';
          if (result === 'failed') return 'Could not save the note. Try again.';
          if (result === 'memory-only') return 'Encrypted storage is unavailable. Your note is only available for this session. Tap Continue to proceed.';
        }
        return entries.length > 0 && options.onLimits ? options.onLimits(entries) : null;
      })().catch(() => 'Could not save your preferences. Try again.').then((err) => {
        monthSaving = false;
        if (screen !== 'limits') return;
        if (err) {
          limitsError = err;
          focusAfter = 'ob-limits-error';
          render();
        } else {
          go('source');
        }
      });
    });
    const extra = el('div', 'ob-limits-extra', undefined, 'ob-limits-extra');
    if (options.spendingNote) {
      const input = el('textarea', 'pc-spending-note', undefined, 'ob-spending-note');
      input.maxLength = SPENDING_NOTE_MAX;
      input.rows = 3;
      input.value = spendingNoteDraft ?? options.spendingNote.note() ?? '';
      input.placeholder = 'e.g. Cook at home more often';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.setAttribute('aria-describedby', 'ob-spending-note-privacy');
      input.addEventListener('input', () => { spendingNoteDraft = input.value; });
      const label = el('label', 'pc-field', 'Spending note (optional)');
      label.append(input);
      const privacy = el('p', 'ob-note', SPENDING_NOTE_PRIVACY);
      privacy.id = 'ob-spending-note-privacy';
      extra.append(label, privacy);
    }
    const toggle = el('label', 'ob-choice ob-limits-toggle');
    const box = el('input', undefined, undefined, 'ob-limits-toggle');
    box.type = 'checkbox';
    box.checked = limitsOn;
    box.setAttribute('aria-controls', 'ob-limits-fields');
    box.addEventListener('change', () => {
      limitsOn = box.checked;
      limitsError = '';
      focusAfter = 'ob-limits-toggle';
      render();
    });
    toggle.append(box, document.createTextNode('Set hard limits by category'));
    const errEl = el('p', 'ob-error', limitsError, 'ob-limits-error');
    errEl.tabIndex = -1;
    if (limitsError) errEl.setAttribute('role', 'alert');
    f.append(heading(options.spendingNote ? 'Spending preferences' : COPY.limitsTitle), el('p', 'ob-lede', COPY.limitsBody), extra, toggle);
    if (limitsOn) {
      const fields = el('div', 'ob-month-fields', undefined, 'ob-limits-fields');
      fields.id = 'ob-limits-fields';
      for (const r of rows) {
        fields.append(
          field(`${r.label} (${CURRENCY_SYMBOLS[model.homeCurrency]} a month)`, `ob-limit-${r.categoryId}`, limitPlaceholder(r.categoryId), draft[r.categoryId] ?? '', (v) => (draft[r.categoryId] = v), true),
        );
      }
      f.append(fields);
    }
    f.append(errEl, optionalFoot('onboarding-limits-skip', () => go('source')));
    return f;
  };

  /** Step (mandatory final step): start the Two Cents plan or save the person's own AI key inline. */
  const planStep = (): HTMLElement => {
    const hooks = options.plan;
    const v = hooks?.view() ?? null;
    const savedKey = options.byok?.saved() ?? null;
    const usablePlan = v !== null && planIsUsable(v.plan, Date.now());
    const billingConfigured = v?.config?.configured === true;
    const billingUnavailable = v === null || (v.ready && !billingConfigured);
    const b = el('div', 'ob-body ob-plan');
    const choose = (): void => {
      if (model.step === 2) model.complete();
    };
    b.append(heading(PLAN_COPY.stepTitle));

    const showOwnForm = ownKeyOpen || (billingUnavailable && !usablePlan && savedKey === null);

    const cardA = el('section', 'ob-plancard', undefined, usablePlan || billingConfigured ? 'plan-card' : 'plan-loading');
    if (usablePlan && v) {
      cardA.dataset.featured = 'true';
      cardA.setAttribute('aria-labelledby', 'ob-plan-a');
      const info = describePlan(v.plan, v.config, Date.now());
      const headA = el('div', 'ob-option-head');
      const titleA = el('h2', 'ob-option-title', PLAN_COPY.title);
      titleA.id = 'ob-plan-a';
      headA.append(titleA, el('span', 'ob-tag', info.overview));
      cardA.append(headA, el('p', 'ob-status', info.headline, 'plan-card-active'), el('p', 'ob-option-detail', info.detail, 'plan-card-detail'));
      cardA.append(
        btn(COPY.finish, 'plan-continue', 'primary', () => {
          choose();
          finish();
        }),
      );
    } else if (!billingConfigured || !hooks || !v) {
      // Before the server answered (/health) there is nothing to price yet; if it answered "no plan", say so.
      cardA.append(el('p', 'ob-note', v && !v.ready ? PLAN_COPY.loading : PLAN_COPY.unavailable, 'plan-loading-text'));
      cardA.firstElementChild?.setAttribute('role', 'status');
    } else {
      if (!showOwnForm && savedKey === null) cardA.dataset.featured = 'true';
      cardA.setAttribute('aria-labelledby', 'ob-plan-a');
      const headA = el('div', 'ob-option-head');
      const titleA = el('h2', 'ob-option-title', PLAN_COPY.title);
      titleA.id = 'ob-plan-a';
      headA.append(titleA, el('span', 'ob-tag', PLAN_COPY.tag));
      cardA.append(headA, el('p', 'ob-plan-price', priceText(v.config), 'plan-card-price'), el('p', 'ob-option-detail', PLAN_COPY.detail, 'plan-card-detail'));
      if (v.config.mode === 'test') {
        const t = el('p', 'ob-note ob-plan-test', undefined, 'plan-card-test-note');
        const [a, num, z] = PLAN_COPY.testModeParts;
        t.append(document.createTextNode(a), el('span', 'ob-nowrap', num), document.createTextNode(z));
        cardA.append(t);
      }
      const start = el('button', 'primary', v.busy === 'checkout' ? PLAN_COPY.starting : PLAN_COPY.start, 'plan-start');
      start.type = 'button';
      if (v.busy !== null) start.setAttribute('aria-disabled', 'true');
      start.addEventListener('click', () => {
        if (hooks.view().busy !== null) return;
        // The first run is finished and SAVED before leaving for Stripe (the hook awaits this), so coming back lands on the app, not on Welcome.
        void hooks.startCheckout(async () => {
          choose();
          await options.onSetupChange?.();
        });
      });
      cardA.append(start);
    }

    const cardB = el('section', 'ob-plancard', undefined, 'plan-own-card');
    if (showOwnForm || savedKey !== null) cardB.dataset.featured = 'true';
    cardB.setAttribute('aria-labelledby', 'ob-plan-b');
    const titleB = el('h2', 'ob-option-title', PLAN_COPY.ownKey);
    titleB.id = 'ob-plan-b';
    cardB.append(titleB, el('p', 'ob-option-detail', keyCopy().ownKeyDetail));

    if (savedKey !== null) {
      const savedLine = el('p', 'ob-status', undefined, 'plan-own-saved');
      savedLine.append(document.createTextNode(`Key saved: ${BYOK_PROVIDER_LABEL[savedKey.provider]} `), el('span', 'ob-nowrap', savedKey.masked));
      cardB.append(savedLine);
      if (!showOwnForm) {
        cardB.append(
          btn(COPY.finish, 'plan-own-continue', 'primary', () => {
            choose();
            finish();
          }),
        );
      }
    }

    if (showOwnForm) {
      const form = el('form', 'ob-own-form', undefined, 'plan-byok-form');
      form.noValidate = true;

      const provField = el('label', 'ob-field');
      provField.append(document.createTextNode(BYOK_COPY.providerLabel));
      const provSelect = el('select', undefined, undefined, 'plan-byok-provider');
      provSelect.name = 'plan-byok-provider';
      for (const id of BYOK_PROVIDER_IDS) {
        const opt = document.createElement('option');
        opt.value = id;
        opt.textContent = BYOK_PROVIDER_LABEL[id];
        provSelect.append(opt);
      }
      provSelect.value = ownKeyProvider;
      provSelect.addEventListener('change', () => {
        ownKeyProvider = isByokProvider(provSelect.value) ? provSelect.value : 'openai';
        ownKeyError = '';
        focusAfter = 'plan-byok-provider';
        render();
      });
      provField.append(provSelect);

      const keyFieldEl = el('label', 'ob-field');
      keyFieldEl.append(document.createTextNode(BYOK_COPY.row(ownKeyProvider)));
      const keyInp = el('input', undefined, undefined, 'plan-byok-input');
      keyInp.type = 'password';
      keyInp.name = 'api-key';
      keyInp.autocomplete = 'off';
      keyInp.autocapitalize = 'none';
      keyInp.spellcheck = false;
      keyInp.maxLength = 310;
      keyInp.placeholder = BYOK_COPY.placeholder(ownKeyProvider);
      keyInp.value = ownKeyValue;
      if (ownKeyError) {
        keyInp.setAttribute('aria-invalid', 'true');
        keyInp.setAttribute('aria-describedby', 'ob-plan-byok-error');
      }
      keyInp.addEventListener('input', () => {
        ownKeyValue = keyInp.value;
      });
      keyFieldEl.append(keyInp);

      const errEl = el('p', 'ob-error', ownKeyError, 'plan-byok-error');
      errEl.id = 'ob-plan-byok-error';
      if (ownKeyError) errEl.setAttribute('role', 'alert');

      const submit = el('button', 'primary', ownKeySaving ? 'Saving…' : PLAN_COPY.ownKeySave, 'plan-byok-save');
      submit.type = 'submit';
      if (ownKeySaving) submit.setAttribute('aria-disabled', 'true');

      form.addEventListener('submit', (e) => {
        e.preventDefault();
        if (ownKeySaving) return;
        const trimmed = ownKeyValue.trim();
        if (!isByokKey(ownKeyProvider, trimmed)) {
          ownKeyError = BYOK_COPY.badKey(ownKeyProvider);
          focusAfter = 'plan-byok-input';
          render();
          return;
        }
        if (!options.byok) {
          ownKeyError = 'Saving your key is unavailable right now.';
          focusAfter = 'plan-byok-input';
          render();
          return;
        }
        ownKeySaving = true;
        ownKeyError = '';
        render();
        void options.byok.save(ownKeyProvider, trimmed).then((ok) => {
          ownKeySaving = false;
          if (!ok) {
            ownKeyError = keyCopy().ownKeyNotSaved;
            focusAfter = 'plan-byok-input';
            render();
            return;
          }
          ownKeyValue = '';
          choose();
          finish();
        });
      });

      form.append(provField, keyFieldEl, el('p', 'ob-note', keyCopy().byokPrivacy(ownKeyProvider), 'plan-byok-privacy'));
      if (ownKeyProvider === 'openai') form.append(el('p', 'ob-note', BYOK_COPY.hint, 'plan-byok-hint'));
      form.append(errEl, submit);
      cardB.append(form);
    }

    if (!showOwnForm || savedKey !== null) {
      const toggleLabel = savedKey !== null ? PLAN_COPY.ownKeyChange : PLAN_COPY.ownKeyButton;
      const toggleBtn = btn(toggleLabel, 'plan-step-own-key', savedKey !== null || showOwnForm ? 'ob-quiet' : undefined, () => {
        ownKeyOpen = !ownKeyOpen;
        ownKeyError = '';
        focusAfter = ownKeyOpen ? 'plan-byok-input' : 'plan-step-own-key';
        render();
      });
      cardB.append(toggleBtn);
    }

    const msg = v?.notice && v.notice.kind !== 'required' ? v.notice : null;
    const status = el('p', msg?.kind === 'error' ? 'ob-error' : 'ob-note', msg?.text ?? '', 'plan-step-status');
    status.setAttribute('role', msg?.kind === 'error' ? 'alert' : 'status');
    b.append(cardA, cardB, status);
    return b;
  };

  render();
  const onLiveChange = (): void => {
    // A connected account suggests its own currency until the person picks one.
    const st = liveStatus();
    if (st?.phase === 'connected' && model.source === 'etherfi' && model.suggestHomeCurrency(suggestedHomeCurrency(st.sourceCurrency))) {
      options.onHomeCurrencyChange?.(model.homeCurrency);
    }
    if (xConnectedNow() && model.suggestHomeCurrency(suggestedHomeCurrency(xStatus()?.sourceCurrency ?? null))) {
      options.onHomeCurrencyChange?.(model.homeCurrency);
    }
    if (model.step === 'done') {
      renderSummary();
      return;
    }
    if (model.step !== 1 || screen === 'welcome' || screen === 'plan') return;
    // Keep the focused control focused across the redraw.
    const active = document.activeElement;
    if (focusAfter === null && active instanceof HTMLElement && host.contains(active) && active.dataset.testid) focusAfter = active.dataset.testid;
    render();
  };
  // The plan arrives after the page loads (and Stripe answers in the background): redraw its step in place.
  options.plan?.onChange(() => {
    if (model.step !== 'done' && (screen === 'plan')) {
      const active = document.activeElement;
      if (focusAfter === null && active instanceof HTMLElement && host.contains(active) && active.dataset.testid) focusAfter = active.dataset.testid;
      render();
    }
  });
  options.wallet?.onChange(() => { if (model.step === 'done') renderSummary(); });
  live?.onChange(onLiveChange);
  exchange?.onChange(onLiveChange);
  return {
    planStarted: () => {
      // Only when the plan step is what is showing (the plan was started from it and the first run is already complete).
      if (model.step !== 'done' || screen !== 'plan') return;
      finish();
    },
    reopenPlan: () => {
      if (model.step === 'done') model.back(); // done -> the last step again
      if (model.step !== 2) return;
      clearOwnKey();
      screen = 'plan';
      focusAfter = 'onboarding-heading';
      options.onRestart?.();
      render();
    },
  };
}
