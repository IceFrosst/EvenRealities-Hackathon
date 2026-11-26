/**
 * Live walkthrough of the Two Cents APP SHELL (header, onboarding, glasses checkout with the G2
 * lens preview, phone companion frame, developer tools) as an `--actions` module for the strict
 * verify-local helper (skills/anthropic/webapp-testing/scripts/verify-local.mjs):
 *
 *   npm --prefix pocketcap run build
 *   TC_SHELL_SHOTS=/tmp/tc-shell-ui node <skill>/scripts/verify-local.mjs \
 *     --url http://127.0.0.1:4194/ --out /tmp/tc-shell-ui --ready-selector '[data-testid="onboarding"]' \
 *     --playwright /abs/path/to/playwright-core/index.mjs --actions pocketcap/tests/browser/shell-ui.actions.mjs \
 *     -- npm --prefix pocketcap run preview -- --host 127.0.0.1 --port 4194 --strictPort
 *
 * Per viewport (desktop, mobile) and per colour scheme (light, dark) it checks: palette separation
 * (monochrome green lens on near-black vs a neutral shell), WCAG contrast of real computed pairs,
 * no horizontal overflow / clipped or off-screen controls, >= 44px targets, the visual order
 * header > onboarding > lens > checkout > phone > developer tools, the brand lockup, the collapsed
 * Developer tools disclosure (keyboard open/close), an onboarding walk (wallet draft -> no AI ->
 * done, with focus), checkout NO -> Save for later -> the phone shows the saved item, keyboard
 * focus ring and reduced motion. Element/full-page PNGs go to $TC_SHELL_SHOTS (default
 * /tmp/tc-shell-ui) as <viewport>-<step>.png; the helper adds desktop.png/mobile.png.
 * Prints PASS/FAIL check names only (no page payloads); throws if any check failed.
 */
import fs from 'node:fs';
import path from 'node:path';

