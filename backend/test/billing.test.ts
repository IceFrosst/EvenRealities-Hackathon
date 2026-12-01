import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.ts';
import { billingConfigured, toPlanStatus } from '../src/billing.ts';
import { setup } from '../scripts/stripe-setup.mjs';
import { ORIGIN, interpretBody, explainBody, makeEnv, post } from './helpers.ts';

const KEY = 'sk_test_' + 'a'.repeat(24);
const SUB = 'sub_1AbCdEfGhIjKlMnO';
const SESSION = 'cs_test_a1B2c3D4e5F6g7H8';
const CUS = 'cus_AbCdEfGh1234';
const PRICE = 'price_1AbCdEfGhIjKl';
const OR_KEY = `sk-or-v1-${'abcdef0123456789'.repeat(4)}`;

const billingEnv = (over = {}) => makeEnv({ STRIPE_SECRET_KEY: KEY, STRIPE_PRICE_ID: PRICE, STRIPE_MODE: 'test', ...over });
const sub = (over: Record<string, unknown> = {}) => ({
  object: 'subscription', id: SUB, status: 'trialing', customer: CUS, trial_end: 1_800_000_000, current_period_end: 1_800_000_000,
  cancel_at_period_end: false, metadata: { app: 'two-cents' }, ...over,
});
const stripeJson = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
const run = (path: string, body: unknown, env = billingEnv(), headers: Record<string, string> = {}) =>
  worker.fetch(post(path, body, { origin: ORIGIN, ...headers }), env);
const fetchSpy = () => vi.spyOn(globalThis, 'fetch');
const call = (f: ReturnType<typeof fetchSpy>, i = 0) => {
  const [url, init] = f.mock.calls[i]!;
  return { url: String(url), init: init as RequestInit, form: new URLSearchParams(String((init as RequestInit).body ?? '')) };
};

afterEach(() => vi.restoreAllMocks());

describe('GET /v1/billing/config', () => {
  const get = (env = billingEnv()) => worker.fetch(new Request('https://w.test/v1/billing/config', { headers: { origin: ORIGIN } }), env);
  it('reports mode, configured and planRequired without calling Stripe', async () => {
    const f = fetchSpy();
    expect(await (await get()).json()).toEqual({ configured: true, mode: 'test', planRequired: false, trialDays: 14, priceCents: 200, currency: 'usd' });
    expect(await (await get(billingEnv({ PLAN_GATE: '1' }))).json()).toMatchObject({ planRequired: true });
    const live = billingEnv({ STRIPE_MODE: 'live', STRIPE_SECRET_KEY: 'sk_live_' + 'b'.repeat(24) });
    expect(await (await get(live)).json()).toMatchObject({ configured: true, mode: 'live' });
    expect(f).not.toHaveBeenCalled();
  });
  it('GET /health carries the same flags under `billing` only when billing is configured (old body otherwise)', async () => {
    const health = (env: ReturnType<typeof billingEnv>) => worker.fetch(new Request('https://w.test/health'), env).then((r) => r.json());
    expect(await health(billingEnv({ OPENAI_API_KEY: undefined }))).toEqual({ ok: true, billing: { mode: 'test', planRequired: false, trialDays: 14, priceCents: 200, currency: 'usd' } });
    expect(await health(billingEnv({ PLAN_GATE: '1' }))).toMatchObject({ ok: true, hostedAi: 'openai', billing: { mode: 'test', planRequired: true } });
    const live = billingEnv({ STRIPE_MODE: 'live', STRIPE_SECRET_KEY: 'sk_live_' + 'b'.repeat(24) });
    expect(await health(live)).toMatchObject({ billing: { mode: 'live' } });
    expect(await health(makeEnv())).toEqual({ ok: true, hostedAi: 'openai' });
    expect(JSON.stringify(await health(billingEnv()))).not.toContain(KEY);
    // a live key while STRIPE_MODE is test is refused: no billing is advertised at all
    expect(await health(billingEnv({ STRIPE_SECRET_KEY: 'sk_live_' + 'b'.repeat(24) }))).not.toHaveProperty('billing');
  });
  it('is unconfigured without secret/price, and refuses a live key while STRIPE_MODE is test', async () => {
    expect(await (await get(makeEnv())).json()).toMatchObject({ configured: false, mode: 'test', planRequired: false });
    expect(await (await get(billingEnv({ STRIPE_SECRET_KEY: 'sk_live_' + 'b'.repeat(24) }))).json()).toMatchObject({ configured: false });
  });
  it('rejects POST; a foreign origin reads the same public config (no origin gate)', async () => {
    expect((await run('/v1/billing/config', {})).status).toBe(405);
    const r = await worker.fetch(new Request('https://w.test/v1/billing/config', { headers: { origin: 'https://other.example' } }), billingEnv());
    expect(r.status).toBe(200);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    expect(await r.json()).toMatchObject({ configured: true, mode: 'test' });
  });
});

