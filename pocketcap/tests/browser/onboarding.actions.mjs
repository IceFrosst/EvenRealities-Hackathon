/**
 * Live browser actions for the Two Cents onboarding. Verification action, not a vitest file.
 *   npm --prefix pocketcap run build
 *   (cd pocketcap && ./node_modules/.bin/vite preview --port 4173 --strictPort --host 127.0.0.1) &
 *   node pocketcap/tests/browser/onboarding.actions.mjs http://127.0.0.1:4173/
 * Needs `playwright` (PLAYWRIGHT_MODULE or ./node_modules). Runs desktop and mobile; exit 1 on failure.
 */
import { createRequire } from 'node:module';
import path from 'node:path';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4173/';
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
const { chromium } = loadPlaywright();
const T = (id) => `[data-testid="${id}"]`;
const ADDR = '0x' + 'ab12'.repeat(10);
const failures = [];
let checks = 0;
const check = (name, ok, detail = '') => {
  checks += 1;
  if (!ok) failures.push(`${name} ${detail}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` (${detail})`}`);
};

async function run(browser, label, viewport) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  const origin = new URL(baseUrl).origin;
  const requests = [];
  const errors = [];
  page.on('request', (r) => requests.push({ url: r.url(), method: r.method(), body: r.postData() ?? '' }));
  page.on('pageerror', (e) => errors.push(String(e)));
  // Console 404s are attributed by URL below so the browser's implicit /favicon.ico probe is ignored.
  page.on('response', (r) => r.status() >= 400 && !r.url().endsWith('/favicon.ico') && errors.push(`${r.status()} ${r.url()}`));
  page.on('console', (m) => m.type() === 'error' && !/status of 404/.test(m.text()) && errors.push(m.text()));
  await page.goto(baseUrl);
  await page.waitForSelector(T('onboarding'));
  const c = (n, ok, d) => check(`${label}: ${n}`, ok, d);
  const txt = async (s) => ((await page.textContent(s)) ?? '').trim();
  const focused = (id) => page.evaluate((s) => document.activeElement === document.querySelector(s), T(id));
  const mark = requests.length; // actions below must add no requests

  c('starts at step 1 with Demo checked', (await page.getAttribute(T('onboarding'), 'data-step')) === '1' && (await page.isChecked(T('source-demo'))));
  c('skip control visible', await page.isVisible(T('onboarding-skip')));

  await page.check(T('source-etherfi'));
  const guide = await txt(T('etherfi-guide'));
  c('ether.fi guide read-only Balances, not connected', /read-only Balances/.test(guide) && /Not connected/.test(guide) && !/Connected\b(?!:)/.test(guide.replace(/Not connected/g, '')));

  await page.check(T('source-wallet'));
  c('no chain preselected', (await page.locator(`${T('wallet-draft')} input[type=radio]:checked`).count()) === 0);
  await page.click(T('onboarding-next'));
  c('focus on first invalid control (chain)', await focused('chain-ethereum'));
  c('blocked without chain/address', (await page.getAttribute(T('onboarding'), 'data-step')) === '1' && /Choose a chain/.test(await txt(T('chain-error'))) && (await txt(T('address-error'))).length > 0);
  await page.fill(T('wallet-address'), '0x123');
  await page.check(T('chain-base'));
  await page.click(T('onboarding-next'));
  c('invalid address blocked', (await page.getAttribute(T('onboarding'), 'data-step')) === '1' && /40 hexadecimal/.test(await txt(T('address-error'))));
  c('focus on address after address error', await focused('wallet-address'));
  c('error does not echo address', !(await txt(T('address-error'))).includes('0x123'));
  await page.fill(T('wallet-address'), ADDR);
  await page.check(T('chain-ethereum'));
  await page.check(T('chain-arbitrum'));
  c('chain changeable', await page.isChecked(T('chain-arbitrum')));
  c('wallet copy says no on-chain reads', /does not query or read on-chain balances/.test(await txt(T('wallet-notice'))));
  await page.focus(T('wallet-address'));
  await page.keyboard.press('Enter');
  c('Enter in address form advances to step 2', (await page.getAttribute(T('onboarding'), 'data-step')) === '2');
  c('focus on step 2 heading after Enter', await focused('onboarding-heading'));

  const plan = await txt(T('plan-managed'));
  c('monthly and discounted annual plans planned, unavailable', /\$2\/month or \$20\/year \(save \$4\)/.test(plan) && /Planned, unavailable/.test(plan));
  c('no link or payment control in onboarding', (await page.locator(`${T('onboarding')} a, ${T('onboarding')} [href]`).count()) === 0 && (await page.locator(`${T('plan-managed')} button, ${T('plan-managed')} input`).count()) === 0);
  c('Sign in with ChatGPT disabled and unavailable', (await page.isDisabled(T('ai-chatgpt'))) && /Unavailable/.test(await txt(T('ai-chatgpt-status'))));

  await page.click(T('onboarding-back'));
  c('back to step 1 keeps chain', (await page.getAttribute(T('onboarding'), 'data-step')) === '1' && (await page.isChecked(T('chain-arbitrum'))) && (await page.inputValue(T('wallet-address'))) === ADDR);
  await page.check(T('chain-base'));
  await page.click(T('onboarding-next'));
  await page.click(T('ai-none'));
  c('completes without AI', (await page.getAttribute(T('onboarding'), 'data-step')) === 'done' && /demo data/i.test(await txt(T('onboarding-summary'))));
  c('focus on summary after Continue without AI', await focused('onboarding-summary'));
  c('address not shown after completion', !(await page.content()).includes(ADDR) && (await page.locator(`${T('onboarding')} :text("${ADDR}")`).count()) === 0);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  c('no horizontal overflow (done)', overflow <= 0, String(overflow));

  // Skip path from a fresh load, and keyless checkout stays usable.
  await page.goto(baseUrl);
  await page.waitForSelector(T('onboarding'));
  await page.click(T('onboarding-skip'));
  c('skip completes', (await page.getAttribute(T('onboarding'), 'data-step')) === 'done' && /skipped/i.test(await txt(T('onboarding-summary'))));
  c('focus on summary after Skip setup', await focused('onboarding-summary'));
  c('checkout still present', await page.isVisible(T('checkout-panel')));
  await page.click(T('onboarding-edit'));
  const o2 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  c('no horizontal overflow (step 1)', o2 <= 0, String(o2));
  await page.check(T('source-wallet'));
  const o3 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  c('no horizontal overflow (wallet)', o3 <= 0, String(o3));

  const mine = requests.slice(mark).filter((r) => !r.url.startsWith(origin + '/') && !r.url.startsWith('data:') && !r.url.startsWith('blob:'));
  c('no off-origin requests', mine.length === 0, JSON.stringify(mine.map((r) => r.url)));
  c('address never in any URL or request body', !requests.some((r) => r.url.includes(ADDR) || r.body.includes(ADDR)));
  const storage = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, location.href]));
  c('address not in storage, cookies or location', !storage.includes(ADDR) && !storage.includes('ab12ab12'));
  c('no console/page errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  await run(browser, 'desktop', { width: 1280, height: 900 });
  await run(browser, 'mobile', { width: 360, height: 740 });
} finally {
  await browser.close();
}
console.log(`${checks} checks, ${failures.length} failures`);
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
