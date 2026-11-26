/**
 * Live browser assertions for the M6 seven-locale checkout on the INTEGRATED app page
 * (G2 lens + checkout panel). Verification action, not a vitest file. Run against the
 * production build, on desktop AND mobile:
 *
 *   npm --prefix pocketcap run build
 *   (cd pocketcap && ./node_modules/.bin/vite preview --port 4173 --strictPort --host 127.0.0.1) &
 *   node pocketcap/tests/browser/m6-locales.mjs http://127.0.0.1:4173/ [outDir]
 *
 * Needs `playwright` (set PLAYWRIGHT_MODULE, or install it in ./node_modules). Writes
 * desktop/mobile PNGs to outDir (default /tmp/pocketcap-m6-locales). Exit code 1 on any failed
 * assertion, console/page error, failed request, HTTP >= 400 or off-origin request.
 *
 * Every transcript is a SIMULATED fixture phrase. This script proves parsing, decisions and
 * layout in a desktop browser engine only. It does NOT prove glyph shaping on the G2 display,
 * and a browser without fonts for a script shows empty boxes: the screenshots still require
 * visual inspection by the parent.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4173/';
const outDir = process.argv[3] ?? '/tmp/pocketcap-m6-locales';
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
const text = async (page, sel) => ((await page.textContent(sel)) ?? '').trim();
const waitAttr = (page, name, value) => page.waitForSelector(`${P}[data-${name}="${value}"]`, { timeout: 5000 });

/** Verdict word and localized category the lens must show (from src/i18n: locales.ts, checkout/strings.ts). */
const LOCALES = [
  { id: 'en', yes: 'YES', no: 'NO', groceries: 'Groceries', electronics: 'Electronics', dir: 'ltr' },
  { id: 'zh', yes: '可以', no: '不建议', groceries: '杂货', electronics: '电子产品', dir: 'ltr' },
  { id: 'hi', yes: 'हाँ', no: 'नहीं', groceries: 'किराना', electronics: 'इलेक्ट्रॉनिक्स', dir: 'ltr' },
  { id: 'es', yes: 'SÍ', no: 'NO', groceries: 'Comestibles', electronics: 'Electrónica', dir: 'ltr' },
  { id: 'ar', yes: 'نعم', no: 'لا', groceries: 'بقالة', electronics: 'إلكترونيات', dir: 'rtl' },
  { id: 'fr', yes: 'OUI', no: 'NON', groceries: 'Courses', electronics: 'Électronique', dir: 'ltr' },
  { id: 'bn', yes: 'হ্যাঁ', no: 'না', groceries: 'মুদি', electronics: 'ইলেকট্রনিক্স', dir: 'ltr' },
];
/** Bidi isolates are invisible format characters; strip them before comparing visible text. */
const visible = (s) => s.replace(/[\u2066-\u2069\u200e\u200f]/g, '');

async function noClipping(page, label) {
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const bad = [];
    for (const n of document.querySelectorAll('button, input, select, .g2-lens, .g2-lens *, .checkout, .verdict, .detail, .notice')) {
      const b = n.getBoundingClientRect();
      if (b.width === 0 && b.height === 0) continue;
      if (b.left < -0.5 || b.right > vw + 0.5) bad.push(`${n.tagName}[${n.dataset.testid ?? n.className}]:${Math.round(b.left)}..${Math.round(b.right)}/${vw}`);
      if (n.matches('button') && (n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1)) bad.push(`button text clipped: ${n.textContent}`);
    }
    const lens = document.querySelector('[data-testid="lens"]');
    const lb = lens.getBoundingClientRect();
    for (const id of ['lens-headline', 'lens-reason', 'lens-hint']) {
      const n = document.querySelector(`[data-testid="${id}"]`);
      const b = n.getBoundingClientRect();
      if (b.width === 0 && b.height === 0) continue;
      if (b.left < lb.left - 0.5 || b.right > lb.right + 0.5 || b.bottom > lb.bottom + 0.5) bad.push(`${id} outside the lens`);
      if (n.scrollWidth > n.clientWidth + 1) bad.push(`${id} text overflows its line`);
    }
    return { bad, overflowX: document.documentElement.scrollWidth - vw };
  });
  check(`${label}: no horizontal overflow`, r.overflowX <= 0, String(r.overflowX));
  check(`${label}: no clipped or off-screen elements`, r.bad.length === 0, r.bad.join(' | '));
}

