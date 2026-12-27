// Use tests/code-viewer-server.py. Arguments: Playwright, Chromium, origin, optional screenshot folder.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
const [, , , , origin, out] = process.argv;
async function check(mobile, scheme) {
  const browser = await launch();
  try {
    const page = await browser.newPage({ locale: "ja-JP", isMobile: mobile, hasTouch: mobile,
      colorScheme: scheme, viewport: mobile ? { width: 360, height: 780 } : { width: 1280, height: 820 } });
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));
    page.setDefaultTimeout(5000);
    const el = selector => page.locator(selector).first();
    async function shot(name, selector) {
      if (out) await el(selector).screenshot({ path: out + "/" + name + "-" + scheme + ".png", animations: "disabled" });
    }
    if (mobile) {
      await page.goto(origin + "/m.html");
      await el("[data-tab=memo]").tap();
      await el(".m-memo-ed [contenteditable=true]:visible").fill("Sample");
      for (const width of [320, 350, 360, 365, 375, 390, 430]) {
        await page.setViewportSize({ width, height: 780 });
        const result = await el("[data-memo-save]").evaluate(b => {
          const r = new Range();
          r.selectNodeContents(b);
          return [r.getClientRects().length, b.parentElement.scrollWidth - b.parentElement.clientWidth, b.disabled];
        });
        assert.deepEqual(result, [1, 0, false], String(width));
        if (width === 360) await shot("memo", ".m-fmt");
      }
      await page.setViewportSize({ width: 360, height: 780 });
      await el("[data-tab=more]").tap();
      // The sheet slides up as it opens. A position measured before it stops belongs to another row by the time of the touch.
      const open = async () => {
        await el("[data-edit-tabs]").tap();
        await el(".m-sheet").evaluate(sheet => Promise.all(sheet.getAnimations().map(a => a.finished)));
      };
      await open();
      await shot("tabs", ".m-nav-rows");
      const order = () => page.locator(".m-nav-rows [data-choice]").evaluateAll(rows => rows.slice(0, 5).map(row => row.dataset.choice));
      const initial = await order();
      const session = await page.context().newCDPSession(page);
      async function drag(cancel) {
        const b = await el(".m-nav-grip").boundingBox();
        for (const [type, dy] of [["touchStart", 0], ["touchMove", 46], ["touchMove", 100], [cancel ? "touchCancel" : "touchEnd", null]]) {
          await session.send("Input.dispatchTouchEvent", { type, touchPoints: dy == null ? [] : [{ x: b.x + 17, y: b.y + 20 + dy }] });
        }
        await page.waitForSelector(".moving", { state: "detached" });
      }
      await drag(true);
      assert.deepEqual(await order(), initial);
      await drag(false);
      const moved = [initial[1], initial[2], initial[0], ...initial.slice(3)];
      assert.deepEqual(await order(), moved);
      await el("[data-sheet-close]").tap();
      await page.waitForSelector(".m-nav-rows", { state: "detached" });
      await open();
      assert.deepEqual(await order(), initial);
      await drag(false);
      await el("[data-tab-save]").tap();
      await page.reload();
      await el("[data-tab=more]").tap();
      await open();
      assert.deepEqual(await order(), moved);
    } else {
      await page.addInitScript(() => { localStorage.setItem("focus-tour-off", "1"); localStorage.setItem("focus-edit", "on"); });
      await page.goto(origin + "/#/settings?tab=notify");
      await page.mouse.move(900, 530);
      const sw = el("[data-set-main] .ds-switch");
      await sw.waitFor();
      assert.equal(await sw.evaluate(e => getComputedStyle(e).boxShadow), "none");
      await shot("switch", "[data-set-main] .panel");
      const check = sw.locator("input");
      const before = await check.isChecked();
      for (const expected of [!before, before]) {
        const saved = page.waitForResponse(r => r.url().endsWith("/api/settings") && r.request().method() === "POST");
        await sw.click();
        assert.ok((await saved).ok());
        await page.waitForFunction(() => !SETTINGS.saving);
        assert.equal(await check.isChecked(), expected);
      }
      await page.goto(origin + "/#/settings?tab=general");
      await shot("time", "[data-set-profile]");
      await el(".set-period").waitFor();
      await page.evaluate(() => { window.dlgResult = taskDlg(); });
      const due = el(".task-due input"), button = el(".task-due button");
      await el('dialog [name=title]').fill("Sample");
      await due.fill("2028-01-31");
      await due.blur();
      await button.click();
      await el(".ds-field-menu [data-step='1']").click();
      await shot("calendar", ".ds-field-menu");
      await el('.ds-date-days [data-date="2028-02-29"]').click();
      assert.equal(await due.inputValue(), "2028-02-29");
      await button.click();
      await shot("selected", ".ds-field-menu");
      await page.keyboard.press("Escape");
      await page.waitForSelector(".ds-field-menu", { state: "detached" });
      assert.equal(await due.inputValue(), "2028-02-29");
      await button.click();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("Enter");
      assert.equal(await due.inputValue(), "2028-03-01");
      await button.click();
      await el('.ds-field-menu [data-date=""]').click();
      assert.equal(await due.inputValue(), "");
      await el('[data-ds-step="1"]').click();
      await shot("terms", ".task-terms");
      await el('dialog button[value=ok]').click();
      const v = await page.evaluate(() => window.dlgResult);
      assert.equal(v.due, null);
      assert.equal(v.estimate_h, 0.25);
    }
    assert.deepEqual(errors, []);
    console.log("OK", mobile ? "mobile" : "desktop", scheme);
  } finally { await browser.close(); }
}
(async () => {
  for (const mobile of [false, true]) for (const scheme of ["light", "dark"]) await check(mobile, scheme);
})().catch(err => { console.error(err); process.exitCode = 1; });
