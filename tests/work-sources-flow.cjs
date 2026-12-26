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
  for(const name of names)await checkbox(name).check();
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
  await summaries.nth(1).click();
  assert.match(await dlg.innerText(),/S1.B2/);
  assert(!calls.includes("execute"));
  await tap("changeSources");
  await selected();
  await tap("checkFile");
  await tap("execute");
  await tap("reloadRun");
  await tap("retry");
  await selected();
  await tap("checkFile");
  await dlg.locator("[name=note]").fill("Product team");
  const sent=page.waitForRequest(r=>r.url().endsWith("/api/work-ahead") && r.postDataJSON().action==="execute");
  await tap("execute");
  const payload=(await sent).postDataJSON();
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
