/**
 * Live browser actions for the ether.fi money source. No live ether.fi call is ever made:
 *  A. mock connector (Demo mode, ?etherfiMock=1): onboarding (Home currency -> Goal -> Limits ->
 *     Money source -> Which one? -> Connect -> tip, each step fitting 390x844) -> Home chip -> Settings
 *     (Refresh, Disconnect) -> About, light and dark at 390px, screenshots in /tmp/tc-etherfi-ui/.
 *  B. real connector against a fake same-origin server and a fake mcp.ether.fi (Playwright routes):
 *     register -> authorize redirect (PKCE/state checked) -> callback -> token -> balance; token never
 *     stored; wrong state rejected; non-EUR blocked; nothing sent to /v1/explain or /v1/stt.
 * v2 additions: card transactions fill Spending (totals, pending badge, non-spending, 'Not counted'),
 * the app stays signed in across a reload through the faked /v1/etherfi/refresh (refresh token kept
 * encrypted: AES-GCM envelope in localStorage, non-extractable key in IndexedDB), Disconnect clears it,
 * a balances-only grant keeps the balance, and with no IndexedDB the app runs from memory and says so.
 * Standalone: node etherfi.actions.mjs http://127.0.0.1:4173/  (PLAYWRIGHT_MODULE=...)
 * Or as a verify-local `--actions` module (desktop viewport only; throws on failure).
 */
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SHOTS = '/tmp/tc-etherfi-v2';
const CUR_SHOTS = '/tmp/tc-currency';
/** ECB-style rates for the faked /v1/fx/rates: 1 EUR = 1.25 USD = 0.85 GBP (fresh: published an hour ago). */
const fxBody = () => ({ base: 'EUR', asOfDate: new Date(Date.now() - 3600e3).toISOString().slice(0, 10), publishedAtIso: new Date(Date.now() - 3600e3).toISOString(), fetchedAtIso: new Date().toISOString(), rates: { EUR: '1', USD: '1.25', GBP: '0.85' } });
let baseUrl = 'http://127.0.0.1:4173/';
function loadPlaywright() {
  for (const c of [process.env.PLAYWRIGHT_MODULE, path.resolve(process.cwd(), 'node_modules/playwright'), path.resolve(process.cwd(), 'pocketcap/node_modules/playwright')].filter(Boolean)) {
    try {
      return createRequire(import.meta.url)(c);
    } catch {
      /* next */
    }
  }
  throw new Error('playwright not found; set PLAYWRIGHT_MODULE');
}
const T = (id) => `[data-testid="${id}"]`;
const root = () => baseUrl.split('#')[0].split('?')[0];
const TOKEN = 'tok_SECRET_0123456789abcdef';
const REFRESH = (n) => `refresh-secret-${n}-0123456789abcdef`;
const SCOPE = 'balances:read transactions:read';
const ENVELOPE = 'two-cents:app:v2';
const failures = [];
let checks = 0;
const check = (name, ok, detail = '') => {
  checks += 1;
  if (!ok) failures.push(`${name} ${detail}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` (${detail})`}`);
};

function watch(page) {
  const seen = { requests: [], errors: [] };
  page.on('request', (r) => seen.requests.push({ url: r.url(), method: r.method(), body: r.postData() ?? '' }));
  page.on('pageerror', (e) => seen.errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && !/status of 40[0-9]|Failed to load resource/.test(m.text()) && seen.errors.push(m.text()));
  return seen;
}
/** Decrypts the saved document inside the page with the non-extractable key (never exports it). */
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
    return JSON.parse(new TextDecoder().decode(plain));
  }, ENVELOPE);
}
const keyInfo = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const open = indexedDB.open('two-cents', 1);
        open.onerror = () => resolve(null);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('keys')) return resolve({ store: false });
          const get = db.transaction('keys').objectStore('keys').get('app-key');
          get.onsuccess = () => resolve(get.result ? { store: true, extractable: get.result.extractable, algorithm: get.result.algorithm.name, length: get.result.algorithm.length } : { store: true, none: true });
          get.onerror = () => resolve(null);
        };
      }),
  );
const noModelCalls = (seen) => !seen.requests.some((r) => /\/v1\/(explain|stt)/.test(r.url));
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const step = (page) => page.getAttribute(T('onboarding'), 'data-step');
const focusedOn = (page, id) => page.evaluate((s) => document.activeElement === document.querySelector(s), T(id));
/** The current first-run step fits the 390x844 screen: no scrolling, its primary button on screen. */
const fits = (page) =>
  page.evaluate(() => {
    const ob = document.querySelector('[data-testid="onboarding"]');
    const b = ob.querySelector('.ob-foot button.primary')?.getBoundingClientRect();
    // In Demo mode the app scrolls inside the phone frame; on its own, the page scrolls.
    const box = ob.closest('.phone-screen');
    const fitsBox = box ? box.scrollHeight <= box.clientHeight + 1 && !!b && b.bottom <= box.getBoundingClientRect().bottom + 0.5 : document.scrollingElement.scrollHeight <= innerHeight && !!b && b.bottom <= innerHeight + 0.5;
    return fitsBox;
  });

