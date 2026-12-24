// Fixture workspace only. No real transcripts or learning notes are involved.
const assert = require("node:assert/strict");
const launchChromium = require("./browser-launch.cjs");

(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1120, height: 860 }, reducedMotion: "reduce" });
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/settings?tab=ai");
    const notes = page.locator("[data-set-pref=auto_learning_notes]");
    const history = page.locator("[data-set-pref=token_coach_history]");
    async function check(a, b) {
      await notes.waitFor({ state: "attached" });
      assert.equal(await notes.isChecked(), a);
      assert.equal(await history.isChecked(), b);
    }
    async function toggle(field) {
      const response = page.waitForResponse(r => r.url().endsWith("/api/settings") && r.request().method() === "POST");
      await field.locator("..").click();
      assert.ok((await response).ok());
      await page.reload();
    }
    await check(false, false);
    await toggle(notes);
    await check(true, false);
    await toggle(history);
    await check(true, true);
    await toggle(notes);
    await check(false, true);
    await toggle(history);
    await check(false, false);
    for (const width of [1120, 390]) {
      await page.setViewportSize({ width, height: 860 });
      const row = history.locator("../..");
      await row.scrollIntoViewIfNeeded();
      assert.ok(await row.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      if (process.env.CONSENT_SHOTS) await row.screenshot({ path: process.env.CONSENT_SHOTS + "/" + width + ".png" });
    }
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