const SHOTS = process.env.TC_SHELL_SHOTS ?? '/tmp/tc-shell-ui';
const T = (id) => `[data-testid="${id}"]`;
const ADDR = '0x' + '5e1f'.repeat(10);
const STATUS = 'SYNTHETIC · SESSION ONLY · KEYLESS ONLY · Physical hardware unverified';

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
  const shot = (name, sel) =>
    (sel ? page.locator(sel) : page).screenshot({ path: path.join(SHOTS, `${viewport}-${name}.png`), timeout: 10000, ...(sel ? {} : { fullPage: true }) });
  const text = async (sel) => ((await page.textContent(sel)) ?? '').trim();
  const active = () => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName ?? '');

  // Every action/wait fails fast (as a thrown step) instead of hanging the helper.
  page.setDefaultTimeout(5000);
  await media(page, { colorScheme: 'light', reducedMotion: 'no-preference' });
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`, { timeout: 15000 });
  await page.waitForSelector('[data-testid="meta"]:has-text("PTT_READY")', { state: 'attached', timeout: 15000 });

  // ------------------------------------------------------------ header, hierarchy, dev tools closed
  stage = 'header, hierarchy, dev tools closed';
  const brand = await page.evaluate(() => {
    const h1 = document.querySelector('.product-head h1');
    const svg = h1?.querySelector('svg.lockup');
    const b = svg?.getBoundingClientRect();
    return { name: (h1?.textContent ?? '').trim(), w: b?.width ?? 0, h: b?.height ?? 0, hidden: svg?.getAttribute('aria-hidden') };
  });
  check('brand lockup rendered in the header h1', brand.w >= 80 && brand.h >= 44 && brand.hidden === 'true', `${brand.w}x${brand.h}`);
  check('h1 names the product', brand.name === 'Two Cents', brand.name);
  check('status pill keeps the disclaimers', (await text(T('shell-status'))) === STATUS);
  check('lens banner says SYNTHETIC · SESSION ONLY', (await text(T('banner'))).includes('SYNTHETIC'));
  check('checkout keeps the simulated-input label', /no live speech recognition/.test(await text(T('sim-label'))));
  check('explain mode badge says KEYLESS ONLY', (await text(T('explain-mode'))) === 'KEYLESS ONLY');
  check('hierarchy (DOM): header, onboarding, glasses, phone, developer tools', await page.evaluate(() =>
    [...document.querySelector('#app').children].map((n) => n.dataset.testid || n.tagName).join(',') === 'HEADER,onboarding,glasses-stage,companion-frame,dev-tools'));
  const order = await page.evaluate(() => {
    const r = (s) => {
      const b = document.querySelector(s).getBoundingClientRect();
      return { top: b.top + scrollY, bottom: b.bottom + scrollY, left: b.left };
    };
    return {
      header: r('.product-head'), onboarding: r('[data-testid="onboarding"]'), lens: r('[data-testid="lens"]'),
      checkout: r('[data-testid="checkout-panel"]'), phone: r('[data-testid="phone-root"]'), dev: r('[data-testid="dev-tools"]'),
    };
  });
  const seq = order.header.bottom <= order.onboarding.top && order.onboarding.bottom <= order.lens.top && order.lens.bottom <= order.checkout.top;
  const phoneAfter = viewport === 'mobile' ? order.checkout.bottom <= order.phone.top : order.onboarding.bottom <= order.phone.top;
  const devLast = order.dev.top >= Math.max(order.checkout.bottom, order.phone.bottom);
  check('hierarchy (visual): header > onboarding > lens > checkout > phone > developer tools', seq && phoneAfter && devLast, JSON.stringify(order));
  const lensBox = await page.locator(T('lens')).boundingBox();
  check('lens keeps the 2:1 (576x288) display shape', Math.abs(lensBox.width / lensBox.height - 2) < 0.08, `${lensBox.width}x${lensBox.height}`);
  check('developer tools start collapsed', (await page.getAttribute(T('dev-tools'), 'open')) === null && !(await page.isVisible(T('locale-en'))) && !(await page.isVisible('button:has-text("Hold PTT")')));

  // ------------------------------------------------------------ palette and contrast, both schemes
  stage = 'palette and contrast, both schemes';
  let lensLight = '';
  for (const scheme of ['light', 'dark']) {
    await media(page, { colorScheme: scheme });
    const r = await page.evaluate(paletteProbe);
    check(`${scheme}: shell declares color-scheme ${scheme}`, r.colorScheme === scheme, r.colorScheme);
    check(`${scheme}: lens text is monochrome green`, r.lensGreen.every((x) => x.ok), r.lensGreen.filter((x) => !x.ok).map((x) => x.name).join(','));
    check(`${scheme}: lens display is near-black`, r.lensBgLum < 0.005, String(r.lensBgLum));
    if (scheme === 'light') lensLight = r.lensSig;
    else check('lens preview identical in light and dark (it simulates the display)', r.lensSig === lensLight, `${lensLight} vs ${r.lensSig}`);
    check(`${scheme}: shell surfaces and text are neutral (no green outside the lens)`, r.green.length === 0, r.green.slice(0, 6).join(','));
    for (const c of r.contrast) check(`${scheme}: contrast ${c.name} ${c.ratio.toFixed(2)} >= ${c.min}`, c.ratio >= c.min);
    await layout(page, check, `${scheme} boot`);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(`1-shell-${scheme}`);
  }
  await media(page, { colorScheme: 'light' });

  // ------------------------------------------------------------ developer tools (keyboard)
  stage = 'developer tools (keyboard)';
  await page.focus(`${T('dev-tools')} > summary`);
  await page.keyboard.press('Enter');
  check('Enter opens Developer tools', (await page.getAttribute(T('dev-tools'), 'open')) !== null);
  check('locale preview and PTT harness inside Developer tools', (await page.isVisible(T('locale-en'))) && (await page.isVisible('button:has-text("Hold PTT (Harness)")')));
  check('diagnostics shown inside Developer tools', /^State: /.test(await text(T('meta'))) && (await page.isVisible(T('meta'))));
  await layout(page, check, 'developer tools open');
  for (const scheme of ['light', 'dark']) {
    await media(page, { colorScheme: scheme });
    const r = await page.evaluate(paletteProbe);
    check(`${scheme}: developer tools neutral`, r.green.length === 0, r.green.slice(0, 6).join(','));
    for (const c of r.contrast.filter((x) => /devtools|locale/.test(x.name))) check(`${scheme}: contrast ${c.name} ${c.ratio.toFixed(2)} >= ${c.min}`, c.ratio >= c.min);
    await page.locator(T('dev-tools')).scrollIntoViewIfNeeded();
    await shot(`2-devtools-${scheme}`, T('dev-tools'));
  }
  await media(page, { colorScheme: 'light' });
  await page.focus(`${T('dev-tools')} > summary`);
  await page.keyboard.press('Enter');
  check('Enter closes Developer tools again', (await page.getAttribute(T('dev-tools'), 'open')) === null);

  // ------------------------------------------------------------ onboarding walk
  stage = 'onboarding walk';
  await page.locator(T('onboarding')).scrollIntoViewIfNeeded();
  check('onboarding starts at step 1', (await page.getAttribute(T('onboarding'), 'data-step')) === '1');
  await page.click(T('source-wallet'));
  await page.click(T('chain-base'));
  await page.fill(T('wallet-address'), ADDR);
  await layout(page, check, 'onboarding wallet');
  await primaryActive(page, check, 'onboarding-next');
  await shot('3-onboarding-wallet', T('onboarding'));
  await page.focus(T('wallet-address'));
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${T('onboarding')}[data-step="2"]`, { timeout: 5000 });
  check('Enter advances to step 2; focus on its heading', (await active()) === 'onboarding-heading');
  check('external AI options stay disabled', (await page.isDisabled(T('ai-chatgpt'))) && (await page.isDisabled(T('ai-openrouter'))));
  for (const scheme of ['light', 'dark']) {
    await media(page, { colorScheme: scheme });
    const r = await page.evaluate(paletteProbe);
    for (const c of r.contrast.filter((x) => /disabled/.test(x.name))) check(`${scheme}: contrast ${c.name} ${c.ratio.toFixed(2)} >= ${c.min}`, c.ratio >= c.min);
    await shot(`4-onboarding-ai-${scheme}`, T('onboarding'));
  }
  await media(page, { colorScheme: 'light' });
  await primaryActive(page, check, 'ai-none');
  await layout(page, check, 'onboarding step 2');
  await page.click(T('ai-none'));
  await page.waitForSelector(`${T('onboarding')}[data-step="done"]`, { timeout: 5000 });
  check('done: focus on the summary', (await active()) === 'onboarding-summary');
  check('done: names the network only', /Wallet draft: Base, address held in memory only/.test(await text(T('onboarding-draft'))) && !(await page.content()).includes(ADDR));
  await layout(page, check, 'onboarding done');
  await shot('5-onboarding-done', T('onboarding'));

  // ------------------------------------------------------------ checkout NO -> Save for later -> phone
  stage = 'checkout NO -> Save for later -> phone';
  await page.locator(T('transcript-input')).scrollIntoViewIfNeeded();
  await page.focus(T('transcript-input'));
  await page.keyboard.press('Tab');
  check('Tab from the transcript reaches Check', (await active()) === 'check-button');
  check('keyboard focus ring visible (>= 2px, accent)', await page.evaluate(() => {
    const s = getComputedStyle(document.activeElement);
    return parseFloat(s.outlineWidth) >= 2 && s.outlineStyle !== 'none';
  }));
  await page.click(T('fixture-no'));
  await page.waitForSelector(`${T('checkout-panel')}[data-decision="NO"]`, { timeout: 5000 });
  check('NO verdict shown', /^NO · €150\.00/.test(await text(T('verdict'))), await text(T('verdict')));
  check('lens shows the answer', (await text(T('lens-headline'))).length > 0);
  for (const scheme of ['light', 'dark']) {
    await media(page, { colorScheme: scheme });
    const r = await page.evaluate(paletteProbe);
    for (const c of r.contrast.filter((x) => /verdict|save/.test(x.name))) check(`${scheme}: contrast ${c.name} ${c.ratio.toFixed(2)} >= ${c.min}`, c.ratio >= c.min);
    check(`${scheme}: verdict uses the fail meaning colour`, r.verdictIsFail);
    check(`${scheme}: lens stays green after a NO`, r.lensGreen.every((x) => x.ok));
    await shot(`6-glasses-no-${scheme}`, T('glasses-stage'));
  }
  await media(page, { colorScheme: 'light' });
  await primaryActive(page, check, 'check-button');
  await primaryActive(page, check, 'save-button');
  await page.click(T('save-button'));
  await page.waitForSelector(`${T('checkout-panel')}[data-save-status="SAVED"]`, { timeout: 5000 });
  check('Save for later confirms', /Saved/.test(await text(T('save-button'))) && /Saved items: 1/.test(await text(T('saved'))));
  const wish = page.locator(`${T('wishlist')} > li`).first();
  await wish.waitFor({ timeout: 5000 });
  check('phone shows the saved item', /€150\.00/.test((await wish.textContent()) ?? ''));
  await page.click('a.jump');
  check('"View saved items" jumps to the phone companion', await page.evaluate(() => {
    const b = document.querySelector('[data-testid="phone-panel"]').getBoundingClientRect();
    return location.hash === '#phone-companion' && b.top < innerHeight && b.bottom > 0;
  }));
  await page.locator(T('section-wishlist')).scrollIntoViewIfNeeded();
  await shot('7-phone-saved', T('section-wishlist'));
  await layout(page, check, 'after save');

  // ------------------------------------------------------------ reduced motion
  stage = 'reduced motion';
  await media(page, { reducedMotion: 'reduce' });
  check('reduced motion removes shell transitions', await page.evaluate(() => {
    const d = (el, pseudo) => parseFloat(getComputedStyle(el, pseudo).transitionDuration);
    return d(document.querySelector('[data-testid="dev-tools"] > summary'), '::after') <= 0.001 && d(document.querySelector('[data-testid="check-button"]')) <= 0.001;
  }));
  await media(page, { reducedMotion: 'no-preference', colorScheme: 'light' });

  await page.evaluate(() => window.scrollTo(0, 0));
  if (failures.length) throw new Error(`${failures.length} shell UI checks failed`);
}

