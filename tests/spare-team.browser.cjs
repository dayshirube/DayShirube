const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [], sent = [];
    page.setDefaultTimeout(10000);
    page.on("pageerror", e => errors.push(e.message));
    const data = {folders:[{path:"/work/demo", name:"Demo"}], items:[], results:[], stats:{done:4,used:2},
      outcomes:[{route:"team",used:2,skipped:1,pending:1}]};
    await page.route(url=>url.pathname==="/api/spare", route => {
      if (route.request().method()==="POST") {
        const r = route.request().postDataJSON();
        sent.push(r);
        if (r.action === "add") data.items.push({...r,id:20,agent:"codex",state:"queued",draft:"- 調査結果"});
        if (r.action === "keep_draft") data.items=[];
      }
      return route.fulfill({json:data});
    });
    await page.goto((process.argv[4] || "http://127.0.0.1:8976")+"/#/claude?tab=queue");
    const panel = page.locator("#sec-spare");
    await panel.waitFor();
    await page.evaluate(()=>{
      const project={id:"DEMO",name:"Demo"};
      PROJECTS.push(project);
      D.folders=[{project:"DEMO",path:"/work/demo"}];
      TASKS.push(...["doing","todo","done"].map((status,i)=>({project,status,id:"DEMO-"+i,
        title:["公開前の説明書を確認する","次回の会議資料を準備する","完了"][i],due:"2026-12-2"+i})));
      render(false);
    });
    assert.equal(await panel.locator("[data-spare-plan]").count(),2);
    assert.equal(await page.locator(".ai-outlook [data-ai-task]").count(),2);
    assert.equal(sent.length,0);
    await panel.getByText(/担当別の採用率/).click();
    assert.match(await panel.innerText(),/67%/);
    for (const width of [1280,390]) {
      await page.setViewportSize({width,height:900});
      assert(await page.locator(".ai-outlook").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      assert(await panel.evaluate(el=>el.scrollWidth <= el.clientWidth+1));
      if (process.argv[5]) await panel.screenshot({path:process.argv[5]+"/team-"+width+".png"});
    }
    await panel.locator("[data-spare-hide='DEMO-1']").click();
    assert.equal(await panel.locator("[data-spare-plan]").count(),1);
    await page.locator(".toast-act").click();
    assert.equal(await panel.locator("[data-spare-plan]").count(),2);
    await panel.locator("[data-spare-hide='DEMO-1']").click();
    await panel.locator("[data-spare-plan='DEMO-0']").click();
    assert.equal(sent.length,0);
    assert.match(await panel.locator("textarea").inputValue(),/DEMO-0/);
    const agents = panel.locator("[data-spare-field=agent] + [data-ai-form-pick]");
    await agents.locator(".ds-pick-btn").click();
    await agents.getByRole("option", {name:"2つのAIで調査と検証"}).click();
    await panel.getByText(/初回の結果をもう一方/).waitFor();
    await panel.getByRole("button", {name:"入れる",exact:true}).click();
    await panel.locator("[data-spare-do=keep_draft]").waitFor();
    assert.equal(sent[0].agent,"team");
    assert.equal(sent[0].folder,"/work/demo");
    assert.equal(await panel.locator("[data-spare-plan]").count(),0);
    assert(await panel.evaluate(el=>el.scrollWidth <= el.clientWidth+1));
    await panel.locator("[data-spare-do=keep_draft]").click();
    await panel.locator("[data-spare-do=keep_draft]").waitFor({state:"detached"});
    assert.equal(sent[1].id,20);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
