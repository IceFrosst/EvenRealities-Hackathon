/**
 * Bring-your-own OpenAI key, live in the browser, as an `--actions` module for the strict verify-local
 * helper. /v1/explain is FAKED with Playwright routes (no OpenAI call, no real key). Flow per viewport:
 *   Settings > Explanation style: no key, no /v1 request ever -> paste key -> Save key (field emptied,
 *   only "sk-…last4" shown, key not in the DOM or in localStorage, found only inside the AES-GCM
 *   document) -> Test key (one request, header present, sample facts) -> Demo checkout "Why?" shows the
 *   guarded provider sentence (header present) -> Remove key (gone from the document) -> a new check
 *   makes no request. Light and dark 390px screenshots go to /tmp/tc-byok/.
 *
 *   node <skill>/scripts/verify-local.mjs --url http://127.0.0.1:4321/ --out /tmp/tc-byok-out \
 *     --ready-selector '[data-testid="phone-root"]' --playwright <playwright-core/index.mjs> \
 *     --actions pocketcap/tests/browser/byok.actions.mjs -- npm --prefix pocketcap run preview -- --host 127.0.0.1 --port 4321 --strictPort
 */
import fs from 'node:fs';
import path from 'node:path';

const SHOTS = process.env.TC_BYOK_SHOTS ?? '/tmp/tc-byok';
const T = (id) => `[data-testid="${id}"]`;
const KEY = 'sk-proj-TESTONLY0123456789abcdefWXYZ';
const MASK = 'sk-…WXYZ';
const ENVELOPE = 'two-cents:app:v2';

async function readDoc(page) {
  return page.evaluate(async (name) => {
    const raw = localStorage.getItem(name);
    if (!raw) return null;
    const key = await new Promise((resolve, reject) => {
      const open = indexedDB.open('two-cents', 1);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const get = open.result.transaction('keys').objectStore('keys').get('app-key');
        get.onsuccess = () => resolve(get.result);
        get.onerror = () => reject(get.error);
      };
    });
    const b = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
    const e = JSON.parse(raw);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b(e.iv) }, key, b(e.ct));
    return JSON.parse(new TextDecoder().decode(plain));
  }, ENVELOPE);
}