async function run(browser, profile, contextOptions) {
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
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
  const shot = (name) => page.screenshot({ path: path.join(outDir, `${profile}-${name}.png`), fullPage: true });
  const tap = (sel) => (contextOptions.hasTouch ? page.tap(sel) : page.click(sel));

  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.waitForSelector(`${T('meta')}:has-text("PTT_READY")`, { state: 'attached' });
  { const dev = '[data-testid="dev-tools"]'; if ((await page.getAttribute(dev, 'open')) === null) await page.click(`${dev} > summary`); }
  await waitAttr(page, 'locale', 'en');
  check(`${profile}: typed-input label present`, /doesn’t listen, and nothing is spent/.test(await text(page, T('sim-label'))));

  let n = 0;
  for (const L of LOCALES) {
    const p = (s) => `${profile} ${L.id}: ${s}`;
    n += 1;
    if (L.id !== 'en') {
      await tap(T(`locale-${L.id}`));
      await waitAttr(page, 'locale', L.id);
    }
    check(p('three situation chips'), (await page.locator(`${T('fixtures')} button`).count()) === 3);
    for (const id of ['yes', 'no', 'clarify']) {
      const label = await text(page, T(`fixture-${id}`));
      // Chips name the situation; the verdict is what the viewer sees arrive on the lens.
      check(p(`chip ${id} names the situation, not the verdict`), label.length > 1 && !/\((YES|NO|CLARIFY)\)|expect/.test(label), label);
    }

    // YES: groceries €18.50
    await tap(T('fixture-yes'));
    await waitAttr(page, 'decision', 'YES');
    let head = visible(await text(page, T('lens-headline')));
    check(p('YES verdict line'), /^YES · €18\.50 · Groceries$/.test(await text(page, T('verdict'))), await text(page, T('verdict')));
    check(p('YES lens headline localized'), head === `${L.yes} · €18.50 · ${L.groceries}`, head);
    const lang = await text(page, T('detail-language'));
    check(
      p('explanation language label'),
      L.id === 'en' ? lang === '' : lang === `Explanation shown in English (no verified ${L.id} template yet)`,
      lang,
    );
    check(p('explanation text present'), (await text(page, T('detail'))).length > 0);
    check(p('save disabled on YES'), await page.isDisabled(T('save-button')));
    await noClipping(page, p('YES'));

    // NO: electronics €150
    await tap(T('fixture-no'));
    await waitAttr(page, 'decision', 'NO');
    head = visible(await text(page, T('lens-headline')));
    check(p('NO verdict line'), /^NO · €150\.00 · Electronics$/.test(await text(page, T('verdict'))), await text(page, T('verdict')));
    check(p('NO lens headline exact'), head === `${L.no} · €150.00 · ${L.electronics}`, head);
    check(p('save enabled on NO'), !(await page.isDisabled(T('save-button'))));
    check(p('nothing saved by checkout alone'), (await text(page, T('saved'))) === 'Saved items: 0');
    await noClipping(page, p('NO'));
    await shot(`${n}-${L.id}-no`);

    // CLARIFY: amount without a category, never a guessed number
    await tap(T('fixture-clarify'));
    await waitAttr(page, 'decision', 'CLARIFY');
    check(p('CLARIFY verdict has no amount'), (await text(page, T('verdict'))) === 'CLARIFY', await text(page, T('verdict')));
    check(p('CLARIFY lens shows no amount'), !/€/.test(await text(page, T('lens'))), await text(page, T('lens')));
    check(p('CLARIFY lens reason present'), (await text(page, T('lens-reason'))).length > 0);
    check(p('save disabled on CLARIFY'), await page.isDisabled(T('save-button')));
    await noClipping(page, p('CLARIFY'));
    await shot(`${n}-${L.id}-clarify`);
  }

  // A phrase from another locale is never silently accepted: fr phrase under bn clarifies.
  await page.fill(T('transcript-input'), 'casque 150 euros');
  await page.click(T('check-button'));
  await waitAttr(page, 'decision', 'CLARIFY');
  check(`${profile}: foreign-locale phrase clarifies`, (await text(page, T('verdict'))) === 'CLARIFY');

  // Back to English: unchanged M3 output.
  await tap(T('locale-en'));
  await waitAttr(page, 'locale', 'en');
  await tap(T('fixture-no'));
  await waitAttr(page, 'decision', 'NO');
  check(`${profile}: English lens unchanged`, (await text(page, T('lens-headline'))) === 'NO · €150.00 · Electronics', await text(page, T('lens-headline')));
  check(`${profile}: English label empty`, (await text(page, T('detail-language'))) === '');
  await noClipping(page, `${profile} final`);
  await shot('8-en-final');

  check(`${profile}: no console/page/network errors, no off-origin requests`, problems.length === 0, problems.join(' | '));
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
