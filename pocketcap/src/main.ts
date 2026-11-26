import { createHarnessPtt, refreshGuidance } from './harnessPtt.ts';
import { AudioInputSource } from '@evenrealities/even_hub_sdk';
import { SUPPORTED_LOCALES } from './contracts/index.ts';
import { LOCALE_METADATA } from './i18n/index.ts';
import { createExplainClient, createFetchTransport, createInterpretClient, createLiveSttClient, createSttClient } from './bff/index.ts';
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
import { OnboardingModel, mountOnboarding } from './onboarding/index.ts';
import { BYOK_BILLING_NAME, VOICE_TEXT, byokSupportsStt, maskKey, testByokKey, type ByokCredential, type ByokHooks } from './app/byok.ts';
import { AppPersistence, collectSaved, restoreSaved, type SavedOnboarding } from './app/persistence.ts';
import { SecureStore, browserCrypto, browserStorage, indexedDbKeyStore } from './app/secureStore.ts';
import { PhoneController, SessionPhonePort, firstSentence, mountPhoneSetup, type LastAnswer, type LastAnswerSource, type PhoneMount } from './phone/index.ts';
import { cloneLockup } from './app/brand.ts';
import { hashForMode, resolveAppMode, type AppMode } from './app/route.ts';
import {
  createEtherfiConnector,
  createSampleEtherfiConnector,
  readCallbackParams,
  stripCallbackParams,
  type CallbackParams,
  type EtherfiConnector,
} from './sources/etherfi.ts';
import { EtherfiSource } from './sources/moneySource.ts';
import { fetchFxRates } from './fx/client.ts';
import { DEMO_SCENARIO_LABELS, fixtureChipLabel } from './app/demoCopy.ts';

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
  keyless: 'On this phone',
  claude: 'Claude',
  openai: 'ChatGPT',
  openrouter: 'OpenRouter',
};
const PROVIDER_NAMES = { claude: 'Claude', openai: 'ChatGPT', openrouter: 'OpenRouter' } as const;
const FALLBACK_WORDS: Record<string, string> = {
  timeout: 'it took too long',
  provider_error: 'it returned an error',
  contradiction: 'its answer did not match your numbers',
};
// Demo mode > Advanced only: build details (routes, BFF) are allowed here and nowhere else.
const DISCLOSURE_KEYLESS =
  'Provider explanations are not available in this build. Nothing is sent anywhere: the explanation is the verified-facts text made on this device.';
const DISCLOSURE_MOCK =
  "Choosing a provider sends ONLY the verdict, reason code, category and EUR amounts (no transcript, no balance history, no names) to this app's local BFF. THIS BUILD USES MOCK PROVIDER ROUTES: no real provider is contacted.";

const SPEECH_CONSENT_LABEL = 'Send my press-to-talk clips to the speech route';
const SPEECH_DISCLOSURE_MOCK =
  "When this box is on, each press-to-talk clip is sent to this app's local BFF; nothing is stored. THIS BUILD USES A MOCK SPEECH ROUTE that returns a scripted phrase and does not recognise your audio.";
/** Hosted build (real speech to text with the person's own key). */
const SPEECH_CONSENT_LABEL_LIVE = 'Turn my voice into text with my own API key';

/** The one status sentence for the speech block. Mock build: honest that the text is scripted. Hosted build: the real route. */
function speechStatusText(v: SpeechCheckoutView): string {
  if (!v.available) return 'Speech not available in this build.';
  if (!MOCK_ROUTES) {
    if (v.status === 'BLOCKED') return v.failure ?? VOICE_TEXT.noKey;
    if (!v.consent) return 'Speech off: clips stay on this device.';
    if (v.status === 'SENDING') return `Sending a ${((v.clipMs ?? 0) / 1000).toFixed(1)} s clip to your provider…`;
    if (v.status === 'DONE') return `Heard${v.provider ? ` by ${v.provider}` : ''}: "${v.transcript ?? ''}"`;
    if (v.status === 'FAILED') return `${v.failure ?? 'The speech route failed.'} Nothing was checked.`;
    return 'Voice on: hold to talk, then release.';
  }
  // With the box off nothing is in flight or pending: never keep showing an older clip's outcome.
  if (!v.consent) return 'Speech off: clips stay on this device.';
  if (v.status === 'SENDING') {
    const secs = ((v.clipMs ?? 0) / 1000).toFixed(1);
    return `Sending a ${secs} s clip to the mock speech route…`;
  }
  if (v.status === 'DONE') return `Mock speech route returned scripted text: "${v.transcript ?? ''}"`;
  if (v.status === 'FAILED') return `${v.failure ?? 'The speech route failed.'} Nothing was checked.`;
  return 'Speech on (mock): hold to talk, then release.';
}

/** Which provider read the purchase (only when a BYOK key was saved for that checkout). */
function interpretationSource(v: CheckoutView): string {
  const i = v.interpretation;
  if (!i || !v.result) return '';
  const name = BYOK_BILLING_NAME[i.provider];
  return i.mode === 'READ_BY_PROVIDER'
    ? `Read by your ${name} key; the amount was checked on this device.`
    : `Your ${name} key could not be reached, so this was read on this device.`;
}

