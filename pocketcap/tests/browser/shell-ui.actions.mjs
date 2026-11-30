/**
 * Live walkthrough of the Two Cents page in its two surfaces, as an `--actions` module for the
 * strict verify-local helper (skills/anthropic/webapp-testing/scripts/verify-local.mjs):
 *
 *   npm --prefix pocketcap run build
 *   TC_SHELL_SHOTS=/tmp/tc-product-ui node <skill>/scripts/verify-local.mjs \
 *     --url http://127.0.0.1:4230/ --out /tmp/tc-product-ui --ready-selector '[data-testid="phone-root"]' \
 *     --playwright /abs/path/to/playwright-core/index.mjs --actions pocketcap/tests/browser/shell-ui.actions.mjs \
 *     -- npm --prefix pocketcap run preview -- --host 127.0.0.1 --port 4230 --strictPort
 *
 * Per viewport (desktop, mobile) and colour scheme (light, dark):
 *  - Demo mode (the browser default): amber DEMO MODE bar on mobile, three-step walkthrough, the
 *    monochrome green 576x288 lens, Advanced closed (keyboard open/close), a 390x844 phone frame that
 *    renders the production app, the first run inside it, NO -> Save for later -> the phone shows it.
 *  - The production app (?demo=0, what the Even app WebView loads): nothing but the phone app;
 *    Welcome with the full lockup and no sample-data line, the stepped first run (Money source,
 *    Home currency, glasses tip: each laid out, contrast-checked and fitting the screen), Home (safe to spend, goal, last
 *    answer + "Try a sample check", next bill with Review on the suggested bill, Log cash), the tab
 *    bar (filled active icon, review badge on Spending), Saved, Spending (Month | Bills), Settings in
 *    four groups, the "Your data" sheet from the "Sample data" chip (-> Money source, About this
 *    data), the Log cash sheet (live impact, one Log button, <= 60% tall, Escape, focus return) and
 *    the Settings > Demo mode switch. A finished first run is remembered, so the app pass clears
 *    storage before each fresh launch.
 * Every state checks: no horizontal overflow, nothing clipped, >= 44px targets, WCAG contrast of every
 * visible text, no build words (SYNTHETIC, KEYLESS, MOCK, route, BFF, harness, PTT, fixture, engine,
 * verified facts, read-only) in the phone app, and a single sample-data disclosure per surface.
 * PNGs go to $TC_SHELL_SHOTS (default /tmp/tc-product-ui) as <viewport>-<surface>-<scheme>-<screen>.png;
 * the helper adds desktop.png/mobile.png. Prints PASS/FAIL check names only; throws if any failed.
 */
import fs from 'node:fs';
import path from 'node:path';

const SHOTS = process.env.TC_SHELL_SHOTS ?? '/tmp/tc-product-ui';
const T = (id) => `[data-testid="${id}"]`;
const ADDR = '0x' + '5e1f'.repeat(10);
const INTERNAL = /\bSYNTHETIC\b|\bsynthetic\b|\bKEYLESS\b|\bMOCK\b|\broute\b|\bBFF\b|\bharness\b|\bPTT\b|\bfixture\b|\bengine\b|verified facts|read-only(?! Balances)/i;

let stage = 'start';

export async function run({ page, viewport }) {
  try {
    await walk({ page, viewport });
  } catch (e) {
    // Name the stuck/failed step without printing page payloads.
    console.log(`FAIL ${viewport}: step "${stage}" did not complete (${e?.name ?? 'Error'})`);
    throw e;
  }
}

