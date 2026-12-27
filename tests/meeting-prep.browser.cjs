// Server: tests/meeting-prep-server.py
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async()=>{
  const browser=await launch();
  try {
    const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:"reduce"});
    const errors=[];
    page.on("pageerror",err=>errors.push(err.message));
    page.on("response",r=>{if(r.url().endsWith("/api/meeting-prep")&&!r.ok()&&r.status()!==403)r.text().then(console.error);});
    page.setDefaultTimeout(5500);
    await page.addInitScript(()=>{
      localStorage.setItem("focus-today-view","work");
      localStorage.setItem("focus-edit","on");
      localStorage.setItem("focus-first-steps-hide","1");
    });
    // With nothing to check, the list opens from the "…" menu of the current block.
    const click=async k=>{
      if(k==="list" && !await page.locator(".prep-dialog[open]").count()) {
        const list=page.locator("meeting-prep [data-prep=list]");
        await list.waitFor({state:"attached"});
        if(!await list.isVisible()) {
          await page.locator("[popovertarget=now-more]").click();
          return page.locator("[data-prep-open=meeting-prep]").click();
        }
      }
      return page.locator(`[data-prep="${k}"]`).first().click();
    };
    const dialog=page.locator(".prep-dialog");
    await page.goto((process.argv[4]||"http://127.0.0.1:8976")+"/#/today");
    await click("list");
    const meeting=dialog.locator(".qr-row").filter({hasText:"Product review"});
    await meeting.locator("[data-prep^=ahead]").click();
    assert.equal(await dialog.locator("[name=lead]").inputValue(),"120");
    assert.equal(await dialog.locator("[name=weekly]").count(),0);
    if(process.env.AHEAD_SHOT)await dialog.screenshot({path:process.env.AHEAD_SHOT});
    await dialog.locator("button[type=submit]").click();
    await dialog.locator("[data-prep=stopAuto0]").waitFor();
    assert.match(await dialog.innerText(),/Codex/);
    await click("close");
    await click("list");
    await click("stopAuto0");
    await meeting.locator("[data-prep^=ahead]").waitFor();
    await meeting.locator("[data-prep^=new]").click();
    await dialog.locator("select[name=main]").selectOption("MISC-1");
    await dialog.locator("select[name=extra]").selectOption("MISC-2");
    await dialog.locator("input[name=base]").fill("6");
    await dialog.locator("input[name=plus]").fill("3");
    await dialog.locator("input[name=report]").check();
    await dialog.locator("button[type=submit]").click();
    const results=dialog.locator("#prep-results");
    assert.match(await results.innerText(),/4/);
    assert.match(await results.innerText(), /15:06/);
    await click("hold");
    await click("view0");
    await click("plan1");
    assert.match(await results.innerText(),/Search.*Filter.*Sort/);
    assert.match(await results.innerText(),/Filter · 3/);
    assert.match(await results.innerText(), /15:09/);
    if(process.env.PREP_GUIDE) {
      await page.evaluate(()=>document.fonts.ready);
      await dialog.screenshot({path:process.env.PREP_GUIDE});
    }
    await page.setViewportSize({width:390,height:780});
    assert(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth && d.querySelector(".qr-body").scrollWidth<=d.querySelector(".qr-body").clientWidth));
    if(process.env.PREP_SHOT)await dialog.screenshot({path:process.env.PREP_SHOT});
    await click("adopt");
    await dialog.locator("[data-prep=undo]").waitFor();
    assert.equal(await results.locator("button").count(),3);
    await page.reload();
    await click("list");
    await click("view0");
    assert.match(await results.innerText(),/Filter · 3/);
    await click("undo");
    await click("view0");
    await click("edit");
    await dialog.locator("input[name=minimum]").fill("2");
    await dialog.locator("button[type=submit]").click();
    await results.waitFor();
    assert.equal(await dialog.locator(".prep-option").count(),0);
    await click("hold");
    await click("view0");
    await click("remove");
    await dialog.locator("[data-prep=view0]").waitFor({state:"detached"});
    await click("close");
    await click("list");
    await meeting.locator("[data-prep^=ahead]").click();
    await dialog.locator("select[name=lead]").selectOption("1440");
    await dialog.locator("button[type=submit]").click();
    await dialog.locator("[data-prep=view0]").waitFor();
    await click("close");
    await click("first");
    assert.match(await results.innerText(),/Can I change the order/);
    await click("hold");
    await click("stopAuto0");
    await dialog.locator("[data-prep=stopAuto0]").waitFor({state:"detached"});
    await click("view0");
    assert.match(await results.innerText(),/Can I change the order/);
    await click("close");
    const denied=await page.evaluate(async()=> (await fetch("/api/meeting-prep",{
      method:"POST",headers:{"Content-Type":"application/json","X-Focus":"1","X-Screen-AI":"1"},
      body:JSON.stringify({action:"read"})
    })).status);
    assert.equal(denied,403);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
