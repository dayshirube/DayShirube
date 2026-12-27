// Test the real task drawer, workload panel, warning and chat composer with disposable tasks.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({reducedMotion:"reduce",viewport:{width:1150,height:820}});
    const errors = [], writes = [];
    page.on("pageerror", e => errors.push(String(e)));
    page.setDefaultTimeout(6500);
    await page.addInitScript(() => {
      localStorage.setItem("focus-today-view","work");
      localStorage.setItem("focus-edit","on");
      localStorage.setItem("focus-first-steps-hide","1");
    });
    await page.route(/\/api\/(task|status|chat)(\?|$)/, route => {
      if (route.request().method() === "GET") return route.continue();
      writes.push(route.request().url());
      return route.abort();
    });
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/?today=2026-11-23&now=10:45#/today");
    const $ = s => page.locator(s);
    await $("[data-midday]").waitFor({state:"attached"});
    const outcome = await page.evaluate(async () => {
      await chatWhenReady();
      const date = iso(TODAY);
      const jobs = ["資料を調査","提案書の下書き","予算の確認"].map((title,i) => ({
        id:"WEB-"+(i+1),title,status:i===1?"todo":"doing",estimate_h:2,priority:"mid",
        due:i===0?date:null, next_action:title}));
      const row = {due:date,level:"tight",need_h:2,free_h:3,free_min:180,plan_h:1.5,
        tasks:[{id:"WEB-1",est:2}]};
      const c = {as_of:date,rows:[row],external:{days:{[date]:[[640,665]]}}};
      apply({...D,projects:[{id:"web",name:"Web",status:"active",tasks:jobs}],capacity:c,daily:{}},false);
      const t = BY_ID["WEB-2"];
      const busy = nowState().bl.some(b => b.s === 640 && b.e === 665);
      const risk = taskAdvice.impact(t);
      const enough = taskAdvice.impact({...t,estimate_h:1});
      const self = taskAdvice.impact(BY_ID["WEB-1"]);
      BY_ID["WEB-1"].due_type = "target";
      const target = taskAdvice.impact(t);
      BY_ID["WEB-1"].due_type = null;
      const hidden = taskAdvice.card({...t,status:"done"}) + taskAdvice.card({...t,depends_on:["WEB-1"]});
      c.external.pending = true;
      const pending = calendarPending() && !capPanel(true).includes("lv-ok");
      c.external.pending = false;
      CH.askMode = "send";
      return [busy,risk.displaced,risk.pause.id,enough,self,target,hidden,pending,taskAdvice.forRisk(c.rows).includes("WEB-1")];
    });
    assert.deepEqual(outcome,[true,60,"WEB-3",null,null,null,"",true,true]);
    await page.keyboard.press("n");
    await $('.tl-dlg input[name=estimate_h]').fill("2");
    assert.match(await $('.tl-dlg p[role=status]').innerText(), /WEB-1/);
    await $('.tl-dlg input[name=estimate_h]').fill("1");
    assert.equal(await $('.tl-dlg p[role=status]').isVisible(), false);
    await $('.tl-dlg [value=cancel]').click();
    await page.evaluate(() => openTask("WEB-2"));
    await $('[data-start-work="WEB-2"]').last().click();
    assert.match(await $(".ask-ok").innerText(),/WEB-1/);
    if (process.env.ADVICE_SHOT) await $(".ask-ok").screenshot({path:process.env.ADVICE_SHOT+"-warning.png"});
    await $('.ask-ok [value=cancel]').click();
    await $('[data-set-status=doing][data-id="WEB-2"]').click();
    await $('.ask-ok [value=cancel]').click();
    await page.setViewportSize({width:420,height:800});
    const button = $('#drawer [data-ai-step="WEB-2"]');
    await button.waitFor();
    if (process.env.ADVICE_SHOT) await $("#drawer").screenshot({path:process.env.ADVICE_SHOT+"-drawer.png"});
    await button.click();
    await page.waitForFunction(() => location.hash === "#/chat" && chatTa(CH.ap)?.value.includes("WEB-2"));
    const draft = await page.evaluate(() => chatTa(CH.ap).value);
    assert.match(draft,/15/);
    assert.match(draft,/下書き|draft/i);
    assert.deepEqual(writes,[]);
    assert.deepEqual(errors,[]);
    console.log("Task advice passed");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode=1; });
