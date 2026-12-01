import { WalletSource } from './sources/walletSource.ts';
import { mountDemoVoice } from './app/demoVoiceView.ts';
import { friendlyAnswer, friendlyHeadline } from './app/friendlyAnswer.ts';
import { ChatSession } from './app/aiChat.ts';
import { buildChatContext } from './app/aiChatContext.ts';
import { createHarnessPtt, refreshGuidance } from './harnessPtt.ts';
import { AudioInputSource, OsEventTypeList, type EvenHubEvent } from '@evenrealities/even_hub_sdk';
import { SUPPORTED_LOCALES } from './contracts/index.ts';
import { LOCALE_METADATA } from './i18n/index.ts';
import { createAffordClient, createExplainClient, createFetchTransport, createInterpretClient, createLiveSttClient, createPersonaliseClient, createSttClient } from './bff/index.ts';
import { BYOK_INTERPRET_ENABLED } from './interpret/flags.ts';
import {
  BrowserHarnessBridgeAdapter,
  CHECKOUT_FIXTURE_PHRASES_BY_LOCALE,
  fixturePhrasesFor,
  LensRouter,
  PocketCapCheckoutSession,
  PocketCapPersonalise,
  PocketCapSpendingSession,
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
  type TranscriptSink,
  bridgeStorageOf,
  resolveGlassesEventType,
} from './shell/index.ts';
import { LatencyRecorder } from './bench/latency.ts';
import { OnboardingModel, createOnboardingGoalWriter, mountOnboarding, onboardingGoalDefaults } from './onboarding/index.ts';
import { BYOK_BILLING_NAME, VOICE_TEXT, byokSupportsStt, maskKey, testByokKey, type ByokCredential, type ByokHooks } from './app/byok.ts';
import { createHostedAiController, probeHealth, type HostedAiHooks } from './app/hostedAi.ts';
import { AppPersistence, collectSaved, restoreSaved, type SavedOnboarding } from './app/persistence.ts';
import type { SpendingNoteHooks } from './app/spendingNote.ts';
import { SecureStore, browserCrypto, browserStorage, indexedDbKeyStore, type DocumentStore } from './app/secureStore.ts';
import { PACKAGED, apiFetch } from './app/runtime.ts';
import { DeferredDocumentStore, STORAGE_NOT_KEPT_LINE, chooseStorage, pendingStoreOf, storageModeOf, type StorageChoice, type StorageMode } from './app/storageChoice.ts';
import type { PendingStore } from './app/bridgeStore.ts';
import { HANDOFF_COPY } from './app/handoff.ts';
import { createPackagedHandoff, type PackagedHandoff } from './app/handoffSetup.ts';
import {
  PhoneController,
  SessionPhonePort,
  centsToInput,
  deriveCategories,
  firstSentence,
  mountPhoneSetup,
  type LastAnswer,
  type LastAnswerSource,
  type PhoneMount,
} from './phone/index.ts';
import { cloneLockup } from './app/brand.ts';

/** The common categories offered on the optional Limits step of the first run (more in Settings). */
const ONBOARDING_LIMIT_IDS = ['groceries', 'dining', 'transport', 'entertainment', 'shopping'] as const;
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
import { ExchangeSource } from './sources/exchangeSource.ts';
import { isExchangeChoice } from './onboarding/exchangeCopy.ts';
import { fetchFxRates } from './fx/client.ts';
import { PlanController, SUB_HEADER, createBillingClient, readBillingReturn, stripBillingParams, markCheckoutOrigin, takeCheckoutOrigin, type CheckoutOrigin, parseBillingConfig, type BillingReturn, type PlanHooks } from './app/plan.ts';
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

/** Which provider read the purchase (BYOK key or included demo AI). */
function interpretationSource(v: CheckoutView): string {
  const i = v.interpretation;
  if (!i || !v.result) return '';
  if (v.aiAnswer) return '';
  if (i.hosted) {
    return i.mode === 'READ_BY_PROVIDER'
      ? 'Read by Two Cents demo AI; the amount was checked on this device.'
      : 'Two Cents demo AI could not be reached, so this was read on this device.';
  }
  const name = BYOK_BILLING_NAME[i.provider];
  return i.mode === 'READ_BY_PROVIDER'
    ? `Read by your ${name} key; the amount was checked on this device.`
    : `Your ${name} key could not be reached, so this was read on this device.`;
}

/** Who decided an AI answer (shown on the phone next to the explanation; the on-device answer says so itself). */
function aiAnswerLabel(a: NonNullable<CheckoutView['aiAnswer']>): string {
  return a.hosted ? 'Answered by Two Cents demo AI' : `Answered by your ${BYOK_BILLING_NAME[a.provider as keyof typeof BYOK_BILLING_NAME] ?? 'AI'} key`;
}

