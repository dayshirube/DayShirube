const assert = require("node:assert/strict");
const launchChromium = require("./browser-launch.cjs");
(async () => {
  const browser = await launchChromium();
  let reader;
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (m.type() === "warning") console.log(m.text()); });
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/docs");
    await page.waitForFunction(() => typeof openTask === "function" && typeof TASKS !== "undefined" && Array.isArray(TASKS));
    let failedImport = false;
    await page.route("**/api/task-documents", async route => {
      if (!failedImport && route.request().postDataJSON()?.action === "import") {
        failedImport = true;
        return route.fulfill({status:503, json:{error:"offline"}});
      }
      return route.fallback();
    });
    await page.evaluate(async () => {
      const t = {id:"MISC-901", title:"Review", status:"doing", project:{name:"Demo",id:"misc"}, kids:[], next_action:"Review"};
      TASKS.push(t); BY_ID[t.id] = t;
      D.packs = [{enabled:true, routes:["docs"]}];
      const docs = (await apiGetAnswer("/api/docs")).docs;
      const file = name => docs.find(d => d.project === "misc" && d.rel === name).path;
      window.testTask = t.id;
      window.testFile = file("docs/note-3.md");
      t.project = {...t.project, id:"misc"};
      t.links = [{title:"Guide",url:"file://" + file("README.md")}];
      t.resume_note = "See docs/note-1.md";
      t.log = [{date:"2026-01-01",note:"Use `docs/note-2.md` and `docs/note-1.md`"}];
      localStorage.setItem("focus-task-documents-v1:" + t.id, JSON.stringify([
        [file("docs/note-2.md"), {read:123}], ["/unregistered/path.md", {state:"pin"}]
      ]));
      CH.panes[0].task = t.id;
      chatPhase({msgs:CH.panes[0].msgs}, {k:"tool", name:"Write", path:testFile});
      openTask(t.id);
    });
    const slot = page.locator("[data-task-documents]");
    const rows = slot.locator("[data-ref-path]");
    await rows.first().waitFor();
    assert.ok(failedImport);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("focus-task-documents-v1:" + testTask)).length), 2);
    await page.evaluate(() => openTask(testTask));
    await rows.first().waitFor();
    assert.equal(await rows.count(), 4);
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("focus-task-documents-v1:" + testTask))),
      [["/unregistered/path.md", {state:"pin"}]]);
    assert.match(await rows.last().textContent(), /参照履歴/);
    assert.equal(await slot.locator("[data-ref-path]:visible").count(), 3);
    assert.match(await rows.nth(1).innerText(), /再開メモ.*進捗ログ/);
    assert.match(await rows.nth(2).innerText(), /成果物/);
    await rows.nth(1).locator('[data-ref-state="pin"]').click();
    await rows.first().locator('[data-ref-state=""]').waitFor();
    assert.match(await rows.first().getAttribute("data-ref-path"), /note-1.md$/);
    await rows.nth(1).locator('[data-ref-state="hide"]').click();
    await slot.locator('details [data-ref-state=""]').waitFor({state:"attached"});
    assert.equal(await slot.locator('details [data-ref-state=""]').count(), 1);
    await rows.first().locator("[data-doc]").click();
    await page.locator("[data-related-tasks]").click();
    await page.locator("dialog [data-ref-task]").first().waitFor();
    if (process.env.SHOT_DIR) await page.screenshot({path:process.env.SHOT_DIR + "/related.png"});
    await page.locator("dialog [data-close]").click();
    await page.locator("dialog").waitFor({state:"detached"});
    await page.locator("[data-related-tasks]").click();
    await page.locator("dialog [data-ref-task]").first().click();
    await rows.first().waitFor();
    assert.match(await rows.first().innerText(), /参照履歴/);
    await slot.locator("details summary").last().click();
    await slot.locator('details [data-ref-state=""]').click();
    await slot.locator('details [data-ref-state=""]').waitFor({state:"detached"});
    assert.match(await rows.nth(1).getAttribute("data-ref-path"), /README.md$/);
    for (const lang of ["ja", "en"]) {
      await page.evaluate(lang => {
        setUiLanguage(lang);
        const titles = lang === "ja" ? ["引き継ぎ手順", "運用ガイド", "確認結果"] : ["Handover steps", "Operations guide", "Review results"];
        for (const doc of DOCS.list) {
          const pos = ["docs/note-1.md", "README.md", "docs/note-3.md"].indexOf(doc.rel);
          if (pos >= 0) doc.title = titles[pos];
        }
        openTask(testTask);
      }, lang);
      await rows.first().waitFor();
      assert.match(await slot.innerText(), lang === "en" ? /Related documents/ : /関連資料/);
      assert.ok(await slot.evaluate(el => el.scrollWidth <= el.clientWidth));
      assert.match(await rows.nth(1).innerText(), lang === "en" ? /Hide/ : /資料を隠す/);
      if (process.env.TASK_DOCUMENT_SHOTS) await slot.screenshot({path: process.env.TASK_DOCUMENT_SHOTS + "/task-documents-" + lang + ".png"});
    }
    reader = await launchChromium();
    const other = await reader.newPage();
    await other.goto(page.url());
    await other.evaluate(() => {
      const t = {id:"MISC-901", title:"Review", status:"doing", project:{name:"Demo",id:"misc"}, kids:[]};
      TASKS.push(t); BY_ID[t.id] = t;
      D.packs = [{enabled:true, routes:["docs"]}];
      openTask(t.id);
    });
    const shared = other.locator("[data-ref-path]");
    await shared.first().waitFor({timeout:6000});
    assert.equal(await shared.count(), 3);
    assert.match(await shared.first().innerText(), /固定済み/);
    assert.match(await shared.nth(1).innerText(), /成果物/);
    await other.close();
    await page.evaluate(() => {
      setUiLanguage("ja");
      const t = {...BY_ID[testTask], id:"MISC-902", title:"在庫チェックの手配", links:[], resume_note:"", log:[], next_action:""};
      BY_ID[testTask].title = "在庫チェックの実施";
      TASKS.push(t); BY_ID[t.id] = t;
      const doc = DOCS.list.find(d => d.rel === "docs/note-4.md");
      doc.title = "在庫チェックの基準";
      DOCS.list = [...DOCS.list, {...doc,project:"another",title:"在庫チェックの手配",path:"/another/a.md"}];
      openTask(t.id);
    });
    const picks = slot.locator("[data-document-suggestions]");
    await picks.waitFor();
    assert.match(await picks.innerText(), /共通の言葉/);
    assert.match(await picks.innerText(), /似たタスクで使用/);
    assert.doesNotMatch(await picks.innerText(), /在庫チェックの手配/);
    assert.ok(await picks.locator("[data-ref-path]").count() <= 3);
    if (process.env.TASK_RECOMMENDATION_SHOTS) {
      for (const lang of ["en","ja"]) {
        await page.evaluate(lang => {
          setUiLanguage(lang);
          const labels = lang === "ja" ? ["棚卸し手順書","在庫チェックの基準","前回の集計結果","商品一覧"] : ["Counting instructions","Inventory checklist","Previous results","Product list"];
          for (const doc of DOCS.list) {
            const pos = ["docs/note-1.md","docs/note-4.md","docs/note-3.md","docs/note-2.md"].indexOf(doc.rel);
            if (pos >= 0) doc.title = labels[pos];
          }
          BY_ID["MISC-902"].title = lang === "ja" ? "在庫チェックの手配" : "Inventory planning";
          BY_ID[testTask].title = lang === "ja" ? "在庫チェックの実施" : "Inventory count";
          DOCS.list = DOCS.list.slice();
          openTask("MISC-902");
        }, lang);
        await picks.waitFor();
        await picks.screenshot({path: process.env.TASK_RECOMMENDATION_SHOTS + "/task-recommendations-" + lang + ".png"});
      }
    }
    const suggested = picks.locator('[data-ref-path$="/note-4.md"]');
    await suggested.locator('[data-ref-state="hide"]').click();
    await suggested.waitFor({state:"detached"});
    await page.evaluate(() => openTask("MISC-902"));
    await picks.waitFor();
    assert.equal(await suggested.count(), 0);
    await slot.locator("details summary").last().click();
    await slot.locator('details [data-ref-state=""]').click();
    await suggested.locator('[data-ref-state="pin"]').click();
    await slot.locator('[data-ref-path$="/note-4.md"] [data-ref-state=""]').waitFor();
    assert.equal(await suggested.count(), 0);
    const weak = page.waitForResponse(r => r.url().includes("/api/task-document-suggestions?") && r.url().includes("word=loose"));
    await page.evaluate(() => {
      const t = {...BY_ID["MISC-902"], id:"MISC-903", title:"Loose topic"};
      TASKS.push(t); BY_ID[t.id] = t;
      openTask(t.id);
    });
    const bodyPick = picks.locator('[data-ref-path$="/README.md"]');
    const result = await (await weak).json();
    assert.ok(result.hits.some(h => h.path.endsWith("/loose.md")));
    assert.ok(!result.hits.some(h => h.path.endsWith("/README.md")));
    await page.evaluate(() => {
      BY_ID["MISC-903"].title = "Loose old topic";
      openTask("MISC-903");
    });
    await bodyPick.waitFor();
    assert.match(await bodyPick.innerText(), /本文の一致.*old-topic/s);
    assert.match(await picks.locator("[data-ref-path]").first().getAttribute("data-ref-path"), /loose\.md$/);
    assert.equal(await picks.locator("[data-ref-path]").count(), 2);
    await bodyPick.locator('[data-ref-state="hide"]').click();
    await bodyPick.waitFor({state:"detached"});
    await slot.locator("details summary").last().click();
    await slot.locator('details [data-ref-state=""]').click();
    await bodyPick.waitFor();
    if (process.env.TASK_RECOMMENDATION_SHOTS) {
      const path = await bodyPick.getAttribute("data-ref-path");
      for (const lang of ["en","ja"]) {
        const ja = lang === "ja";
        const snippet = ja ? "棚卸しの前日までに、倉庫ごとの担当者を決めます。" : "Assign a lead for each warehouse before the inventory count.";
        const url = "**/api/task-document-suggestions?*";
        await page.route(url, route => route.fulfill({json:{hits:[{path, snippet}]}}));
        await page.evaluate(ja => {
          setUiLanguage(ja ? "ja" : "en");
          DOCS.list.find(d => d.path.endsWith("/README.md")).title = ja ? "月末の作業手順" : "Month-end procedures";
          DOCS.list = DOCS.list.slice();
          const t = {...BY_ID["MISC-903"], id:"MISC-904", title:ja ? "倉庫の棚卸し" : "Warehouse inventory"};
          TASKS.push(t); BY_ID[t.id] = t;
          openTask(t.id);
        }, ja);
        await picks.getByText(snippet, {exact:false}).waitFor();
        await picks.screenshot({path: process.env.TASK_RECOMMENDATION_SHOTS + "/task-body-match-" + lang + ".png"});
        await page.unroute(url);
      }
    }
    await page.evaluate(() => { D.packs = []; openTask(testTask); });
    assert.equal(await slot.count(), 0);
    assert.deepEqual(errors, []);
  } finally { await reader?.close(); await browser.close(); }
})().catch(e => {console.error(e);process.exitCode=1;});
