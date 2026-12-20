// node tests/startup-screen.browser.cjs <playwright-core> <test Chromium or -> [origin]
// Run against tests/code-viewer-server.py. A fresh start shows the mark, a reload the shape of the screen; both give way to the first screen.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const origin = process.argv[4] || "http://127.0.0.1:8976", browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: "ja-JP" }), errors = [];
    page.setDefaultTimeout(20000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => { try { localStorage.setItem("focus-tour-off", "1"); } catch {} });
    let open; const gate = () => { const wait = new Promise((done) => { open = done; }); return wait; };
    let wait = gate();
    await page.route("**/js/core/boot.js*", async (route) => { await wait; await route.continue().catch(() => {}); });
    const mark = page.locator("#startup"), shown = () => page.waitForFunction(() => getComputedStyle(document.getElementById("startup")).opacity === "1");
    const ready = async () => { open(); await page.locator('#view[data-route="docs"]').waitFor(); await mark.waitFor({ state: "detached" }); await page.waitForFunction(() => !document.querySelector(".skel-ghost")); };

    await page.goto(origin + "/#/docs", { waitUntil: "commit" });
    await mark.waitFor(); await shown();
    assert.equal(await page.locator("#view .skel").count(), 0);
    assert.equal(await page.locator(".startup-say").textContent(), "起動しています…");
    await page.waitForFunction(() => getComputedStyle(document.querySelector(".st-node:last-of-type")).opacity === "1");
    assert.ok(await mark.evaluate((el) => getComputedStyle(el).pointerEvents === "none"));
    await ready();

    wait = gate();
    await page.reload({ waitUntil: "commit" });
    await page.locator('#view .skel[data-skel="docs"]').waitFor();
    await page.evaluate(() => {   // the shape drawn by the screen itself takes over without a blink
      window.dips = 0; let last = 0;
      const look = () => { const el = document.querySelector('#view .skel[data-skel="docs"]'), now = el ? +getComputedStyle(el).opacity : 0; if (el && now < last - .05) window.dips++; last = now; requestAnimationFrame(look); };
      look();
    });
    await page.waitForFunction(() => getComputedStyle(document.querySelector("#view .skel")).opacity === "1");
    assert.equal(await mark.isVisible(), false);
    await ready();
    assert.equal(await page.evaluate(() => window.dips), 0);
    assert.deepEqual(errors, []);
    console.log("startup-screen: ok");
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