// ------------------------------------------------------------------ A. mock connector
async function mockFlow(browser, scheme) {
  const label = `mock/${scheme}`;
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: scheme });
  const page = await ctx.newPage();
  const seen = watch(page);
  const c = (n, ok, d) => check(`${label}: ${n}`, ok, d);
  const txt = async (s) => ((await page.textContent(s)) ?? '').trim();
  const shot = async (name) => {
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOTS, `${scheme}-${name}.png`) });
  };
  // The labelled sample account exists only in Demo mode; then show the phone app on its own (as the
  // Even app shows it), so each step is measured on the full 390x844 screen.
  await page.goto(`${root()}?etherfiMock=1#/demo`);
  await page.waitForSelector(T('onboarding'));
  await page.evaluate(() => (location.hash = '#/app'));
  await page.waitForFunction(() => document.body.dataset.mode === 'app');
  await page.tap(T('onboarding-start'));
  c('Home currency step: EUR, USD and GBP, EUR selected', (await step(page)) === 'currency' && (await page.locator('input[data-testid^="currency-"]').count()) === 3 && (await page.isChecked(T('currency-EUR'))) && !(await page.isChecked(T('currency-USD'))));
  c('Home currency has no first-run Reset note', (await page.locator(T('currency-note')).count()) === 0);
  c('Home currency fits 390x844', await fits(page));
  fs.mkdirSync(CUR_SHOTS, { recursive: true });
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(CUR_SHOTS, `${scheme}-onboarding-currency-picker.png`) });
  await page.tap(T('onboarding-next'));
  c('Goal fits 390x844', (await step(page)) === 'goal' && (await fits(page)));
  await page.tap(T('onboarding-next'));
  c('Limits fits 390x844', (await step(page)) === 'limits' && (await fits(page)));
  await page.tap(T('onboarding-next'));
  c('Sample data stays first and recommended', (await step(page)) === 'source' && (await page.isChecked(T('source-demo'))) && /Recommended/.test(await txt(`label:has(${T('source-demo')})`)));
  const ob = (id) => page.locator(`${T('onboarding')} ${T(id)}`).count();
  c('Money source asks only for the source: no Robinhood row, no currency group, no ether.fi panel', (await ob('source-robinhood')) === 0 && (await ob('currency-picker')) === 0 && (await ob('etherfi-panel')) === 0);
  c('Money source fits 390x844', await fits(page));
  await shot('01-source-default');
  await page.tap(T('source-exchange'));
  await page.tap(T('onboarding-next'));
  c('ether.fi is an enabled option on the "Which one?" step', (await step(page)) === 'provider' && !(await page.isDisabled(T('provider-etherfi'))) && /^ether\.fi/.test(await txt(`label:has(${T('provider-etherfi')})`)));
  c('sample account is labelled as a sample', /Sample account/.test(await txt(`label:has(${T('provider-etherfi')})`)));
  await page.tap(T('provider-etherfi'));
  c('ether.fi path shows 8 steps', (await page.getAttribute(T('onboarding-progress'), 'data-total')) === '8');
  await page.tap(T('onboarding-next'));
  c('Connect step: heading focused, step 6 of 8', (await step(page)) === 'connect' && (await focusedOn(page, 'onboarding-heading')) && (await page.getAttribute(T('onboarding-progress'), 'data-at')) === '6');
  c('Connect: what it reads, three short steps, 90-day note, sample note', /reads your ether\.fi balance/.test(await txt(T('etherfi-reads'))) && (await page.locator(`${T('etherfi-guide')} li`).count()) === 3 && /read-only Balances/.test(await txt(T('etherfi-guide'))) && /^Stays connected on this phone for up to 90 days\. Disconnect any time here or in ether\.fi > Settings > AI connections\.$/.test(await txt(T('etherfi-signin-note'))) && /not your money/.test(await txt(T('etherfi-sample-note'))));
  c('Continue is not offered until connected: Connect is the one primary button', (await ob('onboarding-next')) === 0 && (await page.locator(`${T('onboarding')} .ob-foot ${T('etherfi-connect')}`).count()) === 1 && (await ob('currency-picker')) === 0);
  c('Connect fits 390x844', await fits(page));
  await shot('02-connect');
  await page.tap(T('etherfi-connect'));
  await page.waitForFunction(() => /Connected/.test(document.querySelector('[data-testid="etherfi-status"]')?.textContent ?? ''));
  c('connected status shows an update time and the sample account', /Connected to the sample account · Updated \d/.test(await txt(T('etherfi-status'))));
  c('a clear Connected state with Continue (focus moved to it)', /ether\.fi is connected/.test(await txt(T('onboarding-heading'))) && (await ob('etherfi-connect')) === 0 && (await focusedOn(page, 'onboarding-next')));
  c('no overflow at 390; connected step fits', (await overflow(page)) <= 0 && (await fits(page)), String(await overflow(page)));
  await shot('03-connected');
  await page.tap(T('onboarding-next'));
  c('glasses tip fits 390x844', (await step(page)) === 'tip' && (await fits(page)));
  await page.tap(T('onboarding-finish'));
  await page.waitForSelector(`${T('onboarding')}[data-step="plan"]`);
  await page.fill(T('plan-byok-input'), 'sk-test-1234567890abcdef1234567890');
  await page.tap(T('plan-byok-save'));
  await page.waitForSelector(`${T('phone-root')}[data-first-run="false"]`);
  await page.evaluate(() => (location.hash = '#/app'));
  await page.waitForSelector(T('home-safe'));
  const chip = await page.textContent(T('home-scope'));
  c('Home chip says it is the sample ether.fi account (short, one line)', /^Sample · ether\.fi$/.test((chip ?? '').trim()), chip ?? '');
  const safe = await txt(T('home-safe'));
  c('Home safe-to-spend reflects the balance (not the sample month)', /€/.test(safe) && !/Sample data/.test(chip ?? ''), safe);
  await shot('04-home');
  await page.tap(T('tab-spending'));
  c('sample card list shows a pending badge and a non-spending row', (await page.locator(`${T('card-transactions')} li[data-kind="pending"] .pc-tag`).count()) === 1 && /Not spending/.test(await txt(T('card-transactions'))));
  c('sample unknown type is listed under Not counted with its raw type', /adjustment/.test(await txt(T('card-not-counted'))));
  await shot('04b-spending');
  await page.tap(T('tab-home'));
  await page.tap(T('home-scope'));
  c('the chip sheet says where the balance comes from and when', /sample ether\.fi account, updated \d/.test(await txt(T('data-status-lines'))) && /never saved/.test(await txt(T('data-status-lines'))));
  await page.tap(T('data-status-close'));
  await page.tap(T('tab-settings'));
  await page.tap(`${T('settings-source')} > summary`);
  c('Settings > Money source: "Sample ether.fi account · Updated <time>"', /Sample ether\.fi account · Updated \d/.test(await txt(T('onboarding-summary'))) && /Sample ether\.fi · Updated/.test(await txt(T('source-overview'))));
  c('Refresh and Disconnect are there', (await page.isVisible(T('etherfi-refresh'))) && (await page.isVisible(T('etherfi-disconnect'))));
  await shot('05-settings-source');
  await page.tap(T('etherfi-refresh'));
  await page.waitForSelector(`${T('etherfi-refresh')}:not([disabled])`);
  c('Refresh keeps it connected', /Updated \d/.test(await txt(T('onboarding-summary'))));
  await page.tap(`${T('limitations')} > summary`).catch(() => {});
  const about = await page.evaluate(() => document.querySelector('[data-testid="about-lines"]')?.textContent ?? '');
  c('About this data separates real from sample', /sample ether\.fi account/.test(about) && /Bills, payday, goals and limits are still a sample/.test(about) && /never saved/.test(about) && /Keys and account identifiers never go to an AI/.test(about), about);
  await page.evaluate(() => document.querySelector('[data-testid="about-lines"]')?.scrollIntoView());
  await shot('06-about');
  // Relaunch: the ether.fi choice is remembered, the balance is not: Money source asks to reconnect.
  await page.waitForTimeout(450);
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  c('only the one encrypted v2 key is stored, without the balance', Object.keys(JSON.parse(kept)).join() === ENVELOPE && !/ownCents|fetchedAt|liveBank|totalBalance|Sample Market|spend/.test(kept));
  // (The labelled sample account exists only in Demo mode, so relaunch there.)
  await page.evaluate(() => (location.hash = '#/demo'));
  await page.reload();
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
  c('relaunch: no first run, back to sample data until reconnected', (await page.getAttribute(T('phone-root'), 'data-first-run')) === 'false' && /^Sample data$/.test(((await page.textContent(T('home-scope'))) ?? '').trim()));
  c('relaunch: nothing was kept for the sample account', (await readDoc(page))?.connection === null);
  await page.tap(T('tab-settings'));
  await page.tap(`${T('settings-source')} > summary`);
  c('relaunch: Money source offers Reconnect', /Sample data for now: ether\.fi isn’t connected/.test(await txt(T('onboarding-summary'))) && (await page.isVisible(T('etherfi-reconnect'))));
  await shot('05b-reconnect');
  await page.tap(T('etherfi-reconnect'));
  await page.waitForFunction(() => /Updated \d/.test(document.querySelector('[data-testid="onboarding-summary"]')?.textContent ?? ''));
  c('Reconnect brings the balance back', /^Sample · ether\.fi$/.test(((await page.textContent(T('home-scope'))) ?? '').trim()));
  await page.tap(T('etherfi-disconnect'));
  c('Settings says the home currency needs Reset app data to change', /Home currency: EUR\. To change it, use Reset app data in Settings\./.test(await txt(T('home-currency-note'))));
  c('Disconnect returns to sample data', /Sample data/.test(await txt(T('onboarding-summary'))) && /^Sample data$/.test(((await page.textContent(T('home-scope'))) ?? '').trim()));
  c('no overflow in settings', (await overflow(page)) <= 0);
  c('mock flow makes no /v1 or off-origin request', !seen.requests.some((r) => /\/v1\//.test(r.url) || new URL(r.url).origin !== new URL(baseUrl).origin));
  await page.waitForTimeout(450);
  const stored = await page.evaluate(() => [Object.keys(localStorage), JSON.stringify({ ...sessionStorage })]);
  c('nothing but the one app key is stored; no session storage', JSON.stringify(stored[0]) === `["${ENVELOPE}"]` && stored[1] === '{}', JSON.stringify(stored));
  c('Disconnect is remembered as sample data', (await readDoc(page))?.app?.onboarding?.source === 'demo');
  c('no console/page errors', seen.errors.length === 0, seen.errors.join(' | '));
  await ctx.close();
}

// ------------------------------------------------------------------ B. real connector, fake servers
const MONTH = new Date().toISOString().slice(0, 7);
const when = (day) => `${MONTH}-${day}T10:00:00Z`;
/** Card activity of the budget month: completed, settled, pending, a top-up and an unknown type. */
const TRANSACTIONS = [
  { id: 'tx-1', date: when('01'), type: 'spend', direction: 'outflow', status: 'completed', amount: '25.00', currency: 'EUR', merchant: 'Corner Market', category: 'groceries' },
  { id: 'tx-2', date: when('01'), type: 'spend', direction: 'outflow', status: 'settled', amount: '10.50', currency: 'USDC', localAmount: '10.50', localCurrency: 'EUR', merchant: 'Pasta Place', category: 'food_dining' },
  { id: 'tx-3', date: when('01'), type: 'spend', direction: 'outflow', status: 'pending', amount: '40.00', currency: 'EUR', merchant: 'Pending Shop', category: 'retail' },
  { id: 'tx-4', date: when('01'), type: 'top_up', direction: 'inflow', status: 'completed', amount: '100.00', currency: 'EUR', merchant: 'Card top-up', category: null },
  { id: 'tx-5', date: when('01'), type: 'mystery_adjustment', direction: 'outflow', status: 'completed', amount: '7.77', currency: 'EUR', merchant: 'Odd Thing', category: 'retail' },
  { id: 'tx-6', date: when('01'), type: 'spend', direction: 'outflow', status: 'completed', amount: '5.00', currency: 'EUR', merchant: 'Kiosk', category: null },
];

async function realFlow(browser, { currency = 'EUR', home = 'EUR', tamperState = false, balancesOnly = false, scheme = 'light', noIndexedDb = false } = {}) {
  const label = `real/${scheme}${currency !== 'EUR' ? `/${currency}` : ''}${home !== 'EUR' ? `->${home}` : ''}${tamperState ? '/bad-state' : ''}${balancesOnly ? '/balances-only' : ''}${noIndexedDb ? '/no-indexeddb' : ''}`;
  const shotTag = `${scheme}${balancesOnly ? '-balances-only' : ''}${currency !== 'EUR' ? `-${currency}` : ''}`;
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: scheme });
  if (noIndexedDb) await ctx.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true }));
  const page = await ctx.newPage();
  const seen = watch(page);
  const c = (n, ok, d) => check(`${label}: ${n}`, ok, d);
  const txt = async (s) => ((await page.textContent(s)) ?? '').trim();
  const shot = async (name) => {
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOTS, `${shotTag}-${name}.png`) });
  };
  const origin = new URL(baseUrl).origin;
  const log = { authorize: null, tokenBody: null, balanceAuth: null, registerBody: null, refresh: [], txBodies: [], txAuth: [], registers: 0, fx: 0 };
  let rotation = 0;
  const j = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(`${origin}/health`, (r) => j(r, 200, { ok: true }));
  await page.route(`${origin}/v1/fx/rates`, (r) => ((log.fx += 1), j(r, 200, fxBody())));
  await page.route(`${origin}/v1/etherfi/register`, (r) => ((log.registers += 1), (log.registerBody = r.request().postDataJSON()), j(r, 200, { clientId: 'client-1' })));
  await page.route(`${origin}/v1/etherfi/token`, (r) => ((log.tokenBody = r.request().postDataJSON()), j(r, 200, { accessToken: TOKEN, expiresIn: 3600, refreshToken: REFRESH(1), scope: balancesOnly ? 'balances:read' : SCOPE })));
  await page.route(`${origin}/v1/etherfi/refresh`, (r) => {
    const body = r.request().postDataJSON();
    log.refresh.push(body);
    rotation += 1;
    if (body.refreshToken === 'revoked') return j(r, 401, { error: 'token_rejected' });
    return j(r, 200, { accessToken: `${TOKEN}-r${rotation}`, expiresIn: 3600, refreshToken: REFRESH(1 + rotation), scope: balancesOnly ? 'balances:read' : SCOPE });
  });
  await page.route(`${origin}/v1/etherfi/balance`, (r) => {
    log.balanceAuth = r.request().headers().authorization;
    return j(r, 200, { hasVault: true, currency, totalBalance: '1234.56', availableBalance: '1734.56', creditLimit: '700.00', borrowed: '200.00', tradingPositionsIncluded: false, fetchedAt: new Date().toISOString() });
  });
  await page.route(`${origin}/v1/etherfi/transactions`, (r) => {
    log.txBodies.push(r.request().postDataJSON());
    log.txAuth.push(r.request().headers().authorization);
    if (balancesOnly) return j(r, 403, { error: 'scope_not_allowed' });
    return j(r, 200, { transactions: TRANSACTIONS, nextPage: null, incomplete: false, fetchedAt: new Date().toISOString() });
  });
  await page.route('https://mcp.ether.fi/**', (r) => {
    const u = new URL(r.request().url());
    log.authorize = Object.fromEntries(u.searchParams);
    const state = tamperState ? 'tampered-state-value-0123456789' : u.searchParams.get('state');
    return r.fulfill({ status: 302, headers: { location: `${origin}/?etherfi=callback&code=CODE123&state=${state}` }, body: '' });
  });
  await page.goto(`${root()}?demo=0`);
  await page.waitForSelector(T('onboarding'));
  await page.tap(T('onboarding-start'));
  if (currency === 'USD' && home === 'EUR') {
    // Explicitly picking EUR on Home currency keeps EUR after the OAuth redirect even when ether.fi reports USD.
    await page.tap(T('currency-EUR'));
  }
  await page.tap(T('onboarding-next'));
  await page.tap(T('onboarding-next'));
  await page.tap(T('onboarding-next'));
  await page.tap(T('source-exchange'));
  await page.tap(T('onboarding-next'));
  await page.waitForFunction(() => !document.querySelector('[data-testid="provider-etherfi"]')?.disabled);
  c('enabled once /health answers', !(await page.isDisabled(T('provider-etherfi'))));
  c('real connector is not labelled as a sample', !/Sample account/.test(await txt(`label:has(${T('provider-etherfi')})`)));
  await page.tap(T('provider-etherfi'));
  await page.tap(T('onboarding-next'));
  // Connect leaves for ether.fi from this step; wait for the redirect back before looking again.
  const back = page.waitForURL(/etherfi=callback/, { waitUntil: 'commit', timeout: 10000 });
  await page.tap(T('etherfi-connect'));
  await back;
  await page.waitForSelector(`${T('onboarding')}[data-step="connect"]`);
  await page.waitForFunction(() => /etherfi=callback/.test(location.search) === false && (document.querySelector('[data-testid="etherfi-status"]')?.textContent ?? '').length > 0, null, { timeout: 10000 });
  const a = log.authorize ?? {};
  c('the OAuth redirect returns into the same Connect step', (await step(page)) === 'connect');
  c('authorize URL: S256, read-only scopes, resource, state, redirect', a.code_challenge_method === 'S256' && a.scope === SCOPE && a.resource === 'https://mcp.ether.fi/mcp' && a.response_type === 'code' && a.client_id === 'client-1' && a.redirect_uri === `${origin}/?etherfi=callback` && (a.state ?? '').length >= 16, JSON.stringify(a));
  if (tamperState) {
    c('wrong state: nothing connected, token endpoint never called', log.tokenBody === null && /did not start here or has expired/.test(await txt(T('etherfi-error'))));
  } else {
    const challenge = crypto.createHash('sha256').update(log.tokenBody?.codeVerifier ?? '').digest('base64url');
    c('token exchange sends the verifier that matches the challenge', challenge === a.code_challenge && log.tokenBody.code === 'CODE123' && log.tokenBody.clientId === 'client-1', JSON.stringify(log.tokenBody));
    if (currency === 'EUR' || (currency === 'USD' && home === 'EUR')) {
      c('balance call carries the token in the Authorization header', log.balanceAuth === `Bearer ${TOKEN}`);
      c('returns to the Connect step connected', /Connected · Updated \d/.test(await txt(T('etherfi-status'))) && !/sample/i.test(await txt(T('etherfi-status'))));
      c('Connect says it stays connected for up to 90 days', /^Stays connected on this phone for up to 90 days\. Disconnect any time here or in ether\.fi > Settings > AI connections\.$/.test(await txt(T('etherfi-signin-note'))));
      c('connected: Continue replaces Connect', (await page.isVisible(T('onboarding-next'))) && (await page.locator(T('etherfi-connect')).count()) === 0);
      if (currency === 'USD') {
        await page.waitForTimeout(400);
        c('USD account with EUR chosen: kept EUR and fetched the ECB rates once', log.fx >= 1, `fx=${log.fx}`);
      } else {
        c('EUR account, EUR home: no exchange rate is ever requested', log.fx === 0, `fx=${log.fx}`);
      }
      await page.tap(T('onboarding-next'));
      c('Continue goes to glasses tip', (await step(page)) === 'tip');
      await page.tap(T('onboarding-back'));
      c('…and it is still connected (Back to Connect)', (await step(page)) === 'connect' && /Connected · Updated \d/.test(await txt(T('etherfi-status'))));
      await page.tap(T('onboarding-next'));
      await page.tap(T('onboarding-finish'));
      await page.waitForSelector(`${T('onboarding')}[data-step="plan"]`);
      await page.fill(T('plan-byok-input'), 'sk-test-1234567890abcdef1234567890');
      await page.tap(T('plan-byok-save'));
      await page.waitForSelector(`${T('phone-root')}[data-first-run="false"]`);
      await page.evaluate(() => (location.hash = '#/app')); // the phone app on its own, as the Even app shows it
      await page.waitForSelector(T('home-safe'));
      const wantChip = /^Live · ether\.fi$/;
      await page.waitForFunction((src) => new RegExp(src).test((document.querySelector('.pc-scope')?.textContent ?? '').trim()), wantChip.source);
      c(`Home chip: ${wantChip.source}`, wantChip.test(((await page.textContent(T('home-scope'))) ?? '').trim()));
      const weekCoverage = await txt(T('home-week-coverage'));
      c('Home week uses the connected source, never sample expenses', !/€350|€15/.test(await txt(T('home-week'))) && (balancesOnly ? weekCoverage === 'Logged cash only' : weekCoverage === '' || weekCoverage === 'Card data incomplete'), weekCoverage);
      await shot('home');
      if (currency === 'USD') {
        const note = await txt(T('home-converted'));
        c('Home shows the one quiet converted line with the ECB date and the 2% margin', /^≈ converted from USD at the ECB rate of \d{4}-\d{2}-\d{2}, with a 2% safety margin$/.test(note), note);
        c('converted Home figure is in euros', /^€/.test(await txt(T('home-safe'))) && !/\$/.test(await txt(T('home-safe'))), await txt(T('home-safe')));
        fs.mkdirSync(CUR_SHOTS, { recursive: true });
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.waitForTimeout(150);
        await page.screenshot({ path: path.join(CUR_SHOTS, `${scheme}-home-converted-balance.png`) });
      } else {
        c('no converted line when nothing was converted', !(await page.isVisible(T('home-converted'))));
      }
      // ---- Spending > Month with the live card transactions
      await page.tap(T('tab-spending'));
      if (balancesOnly) {
        c('balances-only grant: "Card spending not shared. Reconnect to include it."', (await txt(T('card-note'))) === 'Card spending not shared. Reconnect to include it.');
        c('balances-only grant: no transactions list, balance stays live', !(await page.isVisible(T('card-block'))) && /^Live · ether\.fi$/.test(((await page.textContent(T('home-scope'))) ?? '').trim()));
        await shot('spending');
      } else {
        const req = log.txBodies[0] ?? {};
        c('transactions requested for the budget month with the bearer token', req.from === `${MONTH}-01T00:00:00Z` && /^\d{4}-\d{2}-\d{2}T23:59:59Z$/.test(req.to) && Object.keys(req).sort().join() === 'from,to' && log.txAuth[0] === `Bearer ${TOKEN}`, JSON.stringify(req));
        c('total counts only completed and settled card spend (€40.50)', /^Spent €40\.50 so far\.$/.test(await txt(T('summary-total'))), await txt(T('summary-total')));
        c('per-category totals: groceries, dining and other', /€25\.00/.test(await txt(T('summary-groceries'))) && /€10\.50/.test(await txt(T('summary-dining'))) && /€5\.00/.test(await txt(T('summary-other'))), await txt(T('summary')));
        c('categories without spend this month show €0.00 (sample numbers are gone)', /€0\.00/.test(await txt(T('summary-discretionary'))) && !/€80\.00/.test(await txt(T('summary'))));
        const list = await txt(T('card-transactions'));
        c('list shows merchant, date, amount and category', /Corner Market/.test(list) && /€25\.00/.test(list) && /1 \w{3} · Groceries/.test(list) && /Pasta Place/.test(list));
        c('pending item is shown with a Pending badge and is not in the totals', (await txt(`${T('card-tx-tx-3')} .pc-tag`)) === 'Pending' && /Pending Shop/.test(list) && !/€40\.00/.test(await txt(T('summary'))));
        c('top-up is shown as non-spending', (await txt(`${T('card-tx-tx-4')} .pc-tag`)) === 'Not spending' && /top_up/.test(await txt(T('card-tx-tx-4'))));
        const nc = await txt(T('card-not-counted'));
        c('"Not counted" lists the unknown type with its raw type, and only that', /Odd Thing/.test(nc) && /mystery_adjustment/.test(nc) && (await page.locator(`${T('card-not-counted')} li`).count()) === 1, nc);
        c('footnote says pending is not counted', /€40\.00 pending is not counted until it completes\./.test(await txt(T('card-foot'))));
        c('no overflow in Spending', (await overflow(page)) <= 0, String(await overflow(page)));
        await page.evaluate(() => document.querySelector('[data-testid="section-summary"]')?.scrollIntoView());
        await shot('spending');
        await page.evaluate(() => document.querySelector('[data-testid="card-not-counted"]')?.scrollIntoView({ block: 'center' }));
        await shot('spending-not-counted');
      }
      await page.tap(T('tab-settings'));
      await page.tap(`${T('settings-source')} > summary`);
      if (currency === 'USD') {
        // own money first: (1234.56 - 200.00) USD = 1034.56, then x 1 EUR / 1.25 USD x 0.98, rounded down = 811.09 EUR
        c('converted bank balance: floor((1234.56 - 200.00) / 1.25 x 0.98) = 811.09', (await page.inputValue(T('profile-bank'))) === '811.09', await page.inputValue(T('profile-bank')));
      }
      c('Settings: "ether.fi · Updated <time>"', /^ether\.fi · Updated \d/.test(await txt(T('onboarding-summary'))));
      c('Settings > Money source: stays-connected copy, no "sign in again"', /^Stays connected on this phone for up to 90 days\./.test(await txt(T('etherfi-signin-note'))) && !/sign in again next time/.test(await txt(T('money-source'))));
      await page.evaluate(() => document.querySelector('[data-testid="money-source"]')?.scrollIntoView());
      await shot('settings-source');
      await page.tap(`${T('limitations')} > summary`).catch(() => {});
      const about = await page.evaluate(() => document.querySelector('[data-testid="about-lines"]')?.textContent ?? '');
      c('About: real balance, sample bills and goals, encrypted line', /balance minus what you’ve borrowed/.test(about) && /Bills, payday, goals and limits are still a sample/.test(about) && about.includes('Saved on this phone, encrypted with a key that stays on this phone.') && !/Couldn't save/.test(about), about);
      if (!balancesOnly) c('About: card spending described', /Card spending is this month’s ether\.fi card activity/.test(about) && /unrecognised is listed as not counted/.test(about));
      await page.evaluate(() => document.querySelector('[data-testid="about-lines"]')?.scrollIntoView());
      await shot('about');
      c('header pill is one short line and About still describes the live balance and card spending', balancesOnly || /Live balance and card spending · ether\.fi/.test(await txt(T('about-overview'))));

      // ---- encrypted at rest, and the sign-in is kept
      await page.waitForTimeout(500);
      const store = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
      c('storage: one v2 envelope; no refresh token, merchant, amount or balance in the clear', Object.keys(JSON.parse(store)[0]).join() === ENVELOPE && !store.includes(REFRESH(1)) && !/Corner Market|Pasta Place|25\.00|1234\.56|client-1|refreshToken/.test(store), store.length > 400 ? `${store.length} chars` : store);
      const info = await keyInfo(page);
      c('key: AES-GCM 256 in IndexedDB, non-extractable', info?.extractable === false && info.algorithm === 'AES-GCM' && info.length === 256, JSON.stringify(info));
      const env = JSON.parse(JSON.parse(store)[0][ENVELOPE]);
      c('envelope is {v, iv, ct} with a 12-byte IV', Object.keys(env).sort().join() === 'ct,iv,v' && env.v === 2 && Buffer.from(env.iv, 'base64').length === 12);
      const doc = await readDoc(page);
      c('decrypted connection holds exactly the four fields and nothing from the money reads', Object.keys(doc.connection ?? {}).sort().join() === 'clientId,connectedAt,refreshToken,scope' && doc.connection.refreshToken === REFRESH(1) && !/ownCents|Corner|"transactions|accessToken|1234\.56/.test(JSON.stringify(doc)), JSON.stringify(Object.keys(doc.connection ?? {})));

      // ---- stay signed in: a reload resumes through /refresh, no new OAuth sign-in
      const registersBefore = log.registers;
      await page.reload();
      await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
      await page.waitForFunction((src) => new RegExp(src).test((document.querySelector('.pc-scope')?.textContent ?? '').trim()), wantChip.source, { timeout: 10000 });
      c('reload: refreshed with the stored token, no new sign-in', log.refresh.length === 1 && log.refresh[0].refreshToken === REFRESH(1) && log.refresh[0].clientId === 'client-1' && log.registers === registersBefore && Object.keys(log.refresh[0]).sort().join() === 'clientId,redirectUri,refreshToken', JSON.stringify(log.refresh));
      c('reload: still on the live balance, first run not shown', (await page.getAttribute(T('phone-root'), 'data-first-run')) === 'false' && wantChip.test(((await page.textContent(T('home-scope'))) ?? '').trim()));
      c('reload: the balance call used the renewed access token', log.balanceAuth === `Bearer ${TOKEN}-r1`, String(log.balanceAuth));
      if (!balancesOnly) {
        await page.tap(T('tab-spending'));
        c('reload: card totals are back (re-fetched, never stored)', /^Spent €40\.50 so far\.$/.test(await txt(T('summary-total'))) && /mystery_adjustment/.test(await txt(T('card-not-counted'))));
      }
      await page.waitForTimeout(500);
      c('reload: the rotated refresh token replaced the old one, encrypted', (await readDoc(page)).connection?.refreshToken === REFRESH(2));
      // ---- Refresh re-fetches the transactions
      const txBefore = log.txBodies.length;
      await page.tap(T('tab-settings'));
      await page.tap(`${T('settings-source')} > summary`).catch(() => {});
      if (!(await page.isVisible(T('etherfi-refresh')))) await page.tap(`${T('settings-source')} > summary`);
      await page.tap(T('etherfi-refresh'));
      await page.waitForTimeout(600);
      c('Refresh fetches the transactions again (a balances-only grant asks for none)', log.txBodies.length === txBefore + (balancesOnly ? 0 : 1), `${log.txBodies.length} vs ${txBefore}`);

      // ---- Disconnect clears it
      await page.tap(T('etherfi-disconnect'));
      await page.waitForTimeout(500);
      c('Disconnect: sample data again, card list gone', /^Sample data$/.test(((await page.textContent(T('home-scope'))) ?? '').trim()));
      await page.tap(T('tab-spending'));
      c('Disconnect: the Spending tab is back to the sample month', !(await page.isVisible(T('card-block'))) && !/Corner Market/.test(await page.innerText(T('section-summary'))));
      c('Disconnect: the stored connection is deleted', (await readDoc(page)).connection === null);
      const refreshesBefore = log.refresh.length;
      await page.reload();
      await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
      await page.waitForTimeout(500);
      c('after Disconnect a reload does not sign in again', log.refresh.length === refreshesBefore && /^Sample data$/.test(((await page.textContent(T('home-scope'))) ?? '').trim()));
    } else {
      c('an unsupported currency (DAI) is blocked with a clear message, no conversion', /reports balances in DAI/.test(await txt(T('etherfi-error'))) && /EUR, USD, GBP, USDC and USDT/.test(await txt(T('etherfi-error'))) && !(await page.isVisible(T('etherfi-refresh'))));
      c('unsupported currency: no transactions and no exchange rate were requested', log.txBodies.length === 0 && log.fx === 0);
      await shot('currency-blocked');
    }
  }
  c('callback parameters are gone from the address bar', !/code=|state=|etherfi=/.test(page.url()), page.url());
  await page.waitForTimeout(450);
  const store = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
  c('token, verifier and balance are in no storage or cookie', !store.includes(TOKEN) && !store.includes(log.tokenBody?.codeVerifier ?? 'no-verifier') && !store.includes('CODE123') && !/1234\.56|1034\.56|103456|811\.09|81109|ownCents|fetchedAt/.test(store), store.length > 400 ? `${store.length} chars` : store);
  c('balance and transactions never sent to /v1/explain or /v1/stt', noModelCalls(seen) && !seen.requests.some((r) => /\/v1\/(explain|stt)/.test(r.url) || /Corner Market|Pasta Place/.test(r.body)));
  c('no console/page errors', seen.errors.length === 0, seen.errors.join(' | '));
  await ctx.close();
}

/** A USD ether.fi account with a USD home currency: no balance conversion, "$" everywhere, spend in other currencies converted. */
async function usdHomeFlow(browser, scheme) {
  const label = `usd-home/${scheme}`;
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: scheme });
  const page = await ctx.newPage();
  const seen = watch(page);
  const c = (n, ok, d) => check(`${label}: ${n}`, ok, d);
  const txt = async (s) => ((await page.textContent(s)) ?? '').trim();
  fs.mkdirSync(CUR_SHOTS, { recursive: true });
  const shot = async (name) => {
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(CUR_SHOTS, `${scheme}-${name}.png`) });
  };
  const origin = new URL(baseUrl).origin;
  let fx = 0;
  const j = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(`${origin}/health`, (r) => j(r, 200, { ok: true }));
  await page.route(`${origin}/v1/fx/rates`, (r) => ((fx += 1), j(r, 200, fxBody())));
  await page.route(`${origin}/v1/etherfi/register`, (r) => j(r, 200, { clientId: 'client-1' }));
  await page.route(`${origin}/v1/etherfi/token`, (r) => j(r, 200, { accessToken: TOKEN, expiresIn: 3600, refreshToken: REFRESH(1), scope: SCOPE }));
  await page.route(`${origin}/v1/etherfi/refresh`, (r) => j(r, 200, { accessToken: TOKEN, expiresIn: 3600, refreshToken: REFRESH(2), scope: SCOPE }));
  await page.route(`${origin}/v1/etherfi/balance`, (r) => j(r, 200, { hasVault: true, currency: 'USD', totalBalance: '1234.56', availableBalance: '1734.56', creditLimit: '700.00', borrowed: '200.00', tradingPositionsIncluded: false, fetchedAt: new Date().toISOString() }));
  await page.route(`${origin}/v1/etherfi/transactions`, (r) => j(r, 200, { transactions: TRANSACTIONS, nextPage: null, incomplete: false, fetchedAt: new Date().toISOString() }));
  await page.route('https://mcp.ether.fi/**', (r) => r.fulfill({ status: 302, headers: { location: `${origin}/?etherfi=callback&code=CODE123&state=${new URL(r.request().url()).searchParams.get('state')}` }, body: '' }));
  await page.goto(`${root()}?demo=0`);
  await page.waitForSelector(T('onboarding'));
  await page.tap(T('onboarding-start'));
  // Leave default EUR untouched on Home currency, step past Goal and Limits to Money source.
  await page.tap(T('onboarding-next'));
  await page.tap(T('onboarding-next'));
  await page.tap(T('onboarding-next'));
  await page.tap(T('source-exchange'));
  await page.tap(T('onboarding-next'));
  await page.waitForFunction(() => !document.querySelector('[data-testid="provider-etherfi"]')?.disabled);
  await page.tap(T('provider-etherfi'));
  await page.tap(T('onboarding-next'));
  await page.tap(T('etherfi-connect'));
  await page.waitForFunction(() => /Connected/.test(document.querySelector('[data-testid="etherfi-status"]')?.textContent ?? ''), null, { timeout: 10000 });
  // Stepping back to Home currency verifies the connected USD account switched the suggested currency.
  for (let i = 0; i < 5; i += 1) await page.tap(T('onboarding-back'));
  c('the picker defaults to USD from the connected ether.fi account', (await step(page)) === 'currency' && (await page.isChecked(T('currency-USD'))) && /Picked from your ether\.fi account\./.test(await txt(T('currency-lede'))) && (await page.isVisible(T('currency-from-source'))));
  c('Home currency with the ether.fi default fits 390x844', await fits(page));
  await shot('onboarding-currency-picker-usd');
  for (let i = 0; i < 6; i += 1) await page.tap(T('onboarding-next'));
  await page.tap(T('onboarding-finish'));
  await page.waitForSelector(`${T('onboarding')}[data-step="plan"]`);
  await page.fill(T('plan-byok-input'), 'sk-test-1234567890abcdef1234567890');
  await page.tap(T('plan-byok-save'));
  await page.waitForSelector(`${T('phone-root')}[data-first-run="false"]`);
  await page.evaluate(() => (location.hash = '#/app'));
  await page.waitForSelector(T('home-safe'));
  await page.waitForFunction(() => /^Live · ether\.fi$/.test((document.querySelector('.pc-scope')?.textContent ?? '').trim()));
  const safe = await txt(T('home-safe'));
  c('Home is in dollars: $ and no euro or pound sign anywhere on Home', /^\$/.test(safe) && !/[€£]/.test(await txt(T('section-home'))), safe);
  c('nothing was converted for the balance: no converted line on Home', !(await page.isVisible(T('home-converted'))));
  const chipBox = await page.locator('.pc-scope > span').boundingBox();
  c('Home scope label "Live · ether.fi" stays on one line at 390px', chipBox !== null && chipBox.height < 34 && (await overflow(page)) <= 0, JSON.stringify(chipBox));
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot('home-usd');
  await page.tap(T('home-log-cash'));
  c('Log cash sheet labels the amount in dollars', /Amount \(\$\)/.test(await page.evaluate(() => [...document.querySelectorAll('label.pc-field')].map((l) => l.textContent).join('|'))));
  await page.keyboard.press('Escape').catch(() => {});
  await page.evaluate(() => document.querySelector('[data-testid="cash-sheet-close"]')?.click());
  await page.tap(T('tab-spending'));
  // Each liability is converted and rounded up on its own: tx-1 EUR 25.00 -> 31.25 x 1.02 = 31.875 -> 31.88;
  // tx-2 USDC 10.50 -> 10.71; tx-6 EUR 5.00 -> 6.25 x 1.02 = 6.375 -> 6.38. Total 48.97.
  c('card spend in other currencies is converted to dollars with the margin: $48.97', /^Spent \$48\.97 so far\.$/.test(await txt(T('summary-total'))), await txt(T('summary-total')));
  c('Spending carries the quiet converted line', /≈ converted from (EUR|USDC) at the ECB rate of \d{4}-\d{2}-\d{2}, with a 2% safety margin/.test(await txt(T('card-foot'))), await txt(T('card-foot')));
  await page.evaluate(() => document.querySelector('[data-testid="section-summary"]')?.scrollIntoView());
  await shot('spending-usd');
  await page.tap(T('tab-settings'));
  await page.tap(`${T('settings-source')} > summary`);
  c('Settings says changing the home currency needs Reset app data', /Home currency: USD\. To change it, use Reset app data in Settings\./.test(await txt(T('home-currency-note'))));
  c('bank balance is exact, not converted: 1034.56', (await page.inputValue(T('profile-bank'))) === '1034.56', await page.inputValue(T('profile-bank')));
  c('the exchange rates were fetched (for the card spend only)', fx >= 1, `fx=${fx}`);
  await page.waitForTimeout(500);
  const doc = await readDoc(page);
  c('the encrypted setup remembers the USD home currency (and no live figure)', doc?.app?.setup?.currency === 'USD' && doc.app.setup.accounts.every((a) => a.currency === 'USD') && !/1034|31\.88|4897/.test(JSON.stringify(doc)), String(doc?.app?.setup?.currency));
  await page.reload();
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
  await page.waitForFunction(() => /^Live · ether\.fi$/.test((document.querySelector('.pc-scope')?.textContent ?? '').trim()), null, { timeout: 10000 });
  c('after a reload the profile is still USD and Home still shows $', /^\$/.test(await txt(T('home-safe'))) && (await page.getAttribute(T('phone-root'), 'data-first-run')) === 'false', await txt(T('home-safe')));
  c('no explain/stt call and no console errors', noModelCalls(seen) && seen.errors.length === 0, seen.errors.join(' | '));
  await ctx.close();
}

