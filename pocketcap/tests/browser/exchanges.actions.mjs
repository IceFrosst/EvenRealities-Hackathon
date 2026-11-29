/**
 * Live browser actions for the read-only exchange/card sources (Bitpanda Card, Coinbase, Bybit Card). No live provider
 * call is ever made: every /v1/connect/* route is a Playwright fake that validates each request with the Worker's OWN
 * shared validators (canonicalRequest + checkSignedHeaders). For each provider, at 390x844, light and dark:
 *  Welcome -> Home currency -> Goal -> Limits -> Money source (3 cards, one "Crypto card or exchange") -> provider picker -> Connect (what it reads, 3 steps,
 *  key fields, beta note, Bybit region + bybit.eu note) -> a key that is not read-only is refused with the exact message
 *  -> connect (verify first) -> glasses tip -> Home ("Live · <Provider>") -> Spending (settled counted,
 *  pending marked, declined/refund/other not counted) -> Settings > Money source (masked key, Refresh, Disconnect) ->
 *  About this data -> relaunch resumes from the ENCRYPTED credential -> Disconnect deletes it.
 * Also: nothing secret in the DOM or in localStorage in the clear, nothing sent to /v1/explain|interpret|stt.
 * Screenshots go to /tmp/tc-exchanges/ (390 light + dark).
 * Standalone: node exchanges.actions.mjs http://127.0.0.1:4173/  (PLAYWRIGHT_MODULE=...)
 * Or as a verify-local `--actions` module (desktop pass only; throws on failure).
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { canonicalRequest, checkSignedHeaders, coinbaseJwtKeyId } from '../../../backend/src/shared/connectors.mjs';

const SHOTS = '/tmp/tc-exchanges';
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
const ENVELOPE = 'two-cents:app:v2';
const ACCOUNT = '11111111-2222-3333-4444-555555555555';
const KID = 'organizations/11111111-2222-3333-4444-555555555555/apiKeys/66666666-7777-8888-9999-000000000000';
const failures = [];
let checks = 0;
const check = (name, ok, detail = '') => {
  checks += 1;
  if (!ok) failures.push(`${name} ${detail}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` (${detail})`}`);
};

const NAMES = { bitpanda: 'Bitpanda Card', coinbase: 'Coinbase', bybit: 'Bybit Card' };
const SHORT = { bitpanda: 'Bitpanda', coinbase: 'Coinbase', bybit: 'Bybit' };
const MONTH = new Date().toISOString().slice(0, 7);
const when = (day) => `${MONTH}-${day}T10:00:00.000Z`;
const fxBody = () => ({ base: 'EUR', asOfDate: new Date(Date.now() - 3600e3).toISOString().slice(0, 10), publishedAtIso: new Date(Date.now() - 3600e3).toISOString(), fetchedAtIso: new Date().toISOString(), rates: { EUR: '1', USD: '1.25', GBP: '0.85' } });

/** Fresh key material for the browser: a P-256 SEC1 PEM (as Coinbase CDP gives) generated here, nothing literal. */
async function makeSecrets() {
  const { generateKeyPairSync } = await import('node:crypto');
  const pem = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'sec1', format: 'pem' });
  const join = (...p) => p.join('');
  return {
    bitpanda: { apiKey: join('bp', 'key', '-0123456789abcdef'), fields: { 'exchange-field-apikey': join('bp', 'key', '-0123456789abcdef') }, hide: [join('bp', 'key', '-0123456789abcdef')] },
    coinbase: { pem, fields: { 'exchange-field-keyname': KID, 'exchange-field-pem': pem }, hide: [pem.replace(/\s/g, '').slice(40, 90), 'BEGIN EC PRIVATE KEY'] },
    bybit: { apiKey: 'AbCdEf123456', apiSecret: join('s3cr3t', 'Secret', 'Value-0123'), fields: { 'exchange-field-apikey': 'AbCdEf123456', 'exchange-field-secret': join('s3cr3t', 'Secret', 'Value-0123') }, hide: [join('s3cr3t', 'Secret', 'Value-0123')] },
  };
}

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
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const step = (page) => page.getAttribute(T('onboarding'), 'data-step');
/** The step's primary button is on screen (it is pinned to the bottom; the step itself may scroll). */
const primaryVisible = (page) =>
  page.evaluate(() => {
    const b = document.querySelector('[data-testid="onboarding"] .ob-foot button.primary')?.getBoundingClientRect();
    return !!b && b.top >= 0 && b.bottom <= innerHeight + 0.5;
  });

