// Usage: node tests/mobile-wait.browser.cjs <playwright-core> <test Chromium or -> [screenshot dir]
// Phone: a press answered late shows "Saving…" or "Loading…" above the tabs (loadingWait), in the app's screens and in a pack's frame.
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const launch = require("./browser-launch.cjs"), startFixture = require("./mobile-fixture.cjs");

(async () => {
  const shots = process.argv[4], dir = fs.mkdtempSync(path.join(os.tmpdir(), "mobile-wait-")), pack = path.join(dir, "wait-probe");
  fs.mkdirSync(pack);
  fs.writeFileSync(path.join(pack, "index.html"), `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/pack-ui.css"><script src="/pack-sdk.js"></script><script src="/pack-ui.js"></script>
<button id="save" class="ds-btn">Save</button><script>save.onclick = () => DayShirube.call("store.set", { value: { n: 1 }, expected: null });</script>`);
  fs.writeFileSync(path.join(pack, "pack.yaml"), "id: wait-probe\nname: Wait probe\ndescription: test\nversion: \"0.1.0\"\nscreens:\n  - {route: wait-probe, title: Wait probe, file: index.html, group: work}\npermissions: [records]\n");
  const fx = await startFixture({ packs: { "wait-probe": pack } });
  let browser;
  try {
    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "ja-JP", colorScheme: process.env.SCHEME || "light" });
    page.setDefaultTimeout(10000);
    const errors = []; page.on("pageerror", (e) => errors.push(e.message));
    // The answers wait until the test lets them go: with a fixed delay, a busy machine looked for the mark after it had gone.
    let gate = null, release = () => {};
    const hold = () => { gate = new Promise((open) => { release = () => { gate = null; open(); }; }); };
    await page.route(/\/api\/((mobile-)?pack-store|status|chat)/, async (route) => {
      await gate;
      await (/api\/status/.test(route.request().url()) ? route.fulfill({ status: 500, json: { error: "fixture" } }) : route.continue()).catch(() => {});
    });
    await page.goto(`${fx.origin}/m.html`); await page.locator('.m-tabs [data-tab="tasks"]').click(); await page.waitForTimeout(500);
    const mark = page.locator("body > .wait-mark");
    const press = (selector, url, body) => page.evaluate(([s, u, b]) => { document.querySelector(s).dispatchEvent(new Event("change", { bubbles: true })); api(u, b).catch(() => {}); }, [selector, url, body]);

    hold();
    await press("#m-view", "/api/status", { id: "X-1", status: "done" });
    await mark.getByText("保存中…").waitFor();
    const at = await page.evaluate(() => ({ mark: document.querySelector(".wait-mark").getBoundingClientRect().bottom, tabs: document.querySelector(".m-tabs").getBoundingClientRect().top }));
    assert.ok(at.mark <= at.tabs, JSON.stringify(at));
    if (shots) await page.screenshot({ path: path.join(shots, "mobile-wait-task.png") });
    release();
    await mark.waitFor({ state: "detached" });

    // The chat, and a press on the tabs, stay as they were
    await page.waitForTimeout(400);
    hold();
    await press("#m-view", "/api/chat"); await page.waitForTimeout(900); assert.equal(await mark.count(), 0, "the chat has its own marks");
    release();
    await page.waitForTimeout(400);
    hold();
    await press(".m-tabs", "/api/status", {}); await page.waitForTimeout(900); assert.equal(await mark.count(), 0, "a press outside the screen");
    release();
    await page.waitForTimeout(400);

    // A pack's frame
    await page.evaluate(() => { mSwitchTab("pack:wait-probe:wait-probe"); });
    const frame = page.frameLocator("iframe.m-pack-frame");
    await frame.locator("#save").waitFor();
    hold();
    await frame.locator("#save").click();
    await frame.locator(".wait-mark").getByText("保存中…").waitFor();
    if (shots) await page.screenshot({ path: path.join(shots, "mobile-wait-pack.png") });
    release();
    await frame.locator(".wait-mark").waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
    console.log("mobile-wait: ok");
  } finally { await browser?.close(); await fx.close(); fs.rmSync(dir, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