describe('POST /v1/billing/checkout', () => {
  it('creates a subscription Checkout Session on our own origin and returns only the url', async () => {
    const f = fetchSpy().mockResolvedValue(stripeJson({ id: SESSION, url: 'https://checkout.stripe.com/c/pay/cs_test_x' }));
    const res = await run('/v1/billing/checkout', { returnUrl: 'https://evil.example/steal' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_test_x' });
    const { url, init, form } = call(f);
    expect(url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('manual');
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${KEY}`);
    expect(Object.fromEntries(form)).toEqual({
      mode: 'subscription', 'line_items[0][price]': PRICE, 'line_items[0][quantity]': '1',
      'subscription_data[trial_period_days]': '14', 'subscription_data[metadata][app]': 'two-cents',
      payment_method_collection: 'if_required', 'managed_payments[enabled]': 'false',
      customer_email: 'demo@twocents.app',
      'subscription_data[trial_settings][end_behavior][missing_payment_method]': 'cancel',
      success_url: 'https://w.test/?billing=success&session_id={CHECKOUT_SESSION_ID}',
      cancel_url: 'https://w.test/?billing=cancel',
    });
    expect(JSON.stringify([...form])).not.toContain('evil.example');
  });
  it('does not override the merchant Managed Payments setting in live mode', async () => {
    const f = fetchSpy().mockResolvedValue(stripeJson({ url: 'https://checkout.stripe.com/c/pay/cs_live_x' }));
    const live = billingEnv({ STRIPE_MODE: 'live', STRIPE_SECRET_KEY: 'sk_live_' + 'b'.repeat(24) });
    expect((await run('/v1/billing/checkout', {}, live)).status).toBe(200);
    expect(call(f).form.has('managed_payments[enabled]')).toBe(false);
    expect(call(f).form.get('payment_method_collection')).toBe('always');
    expect(call(f).form.has('customer_email')).toBe(false);
    expect(call(f).form.has('subscription_data[trial_settings][end_behavior][missing_payment_method]')).toBe(false);
  });
  it('accepts a body without returnUrl, rejects bad shapes and oversized bodies', async () => {
    fetchSpy().mockResolvedValue(stripeJson({ url: 'https://checkout.stripe.com/c/pay/x' }));
    expect((await run('/v1/billing/checkout', {})).status).toBe(200);
    for (const bad of [{ email: 'other@example.com' }, { returnUrl: 5 }, { returnUrl: 'x', extra: 1 }, [], 'nope', { returnUrl: 'x'.repeat(600) }]) {
      expect((await run('/v1/billing/checkout', bad)).status).toBe(400);
    }
    expect((await run('/v1/billing/checkout', { returnUrl: 'x'.repeat(5000) })).status).toBe(413);
  });
  it('never returns a non-Stripe url', async () => {
    fetchSpy().mockResolvedValue(stripeJson({ url: 'https://evil.example/pay' }));
    expect((await run('/v1/billing/checkout', {})).status).toBe(502);
  });
  it('503 when unconfigured, 429 at the billing cap and only the billing counter is charged', async () => {
    const f = fetchSpy();
    expect((await run('/v1/billing/checkout', {}, makeEnv())).status).toBe(503);
    const kinds: string[] = [];
    const env = billingEnv({
      DAILY_CAP: { idFromName: () => ({}), get: () => ({ fetch: async (_u: string, i: RequestInit) => {
        kinds.push(JSON.parse(String(i.body)).kind); return Response.json({ allowed: false });
      } }) } as unknown as DurableObjectNamespace,
    });
    expect((await run('/v1/billing/checkout', {}, env)).status).toBe(429);
    expect(kinds).toEqual(['billing']);
    expect(f).not.toHaveBeenCalled();
  });
  it('rate limiter applies (429) and non-POST is 405', async () => {
    const env = billingEnv({ RATE_LIMITER: { limit: async () => ({ success: false }) } });
    expect((await run('/v1/billing/checkout', {}, env)).status).toBe(429);
    expect((await worker.fetch(new Request('https://w.test/v1/billing/checkout'), billingEnv())).status).toBe(405);
    // No origin gate: a foreign origin is limited and capped like anyone else, and its origin is never used for a URL.
    const f = fetchSpy().mockResolvedValue(stripeJson({ id: SESSION, url: 'https://checkout.stripe.com/c/pay/cs_test_x' }));
    const r = await worker.fetch(post('/v1/billing/checkout', {}, { origin: 'https://other.example' }), billingEnv());
    expect(r.status).toBe(200);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    expect(call(f).form.get('success_url')).toBe('https://w.test/?billing=success&session_id={CHECKOUT_SESSION_ID}');
    expect(JSON.stringify([...call(f).form])).not.toContain('other.example');
  });
});

describe("the Even Hub package (client: 'ehpk')", () => {
  const RETURN = 'https://w.test/billing/return';
  it('checkout returns {url, sessionId} and Stripe comes back to the static page, with no session id in any URL', async () => {
    const f = fetchSpy().mockResolvedValue(stripeJson({ id: SESSION, url: 'https://checkout.stripe.com/c/pay/cs_test_x' }));
    const res = await worker.fetch(post('/v1/billing/checkout', { client: 'ehpk' }, { origin: 'null' }), billingEnv());
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(await res.json()).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_test_x', sessionId: SESSION });
    const { url, init, form } = call(f);
    expect(url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(init.method).toBe('POST');
    // Everything but the two return URLs is the hosted form, unchanged.
    expect(Object.fromEntries(form)).toEqual({
      mode: 'subscription', 'line_items[0][price]': PRICE, 'line_items[0][quantity]': '1',
      'subscription_data[trial_period_days]': '14', 'subscription_data[metadata][app]': 'two-cents',
      payment_method_collection: 'if_required', 'managed_payments[enabled]': 'false',
      customer_email: 'demo@twocents.app',
      'subscription_data[trial_settings][end_behavior][missing_payment_method]': 'cancel',
      success_url: `${RETURN}?r=success`,
      cancel_url: `${RETURN}?r=cancel`,
    });
    const sent = String(init.body);
    for (const leak of ['CHECKOUT_SESSION_ID', '%7B', '{', 'session_id', 'billing%3D', 'billing=']) expect(sent).not.toContain(leak);
  });
  it('the sessionId is one /v1/billing/confirm accepts: the package can poll with it', async () => {
    const f = fetchSpy()
      .mockResolvedValueOnce(stripeJson({ id: SESSION, url: 'https://checkout.stripe.com/c/pay/cs_test_x' }))
      .mockResolvedValueOnce(stripeJson({ id: SESSION, status: 'open', mode: 'subscription' }))
      .mockResolvedValueOnce(stripeJson({ id: SESSION, status: 'complete', mode: 'subscription', created: Math.floor(Date.now() / 1000), subscription: sub() }));
    const { sessionId } = (await (await run('/v1/billing/checkout', { client: 'ehpk' })).json()) as { sessionId: string };
    const waiting = await run('/v1/billing/confirm', { sessionId });
    expect([waiting.status, await waiting.json()]).toEqual([409, { error: 'session_incomplete' }]);
    const done = await run('/v1/billing/confirm', { sessionId });
    expect(done.status).toBe(200);
    expect(await done.json()).toMatchObject({ subscriptionId: SUB, status: 'trialing' });
    expect(call(f, 1).url).toBe(`https://api.stripe.com/v1/checkout/sessions/${SESSION}?expand[]=subscription`);
  });
  it('502 when Stripe gives no usable session id or a non-Stripe url (nothing half-usable is returned)', async () => {
    for (const s of [
      { url: 'https://checkout.stripe.com/c/pay/x' }, { id: 'cs_live_a1B2c3D4e5F6g7H8', url: 'https://checkout.stripe.com/c/pay/x' },
      { id: 'sess"<>', url: 'https://checkout.stripe.com/c/pay/x' }, { id: 7, url: 'https://checkout.stripe.com/c/pay/x' },
      { id: SESSION, url: 'https://evil.example/pay' },
    ]) {
      fetchSpy().mockResolvedValueOnce(stripeJson(s));
      const res = await run('/v1/billing/checkout', { client: 'ehpk' });
      expect([res.status, await res.json()]).toEqual([502, { error: 'upstream_error' }]);
    }
  });
  it.each([
    ['another client value', { client: 'web' }],
    ['upper case', { client: 'EHPK' }],
    ['an empty client', { client: '' }],
    ['a non-string client', { client: 1 }],
    ['a boolean client', { client: true }],
    ['client together with returnUrl', { client: 'ehpk', returnUrl: 'https://w.test/' }],
    ['client with an extra key', { client: 'ehpk', sessionId: SESSION }],
  ])('checkout with %s is 400 and never reaches Stripe', async (_n, body) => {
    const f = fetchSpy();
    const res = await run('/v1/billing/checkout', body);
    expect([res.status, await res.json()]).toEqual([400, { error: 'invalid_request' }]);
    expect(f).not.toHaveBeenCalled();
  });
  it('the hosted shapes are unchanged: {} and {returnUrl} still answer {url} only, with the hosted return URLs', async () => {
    for (const body of [{}, { returnUrl: 'https://w.test/' }]) {
      const f = fetchSpy().mockResolvedValueOnce(stripeJson({ id: SESSION, url: 'https://checkout.stripe.com/c/pay/cs_test_x' }));
      const res = await run('/v1/billing/checkout', body);
      expect(await res.json()).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_test_x' }); // no sessionId
      expect(call(f).form.get('success_url')).toBe('https://w.test/?billing=success&session_id={CHECKOUT_SESSION_ID}');
      expect(call(f).form.get('cancel_url')).toBe('https://w.test/?billing=cancel');
      f.mockRestore();
    }
  });
  it('portal returns {url} and comes back to the static page; the hosted shape keeps its own return_url', async () => {
    const f = fetchSpy().mockResolvedValueOnce(stripeJson(sub())).mockResolvedValueOnce(stripeJson({ url: 'https://billing.stripe.com/p/session/x' }));
    const res = await worker.fetch(post('/v1/billing/portal', { subscriptionId: SUB, client: 'ehpk' }, { origin: 'null' }), billingEnv());
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(await res.json()).toEqual({ url: 'https://billing.stripe.com/p/session/x' });
    expect(call(f, 0).url).toBe(`https://api.stripe.com/v1/subscriptions/${SUB}`); // same ownership check first
    expect(call(f, 1).url).toBe('https://api.stripe.com/v1/billing_portal/sessions');
    expect(Object.fromEntries(call(f, 1).form)).toEqual({ customer: CUS, return_url: `${RETURN}?r=portal` });
    f.mockRestore();
    const g = fetchSpy().mockResolvedValueOnce(stripeJson(sub())).mockResolvedValueOnce(stripeJson({ url: 'https://billing.stripe.com/p/session/x' }));
    await run('/v1/billing/portal', { subscriptionId: SUB, returnUrl: 'https://evil.example/' });
    expect(call(g, 1).form.get('return_url')).toBe('https://w.test/?billing=portal');
  });
  it('portal: any other client value, a missing subscription or a mixed shape is 400; a foreign subscription is still 404', async () => {
    const f = fetchSpy();
    for (const body of [
      { subscriptionId: SUB, client: 'web' }, { subscriptionId: SUB, client: 1 }, { client: 'ehpk' },
      { subscriptionId: SUB, client: 'ehpk', returnUrl: 'x' }, { subscriptionId: 'sub_short', client: 'ehpk' },
    ]) {
      expect((await run('/v1/billing/portal', body)).status).toBe(400);
    }
    expect(f).not.toHaveBeenCalled();
    f.mockResolvedValueOnce(stripeJson(sub({ metadata: { app: 'someone-else' } })));
    expect((await run('/v1/billing/portal', { subscriptionId: SUB, client: 'ehpk' })).status).toBe(404);
  });
  it('client is accepted on checkout and portal only', async () => {
    const f = fetchSpy();
    expect((await run('/v1/billing/confirm', { sessionId: SESSION, client: 'ehpk' })).status).toBe(400);
    expect((await run('/v1/billing/status', { subscriptionId: SUB, client: 'ehpk' })).status).toBe(400);
    expect((await run('/v1/billing/cancel', { subscriptionId: SUB, client: 'ehpk' })).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
  it('the same limiter and billing counter apply to the package', async () => {
    const f = fetchSpy();
    expect((await run('/v1/billing/checkout', { client: 'ehpk' }, billingEnv({ RATE_LIMITER: { limit: async () => ({ success: false }) } }))).status).toBe(429);
    expect((await run('/v1/billing/checkout', { client: 'ehpk' }, billingEnv({ capAllowed: false }))).status).toBe(429);
    expect((await run('/v1/billing/checkout', { client: 'ehpk' }, makeEnv())).status).toBe(503);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('POST /v1/billing/confirm', () => {
  const session = (over: Record<string, unknown> = {}) => ({ id: SESSION, object: 'checkout.session', status: 'complete', mode: 'subscription', created: Math.floor(Date.now() / 1000) - 60, subscription: sub(), ...over });
  it('expands the subscription and returns the plan status', async () => {
    const f = fetchSpy().mockResolvedValue(stripeJson(session()));
    const res = await run('/v1/billing/confirm', { sessionId: SESSION });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      subscriptionId: SUB, status: 'trialing', trialEndIso: '2027-01-15T08:00:00.000Z',
      currentPeriodEndIso: '2027-01-15T08:00:00.000Z', cancelAtPeriodEnd: false,
    });
    const { url, init } = call(f);
    expect(url).toBe(`https://api.stripe.com/v1/checkout/sessions/${SESSION}?expand[]=subscription`);
    expect(init.method).toBe('GET');
    expect(init.redirect).toBe('manual');
  });
  it('reads current_period_end from the item on newer API versions and accepts active', async () => {
    fetchSpy().mockResolvedValue(stripeJson(session({ subscription: sub({ status: 'active', trial_end: null, current_period_end: undefined, items: { data: [{ current_period_end: 1_800_000_000 }] } }) })));
    expect(await (await run('/v1/billing/confirm', { sessionId: SESSION })).json()).toMatchObject({ status: 'active', trialEndIso: null, currentPeriodEndIso: '2027-01-15T08:00:00.000Z' });
  });
  it('409 when the session is not complete or the subscription is not trialing|active', async () => {
    fetchSpy().mockResolvedValueOnce(stripeJson(session({ status: 'open' })));
    expect(await (await run('/v1/billing/confirm', { sessionId: SESSION })).json()).toEqual({ error: 'session_incomplete' });
    fetchSpy().mockResolvedValueOnce(stripeJson(session({ subscription: sub({ status: 'incomplete' }) })));
    const r = await run('/v1/billing/confirm', { sessionId: SESSION });
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: 'subscription_inactive' });
  });
  it('rejects a subscription that is not ours, an unexpanded one, and a payment-mode session', async () => {
    fetchSpy().mockResolvedValueOnce(stripeJson(session({ subscription: sub({ metadata: {} }) })));
    expect((await run('/v1/billing/confirm', { sessionId: SESSION })).status).toBe(404); // not ours, like status/cancel/portal
    fetchSpy().mockResolvedValueOnce(stripeJson(session({ subscription: SUB })));
    expect((await run('/v1/billing/confirm', { sessionId: SESSION })).status).toBe(502);
    fetchSpy().mockResolvedValueOnce(stripeJson(session({ mode: 'payment' })));
    expect((await run('/v1/billing/confirm', { sessionId: SESSION })).status).toBe(409);
  });
  it('409 session_expired when the session is older than 24 h (or has no created time); 23 h is accepted', async () => {
    const now = Math.floor(Date.now() / 1000);
    fetchSpy().mockResolvedValueOnce(stripeJson(session({ created: now - 25 * 3600 })));
    const r = await run('/v1/billing/confirm', { sessionId: SESSION });
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: 'session_expired' });
    fetchSpy().mockResolvedValueOnce(stripeJson(session({ created: undefined })));
    expect((await run('/v1/billing/confirm', { sessionId: SESSION })).status).toBe(409);
    fetchSpy().mockResolvedValueOnce(stripeJson(session({ created: now - 23 * 3600 })));
    expect((await run('/v1/billing/confirm', { sessionId: SESSION })).status).toBe(200);
  });
  it('validates the session id format and that it matches the mode', async () => {
    const f = fetchSpy();
    for (const sessionId of ['', 'sub_1AbCdEfGhIjKlMnO', 'cs_test_x', 'cs_test_a1B2c3D4e5F6/../x', 'cs_live_a1B2c3D4e5F6g7H8', 5, null]) {
      expect((await run('/v1/billing/confirm', { sessionId })).status).toBe(400);
    }
    expect((await run('/v1/billing/confirm', { sessionId: SESSION, extra: 1 })).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
  it('404 when Stripe does not know the session', async () => {
    fetchSpy().mockResolvedValue(stripeJson({ error: {} }, 404));
    expect((await run('/v1/billing/confirm', { sessionId: SESSION })).status).toBe(404);
  });
});

describe('POST /v1/billing/status|cancel|portal', () => {
  it('status returns the same fields from GET /v1/subscriptions/{id}', async () => {
    const f = fetchSpy().mockResolvedValue(stripeJson(sub({ cancel_at_period_end: true })));
    const res = await run('/v1/billing/status', { subscriptionId: SUB });
    expect(await res.json()).toMatchObject({ subscriptionId: SUB, status: 'trialing', cancelAtPeriodEnd: true });
    expect(call(f).url).toBe(`https://api.stripe.com/v1/subscriptions/${SUB}`);
  });
  it('status of a canceled subscription is returned (200) so the app can show it ended', async () => {
    fetchSpy().mockResolvedValue(stripeJson(sub({ status: 'canceled' })));
    expect(await (await run('/v1/billing/status', { subscriptionId: SUB })).json()).toMatchObject({ status: 'canceled' });
  });
  it('refuses subscriptions without metadata.app=two-cents (looks like not_found) on status, cancel and portal', async () => {
    for (const route of ['status', 'cancel', 'portal']) {
      const f = fetchSpy().mockResolvedValue(stripeJson(sub({ metadata: { app: 'other' } })));
      const body = route === 'portal' ? { subscriptionId: SUB, returnUrl: 'https://x.y/' } : { subscriptionId: SUB };
      const res = await run(`/v1/billing/${route}`, body);
      expect(res.status).toBe(404);
      expect(f).toHaveBeenCalledTimes(1); // only the read; never a mutation
      expect(call(f).init.method).toBe('GET');
      f.mockRestore();
    }
  });
  it('cancel sets cancel_at_period_end=true and returns the status', async () => {
    const f = fetchSpy().mockResolvedValueOnce(stripeJson(sub())).mockResolvedValueOnce(stripeJson(sub({ cancel_at_period_end: true })));
    const res = await run('/v1/billing/cancel', { subscriptionId: SUB });
    expect(await res.json()).toMatchObject({ status: 'trialing', cancelAtPeriodEnd: true });
    const { url, init, form } = call(f, 1);
    expect(url).toBe(`https://api.stripe.com/v1/subscriptions/${SUB}`);
    expect(init.method).toBe('POST');
    expect(Object.fromEntries(form)).toEqual({ cancel_at_period_end: 'true' });
  });
  it('cancel of an already ended subscription is 409', async () => {
    fetchSpy().mockResolvedValue(stripeJson(sub({ status: 'canceled' })));
    expect((await run('/v1/billing/cancel', { subscriptionId: SUB })).status).toBe(409);
  });
  it('portal uses the subscription customer and our own origin as return_url', async () => {
    const f = fetchSpy().mockResolvedValueOnce(stripeJson(sub())).mockResolvedValueOnce(stripeJson({ url: 'https://billing.stripe.com/p/session/x' }));
    const res = await run('/v1/billing/portal', { subscriptionId: SUB, returnUrl: 'https://evil.example/' });
    expect(await res.json()).toEqual({ url: 'https://billing.stripe.com/p/session/x' });
    const { url, form } = call(f, 1);
    expect(url).toBe('https://api.stripe.com/v1/billing_portal/sessions');
    expect(Object.fromEntries(form)).toEqual({ customer: CUS, return_url: 'https://w.test/?billing=portal' });
  });
  it('portal never returns a non-Stripe url', async () => {
    fetchSpy().mockResolvedValueOnce(stripeJson(sub())).mockResolvedValueOnce(stripeJson({ url: 'https://evil.example/' }));
    expect((await run('/v1/billing/portal', { subscriptionId: SUB, returnUrl: 'x' })).status).toBe(502);
  });
  it('validates ids and keys on every route without calling Stripe', async () => {
    const f = fetchSpy();
    for (const route of ['status', 'cancel']) {
      for (const subscriptionId of ['', 'cs_test_a1B2c3D4e5F6g7H8', 'sub_short', 'sub_1AbCdEfGhIj/../x', 7]) {
        expect((await run(`/v1/billing/${route}`, { subscriptionId })).status).toBe(400);
      }
      expect((await run(`/v1/billing/${route}`, { subscriptionId: SUB, extra: 1 })).status).toBe(400);
    }
    expect((await run('/v1/billing/portal', { subscriptionId: SUB })).status).toBe(400);
    expect((await run('/v1/billing/portal', { subscriptionId: SUB, returnUrl: 1 })).status).toBe(400);
    expect((await run('/v1/billing/status', 'not json')).status).toBe(400);
    expect((await run('/v1/billing/status', { subscriptionId: SUB, pad: 'x'.repeat(2000) })).status).toBe(413);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('Stripe upstream failures and logging', () => {
  it('maps timeout to 504 and other failures to 502', async () => {
    fetchSpy().mockRejectedValueOnce(Object.assign(new Error('t'), { name: 'TimeoutError' }));
    expect((await run('/v1/billing/status', { subscriptionId: SUB })).status).toBe(504);
    fetchSpy().mockRejectedValueOnce(new Error('net'));
    expect((await run('/v1/billing/status', { subscriptionId: SUB })).status).toBe(502);
    fetchSpy().mockResolvedValueOnce(stripeJson({}, 500));
    expect((await run('/v1/billing/status', { subscriptionId: SUB })).status).toBe(502);
    fetchSpy().mockResolvedValueOnce(stripeJson({}, 401));
    expect((await run('/v1/billing/status', { subscriptionId: SUB })).status).toBe(502);
    fetchSpy().mockResolvedValueOnce(new Response('not json', { status: 200 }));
    expect((await run('/v1/billing/status', { subscriptionId: SUB })).status).toBe(502);
  });
  it('passes a 4 s abort signal', async () => {
    const t = vi.spyOn(AbortSignal, 'timeout');
    fetchSpy().mockResolvedValue(stripeJson(sub()));
    await run('/v1/billing/status', { subscriptionId: SUB });
    expect(t).toHaveBeenCalledWith(4000);
  });
  it('does not log ids, bodies or the key', async () => {
    const spies = [vi.spyOn(console, 'log'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error'), vi.spyOn(console, 'info')];
    fetchSpy().mockResolvedValue(stripeJson({}, 500));
    await run('/v1/billing/status', { subscriptionId: SUB });
    await run('/v1/billing/confirm', { sessionId: SESSION });
    const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    for (const secret of [SUB, SESSION, KEY, CUS]) expect(logged).not.toContain(secret);
  });
});

describe('hosted-AI plan gate (x-two-cents-sub)', () => {
  const gated = (over = {}) => makeEnv({ OPENAI_API_KEY: undefined, OPENROUTER_API_KEY: OR_KEY, STRIPE_SECRET_KEY: KEY, STRIPE_PRICE_ID: PRICE, STRIPE_MODE: 'test', PLAN_GATE: '1', ...over });
  const orOk = () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ action: 'RESOLVE', amountCents: 400, amountSpan: '4 euros', categoryId: 'dining', candidateCategoryIds: null, itemCategoryId: null, correctionConflict: false, clarifyReason: null }) } }] });
  const interpret = (env: ReturnType<typeof gated>, headers: Record<string, string> = {}) =>
    worker.fetch(post('/v1/interpret', interpretBody(), { origin: ORIGIN, ...headers }), env);
  const hostsCalled = (f: ReturnType<typeof fetchSpy>) => f.mock.calls.map((c) => new URL(String(c[0])).host);

  it('402 plan_required without a header, with a malformed one, and with a canceled/unknown subscription', async () => {
    const f = fetchSpy();
    for (const h of [{} as Record<string, string>, { 'x-two-cents-sub': 'nope' }, { 'x-two-cents-sub': SESSION }]) {
      const r = await interpret(gated(), h);
      expect(r.status).toBe(402);
      expect(await r.json()).toEqual({ error: 'plan_required' });
    }
    expect(f).not.toHaveBeenCalled();
    f.mockResolvedValueOnce(stripeJson(sub({ status: 'canceled' })));
    expect((await interpret(gated(), { 'x-two-cents-sub': SUB })).status).toBe(402);
    f.mockResolvedValueOnce(stripeJson({}, 404));
    expect((await interpret(gated(), { 'x-two-cents-sub': SUB })).status).toBe(402);
    f.mockResolvedValueOnce(stripeJson(sub({ metadata: {} })));
    expect((await interpret(gated(), { 'x-two-cents-sub': SUB })).status).toBe(402);
  });
  it('allows trialing and active subscriptions and then calls the hosted provider', async () => {
    for (const status of ['trialing', 'active']) {
      const f = fetchSpy().mockImplementation(async (u) => (String(u).startsWith('https://api.stripe.com') ? stripeJson(sub({ status })) : orOk()));
      const r = await interpret(gated(), { 'x-two-cents-sub': SUB });
      expect(r.status).toBe(200);
      expect(hostsCalled(f)).toEqual(['api.stripe.com', 'openrouter.ai']);
      f.mockRestore();
    }
  });
  it('explain on the hosted OpenRouter and OpenAI routes is gated too', async () => {
    const f = fetchSpy();
    const r1 = await worker.fetch(post('/v1/explain', explainBody({ provider: 'openrouter' }), { origin: ORIGIN }), gated());
    expect(r1.status).toBe(402);
    const r2 = await worker.fetch(post('/v1/explain', explainBody(), { origin: ORIGIN }), makeEnv({ STRIPE_SECRET_KEY: KEY, STRIPE_PRICE_ID: PRICE, PLAN_GATE: '1' }));
    expect(r2.status).toBe(402);
    expect(f).not.toHaveBeenCalled();
  });
  it('is not applied to BYOK requests, to PLAN_GATE unset, or to unconfigured billing (judge/open demo mode)', async () => {
    const byok = 'sk-or-v1-' + '0123456789abcdef'.repeat(4);
    const f = fetchSpy().mockImplementation(async () => orOk());
    const r = await interpret(gated(), { 'x-user-ai-provider': 'openrouter', 'x-user-ai-key': byok });
    expect(r.status).toBe(200);
    expect(hostsCalled(f)).toEqual(['openrouter.ai']);
    expect((await interpret(gated({ PLAN_GATE: undefined }))).status).toBe(200);
    expect((await interpret(gated({ PLAN_GATE: '0' }))).status).toBe(200);
    expect((await interpret(gated({ STRIPE_SECRET_KEY: undefined }))).status).toBe(200);
  });
  it('caches the status for 10 minutes (caches.default) so a repeat request makes no Stripe call', async () => {
    const store = new Map<string, Response>();
    vi.stubGlobal('caches', { default: {
      match: async (r: Request) => store.get(r.url)?.clone(),
      put: async (r: Request, res: Response) => { store.set(r.url, res.clone()); },
    } });
    try {
      const f = fetchSpy().mockImplementation(async (u) => (String(u).startsWith('https://api.stripe.com') ? stripeJson(sub()) : orOk()));
      expect((await interpret(gated(), { 'x-two-cents-sub': SUB })).status).toBe(200);
      expect((await interpret(gated(), { 'x-two-cents-sub': SUB })).status).toBe(200);
      expect(hostsCalled(f).filter((h) => h === 'api.stripe.com')).toHaveLength(1);
      const put = [...store.values()][0]!;
      expect(put.headers.get('cache-control')).toBe('public, max-age=600');
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('remembers an unknown/foreign id (negative cache), so repeats make one Stripe call', async () => {
    const store = new Map<string, Response>();
    vi.stubGlobal('caches', { default: {
      match: async (r: Request) => store.get(r.url)?.clone(),
      put: async (r: Request, res: Response) => { store.set(r.url, res.clone()); },
    } });
    try {
      const f = fetchSpy().mockImplementation(async () => stripeJson(sub({ metadata: {} })));
      for (let i = 0; i < 3; i++) expect((await interpret(gated(), { 'x-two-cents-sub': SUB })).status).toBe(402);
      expect(hostsCalled(f).filter((h) => h === 'api.stripe.com')).toHaveLength(1);
      expect([...store.values()][0]!.headers.get('cache-control')).toBe('public, max-age=300');
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('keys the cache by Stripe mode: a status cached in test mode is not used in live mode', async () => {
    const store = new Map<string, Response>();
    vi.stubGlobal('caches', { default: {
      match: async (r: Request) => store.get(r.url)?.clone(),
      put: async (r: Request, res: Response) => { store.set(r.url, res.clone()); },
    } });
    try {
      const f = fetchSpy().mockImplementation(async (u) => (String(u).startsWith('https://api.stripe.com') ? stripeJson(sub()) : orOk()));
      await interpret(gated(), { 'x-two-cents-sub': SUB });
      await interpret(gated({ STRIPE_MODE: 'live', STRIPE_SECRET_KEY: 'sk_live_' + 'b'.repeat(24) }), { 'x-two-cents-sub': SUB });
      expect(hostsCalled(f).filter((h) => h === 'api.stripe.com')).toHaveLength(2);
      expect(store.size).toBe(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('charges only the billing counter for Stripe checks, then the openrouter counter for the AI call', async () => {
    const kinds: string[] = [];
    const env = gated({ DAILY_CAP: { idFromName: () => ({}), get: () => ({ fetch: async (_u: string, i: RequestInit) => {
      kinds.push(JSON.parse(String(i.body)).kind); return Response.json({ allowed: true });
    } }) } as unknown as DurableObjectNamespace });
    fetchSpy().mockImplementation(async (u) => (String(u).startsWith('https://api.stripe.com') ? stripeJson(sub()) : orOk()));
    await interpret(env, { 'x-two-cents-sub': SUB });
    expect(kinds).toEqual(['billing', 'openrouter']);
  });
  it('maps Stripe timeout to 504 and Stripe failure to 502 for the gate', async () => {
    fetchSpy().mockRejectedValueOnce(Object.assign(new Error('t'), { name: 'TimeoutError' }));
    expect((await interpret(gated(), { 'x-two-cents-sub': SUB })).status).toBe(504);
    fetchSpy().mockRejectedValueOnce(new Error('net'));
    expect((await interpret(gated(), { 'x-two-cents-sub': SUB })).status).toBe(502);
  });
  it('CORS preflight allows x-two-cents-sub', async () => {
    const r = await worker.fetch(new Request('https://w.test/v1/interpret', { method: 'OPTIONS', headers: { origin: ORIGIN } }), gated());
    expect(r.headers.get('access-control-allow-headers')).toContain('x-two-cents-sub');
  });
});

describe('toPlanStatus', () => {
  it('requires object=subscription, a well-formed id and metadata.app', () => {
    expect(toPlanStatus(sub())).not.toBeNull();
    expect(toPlanStatus(sub({ object: 'x' }))).toBeNull();
    expect(toPlanStatus(sub({ id: 'sub_' }))).toBeNull();
    expect(toPlanStatus(sub({ metadata: { app: 'two-cents-other' } }))).toBeNull();
    expect(toPlanStatus(null)).toBeNull();
  });
  it('marks a cancellation recorded as cancel_at (flexible billing) as cancelAtPeriodEnd', () => {
    expect(toPlanStatus(sub())!.cancelAtPeriodEnd).toBe(false);
    expect(toPlanStatus(sub({ cancel_at: 1_800_000_000 }))!.cancelAtPeriodEnd).toBe(true);
    expect(toPlanStatus(sub({ cancel_at_period_end: true }))!.cancelAtPeriodEnd).toBe(true);
  });
});

describe('billingConfigured', () => {
  it('matches the key prefix to the mode (sk_/rk_ live only with STRIPE_MODE=live)', () => {
    expect(billingConfigured(billingEnv({ STRIPE_SECRET_KEY: 'rk_live_' + 'b'.repeat(24) }))).toBe(false);
    expect(billingConfigured(billingEnv({ STRIPE_SECRET_KEY: 'rk_live_' + 'b'.repeat(24), STRIPE_MODE: 'live' }))).toBe(true);
    expect(billingConfigured(billingEnv({ STRIPE_SECRET_KEY: 'rk_test_' + 'b'.repeat(24), STRIPE_MODE: 'live' }))).toBe(false);
    expect(billingConfigured(billingEnv())).toBe(true);
  });
});

describe('scripts/stripe-setup.mjs', () => {
  const priceObj = { id: 'price_X1', unit_amount: 200, currency: 'usd', recurring: { interval: 'month', interval_count: 1 } };
  it('finds an existing price by lookup_key and creates nothing', async () => {
    const f = vi.fn(async (_u: string) => stripeJson({ data: [priceObj] }));
    expect(await setup(KEY, f as never)).toBe('price_X1');
    expect(f).toHaveBeenCalledTimes(1);
    expect(String(f.mock.calls[0]![0])).toContain('lookup_keys[]=two-cents-monthly');
  });
  it('refuses an existing price with different terms', async () => {
    const f = vi.fn(async () => stripeJson({ data: [{ ...priceObj, unit_amount: 500 }] }));
    await expect(setup(KEY, f as never)).rejects.toThrow(/200 cents/);
  });
  it('creates the product and price when missing, with 200 USD cents monthly', async () => {
    const seen: Array<[string, string, string]> = [];
    const f = vi.fn(async (u: string, init: RequestInit) => {
      seen.push([init.method!, String(u).replace('https://api.stripe.com', '').split('?')[0]!, String(init.body ?? '')]);
      if (String(u).includes('/v1/prices?')) return stripeJson({ data: [] });
      if (String(u).includes('/products/search')) return stripeJson({ data: [] });
      if (String(u).endsWith('/v1/products')) return stripeJson({ id: 'prod_1' });
      return stripeJson({ id: 'price_NEW' });
    });
    expect(await setup(KEY, f as never)).toBe('price_NEW');
    const create = seen.find((s) => s[1] === '/v1/prices' && s[0] === 'POST')!;
    const form = Object.fromEntries(new URLSearchParams(create[2]));
    expect(form).toMatchObject({ product: 'prod_1', currency: 'usd', unit_amount: '200', 'recurring[interval]': 'month', lookup_key: 'two-cents-monthly' });
    expect(new URLSearchParams(seen.find((s) => s[1] === '/v1/products' && s[0] === 'POST')![2]).get('name')).toBe('Two Cents plan');
  });
  it('rejects a missing or malformed key', async () => {
    await expect(setup(undefined, vi.fn() as never)).rejects.toThrow(/STRIPE_SECRET_KEY/);
  });
});