/** token_rejected on the stored sign-in: the connection is deleted and Reconnect is offered. */
async function rejectedFlow(browser) {
  const label = 'real/rejected-refresh';
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const seen = watch(page);
  const c = (n, ok, d) => check(`${label}: ${n}`, ok, d);
  const txt = async (s) => ((await page.textContent(s)) ?? '').trim();
  const origin = new URL(baseUrl).origin;
  const j = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  let rejectNext = false;
  let refreshes = 0;
  await page.route(`${origin}/health`, (r) => j(r, 200, { ok: true }));
  await page.route(`${origin}/v1/etherfi/register`, (r) => j(r, 200, { clientId: 'client-1' }));
  await page.route(`${origin}/v1/etherfi/token`, (r) => j(r, 200, { accessToken: TOKEN, expiresIn: 3600, refreshToken: REFRESH(1), scope: SCOPE }));
  await page.route(`${origin}/v1/etherfi/refresh`, (r) => ((refreshes += 1), rejectNext ? j(r, 401, { error: 'token_rejected' }) : j(r, 200, { accessToken: TOKEN, expiresIn: 3600, refreshToken: REFRESH(2), scope: SCOPE })));
  await page.route(`${origin}/v1/etherfi/balance`, (r) => j(r, 200, { hasVault: true, currency: 'EUR', totalBalance: '1234.56', availableBalance: '1234.56', creditLimit: '0', borrowed: '0', tradingPositionsIncluded: false, fetchedAt: new Date().toISOString() }));
  await page.route(`${origin}/v1/etherfi/transactions`, (r) => j(r, 200, { transactions: TRANSACTIONS, nextPage: null, incomplete: false, fetchedAt: new Date().toISOString() }));
  await page.route('https://mcp.ether.fi/**', (r) => r.fulfill({ status: 302, headers: { location: `${origin}/?etherfi=callback&code=CODE123&state=${new URL(r.request().url()).searchParams.get('state')}` }, body: '' }));
  await page.goto(`${root()}?demo=0`);
  await page.waitForSelector(T('onboarding'));
  await page.tap(T('onboarding-start'));
  await page.tap(T('onboarding-next'));
  await page.tap(T('onboarding-next'));
  await page.tap(T('onboarding-next'));
  await page.tap(T('source-exchange'));
  await page.tap(T('onboarding-next'));
  await page.waitForFunction(() => !document.querySelector('[data-testid="provider-etherfi"]')?.disabled);
  await page.tap(T('provider-etherfi'));
  await page.tap(T('onboarding-next'));
  await page.tap(T('etherfi-connect'));
  await page.waitForFunction(() => /Connected/.test(document.querySelector('[data-testid="etherfi-status"]')?.textContent ?? ''), null, { timeout: 10000 });
  await page.tap(T('onboarding-next'));
  await page.tap(T('onboarding-finish'));
  await page.waitForSelector(`${T('onboarding')}[data-step="plan"]`);
  await page.fill(T('plan-byok-input'), 'sk-test-1234567890abcdef1234567890');
  await page.tap(T('plan-byok-save'));
  await page.waitForSelector(`${T('phone-root')}[data-first-run="false"]`);
  await page.waitForTimeout(600);
  rejectNext = true;
  await page.reload();
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
  await page.tap(T('tab-settings'));
  await page.tap(`${T('settings-source')} > summary`);
  await page.waitForSelector(T('etherfi-reconnect'), { timeout: 10000 });
  c('refresh rejected: sample data and a Reconnect button', refreshes === 1 && /^Sample data$/.test(((await page.textContent(T('home-scope'))) ?? '').trim()) && (await page.isVisible(T('etherfi-reconnect'))));
  c('refresh rejected: says the sign-in ended', /sign-in has ended/.test(await txt(T('etherfi-error'))));
  await page.waitForTimeout(500);
  c('refresh rejected: the stored connection is deleted', (await readDoc(page)).connection === null);
  const n = refreshes;
  await page.reload();
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
  await page.waitForTimeout(400);
  c('refresh rejected: the next start does not try it again', refreshes === n);
  c('no console/page errors', seen.errors.length === 0, seen.errors.join(' | '));
  await ctx.close();
}

