/**
 * M7 browser-harness latency collection on the INTEGRATED app page. Verification action, not a
 * vitest file. It reads the passive recorder that the page exposes ONLY when the URL has ?bench=1
 * (window.__pocketcapBench) and writes labelled runs.
 *
 * HONESTY: everything this script records is BROWSER-HARNESS pipeline overhead in headless
 * Chromium with MOCK routes (or no routes at all in keyless mode). It is not Even G2 hardware, not
 * the official simulator, not a real provider, not real speech, and says nothing about a phone.
 * Runs are labelled environment browser_harness, collectedBy automated. The Markdown is produced by
 * the same renderer as the Node bench (vite-node scripts/bench.ts --render), so every table
 * carries the harness caveat.
 *
 *   node pocketcap/tests/browser/m7-latency.mjs <baseUrl> <mode> [trials] [outDir]
 *       mode = keyless | mock      trials default 10 per scenario      outDir default /tmp/pocketcap-m7-<mode>
 *
 * MODE keyless (production build, flag unset, no BFF, no proxy): fixture YES / NO / CLARIFY trials.
 *   npm --prefix pocketcap run build
 *   (cd pocketcap && ./node_modules/.bin/vite preview --port 4173 --strictPort --host 127.0.0.1) &
 *   node pocketcap/tests/browser/m7-latency.mjs http://127.0.0.1:4173/ keyless 10 /tmp/pocketcap-m7-keyless
 *
 * MODE mock (dev server with the mock flag, proxied to a MOCK BFF with the mock speech route on):
 *   (cd pocketcap && POCKETCAP_BFF_PORT=8787 POCKETCAP_MOCK_STT=1 \
 *      ./node_modules/.bin/vite-node scripts/mock-bff.ts) &
 *   (cd pocketcap && POCKETCAP_BFF_PROXY_TARGET=http://127.0.0.1:8787 VITE_POCKETCAP_BFF=mock \
 *      ./node_modules/.bin/vite --host 127.0.0.1 --port 5173 --strictPort) &
 *   node pocketcap/tests/browser/m7-latency.mjs http://127.0.0.1:5173/ mock 9 /tmp/pocketcap-m7-mock
 *   Adds: mock-speech trials (the default script cycles NO, YES, CLARIFY) and one provider route
 *   (claude, mock) with fixture NO.
 *
 * Needs `playwright` (set PLAYWRIGHT_MODULE, or install it in ./node_modules). Exit code 1 on
 * any failed check, console/page error, failed request, HTTP >= 400 or off-origin request.
 */
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pocketcapDir = path.resolve(here, '../..');

/**
 * Builds one labelled run. Pure (exported so the vitest file can check it against the same
 * validator the report uses). Always environment browser_harness, collectedBy automated.
 */
export function buildBrowserRun({ scenario, routes, inputMethod, deviceLabel, collectedAtIso, trials, cold }) {
  return {
    schemaVersion: 1,
    environment: 'browser_harness',
    routes,
    deviceLabel,
    inputMethod,
    collectedBy: 'automated',
    collectedAtIso,
    sampleSize: trials.length,
    scenario,
    coldStartMenuToReadyMs: cold,
    trials: trials.map((t, i) => ({ ...t, trialId: i + 1 })),
    manualTrials: [],
  };
}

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

