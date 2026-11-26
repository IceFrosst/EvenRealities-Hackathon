import { createHarnessPtt, refreshGuidance } from './harnessPtt.ts';
import { AudioInputSource } from '@evenrealities/even_hub_sdk';
import { SUPPORTED_LOCALES } from './contracts/index.ts';
import { LOCALE_METADATA } from './i18n/index.ts';
import { createExplainClient, createFetchTransport, createSttClient } from './bff/index.ts';
import {
  BrowserHarnessBridgeAdapter,
  CHECKOUT_FIXTURE_PHRASES_BY_LOCALE,
  PocketCapCheckoutSession,
  EXPLAIN_ROUTES,
  PocketCapShellController,
  PocketCapSpeechCheckout,
  SyntheticSessionState,
  type ExplainRoute,
  startCheckoutShell,
  type CheckoutView,
  type SpeechCheckoutView,
  type ShellSnapshot,
  type SyntheticChange,
} from './shell/index.ts';
import { LatencyRecorder } from './bench/latency.ts';
import { mountOnboarding } from './onboarding/index.ts';
import { PhoneController, SessionPhonePort, mountPhoneSetup } from './phone/index.ts';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { className?: string; text?: string; testId?: string; attrs?: Record<string, string> } = {},
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.className) node.className = props.className;
  if (props.text !== undefined) node.textContent = props.text;
  if (props.testId) node.dataset.testid = props.testId;
  for (const [k, v] of Object.entries(props.attrs ?? {})) node.setAttribute(k, v);
  return node;
}

/** Provider routes exist only in the MOCK build; 'live' and anything else stay keyless-only. */
const MOCK_ROUTES = import.meta.env.VITE_POCKETCAP_BFF === 'mock';

const ROUTE_LABELS: Record<ExplainRoute, string> = {
  keyless: 'Keyless (on-device)',
  claude: 'Claude',
  openai: 'ChatGPT (OpenAI)',
  openrouter: 'OpenRouter',
};
const PROVIDER_NAMES = { claude: 'Claude', openai: 'ChatGPT', openrouter: 'OpenRouter' } as const;
const FALLBACK_WORDS: Record<string, string> = {
  timeout: 'it took too long',
  provider_error: 'it returned an error',
  contradiction: 'its answer did not match the verified facts',
};
const DISCLOSURE_KEYLESS =
  'Provider explanations are not available in this build. Nothing is sent anywhere: the explanation is the verified-facts text made on this device.';
const DISCLOSURE_MOCK =
  "Choosing a provider sends ONLY the verdict, reason code, category and EUR amounts (no transcript, no balance history, no names) to this app's local BFF. THIS BUILD USES MOCK PROVIDER ROUTES: no real provider is contacted.";

const SPEECH_CONSENT_LABEL = 'Send my press-to-talk clips to the speech route';
const SPEECH_DISCLOSURE_KEYLESS = 'Speech is not available in this build and no audio leaves this device.';
const SPEECH_DISCLOSURE_MOCK =
  "When this box is on, each press-to-talk clip is sent to this app's local BFF; nothing is stored. THIS BUILD USES A MOCK SPEECH ROUTE that returns a scripted phrase and does not recognise your audio.";

/** The one status sentence for the speech block; honest that the text is scripted. */
function speechStatusText(v: SpeechCheckoutView): string {
  if (!v.available) return 'Speech not available in this build.';
  // With the box off nothing is in flight or pending: never keep showing an older clip's outcome.
  if (!v.consent) return 'Speech off: clips stay on this device.';
  if (v.status === 'SENDING') {
    const secs = ((v.clipMs ?? 0) / 1000).toFixed(1);
    return `Sending a ${secs} s clip to the mock speech route…`;
  }
  if (v.status === 'DONE') return `Mock speech route returned scripted text: "${v.transcript ?? ''}"`;
  if (v.status === 'FAILED') return `${v.failure ?? 'The speech route failed.'} Nothing was checked.`;
  return 'Speech on (mock): hold press-to-talk, then release.';
}

