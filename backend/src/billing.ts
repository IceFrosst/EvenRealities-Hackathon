/**
 * Two Cents plan ($2/month, 14-day free trial) through Stripe's hosted Checkout. Sources: docs.stripe.com
 * (Checkout Sessions API, Subscriptions API, Billing Portal sessions API).
 *
 * Security shape: card data never touches this Worker (Stripe-hosted Checkout). STRIPE_SECRET_KEY is a Wrangler secret
 * and only ever goes to the pinned https://api.stripe.com in an Authorization header. Ids and bodies are never logged.
 * A subscription id is a bearer-like handle, so every read/cancel/portal call accepts only subscriptions whose
 * metadata.app is 'two-cents' (set at checkout via subscription_data[metadata][app]).
 */
import { discard, readCapped } from './limits.ts';

export const STRIPE_API = 'https://api.stripe.com';
export const STRIPE_TIMEOUT_MS = 4000;
export const MAX_BILLING_BODY_BYTES = 1024;
export const MAX_STRIPE_RESPONSE_BYTES = 512 * 1024;
export const TRIAL_DAYS = 14;
export const PRICE_CENTS = 200;
export const APP_TAG = 'two-cents';
/** Status results are cached for the hosted-AI gate this long. */
export const STATUS_CACHE_SECONDS = 600;

export const SUB_RE = /^sub_[A-Za-z0-9]{8,64}$/;
export const SESSION_RE = /^cs_(?:test|live)_[A-Za-z0-9]{8,200}$/;
const CUSTOMER_RE = /^cus_[A-Za-z0-9]{8,64}$/;
const PRICE_RE = /^price_[A-Za-z0-9]{8,64}$/;

export type StripeMode = 'test' | 'live';

export interface BillingEnv {
  STRIPE_SECRET_KEY?: string;
  STRIPE_PRICE_ID?: string;
  STRIPE_MODE?: string;
  PLAN_GATE?: string;
  BILLING_DAILY_CAP?: string;
}

export interface PlanStatus {
  subscriptionId: string;
  status: string;
  trialEndIso: string | null;
  currentPeriodEndIso: string | null;
  cancelAtPeriodEnd: boolean;
}

/** STRIPE_MODE is 'test' unless it is exactly 'live'. */
export const stripeMode = (env: BillingEnv): StripeMode => (env.STRIPE_MODE === 'live' ? 'live' : 'test');

/**
 * Billing is configured only with a well-formed secret key and price id AND a key that matches STRIPE_MODE:
 * a live key while the UI says "Test mode - no real charge" would charge real cards, so it is refused.
 */
export function billingConfigured(env: BillingEnv): boolean {
  const k = env.STRIPE_SECRET_KEY;
  if (!k || !/^(?:sk|rk)_(?:test|live)_[A-Za-z0-9]{8,400}$/.test(k)) return false;
  if (!env.STRIPE_PRICE_ID || !PRICE_RE.test(env.STRIPE_PRICE_ID)) return false;
  const keyMode: StripeMode = k.startsWith('sk_live_') || k.startsWith('rk_live_') ? 'live' : 'test';
  return keyMode === stripeMode(env);
}

/** What the app may know about billing: the mode flag, whether hosted AI needs a plan, and the offer. No secret, no id. */
export const billingPublicConfig = (env: BillingEnv) => ({
  mode: stripeMode(env), planRequired: planRequired(env), trialDays: TRIAL_DAYS, priceCents: PRICE_CENTS, currency: 'usd' as const,
});

/** Hosted AI needs a plan only when billing is configured and PLAN_GATE is exactly "1". */
export const planRequired = (env: BillingEnv): boolean => billingConfigured(env) && env.PLAN_GATE === '1';

export class StripeError extends Error {
  constructor(readonly kind: 'timeout' | 'upstream' | 'not_found') { super(kind); }
}

