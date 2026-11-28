/**
 * Real-user walkthrough of the Two Cents PHONE app (inside the Demo mode phone frame), as an `--actions`
 * module for the strict verify-local helper (skills/anthropic/webapp-testing/scripts/verify-local.mjs):
 *
 *   POCKETCAP_UI_SHOTS=/tmp/pocketcap-phone-ui node <skill>/scripts/verify-local.mjs \
 *     --url http://127.0.0.1:5180/ --out /tmp/pocketcap-phone-ui --ready-selector '[data-testid="phone-root"]' \
 *     --playwright /abs/path/to/playwright/index.mjs --actions pocketcap/tests/browser/m4-phone-ui.actions.mjs \
 *     -- npm --prefix pocketcap run dev -- --host 127.0.0.1 --port 5180 --strictPort
 *
 * Per viewport it checks: palette separation (green lens vs neutral phone) and WCAG contrast in
 * light AND dark colour schemes; the first run is skipped; Home leads with safe to spend; keyboard
 * Log cash sheet: open -> amount (live impact) -> one "Log €X cash" press -> Undo toast -> undo ->
 * Done (focus back on Log cash) with stable, visible focus; Escape closes without logging; save-for-later from
 * the glasses and a phone recheck on Saved; confirming a suggested bill on Spending > Bills;
 * Settings rows and editing a limit (not saved); reduced motion; no horizontal overflow, no clipped
 * controls and >= 44px targets. On the mobile viewport it also runs the cash flow with REAL touch
 * taps in a separate hasTouch context (own error listeners).
 *
 * Extra element/full-page PNGs go to $POCKETCAP_UI_SHOTS (default /tmp/pocketcap-phone-ui),
 * named <viewport>-<step>.png; the helper adds desktop.png/mobile.png (final state, light scheme).
 * Prints PASS/FAIL check names only (no page payloads); throws if any check failed.
 */
import fs from 'node:fs';
import path from 'node:path';

const SHOTS = process.env.POCKETCAP_UI_SHOTS ?? '/tmp/pocketcap-phone-ui';
const T = (id) => `[data-testid="${id}"]`;
const FLOW = T('cash-flow');
const GUARD_MS = 700; // consent-card buttons ignore taps for 600 ms after a step change

