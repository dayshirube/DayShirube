// node tests/reading-activity.browser.cjs <playwright-core> <テスト専用 Chromium または ->
// 日付を固定し、夏時間をまたぐ8週の境界・同じ日の複数の記録・グラフからの移動を検証する。
const assert = require("node:assert/strict");
const path = require("node:path");
const launchChromium = require("./browser-launch.cjs");

(async () => {
  const browser = await launchChromium();
  try {
    const app = path.resolve(__dirname, "..");
    const page = await browser.newPage({viewport: {width: 1050, height: 850}, timezoneId: "America/New_York"});
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("http://reading.test/", route => route.fulfill({contentType: "text/html",
      body: '<meta charset="utf-8"><main class="rl-app rl-main"></main>'}));
    await page.goto("http://reading.test/");
    await page.evaluate(() => { window.TASK_DATA = {ui: {language: "ja"}}; });
    for (const file of ["app/js/locales/en.js", "app/js/core/i18n.js", "app/js/core/icons.js", "app/js/core/base.js",
      "app/pack-ui.js", "app/js/core/ui-host.js", "packs/reading-log/reading-ui.js", "packs/reading-log/activity.js"]) {
      await page.addScriptTag({path: path.join(app, file)});
    }
    for (const file of ["app/styles.css", "app/ui-parts.css", "packs/reading-log/reading.css", "packs/reading-log/activity.css"]) {
      await page.addStyleTag({path: path.join(app, file)});
    }
    await page.evaluate(() => {
      ReadingUI.today = () => "2025-03-10";
      const session = (date, note = "", page = null) => ({date, note, page, next: ""});
      window.library = {books: [
        {id: "one", title: "季節の手帳", author: "", color: "pine", sessions: [
          session("2025-01-19", "ひとつ前の8週間"), session("2025-01-20"),
          session("2025-03-09", "夏時間が始まった"), session("2025-03-10", "今日のひと言", 30), session("2025-03-10")]},
        {id: "two", title: "二冊目", author: "", color: "ochre", sessions: [session("2025-03-10", "もう一冊から")]},
      ]};
      window.showActivity = state => {
        const main = document.querySelector("main");
        main.innerHTML = ReadingActivity.render(state);
        ReadingActivity.bind(main, state, {openBook: id => { window.lastOpened = id; }});
      };
      showActivity({books: []});
    });
    const previous = page.locator('[data-rl-ac-period="previous"]');
    const next = page.locator('[data-rl-ac-period="next"]');
    const current = page.locator('[data-rl-ac-week="2025-03-10"]');
    const details = page.locator("#rl-ac-week-details"), stats = page.locator(".rl-ac-metrics dd");
    assert.deepEqual(await stats.allTextContents(), ["0 日", "0 冊", "0 件のメモ"]);
    assert.equal(await previous.isDisabled(), true);
    assert.equal(await next.isDisabled(), true);
    await page.evaluate(() => showActivity(library));
    assert.deepEqual(await stats.allTextContents(), ["3 日", "2 冊", "3 件のメモ"]);
    assert.equal(await page.locator("[data-rl-ac-week]").count(), 8);
    assert.equal(await current.getAttribute("aria-pressed"), "true");
    assert.equal(await details.locator("time").count(), 1);
    assert.equal(await details.locator("[data-rl-ac-book]").count(), 3);
    await details.locator('[data-rl-ac-book="two"]').click();
    assert.equal(await page.evaluate(() => window.lastOpened), "two");
    await current.focus();
    await current.press("ArrowLeft");
    assert.equal(await details.locator("time").getAttribute("datetime"), "2025-03-09");
    await previous.click();
    assert.deepEqual(await stats.allTextContents(), ["1 日", "1 冊", "1 件のメモ"]);
    assert.equal(await previous.isDisabled(), true);
    assert.equal(await details.locator("time").getAttribute("datetime"), "2025-01-19");
    await next.click();
    await page.locator('[data-rl-ac-week="2025-01-20"]').click();
    assert.equal(await details.locator("time").getAttribute("datetime"), "2025-01-20");
    assert.equal(await details.getByText("読書日のみの記録").count(), 1);
    await page.evaluate(() => { setUiLanguage("en"); showActivity(library); });
    assert.equal(await page.getByText("Reading days by week").count(), 1);
    assert.deepEqual(await stats.allTextContents(), ["3 days", "2 books", "3 notes"]);
    for (const width of [320, 390, 1150]) {
      await page.setViewportSize({width, height: 850});
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
    assert.deepEqual(errors, []);
    console.log("Reading activity: distinct days, DST and period boundaries, notes, keyboard, languages, responsive layout OK");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
