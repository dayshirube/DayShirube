// Exercise the actual local inspection endpoint in an isolated workspace.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({viewport:{width:1100,height:850},locale:"ja-JP"});
    const errors = [];
    page.on("pageerror", e=>errors.push(e.message));
    page.setDefaultTimeout(10000);
    const origin = process.argv[4] || "http://127.0.0.1:8976";
    await page.goto(origin + "/#/claude");
    await page.waitForFunction(()=>typeof openSkillGrow === "function");
    await page.evaluate(()=>openSkillGrow());
    await page.locator('[data-sh="health"]').click();
    await page.locator('[data-sh-row]').first().waitFor();
    assert.match(await page.locator("[data-sh-panel]").innerText(), /setup/);
    const panel = page.locator("[data-sh-panel]");
    await panel.locator("details").first().locator("summary").click();
    await panel.locator('[data-sh="conversation"]').click();
    await page.waitForFunction(()=>SKILL_GROW.health?.conversation && !SKILL_GROW.busy);
    await page.setViewportSize({width:390,height:800});
    await panel.locator("details").first().locator("summary").click();
    await panel.locator('[data-sh="conversation"]').click();
    await page.waitForFunction(()=>!SKILL_GROW.health.conversation && !SKILL_GROW.busy);
    assert.ok(await panel.evaluate(e=>e.scrollWidth<=e.clientWidth+2));
    await panel.locator('[data-sh="close"]').click();
    assert.equal(await panel.count(), 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e); process.exitCode=1; });
