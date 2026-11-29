/**
 * The Two Cents plan on the phone (src/app/plan.ts): the billing client against a fake fetch, the controller (checkout
 * redirect, confirm on return, cancel, portal, the once-only "plan required" notice), the stored shape, the encrypted
 * document, the return-URL parsing and the copy. No network, no Stripe, no DOM.
 */
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  BillingError, PLAN_COPY, PlanController, createBillingClient, describePlan, formatPlanDate, parseStoredPlan, planIsUsable,
  parseBillingConfig, priceText, readBillingReturn, stripBillingParams, markCheckoutOrigin, takeCheckoutOrigin, CHECKOUT_FROM_KEY, type BillingConfig, type BillingClient, type StoredPlan,
} from '../src/app/plan.ts';
import { probeHealth } from '../src/app/hostedAi.ts';
import { INTERNAL_WORDS } from '../src/phone/copy.ts';
import { AppPersistence, collectSaved, parseDocument } from '../src/app/persistence.ts';
import { SecureStore, type CryptoLike, type KeyStore, type StorageLike } from '../src/app/secureStore.ts';
import { SyntheticSessionState } from '../src/shell/index.ts';

const SUB = 'sub_1AbCdEfGhIjKlMnO';
const SESSION = 'cs_test_a1B2c3D4e5F6g7H8';
const NOW = Date.parse('2027-01-01T00:00:00Z');
const trial: StoredPlan = { subscriptionId: SUB, status: 'trialing', trialEnd: '2027-01-15T08:00:00.000Z', currentPeriodEnd: '2027-01-15T08:00:00.000Z', cancelAtPeriodEnd: false };
const cfg = (over: Partial<BillingConfig> = {}): BillingConfig => ({ configured: true, mode: 'test', planRequired: false, trialDays: 14, priceCents: 200, ...over });
const json = (v: unknown, status = 200): Response => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
const wire = (p: StoredPlan = trial) => ({ subscriptionId: p.subscriptionId, status: p.status, trialEndIso: p.trialEnd, currentPeriodEndIso: p.currentPeriodEnd, cancelAtPeriodEnd: p.cancelAtPeriodEnd });

function fakeClient(over: Partial<BillingClient> = {}): BillingClient {
  return {
    checkout: async () => 'https://checkout.stripe.com/c/pay/x',
    confirm: async () => trial,
    status: async () => trial,
    cancel: async () => ({ ...trial, cancelAtPeriodEnd: true }),
    portal: async () => 'https://billing.stripe.com/p/session/x',
    ...over,
  };
}
function controller(client = fakeClient(), stored: StoredPlan | null = null) {
  const persisted: Array<StoredPlan | null> = [];
  const navigated: string[] = [];
  const c = new PlanController(
    { client, persist: async (p) => { persisted.push(p); return true; }, navigate: (u) => navigated.push(u), returnUrl: () => 'https://app.test/', now: () => NOW },
    stored,
  );
  return { c, persisted, navigated };
}

