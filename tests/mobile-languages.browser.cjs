// Usage: node tests/mobile-languages.browser.cjs <playwright-core module> [chromium executable or -]
const assert = require("node:assert/strict");
const launchChromium = require("./browser-launch.cjs");
const startFixture = require("./mobile-fixture.cjs");

(async () => {
  const fx = await startFixture();
  try {
    const browser = await launchChromium();
    try {
      const page = await browser.newPage({
        viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce",
      });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      let language = "ja";
      await page.route("**/api/data", route => route.fulfill({
        json: { data: { ui: { language }, daily: {}, projects: [] } },
      }));
      const open = async () => {
        await page.goto(fx.origin + "/m.html");
        await page.waitForFunction(code => document.documentElement.lang === code &&
          document.querySelector("#m-view .m-panel"), language, { timeout: 5000 });
      };
      await open();
      const codes = await page.evaluate(() => Object.keys(UI_LANGUAGES));
      for (const code of codes) {
        if (language !== code) {
          language = code;
          await open();
        }
        const tabs = page.locator(".m-tabs button:not([hidden])");
        const names = await tabs.evaluateAll(buttons =>
          buttons.map(b => b.getAttribute("aria-label") || b.innerText));
        const expected = await page.evaluate(() =>
          ["今日", "タスク", "メモ", "資料", "チャット", "その他"].map(key => tr(key)));
        assert.deepEqual(names, expected, code);
        for (const width of [390, 375, 320]) {
          await page.setViewportSize({ width, height: 844 });
          const clipped = await tabs.locator("span").evaluateAll(labels =>
            labels.filter(s => !s.innerText.trim() || s.scrollWidth > s.clientWidth).map(s => s.innerText));
          assert.deepEqual(clipped, [], `${code} at ${width}px`);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), code);
        }
        await page.locator('.m-tabs [data-tab="more"]').click();
        await page.locator("[data-edit-tabs]").click();
        const rows = page.locator(".m-nav-rows [data-choice]");
        assert.deepEqual(await rows.locator("span").allTextContents(), expected.slice(0, 5), code);
        const down = rows.first().locator('[data-move="1"]');
        assert.equal(await down.getAttribute("aria-label"),
          await page.evaluate(() => tr("{name}を下へ", { name: tr("今日") })), code);
        await down.click();
        assert.equal(await rows.nth(1).getAttribute("data-choice"), "today", code);
        await page.evaluate(() => localStorage.removeItem("m-tab"));
      }
      assert.deepEqual(errors, []);
      console.log(`Mobile tabs checked at three widths in ${codes.length} languages`);
    } finally {
      await browser.close();
    }
  } finally {
    await fx.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