/** Switches emulated media, then waits until colour transitions have settled (no mid-fade probes or shots). */
async function media(page, opts) {
  await page.emulateMedia(opts);
  await settle(page);
}

async function settle(page) {
  await page.evaluate(async () => {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    // Bounded: a transition that is replaced mid-flight must never hang the run.
    const settled = Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
    await Promise.race([settled, new Promise((r) => setTimeout(r, 1000))]);
  });
}

/** WCAG contrast of two computed rgb()/rgba() strings (Node side). */
function contrastOf(fgCss, bgCss) {
  const parse = (s) => (s.match(/rgba?\(([^)]+)\)/)?.[1] ?? '').split(/[ ,/]+/).filter(Boolean).map(Number);
  const lum = ([r, g, b]) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const [fg, bg] = [parse(fgCss), parse(bgCss)];
  if (fg.length < 3 || bg.length < 3 || (bg[3] ?? 1) < 1) return 0; // unparsable or see-through: fail
  const [x, y] = [lum(fg), lum(bg)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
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
        const hover = getComputedStyle(document.documentElement).getPropertyValue('--tc-primary-hover').trim();
        const probe = document.createElement('span');
        probe.style.color = hover;
        document.body.append(probe);
        const hoverRgb = getComputedStyle(probe).color;
        probe.remove();
        return { active: n.matches(':active'), hovered: n.matches(':hover'), color: cs.color, bg: cs.backgroundColor, hoverRgb };
      });
      const c = contrastOf(s.color, s.bg);
      check(`${scheme}: ${testid} :active (keyboard/touch) keeps primary-hover, contrast ${c.toFixed(2)} >= 4.5`,
        s.active && !s.hovered && s.bg === s.hoverRgb && c >= 4.5, `${s.color} on ${s.bg}`);
    }
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
  } finally {
    await cdp.detach().catch(() => undefined);
  }
  await media(page, { colorScheme: 'light' });
}