async function main() {
  const baseUrl = process.argv[2] ?? 'http://127.0.0.1:5173/';
  const mode = process.argv[3];
  if (mode !== 'mock' && mode !== 'keyless') {
    console.error('usage: node m7-latency.mjs <baseUrl> <mock|keyless> [trials] [outDir]');
    process.exit(2);
  }
  const trialsPer = Number(process.argv[4] ?? 10);
  if (!Number.isInteger(trialsPer) || trialsPer < 1) {
    console.error('trials must be a positive integer');
    process.exit(2);
  }
  const outDir = process.argv[5] ?? `/tmp/pocketcap-m7-${mode}`;
  fs.mkdirSync(outDir, { recursive: true });
  const { chromium } = loadPlaywright();

  const failures = [];
  let checks = 0;
  const check = (name, ok, detail = '') => {
    checks += 1;
    if (!ok) failures.push(`${name}${detail ? `: ${detail}` : ''}`);
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : detail ? ` (${detail})` : ''}`);
  };
  const T = (id) => `[data-testid="${id}"]`;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const browser = await chromium.launch();
  const deviceLabel = `Headless Chromium ${browser.version()} browser harness (${process.platform})`;
  const origin = new URL(baseUrl).origin;
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const problems = [];
  const v1 = [];
  page.on('request', (rq) => {
    const u = rq.url();
    if (!u.startsWith(origin) && !u.startsWith('data:')) problems.push(`off-origin request ${u}`);
    if (u.startsWith(origin) && new URL(u).pathname.startsWith('/v1')) v1.push(`${rq.method()} ${new URL(u).pathname}`);
  });
  page.on('requestfailed', (rq) => problems.push(`request failed ${rq.url()}`));
  page.on('response', (rs) => {
    if (rs.status() >= 400) problems.push(`HTTP ${rs.status()} ${rs.url()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror ${String(e)}`));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console.error ${m.text()}`);
  });

  // Without ?bench=1 nothing is exposed.
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.waitForSelector(`${T('meta')}:has-text("PTT_READY")`, { state: 'attached' });
  { const dev = '[data-testid="dev-tools"]'; if ((await page.getAttribute(dev, 'open')) === null) await page.click(`${dev} > summary`); }
  check('without ?bench=1 nothing is exposed on window', (await page.evaluate(() => typeof window.__pocketcapBench)) === 'undefined');

  const benchUrl = new URL(baseUrl);
  benchUrl.searchParams.set('bench', '1');
  await page.goto(benchUrl.href, { waitUntil: 'networkidle' });
  await page.waitForSelector(`${T('meta')}:has-text("PTT_READY")`, { state: 'attached' });
  { const dev = '[data-testid="dev-tools"]'; if ((await page.getAttribute(dev, 'open')) === null) await page.click(`${dev} > summary`); }
  check('with ?bench=1 the read-only hook is exposed', (await page.evaluate(() => typeof window.__pocketcapBench?.trials)) === 'function');
  const cold = await page.evaluate(() => window.__pocketcapBench.coldStart());
  check('cold-start number is present', cold !== null && typeof cold.menuToReadyMs === 'number');
  let coldUsed = false;
  const takeCold = () => {
    if (coldUsed || !cold) return [];
    coldUsed = true;
    return [cold.menuToReadyMs]; // one value per page load: attached to the first run only
  };

  const collectedAtIso = new Date().toISOString();
  const runs = [];
  const idleWith = (count) =>
    page.waitForFunction((n) => window.__pocketcapBench.idle() && window.__pocketcapBench.trials().length >= n, count, { timeout: 15000 });

  async function scenario(name, routes, inputMethod, drive) {
    await page.evaluate(() => window.__pocketcapBench.reset());
    for (let i = 0; i < trialsPer; i += 1) {
      await drive();
      await idleWith(i + 1);
    }
    const trials = await page.evaluate(() => window.__pocketcapBench.trials());
    check(`${name}: ${trialsPer} trials recorded`, trials.length === trialsPer, String(trials.length));
    check(`${name}: every trial reached a card`, trials.every((t) => t.outcome === 'card'), JSON.stringify(trials.map((t) => t.outcome)));
    runs.push(buildBrowserRun({ scenario: name, routes, inputMethod, deviceLabel, collectedAtIso, trials, cold: takeCold() }));
  }

  const fixture = (id) => async () => {
    await page.click(T(`fixture-${id}`));
  };
  // Fixture scenarios call no provider or speech route in either mode: routes keyless.
  const fixtureRoutes = 'keyless';
  await scenario('fixture_yes', fixtureRoutes, 'fixture', fixture('yes'));
  await scenario('fixture_no', fixtureRoutes, 'fixture', fixture('no'));
  await scenario('fixture_clarify', fixtureRoutes, 'fixture', fixture('clarify'));

  if (mode === 'mock') {
    await page.selectOption(T('explain-route'), 'claude');
    await scenario('provider_route_no_claude', 'mock', 'fixture', fixture('no'));
    await page.selectOption(T('explain-route'), 'keyless');

    await page.focus(T('speech-consent'));
    if (!(await page.isChecked(T('speech-consent')))) await page.keyboard.press('Space');
    check('speech consent is on (mock route)', await page.isChecked(T('speech-consent')));
    const PTT = 'button:has-text("Hold PTT (Harness)")';
    await scenario('mock_speech_scripted_cycle', 'mock', 'mock_speech', async () => {
      await page.locator(PTT).scrollIntoViewIfNeeded();
      const box = await page.locator(PTT).boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await sleep(400);
      await page.mouse.up();
    });
  }

  if (mode === 'keyless') {
    check('keyless build: zero requests to /v1', v1.length === 0, v1.join(', '));
  }
  check('no console/page/network errors, no off-origin requests', problems.length === 0, problems.join(' | '));
  await browser.close();

  const jsonPath = path.join(outDir, `m7-latency-${mode}.json`);
  fs.writeFileSync(jsonPath, `${JSON.stringify({ kind: 'pocketcap-bench-browser-harness', runs }, null, 2)}\n`);
  const viteNode = path.join(pocketcapDir, 'node_modules/.bin/vite-node');
  const rendered = spawnSync(viteNode, ['scripts/bench.ts', '--render', jsonPath], { cwd: pocketcapDir, encoding: 'utf8' });
  check('runs validate and render (vite-node scripts/bench.ts --render)', rendered.status === 0, rendered.stderr);
  if (rendered.status === 0) {
    fs.writeFileSync(path.join(outDir, `m7-latency-${mode}.md`), rendered.stdout);
    console.log(rendered.stdout);
  }

  console.log(`\n${checks - failures.length}/${checks} checks passed; wrote ${jsonPath}`);
  if (failures.length > 0) {
    console.error(`FAILURES:\n- ${failures.join('\n- ')}`);
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
