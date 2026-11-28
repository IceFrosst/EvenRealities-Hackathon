import assert from 'node:assert/strict';

export async function run({ page }) {
  const t = (id) => page.getByTestId(id);
  await page.route('**/health', (route) => route.fulfill({ json: { ok: true } }));
  await page.route('**/v1/explain', (route) => route.fulfill({ json: { schemaVersion: '1', provider: 'openai', locale: 'en', source: 'provider', explanationText: 'That fits within your safe spend.' } }));
  await page.goto(new URL('/#/app', page.url()).href);
  await t('onboarding-start').click();
  await t('onboarding-next').click(); // Currency.
  await t('onboarding-goal-skip').click();
  const initial = 'Take the bus more often.';
  await t('ob-spending-note').fill(initial);
  await t('onboarding-next').click(); // Preferences.
  await t('onboarding-next').click(); // Sample source.
  await t('onboarding-finish').click(); // Glasses tip.
  await t('plan-byok-input').fill('sk-test-1234567890abcdef1234567890');
  await t('plan-byok-save').click();
  await t('home-safe').waitFor();
  const sidebar = async () => {
    await t('tab-settings').click();
    await t('settings-spending-note').locator('summary').click();
  };
  await sidebar();
  assert.equal(await t('settings-spending-note-input').inputValue(), initial);
  const text = 'Cook at home on weekdays.';
  await t('settings-spending-note-input').fill(text);
  await t('settings-spending-note-save').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="settings-spending-note-status"]')?.textContent === 'Note saved.');
  assert.equal(await t('settings-spending-note-input').inputValue(), text);
  assert.equal(await page.evaluate((note) => Object.values(localStorage).some((value) => value.includes(note)), text), false);
  await page.reload();
  await sidebar();
  assert.equal(await t('settings-spending-note-input').inputValue(), text);
  await t('settings-spending-note-remove').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="settings-spending-note-status"]')?.textContent === 'Note removed.');
  await page.reload();
  await sidebar();
  assert.equal(await t('settings-spending-note-input').inputValue(), '');
  console.log('PASS spending note saves encrypted, survives reload, and can be removed');
}
