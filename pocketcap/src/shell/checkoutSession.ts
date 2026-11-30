import type { VerifiedFactsPayload } from '../contracts/index.ts';
import { affordDataNeedsRefresh, buildAffordContext, scrubAffordText, validateAffordReplyClient, type AffordReply, type AffordContext } from '../app/afford.ts';
/**
 * M3 shell integration: connects a SIMULATED transcript (typed text or a labeled fixture
 * phrase) to the deterministic checkout core and renders the authoritative outcome through
 * the shell controller's SDK render bridge.
 *
 * M5: an optional explanation step may add ONE sentence AFTER the authoritative verdict is
 * rendered (never awaited by `submitTranscript`, never able to change decision, amounts,
 * saveability, the lens card or the wishlist). Route 'keyless' (default) makes zero calls.
 *
 * Boundaries:
 *  - There is NO speech-to-text here. Every transcript is typed or a fixture and is labeled
 *    as simulated in the view model (`inputLabel`) and in Demo mode; the glasses hint line
 *    shows the next action only. Captured PCM is never transcribed.
 *  - No network and no secrets here. Without an explanation client (or on the keyless route)
 *    text comes from the deterministic verified-facts template (`outcome.templateText`).
 *    A client, when given, is the only egress path and is injected by the host.
 *  - Checkout, Save for later and Recheck never write spend, balances or ledgers. The
 *    snapshot is only replaced by an explicit synthetic state change (never by checkout).
 *  - Save is explicit (button or glasses tap) and only for an actual NO checkout result;
 *    saving twice is idempotent (`DUPLICATE`, no second item).
 *  - Recheck is read-only: it re-evaluates a saved item against the current synthetic
 *    state and never removes the item or buys anything.
 */
import type { EvenHubEvent } from '@evenrealities/even_hub_sdk';
import {
  formatMoneyPlain,
  isSupportedLocale,
  snapshotCurrency,
  validatePurchaseIntent,
  type SupportedCurrency,
  type SupportedLocale,
  type BudgetSnapshot,
  type DataMode,
  type ExplainProvider,
  type VerdictDecision,
  type WishlistItem,
} from '../contracts/index.ts';
import type { InterpretOutcome } from '../interpret/validator.ts';
import {
  WishlistStore,
  matchCategory,
  runCheckout,
  snapshotFingerprint,
  checkoutFromInterpretation,
  explainOutcome,
  type AiAnswer,
  type CheckoutOutcome,
  type ExplainClient,
  type ExplanationFallbackReason,
  type WishlistRecheckResult,
  type WishlistSaveResult,
} from '../checkout/index.ts';
import { deepFreeze } from '../checkout/util.ts';
import { SYNTHETIC_SESSION_SNAPSHOT, evaluatePurchase } from '../engine/index.ts';
import { BYOK_INTERPRET_ENABLED, selectInterpreter, type ModelClient } from '../interpret/index.ts';
import { LOCALE_METADATA } from '../i18n/index.ts';
import { clarifyLine, categoryLabel as localizedCategoryLabel, verdictShortLine } from '../i18n/checkout/index.ts';
import { CAP_NO_HINT } from './constants.ts';
import { isGlassesClick } from './glassesEvents.ts';
import { buildG2CardViewModel, type G2CardViewModel } from './layout576x288.ts';
import type { SyntheticSessionState } from './sessionState.ts';
import type { PocketCapShellController, ShellSnapshot } from './shellController.ts';

export const SIMULATED_TRANSCRIPT_LABEL = 'Simulated transcript: no live speech recognition' as const;
/** Input label when the transcript came from the MOCK speech route (scripted text, nothing recognised). */
export const MOCK_SPEECH_TRANSCRIPT_LABEL =
  'Transcript from the MOCK speech route: scripted text, not recognised audio' as const;
/** Input label when the transcript came from the REAL speech route: the user's own provider key, then checked on the phone. */
export const liveSpeechTranscriptLabel = (provider: string): string =>
  `Heard by ${provider} with your key (speech to text), then checked on this phone`;
/** Which speech route produced a 'speech' transcript. Absent = the mock route (scripted text). */
export type SpeechSourceInfo = { readonly mode: 'live'; readonly provider: string };
export const SYNTHETIC_CLOCK_ISO = '2026-11-24T18:05:00Z' as const;
export const SYNTHETIC_ADD_CASH_CENTS = 20000 as const;
const STALE_CLOCK_ADVANCE_MS = 3 * 24 * 3600 * 1000;

export interface CheckoutFixturePhrase {
  readonly id: string;
  readonly label: string;
  readonly transcript: string;
}

/** Labeled fixture phrases (simulated speech, not recognized audio). */
export const CHECKOUT_FIXTURE_PHRASES: readonly CheckoutFixturePhrase[] = [
  { id: 'no', label: 'Headphones €150 (expect NO)', transcript: 'Headphones for 150 euros' },
  { id: 'yes', label: 'Groceries €18.50 (expect YES)', transcript: 'Groceries eighteen euros fifty' },
  { id: 'clarify', label: 'Missing price (expect CLARIFY)', transcript: 'New headphones' },
];

/**
 * Labeled simulated phrases per locale (not recognized audio). Every phrase uses a category
 * alias from the locale lexicon and an amount format covered by the M6 parser tests; the
 * labelled decision is proven against the default synthetic session in m6.integration.test.ts.
 */
export const CHECKOUT_FIXTURE_PHRASES_BY_LOCALE: Record<SupportedLocale, readonly CheckoutFixturePhrase[]> = {
  en: CHECKOUT_FIXTURE_PHRASES,
  zh: [
    { id: 'no', label: '耳机 €150 (expect NO)', transcript: '耳机150欧元' },
    { id: 'yes', label: '超市买菜 €18.50 (expect YES)', transcript: '超市买菜18.50欧元' },
    { id: 'clarify', label: '没说价格 (expect CLARIFY)', transcript: '耳机' },
  ],
  hi: [
    { id: 'no', label: 'हेडफोन €150 (expect NO)', transcript: 'हेडफोन 150 यूरो' },
    { id: 'yes', label: 'किराना €18.50 (expect YES)', transcript: 'किराना 18.50 यूरो' },
    { id: 'clarify', label: 'कीमत नहीं (expect CLARIFY)', transcript: 'हेडफोन' },
  ],
  es: [
    { id: 'no', label: 'Auriculares €150 (expect NO)', transcript: 'auriculares 150 euros' },
    { id: 'yes', label: 'Supermercado €18,50 (expect YES)', transcript: 'supermercado 18,50 euros' },
    { id: 'clarify', label: 'Falta el precio (expect CLARIFY)', transcript: 'auriculares' },
  ],
  ar: [
    { id: 'no', label: '€150 سماعات (expect NO)', transcript: 'سماعات ١٥٠ يورو' },
    { id: 'yes', label: '€18.50 بقالة (expect YES)', transcript: 'بقالة ١٨٫٥٠ يورو' },
    { id: 'clarify', label: 'السعر مفقود (expect CLARIFY)', transcript: 'سماعات' },
  ],
  fr: [
    { id: 'no', label: 'Casque €150 (expect NO)', transcript: 'casque 150 euros' },
    { id: 'yes', label: 'Courses €18,50 (expect YES)', transcript: 'courses 18,50 euros' },
    { id: 'clarify', label: 'Prix manquant (expect CLARIFY)', transcript: 'casque' },
  ],
  bn: [
    { id: 'no', label: 'হেডফোন €150 (expect NO)', transcript: 'হেডফোন ১৫০ ইউরো' },
    { id: 'yes', label: 'মুদি €18.50 (expect YES)', transcript: 'মুদি ১৮.৫০ ইউরো' },
    { id: 'clarify', label: 'দাম নেই (expect CLARIFY)', transcript: 'হেডফোন' },
  ],
};