describe('billing client', () => {
  it('posts JSON to the same-origin billing routes and never sends credentials or card data', async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => json({ url: 'https://checkout.stripe.com/c/pay/abc' }));
    const url = await createBillingClient(f).checkout('https://app.test/');
    expect(url).toBe('https://checkout.stripe.com/c/pay/abc');
    const [path0, init] = f.mock.calls[0]!;
    expect(path0).toBe('/v1/billing/checkout');
    expect(init!.method).toBe('POST');
    expect(init!.credentials).toBe('same-origin');
    expect(init!.redirect).toBe('manual');
    expect(JSON.parse(String(init!.body))).toEqual({ returnUrl: 'https://app.test/' });
  });
  it('refuses a checkout or portal url that is not Stripe', async () => {
    await expect(createBillingClient(async () => json({ url: 'https://evil.example/x' })).checkout('x')).rejects.toMatchObject({ code: 'bad_response' });
    await expect(createBillingClient(async () => json({ url: 'https://checkout.stripe.com/x' })).portal(SUB, 'x')).rejects.toMatchObject({ code: 'bad_response' });
  });
  it('maps the wire status to the stored shape and rejects a malformed one', async () => {
    expect(await createBillingClient(async () => json(wire())).confirm(SESSION)).toEqual(trial);
    await expect(createBillingClient(async () => json({ ...wire(), subscriptionId: 'nope' })).status(SUB)).rejects.toBeInstanceOf(BillingError);
  });
  it('parses the /health billing object strictly: only a known mode, sane numbers, flags default off', () => {
    expect(parseBillingConfig({ mode: 'test', planRequired: true, trialDays: 14, priceCents: 200, currency: 'usd' })).toEqual(cfg({ planRequired: true }));
    expect(parseBillingConfig({ mode: 'live' })).toEqual(cfg({ mode: 'live' }));
    for (const bad of [null, undefined, [], 'x', {}, { mode: 'weird' }, { mode: 'test', priceCents: -5, trialDays: 'x' }]) {
      const r = parseBillingConfig(bad);
      if (r !== null) expect(r).toMatchObject({ mode: 'test', priceCents: 200, trialDays: 14, planRequired: false });
      else expect(r).toBeNull();
    }
  });
  it('probeHealth reads the hosted AI and the raw billing object from the one /health call', async () => {
    const ok = (b: unknown) => async () => json(b);
    const unavailable = { hostedAi: null, billing: null, chat: false };
    expect(await probeHealth(ok({ ok: true, hostedAi: 'openrouter', billing: { mode: 'test' } }))).toEqual({ hostedAi: 'openrouter', billing: { mode: 'test' }, chat: false });
    expect(await probeHealth(ok({ ok: true }))).toEqual(unavailable);
    expect(await probeHealth(ok({ ok: false, billing: { mode: 'test' } }))).toEqual(unavailable);
    expect(await probeHealth(async () => new Response('<html>', { headers: { 'content-type': 'text/html' } }))).toEqual(unavailable);
    expect(await probeHealth(async () => { throw new Error('offline'); })).toEqual(unavailable);
  });
  it('turns an error status into BillingError with the server code', async () => {
    await expect(createBillingClient(async () => json({ error: 'session_incomplete' }, 409)).confirm(SESSION)).rejects.toMatchObject({ status: 409, code: 'session_incomplete' });
    await expect(createBillingClient(async () => { throw new Error('x'); }).cancel(SUB)).rejects.toMatchObject({ status: 0, code: 'network' });
  });
});

describe('stored plan', () => {
  it('keeps only the handle, status and dates; drops anything unexpected or any extra field (there is no card data)', () => {
    expect(parseStoredPlan({ ...trial, card: '4242424242424242', secret: 'x' })).toEqual(trial);
    expect(JSON.stringify(parseStoredPlan({ ...trial, card: '4242' }))).not.toContain('4242');
    for (const bad of [null, [], 'x', { ...trial, subscriptionId: 'cs_test_1234567890' }, { ...trial, status: 'Trialing!' }, { ...trial, trialEnd: 'tomorrow' }]) {
      expect(parseStoredPlan(bad)).toBeNull();
    }
  });
  it('usable only while trialing or active and not past its end', () => {
    expect(planIsUsable(trial, NOW)).toBe(true);
    expect(planIsUsable(trial, Date.parse('2027-02-01T00:00:00Z'))).toBe(false);
    expect(planIsUsable({ ...trial, status: 'active', currentPeriodEnd: '2027-02-15T08:00:00.000Z' }, NOW)).toBe(true);
    expect(planIsUsable({ ...trial, status: 'canceled' }, NOW)).toBe(false);
    expect(planIsUsable(null, NOW)).toBe(false);
  });
  it('is written inside the encrypted document and survives a relaunch; Reset app data removes it; no card text is stored', async () => {
    const map = new Map<string, string>();
    const storage: StorageLike = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
    let key: CryptoKey | null = null;
    const keys: KeyStore = { get: async () => key, put: async (k) => void (key = k), remove: async () => void (key = null) };
    const mk = () => new AppPersistence(new SecureStore({ storage, keys, crypto: webcrypto as unknown as CryptoLike }), () => collectSaved(new SyntheticSessionState(), null), { delayMs: 0 });
    const p = mk();
    await p.load();
    expect(await p.setPlan(trial)).toBe(true);
    const raw = [...map.values()].join('');
    expect(raw).not.toContain(SUB);
    expect(raw).not.toContain('trialing');
    const p2 = mk();
    expect((await p2.load()).plan).toEqual(trial);
    expect(p2.plan()).toEqual(trial);
    expect(await p2.setPlan(null)).toBe(true);
    expect((await mk().load()).plan).toBeUndefined();
    await p2.setPlan(trial);
    await p2.clear();
    expect(p2.plan()).toBeNull();
  });
  it('is not kept when this phone cannot store; a document without a plan reads exactly as before', async () => {
    const p = new AppPersistence(null, () => collectSaved(new SyntheticSessionState(), null));
    expect(await p.setPlan(trial)).toBe(false);
    expect(p.plan()).toBeNull();
    expect(parseDocument(null)).toEqual({ app: null, connection: null, byok: null, exchange: null });
  });
});

