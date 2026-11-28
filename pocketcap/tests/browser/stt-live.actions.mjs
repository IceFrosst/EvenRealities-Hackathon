/**
 * REAL speech route (hosted build) in the browser, as an `--actions` module for the strict verify-local helper.
 * POST /v1/stt, /v1/interpret and /v1/explain are FAKED with Playwright routes: no provider is contacted and no real
 * key exists (placeholders only). Proves, per viewport:
 *   no key -> hold-to-talk says "Voice needs your own API key..." and sends nothing
 *   key saved, consent off -> the consent message, nothing sent
 *   Settings > Voice switch on -> one POST /v1/stt (raw PCM, consent + locale + provider + key headers) -> the transcript
 *     goes through the same checkout as typed text -> verdict; Why? and Home show what was heard and by which provider
 *   a provider without speech (Claude) -> plain message, nothing sent
 *   OpenRouter key -> the header names openrouter; Remove key -> voice is off again; the key never shows in the DOM
 *
 *   npm --prefix pocketcap run build
 *   node <skill>/scripts/verify-local.mjs --url http://127.0.0.1:4391/ --out /tmp/tc-stt-live \
 *     --ready-selector '[data-testid="phone-root"]' --playwright <playwright-core/index.mjs> \
 *     --actions pocketcap/tests/browser/stt-live.actions.mjs -- npm --prefix pocketcap run preview -- --host 127.0.0.1 --port 4391 --strictPort
 */
import fs from 'node:fs';
import path from 'node:path';

const SHOTS = process.env.TC_STT_SHOTS ?? '/tmp/tc-stt-live';
const T = (id) => `[data-testid="${id}"]`;
const KEYS = {
  openai: { id: 'openai', header: 'openai', key: 'sk-proj-TESTONLY0123456789abcdefWXYZ', mask: 'sk-…WXYZ', name: 'OpenAI' },
  claude: { id: 'claude', header: 'anthropic', key: 'sk-ant-api03-TESTONLY0123456789abcdefWXYZ', mask: 'sk-ant-…WXYZ', name: 'Anthropic' },
  openrouter: { id: 'openrouter', header: 'openrouter', key: `sk-or-v1-${'0123456789abcdef'.repeat(4)}`, mask: 'sk-or-…cdef', name: 'OpenRouter' },
};
const NO_KEY = "Voice needs your own API key. Add one in Settings, or type what you'd buy.";
const CONSENT = (n) => `Your voice clip is sent to ${n} with your key to turn it into text. Two Cents doesn't keep it.`;
const CONSENT_OFF = (n) => `Voice is off. Turn it on in Settings: your voice clip is sent to ${n} with your key to turn it into text. Two Cents doesn't keep it.`;
const UNSUPPORTED = 'Voice needs an OpenAI key (or switch provider).';
const PHRASE = 'headphones for 150 euros';