/** The single, honest source line for the explanation block. */
function explanationSource(v: CheckoutView): string {
  const x = v.explanation;
  if (!v.result) return '';
  if (!x) return 'Verified facts';
  const name = x.provider ? PROVIDER_NAMES[x.provider] : '';
  if (x.status === 'PENDING') return `Waiting for ${name} (mock route)…`;
  if (x.source === 'provider') return `From ${name} (mock route)`;
  if (x.providerCalled) {
    const why = FALLBACK_WORDS[x.fallbackReason ?? ''] ?? 'it returned an error';
    return `${name} did not give a usable answer (${why}). Showing verified facts. No other provider was tried.`;
  }
  if (v.result.kind === 'CHECKOUT' && !x.provider) return 'Verified facts (keyless: no provider called)';
  return 'Verified facts';
}

function renderCheckoutPanel(
  session: PocketCapCheckoutSession,
  controller: PocketCapShellController,
  speech: PocketCapSpeechCheckout | undefined,
): HTMLElement {
  const panel = el('section', { className: 'checkout card', testId: 'checkout-panel', attrs: { 'aria-label': 'Checkout (simulated)' } });
  panel.append(el('h3', { text: 'Check a purchase (read-only)' }));
  panel.append(
    el('p', {
      className: 'sim-label',
      testId: 'sim-label',
      text: 'Simulated input: no live speech recognition. Nothing is spent.',
    }),
  );

  const fixtures = el('div', { className: 'row', testId: 'fixtures', attrs: { role: 'group', 'aria-label': 'Example phrases' } });
  let fixturesLocale: string | null = null;
  /** Fixture phrases follow the shell locale; rebuilt only when it changes (keeps focus stable). */
  const renderFixtures = (locale: keyof typeof CHECKOUT_FIXTURE_PHRASES_BY_LOCALE): void => {
    if (locale === fixturesLocale) return;
    fixturesLocale = locale;
    panel.dataset.locale = locale;
    fixtures.replaceChildren(
      ...CHECKOUT_FIXTURE_PHRASES_BY_LOCALE[locale].map((phrase) => {
        const b = el('button', { text: phrase.label.replace('(expect ', '('), testId: `fixture-${phrase.id}`, attrs: { type: 'button', lang: locale } });
        b.addEventListener('click', () => {
          input.value = phrase.transcript;
          void session.submitTranscript(phrase.transcript, 'fixture');
        });
        return b;
      }),
    );
  };

  const form = el('form', { className: 'row', testId: 'checkout-form' });
  const input = el('input', {
    testId: 'transcript-input',
    attrs: {
      type: 'text',
      name: 'transcript',
      placeholder: 'e.g. headphones for 150 euros',
      'aria-label': 'Simulated transcript',
      autocomplete: 'off',
      autocapitalize: 'none',
      enterkeyhint: 'go',
    },
  });
  const submit = el('button', { text: 'Check', testId: 'check-button', attrs: { type: 'submit' } });
  form.append(input, submit);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void session.submitTranscript(input.value, 'typed');
  });

  // Speech opt-in (session-only, never persisted). Without a speech controller nothing can be sent.
  const speechBox = el('div', { className: 'speech-box', testId: 'speech-box' });
  const consentLabel = el('label', { className: 'speech-consent', attrs: { for: 'speech-consent' } });
  const consentInput = el('input', {
    testId: 'speech-consent',
    attrs: { type: 'checkbox', id: 'speech-consent', name: 'speech-consent' },
  });
  consentInput.checked = false;
  consentInput.disabled = speech === undefined;
  consentLabel.append(consentInput, el('span', { text: SPEECH_CONSENT_LABEL }));
  consentInput.addEventListener('change', () => speech?.setConsent(consentInput.checked));
  const speechDisclosureEl = el('p', {
    className: 'meta',
    testId: 'speech-disclosure',
    text: speech ? SPEECH_DISCLOSURE_MOCK : SPEECH_DISCLOSURE_KEYLESS,
  });
  const speechStatusEl = el('div', {
    className: 'meta',
    testId: 'speech-status',
    attrs: { 'aria-live': 'polite', 'data-status': 'IDLE' },
  });
  speechStatusEl.textContent = speechStatusText({
    available: speech !== undefined,
    consent: false,
    status: 'IDLE',
    transcript: null,
    failure: null,
    clipMs: null,
  });
  speechBox.append(consentLabel, speechDisclosureEl, speechStatusEl);
  speechStatusEl.hidden = speech === undefined;
  speech?.subscribe((sv: SpeechCheckoutView) => {
    consentInput.checked = sv.consent;
    speechStatusEl.dataset.status = sv.consent ? sv.status : 'IDLE';
    speechStatusEl.textContent = speechStatusText(sv);
  });

  const result = el('div', { className: 'result', testId: 'result', attrs: { 'aria-live': 'polite' } });
  const verdictEl = el('div', { className: 'verdict', testId: 'verdict' });
  const inputSourceEl = el('div', { className: 'meta', testId: 'input-source' });
  const detailEl = el('div', { className: 'detail', testId: 'detail' });
  const detailLanguageEl = el('div', { className: 'meta', testId: 'detail-language' });
  result.append(verdictEl, inputSourceEl, detailEl, detailLanguageEl);

  const routeRow = el('div', { className: 'route-row' });
  const routeLabel = el('label', { text: 'Explanation route', attrs: { for: 'explain-route' } });
  const routeSelect = el('select', { testId: 'explain-route', attrs: { id: 'explain-route', name: 'explain-route' } });
  for (const route of EXPLAIN_ROUTES) {
    const opt = el('option', { text: ROUTE_LABELS[route], attrs: { value: route } });
    if (route !== 'keyless' && !MOCK_ROUTES) opt.disabled = true;
    routeSelect.append(opt);
  }
  routeSelect.value = 'keyless';
  routeSelect.addEventListener('change', () => {
    const route = routeSelect.value as ExplainRoute;
    if (route !== 'keyless' && !MOCK_ROUTES) {
      routeSelect.value = 'keyless';
      return;
    }
    session.setExplainRoute(route);
  });
  const modeBadge = el('span', {
    className: 'badge',
    testId: 'explain-mode',
    text: MOCK_ROUTES ? 'MOCK ROUTES' : 'KEYLESS ONLY',
  });
  routeRow.append(routeLabel, routeSelect, modeBadge);
  const disclosureEl = el('p', {
    className: 'meta',
    testId: 'explain-disclosure',
    text: MOCK_ROUTES ? DISCLOSURE_MOCK : DISCLOSURE_KEYLESS,
  });
  const explanationEl = el('div', { className: 'explanation', testId: 'explanation', });
  const explanationTextEl = el('div', { className: 'detail', testId: 'explanation-text' });
  const explanationSourceEl = el('div', { className: 'meta', testId: 'explanation-source' });
  explanationEl.append(explanationTextEl, explanationSourceEl);

  const actions = el('div', { className: 'row' });
  const saveBtn = el('button', { text: 'Save for later', testId: 'save-button', attrs: { type: 'button' } });
  saveBtn.addEventListener('click', () => void session.save());
  const recheckBtn = el('button', { text: 'Recheck (read-only)', testId: 'recheck-button', attrs: { type: 'button' } });
  recheckBtn.addEventListener('click', () => void session.recheck());
  actions.append(saveBtn, recheckBtn);

  const synth = el('div', { className: 'row', testId: 'synthetic-controls' });
  const mk = (text: string, testId: string, change: SyntheticChange): HTMLButtonElement => {
    const b = el('button', { text, testId, attrs: { type: 'button' } });
    b.addEventListener('click', () => session.applySyntheticChange(change));
    return b;
  };
  synth.append(
    // Shared session: cash on hand moves only through a confirmed cash entry (phone below).
    mk('Synthetic: +€200 bank deposit', 'change-add-bank', 'ADD_BANK_DEPOSIT'),
    mk('Synthetic: data goes stale', 'change-stale', 'GO_STALE'),
    mk('Synthetic: reset deposit + clock', 'change-reset', 'RESET'),
  );

  const stateEl = el('div', { className: 'meta', testId: 'synthetic-state' });
  const savedEl = el('div', { className: 'meta', testId: 'saved' });
  const noticeEl = el('div', { className: 'notice', testId: 'notice', attrs: {} });

  const guidance = el('div', { className: 'notice', testId: 'decision-guidance' });
  result.append(explanationEl, guidance, noticeEl);
  const savedLink = el('a', { className: 'jump', text: 'View saved items in Phone companion', attrs: { href: '#phone-companion' } });
  const harness = el('section', { className: 'harness', attrs: { 'aria-label': 'Demo state and settings' } });
  harness.append(el('h4', { text: 'Demo state & settings' }), synth, stateEl, routeRow, disclosureEl, speechBox);
  const examplesLabel = el('p', { className: 'meta', text: 'Or try an example phrase:' });
  panel.append(form, examplesLabel, fixtures, result, actions, savedEl, savedLink, harness);

  let lastSpokenShown: string | null = null;
  session.subscribe((v: CheckoutView) => {
    const r = v.result;
    renderFixtures(controller.getSnapshot().locale);
    panel.dataset.decision = r ? r.decision : 'NONE';
    verdictEl.textContent = r
      ? `${r.decision}${r.amountText ? ` · ${r.amountText}` : ''}${r.categoryId ? ` · ${r.categoryId.charAt(0).toUpperCase() + r.categoryId.slice(1)}` : ''}${r.kind === 'RECHECK' ? ' (recheck)' : ''}`
      : 'No result yet';
    guidance.textContent = r?.decision === 'CLARIFY' ? 'Add the amount and a category (for example, groceries), then Check again.' : r?.decision === 'REFRESH_REQUIRED' ? refreshGuidance(v.syntheticState.stale, v.canRecheck) : '';
    const fromSpeech = r !== null && v.inputSource === 'speech';
    inputSourceEl.textContent = fromSpeech && r.kind === 'CHECKOUT' ? v.inputLabel : '';
    if (fromSpeech && r.kind === 'CHECKOUT' && v.transcript !== null && v.transcript !== lastSpokenShown) input.value = v.transcript;
    lastSpokenShown = fromSpeech ? v.transcript : null;
    detailEl.textContent = r ? r.detailText : '';
    detailLanguageEl.textContent = r && r.locale !== 'en' ? `Explanation shown in English (no verified ${r.locale} template yet)` : '';
    routeSelect.value = v.explainRoute;
    const x = v.explanation;
    explanationEl.dataset.status = x ? x.status : 'NONE';
    explanationEl.dataset.source = x ? (x.source === 'provider' ? 'provider' : 'verified_facts_fallback') : 'none';
    explanationEl.dataset.provider = x?.provider ?? '';
    // The verified-facts template is already shown in `detail`: only a provider sentence is added here.
    const providerSentence = x && x.source === 'provider' ? x.text : '';
    explanationTextEl.textContent = providerSentence;
    explanationTextEl.hidden = providerSentence === '';
    explanationSourceEl.textContent = explanationSource(v);
    saveBtn.disabled = !v.canSave;
    recheckBtn.disabled = !v.canRecheck;
    saveBtn.textContent = v.saveStatus === 'SAVED' || v.saveStatus === 'DUPLICATE' ? 'Saved ✓ (tap again is safe)' : 'Save for later';
    stateEl.textContent = `Demo balances: ${v.syntheticState.description}`;
    savedEl.textContent = `Saved items: ${v.savedCount}${v.savedItem ? ` · Rechecked ${v.savedItem.recheckCount} times` : ''}${v.recheckStatus !== 'NONE' ? ` · ${v.recheckStatus === 'UNCHANGED' ? 'Answer unchanged' : 'Answer updated'}` : ''}`;
    savedLink.hidden = v.savedCount === 0;
    noticeEl.textContent = v.notice;
    panel.dataset.saveStatus = v.saveStatus;
    panel.dataset.recheckStatus = v.recheckStatus;
    panel.dataset.savedCount = String(v.savedCount);
  });
  return panel;
}

