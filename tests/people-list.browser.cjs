// Member list filters and shortcuts. Fixture: tests/code-viewer-server.py --people --chat-agents
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
const origin = process.argv[4] || "http://127.0.0.1:8976";

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", err => errors.push(err.stack || err.message));
    page.setDefaultTimeout(8000);
    await page.addInitScript(() => {
      localStorage.setItem("focus-tour-off", "1");
      localStorage.setItem("focus-edit", "on");
    });
    await page.goto(origin + "/#/people");
    const cards = page.locator(".person-card");
    const card = name => page.locator(`.person-card[data-person="${name}"]`);
    const filter = key => page.locator(`.pc-focus [data-ppl-focus="${key}"]`);
    const count = async (key, n) => assert.equal(await filter(key).locator("span").innerText(), String(n));
    const ok = () => page.locator("dialog[open] button[value=ok]").click();
    const shot = async name => {
      await page.mouse.move(600, 820);
      if (process.env.SHOTS) {
        await page.locator("#toast.show").waitFor({state:"hidden"});
      await page.waitForTimeout(350);
        await page.screenshot({ path: process.env.SHOTS + "/members-" + name + ".png" });
      }
    };
    await card("田中さん").waitFor();
    await count("all", 3);
    await count("soon", 1);
    await count("wait", 1);
    await card("田中さん").locator("[data-quick-topic]").click();
    await page.locator("dialog[open] textarea").fill("来期の予算枠は決まった？");
    await ok();
    await card("田中さん").locator(".pc-line.topic").waitFor();
    assert.equal(await page.locator("#drawer.open").count(), 0);
    await page.evaluate(async () => {
      const add = (who, kind, text, due = "", op = "add") => api("/api/people", {
        action: "followup", op, who, kind, text, due, source: "Private evidence"
      });
      await add("田中さん", "topic", "次の検証日");
      await add("田中さん", "give", "費用比較表を送る", iso(addDays(TODAY, -2)));
      await add("田中さん", "give", "公開日の案を送る");
      await add("田中さん", "memory", "Private preference", "", "propose");
      await add("山本さん", "wait", "見積書の内訳を確認");
      const j = await add("ゆうき", "topic", "次に集まる日の相談");
      if (JSON.stringify(j.data).includes("Private ")) throw Error("Private text in public payload");
      apply(j.data, false);
    });
    await count("topic", 2);
    await count("give", 1);
    await count("review", 1);
    await count("wait", 1);
    assert.equal(await cards.first().getAttribute("data-person"), "田中さん");
    assert.match(await cards.first().locator(".pc-line").first().innerText(), /費用比較表/);
    assert.equal(await cards.first().locator(".pf-late").count(), 1);
    assert.doesNotMatch(await page.locator("#view").innerText(), /公開日の案|Private/);
    await shot("ja");
    await page.evaluate(() => { setUiLanguage("en"); render(false); });
    assert.match(await filter("soon").innerText(), /Next 7 days/);
    if (process.env.SHOTS) {
      // Show equivalent English sample records for the English guide, without changing the workspace.
      const original = await page.evaluate(() => D);
      const pairs = [
        ["田中さんとの定例", "Planning with Alex"], ["田中さん", "Alex"], ["山本さん", "Robin"],
        ["ゆうき", "Jamie"], ["佐藤", "Jordan"], ["Web 制作", "Web design"], ["報告先", "Manager"],
        ["制作会社の担当", "Agency contact"], ["大学の同級生", "College friend"], ["企画", "Planning"],
        ["来期の予算枠は決まった？", "Is next year's budget final?"], ["次の検証日", "Next trial date"],
        ["トップページの構成を決める", "Plan the home page"], ["Web サイトのリニューアル", "Website redesign"],
        ["費用比較表を送る", "Send the cost comparison"], ["見積もりをもらう", "Get a quote"],
        ["見積書の内訳を確認", "Check the cost breakdown"], ["次に集まる日の相談", "Plan the next get-together"]
      ];
      const english = pairs.reduce((text, [a, b]) => text.replaceAll(a, b), JSON.stringify(original));
      await page.evaluate(d => { d.ui = { ...d.ui, language: "en" }; apply(d, false); }, JSON.parse(english));
      assert.match(await filter("all").innerText(), /Everyone/);
      await shot("en");
      await page.evaluate(d => apply(d, false), original);
    }
    await page.evaluate(() => { setUiLanguage("ja"); render(false); });
    await filter("topic").click();
    assert.equal(await cards.count(), 2);
    assert.equal(await cards.first().locator(".pc-line.topic").count(), 2);
    assert.doesNotMatch(await page.locator("#view").innerText(), /見積書の内訳/);
    await page.locator("[data-ppl-sort=team]").click();
    assert.equal(await page.locator(".team .person-card").count(), 2);
    await page.locator("[data-ppl-circle=private]").click();
    await count("all", 1);
    await count("topic", 1);
    await page.locator("[data-ppl-circle=all]").click();
    await page.locator("[data-ppl-sort=recent]").click();
    await filter("wait").click();
    assert.equal(await cards.count(), 1);
    assert.equal(await cards.first().getAttribute("data-person"), "山本さん");
    await page.locator(".pa-row[data-person]").click();
    await page.locator("#drawerBody .pf-row", { hasText: "見積書の内訳" }).waitFor();
    await page.keyboard.press("Escape");
    await filter("review").click();
    await cards.first().click();
    await page.locator("[data-follow=accept]").click();
    await page.locator("#drawerBody h4", { hasText: "AIの記憶" }).waitFor();
    await page.keyboard.press("Escape");
    await count("review", 0);
    await page.locator("#view .ds-empty [data-ppl-focus=all]").first().click();
    await count("all", 3);
    await page.locator("#search").fill("次の検証日");
    await page.waitForFunction(() => document.querySelector(".pc-line span")?.textContent === "次の検証日");
    await page.locator("#search").fill("費用比較");
    await page.waitForFunction(() => document.querySelector(".pc-line span")?.textContent === "費用比較表を送る");
    assert.equal(await cards.first().getAttribute("data-person"), "田中さん");
    await page.locator("#search").fill("");
    await page.waitForFunction(() => document.querySelectorAll(".person-card").length === 3);
    await page.locator("#search").blur();
    await page.setViewportSize({ width: 390, height: 844 });
    for (const lang of ["de", "ja"]) {
      await page.evaluate(l => { setUiLanguage(l); render(false); }, lang);
      assert.ok(await page.locator(".pc-focus").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      assert.ok(await cards.evaluateAll(xs => xs.every(el => el.scrollWidth <= el.clientWidth + 1)));
      await shot(lang + "-narrow");
    }
    await page.evaluate(() => { setUiLanguage("ja"); render(false); });
    await filter("soon").click();
    await count("soon", 1);
    assert.equal(await cards.count(), 1);
    await filter("all").click();
    await card("ゆうき").locator("[data-quick-topic]").click();
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#drawer.open").count(), 0);
    assert.deepEqual(errors, []);
    console.log("Member list: filters, saved changes, privacy, agenda, search, narrow layouts passed");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