describe('describing the plan', () => {
  it('trial, active, canceled-at-period-end, payment issue and ended', () => {
    const day = formatPlanDate(trial.trialEnd);
    expect(day).toMatch(/Jan 1[45], 2027/);
    expect(describePlan(trial, cfg(), NOW)).toMatchObject({ headline: `Trial active until ${day}`, detail: 'Test trial ends without a payment method. No real charge.' });
    expect(describePlan(trial, cfg({ mode: 'live' }), NOW).detail).toBe('Then $2/month unless you cancel.');
    expect(describePlan({ ...trial, cancelAtPeriodEnd: true }, cfg(), NOW).detail).toMatch(/you will not be charged/);
    const active = { ...trial, status: 'active', currentPeriodEnd: '2027-02-15T08:00:00.000Z' };
    expect(describePlan(active, cfg(), NOW)).toMatchObject({ headline: 'Plan active' });
    expect(describePlan(active, cfg(), NOW).detail).toMatch(/^Next charge .*2027: \$2\/month\.$/);
    expect(describePlan({ ...active, cancelAtPeriodEnd: true }, cfg(), NOW).detail).toBe('Canceled: it will not renew.');
    expect(describePlan({ ...trial, status: 'past_due' }, cfg(), NOW).headline).toBe('Payment needs attention');
    expect(describePlan({ ...trial, status: 'canceled' }, cfg(), NOW).headline).toBe('Plan ended');
    expect(describePlan(null, cfg(), NOW).detail).toBe(PLAN_COPY.detail);
    expect(priceText(cfg())).toBe('$2/month');
  });
});