function workerFor(provider, state) {
  const home = provider === 'coinbase' ? 'USD' : 'EUR';
  const at = () => new Date().toISOString();
  const txs = [
    { id: 't1', date: when('01'), kind: 'card_spend', status: 'settled', amount: '25.00', currency: home, merchant: 'Corner Market', category: 'groceries' },
    { id: 't2', date: when('01'), kind: 'card_spend', status: 'settled', amount: '10.50', currency: home, merchant: 'Pasta Place', category: null, mcc: '5812' },
    { id: 't3', date: when('01'), kind: 'card_spend', status: 'pending', amount: '40.00', currency: home, merchant: 'Pending Shop', category: 'retail' },
    { id: 't4', date: when('01'), kind: 'card_spend', status: 'declined', amount: '7.77', currency: home, merchant: 'Declined Thing', category: 'retail' },
    { id: 't5', date: when('01'), kind: 'refund', status: 'settled', amount: '5.00', currency: home, merchant: 'Refund Store', category: 'retail' },
    { id: 't6', date: when('01'), kind: 'other', status: 'settled', amount: '2.00', currency: home, merchant: 'Odd Thing', category: null },
    { id: 't7', date: when('01'), kind: 'topup', status: 'settled', amount: '100.00', currency: home, merchant: '', category: null },
  ];
  const balances = {
    bitpanda: [{ currency: 'EUR', available: '250.00', total: '260.00' }],
    coinbase: [{ currency: 'USDC', available: '300.00', total: '300.00', accountId: ACCOUNT }],
    bybit: [{ currency: 'EUR', available: '120.00', total: '120.00' }, { currency: 'USDT', available: '80.00', total: '80.00' }],
  }[provider].map((b) => ({ ...b, fetchedAt: at() }));
  return async (route) => {
    const m = /\/v1\/connect\/(bitpanda|coinbase|bybit)\/(verify|balances|transactions)$/.exec(new URL(route.request().url()).pathname);
    const body = route.request().postDataJSON();
    const j = (status, b) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(b) });
    if (!m || m[1] !== provider) return j(404, { error: 'not_found' });
    const op = m[2];
    state.calls.push({ op, body });
    // Validate like the Worker: exact canonical request, allowlisted headers, JWT claims, verifyHeaders for the permissions check.
    try {
      const region = body.region;
      const req = canonicalRequest(provider, op, { ...(region ? { region } : {}), ...(body.query ? { query: body.query } : {}) });
      const signed = checkSignedHeaders(provider, body.signedHeaders, req);
      if (!signed) state.invalid.push(`${op}: signedHeaders`);
      if (provider === 'coinbase' && signed && coinbaseJwtKeyId(body.signedHeaders.authorization, req) !== KID) state.invalid.push(`${op}: kid`);
      if (provider !== 'bitpanda' && op !== 'verify') {
        const v = checkSignedHeaders(provider, body.verifyHeaders, canonicalRequest(provider, 'verify', region ? { region } : {}));
        if (!v || v.keyId !== signed?.keyId) state.invalid.push(`${op}: verifyHeaders`);
      } else if (body.verifyHeaders !== undefined) state.invalid.push(`${op}: stray verifyHeaders`);
    } catch (e) {
      state.invalid.push(`${op}: ${String(e)}`);
    }
    if (op === 'verify') {
      if (state.readOnly === false) return j(403, { error: 'scope_not_allowed' });
      return j(200, { provider, readOnly: true, scopes: ['view'], expiresAt: null, fetchedAt: at() });
    }
    if (op === 'balances') return j(200, { provider, balances, nextCursor: null, fetchedAt: at() });
    return j(200, { provider, transactions: txs, nextCursor: null, nextPage: null, fetchedAt: at() });
  };
}

