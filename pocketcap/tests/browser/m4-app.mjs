/**
 * Live browser assertions for the INTEGRATED M4 app in Demo mode (the browser default: G2 lens +
 * Say input + situations next to the phone app, on ONE shared synthetic session state). The phone
 * app has a first run (skipped here), a bottom tab bar (Home, Spending, Saved, Settings) and a Log
 * cash bottom sheet; the walk navigates them like a user. Verification action, not a vitest file.
 * Run against the production build, on desktop AND mobile:
 *
 *   npm --prefix pocketcap run build
 *   (cd pocketcap && ./node_modules/.bin/vite preview --port 4173 --strictPort --host 127.0.0.1) &
 *   node pocketcap/tests/browser/m4-app.mjs http://127.0.0.1:4173/ [outDir]
 *
 * Needs `playwright` (set PLAYWRIGHT_MODULE, or install it in ./node_modules). Writes
 * desktop/mobile PNGs to outDir (default /tmp/pocketcap-m4-app). Exit code 1 on any failed
 * assertion, console/page error, failed request, HTTP >= 400 or off-origin request.
 * Screenshots still require visual inspection by the parent.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4173/';
const outDir = process.argv[3] ?? '/tmp/pocketcap-m4-app';
fs.mkdirSync(outDir, { recursive: true });

function loadPlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_MODULE,
    path.resolve(process.cwd(), 'node_modules/playwright'),
    path.resolve(process.cwd(), 'pocketcap/node_modules/playwright'),
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      return createRequire(import.meta.url)(c);
    } catch {
      /* try next */
    }
  }
  throw new Error('playwright not found; set PLAYWRIGHT_MODULE');
}
const { chromium } = loadPlaywright();

