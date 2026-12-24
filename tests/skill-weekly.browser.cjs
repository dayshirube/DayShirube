// Use code-viewer-server.py --skill-history --chat-agents.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({viewport:{width:1100,height:850},locale:"ja-JP"});
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(10000);
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/claude");
    await page.waitForFunction(() => typeof openSkillGrow === "function");
    await page.evaluate(() => openSkillGrow());
    await page.locator('[data-sh="health"]').click();
    const row = page.locator("[data-sh-row]").filter({hasText:"weekly-review"});
    await row.locator("summary").click();
    assert.equal(await row.locator('[data-sh="trial"]').count(), 0);
    const toggle = row.locator('[data-sh="optimize"]');
    for (const enabled of [true, false]) {
      await toggle.click();
      await page.waitForFunction(on => !SKILL_GROW.busy &&
        SKILL_GROW.health.rows.find(r => r.name === "weekly-review").enabled === on, enabled);
      if (enabled) await page.setViewportSize({width:390, height:800});
      assert.ok(await row.evaluate(r => r.scrollWidth <= r.clientWidth+2));
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode=1; });