/** The spoken currency word per (home currency, locale) used by the Demo chips (all parse in their locale, see m6.multicurrency tests). */
const SPOKEN_WORD: Readonly<Record<'USD' | 'GBP', Readonly<Record<SupportedLocale, string>>>> = {
  USD: { en: 'dollars', es: 'dólares', fr: 'dollars', zh: '美元', hi: 'डॉलर', bn: 'ডলার', ar: 'دولار' },
  GBP: { en: 'pounds', es: 'libras', fr: 'livres sterling', zh: '英镑', hi: 'पाउंड', bn: 'পাউন্ড', ar: 'باوند' },
};
const EURO_SPOKEN_RE = /euros?|यूरो|欧元|يورو|ইউরো/gu;
const SYMBOL_OF = { EUR: '€', USD: '$', GBP: '£' } as const;

/** The Demo chips of a locale spoken in the HOME currency (EUR returns the fixture list unchanged). */
export function fixturePhrasesFor(locale: SupportedLocale, home: 'EUR' | 'USD' | 'GBP'): readonly CheckoutFixturePhrase[] {
  const base = CHECKOUT_FIXTURE_PHRASES_BY_LOCALE[locale];
  if (home === 'EUR') return base;
  const word = SPOKEN_WORD[home][locale];
  return base.map((p) => ({
    id: p.id,
    label: p.label.replaceAll('€', SYMBOL_OF[home]),
    transcript: p.transcript.replace(EURO_SPOKEN_RE, word),
  }));
}

/**
 * ADD_CASH (+€200 cash on hand) exists only in the standalone M3 session. In the shared M4
 * session cash on hand moves only through a confirmed cash entry, so the labelled synthetic
 * money change there is ADD_BANK_DEPOSIT (+€200 bank).
 */
export type SyntheticChange = 'ADD_CASH' | 'ADD_BANK_DEPOSIT' | 'GO_STALE' | 'RESET';
export type SaveStatus = 'NONE' | WishlistSaveResult['status'];
export type RecheckStatus = 'NONE' | WishlistRecheckResult['status'];

/** 'keyless' = never call anything (verified-facts template). Others select ONE provider. */
export type ExplainRoute = 'keyless' | ExplainProvider;
export const EXPLAIN_ROUTES: readonly ExplainRoute[] = ['keyless', 'claude', 'openai', 'openrouter'];

export interface ExplanationView {
  /** PENDING shows the verified-facts template until the (single) provider call settles. */
  readonly status: 'PENDING' | 'DONE';
  readonly text: string;
  readonly source: 'provider' | 'verified_facts_fallback';
  readonly fallbackReason?: ExplanationFallbackReason;
  /** The provider selected for this result; omitted when no provider route applied. */
  readonly provider?: ExplainProvider;
  /** True only once the client was actually invoked for this result (false while PENDING). */
  readonly providerCalled: boolean;
  readonly locale: SupportedLocale;
}

/**
 * Model interpretation with the tester's own key (Arm B). Used for a checkout iff the kill-switch is on AND
 * `credential()` returns a saved BYOK credential AND a client exists; otherwise the local parser runs, exactly as
 * keyless, with no request. The client sends only the strict egress DTO (never the snapshot's amounts).
 */
export interface CheckoutInterpretConfig {
  readonly client: ModelClient;
  readonly credential: () => { readonly provider: ExplainProvider; readonly hosted?: boolean } | null;
  /** Hard timeout before falling back to the local parser (default: the ADR's 2 s). */
  readonly timeoutMs?: number;
  /** Test hook / kill-switch override (default: BYOK_INTERPRET_ENABLED). */
  readonly enabled?: boolean;
}

/** Who read the shown purchase when AI interpretation ran: the provider, or the device after a transport failure/timeout. */
export interface InterpretationView {
  readonly provider: ExplainProvider;
  readonly mode: 'READ_BY_PROVIDER' | 'LOCAL_FALLBACK';
  /** True when the server-funded demo AI handled the call instead of the tester's own BYOK key. */
  readonly hosted?: boolean;
}

export interface CheckoutExplainConfig {
  /** Client to the app's own BFF (never a provider). Without it every route stays local. */
  readonly client?: ExplainClient;
  readonly route?: ExplainRoute;
  /** Client-side deadline for the provider call (default: checkout default). */
  readonly timeoutMs?: number;
}

export interface CheckoutView {
  readonly inputLabel: string;
  /** Display name of the provider that heard the clip (real speech route only); null for typed, fixture and mock speech. */
  readonly speechProvider: string | null;
  readonly dataMode: DataMode;
  readonly transcript: string | null;
  readonly inputSource: 'typed' | 'fixture' | 'speech' | null;
  /** Result being displayed; `kind` says whether it came from a checkout or a recheck. */
  readonly result: null | {
    readonly locale: SupportedLocale;
    readonly kind: 'CHECKOUT' | 'RECHECK';
    readonly decision: VerdictDecision;
    readonly amountCents: number | null;
    readonly amountText: string | null;
    readonly categoryId: string | null;
    readonly detailText: string;
    /** Verified facts behind a YES/NO/REFRESH verdict (absent for parser-level CLARIFY). */
    readonly facts?: VerifiedFactsPayload;
  };
  /** Currently selected explanation route (applies to the next checkout). */
  readonly explainRoute: ExplainRoute;
  /** Null when there is no YES/NO result. Never part of the verdict, amounts or lens card. */
  readonly explanation: ExplanationView | null;
  /** Set when the AI decided this answer (verdict, amount, label, explanation are the model's); null for the on-device answer. */
  readonly aiAnswer: AiAnswer | null;
  /** Set only for a checkout run while a BYOK key was saved; null for keyless runs and rechecks. */
  readonly interpretation: InterpretationView | null;
  readonly canSave: boolean;
  readonly saveStatus: SaveStatus;
  readonly savedItem: WishlistItem | null;
  readonly savedCount: number;
  readonly canRecheck: boolean;
  readonly recheckStatus: RecheckStatus;
  readonly syntheticState: {
    readonly snapshotId: string;
    readonly addedCashCents: number;
    readonly bankDepositCents: number;
    readonly stale: boolean;
    readonly clockIso: string;
    readonly description: string;
  };
  readonly notice: string;
}

function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function eur(cents: number, currency: SupportedCurrency = 'EUR'): string {
  return formatMoneyPlain(Math.abs(cents), currency);
}

function titleCase(id: string): string {
  return id.length === 0 ? id : id.charAt(0).toUpperCase() + id.slice(1);
}

/** Short (<= ~30 char) glasses reason line built only from verified facts. */
function shortReason(outcome: CheckoutOutcome): string {
  const f = outcome.facts;
  const locale = isSupportedLocale(outcome.locale) ? outcome.locale : 'en';
  if (!f) {
    if (locale === 'en') return 'Say the price, e.g. 40 euros';
    const reason = outcome.clarification?.reason;
    return clarifyLine(locale, reason === 'EMPTY_INPUT' || reason === 'UNSUPPORTED_LOCALE' || reason === 'MISSING_AMOUNT' || reason === 'AMBIGUOUS_AMOUNT' || reason === 'NON_EUR_CURRENCY' || reason === 'NON_HOME_CURRENCY' || reason === 'MISSING_CATEGORY' ? reason : 'MISSING_AMOUNT');
  }
  if (locale !== 'en') return verdictShortLine(locale, outcome.decision);
  switch (f.reasonCode) {
    case 'WITHIN_SAFE_SPEND':
      return `Leaves ${eur(f.safeAfterCents, f.currency)} safe`;
    case 'GOAL_AT_RISK':
      return `Goal ${eur(f.goalImpactCents, f.currency)} short`;
    case 'EXISTING_SHORTFALL_WORSENED':
      return `Shortfall -> ${eur(f.projectedShortfallCents, f.currency)}`;
    case 'NEW_SHORTFALL':
      return `${eur(f.projectedShortfallCents, f.currency)} short pre-payday`;
    case 'CATEGORY_CAP_EXCEEDED':
      return 'Over category limit';
    case 'AMBIGUOUS_INPUT':
      return 'Category unclear';
    case 'UNCERTAIN_DATA':
      return 'Data uncertain: refresh first';
  }
}