export async function run({ page, viewport }) {
  fs.mkdirSync(SHOTS, { recursive: true });
  const failures = [];
  const check = (name, ok, detail = '') => {
    const label = `${viewport}: stt-live: ${name}`;
    if (!ok) failures.push(label);
    console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok || !detail ? '' : ` (${detail})`}`);
  };
  const text = async (sel) => ((await page.textContent(sel)) ?? '').trim();
  const shot = async (name) => {
    await page.evaluate(async () => { await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); });
    await page.screenshot({ path: path.join(SHOTS, `${viewport}-${name}.png`), timeout: 10000 });
  };
  page.setDefaultTimeout(8000);

  // ---- faked routes
  const stt = [];
  let sttReply = () => ({ status: 200, body: { text: PHRASE, provider: 'openai' } });
  await page.route('**/v1/stt', async (route) => {
    const req = route.request();
    stt.push({ headers: req.headers(), bytes: req.postDataBuffer()?.byteLength ?? 0 });
    const r = sttReply(req.headers());
    await route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.body) });
  });
  const other = [];
  await page.route('**/v1/explain', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    other.push('explain');
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ schemaVersion: '1', provider: body.provider, locale: 'en', source: 'provider', explanationText: 'This would put your goal at risk.' }) });
  });
  await page.route('**/v1/interpret', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    other.push('interpret');
    const m = /(\d+(?:[.,]\d+)?)\s*euros?/i.exec(body.transcript ?? '');
    const cat = /headphone/i.test(body.transcript) ? 'electronics' : null;
    const out = m && cat ? { action: 'RESOLVE', amountCents: Math.round(Number(m[1].replace(',', '.')) * 100), amountSpan: m[0], categoryId: cat } : { action: 'CLARIFY', clarifyReason: 'AMOUNT' };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(out) });
  });

  // ---- helpers
  const PTT = T('ptt-button');
  async function hold(ms = 400) {
    const dev = T('dev-tools');
    if ((await page.getAttribute(dev, 'open')) === null) await page.click(`${dev} > summary`);
    await page.locator(PTT).scrollIntoViewIfNeeded();
    const box = await page.locator(PTT).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(ms);
    await page.mouse.up();
    await page.waitForTimeout(500);
  }
  const status = () => text(T('speech-status'));
  const lens = async () => `${await text(T('lens-headline'))} | ${await text(T('lens-reason'))} | ${await text(T('lens-hint'))}`;
  const openSettings = async () => {
    await page.click(T('tab-settings'));
    if (!(await page.isVisible(T('byok')))) await page.click(`${T('settings-explain')} > summary`);
  };
  const saveKey = async (K) => {
    await openSettings();
    await page.selectOption(T('byok-provider'), K.id);
    await page.fill(T('byok-input'), K.key);
    await page.click(T('byok-save'));
    await page.waitForFunction((m) => document.querySelector('[data-testid="byok-saved"]')?.textContent?.endsWith(m), K.mask);
  };
  const switchState = async () => page.getAttribute(T('byok-voice-switch'), 'aria-checked');

  // ---- fresh launch, nothing saved
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(() => new Promise((r) => { const d = indexedDB.deleteDatabase('two-cents'); d.onsuccess = d.onerror = d.onblocked = () => r(); }));
  await page.reload();
  await page.waitForSelector(`${T('phone-root')}[data-load="READY"]`, { timeout: 15000 });
  await page.click(T('onboarding-skip'));
  await page.waitForSelector(`${T('onboarding')}[data-step="plan"]`);
  await page.fill(T('plan-byok-input'), KEYS.openai.key);
  await page.click(T('plan-byok-save'));
  await page.waitForSelector(`${T('phone-root')}[data-first-run="false"]`);
  await openSettings();
  await page.click(T('byok-remove'));
  await page.waitForFunction(() => document.querySelector('[data-testid="byok-saved"]')?.textContent === 'No key saved.');
  await page.click(T('tab-home'));

  // 1. no key
  await hold();
  check('no key: status shows the exact message', (await status()) === NO_KEY, await status());
  check('no key: lens card says voice needs a key', /voice needs a key/i.test(await lens()), await lens());
  check('no key: nothing sent to /v1', stt.length === 0 && other.length === 0);
  await openSettings();
  check('Settings > Voice without a key says to add one', /Voice needs your own API key/.test(await text(T('byok-voice-note'))) && (await page.isHidden(T('byok-voice-switch'))));
  await shot('1-no-key');

  // 2. OpenAI key saved, consent off
  await saveKey(KEYS.openai);
  check('Voice section shows the owner consent sentence for OpenAI', (await text(T('byok-voice-note'))) === CONSENT('OpenAI'), await text(T('byok-voice-note')));
  check('voice switch is off by default (session-only, never persisted)', (await switchState()) === 'false');
  await hold();
  check('key saved, consent off: the consent message names OpenAI, nothing sent', (await status()) === CONSENT_OFF('OpenAI') && stt.length === 0, await status());
  check('consent off: lens says voice is off', /voice is off/i.test(await lens()), await lens());

  // 3. consent on in Settings -> real route (faked)
  await openSettings();
  await page.click(T('byok-voice-switch'));
  check('Settings switch is on', (await switchState()) === 'true');
  check('the Demo consent box follows the same switch', await page.isChecked(T('speech-consent')));
  await hold();
  await page.waitForSelector(`${T('checkout-panel')}[data-decision="NO"]`);
  check('one POST /v1/stt', stt.length === 1, String(stt.length));
  const h = stt[0].headers;
  check('request headers: octet-stream, consent granted, locale en, provider openai, the key', /application\/octet-stream/.test(h['content-type'])
    && h['x-pocketcap-stt-consent'] === 'granted' && h['x-pocketcap-locale'] === 'en' && h['x-user-ai-provider'] === 'openai' && h['x-user-ai-key'] === KEYS.openai.key);
  check('body is raw PCM of whole 16-bit samples within the 15 s cap', stt[0].bytes >= 3200 && stt[0].bytes % 2 === 0 && stt[0].bytes <= 480000, String(stt[0].bytes));
  check('no cookie / authorization header from the page', !h.cookie && !h.authorization);
  check('status shows what was heard and by whom', (await status()) === `Heard by OpenAI: "${PHRASE}"`, await status());
  check('the transcript runs the normal checkout: NO for headphones', /^NO · €150\.00 · Electronics/.test(await text(T('verdict'))), await text(T('verdict')));
  check('the transcript is in the input field', (await page.inputValue(T('transcript-input'))) === PHRASE);
  check('the key reading the purchase went through /v1/interpret (same gate as typed text)', other.includes('interpret'));
  await page.click(`${T('why')} > summary`).catch(() => {});
  check('Why? shows the transcript with the provider', (await text(T('heard-transcript'))) === `Heard by OpenAI: "${PHRASE}"`, await text(T('heard-transcript')));
  check('input-source label says heard with your key, not mock/scripted', /Heard by OpenAI with your key/.test(await text(T('input-source'))) && !/MOCK|scripted/.test(await text(T('input-source'))));
  await page.click(T('tab-home'));
  check('Home "Last answer" also shows what was heard', (await text(T('home-answer-heard'))).includes(`Heard by OpenAI: “${PHRASE}”`), await text(T('home-answer-heard')));
  await shot('3-heard');
  const dom = await page.evaluate(() => document.documentElement.outerHTML);
  check('the key is not in the DOM', !dom.includes('TESTONLY'));

  // (Worker error statuses such as 401 key_rejected are covered in tests/stt.live.test.ts: the strict helper fails on any HTTP >= 400.)

  // 5. Claude: no speech
  const n = stt.length;
  await saveKey(KEYS.claude);
  check('Claude: Settings says voice needs an OpenAI key and hides the switch', (await text(T('byok-voice-note'))) === UNSUPPORTED && (await page.isHidden(T('byok-voice-switch'))));
  await hold();
  check('Claude: hold-to-talk shows the exact message and sends nothing', (await status()) === UNSUPPORTED && stt.length === n, await status());
  await shot('5-claude');

  // 6. OpenRouter
  await saveKey(KEYS.openrouter);
  check('OpenRouter: consent sentence names OpenRouter', (await text(T('byok-voice-note'))) === CONSENT('OpenRouter'), await text(T('byok-voice-note')));
  sttReply = () => ({ status: 200, body: { text: PHRASE, provider: 'openrouter' } });
  await hold();
  await page.waitForFunction(() => /Heard by OpenRouter/.test(document.querySelector('[data-testid="speech-status"]')?.textContent ?? ''));
  check('OpenRouter: the header names openrouter', stt.length === n + 1 && stt.at(-1).headers['x-user-ai-provider'] === 'openrouter' && stt.at(-1).headers['x-user-ai-key'] === KEYS.openrouter.key);

  // 7. Remove key -> voice off again
  await openSettings();
  await page.click(T('byok-remove'));
  await page.waitForFunction(() => document.querySelector('[data-testid="byok-saved"]')?.textContent === 'No key saved.');
  check('Remove key: consent is off again', (await page.isChecked(T('speech-consent'))) === false);
  const m = stt.length;
  await hold();
  check('after Remove: hold-to-talk shows the no-key message and sends nothing', (await status()) === NO_KEY && stt.length === m, await status());
  const html = await page.evaluate(() => document.documentElement.outerHTML + JSON.stringify({ ...localStorage }));
  check('no key anywhere after Remove', !html.includes('TESTONLY') && !html.includes(KEYS.openrouter.key));

  if (failures.length > 0) throw new Error(`${failures.length} stt-live check(s) failed`);
}