function renderApp(
  root: HTMLElement,
  controller: PocketCapShellController,
  session: PocketCapCheckoutSession,
  phone: PhoneController,
  speech: PocketCapSpeechCheckout | undefined,
): void {
  const lens = document.createElement('section');
  lens.className = 'g2-lens';
  lens.setAttribute('aria-label', 'Even G2 576x288 Preview');
  lens.dataset.testid = 'lens';

  const bannerEl = document.createElement('div');
  bannerEl.className = 'g2-banner';
  bannerEl.dataset.testid = 'banner';

  const bodyEl = document.createElement('div');
  bodyEl.className = 'g2-body';

  const headlineEl = document.createElement('div');
  headlineEl.className = 'g2-headline';
  headlineEl.dataset.testid = 'lens-headline';

  const reasonEl = document.createElement('div');
  reasonEl.className = 'g2-reason';
  reasonEl.dataset.testid = 'lens-reason';

  const hintEl = document.createElement('div');
  hintEl.className = 'g2-hint';
  hintEl.dataset.testid = 'lens-hint';

  bodyEl.append(headlineEl, reasonEl, hintEl);
  lens.append(bannerEl, bodyEl);

  const controls = document.createElement('div');
  controls.className = 'controls';
  controls.setAttribute('role', 'group');

  // Native SDK capture is exclusively controlled by native events: no harness
  // button or blur listener is installed there. Locale preview stays available.
  const adapter = controller.getAdapter();
  if (adapter instanceof BrowserHarnessBridgeAdapter) {
    const pttButton = document.createElement('button');
    pttButton.type = 'button';
    pttButton.textContent = 'Hold PTT (Harness)';
    pttButton.title = 'Hold Space, Enter, or pointer for one synthetic audio frame. Wait for cleanup before a new press.';
    pttButton.setAttribute('aria-pressed', 'false');
    const ptt = createHarnessPtt({
      start: () => controller.startPttListening(),
      stop: () => controller.stopPttListening(),
      frame: () => adapter.emitSyntheticPcmFrame(3200, AudioInputSource.Glasses),
      pressed: value => pttButton.setAttribute('aria-pressed', String(value)),
    });
    pttButton.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      if (e.isTrusted) { try { pttButton.setPointerCapture(e.pointerId); } catch { /* detached pointer */ } }
      ptt.press({ source: 'pointer', id: e.pointerId });
    });
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      pttButton.addEventListener(event, e => ptt.release({ source: 'pointer', id: e.pointerId }));
    }
    pttButton.addEventListener('keydown', e => {
      if (e.code !== 'Space' && e.code !== 'Enter') return;
      e.preventDefault();
      if (!e.repeat) ptt.press({ source: 'keyboard', id: e.code });
    });
    pttButton.addEventListener('keyup', e => {
      if (e.code !== 'Space' && e.code !== 'Enter') return;
      e.preventDefault();
      ptt.release({ source: 'keyboard', id: e.code });
    });
    pttButton.addEventListener('blur', () => ptt.keyboardBlur());
    window.addEventListener('blur', () => ptt.release());
    controls.appendChild(pttButton);
  }

  for (const locale of SUPPORTED_LOCALES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = `${locale.toUpperCase()} (${LOCALE_METADATA[locale].nativeName})`;
    btn.dataset.testid = `locale-${locale}`;
    btn.addEventListener('click', () => {
      void controller.renderSevenScriptSpike(locale);
    });
    controls.appendChild(btn);
  }

  const metaEl = document.createElement('div');
  metaEl.className = 'meta';
  metaEl.dataset.testid = 'meta';

  // Phone setup/review UI over the SAME session state the checkout reads (cash ledger, wishlist, setup).
  const phonePanel = document.createElement('section');
  phonePanel.className = 'phone-panel';
  phonePanel.dataset.testid = 'phone-panel';
  phonePanel.setAttribute('aria-label', 'Phone setup and review');
  mountPhoneSetup(phonePanel, phone);

  // Product header: the owner brand lockup (inlined SVG <template> in index.html; no asset request).
  const header = el('header', { className: 'product-head' });
  const title = el('h1');
  const lockup = document.getElementById('tc-lockup');
  if (lockup instanceof HTMLTemplateElement) title.append(lockup.content.cloneNode(true));
  title.append(el('span', { className: 'visually-hidden', text: 'Two Cents' }));
  const nav = el('nav', { attrs: { 'aria-label': 'Quick jumps' } });
  nav.append(el('a', { text: 'Checkout', attrs: { href: '#checkout' } }), el('a', { text: 'Phone companion', attrs: { href: '#phone-companion' } }));
  const headCopy = el('div', { className: 'head-copy' });
  headCopy.append(
    el('p', { className: 'lede', text: 'Check a purchase against your plan. Review the same session on your phone.' }),
    el('p', { className: 'status-pill', testId: 'shell-status', text: `SYNTHETIC · SESSION ONLY · ${MOCK_ROUTES ? 'MOCK ROUTES' : 'KEYLESS ONLY'} · Physical hardware unverified` }),
  );
  header.append(title, nav, headCopy);

  // Glasses: the simulated G2 lens in a graphite bezel, then the checkout that drives it.
  const glasses = el('section', { className: 'stage glasses', testId: 'glasses-stage', attrs: { 'aria-labelledby': 'glasses-title' } });
  glasses.id = 'checkout';
  const glassesHead = el('div', { className: 'stage-head' });
  glassesHead.append(
    el('h2', { text: 'Glasses checkout', attrs: { id: 'glasses-title' } }),
    el('p', { text: 'Type or pick a purchase. The answer appears on the lens, the way Even G2 would show it.' }),
  );
  const lensFrame = el('figure', { className: 'lens-bezel lens-frame', testId: 'lens-bezel' });
  lensFrame.append(lens, el('figcaption', { className: 'lens-caption', text: 'Even G2 lens preview, simulated 576×288 monochrome display' }));
  const checkout = renderCheckoutPanel(session, controller, speech);
  glasses.append(glassesHead, lensFrame, checkout);

  // Phone companion: its own neutral UI, shown inside a quiet device frame.
  phonePanel.id = 'phone-companion';
  const companion = el('div', { className: 'companion', testId: 'companion-frame' });
  companion.append(phonePanel);

  // Developer tools: harness PTT, lens locale preview and diagnostics, collapsed by default.
  const devtools = el('details', { className: 'devtools', testId: 'dev-tools' });
  const devBody = el('div', { className: 'devtools-body' });
  controls.setAttribute('aria-label', 'Harness: PTT and locale preview');
  devBody.append(el('h2', { text: 'Harness: PTT & lens language preview' }), controls, el('h2', { text: 'Diagnostics' }), metaEl);
  devtools.append(el('summary', { text: 'Developer tools' }), devBody);

  const onboarding = el('section', { className: 'card' });
  mountOnboarding(onboarding);
  root.replaceChildren(header, onboarding, glasses, companion, devtools);

  const update = (snap: ShellSnapshot): void => {
    for (const locale of SUPPORTED_LOCALES) controls.querySelector(`[data-testid="locale-${locale}"]`)?.setAttribute('aria-pressed', String(snap.locale === locale));
    const card = snap.card;
    if (snap.state === 'ERROR') {
      bannerEl.textContent = card?.bannerLine ?? 'SYNTHETIC · SESSION ONLY';
      headlineEl.textContent = 'Shell Error';
      reasonEl.textContent = snap.errorMessage ?? 'Unknown error';
      hintEl.textContent = '';
    } else if (card) {
      lens.setAttribute('dir', card.direction);
      bannerEl.textContent = card.bannerLine;
      headlineEl.textContent = card.headlineLine;
      reasonEl.textContent = card.reasonLine;
      hintEl.textContent = card.actionHintLine;
    } else {
      bannerEl.textContent = 'SYNTHETIC · SESSION ONLY';
      headlineEl.textContent = 'Starting Two Cents…';
      reasonEl.textContent = '';
      hintEl.textContent = '';
    }

    const metrics = snap.coldStartMetrics;
    const timingText = metrics
      ? `menuToPttMs=${metrics.menuToPttMs.toFixed(2)}ms (${metrics.deviceLabel})`
      : 'measuring…';
    const captureText = snap.lastCapture
      ? ` | lastPCM=${snap.lastCapture.totalBytes}B (${snap.lastCapture.durationMs}ms)`
      : '';
    const errorText =
      snap.state === 'ERROR' && snap.errorMessage ? ` | error=${snap.errorMessage}` : '';
    metaEl.textContent = `State: ${snap.state} | Mode: ${snap.dataMode} | ${timingText}${captureText}${errorText}`;
  };

  controller.subscribe(update);
}

