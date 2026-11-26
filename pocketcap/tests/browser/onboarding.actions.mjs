/**
 * Live browser actions for the Two Cents first run (Welcome -> Money source -> glasses tip -> Home,
 * Skip on every step) in the production app page (?demo=0, what the Even app WebView loads). A
 * finished or skipped first run is remembered on the phone and never shown again on reload.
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
  await page.goto(appUrl());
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
  const press = (id) => (touch ? page.tap(T(id)) : page.click(T(id)));
  const pick = async (id) => {
    await press(id);
    return page.isChecked(T(id));
  };
  const step = () => page.getAttribute(T('onboarding'), 'data-step');

  c('starts full-screen on Welcome, app hidden', (await step()) === 'welcome' && !(await page.isVisible(T('tabbar'))));
  c('Welcome: one sample-data sentence', /sample money data/.test(await txt(T('welcome-sample-note'))));
  c('skip control visible', await page.isVisible(T('onboarding-skip')));
  await press('onboarding-start');
  c('Money source: Sample data first and checked', (await step()) === '1' && (await page.isChecked(T('source-demo'))) && (await focused('onboarding-heading')));
  c('Robinhood is a quiet Soon row (guide closed); ether.fi is a real option', !(await page.isVisible(T('robinhood-guide'))) && !(await page.isVisible(T('etherfi-guide'))) && /Connect ether\.fi \(read-only\)/.test(await txt(`label:has(${T('source-etherfi')})`)));
  // Without the Two Cents server (this static page has no /health) ether.fi is visible but disabled.
  c('ether.fi disabled with "Needs the Two Cents server" when /health is unavailable', (await page.isDisabled(T('source-etherfi'))) && /Needs the Two Cents server/.test(await txt(`label:has(${T('source-etherfi')})`)));

  // Robinhood guide: brokerage unsupported, Wallet addresses only, in-app handoff to the wallet choice.
  await page.click(`${T('source-robinhood')} > summary`);
  c('Robinhood guide opens behind How it works', await page.isVisible(T('robinhood-guide')));
  const rh = await txt(T('robinhood-guide'));
  c('Robinhood guide: brokerage/custodial unsupported', /brokerage and custodial accounts are not supported/.test(rh) && /cash, stocks or crypto/.test(rh));
  c('Robinhood guide: Wallet public addresses incl. Robinhood Chain', /Robinhood Wallet is a separate self-custody wallet/.test(rh) && /including Robinhood Chain/.test(rh));
  c('Robinhood guide: not connected, no Avalanche/TON claim', /Not connected/.test(await txt(T('robinhood-status'))) && !/Avalanche|TON|Solana/.test(rh));
  c('Robinhood guide has no link', (await page.locator(`${T('robinhood-guide')} a, ${T('robinhood-guide')} [href]`).count()) === 0);
  const pagesBefore = ctx.pages().length;
  const urlBefore = page.url();
  await press('robinhood-to-wallet');
  c('Robinhood handoff switches to wallet choice in-app', (await page.isChecked(T('source-wallet'))) && (await page.isVisible(T('wallet-draft'))) && page.url() === urlBefore && ctx.pages().length === pagesBefore);
  c('Robinhood handoff note focused', (await focused('wallet-handoff')) && /does not pick the network/.test(await txt(T('wallet-handoff'))));
  c('Robinhood handoff picks no chain', (await page.locator(`${T('wallet-draft')} input[type=radio]:checked`).count()) === 0);
  c('Robinhood handoff adds no requests', requests.length === mark, String(requests.length - mark));
  await page.check(T('source-demo'));
  await page.check(T('source-wallet'));
  c('handoff note cleared on manual pick', (await page.locator(T('wallet-handoff')).count()) === 0);
  c('no chain preselected', (await page.locator(`${T('wallet-draft')} input[type=radio]:checked`).count()) === 0);
  await page.click(T('onboarding-next'));
  c('seven chain options in order', JSON.stringify(await page.locator(`${T('wallet-draft')} .ob-choice`).allTextContents()) === JSON.stringify(CHAIN_LABELS.map((x) => x[1])));
  c('hint asks for a chain first', /Choose a chain to see/.test(await txt(T('address-hint'))));
  c('focus on first invalid control (chain)', await focused('chain-ethereum'));
  c('blocked without chain/address', (await page.getAttribute(T('onboarding'), 'data-step')) === '1' && /Choose a chain/.test(await txt(T('chain-error'))) && (await txt(T('address-error'))).length > 0);
  await page.fill(T('wallet-address'), '0x123');
  await page.check(T('chain-base'));
  await page.click(T('onboarding-next'));
  c('invalid address blocked', (await page.getAttribute(T('onboarding'), 'data-step')) === '1' && /40 hexadecimal/.test(await txt(T('address-error'))));
  c('focus on address after address error', await focused('wallet-address'));
  c('error does not echo address', !(await txt(T('address-error'))).includes('0x123'));

  // Wrong-chain inputs are blocked with network-specific guidance; valid non-EVM inputs pass.
  const seenErrors = [];
  const tryAddr = async (chain, value) => {
    await pick(`chain-${chain}`);
    await page.fill(T('wallet-address'), value);
    await press('onboarding-next');
    const st = await step();
    if (st !== '1') return { step: st, err: '', hint: '', ph: null };
    const err = await txt(T('address-error'));
    seenErrors.push(err);
    return { step: st, err, hint: await txt(T('address-hint')), ph: await page.getAttribute(T('wallet-address'), 'placeholder') };
  };
  let r = await tryAddr('avalanche', AVAX_X);
  c('Avalanche rejects X-Chain with C-Chain guidance', r.step === '1' && /X-Chain and P-Chain addresses are not supported/.test(r.err) && /X-Chain and P-Chain/.test(r.hint) && r.ph === '0x…');
  r = await tryAddr('solana', ADDR);
  c('Solana rejects 0x address', r.step === '1' && /not a 0x EVM address/.test(r.err) && /Base58/.test(r.hint) && r.ph === 'Base58 public key');
  r = await tryAddr('ton', SOL);
  c('TON rejects Solana key', r.step === '1' && /48-character TON address/.test(r.err) && /Testnet/.test(r.hint) && r.ph === 'EQ… or UQ…');
  r = await tryAddr('robinhood', TON);
  c('Robinhood Chain rejects TON address', r.step === '1' && /40 hexadecimal/.test(r.err) && /not a Robinhood brokerage account/.test(r.hint));
  await pick('chain-ton');
  c('changing chain re-checks the shown error (TON input on TON clears it)', (await txt(T('address-error'))) === '' && (await page.getAttribute(T('wallet-address'), 'aria-invalid')) === null);
  c('wrong-chain errors never echo input', seenErrors.length === 4 && !seenErrors.some((e) => SECRETS.some((x) => e.includes(x))));
  r = await tryAddr('solana', SOL);
  c('valid Solana key advances to the glasses tip', r.step === 'tip');
  await press('onboarding-back');
  r = await tryAddr('ton', TON);
  c('valid TON address advances to the glasses tip', r.step === 'tip');
  await press('onboarding-back');
  c('back keeps TON chain', await page.isChecked(T('chain-ton')));
  await page.fill(T('wallet-address'), ADDR);
  await page.check(T('chain-ethereum'));
  await page.check(T('chain-arbitrum'));
  c('chain changeable', await page.isChecked(T('chain-arbitrum')));
  c('wallet copy says no on-chain reads', /does not query or read on-chain balances/.test(await txt(T('wallet-notice'))));
  await page.focus(T('wallet-address'));
  await page.keyboard.press('Enter');
  c('Enter in address form advances to the glasses tip (no Explanations step)', (await page.getAttribute(T('onboarding'), 'data-step')) === 'tip');
  c('focus on the tip heading after Enter', await focused('onboarding-heading'));
  c('Skip is offered on the tip too', await page.isVisible(T('onboarding-skip')));
  c('two-step progress (Money source, tip)', (await page.locator(`${T('onboarding')} .ob-dots span`).count()) === 2);
  c('no plan price in the first run', !/\$\d/.test(await txt(T('onboarding'))) && (await page.locator(`${T('onboarding')} ${T('plan-managed')}`).count()) === 0);
  c('no link or payment control in onboarding', (await page.locator(`${T('onboarding')} a, ${T('onboarding')} [href]`).count()) === 0);
  c('ChatGPT / OpenRouter are not offered at all', !/ChatGPT|OpenRouter/.test(await txt(T('onboarding'))) && (await page.locator('[data-testid^="ai-"]').count()) === 0 && (await page.locator(`${T('onboarding')} input[type=password]`).count()) === 0);

  await page.click(T('onboarding-back'));
  c('back to step 1 keeps chain', (await page.getAttribute(T('onboarding'), 'data-step')) === '1' && (await page.isChecked(T('chain-arbitrum'))) && (await page.inputValue(T('wallet-address'))) === ADDR);
  await page.check(T('chain-base'));
  await page.click(T('onboarding-next'));
  c('Continue shows the glasses tip', (await step()) === 'tip' && (await focused('onboarding-heading')) && /Ask from your glasses/.test(await txt(T('onboarding-heading'))));
  await press('onboarding-finish');
  c('finishing lands on Home, focus on its heading', (await step()) === 'done' && (await page.isVisible(T('home-safe'))) && (await focused('home-heading')));
  c('address not shown after completion', !(await page.content()).includes(ADDR) && (await page.locator(`:text("${ADDR}")`).count()) === 0);
  await press('tab-settings');
  await page.click(`${T('settings-source')} > summary`);
  c('Settings > Money source summarises the setup', /sample data/i.test(await txt(T('onboarding-summary'))) && /wallet on Base/.test(await txt(T('source-overview'))));
  c('summary names the network only', /Wallet on Base added for this session/.test(await txt(T('onboarding-draft'))));

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  c('no horizontal overflow (done)', overflow <= 0, String(overflow));

  // Remembered: a relaunch never shows the first run again, and keeps the choice (never the address).
  await page.waitForTimeout(450);
  await page.goto(appUrl());
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
  c('relaunch skips the finished first run (lands on Home)', (await page.getAttribute(T('phone-root'), 'data-first-run')) === 'false' && (await page.isVisible(T('home-safe'))));
  await press('tab-settings');
  await page.click(`${T('settings-source')} > summary`);
  c('relaunch keeps the choice: wallet on Base, address not kept', /wallet on Base/.test(await txt(T('source-overview'))) && /address isn’t kept/.test(await txt(T('onboarding-draft'))));
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  c('one versioned key, no address in it', JSON.stringify(Object.keys(JSON.parse(kept))) === '["two-cents:app:v1"]' && !SECRETS.some((x) => kept.includes(x)));

  // Skip on the glasses tip keeps the wallet draft, and Settings > Change shows exactly that draft.
  await freshLaunch(page);
  await page.waitForSelector(T('onboarding'));
  await press('onboarding-start');
  await page.check(T('source-wallet'));
  await page.check(T('chain-base'));
  await page.fill(T('wallet-address'), ADDR);
  await press('onboarding-next');
  c('valid wallet reaches the tip', (await step()) === 'tip');
  await press('onboarding-skip');
  c('Skip on the tip lands on Home', (await step()) === 'done' && (await page.isVisible(T('home-safe'))));
  await press('tab-settings');
  await page.click(`${T('settings-source')} > summary`);
  await page.click(T('onboarding-edit'));
  c('Change after a tip Skip shows the same wallet, network and address (no blank field)', (await page.isChecked(T('source-wallet'))) && (await page.isChecked(T('chain-base'))) && (await page.inputValue(T('wallet-address'))) === ADDR);
  await press('onboarding-next');
  c('…and that address is what the model validates', (await step()) === 'tip');
  await press('onboarding-skip');

  // Skip path from a fresh load: straight to Home; Change in Settings reopens the first run.
  await freshLaunch(page);
  await page.waitForSelector(T('onboarding'));
  await page.click(T('onboarding-skip'));
  c('Skip completes and lands on Home', (await step()) === 'done' && (await page.isVisible(T('home-safe'))));
  c('focus on the Home heading after Skip', await focused('home-heading'));
  await page.waitForTimeout(450);
  await page.reload();
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
  c('a skipped first run is never shown again', (await page.getAttribute(T('phone-root'), 'data-first-run')) === 'false');
  c('the production page has no demo controls', (await page.locator(T('checkout-panel')).count()) === 0 && (await page.locator(T('lens')).count()) === 0);
  await press('tab-settings');
  await page.click(`${T('settings-source')} > summary`);
  c('skipped setup reads as sample data', /sample data/i.test(await txt(T('onboarding-summary'))));
  await page.click(T('onboarding-edit'));
  c('Change reopens the first run at Money source', (await step()) === '1' && (await page.isVisible(T('onboarding-next'))) && (await focused('onboarding-heading')));
  const o2 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  c('no horizontal overflow (step 1)', o2 <= 0, String(o2));
  await page.check(T('source-wallet'));
  const o3 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  c('no horizontal overflow (wallet)', o3 <= 0, String(o3));

  const mine = requests.slice(mark).filter((r) => !r.url.startsWith(origin + '/') && !r.url.startsWith('data:') && !r.url.startsWith('blob:'));
  c('no off-origin requests', mine.length === 0, JSON.stringify(mine.map((r) => r.url)));
  c('no address in any URL or request body', !requests.some((q) => SECRETS.some((x) => q.url.includes(x) || q.body.includes(x))));
  const storage = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, location.href]));
  c('no address in storage, cookies or location', !SECRETS.some((x) => storage.includes(x)));
  c('no console/page errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

/** verify-local `--actions` entry: one flow per helper viewport, on the helper's browser. */
export async function run({ page, viewport }) {
  baseUrl = page.url();
  const before = failures.length;
  if (viewport === 'mobile') await flow(page.context().browser(), 'mobile', { width: 360, height: 740 }, true);
  else await flow(page.context().browser(), 'desktop', { width: 1280, height: 900 }, false);
  if (failures.length > before) throw new Error(`${failures.length - before} onboarding checks failed`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  baseUrl = process.argv[2] ?? baseUrl;
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  try {
    await flow(browser, 'desktop', { width: 1280, height: 900 }, false);
    await flow(browser, 'mobile', { width: 360, height: 740 }, true);
  } finally {
    await browser.close();
  }
  console.log(`${checks} checks, ${failures.length} failures`);
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exit(1);
  }
}
