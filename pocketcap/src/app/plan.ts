/**
 * The Two Cents plan: $2/month with 14 days free, paid through Stripe's hosted Checkout (card data is typed on
 * Stripe's page and never reaches this app or our server). This module holds NO secret and NO card data.
 *
 * What is kept on the phone (encrypted, persistence.ts): `{subscriptionId, status, trialEnd, currentPeriodEnd,
 * cancelAtPeriodEnd}`. The subscription id is a handle the Worker accepts only for subscriptions it created.
 * It is sent only to our same-origin /v1/billing/* routes and, as `x-two-cents-sub`, to the hosted-AI routes.
 */

export interface BillingConfig {
  readonly configured: boolean;
  readonly mode: 'test' | 'live';
  /** True when the server-funded AI needs a trial or plan. */
  readonly planRequired: boolean;
  readonly trialDays: number;
  readonly priceCents: number;
}

export interface StoredPlan {
  readonly subscriptionId: string;
  /** Stripe subscription status, e.g. trialing, active, canceled. */
  readonly status: string;
  readonly trialEnd: string | null;
  readonly currentPeriodEnd: string | null;
  readonly cancelAtPeriodEnd: boolean;
}

export const SUB_ID_RE = /^sub_[A-Za-z0-9]{8,64}$/;
export const SESSION_ID_RE = /^cs_(?:test|live)_[A-Za-z0-9]{8,200}$/;
export const SUB_HEADER = 'x-two-cents-sub' as const;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

export const PLAN_COPY = {
  title: 'Two Cents plan',
  price: '$2/month',
  tag: '2 weeks free',
  detail: 'Cancel anytime.',
  testMode: 'Test mode — no real charge or card needed. Trial ends after 14 days without a payment method.',
  /** The same test-mode helper in three parts for the onboarding layout. */
  testModeParts: ['Test mode — no real charge or card needed. ', 'Trial ends after 14 days', ' without a payment method.'],
  stepTitle: 'Get started',
  stepLede: 'The yes or no always comes from your numbers. Choose who pays for the AI that reads what you say.',
  start: 'Start free trial',
  starting: 'Opening the secure checkout…',
  ownKey: 'Use my own AI key',
  ownKeyDetail: 'Pay your AI provider directly. Your key stays encrypted on this phone.',
  ownKeyButton: 'Add my key',
  ownKeyChange: 'Change key',
  ownKeySave: 'Save key and continue',
  checkoutFailed: 'The secure checkout could not be opened. Try again in a moment.',
  cancelledReturn: 'No problem, nothing was charged. Start the trial or add your own AI key below to finish.',
  confirmFailed: 'We could not confirm the trial yet. If you finished checkout, tap Check again.',
  confirmExpired: 'That checkout link is too old to confirm. Open Settings > Plan to start again, or use your own key.',
  confirmedNotActive: 'The trial did not start, so nothing was charged. You can try again in Settings > Plan.',
  settingsTitle: 'Plan',
  checkAgain: 'Check again',
  loading: 'Checking what is available…',
  unavailable: 'The Two Cents plan needs the Two Cents billing server. Use your own AI key below to finish.',
  checking: 'Checking…',
  manageCard: 'Manage card',
  cancelPlan: 'Cancel plan',
  cancelQuestion: 'Cancel your plan? It keeps working until the end of the current period and then stops. Nothing more is charged.',
  cancelConfirm: 'Yes, cancel plan',
  cancelKeep: 'Keep my plan',
  switchToKey: 'Switch to my own key',
  switchNote: 'Your own key is used first. The plan keeps running until you cancel it.',
  requiredNote: 'The included AI needs the plan or your own key, so this answer was read on this phone.',
  requiredAction: 'See plan',
  dismiss: 'Dismiss',
  cancelled: 'Plan canceled. It stays active until the end of the period.',
  actionFailed: 'That did not go through. Try again in a moment.',
  portalFailed: 'The card page could not be opened. Try again in a moment.',
} as const;

export function priceText(cfg: BillingConfig | null): string {
  const cents = cfg?.priceCents ?? 200;
  return `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}/month`;
}

/** Short date, e.g. "Jan 15, 2027" (the person's own time zone). */
export function formatPlanDate(iso: string | null, locale = 'en'): string {
  if (iso === null) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(ms));
}

