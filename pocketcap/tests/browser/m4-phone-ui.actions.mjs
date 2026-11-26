/**
 * Real-user walkthrough of the Two Cents PHONE companion in the main app, as an `--actions`
 * module for the strict verify-local helper (skills/anthropic/webapp-testing/scripts/verify-local.mjs):
 *
 *   POCKETCAP_UI_SHOTS=/tmp/pocketcap-phone-ui node <skill>/scripts/verify-local.mjs \
 *     --url http://127.0.0.1:5180/ --out /tmp/pocketcap-phone-ui --ready-selector '[data-testid="phone-root"]' \
 *     --playwright /abs/path/to/playwright/index.mjs --actions pocketcap/tests/browser/m4-phone-ui.actions.mjs \
 *     -- npm --prefix pocketcap run dev -- --host 127.0.0.1 --port 5180 --strictPort
 *
 * Per viewport it checks: palette separation (green lens vs neutral phone) and WCAG contrast in
 * light AND dark colour schemes; keyboard cash preview -> confirm -> undo -> done with stable,
 * visible focus; Escape cancel; save-for-later from the checkout and a phone recheck; finding and
 * confirming a suggested bill; opening settings and editing a limit (not saved); reduced motion;
 * no horizontal overflow, no clipped controls and >= 44px targets. On the mobile viewport it also
 * runs the cash flow with REAL touch taps in a separate hasTouch context (own error listeners).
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

  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`, { timeout: 15000 });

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
  check('synthetic pill visible', (await text(T('phone-banner'))) === 'SYNTHETIC · SESSION ONLY');
  check('limitations reachable', (await page.locator(`${T('limitations')} > summary`).isVisible()) && /No bank is connected/.test(await text(T('limitations'))));
  check('primary task first: Log cash is the first section', await page.evaluate(() => document.querySelector('.pc-phone section.pc-section h2')?.textContent === 'Log cash'));
  check('settings start closed (progressive disclosure)', await page.evaluate(() => [...document.querySelectorAll('.pc-phone details.pc-disclosure')].every((d) => !d.open) && document.querySelectorAll('.pc-phone details.pc-disclosure').length === 3));

  // ---------------------------------------------------------------- keyboard cash flow
  await page.focus(T('cash-amount'));
  await page.keyboard.type('4.20');
  await page.selectOption(T('cash-category'), 'dining');
  await page.focus(T('cash-amount'));
  await page.keyboard.press('Enter');
  await waitStep('PREVIEW');
  check('Enter previews; focus on the question', (await active())?.testid === 'cash-flow-title');
  check('preview spends nothing', (await text(T('cash-balance'))) === '€50.00');
  await page.waitForTimeout(GUARD_MS);
  await page.keyboard.press('Tab');
  check('Tab reaches Confirm', (await active())?.testid === 'cash-confirm');
  check('keyboard focus ring visible (>= 2px)', await page.evaluate(() => parseFloat(getComputedStyle(document.activeElement).outlineWidth) >= 2 && getComputedStyle(document.activeElement).outlineStyle !== 'none'));
  await page.locator(T('cash-flow')).scrollIntoViewIfNeeded();
  await shot('2-cash-preview', T('section-cash'));
  await page.keyboard.press('Enter');
  await waitStep('POSTED');
  await page.waitForFunction(() => document.querySelector('[data-testid="cash-balance"]')?.textContent === '€45.80');
  check('confirm logs once and lowers cash', (await page.locator(`${T('cash-entries')} > li`).count()) === 1);
  check('focus on the result after confirm', (await active())?.testid === 'cash-flow-title');
  await shot('3-cash-posted', T('section-cash'));
  await page.waitForTimeout(GUARD_MS);
  await page.keyboard.press('Tab');
  check('Tab reaches Undo', (await active())?.testid === 'cash-undo');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('[data-testid="cash-balance"]')?.textContent === '€50.00');
  check('undo restores cash', (await text(T('cash-flow-title'))).startsWith('Undone'));
  check('focus stays on the card after Undo hides (Done)', (await active())?.testid === 'cash-done');
  await page.keyboard.press('Enter');
  await waitStep('EDIT');
  check('Done keeps focus in the cash section', (await active())?.id === 'pc-h-cash');
  // Escape cancels a preview and returns to the amount.
  await page.fill(T('cash-amount'), '2');
  await page.focus(T('cash-amount'));
  await page.keyboard.press('Enter');
  await waitStep('PREVIEW');
  await page.keyboard.press('Escape');
  await waitStep('EDIT');
  check('Escape cancels; focus back on amount', (await active())?.testid === 'cash-amount');
  await page.fill(T('cash-amount'), '');

  // ---------------------------------------------------------------- saved for later + recheck
  await page.click(T('fixture-no'));
  await page.waitForSelector(`${T('checkout-panel')}[data-decision="NO"]`, { timeout: 5000 });
  await page.click(T('save-button'));
  const wishRow = page.locator(`${T('wishlist')} > li`);
  await wishRow.first().waitFor({ timeout: 5000 });
  check('saved item appears on the phone', /€150\.00/.test((await wishRow.first().textContent()) ?? ''));
  const wishId = ((await wishRow.first().getAttribute('data-testid')) ?? '').replace(/^wish-/, '');
  await page.click(T(`wish-recheck-${wishId}`));
  await page.waitForSelector(`${T(`wish-${wishId}`)}:not([data-decision="NONE"])`, { timeout: 5000 });
  check('phone recheck shows an answer', /^Now (YES|NO|CLARIFY|REFRESH_REQUIRED)/.test(await text(T(`wish-result-${wishId}`))));

  // ---------------------------------------------------------------- bills (keyboard)
  const bill = page.locator(`${T('bills')} > li[data-state="SUGGESTED"]`).first();
  check('suggested bill is findable without opening settings', await bill.isVisible());
  const billId = ((await bill.getAttribute('data-testid')) ?? '').replace(/^bill-/, '');
  await page.locator(T('section-wishlist')).scrollIntoViewIfNeeded();
  await shot('4a-saved', T('section-wishlist'));
  await shot('4b-bills', T('section-bills'));
  await page.focus(T(`bill-confirm-${billId}`));
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${T(`bill-${billId}`)}[data-state="RESERVED"]`, { timeout: 5000 });
  check('bill confirmed and reserved', /Confirmed: reserved before payday/.test(await text(T(`bill-${billId}`))));
  check('focus stays on the decided bill row', (await active())?.testid === `bill-${billId}`);

  // ---------------------------------------------------------------- settings: find and edit a limit
  await page.focus(`${T('settings-caps')} > summary`);
  await page.keyboard.press('Enter');
  check('Enter opens Categories and monthly limits', (await page.getAttribute(T('settings-caps'), 'open')) !== null);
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
  const surface = rgb(css('.pc-phone .pc-cash-card', 'backgroundColor'));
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
    for (const n of document.querySelectorAll('.pc-phone button, .pc-phone input, .pc-phone select, .pc-phone summary, .pc-phone h2, .pc-phone h3, .pc-phone p, .pc-phone li')) {
      if (n.getClientRects().length === 0) continue;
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
    await t.tap(T('cash-amount'));
    await t.fill(T('cash-amount'), '12.50');
    await t.selectOption(T('cash-category'), 'dining');
    await t.tap(T('cash-preview'));
    await step('PREVIEW');
    await t.waitForTimeout(GUARD_MS);
    // Double tap at one spot: Confirm then whatever replaces it must log exactly once.
    await t.locator(T('cash-confirm')).scrollIntoViewIfNeeded();
    const box = await t.locator(T('cash-confirm')).boundingBox();
    await t.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await t.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await step('POSTED');
    await t.waitForFunction(() => document.querySelector('[data-testid="cash-balance"]')?.textContent === '€37.50');
    check('touch: double tap logs once, never undoes', (await t.locator(`${T('cash-entries')} > li[data-status="POSTED"]`).count()) === 1 && (await t.getAttribute(FLOW, 'data-step')) === 'POSTED');
    await t.screenshot({ path: path.join(SHOTS, 'mobile-touch-posted.png'), fullPage: false });
    await t.waitForTimeout(GUARD_MS);
    await t.tap(T('cash-undo'));
    await t.waitForFunction(() => document.querySelector('[data-testid="cash-balance"]')?.textContent === '€50.00');
    await t.tap(T('cash-done'));
    await step('EDIT');
    check('touch: undo restores and Done closes', true);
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