/**
 * M7 latency hook, ONLY with `?bench=1` in the page URL. It attaches a passive recorder (it only
 * subscribes) and exposes a frozen read-only facade. The numbers are browser-harness pipeline
 * overhead with mock routes: not device, simulator, provider or speech latency. Without the flag
 * nothing is attached and nothing is exposed on `window`.
 */
function attachBenchHook(
  controller: PocketCapShellController,
  session: PocketCapCheckoutSession,
  speech: PocketCapSpeechCheckout | undefined,
): void {
  const recorder = new LatencyRecorder({ controller, session, ...(speech ? { speech } : {}) });
  // Observe (never alter) the checkout inputs so the clock starts at the submit, not at the card.
  const markIfCheckout = (e: Event, selector: string): void => {
    const t = e.target;
    if (t instanceof Element && t.closest(selector)) recorder.markInput();
  };
  document.addEventListener('submit', (e) => markIfCheckout(e, '[data-testid="checkout-form"]'), true);
  document.addEventListener('click', (e) => markIfCheckout(e, '[data-testid^="fixture-"]'), true);
  Object.defineProperty(window, '__pocketcapBench', {
    value: Object.freeze({
      trials: () => recorder.trials(),
      reset: () => recorder.reset(),
      coldStart: () => recorder.coldStart(),
      idle: () => recorder.idle(),
    }),
    enumerable: false,
    configurable: false,
    writable: false,
  });
}

