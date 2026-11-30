/**
 * Live browser assertions for the PocketCap M3 checkout loop (verification action, not a
 * vitest file). Run by the parent against a served build, on desktop AND mobile:
 *
 *   npm --prefix pocketcap run build
 *   npm --prefix pocketcap exec -- vite preview --port 4173 --host 127.0.0.1 &
 *   node pocketcap/tests/browser/m3-checkout.mjs [baseUrl] [outDir]
 *
 * Needs `playwright` (set PLAYWRIGHT_MODULE, or install it in ./node_modules).
 * Writes desktop/mobile PNGs to outDir (default /tmp/pocketcap-m3). Exit code 1
 * on any failed assertion. Screenshots still require visual inspection by the parent.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4173/';
const outDir = process.argv[3] ?? '/tmp/pocketcap-m3';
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
// Wait for a data-* attribute on the panel instead of reading it right after a click.
const waitAttr = (page, name, value) => page.waitForSelector(`${P}[data-${name}="${value}"]`, { timeout: 5000 });
const waitNotAttr = (page, name, value) => page.waitForSelector(`${P}:not([data-${name}="${value}"])`, { timeout: 5000 });

async function noClipping(page, label) {
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const bad = [];
    for (const n of document.querySelectorAll('button, input, .g2-lens, .checkout, .verdict, .detail, .notice')) {
      const b = n.getBoundingClientRect();
      if (b.width === 0 && b.height === 0) continue;
      if (b.left < -0.5 || b.right > vw + 0.5) bad.push(`${n.tagName}.${n.className}:${Math.round(b.left)}..${Math.round(b.right)}/${vw}`);
      if (n.matches('button') && n.scrollWidth > n.clientWidth + 1) bad.push(`button text clipped: ${n.textContent}`);
    }
    return { bad, overflowX: document.documentElement.scrollWidth - vw };
  });
  check(`${label}: no horizontal overflow`, r.overflowX <= 0, String(r.overflowX));
  check(`${label}: no clipped controls`, r.bad.length === 0, r.bad.join(' | '));
}

async function run(profile, contextOptions) {
  const browser = await chromium.launch();
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  const requests = [];
  const errors = [];
  page.on('request', (rq) => requests.push(rq.url()));
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  const origin = new URL(baseUrl).origin;
  const p = (s) => `${profile}: ${s}`;

  // Boot: banner, PTT-ready, no off-origin network.
  await page.waitForSelector(`${T('meta')}:has-text("PTT_READY")`, { state: 'attached' });
  check(p('visible simulator sample disclosure'), await page.locator('.lens-caption').isVisible() && /Sample data/.test(await page.locator('.lens-caption').innerText()));
  check(p('boot banner'), !(await page.isVisible(T('banner'))));
  check(p('boot has no off-origin request'), requests.every((u) => u.startsWith(origin) || u.startsWith('data:')), requests.filter((u) => !u.startsWith(origin)).join(','));
  check(p('Demo mode by default in the browser harness'), await page.isVisible(T('demo-bar')));
  check(p('Say labels the typed input without the redundant caption'), (await page.getByRole('textbox', { name: 'Say', exact: true }).isVisible()) && (await page.locator(T('sim-label')).count()) === 0);
  check(p('save disabled before a result'), await page.isDisabled(T('save-button')));
  check(p('recheck disabled before a save'), await page.isDisabled(T('recheck-button')));
  await noClipping(page, p('boot'));
  await page.screenshot({ path: path.join(outDir, `${profile}-1-boot.png`), fullPage: true });

  // NO via fixture, then lens + panel.
  await page.click(T('fixture-no'));
  await page.waitForSelector(`${T('checkout-panel')}[data-decision="NO"]`);
  check(p('NO verdict text'), /^Better to wait · €150\.00/.test((await page.textContent(T('verdict'))) ?? ''));
  check(p('lens headline NO €150.00'), /NO.*€150\.00/.test((await page.textContent(T('lens-headline'))) ?? ''));
  check(p('lens hint names the next action only'), ((await page.textContent(T('lens-hint'))) ?? '').trim() === 'Tap: Save for later');
  check(p('lens banner unchanged'), !(await page.isVisible(T('banner'))));
  const lensFonts = await page.evaluate(() =>
    [...document.querySelectorAll('.g2-lens, .g2-lens *')].map((n) => {
      const c = getComputedStyle(n);
      return `${c.fontSize}|${c.fontWeight}|${c.fontStyle}|${/mono/i.test(c.fontFamily)}`;
    }),
  );
  check(p('lens uses one size, no bold/italic, no monospace'), lensFonts.length > 0 && new Set(lensFonts).size === 1 && /^[\d.]+px\|400\|normal\|false$/.test(lensFonts[0]), [...new Set(lensFonts)].join(' ; '));
  check(p('read-only notice'), /nothing was spent/i.test((await page.textContent(T('notice'))) ?? ''));
  check(p('save enabled on NO'), !(await page.isDisabled(T('save-button'))));
  check(p('nothing saved by checkout alone'), (await page.getAttribute(T('checkout-panel'), 'data-saved-count')) === '0');
  await noClipping(page, p('NO'));
  await page.screenshot({ path: path.join(outDir, `${profile}-2-no.png`), fullPage: true });

  // One-tap Save + duplicate tap safe.
  await page.click(T('save-button'));
  await waitAttr(page, 'save-status', 'SAVED');
  check(p('saved'), (await page.getAttribute(T('checkout-panel'), 'data-save-status')) === 'SAVED');
  await page.click(T('save-button'));
  await waitAttr(page, 'save-status', 'DUPLICATE');
  check(p('duplicate tap safe'), (await page.getAttribute(T('checkout-panel'), 'data-save-status')) === 'DUPLICATE' && (await page.getAttribute(T('checkout-panel'), 'data-saved-count')) === '1');
  await page.screenshot({ path: path.join(outDir, `${profile}-3-saved.png`), fullPage: true });

  // Recheck unchanged, then explicit synthetic change + recheck.
  await page.click(T('recheck-button'));
  await waitAttr(page, 'recheck-status', 'UNCHANGED');
  check(p('recheck unchanged'), (await page.getAttribute(T('checkout-panel'), 'data-recheck-status')) === 'UNCHANGED');
  // M4: the app runs on the shared session state; the labelled money change is a +€200 bank
  // deposit (cash on hand moves only through a confirmed cash entry on the phone panel).
  await page.click(T('change-add-bank'));
  // The balances line is a diagnostic in Demo mode > Advanced (closed): read it, don't require it visible.
  await page.waitForSelector(`${T('synthetic-state')}:has-text("synthetic bank deposit")`, { state: 'attached' });
  check(p('state change does not re-evaluate'), (await page.getAttribute(T('checkout-panel'), 'data-decision')) === 'NO');
  await page.click(T('recheck-button'));
  await waitAttr(page, 'recheck-status', 'RECHECKED');
  await waitNotAttr(page, 'decision', 'NO');
  check(p('recheck after +€200 bank deposit'), (await page.getAttribute(T('checkout-panel'), 'data-recheck-status')) === 'RECHECKED' && (await page.getAttribute(T('checkout-panel'), 'data-decision')) !== 'NO');
  check(p('recheck result is not saveable'), await page.isDisabled(T('save-button')));
  check(p('item kept after recheck'), (await page.getAttribute(T('checkout-panel'), 'data-saved-count')) === '1');
  await page.screenshot({ path: path.join(outDir, `${profile}-4-recheck.png`), fullPage: true });

  // Stale data -> REFRESH_REQUIRED on recheck.
  await page.click(T('change-stale'));
  await page.waitForSelector(`${T('synthetic-state')}:has-text("stale")`, { state: 'attached' });
  await page.click(T('recheck-button'));
  await waitAttr(page, 'decision', 'REFRESH_REQUIRED');
  check(p('REFRESH_REQUIRED after stale recheck'), (await page.getAttribute(T('checkout-panel'), 'data-decision')) === 'REFRESH_REQUIRED');
  await page.screenshot({ path: path.join(outDir, `${profile}-5-refresh.png`), fullPage: true });
  await page.click(T('change-reset'));
  await page.waitForSelector(`${T('synthetic-state')}:has-text("data fresh")`, { state: 'attached' });

  // YES and CLARIFY.
  await page.click(T('fixture-yes'));
  await waitAttr(page, 'decision', 'YES');
  check(p('YES'), (await page.getAttribute(T('checkout-panel'), 'data-decision')) === 'YES' && (await page.isDisabled(T('save-button'))));
  await page.click(T('fixture-clarify'));
  await waitAttr(page, 'decision', 'CLARIFY');
  check(p('CLARIFY'), (await page.getAttribute(T('checkout-panel'), 'data-decision')) === 'CLARIFY' && (await page.isDisabled(T('save-button'))));
  await page.screenshot({ path: path.join(outDir, `${profile}-6-clarify.png`), fullPage: true });

  // Typed input via keyboard (Enter submits).
  await page.fill(T('transcript-input'), '');
  await page.focus(T('transcript-input'));
  await page.keyboard.type('Coffee 4.50 euros');
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${T('checkout-panel')}[data-decision="YES"]`);
  check(p('typed + Enter gives exact cents'), /€4\.50/.test((await page.textContent(T('verdict'))) ?? ''), (await page.textContent(T('verdict'))) ?? '');
  const inputFont = await page.$eval(T('transcript-input'), (n) => parseFloat(getComputedStyle(n).fontSize));
  check(p('input font >= 16px (no mobile zoom)'), inputFont >= 16, String(inputFont));
  await noClipping(page, p('typed'));

  // Stability: PTT still works, no network after load, no console errors.
  await page.dispatchEvent(T('ptt-button'), 'pointerdown');
  await page.waitForSelector(`${T('meta')}:has-text("LISTENING")`, { state: 'attached' });
  await page.dispatchEvent(T('ptt-button'), 'pointerup');
  await page.waitForSelector(`${T('meta')}:has-text("lastPCM=3200B")`, { state: 'attached' });
  check(p('PTT/PCM harness still works'), true);

  // Stale NO must not be saveable after PTT: NO -> PTT capture -> Save stays disabled, no new item.
  await page.click(T('change-reset'));
  await page.click(T('fixture-no'));
  await waitAttr(page, 'decision', 'NO');
  await page.dispatchEvent(T('ptt-button'), 'pointerdown');
  await page.waitForSelector(`${T('meta')}:has-text("LISTENING")`, { state: 'attached' });
  await page.waitForSelector(`${T('save-button')}:disabled`);
  await page.dispatchEvent(T('ptt-button'), 'pointerup');
  await page.waitForSelector(`${T('meta')}:has-text("CAPTURED")`, { state: 'attached' });
  check(p('Save disabled for stale NO after capture'), await page.isDisabled(T('save-button')));
  check(p('no extra item saved by stale NO'), (await page.getAttribute(P, 'data-saved-count')) === '1');
  check(p('no off-origin request during loop'), requests.every((u) => u.startsWith(origin) || u.startsWith('data:')), requests.filter((u) => !u.startsWith(origin)).join(','));
  check(p('no console/page errors'), errors.length === 0, errors.join(' | '));

  await browser.close();
}

await run('desktop', { viewport: { width: 1280, height: 900 } });
await run('mobile', {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});

console.log(`\n${checks - failures.length}/${checks} checks passed; screenshots in ${outDir}`);
if (failures.length > 0) {
  console.error(`FAILURES:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