/** The single, honest source line for the explanation (inside the verdict card's "Why?"). */
function explanationSource(v: CheckoutView): string {
  const x = v.explanation;
  if (!v.result) return '';
  if (!x) return 'From your numbers';
  // Hosted build: the only provider route is the tester's own OpenAI key, labelled neutrally.
  const name = x.provider ? (MOCK_ROUTES ? PROVIDER_NAMES[x.provider] : `AI (your ${BYOK_BILLING_NAME[x.provider]} key)`) : '';
  const via = MOCK_ROUTES ? ' (mock route)' : '';
  if (x.status === 'PENDING') return `Waiting for ${name}${via}…`;
  if (x.source === 'provider') return `Explained with ${name}${via}`;
  if (x.providerCalled) {
    const why = FALLBACK_WORDS[x.fallbackReason ?? ''] ?? 'it returned an error';
    if (!MOCK_ROUTES) return 'AI explanation unavailable right now. Showing the explanation from your numbers.';
    return `${name} did not give a usable answer (${why}). Showing the explanation from your numbers. No other provider was tried.`;
  }
  if (v.result.kind === 'CHECKOUT' && !x.provider) return 'From your numbers, explained on this device';
  return 'From your numbers';
}

const titleCase = (id: string): string => id.charAt(0).toUpperCase() + id.slice(1);

/** The checkout session as the phone's "Last answer from your glasses" card sees it. */
function toLastAnswer(v: CheckoutView): LastAnswer | null {
  const r = v.result;
  if (!r) return null;
  return {
    decision: r.decision,
    title: [r.amountText ?? '', r.categoryId ? titleCase(r.categoryId) : ''].filter(Boolean).join(' · '),
    reason: firstSentence(r.detailText),
    canSave: v.canSave,
    saved: v.saveStatus === 'SAVED' || v.saveStatus === 'DUPLICATE',
    ...(v.inputSource === 'speech' && r.kind === 'CHECKOUT' && v.speechProvider !== null && v.transcript !== null
      ? { heard: `Heard by ${v.speechProvider}: “${v.transcript}”` }
      : {}),
  };
}

/** What the app remembers about the first run, and the Reset app data action. */
interface AppMemory {
  /** The finished first run from an earlier launch, or null (show the first run). */
  readonly onboarding: SavedOnboarding | null;
  /** Settings > Explanation style > your own OpenAI, Claude or OpenRouter key (encrypted on this phone). */
  readonly byok: ByokHooks;
  remember(onboarding: SavedOnboarding): void;
  reset(): void;
  /** Nothing can be saved on this phone this session (no encryption available, key missing, unreadable value). */
  readonly memoryOnly: boolean;
  onMemoryOnlyChange(listener: (memoryOnly: boolean) => void): () => void;
}

/** The finished choice to remember: never an address, never a connection. */
function savedChoice(model: OnboardingModel): SavedOnboarding {
  const s = model.summary();
  const source = s.skipped || (s.source !== 'etherfi' && s.source !== 'wallet') ? 'demo' : s.source;
  return { source, chain: source === 'wallet' ? s.chain : null, skipped: s.skipped };
}

interface DemoHooks {
  /** Shows the phone's Saved tab and brings the phone into view. */
  openSaved(): void;
  /** Hosted build: the consent sentence for the saved key (or the plain "voice needs a key" line). */
  voiceDisclosure(): string;
}

const motion = (): ScrollBehavior => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

