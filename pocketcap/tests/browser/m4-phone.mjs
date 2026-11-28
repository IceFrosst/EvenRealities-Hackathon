/**
 * Live browser assertions for the ISOLATED M4 phone setup/review harness (not the main app).
 * Verification action, not a vitest file. The harness page is served by the Vite dev server
 * only (it is deliberately not part of the production build):
 *
 *   (cd pocketcap && ./node_modules/.bin/vite --port 5174 --strictPort --host 127.0.0.1) &
 *   node pocketcap/tests/browser/m4-phone.mjs http://127.0.0.1:5174/src/phone/demo/index.html [outDir]
 *
 * Needs `playwright` (set PLAYWRIGHT_MODULE, or install it in ./node_modules). Writes
 * desktop/mobile PNGs to outDir (default /tmp/pocketcap-m4-phone). Exit code 1 on any failed
 * assertion, console error, page error, failed request or HTTP >= 400. Screenshots still
 * require visual inspection.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const pageUrl = process.argv[2] ?? 'http://127.0.0.1:5174/src/phone/demo/index.html';
const outDir = process.argv[3] ?? '/tmp/pocketcap-m4-phone';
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
const FLOW = T('cash-flow');
const text = async (page, sel) => ((await page.textContent(sel)) ?? '').trim();
const fixture = (page, expr) => page.evaluate(`(() => { const f = window.__pocketcapPhoneFixture; return ${expr}; })()`);
// Consent-card buttons ignore taps for 600 ms after the card changes step (double-tap guard).
const settle = (page) => page.waitForTimeout(700);
const waitStep = (page, step) => page.waitForSelector(`${FLOW}[data-step="${step}"]`, { state: 'attached', timeout: 5000 });
// Four tabs: Home / Spending (Month, Bills) / Saved / Settings. Only the active screen is visible.
const goTab = async (page, tab) => {
  if (tab === 'saved') {
    await page.click(T('tab-home'));
    if ((await page.getAttribute(T('home-saved'), 'aria-expanded')) !== 'true') await page.click(T('home-saved'));
    await page.waitForSelector(T('section-wishlist'), { state: 'visible' });
    return;
  }
  await page.click(T(`tab-${tab}`));
  await page.waitForSelector(T(`screen-${tab}`), { state: 'visible' });
};
const spendingView = async (page, view) => {
  await goTab(page, 'spending');
  await page.click(T(`spending-${view}`));
  await page.waitForSelector(T(`panel-${view}`), { state: 'visible' });
};
// Logging cash happens in a sheet opened from Home; while it is open the rest of the app is inert.
const openSheet = async (page, tap = (s) => page.click(s)) => {
  await goTab(page, 'home');
  await tap(T('home-log-cash'));
  await page.waitForSelector(T('cash-sheet'), { state: 'visible' });
};
const closeSheet = async (page) => {
  await page.click(T('cash-sheet-close'));
  await page.waitForSelector(T('cash-sheet'), { state: 'hidden' });
};
// After logging, the result is a toast (Undo / Done) above the tab bar; Done dismisses it.
const dismissToast = async (page, tap = (s) => page.click(s)) => {
  await tap(T('cash-done'));
  await page.waitForSelector(T('cash-toast'), { state: 'hidden' });
};
// Settings (limits, corrections, profile) are closed disclosures inside the Settings tab; open them like a user would.
const openSettings = async (page) => {
  await goTab(page, 'settings');
  for (const id of ['settings-caps', 'settings-corrections', 'settings-profile']) {
    if (!(await page.getAttribute(T(id), 'open').then((v) => v !== null))) await page.click(`${T(id)} > summary`);
  }
};

async function noClipping(page, label) {
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const bad = [];
    for (const n of document.querySelectorAll('.pc-phone button, .pc-phone input, .pc-phone select, .pc-phone h1, .pc-phone h2, .pc-phone h3, .pc-phone p, .pc-phone li')) {
      const b = n.getBoundingClientRect();
      if (b.width === 0 && b.height === 0) continue;
      if (b.left < -0.5 || b.right > vw + 0.5) bad.push(`${n.tagName}[${n.dataset.testid ?? ''}]:${Math.round(b.left)}..${Math.round(b.right)}/${vw}`);
      if (n.matches('button') && (n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1)) bad.push(`button text clipped: ${n.textContent}`);
    }
    return { bad, overflowX: document.documentElement.scrollWidth - vw };
  });
  check(`${label}: no horizontal overflow`, r.overflowX <= 0, String(r.overflowX));
  check(`${label}: no clipped or off-screen elements`, r.bad.length === 0, r.bad.join(' | '));
}

async function smallTargets(page, label) {
  const small = await page.evaluate(() =>
    [...document.querySelectorAll('.pc-phone button, .pc-phone input, .pc-phone select')]
      .filter((n) => n.getClientRects().length > 0)
      .filter((n) => n.getBoundingClientRect().height < 43.5)
      .map((n) => n.dataset.testid ?? n.tagName),
  );
  check(`${label}: touch targets >= 44px tall`, small.length === 0, small.join(','));
}

async function open(browser, contextOptions, query, profile) {
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  const problems = [];
  const origin = new URL(pageUrl).origin;
  page.on('request', (rq) => {
    const u = rq.url();
    if (!u.startsWith(origin) && !u.startsWith('data:')) problems.push(`off-origin request ${u}`);
  });
  page.on('requestfailed', (rq) => problems.push(`request failed ${rq.url()} ${rq.failure()?.errorText ?? ''}`));
  page.on('response', (rs) => {
    if (rs.status() >= 400) problems.push(`HTTP ${rs.status()} ${rs.url()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror ${String(e)}`));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console.error ${m.text()}`);
  });
  await page.goto(`${pageUrl}${query}`, { waitUntil: 'domcontentloaded' });
  const finish = async () => {
    check(`${profile}${query}: no console/page/network errors`, problems.length === 0, problems.join(' | '));
    await context.close();
  };
  return { page, finish };
}

async function mainFlow(browser, profile, contextOptions) {
  const p = (s) => `${profile}: ${s}`;
  const shot = (page, name) => page.screenshot({ path: path.join(outDir, `${profile}-${name}.png`), fullPage: true });
  const { page, finish } = await open(browser, contextOptions, '', profile);
  const tap = (sel) => (contextOptions.hasTouch ? page.tap(sel) : page.click(sel));

  // Boot: labelled synthetic data, explicit limitations, harness label.
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
  check(p('home is the first tab'), (await page.getAttribute(T('tab-home'), 'aria-current')) === 'page' && (await page.isVisible(T('screen-home'))) && !(await page.isVisible(T('screen-settings'))));
  check(p('four tabs'), (await page.locator(`${T('tabbar')} button`).allTextContents()).join('|') === 'Home|Spending|Saved|Settings');
  check(p('sample-data chip'), (await text(page, T('phone-banner'))) === 'Sample data');
  check(p('home safe to spend'), /^€/.test(await text(page, T('home-safe'))), await text(page, T('home-safe')));
  check(p('harness labelled as not integrated'), /fixture double, not the PocketCap cash ledger/.test(await text(page, T('harness-notice'))));
  // The chip opens the "Your data" sheet; its About this data shortcut lists the limitations.
  await page.click(T('phone-banner'));
  await page.waitForSelector(T('data-status-sheet'), { state: 'visible' });
  check(p('chip opens the Your data sheet'), /Couldn't save on this phone; changes last until you close the app/.test(await text(page, T('data-status-lines'))));
  await page.click(T('data-status-about'));
  await page.waitForSelector(T('screen-settings'), { state: 'visible' });
  check(p('sheet leads to About this data'), (await page.getAttribute(T('limitations'), 'open')) !== null);
  const limits = await text(page, T('limitations'));
  check(p('About says not financial advice'), /Budget arithmetic only, not financial advice\./.test(limits));
  check(p('no Reset button in the isolated harness (nothing is stored here)'), (await page.locator(`${T('reset-block')}:visible`).count()) === 0);
  for (const needle of ['No bank or wallet is connected', 'leaves the phone', "Couldn't save on this phone; changes last until you close the app", 'lowers cash on hand only', 'never logs spending']) {
    check(p(`limitation shown: ${needle}`), limits.includes(needle));
  }
  await goTab(page, 'home');
  check(p('cash on hand €50.00'), (await text(page, T('cash-balance'))) === '€50.00');
  await noClipping(page, p('boot home'));
  await smallTargets(page, p('boot home'));
  await shot(page, '1-boot');
  await goTab(page, 'saved');
  check(p('Home/Saved empty states explain how to ask on the glasses (no Demo mode here)'), (await page.locator(T('wishlist-howto')).count()) === 1 && (await page.locator(T('wishlist-try')).count()) === 0);
  check(p('wishlist item listed'), /€150\.00 · Electronics/.test(await text(page, T('wish-wl-fixture-headphones'))));
  await noClipping(page, p('boot saved'));
  await smallTargets(page, p('boot saved'));
  await spendingView(page, 'month');
  check(p('summary total'), (await text(page, T('summary-total'))) === 'Spent €645.00 so far.');
  check(p('transfer caption removed, transactions untouched'), (await text(page, T('summary-total'))) === 'Spent €645.00 so far.' && !/moved between your own accounts/.test(await text(page, T('section-summary'))));
  check(p('summary over-limit marker absent at boot'), (await page.locator('[data-over="true"]').count()) === 0);
  await noClipping(page, p('boot spending month'));
  await smallTargets(page, p('boot spending month'));
  await spendingView(page, 'bills');
  check(p('suggested bill not reserved'), (await page.getAttribute(T('bill-bill-streaming-suggested'), 'data-state')) === 'SUGGESTED');
  await noClipping(page, p('boot spending bills'));
  await smallTargets(page, p('boot spending bills'));
  await openSettings(page);
  await noClipping(page, p('boot settings'));
  await smallTargets(page, p('boot settings'));

  // Cash: typing shows the impact and writes nothing; one explicit "Log €X cash" press logs.
  await openSheet(page, tap);
  check(p('sheet focuses the amount'), (await page.evaluate(() => document.activeElement?.dataset.testid)) === 'cash-amount');
  await page.fill(T('cash-amount'), '12.50');
  await page.selectOption(T('cash-category'), 'dining');
  check(p('impact line under the amount'), (await text(page, T('cash-impact'))) === 'Cash on hand €50.00 → €37.50');
  check(p('button names the action'), (await text(page, T('cash-preview'))) === 'Log €12.50 cash');
  check(p('balance unchanged by typing'), (await text(page, T('cash-balance'))) === '€50.00');
  check(p('no port call on typing'), (await fixture(page, 'f.calls.length')) === (await fixture(page, "f.calls.filter((c) => c === 'readData').length")));
  await page.fill(T('cash-amount'), '80');
  check(p('more than cash on hand is flagged in the impact line'), (await page.getAttribute(T('cash-impact'), 'data-over')) === 'true');
  await page.fill(T('cash-amount'), '12.50');
  const sheetBox = await page.evaluate(() => ({ h: document.querySelector('[data-testid="cash-sheet"]').getBoundingClientRect().height, vh: window.innerHeight }));
  check(p('sheet opens at most ~60% of the viewport'), sheetBox.h <= sheetBox.vh * 0.6 + 1, `${sheetBox.h}/${sheetBox.vh}`);
  await noClipping(page, p('cash sheet'));
  await shot(page, '2-cash-sheet');

  // Duplicate taps on Log: exactly one write, and the second tap never undoes or opens anything.
  if (contextOptions.hasTouch) {
    // Raw touches at fixed coordinates: the second tap lands on whatever occupies that spot
    // once the sheet has closed, without waiting for the button to stay visible.
    await page.locator(T('cash-preview')).scrollIntoViewIfNeeded();
    const box = await page.locator(T('cash-preview')).boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.touchscreen.tap(x, y);
    await page.touchscreen.tap(x, y);
  } else {
    await page.dblclick(T('cash-preview'));
  }
  await waitStep(page, 'POSTED');
  await page.waitForFunction(() => document.querySelector('[data-testid="cash-balance"]')?.textContent === '€37.50');
  check(p('confirm sent once'), (await fixture(page, "f.calls.filter((c) => c === 'confirmCashSpend').length")) === 1);
  check(p('logged once'), (await fixture(page, 'f.postedCount()')) === 1);
  check(p('posted title'), (await text(page, T('cash-flow-title'))) === 'Logged €12.50 cash for Dining');
  check(p('entry row posted (Spending > Cash you logged)'), (await page.getAttribute(`${T('cash-entries')} li`, 'data-status')) === 'POSTED');
  check(p('sheet closed, toast with Undo shown'), (await page.isHidden(T('cash-sheet'))) && (await page.isVisible(T('cash-toast'))) && (await page.isVisible(T('cash-undo'))));
  check(p('summary includes cash'), (await text(page, T('summary-total'))) === 'Spent €657.50 so far, €12.50 of it in cash.');
  check(p('double tap did not undo, dismiss or open anything'), (await page.getAttribute(FLOW, 'data-step')) === 'POSTED' && (await fixture(page, "f.calls.includes('undoCashSpend')")) === false && (await page.isHidden(T('cash-sheet'))) && (await page.isHidden(T('data-status-sheet'))));
  await noClipping(page, p('posted'));
  await shot(page, '3-posted');

  // Undo (compensating).
  await settle(page);
  await tap(T('cash-undo'));
  await page.waitForSelector(`${T('cash-entries')} li[data-status="UNDONE"]`, { state: 'attached' });
  await page.waitForFunction(() => document.querySelector('[data-testid="cash-balance"]')?.textContent === '€50.00');
  check(p('undo title'), (await text(page, T('cash-flow-title'))) === 'Undone: €12.50 cash for Dining');
  check(p('undo sent once'), (await fixture(page, "f.calls.filter((c) => c === 'undoCashSpend').length")) === 1);
  check(p('summary back after undo'), (await text(page, T('summary-total'))) === 'Spent €645.00 so far.');
  await dismissToast(page, tap);
  await waitStep(page, 'EDIT');
  check(p('Done dismisses the toast'), (await page.isHidden(T('cash-toast'))) && (await page.isHidden(T('cash-sheet'))));

  // Keyboard: Escape closes the sheet; nothing is logged or even checked.
  await openSheet(page, tap);
  await page.focus(T('cash-amount'));
  await page.fill(T('cash-amount'), '5');
  const previews = await fixture(page, "f.calls.filter((c) => c === 'previewCashSpend').length");
  await page.keyboard.press('Escape');
  await page.waitForSelector(T('cash-sheet'), { state: 'hidden' });
  check(p('Escape closes without logging'), (await fixture(page, "f.calls.filter((c) => c === 'previewCashSpend').length")) === previews && (await fixture(page, 'f.postedCount()')) === 0);
  check(p('focus back on Log cash'), (await page.evaluate(() => document.activeElement?.dataset.testid)) === 'home-log-cash');
  await openSheet(page, tap);

  // Invalid amount: inline error, no port call.
  await page.fill(T('cash-amount'), '12.505');
  await tap(T('cash-preview'));
  await page.waitForSelector(`${T('cash-error')}:not(:empty)`);
  check(p('invalid amount message'), /up to two decimals/.test(await text(page, T('cash-error'))));
  await closeSheet(page);

  // Wishlist recheck (read-only), on the Saved tab.
  await goTab(page, 'saved');
  await tap(T('wish-recheck-wl-fixture-headphones'));
  await page.waitForSelector(`${T('wish-wl-fixture-headphones')}[data-decision="NO"]`);
  check(p('recheck NO with facts'), /^Now No: €150\.00 would leave a protected goal/.test(await text(page, T('wish-result-wl-fixture-headphones'))));
  await tap(T('wish-recheck-wl-fixture-headphones'));
  await page.waitForSelector(`${T('wish-status-wl-fixture-headphones')}[data-op-state="DONE"]:not(:empty)`);
  check(p('second recheck reports no change'), (await text(page, T('wish-status-wl-fixture-headphones'))) === 'No change since the last check.');
  check(p('unchanged recheck not counted'), (await page.getAttribute(T('wish-wl-fixture-headphones'), 'data-recheck-count')) === '1');

  // Bill confirmation, on Spending > Bills.
  await spendingView(page, 'bills');
  await tap(T('renewals-review'));
  await tap(T('renewal-confirm-bill-streaming-suggested'));
  await page.waitForSelector(`${T('bill-bill-streaming-suggested')}[data-state="RESERVED"]`);
  check(p('bill reserved'), /Set aside before payday/.test(await text(page, T('bill-bill-streaming-suggested'))));

  // New category with a limit.
  await openSettings(page);
  await page.selectOption(T('cap-select'), '__new__');
  await page.fill(T('cap-label'), 'Pets');
  await page.fill(T('cap-limit'), '40');
  await tap(T('cap-save'));
  await page.waitForSelector(T('cap-row-pets'));
  check(p('cap saved message'), (await text(page, T('cap-status'))) === 'Pets: limit €40.00 a month saved.');
  check(p('new category selectable for cash'), (await page.locator(`${T('cash-category')} option[value="pets"]`).count()) === 1);

  // Removing the category being edited must not leave its name/limit on another category.
  await tap(T('cap-edit-pets'));
  check(p('edit loads Pets into the form'), (await page.inputValue(T('cap-label'))) === 'Pets' && (await page.inputValue(T('cap-limit'))) === '40.00');
  await tap(T('cap-remove-pets'));
  await page.waitForSelector(T('cap-row-pets'), { state: 'detached' });
  const capAfter = await page.evaluate(() => {
    const s = document.querySelector('[data-testid="cap-select"]');
    return {
      value: s.value,
      selectedText: s.selectedOptions[0]?.textContent ?? '',
      label: document.querySelector('[data-testid="cap-label"]').value,
      limit: document.querySelector('[data-testid="cap-limit"]').value,
    };
  });
  check(p('removed category left the cap select'), capAfter.value !== 'pets', capAfter.value);
  check(p('cap form refilled for the fallback category'), capAfter.label === capAfter.selectedText && capAfter.limit !== '40.00', JSON.stringify(capAfter));
  const capWrites = await fixture(page, "f.calls.filter((c) => c === 'setCategoryCap').length");
  await tap(T('cap-save'));
  // cap-status still shows the earlier "Pets: ..." DONE text, so wait for the new write's text.
  await page.waitForFunction(
    (name) => document.querySelector('[data-testid="cap-status"]')?.textContent?.startsWith(`${name}: limit`),
    capAfter.selectedText,
    { timeout: 5000 },
  );
  check(p('re-saving the fallback keeps its own name'), (await text(page, T('cap-status'))).startsWith(`${capAfter.selectedText}: limit`), await text(page, T('cap-status')));
  check(p('no category renamed to Pets'), (await page.locator(`${T('caps')} li`).filter({ hasText: /^Pets/ }).count()) === 0 && (await fixture(page, "f.calls.filter((c) => c === 'setCategoryCap').length")) === capWrites + 1);

  // Category correction.
  await page.fill(T('corr-phrase'), 'Corner Shop');
  await page.selectOption(T('corr-category'), 'groceries');
  await tap(T('corr-add'));
  await page.waitForSelector('[data-testid="corr-row"][data-phrase="corner shop"]');
  check(p('correction listed'), (await text(page, '[data-testid="corr-row"][data-phrase="corner shop"]')).startsWith('“corner shop” → Groceries'));

  // Profile edit changes the recheck answer only through explicit input.
  await page.fill(T('profile-bank'), '800');
  await tap(T('profile-save'));
  await page.waitForSelector(`${T('profile-status')}[data-op-state="DONE"]`);
  check(p('profile saved'), (await text(page, T('profile-status'))) === 'Profile saved.');
  check(p('profile field keeps saved value'), (await page.inputValue(T('profile-bank'))) === '800.00');
  await goTab(page, 'saved');
  await tap(T('wish-recheck-wl-fixture-headphones'));
  await page.waitForSelector(`${T('wish-wl-fixture-headphones')}[data-decision="YES"]`);
  check(p('recheck YES after explicit profile change'), /^Now Yes: Within your safe spend/.test(await text(page, T('wish-result-wl-fixture-headphones'))));
  check(p('recheck count 2'), (await page.getAttribute(T('wish-wl-fixture-headphones'), 'data-recheck-count')) === '2');
  check(p('wishlist never wrote cash'), (await fixture(page, 'f.postedCount()')) === 0);

  await noClipping(page, p('after setup'));
  await smallTargets(page, p('after setup'));
  await shot(page, '4-after-setup');
  await finish();
}

async function failureFlows(browser, profile, contextOptions) {
  const p = (s) => `${profile}: ${s}`;
  const shot = (page, name) => page.screenshot({ path: path.join(outDir, `${profile}-${name}.png`), fullPage: true });

  // Unknown outcome on confirm -> visible failure, safe retry with the same key.
  {
    const { page, finish } = await open(browser, contextOptions, '?fail=confirmCashSpend:throw', profile);
    await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
    await openSheet(page);
    await page.fill(T('cash-amount'), '12.50');
    await page.click(T('cash-preview'));
    await page.waitForSelector(`${T('cash-flow-error')}:not(:empty)`);
    check(p('unknown outcome keeps the sheet open with the entry card'), (await page.isVisible(T('cash-sheet'))) && (await page.isVisible(T('cash-flow'))) && (await page.isHidden(T('cash-toast'))));
    check(p('confirm failure explained'), /not known whether this went through.*Trying again is safe/.test(await text(page, T('cash-flow-error'))));
    check(p('retry label'), (await text(page, T('cash-confirm'))) === 'Try again: log €12.50');
    check(p('failure is role=alert'), (await page.getAttribute(T('cash-flow-error'), 'role')) === 'alert');
    check(p('nothing logged on failure'), (await fixture(page, 'f.postedCount()')) === 0);
    await noClipping(page, p('confirm failure'));
    await shot(page, '5-confirm-failed');
    await settle(page);
    await page.click(T('cash-confirm'));
    await waitStep(page, 'POSTED');
    check(p('retry logs once'), (await fixture(page, 'f.postedCount()')) === 1);
    await finish();
  }

  // Pending states are visible and taps during pending are ignored.
  {
    const { page, finish } = await open(browser, contextOptions, '?delay=700', profile);
    await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`, { timeout: 8000 });
    await openSheet(page);
    await page.fill(T('cash-amount'), '3');
    await page.click(T('cash-preview'));
    await waitStep(page, 'PREVIEW_PENDING');
    check(p('pending label on the Log button'), (await text(page, T('cash-preview'))) === 'Logging…');
    check(p('Log blocked while pending'), (await page.getAttribute(T('cash-preview'), 'aria-disabled')) === 'true');
    await waitStep(page, 'CONFIRM_PENDING');
    check(p('still pending while the write is sent'), (await text(page, T('cash-preview'))) === 'Logging…' && (await page.getAttribute(T('cash-preview'), 'aria-disabled')) === 'true');
    await shot(page, '6-pending');
    // force: aria-disabled buttons still receive real taps; the app must ignore them.
    await page.click(T('cash-preview'), { force: true });
    await page.click(T('cash-preview'), { force: true });
    // Once the write is applied, the card stays pending until the refresh lands: it must never
    // say "Logged" next to the pre-spend €50.00.
    await page.waitForFunction(() => window.__pocketcapPhoneFixture.postedCount() === 1, null, { timeout: 5000 });
    const mid = await page.evaluate(() => ({
      step: document.querySelector('[data-testid="cash-flow"]').dataset.step,
      title: document.querySelector('[data-testid="cash-flow-title"]').textContent,
      balance: document.querySelector('[data-testid="cash-balance"]').textContent,
    }));
    check(
      p('no "Logged" with a stale balance while refreshing'),
      (mid.step === 'CONFIRM_PENDING' && mid.balance === '€50.00') || (mid.step === 'POSTED' && mid.balance === '€47.00'),
      JSON.stringify(mid),
    );
    await waitStep(page, 'POSTED');
    check(p('posted balance after slow refresh'), (await text(page, T('cash-flow-change'))) === 'Cash on hand now €47.00');
    check(p('taps during pending ignored'), (await fixture(page, "f.calls.filter((c) => c === 'confirmCashSpend').length")) === 1);
    check(p('cancel during pending ignored'), (await fixture(page, "f.calls.includes('cancelCashDraft')")) === false);
    await finish();
  }

  // Write succeeded but the refresh failed: the card shows the write, never the stale read.
  {
    const { page, finish } = await open(browser, contextOptions, '', profile);
    await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
    await openSheet(page);
    await page.fill(T('cash-amount'), '12.50');
    await page.selectOption(T('cash-category'), 'dining');
    await fixture(page, "f.failNext('readData', 'throw')");
    await page.click(T('cash-preview'));
    await waitStep(page, 'POSTED');
    await page.waitForSelector(`${T('phone-root')}[data-load="FAILED"]`);
    check(p('refresh failure shown'), /Could not refresh/.test(await text(page, T('load-status'))));
    check(p('posted card uses the write'), (await page.getAttribute(FLOW, 'data-source')) === 'write');
    check(p('posted title after failed refresh'), (await text(page, T('cash-flow-title'))) === 'Logged €12.50 cash for Dining');
    check(p('posted balance after failed refresh'), (await text(page, T('cash-flow-change'))) === 'Cash on hand now €37.50');
    check(p('header agrees after failed refresh'), (await text(page, T('cash-balance'))) === '€37.50');
    await noClipping(page, p('refresh failed'));
    await shot(page, '8-refresh-failed');
    await settle(page);
    await fixture(page, "f.failNext('readData', 'throw')");
    await page.click(T('cash-undo'));
    await page.waitForFunction(() => document.querySelector('[data-testid="cash-flow-title"]')?.textContent?.startsWith('Undone'));
    check(p('undo title after failed refresh'), (await text(page, T('cash-flow-title'))) === 'Undone: €12.50 cash for Dining');
    check(p('undo balance after failed refresh'), (await text(page, T('cash-flow-change'))) === 'Cash on hand now €50.00');
    check(p('undo button gone after undo'), await page.isHidden(T('cash-undo')));
    check(p('header agrees after undo'), (await text(page, T('cash-balance'))) === '€50.00');
    await dismissToast(page);
    await page.click(T('load-retry'));
    await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
    await openSheet(page);
    // Done dismissed the finished card; after the reload the sheet opens on a clean form
    // and the balance comes from fresh data, with no leftover write result.
    check(p('card back on fresh data'), (await page.getAttribute(FLOW, 'data-step')) === 'EDIT' && (await text(page, T('cash-balance'))) === '€50.00' && (await page.isHidden(T('cash-flow-change'))));
    check(p('undone once'), (await fixture(page, 'f.postedCount()')) === 0 && (await fixture(page, "f.calls.filter((c) => c === 'undoCashSpend').length")) === 1);
    await finish();
  }

  // Load failure -> explained, reload recovers.
  {
    const { page, finish } = await open(browser, contextOptions, '?fail=readData:throw', profile);
    await page.waitForSelector(`${T('phone-root')}[data-load="FAILED"]`);
    check(p('load failure text'), (await text(page, T('load-status'))) === 'Could not load your numbers.');
    check(p('sections hidden without data'), await page.isHidden(T('section-cash')));
    await shot(page, '7-load-failed');
    await page.click(T('load-retry'));
    await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`);
    check(p('reload recovers'), (await text(page, T('cash-balance'))) === '€50.00');
    await finish();
  }
}

const browser = await chromium.launch();
try {
  const desktop = { viewport: { width: 1280, height: 900 } };
  const mobile = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
  await mainFlow(browser, 'desktop', desktop);
  await mainFlow(browser, 'mobile', mobile);
  await failureFlows(browser, 'desktop', desktop);
  await failureFlows(browser, 'mobile', mobile);
} catch (err) {
  failures.push(`exception: ${err instanceof Error ? err.message.split('\n').slice(0, 6).join(' ; ') : 'unknown'}`);
} finally {
  await browser.close();
}

console.log(`\n${checks - failures.length}/${checks} checks passed; screenshots in ${outDir}`);
if (failures.length) {
  console.log('FAILURES:\n' + failures.map((f) => ` - ${f}`).join('\n'));
  process.exit(1);
}