describe('plan controller', () => {
  it('startCheckout asks the server for a session and redirects to Stripe only', async () => {
    const { c, navigated } = controller();
    expect(await c.startCheckout()).toBe(true);
    expect(navigated).toEqual(['https://checkout.stripe.com/c/pay/x']);
    expect(c.view().busy).toBeNull();
  });
  it('a failed checkout stays put with a calm message and no redirect', async () => {
    const { c, navigated } = controller(fakeClient({ checkout: async () => { throw new BillingError(502, 'upstream_error'); } }));
    expect(await c.startCheckout()).toBe(false);
    expect(navigated).toEqual([]);
    expect(c.view().notice).toEqual({ kind: 'error', text: PLAN_COPY.checkoutFailed });
  });
  it('confirmSession stores the plan and says "Trial active until <date>"', async () => {
    const { c, persisted } = controller();
    expect(await c.confirmSession(SESSION)).toBe(true);
    expect(persisted).toEqual([trial]);
    expect(c.view().plan).toEqual(trial);
    expect(c.view().notice).toMatchObject({ kind: 'trial' });
    expect(c.view().notice!.text).toMatch(/^Trial active until (Jan 1[45], 2027)\.$/);
  });
  it('confirmSession with a trial that did not start stores nothing', async () => {
    const { c, persisted } = controller(fakeClient({ confirm: async () => { throw new BillingError(409, 'subscription_inactive'); } }));
    expect(await c.confirmSession(SESSION)).toBe(false);
    expect(persisted).toEqual([]);
    expect(c.view().plan).toBeNull();
    expect(c.view().notice!.text).toBe(PLAN_COPY.confirmedNotActive);
  });
  it('cancel sets cancel-at-period-end and keeps the plan usable until then', async () => {
    const { c, persisted } = controller(fakeClient(), trial);
    expect(await c.cancel()).toBe(true);
    expect(c.view().plan!.cancelAtPeriodEnd).toBe(true);
    expect(persisted.at(-1)!.cancelAtPeriodEnd).toBe(true);
    expect(c.subscriptionHeader()).toBe(SUB);
    expect(c.view().notice!.text).toBe(PLAN_COPY.cancelled);
  });
  it('manageCard opens the portal for the stored subscription', async () => {
    const portal = vi.fn(async () => 'https://billing.stripe.com/p/session/x');
    const { c, navigated } = controller(fakeClient({ portal }), trial);
    expect(await c.manageCard()).toBe(true);
    expect(portal).toHaveBeenCalledWith(SUB, 'https://app.test/');
    expect(navigated).toEqual(['https://billing.stripe.com/p/session/x']);
    expect(await controller().c.manageCard()).toBe(false); // no plan, no portal
  });
  it('setConfig refreshes a stored plan; a 404 forgets it, a network error keeps it', async () => {
    const a = controller(fakeClient({ status: async () => ({ ...trial, status: 'canceled' }) }), trial);
    await a.c.setConfig(cfg());
    expect(a.c.view().plan!.status).toBe('canceled');
    expect(a.c.subscriptionHeader()).toBeNull();
    const b = controller(fakeClient({ status: async () => { throw new BillingError(404, 'not_found'); } }), trial);
    await b.c.setConfig(cfg());
    expect(b.c.view().plan).toBeNull();
    expect(b.persisted.at(-1)).toBeNull();
    const c2 = controller(fakeClient({ status: async () => { throw new BillingError(0, 'network'); } }), trial);
    await c2.c.setConfig(cfg());
    expect(c2.c.view().plan).toEqual(trial);
  });
  it('billing is offered only when the server advertised it', async () => {
    const off = controller();
    await off.c.setConfig(null);
    expect(off.c.offered()).toBe(false);
    await off.c.setConfig(cfg());
    expect(off.c.offered()).toBe(true);
    expect(off.persisted).toEqual([]); // no stored plan, nothing to refresh
  });
  it('hosted AI is allowed unless the server requires a plan and none is usable; the header only goes with a usable plan', async () => {
    const open = controller();
    await open.c.setConfig(cfg());
    expect(open.c.hostedAllowed()).toBe(true);
    const req = controller();
    await req.c.setConfig(cfg({ planRequired: true }));
    expect(req.c.hostedAllowed()).toBe(false);
    expect(req.c.subscriptionHeader()).toBeNull();
    const withPlan = controller(fakeClient(), trial);
    await withPlan.c.setConfig(cfg({ planRequired: true }));
    expect(withPlan.c.hostedAllowed()).toBe(true);
    expect(withPlan.c.subscriptionHeader()).toBe(SUB);
    const dead = controller(fakeClient({ status: async () => ({ ...trial, status: 'canceled' }) }), trial);
    await dead.c.setConfig(cfg({ planRequired: true }));
    expect(dead.c.hostedAllowed()).toBe(false);
  });
  it('the plan-required notice shows once per session, never nags, and can be dismissed', async () => {
    const { c } = controller();
    const seen: string[] = [];
    c.onChange(() => seen.push(c.view().notice?.kind ?? 'none'));
    c.noteRequired();
    c.noteRequired();
    expect(c.view().notice).toEqual({ kind: 'required', text: PLAN_COPY.requiredNote });
    c.dismissNotice();
    c.noteRequired();
    expect(c.view().notice).toBeNull();
    expect(seen).toEqual(['required', 'none']);
  });
  it('a canceled checkout is a calm message, not an error', () => {
    const { c } = controller();
    c.noteCancelledCheckout();
    expect(c.view().notice).toEqual({ kind: 'info', text: PLAN_COPY.cancelledReturn });
  });
});