/** No IndexedDB: the app runs from memory, saves nothing, and says so once, quietly. */
async function memoryOnlyFlow(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await ctx.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true }));
  const page = await ctx.newPage();
  const seen = watch(page);
  const c = (n, ok, d) => check(`memory-only: ${n}`, ok, d);
  await page.goto(`${root()}?demo=0`);
  await page.waitForSelector(T('onboarding'));
  await page.tap(T('onboarding-start'));
  await page.tap(T('onboarding-skip')).catch(() => {});
  await page.waitForTimeout(600);
  c('the app still works without IndexedDB', (await page.locator(T('onboarding')).count()) >= 0 && seen.errors.length === 0, seen.errors.join(' | '));
  c('nothing is written to localStorage', (await page.evaluate(() => Object.keys(localStorage).length)) === 0);
  await page.evaluate(() => document.querySelector('[data-testid="phone-root"]') && true);
  const about = await page.evaluate(() => document.querySelector('[data-testid="about-lines"]')?.textContent ?? '');
  c('About this data says: Couldn\'t save on this phone; changes last until you close the app', about.includes("Couldn't save on this phone; changes last until you close the app") && !/encrypted/.test(about), about);
  await ctx.close();
}

async function all(browser, full) {
  fs.mkdirSync(SHOTS, { recursive: true });
  await mockFlow(browser, 'light');
  await mockFlow(browser, 'dark');
  if (full) {
    await realFlow(browser, { scheme: 'light' });
    await realFlow(browser, { scheme: 'dark' });
    await realFlow(browser, { balancesOnly: true });
    await realFlow(browser, { currency: 'DAI' });
    await realFlow(browser, { currency: 'USD', home: 'EUR', scheme: 'light' });
    await realFlow(browser, { currency: 'USD', home: 'EUR', scheme: 'dark' });
    await usdHomeFlow(browser, 'light');
    await usdHomeFlow(browser, 'dark');
    await realFlow(browser, { tamperState: true });
    await rejectedFlow(browser);
    await memoryOnlyFlow(browser);
  }
}

export async function run({ page, viewport }) {
  baseUrl = page.url();
  if (viewport === 'mobile') return; // runs its own 390px contexts once, on the desktop pass
  const before = failures.length;
  await all(page.context().browser(), true);
  if (failures.length > before) throw new Error(`${failures.length - before} ether.fi checks failed`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  baseUrl = process.argv[2] ?? baseUrl;
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  try {
    await all(browser, true);
  } finally {
    await browser.close();
  }
  console.log(`${checks} checks, ${failures.length} failures`);
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exit(1);
  }
}