/** The single, honest source line for the explanation (inside the verdict card's "Why?"). */
function explanationSource(v: CheckoutView, hostedActive = false): string {
  const x = v.explanation;
  if (!v.result) return '';
  if (v.aiAnswer) return aiAnswerLabel(v.aiAnswer);
  if (!x) return 'From your numbers';
  const name = x.provider
    ? MOCK_ROUTES
      ? PROVIDER_NAMES[x.provider]
      : hostedActive
        ? 'Two Cents demo AI'
        : `AI (your ${BYOK_BILLING_NAME[x.provider]} key)`
    : '';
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

/** The checkout session as the phone's "Last answer" card sees it. */
function toLastAnswer(v: CheckoutView, origin: 'glasses' | 'phone', hostedActive = false): LastAnswer | null {
  const r = v.result;
  if (!r) return null;
  const x = v.explanation;
  const explainedByAi = x?.source === 'provider';
  const readByAi = v.interpretation?.mode === 'READ_BY_PROVIDER';
  let aiLabel: string | undefined;
  if (v.aiAnswer) {
    aiLabel = aiAnswerLabel(v.aiAnswer);
  } else if (explainedByAi || readByAi) {
    const isHosted = v.interpretation?.hosted === true || hostedActive;
    if (isHosted) {
      aiLabel = explainedByAi ? 'Explained with Two Cents demo AI' : 'Read by Two Cents demo AI · checked on this device';
    } else {
      const p = x?.provider ?? v.interpretation?.provider;
      if (p) aiLabel = explainedByAi ? `Explained with AI (your ${BYOK_BILLING_NAME[p]} key)` : `Read by your ${BYOK_BILLING_NAME[p]} key · checked on this device`;
    }
  }
  return {
    decision: r.decision,
    title: [
      v.aiAnswer?.quotedPrice && r.amountText ? `${v.aiAnswer.quotedPrice} ≈ ${r.amountText}` : (r.amountText ?? ''),
      v.aiAnswer?.itemLabel ?? (r.categoryId ? titleCase(r.categoryId) : ''),
    ].filter(Boolean).join(' · '),
    reason: v.aiAnswer ? v.aiAnswer.explanation : explainedByAi ? x.text : r.facts ? friendlyAnswer(r.facts) : firstSentence(r.detailText),
    canSave: v.canSave,
    saved: v.saveStatus === 'SAVED' || v.saveStatus === 'DUPLICATE',
    origin: v.inputSource === 'fixture' || v.inputSource === 'speech' ? 'glasses' : origin,
    ...(aiLabel ? { aiLabel } : {}),
    ...(v.inputSource === 'speech' && r.kind === 'CHECKOUT' && v.speechProvider !== null && v.transcript !== null
      ? { heard: `Heard by ${v.speechProvider}: “${v.transcript}”` }
      : {}),
  };
}

/** What the app remembers about the first run, and the Reset app data action. */
interface AppMemory {
  /** The lens router: every transcript (speech, the Say form, Demo chips) goes through it. */
  readonly lens: TranscriptSink;
  readonly purchaseConsent: (context: boolean, note: boolean) => void;
  readonly spendingNote: SpendingNoteHooks;
  /** The finished first run from an earlier launch, or null (show the first run). */
  readonly onboarding: SavedOnboarding | null;
  /** Settings > Explanation style > your own OpenAI, Claude or OpenRouter key (encrypted on this phone). */
  readonly byok: ByokHooks;
  /** Optional server-funded demo AI discovered via /health. */
  readonly hostedAi: HostedAiHooks;
  readonly chat: ChatSession;
  /** The Two Cents plan (Stripe Checkout); billing is offered only when the server says it is set up. */
  readonly plan: PlanController;
  /** True when the server-funded demo AI is currently handling AI requests (no BYOK key saved). */
  isHostedAiActive(): boolean;
  remember(onboarding: SavedOnboarding): void;
  /** Like remember, but resolves only after the encrypted copy is written (used right before leaving for Stripe). */
  rememberNow(onboarding: SavedOnboarding): Promise<void>;
  reset(): void;
  /** Nothing can be saved on this phone this session (no encryption available, key missing, unreadable value). */
  readonly memoryOnly: boolean;
  onMemoryOnlyChange(listener: (memoryOnly: boolean) => void): () => void;
  /** Where the saved document lives (decided once at start; see src/app/storageChoice.ts). */
  readonly storage: {
    /** 'bridge' (the Even app's storage, package build), 'browser' (the encrypted browser store) or 'memory' (nothing is saved). */
    mode(): StorageMode;
    /** Package build only: the Even app's storage could not be used, so settings may not survive a restart. */
    readonly notKept: boolean;
    /** The pending-handoff accessors (the Even app's storage); null when that storage is not in use. */
    readonly pending: PendingStore | null;
  };
}

/** The finished choice to remember: never an address, never a connection. */
function savedChoice(model: OnboardingModel): SavedOnboarding {
  const s = model.summary();
  const source = s.skipped || !(s.source === 'etherfi' || s.source === 'wallet' || isExchangeChoice(s.source)) ? 'demo' : s.source;
  return { source, chain: source === 'wallet' ? s.chain : null, skipped: s.skipped };
}

interface DemoHooks {
  /** The lens router (a spending session may take a transcript instead of checkout). */
  lens: TranscriptSink;
  /** Opens Saved for later on Home and brings the phone into view. */
  openSaved(): void;
  /** Marks the next checkout submission as coming from the glasses panel. */
  onGlassesAsk(): void;
  /** True when the server-funded demo AI is active (no BYOK key saved). */
  isHostedAiActive(): boolean;
  /** Hosted build: the consent sentence for the saved key (or the plain "voice needs a key" line). */
  voiceDisclosure(): string;
}

const motion = (): ScrollBehavior => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

function renderCheckoutPanel(
  session: PocketCapCheckoutSession,
  controller: PocketCapShellController,
  speech: PocketCapSpeechCheckout | undefined,
  hooks: DemoHooks,
  homeCurrency: () => 'EUR' | 'USD' | 'GBP' = () => 'EUR',
): { panel: HTMLElement; advanced: HTMLDetailsElement; controls: HTMLElement; metaEl: HTMLElement } {
  const panel = el('section', { className: 'checkout', testId: 'checkout-panel', attrs: { 'aria-label': 'Ask the glasses' } });
  panel.id = 'checkout';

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
    hooks.onGlassesAsk();
    void hooks.lens.submitTranscript(input.value, 'typed');
  });
  // Demo voice (browser speech recognition, demo page only): the heard text goes into the Say box and this callback
  // presses Ask, so it takes the same path as typed text. To route it elsewhere, change this one callback.
  form.append(mountDemoVoice({ input, submit: () => submit.click(), locale: () => controller.getSnapshot().locale }));

  const fixtures = el('div', { className: 'chips', testId: 'fixtures', attrs: { role: 'group', 'aria-label': 'Try a situation' } });
  let fixturesKey: string | null = null;
  /** Situation chips follow the shell locale; rebuilt only when it changes (keeps focus stable). */
  const renderFixtures = (locale: keyof typeof CHECKOUT_FIXTURE_PHRASES_BY_LOCALE): void => {
    const home = homeCurrency();
    input.placeholder = `headphones for 150 ${home === 'USD' ? 'dollars' : home === 'GBP' ? 'pounds' : 'euros'}`;
    startChip.textContent = `Tonight, fifty ${spokenWord()}`;
    if (`${locale}|${home}` === fixturesKey) return;
    fixturesKey = `${locale}|${home}`;
    panel.dataset.locale = locale;
    fixtures.replaceChildren(
      ...fixturePhrasesFor(locale, home).map((phrase) => {
        const b = el('button', { text: fixtureChipLabel(locale, phrase.id, phrase.label), testId: `fixture-${phrase.id}`, attrs: { type: 'button', lang: locale } });
        b.addEventListener('click', () => {
          input.value = phrase.transcript;
          hooks.onGlassesAsk();
          void hooks.lens.submitTranscript(phrase.transcript, 'fixture');
        });
        return b;
      }),
    );
  };
  const tryRow = el('div', { className: 'try-row' });
  tryRow.append(el('span', { className: 'try-label', text: 'Try' }), fixtures);

  // Spending session on the lens: chips speak the phrases, Tap / Double tap send REAL glasses events through the harness adapter.
  const sessionRow = el('div', { className: 'try-row', testId: 'session-demo' });
  const sessionChips = el('div', { className: 'chips', testId: 'session-fixtures', attrs: { role: 'group', 'aria-label': 'Try a spending session' } });
  const spokenWord = (): string => (homeCurrency() === 'USD' ? 'dollars' : homeCurrency() === 'GBP' ? 'pounds' : 'euros');
  const sessionChip = (testId: string, text: () => string): HTMLButtonElement => {
    const b = el('button', { text: text(), testId, attrs: { type: 'button' } });
    b.addEventListener('click', () => {
      input.value = b.textContent ?? '';
      hooks.onGlassesAsk();
      void hooks.lens.submitTranscript(b.textContent ?? '', 'fixture');
    });
    return b;
  };
  const startChip = sessionChip('fixture-session-start', () => `Tonight, fifty ${spokenWord()}`);
  sessionChips.append(startChip, sessionChip('fixture-session-item', () => 'Drinks, twelve'), sessionChip('fixture-session-taxi', () => 'Taxi, forty-five'));
  sessionRow.append(el('span', { className: 'try-label', text: 'Session' }), sessionChips);
  // Personalise by voice: chips speak a setup change through the router like the session chips; the lens asks for a tap.
  const personaliseChips = el('div', { className: 'chips', testId: 'personalise-fixtures', attrs: { role: 'group', 'aria-label': 'Try changing your setup by voice' } });
  for (const [testId, phrase] of [['fixture-personalise-limit', 'Dining limit, 200 euros'], ['fixture-personalise-payday', 'Payday is the 25th'], ['fixture-personalise-pause', 'Pause my goal']] as const) {
    personaliseChips.append(sessionChip(testId, () => phrase));
  }
  sessionRow.append(el('span', { className: 'try-label', text: 'Change' }), personaliseChips);
  const harness = controller.getAdapter();
  if (harness instanceof BrowserHarnessBridgeAdapter) {
    const glassesEvent = (testId: string, text: string, eventType: OsEventTypeList): HTMLButtonElement => {
      const b = el('button', { text, testId, attrs: { type: 'button' } });
      b.addEventListener('click', () => harness.emitTestEvent({ sysEvent: { eventType } } as unknown as EvenHubEvent));
      return b;
    };
    sessionChips.append(glassesEvent('harness-tap', 'Tap', OsEventTypeList.CLICK_EVENT), glassesEvent('harness-double-tap', 'Double tap', OsEventTypeList.DOUBLE_CLICK_EVENT));
  }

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
  // Empty and hidden; filled only by the opt-in local ChatGPT-plan mode (owner-run dev server).
  why.before(el('div', { testId: 'slot-result-extra', attrs: { hidden: '' } }));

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

  panel.append(form, tryRow, sessionRow, result, savedRow, scenarios);

  let lastSpokenShown: string | null = null;
  session.subscribe((v: CheckoutView) => {
    const r = v.result;
    renderFixtures(controller.getSnapshot().locale);
    panel.dataset.decision = r ? r.decision : 'NONE';
    verdictEl.textContent = r
      ? `${friendlyHeadline(r.decision)}${r.amountText ? ` · ${r.amountText}` : ''}${r.categoryId ? ` · ${titleCase(r.categoryId)}` : ''}${r.kind === 'RECHECK' ? ' (recheck)' : ''}`
      : '';
    reasonEl.textContent = r ? (v.explanation?.source === 'provider' ? v.explanation.text : r.facts ? friendlyAnswer(r.facts) : firstSentence(r.detailText)) : v.canRecheck ? 'Recheck to see the saved item’s current answer.' : '';
    // No placeholder card: the result card exists only once there is an answer (or a saved item to recheck).
    verdictEl.hidden = r === null;
    reasonEl.hidden = reasonEl.textContent === '';
    result.hidden = r === null && !v.canRecheck;
    guidance.textContent = r?.decision === 'CLARIFY' ? 'Say the price, for example “VR headset for 600 euros”, then ask again.' : r?.decision === 'REFRESH_REQUIRED' ? refreshGuidance(v.syntheticState.stale, v.canRecheck) : '';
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
    explanationSourceEl.textContent = explanationSource(v, hooks.isHostedAiActive());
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

/** The controller as the plain hooks the screens use (bound, so they can be spread). */
function hooksOf(c: PlanController, origin: CheckoutOrigin): PlanHooks {
  return {
    view: () => c.view(),
    onChange: (l) => c.onChange(l),
    // The caller's pre-navigation work (the finished first run) is awaited, then the origin is noted for a canceled return.
    // The origin is also handed to the controller: the package build keeps it with the checkout handoff instead.
    startCheckout: (before) =>
      c.startCheckout(async () => {
        try {
          await before?.();
        } finally {
          markCheckoutOrigin(safeSessionStorage(), origin);
        }
      }, origin),
    cancel: () => c.cancel(),
    manageCard: () => c.manageCard(),
    refresh: () => c.refresh(),
    dismissNotice: () => c.dismissNotice(),
  };
}

function safeSessionStorage(): Storage | null {
  try {
    return window.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** Stands in where the tab's storage is missing or blocked: keeps nothing, never throws. */
const NO_STORAGE: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };

/**
 * Package build only: where a checkout handoff that finished or ended puts the person. The website gets to the same
 * places by reloading (on the app after Checkout; on the plan step or Settings > Plan after a canceled one).
 */
interface HandoffPlaces {
  planStarted(from: CheckoutOrigin): void;
  checkoutEnded(from: CheckoutOrigin): void;
}

/** Package build only: the handoffs and the slot the phone screen fills in once it is drawn. Null on the website. */
interface HandoffUi {
  readonly handoff: PackagedHandoff;
  readonly places: { current: HandoffPlaces | null };
}

/** Package build: how long the phone screen waits for the glasses shell before it stops waiting for the bridge. */
const PACKAGED_SHELL_WAIT_MS = 5000;

function renderApp(
  root: HTMLElement,
  state: SyntheticSessionState,
  controller: PocketCapShellController,
  session: PocketCapCheckoutSession,
  phone: PhoneController,
  speech: PocketCapSpeechCheckout | undefined,
  etherfi: EtherfiSource,
  exchange: ExchangeSource,
  returning: boolean,
  returningCurrencyChosen: boolean,
  memory: AppMemory,
  billingReturn: BillingReturn | null,
  checkoutFrom: CheckoutOrigin | null,
  handoffUi: HandoffUi | null,
  onHomeCurrencyChosen?: () => void,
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
  let lastCheckOrigin: 'glasses' | 'phone' = 'glasses';
  const lastAnswer: LastAnswerSource = {
    subscribe: (listener) => session.subscribe((v) => listener(toLastAnswer(v, lastCheckOrigin, memory.isHostedAiActive()))),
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
  // A canceled checkout returns to the last first-run step (How should Two Cents think?).
  const backToPlan = billingReturn?.kind === 'cancel' && checkoutFrom === 'onboarding' && memory.onboarding !== null && !returning;
  const firstRunDone = memory.onboarding !== null && !returning && !backToPlan;
  const mount: PhoneMount = mountPhoneSetup(phonePanel, phone, {
    firstRun: !firstRunDone,
    lastAnswer,
    checkPurchase: {
      submit: async (text) => {
        lastCheckOrigin = 'phone';
        await session.submitTranscript(text, 'typed');
      },
    },
    resetData: () => memory.reset(),
    byok: memory.byok,
    hostedAi: memory.hostedAi,
    purchaseConsent: memory.purchaseConsent,
    chat: { session: memory.chat, context: (includeNote) => {
      const xs = exchange.status(), es = etherfi.status();
      const realAccountPresent = wallet.selected() || xs.saved || xs.provider !== null || ((es.phase === 'connected' || es.phase === 'connecting') && !es.sample) || etherfi.canResume();
      const competingSources = !wallet.selected() && xs.phase === 'connected' && es.phase === 'connected';
      const source = wallet.selected() || competingSources ? null : xs.phase === 'connected' ? xs : es.phase === 'connected' ? es : null;
      const bank = state.liveBank();
      // With two connected sources the untagged bank cannot be attributed safely.
      const matchingBank = wallet.matches(bank) ? bank : !wallet.selected() && source && !(xs.phase === 'connected' && es.phase === 'connected')
        && (source === xs ? exchange.ownsBank() : etherfi.ownsBank())
        && bank?.fetchedAtIso === source.updatedAtIso ? bank : null;
      const card = source === xs ? exchange.cardSpending() : source === es ? etherfi.cardSpending() : null;
      // The synthetic sample profile is dated by the session clock; judge its freshness against that, not the wall clock.
      const sampleOnly = !realAccountPresent && !competingSources;
      return buildChatContext({ snapshot: state.snapshot(), setup: state.getSetup(), nowIso: sampleOnly ? state.nowIso() : new Date().toISOString(), realAccountPresent, competingSources,
        // Sample data is a preview, so chat may use the synthetic sample profile in either mode, but only while no real account
        // exists: the builder reports source 'live' (and omits every sample field) whenever a real or ambiguous account is present.
        allowSyntheticFixtures: true,
        bank: matchingBank, card: source?.spending === 'ready' ? card : null, cardFetchedAtIso: source?.updatedAtIso ?? null, cashEntries: state.cashEntries(), includeNote, note: memory.spendingNote.note() });
    } },
    plan: hooksOf(memory.plan, 'settings'),
    spendingNote: memory.spendingNote,
    storedInEvenApp: () => memory.storage.mode() === 'bridge',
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
  if (returning) {
    onboardingModel.setSource('etherfi');
    if (returningCurrencyChosen) onboardingModel.setHomeCurrency(state.homeCurrency());
  } else if (memory.onboarding) {
    onboardingModel.restore({ ...memory.onboarding, homeCurrency: state.homeCurrency() });
    if (backToPlan) onboardingModel.back(); // done -> the last step again
  } else onboardingModel.initHomeCurrency(state.homeCurrency());
  // The Home chip, its sheet, About this data and the profile follow the real source.
  // A canceled checkout that was started from Settings returns to Settings > Plan (once billing is known to be offered).
  if (billingReturn?.kind === 'cancel' && checkoutFrom === 'settings' && firstRunDone) {
    const off = memory.plan.onChange(() => {
      if (!memory.plan.offered()) return;
      off();
      mount.openPlan();
    });
  }
  mount.setSaveStatus(!memory.memoryOnly);
  memory.onMemoryOnlyChange((memoryOnly) => mount.setSaveStatus(!memoryOnly));
  if (memory.storage.notKept) mount.setStorageNotice(STORAGE_NOT_KEPT_LINE);
  const wallet = new WalletSource(state, () => state.homeCurrency(), () => showSource());
  const showSource = (): void => {
    if (wallet.selected()) { mount.setDataSource({ kind: 'wallet', spending: false }); mount.setCardSpending({ state: 'none' }); return; }
    const xs = exchange.status();
    if (xs.phase === 'connected' && xs.provider !== null) {
      // A Bitpanda Card / Coinbase / Bybit Card key supplies this phone's spending views.
      const xCard = exchange.cardSpending();
      mount.setDataSource({
        kind: 'exchange',
        provider: xs.provider,
        spending: xs.spending === 'ready' && xCard !== null,
        ...(xs.updatedAtIso ? { updated: exchange.formatUpdated(xs.updatedAtIso) } : {}),
      });
      mount.setCardSpending(
        xs.spending === 'ready' && xCard ? { state: 'ready', spending: xCard, message: xs.spendingMessage } : xs.spending === 'error' ? { state: 'error', message: xs.spendingMessage ?? '' } : { state: 'none' },
      );
      return;
    }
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
    // Merchants stay on Spending; Home uses only the daily sum of counted card expenses.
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
  exchange.onChange(showSource);
  if (onboardingModel.source === 'wallet') wallet.invalidate();
  showSource();
  const writeOnboardingGoals = createOnboardingGoalWriter(state);
  const onboarding = mountOnboarding(mount.firstRunHost, onboardingModel, {
    storedInEvenApp: () => memory.storage.mode() === 'bridge',
    spendingNote: memory.spendingNote,
    live: etherfi,
    wallet,
    exchange,
    startAtSource: returning,
    startAtPlan: backToPlan,
    plan: hooksOf(memory.plan, 'onboarding'),
    byok: memory.byok,
    summaryHost: mount.moneySourceHost,
    onFinish: () => mount.showFirstRun(false),
    onRestart: () => mount.showFirstRun(true),
    onSummary: (text) => mount.setMoneySourceSummary(text),
    onSetupChange: () => memory.rememberNow(savedChoice(onboardingModel)),
    ...(onHomeCurrencyChosen ? { onHomeCurrencyChosen } : {}),
    onHomeCurrencyChange: (currency) => {
      // Re-tags the sample profile (refused once cash or saved items exist) and converts the
      // connected balance and card spending again into the new home currency.
      if (state.setHomeCurrency(currency).ok) {
        if (wallet.selected()) wallet.invalidate();
        etherfi.rehome();
        exchange.rehome();
      }
    },
    initialLimits: () => {
      const caps = deriveCategories(state.snapshot());
      return ONBOARDING_LIMIT_IDS.flatMap((id) => {
        const c = caps.find((x) => x.id === id);
        return c ? [{ categoryId: c.id, label: c.label, currentText: c.monthlyLimitCents !== undefined ? centsToInput(c.monthlyLimitCents) : '' }] : [];
      });
    },
    onLimits: async (inputs) => {
      if (!phone.getState().data) await phone.load();
      for (const i of inputs) {
        if (!(await phone.saveCategoryCap({ categoryId: i.categoryId, label: i.label, limitText: i.limitText }))) {
          const op = phone.getState().ops.cap;
          return op?.kind === 'FAILED' ? op.failure.message : 'Could not save the limit.';
        }
      }
      return null;
    },
    initialGoals: () => ({ ...onboardingGoalDefaults(state), paydayDate: state.getSetup().nextPaydayIso.slice(0, 10) }),
    onPaydayGoal: writeOnboardingGoals,
  });
  // Package build only: the one handoff panel, inside the phone app's root so it covers the first run and Settings alike.
  if (handoffUi !== null) {
    handoffUi.handoff.mount(mount.root, { fallbackFocus: () => mount.focusHeading() });
    handoffUi.places.current = {
      // The first run closes in place (the website reloads into the app after Checkout).
      planStarted: (from) => {
        if (from === 'onboarding') onboarding.planStarted();
      },
      // As after a canceled Checkout on the website: the plan step of the first run again, or Settings > Plan.
      checkoutEnded: (from) => {
        if (from === 'onboarding') onboarding.reopenPlan();
        else if (memory.plan.offered()) mount.openPlan();
      },
    };
  }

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
  bannerEl.hidden = true;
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
      if (saved === null && memory.isHostedAiActive()) return VOICE_TEXT.consentPlan;
      return saved === null ? VOICE_TEXT.noKey : byokSupportsStt(saved.provider) ? VOICE_TEXT.consent(BYOK_BILLING_NAME[saved.provider]) : VOICE_TEXT.unsupported;
    },
    openSaved: () => {
      mount.goTo('saved');
      frame.scrollIntoView({ block: 'nearest', behavior: motion() });
    },
    onGlassesAsk: () => {
      lastCheckOrigin = 'glasses';
    },
    isHostedAiActive: () => memory.isHostedAiActive(),
    lens: memory.lens,
  };
  const { panel: checkout, advanced, controls, metaEl } = renderCheckoutPanel(session, controller, speech, hooks, () => state.homeCurrency());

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
    el('h2', { text: 'Even Realities G2s', attrs: { id: 'glasses-title' } }),
  );
  const lensFrame = el('figure', { className: 'lens-bezel', testId: 'lens-bezel' });
  const lensCaption = el('figcaption', { className: 'lens-caption' });
  const echoSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  echoSvg.setAttribute('class', 'g2-echo');
  echoSvg.setAttribute('viewBox', '0 0 6 6');
  echoSvg.setAttribute('width', '6');
  echoSvg.setAttribute('height', '6');
  echoSvg.setAttribute('aria-hidden', 'true');
  const echoDot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  echoDot.setAttribute('cx', '3');
  echoDot.setAttribute('cy', '3');
  echoDot.setAttribute('r', '3');
  echoDot.setAttribute('fill', '#7dff9b');
  echoSvg.append(echoDot);
  lensCaption.append(echoSvg, document.createTextNode('Simulated Even G2 lens, 576 × 288 · Sample data'));
  lensFrame.append(lens, lensCaption);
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
  demoBrand.append(el('span', { className: 'demo-name', text: 'two cents' }));
  const exit = el('button', { className: 'demo-exit', text: 'Exit demo', testId: 'demo-exit', attrs: { type: 'button' } });
  exit.addEventListener('click', () => {
    window.location.hash = hashForMode('app');
  });
  demoBar.append(demoBrand, exit);
  advanced.append(el('p', { className: 'demo-note', testId: 'shell-status', text: 'Simulator uses sample data for this session. Phone source details identify any connected accounts.' }));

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
  const hostedAi = createHostedAiController();
  const chat = new ChatSession(async (url, init) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    const hostedCall = url === '/v1/chat' && !('x-user-ai-key' in headers);
    const sub = hostedCall ? (planCtl?.subscriptionHeader() ?? null) : null;
    const res = await apiFetch(url, {
      ...init,
      headers: sub !== null ? { ...headers, [SUB_HEADER]: sub } : headers,
      redirect: 'error',
    });
    if (hostedCall && res.status === 402) planCtl?.noteRequired();
    return res;
  });
  let chatCapability = false;
  // The Two Cents plan: created once the encrypted store is read (below). Until then (and in builds without a server) the
  // included AI behaves exactly as before.
  let planCtl: PlanController | null = null;
  const hostedWanted = (): boolean => byokCred === null && hostedAi.provider() !== null;
  // With the server asking for a plan and none usable here, the included AI is not used at all (no request, no 402):
  // the local reader answers, and the plan is mentioned once, in context.
  const isHostedActive = (): boolean => hostedWanted() && (planCtl?.hostedAllowed() ?? true);
  const activeInterpretCred = () => {
    if (hostedWanted() && planCtl !== null && !planCtl.hostedAllowed()) planCtl.noteRequired();
    return byokCred !== null ? byokCred : isHostedActive() ? { provider: hostedAi.provider()!, hosted: true } : null;
  };
  // Hosted-AI requests (no own key) carry the subscription id; a 402 plan_required means the plan is missing or ended.
  const transport = createFetchTransport('', async (url, init) => {
    const hostedCall = /^\/v1\/(?:interpret|personalise|explain|stt|afford)$/.test(url) && !('x-user-ai-key' in init.headers);
    const sub = hostedCall ? (planCtl?.subscriptionHeader() ?? null) : null;
    const res = await apiFetch(url, { ...init, headers: sub !== null ? { ...init.headers, [SUB_HEADER]: sub } : init.headers, body: init.body as BodyInit, credentials: 'omit' });
    if (hostedCall && res.status === 402) planCtl?.noteRequired();
    return res;
  });
  const explainClient = createExplainClient(transport, () => byokCred);
  // Demo page (browser harness, #/demo): the hosted AI answers SAMPLE data without a plan, a key or the purchase consent step
  // (only the untouched built-in sample: an edited or restored setup needs the consent; the Worker bounds it with its own daily counter). The phone app and connected data never use it.
  const demoSampleAi = (): 'openai' | 'openrouter' | null =>
    resolveAppMode({
      search: window.location.search,
      hash: window.location.hash,
      browserHarness: controller.getAdapter() instanceof BrowserHarnessBridgeAdapter,
    }) === 'demo'
      ? hostedAi.provider()
      : null;
  // The same key (or the server-funded demo AI when /health advertises it and no key is saved) also reads what the
  // person says (Arm B): /v1/interpret, validated on the phone. Without either, no request is made (local parser).
  const session = new PocketCapCheckoutSession(controller, {
    sharedState: state,
    afford: {
      client: createAffordClient(transport, () => byokCred, () => isHostedActive() || demoSampleAi() !== null),
      note: () => persistence.note() ?? '',
      demoSample: demoSampleAi,
    },
    explain: { client: explainClient, route: 'keyless' },
    interpret: { client: createInterpretClient(transport, () => byokCred, { allowHosted: isHostedActive }), credential: activeInterpretCred },
  });
  // The lens router: every transcript goes through it; a spending session registers as a flow, checkout is the default.
  const lensRouter = new LensRouter(session);
  const spendingSession = new PocketCapSpendingSession(controller, state);
  lensRouter.register(spendingSession);
  // Personalise by voice (English): registered AFTER the session, so a running session still wins every transcript. It reads a
  // spoken setup change with its local grammar first; /v1/personalise is asked only when that finds nothing AND an AI mode is
  // on (the same plan / own-key choice as purchases). Nothing is applied without a tap.
  lensRouter.register(
    new PocketCapPersonalise(controller, state, {
      passThrough: session,
      client: createPersonaliseClient(transport, () => byokCred, { allowHosted: isHostedActive }),
      aiAvailable: () => BYOK_INTERPRET_ENABLED && activeInterpretCred() !== null,
    }),
  );
  lensRouter.attach(controller);
  session.setLensGuard(() => lensRouter.ownsLens());
  const activeChatAuth = () =>
    byokCred !== null ? byokCred : isHostedActive() ? { provider: hostedAi.provider()!, hosted: true as const } : null;
  const syncAiRoute = (): void => {
    session.setExplainRoute(byokCred !== null ? byokCred.provider : isHostedActive() ? hostedAi.provider()! : 'keyless');
    chat.configure(chatCapability, activeChatAuth());
  };
  hostedAi.subscribe(syncAiRoute);
  // Speech to text. MOCK build: the scripted loopback route. Hosted build: the REAL Worker route (/v1/stt) with the
  // person's own key; it is used only while a key that supports speech is saved AND the session-only consent is on.
  // Otherwise hold-to-talk says why nothing was sent. The transcript then takes the same path as typed text.
  const speech = new PocketCapSpeechCheckout(
    controller,
    session,
    MOCK_ROUTES
      ? { client: createSttClient(transport) }
      : {
          client: createLiveSttClient(transport, () => byokCred, () => byokCred === null && isHostedActive()),
          live: {
            availability: () =>
              byokCred === null
                ? isHostedActive()
                  ? { ok: true, provider: 'Two Cents', plan: true }
                  : { ok: false, reason: 'no_key' }
                : byokSupportsStt(byokCred.provider)
                  ? { ok: true, provider: BYOK_BILLING_NAME[byokCred.provider] }
                  : { ok: false, reason: 'provider_unsupported' },
          },
        },
  );
  // Hosted website: the glasses shell starts last (end of boot), as before. Package build (inside the Even app): it starts
  // HERE, before any storage is touched, so the lens gets its first frame whatever the phone's storage does; the saved
  // document is then read through the bridge that the shell has just connected. Neither wait below can hang: the bridge
  // connect has its own timeout and the wait for the shell is capped.
  const shellStart: Promise<void> | null = PACKAGED
    ? startCheckoutShell(controller, session).then(
        () => undefined,
        () => undefined,
      )
    : null;
  const shellSettled: Promise<void> =
    shellStart === null ? Promise.resolve() : Promise.race([shellStart, new Promise<void>((resolve) => window.setTimeout(resolve, PACKAGED_SHELL_WAIT_MS))]);
  // The browser store (hosted: the only store; package: the fallback). Built lazily and guarded: a WebView without Web
  // Storage, a key database or WebCrypto gives null parts or throws, and either way the app runs from memory.
  const browserStore = (): DocumentStore | null => {
    try {
      return new SecureStore({ storage: browserStorage(), keys: indexedDbKeyStore(), crypto: browserCrypto() });
    } catch {
      return null;
    }
  };
  // Package build only: decided once the shell has had its chance to connect the bridge. The bridge storage is used when
  // the adapter offers it and a probe value reads back; otherwise the browser store (and Settings says so).
  let storageChoice: StorageChoice | null = null;
  const packagedStore = (): Promise<DocumentStore | null> =>
    shellSettled
      .then(() => chooseStorage({ packaged: true, bridge: bridgeStorageOf(controller.getAdapter()), browserStore }))
      .then((choice) => {
        storageChoice = choice;
        return choice.store;
      });
  const documentStore: DocumentStore | null = PACKAGED ? new DeferredDocumentStore(packagedStore) : browserStore();
  // Package build: a transcript that arrives while the saved document is still being read waits for it (bounded by the
  // timeouts above), so a restore always starts from a fresh state. Hosted: the router directly, as before.
  let storageRead: Promise<unknown> = Promise.resolve();
  if (PACKAGED) speech.setTranscriptSink({ submitTranscript: (transcript, source, info) => storageRead.then(() => lensRouter.submitTranscript(transcript, source, info)) });
  else speech.setTranscriptSink(lensRouter);
  const phone = new PhoneController(new SessionPhonePort(state), { now: () => state.nowIso() });
  // Remembered on this phone across launches (setup edits, bills, cash, saved items, first run, the
  // ether.fi sign-in); all of it encrypted. Never the ether.fi access token, balance or card
  // transactions. An unusable value (no encryption, key missing, tampered) starts the app fresh in
  // memory and nothing is saved this session.
  let rememberedOnboarding: SavedOnboarding | null = null;
  const persistence = new AppPersistence(
    documentStore,
    () => collectSaved(state, rememberedOnboarding),
    { collectSpending: () => spendingSession.collect() },
  );
  const loading = persistence.load();
  storageRead = loading.catch(() => undefined);
  const loaded = await loading;
  // Fixed for the session from here on (hosted: always the browser store, the bridge is never asked).
  const chosenStorage: StorageChoice = storageChoice ?? { store: documentStore, bridge: null, bridgeFailed: false };
  byokCred = persistence.byok();
  syncAiRoute();
  // Package build only: ether.fi sign-in, Checkout and the plan portal are handoffs (src/app/handoff.ts). The page never
  // leaves: a pending record is saved on the phone, a panel shows a link, and the app asks the server for the result.
  // On the website this is null, nothing below is given a handoff, and the three flows redirect exactly as before.
  const handoffPlaces: HandoffUi['places'] = { current: null };
  let etherfiForHandoff: EtherfiSource | null = null;
  const handoff: PackagedHandoff | null = PACKAGED
    ? createPackagedHandoff({
        // The same accessors as `memory.storage.pending` below: the Even app's storage, or null when it is not in use.
        pending: pendingStoreOf(chosenStorage),
        hooks: {
          // The claimed tokens take the path the return from ether.fi takes: keep the connection, read the balance.
          etherfiTokens: (tokens) => (etherfiForHandoff !== null ? etherfiForHandoff.handleHandoff(tokens) : Promise.resolve(HANDOFF_COPY.failed)),
          etherfiEnded: (message) => etherfiForHandoff?.endHandoff(message),
          // The confirmed plan takes the path the return from Stripe takes: saved, shown, and the AI route follows.
          planConfirmed: async (plan, from) => {
            await planCtl?.acceptConfirmed(plan);
            handoffPlaces.current?.planStarted(from);
          },
          checkoutEnded: (message, from) => {
            if (message !== null) planCtl?.noteCheckoutEnded(message);
            handoffPlaces.current?.checkoutEnded(from);
          },
          portalReturned: async () => {
            await planCtl?.refresh(true);
          },
        },
      })
    : null;
  planCtl = new PlanController(
    {
      client: createBillingClient(apiFetch),
      persist: (p) => persistence.setPlan(p),
      navigate: (url) => window.location.assign(url),
      returnUrl: () => `${window.location.origin}/`,
      now: () => Date.now(),
      // Package build: Start free trial and Manage card are handoffs, and `navigate` above is never reached.
      ...(handoff !== null ? { handoff: handoff.plan } : {}),
    },
    persistence.plan(),
  );
  planCtl.onChange(syncAiRoute); // a trial starting, ending or being canceled changes who answers
  if (loaded.app && restoreSaved(state, loaded.app)) rememberedOnboarding = loaded.app.onboarding;
  // A running spending session and its pending holds come back with the app; the card is shown again once the shell is ready.
  if (loaded.spendingSession) spendingSession.restore(loaded.spendingSession);
  spendingSession.subscribe(() => persistence.schedule());
  state.subscribe(() => persistence.schedule());
  window.addEventListener('pagehide', () => void persistence.flush());
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void persistence.flush());
  const memory: AppMemory = {
    lens: lensRouter,
    onboarding: rememberedOnboarding,
    remember: (o) => {
      rememberedOnboarding = o;
      persistence.schedule();
    },
    rememberNow: async (o) => {
      rememberedOnboarding = o;
      persistence.schedule();
      await persistence.flush();
    },
    reset: () => {
      void persistence.clear().finally(() => window.location.reload());
    },
    byok: (() => {
      const listeners = new Set<() => void>();
      const notify = (): void => {
        for (const l of listeners) l();
      };
      return {
        saved: () => (byokCred === null ? null : { provider: byokCred.provider, masked: maskKey(byokCred.provider, byokCred.key) }),
        save: async (provider, key) => {
          const cred: ByokCredential = { provider, key };
          if (!(await persistence.setByok(cred))) return false;
          byokCred = cred;
          syncAiRoute();
          speech.refresh();
          notify();
          return true;
        },
        test: () => (byokCred === null ? Promise.resolve('error' as const) : testByokKey(explainClient, byokCred.provider)),
        remove: async () => {
          // Only forget the key in this session once the encrypted store no longer holds it.
          if (!(await persistence.setByok(null))) return false;
          byokCred = null;
          syncAiRoute();
          speech.setConsent(false); // the voice consent was for that key
          speech.refresh();
          notify();
          return true;
        },
        subscribe: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        ...(MOCK_ROUTES
          ? {}
          : {
              voice: {
                usingPlan: () => byokCred === null && isHostedActive(),
                consent: () => speech.getView().consent,
                setConsent: (on: boolean) => speech.setConsent(on),
                subscribe: (listener) =>
                  speech.subscribe((v) => listener({ consent: v.consent, message: v.status === 'BLOCKED' || v.status === 'FAILED' ? v.failure : null })),
              },
            }),
      };
    })(),
    hostedAi,
    chat,
    plan: planCtl,
    isHostedAiActive: isHostedActive,
    purchaseConsent: (context, note) => session.setPurchaseConsent(context, note),
    spendingNote: { note: () => persistence.note(), setNote: (value) => persistence.setNote(value) },
    memoryOnly: persistence.memoryOnly,
    onMemoryOnlyChange: (l) => persistence.onMemoryOnlyChange(l),
    storage: {
      mode: () => storageModeOf(chosenStorage, persistence.memoryOnly),
      notKept: PACKAGED && chosenStorage.bridge === null,
      pending: pendingStoreOf(chosenStorage),
    },
  };
  // Changes made by the checkout (Save for later, situation changes) refresh the phone view.
  state.subscribe(() => void phone.load());
  if (new URLSearchParams(window.location.search).get('bench') === '1') attachBenchHook(controller, session, speech);
  // ether.fi, read only: the real connector needs the same-origin Two Cents server; the labelled
  // sample connector exists only in dev builds or with ?etherfiMock=1 in Demo mode.
  const params = new URLSearchParams(window.location.search);
  const demoNow = resolveAppMode({ search: window.location.search, hash: window.location.hash, browserHarness: controller.getAdapter() instanceof BrowserHarnessBridgeAdapter }) === 'demo';
  const useSample = import.meta.env.DEV ? params.get('etherfiMock') !== '0' : params.get('etherfiMock') === '1' && demoNow;
  const CURRENCY_CHOSEN_KEY = 'twocents.etherfi.currencyChosen';
  let currencyChosen = false;
  const connector: EtherfiConnector = useSample
    ? createSampleEtherfiConnector()
    : createEtherfiConnector({
        fetch: apiFetch,
        origin: window.location.origin,
        storage: safeSessionStorage() ?? NO_STORAGE,
        navigate: (url) => {
          if (currencyChosen) {
            try {
              window.sessionStorage.setItem(CURRENCY_CHOSEN_KEY, '1');
            } catch {
              /* sessionStorage unavailable */
            }
          }
          window.location.assign(url);
        },
        connection: loaded.connection,
        onConnection: (c) => void persistence.setConnection(c),
        // Package build: Connect is a handoff, and `navigate` above is never reached.
        ...(handoff !== null ? { handoff: handoff.etherfi } : {}),
      });
  const etherfi = new EtherfiSource(connector, state, { fetchFxRates: () => fetchFxRates(apiFetch) });
  etherfiForHandoff = etherfi;
  // Bitpanda Card / Coinbase / Bybit Card (read-only key): the credential is decrypted from the encrypted document, kept
  // in memory only inside the source, and each request is signed on this phone for /v1/connect/*.
  const storedExchange = persistence.exchange();
  const exchange = new ExchangeSource(
    { fetch: apiFetch },
    state,
    {
      // Refuse to save (and so to connect) when this phone cannot keep the key encrypted.
      canSave: () => !persistence.memoryOnly,
      save: (cred) => persistence.setExchange(cred),
      remove: () => persistence.setExchange(null),
    },
    storedExchange,
    { fetchFxRates: () => fetchFxRates(apiFetch) },
  );
  const callback: CallbackParams | null = useSample ? null : readCallbackParams(window.location.search);
  let returningCurrencyChosen = false;
  if (callback) {
    // Take the one-time code out of the address bar before anything else runs.
    const rest = stripCallbackParams(window.location.search);
    window.history.replaceState(null, '', `${window.location.pathname}${rest}${window.location.hash}`);
    try {
      returningCurrencyChosen = window.sessionStorage.getItem(CURRENCY_CHOSEN_KEY) === '1';
      window.sessionStorage.removeItem(CURRENCY_CHOSEN_KEY);
    } catch {
      /* sessionStorage unavailable */
    }
    currencyChosen = returningCurrencyChosen;
  }
  // Back from Stripe (?billing=success&session_id=…, ?billing=cancel, ?billing=portal): read it, then take it out of the address bar.
  const billingReturn = readBillingReturn(window.location.search);
  const checkoutFrom = takeCheckoutOrigin(safeSessionStorage());
  if (new URLSearchParams(window.location.search).has('billing')) {
    window.history.replaceState(null, '', `${window.location.pathname}${stripBillingParams(window.location.search)}${window.location.hash}`);
  }
  // Package build: a handoff that was pending when the app was closed (read from the phone's storage; no request yet,
  // and the glasses already have their first frame). A pending ether.fi sign-in comes back on its Connect step, as the
  // return from ether.fi does on the website.
  const restoredHandoff = handoff !== null ? await handoff.restore() : null;
  renderApp(
    root,
    state,
    controller,
    session,
    phone,
    speech,
    etherfi,
    exchange,
    callback !== null || restoredHandoff === 'etherfi',
    returningCurrencyChosen,
    memory,
    billingReturn,
    checkoutFrom,
    handoff !== null ? { handoff, places: handoffPlaces } : null,
    () => {
      currencyChosen = true;
    },
  );
  // Discover optional server-funded demo AI (no key on this phone; skipped in mock-route test builds).
  if (!MOCK_ROUTES) {
    // One GET /health tells us both the hosted AI and (when the server has it) the plan flags: no extra request.
    void probeHealth(apiFetch).then(async (health) => {
      const planReady = planCtl.setConfig(parseBillingConfig(health.billing));
      chatCapability = health.chat;
      if (health.hostedAi !== null) hostedAi.setAvailable(health.hostedAi);
      syncAiRoute();
      await planReady;
      if (billingReturn?.kind === 'success') await planCtl.confirmSession(billingReturn.sessionId);
      else if (billingReturn?.kind === 'cancel') planCtl.noteCancelledCheckout();
    });
  }
  // A saved exchange key is used only when the remembered first run chose that provider; otherwise it is deleted.
  if (storedExchange) {
    if (rememberedOnboarding?.source === storedExchange.provider) void exchange.resume();
    else void exchange.disconnect();
  }
  // Dead code (and no import) in every build except the owner-run `dev:chatgpt` server.
  if (import.meta.env.VITE_POCKETCAP_SIWC === 'local') void import('./siwc/localMode.ts').then((m) => m.mountChatgptLocal(document, session));
  if (callback) void etherfi.handleCallback(callback);
  else if (etherfi.canResume() && rememberedOnboarding?.source === 'etherfi') void etherfi.resume();
  else {
    // A kept sign-in whose first run was never finished with ether.fi is not used: delete it.
    if (etherfi.canResume()) etherfi.disconnect();
    void etherfi.start();
  }
  if (handoff !== null) {
    // The Even app's own "back in the foreground" event, when its bridge is connected (pageshow and visibilitychange are
    // listened to as well, so a missing bridge only loses this one signal).
    try {
      controller.getAdapter().onEvenHubEvent((event) => {
        if (resolveGlassesEventType(event) === OsEventTypeList.FOREGROUND_ENTER_EVENT) handoff.resume();
      });
    } catch {
      /* the bridge is not connected */
    }
    // A handoff restored above: ask the server once, now that everything it can finish is wired.
    handoff.resume();
  }
  // A live balance ages: once it passes the freshness limit answers ask for a refresh.
  const checkFresh = (): void => void state.checkLiveFreshness();
  window.setInterval(checkFresh, 30_000);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && checkFresh());
  void phone.load();
  // Package build: the shell was started before storage (above).
  if (shellStart === null) void startCheckoutShell(controller, session);
}
