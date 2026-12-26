const assert=require("node:assert/strict");

module.exports=async ({page,dlg,tap,calls,errors})=>{
  const names=["feedback.docx","survey.xlsx","agenda.pptx"];
  const media=process.env.PREP_MEDIA==="1";
  if(media)names.push("scan.pdf","survey.png");
  const checkbox=name=>dlg.locator('[name=source][value="'+name+'"]');
  const selected=async()=>{
    for(const name of names)assert(await checkbox(name).isChecked());
    assert.equal(await dlg.locator("[name=format]").inputValue(),"docx");
    assert.equal(await dlg.locator("[name=path]").inputValue(),"Report.docx");
  };
  await tap("newFile");
  await dlg.locator("[name=format]").selectOption("docx");
  await dlg.locator("[name=path]").fill("Report");
  await checkbox(names[0]).check();
  assert(!calls.includes("find_sources"));
  if(process.env.FIND_SHOT)await dlg.screenshot({path:process.env.FIND_SHOT});
  await tap("findSources");
  await dlg.locator(".ahead-source-options small").first().waitFor();
  assert(calls.includes("source_results") && !calls.includes("file_preview") && !calls.includes("execute"));
  assert.match(await dlg.locator(".ahead-source-options").innerText(),/Rating/);
  for(const name of names.slice(0,3))assert(await checkbox(name).isChecked());
  assert(!await checkbox("demo.md").isChecked());
  if(process.env.MATCH_SHOT)await dlg.screenshot({path:process.env.MATCH_SHOT});
  await checkbox(names[2]).uncheck();
  assert.equal(await dlg.locator(".ahead-source-title span").textContent(),"2 / 5");
  for(const name of names.slice(2))await checkbox(name).check();
  assert.equal(await dlg.locator(".ahead-source-title span").textContent(),names.length+" / 5");
  if(media)assert(await checkbox("photo.jpg").isDisabled());
  if(process.env.SOURCE_SHOT && !media)await dlg.screenshot({path:process.env.SOURCE_SHOT});
  await tap("checkFile");
  const summaries=dlg.locator(".ahead-sources summary");
  await summaries.first().waitFor();
  assert.deepEqual(await summaries.allTextContents(),names.map((name,i)=>'['+(i+1)+'] '+name));
  if(media){
    assert.equal(await dlg.locator(".ahead-sources details[open]").count(),2);
    assert.match(await dlg.innerText(),/2026/);
    if(process.env.SOURCE_SHOT){
      await dlg.locator(".ahead-sources").evaluate(node=>node.scrollIntoView({block:"center"}));
      await dlg.screenshot({path:process.env.SOURCE_SHOT});
    }
  }
  const gaps=dlg.locator("[data-source-gaps]");
  const note=dlg.locator("[name=note]");
  assert(!calls.includes("check_sources"));
  await note.fill(process.env.PREP_LANGUAGE==="en"?"Include the response rate.":"回答率も記載してください。");
  const run=dlg.locator("[data-ahead=execute]");
  const auto=dlg.locator("[name=autoGaps]");
  const checks=()=>calls.filter(x=>x==="check_sources").length;
  assert(await auto.isChecked());
  assert.match(await run.innerText(),/確認して作成|Check and create/);
  await tap("execute");
  await gaps.locator('[data-ahead="gapMatches"]').waitFor();
  assert.equal(checks(),1);
  assert.match(await run.innerText(),/不足のまま作成|Create despite gaps/);
  const status=gaps.locator('[role="status"]');
  assert.equal(await status.locator(".qr-row").count(),2);
  assert.match(await status.innerText(),/demo\.md/);
  assert.doesNotMatch(await status.innerText(),/survey\.xlsx|agenda\.pptx/);
  assert(!calls.includes("execute"));
  if(process.env.GAP_SHOT){
    await gaps.evaluate(el=>el.scrollIntoView({block:"center"}));
    await dlg.screenshot({path:process.env.GAP_SHOT});
  }
  await tap("gapMatches");
  await selected();
  assert.equal(await dlg.locator("[name=source]").first().getAttribute("value"),"demo.md");
  assert(!await checkbox("demo.md").isChecked());
  if(media){
    assert(await checkbox("demo.md").isDisabled());
    await checkbox(names.at(-1)).uncheck();
  }
  await checkbox("demo.md").check();
  await tap("checkFile");
  await gaps.waitFor();
  assert((await note.inputValue()).length>0);
  assert.equal(await status.textContent(),"");
  await tap("checkGaps");
  await page.waitForFunction(()=>!document.querySelector('[data-ahead="checkGaps"]').disabled);
  assert.match(await status.textContent(),/重要な不足|no significant gaps/);
  assert(!calls.includes("execute"));
  assert.equal(checks(),2);
  await note.fill("Product team");
  const locked=await run.evaluate(el=>{
    el.click();
    el.click();
    const {note,autoGaps}=el.form.elements;
    note.value="Offline test";
    note.dispatchEvent(new Event("input",{bubbles:true}));
    return el.disabled && autoGaps.disabled;
  });
  assert(locked);
  await page.waitForFunction(()=>!document.querySelector('[data-ahead="execute"]').disabled);
  assert.equal(checks(),3);
  assert(!calls.includes("execute"));
  assert.equal(await status.textContent(),"");
  await tap("execute");
  await page.waitForFunction(()=>!document.querySelector('[data-ahead="checkGaps"]').disabled);
  assert.equal(checks(),4);
  assert(!calls.includes("execute"));
  assert.match(await status.textContent(),/確認できません|Check failed/);
  await tap("changeSources");
  await checkbox("demo.md").uncheck();
  if(media)await checkbox(names.at(-1)).check();
  await selected();
  await tap("checkFile");
  await summaries.nth(1).click();
  assert.match(await dlg.innerText(),/S1.B2/);
  assert(!calls.includes("execute"));
  await dlg.locator("[name=note]").fill("Offline test");
  await tap("changeSources");
  await selected();
  if(!media){
    const find=dlg.locator('[data-ahead="findSources"]');
    const message=dlg.locator(".ahead-sources [role=status]");
    const initial=await message.textContent();
    await tap("findSources");
    await page.waitForFunction(start=>{
      const panel=document.querySelector(".ahead-sources");
      return panel.querySelector("[role=status]").textContent!==start &&
        !panel.querySelector('[data-ahead="findSources"]').disabled;
    },initial);
    assert(await find.isVisible());
    await selected();
    assert.equal(await dlg.locator("[name=source]:checked").count(),3);
  }
  await tap("checkFile");
  await dlg.locator("[name=note]").fill("");
  await tap("execute");
  await gaps.locator('[data-ahead="gapMatches"]').waitFor();
  assert(!calls.includes("execute"));
  await tap("execute");
  await tap("reloadRun");
  assert.equal(checks(),5);
  await tap("retry");
  await selected();
  await tap("checkFile");
  await dlg.locator("[name=note]").fill("Product team");
  const sent=page.waitForRequest(r=>r.url().endsWith("/api/work-ahead") && r.postDataJSON().action==="execute");
  await tap("execute");
  const payload=(await sent).postDataJSON();
  assert.equal(checks(),6);
  assert.equal(calls.filter(x=>x==="execute").length,2);
  assert.equal(payload.note,"Product team");
  assert.deepEqual(payload.sources.map(s=>s.path),names);
  assert(payload.sources.every(s=>s.version && !s.original));
  await tap("close");
  await page.reload();
  await page.locator("work-ahead [data-ahead=execution]").click();
  await tap("reviewFile");
  await dlg.locator("[data-ahead=saveFile]").waitFor();
  assert.match(await dlg.innerText(),/4.*\[2\]/);
  if(media)assert((await dlg.innerText()).includes("2026 [4][5]"));
  assert(!calls.includes("save_file"));
  for(const name of names)assert((await dlg.innerText()).includes(name));
  await page.setViewportSize({width:390,height:800});
  assert(await dlg.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await tap("saveFile");
  await tap("openFile");
  await page.waitForFunction(()=>document.querySelector(".office-view")?.shadowRoot?.textContent.includes("[1][3]"));
  assert.equal(calls.filter(x=>x==="save_file").length,1);
  assert.deepEqual(errors,[]);
};