async function walk({ page, viewport }) {
  fs.mkdirSync(SHOTS, { recursive: true });
  const failures = [];
  const check = (name, ok, detail = '') => {
    const label = `${viewport}: ${name}`;
    if (!ok) failures.push(label);
    console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok || !detail ? '' : ` (${detail})`}`);
  };
  const shot = async (name, opts = {}) => {
    await settle(page);
    await page.screenshot({ path: path.join(SHOTS, `${viewport}-${name}.png`), timeout: 10000, ...opts });
  };
  const text = async (sel) => ((await page.textContent(sel)) ?? '').trim();
  const active = () => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.id ?? document.activeElement?.tagName ?? '');
  const base = page.url().split('#')[0].split('?')[0];

  // This smoke test asserts deterministic local checkout, not a paid provider. Stub the
  // unavailable routes with a non-200 success status so the client takes its tested local fallback.
  await page.route('**/v1/interpret', (route) => route.fulfill({ status: 204 }));
  await page.route('**/v1/explain', (route) => route.fulfill({ status: 204 }));
  page.setDefaultTimeout(5000);
  await media(page, { colorScheme: 'light', reducedMotion: 'no-preference' });
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`, { timeout: 15000 });
  await page.waitForSelector('[data-testid="meta"]:has-text("PTT_READY")', { state: 'attached', timeout: 15000 });

  // ================================================================== Demo mode (browser default)
  stage = 'demo mode: structure';
  check('Demo mode is the default in the browser harness', await page.evaluate(() => document.body.dataset.mode === 'demo'));
  check('demo DOM: bar, walkthrough, stage', await page.evaluate(() =>
    [...document.querySelector('#app').children].map((n) => n.dataset.testid || n.className).join(',') === 'demo-bar,walkthrough,demo-stage'));
  check('three-step walkthrough, step 1 current', (await page.locator(`${T('walkthrough')} > li`).count()) === 3 && (await page.getAttribute(T('walkthrough-1'), 'aria-current')) === 'step');
  const bar = await page.evaluate(() => {
    const b = document.querySelector('[data-testid="demo-bar"]');
    const s = getComputedStyle(b);
    return { position: s.position, bg: s.backgroundColor, hasLabel: !!b.querySelector('.demo-label'), text: b.textContent };
  });
  if (viewport === 'mobile') {
    const amber = await tokenRgb(page, 'pending-bg');
    check('mobile: amber demo bar (no Demo mode pill) in normal flow (never overlays the phone)', bar.position === 'static' && bar.bg === amber && !/Demo mode/i.test(bar.text) && !bar.hasLabel, `${bar.position} ${bar.bg}`);
  } else {
    check('desktop: no Demo mode badge in the header, sample disclosure kept', !/Demo mode/.test(bar.text) && !bar.hasLabel && /two cents/i.test(bar.text));
  }
  const frame = await page.evaluate(() => {
    const v = document.querySelector('.phone-viewport').getBoundingClientRect();
    return { w: v.width, h: v.height };
  });
  if (viewport === 'desktop') check('phone frame screen is 390x844', Math.abs(frame.w - 390) < 1 && Math.abs(frame.h - 844) < 1, `${frame.w}x${frame.h}`);
  else check('phone frame fits the mobile width', frame.w > 300 && frame.w <= 390, `${frame.w}x${frame.h}`);
  const lensBox = await page.locator(T('lens')).boundingBox();
  check('lens keeps the 2:1 (576x288) display shape', Math.abs(lensBox.width / lensBox.height - 2) < 0.08, `${lensBox.width}x${lensBox.height}`);
  check('Advanced starts closed', (await page.getAttribute(T('dev-tools'), 'open')) === null && !(await page.isVisible(T('locale-en'))) && !(await page.isVisible(T('ptt-button'))));
  check('phone frame renders the first run (Welcome)', await page.isVisible(`${T('phone-frame')} ${T('onboarding')}[data-step="welcome"]`));
  check('lens hint has no duplicate prompt or "simulated input"', !/simulated input/i.test(await text(T('lens'))) && (await text(T('lens-hint'))) === 'Or say: dining limit 200 euros');
  check('situation chips name situations, not verdicts', !/\((YES|NO|CLARIFY)\)/.test(await text(T('fixtures'))));

  stage = 'demo mode: palette, contrast, layout';
  let lensLight = '';
  for (const scheme of ['light', 'dark']) {
    await media(page, { colorScheme: scheme });
    const r = await page.evaluate(lensProbe);
    check(`${scheme}: lens text is monochrome green on near-black`, r.green && r.bgLum < 0.005);
    if (scheme === 'light') lensLight = r.sig;
    else check('lens preview identical in light and dark (it simulates the display)', r.sig === lensLight);
    const g = await page.evaluate(neutralProbe);
    check(`${scheme}: no green outside the lens (YES colour excepted)`, g.length === 0, g.slice(0, 6).join(','));
    await contrast(page, check, `${scheme} demo boot`);
    await layout(page, check, `${scheme} demo boot`);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(`demo-${scheme}-boot`, { fullPage: true });
  }
  await media(page, { colorScheme: 'light' });

  stage = 'demo mode: Advanced (keyboard)';
  await page.focus(`${T('dev-tools')} > summary`);
  await page.keyboard.press('Enter');
  check('Enter opens Advanced', (await page.getAttribute(T('dev-tools'), 'open')) !== null);
  check('Advanced: route, speech, hold to talk, lens language, diagnostics', (await page.isVisible(T('explain-route'))) && (await page.isVisible(T('speech-consent'))) && (await page.isVisible(T('ptt-button'))) && (await page.isVisible(T('locale-en'))) && /^State: /.test(await text(T('meta'))));
  check('build words appear in Advanced only', (await text(T('explain-mode'))) === 'KEYLESS ONLY');
  await layout(page, check, 'Advanced open');
  await page.focus(`${T('dev-tools')} > summary`);
  await page.keyboard.press('Enter');
  check('Enter closes Advanced again', (await page.getAttribute(T('dev-tools'), 'open')) === null);

  stage = 'demo mode: first run in the phone frame';
  check('Welcome: no sample-data sentence', (await visibleSampleMentions(page, T('phone-root'))) === 0 && (await page.locator(T('welcome-sample-note')).count()) === 0);
  check('Welcome: no build words', !INTERNAL.test(await page.innerText(T('phone-root'))));
  check('removed texts are absent (demo placeholder card, Welcome sample line, onboarding Settings line)', !/No result yet|Pick a situation or type one above|This preview uses sample money data|You can change this later in Settings/.test(await page.innerText('body')));
  await page.click(T('onboarding-start'));
  await page.waitForSelector(`${T('onboarding')}[data-step="currency"]`);
  check('Get started: Home currency, focus on its heading', (await active()) === 'onboarding-heading' && (await page.isChecked(T('currency-EUR'))));
  await layout(page, check, 'first run Home currency');
  await page.click(T('onboarding-next'));
  await page.waitForSelector(`${T('onboarding')}[data-step="goal"]`);
  check('Continue goes to Goal; focus on its heading', (await active()) === 'onboarding-heading');
  await layout(page, check, 'first run Goal');
  await page.click(T('onboarding-next'));
  await page.waitForSelector(`${T('onboarding')}[data-step="limits"]`);
  check('Continue (empty) goes to Limits; focus on its heading', (await active()) === 'onboarding-heading');
  await layout(page, check, 'first run Limits');
  await page.click(T('onboarding-next'));
  await page.waitForSelector(`${T('onboarding')}[data-step="source"]`);
  check('Continue goes to Money source; focus on its heading', (await active()) === 'onboarding-heading');
  check('recommended option first and selected', (await page.isChecked(T('source-demo'))) && (await page.evaluate(() => document.querySelector('.ob-group .ob-option input')?.dataset.testid)) === 'source-demo');
  check('Money source: three source cards only (no currency group, no Robinhood row); the four crypto card / exchange options sit behind one card', (await page.locator(`${T('onboarding')} .ob-option`).count()) === 3 && (await page.locator(`${T('onboarding')} ${T('currency-picker')}`).count()) === 0 && (await page.locator(`${T('onboarding')} ${T('source-robinhood')}`).count()) === 0 && (await page.locator(`${T('onboarding')} ${T('source-etherfi')}`).count()) === 0 && /Crypto card or exchange/.test(await text(`label:has(${T('source-exchange')})`)));
  await layout(page, check, 'first run Money source');
  await page.click(T('source-wallet'));
  await page.click(T('onboarding-next'));
  await page.waitForSelector(`${T('onboarding')}[data-step="connect"]`);
  check('Continue: the wallet Connect step, focus on its heading', (await active()) === 'onboarding-heading' && (await page.isVisible(T('wallet-draft'))));
  await page.click(T('choose-chain'));
  await page.getByRole('dialog', { name: 'Choose a chain' }).waitFor();
  await page.click(T('chain-base'));
  await page.route('**/v1/onchain/balance', route => route.fulfill({ json: { chain: 'base', currency: 'EUR', nativeSymbol: 'ETH', nativeAmount: '1.0', usdcAmount: '0.000000', stableSymbol: 'USDC', balanceMinor: 55000, asOfIso: new Date().toISOString() } }));
  await page.fill(T('wallet-address'), ADDR);
  await layout(page, check, 'first run wallet');
  await page.focus(T('wallet-address'));
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${T('onboarding')}[data-step="plan"]`);
  check('Enter goes to the glasses tip (no Explanations step); focus on its heading', (await active()) === 'onboarding-heading' && /Get started/.test(await text(T('onboarding-heading'))));
  check('Get started has no third AI choice or Skip', (await page.locator('[data-testid^=ai-]').count()) === 0 && !(await page.isVisible(T('onboarding-skip'))));
  await page.waitForSelector(`${T('onboarding')}[data-step="plan"]`);
  await page.fill(T('plan-byok-input'), 'sk-test-1234567890abcdef1234567890');
  await page.click(T('plan-byok-save'));
  await page.waitForSelector(`${T('phone-root')}[data-first-run="false"]`);
  check('finish lands on Home; focus on its heading', (await active()) === 'home-heading' && (await page.isVisible(T('home-safe'))));
  check('address never shown after the first run', !(await page.content()).includes(ADDR));
  check('Money source summary names the network only', /native coin and tracked USDC/.test(await text(T('onboarding-draft'))));

  stage = 'demo mode: NO -> Save for later -> phone';
  check('Demo: Say still labels the input, without the extra caption', await page.getByRole('textbox', { name: 'Say', exact: true }).isVisible() && (await page.locator(T('sim-label')).count()) === 0);
  await page.click(T('fixture-no'));
  await page.waitForSelector(`${T('checkout-panel')}[data-decision="NO"]`);
  check('verdict card: headline + one reason', /^Better to wait · €150\.00/.test(await text(T('verdict'))) && /would dip €100\.00 into the money you’re setting aside for your goal\./.test(await text(T('verdict-reason'))));
  check('Why? holds the details, closed', (await page.getAttribute(T('why'), 'open')) === null && !(await page.isVisible(T('detail'))));
  check('lens shows the answer and the next action', /^NO/.test(await text(T('lens-headline'))) && (await text(T('lens-hint'))) === 'Tap: Save for later');
  check('phone Home no longer carries a Last answer card', (await page.locator(T('home-answer')).count()) === 0);
  check('verdict uses the fail meaning colour', await page.evaluate(() => {
    const p = document.createElement('span');
    p.style.color = 'var(--tc-fail)';
    document.body.append(p);
    const ok = getComputedStyle(p).color === getComputedStyle(document.querySelector('[data-testid="verdict"]')).color;
    p.remove();
    return ok;
  }));
  await primaryActive(page, check, 'save-button');
  await page.click(T('save-button'));
  await page.waitForSelector(`${T('checkout-panel')}[data-save-status="SAVED"]`);
  check('Save for later confirms with a state change', (await text(T('save-button'))) === 'Saved ✓' );
  check('walkthrough moves to step 3', (await page.getAttribute(T('walkthrough-3'), 'aria-current')) === 'step');
  await page.click(T('open-saved'));
  await page.waitForSelector(`${T('section-wishlist')}:not([hidden])`);
  check('"See it on the phone" opens Saved inside Home, expanded', (await page.getAttribute(T('home-saved'), 'aria-expanded')) === 'true' && (await page.isVisible(T('screen-home'))) && (await page.locator(T('tab-saved')).count()) === 0);
  const wish = page.locator(`${T('wishlist')} > li`).first();
  await wish.waitFor();
  check('"See it on the phone" opens Saved with the item', /€150\.00/.test((await wish.textContent()) ?? '') && /Puts your goal at risk/.test((await wish.textContent()) ?? ''));
  for (const scheme of ['light', 'dark']) {
    await media(page, { colorScheme: scheme });
    await contrast(page, check, `${scheme} demo after save`);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(`demo-${scheme}-saved`, { fullPage: true });
  }
  await media(page, { colorScheme: 'light' });
  await layout(page, check, 'demo after save');

  stage = 'reduced motion';
  await media(page, { reducedMotion: 'reduce' });
  check('reduced motion removes transitions', await page.evaluate(() => {
    const d = (el, pseudo) => parseFloat(getComputedStyle(el, pseudo).transitionDuration);
    return d(document.querySelector('[data-testid="dev-tools"] > summary'), '::after') <= 0.001 && d(document.querySelector('[data-testid="check-button"]')) <= 0.001 && d(document.querySelector('[data-testid="tab-home"]')) <= 0.001;
  }));
  await media(page, { reducedMotion: 'no-preference', colorScheme: 'light' });

  // ================================================================== the production app (?demo=0)
  for (const scheme of ['light', 'dark']) {
    stage = `app (${scheme}): first run`;
    // The first run above is remembered: wait out the debounced write, then start fresh.
    await page.waitForTimeout(450);
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(() => new Promise((r) => { const d = indexedDB.deleteDatabase('two-cents'); d.onsuccess = d.onerror = d.onblocked = () => r(); }));
    await page.goto(`${base}?demo=0`);
    await media(page, { colorScheme: scheme });
    await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`, { timeout: 15000 });
    const p = (s) => `app ${scheme}: ${s}`;
    check(p('only the phone app is on the page'), await page.evaluate(() =>
      document.body.dataset.mode === 'app' && [...document.querySelector('#app').children].map((n) => n.dataset.testid).join(',') === 'phone-panel'
      && !document.querySelector('[data-testid="lens"]')?.isConnected && !document.querySelector('[data-testid="checkout-panel"]')?.isConnected));
    const lockup = await page.evaluate(() => {
      const svg = document.querySelector('[data-testid="onboarding"] svg.ob-lockup');
      const b = svg?.getBoundingClientRect();
      return { w: b?.width ?? 0, h: b?.height ?? 0, hidden: svg?.getAttribute('aria-hidden') };
    });
    check(p('Welcome: full brand lockup'), lockup.w >= 120 && lockup.h >= 60 && lockup.hidden === 'true', `${lockup.w}x${lockup.h}`);
    check(p('Welcome: budget-calculator headline, no timing claim'), (await text(T('onboarding-heading'))) === 'Check purchases against your own budget.' && !/about a second/.test(await page.innerText(T('onboarding'))));
    check(p('first run is a labelled region'), (await page.getAttribute(T('onboarding'), 'role')) === 'region');
    check(p('Welcome: no sample-data sentence, no build words'), (await visibleSampleMentions(page, T('phone-root'))) === 0 && !INTERNAL.test(await page.innerText(T('phone-root'))));
    await screenChecks(page, check, p('welcome'));
    await shot(`app-${scheme}-welcome`);
    // One decision per step: each fits the screen and passes layout + contrast in this scheme.
    for (const [id, want] of [['onboarding-start', 'currency'], ['onboarding-next', 'goal'], ['onboarding-next', 'limits'], ['onboarding-next', 'source'], ['onboarding-next', 'plan']]) {
      await page.click(T(id));
      await page.waitForSelector(`${T('onboarding')}[data-step="${want}"]`);
      check(p(`first run ${want}: focus on its heading`), (await active()) === 'onboarding-heading');
      await settle(page);
      await layout(page, check, p(`first run ${want}`));
      await contrast(page, check, p(`first run ${want}`));
      if (viewport === 'mobile') {
        const fit = await page.evaluate(() => document.scrollingElement.scrollHeight - innerHeight);
        check(p(`first run ${want}: fits the screen without scrolling`), fit <= 0, String(fit));
      }
      await shot(`app-${scheme}-first-run-${want}`);
    }
    await page.waitForSelector(`${T('onboarding')}[data-step="plan"]`);
    await settle(page);
    await layout(page, check, p('first run plan'));
    await contrast(page, check, p('first run plan'));
    await shot(`app-${scheme}-first-run-plan`);
    await page.fill(T('plan-byok-input'), 'sk-test-1234567890abcdef1234567890');
    await page.click(T('plan-byok-save'));
    await page.waitForSelector(`${T('phone-root')}[data-first-run="false"]`);

    stage = `app (${scheme}): Home`;
    check(p('finishing plan lands on Home with focus on its heading'), (await active()) === 'home-heading');
    check(p('Home: safe amount, payday date, and one accessible countdown'), (await text(T('home-heading'))) === 'Safe to spend' && (await text(T('home-safe'))) === '€50' && /^Until payday, \d+ \w+$/.test(await text(T('home-payday'))) && (await page.getByRole('img', { name: '6 days until payday' }).isVisible()) && (await text(T('home-daily'))) === '≈ €8.33/day');
    await page.click(T('home-safe-why'));
    check(p('Home: visible Breakdown opens the budget dialog'), (await text(T('home-safe-why'))) === 'Breakdown' && (await page.getAttribute(T('safe-sheet'), 'aria-modal')) === 'true' && (await page.isVisible(T('safe-sheet'))));
    await shot(`app-${scheme}-safe-breakdown`);
    await page.keyboard.press('Escape');
    check(p('Home: closing Breakdown restores focus'), (await page.isHidden(T('safe-sheet'))) && (await active()) === 'home-safe-why');
    check(p('Home: goal status, next bill, one primary Log cash, no Last answer / suggested-bill cards'), (await page.isVisible(T('home-goal'))) && (await page.locator(`${T('home-answer')}, ${T('home-review')}`).count()) === 0 && (await page.isVisible(T('home-next-bill'))) && (await page.locator(`${T('screen-home')} button.pc-primary:visible`).count()) === 1);
    check(p('Home: next bill drops the "Synthetic" prefix'), !/Synthetic/i.test(await text(T('home-next-bill'))));
    check(p('Home: only the confirmed bill is shown, and renewal review belongs to Spending'), !/Streaming Renewal/.test(await text(T('home-next-bill'))) && /set aside/.test(await text(T('home-next-bill-row'))) && (await page.locator(`${T('screen-home')} ${T('renewals-review')}`).count()) === 0);
    const qr = await page.evaluate(() => [...document.querySelectorAll('[data-testid="home-quick"] > button')].map((b) => {
      const r = b.getBoundingClientRect();
      const icon = b.firstElementChild.getBoundingClientRect();
      const label = b.querySelector('.pc-quick-label').getBoundingClientRect();
      const centered = (child) => Math.abs(child.left + child.width / 2 - r.left - r.width / 2) < 1;
      return { t: b.textContent.trim(), top: r.top, h: r.height, w: r.width, iconY: icon.top, centered: centered(icon) && centered(label), fits: label.bottom <= r.bottom && label.left >= r.left && label.right <= r.right };
    }));
    check(p('Home: three equal tiles with aligned icons and centered, unclipped labels'), qr.length === 3 && qr.every((b) => b.top === qr[0].top && b.iconY === qr[0].iconY && Math.abs(b.w - qr[0].w) < 1 && b.h === qr[0].h && b.h >= 44 && b.w >= 44 && b.centered && b.fits) && qr.map((b) => b.t).join('|') === 'Check a purchase|Log cash|Saved for later', JSON.stringify(qr));
    check(p('Home: personalize entry is one exact button, options closed'), (await text(T('home-nudge-toggle'))) === 'Personalize your experience' && (await page.getAttribute(T('home-nudge-toggle'), 'aria-expanded')) === 'false' && (await page.isHidden(T('home-nudge-options'))));
    await page.click(T('home-nudge-toggle'));
    check(p('Home: personalize reveals Payday, Goal, A limit'), (await page.getAttribute(T('home-nudge-toggle'), 'aria-expanded')) === 'true' && (await page.locator(`${T('home-nudge-options')} button:visible`).allTextContents()).join('|') === 'Payday|Goal|A limit');
    await shot(`app-${scheme}-home-personalize`);
    await page.click(T('home-nudge-toggle'));
    await page.click(T('home-saved'));
    check(p('Home: Saved for later opens inline with empty state'), (await page.getAttribute(T('home-saved'), 'aria-expanded')) === 'true' && (await page.isVisible(T('wishlist-empty'))) && (await page.isVisible(T('wishlist-try'))));
    await shot(`app-${scheme}-saved-open`);
    await page.click(T('home-saved'));
    check(p('Home: Saved for later collapses'), (await page.getAttribute(T('home-saved'), 'aria-expanded')) === 'false' && (await page.isHidden(T('section-wishlist'))));
    check(p('Home: no stale warning on fresh data'), await page.isHidden(T('home-stale')));
    check(p('tab bar: badge on Spending for the bill to review'), (await page.isVisible(T('tab-spending-badge'))) && (await page.getAttribute(T('tab-spending-badge'), 'data-count')) === '1' && /1 bill to review/.test((await page.getAttribute(T('tab-spending'), 'aria-label')) ?? ''));
    check(p('tab bar: filled icon on the active tab, outlined elsewhere, no box behind it'), await page.evaluate(() => {
      const shown = (b, cls) => getComputedStyle(b.querySelector(cls)).display !== 'none';
      const home = document.querySelector('[data-testid="tab-home"]');
      const saved = document.querySelector('[data-testid="tab-spending"]');
      const bg = getComputedStyle(home.querySelector('.pc-tab-icon')).backgroundColor;
      return shown(home, '.pc-icon-filled') && !shown(home, '.pc-icon-outline') && shown(saved, '.pc-icon-outline') && !shown(saved, '.pc-icon-filled') && /rgba\(0, 0, 0, 0\)|transparent/.test(bg);
    }));
    const icon = await page.evaluate(() => document.querySelector('.pc-appbar svg.pc-brand-icon')?.getBoundingClientRect().height ?? 0);
    check(p('compact in-app brand (28px icon + wordmark)'), Math.abs(icon - 28) < 1 && (await text('.pc-brand-name')) === 'two cents', String(icon));
    check(p('Home: exactly one sample-data disclosure (the chip)'), (await visibleSampleMentions(page, T('phone-root'))) === 1 && (await text(T('home-scope'))) === 'Sample data');
    check(p('Home goal has no "Protected: answers never spend" line'), !/Protected: answers never spend/.test(await text(T('phone-root'))));
    check(p('tab bar: Home, Spending, AI chat; Home current'), (await page.locator(`${T('tabbar')} button`).allTextContents()).join(',') === 'Home,Spending,AI chat' && (await page.getAttribute(T('tab-home'), 'aria-current')) === 'page');
    await screenChecks(page, check, p('home'));
    const week = page.locator(T('home-week'));
    const weekDays = week.getByRole('listitem');
    check(p('Home: spending chart is the last seven days, ending today, with no selection UI'), (await weekDays.count()) === 7 && /Wednesday, 18 Nov/.test(await weekDays.first().textContent()) && (await weekDays.last().getAttribute('aria-current')) === 'date' && (await week.getByRole('button').count()) === 0 && (await page.locator(T('home-week-detail')).count()) === 0);
    check(p('Home: only nonzero bars have currency labels'), (await week.locator('.pc-week-amount:visible').allTextContents()).join('|') === '€350|€15' && (await page.locator(T('home-week-total')).count()) === 0 && (await page.isHidden(T('home-week-coverage'))));
    check(p('Home: amounts sit directly above each bar, regardless of bar height'), await weekDays.evaluateAll((days) => days.every((day) => {
      const bar = day.querySelector('.pc-week-bar');
      if (bar.hidden) return day.querySelector('.pc-week-amount').hidden;
      const gap = bar.getBoundingClientRect().top - day.querySelector('.pc-week-amount').getBoundingClientRect().bottom;
      return gap >= 2 && gap <= 5;
    })));
    await week.scrollIntoViewIfNeeded();
    await shot(`app-${scheme}-home-week`);
    await page.click(T('privacy-toggle'));
    check(p('Home: Hide amounts masks day amounts and bar sizes'), !(await week.textContent()).includes('€350') && !(await week.textContent()).includes('€15') && (await week.locator('.pc-week-amount').allTextContents()).every(x => x === '•••') && (await week.locator('.pc-week-bar:visible').count()) === 0);
    await page.click(T('privacy-toggle'));
    await shot(`app-${scheme}-home`);

    stage = `app (${scheme}): Spending, Settings`;
    await page.click(T('tab-spending'));
    check(p('Spending: Month selected'), (await page.getAttribute(T('spending-month'), 'aria-selected')) === 'true' && (await page.isVisible(T('summary-total'))));
    await screenChecks(page, check, p('spending month'));
    check(p('Spending: logged cash history lives here'), (await page.isVisible(T('cash-entries-empty'))) && /Cash you logged/.test(await text(T('section-summary'))));
    await shot(`app-${scheme}-spending`);
    await page.focus(T('spending-month'));
    await page.keyboard.press('ArrowRight');
    check(p('Spending: arrow key moves to Bills and focuses it'), (await page.getAttribute(T('spending-bills'), 'aria-selected')) === 'true' && (await active()) === 'spending-bills' && (await page.isVisible(T('bills'))));
    check(p('Bills: plain names and states'), !/Synthetic/i.test(await text(T('bills'))) && /Suggested · review renewals to decide/.test(await text(T('bills'))) && (await page.locator(`${T('bills')} [data-testid^="bill-confirm-"]`).count()) === 0);
    check(p('Spending: Review renewals count-trigger'), (await text(T('renewals-review'))).startsWith('Review renewals') && (await text(T('renewals-count'))) === '1');
    await page.click(T('renewals-review'));
    check(p('Renewals sheet: modal, name/value/due, Confirm + Dismiss, focus in dialog'), (await page.getAttribute(T('renewals-sheet'), 'aria-modal')) === 'true' && /Streaming/.test(await text(T('renewals-list'))) && /due/.test(await text(T('renewals-list'))) && (await page.locator(`${T('renewals-list')} button`).allTextContents()).join('|') === 'Dismiss|Confirm' && (await page.evaluate(() => document.activeElement?.closest('[data-testid="renewals-sheet"]') !== null)));
    await shot(`app-${scheme}-renewals`);
    await page.keyboard.press('Escape');
    check(p('Renewals sheet: Escape closes and focus returns to trigger'), (await page.isHidden(T('renewals-sheet'))) && (await active()) === 'renewals-review');
    await screenChecks(page, check, p('spending bills'));
    await shot(`app-${scheme}-bills`);
    await page.click(T('tab-settings'));
    const titles = await page.locator(`${T('section-settings')} .pc-summary-title`).allTextContents();
    check(p('Settings rows in order'), titles.join('|') === 'Money source|Categories & limits|Spending note|Voice shortcuts|AI mode|Sample profile|Demo mode|About this data', titles.join('|'));
    const groups = await page.locator(`${T('section-settings')} .pc-group-title`).allTextContents();
    check(p('Settings groups: Your money, AI, Preview, About'), groups.join('|') === 'Your money|AI|Preview|About', groups.join('|'));
    check(p('Settings rows start closed'), await page.evaluate(() => [...document.querySelectorAll('.pc-settings-list details')].every((d) => !d.open)));
    await screenChecks(page, check, p('settings'));
    await shot(`app-${scheme}-settings`);
    await page.click(`${T('settings-explain')} > summary`);
    check(p('AI mode: only the plan or your own key, no "On this phone" mode and no demo switch'), /^Your OpenAI key$/.test(await text(T('explain-overview'))) && (await page.locator(T('hosted-ai-toggle')).count()) === 0 && (await page.locator(T('explain-option-device')).count()) === 0 && !/On this phone|Included demo AI/.test(await text(T('section-explain'))));
    check(p('Explanations: plan only here, as coming soon'), /Two Cents plan · coming soon/.test(await text(T('plan-managed'))) && /\$2\/month or \$20\/year/.test(await text(T('plan-managed-status'))));
    await page.click(`${T('settings-explain')} > summary`);

    stage = `app (${scheme}): Your data sheet and About this data`;
    await page.click(T('tab-home'));
    await page.click(T('home-scope'));
    await page.waitForSelector(`${T('data-status-sheet')}:not([hidden])`);
    check(p('the chip opens a short "Your data" sheet, heading focused, app inert'), (await active()) === 'pc-h-status' && (await page.evaluate(() => document.querySelector('.pc-screens').inert)));
    check(p('Your data: sample status + saved on this phone, encrypted'), /sample month/.test(await text(T('data-status-lines'))) && /Saved on this phone, encrypted with a key that stays on this phone\./.test(await text(T('data-status-lines'))) && (await page.locator(`${T('data-status-lines')} li`).count()) <= 3);
    await screenChecks(page, check, p('data status sheet'));
    await shot(`app-${scheme}-data-status`);
    await page.click(T('data-status-source'));
    await page.waitForSelector(`${T('screen-settings')}:not([hidden])`);
    check(p('the sheet shortcut opens Settings > Money source'), (await page.getAttribute(T('settings-source'), 'open')) !== null && (await page.isHidden(T('data-status-sheet'))));
    await page.click(`${T('settings-source')} > summary`);
    await page.click(T('tab-home'));
    await page.click(T('home-scope'));
    await page.keyboard.press('Escape');
    check(p('Escape closes the sheet; focus back on the chip'), (await page.isHidden(T('data-status-sheet'))) && (await active()) === 'home-scope');
    await page.click(T('home-scope'));
    await page.click(T('data-status-about'));
    await page.waitForSelector(`${T('screen-settings')}:not([hidden])`);
    check(p('…and About this data, focused'), (await page.getAttribute(T('limitations'), 'open')) !== null && (await page.evaluate(() => document.activeElement?.closest('[data-testid="limitations"]') !== null)));
    const about = await text(T('limitations'));
    check(p('About: plain words, no build words'), /sample month/.test(about) && !INTERNAL.test(about));
    check(p('About: saved on this phone, encrypted; Reset app data; not financial advice (once)'), /Saved on this phone, encrypted with a key that stays on this phone\./.test(about) && (about.match(/not financial advice/g) ?? []).length === 1 && (await page.isVisible(T('reset-app-data'))));
    await page.click(T('reset-app-data'));
    check(p('Reset asks first, in the app'), (await page.isVisible(T('reset-confirm'))) && (await active()) === 'reset-cancel');
    await screenChecks(page, check, p('about'));
    await shot(`app-${scheme}-about`);
    await page.click(T('reset-cancel'));
    check(p('Keep my data cancels the reset'), (await page.isHidden(T('reset-confirm'))) && (await page.isVisible(T('reset-app-data'))));
    await page.click(`${T('limitations')} > summary`);

    stage = `app (${scheme}): Log cash sheet`;
    await page.click(T('tab-home'));
    await page.click(T('home-log-cash'));
    await page.waitForSelector(`${T('cash-sheet')}:not([hidden])`);
    check(p('Log cash opens a bottom sheet; focus in the amount; app behind is inert'), (await active()) === 'cash-amount' && (await page.evaluate(() => document.querySelector('.pc-screens').inert && document.querySelector('.pc-tabbar').inert)));
    await page.fill(T('cash-amount'), '12.50');
    check(p('live impact under the amount; one primary "Log €12.50 cash"; nothing logged yet'), (await text(T('cash-impact'))) === 'Cash on hand €50.00 → €37.50' && (await text(T('cash-preview'))) === 'Log €12.50 cash' && (await page.locator(`${T('cash-sheet')} button.pc-primary:visible`).count()) === 1 && (await text(T('home-safe'))) === '€50' && (await page.locator(`${T('cash-entries')} > li`).count()) === 0);
    const sheetBox = await page.evaluate(() => ({ h: document.querySelector('[data-testid="cash-sheet"]').getBoundingClientRect().height, vh: window.innerHeight }));
    check(p('the sheet opens at most ~60% of the screen, with a drag grabber'), sheetBox.h <= sheetBox.vh * 0.6 + 1 && (await page.isVisible(`${T('cash-sheet')} .pc-grabber`)), `${sheetBox.h}/${sheetBox.vh}`);
    check(p('no logged-cash history in the sheet'), (await page.locator(`${T('cash-sheet')} ${T('cash-entries')}`).count()) === 0);
    await screenChecks(page, check, p('cash sheet'));
    await shot(`app-${scheme}-cash-sheet`);
    await page.keyboard.press('Escape');
    check(p('Escape closes the sheet without logging; focus back on Log cash'), (await page.isHidden(T('cash-sheet'))) && (await active()) === 'home-log-cash' && (await text(T('home-safe'))) === '€50');
    check(p('keyboard focus ring visible'), await page.evaluate(() => {
      const s = getComputedStyle(document.activeElement);
      return parseFloat(s.outlineWidth) >= 2 && s.outlineStyle !== 'none';
    }));
  }
  await media(page, { colorScheme: 'light' });

  stage = 'Settings > Demo mode switch';
  await page.click(T('tab-settings'));
  check('Demo mode switch is off in the app', (await page.getAttribute(T('settings-demo-toggle'), 'aria-checked')) === 'false');
  await page.click(T('settings-demo-toggle'));
  await page.waitForSelector(T('demo-bar'));
  check('switching it on shows Demo mode around the same app', await page.evaluate(() => location.hash === '#/demo' && document.body.dataset.mode === 'demo' && !!document.querySelector('.phone-frame [data-testid="phone-root"]')));
  check('the switch reads On inside the frame', (await page.getAttribute(T('settings-demo-toggle'), 'aria-checked')) === 'true');
  await page.click(T('demo-exit'));
  await page.waitForFunction(() => document.body.dataset.mode === 'app');
  check('Exit demo returns to the app only', await page.evaluate(() => location.hash === '#/app' && !document.querySelector('[data-testid="demo-bar"]')?.isConnected));

  // Inside the Even app (no browser harness) Demo mode is never offered: covered by the routing unit
  // tests; here the browser harness keeps the switch.

  // Leave the page in Demo mode for the helper's final desktop.png / mobile.png.
  await page.goto(base);
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`, { timeout: 15000 });
  await page.evaluate(() => window.scrollTo(0, 0));
  if (failures.length) throw new Error(`${failures.length} shell UI checks failed`);
}

/** Switches emulated media, then waits until transitions/animations have settled. */
async function media(page, opts) {
  await page.emulateMedia(opts);
  await settle(page);
}

async function settle(page) {
  await page.evaluate(async () => {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const settled = Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
    await Promise.race([settled, new Promise((r) => setTimeout(r, 1000))]);
  });
}

async function tokenRgb(page, name) {
  return page.evaluate((n) => {
    const p = document.createElement('span');
    p.style.color = `var(--tc-${n})`;
    document.body.append(p);
    const c = getComputedStyle(p).color;
    p.remove();
    return c;
  }, name);
}

/** Visible elements under `scope` whose own text mentions sample data (one per surface). */
function visibleSampleMentions(page, scope) {
  return page.evaluate((s) => {
    let n = 0;
    for (const el of document.querySelector(s).querySelectorAll('*')) {
      if (el.getClientRects().length === 0 || el.closest('[hidden], [inert]')) continue;
      const own = [...el.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent).join('');
      if (/sample (data|money data)/i.test(own)) n += 1;
    }
    return n;
  }, scope);
}

/** Layout + contrast + build words for the visible phone screen. */
async function screenChecks(page, check, label) {
  await settle(page);
  await layout(page, check, label);
  await contrast(page, check, label);
  const words = await page.evaluate(() => document.querySelector('[data-testid="phone-root"]').innerText);
  check(`${label}: no build words in the phone app`, !INTERNAL.test(words), (words.match(INTERNAL) ?? [''])[0]);
}

/** Runs in the page: the lens colours. */
function lensProbe() {
  const parse = (s) => s.match(/rgba?\(([^)]+)\)/)[1].split(/[ ,/]+/).filter(Boolean).map(Number);
  const lum = ([r, g, b]) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const greenish = ([r, g, b]) => g - Math.max(r, b) > 24;
  const lens = document.querySelector('[data-testid="lens"]');
  const ids = ['banner', 'lens-headline', 'lens-reason', 'lens-hint'];
  const colors = ids.map((id) => getComputedStyle(document.querySelector(`[data-testid="${id}"]`)).color);
  return {
    green: [getComputedStyle(lens).color, ...colors].every((c) => greenish(parse(c))),
    bgLum: lum(parse(getComputedStyle(lens).backgroundColor)),
    sig: [getComputedStyle(lens).color, getComputedStyle(lens).backgroundColor, ...colors].join('|'),
  };
}

/** Runs in the page: every visible colour outside the lens that is green (YES meaning colour excepted). */
function neutralProbe() {
  const parse = (s) => {
    const m = s.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return { r, g, b, a };
  };
  const greenish = (c) => c && c.a > 0 && c.g - Math.max(c.r, c.b) > 24;
  const probe = document.createElement('span');
  probe.style.color = 'var(--tc-ok)';
  document.body.append(probe);
  const ok = getComputedStyle(probe).color;
  probe.remove();
  const out = [];
  for (const n of document.querySelectorAll('#app *')) {
    if (n.closest('.g2-lens, svg') || n.getClientRects().length === 0) continue;
    const s = getComputedStyle(n);
    for (const prop of ['color', 'backgroundColor', 'borderTopColor']) {
      if (prop === 'borderTopColor' && parseFloat(s.borderTopWidth) === 0) continue;
      if (s[prop] === ok) continue;
      if (greenish(parse(s[prop]))) out.push(`${n.dataset.testid || n.className || n.tagName}.${prop}`);
    }
  }
  return out;
}

/** WCAG contrast of every visible text node's element against its effective background. */
async function contrast(page, check, label) {
  const bad = await page.evaluate(() => {
    const parse = (s) => {
      const m = s.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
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
    const bgOf = (el) => {
      for (let n = el; n; n = n.parentElement) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c && c.a > 0.5) return c;
        const img = getComputedStyle(n).backgroundImage;
        if (img && img !== 'none') return null; // gradient (lens bezel): checked separately
      }
      return parse(getComputedStyle(document.documentElement).backgroundColor);
    };
    const out = [];
    const seen = new Set();
    for (const el of document.querySelectorAll('#app *')) {
      if (el.closest('svg, .g2-lens') || el.getClientRects().length === 0 || el.closest('[inert]')) continue;
      const own = [...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim() !== '');
      if (!own) continue;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || parseFloat(s.opacity) < 1) continue;
      const fg = parse(s.color);
      const bg = bgOf(el);
      if (!fg || !bg) continue;
      const size = parseFloat(s.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
      const min = large ? 3 : 4.5;
      const r = ratio(fg, bg);
      const key = `${el.dataset.testid || el.className || el.tagName}`;
      if (r < min && !seen.has(key)) {
        seen.add(key);
        out.push(`${key}:${r.toFixed(2)}`);
      }
    }
    return out;
  });
  check(`${label}: every visible text meets WCAG contrast`, bad.length === 0, bad.slice(0, 6).join(','));
}

/**
 * Forces :active (no :hover, as on a keyboard Space/Enter press or a touch tap) on a primary button
 * through the DevTools protocol and checks its text contrast, in light and dark.
 */
async function primaryActive(page, check, testid) {
  const sel = `[data-testid="${testid}"]`;
  await page.mouse.move(0, 0);
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: sel });
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['active'] });
    for (const scheme of ['light', 'dark']) {
      await media(page, { colorScheme: scheme });
      const s = await page.$eval(sel, (n) => {
        const cs = getComputedStyle(n);
        const probe = document.createElement('span');
        probe.style.color = 'var(--tc-primary-hover)';
        document.body.append(probe);
        const hoverRgb = getComputedStyle(probe).color;
        probe.remove();
        return { active: n.matches(':active'), hovered: n.matches(':hover'), color: cs.color, bg: cs.backgroundColor, hoverRgb };
      });
      const parse = (x) => (x.match(/rgba?\(([^)]+)\)/)?.[1] ?? '').split(/[ ,/]+/).filter(Boolean).map(Number);
      const lum = ([r, g, b]) => {
        const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const [x, y] = [lum(parse(s.color)), lum(parse(s.bg))].sort((p, q) => q - p);
      const c = (x + 0.05) / (y + 0.05);
      check(`${scheme}: ${testid} :active (keyboard/touch) keeps primary-hover, contrast ${c.toFixed(2)} >= 4.5`, s.active && !s.hovered && s.bg === s.hoverRgb && c >= 4.5, `${s.color} on ${s.bg}`);
    }
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
  } finally {
    await cdp.detach().catch(() => undefined);
  }
  await media(page, { colorScheme: 'light' });
}

async function layout(page, check, label) {
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const bad = [];
    const small = [];
    const sel = 'button, input:not([type="radio"]):not([type="checkbox"]), select, summary, .ob-option, .ob-choice, .speech-consent, h1, h2, h3, p, li, .g2-lens, .g2-lens *';
    for (const n of document.querySelectorAll(`#app :is(${sel})`)) {
      if (n.getClientRects().length === 0 || n.closest('svg, [inert]')) continue;
      const b = n.getBoundingClientRect();
      const id = n.dataset.testid || n.className || n.tagName;
      if (b.left < -0.5 || b.right > vw + 0.5) bad.push(`off:${id}`);
      if (n.matches('button, select') && (n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1)) bad.push(`clipped:${id}`);
      const target = n.matches('button, input, select, summary, .ob-option, .ob-choice, .speech-consent');
      if (target && (b.height < 43.5 || b.width < 43.5)) small.push(`${id}:${Math.round(b.width)}x${Math.round(b.height)}`);
    }
    const lens = document.querySelector('[data-testid="lens"]');
    if (lens?.isConnected && (lens.scrollHeight > lens.clientHeight + 1 || lens.scrollWidth > lens.clientWidth + 1)) bad.push('clipped:lens');
    return { bad, small, overflowX: document.documentElement.scrollWidth - vw };
  });
  check(`${label}: no horizontal overflow`, r.overflowX <= 0, String(r.overflowX));
  check(`${label}: nothing clipped or off-screen`, r.bad.length === 0, r.bad.slice(0, 8).join(','));
  check(`${label}: touch targets >= 44px`, r.small.length === 0, r.small.slice(0, 8).join(','));
}
