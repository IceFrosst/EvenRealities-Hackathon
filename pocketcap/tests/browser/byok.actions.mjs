/**
 * Bring-your-own API key (OpenAI, Claude/Anthropic, OpenRouter), live in the browser, as an `--actions`
 * module for the strict verify-local helper. /v1/explain AND /v1/interpret are FAKED with Playwright routes
 * (no provider call, no real key). The same key also reads the spoken purchase: with a key saved, a typed purchase in
 * demo Say goes to /v1/interpret (x-user-ai-* headers, only the strict egress keys, no balances), the answer is
 * validated on the phone, and "Why?" says which provider read it; after Remove no /v1/interpret request exists. Per provider and viewport:
 *   Settings > Explanation style: pick the provider -> provider copy (billing sentence; the ChatGPT credits
 *   hint only for OpenAI) -> a key of another provider is refused -> Save key (field emptied, only
 *   "prefix…last4" shown, key not in the DOM or localStorage, found only inside the AES-GCM document as
 *   {provider, key}) -> Test key (one request, x-user-ai-* headers, sample facts) -> Demo checkout "Why?"
 *   shows the guarded provider sentence -> reload keeps it -> Remove (gone from the document) -> a new check
 *   makes no request. Once: the OpenAI-only `openaiKey` document migrates to {provider, key}; Reset app data.
 *   Light and dark screenshots per provider go to /tmp/tc-byok-interpret/.
 *
 *   node <skill>/scripts/verify-local.mjs --url http://127.0.0.1:4340/ --out /tmp/tc-byok-out \
 *     --ready-selector '[data-testid="phone-root"]' --playwright <playwright-core/index.mjs> \
 *     --actions pocketcap/tests/browser/byok.actions.mjs -- npm --prefix pocketcap run preview -- --host 127.0.0.1 --port 4340 --strictPort
 */
import fs from 'node:fs';
import path from 'node:path';

const SHOTS = process.env.TC_BYOK_SHOTS ?? '/tmp/tc-byok-interpret';
const T = (id) => `[data-testid="${id}"]`;
const PROVIDERS = [
  { id: 'openai', label: 'OpenAI', header: 'openai', key: 'sk-proj-TESTONLY0123456789abcdefWXYZ', mask: 'sk-…WXYZ', billed: 'OpenAI', hint: true },
  { id: 'claude', label: 'Claude (Anthropic)', header: 'anthropic', key: 'sk-ant-api03-TESTONLY0123456789abcdefWXYZ', mask: 'sk-ant-…WXYZ', billed: 'Anthropic', hint: false },
  { id: 'openrouter', label: 'OpenRouter', header: 'openrouter', key: `sk-or-v1-${'0123456789abcdef'.repeat(4)}`, mask: 'sk-or-…cdef', billed: 'OpenRouter', hint: false },
];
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