type StateDescription = {
  readonly addedCashCents: number;
  readonly bankDepositCents: number;
  readonly stale: boolean;
  readonly description: string;
};

/**
 * Where the checkout reads its synthetic state from. The session never writes money state:
 * it only reads `snapshot()`, saves NO results to the wishlist and asks for read-only rechecks.
 */
export interface CheckoutStateSource {
  snapshot(): BudgetSnapshot;
  nowIso(): string;
  listWishlist(): readonly WishlistItem[];
  saveToWishlist(outcome: CheckoutOutcome, nowIso: string): WishlistSaveResult;
  /** Read-only re-evaluation against the source's current snapshot and clock. */
  recheckWishlist(itemId: string, aiOutcome?: CheckoutOutcome): WishlistRecheckResult;
  /** Returns false when the change is not offered by this source (nothing changes). */
  applySyntheticChange(change: SyntheticChange): boolean;
  describe(): StateDescription;
  /** Notifies about changes made elsewhere (e.g. the phone UI). Optional. */
  subscribe?(listener: () => void): () => void;
  /**
   * True while a balance from a connected money source is applied. Explanations then stay on
   * this device: the facts (spendable before/after) are derived from that balance.
   */
  hasLiveBalance?(): boolean;
  /** True once the person changed any budget number: setup, cash, session holds, restored state (no longer the untouched built-in sample). */
  hasPersonalData?(): boolean;
}

/** Standalone M3 state: own snapshot, own wishlist, +€200 cash / stale / reset controls. */
class LocalCheckoutState implements CheckoutStateSource {
  private readonly baseSnapshot: BudgetSnapshot;
  private readonly baseClockMs: number;
  private current: BudgetSnapshot;
  private clockMs: number;
  private addedCashCents = 0;
  private stale = false;
  private readonly wishlist = new WishlistStore();

  constructor(options: { readonly snapshot?: BudgetSnapshot; readonly clockIso?: string }) {
    this.baseSnapshot = options.snapshot ?? SYNTHETIC_SESSION_SNAPSHOT;
    this.current = this.baseSnapshot;
    this.baseClockMs = Date.parse(options.clockIso ?? SYNTHETIC_CLOCK_ISO);
    this.clockMs = this.baseClockMs;
  }

  hasPersonalData(): boolean {
    return false; // the standalone state has no setup edits
  }
  snapshot(): BudgetSnapshot {
    return this.current;
  }

  nowIso(): string {
    return new Date(this.clockMs).toISOString().replace('.000Z', 'Z');
  }

  listWishlist(): readonly WishlistItem[] {
    return this.wishlist.list();
  }

  saveToWishlist(outcome: CheckoutOutcome, nowIso: string): WishlistSaveResult {
    return this.wishlist.save(outcome, { nowIso });
  }

  recheckWishlist(itemId: string, aiOutcome?: CheckoutOutcome): WishlistRecheckResult {
    return this.wishlist.recheck(itemId, this.current, { nowIso: this.nowIso(), ...(aiOutcome ? { aiOutcome } : {}) });
  }

  applySyntheticChange(change: SyntheticChange): boolean {
    if (change === 'ADD_CASH') {
      this.addedCashCents += SYNTHETIC_ADD_CASH_CENTS;
    } else if (change === 'GO_STALE') {
      this.stale = true;
      this.clockMs = this.baseClockMs + STALE_CLOCK_ADVANCE_MS;
    } else if (change === 'RESET') {
      this.addedCashCents = 0;
      this.stale = false;
      this.clockMs = this.baseClockMs;
    } else {
      return false;
    }
    this.current = this.deriveSnapshot();
    return true;
  }

  describe(): StateDescription {
    const descParts: string[] = [];
    if (this.addedCashCents > 0) descParts.push(`+${eur(this.addedCashCents, snapshotCurrency(this.snapshot()))} synthetic cash`);
    if (this.stale) descParts.push('data stale (+3 days)');
    return {
      addedCashCents: this.addedCashCents,
      bankDepositCents: 0,
      stale: this.stale,
      description: descParts.length > 0 ? descParts.join(', ') : 'baseline synthetic session',
    };
  }

  private deriveSnapshot(): BudgetSnapshot {
    if (this.addedCashCents === 0) {
      return this.baseSnapshot;
    }
    const added = this.addedCashCents;
    let applied = false;
    const accounts = this.baseSnapshot.accounts.map((a) => {
      if (!applied && a.type === 'CASH_EUR') {
        applied = true;
        return { ...a, balanceCents: a.balanceCents + added };
      }
      return a;
    });
    return {
      ...this.baseSnapshot,
      snapshotId: `${this.baseSnapshot.snapshotId}+cash${added}`,
      accounts,
    };
  }
}

/** The shared M4 state as a checkout source (bank deposit instead of +cash). */
class SharedCheckoutState implements CheckoutStateSource {
  constructor(private readonly shared: SyntheticSessionState) {}
  snapshot(): BudgetSnapshot {
    return this.shared.snapshot();
  }
  nowIso(): string {
    return this.shared.nowIso();
  }
  listWishlist(): readonly WishlistItem[] {
    return this.shared.listWishlist();
  }
  saveToWishlist(outcome: CheckoutOutcome, nowIso: string): WishlistSaveResult {
    return this.shared.saveToWishlist(outcome, nowIso);
  }
  recheckWishlist(itemId: string, aiOutcome?: CheckoutOutcome): WishlistRecheckResult {
    return this.shared.recheckWishlist(itemId, aiOutcome);
  }
  applySyntheticChange(change: SyntheticChange): boolean {
    if (change === 'ADD_CASH') return false;
    this.shared.applySyntheticChange(change);
    return true;
  }
  describe(): StateDescription {
    return this.shared.describe();
  }
  subscribe(listener: () => void): () => void {
    return this.shared.subscribe(listener);
  }
  hasLiveBalance(): boolean {
    return this.shared.hasLiveBalance();
  }
  hasPersonalData(): boolean {
    return this.shared.hasPersonalData();
  }
}

export interface CheckoutSessionOptions {
  readonly snapshot?: BudgetSnapshot;
  readonly clockIso?: string;
  /**
   * M4: read from (and save the wishlist into) the shared authoritative session state instead
   * of a private M3 state. `snapshot`/`clockIso` are ignored when this is given.
   */
  readonly sharedState?: SyntheticSessionState;
  /** M5: optional explanation routing (default: no client, route 'keyless'). */
  readonly explain?: CheckoutExplainConfig;
  /** BYOK interpretation (default: none, always the local parser). */
  readonly interpret?: CheckoutInterpretConfig;
  readonly afford?: {
    client: (request: {version:1;provider:string;question:string;locale:string;context:AffordContext}, signal:AbortSignal, hosted:boolean)=>Promise<AffordReply>;
    note:()=>string;
    /**
     * Demo page only: the hosted AI answers SAMPLE data without a plan, a key or the purchase-consent step (no personal data
     * leaves). Returns the hosted provider while that applies, else null. Never used for connected (live) data.
     */
    demoSample?: () => 'openai' | 'openrouter' | null;
    /** The AI call budget in ms (default 8000); past it the on-device answer is shown silently. */
    timeoutMs?: number;
  };
}

/** Where the deciding AI call goes for one check. */
interface AffordTarget {
  readonly provider: ExplainProvider;
  readonly hosted: boolean;
}
export const AFFORD_TIMEOUT_MS = 8000;

export class PocketCapCheckoutSession {
  private readonly state: CheckoutStateSource;
  private affordConfig: CheckoutSessionOptions['afford'];
  private purchaseConsent = false;
  private purchaseNote = false;
  setPurchaseConsent(context: boolean, note: boolean): void {
    this.purchaseConsent = context;
    this.purchaseNote = context && note;
    ++this.submitSeq;
    this.shown = null;
    this.emit();
  }
  /**
   * True while another lens flow (a spending session) owns the lens. Checkout then never paints a card over it, never
   * replaces its card and never offers Save, so a tap can only ever be that flow's. Unset = always false.
   */
  private lensGuard: (() => boolean) | null = null;
  setLensGuard(guard: (() => boolean) | null): void {
    this.lensGuard = guard;
  }