async function providerFlow(browser, provider, scheme, secrets) {
  const label = `${provider}/${scheme}`;
  const name = NAMES[provider];
  const beta = provider !== 'bitpanda';
  const sec = secrets[provider];
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: scheme });
  const page = await ctx.newPage();
  const seen = watch(page);
  const c = (n, ok, d) => check(`${label}: ${n}`, ok, d);
  const txt = async (s) => ((await page.textContent(s)) ?? '').trim();
  const shot = async (n) => {
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOTS, `${provider}-${scheme}-${n}.png`) });
  };
  const origin = new URL(baseUrl).origin;
  const state = { calls: [], invalid: [], readOnly: false };
  await page.route(`${origin}/v1/fx/rates`, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fxBody()) }));
  await page.route(`${origin}/v1/connect/**`, workerFor(provider, state));
  const noSecretsInPage = async () => {
    const html = await page.content();
    const values = await page.evaluate(() => Array.from(document.querySelectorAll('input,textarea')).map((e) => e.value).join('\n'));
    return !sec.hide.some((s) => html.includes(s) || values.includes(s));
  };

  await page.goto(`${root()}?demo=0`);
  await page.waitForSelector(T('onboarding'));
  await page.tap(T('onboarding-start'));
  // Step through Home currency (default untouched so Coinbase can suggest USD), Goal and Limits to Money source.
  await page.tap(T('onboarding-next'));
  await page.tap(T('onboarding-goal-skip'));
  await page.tap(T('onboarding-limits-skip'));

  // --- Money source: three cards, one "Crypto card or exchange"
  c('Money source has three cards: Sample data, Crypto card or exchange, Public wallet address', (await step(page)) === 'source' && (await page.locator(`${T('onboarding')} .ob-option`).count()) === 3 && /Crypto card or exchange/.test(await txt(`label:has(${T('source-exchange')})`)) && (await page.isChecked(T('source-demo'))));
  if (provider === 'bitpanda') await shot('01-source');
  await page.tap(T('source-exchange'));
  await page.tap(T('onboarding-next'));
  c('picker step: ether.fi, Bitpanda Card, Coinbase (Beta), Bybit Card (Beta); nothing chosen yet', (await step(page)) === 'provider' && (await page.locator(`${T('onboarding')} input[data-testid^="provider-"]`).count()) === 4 && /Beta/.test(await txt(`label:has(${T('provider-coinbase')})`)) && /Beta/.test(await txt(`label:has(${T('provider-bybit')})`)) && !/Beta/.test(await txt(`label:has(${T('provider-bitpanda')})`)));
  if (provider === 'bitpanda') {
    await page.tap(T('onboarding-next'));
    c('Continue without choosing one asks to pick one', /Pick one to continue/.test(await txt(T('provider-error'))) && (await step(page)) === 'provider');
  }
  await shot('02-provider');
  await page.tap(T(`provider-${provider}`));
  c('picker keeps one decision and the primary button on screen', (await primaryVisible(page)) && (await overflow(page)) <= 0);
  await page.tap(T('onboarding-next'));

  // --- Connect
  c('Connect step: heading, what it reads (one sentence), three short steps', (await step(page)) === 'connect' && new RegExp(`Connect ${name}`).test(await txt(T('onboarding-heading'))) && (await page.locator(`${T('exchange-guide')} li`).count()) === 3 && /Nothing else\.$/.test(await txt(T('exchange-reads'))) && /read-only|View permission only|Read-Only/i.test(await txt(T('exchange-guide'))), await txt(T('exchange-guide')));
  if (beta) c('beta: not yet tested with a real account', (await txt(T('exchange-beta'))) === 'beta: not yet tested with a real account');
  else c('Bitpanda shows no beta note', (await page.locator(T('exchange-beta')).count()) === 0);
  if (provider === 'bybit') {
    if (process.env.DEBUG_X) console.log('DBG err-before', JSON.stringify(await txt(T('exchange-error'))), await page.evaluate(() => scrollY));
    c('Bybit: region picker (EU / Global) and the bybit.eu note', (await page.locator('input[data-testid^="exchange-region-"]').count()) === 2 && (await txt(T('exchange-bybit-note'))) === 'If you use bybit.eu and see an error, your account may not allow personal API keys.');
    await shot('03-connect');
    await page.tap(T('exchange-connect'));
    c('Bybit: no region -> asks for it, nothing sent', /Choose your Bybit region/.test(await txt(T('exchange-error'))) && state.calls.length === 0);
  }
  if (provider === 'coinbase') c('Coinbase: key name and private key (PEM) fields', (await page.locator(T('exchange-field-keyname')).count()) === 1 && (await page.locator(T('exchange-field-pem')).count()) === 1);
  c('the key fields are masked inputs', provider === 'coinbase' ? (await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="exchange-field-pem"]')).webkitTextSecurity)) === 'disc' : (await page.getAttribute(T('exchange-field-apikey'), 'type')) === 'password');
  c('Connect is the one primary button; no overflow at 390', (await page.locator(`${T('onboarding')} .ob-foot ${T('exchange-connect')}`).count()) === 1 && (await primaryVisible(page)) && (await overflow(page)) <= 0);
  if (provider !== 'bybit') await shot('03-connect');
  await page.evaluate(() => window.scrollTo(0, 0));
  const fill = async () => {
    for (const [id, v] of Object.entries(sec.fields)) await page.fill(T(id), v);
    if (provider === 'bybit') await page.tap(T('exchange-region-eu'));
  };

  // --- a key that is not read-only
  state.readOnly = false;
  await fill();
  await page.tap(T('exchange-connect'));
  await page.waitForFunction(() => /read-only key/.test(document.querySelector('[data-testid="exchange-error"]')?.textContent ?? ''), null, { timeout: 10000 });
  c('a key that can trade or move money: the exact error', (await txt(T('exchange-error'))) === 'This key can trade or move money. Create a read-only key.');
  c('only verify was called; no data call, nothing stored', state.calls.map((x) => x.op).join() === 'verify' && (await page.evaluate(() => Object.keys(localStorage).length)) <= 1 && (await readDoc(page))?.exchange == null);
  c('the typed key is not kept in the page after the attempt', await noSecretsInPage());
  await page.evaluate(() => document.querySelector('[data-testid="exchange-error"]')?.scrollIntoView({ block: 'center' }));
  await shot('04-not-read-only');

  // --- read-only key: verify first, then balance and spending
  state.readOnly = true;
  state.calls.length = 0;
  await page.evaluate(() => window.scrollTo(0, 0));
  if (provider === 'bybit') c('after the attempt the region stays chosen (not a secret); the key and secret are gone', await page.isChecked(T('exchange-region-eu')) && (await page.inputValue(T('exchange-field-apikey'))) === '');
  await fill();
  await page.tap(T('exchange-connect'));
  await page.waitForFunction(() => /Connected/.test(document.querySelector('[data-testid="exchange-status"]')?.textContent ?? ''), null, { timeout: 10000 });
  await page.waitForFunction(() => document.querySelector('[data-testid="onboarding-next"]'));
  c('verify is the first call, data calls follow', state.calls[0]?.op === 'verify' && state.calls.some((x) => x.op === 'balances') && state.calls.some((x) => x.op === 'transactions'), state.calls.map((x) => x.op).join());
  c('every request passed the Worker\'s own validators (headers, JWT claims, verifyHeaders)', state.invalid.length === 0, state.invalid.join(' | '));
  if (provider === 'coinbase') c('Coinbase JWT: ES256 with the key name as kid', state.calls.every((x) => JSON.parse(Buffer.from(x.body.signedHeaders.authorization.split('.')[0].replace('Bearer ', ''), 'base64url').toString()).alg === 'ES256'));
  if (provider === 'bybit') c('Bybit: X-BAPI-* headers and region sent', state.calls.every((x) => x.body.region === 'eu' && /^[a-f0-9]{64}$/.test(x.body.signedHeaders['x-bapi-sign'])));
  if (provider === 'bitpanda') c('Bitpanda: the API key goes as x-api-key only', state.calls.every((x) => Object.keys(x.body.signedHeaders).join() === 'x-api-key' && x.body.verifyHeaders === undefined));
  c('connected: heading, masked key, update time, Continue; fields gone', new RegExp(`${name} is connected`).test(await txt(T('onboarding-heading'))) && /Connected · Key …/.test(await txt(T('exchange-status'))) && /Updated \d/.test(await txt(T('exchange-status'))) && (await page.locator(T('exchange-connect')).count()) === 0 && (await page.locator('[data-testid^="exchange-field-"]').count()) === 0);
  c('no secret anywhere in the page after saving; only a masked form is shown', await noSecretsInPage());
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  c('storage holds only the encrypted envelope, with no secret in the clear', Object.keys(JSON.parse(stored)).join() === ENVELOPE && !sec.hide.some((s) => stored.includes(s)) && !stored.includes(KID));
  await shot('05-connected');
  // Stepping back to Home currency verifies the connected account's suggested currency (then Continue back to tip).
  for (let i = 0; i < 5; i += 1) await page.tap(T('onboarding-back'));
  if (process.env.DEBUG_X) console.log('DBG', await page.evaluate(() => [...document.querySelectorAll('input[name="home-currency"]')].map((i) => `${i.value}:${i.checked}`).join(',')), JSON.stringify(state.calls.map((x) => x.op)));
  const suggested = provider === 'coinbase' ? 'USD' : 'EUR';
  c(`Home currency step defaults to ${suggested}${provider === 'coinbase' ? ' (from the USDC balance)' : ''}`, (await step(page)) === 'currency' && (await page.isChecked(T(`currency-${suggested}`))) && (provider !== 'coinbase' || /Picked from your Coinbase account\./.test(await txt(T('currency-lede')))), `${await page.evaluate(() => document.querySelector('[data-testid="currency-picker"]')?.innerText)} | ${await txt(T('currency-lede'))}`);
  await page.tap(T('onboarding-next'));
  await page.tap(T('onboarding-goal-skip'));
  await page.tap(T('onboarding-limits-skip'));
  await page.tap(T('onboarding-next'));
  await page.tap(T('onboarding-next'));
  await page.tap(T('onboarding-next'));
  c('Continue from Connect goes to glasses tip', (await step(page)) === 'tip');
  await page.tap(T('onboarding-finish'));
  await page.waitForSelector(`${T('onboarding')}[data-step="plan"]`);
  await page.fill(T('plan-byok-input'), 'sk-test-1234567890abcdef1234567890');
  await page.tap(T('plan-byok-save'));
  await page.waitForSelector(`${T('phone-root')}[data-first-run="false"]`);
  await page.evaluate(() => (location.hash = '#/app'));
  await page.waitForSelector(T('home-safe'));
  await page.waitForFunction((n) => new RegExp(`^Live · ${n}$`).test((document.querySelector('.pc-scope')?.textContent ?? '').trim()), SHORT[provider], { timeout: 10000 });
  c(`header pill says "Live · ${SHORT[provider]}" (one line)`, true);
  const safe = await txt(T('home-safe'));
  c('Home safe-to-spend reflects the live balance', /[€$]/.test(safe) && !/Sample data/.test((await page.textContent('.pc-scope')) ?? ''), safe);
  await shot('06-home');

  // --- Spending
  await page.tap(T('tab-spending'));
  await page.waitForSelector(`${T('card-transactions')} li`);
  const rows = async (kind) => page.locator(`${T('card-transactions')} li[data-kind="${kind}"]`).count();
  c('Spending: two settled purchases counted, one pending marked', (await rows('counted')) === 2 && (await rows('pending')) === 1 && /Pending/.test(await txt(`${T('card-transactions')} li[data-kind="pending"]`)));
  const nc = await txt(T('card-not-counted'));
  c('Not counted: declined, refund and other; the top-up is not listed anywhere', /Declined Thing/.test(nc) && /Refund Store/.test(nc) && /Odd Thing/.test(nc) && !/Corner Market/.test(nc) && !/top/i.test(await txt(T('card-transactions'))));
  const spendText = await txt(T('card-transactions'));
  c('merchants map to categories (MCC 5812 -> Dining, groceries -> Groceries)', /Pasta Place[^]*Dining/.test(spendText) && /Corner Market[^]*Groceries/i.test(spendText), spendText);
  c('Spending explains the rule in exchange words (settled counts, pending shown, declined/refund/other never)', /Only settled card purchases count\. Pending ones are shown but not counted/.test((await page.textContent('body')) ?? ''));
  c('Spending fits without horizontal overflow', (await overflow(page)) <= 0);
  await shot('07-spending');

  // --- Settings > Money source
  await page.tap(T('tab-settings'));
  await page.tap(`${T('settings-source')} > summary`);
  c('Settings > Money source: provider, Updated time, masked key, Refresh and Disconnect', new RegExp(`^${name} · Updated \\d`).test(await txt(T('onboarding-summary'))) && /^Key …/.test(await txt(T('exchange-masked'))) && (await page.isVisible(T('exchange-refresh'))) && (await page.isVisible(T('exchange-disconnect'))));
  c('Settings does not show the secret', await noSecretsInPage());
  await shot('08-settings');
  const before = state.calls.length;
  await page.tap(T('exchange-refresh'));
  await page.waitForFunction(() => !document.querySelector('[data-testid="exchange-refresh"]')?.disabled);
  c('Refresh reads again (balance + spending) and stays connected', state.calls.length > before && /Updated \d/.test(await txt(T('onboarding-summary'))));
  await page.tap(`${T('section-about')} > summary`).catch(() => {});
  const about = await page.evaluate(() => document.querySelector('[data-testid="about-lines"]')?.textContent ?? '');
  c('About this data says which parts are real and which are sample', new RegExp(name).test(about) && /Bills, payday, goals and limits are still a sample/.test(about) && /never saved/.test(about) && /Keys and account identifiers never go to an AI/.test(about) && /Only settled card purchases count/.test(about) && (!beta || /beta: not yet tested with a real account/.test(about)), about);
  await page.evaluate(() => document.querySelector('[data-testid="about-lines"]')?.scrollIntoView());
  await shot('09-about');

  // --- encrypted at rest, and the app resumes from it
  await page.waitForTimeout(500);
  const doc = await readDoc(page);
  c('the saved document holds the credential in its own encrypted field', doc?.exchange?.provider === provider && (provider !== 'coinbase' || /EC PRIVATE KEY/.test(doc.exchange.privateKeyPem)) && doc?.app?.onboarding?.source === provider);
  c('no balance or transaction is stored', !/Corner Market|ownCents|Pasta Place|available/.test(JSON.stringify(doc)));
  state.calls.length = 0;
  await page.evaluate(() => (location.hash = '#/app'));
  await page.reload();
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
  await page.waitForFunction((n) => new RegExp(`^Live · ${n}$`).test((document.querySelector('.pc-scope')?.textContent ?? '').trim()), SHORT[provider], { timeout: 10000 });
  c('relaunch: no first run, the encrypted key is used again without a new verify-and-save', (await page.getAttribute(T('phone-root'), 'data-first-run')) === 'false' && state.calls.some((x) => x.op === 'balances') && !state.calls.some((x) => x.op === 'verify'), state.calls.map((x) => x.op).join());
  c('relaunch: every request is still valid for the Worker', state.invalid.length === 0, state.invalid.join(' | '));
  await page.tap(T('tab-settings'));
  await page.tap(`${T('settings-source')} > summary`);
  await page.tap(T('exchange-disconnect'));
  await page.waitForFunction(() => /^Sample data$/.test((document.querySelector('.pc-scope')?.textContent ?? '').trim()), null, { timeout: 10000 });
  await page.waitForTimeout(500);
  const after = await readDoc(page);
  c('Disconnect returns to sample data and deletes the stored credential', after?.exchange === null && after?.app?.onboarding?.source === 'demo' && /Sample data/.test(await txt(T('onboarding-summary'))));
  const raw = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  c('nothing secret is left in storage', !sec.hide.some((s) => raw.includes(s)));
  c('only /v1/connect/* and /v1/fx/rates were used: nothing went to a model', !seen.requests.some((r) => /\/v1\/(explain|interpret|stt)/.test(r.url)) && seen.requests.filter((r) => /\/v1\//.test(r.url)).every((r) => /\/v1\/(connect|fx)\//.test(r.url)));
  c('no console or page errors', seen.errors.length === 0, seen.errors.join(' | '));
  await ctx.close();
}

async function all(browser) {
  fs.mkdirSync(SHOTS, { recursive: true });
  const secrets = await makeSecrets();
  for (const scheme of (process.env.SCHEMES ?? 'light,dark').split(',')) for (const provider of (process.env.PROVIDERS ?? 'bitpanda,coinbase,bybit').split(',')) await providerFlow(browser, provider, scheme, secrets);
}

export async function run({ page, viewport }) {
  baseUrl = page.url();
  if (viewport === 'mobile') return; // runs its own 390px contexts once, on the desktop pass
  const before = failures.length;
  await all(page.context().browser());
  if (failures.length > before) throw new Error(`${failures.length - before} exchange checks failed`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  baseUrl = process.argv[2] ?? baseUrl;
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  try {
    await all(browser);
  } finally {
    await browser.close();
  }
  console.log(`${checks} checks, ${failures.length} failures`);
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exit(1);
  }
}
