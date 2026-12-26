const assert = require("node:assert/strict");
const launchChromium = require("./browser-launch.cjs");
(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (m.type() === "warning") console.log(m.text()); });
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/docs");
    await page.waitForFunction(() => typeof openTask === "function" && typeof TASKS !== "undefined" && Array.isArray(TASKS));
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
      CH.panes[0].task = t.id;
      chatPhase({msgs:CH.panes[0].msgs}, {k:"tool", name:"Write", path:testFile});
      openTask(t.id);
    });
    const slot = page.locator("[data-task-documents]");
    const rows = slot.locator("[data-ref-path]");
    await rows.first().waitFor();
    assert.equal(await rows.count(), 4);
    assert.equal(await slot.locator("[data-ref-path]:visible").count(), 3);
    assert.match(await rows.nth(1).innerText(), /再開メモ.*進捗ログ/);
    assert.match(await rows.nth(2).innerText(), /成果物/);
    await rows.nth(1).locator('[data-ref-state="pin"]').click();
    assert.match(await rows.first().getAttribute("data-ref-path"), /note-1.md$/);
    await rows.nth(1).locator('[data-ref-state="hide"]').click();
    assert.equal(await slot.locator('details [data-ref-state=""]').count(), 1);
    await rows.first().locator("[data-doc]").click();
    await page.locator("[data-related-tasks]").click();
    await page.locator("dialog [data-ref-task]").first().click();
    await rows.first().waitFor();
    assert.match(await rows.first().innerText(), /参照履歴/);
    await slot.locator("details summary").last().click();
    await slot.locator('details [data-ref-state=""]').click();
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
      if (process.env.TASK_DOCUMENT_SHOTS) await slot.screenshot({path: "app/guide/" + lang + "/images/task-documents.png"});
    }
    await page.evaluate(() => { D.packs = []; openTask(testTask); });
    assert.equal(await slot.count(), 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(e => {console.error(e);process.exitCode=1;});
