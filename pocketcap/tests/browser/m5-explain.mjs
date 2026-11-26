/**
 * Live browser assertions for the M5 explanation route selector on the INTEGRATED app page.
 * Verification action, not a vitest file. MOCK provider routes only: no keys, no real provider,
 * no outbound network (loopback only). Usage:
 *
 *   node pocketcap/tests/browser/m5-explain.mjs <baseUrl> <mode> [outDir]      mode = mock | keyless
 *
 * MODE mock (dev server with the mock flag, proxied to a MOCK BFF with scripted failures):
 *   (cd pocketcap && POCKETCAP_BFF_PORT=8787 POCKETCAP_MOCK_FAIL="openai:http_error,openrouter:contradiction" \
 *      ./node_modules/.bin/vite-node scripts/mock-bff.ts) &
 *   (cd pocketcap && POCKETCAP_BFF_PROXY_TARGET=http://127.0.0.1:8787 VITE_POCKETCAP_BFF=mock \
 *      ./node_modules/.bin/vite --host 127.0.0.1 --port 5173 --strictPort) &
 *   node pocketcap/tests/browser/m5-explain.mjs http://127.0.0.1:5173/ mock [outDir]
 *
 * MODE keyless (production build, flag unset, no BFF, no proxy):
 *   npm --prefix pocketcap run build
 *   (cd pocketcap && ./node_modules/.bin/vite preview --port 4173 --strictPort --host 127.0.0.1) &
 *   node pocketcap/tests/browser/m5-explain.mjs http://127.0.0.1:4173/ keyless [outDir]
 *
 * Needs `playwright` (set PLAYWRIGHT_MODULE, or install it in ./node_modules). Writes
 * desktop/mobile PNGs to outDir (default /tmp/pocketcap-m5-explain-<mode>). Exit code 1 on any
 * failed assertion, console/page error, failed request, HTTP >= 400 or off-origin request. The
 * ONLY tolerated error is the single expected 5xx from POST /v1/explain of the scripted
 * ChatGPT failure in mock mode (it is counted and asserted).
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:5173/';
const mode = process.argv[3];
if (mode !== 'mock' && mode !== 'keyless') {
  console.error('usage: node m5-explain.mjs <baseUrl> <mock|keyless> [outDir]');
  process.exit(2);
}
const outDir = process.argv[4] ?? `/tmp/pocketcap-m5-explain-${mode}`;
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
const X = T('explanation');
const text = async (page, sel) => ((await page.textContent(sel)) ?? '').trim();
const waitAttr = (page, name, value) => page.waitForSelector(`${P}[data-${name}="${value}"]`, { timeout: 5000 });
// The explanation sits behind the verdict card's "Why?": wait for its state, not its visibility.
const waitExplanation = (page, status) => page.waitForSelector(`${X}[data-status="${status}"]`, { state: 'attached', timeout: 8000 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const NO_VERDICT = 'NO · €150.00 · Electronics';
const NO_LENS = 'NO · €150.00 · Electronics';
const KEYLESS_LINE = 'From your numbers, explained on this device';
const FACTS_LINE = 'From your numbers';
const ALLOWED_TOP = ['facts', 'locale', 'provider', 'schemaVersion'];
const ALLOWED_FACTS = [
  'amountCents', 'categoryId', 'currency', 'dataMode', 'goalImpactCents', 'preExistingShortfallCents',
  'projectedShortfallCents', 'reasonCode', 'safeAfterCents', 'safeBeforeCents', 'verdict',
];

async function noClipping(page, label) {
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const bad = [];
    const sel =
      'button, input, select, label, .badge, .route-row, .explanation, .explanation *, .g2-lens, .g2-lens *, .checkout, .verdict, .detail, .notice, [data-testid="explain-disclosure"]';
    for (const n of document.querySelectorAll(sel)) {
      const b = n.getBoundingClientRect();
      if (b.width === 0 && b.height === 0) continue;
      if (b.left < -0.5 || b.right > vw + 0.5) bad.push(`${n.tagName}[${n.dataset.testid ?? n.className}]:${Math.round(b.left)}..${Math.round(b.right)}/${vw}`);
      if (n.matches('button') && (n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1)) bad.push(`button text clipped: ${n.textContent}`);
    }
    // The route controls live in Demo mode > Advanced and the source line in the verdict card's
    // "Why?": open both (as a user would) and keep them inside the Demo panel.
    for (const id of ['why', 'dev-tools']) {
      const d = document.querySelector(`[data-testid="${id}"]`);
      if (d && !d.hidden) d.open = true;
    }
    const panel = document.querySelector('[data-testid="glasses-stage"]').getBoundingClientRect();
    for (const id of ['explain-route', 'explain-disclosure', 'explain-mode', 'explanation', 'explanation-source']) {
      const node = document.querySelector(`[data-testid="${id}"]`);
      const b = node.getBoundingClientRect();
      // Only the source line may be hidden, and only while it is empty; anything else must be laid out.
      if (b.width === 0 && b.height === 0 && (id === 'explanation-source' || id === 'explanation') && node.closest('[data-testid="why"]')?.hidden) continue;
      if (b.width === 0 && b.height === 0 && id === 'explanation-source' && (node.textContent ?? '').trim() === '') continue;
      if (b.left < panel.left - 0.5 || b.right > panel.right + 0.5) bad.push(`${id} outside the Demo panel`);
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
  const v1 = []; // every request whose path is under /v1/
  let expect5xx = false; // true only while the scripted ChatGPT failure is being awaited
  let allowed5xx = 0;
  let allowedConsole = 0;
  page.on('request', (rq) => {
    const u = rq.url();
    if (!u.startsWith(origin) && !u.startsWith('data:')) problems.push(`off-origin request ${u}`);
    if (u.startsWith(origin) && new URL(u).pathname.startsWith('/v1')) {
      v1.push({ method: rq.method(), path: new URL(u).pathname, body: rq.postData(), headers: rq.headers() });
    }
  });
  page.on('requestfailed', (rq) => problems.push(`request failed ${rq.url()}`));
  page.on('response', (rs) => {
    const s = rs.status();
    if (s < 400) return;
    if (expect5xx && s >= 500 && new URL(rs.url()).pathname === '/v1/explain' && allowed5xx === 0) {
      allowed5xx += 1;
      return;
    }
    problems.push(`HTTP ${s} ${rs.url()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror ${String(e)}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    // Chromium logs the expected 5xx as a console error: tolerate exactly that one message.
    if (expect5xx && allowedConsole === 0 && /Failed to load resource.*\b5\d\d\b/.test(m.text())) {
      allowedConsole += 1;
      return;
    }
    problems.push(`console.error ${m.text()}`);
  });
  const shot = (name) => page.screenshot({ path: path.join(outDir, `${profile}-${mode}-${name}.png`), fullPage: true });
  const tap = (sel) => (contextOptions.hasTouch ? page.tap(sel) : page.click(sel));
  const p = (s) => `${profile}: ${s}`;
  const srcLine = () => text(page, T('explanation-source'));
  const explainPosts = () => v1.filter((r) => r.method === 'POST' && r.path === '/v1/explain');

  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.waitForSelector(`${T('meta')}:has-text("PTT_READY")`, { state: 'attached' });
  // Demo mode is the default in the browser harness; the route selector is in Advanced.
  check(p('Demo mode by default in the browser'), await page.isVisible(T('demo-bar')));
  { const dev = '[data-testid="dev-tools"]'; if ((await page.getAttribute(dev, 'open')) === null) await page.click(`${dev} > summary`); }
  await waitAttr(page, 'locale', 'en');

  // ---- common: selector, label, badge, disclosure ----
  const badge = await text(page, T('explain-mode'));
  check(p(`mode badge says ${mode === 'mock' ? 'MOCK ROUTES' : 'KEYLESS ONLY'}`), badge === (mode === 'mock' ? 'MOCK ROUTES' : 'KEYLESS ONLY'), badge);
  const opts = await page.$$eval(`${T('explain-route')} option`, (os) => os.map((o) => ({ value: o.value, label: o.textContent, disabled: o.disabled })));
  check(p('select has the four routes with the exact labels'), JSON.stringify(opts.map((o) => [o.value, o.label])) === JSON.stringify([
    ['keyless', 'On this phone'],
    ['claude', 'Claude'],
    ['openai', 'ChatGPT'],
    ['openrouter', 'OpenRouter'],
  ]), JSON.stringify(opts));
  check(p('keyless option always enabled'), opts[0].disabled === false);
  check(
    p(mode === 'mock' ? 'provider options enabled' : 'provider options disabled'),
    opts.slice(1).every((o) => o.disabled === (mode === 'keyless')),
    JSON.stringify(opts),
  );
  check(p('select has an accessible name via its label'), (await page.getByLabel('Explanation route').count()) === 1);
  const fontPx = await page.$eval(T('explain-route'), (n) => parseFloat(getComputedStyle(n).fontSize));
  check(p('select font size >= 16px'), fontPx >= 16, String(fontPx));
  await page.focus(T('explain-route'));
  check(p('select is keyboard focusable'), await page.$eval(T('explain-route'), (n) => document.activeElement === n));
  const disclosure = await text(page, T('explain-disclosure'));
  if (mode === 'mock') {
    check(p('disclosure: only verdict/reason/category/EUR to local BFF, mock routes'),
      /ONLY the verdict, reason code, category and EUR amounts/.test(disclosure) && /no transcript/.test(disclosure) && /local BFF/.test(disclosure) && /THIS BUILD USES MOCK PROVIDER ROUTES: no real provider is contacted/.test(disclosure), disclosure);
  } else {
    check(p('disclosure: provider explanations not available, nothing sent'),
      /not available in this build/.test(disclosure) && /Nothing is sent/.test(disclosure), disclosure);
  }
  check(p('initial explanation block is NONE'), (await page.getAttribute(X, 'data-status')) === 'NONE' && (await page.getAttribute(X, 'data-source')) === 'none');
  check(p('route starts as keyless'), (await page.inputValue(T('explain-route'))) === 'keyless');
  await noClipping(page, p('initial'));
  await shot('1-initial');

  // ---- keyless route (both modes) ----
  await tap(T('fixture-no'));
  await waitAttr(page, 'decision', 'NO');
  await waitExplanation(page, 'DONE');
  check(p('keyless NO: verdict line'), (await text(page, T('verdict'))) === NO_VERDICT, await text(page, T('verdict')));
  check(p('keyless NO: exact keyless source line'), (await srcLine()) === KEYLESS_LINE, await srcLine());
  check(p('keyless NO: data-source/provider'), (await page.getAttribute(X, 'data-source')) === 'verified_facts_fallback' && (await page.getAttribute(X, 'data-provider')) === '');
  check(p('keyless NO: template shown once (detail), no duplicate explanation text'), (await text(page, T('explanation-text'))) === '' && !(await page.isVisible(T('explanation-text'))) && (await text(page, T('detail'))).length > 0);
  await tap(T('fixture-yes'));
  await waitAttr(page, 'decision', 'YES');
  check(p('keyless YES: exact keyless source line'), (await srcLine()) === KEYLESS_LINE, await srcLine());
  await sleep(150);
  check(p('keyless route: zero /v1 requests so far'), v1.length === 0, JSON.stringify(v1.map((r) => r.path)));
  await noClipping(page, p('keyless NO'));
  await shot('2-keyless');

  if (mode === 'keyless') {
    // A disabled option cannot be chosen; even a forced change leaves the route keyless.
    await page.evaluate(() => {
      const s = document.querySelector('[data-testid="explain-route"]');
      s.value = 'claude';
      s.dispatchEvent(new Event('change', { bubbles: true }));
    });
    check(p('forced provider selection falls back to keyless'), (await page.inputValue(T('explain-route'))) === 'keyless');
    await tap(T('fixture-no'));
    await waitAttr(page, 'decision', 'NO');
    check(p('after forced selection: still the keyless line'), (await srcLine()) === KEYLESS_LINE, await srcLine());
    await tap(T('fixture-clarify'));
    await waitAttr(page, 'decision', 'CLARIFY');
    check(p('CLARIFY: plain Verified facts line'), (await srcLine()) === FACTS_LINE, await srcLine());
    check(p('CLARIFY: explanation block NONE'), (await page.getAttribute(X, 'data-status')) === 'NONE');
    await tap(T('locale-es'));
    await waitAttr(page, 'locale', 'es');
    await tap(T('fixture-no'));
    await waitAttr(page, 'decision', 'NO');
    check(p('es NO: keyless source line, English template label kept'), (await srcLine()) === KEYLESS_LINE && /Explanation shown in English/.test(await text(page, T('detail-language'))));
    await tap(T('locale-en'));
    await waitAttr(page, 'locale', 'en');
    await tap(T('fixture-no'));
    await waitAttr(page, 'decision', 'NO');
    await tap(T('save-button'));
    await page.waitForSelector(`${P}[data-save-status="SAVED"]`);
    check(p('Save still works on a NO'), (await text(page, T('saved'))).startsWith('Saved items: 1'));
    await noClipping(page, p('keyless final'));
    await shot('3-final');
    await sleep(200);
    check(p('keyless build: zero requests to /v1 during the whole run'), v1.length === 0, JSON.stringify(v1.map((r) => `${r.method} ${r.path}`)));
    check(p('no console/page/network errors, no off-origin requests'), problems.length === 0, problems.join(' | '));
    await context.close();
    return;
  }

  // ---- mock mode ----
  // Records (verdict text, explanation status) on every DOM change: the verdict must never
  // appear later than, or differ from, the explanation state it accompanies.
  await page.evaluate(() => {
    window.__log = [];
    const panel = document.querySelector('[data-testid="checkout-panel"]');
    const snap = () => {
      const v = document.querySelector('[data-testid="verdict"]').textContent;
      const s = document.querySelector('[data-testid="explanation"]').dataset.status;
      const last = window.__log[window.__log.length - 1];
      if (!last || last.v !== v || last.s !== s) window.__log.push({ v, s });
    };
    new MutationObserver(snap).observe(panel, { subtree: true, childList: true, characterData: true, attributes: true });
    snap();
  });
  const resetLog = () => page.evaluate(() => { window.__log.length = 0; });
  const readLog = () => page.evaluate(() => window.__log.slice());

  // Claude on the English NO fixture: verdict first, then the provider sentence.
  await page.selectOption(T('explain-route'), 'claude');
  await resetLog();
  await tap(T('fixture-no'));
  await waitAttr(page, 'decision', 'NO');
  await waitExplanation(page, 'DONE');
  let log = await readLog();
  const statuses = log.filter((e) => e.v === NO_VERDICT).map((e) => e.s);
  check(p('claude: verdict shown before the explanation settles'), statuses[0] === 'PENDING' && statuses.includes('DONE') && statuses.indexOf('PENDING') < statuses.indexOf('DONE'), JSON.stringify(log));
  check(p('claude: verdict never changes while explaining'), log.filter((e) => e.s !== 'NONE').every((e) => e.v === NO_VERDICT), JSON.stringify(log));
  check(p('claude: source line "From Claude (mock route)"'), (await srcLine()) === 'From Claude (mock route)', await srcLine());
  check(p('claude: text contains the mock sentence'), (await text(page, T('explanation-text'))).includes('Mock claude route'), await text(page, T('explanation-text')));
  check(p('claude: data-source/provider'), (await page.getAttribute(X, 'data-source')) === 'provider' && (await page.getAttribute(X, 'data-provider')) === 'claude');
  check(p('claude: verdict line and lens unchanged'), (await text(page, T('verdict'))) === NO_VERDICT && (await text(page, T('lens-headline'))) === NO_LENS);
  check(p('claude: detail template still shown'), (await text(page, T('detail'))).length > 0 && !(await text(page, T('detail'))).includes('Mock claude route'));
  const posts = explainPosts();
  check(p('claude: exactly one POST /v1/explain'), posts.length === 1 && v1.length === 1, JSON.stringify(v1.map((r) => `${r.method} ${r.path}`)));
  const body = JSON.parse(posts[0]?.body ?? '{}');
  check(p('claude: body has only the allowlisted keys'), JSON.stringify(Object.keys(body).sort()) === JSON.stringify(ALLOWED_TOP) && JSON.stringify(Object.keys(body.facts ?? {}).sort()) === JSON.stringify(ALLOWED_FACTS), JSON.stringify(Object.keys(body)));
  check(p('claude: body carries no transcript text'), !/headphone/i.test(posts[0]?.body ?? ''));
  check(p('claude: provider claude, no cookie/authorization header from the page'), body.provider === 'claude' && !posts[0]?.headers.cookie && !posts[0]?.headers.authorization);
  await noClipping(page, p('claude NO'));
  await shot('3-claude');

  // ChatGPT: scripted 5xx -> verified facts, no other provider tried, verdict unchanged.
  await page.selectOption(T('explain-route'), 'openai');
  expect5xx = true;
  await tap(T('fixture-no'));
  await waitAttr(page, 'decision', 'NO');
  await waitExplanation(page, 'DONE');
  await sleep(250);
  expect5xx = false;
  const failLine = 'ChatGPT did not give a usable answer (it returned an error). Showing the explanation from your numbers. No other provider was tried.';
  check(p('chatgpt: did-not-answer line'), (await srcLine()) === failLine, await srcLine());
  check(p('chatgpt: source verified_facts_fallback, provider openai'), (await page.getAttribute(X, 'data-source')) === 'verified_facts_fallback' && (await page.getAttribute(X, 'data-provider')) === 'openai');
  check(p('chatgpt: verdict unchanged'), (await text(page, T('verdict'))) === NO_VERDICT && (await text(page, T('lens-headline'))) === NO_LENS);
  check(p('chatgpt: no provider sentence shown, verified template still in detail'), (await text(page, T('explanation-text'))) === '' && (await text(page, T('detail'))).includes('€150.00'));
  check(p('chatgpt: exactly one expected 5xx from /v1/explain was seen'), allowed5xx === 1, String(allowed5xx));
  check(p('chatgpt: exactly one more POST /v1/explain'), explainPosts().length === 2 && JSON.parse(explainPosts()[1].body).provider === 'openai');
  await noClipping(page, p('chatgpt fallback'));
  await shot('4-chatgpt-fallback');

  // OpenRouter: contradicting sentence is discarded.
  await page.selectOption(T('explain-route'), 'openrouter');
  await tap(T('fixture-no'));
  await waitAttr(page, 'decision', 'NO');
  await waitExplanation(page, 'DONE');
  const contraLine = 'OpenRouter did not give a usable answer (its answer did not match your numbers). Showing the explanation from your numbers. No other provider was tried.';
  check(p('openrouter: contradiction discarded, did-not-answer line'), (await srcLine()) === contraLine, await srcLine());
  check(p('openrouter: verdict unchanged, text is the template, no go-ahead sentence'),
    (await text(page, T('verdict'))) === NO_VERDICT && (await text(page, T('explanation-text'))) === '' && !/go ahead|affordable/i.test(await text(page, T('checkout-panel'))));
  check(p('openrouter: exactly one more POST /v1/explain'), explainPosts().length === 3 && JSON.parse(explainPosts()[2].body).provider === 'openrouter');
  await shot('5-openrouter-discarded');

  // CLARIFY and a non-English locale: zero /v1 requests, plain Verified facts.
  const before = v1.length;
  await tap(T('fixture-clarify'));
  await waitAttr(page, 'decision', 'CLARIFY');
  check(p('CLARIFY: plain Verified facts line, block NONE'), (await srcLine()) === FACTS_LINE && (await page.getAttribute(X, 'data-status')) === 'NONE', await srcLine());
  await tap(T('locale-es'));
  await waitAttr(page, 'locale', 'es');
  await tap(T('fixture-no'));
  await waitAttr(page, 'decision', 'NO');
  await sleep(250);
  check(p('es NO with a provider route: plain Verified facts line'), (await srcLine()) === FACTS_LINE, await srcLine());
  check(p('es NO: English-template label still shown'), /Explanation shown in English/.test(await text(page, T('detail-language'))));
  check(p('CLARIFY and non-English locale: zero new /v1 requests'), v1.length === before, `${v1.length} vs ${before}`);
  await noClipping(page, p('es NO'));
  await shot('6-es-no');
  await tap(T('locale-en'));
  await waitAttr(page, 'locale', 'en');

  // Save still works on a NO while a provider route is selected.
  await page.selectOption(T('explain-route'), 'claude');
  await tap(T('fixture-no'));
  await waitAttr(page, 'decision', 'NO');
  check(p('Save enabled on NO with a provider route'), !(await page.isDisabled(T('save-button'))));
  await tap(T('save-button'));
  await page.waitForSelector(`${P}[data-save-status="SAVED"]`);
  await waitExplanation(page, 'DONE');
  check(p('Save works on a NO'), (await text(page, T('saved'))).startsWith('Saved items: 1'), await text(page, T('saved')));
  check(p('after Save the explanation is still from Claude'), (await srcLine()) === 'From Claude (mock route)', await srcLine());
  await tap(T('change-add-bank'));
  await tap(T('recheck-button'));
  await waitAttr(page, 'recheck-status', 'RECHECKED');
  check(p('recheck result: plain Verified facts line'), (await srcLine()) === FACTS_LINE, await srcLine());
  await noClipping(page, p('final'));
  await shot('7-final');

  check(p('every /v1 request was POST /v1/explain'), v1.every((r) => r.method === 'POST' && r.path === '/v1/explain'));
  check(p('only the expected 5xx: no other console/page/network errors, no off-origin requests'), problems.length === 0, problems.join(' | '));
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
