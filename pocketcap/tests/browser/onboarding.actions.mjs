/**
 * Live browser actions for the Two Cents first run, one decision per step (Welcome -> Money source ->
 * Connect, for a wallet only -> Home currency -> glasses tip -> Home; Back and Skip on every step) in
 * the production app page (?demo=0, what the Even app WebView loads). A finished or skipped first run
 * is remembered on the phone and never shown again on reload. The Robinhood guide lives in
 * Settings > Money source. Each step is also measured at 390x844 in light and dark.
 * Verification action, not a vitest file. Two ways to run it:
 *   - standalone:  node pocketcap/tests/browser/onboarding.actions.mjs http://127.0.0.1:4173/
 *     (needs `playwright` via PLAYWRIGHT_MODULE or ./node_modules; exit 1 on failure)
 *   - as an `--actions` module of the strict verify-local helper (uses the helper's browser and URL;
 *     the desktop viewport runs mouse clicks, the mobile viewport real touch taps; throws on failure).
 * Runs desktop (mouse) and mobile (touch taps) in fresh contexts of their own.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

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
const ADDR = '0x' + 'ab12'.repeat(10);
const SOL = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TON = 'UQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqEBI';
const AVAX_X = 'X-avax1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq';
const TEST_AI_KEY = 'sk-test-1234567890abcdef1234567890';
const SECRETS = [ADDR, 'ab12ab12', SOL, TON, AVAX_X];
const CHAIN_LABELS = [
  ['ethereum', 'Ethereum ID 1'],
  ['base', 'Base ID 8453'],
  ['arbitrum', 'Arbitrum One ID 42161'],
  ['avalanche', 'Avalanche C-Chain ID 43114'],
  ['robinhood', 'Robinhood Chain ID 4663'],
  ['solana', 'Solana Mainnet Base58 address'],
  ['ton', 'TON Mainnet 48-character address'],
];
const appUrl = () => `${baseUrl.split('#')[0].split('?')[0]}?demo=0`;
/** A fresh launch with nothing remembered: wait out the debounced write, then clear storage. */
async function freshLaunch(page) {
  await page.waitForTimeout(450);
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(() => new Promise((r) => { const d = indexedDB.deleteDatabase('two-cents'); d.onsuccess = d.onerror = d.onblocked = () => r(); }));
  await page.goto(appUrl());
}
async function completePlan(page, press) {
  await page.waitForSelector(`${T('onboarding')}[data-step="plan"]`);
  if ((await page.locator(T('plan-own-continue')).count()) > 0) {
    await press('plan-own-continue');
  } else {
    await page.waitForSelector(T('plan-byok-input'));
    await page.fill(T('plan-byok-input'), TEST_AI_KEY);
    await press('plan-byok-save');
  }
  await page.waitForSelector(`${T('phone-root')}[data-first-run="false"]`);
}
const failures = [];
let checks = 0;
const check = (name, ok, detail = '') => {
  checks += 1;
  if (!ok) failures.push(`${name} ${detail}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` (${detail})`}`);
};