/** Strict parse of the stored/returned plan; anything unexpected is dropped. */
export function parseStoredPlan(v: unknown): StoredPlan | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.subscriptionId !== 'string' || !SUB_ID_RE.test(o.subscriptionId)) return null;
  if (typeof o.status !== 'string' || !/^[a-z_]{3,32}$/.test(o.status)) return null;
  const date = (x: unknown): string | null | undefined => (x === null ? null : typeof x === 'string' && ISO_RE.test(x) ? x : undefined);
  const trialEnd = date(o.trialEnd ?? null);
  const periodEnd = date(o.currentPeriodEnd ?? null);
  if (trialEnd === undefined || periodEnd === undefined) return null;
  return { subscriptionId: o.subscriptionId, status: o.status, trialEnd, currentPeriodEnd: periodEnd, cancelAtPeriodEnd: o.cancelAtPeriodEnd === true };
}

/** A trial or paid period that has not ended (a stale stored status is re-checked at start-up). */
export function planIsUsable(plan: StoredPlan | null, nowMs: number): boolean {
  if (plan === null || (plan.status !== 'trialing' && plan.status !== 'active')) return false;
  const end = plan.status === 'trialing' ? (plan.trialEnd ?? plan.currentPeriodEnd) : plan.currentPeriodEnd;
  return end === null || Date.parse(end) > nowMs;
}

export interface PlanDescription {
  readonly headline: string;
  readonly detail: string;
  /** Short one-liner for the Settings row. */
  readonly overview: string;
}

export function describePlan(plan: StoredPlan | null, cfg: BillingConfig | null, nowMs: number): PlanDescription {
  const price = priceText(cfg);
  if (plan === null) return { headline: 'No plan', detail: `${PLAN_COPY.detail}`, overview: 'Not started' };
  const usable = planIsUsable(plan, nowMs);
  if (plan.status === 'trialing' && usable) {
    const until = formatPlanDate(plan.trialEnd ?? plan.currentPeriodEnd);
    return {
      headline: until ? `Trial active until ${until}` : 'Trial active',
      detail: plan.cancelAtPeriodEnd ? 'Canceled: you will not be charged.' : cfg?.mode === 'test' ? 'Test trial ends without a payment method. No real charge.' : `Then ${price} unless you cancel.`,
      overview: until ? `Trial until ${until}` : 'Trial',
    };
  }
  if (plan.status === 'active' && usable) {
    const when = formatPlanDate(plan.currentPeriodEnd);
    return plan.cancelAtPeriodEnd
      ? { headline: when ? `Plan active until ${when}` : 'Plan active', detail: 'Canceled: it will not renew.', overview: when ? `Ends ${when}` : 'Ends soon' }
      : { headline: 'Plan active', detail: when ? `Next charge ${when}: ${price}.` : `${price}, renews monthly.`, overview: when ? `Renews ${when}` : 'Active' };
  }
  if (plan.status === 'past_due' || plan.status === 'unpaid') {
    return { headline: 'Payment needs attention', detail: 'Update your card to keep the included AI.', overview: 'Payment issue' };
  }
  return { headline: 'Plan ended', detail: 'The included AI is off. Start again, or use your own key.', overview: 'Ended' };
}

// ------------------------------------------------------------------------------------------ billing client
export class BillingError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super('billing request failed');
    this.name = 'BillingError';
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** The `billing` object of GET /health (present only when the server has billing set up), strictly parsed. */
export function parseBillingConfig(v: unknown): BillingConfig | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const b = v as Record<string, unknown>;
  if (b.mode !== 'test' && b.mode !== 'live') return null;
  const n = (x: unknown, d: number): number => (typeof x === 'number' && Number.isSafeInteger(x) && x > 0 && x < 100_000 ? x : d);
  return { configured: true, mode: b.mode, planRequired: b.planRequired === true, trialDays: n(b.trialDays, 14), priceCents: n(b.priceCents, 200) };
}

export interface BillingClient {
  checkout(returnUrl: string): Promise<string>;
  confirm(sessionId: string): Promise<StoredPlan>;
  status(subscriptionId: string): Promise<StoredPlan>;
  cancel(subscriptionId: string): Promise<StoredPlan>;
  portal(subscriptionId: string, returnUrl: string): Promise<string>;
}