  private readonly explainClient: ExplainClient | undefined;
  private readonly explainTimeoutMs: number | undefined;
  private explainRoute: ExplainRoute;
  private readonly interpretConfig: CheckoutInterpretConfig | undefined;
  private interpretation: InterpretationView | null = null;
  /** Bumped by every submit: a slower earlier interpretation never overwrites a later checkout. */
  private submitSeq = 0;
  /** Explanation of the checkout result with `seq === shownSeq`; anything else is dropped. */
  private explanationState: { readonly seq: number; readonly value: ExplanationView } | null = null;

  private readonly listeners = new Set<(view: CheckoutView) => void>();
  private unsubHub: (() => void) | null = null;
  private unsubShell: (() => void) | null = null;
  private unsubState: (() => void) | null = null;

  private transcript: string | null = null;
  private inputSource: 'typed' | 'fixture' | 'speech' | null = null;
  private speechProvider: string | null = null;
  private shown: {
    kind: 'CHECKOUT' | 'RECHECK';
    outcome: CheckoutOutcome;
  } | null = null;
  /** Bumped whenever `shown` is replaced; late render completions of older results are ignored. */
  private shownSeq = 0;
  /** `snapshotId|clock` the shown checkout was evaluated against; a synthetic change makes it stale. */
  private shownStateKey: string | null = null;
  /** The lens card confirmed on the glasses for `shown`; null while pending, dropped or superseded. */
  private presentedCard: G2CardViewModel | null = null;
  private readonly savedByRequest = new Map<string, string>();
  /** The AI's item label of a saved NO (session only), used to phrase the recheck question. */
  private readonly savedLabels = new Map<string, string>();
  private saveStatus: SaveStatus = 'NONE';
  private savedItem: WishlistItem | null = null;
  private recheckStatus: RecheckStatus = 'NONE';
  private notice = 'Enter or pick a simulated transcript to check a purchase.';
  /**
   * True while this session's own `recheckWishlist` call runs: the shared state notifies
   * synchronously on RECHECKED, and that self-originated advance is not a phone recheck.
   */
  private selfRecheck = false;
  /** The last "rechecked on the phone" notice set by this session (kept current while shown). */
  private phoneNotice: string | null = null;
  /** The last recheck card this session confirmed on the lens (any seq); stale after a phone recheck. */
  private lastRecheckCard: G2CardViewModel | null = null;

  constructor(
    private readonly controller: PocketCapShellController,
    options: CheckoutSessionOptions = {},
  ) {
    this.affordConfig = options.afford;
    this.explainClient = options.explain?.client;
    this.explainTimeoutMs = options.explain?.timeoutMs;
    this.explainRoute = options.explain?.route ?? 'keyless';
    this.interpretConfig = options.interpret;
    this.state = options.sharedState ? new SharedCheckoutState(options.sharedState) : new LocalCheckoutState(options);
  }

  private get snapshot(): BudgetSnapshot {
    return this.state.snapshot();
  }

  /**
   * Subscribes to glasses tap (CLICK) events for one-tap Save and mirrors shell state changes
   * into the view. MUST be called only after `controller.boot()` has connected the bridge
   * (the production SDK adapter throws before connect); use `startCheckoutShell`.
   */
  attach(): void {
    this.unsubHub?.();
    this.unsubShell?.();
    this.unsubState?.();
    this.unsubHub = this.controller.getAdapter().onEvenHubEvent((event: EvenHubEvent) => {
      if (isGlassesClick(event)) {
        // Lens taps only save the active, unsaved NO card; anything else is ignored silently.
        if (this.canSave() && this.saveStatus !== 'SAVED' && this.saveStatus !== 'DUPLICATE') {
          void this.save();
        }
      }
    });
    this.unsubShell = this.controller.subscribe(() => this.emit());
    // Shared state changed elsewhere (cash logged, setup edited, recheck on the phone): re-render
    // so Save availability and the saved item never describe an older state.
    this.unsubState = this.state.subscribe?.(() => this.onSharedStateChanged()) ?? null;
  }

  /** Shared-state change handler (M4 only; the standalone M3 state never notifies). */
  private onSharedStateChanged(): void {
    if (!this.selfRecheck) {
      this.syncSavedItemFromShared();
    }
    this.emit();
  }

  /**
   * The saved item may have been rechecked on the phone (or have disappeared). Then a glasses
   * RECHECK result describes a superseded answer: it is INVALIDATED (not re-synced) so the
   * panel and the lens never keep a stale YES/NO next to a newer recheckCount. Pressing
   * Recheck on the glasses again shows the current answer.
   */
  private syncSavedItemFromShared(): void {
    const prev = this.savedItem;
    if (!prev) {
      return;
    }
    const current = this.state.listWishlist().find((i) => i.itemId === prev.itemId) ?? null;
    if (
      current &&
      current.recheckCount === prev.recheckCount &&
      current.lastRecheckedAtIso === prev.lastRecheckedAtIso &&
      current.lastRecheckVerdict === prev.lastRecheckVerdict
    ) {
      return;
    }
    this.savedItem = current;
    const notice = current
      ? `Saved item was rechecked on the phone (last answer: ${current.lastRecheckVerdict ?? 'none'}). Press Recheck to view it on the glasses.`
      : 'The saved item is no longer in the shared wishlist. Nothing was bought.';
    const showingRecheck = this.shown?.kind === 'RECHECK';
    if (!showingRecheck && this.recheckStatus === 'NONE') {
      // Not displaying a recheck: only keep an earlier phone-recheck notice current.
      if (this.phoneNotice !== null && this.notice === this.phoneNotice) {
        this.notice = notice;
        this.phoneNotice = notice;
      }
      return;
    }
    const staleCards: (G2CardViewModel | null)[] = [];
    if (showingRecheck) {
      // Only while a recheck is the newest glasses result; a newer checkout card is never touched.
      staleCards.push(this.presentedCard, this.lastRecheckCard);
      this.shown = null;
      this.shownSeq += 1; // a pending render of the stale recheck can no longer commit state here
      this.shownStateKey = null;
      this.presentedCard = null;
    }
    this.recheckStatus = 'NONE';
    this.notice = notice;
    this.phoneNotice = notice;
    this.replaceStaleLensCard(staleCards);
  }

  /**
   * Replaces the lens card ONLY when the shell is in CHECKOUT and still shows exactly one of
   * this session's superseded recheck cards (object identity). Any other state (LISTENING, CAPTURED,
   * SPIKE_PREVIEW, ERROR, BOOTING) or any other card is left alone; presentCard itself also
   * refuses while listening, booting or after an error.
   */
  private replaceStaleLensCard(staleCards: readonly (G2CardViewModel | null)[]): void {
    if (this.lensGuard?.() === true) return;
    const snap = this.controller.getSnapshot();
    const stale = snap.card;
    if (snap.state !== 'CHECKOUT' || stale === null || !staleCards.includes(stale)) {
      return;
    }
    const neutral = buildG2CardViewModel({
      locale: 'en',
      dataMode: this.snapshot.dataMode,
      categoryLabel: 'Saved item updated',
      reasonLine: 'Rechecked on the phone',
      actionHint: 'Recheck to view · read-only',
    });
    void this.controller.presentCard(neutral, 'CHECKOUT').then((ok) => {
      const now = this.controller.getSnapshot();
      if (!ok && now.state === 'CHECKOUT' && now.card === stale && this.phoneNotice !== null && this.notice === this.phoneNotice) {
        this.notice =
          'The glasses could not be updated and may still show an older recheck answer. Press Recheck to refresh them.';
        this.emit();
      }
    });
  }

