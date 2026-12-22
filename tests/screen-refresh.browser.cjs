// Refresh: one icon-only button where data must be fetched again, none where the screen reads again by itself.
// node tests/screen-refresh.browser.cjs <playwright-core> - http://127.0.0.1:8976 [folder for screenshots]
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

async function run() {
  const origin = process.argv[4] || "http://127.0.0.1:8976", shots = process.argv[5];
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors = [];
    let reads = 0, release = () => {};
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route((u) => u.pathname === "/api/minutes", (route) => { reads++; return route.fulfill({ json: { minutes: [], pending: [] } }); });
    await page.route((u) => u.pathname === "/api/apps", async (route) => {
      if (route.request().method() === "POST") await new Promise((done) => { release = done; });
      return route.fulfill({ json: { platform: "macos", items: [{ key: "a", name: "Sample", version: "1.0" }], fetched_at: new Date().toISOString() } });
    });
    await page.route((u) => u.pathname === "/api/versions", (route) => route.fulfill({ json: { versions: { fetched_at: new Date().toISOString(), ttl_h: 24, items: {} } } }));

    // The shared button: an icon, a name for the tooltip and screen readers, no words, and it turns while it works.
    await page.goto(origin + "/#/apps");
    const button = page.locator("[data-apps-refresh]");
    await button.waitFor();
    await page.waitForFunction(() => !document.querySelector("[data-apps-refresh]").disabled);
    assert.equal((await button.innerText()).trim(), "");
    assert.ok(await button.getAttribute("aria-label"));
    const box = await button.boundingBox();
    assert.equal(Math.round(box.width), Math.round(box.height));
    if (shots) await page.screenshot({ path: shots + "/apps.png" });
    await button.click();
    await page.locator("[data-apps-refresh][aria-busy=true]").waitFor();
    assert.ok(await button.isDisabled());
    release();
    await page.waitForFunction(() => !document.querySelector("[data-apps-refresh]").disabled);
    for (const [route, selector] of [["launcher", "[data-ver-refresh]"], ["pc", "[data-pc-refresh]"]]) {
      await page.goto(origin + "/#/" + route);
      await page.locator(selector).first().waitFor();
      assert.equal((await page.locator(selector).first().innerText()).trim(), "", route);
      if (shots) await page.screenshot({ path: `${shots}/${route}.png` });
    }

    // Minutes: no button. Read once on the first visit, not again right away, and again when the window comes back later.
    await page.goto(origin + "/#/minutes");
    await page.waitForFunction(() => MIN.data && !MIN.loading);
    assert.equal(await page.locator("[data-min-refresh]").count(), 0);
    if (shots) await page.screenshot({ path: shots + "/minutes.png" });
    const back = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await back();
    await page.waitForTimeout(200);
    assert.equal(reads, 1);
    await page.evaluate(() => { SCREEN_READ_AT.minutes = Date.now() - 60000; });
    await back();
    await page.waitForFunction(() => !MIN.loading);
    assert.equal(reads, 2);
    assert.deepEqual(errors, []);
    console.log("screen-refresh: ok");
  } finally { await browser.close(); }
}
run().catch((e) => { console.error(e); process.exit(1); });
