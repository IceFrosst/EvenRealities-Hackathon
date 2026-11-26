/**
 * Live browser actions for the ether.fi money source. No live ether.fi call is ever made:
 *  A. mock connector (Demo mode, ?etherfiMock=1): onboarding -> connect -> Home chip -> Settings
 *     (Refresh, Disconnect) -> About, light and dark at 390px, screenshots in /tmp/tc-etherfi-ui/.
 *  B. real connector against a fake same-origin server and a fake mcp.ether.fi (Playwright routes):
 *     register -> authorize redirect (PKCE/state checked) -> callback -> token -> balance; token never
 *     stored; wrong state rejected; non-EUR blocked; nothing sent to /v1/explain or /v1/stt.
 * The app remembers its setup on the phone (one localStorage key): the ether.fi choice survives a
 * relaunch, the balance/token never do, so a relaunch asks to reconnect.
 * Standalone: node etherfi.actions.mjs http://127.0.0.1:4173/  (PLAYWRIGHT_MODULE=...)
 * Or as a verify-local `--actions` module (desktop viewport only; throws on failure).
 */
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SHOTS = '/tmp/tc-etherfi-ui';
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
const noModelCalls = (seen) => !seen.requests.some((r) => /\/v1\/(explain|stt)/.test(r.url));
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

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
  await page.goto(`${root()}?etherfiMock=1#/demo`);
  await page.waitForSelector(T('onboarding'));
  await page.tap(T('onboarding-start'));
  c('ether.fi is an enabled option with the read-only label', !(await page.isDisabled(T('source-etherfi'))) && /Connect ether\.fi \(read-only\)/.test(await txt(`label:has(${T('source-etherfi')})`)));
  c('sample account is labelled as a sample', /Sample account/.test(await txt(`label:has(${T('source-etherfi')})`)));
  c('Sample data stays first and recommended', (await page.isChecked(T('source-demo'))) && /Recommended/.test(await txt(`label:has(${T('source-demo')})`)));
  c('Robinhood is still a Soon row', /Soon/.test(await txt(T('source-robinhood'))));
  await shot('01-source-default');
  await page.tap(T('source-etherfi'));
  c('panel explains what is read, sign-in-again copy, sample note', /read-only Balances/.test(await txt(T('etherfi-guide'))) && /You’ll sign in again next time you open the app\./.test(await txt(T('etherfi-signin-note'))) && /not your money/.test(await txt(T('etherfi-sample-note'))));
  await page.tap(T('onboarding-next'));
  c('Continue is blocked until connected', (await page.getAttribute(T('onboarding'), 'data-step')) === '1' && /Connect ether\.fi first/.test(await txt(T('etherfi-error'))));
  await shot('02-source-etherfi-selected');
  await page.tap(T('etherfi-connect'));
  await page.waitForFunction(() => /Connected/.test(document.querySelector('[data-testid="etherfi-status"]')?.textContent ?? ''));
  c('connected status shows an update time and the sample account', /Connected to the sample account · Updated \d/.test(await txt(T('etherfi-status'))));
  c('no overflow at 390', (await overflow(page)) <= 0, String(await overflow(page)));
  await shot('03-source-connected');
  await page.tap(T('onboarding-next'));
  await page.tap(T('onboarding-finish'));
  await page.evaluate(() => (location.hash = '#/app'));
  await page.waitForSelector(T('home-safe'));
  const chip = await page.textContent('.pc-chip');
  c('Home chip says it is a sample ether.fi balance', /Sample balance · ether\.fi/.test(chip ?? ''), chip ?? '');
  const safe = await txt(T('home-safe'));
  c('Home safe-to-spend reflects the balance (not the sample month)', /€/.test(safe) && !/Sample data/.test(chip ?? ''), safe);
  await shot('04-home');
  await page.tap(T('phone-banner'));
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
  c('About this data separates real from sample', /sample ether\.fi account/.test(about) && /Bills, payday, goals and limits are still a sample/.test(about) && /never sent to an AI/.test(about), about);
  await page.evaluate(() => document.querySelector('[data-testid="about-lines"]')?.scrollIntoView());
  await shot('06-about');
  // Relaunch: the ether.fi choice is remembered, the balance is not: Money source asks to reconnect.
  await page.waitForTimeout(450);
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  c('only the one versioned key is stored, without the balance', /two-cents:app:v1/.test(kept) && Object.keys(JSON.parse(kept)).length === 1 && !/ownCents|fetchedAt|liveBank|totalBalance/.test(kept));
  // (The labelled sample account exists only in Demo mode, so relaunch there.)
  await page.evaluate(() => (location.hash = '#/demo'));
  await page.reload();
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
  c('relaunch: no first run, back to sample data until reconnected', (await page.getAttribute(T('phone-root'), 'data-first-run')) === 'false' && /^Sample data$/.test(((await page.textContent('.pc-chip')) ?? '').trim()));
  await page.tap(T('tab-settings'));
  await page.tap(`${T('settings-source')} > summary`);
  c('relaunch: Money source offers Reconnect', /Sample data for now: ether\.fi isn’t connected/.test(await txt(T('onboarding-summary'))) && (await page.isVisible(T('etherfi-reconnect'))));
  await shot('05b-reconnect');
  await page.tap(T('etherfi-reconnect'));
  await page.waitForFunction(() => /Updated \d/.test(document.querySelector('[data-testid="onboarding-summary"]')?.textContent ?? ''));
  c('Reconnect brings the balance back', /Sample balance · ether\.fi/.test((await page.textContent('.pc-chip')) ?? ''));
  await page.tap(T('etherfi-disconnect'));
  c('Disconnect returns to sample data', /Sample data/.test(await txt(T('onboarding-summary'))) && /^Sample data$/.test(((await page.textContent('.pc-chip')) ?? '').trim()));
  c('no overflow in settings', (await overflow(page)) <= 0);
  c('mock flow makes no /v1 or off-origin request', !seen.requests.some((r) => /\/v1\//.test(r.url) || new URL(r.url).origin !== new URL(baseUrl).origin));
  await page.waitForTimeout(450);
  const stored = await page.evaluate(() => [Object.keys(localStorage), JSON.stringify({ ...sessionStorage })]);
  c('nothing but the one app key is stored; no session storage', JSON.stringify(stored[0]) === '["two-cents:app:v1"]' && stored[1] === '{}', JSON.stringify(stored));
  c('Disconnect is remembered as sample data', /"source":"demo"/.test(await page.evaluate(() => localStorage.getItem('two-cents:app:v1') ?? '')));
  c('no console/page errors', seen.errors.length === 0, seen.errors.join(' | '));
  await ctx.close();
}

// ------------------------------------------------------------------ B. real connector, fake servers
async function realFlow(browser, { currency = 'EUR', tamperState = false } = {}) {
  const label = `real${currency !== 'EUR' ? `/${currency}` : ''}${tamperState ? '/bad-state' : ''}`;
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const seen = watch(page);
  const c = (n, ok, d) => check(`${label}: ${n}`, ok, d);
  const txt = async (s) => ((await page.textContent(s)) ?? '').trim();
  const origin = new URL(baseUrl).origin;
  const log = { authorize: null, tokenBody: null, balanceAuth: null, registerBody: null };
  const j = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(`${origin}/health`, (r) => j(r, 200, { ok: true }));
  await page.route(`${origin}/v1/etherfi/register`, (r) => ((log.registerBody = r.request().postDataJSON()), j(r, 200, { clientId: 'client-1' })));
  await page.route(`${origin}/v1/etherfi/token`, (r) => ((log.tokenBody = r.request().postDataJSON()), j(r, 200, { accessToken: TOKEN, expiresIn: 3600 })));
  await page.route(`${origin}/v1/etherfi/balance`, (r) => {
    log.balanceAuth = r.request().headers().authorization;
    return j(r, 200, { hasVault: true, currency, totalBalance: '1234.56', availableBalance: '1734.56', creditLimit: '700.00', borrowed: '200.00', tradingPositionsIncluded: false, fetchedAt: new Date().toISOString() });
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
  await page.waitForFunction(() => !document.querySelector('[data-testid="source-etherfi"]')?.disabled);
  c('enabled once /health answers', !(await page.isDisabled(T('source-etherfi'))));
  c('real connector is not labelled as a sample', !/Sample account/.test(await txt(`label:has(${T('source-etherfi')})`)));
  await page.tap(T('source-etherfi'));
  await page.tap(T('etherfi-connect'));
  await page.waitForSelector(`${T('onboarding')}[data-step="1"]`);
  await page.waitForFunction(() => /etherfi=callback/.test(location.search) === false && (document.querySelector('[data-testid="etherfi-status"]')?.textContent ?? '').length > 0, null, { timeout: 10000 });
  const a = log.authorize ?? {};
  c('authorize URL: S256, read-only scope, resource, state, redirect', a.code_challenge_method === 'S256' && a.scope === 'balances:read' && a.resource === 'https://mcp.ether.fi/mcp' && a.response_type === 'code' && a.client_id === 'client-1' && a.redirect_uri === `${origin}/?etherfi=callback` && (a.state ?? '').length >= 16, JSON.stringify(a));
  if (tamperState) {
    c('wrong state: nothing connected, token endpoint never called', log.tokenBody === null && /did not start here or has expired/.test(await txt(T('etherfi-error'))));
  } else {
    const challenge = crypto.createHash('sha256').update(log.tokenBody?.codeVerifier ?? '').digest('base64url');
    c('token exchange sends the verifier that matches the challenge', challenge === a.code_challenge && log.tokenBody.code === 'CODE123' && log.tokenBody.clientId === 'client-1', JSON.stringify(log.tokenBody));
    if (currency === 'EUR') {
      c('balance call carries the token in the Authorization header', log.balanceAuth === `Bearer ${TOKEN}`);
      c('returns to Money source connected', /Connected · Updated \d/.test(await txt(T('etherfi-status'))) && !/sample/i.test(await txt(T('etherfi-status'))));
      await page.tap(T('onboarding-next'));
      await page.tap(T('onboarding-finish'));
      c('Home chip: Live balance · ether.fi', /^Live balance · ether\.fi$/.test(((await page.textContent('.pc-chip')) ?? '').trim()));
      await page.screenshot({ path: path.join(SHOTS, 'real-home.png') });
      await page.tap(T('tab-settings'));
      await page.tap(`${T('settings-source')} > summary`);
      c('Settings: "ether.fi · Updated <time>"', /^ether\.fi · Updated \d/.test(await txt(T('onboarding-summary'))));
      const about = await page.evaluate(() => document.querySelector('[data-testid="about-lines"]')?.textContent ?? '');
      c('About: real balance, sample bills and goals', /balance minus what you’ve borrowed/.test(about) && /Bills, payday, goals and limits are still a sample/.test(about));
    } else {
      c('non-EUR is blocked with a clear message, no conversion', /reports balances in USD/.test(await txt(T('etherfi-error'))) && !(await page.isVisible(T('etherfi-refresh'))));
      await page.screenshot({ path: path.join(SHOTS, 'real-currency-blocked.png') });
    }
  }
  c('callback parameters are gone from the address bar', !/code=|state=|etherfi=/.test(page.url()), page.url());
  await page.waitForTimeout(450);
  const store = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
  c('token, verifier and balance are in no storage or cookie', !store.includes(TOKEN) && !store.includes(log.tokenBody?.codeVerifier ?? 'no-verifier') && !store.includes('CODE123') && !/1234\.56|1034\.56|103456|ownCents|fetchedAt/.test(store), store.length > 400 ? `${store.length} chars` : store);
  c('balance never sent to /v1/explain or /v1/stt', noModelCalls(seen));
  c('no console/page errors', seen.errors.length === 0, seen.errors.join(' | '));
  await ctx.close();
}

async function all(browser, full) {
  fs.mkdirSync(SHOTS, { recursive: true });
  await mockFlow(browser, 'light');
  await mockFlow(browser, 'dark');
  if (full) {
    await realFlow(browser);
    await realFlow(browser, { currency: 'USD' });
    await realFlow(browser, { tamperState: true });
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
