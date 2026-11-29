/**
 * The Two Cents plan ($2/month, 2 weeks free, Stripe hosted Checkout), live in the browser, as an `--actions` module
 * for the strict verify-local helper. EVERY /v1/billing/* route, /health (its `billing` flags), /v1/interpret and Stripe's two hosted hosts are
 * FAKED with Playwright routes: no Stripe call, no network, no card. Per viewport:
 *   last first-run step "How should Two Cents think?" (plan card with price and the test-mode line, own-key card, Not now)
 *   -> Start free trial -> checkout request (only {returnUrl}) -> fake redirect to checkout.stripe.com -> fake return
 *   ?billing=success&session_id=... -> confirm -> "Trial active until <date>" -> the query is stripped -> the plan is in
 *   the encrypted document (no card data) -> Settings > Plan -> Manage card (portal) -> Cancel plan (confirm) -> reload keeps it.
 *   Also: ?billing=cancel returns to the step calmly; Not now; "Use my own AI key" lands on the BYOK input; the test-mode
 *   line disappears when the config says live; with no billing on the server there is no plan step.
 *   Desktop only (Demo mode exists): hosted AI sends x-two-cents-sub and no own key; with the trial ended nothing is sent.
 *   Screenshots (plan step, trial active, Settings plan; light and dark) go to /tmp/tc-billing/.
 *
 *   node <skill>/scripts/verify-local.mjs --url http://127.0.0.1:4350/ --out /tmp/tc-billing-out \
 *     --ready-selector '[data-testid="phone-root"]' --playwright <playwright-core/index.mjs> \
 *     --actions pocketcap/tests/browser/billing.actions.mjs -- npm --prefix pocketcap run preview -- --host 127.0.0.1 --port 4350 --strictPort
 */
import fs from 'node:fs';
import path from 'node:path';

const SHOTS = process.env.TC_BILLING_SHOTS ?? '/tmp/tc-billing';
const T = (id) => `[data-testid="${id}"]`;
const ENVELOPE = 'two-cents:app:v2';
const SUB = 'sub_1AbCdEfGhIjKlMnO';
const SESSION = 'cs_test_a1B2c3D4e5F6g7H8';
const CARD = '4242424242424242';
const TRIAL_END = '2027-03-15T08:00:00.000Z';
const CHECKOUT_URL = `https://checkout.stripe.com/c/pay/${SESSION}`;
const PORTAL_URL = 'https://billing.stripe.com/p/session/fake_portal_1';

async function readDoc(page) {
  return page.evaluate(async (name) => {
    const raw = localStorage.getItem(name);
    if (!raw) return null;
    const key = await new Promise((resolve, reject) => {
      const open = indexedDB.open('two-cents', 1);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const get = open.result.transaction('keys').objectStore('keys').get('app-key');
        get.onsuccess = () => resolve(get.result);
        get.onerror = () => reject(get.error);
      };
    });
    const b = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
    const e = JSON.parse(raw);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b(e.iv) }, key, b(e.ct));
    return { text: new TextDecoder().decode(plain), raw };
  }, ENVELOPE);
}

