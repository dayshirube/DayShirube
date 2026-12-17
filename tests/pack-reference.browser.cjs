// A web link pressed inside a pack: the address is shown first, and one clear button opens the page (PC and mobile).
// node tests/pack-reference.browser.cjs <playwright-core> - [chromium|webkit] [folder for pictures]
const assert = require("node:assert/strict");
const path = require("node:path");
const launch = require("./browser-launch.cjs");
const startFixture = require("./mobile-fixture.cjs");
const TARGET = "https://example.org/papers/a%20long%20name.pdf?x=1&y=2#page=3";

(async () => {
  const fx = await startFixture({ packs: { "hello-pack": path.join(__dirname, "fixtures/hello-pack") } });
  let browser;
  try {
    const errors = [], shots = process.argv[5];
    const open = async (options, url, selector) => {
      await browser?.close();   // the single-process Chromium cannot hold a second context after a popup
      browser = process.argv[4] === "webkit" ? await require(process.argv[2]).webkit.launch() : await launch();
      const context = await browser.newContext({ locale: "ja-JP", reducedMotion: "reduce", ...options });
      await context.route((u) => u.host === "example.org", (r) => r.fulfill({ contentType: "text/html", body: "<h1>outside</h1>" }));
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(fx.origin + url);
      return { page, frame: page.frameLocator(selector) };
    };
    const addLink = (frame) => frame.locator("body").evaluate((body, target) => {
      const b = document.createElement("button");
      b.id = "ref"; b.textContent = "source"; body.prepend(b);
      b.onclick = () => DayShirube.call("ui.openReference", { target }).catch((e) => { b.textContent = "NG " + e.message; });
    }, TARGET);

    const pc = await open({ viewport: { width: 1280, height: 860 } }, "/#/hello", 'iframe[data-pack-frame="hello-pack"]');
    await pc.frame.locator("#store").filter({ hasText: /store:/ }).waitFor();
    await addLink(pc.frame);
    for (const key of ["click", "Enter"]) {
      await pc.frame.locator("#ref").click();
      const card = pc.page.locator("#drawer .pk-weblink"), link = card.locator("a.btn.primary");
      await link.waitFor();
      assert.equal(await card.locator("h2").innerText(), "example.org");
      assert.equal(await card.locator("p").innerText(), TARGET, "the whole address is shown before anything opens");
      assert.equal(pc.page.context().pages().length, 1, "nothing opens before the person agrees");
      await pc.page.waitForTimeout(150);   // the drawer moves the focus shortly after it opens
      assert.equal(await link.evaluate((a) => a === document.activeElement), true, "Enter opens the page");
      if (shots) await pc.page.screenshot({ path: path.join(shots, "pack-reference-pc.png") });
      const [popup] = await Promise.all([pc.page.waitForEvent("popup"), key === "click" ? link.click() : pc.page.keyboard.press("Enter")]);
      assert.equal(popup.url(), TARGET);
      await popup.close();
      await pc.page.waitForFunction(() => !document.querySelector("#drawer").classList.contains("open"));
    }

    const phone = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, ...(process.argv[4] === "webkit" ? {} : { isMobile: true }) }, "/m.html", ".m-pack-frame");
    await phone.page.locator('.m-tabs [data-tab="more"]').tap();
    await phone.page.getByRole("button", { name: "あいさつ", exact: true }).tap();
    await phone.frame.locator("#store").filter({ hasText: /store:/ }).waitFor();
    await addLink(phone.frame);
    await phone.frame.locator("#ref").tap();
    const button = phone.page.locator(".m-weblink a.m-btn");
    await button.waitFor();
    assert.equal(await phone.page.locator(".m-weblink p").innerText(), TARGET);
    await phone.page.waitForTimeout(400);
    if (shots) await phone.page.screenshot({ path: path.join(shots, "pack-reference-phone.png") });
    const [popup] = await Promise.all([phone.page.waitForEvent("popup"), button.tap()]);
    assert.equal(popup.url(), TARGET);
    assert.ok(await phone.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    console.log("pack-reference ok");
  } finally { await browser?.close(); await fx.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
