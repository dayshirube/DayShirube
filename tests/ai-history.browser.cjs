// Run against a fresh code-viewer-server.py --ai-history --chat-agents fixture.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 960 }, locale:"ja-JP" });
    const base = process.argv[4] || "http://127.0.0.1:8976";
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));
    const path = base + "/api/chat?ai_history=1";
    const headers = {"X-Focus":"1",Connection:"close"};
    const remote = await page.request.get(path, {headers:{...headers,"X-Bridge-Remote":"1"}});
    assert.equal(remote.status(),403);
    const snap = await (await page.request.get(path, {headers})).json();
    const row = snap.decisions.find(r=>r.history?.request==="testrequest");
    assert.equal(row?.text,"案内メールは下書きまで");
    const blocked = await page.request.post(base+"/api/chat", {headers:{...headers,"X-Bridge-Remote":"1"},
      data:{action:"history-drop", id:row.id, version:row.version}});
    assert.equal(blocked.status(),403);
    await page.goto(base+"/#/claude");
    await page.locator('a[href="#/ai-history"]').first().click();
    const help=page.getByRole("button",{name:"履歴について"});
    await help.waitFor();
    assert.equal(await page.locator(".agent-head h1").count(), 0);
    assert(await page.locator(".agent-head").evaluate(h => h.getBoundingClientRect().left === h.querySelector(".sub-seg").getBoundingClientRect().left));
    assert(await page.locator("#ah-history-help").isHidden());
    await help.click();
    await page.locator("#ah-history-help").waitFor();
    await help.click();
    await page.setViewportSize({width:640,height:960});
    assert(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
    await page.locator(".ah-filters .ds-pick-btn").last().click();
    const menu = page.locator(".ah-filters .open .ds-pick-menu");
    await menu.waitFor();
    assert(await menu.evaluate(el=>el.getBoundingClientRect().right<=innerWidth));
    await page.keyboard.press("Escape");
    await page.setViewportSize({width:1280,height:960});
    await page.locator("[data-ah-select]").filter({hasText:row.text}).click();
    await page.locator("[data-ah-source]").click();
    await page.getByText("案内は下書きまでにして",{exact:true}).waitFor();
    const detail = page.locator(".ah-detail");
    assert.match(await detail.innerText(), /拒否 · 連携スマホ · 未実行/);
    assert.doesNotMatch(await detail.innerText(), /結果不明/);
    assert.equal(await page.locator('.agent-head [aria-selected="true"]').innerText(),"記憶と操作履歴");
    if (process.argv[5]) {
      await page.waitForTimeout(550);
      await page.screenshot({path:process.argv[5]});
    }
    await page.locator(".ah-filters .ds-pick-btn").nth(2).click();
    await page.locator('[data-ah-filter="agent"] [data-v="codex"]').click();
    assert.equal(await page.locator("[data-ah-select]").count(),1);
    await page.locator(".ah-detail a").click();
    await page.locator(".chat-msg.user").filter({hasText:"案内は下書きまでにして"}).first().waitFor();
    await page.waitForFunction(() => {
      const menu = document.querySelector(".chat-sess-menu");
      if (!menu) return false;
      menu.dataset.observedAt ||= String(performance.now());
      return performance.now() - Number(menu.dataset.observedAt) > 400;
    });
    await page.locator(".chat-sess-menu [data-chat-pick]").first().click();
    await page.locator("[data-history-chat]").first().click();
    await page.waitForURL("**/#/ai-history?thread="+row.history.thread);
    await page.locator(".ah-detail").waitFor();
    await page.goto(base+"/#/ai-history");
    await page.setViewportSize({width:760,height:930});
    await page.locator(".ah-filters input[type=checkbox]").check();
    assert.equal(await page.locator("[data-ah-select]").count(),1);
    assert(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
    await page.locator('[data-ah-edit="replace"]').click();
    await page.locator("[data-ah-form] textarea").fill("毎回確認する");
    await page.locator("[data-ah-confirm]").click();
    await page.locator(".ah [data-ah-refresh]").waitFor();
    await page.waitForFunction(()=>!document.querySelector("[data-ah-form] textarea"));
    await page.goto(base+"/#/ai-history?thread="+row.history.thread);
    await page.locator(".ah-detail").getByText(/置き換え済み/).waitFor();
    await page.goto(base+"/#/ai-history");
    await page.locator("[data-ah-select]").filter({hasText:"毎回確認する"}).click();
    await page.locator('[data-ah-edit="drop"]').click();
    await page.locator("[data-ah-confirm]").click();
    await page.waitForFunction(()=>!document.querySelector(".ah").innerText.includes("毎回確認する"));
    assert.doesNotMatch(await page.locator(".ah").innerText(), /案内メール/);
    assert.deepEqual(errors,[]);
    console.log("ok ai-history");
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