const TIMEOUT_MS = 12_000;

/** The only two places a billing answer may send the person: full origins, compared after parsing (never a prefix of a host). */
export const STRIPE_CHECKOUT_ORIGIN = 'https://checkout.stripe.com';
export const STRIPE_PORTAL_ORIGIN = 'https://billing.stripe.com';
const MAX_STRIPE_URL_CHARS = 4096;

/**
 * True only for an https URL of at most 4,096 characters whose parsed origin is exactly `origin`, with a path and without
 * a user name or password. So a host that merely starts with the Stripe name (`https://checkout.stripe.com.evil.example/`)
 * and a URL that carries the Stripe name as the user name of another host are both refused.
 */
export function isStripeUrl(u: unknown, origin: string): u is string {
  if (typeof u !== 'string' || u.length > MAX_STRIPE_URL_CHARS) return false;
  let parsed: URL;
  try {
    parsed = new URL(u);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.origin !== origin || parsed.username !== '' || parsed.password !== '') return false;
  // As before: the answer is used exactly as written, so it must be written as this origin followed by a path.
  return u.startsWith(origin + '/');
}

/** A plan body as the billing routes send it (`trialEndIso`, `currentPeriodEndIso`) -> the stored shape; null when malformed. */
export function parseBillingPlan(b: unknown): StoredPlan | null {
  if (typeof b !== 'object' || b === null || Array.isArray(b)) return null;
  const o = b as Record<string, unknown>;
  return parseStoredPlan({ ...o, trialEnd: o.trialEndIso, currentPeriodEnd: o.currentPeriodEndIso });
}

export function createBillingClient(fetchImpl: FetchLike): BillingClient {
  const call = async (path: string, init: RequestInit): Promise<unknown> => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetchImpl(path, { ...init, credentials: 'same-origin', cache: 'no-store', redirect: 'manual', signal: ctrl.signal });
      const ct = res.headers.get('content-type') ?? '';
      let body: unknown = null;
      if (ct.includes('application/json')) {
        try {
          body = await res.json();
        } catch {
          body = null;
        }
      }
      if (!res.ok) throw new BillingError(res.status, typeof (body as { error?: unknown } | null)?.error === 'string' ? String((body as { error: string }).error) : 'error');
      if (body === null) throw new BillingError(res.status, 'bad_response');
      return body;
    } catch (e) {
      if (e instanceof BillingError) throw e;
      throw new BillingError(0, 'network');
    } finally {
      clearTimeout(timer);
    }
  };
  const post = (path: string, json: unknown): Promise<unknown> =>
    call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) });
  const plan = (b: unknown): StoredPlan => {
    const p = parseBillingPlan(b);
    if (p === null) throw new BillingError(0, 'bad_response');
    return p;
  };
  const url = (b: unknown, origin: string): string => {
    const u = (b as { url?: unknown } | null)?.url;
    if (!isStripeUrl(u, origin)) throw new BillingError(0, 'bad_response');
    return u;
  };
  return {
    checkout: async (returnUrl) => url(await post('/v1/billing/checkout', { returnUrl }), STRIPE_CHECKOUT_ORIGIN),
    confirm: async (sessionId) => plan(await post('/v1/billing/confirm', { sessionId })),
    status: async (subscriptionId) => plan(await post('/v1/billing/status', { subscriptionId })),
    cancel: async (subscriptionId) => plan(await post('/v1/billing/cancel', { subscriptionId })),
    portal: async (subscriptionId, returnUrl) => url(await post('/v1/billing/portal', { subscriptionId, returnUrl }), STRIPE_PORTAL_ORIGIN),
  };
}

// ------------------------------------------------------------------------------------------ return from Stripe
export type BillingReturn = { readonly kind: 'success'; readonly sessionId: string } | { readonly kind: 'cancel' } | { readonly kind: 'portal' };