describe('checkout hand-off (Neon review)', () => {
  it('runs beforeNavigate to completion BEFORE navigating, and not at all when checkout fails', async () => {
    const order: string[] = [];
    const c = new PlanController(
      { client: fakeClient(), persist: async () => true, navigate: () => order.push('navigate'), returnUrl: () => 'x', now: () => NOW },
      null,
    );
    expect(await c.startCheckout(async () => { await new Promise((r) => setTimeout(r, 5)); order.push('saved'); })).toBe(true);
    expect(order).toEqual(['saved', 'navigate']);
    const failing = controller(fakeClient({ checkout: async () => { throw new BillingError(502, 'upstream_error'); } }));
    const before = vi.fn();
    expect(await failing.c.startCheckout(before)).toBe(false);
    expect(before).not.toHaveBeenCalled();
    expect(failing.navigated).toEqual([]);
    // a failing pre-navigation save does not strand the person on this page
    const broken = controller();
    expect(await broken.c.startCheckout(() => { throw new Error('disk'); })).toBe(true);
    expect(broken.navigated).toHaveLength(1);
  });
  it('a transient confirm failure keeps the session so Check again retries it and activates the trial', async () => {
    const confirm = vi.fn<BillingClient['confirm']>()
      .mockRejectedValueOnce(new BillingError(502, 'upstream_error'))
      .mockResolvedValueOnce(trial);
    const { c, persisted } = controller(fakeClient({ confirm }));
    expect(await c.confirmSession(SESSION)).toBe(false);
    expect(c.view().hasPendingConfirm).toBe(true);
    expect(c.view().plan).toBeNull();
    expect(c.view().notice).toEqual({ kind: 'retry', text: PLAN_COPY.confirmFailed });
    expect(PLAN_COPY.confirmFailed).not.toMatch(/Settings/);
    await c.refresh();
    expect(confirm).toHaveBeenLastCalledWith(SESSION);
    expect(c.view().hasPendingConfirm).toBe(false);
    expect(c.view().plan).toEqual(trial);
    expect(persisted).toEqual([trial]);
  });
  it('Check again retries a pending confirmation even when an older plan is stored', async () => {
    const confirm = vi.fn<BillingClient['confirm']>().mockRejectedValueOnce(new BillingError(504, 'upstream_timeout')).mockResolvedValueOnce(trial);
    const { c } = controller(fakeClient({ confirm }), { ...trial, status: 'canceled' });
    await c.confirmSession(SESSION);
    await c.refresh();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(c.view().plan).toEqual(trial);
  });
  it('a network failure is retryable; a 409 / expired / unknown session is not', async () => {
    const net = controller(fakeClient({ confirm: async () => { throw new BillingError(0, 'network'); } }));
    await net.c.confirmSession(SESSION);
    expect(net.c.view().hasPendingConfirm).toBe(true);
    for (const [status, code, text] of [[409, 'subscription_inactive', PLAN_COPY.confirmedNotActive], [409, 'session_expired', PLAN_COPY.confirmExpired], [404, 'not_found', PLAN_COPY.confirmFailed]] as const) {
      const x = controller(fakeClient({ confirm: async () => { throw new BillingError(status, code); } }));
      await x.c.confirmSession(SESSION);
      expect(x.c.view().hasPendingConfirm).toBe(false);
      expect(x.c.view().notice).toEqual({ kind: 'error', text });
      await x.c.refresh(); // nothing to retry
      expect(x.c.view().busy).toBeNull();
    }
  });
  it('the view says when the server has answered (a loading state before that, never a half-drawn plan step)', async () => {
    const { c } = controller();
    expect(c.view().ready).toBe(false);
    await c.setConfig(null);
    expect(c.view().ready).toBe(true);
    expect(c.view().config).toBeNull();
  });
  it('remembers where checkout started (this tab only) so a cancel returns there; unknown values are ignored', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    markCheckoutOrigin(storage, 'settings');
    expect(takeCheckoutOrigin(storage)).toBe('settings');
    expect(takeCheckoutOrigin(storage)).toBeNull(); // read once
    markCheckoutOrigin(storage, 'onboarding');
    expect(takeCheckoutOrigin(storage)).toBe('onboarding');
    store.set(CHECKOUT_FROM_KEY, 'elsewhere');
    expect(takeCheckoutOrigin(storage)).toBeNull();
    expect(takeCheckoutOrigin(null)).toBeNull();
    expect(() => markCheckoutOrigin({ ...storage, setItem: () => { throw new Error('denied'); } }, 'settings')).not.toThrow();
  });
  it('never renders "until " with nothing after it', async () => {
    const bare = { ...trial, trialEnd: null, currentPeriodEnd: null };
    expect(describePlan(bare, cfg(), NOW)).toMatchObject({ headline: 'Trial active', overview: 'Trial' });
    const canceled = { ...bare, status: 'active', cancelAtPeriodEnd: true };
    expect(describePlan(canceled, cfg(), NOW).headline).toBe('Plan active');
    expect(describePlan(canceled, cfg(), NOW).overview).not.toMatch(/\s$/);
    const { c } = controller(fakeClient({ confirm: async () => bare }));
    await c.confirmSession(SESSION);
    expect(c.view().notice!.text).toBe('Trial active.');
  });
  const read = (p: string): string => fs.readFileSync(path.resolve(import.meta.dirname, '..', p), 'utf8');
  it('wiring: onboarding saves before Stripe, cancel from Settings returns to Settings, the plan step has a loading state, tip redraws', () => {
    const view = read('src/onboarding/view.ts');
    expect(view).toContain('await options.onSetupChange?.();');
    expect(view).toContain("(screen === 'plan' || screen === 'tip')");
    expect(view).toContain('PLAN_COPY.loading');
    expect(view).toContain('options.byok.save');
    expect(view).not.toContain('plan-skip');
    const main = read('src/main.ts');
    expect(main).toContain('rememberNow: async (o) =>');
    expect(main).toContain('await persistence.flush();');
    expect(main).toContain('byok: memory.byok');
    expect(main).toContain("checkoutFrom === 'onboarding'");
    expect(main).toContain("checkoutFrom === 'settings'");
    const phone = read('src/phone/view.ts');
    expect(phone).toContain("testId: 'plan-notice-text', attrs: { role: 'status' }");
    expect(phone).toContain('planManage.focus({ preventScroll: true });');
    expect(phone).toContain('planPaused');
  });
});

