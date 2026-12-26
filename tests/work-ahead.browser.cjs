// Server: tests/meeting-prep-server.py
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async()=>{
  const browser=await launch();
  try {
    const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:"reduce"});
    const errors=[];
    page.on("pageerror",err=>errors.push(err.message));
    page.on("response",r=>{if(r.url().endsWith("/api/work-ahead")&&!r.ok()&&r.status()!==403)r.text().then(console.error);});
    page.setDefaultTimeout(5500);
    await page.addInitScript(()=>{
      localStorage.setItem("focus-today-view","work");
      localStorage.setItem("focus-edit","on");
      localStorage.setItem("focus-first-steps-hide","1");
    });
    const panel=page.locator(".ahead-dialog");
    const tap=id=>page.locator(`[data-ahead="${id}"]`).first().click();
    await page.goto((process.argv[4]||"http://127.0.0.1:8976")+"/#/today");
    await tap("list");
    await tap("add");
    await panel.locator("[name=kind]").selectOption("done");
    await panel.locator("[name=workdays]").uncheck();
    await panel.locator("[name=at]").fill("00:00");
    await panel.locator("[name=brief]").fill(process.env.PREP_LANGUAGE==="en"?"Write a short release note.":"利用者向けに変更点を短くまとめて");
    await panel.locator("button[type=submit]").click();
    await panel.locator("[data-ahead=allow]").waitFor();
    assert.match(await panel.innerText(),/Search/);
    if(process.env.WORK_SHOT)await panel.screenshot({path:process.env.WORK_SHOT});
    await tap("edit");
    assert.equal(await panel.locator("[name=kind]").inputValue(),"done");
    await panel.locator("button[type=submit]").click();
    await tap("allow");
    await panel.locator("[data-ahead=view0]").waitFor();
    await tap("close");
    await page.reload();
    await tap("list");
    await tap("view0");
    assert.match(await panel.innerText(),/<b>Check the filter<\/b>/);
    assert.equal(await panel.locator(".ahead-draft b").count(),0);
    await page.setViewportSize({width:390,height:800});
    assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth));
    await panel.locator("[data-ahead=list]").click();
    await tap("stop0");
    await panel.locator("[data-ahead=stop0]").waitFor({state:"detached"});
    await tap("view0");
    await tap("dismiss");
    await panel.locator("[data-ahead=add]").waitFor();
    assert.equal(await panel.locator("[data-ahead=view0]").count(),0);
    await tap("close");
    await page.setViewportSize({width:1280,height:900});
    await tap("list");
    await tap("discover");
    assert.equal(await panel.locator("[name=kind]").inputValue(),"discover");
    assert.equal(await panel.locator("[name=brief]").isVisible(),false);
    await panel.locator("[name=workdays]").uncheck();
    await panel.locator("[name=at]").fill("00:00");
    await panel.locator("button[type=submit]").click();
    await panel.locator("[data-ahead=allow]").waitFor();
    assert.match(await panel.innerText(),/MISC-4/);
    assert.match(await panel.innerText(),/MISC-5/);
    await tap("allow");
    await panel.locator("[data-ahead=view0]").waitFor();
    await tap("close");
    await page.reload();
    await tap("found");
    await panel.locator(".discovery-reason").waitFor();
    assert.match(await panel.innerText(),/新商品の実演|Prepare product demo/);
    assert.match(await panel.innerText(),/不足|fix problems/);
    assert.doesNotMatch(await panel.innerText(),/在庫数|Check stock/);
    if(process.env.DISCOVERY_SHOT)await panel.screenshot({path:process.env.DISCOVERY_SHOT});
    await panel.locator("summary").click();
    assert.match(await panel.innerText(),/MISC-5/);
    await page.setViewportSize({width:390,height:800});
    assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth));
    await panel.locator("[data-ahead=list]").click();
    await tap("stop0");
    await panel.locator("[data-ahead=stop0]").waitFor({state:"detached"});
    await tap("view0");
    await tap("dismiss");
    await panel.locator("[data-ahead=add]").waitFor();
    assert.equal(await page.locator("[data-ahead=found]").count(),0);
    await tap("close");
    for(const hdr of ["X-Screen-AI","X-Bridge-Remote"]){
      assert.equal(await page.evaluate(async header=>(await fetch("/api/work-ahead",{
        method:"POST",headers:{"Content-Type":"application/json","X-Focus":"1",[header]:"1"},
        body:JSON.stringify({action:"read"})
      })).status,hdr),403);
    }
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