export async function run({ page, viewport }) {
  // No Worker in Vite preview; exercise the local fallback rather than live providers.
  await page.route('**/v1/interpret', (route) => route.fulfill({ status: 204 }));
  await page.route('**/v1/explain', (route) => route.fulfill({ status: 204 }));
  fs.mkdirSync(SHOTS, { recursive: true });
  const failures = [];
  const check = (name, ok, detail = '') => {
    const label = `${viewport}: ${name}`;
    if (!ok) failures.push(label);
    console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok || !detail ? '' : ` (${detail})`}`);
  };
  const shot = (name, el) =>
    (el ? page.locator(el) : page).screenshot({ path: path.join(SHOTS, `${viewport}-${name}.png`), ...(el ? {} : { fullPage: true }) });
  const text = async (sel) => ((await page.textContent(sel)) ?? '').trim();
  const active = () => page.evaluate(() => {
    const a = document.activeElement;
    return a ? { testid: a.dataset?.testid ?? '', id: a.id, tag: a.tagName } : null;
  });
  const waitStep = (step) => page.waitForSelector(`${FLOW}[data-step="${step}"]`, { state: 'attached', timeout: 5000 });
  const tab = async (name) => {
    await page.click(T(`tab-${name}`));
    await page.waitForSelector(`${T(`screen-${name}`)}:not([hidden])`);
  };

  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`, { timeout: 15000 });
  check('first run shown, skippable to final plan step', await page.isVisible(T('onboarding-skip')));
  await page.click(T('onboarding-skip'));
  await page.waitForSelector(`${T('onboarding')}[data-step="plan"]`);
  await page.fill(T('plan-byok-input'), 'sk-test-1234567890abcdef1234567890');
  await page.click(T('plan-byok-save'));
  await page.waitForSelector(`${T('phone-root')}[data-first-run="false"]`);

  // ---------------------------------------------------------------- palette and contrast
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    const r = await page.evaluate(paletteProbe);
    check(`${scheme}: lens preview stays monochrome green`, r.lensGreen, r.lensColor);
    check(`${scheme}: phone ground/surface/text are neutral (not green)`, r.neutral.every((n) => n.ok), r.neutral.filter((n) => !n.ok).map((n) => n.name).join(','));
    for (const c of r.contrast) check(`${scheme}: contrast ${c.name} ${c.ratio.toFixed(2)} >= ${c.min}`, c.ratio >= c.min);
    check(`${scheme}: phone declares color-scheme ${scheme}`, r.colorScheme === scheme, r.colorScheme);
    await page.locator(T('phone-root')).scrollIntoViewIfNeeded();
    await shot(`1-phone-${scheme}`, T('phone-root'));
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await layout(page, check, 'boot');
  check('one quiet Sample data chip', (await text(T('home-scope'))) === 'Sample data');
  check('Home leads with safe to spend and names the payday', (await text(T('home-heading'))) === 'Safe to spend' && (await text(T('home-safe'))) === '€50.00' && /^Until payday, \d+ \w+$/.test(await text(T('home-payday'))));
  check('Home has exactly one primary action: Log cash', (await page.locator(`${T('screen-home')} button.pc-primary:visible`).allTextContents()).join('|') === 'Log cash');
  await page.click(T('home-scope'));
  check('the chip opens the "Your data" sheet', (await page.isVisible(T('data-status-sheet'))) && /Nothing is connected/.test(await text(T('data-status-lines'))));
  await page.click(T('data-status-about'));
  check('…which leads to About this data', (await page.getAttribute(T('limitations'), 'open')) !== null && /No bank or wallet is connected/.test(await text(T('limitations'))));
  await page.click(`${T('limitations')} > summary`);
  check('settings rows start closed (progressive disclosure)', await page.evaluate(() => [...document.querySelectorAll('.pc-phone details.pc-disclosure')].every((d) => !d.open) && document.querySelectorAll('.pc-phone details.pc-disclosure').length === 7));
  await tab('home');

  // ---------------------------------------------------------------- keyboard cash flow (bottom sheet)
  await page.focus(T('home-log-cash'));
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${T('cash-sheet')}:not([hidden])`);
  check('Enter on Log cash opens the sheet; focus in the amount', (await active())?.testid === 'cash-amount');
  check('the app behind the sheet is inert', await page.evaluate(() => document.querySelector('.pc-phone .pc-screens').inert && document.querySelector('.pc-phone .pc-tabbar').inert));
  await page.focus(T('cash-amount'));
  await page.keyboard.type('4.20');
  await page.selectOption(T('cash-category'), 'dining');
  check('typing shows the impact live under the amount', (await text(T('cash-impact'))) === 'Cash on hand €50.00 → €45.80');
  check('one primary button names the action', (await text(T('cash-preview'))) === 'Log €4.20 cash');
  check('typing logs nothing', (await page.locator(`${T('cash-entries')} > li`).count()) === 0 && (await text(T('cash-balance'))) === '€50.00');
  await page.focus(T('cash-preview'));
  check('keyboard focus ring visible (>= 2px)', await page.evaluate(() => parseFloat(getComputedStyle(document.activeElement).outlineWidth) >= 2 && getComputedStyle(document.activeElement).outlineStyle !== 'none'));
  await shot('2-cash-sheet', T('cash-sheet'));
  await page.keyboard.press('Enter');
  await waitStep('POSTED');
  await page.waitForFunction(() => document.querySelector('[data-testid="cash-balance"]')?.textContent === '€45.80');
  check('the explicit press logs once and lowers cash', (await page.locator(`${T('cash-entries')} > li`).count()) === 1);
  check('the sheet closes and an Undo toast shows the result', (await page.isHidden(T('cash-sheet'))) && (await page.isVisible(T('cash-toast'))) && /^Logged €4\.20 cash for Dining/.test(await text(T('cash-flow-title'))));
  check('focus on the toast after logging', (await active())?.testid === 'cash-flow-title');
  check('the focused toast title draws no box ring (accent underline for keyboard users)', await page.evaluate(() => {
    const s = getComputedStyle(document.activeElement);
    return s.outlineStyle === 'none' && /underline/.test(s.textDecorationLine);
  }));
  check('the app is not inert behind the toast', await page.evaluate(() => !document.querySelector('.pc-phone .pc-screens').inert));
  await shot('3-cash-toast', T('cash-toast'));
  await page.waitForTimeout(GUARD_MS);
  await page.keyboard.press('Tab');
  check('Tab reaches Undo', (await active())?.testid === 'cash-undo');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('[data-testid="cash-balance"]')?.textContent === '€50.00');
  check('undo restores cash', (await text(T('cash-flow-title'))).startsWith('Undone'));
  check('focus stays on the toast after Undo hides (Done)', (await active())?.testid === 'cash-done');
  await page.keyboard.press('Enter');
  await waitStep('EDIT');
  check('Done dismisses the toast; focus back on Log cash', (await page.isHidden(T('cash-toast'))) && (await active())?.testid === 'home-log-cash');
  check('Home figure is back to €50.00 after the undo', (await text(T('home-safe'))) === '€50.00');
  // Escape closes the sheet without logging anything.
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${T('cash-sheet')}:not([hidden])`);
  check('a new entry starts clean', (await page.inputValue(T('cash-amount'))) === '' && (await text(T('cash-preview'))) === 'Log cash');
  await page.fill(T('cash-amount'), '2');
  await page.keyboard.press('Escape');
  check('Escape closes the sheet, nothing logged', (await page.isHidden(T('cash-sheet'))) && (await active())?.testid === 'home-log-cash' && (await page.locator(`${T('cash-entries')} > li`).count()) === 1);

  // ---------------------------------------------------------------- saved for later + recheck
  await page.click(T('fixture-no'));
  await page.waitForSelector(`${T('checkout-panel')}[data-decision="NO"]`, { timeout: 5000 });
  await page.click(T('save-button'));
  await tab('home');
  await page.click(T('home-saved'));
  check('Saved for later opens inline on Home (expanded, no Saved tab)', (await page.getAttribute(T('home-saved'), 'aria-expanded')) === 'true' && (await page.locator(T('tab-saved')).count()) === 0);
  const wishRow = page.locator(`${T('wishlist')} > li`);
  await wishRow.first().waitFor({ timeout: 5000 });
  check('saved item appears on the phone', /€150\.00/.test((await wishRow.first().textContent()) ?? ''));
  const wishId = ((await wishRow.first().getAttribute('data-testid')) ?? '').replace(/^wish-/, '');
  await page.click(T(`wish-recheck-${wishId}`));
  await page.waitForSelector(`${T(`wish-${wishId}`)}:not([data-decision="NONE"])`, { timeout: 5000 });
  check('phone recheck shows an answer in plain words', /^Now (Yes|No|Needs details|Needs fresh data):/.test(await text(T(`wish-result-${wishId}`))));
  await page.locator(T('section-wishlist')).scrollIntoViewIfNeeded();
  await shot('4a-saved', T('section-wishlist'));

  // ---------------------------------------------------------------- bills (keyboard)
  await tab('spending');
  await page.focus(T('spending-month'));
  await page.keyboard.press('ArrowRight');
  check('Arrow key switches Spending to Bills', (await page.getAttribute(T('spending-bills'), 'aria-selected')) === 'true');
  const bill = page.locator(`${T('bills')} > li[data-state="SUGGESTED"]`).first();
  check('suggested bill is findable without opening settings', await bill.isVisible());
  const billId = ((await bill.getAttribute('data-testid')) ?? '').replace(/^bill-/, '');
  await shot('4b-bills', T('section-bills'));
  check('no duplicate decision actions on the Bills list', (await page.locator(`${T('bills')} [data-testid^="bill-confirm-"]`).count()) === 0);
  await page.focus(T('renewals-review'));
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${T('renewals-sheet')}:not([hidden])`);
  check('Review renewals opens a modal sheet with focus inside', (await page.getAttribute(T('renewals-sheet'), 'aria-modal')) === 'true' && (await active())?.id === 'pc-h-renewals');
  await shot('4b-renewals', T('renewals-sheet'));
  await page.focus(T(`renewal-confirm-${billId}`));
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${T(`bill-${billId}`)}[data-state="RESERVED"]`, { timeout: 5000 });
  check('bill confirmed and set aside', /Set aside before payday/.test(await text(T(`bill-${billId}`))));
  check('renewals sheet closes once nothing is left; focus returns to Spending', (await page.isHidden(T('renewals-sheet'))) && (await page.isHidden(T('renewals-review'))) && (await active())?.id === 'pc-h-spending');

  // ---------------------------------------------------------------- settings: find and edit a limit
  await tab('settings');
  await page.focus(`${T('settings-caps')} > summary`);
  await page.keyboard.press('Enter');
  check('Enter opens Categories & limits', (await page.getAttribute(T('settings-caps'), 'open')) !== null);
  check('closed summary already says what is inside', /categories, \d+ with a monthly limit/.test(await text(T('caps-overview'))));
  await page.click(T('cap-edit-groceries'));
  check('Edit loads the limit and focuses it', (await active())?.testid === 'cap-limit' && (await page.inputValue(T('cap-limit'))) !== '');
  for (const id of ['settings-corrections', 'settings-profile']) await page.click(`${T(id)} > summary`);
  check('profile reachable in settings', await page.isVisible(T('profile-bank')));
  await layout(page, check, 'settings open');
  await page.locator(T('section-settings')).scrollIntoViewIfNeeded();
  await shot('5-settings-open', T('section-settings'));
  for (const id of ['settings-corrections', 'settings-profile']) await page.click(`${T(id)} > summary`);

  // ---------------------------------------------------------------- reduced motion
  await page.emulateMedia({ reducedMotion: 'reduce' });
  check('reduced motion removes transitions', await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('[data-testid="cash-preview"]')).transitionDuration) <= 0.001));
  await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'light' });
  await layout(page, check, 'final');

  // ---------------------------------------------------------------- real touch (mobile only)
  if (viewport === 'mobile') await touchFlow(page, check, shot);

  await page.evaluate(() => window.scrollTo(0, 0));
  if (failures.length) throw new Error(`${failures.length} phone UI checks failed`);
}

