import { AFFORD_BODY_BYTES, isSampleProfile, validateAfford, affordUpstream, fxForModel, mentionsForeignCurrency, type AffordFx } from './afford.ts';
import { parseWalletRequest, walletBalance } from './onchain.ts';
import { CHAT_BODY_BYTES, validateChat, chatUpstream } from './chat.ts';
import {
  OPENAI_URL, UPSTREAM_TIMEOUT_MS, buildExplainRequest, buildInterpretRequest, extractOutputText,
  normalizeInterpretation, buildPersonaliseRequest, normalizePersonalise,
} from './shared/openai.mjs';
import {
  buildAnthropicPersonalise, buildOpenRouterPersonalise,
  buildAnthropicInterpret, buildOpenRouterInterpret, extractAnthropicJsonText, extractOpenRouterJsonText, OPENROUTER_INTERPRET_TIMEOUT_MS,
} from './shared/providers.mjs';
import {
  TOKEN_RE, REFRESH_RE, cachedClientId, exchangeToken, fetchBalance, fetchTransactions, isAllowedRedirectUri, refreshToken,
  registerClient, validTxQuery,
} from './etherfi.ts';
import { MAX_CONNECT_BODY_BYTES, parseConnectBody, runConnect } from './connect.ts';
import { FxError, getFxRates } from './fx.ts';
import { explainTextAllowed } from './guard.ts';
import {
  ANTHROPIC_URL, ANTHROPIC_VERSION, BODY_PROVIDER, OPENROUTER_REFERER, OPENROUTER_TITLE, OPENROUTER_URL,
  PLAIN_UPSTREAM_TIMEOUT_MS, buildAnthropicExplain, buildOpenRouterExplain, extractAnthropicText,
  extractOpenRouterText, mapUpstreamStatus, readUserAi, type UserAi,
} from './byok.ts';
import { discard, readCapped, readCappedBytes } from './limits.ts';
import {
  MAX_BILLING_BODY_BYTES, SESSION_RE, SUB_RE, StripeError, billingConfigured, billingPublicConfig, cacheGetStatus,
  cachePutMissing, cachePutStatus, checkoutForm, fetchPlanStatus, isEntitled, isStripeUrl, planRequired, stripeCall, stripeMode, toPlanStatus,
  type BillingEnv,
} from './billing.ts';
import {
  MAX_STT_PCM_BYTES, MAX_STT_RESPONSE_BYTES, STT_CONSENT_HEADER, STT_LOCALE_HEADER, STT_UPSTREAM_TIMEOUT_MS, buildSttRequest,
  parseSttLocale, sanitizeTranscript, supportsStt, validPcmLength, wrapPcmAsWav, type SttProvider,
} from './stt.ts';
import type { ConnectOp, ConnectProvider } from './shared/connectors.mjs';
import {
  MAX_EXPLAIN_BODY_BYTES, MAX_INTERPRET_BODY_BYTES, ValidationError, validateExplainRequest,
  validateInterpretRequest, validatePersonaliseRequest,
} from './validate.ts';

export interface Env extends BillingEnv {
  CHAT_ENABLED?: string;
  OPENAI_API_KEY?: string;
  /** Optional server-funded OpenRouter key (Wrangler secret) for hosted demo AI without BYOK headers. */
  OPENROUTER_API_KEY?: string;
  ALLOWED_ORIGINS?: string;
  DAILY_REQUEST_CAP?: string;
  /** Separate global daily cap for /v1/connect/* (fails closed with 503 if unset/invalid). */
  CONNECT_DAILY_CAP?: string;
  /** Generous separate daily counter for BYOK requests (default 20000); bounds Worker resources, not spend (the tester pays). */
  BYOK_DAILY_CAP?: string;
  /** Separate daily counter (default 300) for /v1/afford on SAMPLE data without a plan or key (the public demo page). */
  DEMO_AI_DAILY_CAP?: string;
  /** Optional separate per-IP limiter for BYOK requests. When bound it is used instead of the 'byok' daily counter. */
  BYOK_RATE_LIMITER?: { limit(opts: { key: string }): Promise<{ success: boolean }> };
  RATE_LIMITER?: { limit(opts: { key: string }): Promise<{ success: boolean }> };
  DAILY_CAP?: DurableObjectNamespace;
  /**
   * Server-key speech-to-text for the future managed plan. OFF unless exactly "1". While off, /v1/stt without a
   * tester key answers 401 key_required and OPENAI_API_KEY is never used for speech. See backend/STT.md.
   */
  STT_SERVER_KEY_ENABLED?: string;
  /**
   * Billing (see backend/BILLING.md): STRIPE_SECRET_KEY is a Wrangler secret; STRIPE_PRICE_ID, STRIPE_MODE ('test'|'live'),
   * PLAN_GATE ('1' = hosted AI needs a trial/plan) and BILLING_DAILY_CAP (default 2000) are vars. All are on BillingEnv.
   */
  /** ether.fi egress relay (https only). Set both to route all ether.fi calls via the relay; unset = direct. */
  ETHERFI_RELAY_URL?: string;
  /** Wrangler secret shared with the relay's RELAY_SECRET. */
  ETHERFI_RELAY_SECRET?: string;
  /** Egress relay for CoinGecko/TON reads (last resort, same secret). Unset = no relay. */
  EGRESS_RELAY_URL?: string;
}

const MAX_ETHERFI_BODY_BYTES = 8192;
const MAX_OPENAI_RESPONSE_BYTES = 256 * 1024;
const MAX_CLIENT_KEYS = 16;
const CLIENT_PREFIX = 'etherfi:client:v2:';
export type CapKind = 'openai' | 'openrouter' | 'etherfi' | 'connect' | 'fx' | 'byok' | 'billing' | 'demo';
const BYOK_DAILY_CAP_DEFAULT = 20000;
const DEMO_AI_DAILY_CAP_DEFAULT = 300;
const BILLING_DAILY_CAP_DEFAULT = 2000;

export type HostedAiProvider = 'openrouter' | 'openai';

function hostedAiProvider(env: Env): HostedAiProvider | null {
  if (env.OPENROUTER_API_KEY) return 'openrouter';
  if (env.OPENAI_API_KEY) return 'openai';
  return null;
}

/**
 * Global daily counter: one Durable Object instance ("global") holds {day, count}.
 * Chosen over KV because KV is eventually consistent and cannot increment atomically;
 * a DO serialises requests, so the cap cannot be overshot under concurrency.
 */