export async function run({ page, viewport }) {
  fs.mkdirSync(SHOTS, { recursive: true });
  const failures = [];
  const check = (name, ok, detail = '') => {
    const label = `${viewport}: billing: ${name}`;
    if (!ok) failures.push(label);
    console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok || !detail ? '' : ` (${detail})`}`);
  };
  const text = async (sel) => ((await page.textContent(sel)) ?? '').trim();
  const focused = (id) => page.evaluate((s) => document.activeElement === document.querySelector(s), T(id));
  const settle = () => page.evaluate(async () => { await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); });
  const shot = async (name) => {
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(600); // past the step transition
      await settle();
      await page.screenshot({ path: path.join(SHOTS, `${viewport}-${name}-${scheme}.png`), timeout: 10000 });
    }
    await page.emulateMedia({ colorScheme: 'light' });
  };
  page.setDefaultTimeout(8000);
  const origin = new URL(page.url()).origin;
  const app = (q = '') => `${origin}/?demo=0${q}`;

  // ------------------------------------------------------------------ fakes
  const server = {
    configured: true, mode: 'test', planRequired: true,
    status: 'trialing', cancelAtPeriodEnd: false, confirmFailures: 0, healthDelay: 0,
  };
  const wire = () => ({ subscriptionId: SUB, status: server.status, trialEndIso: TRIAL_END, currentPeriodEndIso: TRIAL_END, cancelAtPeriodEnd: server.cancelAtPeriodEnd });
  const calls = { checkout: [], confirm: [], status: [], cancel: [], portal: [], interpret: [] };
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const body = (route) => JSON.parse(route.request().postData() ?? '{}');
  // The plan flags ride on the one /health probe the app already makes (no separate config request).
  await page.route('**/health', async (route) => { if (server.healthDelay) await new Promise((r) => setTimeout(r, server.healthDelay)); return json(route, { ok: true, hostedAi: 'openrouter', ...(server.configured ? { billing: { mode: server.mode, planRequired: server.planRequired, trialDays: 14, priceCents: 200, currency: 'usd' } } : {}) }); });
  await page.route('**/v1/billing/checkout', (route) => { calls.checkout.push(body(route)); return json(route, { url: CHECKOUT_URL }); });
  await page.route('**/v1/billing/confirm', (route) => {
    calls.confirm.push(body(route));
    if (server.confirmFailures > 0) { server.confirmFailures -= 1; return route.fulfill({ status: 200, contentType: 'text/plain', body: 'upstream hiccup' }); } // unusable answer = transient (a real 502 would trip the strict HTTP-error gate)
    return json(route, wire());
  });
  await page.route('**/v1/billing/status', (route) => { calls.status.push(body(route)); return json(route, wire()); });
  await page.route('**/v1/billing/cancel', (route) => { calls.cancel.push(body(route)); server.cancelAtPeriodEnd = true; return json(route, wire()); });
  await page.route('**/v1/billing/portal', (route) => { calls.portal.push(body(route)); return json(route, { url: PORTAL_URL }); });
  const fakeHost = (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Fake Stripe</title><p>Fake hosted page</p>' });
  await page.route('https://checkout.stripe.com/**', fakeHost);
  await page.route('https://billing.stripe.com/**', fakeHost);
  await page.route('**/v1/interpret', (route) => {
    const req = route.request();
    calls.interpret.push({ headers: req.headers(), body: JSON.parse(req.postData() ?? '{}') });
    return json(route, { action: 'RESOLVE', amountCents: 450, amountSpan: '4.50 euros', categoryId: 'dining' });
  });
  await page.route('**/v1/explain', (route) => json(route, { schemaVersion: '1', provider: 'openrouter', locale: 'en', source: 'provider', explanationText: 'That fits within your safe spend.' }));
  const offOrigin = [];
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith(origin + '/') && !u.startsWith('data:') && !u.startsWith('blob:') && !u.startsWith('https://checkout.stripe.com/') && !u.startsWith('https://billing.stripe.com/')) offOrigin.push(u);
  });

  const until = async (cond) => { for (let i = 0; i < 80 && !cond(); i += 1) await page.waitForTimeout(50); };
  const wipe = async () => {
    await page.goto(app());
    await page.waitForTimeout(450);
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(() => new Promise((r) => { const d = indexedDB.deleteDatabase('two-cents'); d.onsuccess = d.onerror = d.onblocked = () => r(); }));
  };
  const toPlanStep = async () => {
    await page.goto(app());
    await page.waitForSelector(T('onboarding'));
    await page.click(T('onboarding-start'));
    await page.click(T('onboarding-next')); // Home currency (EUR)
    await page.click(T('onboarding-goal-skip')); // Goal
    await page.click(T('onboarding-limits-skip')); // Limits
    await page.click(T('onboarding-next')); // Money source: sample data
    // The tip is no longer the last step once the server offers the plan: its button says Continue.
    await page.waitForFunction(() => document.querySelector('[data-testid="onboarding-finish"]')?.textContent === 'Continue');
    await page.click(T('onboarding-finish'));
    await page.waitForSelector(T('plan-card'));
  };

  // ------------------------------------------------------------------ the step
  server.status = 'trialing';
  await wipe();
  await toPlanStep();
  check('the plan step is last and the heading takes focus', (await text(T('onboarding-heading'))) === 'How should Two Cents think?' && (await focused('onboarding-heading')));
  check('six-step progress on the sample-data path (plan is the new last step), all filled', (await page.getAttribute(T('onboarding-progress'), 'data-total')) === '6' && (await page.getAttribute(T('onboarding-progress'), 'data-at')) === '6');
  check('plan card: name, $2/month, 2 weeks free, cancel anytime', (await text(T('plan-card'))).includes('Two Cents plan') && (await text(T('plan-card-price'))) === '$2/month'
    && (await text(T('plan-card-detail'))) === '2 weeks free, then $2/month. Cancel anytime.' && (await text(T('plan-card'))).includes('2 weeks free'));
  check('test mode says so clearly', (await text(T('plan-card-test-note'))) === 'Test mode — no real charge or card needed. Trial ends after 14 days without a payment method.');
  check('own-key card and Add my key are offered without Not now or Skip; Start free trial is the primary button',
    (await text(T('plan-own-card'))).includes('Use my own AI key') && (await text(T('plan-start'))) === 'Start free trial'
    && (await page.locator(T('plan-skip')).count()) === 0 && (await page.locator(T('onboarding-skip')).count()) === 0
    && (await page.isVisible(T('plan-step-own-key'))));
  check('no card field and no link in the app (card data stays on Stripe)', (await page.locator(`${T('onboarding')} input`).count()) === 0 && (await page.locator(`${T('onboarding')} a, ${T('onboarding')} [href]`).count()) === 0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('no horizontal overflow on the plan step', overflow <= 0, String(overflow));
  await shot('plan-step');

  // Back returns to the tip; the step comes back.
  await page.click(T('onboarding-back'));
  check('Back from the plan returns to the glasses tip', (await text(T('onboarding-heading'))).includes('Ask from your glasses'));
  await page.click(T('onboarding-finish'));

  // ------------------------------------------------------------------ checkout and return
  await Promise.all([page.waitForURL(/checkout\.stripe\.com/), page.click(T('plan-start'))]);
  check('Start free trial: one checkout request carrying only the return url, then the redirect to Stripe', calls.checkout.length === 1
    && Object.keys(calls.checkout[0]).join() === 'returnUrl' && calls.checkout[0].returnUrl === `${origin}/` && page.url() === CHECKOUT_URL, JSON.stringify(calls.checkout));
  // No wait: the first run is saved BEFORE the redirect, so returning lands on the app straight away.
  await page.goto(app(`&billing=success&session_id=${SESSION}`));
  await page.waitForSelector(`${T('plan-notice')}:not([hidden])`);
  check('back from Stripe: confirm is called once with the session id', calls.confirm.length === 1 && JSON.stringify(calls.confirm[0]) === JSON.stringify({ sessionId: SESSION }));
  const notice = await text(T('plan-notice-text'));
  check('"Trial active until <date>" is shown', /^Trial active until Mar 1[45], 2027\.$/.test(notice), notice);
  check('the billing parameters are stripped from the address bar', !/billing=|session_id=/.test(page.url()), page.url());
  check('the first run is not shown again', (await page.getAttribute(T('phone-root'), 'data-first-run')) === 'false');
  await page.waitForTimeout(600);
  const doc = await readDoc(page);
  const saved = doc ? JSON.parse(doc.text).plan : null;
  check('the plan is in the encrypted document: handle, status, trial end', saved?.subscriptionId === SUB && saved.status === 'trialing' && saved.trialEnd === TRIAL_END, JSON.stringify(saved));
  check('no card data anywhere (document, storage, DOM)', doc !== null && !doc.text.includes(CARD) && !doc.raw.includes(SUB) && !(await page.content()).includes(CARD));
  await shot('trial-active');
  await page.click(T('plan-notice-dismiss'));
  check('the notice can be dismissed', await page.isHidden(T('plan-notice')));

  // ------------------------------------------------------------------ a failed confirmation is visible and recoverable
  server.confirmFailures = 1;
  const c0 = calls.confirm.length;
  await page.goto(app(`&billing=success&session_id=${SESSION}`));
  await page.waitForSelector(`${T('plan-notice')}:not([hidden])`);
  check('confirm failed once: the error shows on Home with a Check again button (not a pointer to a hidden one)',
    /could not confirm the trial yet/.test(await text(T('plan-notice-text'))) && (await page.isVisible(T('plan-notice-retry'))) && !/Settings/.test(await text(T('plan-notice-text'))));
  await page.click(T('plan-notice-retry'));
  await page.waitForFunction(() => /^Trial active until/.test(document.querySelector('[data-testid="plan-notice-text"]')?.textContent ?? ''));
  check('Check again retries the same session id and starts the trial', calls.confirm.length === c0 + 2 && calls.confirm.at(-1).sessionId === SESSION && (await page.isHidden(T('plan-notice-retry'))));
  await page.click(T('plan-notice-dismiss'));

  // ------------------------------------------------------------------ Settings > Plan
  await page.click(T('tab-settings'));
  check('Settings shows Plan with the trial summary', /^Trial until Mar 1[45], 2027$/.test(await text(T('plan-overview'))));
  await page.click(`${T('settings-plan')} > summary`);
  check('Plan: status, then-$2 line, test-mode line, Manage card, Cancel plan, Switch to my own key',
    /^Trial active until Mar 1[45], 2027$/.test(await text(T('plan-headline'))) && (await text(T('plan-detail'))) === 'Test trial ends without a payment method. No real charge.'
    && (await text(T('plan-test-note'))).startsWith('Test mode — no real charge') && (await text(T('plan-manage'))) === 'Manage card'
    && (await text(T('plan-cancel'))) === 'Cancel plan' && (await text(T('plan-own-key'))) === 'Switch to my own key' && (await page.isHidden(T('plan-settings-start'))));
  check('the old "coming soon" line is gone once billing is live', (await page.locator(T('plan-managed')).count()) === 0 || (await page.isHidden(T('plan-managed'))));
  await shot('settings-plan');

  await Promise.all([page.waitForURL(/billing\.stripe\.com/), page.click(T('plan-manage'))]);
  check('Manage card: portal request for the stored subscription, redirect to Stripe', calls.portal.length === 1 && calls.portal[0].subscriptionId === SUB && calls.portal[0].returnUrl === `${origin}/` && page.url() === PORTAL_URL);
  await page.goto(app('&billing=portal'));
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
  check('back from the portal: the query is stripped and the app is shown', !/billing=/.test(page.url()) && (await page.getAttribute(T('phone-root'), 'data-first-run')) === 'false');

  await page.click(T('tab-settings'));
  await page.click(`${T('settings-plan')} > summary`);
  await page.click(T('plan-cancel'));
  check('Cancel plan asks first, in plain words, and focuses the safe choice', (await page.isVisible(T('plan-cancel-panel'))) && /keeps working until the end/.test(await text(T('plan-cancel-panel'))) && (await focused('plan-cancel-keep')) && calls.cancel.length === 0);
  await page.click(T('plan-cancel-keep'));
  check('Keep my plan closes the question and sends nothing', (await page.isHidden(T('plan-cancel-panel'))) && calls.cancel.length === 0);
  await page.click(T('plan-cancel'));
  await page.click(T('plan-cancel-confirm'));
  await page.waitForFunction(() => /Canceled: you will not be charged/.test(document.querySelector('[data-testid="plan-detail"]')?.textContent ?? ''));
  check('Cancel plan: one request, then "Canceled: you will not be charged." and no second Cancel button', calls.cancel.length === 1 && calls.cancel[0].subscriptionId === SUB && (await page.isHidden(T('plan-cancel'))));
  check('the trial is still shown as active until its end', /^Trial active until/.test(await text(T('plan-headline'))));
  await page.reload();
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
  await page.click(T('tab-settings'));
  await page.click(`${T('settings-plan')} > summary`);
  check('a reload keeps the plan and its canceled state', /^Trial active until/.test(await text(T('plan-headline'))) && /Canceled/.test(await text(T('plan-detail'))));

  // Own key from Settings.
  await page.click(T('plan-own-key'));
  check('Switch to my own key opens the existing key input and focuses it', (await page.isVisible(T('byok-input'))) && (await focused('byok-input')));

  // ------------------------------------------------------------------ hosted AI (Demo mode: desktop only)
  server.cancelAtPeriodEnd = false;
  const demoUrl = `${origin}/`;
  await page.goto(demoUrl);
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
  const canDemo = await page.isVisible(T('check-button'));
  if (canDemo) {
    const n0 = calls.interpret.length;
    await page.fill(T('transcript-input'), 'coffee 4.50 euros');
    await page.click(T('check-button'));
    await page.waitForFunction(() => /dining/i.test(document.querySelector('[data-testid="verdict"]')?.textContent ?? ''));
    const h = calls.interpret.at(-1)?.headers ?? {};
    check('hosted AI: the interpret request carries x-two-cents-sub and no own key', calls.interpret.length === n0 + 1 && h['x-two-cents-sub'] === SUB && h['x-user-ai-key'] === undefined, JSON.stringify(Object.keys(h)));
    // The trial ends on the server: the next start-up reads it and no hosted request is made; the plan is offered once.
    server.status = 'canceled';
    const s0 = calls.status.length;
    await page.reload();
    await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
    await until(() => calls.status.length > s0); // start-up re-reads the plan from the server
    const n1 = calls.interpret.length;
    await page.fill(T('transcript-input'), 'coffee 4.50 euros');
    await page.click(T('check-button'));
    await page.waitForSelector(`${T('plan-notice')}:not([hidden])`);
    check('plan ended: no hosted request is made; the plan is mentioned once, in context', calls.interpret.length === n1 && /needs the plan or your own key/.test(await text(T('plan-notice-text'))));
    await page.click(T('plan-notice-dismiss'));
    await page.click(T('tab-settings'));
    await page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
    check('Settings > AI mode says the plan needs a trial (there is no on/off switch or "On this phone" mode)', /^Two Cents Plan · needs trial$/.test(await text(T('explain-overview'))) && (await page.locator(T('hosted-ai-toggle')).count()) === 0 && (await page.locator(T('explain-option-device')).count()) === 0, await text(T('explain-overview')));
    await page.click(T('tab-home'));
    await page.fill(T('transcript-input'), 'coffee 4.50 euros');
    await page.click(T('check-button'));
    await page.waitForTimeout(300);
    check('and it does not nag: dismissed, it stays away', await page.isHidden(T('plan-notice')) && calls.interpret.length === n1);
    server.status = 'trialing';
  }

  // ------------------------------------------------------------------ cancel return, inline own key, live mode, unavailable billing
  await wipe();
  server.status = 'trialing';
  await toPlanStep();
  await Promise.all([page.waitForURL(/checkout\.stripe\.com/), page.click(T('plan-start'))]);
  server.healthDelay = 900;
  await page.goto(app('&billing=cancel'));
  await page.waitForSelector(T('plan-loading'));
  check('?billing=cancel before /health answers: a short loading state, no half-drawn plan card', (await text(T('plan-loading'))).includes('Checking') && (await page.locator(T('plan-card')).count()) === 0 && (await page.locator(T('plan-start')).count()) === 0);
  await page.waitForSelector(T('plan-card'));
  server.healthDelay = 0;
  check('?billing=cancel: back on the plan step with a calm message, query stripped, no Skip/Not now', /nothing was charged/i.test(await text(T('plan-step-status'))) && !/billing=/.test(page.url()) && (await text(T('onboarding-heading'))) === 'How should Two Cents think?' && (await page.locator(T('plan-skip')).count()) === 0 && (await page.locator(T('onboarding-skip')).count()) === 0);
  check('progress is complete on the returned plan step', (await page.getAttribute(T('onboarding-progress'), 'data-at')) === '6');

  // Trying inline own key after cancel: invalid key blocked inline, valid key finishes and persists encrypted.
  await page.click(T('plan-step-own-key'));
  await page.waitForSelector(T('plan-byok-input'));
  check('Add my key opens inline provider picker and password key input (focused)', (await focused('plan-byok-input')) && (await page.isVisible(T('plan-byok-provider'))));
  await shot('plan-own-key-open');
  await page.fill(T('plan-byok-input'), 'not-a-key');
  await page.click(T('plan-byok-save'));
  check('invalid key is refused inline without finishing onboarding', /does not look like a valid OpenAI key/.test(await text(T('plan-byok-error'))) && (await page.getAttribute(T('onboarding'), 'data-step')) === 'plan');
  const TEST_KEY = 'sk-test-1234567890abcdef1234567890';
  await page.fill(T('plan-byok-input'), TEST_KEY);
  await page.click(T('plan-byok-save'));
  await page.waitForSelector(`${T('phone-root')}[data-first-run="false"]`);
  await page.waitForTimeout(450);
  const byokDoc = await readDoc(page);
  const byokParsed = byokDoc ? JSON.parse(byokDoc.text) : null;
  check('valid own key saves encrypted and finishes onboarding', byokParsed?.byok?.provider === 'openai' && byokParsed.byok.key === TEST_KEY && (await page.isVisible(T('home-safe'))));
  await page.click(T('tab-settings'));
  await page.click(`${T('settings-plan')} > summary`);
  check('after saving own key, Settings > Plan shows No plan and offers Start free trial', (await text(T('plan-headline'))) === 'No plan' && (await text(T('plan-settings-start'))) === 'Start free trial' && (await text(T('plan-overview'))) === 'Not started');
  await shot('settings-plan-not-started');
  // A checkout started from Settings and canceled returns to Settings > Plan, not to the first run.
  await Promise.all([page.waitForURL(/checkout\.stripe\.com/), page.click(T('plan-settings-start'))]);
  await page.goto(app('&billing=cancel'));
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
  await page.waitForSelector(T('plan-headline'), { state: 'visible' });
  check('?billing=cancel from Settings: back in Settings > Plan, no first run, query stripped',
    (await page.getAttribute(T('phone-root'), 'data-first-run')) === 'false' && (await page.getAttribute(T('phone-root'), 'data-tab')) !== 'home' && (await text(T('plan-headline'))) === 'No plan' && !/billing=/.test(page.url()));

  // Reopening Settings > Money source > Change with a saved own key lets the user continue cleanly.
  await page.click(T('tab-settings'));
  await page.click(`${T('settings-source')} > summary`);
  await page.click(T('onboarding-edit'));
  await page.click(T('onboarding-next'));
  await page.click(T('onboarding-finish'));
  await page.waitForSelector(`${T('onboarding')}[data-step="plan"]`);
  check('Change flow shows saved own key and allows continuing', /Key saved: OpenAI sk-…7890/.test(await text(T('plan-own-saved'))) && (await page.isVisible(T('plan-own-continue'))));
  await page.click(T('plan-own-continue'));
  await page.waitForSelector(`${T('phone-root')}[data-first-run="false"]`);

  // ------------------------------------------------------------------ live mode and billing unavailable
  server.mode = 'live';
  await wipe();
  await toPlanStep();
  check('live mode: the test-mode line is gone', (await page.locator(T('plan-card-test-note')).count()) === 0 && (await page.isHidden(T('plan-test-note'))));
  server.mode = 'test';
  server.configured = false;
  await wipe();
  await page.goto(app());
  await page.waitForSelector(T('onboarding'));
  await page.click(T('onboarding-start'));
  await page.click(T('onboarding-next')); // Home currency
  await page.click(T('onboarding-goal-skip')); // Goal
  await page.click(T('onboarding-limits-skip')); // Limits
  await page.click(T('onboarding-next')); // Money source
  check('billing unavailable: tip button still says Continue', (await text(T('onboarding-finish'))) === 'Continue');
  await page.click(T('onboarding-finish'));
  await page.waitForSelector(`${T('onboarding')}[data-step="plan"]`);
  await page.waitForSelector(T('plan-byok-input'));
  check('billing unavailable: lands on mandatory plan step with inline own-key form and no Skip',
    /billing server/i.test(await text(T('plan-loading-text'))) && (await page.locator(T('onboarding-skip')).count()) === 0 && (await page.locator(T('plan-skip')).count()) === 0);
  await page.fill(T('plan-byok-input'), TEST_KEY);
  await page.click(T('plan-byok-save'));
  await page.waitForSelector(`${T('phone-root')}[data-first-run="false"]`);
  await page.click(T('tab-settings'));
  check('…and Settings keeps the coming-soon plan line, with no Plan section', (await page.isHidden(T('section-plan'))) && /coming soon/.test(await text(T('plan-managed'))));
  server.configured = true;

  check('no request left the app except the faked Stripe pages', offOrigin.length === 0, JSON.stringify(offOrigin));
  if (failures.length) throw new Error(`billing actions failed: ${failures.join(' | ')}`);
}