  detach(): void {
    this.unsubHub?.();
    this.unsubShell?.();
    this.unsubState?.();
    this.unsubHub = null;
    this.unsubShell = null;
    this.unsubState = null;
    this.listeners.clear();
  }

  subscribe(listener: (view: CheckoutView) => void): () => void {
    this.listeners.add(listener);
    listener(this.getView());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private nowIso(): string {
    return this.state.nowIso();
  }

  /** Selects the explanation route for the NEXT checkout; shown results are not re-explained. */
  setExplainRoute(route: ExplainRoute): CheckoutView {
    if (!EXPLAIN_ROUTES.includes(route)) {
      throw new Error(`unknown explain route: ${String(route)}`);
    }
    this.explainRoute = route;
    this.emit();
    return this.getView();
  }

  /** Local (zero-call) explanation: the verified-facts template exactly as shown today. */
  private localExplanation(
    outcome: CheckoutOutcome,
    reason: ExplanationFallbackReason,
    provider?: ExplainProvider,
  ): ExplanationView {
    return {
      status: 'DONE',
      text: outcome.templateText,
      source: 'verified_facts_fallback',
      fallbackReason: reason,
      ...(provider ? { provider } : {}),
      providerCalled: false,
      locale: outcome.locale,
    };
  }

  private explanationFor(): ExplanationView | null {
    const shown = this.shown;
    if (!shown || (shown.outcome.decision !== 'YES' && shown.outcome.decision !== 'NO')) {
      return null;
    }
    const ai = shown.outcome.ai;
    if (ai) {
      return { status: 'DONE', text: ai.explanation, source: 'provider', provider: ai.provider as ExplainProvider, providerCalled: true, locale: shown.outcome.locale };
    }
    if (this.explanationState && this.explanationState.seq === this.shownSeq) {
      return this.explanationState.value;
    }
    // Recheck results (and anything not explained) keep the deterministic template.
    return this.localExplanation(shown.outcome, 'not_applicable');
  }

  /**
   * Decides, synchronously, whether the explanation can leave the device at all. Only a
   * YES/NO checkout with facts, an English locale, non-fixture data, a client and a provider
   * route starts a call (explain.ts re-enforces all but the route/locale gate).
   * Egress policy: when the person chose a plan or their own key, the allowlisted verified facts (amount, category,
   * verdict, and the derived safe-spend, shortfall and goal-impact amounts) go to that provider, for sample AND real
   * connected data. Raw transactions, merchants, account identifiers, keys and tokens never do. The verdict is always
   * the local engine's; the closed-world guard rejects any answer with an invented number. Interpretation never sends
   * snapshot amounts at all.
   * Called in the same step that replaces `shown`, so no view of the new result is ever
   * emitted with a settled-looking explanation that later turns into PENDING. Returns the
   * provider to call, or null when the explanation is local and already final.
   */
  private planExplanation(outcome: CheckoutOutcome, seq: number): ExplainProvider | null {
    const route = this.explainRoute;
    const facts = outcome.facts;
    let local: ExplanationView | null = null;
    if (!facts || (outcome.decision !== 'YES' && outcome.decision !== 'NO')) {
      local = this.localExplanation(outcome, 'not_applicable');
    } else if (facts.dataMode === 'KEYLESS_FIXTURE') {
      local = this.localExplanation(outcome, 'keyless_fixture', route === 'keyless' ? undefined : route);
    } else if (route === 'keyless' || this.explainClient === undefined) {
      local = this.localExplanation(outcome, 'not_applicable', route === 'keyless' ? undefined : route);
    } else if (outcome.locale !== 'en') {
      local = this.localExplanation(outcome, 'not_applicable', route);
    }
    if (local) {
      this.explanationState = { seq, value: local };
      return null;
    }
    const provider = route as ExplainProvider;
    this.explanationState = {
      seq,
      value: {
        status: 'PENDING',
        text: outcome.templateText,
        source: 'verified_facts_fallback',
        provider,
        providerCalled: false,
        locale: outcome.locale,
      },
    };
    return provider;
  }

  /** Starts the single provider call planned by `planExplanation`; never awaited by the checkout. */
  private startExplanation(outcome: CheckoutOutcome, seq: number, provider: ExplainProvider): void {
    void explainOutcome(outcome, {
      client: this.explainClient,
      provider,
      ...(this.explainTimeoutMs !== undefined ? { timeoutMs: this.explainTimeoutMs } : {}),
    }).then(
      (r) => this.settleExplanation(outcome, seq, r),
      () => this.settleExplanation(outcome, seq, null),
    );
  }

  private settleExplanation(
    outcome: CheckoutOutcome,
    seq: number,
    r: Awaited<ReturnType<typeof explainOutcome>> | null,
  ): void {
    // A late answer for a superseded (or invalidated) result is dropped.
    if (seq !== this.shownSeq || this.shown?.outcome !== outcome) {
      return;
    }
    const provider = this.explanationState?.value.provider;
    const value: ExplanationView = r
      ? {
          status: 'DONE',
          // Same text as today unless the provider sentence passed the guard.
          text: r.source === 'provider' ? r.text : outcome.templateText,
          source: r.source,
          ...(r.fallbackReason ? { fallbackReason: r.fallbackReason } : {}),
          provider: r.provider,
          providerCalled: r.providerCalled,
          locale: r.source === 'provider' ? r.locale : outcome.locale,
        }
      : { ...this.localExplanation(outcome, 'provider_error', provider), providerCalled: true };
    this.explanationState = { seq, value };
    this.emit();
  }

  /**
   * For the opt-in local ChatGPT-plan mode only (never called by the default app): the strict verified
   * facts of the CURRENTLY shown, non-stale, English YES/NO checkout, plus an identity token.
   * A caller must re-read this and compare tokens before publishing anything: a new result, recheck
   * or situation change yields a different token (or null), which fences stale answers.
   */
  explainableFacts(): { readonly facts: NonNullable<CheckoutOutcome['facts']>; readonly token: object } | null {
    const shown = this.shown;
    const facts = shown?.outcome.facts;
    if (!shown || !facts || shown.kind !== 'CHECKOUT' || (shown.outcome.decision !== 'YES' && shown.outcome.decision !== 'NO')
      || shown.outcome.locale !== 'en' || this.shownStateKey !== this.stateKey()) return null;
    return { facts, token: shown.outcome };
  }

  getView(): CheckoutView {
    const shown = this.shown;
    const v = shown?.outcome.verdict;
    const desc = this.state.describe();
    const items = this.state.listWishlist();
    // The saved item may have been rechecked elsewhere (shared wishlist): show its current copy.
    const saved = this.savedItem;
    const savedItem = saved ? (items.find((i) => i.itemId === saved.itemId) ?? saved) : null;
    return {
      inputLabel:
        this.inputSource === 'speech'
          ? this.speechProvider !== null
            ? liveSpeechTranscriptLabel(this.speechProvider)
            : MOCK_SPEECH_TRANSCRIPT_LABEL
          : SIMULATED_TRANSCRIPT_LABEL,
      speechProvider: this.inputSource === 'speech' ? this.speechProvider : null,
      dataMode: this.snapshot.dataMode,
      transcript: this.transcript,
      inputSource: this.inputSource,
      result: shown
        ? {
            kind: shown.kind,
            decision: shown.outcome.decision,
            amountCents: v ? v.amountCents : null,
            amountText: v ? eur(v.amountCents, v.currency) : null,
            categoryId: v ? v.categoryId : null,
            locale: shown.outcome.locale,
            detailText: shown.outcome.templateText,
            ...(shown.outcome.facts ? { facts: shown.outcome.facts } : {}),
          }
        : null,
      explainRoute: this.explainRoute,
      explanation: this.explanationFor(),
      aiAnswer: shown?.outcome.ai ?? null,
      interpretation: shown?.kind === 'CHECKOUT' ? this.interpretation : null,
      canSave: this.canSave(),
      saveStatus: this.saveStatus,
      savedItem,
      savedCount: items.length,
      canRecheck: savedItem !== null,
      recheckStatus: this.recheckStatus,
      syntheticState: {
        snapshotId: this.snapshot.snapshotId,
        addedCashCents: desc.addedCashCents,
        bankDepositCents: desc.bankDepositCents,
        stale: desc.stale,
        clockIso: this.nowIso(),
        description: desc.description,
      },
      notice: this.notice,
    };
  }

  /**
   * Save is allowed only for the NO checkout card that is currently active on the lens:
   * confirmed presented, still the shell's card, shell in CHECKOUT, and evaluated against the
   * current synthetic state.
   */
  private canSave(): boolean {
    const shown = this.shown;
    if (
      !shown ||
      shown.kind !== 'CHECKOUT' ||
      shown.outcome.decision !== 'NO' ||
      !shown.outcome.saveForLaterEligible ||
      this.presentedCard === null ||
      this.shownStateKey !== this.stateKey() ||
      this.lensGuard?.() === true
    ) {
      return false;
    }
    const snap = this.controller.getSnapshot();
    return snap.state === 'CHECKOUT' && snap.card === this.presentedCard;
  }

  private stateKey(): string {
    return `${JSON.stringify(this.snapshot)}|${this.nowIso()}`;
  }

  private emit(): void {
    const view = this.getView();
    for (const l of this.listeners) l(view);
  }

  private async render(
    outcome: CheckoutOutcome,
    hint: string,
    categoryLabel?: string,
  ): Promise<boolean> {
    return (await this.renderCard(outcome, hint, categoryLabel)).ok;
  }

  private async renderCard(
    outcome: CheckoutOutcome,
    hint: string,
    categoryLabel?: string,
  ): Promise<{ readonly ok: boolean; readonly card: G2CardViewModel }> {
    const v = outcome.verdict;
    const locale = isSupportedLocale(outcome.locale) ? outcome.locale : 'en';
    const card = buildG2CardViewModel({
      locale,
      dataMode: this.snapshot.dataMode,
      ...(outcome.ai
        ? { verdict: outcome.decision, ...(v ? { amountCents: v.amountCents, currency: v.currency } : {}) }
        : v
        ? {
            verdict: outcome.decision,
            amountCents: v.amountCents,
            currency: v.currency,
            categoryLabel: categoryLabel ?? (locale === 'en' ? titleCase(v.categoryId) : localizedCategoryLabel(locale, v.categoryId)),
          }
        : { categoryLabel: LOCALE_METADATA[locale].verdictLabels[outcome.decision] }),
      reasonLine: shortReason(outcome),
      actionHint: hint,
      ...(outcome.ai
        ? { ai: { lensLine: outcome.ai.lensLine, explanation: outcome.ai.explanation, quotedPrice: outcome.ai.quotedPrice } }
        : {}),
    });
    if (this.lensGuard?.() === true) return { ok: false, card }; // another flow owns the lens: the card is not shown
    const seq = this.shownSeq;
    const ok = await this.controller.presentCard(card, 'CHECKOUT');
    if (seq === this.shownSeq) {
      this.presentedCard = ok ? card : null;
    }
    return { ok, card };
  }

  /** Runs a SIMULATED transcript through the deterministic checkout and renders the result. */
  async submitTranscript(
    transcript: string,
    source: 'typed' | 'fixture' | 'speech' = 'typed',
    speech?: SpeechSourceInfo,
  ): Promise<CheckoutView> {
    this.shown = null;
    const text = transcript.trim();
    this.transcript = text;
    this.inputSource = source;
    this.speechProvider = source === 'speech' && speech !== undefined ? speech.provider : null;
    this.saveStatus = 'NONE';
    this.recheckStatus = 'NONE';
    const locale = this.controller.getSnapshot().locale;
    // The same phrase on the same state maps to the same request, so a repeated checkout
    // can never create a second wishlist item.
    // English keeps the exact pre-M6 id. Other locales carry the locale in the id itself, so no
    // text (whatever separators it contains) and no hash collision can make two locales share one.
    const requestIdFor = (): string => {
      const hash = fnv1a(`${this.snapshot.snapshotId}|${this.nowIso()}|${text.toLowerCase()}`);
      return locale === 'en' ? `m3-${hash}` : `m3-${locale}-${hash}`;
    };
    let requestId = requestIdFor();
    const mySubmit = ++this.submitSeq;
    let input = { transcript: text, requestId, nowIso: this.nowIso(), locale };
    let keyBefore = this.stateKey();
    const byok = this.byokProvider();
    let outcome: CheckoutOutcome;
    let interpretation: InterpretationView | null = null;
    // AI first: with an AI route (demo AI on sample data, the plan, or the person's own key plus the purchase consent) ONE
    // /v1/afford call decides (verdict, amount, label, lens line, explanation). The parser and engine answer only when that
    // call fails (network, timeout, 429/402/5xx, invalid reply), silently, labelled as on-device.
    // Data precondition (NOT a veto of an AI answer): when the snapshot is stale/uncertain the engine answers REFRESH_REQUIRED, and a
    // verdict on numbers known to be out of date is not an AI judgement call, so no /v1/afford call is made and the engine's REFRESH card shows.
    const staleData = affordDataNeedsRefresh(this.snapshot, this.nowIso());
    const target = staleData ? null : this.affordTarget(source, text);
    let fellBack = false;
    if (target !== null) {
      this.notice = target.hosted ? 'Asking Two Cents demo AI…' : 'Asking your own AI key…';
      this.emit();
      const reply = await this.askAfford(text, locale, target);
      if (mySubmit !== this.submitSeq) return this.getView(); // a newer check started meanwhile
      // The numbers moved: ask again only when the first reply was valid (never a second call after a failure).
      if (reply !== null && keyBefore !== this.stateKey()) return this.submitTranscript(text, source, speech);
      if (reply !== null) {
        outcome = this.aiOutcome(reply, { requestId, locale, text, target });
      } else {
        fellBack = true;
        if (keyBefore !== this.stateKey()) {
          requestId = requestIdFor();
          input = { transcript: text, requestId, nowIso: this.nowIso(), locale };
          keyBefore = this.stateKey();
        }
        outcome = runCheckout(this.snapshot, input);
        interpretation = { provider: target.provider, mode: 'LOCAL_FALLBACK', ...(target.hosted ? { hosted: true } : {}) };
      }
    } else if (staleData || byok === null || scrubAffordText(text,2000) !== text) {
      outcome = runCheckout(this.snapshot, input); // keyless: the local parser, no request
    } else {
      this.notice = byok.hosted ? 'Reading what you said with Two Cents demo AI…' : 'Reading what you said with your own key…';
      this.emit();
      const r = await this.interpretWithKey(input, byok);
      if (mySubmit !== this.submitSeq) return this.getView(); // a newer check started meanwhile
      outcome = r.outcome;
      interpretation = r.interpretation;
      // The model answered after a wait. If the snapshot or the clock moved meanwhile, the outcome above was computed
      // on the OLD state and must never be published as current: re-evaluate the already-validated intent on the
      // current snapshot (currency check repeated), under a request id for the current state.
      if (this.stateKey() !== keyBefore) {
        requestId = requestIdFor();
        input = { transcript: text, requestId, nowIso: this.nowIso(), locale };
        outcome = this.reevaluateOnCurrentState(input, r.interpreted);
        keyBefore = this.stateKey();
      }
    }
    this.interpretation = interpretation;
    this.shown = { kind: 'CHECKOUT', outcome };
    this.shownSeq += 1;
    this.shownStateKey = this.stateKey();
    this.presentedCard = null;
    // An AI answer carries its own explanation, and an on-device fallback after a failed AI call makes no second AI call.
    const explainProvider = outcome.ai || fellBack ? null : this.planExplanation(outcome, this.shownSeq);
    const existing = this.savedByRequest.get(outcome.requestId);
    if (existing && outcome.decision === 'NO') {
      this.savedItem = this.state.listWishlist().find((i) => i.itemId === existing) ?? null;
      this.saveStatus = 'DUPLICATE';
    }
    this.notice =
      outcome.decision === 'NO'
        ? existing
          ? 'Already saved for later. Nothing was spent.'
          : 'Checkout is read-only: nothing was spent. You may Save for later.'
        : 'Checkout is read-only: nothing was spent.';
    const mySeq = this.shownSeq;
    // A NO caused by a category limit (and only that one) says the limit can be changed by voice (personalise).
    // The goal-driven NO and every other card keep their hint exactly. English only, like the voice change itself.
    const limitNo = outcome.decision === 'NO' && !existing && locale === 'en' && !outcome.ai && outcome.verdict?.reasonCode === 'CATEGORY_CAP_EXCEEDED';
    const presented = await this.render(
      outcome,
      limitNo
        ? CAP_NO_HINT
        : this.inputSource === 'speech'
        ? outcome.decision === 'NO'
          ? existing
            ? `Saved · ${this.speechHintTag()}`
            : `Tap: Save · ${this.speechHintTag()}`
          : this.speechProvider !== null
            ? 'Heard with your key'
            : 'Mock speech · scripted text'
        : outcome.decision === 'NO'
          ? existing
            ? 'Saved for later'
            : 'Tap: Save for later'
          : 'Hold to ask again',
    );
    if (!presented && mySeq === this.shownSeq) {
      this.notice =
        'Result not shown on the glasses (capture active or superseded). Save is unavailable; run the check again.';
    }
    // The authoritative result is on screen: only now may the (async, never awaited) explanation start.
    if (explainProvider !== null && mySeq === this.shownSeq) {
      this.startExplanation(outcome, mySeq, explainProvider);
    }
    this.emit();
    return this.getView();
  }

  private speechHintTag(): string {
    return this.speechProvider !== null ? 'voice' : 'mock speech';
  }

  /** The active AI provider (BYOK or hosted demo AI) when model interpretation applies to the next checkout, else null. */
  private byokProvider(): { readonly provider: ExplainProvider; readonly hosted?: boolean } | null {
    const cfg = this.interpretConfig;
    if (!cfg || !(cfg.enabled ?? BYOK_INTERPRET_ENABLED)) return null;
    return cfg.credential();
  }

  /**
   * Where the deciding AI call goes for this check, or null for the on-device path. Requires an AI route AND either the
   * purchase consent (budget numbers leave the phone) or the demo page on the untouched built-in sample (any personal change (setup, cash, session holds, restore) needs the consent). Fixture
   * phrases stay on the device, except on the demo page where they are the point of the demo.
   */
  private affordTarget(source: 'typed' | 'fixture' | 'speech', text: string): AffordTarget | null {
    const cfg = this.affordConfig;
    if (!cfg || scrubAffordText(text, 2000) !== text) return null;
    const live = this.state.hasLiveBalance?.() ?? false;
    // Demo AI without consent only on the UNTOUCHED built-in sample: any personal change (setup, cash, session holds, restore) needs the consent like the plan route.
    const personal = this.state.hasPersonalData?.() ?? true;
    const demo = live || personal ? null : (cfg.demoSample?.() ?? null);
    const key = this.byokProvider();
    if (key !== null && this.purchaseConsent && source !== 'fixture') return { provider: key.provider, hosted: key.hosted === true };
    if (demo !== null) return { provider: demo, hosted: true };
    return null;
  }

  /** The single AI call. Resolves to a validated reply, or null on ANY failure (the caller then answers on-device). */
  private async askAfford(text: string, locale: SupportedLocale, target: AffordTarget): Promise<AffordReply | null> {
    const cfg = this.affordConfig;
    if (!cfg) return null;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), cfg.timeoutMs ?? AFFORD_TIMEOUT_MS);
    try {
      const texts = [...this.snapshot.recurringBills.map(b=>b.label), ...this.snapshot.protectedGoals.map(g=>g.name), ...this.snapshot.categoryCaps.map(c=>c.categoryId), this.purchaseNote ? cfg.note() : ''];
      if (texts.some(t=>scrubAffordText(t, Number.MAX_SAFE_INTEGER)!==t)) return null;
      const context = buildAffordContext(this.snapshot, this.nowIso(), this.state.hasLiveBalance?.() ?? false, this.purchaseNote ? cfg.note() : '', locale === 'en' ? text : '');
      const raw = await Promise.race([
        cfg.client({version:1,provider:target.provider==='claude'?'anthropic':target.provider,question:scrubAffordText(text,2000),locale,context},ac.signal,target.hosted),
        new Promise<never>((_,reject)=>ac.signal.addEventListener('abort',()=>reject(new Error('timeout')),{once:true})),
      ]);
      return validateAffordReplyClient(raw);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The outcome the AI decided. Decision, amount, texts and label are the model's. The category comes from the local parser
   * when it finds one (else the shopping bucket); the engine verdict at the model's amount is kept only as the wishlist's
   * bookkeeping and never overrides the decision. Without an amount (a CLARIFY) there is nothing to save.
   */
  private aiOutcome(
    reply: AffordReply,
    ctx: { readonly requestId: string; readonly locale: SupportedLocale; readonly text: string; readonly target: AffordTarget; readonly categoryId?: string },
  ): CheckoutOutcome {
    const snap = this.snapshot;
    // The model is not deterministic: the amount is part of the request id (and so of the wishlist idempotency key), so asking
    // the same question again with a different amount saves a separate item and never collides (CONFLICT) with the first.
    const rid = reply.parsedAmountMinor === null ? ctx.requestId : `${ctx.requestId}:a${reply.parsedAmountMinor}`;
    const ai: AiAnswer = {
      provider: ctx.target.provider,
      hosted: ctx.target.hosted,
      lensLine: reply.lensLine,
      explanation: reply.explanation,
      itemLabel: reply.itemLabel,
      quotedPrice: reply.quotedPrice,
    };
    const base = {
      schemaVersion: '1' as const,
      requestId: rid,
      decision: reply.verdict,
      snapshotId: snap.snapshotId,
      snapshotFingerprint: snapshotFingerprint(snap),
      locale: ctx.locale,
      templateText: reply.explanation,
      saveForLaterEligible: false,
      ai,
    };
    if (reply.parsedAmountMinor === null) return deepFreeze(base);
    try {
      let categoryId = ctx.categoryId;
      if (categoryId === undefined) {
        const m = ctx.locale === 'en' ? matchCategory(ctx.text, snap.userCategoryCorrections) : null;
        categoryId = m !== null && m.ok && m.confidence === 'HIGH' ? m.categoryId : 'shopping';
      }
      const intent = validatePurchaseIntent({
        schemaVersion: '1',
        intentId: rid,
        amountCents: reply.parsedAmountMinor,
        currency: snapshotCurrency(snap),
        categoryId,
        categoryConfidence: 'HIGH',
        locale: ctx.locale,
        requestedAtIso: this.nowIso(),
      });
      const verdict = evaluatePurchase(snap, intent, { nowIso: this.nowIso() });
      return deepFreeze({ ...base, intent, verdict, saveForLaterEligible: reply.verdict === 'NO' });
    } catch {
      return deepFreeze(base); // an amount the contract cannot hold: shown as the model said, never saved
    }
  }

  /**
   * Evaluates an already-validated interpretation on the CURRENT snapshot. The currency check is repeated: a model
   * intent is labelled in the home currency it was validated for, so if the home currency changed meanwhile it becomes a
   * non-home-currency CLARIFY (and the engine is never called with a mismatched currency).
   */
  private reevaluateOnCurrentState(
    input: { readonly transcript: string; readonly requestId: string; readonly nowIso: string; readonly locale: SupportedLocale },
    res: InterpretOutcome,
  ): CheckoutOutcome {
    const snap = this.snapshot;
    if (res.kind === 'INTENT' && res.intent.currency !== snapshotCurrency(snap)) {
      return checkoutFromInterpretation(snap, input, {
        kind: 'CLARIFY', reason: 'CURRENCY', candidateCategoryIds: [], source: res.source,
      });
    }
    return checkoutFromInterpretation(snap, input, res);
  }

  /**
   * Arm B: the model proposes (through /v1/interpret with the tester's key or hosted demo AI), the deterministic
   * validator and the closed-world gate decide, then the unchanged `evaluatePurchase`. A response that fails
   * validation -> CLARIFY. Transport error or timeout -> the local parser (Arm A). Only the egress DTO leaves;
   * the snapshot never does.
   */
  private async interpretWithKey(
    input: { readonly transcript: string; readonly requestId: string; readonly nowIso: string; readonly locale: SupportedLocale },
    target: { readonly provider: ExplainProvider; readonly hosted?: boolean },
  ): Promise<{ readonly outcome: CheckoutOutcome; readonly interpreted: InterpretOutcome; readonly interpretation: InterpretationView }> {
    const cfg = this.interpretConfig as CheckoutInterpretConfig;
    const snap = this.snapshot;
    const interpreter = selectInterpreter({
      hasByokCredential: true,
      client: cfg.client,
      ...(cfg.enabled !== undefined ? { enabled: cfg.enabled } : {}),
      ...(cfg.timeoutMs !== undefined ? { timeoutMs: cfg.timeoutMs } : {}),
    });
    const res = await interpreter.interpret({
      transcript: input.transcript,
      locale: input.locale,
      requestId: input.requestId,
      nowIso: input.nowIso,
      userCategoryCorrections: snap.userCategoryCorrections,
      homeCurrency: snapshotCurrency(snap),
    });
    return {
      outcome: checkoutFromInterpretation(snap, input, res),
      interpreted: res,
      interpretation: {
        provider: target.provider,
        mode: res.source === 'MODEL_VALIDATED' ? 'READ_BY_PROVIDER' : 'LOCAL_FALLBACK',
        ...(target.hosted ? { hosted: true } : {}),
      },
    };
  }

  /** Explicit one-tap Save for later. Only an actual NO checkout result is saved; idempotent. */
  async save(): Promise<CheckoutView> {
    const shown = this.shown;
    if (!shown || !this.canSave()) {
      this.notice =
        shown && shown.kind === 'CHECKOUT' && shown.outcome.decision === 'NO'
          ? 'This NO result is no longer the active card. Run the check again to save it.'
          : 'Save for later is only available after a NO result.';
      this.emit();
      return this.getView();
    }
    const result = this.state.saveToWishlist(shown.outcome, this.nowIso());
    this.saveStatus = result.status;
    if (result.status === 'SAVED' || result.status === 'DUPLICATE') {
      this.savedItem = result.item;
      this.savedByRequest.set(shown.outcome.requestId, result.item.itemId);
      const aiLabel = shown.outcome.ai?.itemLabel ?? null;
      if (aiLabel !== null) this.savedLabels.set(result.item.itemId, aiLabel);
      const what = `${eur(result.item.amountCents, result.item.currency)} ${aiLabel ?? titleCase(result.item.categoryId)}`;
      this.notice =
        result.status === 'SAVED'
          ? `Saved for later: ${what}. Nothing was spent.`
          : `Already saved for later: ${what}. No duplicate created.`;
      await this.render(shown.outcome, this.inputSource === 'speech' ? `Saved · ${this.speechHintTag()}` : 'Saved for later');
    } else {
      this.notice = 'Could not save: this result is not eligible.';
    }
    this.emit();
    return this.getView();
  }

  /** Explicit synthetic state change. Does NOT re-evaluate anything; use Recheck for that. */
  applySyntheticChange(change: SyntheticChange): CheckoutView {
    if (!this.state.applySyntheticChange(change)) {
      this.notice =
        change === 'ADD_CASH'
          ? 'Not available here: cash on hand changes only through a confirmed cash entry. Nothing changed.'
          : 'This synthetic change is not available here. Nothing changed.';
      this.emit();
      return this.getView();
    }
    this.notice =
      this.savedItem !== null
        ? 'Synthetic state changed. Press Recheck to re-evaluate the saved item.'
        : 'Synthetic state changed. Run a checkout to see the effect.';
    this.emit();
    return this.getView();
  }


  /** Read-only re-evaluation of the saved item against the current synthetic state. */
  async recheck(): Promise<CheckoutView> {
    const item = this.savedItem;
    if (!item) {
      this.notice = 'Nothing saved yet: Recheck needs a saved item.';
      this.emit();
      return this.getView();
    }
    // Recheck goes through the same AI-first path: ask the AI about the saved amount on the current numbers; the engine
    // re-evaluation below answers (silently) only when there is no AI route or that call fails.
    const mySubmit = ++this.submitSeq;
    const keyBefore = this.stateKey();
    let aiOutcome: CheckoutOutcome | undefined;
    const savedLabel = this.savedLabels.get(item.itemId);
    const phrase = savedLabel !== undefined && scrubAffordText(savedLabel, 60) === savedLabel ? savedLabel : titleCase(item.categoryId);
    const question = `Can I buy ${phrase} for ${eur(item.amountCents, item.currency)}?`;
    const target = affordDataNeedsRefresh(this.snapshot, this.nowIso()) ? null : this.affordTarget('typed', question); // stale data: engine REFRESH, no AI call
    if (target !== null) {
      this.notice = target.hosted ? 'Rechecking with Two Cents demo AI…' : 'Rechecking with your own AI key…';
      this.emit();
      const reply = await this.askAfford(question, item.locale, target);
      if (mySubmit !== this.submitSeq) return this.getView(); // a newer action started meanwhile
      if (reply !== null && keyBefore === this.stateKey()) {
        aiOutcome = this.aiOutcome(reply, { requestId: `recheck:${item.itemId}:${item.recheckCount + 1}`, locale: item.locale, text: question, target, categoryId: item.categoryId });
      }
    }
    // The shared state notifies synchronously on RECHECKED: that is our own recheck, not the phone's.
    this.selfRecheck = true;
    let result: WishlistRecheckResult;
    try {
      result = this.state.recheckWishlist(item.itemId, aiOutcome);
    } finally {
      this.selfRecheck = false;
    }
    this.recheckStatus = result.status;
    if (result.status === 'NOT_FOUND') {
      this.notice = 'Saved item not found.';
      this.emit();
      return this.getView();
    }
    this.savedItem = result.item;
    this.shown = { kind: 'RECHECK', outcome: result.outcome };
    this.interpretation = null;
    this.shownSeq += 1;
    this.shownStateKey = null;
    this.presentedCard = null;
    this.notice =
      result.status === 'UNCHANGED'
        ? 'Recheck: nothing changed since the last check. Read-only; nothing bought.'
        : `Recheck: now ${result.outcome.decision}. Read-only; the item stays saved and nothing was bought.`;
    this.phoneNotice = null;
    const mySeq = this.shownSeq;
    const { ok, card } = await this.renderCard(result.outcome, 'Recheck · read-only', (result.item.locale === 'en' ? titleCase(result.item.categoryId) : localizedCategoryLabel(result.item.locale, result.item.categoryId)));
    if (ok) {
      this.lastRecheckCard = card;
    }
    if (mySeq !== this.shownSeq && ok && this.shown === null) {
      // Invalidated while the lens render was pending (the phone rechecked the item): the
      // stale card may just have landed, so replace it if it is still exactly what the lens shows.
      this.replaceStaleLensCard([card]);
    }
    this.emit();
    return this.getView();
  }
}

/**
 * Production initialization order: boot (connect the bridge, register shell listeners, create
 * the startup page) FIRST, and only then attach the checkout session's SDK event listener.
 * The real Even Hub adapter throws on `onEvenHubEvent` before `connect()`; on a boot error
 * nothing is attached and the shell snapshot carries the error.
 */
export async function startCheckoutShell(
  controller: PocketCapShellController,
  session: PocketCapCheckoutSession,
): Promise<ShellSnapshot> {
  const snap = await controller.boot();
  if (snap.state !== 'ERROR') {
    session.attach();
  }
  return snap;
}