function renderCheckoutPanel(
  session: PocketCapCheckoutSession,
  controller: PocketCapShellController,
  speech: PocketCapSpeechCheckout | undefined,
  hooks: DemoHooks,
): { panel: HTMLElement; advanced: HTMLDetailsElement; controls: HTMLElement; metaEl: HTMLElement } {
  const panel = el('section', { className: 'checkout', testId: 'checkout-panel', attrs: { 'aria-label': 'Ask the glasses' } });
  panel.id = 'checkout';
  panel.append(
    el('p', {
      className: 'sim-label',
      testId: 'sim-label',
      text: 'Type what you would say to your glasses; this demo doesn’t listen, and nothing is spent.',
    }),
  );

  const form = el('form', { className: 'say-form', testId: 'checkout-form' });
  const sayLabel = el('label', { className: 'say-label', text: 'Say', attrs: { for: 'say-input' } });
  const input = el('input', {
    testId: 'transcript-input',
    attrs: {
      id: 'say-input',
      type: 'text',
      name: 'transcript',
      placeholder: 'headphones for 150 euros',
      autocomplete: 'off',
      autocapitalize: 'none',
      enterkeyhint: 'go',
    },
  });
  const submit = el('button', { text: 'Ask', testId: 'check-button', attrs: { type: 'submit' } });
  const sayRow = el('div', { className: 'say-row' });
  sayRow.append(input, submit);
  form.append(sayLabel, sayRow);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void session.submitTranscript(input.value, 'typed');
  });

  const fixtures = el('div', { className: 'chips', testId: 'fixtures', attrs: { role: 'group', 'aria-label': 'Try a situation' } });
  let fixturesLocale: string | null = null;
  /** Situation chips follow the shell locale; rebuilt only when it changes (keeps focus stable). */
  const renderFixtures = (locale: keyof typeof CHECKOUT_FIXTURE_PHRASES_BY_LOCALE): void => {
    if (locale === fixturesLocale) return;
    fixturesLocale = locale;
    panel.dataset.locale = locale;
    fixtures.replaceChildren(
      ...CHECKOUT_FIXTURE_PHRASES_BY_LOCALE[locale].map((phrase) => {
        const b = el('button', { text: fixtureChipLabel(locale, phrase.id, phrase.label), testId: `fixture-${phrase.id}`, attrs: { type: 'button', lang: locale } });
        b.addEventListener('click', () => {
          input.value = phrase.transcript;
          void session.submitTranscript(phrase.transcript, 'fixture');
        });
        return b;
      }),
    );
  };
  const tryRow = el('div', { className: 'try-row' });
  tryRow.append(el('span', { className: 'try-label', text: 'Try' }), fixtures);

  // Speech opt-in (session-only, never persisted). Without a speech controller nothing can be sent.
  const speechBox = el('div', { className: 'speech-box', testId: 'speech-box' });
  const consentLabel = el('label', { className: 'speech-consent', attrs: { for: 'speech-consent' } });
  const consentInput = el('input', {
    testId: 'speech-consent',
    attrs: { type: 'checkbox', id: 'speech-consent', name: 'speech-consent' },
  });
  consentInput.checked = false;
  consentInput.disabled = speech === undefined;
  consentLabel.append(consentInput, el('span', { text: MOCK_ROUTES ? SPEECH_CONSENT_LABEL : SPEECH_CONSENT_LABEL_LIVE }));
  consentInput.addEventListener('change', () => speech?.setConsent(consentInput.checked));
  const speechDisclosureEl = el('p', {
    className: 'meta',
    testId: 'speech-disclosure',
    text: MOCK_ROUTES ? SPEECH_DISCLOSURE_MOCK : hooks.voiceDisclosure(),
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
    speechStatusEl.dataset.status = sv.consent || sv.status === 'BLOCKED' ? sv.status : 'IDLE';
    speechStatusEl.textContent = speechStatusText(sv);
    if (!MOCK_ROUTES) speechDisclosureEl.textContent = hooks.voiceDisclosure();
  });

  // Verdict card: headline, one reason, the next step and actions; the rest sits behind "Why?".
  const result = el('div', { className: 'result', testId: 'result', attrs: { 'aria-live': 'polite' } });
  const verdictEl = el('div', { className: 'verdict', testId: 'verdict' });
  const reasonEl = el('p', { className: 'reason', testId: 'verdict-reason' });
  const guidance = el('p', { className: 'guidance', testId: 'decision-guidance' });
  const inputSourceEl = el('div', { className: 'meta', testId: 'input-source' });
  const detailEl = el('div', { className: 'detail', testId: 'detail' });
  const detailLanguageEl = el('div', { className: 'meta', testId: 'detail-language' });
  const interpretSourceEl = el('div', { className: 'meta', testId: 'interpret-source' });
  const heardEl = el('div', { className: 'meta', testId: 'heard-transcript' });
  const explanationEl = el('div', { className: 'explanation', testId: 'explanation' });
  const explanationTextEl = el('div', { className: 'detail', testId: 'explanation-text' });
  const explanationSourceEl = el('div', { className: 'meta', testId: 'explanation-source' });
  explanationEl.append(explanationTextEl, explanationSourceEl);
  const noticeEl = el('div', { className: 'meta', testId: 'notice' });
  const why = el('details', { className: 'why', testId: 'why' });
  const whyBody = el('div', { className: 'why-body' });
  whyBody.append(detailEl, interpretSourceEl, explanationEl, inputSourceEl, heardEl, detailLanguageEl, noticeEl);
  why.append(el('summary', { text: 'Why?' }), whyBody);

  const actions = el('div', { className: 'result-actions' });
  const saveBtn = el('button', { text: 'Save for later', testId: 'save-button', attrs: { type: 'button' } });
  saveBtn.addEventListener('click', () => void session.save());
  const recheckBtn = el('button', { text: 'Recheck', testId: 'recheck-button', attrs: { type: 'button' } });
  recheckBtn.addEventListener('click', () => void session.recheck());
  actions.append(saveBtn, recheckBtn);
  result.append(verdictEl, reasonEl, guidance, actions, why);

  const savedRow = el('div', { className: 'saved-row' });
  const savedEl = el('p', { className: 'meta', testId: 'saved' });
  const savedLink = el('button', { className: 'link-button', text: 'See it on the phone', testId: 'open-saved', attrs: { type: 'button' } });
  savedLink.addEventListener('click', () => hooks.openSaved());
  savedRow.append(savedEl, savedLink);

  // Situations: labelled by what happens, never by the verdict they lead to.
  const synth = el('div', { className: 'chips', testId: 'synthetic-controls', attrs: { role: 'group', 'aria-label': 'Change the situation' } });
  const mk = (change: SyntheticChange, testId: string): HTMLButtonElement => {
    const b = el('button', { text: DEMO_SCENARIO_LABELS[change], testId, attrs: { type: 'button' } });
    b.addEventListener('click', () => session.applySyntheticChange(change));
    return b;
  };
  synth.append(
    // Shared session: cash on hand moves only through a confirmed cash entry (phone app).
    mk('ADD_BANK_DEPOSIT', 'change-add-bank'),
    mk('GO_STALE', 'change-stale'),
    mk('RESET', 'change-reset'),
  );
  const scenarios = el('div', { className: 'scenarios' });
  scenarios.append(el('h3', { text: 'Change the situation' }), synth);

  // Advanced: build details, explanation route, speech, hold-to-talk, lens language, diagnostics.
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
  const stateEl = el('div', { className: 'meta', testId: 'synthetic-state' });
  const controls = el('div', { className: 'controls', attrs: { role: 'group', 'aria-label': 'Glasses controls and lens language' } });
  const metaEl = el('div', { className: 'meta', testId: 'meta' });
  const advanced = el('details', { className: 'advanced', testId: 'dev-tools' });
  const advBody = el('div', { className: 'advanced-body' });
  advBody.append(
    el('h3', { text: 'Explanations' }),
    routeRow,
    disclosureEl,
    el('h3', { text: 'Speech' }),
    speechBox,
    el('h3', { text: 'Glasses controls and lens language' }),
    controls,
    el('h3', { text: 'Diagnostics' }),
    stateEl,
    metaEl,
  );
  advanced.append(el('summary', { text: 'Advanced' }), advBody);

  panel.append(form, tryRow, result, savedRow, scenarios);

  let lastSpokenShown: string | null = null;
  session.subscribe((v: CheckoutView) => {
    const r = v.result;
    renderFixtures(controller.getSnapshot().locale);
    panel.dataset.decision = r ? r.decision : 'NONE';
    verdictEl.textContent = r
      ? `${r.decision}${r.amountText ? ` · ${r.amountText}` : ''}${r.categoryId ? ` · ${titleCase(r.categoryId)}` : ''}${r.kind === 'RECHECK' ? ' (recheck)' : ''}`
      : 'No result yet';
    reasonEl.textContent = r ? firstSentence(r.detailText) : v.canRecheck ? 'Recheck to see the saved item’s current answer.' : 'Pick a situation or type one above.';
    guidance.textContent = r?.decision === 'CLARIFY' ? 'Add the amount and a category (for example, groceries), then ask again.' : r?.decision === 'REFRESH_REQUIRED' ? refreshGuidance(v.syntheticState.stale, v.canRecheck) : '';
    const fromSpeech = r !== null && v.inputSource === 'speech';
    inputSourceEl.textContent = fromSpeech && r.kind === 'CHECKOUT' ? v.inputLabel : '';
    if (fromSpeech && r.kind === 'CHECKOUT' && v.transcript !== null && v.transcript !== lastSpokenShown) input.value = v.transcript;
    lastSpokenShown = fromSpeech ? v.transcript : null;
    // What the speech to text heard and who heard it (real route only): the person can always see it.
    heardEl.textContent = fromSpeech && r.kind === 'CHECKOUT' && v.speechProvider !== null && v.transcript !== null ? `Heard by ${v.speechProvider}: "${v.transcript}"` : '';
    heardEl.hidden = heardEl.textContent === '';
    detailEl.textContent = r ? r.detailText : '';
    detailLanguageEl.textContent = r && r.locale !== 'en' ? `Explanation shown in English (no verified ${r.locale} template yet)` : '';
    routeSelect.value = v.explainRoute;
    const x = v.explanation;
    explanationEl.dataset.status = x ? x.status : 'NONE';
    explanationEl.dataset.source = x ? (x.source === 'provider' ? 'provider' : 'verified_facts_fallback') : 'none';
    explanationEl.dataset.provider = x?.provider ?? '';
    // The template text is already in `detail`: only a provider sentence is added here.
    const providerSentence = x && x.source === 'provider' ? x.text : '';
    explanationTextEl.textContent = providerSentence;
    explanationTextEl.hidden = providerSentence === '';
    explanationSourceEl.textContent = explanationSource(v);
    interpretSourceEl.textContent = interpretationSource(v);
    interpretSourceEl.hidden = interpretSourceEl.textContent === '';
    why.hidden = r === null;
    saveBtn.disabled = !v.canSave;
    recheckBtn.disabled = !v.canRecheck;
    // Save shows on a NO (disabled once it can no longer be saved); other answers have nothing to save.
    saveBtn.hidden = !v.canSave && r?.decision !== 'NO';
    recheckBtn.hidden = !v.canRecheck;
    actions.hidden = saveBtn.hidden && recheckBtn.hidden;
    saveBtn.textContent = v.saveStatus === 'SAVED' || v.saveStatus === 'DUPLICATE' ? 'Saved ✓' : 'Save for later';
    stateEl.textContent = `Demo balances: ${v.syntheticState.description}`;
    savedEl.textContent = `Saved items: ${v.savedCount}${v.savedItem ? ` · Rechecked ${v.savedItem.recheckCount} times` : ''}${v.recheckStatus !== 'NONE' ? ` · ${v.recheckStatus === 'UNCHANGED' ? 'Answer unchanged' : 'Answer updated'}` : ''}`;
    savedLink.hidden = v.savedCount === 0;
    savedRow.hidden = v.savedCount === 0;
    noticeEl.textContent = v.notice;
    panel.dataset.saveStatus = v.saveStatus;
    panel.dataset.recheckStatus = v.recheckStatus;
    panel.dataset.savedCount = String(v.savedCount);
  });
  return { panel, advanced, controls, metaEl };
}

