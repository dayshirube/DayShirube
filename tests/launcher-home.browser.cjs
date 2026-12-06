// ランチャーのホーム（いま・セット・すべて）。
// node tests/launcher-home.browser.cjs <playwright-core> - http://127.0.0.1:8976 [画像の保存先]
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

const item = (id, title, icon, extra = {}) => ({ id, title, kind: "url", target: `https://example.com/${id}`, icon, ...extra });
const launcher = {
  groups: [
    { name: "連絡・会議", items: [item("teams", "Teams", "chat"), item("outlook", "Outlook", "mail")] },
    { name: "開発", items: [item("jira", "Jira", "ticket"), item("wiki", "Wiki", "book"), item("code", "VS Code", "code")] },
  ],
  sets: [{ name: "始業", items: ["outlook", "teams", "jira"], hours: "00:00-23:59" }],
};

async function run() {
  const origin = process.argv[4] || "http://127.0.0.1:8976";
  const shot = process.argv[5];
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors = [], launched = [], saved = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => localStorage.removeItem("focus-launch-mode2"));
    await page.route((u) => u.pathname === "/api/launcher", (route) => {
      if (route.request().method() === "POST") { saved.push(route.request().postDataJSON()); return route.fulfill({ json: { launcher } }); }
      return route.fulfill({ json: { launcher, icons: {}, missing: ["outlook"], usage: { jira: { n: 9, last: new Date().toISOString() }, wiki: { n: 3, last: "2020-01-01T00:00:00" } },
        auto: [{ id: "auto-slack", title: "Slack", kind: "app", target: "/Applications/Slack.app", icon: "chat", auto: true }, { id: "auto-notion", title: "Notion", kind: "app", target: "/Applications/Notion.app", icon: "note", auto: true, hidden: true }] } });
    });
    await page.route((u) => u.pathname === "/api/versions", (route) => route.fulfill({ json: { versions: { fetched_at: new Date().toISOString(), ttl_h: 24, items: {} } } }));
    await page.route((u) => u.pathname === "/api/launch", (route) => { launched.push(route.request().postDataJSON().id); return route.fulfill({ json: { launched: "ok" } }); });

    await page.goto(origin + "/#/launcher");
    const tiers = page.locator(".lh-tier");
    await tiers.nth(2).waitFor();
    assert.deepEqual(await page.locator(".lh-head h2").allTextContents(), ["いま", "セット", "すべて"]);
    // さっき使った Jira が「いま」に出る
    assert.ok(await page.locator(".lh-now .launch[data-launch=jira]").count());
    // すべて: よく使う順（Jira → Wiki → 残りは登録順）。この PC に無い Outlook は隠し、自動のアプリ（隠したものを除く）を並べる
    const order = await page.locator(".lh-all .launch[data-launch]").evaluateAll((bs) => bs.map((b) => b.dataset.launch));
    assert.deepEqual(order, ["jira", "wiki", "teams", "code", "auto-slack"]);
    assert.ok(await page.locator("[data-launch-unhide=auto-notion]").count());
    // すべての段は画面幅いっぱい（左に寄らない）
    const w = await page.locator(".lh-all").evaluate((e) => e.getBoundingClientRect().width);
    const main = await page.locator(".lh").evaluate((e) => e.getBoundingClientRect().width);
    assert.ok(w > main * 0.9, `すべての段の幅 ${w} / ${main}`);
    if (shot) await page.screenshot({ path: shot, fullPage: true });
    // セット: いまの時間のものが先頭で、押すと順に開く
    const set = page.locator(".lh-set").first();
    assert.match(await set.textContent(), /始業/);
    assert.ok(await set.evaluate((e) => e.classList.contains("on")));
    await set.click();
    await page.waitForFunction(() => document.querySelector(".lh-set") && !document.querySelector(".lh-set").disabled);
    assert.deepEqual(launched, ["teams", "jira"]);   // この PC に無い Outlook は飛ばす
    // 自動のアプリを×で隠し、下の一行から戻す
    await page.locator(".lh-all .launch-wrap").filter({ has: page.locator("[data-launch=auto-slack]") }).hover();
    await page.locator("[data-launch-hide=auto-slack]").click();
    await page.waitForFunction(() => !document.querySelector(".lh-all [data-launch=auto-slack]"));
    assert.deepEqual(saved[0], { action: "hide_auto", id: "auto-slack" });
    await page.locator("[data-launch-unhide=auto-notion]").click();
    await page.waitForFunction(() => !!document.querySelector(".lh-all [data-launch=auto-notion]"));
    // 種類別でも、この PC に無いものは出さない
    await page.locator("[data-launch-mode=kind]").click();
    await page.waitForFunction(() => !!document.querySelector(".launch-cols [data-launch=teams]"));
    assert.equal(await page.locator("[data-launch=outlook]").count(), 0);
    await page.locator("[data-launch-mode=home]").click();
    await page.locator(".lh-all").waitFor();
    // 絞り込み中は「すべて」だけ
    await page.locator("#search").fill("wiki");
    await page.waitForFunction(() => document.querySelectorAll(".lh-tier").length === 1);
    assert.deepEqual(await page.locator(".lh-all .launch[data-launch]").evaluateAll((bs) => bs.map((b) => b.dataset.launch)), ["wiki"]);
    assert.deepEqual(errors, []);
    console.log("launcher-home: ok");
  } finally { await browser.close(); }
}
run().catch((e) => { console.error(e); process.exit(1); });
