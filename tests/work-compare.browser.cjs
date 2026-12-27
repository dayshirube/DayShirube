// Server: tests/meeting-prep-server.py
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async()=>{
  const browser=await launch();
  try {
    const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:"reduce"});
    const errors=[];
    page.on("pageerror",err=>errors.push(err.message));
    page.setDefaultTimeout(5500);
    await page.addInitScript(()=>{
      localStorage.setItem("focus-today-view","work");
      localStorage.setItem("focus-edit","on");
      localStorage.setItem("focus-first-steps-hide","1");
    });
    const panel=page.locator(".ahead-dialog");
    const tap=id=>page.locator(`[data-ahead="${id}"]`).first().click();
    const openList=async()=>{
      const list=page.locator("work-ahead [data-ahead=list]");
      await list.waitFor({state:"attached"});
      if(await list.isVisible())return list.click();
      await page.locator("[popovertarget=now-more]").click();
      await page.locator("[data-prep-open=work-ahead]").click();
    };
    const fits=()=>panel.evaluate(el=>el.scrollWidth<=el.clientWidth);
    await page.goto((process.argv[4]||"http://127.0.0.1:8976")+"/#/today");
    await openList();
    await tap("add");
    await panel.locator("[name=kind]").selectOption("compare");
    await panel.locator("[name=workdays]").uncheck();
    await panel.locator("[name=at]").fill("00:00");
    const next=panel.locator("footer [type=submit]");
    await next.click();   // The goal is required.
    assert.equal(await panel.locator("[name=source]").count(),0);
    await panel.locator("[name=brief]").fill(process.env.PREP_LANGUAGE==="en"?"Collect every answer before the report":"報告に間に合うように回答を集めたい");
    await next.click();
    const pick=name=>panel.locator(`[name=source][value="${name}"]`);
    await pick("decided.md").check();
    assert(await next.isDisabled());
    await pick("long.md").check();
    await next.click();
    assert.match(await panel.locator(".qr-error:not([hidden])").first().innerText(),/long\.md/);
    assert(await pick("decided.md").isChecked());
    assert.equal(await pick("long.md").isChecked(),false);
    await pick("request.md").check();
    await next.click();
    await panel.locator("[data-ahead=allow]").waitFor();
    await panel.locator("summary").first().click();
    assert.match(await panel.innerText(),/5月8日|May 8/);
    await page.setViewportSize({width:390,height:800});
    assert(await fits());
    await page.setViewportSize({width:1280,height:900});
    await tap("back");
    assert(await pick("request.md").isChecked());
    if(process.env.COMPARE_PICK_SHOT)await panel.screenshot({path:process.env.COMPARE_PICK_SHOT});
    await next.click();
    await tap("allow");
    await panel.locator("[data-ahead=view0]").waitFor();
    await tap("close");
    await page.reload();
    await tap("found");
    await panel.locator(".discovery-reason").waitFor();
    const text=await panel.innerText();
    for(const part of [/decided\.md/,/request\.md/,/5月10日|May 10/,/同じ修正のタスクはありません|No registered task/])assert.match(text,part);
    if(process.env.COMPARE_SHOT)await panel.screenshot({path:process.env.COMPARE_SHOT});
    await page.setViewportSize({width:390,height:800});
    assert(await fits());
    if(process.env.COMPARE_NARROW_SHOT)await panel.screenshot({path:process.env.COMPARE_NARROW_SHOT});
    await page.setViewportSize({width:1280,height:900});
    // The source opens in the app. Looking at it decides nothing.
    await tap("openStale");
    await page.locator(".mdoc").getByText(/5月10日|May 10/).first().waitFor();
    await page.reload();
    await page.locator("[data-ahead=found]").waitFor();
    // A decision hides it, and can be taken back.
    await tap("found");
    await tap("unneeded");
    await panel.locator(".ahead-settled summary").click();
    if(process.env.COMPARE_LIST_SHOT)await panel.screenshot({path:process.env.COMPARE_LIST_SHOT});
    assert.equal(await panel.locator("[data-ahead=view0]").count(),0);
    await tap("settled0");
    await tap("view0");
    // Nothing is registered until the usual form is confirmed.
    const adds=[];
    page.on("request",r=>{if(r.url().endsWith("/api/task") && r.postDataJSON()?.action==="add")adds.push(r.postDataJSON());});
    await tap("register");
    const form=page.locator(".tl-dlg");
    assert.match(await form.locator("[name=title]").inputValue(),/5月8日|May 8/);
    assert.equal(await form.locator("[name=due]").inputValue(),"");
    await page.keyboard.press("Escape");
    await form.waitFor({state:"detached"});
    assert.equal(adds.length,0);
    // With the plan, the assistant can be asked to correct it. Opening the request adds nothing either.
    await page.route(url=>url.pathname==="/api/work-job",route=>route.fulfill({json:{available:true,agreed:true,busy:false,places:[],jobs:[]}}));
    await tap("found");
    await tap("delegate");
    const ask=page.locator(".wj-dialog");
    assert.match(await ask.locator("[name=goal]").inputValue(),/data\/docs\/decided\.md「[^]*data\/docs\/request\.md「/);
    if(process.env.COMPARE_ASK_SHOT)await page.screenshot({path:process.env.COMPARE_ASK_SHOT});
    await ask.locator("[data-wj=close]").click();
    await ask.waitFor({state:"detached"});
    assert.equal(adds.length,0);
    await tap("found");
    if(process.env.COMPARE_ASK_SHOT)await panel.screenshot({path:process.env.COMPARE_ASK_SHOT.replace(".png","-0.png")});
    await tap("register");
    await form.locator("button[value=ok]").click();
    await page.locator("[data-ahead=found]").waitFor({state:"detached"});
    assert.equal(adds.length,1);
    assert.match(adds[0].note,/request\.md/);
    await openList();
    assert.equal(await panel.locator("[data-ahead=view0]").count(),0);
    await panel.locator(".ahead-settled summary").click();
    assert.match(await panel.locator(".ahead-settled").innerText(),/対応中・対応済み|Already handled/);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
