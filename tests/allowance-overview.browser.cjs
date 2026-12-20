// Run against the code viewer fixture. Use real fixture data when seeded.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(9000);
    if (!process.env.SEEDED) await page.route(url => url.searchParams.has("allowances"), async route => {
      const data = {};
      const at = Date.now() / 1000;
      data.rows = [{ name: "Claude Code", period: "5h", at, left: 100, reset: at+7200, points: [[at-60,24],[at-20,0],[at,100]] }];
      data.rows.push({ name: "Codex", period: "7d", at, left: 90, reset: at+3600,
        forecast: { start: at-3600, initial: 100, left: 80 }, points: [[at-3600,100],[at-1800,95],[at,90]] });
      await route.fulfill({ json: data });
    });
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/claude?tab=usage");
    const panel = page.locator("#ai-allowances");
    await panel.waitFor();
    assert.match(await panel.innerText(), /24% → 0% → 100%/);
    assert.match(await panel.innerText(), /≈80%/);
    assert.match(await panel.innerText(), /リセット予定/);
    for (const width of [1280,390]) {
      await page.setViewportSize({ width, height: 900 });
      await panel.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
      assert(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      if (process.argv[5]) await panel.screenshot({path: process.argv[5] + "/" + width + ".png"});
    }
    await panel.locator("summary").filter({hasText:"≈80%"}).click();
    assert.match(await panel.innerText(), /このペース/);
    await panel.locator("summary").filter({hasText:"24%"}).click();
    assert(await panel.locator("details[open]").count());
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(e => {console.error(e); process.exitCode = 1;});
