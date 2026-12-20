// Usage: node tests/pack-loading-sweep.browser.cjs <playwright-core> <test Chromium or -> [screenshot dir or -] [folder of other packs, as in a workspace]
// Every pack that waits for something shows a loading shape, and gives way to its content or to an explanation.
// FAIL=1 refuses every answer instead (the shape must not stay). SCHEME=dark checks the dark look.
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const launch = require("./browser-launch.cjs"), startFixture = require("./mobile-fixture.cjs");

const STANDARD = ["attendance", "body-make", "document-organizer", "english", "passwords", "reading-log", "slide-deck", "travel-planner", "wardrobe"];

(async () => {
  const shots = process.argv[4] && process.argv[4] !== "-" ? process.argv[4] : "", folder = process.argv[5];
  // A pack with a screen of its own that reads something first (themes and packs without a shape are left out)
  const others = folder ? fs.readdirSync(folder).filter((id) => fs.existsSync(path.join(folder, id, "index.html"))
    && fs.readdirSync(path.join(folder, id)).some((f) => /\.(js|html)$/.test(f) && fs.readFileSync(path.join(folder, id, f), "utf8").includes("DSUI.loading")
      || /\.(js|html)$/.test(f) && fs.readFileSync(path.join(folder, id, f), "utf8").includes("DSUI?.loading"))) : [];
  const fx = await startFixture({ packs: Object.fromEntries(others.map((id) => [id, path.join(folder, id)])) });
  const names = folder ? others : STANDARD, wrong = [];
  let browser;
  try {
    if (!folder) fs.writeFileSync(path.join(fx.ws, "data/packs.yaml"), JSON.stringify({ installed_official: STANDARD, enabled: STANDARD, catalogs: [] }));
    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, locale: "ja-JP", colorScheme: process.env.SCHEME || "light" });
    page.setDefaultTimeout(9000);
    let errors = []; page.on("pageerror", (e) => errors.push((e.stack || e.message).slice(0, 300)));
    await page.addInitScript(() => { try { localStorage.setItem("focus-tour-off", "1"); } catch {} });
    let gates = [], hold = false;
    const open = () => { hold = false; for (const go of gates) go(); gates = []; };
    await page.route(/\/api\/(?!ui|data|status|health|chat|update)/, async (route) => {
      if (hold) await new Promise((go) => gates.push(go));
      await (process.env.FAIL ? route.fulfill({ status: 500, json: { error: "fixture failure" } }) : route.continue()).catch(() => {});
    });
    for (const name of names) {
      open(); errors = [];
      await page.goto("about:blank"); hold = true;
      await page.goto(`${fx.origin}/#/${name}`, { waitUntil: "domcontentloaded" });
      const scope = folder ? page.frameLocator(`iframe[data-pack-frame='${name}']`) : page.locator("#view");
      const shape = scope.locator(".skel").first();
      try {
        await shape.waitFor();
        await shape.evaluate((el) => new Promise((done) => { const look = () => getComputedStyle(el).opacity === "1" ? done() : requestAnimationFrame(look); look(); }));
        const kind = await shape.getAttribute("data-skel"), box = await shape.boundingBox();
        assert.ok(box.width > 150 && box.height > 40, "the shape has a size");
        if (shots) await page.screenshot({ path: path.join(shots, `${name}-wait.png`) });
        const first = await shape.elementHandle();
        open();
        // A screen may go on to wait for its next part, with another shape
        await first.evaluate((el) => new Promise((done, stop) => { const end = Date.now() + 8000;
          const look = () => !el.isConnected ? done() : Date.now() > end ? stop(Error("the first shape stays")) : setTimeout(look, 50); look(); }));
        await page.waitForTimeout(500);
        const text = (await (folder ? scope.locator("body") : scope).innerText()).trim();
        assert.ok(text.length > 5, "something takes its place");
        if (!process.env.FAIL) assert.deepEqual(errors, []);   // some packs stop on purpose after explaining
        if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, `${name}-done.png`) }); }
        console.log(`ok ${name} (${kind})`);
      } catch (e) { wrong.push(name); console.log(`NG ${name}: ${e.message.split("\n").slice(0, 6).join(" ")} ${errors.join(" | ")}`); if (shots) await page.screenshot({ path: path.join(shots, `${name}-ng.png`) }); }
    }
    assert.deepEqual(wrong, []);
  } finally { await browser?.close(); await fx.close(); }
})().catch((e) => { console.error(e.message.slice(0, 400)); process.exitCode = 1; });