async function writeDoc(page, doc) {
  await page.evaluate(async ([name, value]) => {
    const key = await new Promise((resolve, reject) => {
      const open = indexedDB.open('two-cents', 1);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const get = open.result.transaction('keys').objectStore('keys').get('app-key');
        get.onsuccess = () => resolve(get.result);
        get.onerror = () => reject(get.error);
      };
    });
    const e = JSON.parse(localStorage.getItem(name));
    const b64 = (u) => btoa(String.fromCharCode(...new Uint8Array(u)));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(value)));
    localStorage.setItem(name, JSON.stringify({ ...e, iv: b64(iv), ct: b64(ct) }));
  }, [ENVELOPE, doc]);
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
      body: JSON.stringify({ schemaVersion: '1', provider: body.provider, locale: 'en', source: 'provider', explanationText: yes ? 'That fits within your safe spend.' : 'This would put your goal at risk.' }),
    });
  });

  // Fake model for /v1/interpret: the amount is the number before "euros", the category comes from a tiny keyword map.
  const interpretCalls = [];
  await page.route('**/v1/interpret', async (route) => {
    const req = route.request();
    const body = JSON.parse(req.postData() ?? '{}');
    interpretCalls.push({ headers: req.headers(), body });
    const m = /(\d+(?:[.,]\d+)?)\s*euros?/i.exec(body.transcript ?? '');
    const cat = /headphone/i.test(body.transcript) ? 'electronics' : /grocer/i.test(body.transcript) ? 'groceries' : /coffee|lunch/i.test(body.transcript) ? 'dining' : null;
    const out = m && cat
      ? { action: 'RESOLVE', amountCents: Math.round(Number(m[1].replace(',', '.')) * 100), amountSpan: m[0], categoryId: cat }
      : { action: 'CLARIFY', clarifyReason: 'AMOUNT' };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(out) });
  });

  const openSettings = async () => {
    await page.click(T('tab-settings'));
    if (!(await page.isVisible(T('byok')))) await page.click(`${T('settings-explain')} > summary`);
  };
  const boot = async () => {
    await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`, { timeout: 15000 });
  };

  // Fresh launch with nothing saved.
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(() => new Promise((r) => { const d = indexedDB.deleteDatabase('two-cents'); d.onsuccess = d.onerror = d.onblocked = () => r(); }));
  await page.reload();
  await boot();
  await page.click(T('onboarding-skip'));
  await page.waitForSelector(`${T('onboarding')}[data-step="plan"]`);
  await page.fill(T('plan-byok-input'), PROVIDERS[0].key);
  await page.click(T('plan-byok-save'));
  await page.waitForSelector(`${T('phone-root')}[data-first-run="false"]`);
  await page.click(T('tab-settings'));
  await page.click(`${T('settings-explain')} > summary`);
  check('plan step key carried into Settings, then removed cleanly for empty-state checks', (await text(T('byok-saved'))) === `Key saved: ${PROVIDERS[0].label} ${PROVIDERS[0].mask}`);
  await page.click(T('byok-remove'));
  await page.waitForFunction(() => document.querySelector('[data-testid="byok-saved"]')?.textContent === 'No key saved.');

  const options = await page.$$eval(`${T('byok-provider')} option`, (o) => o.map((x) => [x.value, x.textContent]));
  check('provider picker offers OpenAI / Claude (Anthropic) / OpenRouter, OpenAI first', JSON.stringify(options) === JSON.stringify(PROVIDERS.map((q) => [q.id, q.label])));
  check('password input, no /v1 request so far, Test and Remove hidden', (await page.getAttribute(T('byok-input'), 'type')) === 'password'
    && (await page.isHidden(T('byok-test'))) && (await page.isHidden(T('byok-remove'))) && calls.length === 0 && interpretCalls.length === 0);
  check('"Your own API key" is the neutral title, no ChatGPT branding outside the OpenAI hint', (await text(`${T('byok')} > p.pc-item-title`)) === 'Your own API key'
    && !/ChatGPT/.test((await text(T('byok'))).replace('ChatGPT Pro and Business plans include monthly API credits (platform.openai.com).', '')));

  check('Settings copy states the egress policy and no longer says "only changes the wording"', /only the verdict facts/.test(await text(T('byok-egress')))
    && /Transactions, account details and keys are never part of them/.test(await text(T('byok-egress'))) && !/only changes the wording/.test(await text(T('section-explain'))));

  for (const [i, P] of PROVIDERS.entries()) {
    const tag = P.id;
    const c0 = calls.length;
    const others = PROVIDERS.filter((q) => q.id !== P.id);
    await page.selectOption(T('byok-provider'), P.id);
    check(`${tag}: copy says usage is billed to the ${P.billed} account`, (await text(T('byok-privacy'))) === `Your key stays encrypted on this phone. Two Cents passes it to ${P.billed} for each explanation and each purchase it reads, and never stores it on a server. Usage is billed to your ${P.billed} account.`);
    check(`${tag}: ChatGPT credits hint ${P.hint ? 'shown' : 'hidden'}`, (await page.isVisible(T('byok-hint'))) === P.hint);
    check(`${tag}: placeholder and label follow the provider`, (await page.getAttribute(T('byok-input'), 'placeholder')) === `${P.key.startsWith('sk-ant-') ? 'sk-ant-' : P.key.startsWith('sk-or-') ? 'sk-or-' : 'sk-'}…`);

    await page.fill(T('byok-input'), others[0].key);
    await page.click(T('byok-save'));
    check(`${tag}: a key of another provider is refused in the app`, /does not look like a valid/.test(await text(T('byok-status'))) && (await text(T('byok-saved'))) === 'No key saved.');
    if (i === 0) {
      await page.fill(T('byok-input'), 'not-a-key');
      await page.click(T('byok-save'));
      check('a malformed key is refused in the app', /does not look like a valid OpenAI key/.test(await text(T('byok-status'))) && (await text(T('byok-saved'))) === 'No key saved.');
    }

    await page.fill(T('byok-input'), P.key);
    await page.click(T('byok-save'));
    await page.waitForFunction((m) => document.querySelector('[data-testid="byok-saved"]')?.textContent?.endsWith(m), P.mask);
    check(`${tag}: saved: field emptied, only ${P.mask} shown with the provider`, (await page.inputValue(T('byok-input'))) === '' && (await text(T('byok-saved'))) === `Key saved: ${P.label} ${P.mask}`);
    const dom = await page.evaluate(() => document.documentElement.outerHTML + [...document.querySelectorAll('input')].map((x) => x.value).join('|'));
    check(`${tag}: the key is not in the DOM after saving`, !dom.includes(P.key) && !dom.includes('TESTONLY'));
    await page.waitForTimeout(600);
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
    check(`${tag}: the key is not in localStorage/sessionStorage as plaintext`, !stored.includes(P.key) && !stored.includes('TESTONLY'));
    const doc = await readDoc(page);
    check(`${tag}: the AES-GCM document holds {provider, key} and no legacy field`, doc?.byok?.provider === P.id && doc.byok.key === P.key && !('openaiKey' in doc));
    check(`${tag}: saving made no network request`, calls.length === c0);
    await shot(`byok-${tag}-saved-light`);

    await page.click(T('byok-test'));
    await page.waitForFunction(() => /Key works\./.test(document.querySelector('[data-testid="byok-status"]')?.textContent ?? ''));
    const t = calls.at(-1);
    check(`${tag}: Test key: one request, x-user-ai-* headers, sample facts only`, calls.length === c0 + 1 && t.headers['x-user-ai-provider'] === P.header && t.headers['x-user-ai-key'] === P.key
      && t.headers['x-user-openai-key'] === undefined && t.body.provider === P.id && t.body.facts.dataMode === 'SYNTHETIC_SESSION' && t.body.facts.amountCents === 1250);

    // Demo checkout: "Why?" gets the provider sentence.
    const before = calls.length;
    const demo = await page.isVisible(T('fixture-no'));
    if (demo) {
      await page.click(T('fixture-no'));
      await page.waitForSelector(`${T('checkout-panel')}[data-decision="NO"]`);
      await page.waitForFunction(() => document.querySelector('[data-testid="explanation"]')?.dataset.source === 'provider');
      await page.click(`${T('why')} > summary`);
      check(`${tag}: Why? shows the guarded AI sentence with a neutral source line`, (await text(T('explanation-text'))) === 'This would put your goal at risk.'
        && new RegExp(`Explained with AI \\(your ${P.billed} key\\)`).test(await text(T('explanation-source'))) && !/ChatGPT/.test(await text(T('explanation-source'))));
      check(`${tag}: one more request, headers present, only the strict fact keys`, calls.length === before + 1 && calls.at(-1).headers['x-user-ai-key'] === P.key && calls.at(-1).body.provider === P.id
        && Object.keys(calls.at(-1).body.facts).sort().join() === 'amountCents,categoryId,currency,dataMode,goalImpactCents,preExistingShortfallCents,projectedShortfallCents,reasonCode,safeAfterCents,safeBeforeCents,verdict');
      await shot(`byok-${tag}-why-light`);
    } else check(`${tag}: demo checkout available in this viewport`, false);

    // Typed purchase in demo Say: read by the provider's model through /v1/interpret, then checked on the phone.
    if (demo) {
      const i0 = interpretCalls.length;
      await page.fill(T('transcript-input'), 'coffee 4.50 euros');
      await page.click(T('check-button'));
      await page.waitForFunction(() => /dining/i.test(document.querySelector('[data-testid="verdict"]')?.textContent ?? ''));
      await page.waitForFunction(() => document.querySelector('[data-testid="explanation"]')?.dataset.status !== 'PENDING');
      if (!(await page.isVisible(T('interpret-source')))) await page.click(`${T('why')} > summary`);
      const iv = await text(T('verdict'));
      const ic = interpretCalls.at(-1);
      check(`${tag}: typed purchase goes to /v1/interpret once with the key headers and only the egress keys`, interpretCalls.length === i0 + 1
        && ic.headers['x-user-ai-provider'] === P.header && ic.headers['x-user-ai-key'] === P.key
        && Object.keys(ic.body).sort().join() === 'allowedCategoryIds,locale,transcript,userCategoryCorrections' && ic.body.transcript === 'coffee 4.50 euros');
      check(`${tag}: the interpret request carries no amount from the demo balances`, !/55000|35000|45000|50000|20000|"balance|safe|snapshot/i.test(JSON.stringify(ic.body)), JSON.stringify(ic.body).slice(0, 120));
      check(`${tag}: verdict shown for the typed purchase (${iv})`, /^(YES|NO) · €4\.50 · Dining/.test(iv), iv);
      check(`${tag}: Why? names the provider that read the purchase`, (await text(T('interpret-source'))) === `Read by your ${P.billed} key; the amount was checked on this device.`, await text(T('interpret-source')));
      await shot(`interpret-${tag}-verdict-light`);
      // Unusable reading (nothing recognisable): the validator clarifies, the local parser does not step in.
      await page.fill(T('transcript-input'), 'something nice');
      await page.click(T('check-button'));
      await page.waitForSelector(`${T('checkout-panel')}[data-decision="CLARIFY"]`);
      check(`${tag}: a reading the phone cannot validate clarifies`, (await text(T('verdict'))).startsWith('CLARIFY'));
    }

    // Dark.
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.click(T('tab-settings'));
    await page.locator(T('byok')).scrollIntoViewIfNeeded();
    await shot(`byok-${tag}-saved-dark`);
    await page.emulateMedia({ colorScheme: 'light' });

    // Survives a reload (decrypted from the encrypted document; the picker follows the saved provider), then Remove.
    await page.reload();
    await boot();
    await openSettings();
    check(`${tag}: the key is still saved after a reload, picker shows its provider`, (await text(T('byok-saved'))) === `Key saved: ${P.label} ${P.mask}` && (await page.inputValue(T('byok-provider'))) === P.id);
    await page.click(T('byok-remove'));
    await page.waitForFunction(() => document.querySelector('[data-testid="byok-saved"]')?.textContent === 'No key saved.');
    await page.waitForTimeout(100);
    const after = await readDoc(page);
    check(`${tag}: Remove: key gone from the encrypted document and from the UI`, after && after.byok === null && (await page.isHidden(T('byok-test'))));
    const n = calls.length;
    const ni = interpretCalls.length;
    if (demo) {
      await page.click(T('fixture-no'));
      await page.waitForSelector(`${T('checkout-panel')}[data-decision="NO"]`);
      await page.waitForTimeout(300);
      check(`${tag}: after Remove a new check sends nothing and keeps the local template`, calls.length === n && (await page.getAttribute(T('explanation'), 'data-source')) === 'verified_facts_fallback');
      await page.fill(T('transcript-input'), 'coffee 4.50 euros');
      await page.click(T('check-button'));
      await page.waitForFunction(() => /dining/i.test(document.querySelector('[data-testid="verdict"]')?.textContent ?? ''));
      check(`${tag}: after Remove nothing is read by a provider: no /v1/interpret request, no source line`, interpretCalls.length === ni && (await text(T('interpret-source'))) === '');
    }
    const html = await page.evaluate(() => document.documentElement.outerHTML + JSON.stringify({ ...localStorage }));
    check(`${tag}: the key never reappears anywhere`, !html.includes('TESTONLY') && !html.includes(P.key));
    await openSettings();
  }

  // Migration: a document written by the OpenAI-only version ({openaiKey}) loads as {provider: openai, key} and is rewritten.
  const O = PROVIDERS[0];
  await page.selectOption(T('byok-provider'), 'openai');
  await page.fill(T('byok-input'), O.key);
  await page.click(T('byok-save'));
  await page.waitForFunction((m) => document.querySelector('[data-testid="byok-saved"]')?.textContent?.endsWith(m), O.mask);
  await page.waitForTimeout(300);
  const cur = await readDoc(page);
  const { byok, ...rest } = cur;
  await writeDoc(page, { ...rest, openaiKey: byok.key });
  const legacy = await readDoc(page);
  check('migration: test document has only the legacy openaiKey field', legacy.openaiKey === O.key && legacy.byok === undefined);
  await page.reload();
  await boot();
  await openSettings();
  check('migration: legacy key shows as OpenAI with its mask', (await text(T('byok-saved'))) === `Key saved: OpenAI ${O.mask}` && (await page.inputValue(T('byok-provider'))) === 'openai');
  await page.waitForTimeout(800);
  const migrated = await readDoc(page);
  check('migration: rewritten as {provider, key}, legacy field gone', migrated?.byok?.provider === 'openai' && migrated.byok.key === O.key && !('openaiKey' in migrated));

  // Reset app data clears it too.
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