/** Runs in the page: computed colours of the lens vs the shell, and WCAG contrast pairs. */
function paletteProbe() {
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
  const greenish = (c) => c && c.a > 0 && c.g - Math.max(c.r, c.b) > 24;
  /** Effective (opaque) background: walk up until a non-transparent colour. */
  const bgOf = (el) => {
    for (let n = el; n; n = n.parentElement) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c && c.a > 0.5) return c;
    }
    return parse(getComputedStyle(document.documentElement).backgroundColor);
  };
  const q = (s) => document.querySelector(s);
  const fg = (s) => parse(getComputedStyle(q(s)).color);
  const tokenColor = (name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(--tc-${name})`;
    document.body.append(probe);
    const c = parse(getComputedStyle(probe).color);
    probe.remove();
    return c;
  };
  const visible = (n) => n && n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden';

  const lens = q('[data-testid="lens"]');
  const lensBg = parse(getComputedStyle(lens).backgroundColor);
  const lensGreen = ['lens', 'banner', 'lens-headline', 'lens-reason', 'lens-hint']
    .map((id) => ({ name: id, ok: greenish(parse(getComputedStyle(q(`[data-testid="${id}"]`)).color)) }));

  // Every visible shell element outside the lens and the phone UI: text, background, border.
  const green = [];
  for (const n of document.querySelectorAll('#app *')) {
    if (n.closest('.g2-lens, .pc-phone') || !visible(n) || n.closest('svg')) continue;
    if (n.closest('[data-testid="result"]') && q('[data-testid="checkout-panel"]').dataset.decision === 'YES') continue;
    const s = getComputedStyle(n);
    for (const prop of ['color', 'backgroundColor', 'borderTopColor', 'outlineColor']) {
      if (prop === 'borderTopColor' && parseFloat(s.borderTopWidth) === 0) continue;
      if (prop === 'outlineColor' && s.outlineStyle === 'none') continue;
      if (greenish(parse(s[prop]))) green.push(`${n.dataset.testid || n.className || n.tagName}.${prop}`);
    }
  }

  const page = parse(getComputedStyle(document.documentElement).backgroundColor);
  const surface = bgOf(q('[data-testid="checkout-panel"]'));
  const pairs = [];
  const add = (name, a, b, min) => a && b && pairs.push({ name, ratio: ratio(a, b), min });
  const addEl = (name, sel, min = 4.5) => {
    const n = q(sel);
    if (visible(n)) add(name, parse(getComputedStyle(n).color), bgOf(n), min);
  };
  addEl('lede/page', '.product-head .lede');
  addEl('status pill/page', '[data-testid="shell-status"]');
  addEl('nav link/page', '.product-head nav a');
  addEl('stage heading/page', '.stage-head h2');
  addEl('stage lede/page', '.stage-head p');
  addEl('onboarding heading', '[data-testid="onboarding-heading"]');
  addEl('onboarding lede', '.onboarding .ob-lede');
  addEl('onboarding legend', '.onboarding legend');
  addEl('onboarding choice', '.onboarding .ob-choice');
  addEl('onboarding next (primary)', '[data-testid="onboarding-next"]');
  addEl('onboarding skip', '[data-testid="onboarding-skip"]');
  addEl('disabled ChatGPT', '[data-testid="ai-chatgpt"]');
  addEl('disabled OpenRouter', '[data-testid="ai-openrouter"]');
  addEl('onboarding status (disabled AI)', '[data-testid="ai-openrouter-status"]');
  addEl('checkout heading', '.checkout h3');
  addEl('sim label', '[data-testid="sim-label"]');
  addEl('transcript input', '[data-testid="transcript-input"]');
  addEl('check button (primary)', '[data-testid="check-button"]');
  addEl('fixture button', '[data-testid="fixture-no"]');
  addEl('example label', '.checkout > .meta');
  addEl('verdict/result', '[data-testid="verdict"]');
  addEl('detail/result', '[data-testid="detail"]');
  addEl('save button', '[data-testid="save-button"]');
  addEl('recheck button (disabled)', '[data-testid="recheck-button"]');
  addEl('saved count', '[data-testid="saved"]');
  addEl('badge', '[data-testid="explain-mode"]');
  addEl('route label', '.route-row label');
  addEl('disclosure meta', '[data-testid="explain-disclosure"]');
  addEl('speech consent label', '.speech-consent span');
  addEl('devtools summary', '[data-testid="dev-tools"] > summary');
  addEl('devtools locale button', '[data-testid="locale-en"]');
  addEl('devtools diagnostics', '[data-testid="meta"]');
  add('lens text/lens', parse(getComputedStyle(lens).color), lensBg, 7);
  add('lens hint/lens', fg('[data-testid="lens-hint"]'), lensBg, 4.5);
  add('lens banner/lens', fg('[data-testid="banner"]'), lensBg, 4.5);
  add('lens caption/bezel bottom', fg('.lens-caption'), tokenColor('bezel-bottom'), 4.5);
  add('lens caption/bezel top', fg('.lens-caption'), tokenColor('bezel-top'), 4.5);
  add('focus ring/page', tokenColor('accent'), page, 3);
  add('focus ring/surface', tokenColor('accent'), surface, 3);
  add('button border/surface', parse(getComputedStyle(q('[data-testid="fixture-no"]')).borderTopColor), surface, 3);
  add('input border/raised', parse(getComputedStyle(q('[data-testid="transcript-input"]')).borderTopColor), bgOf(q('[data-testid="transcript-input"]')), 3);
  const v = fg('[data-testid="verdict"]');
  const fail = tokenColor('fail');
  return {
    colorScheme: getComputedStyle(document.documentElement).colorScheme,
    lensGreen,
    lensBgLum: lum(lensBg),
    lensSig: [getComputedStyle(lens).color, getComputedStyle(lens).backgroundColor, getComputedStyle(q('[data-testid="lens-hint"]')).color, getComputedStyle(q('[data-testid="banner"]')).color].join('|'),
    green,
    contrast: pairs,
    verdictIsFail: v.r === fail.r && v.g === fail.g && v.b === fail.b,
  };
}

async function layout(page, check, label) {
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const bad = [];
    const small = [];
    const sel = [
      '.product-head *', '.onboarding button', '.onboarding input[type="text"]', '.onboarding .ob-choice', '.onboarding h2', '.onboarding p', '.onboarding li',
      '.glasses button', '.glasses input[type="text"]', '.glasses select', '.glasses .speech-consent', '.glasses h2', '.glasses h3', '.glasses p',
      '.glasses .verdict', '.glasses .detail', '.g2-lens', '.g2-lens *', '.jump', '.companion', '.devtools summary', '.devtools button', '.devtools .meta',
    ].join(', ');
    for (const n of document.querySelectorAll(sel)) {
      if (n.getClientRects().length === 0 || n.closest('svg')) continue;
      const b = n.getBoundingClientRect();
      const id = n.dataset.testid || n.className || n.tagName;
      if (b.left < -0.5 || b.right > vw + 0.5) bad.push(`off:${id}`);
      if (n.matches('button, select') && (n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1)) bad.push(`clipped:${id}`);
      const target = n.matches('button, select, input[type="text"], summary, .ob-choice, .speech-consent, .jump, .product-head nav a');
      if (target && (b.height < 43.5 || b.width < 43.5)) small.push(`${id}:${Math.round(b.width)}x${Math.round(b.height)}`);
    }
    const lens = document.querySelector('[data-testid="lens"]');
    if (lens.scrollHeight > lens.clientHeight + 1 || lens.scrollWidth > lens.clientWidth + 1) bad.push('clipped:lens');
    return { bad, small, overflowX: document.documentElement.scrollWidth - vw };
  });
  check(`${label}: no horizontal overflow`, r.overflowX <= 0, String(r.overflowX));
  check(`${label}: nothing clipped or off-screen`, r.bad.length === 0, r.bad.slice(0, 8).join(','));
  check(`${label}: touch targets >= 44px`, r.small.length === 0, r.small.slice(0, 8).join(','));
}
