// Run against an isolated code-viewer-server.py --skill-history --chat-agents workspace.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({viewport:{width:1280,height:920},locale:"ja-JP"});
    const base = process.argv[4] || "http://127.0.0.1:8976";
    const errors = [];
    page.setDefaultTimeout(5500);
    page.on("pageerror", err=>errors.push(err.message));
    const path = base+"/api/chat?ai_history=1";
    const headers = {"X-Focus":"1"};
    const snap = await (await page.request.get(path,{headers})).json();
    const item = snap.skills.find(s=>s.skill==="weekly-review");
    assert.equal(item.summary,"進捗の前に前回の宿題を確認する");
    assert.equal(item.automatic,false);
    assert(!("old" in item || "new" in item || "diff" in item));
    const preview = path+"&skill_version="+item.id;
    const remote = {...headers,"X-Bridge-Remote":"1"};
    assert.equal((await page.request.get(preview,{headers:remote})).status(),403);
    const change = await (await page.request.get(preview,{headers})).json();
    const data = {action:"history-restore-skill",id:item.id,version:change.version};
    assert.equal((await page.request.post(base+"/api/chat",{headers:remote,data})).status(),403);
    await page.goto(base+"/#/claude");
    await page.locator('a[href="#/ai-history"]').first().click();
    const selectedTab = page.locator('[data-ah-tabs] [aria-selected=true]');
    await selectedTab.press("Shift+ArrowRight");
    await selectedTab.press("Shift+ArrowRight");
    assert.equal(await selectedTab.getAttribute("data-v"),"skills");
    assert(await selectedTab.evaluate(el=>el===document.activeElement));
    await page.setViewportSize({width:360,height:800});
    assert(await selectedTab.evaluate(el=>el.getBoundingClientRect().right<=innerWidth));
    await page.setViewportSize({width:1280,height:920});
    await page.locator("[data-ah-select]").filter({hasText:"weekly-review"}).click();
    const panel = page.locator(".ah-detail");
    await panel.getByText("採用前に戻す",{exact:true}).click();
    await panel.getByText("キャンセル",{exact:true}).click();
    assert.match(await panel.locator(".sg-diff").innerText(),/前回の宿題/);
    assert.equal(await page.locator('.agent-head [aria-selected="true"]').innerText(),"記憶と操作履歴");
    if (process.argv[5]) {
      await page.waitForTimeout(550);
      await page.screenshot({path:process.argv[5]});
    }
    await page.setViewportSize({width:760,height:960});
    assert(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
    await panel.getByText("採用前に戻す",{exact:true}).click();
    await panel.locator("[data-ah-apply]").click();
    await panel.getByText(/戻し済み/).waitFor();
    assert.equal((await page.request.post(base+"/api/chat",{headers,data})).status(),400);
    await page.reload();
    await page.locator('[data-ah-tabs] [data-v="skills"]').click();
    await page.locator('[data-ah-select]').filter({hasText:"weekly-review"}).click();
    await panel.getByText(/戻し済み/).waitFor();
    assert.equal(await panel.locator("[data-ah-restore] button").count(),0);
    await page.locator('[data-ah-select]').filter({hasText:"meeting-notes"}).click();
    await panel.getByText("採用前に戻す",{exact:true}).waitFor();
    assert.match(await panel.innerText(),/自動採用/);
    await page.locator('[data-ah-tabs] [data-v="operations"]').click();
    await page.locator('[data-ah-select]').filter({hasText:"スキルの復元"}).first().click();
    assert.match(await panel.innerText(),/weekly-review/);
    // Only edit the server's disposable fixture.
    if (process.env.SKILL_FIXTURE) {
      const fs=require("node:fs");
      const doc=process.env.SKILL_FIXTURE+"/workspace/skills/weekly-review/SKILL.md";
      assert.match(doc,/\/bridge-code-viewer-fixture-[^/]+\/workspace\//);
      const old=fs.readFileSync(doc,"utf8");
      const edit={action:"save",path:doc,old,new:old+"\n直接編集の試験\n"};
      const save=headers=>page.request.post(base+"/api/md",{headers,data:edit});
      assert.equal((await save(remote)).status(),403);
      assert.equal((await save(headers)).status(),200);
      assert.equal((await save(headers)).status(),400);
      await page.goto(base+"/#/ai-history?view=skills&skill=weekly-review");
      await page.locator('[data-ah-version][data-direct]').waitFor();
      await panel.getByText("変更前に戻す",{exact:true}).click();
      await panel.locator("[data-ah-apply]").click();
      await panel.getByText(/戻し済み/).waitFor();
      assert.equal(fs.readFileSync(doc,"utf8"),old);
      fs.writeFileSync(doc,edit.new);
      await page.locator("[data-ah-refresh]").click();
      await page.locator("[data-ah-select]").filter({hasText:"変更を検出"}).first().click();
      await panel.getByText(/以前の本文/).waitFor();
      assert.equal(await panel.locator("[data-ah-preview]").count(),0);
    }
    assert.deepEqual(errors,[]);
    console.log("ok skill history");
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
