// The phone opens on Today in the morning when a plan is waiting, but never takes the screen from someone already using it.
// node tests/mobile-morning.browser.cjs <playwright-core> [chromium|-]
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
const startFixture = require("./mobile-fixture.cjs");

(async () => {
  const fx = await startFixture();
  let browser;
  try {
    const now = new Date(); now.setHours(9, 0, 0, 0);
    const day = now.toLocaleDateString("sv-SE");
    const open = async (act, hash = "") => {
      browser = await launch();   // the single-process Chromium holds one context at a time
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: "ja-JP" });
      page.setDefaultTimeout(12000);
      await page.clock.setFixedTime(now);
      await page.addInitScript(() => { if (!localStorage.getItem("m-tab")) localStorage.setItem("m-tab", "chat"); });
      let release;
      const held = new Promise(resolve => { release = resolve; });
      await page.route("**/api/data*", async route => {
        await held;
        const response = await route.fetch(), data = await response.json();
        (data.data.daily ||= {})[day] = { meta: "", blocks: [{ start: "10:00", end: "11:00", title: "見積もり", raw: "見積もり" }] };
        await route.fulfill({ response, json: data });
      });
      await page.goto(fx.origin + "/m.html" + hash);
      await page.locator(".m-tabs").waitFor();
      await act(page);
      release();
      await page.waitForFunction(() => M.freshD && M.morningSeen);
      const tab = await page.evaluate(() => M.tab);
      await browser.close();
      return tab;
    };
    assert.equal(await open(async () => {}), "today", "a waiting plan opens Today once");
    assert.equal(await open(page => page.locator('.m-tabs [data-tab="more"]').tap()), "more", "a tab chosen while loading stays");
    assert.equal(await open(async () => {}, "#m-settings-push"), "settings", "a link to the settings stays");
    console.log("ok mobile-morning");
  } finally {
    await browser?.close();
    await fx.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
