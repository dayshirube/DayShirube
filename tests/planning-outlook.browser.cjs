// Synthetic history and a local calendar. No AI requests or live calendar writes.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({reducedMotion:"reduce",viewport:{width:1320,height:900}});
    const errors = [], writes = [];
    page.on("pageerror", err => errors.push(String(err)));
    await page.addInitScript(() => {
      localStorage.setItem("focus-today-view","work");
      localStorage.setItem("focus-edit","on");
      localStorage.setItem("focus-first-steps-hide","1");
    });
    page.setDefaultTimeout(6000);
    await page.route("**/api/daily", route => {
      writes.push(route.request().postDataJSON());
      return route.fulfill({status:400,json:{error:"予定が変わりました。新しい案を確認してください"}});
    });
    await page.goto((process.argv[4] || "http://127.0.0.1:8976")+"/?today=2026-11-23&now=10:45#/today");
    await page.locator("[data-midday]").waitFor({state:"attached"});
    const model = await page.evaluate(() => {
      const day = iso(TODAY);
      const past = Array.from({length:12},(_,i) => ({id:"WEB-"+(i+10), status:"done",last_touched:"2026-11-21",
        title:i<2 ? "月次報告書 "+i : "市場調査 "+i, estimate_orig_h:2,estimate_h:1}));
      const actual = Object.fromEntries(past.map((t,i) => [t.id,i<2 ? i+1 : i<7 ? 1 : 3]));
      const jobs = [...past,{id:"WEB-1",status:"todo",title:"市場調査",estimate_h:2,due:day},
        {id:"WEB-2",status:"doing",kind:"long-term",title:"新製品の準備"},
        {id:"WEB-3",status:"todo",title:"月次報告書 12",parent:"WEB-2",next_action:"調査結果の要点をまとめる"}];
      const cap = {as_of:day,today_free:[],missing:[],worst:"ok",fill:.75,
        goals:[{goal:"WEB-2",id:"WEB-3",by:"2026-11-27",milestone:"試作品を確認",slot:{date:day,start:"14:00",end:"15:30"}}],
        rows:[{due:day,level:"ok",need_h:2,free_h:2.5,plan_h:2,tasks:[{id:"WEB-1",est:2}]}],
        checkpoints:[{due:day,unknown:[],free_min:150,need_min:120}],budget:[{date:day,free_min:150},{date:"2026-11-24",free_min:300}]};
      apply({...D,projects:[{id:"web",status:"active",name:"Demo",tasks:jobs}],retro:{...D.retro,actual_h:actual},capacity:cap},false);
      const history = estimateHistory(TASKS,actual,day);
      const run = () => planningOutlook.project(cap,BY_ID,history,0)[0];
      const result = run(), repeated = run();
      const noTime = planningOutlook.project(cap,BY_ID,history,150)[0];
      BY_ID["WEB-1"].depends_on = ["WEB-2"];
      const blocked = run();
      BY_ID["WEB-1"].depends_on = [];
      cap.checkpoints[0].unknown = ["WEB-3"];
      const incomplete = run();
      const incompleteHtml = planningOutlook.forecast(cap);
      cap.checkpoints[0].unknown = [];
      history.set("web",history.get("web").slice(0,9));
      const thin = run();
      const learning = estimateSuggestion("web",TASKS,actual,day,"月次報告書 12");
      return {result,repeated,incomplete,thin,learning,noTime,blocked,incompleteHtml};
    });
    assert.deepEqual(model.result,model.repeated);
    assert.ok(model.result.percent > 43 && model.result.percent < 57);
    assert.equal(model.result.early,"2026-11-23");
    assert.equal(model.result.late,"2026-11-24");
    assert.equal(model.incomplete.percent,undefined);
    assert.equal(model.noTime.percent,0);
    assert.equal(model.blocked.percent,undefined);
    assert.ok(model.incompleteHtml.includes("WEB-3"));
    assert.ok(!model.incompleteHtml.includes("%"));
    assert.equal(model.thin.percent,undefined);
    assert.equal(model.thin.thin,true);
    assert.deepEqual(model.learning,{count:2,hours:1.5,low:1,high:2,similar:true});
    await page.locator("[data-forecast] summary").click();
    const goal = page.locator("[data-goal-book]");
    await goal.scrollIntoViewIfNeeded();
    if (process.env.OUTLOOK_SHOT) await page.locator("[data-goal-panel]").screenshot({path:process.env.OUTLOOK_SHOT+"-goal.png"});
    if (process.env.OUTLOOK_SHOT) await page.locator(".cap-panel").first().screenshot({path:process.env.OUTLOOK_SHOT+"-forecast.png"});
    await page.evaluate(() => { editTask("WEB-3"); });
    await page.locator("[data-estimate-suggestion]").click();
    assert.equal(await page.locator(".tl-dlg [name=estimate_h]").inputValue(),"1.5");
    await page.locator(".tl-dlg [value=cancel]").click();
    await goal.click();
    await page.locator(".ask-ok [value=cancel]").click();
    assert.equal(writes.length,0);
    await goal.click();
    const refresh = page.waitForResponse(r=>r.url().endsWith("/api/data"));
    await page.locator(".ask-ok [value=ok]").click();
    await refresh;
    assert.deepEqual(writes,[{action:"week_schedule",goal:"WEB-2",id:"WEB-3",date:"2026-11-23",start:"14:00",end:"15:30"}]);
    assert.deepEqual(errors,[]);
    console.log("Planning outlook passed");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e); process.exitCode=1;});
