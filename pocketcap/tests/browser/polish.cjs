const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({ headless: true });
  for (const width of [360, 1280])
    for (const colorScheme of ["light", "dark"]) {
      const p = await b.newPage({
        viewport: { width, height: 900 },
        colorScheme,
      });
      const t = (id) => p.getByTestId(id);
      await p.route("**/health", (r) =>
        r.fulfill({
          json: {
            ok: true,
            hostedAi: "openrouter",
            billing: {
              mode: "test",
              planRequired: true,
              trialDays: 14,
              priceCents: 200,
              currency: "usd",
            },
          },
        }),
      );
      await p.goto(
        "" + (process.env.POLISH_URL || "http://127.0.0.1:4182/") + "#demo",
      );
      await t("onboarding-start").click();
      await t("onboarding-next").click();
      assert.match(await t("ob-payday").inputValue(), /^\d{4}-\d{2}-\d{2}$/);
      const initial = await t("ob-payday").inputValue();
      await t("ob-payday").fill("2027-12-01");
      await t("ob-goal-add").click();
      assert.equal(await t("ob-payday").inputValue(), "2027-12-01");
      await t("onboarding-back").click();
      await t("onboarding-next").click();
      assert.equal(await t("ob-payday").inputValue(), "2027-12-01");
      await t("onboarding-goal-skip").click();
      await t("onboarding-limits-skip").click();
      await t("onboarding-next").click();
      await t("plan-card").waitFor();
      assert.equal(await t("banner").isVisible(), false);
      assert.equal(await p.locator("[data-testid^=ai-]").count(), 0);
      assert.equal(await t("plan-own-card").count(), 1);
      assert.equal(await t("onboarding-heading").innerText(), "Get started");
      assert.equal(await t("plan-card-detail").innerText(), "Cancel anytime.");
      assert.match(await t("plan-card-price").innerText(), /\$2/);
      assert.match(await t("plan-card-test-note").innerText(), /Test mode/);
      assert.equal(
        await t("onboarding-progress").getAttribute("data-total"),
        "5",
      );
      await p.waitForTimeout(400);
      await p.screenshot({
        path: `/tmp/polish-${width}-${colorScheme}-plan.png`,
        fullPage: true,
      });
      await t("onboarding-back").click();
      await t("source-demo").waitFor();
      await t("onboarding-next").click();
      await t("plan-step-own-key").click();
      await t("plan-byok-input").fill("sk-" + "x".repeat(48));
      await t("plan-byok-save").click();
      await t("home-heading").waitFor();
      assert.match(
        await t("home-week-payday").innerText(),
        /^Next payday · \d{1,2} [A-Z][a-z]{2}$/,
      );
      assert.equal(await p.locator(".pc-week-day").count(), 7);
      await t("tab-spending").click();
      await t("month-payday").waitFor();
      assert.match(
        await t("month-payday").innerText(),
        /^Next payday · \d{1,2} [A-Z][a-z]{2}$/,
      );
      await t("month-payday").scrollIntoViewIfNeeded();
      await p.waitForTimeout(300);
      await p.screenshot({
        path: `/tmp/polish-${width}-${colorScheme}-spending.png`,
        fullPage: true,
      });
      console.log(
        "PASS",
        width,
        colorScheme,
        "default",
        initial,
        "edit/back/progress/plan/finish/payday/7-days",
      );
      await p.close();
    }
  await b.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