export async function run({ page, viewport }) {
  fs.mkdirSync(SHOTS, { recursive: true });
  const failures = [];
  const check = (name, ok, detail = '') => {
    const label = `${viewport}: byok: ${name}`;
    if (!ok) failures.push(label);
    console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok || !detail ? '' : ` (${detail})`}`);
  };
  const text = async (sel) => ((await page.textContent(sel)) ?? '').trim();
  const shot = async (name) => {
    await page.evaluate(async () => { await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); });
    await page.screenshot({ path: path.join(SHOTS, `${viewport}-${name}.png`), timeout: 10000 });
  };
  page.setDefaultTimeout(8000);

  const calls = [];
  await page.route('**/v1/explain', async (route) => {
    const req = route.request();
    const body = JSON.parse(req.postData() ?? '{}');
    calls.push({ headers: req.headers(), body });
    const yes = body.facts?.verdict === 'YES';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ schemaVersion: '1', provider: 'openai', locale: 'en', source: 'provider', explanationText: yes ? 'That fits within your safe spend.' : 'This would put your goal at risk.' }),
    });
  });

  // Fresh launch with nothing saved.
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(() => new Promise((r) => { const d = indexedDB.deleteDatabase('two-cents'); d.onsuccess = d.onerror = d.onblocked = () => r(); }));
  await page.reload();
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`, { timeout: 15000 });
  await page.click(T('onboarding-skip'));
  await page.waitForSelector(`${T('phone-root')}[data-first-run="false"]`);

  await page.click(T('tab-settings'));
  await page.click(`${T('settings-explain')} > summary`);
  check('block shows the title, password input and honest copy', (await page.getAttribute(T('byok-input'), 'type')) === 'password'
    && /Use your own OpenAI API key/.test(await text(`${T('byok')} label`))
    && (await text(T('byok-privacy'))) === 'Your key stays encrypted on this phone. Two Cents passes it to OpenAI for each explanation and never stores it on a server. Usage is billed to your OpenAI account.'
    && (await text(T('byok-hint'))) === 'ChatGPT Pro and Business plans include monthly API credits (platform.openai.com).');
  check('Test and Remove are hidden until a key is saved; no /v1 request so far', (await page.isHidden(T('byok-test'))) && (await page.isHidden(T('byok-remove'))) && calls.length === 0);
  check('no "ChatGPT" branding in the labels (only the credits hint)', !/ChatGPT/.test((await text(T('byok'))).replace(await text(T('byok-hint')), '')));

  await page.fill(T('byok-input'), 'not-a-key');
  await page.click(T('byok-save'));
  check('a malformed key is refused in the app', /does not look like an OpenAI API key/.test(await text(T('byok-status'))) && (await text(T('byok-saved'))) === 'No key saved.');

  await page.fill(T('byok-input'), KEY);
  await page.click(T('byok-save'));
  await page.waitForFunction((m) => document.querySelector('[data-testid="byok-saved"]')?.textContent === `Key saved: ${m}`, MASK);
  check('saved: field emptied, only sk-…last4 shown', (await page.inputValue(T('byok-input'))) === '' && (await text(T('byok-saved'))) === `Key saved: ${MASK}`);
  const dom = await page.evaluate(() => document.documentElement.outerHTML + [...document.querySelectorAll('input')].map((i) => i.value).join('|'));
  check('the key is not in the DOM after saving', !dom.includes(KEY) && !dom.includes('TESTONLY'));
  await page.waitForTimeout(600);
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  check('the key is not in localStorage/sessionStorage as plaintext', !stored.includes(KEY) && !stored.includes('TESTONLY'));
  const doc = await readDoc(page);
  check('the key sits inside the AES-GCM document, in its own field', doc?.openaiKey === KEY);
  check('saving made no network request', calls.length === 0);
  await shot('byok-saved-light');

  await page.click(T('byok-test'));
  await page.waitForFunction(() => /Key works\./.test(document.querySelector('[data-testid="byok-status"]')?.textContent ?? ''));
  check('Test key: one request, header present, fixed sample facts only', calls.length === 1 && calls[0].headers['x-user-openai-key'] === KEY
    && calls[0].body.facts.dataMode === 'SYNTHETIC_SESSION' && calls[0].body.facts.amountCents === 1250 && calls[0].body.provider === 'openai');

  // Demo checkout: "Why?" gets the provider sentence.
  const before = calls.length;
  const demo = await page.isVisible(T('fixture-no'));
  if (demo) {
    await page.click(T('fixture-no'));
    await page.waitForSelector(`${T('checkout-panel')}[data-decision="NO"]`);
    await page.waitForFunction(() => document.querySelector('[data-testid="explanation"]')?.dataset.source === 'provider');
    await page.click(`${T('why')} > summary`);
    check('Why? shows the guarded AI sentence with a neutral source line', (await text(T('explanation-text'))) === 'This would put your goal at risk.' && /Explained with AI \(your OpenAI key\)/.test(await text(T('explanation-source'))) && !/ChatGPT/.test(await text(T('explanation-source'))));
    check('one more request, header present, only the strict fact keys', calls.length === before + 1 && calls.at(-1).headers['x-user-openai-key'] === KEY
      && Object.keys(calls.at(-1).body.facts).sort().join() === 'amountCents,categoryId,currency,dataMode,goalImpactCents,preExistingShortfallCents,projectedShortfallCents,reasonCode,safeAfterCents,safeBeforeCents,verdict');
    await shot('byok-why-light');
  } else check('demo checkout available in this viewport', false);

  // Dark.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.click(T('tab-settings'));
  await page.locator(T('byok')).scrollIntoViewIfNeeded();
  await shot('byok-saved-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // Survives a reload (decrypted from the encrypted document), then Remove.
  await page.reload();
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`, { timeout: 15000 });
  await page.click(T('tab-settings'));
  await page.click(`${T('settings-explain')} > summary`);
  check('the key is still saved after a reload', (await text(T('byok-saved'))) === `Key saved: ${MASK}`);
  await page.click(T('byok-remove'));
  await page.waitForFunction(() => document.querySelector('[data-testid="byok-saved"]')?.textContent === 'No key saved.');
  await page.waitForTimeout(100);
  const after = await readDoc(page);
  check('Remove: key gone from the encrypted document and from the UI', after && after.openaiKey === null && (await page.isHidden(T('byok-test'))));
  const n = calls.length;
  if (demo) {
    await page.click(T('fixture-no'));
    await page.waitForSelector(`${T('checkout-panel')}[data-decision="NO"]`);
    await page.waitForTimeout(300);
    check('after Remove a new check sends nothing and keeps the local template', calls.length === n && (await page.getAttribute(T('explanation'), 'data-source')) === 'verified_facts_fallback');
  }
  const html = await page.evaluate(() => document.documentElement.outerHTML + JSON.stringify({ ...localStorage }));
  check('the key never reappears anywhere', !html.includes('TESTONLY'));

  // Reset app data clears it too.
  await page.fill(T('byok-input'), KEY);
  await page.click(T('byok-save'));
  await page.waitForFunction((m) => document.querySelector('[data-testid="byok-saved"]')?.textContent === `Key saved: ${m}`, MASK);
  await page.click(T('tab-settings'));
  await page.click(`${T('limitations')} > summary`);
  await page.click(T('reset-app-data'));
  await page.click(T('reset-confirm'));
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`, { timeout: 15000 });
  await page.waitForTimeout(300);
  const left = await page.evaluate(() => localStorage.getItem('two-cents:app:v2'));
  check('Reset app data leaves no saved document', left === null);

  if (failures.length) throw new Error(`BYOK browser checks failed: ${failures.join('; ')}`);
}
