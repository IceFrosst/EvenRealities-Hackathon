import assert from 'node:assert/strict';
export async function run({ page }) {
  let calls = [];
  await page.route('**/health', route => route.fulfill({ json: { ok: true, chat: true } }));
  await page.route('**/v1/chat', async route => {
    const body = route.request().postDataJSON();
    assert.equal(route.request().headers()['x-user-ai-provider'], 'openai');
    calls.push(body);
    await route.fulfill({ json: { version: 1, provider: body.provider, advisoryOnly: true, text: '<b>Informational answer</b>' } });
  });
  await page.route('**/v1/billing/**', route => route.fulfill({ status: 503, json: { error: 'unavailable' } }));
  await page.goto(new URL('/#/app', page.url()).href);
  await page.getByTestId('phone-root').waitFor();
  await page.getByTestId('onboarding-skip').click();
  await page.getByTestId('plan-byok-input').fill('sk-TESTONLY0123456789abcdefWXYZ');
  await page.getByTestId('plan-byok-save').click();
  await page.locator('[data-testid="phone-root"][data-first-run="false"]').waitFor();
  const t = id => page.getByTestId(id);
  await t('tab-chat').click();
  assert.equal(await t('chat-note').isChecked(), false);
  await t('chat-deny').click(); assert.equal(calls.length, 0);
  await t('tab-chat').click(); await t('chat-allow').click();
  await t('chat-question').fill('What is missing?'); await t('chat-send').click(); assert.equal(calls.length, 0); await t('chat-review').click(); assert.match(await t('chat-context-review').textContent(), /No connected data/); await t('chat-send').click();
  await page.getByText('<b>Informational answer</b>', { exact: true }).waitFor();
  assert.equal(calls.length, 1);
  await t('chat-send').click(); assert.equal(calls.length, 1);
  assert.equal(calls[0].provider, 'openai');
  assert.equal(calls[0].context.note, ''); assert.equal(calls[0].context.coverage.source, 'live');
  assert.deepEqual(calls[0].context.balances, { balanceMinor: null, cashMinor: null });
  for (const key of ['spending', 'goals', 'bills', 'limits']) assert.deepEqual(calls[0].context[key], []);
  assert.equal(calls[0].context.payday, null);
  assert.equal(calls[0].context.coverage.missing.length, 8);

  assert.equal('messages' in calls[0], false);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  });
  assert.equal(await t('chat-question').count(), 0);
  await t('chat-allow').click();
  assert.equal(await page.getByText('<b>Informational answer</b>', { exact: true }).count(), 0);
  await t('chat-revoke').click(); assert.equal(await t('chat-question').count(), 0); assert.equal(calls.length, 1);
  for (const theme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `out/chat-${page.viewportSize().width}-${theme}.png`, fullPage: true });
  }

}