describe('return from Stripe', () => {
  it('reads success with a well-formed session id, cancel and portal; ignores anything else', () => {
    expect(readBillingReturn(`?billing=success&session_id=${SESSION}`)).toEqual({ kind: 'success', sessionId: SESSION });
    expect(readBillingReturn('?billing=cancel')).toEqual({ kind: 'cancel' });
    expect(readBillingReturn('?billing=portal')).toEqual({ kind: 'portal' });
    expect(readBillingReturn('?billing=success&session_id=nope')).toBeNull();
    expect(readBillingReturn('?billing=success')).toBeNull();
    expect(readBillingReturn('?billing=other')).toBeNull();
    expect(readBillingReturn('')).toBeNull();
  });
  it('removes the billing parameters and keeps the others', () => {
    expect(stripBillingParams(`?billing=success&session_id=${SESSION}&demo=0`)).toBe('?demo=0');
    expect(stripBillingParams(`?billing=success&session_id=${SESSION}`)).toBe('');
    expect(stripBillingParams('')).toBe('');
  });
});

describe('copy and wiring', () => {
  it('the plan words are exactly the agreed ones and leak no build words', () => {
    expect(PLAN_COPY.stepTitle).toBe('How should Two Cents think?');
    expect(PLAN_COPY.detail).toBe('2 weeks free, then $2/month. Cancel anytime.');
    expect(PLAN_COPY.start).toBe('Start free trial');
    expect(PLAN_COPY.ownKey).toBe('Use my own AI key');
    expect(PLAN_COPY.ownKeySave).toBe('Save key and continue');
    expect(PLAN_COPY.testMode).toBe('Test mode — no real charge or card needed. Trial ends after 14 days without a payment method.');
    expect(PLAN_COPY).not.toHaveProperty('notNow');
    expect(PLAN_COPY).not.toHaveProperty('notNowNote');
    expect(PLAN_COPY.switchToKey).toBe('Switch to my own key');
    expect(PLAN_COPY.cancelPlan).toBe('Cancel plan');
    expect(PLAN_COPY.manageCard).toBe('Manage card');
    const leaks = Object.values(PLAN_COPY).flat().filter((t) => INTERNAL_WORDS.some((w) => w.test(t)));
    expect(leaks).toEqual([]);
  });
  const read = (p: string): string => fs.readFileSync(path.resolve(import.meta.dirname, '..', p), 'utf8');
  it('the test-mode label shows only in test mode (one flag from the server)', () => {
    expect(read('src/onboarding/view.ts')).toContain("v.config.mode === 'test'");
    expect(read('src/phone/view.ts')).toContain("planTestNote.hidden = v.config?.mode !== 'test'");
    expect(PLAN_COPY.testModeParts.join('')).toBe(PLAN_COPY.testMode);
  });
  it('main.ts sends x-two-cents-sub only on hosted calls without an own key, and the included AI pauses without a plan', () => {
    const main = read('src/main.ts');
    expect(main).toContain("!('x-user-ai-key' in init.headers)");
    expect(main).toContain('[SUB_HEADER]: sub');
    expect(main).toContain('hostedWanted() && (planCtl?.hostedAllowed() ?? true)');
    expect(main).toContain('res.status === 402');
  });
  it('no card field exists anywhere in the app', () => {
    for (const f of ['src/app/plan.ts', 'src/onboarding/view.ts']) {
      expect(read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')).not.toMatch(/card ?number|cvc|cvv|autocomplete=.cc-|type = 'tel'/i);
    }
  });
});