export class DailyCap {
  constructor(private state: DurableObjectState) {}
  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    // ether.fi dynamic-client-registration cache: one client_id per redirect URI (put-if-absent, serialised by the DO).
    if (path === '/client/get' || path === '/client/put') {
      const b = (await request.json()) as { redirectUri: string; clientId?: string };
      const key = `${CLIENT_PREFIX}${b.redirectUri}`;
      if (path === '/client/get') {
        const existing = await this.state.storage.get<string>(key);
        if (existing !== undefined) return Response.json({ clientId: existing });
        const keys = await this.state.storage.list({ prefix: CLIENT_PREFIX, limit: MAX_CLIENT_KEYS });
        return Response.json({ clientId: null, full: keys.size >= MAX_CLIENT_KEYS });
      }
      if (typeof b.clientId !== 'string') return Response.json({ clientId: null });
      const clientId = b.clientId;
      // read-list-put is one storage transaction so the 16-key bound holds even if concurrency is ever allowed.
      return this.state.storage.transaction(async (txn) => {
        const existing = await txn.get<string>(key);
        if (existing !== undefined) return Response.json({ clientId: existing });
        const keys = await txn.list({ prefix: CLIENT_PREFIX, limit: MAX_CLIENT_KEYS });
        if (keys.size >= MAX_CLIENT_KEYS) return Response.json({ clientId: null, full: true });
        await txn.put(key, clientId);
        return Response.json({ clientId });
      });
    }
    const { cap, kind } = (await request.json()) as { cap: number; kind: CapKind };
    if (kind !== 'openai' && kind !== 'openrouter' && kind !== 'etherfi' && kind !== 'connect' && kind !== 'fx' && kind !== 'byok' && kind !== 'billing' && kind !== 'demo') return Response.json({ allowed: false });
    // Separate daily counters so ether.fi traffic cannot exhaust the OpenAI spend cap (and vice versa).
    const ck = `c:${kind}`;
    const day = new Date().toISOString().slice(0, 10);
    const cur = (await this.state.storage.get<{ day: string; count: number }>(ck)) ?? { day, count: 0 };
    const state = cur.day === day ? cur : { day, count: 0 };
    if (!Number.isSafeInteger(cap) || cap < 1 || state.count >= cap) return Response.json({ allowed: false });
    state.count += 1;
    await this.state.storage.put(ck, state);
    return Response.json({ allowed: true });
  }
}

const json = (status: number, body: unknown, headers: HeadersInit = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });

function allowedOrigins(env: Env): string[] {
  return (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

function corsHeaders(origin: string | null, env: Env): Record<string, string> {
  const h: Record<string, string> = { vary: 'Origin' };
  if (origin && allowedOrigins(env).includes(origin)) {
    h['access-control-allow-origin'] = origin;
    // No access-control-allow-credentials: credentials are never allowed.
  }
  return h;
}

async function readBody(request: Request, max: number): Promise<unknown> {
  const declared = request.headers.get('content-length');
  if (declared !== null) {
    if (!/^\d{1,15}$/.test(declared)) throw new ValidationError('content-length');
    if (Number(declared) > max) throw new TooLarge();
  }
  const text = await readCapped(request.body, max);
  if (text === null) throw new TooLarge();
  try {
    return JSON.parse(text);
  } catch {
    throw new ValidationError('invalid json');
  }
}
class TooLarge extends Error {}

type Gate = Response | null;

async function gate(request: Request, env: Env, cors: Record<string, string>): Promise<Gate> {
  const key = request.headers.get('cf-connecting-ip') ?? 'unknown';
  try {
    if (!env.RATE_LIMITER) return json(503, { error: 'unavailable' }, cors);
    const { success } = await env.RATE_LIMITER.limit({ key });
    if (!success) return json(429, { error: 'rate_limited' }, { ...cors, 'retry-after': '60' });
  } catch {
    return json(503, { error: 'unavailable' }, cors);
  }
  return null;
}

async function dailyCap(env: Env, cors: Record<string, string>, kind: CapKind): Promise<Gate> {
  try {
    // 'fx' shares the DAILY_REQUEST_CAP value but has its own counter.
    const cap = Number(
      kind === 'connect' ? env.CONNECT_DAILY_CAP
        : kind === 'byok' ? (env.BYOK_DAILY_CAP ?? BYOK_DAILY_CAP_DEFAULT)
          : kind === 'billing' ? (env.BILLING_DAILY_CAP ?? BILLING_DAILY_CAP_DEFAULT)
            : kind === 'demo' ? (env.DEMO_AI_DAILY_CAP ?? DEMO_AI_DAILY_CAP_DEFAULT)
            : env.DAILY_REQUEST_CAP);
    if (!env.DAILY_CAP || !Number.isSafeInteger(cap) || cap < 1) return json(503, { error: 'unavailable' }, cors);
    const stub = env.DAILY_CAP.get(env.DAILY_CAP.idFromName('global'));
    const res = await stub.fetch('https://cap/hit', { method: 'POST', body: JSON.stringify({ cap, kind }) });
    const out = (await res.json()) as { allowed?: boolean };
    if (out.allowed !== true) return json(429, { error: 'daily_cap_reached' }, { ...cors, 'retry-after': '3600' });
  } catch {
    return json(503, { error: 'unavailable' }, cors);
  }
  return null;
}

/**
 * BYOK requests skip the server-key daily cap (the tester pays) but must not be free for Worker resources: random
 * well-formed keys would otherwise be unbounded. Separate per-IP limiter when bound, else the generous 'byok' counter.
 */
async function byokGate(request: Request, env: Env, cors: Record<string, string>): Promise<Gate> {
  if (env.BYOK_RATE_LIMITER) {
    try {
      const { success } = await env.BYOK_RATE_LIMITER.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' });
      if (!success) return json(429, { error: 'rate_limited' }, { ...cors, 'retry-after': '60' });
    } catch {
      return json(503, { error: 'unavailable' }, cors);
    }
    return null;
  }
  return dailyCap(env, cors, 'byok');
}

/**
 * Hosted-AI plan gate (server-funded key only; BYOK, /v1/stt and /v1/fx never reach it). Active only when PLAN_GATE=1 and
 * billing is configured. Needs x-two-cents-sub of a Two Cents subscription that is trialing|active; status is cached
 * 10 minutes so most requests make no Stripe call. Anything else is 402 plan_required.
 */
async function planGate(request: Request, env: Env, cors: Record<string, string>): Promise<Gate> {
  if (!planRequired(env)) return null;
  const denied = () => json(402, { error: 'plan_required' }, cors);
  const id = request.headers.get('x-two-cents-sub');
  if (id === null || !SUB_RE.test(id)) return denied();
  const mode = stripeMode(env);
  const hit = await cacheGetStatus(mode, id);
  if (hit === 'missing') return denied();
  if (hit) return isEntitled(hit) ? null : denied();
  const capped = await dailyCap(env, cors, 'billing');
  if (capped) return capped;
  try {
    const { status } = await fetchPlanStatus(env, id);
    await cachePutStatus(mode, status);
    return isEntitled(status) ? null : denied();
  } catch (e) {
    if (e instanceof StripeError && e.kind === 'not_found') {
      await cachePutMissing(mode, id);
      return denied();
    }
    return stripeFailure(e, cors);
  }
}

function stripeFailure(e: unknown, cors: Record<string, string>): Response {
  if (e instanceof StripeError && e.kind === 'timeout') return json(504, { error: 'upstream_timeout' }, cors);
  return json(502, { error: 'upstream_error' }, cors);
}

const planBody = (s: NonNullable<ReturnType<typeof toPlanStatus>>) => ({
  subscriptionId: s.subscriptionId, status: s.status, trialEndIso: s.trialEndIso,
  currentPeriodEndIso: s.currentPeriodEndIso, cancelAtPeriodEnd: s.cancelAtPeriodEnd,
});

/** A checkout session is confirmed only within this long of its creation. */
const CONFIRM_MAX_AGE_SECONDS = 24 * 3600;

type BillingRoute = 'config' | 'checkout' | 'confirm' | 'status' | 'cancel' | 'portal';
const BILLING_KEYS: Record<Exclude<BillingRoute, 'config'>, string> = {
  checkout: 'returnUrl', confirm: 'sessionId', status: 'subscriptionId', cancel: 'subscriptionId', portal: 'returnUrl,subscriptionId',
};

async function handleBilling(
  route: BillingRoute, request: Request, env: Env, cors: Record<string, string>, selfOrigin: string,
): Promise<Response> {
  const limited = await gate(request, env, cors);
  if (limited) return limited;
  if (route === 'config') {
    return json(200, { configured: billingConfigured(env), ...billingPublicConfig(env) }, cors);
  }
  let b: Record<string, unknown>;
  try {
    const raw = await readBody(request, MAX_BILLING_BODY_BYTES);
    if (!isRec(raw)) throw new ValidationError('shape');
    b = raw;
    const keys = Object.keys(b).sort().join(',');
    // checkout may omit returnUrl; it is only checked for shape and never used (our own origin is always the target).
    if (!(route === 'checkout' && keys === '') && keys !== BILLING_KEYS[route]) throw new ValidationError('keys');
    if ('returnUrl' in b && (typeof b.returnUrl !== 'string' || b.returnUrl.length > 512)) throw new ValidationError('returnUrl');
    if (route === 'confirm') {
      const wantPrefix = `cs_${stripeMode(env)}_`;
      if (!str(b.sessionId, SESSION_RE) || !b.sessionId.startsWith(wantPrefix)) throw new ValidationError('sessionId');
    } else if (route !== 'checkout' && !str(b.subscriptionId, SUB_RE)) throw new ValidationError('subscriptionId');
  } catch (e) {
    return badRequest(e, cors);
  }
  if (!billingConfigured(env)) return json(503, { error: 'unavailable' }, cors);
  const capped = await dailyCap(env, cors, 'billing'); // separate c:billing counter
  if (capped) return capped;
  try {
    if (route === 'checkout') {
      const s = await stripeCall(env, 'POST', '/v1/checkout/sessions', checkoutForm(env, selfOrigin));
      if (!isStripeUrl(s.url, 'checkout.stripe.com')) return json(502, { error: 'upstream_error' }, cors);
      return json(200, { url: s.url }, cors);
    }
    if (route === 'confirm') {
      const s = await stripeCall(env, 'GET', `/v1/checkout/sessions/${b.sessionId as string}?expand[]=subscription`);
      if (s.status !== 'complete' || s.mode !== 'subscription') return json(409, { error: 'session_incomplete' }, cors);
      // A session older than 24 h is not confirmed: the session id is only a short-lived way to learn the plan handle.
      const created = typeof s.created === 'number' ? s.created : 0;
      if (!(created > 0) || Date.now() / 1000 - created > CONFIRM_MAX_AGE_SECONDS) return json(409, { error: 'session_expired' }, cors);
      const plan = toPlanStatus(s.subscription); // an unexpanded (string) subscription or a foreign one is null
      if (!plan) {
        const sub = s.subscription;
        const foreign = typeof sub === 'object' && sub !== null && !Array.isArray(sub)
          && (sub as { object?: unknown; metadata?: { app?: unknown } | null }).object === 'subscription'
          && (sub as { metadata?: { app?: unknown } | null }).metadata?.app !== 'two-cents';
        return foreign ? json(404, { error: 'not_found' }, cors) : json(502, { error: 'upstream_error' }, cors);
      }
      if (!isEntitled(plan)) return json(409, { error: 'subscription_inactive' }, cors);
      await cachePutStatus(stripeMode(env), plan);
      return json(200, planBody(plan), cors);
    }
    const id = b.subscriptionId as string;
    const { status, customer } = await fetchPlanStatus(env, id);
    if (route === 'status') {
      await cachePutStatus(stripeMode(env), status);
      return json(200, planBody(status), cors);
    }
    if (route === 'cancel') {
      if (!isEntitled(status)) return json(409, { error: 'subscription_inactive' }, cors);
      const updated = toPlanStatus(await stripeCall(env, 'POST', `/v1/subscriptions/${id}`, { cancel_at_period_end: 'true' }));
      if (!updated || updated.subscriptionId !== id) return json(502, { error: 'upstream_error' }, cors);
      await cachePutStatus(stripeMode(env), updated);
      return json(200, planBody(updated), cors);
    }
    // portal
    if (customer === null) return json(502, { error: 'upstream_error' }, cors);
    const p = await stripeCall(env, 'POST', '/v1/billing_portal/sessions', { customer, return_url: `${selfOrigin}/?billing=portal` });
    if (!isStripeUrl(p.url, 'billing.stripe.com')) return json(502, { error: 'upstream_error' }, cors);
    return json(200, { url: p.url }, cors);
  } catch (e) {
    if (e instanceof StripeError && e.kind === 'not_found') return json(404, { error: 'not_found' }, cors);
    return stripeFailure(e, cors);
  }
}

/** One upstream call (no retry) to a PINNED url. Returns the parsed JSON payload or a Response describing the failure. */
async function callUpstream(
  url: string, headers: Record<string, string>, body: unknown, timeoutMs: number, cors: Record<string, string>, userKey: boolean, unusableBody: 'upstream_error' | 'invalid_output' = 'upstream_error',
): Promise<{ ok: true; payload: unknown } | { ok: false; res: Response }> {
  let upstream: Response;
  try {
    upstream = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const name = (e as { name?: string })?.name;
    if (name === 'TimeoutError' || name === 'AbortError') {
      return { ok: false, res: json(504, { error: 'upstream_timeout' }, cors) };
    }
    return { ok: false, res: json(502, { error: 'upstream_error' }, cors) };
  }
  if (!upstream.ok) {
    console.warn(JSON.stringify({ evt: 'upstream_status', status: upstream.status }));
    await discard(upstream);
    // Same codes for every provider, only for the tester's own key: 401/403 key_rejected; 429/402 key_quota.
    if (userKey) {
      const m = mapUpstreamStatus(upstream.status);
      if (m.error !== 'upstream_error') return { ok: false, res: json(m.status, { error: m.error }, cors) };
    }
    return { ok: false, res: json(502, { error: 'upstream_error' }, cors) };
  }
  try {
    const raw = await readCapped(upstream.body, MAX_OPENAI_RESPONSE_BYTES);
    if (raw === null) throw new Error('too large');
    return { ok: true, payload: JSON.parse(raw) };
  } catch (e) {
    const name = (e as { name?: string })?.name;
    if (name === 'TimeoutError' || name === 'AbortError') return { ok: false, res: json(504, { error: 'upstream_timeout' }, cors) };
    // The model answered with a 2xx but the body is oversized or not JSON: for interpretation that is unusable output
    // (the phone CLARIFIES), not a transport failure (which falls back to the local parser).
    if (unusableBody === 'invalid_output') return { ok: true, payload: undefined };
    return { ok: false, res: json(502, { error: 'upstream_error' }, cors) };
  }
}

/** Calls OpenAI (Responses API) once and parses the JSON object the model returned. */
async function callOpenAI(
  body: unknown, env: Env, cors: Record<string, string>, userKey: string | null = null,
): Promise<{ ok: true; data: unknown } | { ok: false; res: Response }> {
  const bearer = userKey ?? env.OPENAI_API_KEY;
  if (!bearer) return { ok: false, res: json(503, { error: 'unavailable' }, cors) };
  const r = await callUpstream(OPENAI_URL, { authorization: `Bearer ${bearer}` }, body, UPSTREAM_TIMEOUT_MS, cors, userKey !== null);
  if (!r.ok) return r;
  try {
    const text = extractOutputText(r.payload);
    if (text === null) throw new Error('no text');
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false, res: json(502, { error: 'upstream_error' }, cors) };
  }
}

/** Plain-text explanation from OpenRouter (either BYOK or server-funded key; pinned URL, pinned model). */
async function callOpenRouterExplain(
  locale: string, facts: unknown, apiKey: string, cors: Record<string, string>, userKey: boolean,
): Promise<{ ok: true; text: string | null } | { ok: false; res: Response }> {
  const r = await callUpstream(
    OPENROUTER_URL,
    { authorization: `Bearer ${apiKey}`, 'http-referer': OPENROUTER_REFERER, 'x-title': OPENROUTER_TITLE },
    buildOpenRouterExplain(locale, facts),
    PLAIN_UPSTREAM_TIMEOUT_MS,
    cors,
    userKey,
  );
  if (!r.ok) return r;
  return { ok: true, text: extractOpenRouterText(r.payload) };
}

/** Plain-text explanation from the tester's own Anthropic or OpenRouter key (pinned URL, pinned model). */
async function callPlainProvider(
  ai: UserAi, locale: string, facts: unknown, cors: Record<string, string>,
): Promise<{ ok: true; text: string | null } | { ok: false; res: Response }> {
  if (ai.provider === 'openrouter') return callOpenRouterExplain(locale, facts, ai.key, cors, true);
  const r = await callUpstream(
    ANTHROPIC_URL,
    { 'x-api-key': ai.key, 'anthropic-version': ANTHROPIC_VERSION },
    buildAnthropicExplain(locale, facts),
    PLAIN_UPSTREAM_TIMEOUT_MS,
    cors,
    true,
  );
  if (!r.ok) return r;
  return { ok: true, text: extractAnthropicText(r.payload) };
}

/**
 * One interpret call to the provider the key belongs to (or the configured server key when `ai` is null). Same prompt
 * and strict schema for every provider. Returns the model's parsed JSON, or `undefined` when the model answered but
 * its output is not parseable JSON (the caller turns that into 502 invalid_output).
 */
async function callInterpretProvider(
  ai: UserAi | null,
  input: ReturnType<typeof validateInterpretRequest>,
  env: Env,
  cors: Record<string, string>,
  serverProvider: HostedAiProvider = 'openai',
): Promise<{ ok: true; data: unknown } | { ok: false; res: Response }> {
  return callStructuredProvider(ai, input, env, cors, serverProvider, {
    openai: buildInterpretRequest, anthropic: buildAnthropicInterpret, openrouter: buildOpenRouterInterpret,
  });
}

type StructuredBuilders = {
  openai: (input: any) => unknown; anthropic: (input: any) => unknown; openrouter: (input: any) => unknown;
};

/** Shared by /v1/interpret and /v1/personalise: identical pinned URLs, headers, timeouts and error mapping; only the request builders differ. */
async function callStructuredProvider(
  ai: UserAi | null,
  input: unknown,
  env: Env,
  cors: Record<string, string>,
  serverProvider: HostedAiProvider,
  build: StructuredBuilders,
): Promise<{ ok: true; data: unknown } | { ok: false; res: Response }> {
  const provider = ai === null ? serverProvider : ai.provider;
  const userKey = ai !== null;
  let r: Awaited<ReturnType<typeof callUpstream>>;
  let text: (p: unknown) => string | null;
  if (provider === 'anthropic') {
    r = await callUpstream(
      ANTHROPIC_URL, { 'x-api-key': ai!.key, 'anthropic-version': ANTHROPIC_VERSION },
      build.anthropic(input), UPSTREAM_TIMEOUT_MS, cors, true, 'invalid_output');
    text = extractAnthropicJsonText;
  } else if (provider === 'openrouter') {
    const bearer = ai === null ? env.OPENROUTER_API_KEY : ai.key;
    if (!bearer) return { ok: false, res: json(503, { error: 'unavailable' }, cors) };
    r = await callUpstream(
      OPENROUTER_URL, { authorization: `Bearer ${bearer}`, 'http-referer': OPENROUTER_REFERER, 'x-title': OPENROUTER_TITLE },
      build.openrouter(input), OPENROUTER_INTERPRET_TIMEOUT_MS, cors, userKey, 'invalid_output');
    text = extractOpenRouterJsonText;
  } else {
    const bearer = ai === null ? env.OPENAI_API_KEY : ai.key;
    if (!bearer) return { ok: false, res: json(503, { error: 'unavailable' }, cors) };
    r = await callUpstream(OPENAI_URL, { authorization: `Bearer ${bearer}` }, build.openai(input), UPSTREAM_TIMEOUT_MS, cors, userKey, 'invalid_output');
    text = extractOutputText;
  }
  if (!r.ok) return r;
  try {
    const t = text(r.payload);
    return { ok: true, data: t === null ? undefined : JSON.parse(t) };
  } catch {
    return { ok: true, data: undefined };
  }
}

async function handleInterpret(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const limited = await gate(request, env, cors);
  if (limited) return limited;
  const ai = readUserAi(request.headers);
  if (ai === false) return json(400, { error: 'invalid_request' }, cors);
  let input;
  try {
    input = validateInterpretRequest(await readBody(request, MAX_INTERPRET_BODY_BYTES));
  } catch (e) {
    return badRequest(e, cors);
  }
  // BYOK requests skip the server key and the server daily cap (the tester pays) but count toward the separate BYOK
  // limiter/counter; without a key the configured server AI route (OpenRouter or OpenAI) applies under DailyCap.
  let serverProvider: HostedAiProvider = 'openai';
  if (ai !== null) {
    const g = await byokGate(request, env, cors);
    if (g) return g;
  } else {
    const hosted = hostedAiProvider(env);
    if (!hosted) return json(503, { error: 'unavailable' }, cors);
    serverProvider = hosted;
    const plan = await planGate(request, env, cors);
    if (plan) return plan;
    const capped = await dailyCap(env, cors, hosted);
    if (capped) return capped;
  }
  const r = await callInterpretProvider(ai, input, env, cors, serverProvider);
  if (!r.ok) return r.res;
  // Same checks for every provider. Output the model did give but that is unusable is a different failure from a
  // transport error: the app must CLARIFY on it (never fall back to the local parser), so it gets its own code.
  const n = normalizeInterpretation(r.data, input.transcript, input.allowedCategoryIds);
  if (!n.ok) return json(502, { error: 'invalid_output' }, cors);
  return json(200, n.value, cors);
}

/**
 * POST /v1/personalise: one spoken budget-setup change -> one change object from a closed list. Same sequence, gates and
 * counters as handleInterpret. The Worker only proposes the change; it never applies anything and never receives balances,
 * goals, bills or transactions. The app validates again on the device.
 */
async function handlePersonalise(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const limited = await gate(request, env, cors);
  if (limited) return limited;
  const ai = readUserAi(request.headers);
  if (ai === false) return json(400, { error: 'invalid_request' }, cors);
  let input;
  try {
    input = validatePersonaliseRequest(await readBody(request, MAX_INTERPRET_BODY_BYTES));
  } catch (e) {
    return badRequest(e, cors);
  }
  let serverProvider: HostedAiProvider = 'openai';
  if (ai !== null) {
    const g = await byokGate(request, env, cors);
    if (g) return g;
  } else {
    const hosted = hostedAiProvider(env);
    if (!hosted) return json(503, { error: 'unavailable' }, cors);
    serverProvider = hosted;
    const plan = await planGate(request, env, cors);
    if (plan) return plan;
    const capped = await dailyCap(env, cors, hosted);
    if (capped) return capped;
  }
  const r = await callStructuredProvider(ai, input, env, cors, serverProvider, {
    openai: buildPersonaliseRequest, anthropic: buildAnthropicPersonalise, openrouter: buildOpenRouterPersonalise,
  });
  if (!r.ok) return r.res;
  const n = normalizePersonalise(r.data, input.transcript, input.allowedCategoryIds);
  if (!n.ok) return json(502, { error: 'invalid_output' }, cors);
  return json(200, n.value, cors);
}

/**
 * POST /v1/stt: one clip of raw 16 kHz s16le mono PCM -> {text, provider}. The user's own key (BYOK), or the Two Cents
 * subscription (server key: OpenRouter preferred, else OpenAI; behind STT_SERVER_KEY_ENABLED and PLAN_GATE). The audio and
 * the key are never logged, stored, cached or echoed.
 */
async function handleStt(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const limited = await gate(request, env, cors);
  if (limited) return limited;
  if (request.headers.get(STT_CONSENT_HEADER) !== 'granted') return json(403, { error: 'consent_required' }, cors);
  const locale = parseSttLocale(request.headers.get(STT_LOCALE_HEADER));
  if (locale === null) return json(400, { error: 'invalid_request' }, cors);
  if ((request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase() !== 'application/octet-stream') {
    return json(400, { error: 'invalid_request' }, cors);
  }
  const ai = readUserAi(request.headers);
  if (ai === false) return json(400, { error: 'invalid_request' }, cors);
  const serverKey = ai === null;
  if (serverKey && env.STT_SERVER_KEY_ENABLED !== '1') return json(401, { error: 'key_required' }, cors);
  if (ai !== null && !supportsStt(ai.provider)) return json(400, { error: 'provider_unsupported' }, cors);
  const hosted: HostedAiProvider | null = serverKey ? hostedAiProvider(env) : null;
  if (serverKey && !hosted) return json(401, { error: 'key_required' }, cors);
  const bearer = ai !== null ? ai.key : hosted === 'openrouter' ? env.OPENROUTER_API_KEY : env.OPENAI_API_KEY;
  if (!bearer) return json(503, { error: 'unavailable' }, cors);
  const provider: SttProvider = ai === null ? hosted! : (ai.provider as SttProvider);

  const declared = request.headers.get('content-length');
  if (declared !== null) {
    if (!/^\d{1,15}$/.test(declared)) return json(400, { error: 'invalid_request' }, cors);
    if (Number(declared) > MAX_STT_PCM_BYTES) return json(413, { error: 'payload_too_large' }, cors);
  }
  if (ai !== null) {
    const g = await byokGate(request, env, cors);
    if (g) return g;
  } else {
    const planned = await planGate(request, env, cors); // only reachable once STT_SERVER_KEY_ENABLED=1
    if (planned) return planned;
    const capped = await dailyCap(env, cors, hosted!);
    if (capped) return capped;
  }
  const pcm = await readCappedBytes(request.body, MAX_STT_PCM_BYTES);
  if (pcm === null) return json(413, { error: 'payload_too_large' }, cors);
  if (!validPcmLength(pcm.byteLength)) return json(400, { error: 'invalid_request' }, cors);

  const up = buildSttRequest(provider, wrapPcmAsWav(pcm), locale, bearer);
  let upstream: Response;
  try {
    upstream = await fetch(up.url, {
      method: 'POST',
      headers: up.headers,
      body: up.body,
      redirect: 'manual',
      signal: AbortSignal.timeout(STT_UPSTREAM_TIMEOUT_MS),
    });
  } catch (e) {
    const name = (e as { name?: string })?.name;
    if (name === 'TimeoutError' || name === 'AbortError') return json(504, { error: 'upstream_timeout' }, cors);
    return json(502, { error: 'upstream_error' }, cors);
  }
  if (!upstream.ok) {
    console.warn(JSON.stringify({ evt: 'stt_upstream_status', status: upstream.status }));
    await discard(upstream);
    if (!serverKey) {
      const m = mapUpstreamStatus(upstream.status);
      if (m.error !== 'upstream_error') return json(m.status, { error: m.error }, cors);
    }
    return json(502, { error: 'upstream_error' }, cors);
  }
  let text = '';
  try {
    const raw = await readCapped(upstream.body, MAX_STT_RESPONSE_BYTES);
    if (raw === null) return json(502, { error: 'upstream_error' }, cors);
    text = sanitizeTranscript((JSON.parse(raw) as { text?: unknown } | null)?.text);
  } catch (e) {
    const name = (e as { name?: string })?.name;
    if (name === 'TimeoutError' || name === 'AbortError') return json(504, { error: 'upstream_timeout' }, cors);
    return json(502, { error: 'upstream_error' }, cors);
  }
  if (text === '') return json(502, { error: 'no_text' }, cors);
  return json(200, { text, provider }, cors);
}

async function handleExplain(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const limited = await gate(request, env, cors);
  if (limited) return limited;
  const ai = readUserAi(request.headers);
  if (ai === false) return json(400, { error: 'invalid_request' }, cors);
  let input;
  try {
    input = validateExplainRequest(await readBody(request, MAX_EXPLAIN_BODY_BYTES));
  } catch (e) {
    return badRequest(e, cors);
  }
  if (ai !== null) {
    // The body's provider must be the one the key was declared for.
    if (input.provider !== BODY_PROVIDER[ai.provider]) return json(400, { error: 'invalid_request' }, cors);
    const g = await byokGate(request, env, cors);
    if (g) return g;
  }
  let text: unknown;
  if (ai !== null && ai.provider !== 'openai') {
    const p = await callPlainProvider(ai, input.locale, input.facts, cors);
    if (!p.ok) return p.res;
    text = p.text;
  } else if (ai === null && input.provider === 'openrouter') {
    if (!env.OPENROUTER_API_KEY) return json(400, { error: 'invalid_request' }, cors);
    const plan = await planGate(request, env, cors);
    if (plan) return plan;
    const capped = await dailyCap(env, cors, 'openrouter');
    if (capped) return capped;
    const p = await callOpenRouterExplain(input.locale, input.facts, env.OPENROUTER_API_KEY, cors, false);
    if (!p.ok) return p.res;
    text = p.text;
  } else {
    if (ai === null && input.provider !== 'openai') return json(400, { error: 'invalid_request' }, cors);
    const userKey = ai === null ? null : ai.key;
    if (userKey === null) {
      if (!env.OPENAI_API_KEY) return json(503, { error: 'unavailable' }, cors);
      const plan = await planGate(request, env, cors);
      if (plan) return plan;
      const capped = await dailyCap(env, cors, 'openai');
      if (capped) return capped;
    }
    const r = await callOpenAI(buildExplainRequest(input.locale, input.facts), env, cors, userKey);
    if (!r.ok) return r.res;
    text = (r.data as { explanationText?: unknown } | null)?.explanationText;
  }
  // Same output guard for every provider: non-empty, length cap, then the closed-world currency guard.
  if (typeof text !== 'string' || text.trim() === '' || text.length > 600) {
    return json(502, { error: 'upstream_error' }, cors);
  }
  // Closed-world guard: only the home currency (symbol, code, words) may appear.
  const home = String(input.facts.currency);
  if (!explainTextAllowed(text, home, input.locale)) return json(502, { error: 'upstream_error' }, cors);
  return json(200, {
    schemaVersion: '1', provider: input.provider, locale: input.locale, explanationText: text.trim(), source: 'provider',
  }, cors);
}

const str = (v: unknown, re: RegExp): v is string => typeof v === 'string' && re.test(v);
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

async function handleEtherfi(
  route: string, request: Request, env: Env, cors: Record<string, string>, selfOrigin: string,
): Promise<Response> {
  const limited = await gate(request, env, cors);
  if (limited) return limited;
  let input: Record<string, unknown> = {};
  let token = '';
  let txQuery: ReturnType<typeof validTxQuery> = {};
  try {
    if (route === 'balance' || route === 'transactions') {
      const m = /^Bearer ([^\s]+)$/.exec(request.headers.get('authorization') ?? '');
      if (!m || !TOKEN_RE.test(m[1]!)) return json(401, { error: 'unauthorized' }, cors);
      token = m[1]!;
      if (route === 'transactions') {
        const b = await readBody(request, MAX_ETHERFI_BODY_BYTES);
        if (!isRec(b)) throw new ValidationError('shape');
        txQuery = validTxQuery(b);
      }
    } else {
      const b = await readBody(request, MAX_ETHERFI_BODY_BYTES);
      if (!isRec(b)) throw new ValidationError('shape');
      input = b;
      const keys = Object.keys(b).sort().join(',');
      if (!isAllowedRedirectUri(b.redirectUri, env, selfOrigin)) throw new ValidationError('redirectUri');
      if (route === 'register') {
        if (keys !== 'redirectUri') throw new ValidationError('keys');
      } else {
        const want = route === 'token' ? 'clientId,code,codeVerifier,redirectUri' : 'clientId,redirectUri,refreshToken';
        if (keys !== want) throw new ValidationError('keys');
        if (!str(b.clientId, /^[A-Za-z0-9._~:-]{1,256}$/)) throw new ValidationError('fields');
        if (route === 'token') {
          if (!str(b.code, /^[\x21-\x7e]{1,2048}$/) || !str(b.codeVerifier, /^[A-Za-z0-9\-._~]{43,128}$/)) throw new ValidationError('fields');
        } else if (!str(b.refreshToken, REFRESH_RE)) throw new ValidationError('fields');
      }
    }
  } catch (e) {
    return badRequest(e, cors);
  }
  if (route === 'register') {
    // Cached hits are free; only a cache miss (an upstream registration) consumes the ether.fi counter.
    return registerClient(input.redirectUri as string, env, cors, () => dailyCap(env, cors, 'etherfi'));
  }
  if (route === 'token' || route === 'refresh') {
    // Fail closed unless clientId is the one this Worker registered for this redirectUri.
    let cached: string | null;
    try { cached = await cachedClientId(input.redirectUri as string, env); } catch { return json(503, { error: 'unavailable' }, cors); }
    if (cached === null || cached !== input.clientId) return json(400, { error: 'invalid_request' }, cors);
  }
  const capped = await dailyCap(env, cors, 'etherfi');
  if (capped) return capped;
  if (route === 'token') {
    return exchangeToken({
      clientId: input.clientId as string, code: input.code as string,
      codeVerifier: input.codeVerifier as string, redirectUri: input.redirectUri as string,
    }, env, cors);
  }
  if (route === 'refresh') return refreshToken(input.clientId as string, input.refreshToken as string, env, cors);
  if (route === 'transactions') return fetchTransactions(token, txQuery, env, cors);
  return fetchBalance(token, env, cors);
}

async function handleConnect(
  provider: ConnectProvider, op: ConnectOp, request: Request, env: Env, cors: Record<string, string>,
): Promise<Response> {
  const limited = await gate(request, env, cors);
  if (limited) return limited;
  let input;
  try {
    input = parseConnectBody(provider, op, await readBody(request, MAX_CONNECT_BODY_BYTES));
  } catch (e) {
    return badRequest(e, cors);
  }
  const capped = await dailyCap(env, cors, 'connect'); // separate c:connect counter
  if (capped) return capped;
  return runConnect(provider, op, input, cors);
}

async function handleFx(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const limited = await gate(request, env, cors);
  if (limited) return limited;
  try {
    const r = await getFxRates(() => dailyCap(env, cors, 'fx'));
    if (!r.ok) return r.res;
    return json(200, r.value, cors);
  } catch (e) {
    if (e instanceof FxError && e.status === 504) return json(504, { error: 'upstream_timeout' }, cors);
    return json(502, { error: 'upstream_error' }, cors);
  }
}

async function handleChat(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const limited = await gate(request, env, cors);
  if (limited) return limited;
  const ai = readUserAi(request.headers);
  if (ai === false) return json(400, { error: 'invalid_key' }, cors);
  let resolved: UserAi;
  let userKey: boolean;
  let hosted: HostedAiProvider | null = null;
  if (ai !== null) {
    resolved = ai;
    userKey = true;
  } else {
    hosted = hostedAiProvider(env);
    if (!hosted) return json(401, { error: 'key_required' }, cors);
    const key = hosted === 'openrouter' ? env.OPENROUTER_API_KEY : env.OPENAI_API_KEY;
    if (!key) return json(503, { error: 'unavailable' }, cors);
    resolved = { provider: hosted, key };
    userKey = false;
  }
  let body: unknown;
  try { body = await readBody(request, CHAT_BODY_BYTES); }
  catch (e) { return json(e instanceof TooLarge ? 413 : 400, { error: e instanceof TooLarge ? 'body_too_large' : 'invalid_request' }, cors); }
  const parsed = validateChat(body, resolved);
  if (!parsed) return json(400, { error: 'invalid_request' }, cors);
  if (userKey) {
    const blocked = await byokGate(request, env, cors);
    if (blocked) return blocked;
  } else {
    const plan = await planGate(request, env, cors);
    if (plan) return plan;
    const capped = await dailyCap(env, cors, hosted!);
    if (capped) return capped;
  }
  const result = await chatUpstream(parsed, resolved, userKey);
  return json(result.status, result.body, cors);
}

async function handleAfford(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const limited = await gate(request, env, cors);
  if (limited) return limited;
  const ai = readUserAi(request.headers);
  if (ai === false) return json(400, { error: 'invalid_key' }, cors);
  let resolved: UserAi;
  let userKey: boolean;
  let hosted: HostedAiProvider | null = null;
  if (ai !== null) {
    resolved = ai;
    userKey = true;
  } else {
    hosted = hostedAiProvider(env);
    if (!hosted) return json(401, { error: 'key_required' }, cors);
    const key = hosted === 'openrouter' ? env.OPENROUTER_API_KEY : env.OPENAI_API_KEY;
    if (!key) return json(503, { error: 'unavailable' }, cors);
    resolved = { provider: hosted, key };
    userKey = false;
  }
  let body: unknown;
  try { body = await readBody(request, AFFORD_BODY_BYTES); }
  catch (e) { return json(e instanceof TooLarge ? 413 : 400, { error: e instanceof TooLarge ? 'body_too_large' : 'invalid_request' }, cors); }
  const parsed = validateAfford(body, resolved);
  if (!parsed) return json(400, { error: 'invalid_request' }, cors);
  if (userKey) {
    const blocked = await byokGate(request, env, cors);
    if (blocked) return blocked;
  } else {
    if (parsed.context.source === 'sample' && isSampleProfile(parsed)) {
      // Public demo page: no plan or key. `source` is only what the client claims, so this branch is unauthenticated and is
      // bounded by the per-IP limiter (gate above), its own daily counter (DEMO_AI_DAILY_CAP, separate from the plan-funded
      // one) and the sample allowlist: a request that claims 'sample' but carries anything but the built-in sample profile's names
      // and an empty note takes the plan route below instead (402 plan_required without a plan). A plan user on the untouched
      // sample also uses this demo counter (not the plan counter).
      const capped = await dailyCap(env, cors, 'demo');
      if (capped) return capped;
    } else {
      const plan = await planGate(request, env, cors);
      if (plan) return plan;
      const capped = await dailyCap(env, cors, hosted!);
      if (capped) return capped;
    }
  }
  // Live exchange rates (ECB, cached 1h) go to the model only when the question names a currency other than the home one.
  let fx: AffordFx | null = null;
  if (mentionsForeignCurrency(parsed.question, parsed.context.homeCurrency)) {
    try {
      const r = await getFxRates(() => dailyCap(env, cors, 'fx'));
      if (r.ok) fx = fxForModel(r.value, parsed.context.homeCurrency);
    } catch { /* rates unavailable: the model asks for the home-currency price */ }
  }
  const result = await affordUpstream(parsed, resolved, userKey, fx);
  return json(result.status, result.body, cors);
}

function badRequest(e: unknown, cors: Record<string, string>): Response {
  if (e instanceof TooLarge) return json(413, { error: 'payload_too_large' }, cors);
  return json(400, { error: 'invalid_request' }, cors); // never echo input or field details
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    // The Worker's own origin (static app served via Workers Assets) is always same-origin and allowed.
    // Only auto-allowed over https (or loopback for local dev), never plain http on a real host.
    const selfOk = url.protocol === 'https:'
      || (url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1'));
    const env2: Env = { ...env, ALLOWED_ORIGINS: [...allowedOrigins(env), ...(selfOk ? [url.origin] : [])].join(',') };
    const cors = corsHeaders(origin, env2);
    const originOk = origin === null || allowedOrigins(env2).includes(origin);

    if (request.method === 'OPTIONS') {
      if (!originOk) return new Response(null, { status: 403, headers: cors });
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': 'content-type, authorization, x-user-openai-key, x-user-ai-provider, x-user-ai-key, x-pocketcap-stt-consent, x-pocketcap-locale, x-two-cents-sub',
          'access-control-max-age': '600',
        },
      });
    }
    if (url.pathname === '/health') {
      if (request.method !== 'GET') return json(405, { error: 'method_not_allowed' }, cors);
      const hostedAi = hostedAiProvider(env);
      // `billing` appears only when the plan is set up (STRIPE_SECRET_KEY + STRIPE_PRICE_ID, key matching STRIPE_MODE), so
      // existing clients and a server without billing see exactly the old body. `mode` is the one flag behind the
      // "Test mode - no real charge" label.
      return json(200, {
        ok: true, ...(env.CHAT_ENABLED === '1' ? { chat: true } : {}), ...(hostedAi ? { hostedAi } : {}),
        ...(billingConfigured(env) ? { billing: billingPublicConfig(env) } : {}),
      }, cors);
    }
    if (url.pathname === '/v1/interpret' || url.pathname === '/v1/explain' || url.pathname === '/v1/personalise') {
      if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' }, { ...cors, allow: 'POST' });
      if (!originOk) return json(403, { error: 'origin_not_allowed' }, cors);
      if (url.pathname === '/v1/personalise') return handlePersonalise(request, env, cors);
      return url.pathname === '/v1/interpret' ? handleInterpret(request, env, cors) : handleExplain(request, env, cors);
    }
    if (url.pathname === '/v1/afford') {
      if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' }, { ...cors, allow: 'POST' });
      if (!originOk) return json(403, { error: 'origin_not_allowed' }, cors);
      return handleAfford(request, env, cors);
    }
    if (url.pathname === '/v1/chat' && env.CHAT_ENABLED === '1') {
      if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' }, { ...cors, allow: 'POST' });
      if (!originOk) return json(403, { error: 'origin_not_allowed' }, cors);
      return handleChat(request, env, cors);
    }
    if (url.pathname === '/v1/stt') {
      if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' }, { ...cors, allow: 'POST' });
      if (!originOk) return json(403, { error: 'origin_not_allowed' }, cors);
      return handleStt(request, env, cors);
    }
    if (url.pathname === '/v1/fx/rates') {
      if (request.method !== 'GET') return json(405, { error: 'method_not_allowed' }, { ...cors, allow: 'GET' });
      if (!originOk) return json(403, { error: 'origin_not_allowed' }, cors);
      return handleFx(request, env, cors);
    }
    const bl = /^\/v1\/billing\/(config|checkout|confirm|status|cancel|portal)$/.exec(url.pathname);
    if (bl) {
      const want = bl[1] === 'config' ? 'GET' : 'POST';
      if (request.method !== want) return json(405, { error: 'method_not_allowed' }, { ...cors, allow: want });
      if (!originOk) return json(403, { error: 'origin_not_allowed' }, cors);
      return handleBilling(bl[1] as BillingRoute, request, env, cors, url.origin);
    }
    const ef = /^\/v1\/etherfi\/(register|token|refresh|balance|transactions)$/.exec(url.pathname);
    if (ef) {
      if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' }, { ...cors, allow: 'POST' });
      if (!originOk) return json(403, { error: 'origin_not_allowed' }, cors);
      return handleEtherfi(ef[1]!, request, env, cors, url.origin);
    }
    if (url.pathname === '/v1/onchain/balance') {
      if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' }, { ...cors, allow: 'POST' });
      if (!originOk) return json(403, { error: 'origin_not_allowed' }, cors);
      const limited = await gate(request, env2, cors);
      if (limited) return limited;
      let input;
      try { input = parseWalletRequest(await readBody(request, 2048)); }
      catch (e) { return badRequest(e, cors); }
      const capped = await dailyCap(env2, cors, 'connect');
      if (capped) return capped;
      try { return json(200, await walletBalance(input, env), cors); }
      catch { return json(502, { error: 'balance_unavailable' }, cors); }
    }
    const cn = /^\/v1\/connect\/(bitpanda|coinbase|bybit)\/(verify|balances|transactions)$/.exec(url.pathname);
    if (cn) {
      if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' }, { ...cors, allow: 'POST' });
      if (!originOk) return json(403, { error: 'origin_not_allowed' }, cors);
      return handleConnect(cn[1] as ConnectProvider, cn[2] as ConnectOp, request, env, cors);
    }
    return json(404, { error: 'not_found' }, cors);
  },
};