/** Reads ?billing=success&session_id=cs_… | ?billing=cancel | ?billing=portal. A malformed session id is ignored. */
export function readBillingReturn(search: string): BillingReturn | null {
  const p = new URLSearchParams(search);
  const b = p.get('billing');
  if (b === 'cancel') return { kind: 'cancel' };
  if (b === 'portal') return { kind: 'portal' };
  if (b === 'success') {
    const id = p.get('session_id');
    return id !== null && SESSION_ID_RE.test(id) ? { kind: 'success', sessionId: id } : null;
  }
  return null;
}

/** The query without the billing parameters (the session id never stays in the address bar or history). */
export function stripBillingParams(search: string): string {
  const p = new URLSearchParams(search);
  p.delete('billing');
  p.delete('session_id');
  const s = p.toString();
  return s === '' ? '' : `?${s}`;
}

/** Where checkout was started from, kept only for this tab (sessionStorage) so a canceled checkout returns to the same place. */
export type CheckoutOrigin = 'onboarding' | 'settings';
export const CHECKOUT_FROM_KEY = 'two-cents:checkout-from';
type OriginStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function markCheckoutOrigin(storage: OriginStorage | null, origin: CheckoutOrigin): void {
  try {
    storage?.setItem(CHECKOUT_FROM_KEY, origin);
  } catch {
    /* unavailable: a canceled checkout then simply returns to Home */
  }
}