const root = document.getElementById('app');
if (root) {
  // ONE authoritative in-memory synthetic state for the whole session (glasses + phone).
  const state = new SyntheticSessionState();
  const controller = new PocketCapShellController();
  // Provider routes only in the MOCK build: same-origin /v1/explain, no credentials. Otherwise no
  // client is created at all and the app never requests /v1.
  const transport = MOCK_ROUTES
    ? createFetchTransport('', (url, init) => fetch(url, { ...init, body: init.body as BodyInit, credentials: 'omit' }))
    : undefined;
  const explainClient = transport ? createExplainClient(transport) : undefined;
  const session = explainClient
    ? new PocketCapCheckoutSession(controller, {
        sharedState: state,
        explain: { client: explainClient, route: 'keyless' },
      })
    : new PocketCapCheckoutSession(controller, { sharedState: state });
  const phone = new PhoneController(new SessionPhonePort(state), { now: () => state.nowIso() });
  // Changes made by the checkout (Save for later, synthetic changes) refresh the phone view.
  state.subscribe(() => void phone.load());
  // Speech path (MOCK build only): same same-origin transport, opt-in per session, scripted text.
  const speech = transport
    ? new PocketCapSpeechCheckout(controller, session, { client: createSttClient(transport) })
    : undefined;
  if (new URLSearchParams(window.location.search).get('bench') === '1') attachBenchHook(controller, session, speech);
  renderApp(root, controller, session, phone, speech);
  void phone.load();
  void startCheckoutShell(controller, session);
}
