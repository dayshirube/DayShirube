// Run with code-viewer-server.py. Optional last argument saves the guide image.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1180, height: 800 }, deviceScaleFactor: 2, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => localStorage.setItem("focus-chat-panes", JSON.stringify([{cur:"demo"}])));
    await page.route(u => u.pathname === "/api/chat", route => route.fulfill({json:{
      agents: [{id:"claude", label:"Claude Code", ok:true, models:[], modes:[]}], cli:true,
      sessions: [{id:"demo", title:"資料の整理", agent:"claude"}], history:[],
    }}));
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/chat");
    await page.waitForFunction(() => CH.agents?.[0]?.ok && document.querySelector(".chat-ctl"));
    const now = Date.now();
    await page.clock.setFixedTime(now);
    const apply = events => page.evaluate(events => chatApply(CH.runs.demo, {events}), events);
    await page.evaluate(() => {
      const pane = CH.panes[0];
      CH.runs.demo = { job:"demo", sid:pane.cur, agent:"claude", msgs:pane.msgs, started:Date.now()-425000 };
      render(false);
    });
    const shell = (id, desc, seconds) => ({k:"shell", s:"run", id, desc, at:now-seconds*1000});
    const finish = id => ({k:"shell", s:"done", id});
    const status = page.locator(".chat-status.on"), rows = status.locator(".chat-shell");
    await apply([shell("a", "資料のリンク切れを確認", 245), {k:"phase", s:"think"}]);
    assert.equal(await rows.locator("small").innerText(), "4分05秒");
    await apply([shell("b", "画像の一覧を作成", 78), {k:"phase", s:"bg", n:2, text:"combined"}]);
    assert.deepEqual(await rows.locator("small").allInnerTexts(), ["4分05秒", "1分18秒"]);
    assert.equal(await status.locator(":scope > small").innerText(), "依頼から 7分05秒");
    if (process.argv[5]) await status.screenshot({path:process.argv[5]});
    await page.clock.setFixedTime(now+2000);
    await rows.first().getByText("4分07秒").waitFor();
    const long = "<i>sample</i>" + "文書を点検".repeat(19);
    await apply([shell("c", long, 12), {k:"phase", s:"bg", n:3}]);
    await apply([finish("a")]);
    assert.match(await status.innerText(), /裏の作業 2件/);
    assert.deepEqual(await rows.locator("small").allInnerTexts(), ["1分20秒", "14秒"]);
    assert.equal(await rows.locator("i").count(), 0);
    await status.evaluate(el => el.style.width = "290px");
    assert.ok(await status.evaluate(el => {
      const name = el.querySelector(".chat-shell:last-child span");
      const times = [...el.querySelectorAll("small")];
      return name.scrollWidth > name.clientWidth && el.scrollWidth <= el.clientWidth &&
        times.every(t => t.getBoundingClientRect().right <= el.getBoundingClientRect().right);
    }));
    await apply([shell("d", "索引を作成", 4), {k:"phase", s:"bg", n:3}]);
    assert.equal(await rows.count(), 2);
    await status.getByText("ほか 1件は［進捗］で確認").waitFor();
    await status.locator("[data-ct-open=progress]").click();
    const panel = page.locator(".ct-body .chat-shell");
    await panel.nth(2).waitFor();
    assert.deepEqual(await panel.locator("span").allTextContents(), ["画像の一覧を作成", long, "索引を作成"]);
    await apply([finish("c"), finish("b")]);
    await panel.nth(1).waitFor({state:"detached"});
    assert.equal(await panel.locator("small").innerText(), "6秒");
    await page.evaluate(() => { setUiLanguage("en"); document.documentElement.dataset.theme = "dark"; chatStatusPaint(); });
    assert.match(await status.innerText(), /Waiting for 1 background task/);
    assert.match(await status.innerText(), /since request/);
    await apply([finish("d")]);
    assert.equal(await rows.count(), 0);
    assert.doesNotMatch(await status.innerText(), /background task/);
    await panel.waitFor({state:"detached"});
    assert.deepEqual(errors, []);
    console.log("Background names, elapsed times, narrow layout and completion passed");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