/** Runs in the page: computed colours of the lens vs the phone, and WCAG contrast pairs. */
function paletteProbe() {
  const rgb = (s) => {
    const m = s.match(/rgba?\(([^)]+)\)/);
    const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return { r, g, b, a };
  };
  const lum = ({ r, g, b }) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const css = (sel, prop) => {
    const n = document.querySelector(sel);
    return n ? getComputedStyle(n)[prop] : 'rgb(0, 0, 0)';
  };
  const root = document.querySelector('[data-testid="phone-root"]');
  const v = (name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(--pc-${name})`;
    root.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return rgb(c);
  };
  const greenish = ({ r, g, b }) => g - Math.max(r, b) > 24;
  const lensColor = css('[data-testid="lens"]', 'color');
  const ground = rgb(css('[data-testid="phone-root"]', 'backgroundColor'));
  const surface = rgb(css('.pc-phone .pc-card', 'backgroundColor'));
  const ink = rgb(css('[data-testid="phone-root"]', 'color'));
  const neutral = [
    ['ground', ground],
    ['surface', surface],
    ['ink', ink],
    ['muted', v('muted')],
    ['primary', v('primary')],
    ['accent', v('accent')],
  ].map(([name, c]) => ({ name, ok: !greenish(c) }));
  const contrast = [
    ['ink/ground', ink, ground, 4.5],
    ['ink/surface', ink, surface, 4.5],
    ['muted/ground', v('muted'), ground, 4.5],
    ['muted/surface', v('muted'), surface, 4.5],
    ['muted/raised', v('muted'), v('raised'), 4.5],
    ['primary button', rgb(css('[data-testid="cash-preview"]', 'color')), rgb(css('[data-testid="cash-preview"]', 'backgroundColor')), 4.5],
    ['pending/surface', v('pending'), surface, 4.5],
    ['fail/surface', v('fail'), surface, 4.5],
    ['ok/surface', v('ok'), surface, 4.5],
    ['focus ring/ground', v('accent'), ground, 3],
    ['focus ring/surface', v('accent'), surface, 3],
    ['control border/surface', v('control-border'), surface, 3],
  ].map(([name, a, b, min]) => ({ name, ratio: ratio(a, b), min }));
  return {
    lensColor,
    lensGreen: greenish(rgb(lensColor)),
    neutral,
    contrast,
    colorScheme: getComputedStyle(root).colorScheme,
  };
}

async function layout(page, check, label) {
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const bad = [];
    const small = [];
    for (const n of document.querySelectorAll('.pc-phone button, .pc-phone input:not([type="radio"]):not([type="checkbox"]), .pc-phone select, .pc-phone summary, .pc-phone h1, .pc-phone h2, .pc-phone h3, .pc-phone p, .pc-phone li')) {
      if (n.getClientRects().length === 0 || n.closest('[inert]')) continue;
      const b = n.getBoundingClientRect();
      if (b.left < -0.5 || b.right > vw + 0.5) bad.push(n.dataset.testid || n.tagName);
      if (n.matches('button') && (n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1)) bad.push(`clipped:${n.dataset.testid || n.tagName}`);
      if (n.matches('button, input, select, summary') && (b.height < 43.5 || b.width < 43.5)) small.push(n.dataset.testid || n.tagName);
    }
    return { bad, small, overflowX: document.documentElement.scrollWidth - vw };
  });
  check(`${label}: no horizontal overflow`, r.overflowX <= 0, String(r.overflowX));
  check(`${label}: nothing clipped or off-screen`, r.bad.length === 0, r.bad.join(','));
  check(`${label}: touch targets >= 44px`, r.small.length === 0, r.small.join(','));
}

/** Same cash flow with real touch input in a separate mobile context (own error listeners). */
async function touchFlow(page, check, shot) {
  const context = await page.context().browser().newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const problems = [];
  try {
    const t = await context.newPage();
    t.on('console', (m) => m.type() === 'error' && problems.push('console error'));
    t.on('pageerror', () => problems.push('page error'));
    t.on('requestfailed', () => problems.push('request failed'));
    t.on('response', (r) => r.status() >= 400 && problems.push(`HTTP ${r.status()}`));
    await t.goto(page.url(), { waitUntil: 'domcontentloaded' });
    await t.waitForSelector(`${T('phone-root')}[data-load="READY"]`, { timeout: 15000 });
    const step = (s) => t.waitForSelector(`${FLOW}[data-step="${s}"]`, { state: 'attached', timeout: 5000 });
    await t.tap(T('onboarding-skip'));
    await t.waitForSelector(`${T('onboarding')}[data-step="plan"]`);
    await t.fill(T('plan-byok-input'), 'sk-test-1234567890abcdef1234567890');
    await t.tap(T('plan-byok-save'));
    await t.waitForSelector(`${T('phone-root')}[data-first-run="false"]`);
    await t.tap(T('home-log-cash'));
    await t.waitForSelector(`${T('cash-sheet')}:not([hidden])`);
    await t.tap(T('cash-amount'));
    await t.fill(T('cash-amount'), '12.50');
    await t.selectOption(T('cash-category'), 'dining');
    // Double tap at one spot on "Log €12.50 cash": exactly one entry, and the second tap never
    // lands on what Home shows under the closing sheet.
    await t.locator(T('cash-preview')).scrollIntoViewIfNeeded();
    const box = await t.locator(T('cash-preview')).boundingBox();
    await t.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await t.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await step('POSTED');
    await t.waitForFunction(() => document.querySelector('[data-testid="cash-balance"]')?.textContent === '€37.50');
    check('touch: double tap logs once, never undoes', (await t.locator(`${T('cash-entries')} > li[data-status="POSTED"]`).count()) === 1 && (await t.getAttribute(FLOW, 'data-step')) === 'POSTED');
    check('touch: the second tap did not open anything underneath', (await t.isHidden(T('cash-sheet'))) && (await t.isHidden(T('data-status-sheet'))) && (await t.getAttribute(T('tab-home'), 'aria-current')) === 'page');
    await t.screenshot({ path: path.join(SHOTS, 'mobile-touch-posted.png'), fullPage: false });
    await t.waitForTimeout(GUARD_MS);
    await t.tap(T('cash-undo'));
    await t.waitForFunction(() => document.querySelector('[data-testid="cash-balance"]')?.textContent === '€50.00');
    await t.tap(T('cash-done'));
    await step('EDIT');
    check('touch: undo restores and Done dismisses the toast', (await t.isHidden(T('cash-sheet'))) && (await t.isHidden(T('cash-toast'))));
    // Drag the grabber down to dismiss the sheet.
    await t.tap(T('home-log-cash'));
    await t.waitForSelector(`${T('cash-sheet')}:not([hidden])`);
    const g = await t.locator(`${T('cash-sheet')} .pc-grabber`).boundingBox();
    await t.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await t.mouse.down();
    await t.mouse.move(g.x + g.width / 2, g.y + g.height / 2 + 140, { steps: 6 });
    await t.mouse.up();
    check('touch: dragging the grabber down closes the sheet', await t.isHidden(T('cash-sheet')));
    await t.tap(T('tab-settings'));
    await t.tap(`${T('settings-caps')} > summary`);
    check('touch: settings open on tap', (await t.getAttribute(T('settings-caps'), 'open')) !== null);
    const overflow = await t.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check('touch: no horizontal overflow', overflow <= 0, String(overflow));
  } catch {
    check('touch: flow completed', false);
  } finally {
    check('touch: no console/page/network errors', problems.length === 0, problems.join(','));
    await context.close();
  }
  void shot;
}
