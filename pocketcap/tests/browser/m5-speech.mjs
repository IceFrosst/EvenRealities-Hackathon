/**
 * Live browser assertions for the opt-in MOCK speech route on the INTEGRATED app page.
 * Verification action, not a vitest file. The mock speech route returns SCRIPTED text and does NOT
 * recognise audio; no keys, no real provider, loopback only. Usage:
 *
 *   node pocketcap/tests/browser/m5-speech.mjs <baseUrl> <mode> [outDir]      mode = mock | keyless
 *
 * MODE mock (dev server with the mock flag, proxied to a MOCK BFF with a scripted speech run):
 *   (cd pocketcap && POCKETCAP_BFF_PORT=8787 POCKETCAP_MOCK_STT=1 \
 *      POCKETCAP_MOCK_STT_SCRIPT="Headphones for 150 euros|Groceries eighteen euros fifty|!http_error|35 euros" \
 *      ./node_modules/.bin/vite-node scripts/mock-bff.ts) &
 *   (cd pocketcap && POCKETCAP_BFF_PROXY_TARGET=http://127.0.0.1:8787 VITE_POCKETCAP_BFF=mock \
 *      ./node_modules/.bin/vite --host 127.0.0.1 --port 5173 --strictPort) &
 *   node pocketcap/tests/browser/m5-speech.mjs http://127.0.0.1:5173/ mock [outDir]
 *   The scripted run is consumed in order by ONE profile. Restart the mock BFF before each run and
 *   run one profile per start with M5_PROFILE=desktop or M5_PROFILE=mobile (without it both profiles
 *   run in sequence and the second one would see the script restarted from the beginning).
 *
 * MODE keyless (production HOSTED build, flag unset, no BFF, no proxy, NO API key saved). Speech exists here now
 * (real speech to text needs the person's own key) but with no key nothing may leave the device: hold-to-talk shows
 * "Voice needs your own API key..." and there are zero /v1 requests. (The faked /v1/stt happy path is in
 * stt-live.actions.mjs.)
 *   npm --prefix pocketcap run build
 *   (cd pocketcap && ./node_modules/.bin/vite preview --port 4173 --strictPort --host 127.0.0.1) &
 *   node pocketcap/tests/browser/m5-speech.mjs http://127.0.0.1:4173/ keyless [outDir]
 *
 * Needs `playwright` (set PLAYWRIGHT_MODULE, or install it in ./node_modules). Writes
 * desktop/mobile PNGs to outDir (default /tmp/pocketcap-m5-speech-<mode>). Exit code 1 on any
 * failed assertion, console/page error, failed request, HTTP >= 400 or off-origin request. The
 * ONLY tolerated error is the single expected 5xx from POST /v1/stt of the scripted failing clip
 * in mock mode (it is counted and asserted).
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:5173/';
const mode = process.argv[3];
if (mode !== 'mock' && mode !== 'keyless') {
  console.error('usage: node m5-speech.mjs <baseUrl> <mock|keyless> [outDir]');
  process.exit(2);
}
const outDir = process.argv[4] ?? `/tmp/pocketcap-m5-speech-${mode}`;
fs.mkdirSync(outDir, { recursive: true });
const onlyProfile = process.env.M5_PROFILE; // optional: desktop | mobile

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
const waitAttr = (page, name, value) => page.waitForSelector(`${P}[data-${name}="${value}"]`, { timeout: 8000 });
const waitSpeech = (page, status) => page.waitForSelector(`${T('speech-status')}[data-status="${status}"]`, { timeout: 8000 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const OFF_LINE = 'Speech off: clips stay on this device.';
const ON_LINE = 'Speech on (mock): hold to talk, then release.';
const NO_KEY_LINE = "Voice needs your own API key. Add one in Settings, or type what you'd buy.";
const MOCK_CONSENT_LABEL = 'Send my press-to-talk clips to the speech route';
const CONSENT_LABEL = mode === 'mock' ? MOCK_CONSENT_LABEL : 'Turn my voice into text with my own API key';
const FIRST_PHRASE = 'Headphones for 150 euros';
const SECOND_PHRASE = 'Groceries eighteen euros fifty';
const THIRD_FAILURE_LINE = 'Nothing was checked.';
const NO_LENS = 'NO · €150.00 · Electronics';

async function noClipping(page, label) {
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const bad = [];
    const sel =
      'button, input, select, label, .badge, .route-row, .speech-box, .speech-box *, .g2-lens, .g2-lens *, .checkout, .verdict, .detail, .notice, [data-testid="input-source"]';
    for (const n of document.querySelectorAll(sel)) {
      const b = n.getBoundingClientRect();
      if (b.width === 0 && b.height === 0) continue;
      if (b.left < -0.5 || b.right > vw + 0.5) bad.push(`${n.tagName}[${n.dataset.testid ?? n.className}]:${Math.round(b.left)}..${Math.round(b.right)}/${vw}`);
      if (n.matches('button') && (n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1)) bad.push(`button text clipped: ${n.textContent}`);
    }
    // Speech controls live in the Advanced disclosure (dev-tools), not in the checkout panel.
    const panel = document.querySelector('[data-testid="dev-tools"]').getBoundingClientRect();
    for (const id of ['speech-consent', 'speech-disclosure', 'speech-status']) {
      const node = document.querySelector(`[data-testid="${id}"]`);
      if (node.hidden) continue; // Unavailable speech has one disclosure, not a duplicate status.
      const b = node.getBoundingClientRect();
      if (b.left < panel.left - 0.5 || b.right > panel.right + 0.5) bad.push(`${id} outside the Advanced panel`);
    }
    return { bad, overflowX: document.documentElement.scrollWidth - vw };
  });
  check(`${label}: no horizontal overflow`, r.overflowX <= 0, String(r.overflowX));
  check(`${label}: no clipped or off-screen elements`, r.bad.length === 0, r.bad.join(' | '));
}

async function run(browser, profile, contextOptions) {
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  const touch = Boolean(contextOptions.hasTouch);
  const cdp = touch ? await context.newCDPSession(page) : null;
  const origin = new URL(baseUrl).origin;
  const problems = [];
  const v1 = []; // every request whose path is under /v1/
  let expect5xx = false; // true only while the scripted failing clip is being awaited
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
    if (expect5xx && s >= 500 && new URL(rs.url()).pathname === '/v1/stt' && allowed5xx === 0) {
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
  const tap = (sel) => (touch ? page.tap(sel) : page.click(sel));
  const p = (s) => `${profile}: ${s}`;
  const sttPosts = () => v1.filter((r) => r.method === 'POST' && r.path === '/v1/stt');
  const explainPosts = () => v1.filter((r) => r.method === 'POST' && r.path === '/v1/explain');
  const lens = async () => ({
    headline: await text(page, T('lens-headline')),
    reason: await text(page, T('lens-reason')),
    hint: await text(page, T('lens-hint')),
  });

  const PTT = '[data-testid="ptt-button"]';
  /** Real pointer press and release with a short hold (mouse, or touch on the mobile profile). */
  async function holdAndRelease(holdMs = 400) {
    // Pointer coordinates are viewport-relative: the button is below the fold on both profiles.
    await page.locator(PTT).scrollIntoViewIfNeeded();
    const box = await page.locator(PTT).boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    if (cdp) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await sleep(holdMs);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await sleep(holdMs);
      await page.mouse.up();
    }
  }
  /** A clip that is expected to reach the speech route: resolves once /v1/stt has answered. */
  async function speechClip() {
    const answered = page.waitForResponse((r) => new URL(r.url()).pathname === '/v1/stt', { timeout: 8000 });
    await holdAndRelease();
    await answered;
  }
  const setConsent = async (on) => {
    if (touch) {
      if ((await page.isChecked(T('speech-consent'))) !== on) await page.tap(`label[for="speech-consent"]`);
    } else {
      await page.focus(T('speech-consent'));
      if ((await page.isChecked(T('speech-consent'))) !== on) await page.keyboard.press('Space');
    }
    check(p(`consent box is ${on ? 'on' : 'off'}`), (await page.isChecked(T('speech-consent'))) === on);
  };
  const statusLine = () => text(page, T('speech-status'));

  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.waitForSelector(`${T('meta')}:has-text("PTT_READY")`, { state: 'attached' });
  { const dev = '[data-testid="dev-tools"]'; if ((await page.getAttribute(dev, 'open')) === null) await page.click(`${dev} > summary`); }
  await waitAttr(page, 'locale', 'en');

  // ---- common: consent box, disclosure, status line ----
  check(p('consent box is labelled with the exact text'), (await page.getByLabel(CONSENT_LABEL).count()) === 1);
  check(p('consent label text is exact'), (await text(page, 'label[for="speech-consent"]')) === CONSENT_LABEL, await text(page, 'label[for="speech-consent"]'));
  check(p('consent box is off at load (nothing persisted)'), (await page.isChecked(T('speech-consent'))) === false);
  check(p('consent box enabled'), (await page.isDisabled(T('speech-consent'))) === false);
  const labelBox = await page.locator('label[for="speech-consent"]').boundingBox();
  check(p('consent tap target is at least 44px high'), labelBox !== null && labelBox.height >= 44 - 0.5, JSON.stringify(labelBox));
  const statusEl = T('speech-status');
  check(p('status line is a polite live region'), (await page.getAttribute(statusEl, 'aria-live')) === 'polite');
  const disclosure = await text(page, T('speech-disclosure'));
  if (mode === 'mock') {
    check(p('disclosure: clips to local BFF, nothing stored, MOCK speech route, scripted, no recognition'),
      /each press-to-talk clip is sent to this app's local BFF/.test(disclosure) &&
        /nothing is stored/.test(disclosure) &&
        /THIS BUILD USES A MOCK SPEECH ROUTE/.test(disclosure) &&
        /scripted phrase/.test(disclosure) &&
        /does not recognise your audio/.test(disclosure),
      disclosure);
    check(p('status line: speech off'), (await statusLine()) === OFF_LINE && (await page.getAttribute(statusEl, 'data-status')) === 'IDLE', await statusLine());
  } else {
    check(p('disclosure: voice needs your own API key (no key saved, nothing is sent)'), disclosure === NO_KEY_LINE, disclosure);
    check(p('status line: speech off'), (await statusLine()) === OFF_LINE, await statusLine());
  }
  check(p('input-source element is empty at load'), (await text(page, T('input-source'))) === '');
  await page.focus(T('speech-consent'));
  check(p('consent box is keyboard focusable'), await page.$eval(T('speech-consent'), (n) => document.activeElement === n));
  await noClipping(page, p('initial'));
  await shot('1-initial');

  // ---- press-to-talk with the box off (both modes): exactly the existing Captured Audio card ----
  await holdAndRelease();
  await sleep(300);
  let l = await lens();
  if (mode === 'mock') {
    check(p('box off: lens shows the Captured Audio card'), /captured audio/i.test(l.headline) && /no STT/.test(l.hint), JSON.stringify(l));
    check(p('box off: status line unchanged'), (await statusLine()) === OFF_LINE, await statusLine());
  } else {
    check(p('no key: lens says voice needs a key'), /voice needs a key/i.test(l.headline) && /api key in settings/i.test(l.reason) && /type what you would buy/i.test(l.hint), JSON.stringify(l));
    check(p('no key: the status line shows the exact message'), (await statusLine()) === NO_KEY_LINE && (await page.getAttribute(statusEl, 'data-status')) === 'BLOCKED', await statusLine());
  }
  check(p('box off: zero /v1 requests'), v1.length === 0, JSON.stringify(v1.map((r) => `${r.method} ${r.path}`)));
  check(p('box off: no input-source label'), (await text(page, T('input-source'))) === '');
  await shot('2-ptt-consent-off');

  if (mode === 'keyless') {
    // Consent on but still no key: still nothing is sent and the same message shows.
    await setConsent(true);
    await holdAndRelease();
    await sleep(300);
    l = await lens();
    check(p('consent on, no key: still the voice-needs-a-key card'), /voice needs a key/i.test(l.headline), JSON.stringify(l));
    check(p('consent on, no key: status line shows the message'), (await statusLine()) === NO_KEY_LINE, await statusLine());
    await tap(T('fixture-no'));
    await waitAttr(page, 'decision', 'NO');
    check(p('fixture input still works, no input-source label'), (await text(page, T('input-source'))) === '');
    await noClipping(page, p('hosted no-key final'));
    await shot('3-final');
    await sleep(200);
    check(p('hosted build with no key: zero requests to /v1 during the whole run'), v1.length === 0, JSON.stringify(v1.map((r) => `${r.method} ${r.path}`)));
    check(p('no console/page/network errors, no off-origin requests'), problems.length === 0, problems.join(' | '));
    await context.close();
    return;
  }

  // ---- mock mode ----
  await setConsent(true);
  check(p('status line says speech on (mock)'), (await statusLine()) === ON_LINE, await statusLine());
  await noClipping(page, p('consent on'));
  await shot('3-consent-on');

  // Clip 1: scripted NO.
  await speechClip();
  await waitSpeech(page, 'DONE');
  await waitAttr(page, 'decision', 'NO');
  check(p('clip 1: exactly one POST /v1/stt and nothing else under /v1'), sttPosts().length === 1 && v1.length === 1, JSON.stringify(v1.map((r) => `${r.method} ${r.path}`)));
  const post = sttPosts()[0];
  const ctype = post?.headers['content-type'] ?? '';
  check(p('clip 1: octet-stream body with the consent header'), /application\/octet-stream/.test(ctype) && post?.headers['x-pocketcap-stt-consent'] === 'granted', JSON.stringify(post?.headers));
  check(p('clip 1: no cookie or authorization header from the page'), !post?.headers.cookie && !post?.headers.authorization);
  check(p('clip 1: status DONE with the first scripted phrase'), (await statusLine()) === `Mock speech route returned scripted text: "${FIRST_PHRASE}"`, await statusLine());
  check(p('clip 1: transcript shown in the input field'), (await page.inputValue(T('transcript-input'))) === FIRST_PHRASE);
  check(p('clip 1: decision NO'), (await page.getAttribute(P, 'data-decision')) === 'NO');
  const src1 = await text(page, T('input-source'));
  check(p('clip 1: input-source label names the MOCK speech route'), /MOCK speech route/.test(src1) && /scripted/.test(src1), src1);
  l = await lens();
  check(p('clip 1: lens headline'), l.headline === NO_LENS, l.headline);
  check(p('clip 1: lens hint says mock speech'), /mock speech/i.test(l.hint), l.hint);
  check(p('clip 1: no explanation request (explanation route stays keyless)'), explainPosts().length === 0);
  await noClipping(page, p('spoken NO'));
  await shot('4-spoken-no');

  // Save works on the spoken NO.
  check(p('Save enabled on the spoken NO'), !(await page.isDisabled(T('save-button'))));
  await tap(T('save-button'));
  await page.waitForSelector(`${P}[data-save-status="SAVED"]`);
  check(p('Save works on the spoken NO'), (await text(page, T('saved'))).startsWith('Saved items: 1'), await text(page, T('saved')));
  check(p('after Save the label still names the mock speech route'), /MOCK speech route/.test(await text(page, T('input-source'))));

  // Clip 2: scripted YES for groceries.
  await speechClip();
  await waitSpeech(page, 'DONE');
  await waitAttr(page, 'decision', 'YES');
  check(p('clip 2: second POST /v1/stt'), sttPosts().length === 2 && v1.length === 2);
  check(p('clip 2: status shows the second scripted phrase'), (await statusLine()) === `Mock speech route returned scripted text: "${SECOND_PHRASE}"`, await statusLine());
  check(p('clip 2: transcript shown in the input field'), (await page.inputValue(T('transcript-input'))) === SECOND_PHRASE);
  const yesVerdict = await text(page, T('verdict'));
  check(p('clip 2: YES for groceries'), /^YES/.test(yesVerdict) && /groceries/i.test(yesVerdict), yesVerdict);
  check(p('clip 2: input-source label names the MOCK speech route'), /MOCK speech route/.test(await text(page, T('input-source'))));
  await shot('5-spoken-yes');

  // Clip 3: scripted http_error. The one expected 5xx from /v1/stt.
  expect5xx = true;
  await speechClip();
  await waitSpeech(page, 'FAILED');
  await sleep(250);
  expect5xx = false;
  check(p('clip 3: exactly one expected 5xx from /v1/stt was seen'), allowed5xx === 1, String(allowed5xx));
  check(p('clip 3: third POST /v1/stt (no retry)'), sttPosts().length === 3 && v1.length === 3, JSON.stringify(v1.map((r) => `${r.method} ${r.path}`)));
  const failText = await statusLine();
  check(p('clip 3: FAILED status ends with "Nothing was checked."'), failText.endsWith(THIRD_FAILURE_LINE) && failText.length > THIRD_FAILURE_LINE.length, failText);
  check(p('clip 3: previous verdict is not replaced'), (await page.getAttribute(P, 'data-decision')) === 'YES' && (await text(page, T('verdict'))) === yesVerdict);
  l = await lens();
  check(p('clip 3: lens shows the no-transcript card'), /no transcript/i.test(l.headline) && /nothing was checked/i.test(l.reason), JSON.stringify(l));
  check(p('clip 3: input field still holds the previous phrase'), (await page.inputValue(T('transcript-input'))) === SECOND_PHRASE);
  await noClipping(page, p('failed clip'));
  await shot('6-failed');

  // Clip 4: scripted CLARIFY (no amount).
  await speechClip();
  await waitSpeech(page, 'DONE');
  await waitAttr(page, 'decision', 'CLARIFY');
  check(p('clip 4: fourth POST /v1/stt'), sttPosts().length === 4 && v1.length === 4);
  const clarify = await text(page, T('verdict'));
  check(p('clip 4: CLARIFY with no amount'), /^CLARIFY/.test(clarify) && !/€/.test(clarify), clarify);
  check(p('clip 4: input-source label names the MOCK speech route'), /MOCK speech route/.test(await text(page, T('input-source'))));
  await shot('7-clarify');

  // A Recheck result is not a spoken checkout: it must not carry the mock-speech label.
  await tap(T('recheck-button'));
  await page.waitForSelector(`${P}:not([data-recheck-status="NONE"])`);
  check(p('after a spoken checkout, Recheck shows an empty input-source'), (await text(page, T('input-source'))) === '', await text(page, T('input-source')));

  // A typed phrase clears the speech label; consent off again: a further clip makes no request.
  await page.fill(T('transcript-input'), 'headphones for 150 euros');
  await tap(T('check-button'));
  await waitAttr(page, 'decision', 'NO');
  check(p('typed input: input-source label is empty'), (await text(page, T('input-source'))) === '');
  await setConsent(false);
  check(p('consent off: status line says speech off'), (await statusLine()) === OFF_LINE && (await page.getAttribute(statusEl, 'data-status')) === 'IDLE', await statusLine());
  const before = v1.length;
  await holdAndRelease();
  await sleep(400);
  check(p('consent off again: no further /v1 request'), v1.length === before, `${v1.length} vs ${before}`);
  l = await lens();
  check(p('consent off again: lens shows the Captured Audio card'), /captured audio/i.test(l.headline), JSON.stringify(l));
  check(p('consent off again: status line stays off'), (await statusLine()) === OFF_LINE, await statusLine());
  await noClipping(page, p('final'));
  await shot('8-final');

  check(p('every /v1 request was POST /v1/stt; zero POST /v1/explain'), v1.every((r) => r.method === 'POST' && r.path === '/v1/stt') && explainPosts().length === 0);
  check(p('only the expected 5xx: no other console/page/network errors, no off-origin requests'), problems.length === 0, problems.join(' | '));
  await context.close();
}

const browser = await chromium.launch();
if (!onlyProfile || onlyProfile === 'desktop') await run(browser, 'desktop', { viewport: { width: 1280, height: 900 } });
if (!onlyProfile || onlyProfile === 'mobile') {
  await run(browser, 'mobile', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
}
await browser.close();

console.log(`\n${checks - failures.length}/${checks} checks passed; screenshots in ${outDir}`);
if (failures.length > 0) {
  console.error(`FAILURES:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