/** One Stripe REST call (form-encoded, no retry, redirect manual, 4 s). Returns parsed JSON or throws StripeError. */
export async function stripeCall(
  env: BillingEnv, method: 'GET' | 'POST', path: string, form?: Record<string, string>,
): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(`${STRIPE_API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
        ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
      },
      body: form ? new URLSearchParams(form).toString() : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(STRIPE_TIMEOUT_MS),
    });
  } catch (e) {
    const name = (e as { name?: string })?.name;
    throw new StripeError(name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'upstream');
  }
  if (!res.ok) {
    console.warn(JSON.stringify({ evt: 'stripe_status', status: res.status }));
    await discard(res);
    throw new StripeError(res.status === 404 ? 'not_found' : 'upstream');
  }
  try {
    const raw = await readCapped(res.body, MAX_STRIPE_RESPONSE_BYTES);
    if (raw === null) throw new Error('too large');
    const v = JSON.parse(raw) as unknown;
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('shape');
    return v as Record<string, unknown>;
  } catch (e) {
    const name = (e as { name?: string })?.name;
    throw new StripeError(name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'upstream');
  }
}

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const iso = (v: unknown): string | null =>
  typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v < 4_102_444_800 ? new Date(v * 1000).toISOString() : null;

/**
 * A Stripe Subscription object -> PlanStatus, or null when it is not ours (metadata.app mismatch) or malformed.
 * current_period_end moved onto subscription items in newer API versions; both places are read.
 */
export function toPlanStatus(sub: unknown): PlanStatus | null {
  const s = rec(sub);
  if (!s || s.object !== 'subscription') return null;
  if (typeof s.id !== 'string' || !SUB_RE.test(s.id)) return null;
  if (rec(s.metadata)?.app !== APP_TAG) return null;
  if (typeof s.status !== 'string' || !/^[a-z_]{3,32}$/.test(s.status)) return null;
  const item = rec((Array.isArray(rec(s.items)?.data) ? (rec(s.items)!.data as unknown[]) : [])[0]);
  return {
    subscriptionId: s.id,
    status: s.status,
    trialEndIso: iso(s.trial_end),
    currentPeriodEndIso: iso(s.current_period_end) ?? iso(item?.current_period_end),
    // Flexible billing records a portal/dashboard cancellation as cancel_at with cancel_at_period_end false.
    cancelAtPeriodEnd: s.cancel_at_period_end === true || iso(s.cancel_at) !== null,
  };
}

export const isEntitled = (s: PlanStatus): boolean => s.status === 'trialing' || s.status === 'active';

/** Fetches a subscription and requires it to be ours. Throws StripeError('not_found') for anyone else's. */
export async function fetchPlanStatus(env: BillingEnv, id: string): Promise<{ status: PlanStatus; customer: string | null }> {
  const raw = await stripeCall(env, 'GET', `/v1/subscriptions/${id}`);
  const status = toPlanStatus(raw);
  if (!status || status.subscriptionId !== id) throw new StripeError('not_found');
  return { status, customer: typeof raw.customer === 'string' && CUSTOMER_RE.test(raw.customer) ? raw.customer : null };
}

/** Static page (served by this Worker) that Stripe sends the browser to when checkout or the portal was opened from the packaged app. */
export const BILLING_RETURN_PATH = '/billing/return';

/**
 * `packaged` = the request came from the Even Hub package (`client: 'ehpk'`): Stripe returns to the static page instead of
 * the web app, and neither URL carries a session id (the package already has it from the checkout response).
 */
export function checkoutForm(env: BillingEnv, origin: string, packaged = false): Record<string, string> {
  return {
    mode: 'subscription',
    'line_items[0][price]': env.STRIPE_PRICE_ID!,
    'line_items[0][quantity]': '1',
    'subscription_data[trial_period_days]': String(TRIAL_DAYS),
    'subscription_data[metadata][app]': APP_TAG,
    payment_method_collection: 'always',
    // The sandbox account defaults to Managed Payments, which rejects this test product without a tax code.
    // Do not override the merchant's Managed Payments setting for live checkout.
    ...(stripeMode(env) === 'test' ? {
      'managed_payments[enabled]': 'false',
      payment_method_collection: 'if_required',
      customer_email: 'demo@twocents.app',
      'subscription_data[trial_settings][end_behavior][missing_payment_method]': 'cancel',
    } : {}),
    ...(packaged ? {
      success_url: `${origin}${BILLING_RETURN_PATH}?r=success`,
      cancel_url: `${origin}${BILLING_RETURN_PATH}?r=cancel`,
    } : {
      // Literal Stripe placeholder; the form encoder turns the braces into %7B/%7D and Stripe decodes them back.
      success_url: `${origin}/?billing=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/?billing=cancel`,
    }),
  };
}

/** Only Stripe's own hosted pages are ever returned to the app. */
export const isStripeUrl = (u: unknown, host: 'checkout.stripe.com' | 'billing.stripe.com'): u is string =>
  typeof u === 'string' && u.length <= 4096 && u.startsWith(`https://${host}/`);

// --- status cache (caches.default, 10 minutes); absent in tests/node = no cache ---------------------------------
const cacheStore = (): Cache | null => {
  const c = (globalThis as { caches?: { default?: Cache } }).caches;
  return c?.default ?? null;
};
const cacheKey = (mode: StripeMode, id: string): Request => new Request(`https://billing-cache.two-cents.invalid/${mode}/s/${id}`);
/** How long an unknown/foreign subscription id is remembered so repeats do not spend the billing counter. */
export const MISSING_CACHE_SECONDS = 300;

/** A cached status, 'missing' (a remembered unknown/foreign id), or null (no entry). The key includes the Stripe mode. */
export async function cacheGetStatus(mode: StripeMode, id: string): Promise<PlanStatus | 'missing' | null> {
  try {
    const hit = await cacheStore()?.match(cacheKey(mode, id));
    if (!hit) return null;
    const v = (await hit.json()) as (PlanStatus & { missing?: boolean }) | null;
    if (v && v.missing === true) return 'missing';
    return v && v.subscriptionId === id && typeof v.status === 'string' ? v : null;
  } catch {
    return null;
  }
}

export async function cachePutStatus(mode: StripeMode, s: PlanStatus): Promise<void> {
  await cachePut(cacheKey(mode, s.subscriptionId), s, STATUS_CACHE_SECONDS);
}

export async function cachePutMissing(mode: StripeMode, id: string): Promise<void> {
  await cachePut(cacheKey(mode, id), { missing: true }, MISSING_CACHE_SECONDS);
}

async function cachePut(key: Request, body: unknown, seconds: number): Promise<void> {
  try {
    await cacheStore()?.put(key, new Response(JSON.stringify(body), {
      headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${seconds}` },
    }));
  } catch {
    /* cache is best effort */
  }
}