function renderApp(
  root: HTMLElement,
  state: SyntheticSessionState,
  controller: PocketCapShellController,
  session: PocketCapCheckoutSession,
  phone: PhoneController,
  speech: PocketCapSpeechCheckout | undefined,
  etherfi: EtherfiSource,
  returning: boolean,
  memory: AppMemory,
): void {
  const adapter = controller.getAdapter();
  // Demo mode exists only in the browser harness: inside the Even app WebView (native bridge) the
  // page is always the phone app, whatever the URL says, and no Demo DOM is built at all.
  const browserHarness = adapter instanceof BrowserHarnessBridgeAdapter;
  const currentMode = (): AppMode => resolveAppMode({ search: window.location.search, hash: window.location.hash, browserHarness });
  let applyMode: (mode: AppMode) => void = () => undefined;

  // ------------------------------------------------------------ the production phone app
  // Phone app over the SAME session state the glasses checkout reads (cash ledger, wishlist, setup).
  const phonePanel = el('section', { className: 'phone-panel', testId: 'phone-panel', attrs: { 'aria-label': 'Two Cents' } });
  phonePanel.id = 'phone-companion';
  const lastAnswer: LastAnswerSource = {
    subscribe: (listener) => session.subscribe((v) => listener(toLastAnswer(v))),
    save: () => void session.save(),
  };
  /** Empty-state "Try a sample check" (browser harness only): Demo mode, then the Say field. */
  const startSampleCheck = (): void => {
    if (currentMode() !== 'demo') {
      window.location.hash = hashForMode('demo');
      applyMode('demo');
    }
    const say = document.getElementById('say-input');
    say?.scrollIntoView({ block: 'center', behavior: motion() });
    say?.focus({ preventScroll: true });
  };
  // A remembered first run is never shown again; returning from ether.fi resumes at its Connect step.
  const firstRunDone = memory.onboarding !== null && !returning;
  const mount: PhoneMount = mountPhoneSetup(phonePanel, phone, {
    firstRun: !firstRunDone,
    lastAnswer,
    resetData: () => memory.reset(),
    byok: memory.byok,
    ...(browserHarness
      ? {
          demoMode: {
            initial: currentMode() === 'demo',
            onChange: (on: boolean) => {
              window.location.hash = hashForMode(on ? 'demo' : 'app');
            },
          },
          sampleCheck: startSampleCheck,
        }
      : {}),
  });
  const onboardingModel = new OnboardingModel();
  if (returning) onboardingModel.setSource('etherfi');
  else if (memory.onboarding) onboardingModel.restore({ ...memory.onboarding, homeCurrency: state.homeCurrency() });
  else onboardingModel.setHomeCurrency(state.homeCurrency());
  // The Home chip, its sheet, About this data and the profile follow the real source.
  mount.setSaveStatus(!memory.memoryOnly);
  memory.onMemoryOnlyChange((memoryOnly) => mount.setSaveStatus(!memoryOnly));
  const showSource = (): void => {
    const st = etherfi.status();
    const connected = st.phase === 'connected';
    const card = etherfi.cardSpending();
    mount.setDataSource(
      connected
        ? {
            kind: 'etherfi',
            sample: st.sample,
            spending: st.spending === 'ready' && card !== null,
            ...(st.updatedAtIso ? { updated: etherfi.formatUpdated(st.updatedAtIso) } : {}),
          }
        : { kind: 'sample' },
    );
    // Card transactions (merchants included) go to this phone's Spending screen only.
    mount.setCardSpending(
      !connected
        ? { state: 'none' }
        : st.spending === 'ready' && card
          ? { state: 'ready', spending: card, message: st.spendingMessage }
          : st.spending === 'not_shared' || st.spending === 'error'
            ? { state: st.spending === 'not_shared' ? 'notShared' : 'error', message: st.spendingMessage ?? '' }
            : { state: 'none' },
    );
  };
  etherfi.onChange(showSource);
  showSource();
  mountOnboarding(mount.firstRunHost, onboardingModel, {
    live: etherfi,
    startAtSource: returning,
    summaryHost: mount.moneySourceHost,
    onFinish: () => mount.showFirstRun(false),
    onRestart: () => mount.showFirstRun(true),
    onSummary: (text) => mount.setMoneySourceSummary(text),
    onSetupChange: () => memory.remember(savedChoice(onboardingModel)),
    onHomeCurrencyChange: (currency) => {
      // Re-tags the sample profile (refused once cash or saved items exist) and converts the
      // connected balance and card spending again into the new home currency.
      if (state.setHomeCurrency(currency).ok) etherfi.rehome();
    },
  });

  if (!browserHarness) {
    document.body.dataset.mode = 'app';
    mount.setDemoMode(false);
    root.replaceChildren(phonePanel);
    return;
  }

  // ------------------------------------------------------------ Demo mode: lens, Say, situations, Advanced
  const lens = el('section', { className: 'g2-lens', testId: 'lens', attrs: { 'aria-label': 'Even G2 576x288 Preview' } });
  const bannerEl = el('div', { className: 'g2-banner', testId: 'banner' });
  const bodyEl = el('div', { className: 'g2-body' });
  const headlineEl = el('div', { className: 'g2-headline', testId: 'lens-headline' });
  const reasonEl = el('div', { className: 'g2-reason', testId: 'lens-reason' });
  const hintEl = el('div', { className: 'g2-hint', testId: 'lens-hint' });
  bodyEl.append(headlineEl, reasonEl, hintEl);
  lens.append(bannerEl, bodyEl);

  const phoneColumn = el('section', { className: 'demo-phone', testId: 'companion-frame', attrs: { 'aria-label': 'Phone app' } });
  const frame = el('div', { className: 'phone-frame', testId: 'phone-frame' });
  // The viewport (not the scroller) contains the app's fixed tab bar and sheet.
  const frameViewport = el('div', { className: 'phone-viewport' });
  const frameScreen = el('div', { className: 'phone-screen' });
  frameViewport.append(frameScreen);
  frame.append(frameViewport);
  phoneColumn.append(frame, el('p', { className: 'phone-caption', text: 'The phone app, exactly as the Even app shows it.' }));

  const hooks: DemoHooks = {
    voiceDisclosure: () => {
      const saved = memory.byok.saved();
      return saved === null ? VOICE_TEXT.noKey : byokSupportsStt(saved.provider) ? VOICE_TEXT.consent(BYOK_BILLING_NAME[saved.provider]) : VOICE_TEXT.unsupported;
    },
    openSaved: () => {
      mount.goTo('saved');
      frame.scrollIntoView({ block: 'nearest', behavior: motion() });
    },
  };
  const { panel: checkout, advanced, controls, metaEl } = renderCheckoutPanel(session, controller, speech, hooks);

  // Native SDK capture is exclusively controlled by native events: no harness button or blur
  // listener is installed there. Lens language preview stays available.
  if (adapter instanceof BrowserHarnessBridgeAdapter) {
    const pttButton = el('button', { text: 'Hold to talk', testId: 'ptt-button', attrs: { type: 'button', 'aria-pressed': 'false' } });
    pttButton.title = 'Hold Space, Enter or the pointer to send one test audio frame. Wait for cleanup before a new press.';
    const ptt = createHarnessPtt({
      start: () => controller.startPttListening(),
      stop: () => controller.stopPttListening(),
      frame: () => adapter.emitSyntheticPcmFrame(3200, AudioInputSource.Glasses),
      pressed: (value) => pttButton.setAttribute('aria-pressed', String(value)),
    });
    pttButton.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.isTrusted) {
        try {
          pttButton.setPointerCapture(e.pointerId);
        } catch {
          /* detached pointer */
        }
      }
      ptt.press({ source: 'pointer', id: e.pointerId });
    });
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      pttButton.addEventListener(event, (e) => ptt.release({ source: 'pointer', id: e.pointerId }));
    }
    pttButton.addEventListener('keydown', (e) => {
      if (e.code !== 'Space' && e.code !== 'Enter') return;
      e.preventDefault();
      if (!e.repeat) ptt.press({ source: 'keyboard', id: e.code });
    });
    pttButton.addEventListener('keyup', (e) => {
      if (e.code !== 'Space' && e.code !== 'Enter') return;
      e.preventDefault();
      ptt.release({ source: 'keyboard', id: e.code });
    });
    pttButton.addEventListener('blur', () => ptt.keyboardBlur());
    window.addEventListener('blur', () => ptt.release());
    controls.appendChild(pttButton);
  }
  for (const locale of SUPPORTED_LOCALES) {
    const btn = el('button', { text: LOCALE_METADATA[locale].nativeName, attrs: { type: 'button', lang: locale } });
    btn.dataset.testid = `locale-${locale}`;
    btn.setAttribute('aria-label', `Lens language: ${LOCALE_METADATA[locale].englishName}`);
    btn.addEventListener('click', () => {
      void controller.renderSevenScriptSpike(locale);
    });
    controls.appendChild(btn);
  }

  const glasses = el('section', { className: 'demo-panel', testId: 'glasses-stage', attrs: { 'aria-labelledby': 'glasses-title' } });
  const glassesHead = el('div', { className: 'demo-panel-head' });
  glassesHead.append(
    el('h2', { text: 'Glasses', attrs: { id: 'glasses-title' } }),
    el('p', { text: 'Ask the way you would out loud. The answer appears on the lens.' }),
  );
  const lensFrame = el('figure', { className: 'lens-bezel', testId: 'lens-bezel' });
  lensFrame.append(lens, el('figcaption', { className: 'lens-caption', text: 'Simulated Even G2 lens, 576 × 288' }));
  const toPhone = el('button', { className: 'link-button to-phone', text: 'Go to the phone app', testId: 'demo-to-phone', attrs: { type: 'button' } });
  toPhone.addEventListener('click', () => {
    frame.scrollIntoView({ block: 'start', behavior: motion() });
    // The heading of the screen actually showing (the first run or the current tab).
    (frame.querySelector('.pc-firstrun:not([hidden]) h1, .pc-screen:not([hidden]) h1') as HTMLElement | null)?.focus({ preventScroll: true });
  });
  glasses.append(glassesHead, lensFrame, checkout, advanced, toPhone);

  // Demo bar: amber on small screens so Demo mode is never mistaken for the app.
  const demoBar = el('header', { className: 'demo-bar', testId: 'demo-bar' });
  const demoBrand = el('div', { className: 'demo-brand' });
  const icon = cloneLockup('icon', 'demo-icon');
  if (icon) demoBrand.append(icon);
  demoBrand.append(el('span', { className: 'demo-name', text: 'two cents' }), el('span', { className: 'demo-label', text: 'Demo mode' }));
  const exit = el('button', { className: 'demo-exit', text: 'Exit demo', testId: 'demo-exit', attrs: { type: 'button' } });
  exit.addEventListener('click', () => {
    window.location.hash = hashForMode('app');
  });
  demoBar.append(demoBrand, el('p', { className: 'demo-note', testId: 'shell-status', text: 'Sample data. Nothing is connected.' }), exit);

  // Three-step walkthrough: the story a first-time viewer should follow.
  const walk = el('ol', { className: 'walkthrough', testId: 'walkthrough', attrs: { 'aria-label': 'Try it in three steps' } });
  const steps = [
    ['Ask on the glasses', 'Type what you would say, or tap a situation.'],
    ['Save a no for later', 'When the answer is no, tap Save for later.'],
    ['Find it on the phone', 'Open Saved in the phone app and recheck after payday.'],
  ] as const;
  const stepEls = steps.map(([title, body], i) => {
    const li = el('li', { testId: `walkthrough-${i + 1}` });
    li.append(el('span', { className: 'walk-num', text: String(i + 1), attrs: { 'aria-hidden': 'true' } }), el('span', { className: 'walk-title', text: title }), el('span', { className: 'walk-body', text: body }));
    walk.append(li);
    return li;
  });
  session.subscribe((v) => {
    const at = v.savedCount > 0 ? 2 : v.result ? 1 : 0;
    stepEls.forEach((li, i) => {
      li.dataset.state = i < at ? 'done' : i === at ? 'current' : 'todo';
      if (i === at) li.setAttribute('aria-current', 'step');
      else li.removeAttribute('aria-current');
    });
  });

  const stage = el('div', { className: 'demo-stage' });
  stage.append(glasses, phoneColumn);

  applyMode = (mode: AppMode): void => {
    document.body.dataset.mode = mode;
    mount.setDemoMode(mode === 'demo');
    if (mode === 'demo') {
      frameScreen.append(phonePanel);
      root.replaceChildren(demoBar, walk, stage);
    } else {
      root.replaceChildren(phonePanel);
    }
  };
  applyMode(currentMode());
  window.addEventListener('hashchange', () => applyMode(currentMode()));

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
if (root) void boot(root);

