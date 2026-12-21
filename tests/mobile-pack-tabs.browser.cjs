// node tests/mobile-pack-tabs.browser.cjs <playwright-core> - <career パックのフォルダ>
//   career パックを入れた使い捨てのワークスペースを作って試す（パックの data/ は写さない）。
// node tests/mobile-pack-tabs.browser.cjs <playwright-core> - <試験用 m.html のURL> [試験端末の Cookie 値を入れたファイル]
//   既存のサーバーで試す。そのワークスペースで career パックを有効にしておく。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const launch = require("./browser-launch.cjs");
const startFixture = require("./mobile-fixture.cjs");

async function run() {
  if (!process.argv[4]) throw Error("career パックのフォルダか、試験用 m.html の URL を渡してください");
  const fixture = /^https?:/.test(process.argv[4]) ? null : await startFixture({ packs: { career: process.argv[4] } });
  const url = new URL(fixture ? fixture.origin + "/m.html" : process.argv[4]);
  const browser = await launch().catch(async (error) => { await fixture?.close(); throw error; });
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
      colorScheme: process.env.BRIDGE_TEST_COLOR_SCHEME || "light",
    });
    page.setDefaultTimeout(12000);
    if (process.argv[5]) {
      await page.context().addCookies([{ name: "bridge_device", value: fs.readFileSync(process.argv[5], "utf8").trim(),
        url: url.origin, httpOnly: true, sameSite: "Lax" }]);
    }
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const tab = key => page.locator(`.m-tabs [data-tab="${key}"]`);
    const order = () => page.locator(".m-tabs [data-tab]:visible").evaluateAll(buttons => buttons.map(button => button.dataset.tab));
    const choice = key => page.locator(`.m-nav-rows [data-choice="${key}"]`);
    await page.goto(url.href);
    await tab("more").tap();
    assert.deepEqual(await order(), ["today", "tasks", "memo", "docs", "chat", "more"]);
    const career = "pack:career:career";
    await page.getByRole("button", { name: "キャリア", exact: true }).waitFor();
    await page.getByRole("button", { name: "下タブを編集" }).tap();
    assert.equal(await choice(career).locator("[data-toggle-tab]").isDisabled(), true);
    await choice("memo").locator("[data-toggle-tab]").tap();
    await choice(career).locator("[data-toggle-tab]").tap();
    await choice(career).locator('[data-move="-1"]').tap();
    await page.getByRole("button", { name: "保存", exact: true }).tap();
    assert.deepEqual(await order(), ["today", "tasks", "docs", career, "chat", "more"]);
    await page.getByRole("button", { name: "メモ", exact: true }).tap();
    await page.locator("#m-memo-title").waitFor();
    await tab(career).tap();
    const frame = page.frameLocator("iframe.m-pack-frame");
    const button = name => frame.getByRole("button", { name, exact: true });
    await frame.getByRole("tab", { name: "年表・意欲", exact: true }).tap();
    await button("経験を追加").tap();
    await frame.locator("#month").fill("2026-01");
    const name = "スマホで入力した経験 " + Date.now();
    await frame.locator("#title").fill(name);
    await button("保存").tap();
    await frame.locator("#editor").waitFor({ state: "hidden" });

    const point = frame.locator(`#plot [aria-label="2026年1月 ${name}"]`);
    const circle = point.locator("circle");
    const cdp = await page.context().newCDPSession(page);
    async function swipe(element, distance) {
      await element.scrollIntoViewIfNeeded();
      const box = await element.boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (const fraction of [.25, .5, .8, 1]) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + distance * fraction }] });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    async function drag(distance) {
      const [response] = await Promise.all([
        page.waitForResponse(response => response.url().endsWith("/api/mobile-pack-store") &&
          response.request().postDataJSON()?.action === "set" && response.ok()),
        swipe(circle, distance),
      ]);
      const data = await response.json();
      return data.value.events.find(event => event.title === name).score;
    }
    const upper = await drag(-40);
    assert.equal(upper, 4.5);
    const score = await drag(32);
    assert.equal(score, 3.5);
    const heading = frame.getByRole("heading", { name: "モチベーショングラフ" });
    const framePage = page.frames().find(item => item.url().includes("/pack-frame/career/"));
    await heading.scrollIntoViewIfNeeded();
    const before = await framePage.evaluate(() => window.scrollY);
    await swipe(heading, -120);
    await framePage.waitForFunction(previous => window.scrollY > previous, before);
    await page.reload();
    await tab(career).waitFor();
    assert.deepEqual(await order(), ["today", "tasks", "docs", career, "chat", "more"]);
    await frame.getByRole("tab", { name: "年表・意欲", exact: true }).tap();
    await frame.locator(`#plot [aria-label="2026年1月 ${name}"][aria-valuenow="${score}"]`).waitFor();
    await tab("more").tap();
    await page.getByRole("button", { name: "下タブを編集" }).tap();
    await page.getByRole("button", { name: "初期設定に戻す" }).tap();
    await page.getByRole("button", { name: "キャンセル" }).tap();
    assert.deepEqual(await order(), ["today", "tasks", "docs", career, "chat", "more"]);
    await page.getByRole("button", { name: "下タブを編集" }).tap();
    await page.getByRole("button", { name: "初期設定に戻す" }).tap();
    await page.getByRole("button", { name: "保存", exact: true }).tap();
    assert.deepEqual(await order(), ["today", "tasks", "memo", "docs", "chat", "more"]);
    assert.deepEqual(errors, []);
    console.log(`ok mobile pack tabs and touch drag (${score})`);
  } finally {
    await browser.close();
    await fixture?.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