/** Reads and clears the origin (null when absent, unknown or storage is unavailable). */
export function takeCheckoutOrigin(storage: OriginStorage | null): CheckoutOrigin | null {
  try {
    const v = storage?.getItem(CHECKOUT_FROM_KEY) ?? null;
    storage?.removeItem(CHECKOUT_FROM_KEY);
    return v === 'onboarding' || v === 'settings' ? v : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------------------------------ controller
export type PlanBusy = 'checkout' | 'confirm' | 'status' | 'cancel' | 'portal';
/** 'retry' = the trial could not be confirmed yet (a transient failure); the notice offers Check again. */
export type PlanNoticeKind = 'trial' | 'info' | 'error' | 'required' | 'retry';
export interface PlanNotice {
  readonly kind: PlanNoticeKind;
  readonly text: string;
}

export interface PlanView {
  /** Null until the server answered (or when there is no server): no plan UI is offered. */
  readonly config: BillingConfig | null;
  /** True once the server has answered (or failed to): before that, plan screens show a short loading state. */
  readonly ready: boolean;
  /** A completed checkout whose confirmation failed transiently; Check again retries it. */
  readonly hasPendingConfirm: boolean;
  readonly plan: StoredPlan | null;
  readonly busy: PlanBusy | null;
  readonly notice: PlanNotice | null;
}

/** What the screens talk to. */
export interface PlanHooks {
  view(): PlanView;
  onChange(listener: () => void): () => void;
  /** `beforeNavigate` runs (and is awaited) after the Checkout Session exists and before leaving for Stripe. */
  startCheckout(beforeNavigate?: () => Promise<void> | void): Promise<boolean>;
  cancel(): Promise<boolean>;
  manageCard(): Promise<boolean>;
  refresh(): Promise<void>;
  dismissNotice(): void;
}

/**
 * Even Hub package only: Checkout and the portal as handoffs (src/app/handoff.ts). The page never leaves; a panel shows
 * the link and the app asks the server for the result. Each resolves true once the panel is showing.
 */
export interface PlanHandoff {
  /** `beforeShow` runs (and is awaited) after the Checkout Session exists and its pending record is saved. */
  checkout(from: CheckoutOrigin, beforeShow?: () => Promise<void> | void): Promise<boolean>;
  portal(subscriptionId: string): Promise<boolean>;
}

export interface PlanDeps {
  readonly client: BillingClient;
  /** Saves (or with null deletes) the plan, encrypted. False when it could not be kept on this phone. */
  readonly persist: (plan: StoredPlan | null) => Promise<boolean>;
  readonly navigate: (url: string) => void;
  readonly returnUrl: () => string;
  readonly now: () => number;
  /** Given only in the Even Hub package build: then `navigate` and `returnUrl` are never used. */
  readonly handoff?: PlanHandoff;
}

export class PlanController implements PlanHooks {
  private config: BillingConfig | null = null;
  private ready = false;
  private pendingSessionId: string | null = null;
  private plan: StoredPlan | null;
  private busy: PlanBusy | null = null;
  private notice: PlanNotice | null = null;
  private requiredShown = false;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly deps: PlanDeps, stored: StoredPlan | null) {
    this.plan = stored;
  }

  view(): PlanView {
    return { config: this.config, ready: this.ready, hasPendingConfirm: this.pendingSessionId !== null, plan: this.plan, busy: this.busy, notice: this.notice };
  }
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private emit(): void {
    for (const l of [...this.listeners]) l();
  }
  private set(patch: { busy?: PlanBusy | null; notice?: PlanNotice | null }): void {
    if (patch.busy !== undefined) this.busy = patch.busy;
    if (patch.notice !== undefined) this.notice = patch.notice;
    this.emit();
  }

  /** Billing is offered only when the server says it is configured. */
  offered(): boolean {
    return this.config?.configured === true;
  }
  /** The subscription id to send as x-two-cents-sub, only while the plan is usable. */
  subscriptionHeader(): string | null {
    return this.plan !== null && planIsUsable(this.plan, this.deps.now()) ? this.plan.subscriptionId : null;
  }
  /** False when the server needs a plan for the included AI and this phone has none that is usable (no request is made). */
  hostedAllowed(): boolean {
    return this.config?.planRequired !== true || planIsUsable(this.plan, this.deps.now());
  }
  planRequiredAndMissing(): boolean {
    return this.config?.planRequired === true && !planIsUsable(this.plan, this.deps.now());
  }

  /**
   * The server's billing flags (from the one /health probe the app already makes, so a keyless app makes no extra request).
   * With a stored plan on a server that has billing, its status is refreshed.
   */
  async setConfig(config: BillingConfig | null): Promise<void> {
    this.config = config;
    this.ready = true;
    this.emit();
    if (this.config?.configured && this.plan !== null) await this.refresh(true);
  }

  async refresh(quiet = false): Promise<void> {
    if (this.pendingSessionId !== null) {
      if (!quiet && this.busy === null) await this.confirmSession(this.pendingSessionId);
      return;
    }
    if (this.plan === null) return;
    if (!quiet) this.set({ busy: 'status', notice: null });
    try {
      await this.adopt(await this.deps.client.status(this.plan.subscriptionId));
      if (!quiet) this.set({ busy: null });
    } catch (e) {
      // The server does not know this subscription: forget it. Any other failure keeps what we have.
      if (e instanceof BillingError && e.status === 404) {
        this.plan = null;
        await this.deps.persist(null);
      }
      this.set({ busy: null, ...(quiet ? {} : { notice: { kind: 'error', text: PLAN_COPY.actionFailed } }) });
    }
  }

  private async adopt(next: StoredPlan): Promise<void> {
    this.plan = next;
    await this.deps.persist(next);
    this.emit();
  }

  /** Package build: one handoff start, with the same busy state and failure sentence as the redirect it replaces. */
  private async viaHandoff(start: () => Promise<boolean>, failed: string): Promise<boolean> {
    let shown = false;
    try {
      shown = (await start()) === true;
    } catch {
      shown = false;
    }
    this.set({ busy: null, ...(shown ? {} : { notice: { kind: 'error' as const, text: failed } }) });
    return shown;
  }

  /**
   * Creates a Checkout Session and goes there. Resolves true when the redirect was started (package build: when the
   * handoff panel is showing). `from` is where it was started, kept with a handoff so finishing or cancelling returns there.
   */
  async startCheckout(beforeNavigate?: () => Promise<void> | void, from: CheckoutOrigin = 'settings'): Promise<boolean> {
    if (this.busy !== null) return false;
    this.set({ busy: 'checkout', notice: null });
    // Even Hub package: a handoff. The redirect below is not reachable.
    const handoff = this.deps.handoff;
    if (handoff) return this.viaHandoff(() => handoff.checkout(from, beforeNavigate), PLAN_COPY.checkoutFailed);
    try {
      const url = await this.deps.client.checkout(this.deps.returnUrl());
      try {
        // Whatever must survive the page leaving (the finished first run) is saved BEFORE navigating away.
        await beforeNavigate?.();
      } catch {
        /* best effort: still go to Stripe */
      }
      this.set({ busy: null });
      this.deps.navigate(url);
      return true;
    } catch {
      this.set({ busy: null, notice: { kind: 'error', text: PLAN_COPY.checkoutFailed } });
      return false;
    }
  }

  /** Back from Stripe with a session id: ask the server whether the trial started, then keep it. */
  async confirmSession(sessionId: string): Promise<boolean> {
    this.set({ busy: 'confirm', notice: null });
    try {
      await this.acceptConfirmed(await this.deps.client.confirm(sessionId));
      return true;
    } catch (e) {
      // Only a transient failure (network, 5xx, rate limit) is worth retrying with the same session id.
      const retryable = !(e instanceof BillingError) || e.status === 0 || e.status === 429 || e.status >= 500 || e.code === 'bad_response';
      this.pendingSessionId = retryable ? sessionId : null;
      const text = retryable
        ? PLAN_COPY.confirmFailed
        : e instanceof BillingError && e.code === 'session_expired'
          ? PLAN_COPY.confirmExpired
          : e instanceof BillingError && e.status === 409
            ? PLAN_COPY.confirmedNotActive
            : PLAN_COPY.confirmFailed;
      this.set({ busy: null, notice: { kind: retryable ? 'retry' : 'error', text } });
      return false;
    }
  }

  /**
   * The server confirmed the plan: keep it and say so. The one success path of a checkout, used by the return from
   * Stripe (confirmSession above) and by the package build's checkout handoff.
   */
  async acceptConfirmed(next: StoredPlan): Promise<void> {
    const saved = await this.deps.persist(next);
    this.plan = next;
    this.pendingSessionId = null;
    const until = formatPlanDate(next.trialEnd ?? next.currentPeriodEnd);
    this.set({
      busy: null,
      notice: {
        kind: 'trial',
        text: `${next.status === 'trialing' ? (until ? `Trial active until ${until}` : 'Trial active') : 'Plan active'}.${saved ? '' : ' It could not be saved on this phone, so it lasts until you close the app.'}`,
      },
    });
  }

  noteCancelledCheckout(): void {
    this.set({ notice: { kind: 'info', text: PLAN_COPY.cancelledReturn } });
  }

  /** Package build: a checkout handoff ended without a plan (one of the PLAN_COPY sentences for a checkout that did not finish). */
  noteCheckoutEnded(text: string): void {
    this.set({ notice: { kind: 'error', text } });
  }

  async cancel(): Promise<boolean> {
    if (this.plan === null || this.busy !== null) return false;
    this.set({ busy: 'cancel', notice: null });
    try {
      await this.adopt(await this.deps.client.cancel(this.plan.subscriptionId));
      this.set({ busy: null, notice: { kind: 'info', text: PLAN_COPY.cancelled } });
      return true;
    } catch {
      this.set({ busy: null, notice: { kind: 'error', text: PLAN_COPY.actionFailed } });
      return false;
    }
  }

  async manageCard(): Promise<boolean> {
    if (this.plan === null || this.busy !== null) return false;
    this.set({ busy: 'portal', notice: null });
    // Even Hub package: a handoff. The redirect below is not reachable.
    const handoff = this.deps.handoff;
    const subscriptionId = this.plan.subscriptionId;
    if (handoff) return this.viaHandoff(() => handoff.portal(subscriptionId), PLAN_COPY.portalFailed);
    try {
      const url = await this.deps.client.portal(this.plan.subscriptionId, this.deps.returnUrl());
      this.set({ busy: null });
      this.deps.navigate(url);
      return true;
    } catch {
      this.set({ busy: null, notice: { kind: 'error', text: PLAN_COPY.portalFailed } });
      return false;
    }
  }

  /**
   * The included AI was not used because a plan is needed (we skipped it, or the server said 402). Said once per session,
   * in context, never as a nag. The status is re-read in the background so an expired trial shows as ended.
   */
  noteRequired(): void {
    if (this.requiredShown || this.notice !== null) return;
    this.requiredShown = true;
    this.set({ notice: { kind: 'required', text: PLAN_COPY.requiredNote } });
    if (this.plan !== null) void this.refresh(true);
  }

  dismissNotice(): void {
    if (this.notice !== null) this.set({ notice: null });
  }
}