async function boot(root: HTMLElement): Promise<void> {
  // ONE authoritative in-memory synthetic state for the whole session (glasses + phone).
  const state = new SyntheticSessionState();
  const controller = new PocketCapShellController();
  // Provider routes only in the MOCK build: same-origin /v1/explain, no credentials. Otherwise no
  // client is created at all and the app never requests /v1.
  // The hosted build also gets a client for the tester's OWN OpenAI/Claude/OpenRouter key, but the route stays
  // 'keyless' (zero requests to /v1) until a key is saved. The credential lives only in memory here (decrypted
  // from the encrypted document) and goes out only as the x-user-ai-provider / x-user-ai-key headers on /v1/explain and /v1/interpret.
  let byokCred: ByokCredential | null = null;
  const transport = createFetchTransport('', (url, init) => fetch(url, { ...init, body: init.body as BodyInit, credentials: 'omit' }));
  const explainClient = createExplainClient(transport, () => byokCred);
  // The same key also reads what the person says (Arm B): /v1/interpret with the same headers, validated on the
  // phone. With no key saved the session never makes that request (keyless local parser, exactly as before).
  const session = new PocketCapCheckoutSession(controller, {
    sharedState: state,
    explain: { client: explainClient, route: 'keyless' },
    interpret: { client: createInterpretClient(transport, () => byokCred), credential: () => byokCred },
  });
  // Speech to text. MOCK build: the scripted loopback route. Hosted build: the REAL Worker route (/v1/stt) with the
  // person's own key; it is used only while a key that supports speech is saved AND the session-only consent is on.
  // Otherwise hold-to-talk says why nothing was sent. The transcript then takes the same path as typed text.
  const speech = new PocketCapSpeechCheckout(
    controller,
    session,
    MOCK_ROUTES
      ? { client: createSttClient(transport) }
      : {
          client: createLiveSttClient(transport, () => byokCred),
          live: {
            availability: () =>
              byokCred === null
                ? { ok: false, reason: 'no_key' }
                : byokSupportsStt(byokCred.provider)
                  ? { ok: true, provider: BYOK_BILLING_NAME[byokCred.provider] }
                  : { ok: false, reason: 'provider_unsupported' },
          },
        },
  );
  const phone = new PhoneController(new SessionPhonePort(state), { now: () => state.nowIso() });
  // Remembered on this phone across launches (setup edits, bills, cash, saved items, first run, the
  // ether.fi sign-in); all of it encrypted. Never the ether.fi access token, balance or card
  // transactions. An unusable value (no encryption, key missing, tampered) starts the app fresh in
  // memory and nothing is saved this session.
  let rememberedOnboarding: SavedOnboarding | null = null;
  const persistence = new AppPersistence(
    new SecureStore({ storage: browserStorage(), keys: indexedDbKeyStore(), crypto: browserCrypto() }),
    () => collectSaved(state, rememberedOnboarding),
  );
  const loaded = await persistence.load();
  byokCred = persistence.byok();
  if (byokCred !== null) session.setExplainRoute(byokCred.provider);
  if (loaded.app && restoreSaved(state, loaded.app)) rememberedOnboarding = loaded.app.onboarding;
  state.subscribe(() => persistence.schedule());
  window.addEventListener('pagehide', () => void persistence.flush());
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void persistence.flush());
  const memory: AppMemory = {
    onboarding: rememberedOnboarding,
    remember: (o) => {
      rememberedOnboarding = o;
      persistence.schedule();
    },
    reset: () => {
      void persistence.clear().finally(() => window.location.reload());
    },
    byok: {
      saved: () => (byokCred === null ? null : { provider: byokCred.provider, masked: maskKey(byokCred.provider, byokCred.key) }),
      save: async (provider, key) => {
        const cred: ByokCredential = { provider, key };
        if (!(await persistence.setByok(cred))) return false;
        byokCred = cred;
        session.setExplainRoute(provider);
        speech.refresh();
        return true;
      },
      test: () => (byokCred === null ? Promise.resolve('error' as const) : testByokKey(explainClient, byokCred.provider)),
      remove: async () => {
        // Only forget the key in this session once the encrypted store no longer holds it.
        if (!(await persistence.setByok(null))) return false;
        byokCred = null;
        session.setExplainRoute('keyless');
        speech.setConsent(false); // the voice consent was for that key
        speech.refresh();
        return true;
      },
      ...(MOCK_ROUTES
        ? {}
        : {
            voice: {
              consent: () => speech.getView().consent,
              setConsent: (on: boolean) => speech.setConsent(on),
              subscribe: (listener) =>
                speech.subscribe((v) => listener({ consent: v.consent, message: v.status === 'BLOCKED' || v.status === 'FAILED' ? v.failure : null })),
            },
          }),
    },
    memoryOnly: persistence.memoryOnly,
    onMemoryOnlyChange: (l) => persistence.onMemoryOnlyChange(l),
  };
  // Changes made by the checkout (Save for later, situation changes) refresh the phone view.
  state.subscribe(() => void phone.load());
  if (new URLSearchParams(window.location.search).get('bench') === '1') attachBenchHook(controller, session, speech);
  // ether.fi, read only: the real connector needs the same-origin Two Cents server; the labelled
  // sample connector exists only in dev builds or with ?etherfiMock=1 in Demo mode.
  const params = new URLSearchParams(window.location.search);
  const demoNow = resolveAppMode({ search: window.location.search, hash: window.location.hash, browserHarness: controller.getAdapter() instanceof BrowserHarnessBridgeAdapter }) === 'demo';
  const useSample = import.meta.env.DEV ? params.get('etherfiMock') !== '0' : params.get('etherfiMock') === '1' && demoNow;
  const connector: EtherfiConnector = useSample
    ? createSampleEtherfiConnector()
    : createEtherfiConnector({
        fetch: (input, init) => window.fetch(input, init),
        origin: window.location.origin,
        storage: window.sessionStorage,
        navigate: (url) => window.location.assign(url),
        connection: loaded.connection,
        onConnection: (c) => void persistence.setConnection(c),
      });
  const etherfi = new EtherfiSource(connector, state, { fetchFxRates: () => fetchFxRates((input, init) => window.fetch(input, init)) });
  const callback: CallbackParams | null = useSample ? null : readCallbackParams(window.location.search);
  if (callback) {
    // Take the one-time code out of the address bar before anything else runs.
    const rest = stripCallbackParams(window.location.search);
    window.history.replaceState(null, '', `${window.location.pathname}${rest}${window.location.hash}`);
  }
  renderApp(root, state, controller, session, phone, speech, etherfi, callback !== null, memory);
  if (callback) void etherfi.handleCallback(callback);
  else if (etherfi.canResume() && rememberedOnboarding?.source === 'etherfi') void etherfi.resume();
  else {
    // A kept sign-in whose first run was never finished with ether.fi is not used: delete it.
    if (etherfi.canResume()) etherfi.disconnect();
    void etherfi.start();
  }
  // A live balance ages: once it passes the freshness limit answers ask for a refresh.
  const checkFresh = (): void => void state.checkLiveFreshness();
  window.setInterval(checkFresh, 30_000);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && checkFresh());
  void phone.load();
  void startCheckoutShell(controller, session);
}
