// Server: tests/meeting-prep-server.py
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async()=>{
  const browser=await launch();
  try {
    const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:"reduce"});
    const errors=[];
    const calls=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{
      if(r.url().endsWith("/api/work-ahead"))calls.push(r.postDataJSON().action);
      if(r.url().endsWith("/api/task"))errors.push("unexpected task write");
    });
    await page.addInitScript(()=>{
      localStorage.setItem("focus-today-view","work");
      localStorage.setItem("focus-edit","on");
      localStorage.setItem("focus-first-steps-hide","1");
    });
    await page.goto((process.argv[4]||"http://127.0.0.1:8976")+"/#/today");
    await page.locator("work-ahead button").first().waitFor({state:"attached"});
    await page.evaluate(async()=>{
      const call=body=>api("/api/work-ahead",body);
      let data=await call({action:"read"});
      for(const kind of ["discover","idea"]){
        const rule={project:data.groups[0],kind,brief:"",agent:"codex",workdays:false,at:"00:00",revision:data.revision};
        const preview=await call({action:"preview",...rule});
        data=await call({action:"allow",...rule,preview:preview.preview});
        if(kind==="discover")data=await call({action:"feedback",vote:"accept",id:data.results[0].id,revision:data.revision});
      }
    });
    await page.reload();
    const dlg=page.locator(".ahead-dialog"),tap=id=>dlg.locator("[data-ahead="+id+"]").click();
    await page.locator("work-ahead [data-ahead=found]").click();
    await tap("accept");
    await tap("delegateWork");
    assert(!calls.includes("execute"));
    await tap("execute");
    await tap("reloadRun");
    await tap("retry");
    await dlg.locator("[name=note]").fill(process.env.PREP_LANGUAGE==="en"?"First-time attendees":"初めて実演に参加したお客様です。");
    await tap("execute");
    await tap("close");
    await page.reload();
    await page.locator("work-ahead [data-ahead=execution]").click();
    await dlg.locator("[data-ahead=copyRun]").waitFor();
    assert.match(await dlg.innerText(),/新商品デモのアンケート|Product demo survey/);
    assert.match(await dlg.innerText(),/配布し|Send the survey/);
    if(process.env.EXECUTION_SHOT)await dlg.screenshot({path:process.env.EXECUTION_SHOT});
    await page.setViewportSize({width:390,height:800});
    assert(await dlg.evaluate(el=>el.scrollWidth<=el.clientWidth));
    await tap("reviewed");
    await tap("learning0");
    await tap("past0");
    await tap("delegateWork");
    await dlg.locator("[data-ahead=copyRun]").waitFor();
    assert.equal(await dlg.locator("[data-ahead=execute]").count(),0);
    assert.equal(calls.filter(x=>x==="execute").length,2);
    await tap("saveAs");
    await dlg.locator("[name=path]").fill("survey");
    await tap("checkFile");
    await tap("saveFile");
    await dlg.locator("[data-ahead=openFile]").waitFor();
    assert.match(await dlg.innerText(),/survey.md/);
    assert.equal(calls.filter(x=>x==="execute").length,2);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