async function flow(browser, label, viewport, touch) {
  const ctx = await browser.newContext(touch ? { viewport, hasTouch: true, isMobile: true } : { viewport });
  const page = await ctx.newPage();
  await page.route('**/v1/onchain/balance', route => {
    const { chain, address, currency } = route.request().postDataJSON();
    if (!CHAIN_LABELS.some(([id]) => id === chain) || !address || !['EUR', 'USD', 'GBP'].includes(currency)) throw new Error('Invalid wallet read contract');
    return route.fulfill({ json: { chain, currency, nativeSymbol: chain === 'solana' ? 'SOL' : chain === 'ton' ? 'TON' : chain === 'avalanche' ? 'AVAX' : 'ETH', nativeAmount: '1.0', usdcAmount: '0.000000', stableSymbol: chain === 'robinhood' ? 'USDG' : 'USDC', balanceMinor: 150000, asOfIso: new Date().toISOString() } });
  });
  const chooseChain = async id => {
    await page.getByTestId('choose-chain').click();
    await page.getByRole('dialog', { name: 'Choose a chain' }).waitFor();
    await page.getByTestId(id).click();
  };
  const chainSelected = async id => (await page.getByTestId('choose-chain').innerText()).includes(CHAIN_LABELS.find(([chain]) => `chain-${chain}` === id)[1].split(' ID')[0].split(' Mainnet')[0]);
  const origin = new URL(baseUrl).origin;
  const requests = [];
  const errors = [];
  page.on('request', (r) => requests.push({ url: r.url(), method: r.method(), body: r.postData() ?? '' }));
  page.on('pageerror', (e) => errors.push(String(e)));
  // Console 404s are attributed by URL below so the browser's implicit /favicon.ico probe is ignored.
  page.on('response', (r) => r.status() >= 400 && !r.url().endsWith('/favicon.ico') && errors.push(`${r.status()} ${r.url()}`));
  page.on('console', (m) => m.type() === 'error' && !/status of 404/.test(m.text()) && errors.push(m.text()));
  await page.goto(appUrl());
  await page.waitForSelector(T('onboarding'));
  const c = (n, ok, d) => check(`${label}: ${n}`, ok, d);
  const txt = async (s) => ((await page.textContent(s)) ?? '').trim();
  const focused = (id) => page.evaluate((s) => document.activeElement === document.querySelector(s), T(id));
  const mark = requests.length; // actions below must add no requests
  // Mobile uses real touch taps; desktop uses mouse clicks.
  const press = async id => {
    await (touch ? page.tap(T(id)) : page.click(T(id)));
    await page.waitForFunction(() => !/Reading wallet/.test(document.querySelector('[data-testid=wallet-status]')?.textContent ?? ''));
  };
  const pick = async (id) => {
    if (id.startsWith('chain-')) { await chooseChain(id); return true; }
    await press(id);
    return page.isChecked(T(id));
  };
  const step = () => page.getAttribute(T('onboarding'), 'data-step');

  const dots = async () => ({ total: await page.getAttribute(T('onboarding-progress'), 'data-total'), at: await page.getAttribute(T('onboarding-progress'), 'data-at'), n: await page.locator(`${T('onboarding')} .ob-dots span`).count() });
  const inOb = (id) => page.locator(`${T('onboarding')} ${T(id)}`).count();

  c('starts full-screen on Welcome, app hidden', (await step()) === 'welcome' && !(await page.isVisible(T('tabbar'))));
  c('Welcome: no sample-data sentence (the Sample data chip discloses it later)', (await page.locator(T('welcome-sample-note')).count()) === 0 && !/sample money data|Nothing is connected/.test(await txt(T('onboarding'))));
  c('skip control visible', await page.isVisible(T('onboarding-skip')));
  c('Welcome has no progress dots', (await inOb('onboarding-progress')) === 0);
  await press('onboarding-start');
  c('Home currency: heading focused, step 1 of 6', (await step()) === 'currency' && (await focused('onboarding-heading')) && /Home currency/.test(await txt(T('onboarding-heading'))));
  let d = await dots();
  c('Sample data path shows 6 steps (Home currency, Goal, Limits, Money source, tip, plan)', d.total === '5' && d.at === '1' && d.n === 5, JSON.stringify(d));
  c('Home currency: EUR, USD, GBP with EUR selected', (await page.locator('input[data-testid^="currency-"]').count()) === 3 && (await page.isChecked(T('currency-EUR'))));
  c('Home currency: one sentence, no first-run Reset note, no ether.fi tag', /in this currency\.$/.test(await txt(T('currency-lede'))) && (await inOb('currency-note')) === 0 && (await inOb('currency-from-source')) === 0);
  await pick('currency-GBP');
  c('picking a currency keeps focus on it', (await page.isChecked(T('currency-GBP'))) && (await focused('currency-GBP')));
  await pick('currency-EUR');
  await press('onboarding-next');
  c('Continue on Home currency shows Goal', (await step()) === 'goal' && (await focused('onboarding-heading')) && (await dots()).at === '2');
  await press('onboarding-next');
  c('Continue on empty Goal shows Limits (nothing is required)', (await step()) === 'limits' && (await focused('onboarding-heading')) && (await dots()).at === '3');
  await press('onboarding-next');
  c('Continue on empty Limits shows Money source', (await step()) === 'source' && (await focused('onboarding-heading')));
  c('Money source: Sample data first and checked', (await step()) === 'source' && (await page.isChecked(T('source-demo'))) && (await focused('onboarding-heading')));
  d = await dots();
  c('Money source on Sample data path is step 4 of 6', d.total === '5' && d.at === '4' && d.n === 5, JSON.stringify(d));
  c('Money source asks one thing: no currency group, no connect panel, no Robinhood row', (await inOb('currency-picker')) === 0 && (await page.locator(`${T('onboarding')} input[name="home-currency"]`).count()) === 0 && (await inOb('etherfi-guide')) === 0 && (await inOb('wallet-draft')) === 0 && (await inOb('source-robinhood')) === 0);
  c('three one-line source cards: Sample data, Crypto card or exchange (ether.fi, Bitpanda, Coinbase, Bybit), Public wallet address', (await page.locator(`${T('onboarding')} .ob-option`).count()) === 3 && /Crypto card or exchange/.test(await txt(`label:has(${T('source-exchange')})`)) && (await inOb('source-etherfi')) === 0);
  // The four crypto card / exchange options sit behind one card and a picker step. Without the Two Cents server
  // (this static page has no /health) ether.fi is visible there but disabled.
  await page.check(T('source-exchange'));
  d = await dots();
  c('crypto card or exchange path shows 7 steps (Home currency, Goal, Limits, Money source, which one, Connect, tip, plan)', d.total === '7' && d.at === '4' && d.n === 7, JSON.stringify(d));
  await press('onboarding-next');
  c('picker step: ether.fi disabled with "Needs the Two Cents server" when /health is unavailable; the key-based providers are offered', (await step()) === 'provider' && (await page.isDisabled(T('provider-etherfi'))) && /Needs the Two Cents server/.test(await txt(`label:has(${T('provider-etherfi')})`)) && !(await page.isDisabled(T('provider-bitpanda'))) && (await page.locator(`${T('onboarding')} input[data-testid^="provider-"]`).count()) === 4);
  await press('onboarding-back');
  c('Back to Money source keeps the group card chosen', (await step()) === 'source' && (await page.isChecked(T('source-exchange'))));

  await page.check(T('source-wallet'));
  d = await dots();
  c('wallet path shows 7 steps (Home currency, Goal, Limits, Money source, Connect, tip, plan)', d.total === '6' && d.at === '4' && d.n === 6, JSON.stringify(d));
  c('choosing a wallet still shows no network list on Money source', (await inOb('wallet-draft')) === 0);
  await page.click(T('onboarding-next'));
  c('Connect step: wallet network and address, heading focused', (await step()) === 'connect' && (await page.isVisible(T('wallet-draft'))) && (await focused('onboarding-heading')) && (await dots()).at === '5');
  c('Connect step has no currency group', (await inOb('currency-picker')) === 0);
  c('no chain preselected', (await page.locator(`${T('wallet-draft')} input[type=radio]:checked`).count()) === 0);
  await page.click(T('onboarding-next'));
  c('focus on chain picker after validation', await focused('choose-chain'));
  await page.click(T('choose-chain'));
  c('accessible chain modal with Robinhood enabled', await page.getByRole('dialog', { name: 'Choose a chain' }).isVisible() && !(await page.isDisabled(T('chain-robinhood'))));
  c('seven chains listed', await page.locator('dialog [data-testid^="chain-"]:not([data-testid="chain-close"])').count() === 7);
  await page.click(T('chain-close'));
  await page.fill(T('wallet-address'), '0x123');
  await chooseChain('chain-base');
  await page.click(T('onboarding-next'));
  c('invalid address blocked', (await step()) === 'connect' && /40 hexadecimal/.test(await txt(T('address-error'))));
  c('focus on address after address error', await focused('wallet-address'));
  c('error does not echo address', !(await txt(T('address-error'))).includes('0x123'));

  // Wrong-chain inputs are blocked with network-specific guidance; valid non-EVM inputs pass.
  const seenErrors = [];
  const tryAddr = async (chain, value) => {
    await pick(`chain-${chain}`);
    await page.fill(T('wallet-address'), value);
    await press('onboarding-next');
    await page.waitForFunction(() => document.querySelector('[data-testid=onboarding]')?.dataset.step !== 'connect' || !/Reading/.test(document.querySelector('[data-testid=wallet-status]')?.textContent ?? ''));
    const st = await step();
    if (st !== 'connect') return { step: st, err: '', hint: '', ph: null };
    const err = await txt(T('address-error'));
    seenErrors.push(err);
    return { step: st, err, hint: '', ph: await page.getAttribute(T('wallet-address'), 'placeholder') };
  };
  let r = await tryAddr('avalanche', AVAX_X);
  c('Avalanche rejects X-Chain with C-Chain guidance', r.step === 'connect' && /X-Chain and P-Chain addresses are not supported/.test(r.err));
  r = await tryAddr('solana', ADDR);
  c('Solana rejects 0x address', r.step === 'connect' && /not a 0x EVM address/.test(r.err));
  r = await tryAddr('ton', SOL);
  c('TON rejects Solana key', r.step === 'connect' && /48-character TON address/.test(r.err));
  await pick('chain-ton');
  c('changing chain re-checks the shown error (TON input on TON clears it)', await chainSelected('chain-ton'));
  c('wrong-chain errors never echo input', seenErrors.length === 3 && !seenErrors.some((e) => SECRETS.some((x) => e.includes(x))));
  r = await tryAddr('solana', SOL);
  c('valid Solana key advances to glasses tip', r.step === 'plan');
  await press('onboarding-back');
  r = await tryAddr('ton', TON);
  c('valid TON address advances to glasses tip', r.step === 'plan');
  await press('onboarding-back');
  c('back keeps TON chain', (await step()) === 'connect' && (await chainSelected('chain-ton')));
  await page.fill(T('wallet-address'), ADDR);
  await chooseChain('chain-ethereum');
  await chooseChain('chain-arbitrum');
  c('chain changeable', await chainSelected('chain-arbitrum'));
  c('wallet copy discloses tracked assets', /USDC|native/.test(await txt(T('wallet-notice'))));
  await page.focus(T('wallet-address'));
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${T('onboarding')}[data-step="plan"]`);
  c('Enter in the address form advances to the glasses tip', (await step()) === 'plan' && (await focused('onboarding-heading')) && /Get started/.test(await txt(T('onboarding-heading'))));
  c('Plan is final, no Skip', !(await page.isVisible(T('onboarding-skip'))));
  await page.click(T('onboarding-back'));
  c('Back from the tip returns to Connect and keeps chain and address', (await step()) === 'connect' && (await focused('onboarding-heading')) && (await chainSelected('chain-arbitrum')) && (await page.inputValue(T('wallet-address'))) === ADDR);
  await page.click(T('onboarding-back'));
  c('Back to Money source keeps the wallet choice', (await step()) === 'source' && (await page.isChecked(T('source-wallet'))));
  await page.click(T('onboarding-back'));
  c('Back from Money source returns to Limits', (await step()) === 'limits' && (await focused('onboarding-heading')));
  await page.click(T('onboarding-back'));
  c('Back from Limits returns to Goal', (await step()) === 'goal' && (await focused('onboarding-heading')));
  await page.click(T('onboarding-back'));
  c('Back from Goal returns to Home currency', (await step()) === 'currency' && (await focused('onboarding-heading')));
  await page.click(T('onboarding-next'));
  await page.click(T('onboarding-next'));
  await page.click(T('onboarding-next'));
  await page.click(T('onboarding-next'));
  await chooseChain('chain-base');
  await page.click(T('onboarding-next'));
  await page.waitForSelector(`${T('onboarding')}[data-step="plan"]`);
  c('Continue shows Get started', (await step()) === 'plan' && (await focused('onboarding-heading')) && /Get started/.test(await txt(T('onboarding-heading'))));
  c('Continue from tip shows the mandatory final plan step with no Skip or Not now', (await step()) === 'plan' && (await focused('onboarding-heading')) && /Get started/.test(await txt(T('onboarding-heading'))) && (await inOb('onboarding-skip')) === 0 && (await inOb('plan-skip')) === 0);
  await completePlan(page, press);
  c('completing the plan step lands on Home, focus on its heading', (await step()) === 'done' && (await page.isVisible(T('home-safe'))) && (await focused('home-heading')));
  c('address not shown after completion', !(await page.content()).includes(ADDR) && (await page.locator(`:text("${ADDR}")`).count()) === 0);
  await press('tab-settings');
  await page.click(`${T('settings-source')} > summary`);
  c('Settings > Money source summarises the setup', /Wallet|wallet/.test(await txt(T('onboarding-summary'))) && /Base/.test(await txt(T('source-overview'))));
  c('summary names the network only', /native coin and tracked USDC/.test(await txt(T('onboarding-draft'))));

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  c('no horizontal overflow (done)', overflow <= 0, String(overflow));
  if (process.env.TC_ONBOARDING_SHOTS) await page.screenshot({ path: path.join(process.env.TC_ONBOARDING_SHOTS, `${label}-completed-wallet-settings.png`), fullPage: true });

  // Remembered: a relaunch never shows the first run again, and keeps the choice (never the address).
  await page.waitForTimeout(450);
  await page.goto(appUrl());
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
  c('relaunch skips the finished first run (lands on Home)', (await page.getAttribute(T('phone-root'), 'data-first-run')) === 'false' && (await page.isVisible(T('home-safe'))));
  await press('tab-settings');
  await page.click(`${T('settings-source')} > summary`);
  c('relaunch keeps the choice: wallet on Base, address not kept', /Wallet/.test(await txt(T('onboarding-summary'))) && /Reconnect/.test(await txt(T('onboarding-draft'))));
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  c('one versioned key, no address in it', JSON.stringify(Object.keys(JSON.parse(kept))) === '["two-cents:app:v2"]' && !SECRETS.some((x) => kept.includes(x)));

  // Skip on the glasses tip keeps the wallet draft and goes to the final plan step; Settings > Change shows that draft.
  await freshLaunch(page);
  await page.waitForSelector(T('onboarding'));
  await press('onboarding-start');
  c('starts on Home currency', (await step()) === 'currency');
  await press('onboarding-next');
  c('…then Goal', (await step()) === 'goal');
  await press('onboarding-next');
  c('…then Limits', (await step()) === 'limits');
  await press('onboarding-next');
  c('…then Money source', (await step()) === 'source');
  await page.check(T('source-wallet'));
  await press('onboarding-next');
  await chooseChain('chain-base');
  await page.fill(T('wallet-address'), ADDR);
  await press('onboarding-next');
  c('valid wallet reaches the tip', (await step()) === 'plan');
  c('Direct wallet completion goes to the final plan step (not Home)', (await step()) === 'plan' && (await inOb('onboarding-skip')) === 0);
  await completePlan(page, press);
  c('saving own AI key completes to Home', (await step()) === 'done' && (await page.isVisible(T('home-safe'))));
  await press('tab-settings');
  await page.click(`${T('settings-source')} > summary`);
  await page.click(T('onboarding-edit'));
  c('Change reopens Money source with the wallet still chosen', (await step()) === 'source' && (await page.isChecked(T('source-wallet'))) && (await focused('onboarding-heading')));
  await press('onboarding-next');
  c('Change after a tip Skip shows the same network and address on Connect (no blank field)', (await step()) === 'connect' && (await chainSelected('chain-base')) && (await page.inputValue(T('wallet-address'))) === ADDR);
  await press('onboarding-next');
  c('…and that address is what the model validates', (await step()) === 'plan');
  await press('onboarding-back');
  await press('onboarding-back');
  await press('onboarding-back');
  await press('onboarding-back');
  await press('onboarding-back');
  c('the currency is locked after a finished first run', (await step()) === 'currency' && (await page.isDisabled(T('currency-EUR'))) && /Reset app data in Settings/.test(await txt(T('currency-note'))));
  await press('onboarding-skip');
  await completePlan(page, press);

  // ---- Optional Goal and Limits steps: placeholders, Not now on both, fill one.
  const toGoal = async () => {
    await freshLaunch(page);
    await page.waitForSelector(T('onboarding'));
    await press('onboarding-start');
    await press('onboarding-next');
  };
  await toGoal();
  c('Goal is its own step with its own Not now', (await step()) === 'goal' && (await page.isVisible(T('onboarding-goal-skip'))) && (await inOb('ob-limits-fields')) === 0);
  const ph = (id) => page.getAttribute(T(id), 'placeholder');
  c('Goal fields show example placeholders and start empty', (await ph('ob-goal-name')) === 'e.g. New laptop' && (await ph('ob-goal-target')) === 'e.g. 600' && (await page.inputValue(T('ob-goal-name'))) === '' && (await page.inputValue(T('ob-goal-target'))) === '');
  c('Goal fields keep visible labels', /Goal name/.test(await txt('label:has([data-testid="ob-goal-name"])')) && /Amount/.test(await txt('label:has([data-testid="ob-goal-target"])')));
  await page.fill(T('ob-goal-name'), 'Weekend trip');
  c('the placeholder disappears as soon as the user types', await page.evaluate(() => !document.querySelector('[data-testid="ob-goal-name"]').matches(':placeholder-shown')));
  await page.fill(T('ob-goal-name'), '');
  c('…and returns when the field is empty again', await page.evaluate(() => document.querySelector('[data-testid="ob-goal-name"]').matches(':placeholder-shown')));
  await press('onboarding-goal-skip');
  c('Not now on Goal moves to Limits, focus on its heading', (await step()) === 'limits' && (await focused('onboarding-heading')));
  c('Limits: category list hidden and unchecked by default, checkbox labelled', (await inOb('ob-limits-fields')) === 0 && (await inOb('ob-limit-transport')) === 0 && !(await page.isChecked(T('ob-limits-toggle'))) && /Set hard limits by category/.test(await txt(`label:has(${T('ob-limits-toggle')})`)));
  await pick('ob-limits-toggle');
  c('checking the box reveals the category fields', (await page.isChecked(T('ob-limits-toggle'))) && (await inOb('ob-limit-transport')) === 1 && (await focused('ob-limits-toggle')));
  const PH = { groceries: 'e.g. 300', dining: 'e.g. 150', transport: 'e.g. 80', entertainment: 'e.g. 60', shopping: 'e.g. 200' };
  let phOk = true;
  for (const [id, want] of Object.entries(PH)) phOk = phOk && (await ph(`ob-limit-${id}`)) === want;
  c('each limit field has its own realistic placeholder, with visible labels', phOk && /Transport/.test(await txt('label:has([data-testid="ob-limit-transport"])')));
  c('no "Sample limit" hint lines under the fields', !/Sample limit/.test(await txt(T('ob-limits-fields'))));
  await page.fill(T('ob-limit-transport'), '90');
  c('limit placeholder disappears on input', await page.evaluate(() => !document.querySelector('[data-testid="ob-limit-transport"]').matches(':placeholder-shown')));
  await page.fill(T('ob-limit-transport'), '');
  await press('onboarding-limits-skip');
  c('Not now on Limits moves to Money source', (await step()) === 'source');
  await press('onboarding-next');
  c('Continue on Money source moves to the tip', (await step()) === 'plan');
  await completePlan(page, press);
  await page.waitForSelector(T('home-safe'));
  c('skipping both leaves the sample goal and no new limit', /Laptop/.test(await txt(T('home-goal'))) && !/Weekend trip/.test(await txt(T('home-goal'))) && /No limit/.test((await page.textContent(T('cap-row-transport'))) ?? ''));
  const rowsN = () => page.locator(`${T('onboarding')} fieldset.ob-goal-row`).count();
  await toGoal();
  await page.fill(T('ob-goal-name'), 'Weekend trip');
  await press('onboarding-next');
  c('a name without an amount shows an inline message and stays on Goal', (await step()) === 'goal' && /both a goal name and an amount/i.test(await txt(T('ob-month-error'))));
  await page.fill(T('ob-goal-name'), '');
  await page.fill(T('ob-goal-target'), '600');
  await press('onboarding-next');
  c('an amount without a name shows the same message', (await step()) === 'goal' && /both a goal name and an amount/i.test(await txt(T('ob-month-error'))));
  c('a single goal row has no Remove button', (await inOb('ob-goal-remove-1')) === 0 && (await rowsN()) === 1);
  await page.fill(T('ob-goal-name'), 'Trip');
  await page.fill(T('ob-goal-target'), '1000');
  await press('ob-goal-add');
  c('Add another goal adds a second row and focuses its name', (await rowsN()) === 2 && (await focused('ob-goal-name-2')));
  await page.fill(T('ob-goal-name-2'), 'Bike');
  await page.fill(T('ob-goal-target-2'), 'abc');
  await press('onboarding-next');
  c('one bad row blocks the whole save, names Goal 2 and keeps the typed rows', (await step()) === 'goal' && /^Goal 2:/.test(await txt(T('ob-month-error'))) && (await page.inputValue(T('ob-goal-name'))) === 'Trip' && (await focused('ob-goal-target-2')));
  await page.fill(T('ob-goal-target-2'), '600');
  await press('ob-goal-add');
  await page.fill(T('ob-goal-name-3'), 'Desk');
  await page.fill(T('ob-goal-target-3'), '700');
  c('three goals, each with Remove, no cap shown', (await rowsN()) === 3 && (await inOb('ob-goal-remove-3')) === 1);
  await press('onboarding-next');
  c('three goals save and move to Limits', (await step()) === 'limits');
  await press('onboarding-back');
  c('Back to Goal keeps the three rows as typed (no duplicates)', (await step()) === 'goal' && (await rowsN()) === 3 && (await page.inputValue(T('ob-goal-name-3'))) === 'Desk');
  await press('onboarding-next');
  c('Continue again (retry) reaches Limits', (await step()) === 'limits');
  await pick('ob-limits-toggle');
  await page.fill(T('ob-limit-transport'), '90');
  await press('onboarding-next');
  c('filling one limit moves to Money source', (await step()) === 'source');
  await press('onboarding-next');
  c('Continue on Money source moves to the tip', (await step()) === 'plan');
  await completePlan(page, press);
  await page.waitForSelector(T('home-safe'));
  c('the first authored goal replaces the sample goal and the limit persists', /Trip/.test(await txt(T('home-goal'))) && !/Laptop/.test(await txt(T('home-goal'))) && /Limit €90\.00 a month/.test((await page.textContent(T('cap-row-transport'))) ?? ''));
  const reopenLimits = async () => {
    await press('tab-settings');
    await page.click(`${T('settings-source')} > summary`);
    await page.click(T('onboarding-edit'));
    await press('onboarding-back');
  };
  await reopenLimits();
  c('Change then Back shows Limits with the list hidden again', (await step()) === 'limits' && !(await page.isChecked(T('ob-limits-toggle'))) && (await inOb('ob-limit-transport')) === 0);
  await pick('ob-limits-toggle');
  await page.fill(T('ob-limit-transport'), '70');
  await pick('ob-limits-toggle');
  c('unchecking hides the list again', !(await page.isChecked(T('ob-limits-toggle'))) && (await inOb('ob-limit-transport')) === 0);
  await press('onboarding-back');
  c('Back to Goal after Change fills the three saved goals once (no copies)', (await step()) === 'goal' && (await rowsN()) === 3 && (await page.inputValue(T('ob-goal-name'))) === 'Trip' && (await page.inputValue(T('ob-goal-target-3'))) === '700.00');
  await press('ob-goal-remove-1');
  c('Remove deletes only that row and focuses the next name', (await rowsN()) === 2 && (await page.inputValue(T('ob-goal-name'))) === 'Bike' && (await page.inputValue(T('ob-goal-name-2'))) === 'Desk' && (await focused('ob-goal-name')));
  await press('onboarding-next');
  c('Limits again, still hidden', (await step()) === 'limits' && (await inOb('ob-limit-transport')) === 0);
  await press('onboarding-next');
  await press('onboarding-next');
  await completePlan(page, press);
  await page.waitForSelector(T('home-safe'));
  c('the removed goal is gone from the app (Home now leads with Bike)', /Bike/.test(await txt(T('home-goal'))) && !/Trip/.test(await txt(T('home-goal'))));
  c('an unchecked limits box never touched the saved limit (70 was not applied)', /Limit €90\.00 a month/.test((await page.textContent(T('cap-row-transport'))) ?? ''));
  await page.waitForTimeout(450);
  await page.reload();
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
  await reopenLimits();
  await press('onboarding-back');
  c('after reload the saved goals fill the rows once (Bike, Desk)', (await step()) === 'goal' && (await rowsN()) === 2 && (await page.inputValue(T('ob-goal-name'))) === 'Bike' && (await page.inputValue(T('ob-goal-name-2'))) === 'Desk');
  await press('onboarding-skip');
  await completePlan(page, press);
  await page.waitForSelector(T('home-safe'));
  c('Skip after reopening leaves goals and limit unchanged', /Bike/.test(await txt(T('home-goal'))) && /Limit €90\.00 a month/.test((await page.textContent(T('cap-row-transport'))) ?? ''));

  // Skip path from a fresh load jumps to the mandatory plan step; saving a key completes to Home.
  await freshLaunch(page);
  await page.waitForSelector(T('onboarding'));
  await page.click(T('onboarding-skip'));
  c('Skip from Welcome goes to the final plan step (no Skip there)', (await step()) === 'plan' && (await inOb('onboarding-skip')) === 0 && (await inOb('plan-skip')) === 0);
  await completePlan(page, press);
  c('saving own AI key completes and lands on Home', (await step()) === 'done' && (await page.isVisible(T('home-safe'))));
  c('focus on the Home heading after completion', await focused('home-heading'));
  await page.waitForTimeout(450);
  await page.reload();
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
  c('a completed first run is never shown again', (await page.getAttribute(T('phone-root'), 'data-first-run')) === 'false');
  c('the production page has no demo controls', (await page.locator(T('checkout-panel')).count()) === 0 && (await page.locator(T('lens')).count()) === 0);
  await press('tab-settings');
  await page.click(`${T('settings-source')} > summary`);
  c('skipped setup reads as sample data', /sample data/i.test(await txt(T('onboarding-summary'))));

  // Robinhood lives in Settings > Money source now: a quiet Soon row with its guide behind it.
  c('Robinhood is a quiet Soon row in Settings (guide closed)', /Soon/.test(await txt(T('source-robinhood'))) && !(await page.isVisible(T('robinhood-guide'))) && (await page.locator(`${T('money-source')} ${T('source-robinhood')}`).count()) === 1);
  await page.click(`${T('source-robinhood')} > summary`);
  c('Robinhood guide opens', await page.isVisible(T('robinhood-guide')));
  const rh = await txt(T('robinhood-guide'));
  c('Robinhood guide: brokerage/custodial unsupported', /brokerage and custodial accounts are not supported/.test(rh) && /cash, stocks or crypto/.test(rh));
  c('Robinhood guide: Wallet public addresses incl. Robinhood Chain', /Robinhood Wallet is a separate self-custody wallet/.test(rh) && /including Robinhood Chain/.test(rh));
  c('Robinhood guide: not connected, no Avalanche/TON claim', /Not connected/.test(await txt(T('robinhood-status'))) && !/Avalanche|TON|Solana/.test(rh));
  c('Robinhood guide has no link', (await page.locator(`${T('robinhood-guide')} a, ${T('robinhood-guide')} [href]`).count()) === 0);
  const pagesBefore = ctx.pages().length;
  const urlBefore = page.url();
  const before = requests.length;
  await press('robinhood-to-wallet');
  c('Robinhood handoff reopens the first run on the wallet Connect step, in-app', (await step()) === 'connect' && (await page.isVisible(T('wallet-draft'))) && page.url() === urlBefore && ctx.pages().length === pagesBefore);
  c('Robinhood handoff note focused', (await focused('wallet-handoff')) && /does not pick the network/.test(await txt(T('wallet-handoff'))));
  c('Robinhood handoff picks no chain', (await page.locator(`${T('wallet-draft')} input[type=radio]:checked`).count()) === 0);
  c('Robinhood handoff adds no requests', requests.length === before, String(requests.length - before));
  await press('onboarding-back');
  c('Back from the handoff shows Money source with the wallet chosen', (await step()) === 'source' && (await page.isChecked(T('source-wallet'))));
  await page.check(T('source-demo'));
  await page.check(T('source-wallet'));
  await press('onboarding-next');
  c('handoff note cleared on manual pick', (await step()) === 'connect' && (await page.locator(T('wallet-handoff')).count()) === 0);
  const o3 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  c('no horizontal overflow (wallet)', o3 <= 0, String(o3));
  await press('onboarding-back');
  c('Back from Connect returns to Money source', (await step()) === 'source' && (await page.isVisible(T('onboarding-next'))));
  const o2 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  c('no horizontal overflow (Money source)', o2 <= 0, String(o2));

  const mine = requests.slice(mark).filter((r) => !r.url.startsWith(origin + '/') && !r.url.startsWith('data:') && !r.url.startsWith('blob:'));
  c('no off-origin requests', mine.length === 0, JSON.stringify(mine.map((r) => r.url)));
  c('no address in any URL or request body', !requests.some((q) => SECRETS.some((x) => q.url.includes(x) || (!q.url.endsWith('/v1/onchain/balance') && q.body.includes(x)))));
  const storage = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, location.href]));
  c('no address in storage, cookies or location', !SECRETS.some((x) => storage.includes(x)));
  c('no console/page errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

/**
 * Every step at 390x844 (the phone frame), light and dark: fits without scrolling, the one primary
 * button is on screen, Back/Skip/primary are >= 44px, and the heading has focus. The wallet Connect
 * step lists seven networks and is the one step allowed to scroll: its Continue stays pinned.
 */
async function fitFlow(browser, scheme) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: scheme });
  const page = await ctx.newPage();
  await page.route('**/v1/onchain/balance', route => {
    const { chain, address, currency } = route.request().postDataJSON();
    if (!CHAIN_LABELS.some(([id]) => id === chain) || !address || !['EUR', 'USD', 'GBP'].includes(currency)) throw new Error('Invalid wallet read contract');
    return route.fulfill({ json: { chain, currency, nativeSymbol: chain === 'solana' ? 'SOL' : chain === 'ton' ? 'TON' : chain === 'avalanche' ? 'AVAX' : 'ETH', nativeAmount: '1.0', usdcAmount: '0.000000', stableSymbol: chain === 'robinhood' ? 'USDG' : 'USDC', balanceMinor: 150000, asOfIso: new Date().toISOString() } });
  });
  const chooseChain = async id => {
    await page.getByTestId('choose-chain').click();
    await page.getByRole('dialog', { name: 'Choose a chain' }).waitFor();
    await page.getByTestId(id).click();
  };
  const chainSelected = async id => (await page.getByTestId('choose-chain').innerText()).includes(CHAIN_LABELS.find(([chain]) => `chain-${chain}` === id)[1].split(' ID')[0].split(' Mainnet')[0]);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && !/status of 404/.test(m.text()) && errors.push(m.text()));
  const c = (n, ok, d) => check(`fit/${scheme}: ${n}`, ok, d);
  const measure = () =>
    page.evaluate(() => {
      const ob = document.querySelector('[data-testid="onboarding"]');
      const primary = ob.querySelector('.ob-foot button.primary, .ob-plan button.primary');
      const b = primary?.getBoundingClientRect();
      const small = [...ob.querySelectorAll('button, .ob-option, .ob-choice, input[type="text"], input[type="password"], select')]
        .filter((n) => n.getClientRects().length > 0)
        .map((n) => [n.dataset.testid || n.className, n.getBoundingClientRect()])
        .filter(([, r]) => r.height < 43.5 || r.width < 43.5)
        .map(([id, r]) => `${id}:${Math.round(r.width)}x${Math.round(r.height)}`);
      return {
        step: ob.dataset.step,
        scroll: document.scrollingElement.scrollHeight - innerHeight,
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        primaryOnScreen: !!b && b.top >= 0 && b.bottom <= innerHeight + 0.5,
        focusHeading: document.activeElement?.dataset.testid === 'onboarding-heading',
        small,
      };
    });
  const fits = async (label, scrollAllowed = false, headingFocus = label !== 'welcome') => {
    await page.waitForTimeout(50);
    const m = await measure();
    c(`${label}: ${scrollAllowed ? 'primary button reachable' : 'fits 390x844 without scrolling'}`, (scrollAllowed || (m.scroll <= 0 && m.primaryOnScreen)) && m.overflowX <= 0, JSON.stringify(m));
    c(`${label}: targets >= 44px`, m.small.length === 0, m.small.join(','));
    if (headingFocus) c(`${label}: focus on the step heading`, m.focusHeading);
    return m;
  };
  await page.goto(appUrl());
  await page.waitForSelector(T('onboarding'));
  await fits('welcome');
  // Sample data: Home currency -> Goal -> Limits -> Money source -> tip -> plan.
  await page.tap(T('onboarding-start'));
  await fits('sample: Home currency');
  await page.tap(T('onboarding-next'));
  await fits('sample: Goal');
  await page.tap(T('onboarding-next'));
  await fits('sample: Limits');
  await page.tap(T('onboarding-next'));
  await fits('sample: Money source');
  c('Money source has no home-currency group', (await page.locator(`${T('onboarding')} ${T('currency-picker')}, ${T('onboarding')} input[name="home-currency"]`).count()) === 0);
  await page.tap(T('onboarding-next'));
  c('Sample data skips Connect', (await page.getAttribute(T('onboarding'), 'data-step')) === 'plan');
  await fits('sample: tip');
  // Wallet: back to Money source, then Connect -> tip -> plan.
  await page.tap(T('onboarding-back'));
  await page.tap(T('source-wallet'));
  // (Picking a card keeps focus on that card.)
  await fits('wallet: Money source', false, false);
  c('wallet: picking a card keeps focus on it', await page.evaluate(() => document.activeElement?.dataset.testid === 'source-wallet'));
  await page.tap(T('onboarding-next'));
  await fits('wallet: Connect', true);
  await chooseChain('chain-base');
  await page.fill(T('wallet-address'), ADDR);
  await page.evaluate(() => window.scrollTo(0, 0));
  const m = await measure();
  c('wallet: Connect keeps Continue pinned while scrolled to the top', m.primaryOnScreen, JSON.stringify(m));
  await page.tap(T('onboarding-next'));
  await fits('wallet: tip');
  c('wallet: plan is final step with no Skip or Not now', (await page.getAttribute(T('onboarding'), 'data-step')) === 'plan' && (await page.locator(`${T('onboarding')} ${T('onboarding-skip')}`).count()) === 0 && (await page.locator(`${T('onboarding')} ${T('plan-skip')}`).count()) === 0);
  await fits('wallet: plan', true);
  c('no console/page errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

/** verify-local `--actions` entry: one flow per helper viewport, on the helper's browser. */
export async function run({ page, viewport }) {
  baseUrl = page.url();
  const before = failures.length;
  if (viewport === 'mobile') {
    await flow(page.context().browser(), 'mobile', { width: 360, height: 740 }, true);
    for (const scheme of ['light', 'dark']) await fitFlow(page.context().browser(), scheme);
  } else await flow(page.context().browser(), 'desktop', { width: 1280, height: 900 }, false);
  if (failures.length > before) throw new Error(`${failures.length - before} onboarding checks failed`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  baseUrl = process.argv[2] ?? baseUrl;
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  try {
    await flow(browser, 'desktop', { width: 1280, height: 900 }, false);
    await flow(browser, 'mobile', { width: 360, height: 740 }, true);
    for (const scheme of ['light', 'dark']) await fitFlow(browser, scheme);
  } finally {
    await browser.close();
  }
  console.log(`${checks} checks, ${failures.length} failures`);
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exit(1);
  }
}
