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
    if(process.env.WORK_SOURCES){
      await require("./work-sources-flow.cjs")({page,dlg,tap,calls,errors});
      return;
    }
    const ext=process.env.WORK_OFFICE;
    if(ext==="xlsx-edit"){
      await tap("editFile");
      await dlg.locator("[name=path]").selectOption("survey.xlsx");
      await tap("checkFile");
      await dlg.getByText("S1.B2").waitFor();
      await tap("execute");
      await tap("reloadRun");
      await tap("reviewFile");
      await dlg.locator("[data-ahead=saveFile]").waitFor();
      assert.match(await dlg.innerText(),/S1.B2/);
      assert.deepEqual(await dlg.locator(".qr-body > .qr-row .ahead-draft").allTextContents(),["4","5"]);
      await dlg.locator("details summary").click();
      assert.deepEqual(await dlg.locator("details .ahead-draft").allTextContents(),["Topic","Rating","Demo","5"]);
      assert(!calls.includes("save_file"));
      await tap("saveFile");
      await dlg.locator("[data-open-app$='.xlsx']").waitFor();
      assert.deepEqual(errors,[]);
      return;
    }
    await tap("newFile");
    if(ext){
      await dlg.locator("[name=format]").selectOption(ext);
      await dlg.locator("[name=path]").fill("Results");   // the sample survey.xlsx is the same file on a disk that ignores case
      if(process.env.FORMAT_SHOT)await dlg.screenshot({path:process.env.FORMAT_SHOT});
      await tap("checkFile");
      await dlg.getByText("data/docs/Results."+ext).waitFor();
      await tap("execute");
      await tap("reloadRun");
      await tap("reviewFile");
      await dlg.locator("[data-ahead=saveFile]").waitFor();
      if(ext==="xlsx"){
        assert.equal(await dlg.locator("td").count(),6);
        if(process.env.TABLE_SHOT)await dlg.screenshot({path:process.env.TABLE_SHOT});
      }
      assert(!calls.includes("save_file"));
      await page.setViewportSize({width:390,height:800});
      assert(await dlg.evaluate(el=>el.scrollWidth<=el.clientWidth));
      await tap("saveFile");
      if(ext==="xlsx"){
        await dlg.locator("[data-open-app$='.xlsx']").waitFor();
      }else{
        await tap("openFile");
        await page.waitForFunction(()=>document.querySelector(".office-view")?.shadowRoot?.textContent.includes("Collect feedback"));
      }
      assert.deepEqual(errors,[]);
      return;
    }
    await dlg.locator("[name=path]").fill("Preview");
    await tap("checkFile");
    await dlg.getByText("data/docs/Preview.md").waitFor();
    assert(!calls.includes("check_sources"));
    if(process.env.WORK_FILE_NEW){
      await dlg.locator("[name=autoGaps]").uncheck();
      await tap("execute");
      await tap("reloadRun");
      assert(!calls.includes("check_sources"));
      await tap("retry");
      await dlg.getByText("data/docs/Preview.md").waitFor();
      await dlg.locator("[name=note]").fill("First-time attendees");
      await tap("checkGaps");
      await page.waitForFunction(()=>!document.querySelector("[data-ahead=checkGaps]").disabled);
      await tap("execute");
      await tap("reloadRun");
      assert.equal(calls.filter(x=>x==="check_sources").length,1);
      await tap("reviewFile");
      await dlg.getByText("data/docs/Preview.md").waitFor();
      assert(!calls.includes("save_file"));
      await tap("saveFile");
      await tap("openFile");
      await page.getByText(/どの機能を試したい|Which feature would you try/).first().waitFor();
      assert.deepEqual(errors,[]);
      return;
    }
    // Leave the preview while the automatic check is still in flight.
    await dlg.evaluate(el=>{
      el.querySelector("[data-ahead=execute]").click();
      el.querySelector("[data-ahead=clearFile]").click();
    });
    await tap("editFile");
    await dlg.locator("[name=path]").selectOption("demo.md");
    await tap("checkFile");
    await dlg.getByText(/感想は|Comments/).first().waitFor();
    assert(!calls.includes("execute"));
    assert.equal(await dlg.locator("[data-source-gaps]").count(),0);
    await tap("execute");
    await tap("reloadRun");
    await tap("reviewFile");
    await dlg.locator("[data-ahead=saveFile]").waitFor();
    assert(!calls.includes("save_file"));
    assert.match(await dlg.innerText(),/1\. (感想は|Comments)/);
    assert.match(await dlg.innerText(),/2\. (どの機能|Which feature)/);
    if(process.env.FILE_SHOT)await dlg.screenshot({path:process.env.FILE_SHOT});
    await page.setViewportSize({width:390,height:800});
    assert(await dlg.evaluate(el=>el.scrollWidth<=el.clientWidth));
    await tap("saveFile");
    await dlg.locator("[data-ahead=openFile]").waitFor();
    assert.equal(calls.filter(x=>x==="save_file").length,1);
    assert.equal(await dlg.locator("[data-ahead=reviewFile]").count(),0);
    await tap("openFile");
    await page.getByText(/どの機能を試したい|Which feature would you try/).first().waitFor();
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