const failures = [];
let checks = 0;
function check(name, ok, detail = '') {
  checks += 1;
  if (!ok) failures.push(`${name}${detail ? `: ${detail}` : ''}`);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : detail ? ` (${detail})` : ''}`);
}

const T = (id) => `[data-testid="${id}"]`;
const P = T('checkout-panel');
const FLOW = T('cash-flow');
const text = async (page, sel) => ((await page.textContent(sel)) ?? '').trim();
// Consent-card buttons ignore taps for 600 ms after the card changes step (double-tap guard).
const settle = (page) => page.waitForTimeout(700);
const waitStep = (page, step) => page.waitForSelector(`${FLOW}[data-step="${step}"]`, { state: 'attached', timeout: 5000 });
// Phone app navigation: bottom tabs, the Spending segmented control and the Log cash sheet.
const tab = async (page, tap, name) => {
  if (name === 'saved') {
    // Saved for later is a Home action now (no tab): open it in place.
    if ((await page.getAttribute(T('tab-home'), 'aria-current')) !== 'page') await tap(T('tab-home'));
    if ((await page.getAttribute(T('home-saved'), 'aria-expanded')) !== 'true') await tap(T('home-saved'));
    await page.waitForSelector(`${T('section-wishlist')}:not([hidden])`);
    return;
  }
  if ((await page.getAttribute(T(`tab-${name}`), 'aria-current')) !== 'page') await tap(T(`tab-${name}`));
  await page.waitForSelector(`${T(`screen-${name}`)}:not([hidden])`);
};
const openSheet = async (page, tap) => {
  if (await page.isVisible(T('cash-sheet'))) return;
  await tab(page, tap, 'home');
  await tap(T('home-log-cash'));
  await page.waitForSelector(`${T('cash-sheet')}:not([hidden])`);
};
// Settings (limits, corrections, profile) are closed disclosures; open them like a user would.
const openSettings = async (page) => {
  for (const id of ['settings-caps', 'settings-corrections', 'settings-profile']) {
    if (!(await page.getAttribute(T(id), 'open').then((v) => v !== null))) await page.click(`${T(id)} > summary`);
  }
};
const waitAttr = (page, name, value) => page.waitForSelector(`${P}[data-${name}="${value}"]`, { timeout: 5000 });
const waitText = (page, sel, needle) =>
  page.waitForFunction(([s, n]) => (document.querySelector(s)?.textContent ?? '').includes(n), [sel, needle], { timeout: 5000 });
const waitValue = (page, sel, value) =>
  page.waitForFunction(([s, v]) => document.querySelector(s)?.value === v, [sel, value], { timeout: 5000 });

async function noClipping(page, label) {
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const bad = [];
    for (const n of document.querySelectorAll(
      'button, input, select, .g2-lens, .checkout, .verdict, .detail, .notice, .pc-phone h1, .pc-phone h2, .pc-phone h3, .pc-phone p, .pc-phone li',
    )) {
      const b = n.getBoundingClientRect();
      if (b.width === 0 && b.height === 0) continue;
      if (b.left < -0.5 || b.right > vw + 0.5) bad.push(`${n.tagName}[${n.dataset.testid ?? n.className}]:${Math.round(b.left)}..${Math.round(b.right)}/${vw}`);
      if (n.matches('button') && (n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1)) bad.push(`button text clipped: ${n.textContent}`);
    }
    return { bad, overflowX: document.documentElement.scrollWidth - vw };
  });
  check(`${label}: no horizontal overflow`, r.overflowX <= 0, String(r.overflowX));
  check(`${label}: no clipped or off-screen elements`, r.bad.length === 0, r.bad.join(' | '));
}

async function typedCheck(page, transcript) {
  await page.fill(T('transcript-input'), transcript);
  await page.click(T('check-button'));
  // The deterministic checkout and the lens render complete well within this window.
  await page.waitForTimeout(300);
  return page.getAttribute(P, 'data-decision');
}

async function logCash(page, tap, amount, category) {
  await openSheet(page, tap);
  await page.fill(T('cash-amount'), amount);
  await page.selectOption(T('cash-category'), category);
  await tap(T('cash-preview'));
  await waitStep(page, 'POSTED');
}

async function run(browser, profile, contextOptions) {
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  // Deterministic local fallback, without unexpected preview-server 404s.
  await page.route('**/v1/interpret', r => r.fulfill({status: 204}));
  await page.route('**/v1/explain', r => r.fulfill({status: 204}));
  const origin = new URL(baseUrl).origin;
  const problems = [];
  page.on('request', (rq) => {
    const u = rq.url();
    if (!u.startsWith(origin) && !u.startsWith('data:')) problems.push(`off-origin request ${u}`);
  });
  page.on('requestfailed', (rq) => problems.push(`request failed ${rq.url()}`));
  page.on('response', (rs) => {
    if (rs.status() >= 400) problems.push(`HTTP ${rs.status()} ${rs.url()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror ${String(e)}`));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console.error ${m.text()}`);
  });
  const p = (s) => `${profile}: ${s}`;
  const shot = (name) => page.screenshot({ path: path.join(outDir, `${profile}-${name}.png`), fullPage: true });
  const tap = (sel) => (contextOptions.hasTouch ? page.tap(sel) : page.click(sel));
  const state = () => text(page, T('synthetic-state'));

  await page.goto(baseUrl, { waitUntil: 'networkidle' });

  // 1. Boot: shell, checkout and the phone UI on the same synthetic state; no fixture harness.
  await page.waitForSelector(`${T('meta')}:has-text("PTT_READY")`, { state: 'attached' });
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
  check(p('visible simulator sample disclosure'), await page.locator('.lens-caption').isVisible() && /Sample data/.test(await page.locator('.lens-caption').innerText()));
  check(p('lens banner'), !(await page.isVisible(T('banner'))));
  check(p('Demo mode by default in the browser'), await page.isVisible(T('demo-bar')));
  check(p('phone app starts on its first run'), await page.isVisible(T('onboarding')));
  await tap(T('onboarding-skip'));
  await page.waitForSelector(`${T('onboarding')}[data-step="plan"]`);
  await page.fill(T('plan-byok-input'), 'sk-test-1234567890abcdef1234567890');
  await tap(T('plan-byok-save'));
  await page.waitForSelector(`${T('phone-root')}[data-first-run="false"]`);
  check(p('finishing plan lands on Home'), await page.isVisible(T('home-safe')));
  check(p('Home: safe to spend €50 matches the glasses'), (await text(page, T('home-safe'))) === '€50', await text(page, T('home-safe')));
  check(p('phone discloses sample data once (chip)'), (await text(page, T('home-scope'))) === 'Sample data');
  check(p('no fixture harness notice in the app'), (await page.locator(T('harness-notice')).count()) === 0);
  check(p('phone panel mounted in the app'), (await page.locator(`${T('phone-panel')} ${T('phone-root')}`).count()) === 1);
  check(p('cash on hand €50.00'), (await text(page, T('cash-balance'))) === '€50.00');
  check(p('shared state line'), /bank €550\.00, cash on hand €50\.00, data fresh/.test(await state()), await state());
  check(p('M3-only +cash control not offered'), (await page.locator(T('change-add-cash')).count()) === 0);
  check(p('summary total at boot'), (await text(page, T('summary-total'))) === 'Spent €645.00 so far.');
  await tab(page, tap, 'saved');
  check(p('wishlist empty at boot'), await page.isVisible(T('wishlist-empty')));
  await tab(page, tap, 'home');
  await noClipping(page, p('boot'));
  await shot('1-boot');

  // 2. Typing shows the impact and spends nothing.
  await openSheet(page, tap);
  await page.fill(T('cash-amount'), '12.50');
  await page.selectOption(T('cash-category'), 'dining');
  check(p('impact line shows the change'), (await text(page, T('cash-impact'))) === 'Cash on hand €50.00 → €37.50');
  check(p('one explicit button: Log €12.50 cash'), (await text(page, T('cash-preview'))) === 'Log €12.50 cash');
  check(p('typing: shared state unchanged'), /cash on hand €50\.00/.test(await state()));
  check(p('typing: nothing logged'), (await page.locator(`${T('cash-entries')} > li`).count()) === 0);
  await shot('2-impact');

  // 3. The explicit Log press; a double tap logs once; bank untouched; checkout agrees with the ledger.
  if (contextOptions.hasTouch) {
    const box = await page.locator(T('cash-preview')).boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  } else {
    await page.dblclick(T('cash-preview'));
  }
  await waitStep(page, 'POSTED');
  check(p('logged: the sheet closes, the Undo toast shows'), (await page.isHidden(T('cash-sheet'))) && (await page.isVisible(T('cash-undo'))));
  await waitText(page, T('synthetic-state'), 'cash on hand €37.50');
  check(p('logged exactly once'), (await page.locator(`${T('cash-entries')} > li`).count()) === 1);
  check(p('cash on hand €37.50'), (await text(page, T('cash-balance'))) === '€37.50');
  check(p('bank untouched (state line)'), /bank €550\.00/.test(await state()));
  check(p('bank untouched (profile field)'), (await page.inputValue(T('profile-bank'))) === '550.00');
  check(p('dining summary includes cash'), /€12\.50 cash/.test(await text(page, T('summary-dining'))));
  check(p('Home figure follows the ledger'), (await text(page, T('home-safe'))) === '€37.50', await text(page, T('home-safe')));
  await page.click(T('fixture-no'));
  await waitAttr(page, 'decision', 'NO');
  check(p('checkout sees the ledger: spendable €37.50'), /Spendable now: €37\.50/.test(await text(page, T('detail'))), await text(page, T('detail')));
  await noClipping(page, p('posted'));
  await shot('3-posted-checkout');

  // 4. Undo restores cash; checkout agrees again.
  await settle(page);
  await tap(T('cash-undo'));
  await page.waitForSelector(`${T('cash-entries')} > li[data-status="UNDONE"]`, { state: 'attached' });
  await waitText(page, T('synthetic-state'), 'cash on hand €50.00');
  check(p('undo: cash €50.00'), (await text(page, T('cash-balance'))) === '€50.00');
  check(p('undo: toast shows undone'), /^Undone: €12\.50/.test(await text(page, T('cash-flow-title'))));
  await tap(T('cash-done'));
  await waitStep(page, 'EDIT');
  check(p('Done dismisses the toast'), (await page.isHidden(T('cash-sheet'))) && (await page.isHidden(T('cash-toast'))));
  await page.click(T('fixture-no'));
  await waitAttr(page, 'decision', 'NO');
  check(p('checkout after undo: spendable €50.00'), /Spendable now: €50\.00/.test(await text(page, T('detail'))));

  // 5. Save on the glasses side -> listed on the phone; recheck shared; nothing bought.
  check(p('Home has no Last answer card'), (await page.locator(T('home-answer')).count()) === 0);
  await page.click(T('save-button'));
  await waitAttr(page, 'save-status', 'SAVED');
  await tab(page, tap, 'saved');
  const wishRow = page.locator(`${T('wishlist')} > li`);
  await wishRow.first().waitFor({ timeout: 5000 });
  check(p('saved item listed on the phone'), (await wishRow.count()) === 1 && /€150\.00 · Electronics/.test((await wishRow.first().textContent()) ?? ''));
  const wishTestId = await wishRow.first().getAttribute('data-testid');
  const itemId = wishTestId.replace(/^wish-/, '');
  await tap(T(`wish-recheck-${itemId}`));
  await page.waitForSelector(`${T(wishTestId)}[data-decision="NO"]`);
  await page.click(T('change-add-bank'));
  await waitText(page, T('synthetic-state'), 'synthetic bank deposit');
  await waitValue(page, T('profile-bank'), '750.00');
  check(p('deposit reaches the phone profile'), (await page.inputValue(T('profile-bank'))) === '750.00');
  await tap(T(`wish-recheck-${itemId}`));
  await page.waitForSelector(`${T(wishTestId)}[data-decision="YES"]`);
  check(p('phone recheck now YES'), /^Now Yes/.test(await text(page, T(`wish-result-${itemId}`))));
  check(p('recheck counted on the shared item'), (await page.getAttribute(T(wishTestId), 'data-recheck-count')) === '1');
  await waitText(page, T('saved'), 'Rechecked 1 times');
  check(p('checkout panel sees the phone recheck'), /Saved items: 1 · Rechecked 1 times/.test(await text(page, T('saved'))));
  check(p('recheck bought nothing'), (await text(page, T('cash-balance'))) === '€50.00' && (await wishRow.count()) === 1);
  await noClipping(page, p('recheck'));
  await shot('4-shared-wishlist');

  // 5b. Glasses recheck -> the phone drops its stale answer (text, data-decision, count agree).
  const WROW = T(wishTestId);
  const WRES = T(`wish-result-${itemId}`);
  const WSTAT = T(`wish-status-${itemId}`);
  await page.click(T('change-stale'));
  await waitText(page, T('synthetic-state'), 'data stale');
  await page.click(T('recheck-button'));
  await waitAttr(page, 'decision', 'REFRESH_REQUIRED');
  await page.waitForSelector(`${WROW}[data-decision="REFRESH_REQUIRED"][data-recheck-count="2"]`, { timeout: 5000 });
  check(p('glasses stale recheck: phone row no longer says YES'), (await text(page, WRES)) === 'Last answer: Needs fresh data.');
  check(p('glasses stale recheck: no stale phone note'), (await text(page, WSTAT)) === '');
  await waitText(page, T('saved'), 'Rechecked 2 times');
  await page.click(T('change-reset'));
  await waitText(page, T('synthetic-state'), 'bank €550.00');
  await waitValue(page, T('profile-bank'), '550.00');
  // Phone recheck NO, then a deposit and a glasses recheck YES: the phone follows to YES.
  await tap(T(`wish-recheck-${itemId}`));
  await page.waitForSelector(`${WROW}[data-decision="NO"][data-recheck-count="3"]`, { timeout: 5000 });
  check(p('phone recheck after reset: Now NO'), /^Now No:/.test(await text(page, WRES)));
  await page.click(T('change-add-bank'));
  await waitText(page, T('synthetic-state'), 'synthetic bank deposit');
  await page.click(T('recheck-button'));
  await waitAttr(page, 'decision', 'YES');
  await page.waitForSelector(`${WROW}[data-decision="YES"][data-recheck-count="4"]`, { timeout: 5000 });
  check(p('glasses YES recheck: phone row follows'), (await text(page, WRES)) === 'Last answer: Yes.');
  check(p('glasses YES recheck: no stale phone note'), (await text(page, WSTAT)) === '');
  check(p('glasses rechecks bought nothing'), (await text(page, T('cash-balance'))) === '€50.00' && (await wishRow.count()) === 1);
  await noClipping(page, p('glasses recheck'));
  await shot('4b-glasses-recheck-on-phone');

  // 5c. Phone -> Glasses: a phone recheck supersedes the glasses recheck on the panel AND the lens.
  const LENS_H = T('lens-headline');
  const LENS_R = T('lens-reason');
  const LENS_HINT = T('lens-hint');
  check(p('glasses YES recheck is on the lens'), /^YES/.test(await text(page, LENS_H)), await text(page, LENS_H));
  await page.click(T('change-stale'));
  await waitText(page, T('synthetic-state'), 'data stale');
  await tap(T(`wish-recheck-${itemId}`));
  await page.waitForSelector(`${WROW}[data-decision="REFRESH_REQUIRED"][data-recheck-count="5"]`, { timeout: 5000 });
  check(p('phone->glasses: phone row Now REFRESH_REQUIRED'), /^Now Needs fresh data/.test(await text(page, WRES)), await text(page, WRES));
  await waitAttr(page, 'decision', 'NONE');
  await waitText(page, LENS_H, 'Saved item updated');
  check(p('phone->glasses: panel has no stale verdict and offers an explicit recheck, not a placeholder'), (await text(page, T('verdict'))) === '' && !(await page.isVisible(T('verdict'))) && (await page.isVisible(T('result'))) && !(await page.isDisabled(T('recheck-button'))) && /Recheck to see the saved item/.test(await text(page, T('verdict-reason'))) && !/No result yet|Pick a situation/.test(await text(page, T('checkout-panel'))), await text(page, T('verdict')));
  check(p('phone->glasses: panel recheck status cleared'), (await page.getAttribute(P, 'data-recheck-status')) === 'NONE');
  check(p('phone->glasses: saved line follows the phone'), (await text(page, T('saved'))) === 'Saved items: 1 · Rechecked 5 times', await text(page, T('saved')));
  check(
    p('phone->glasses: notice names the phone answer'),
    (await text(page, T('notice'))) ===
      'Saved item was rechecked on the phone (last answer: REFRESH_REQUIRED). Press Recheck to view it on the glasses.',
    await text(page, T('notice')),
  );
  check(p('phone->glasses: lens headline neutral'), (await text(page, LENS_H)) === 'Saved item updated', await text(page, LENS_H));
  check(p('phone->glasses: lens reason'), (await text(page, LENS_R)) === 'Rechecked on the phone', await text(page, LENS_R));
  check(p('phone->glasses: lens hint'), (await text(page, LENS_HINT)) === 'Recheck to view · read-only', await text(page, LENS_HINT));
  check(
    p('phone->glasses: no stale YES anywhere on the lens'),
    !/\bYES\b/.test(`${await text(page, LENS_H)} ${await text(page, LENS_R)} ${await text(page, LENS_HINT)}`),
  );
  await noClipping(page, p('phone recheck on glasses'));
  await shot('4c-phone-recheck-on-glasses');
  // A glasses Recheck now shows the current answer, consistent with the phone row.
  await page.click(T('recheck-button'));
  await waitAttr(page, 'decision', 'REFRESH_REQUIRED');
  await waitText(page, LENS_H, 'REFRESH');
  check(p('glasses recheck after phone: verdict current'), /^Check your data first · €150\.00 · Electronics \(recheck\)$/.test(await text(page, T('verdict'))), await text(page, T('verdict')));
  check(
    p('glasses recheck after phone: saved line agrees'),
    (await text(page, T('saved'))) === 'Saved items: 1 · Rechecked 5 times · Answer unchanged',
    await text(page, T('saved')),
  );
  check(p('glasses recheck after phone: lens shows REFRESH'), /^REFRESH/.test(await text(page, LENS_H)), await text(page, LENS_H));
  check(p('glasses recheck after phone: phone row unchanged'), (await page.getAttribute(WROW, 'data-recheck-count')) === '5' && (await page.getAttribute(WROW, 'data-decision')) === 'REFRESH_REQUIRED');
  await page.click(T('change-reset'));
  await waitText(page, T('synthetic-state'), 'bank €550.00');
  await waitValue(page, T('profile-bank'), '550.00');

  // 6. Bill confirmation resolves the uncertainty gate on the glasses.
  check(p('€40 groceries uncertain before bill decision'), (await typedCheck(page, 'groceries 40 euros')) === 'REFRESH_REQUIRED');
  check(p('fresh uncertainty guidance reviews bills, not reset'), /Review suggested bills/.test(await text(page, T('decision-guidance'))) && !/Reset/.test(await text(page, T('decision-guidance'))));
  check(p('Check remains available for fresh unsaved uncertainty'), await page.isEnabled(T('check-button')));
  await tab(page, tap, 'spending');
  await tap(T('spending-bills'));
  await tap(T('renewals-review'));
  await tap(T('renewal-confirm-bill-streaming-suggested'));
  await page.waitForSelector(`${T('bill-bill-streaming-suggested')}[data-state="RESERVED"]`);
  check(p('€40 groceries NO after bill confirmed'), (await typedCheck(page, 'groceries 40 euros')) === 'NO');

  // 7. Category correction drives the checkout parser.
  await tab(page, tap, 'settings');
  await openSettings(page);
  check(p('"corner shop" not groceries before'), (await typedCheck(page, 'corner shop 12 euros')) !== null && !/Groceries/.test(await text(page, T('verdict'))));
  await page.fill(T('corr-phrase'), 'corner shop');
  await page.selectOption(T('corr-category'), 'groceries');
  await tap(T('corr-add'));
  await page.waitForSelector(`${T('corr-row')}[data-phrase="corner shop"]`);
  check(p('"corner shop" -> groceries YES'), (await typedCheck(page, 'corner shop 12 euros')) === 'YES' && /Groceries/.test(await text(page, T('verdict'))));

  // 8. Truthful monthly summary with cash; unitemized starter spend cannot be hidden.
  await logCash(page, tap, '9', 'health');
  await waitText(page, T('summary-total'), '€9.00 of it in cash');
  await settle(page);
  check(p('summary: health cash row'), /€9\.00, no limit/.test(await text(page, T('summary-health'))));
  check(p('summary total includes cash once'), (await text(page, T('summary-total'))) === 'Spent €654.00 so far, €9.00 of it in cash.');
  await tap(T('cash-done'));
  await tab(page, tap, 'settings');
  await tap(T('cap-remove-groceries'));
  await waitText(page, T('cap-row-groceries'), 'would drop €170.00');
  check(p('groceries limit kept'), (await page.locator(T('summary-groceries')).count()) === 1);
  await noClipping(page, p('final'));
  await shot('5-final');

  check(p('no console/page/network errors, no off-origin requests'), problems.length === 0, problems.join(' | '));
  await context.close();
}

const browser = await chromium.launch();
await run(browser, 'desktop', { viewport: { width: 1280, height: 900 } });
await run(browser, 'mobile', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await browser.close();

console.log(`\n${checks - failures.length}/${checks} checks passed; screenshots in ${outDir}`);
if (failures.length > 0) {
  console.error(`FAILURES:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
