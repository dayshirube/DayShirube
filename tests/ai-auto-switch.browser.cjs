// Run with tests/code-viewer-server.py --chat-agents.
// Only synthetic allowances. Never dispatch a real chat.
const assert=require("node:assert/strict"), launch=require("./browser-launch.cjs");
(async()=>{
 const browser=await launch();
 try {
  const page=await browser.newPage({reducedMotion:"reduce"});
  page.setDefaultTimeout(7000);
  const sent=[],errors=[],origin=process.argv[4];
  page.on("pageerror",e=>{errors.push(e.message);console.error(e.message);});
  const agents=["claude","codex"].map(id=>({id,ok:true,modes:[["safe","Safe"]]}));
  const at=Date.now()/1000-10;
  const group=(key,left)=>({key,rows:[{at,left,period:"5h",falling:true,reset:at+7200},{at,left:76,period:"7d",reset:at+90000}]});
  const groups={claude:group("a",8),codex:group("b",43)};
  let notifications=false;
  await page.route(u=>u.pathname==="/api/settings",async r=>{
   if(r.request().method()==="POST"){
    assert.deepEqual(r.request().postDataJSON(),{pref:"notify_ai_allowance",value:!notifications});
    notifications=!notifications;
    const state=await page.evaluate(()=>({settings:SETTINGS.data,data:D}));
    state.settings.prefs.values.notify_ai_allowance=notifications;
    return r.fulfill({json:state});
   }
   const response=await r.fetch(),json=await response.json();
   json.prefs.values.notify_ai_allowance=notifications;
   await r.fulfill({response,json});
  });
  await page.route(u=>u.searchParams.has("switch"),r=>r.fulfill({json:{agents,groups}}));
  await page.route(u=>u.pathname==="/api/chat"&&!u.search,async r=>{
   if(r.request().method()==="POST"){sent.push(r.request().postDataJSON());return r.fulfill({status:400,json:{error:"fixture"}});}
   const response=await r.fetch(),json=await response.json();
   for(const a of json.agents||[]) if(["claude","codex"].includes(a.id)) Object.assign(a,{ok:true,modes:agents[0].modes});
   await r.fulfill({response,json});
  });
  await page.goto(origin+"/#/settings?tab=ai");
  const toggle=page.locator('[data-auto-settings] [data-set-pref="notify_ai_allowance"]');
  await toggle.waitFor({state:"attached"});
  assert.equal(await page.locator("[data-auto-edit]").count(),0);
  const size=page.viewportSize();
  await page.setViewportSize({width:390,height:844});
  for (const lang of await page.evaluate(()=>Object.keys(UI_LANGUAGES))) {
    await page.evaluate(code=>{setUiLanguage(code);render(false);},lang);
    assert.ok(await page.locator("[data-auto-settings]").evaluate(el=>el.scrollWidth<=el.clientWidth+1),lang);
  }
  await page.evaluate(()=>{setUiLanguage("ja");render(false);});
  await page.setViewportSize(size);
  await toggle.press("Space");
  await page.locator("[data-auto-edit]").waitFor();
  assert.equal(await page.locator("[data-auto-off]").count(),0);
  assert.ok(await toggle.isChecked());
  await page.locator("[data-auto-edit]").click();
  const opts=page.locator("[data-auto-options]");
  assert.equal(await opts.locator("input:checked").count(),0);
  for(const id of ["claude","codex"]) await opts.locator("input[value="+id+"]").check();
  await opts.locator("button").click();
  await page.locator("[data-auto-off]").waitFor();
  await toggle.press("Space");
  await page.getByText(/保存済みのAIで自動切り替えを再開/).waitFor();
  await toggle.press("Space");
  await page.locator("[data-auto-edit]").waitFor();
  if(process.argv[5]) await page.locator("[data-auto-settings]").screenshot({path:process.argv[5]+"/settings.png"});
  await page.goto(origin+"/#/chat");
  await page.locator(".chat-input").first().waitFor();
  await page.waitForFunction(()=>CH.restored);
  const start=()=>page.locator("[data-chat-new]").first().evaluate(b=>b.click());
  const cases=await page.evaluate(({agents,groups,at})=>{
    const cfg={claude:"a",codex:"b"};
    const check=(src,dest)=>{
      const data=structuredClone(groups);
      Object.assign(data.claude.rows[0],src);
      Object.assign(data.codex.rows[0],dest);
      const s=aiAutoSwitch.decide("claude","safe",false,cfg,{agents,groups:data},at);
      return s ? s.pick?.id || "none" : "keep";
    };
    return [check({forecast:{left:0},eta:at+3600}),check({forecast:{left:0},eta:at+3601}),
      check({forecast:{left:0},eta:at+3600,reset:at+3600}),check({left:10},{left:20}),
      check({left:10},{left:21}),check({left:0},{at:at-601}),check({left:0},{forecast:{left:12}}),
      check({left:0},{reset:null}),check({falling:false}),check({at:at-601})];
  },{agents,groups,at});
  assert.deepEqual(cases,["codex","keep","keep","none","codex","none","none","none","keep","keep"]);
  // An input event during the lookup cancels the choice even if the user clears the text.
  await page.evaluate(()=>{
    document.querySelector("[data-chat-new]").click();
    chatTa().dispatchEvent(new Event("input",{bubbles:true}));
  });
  assert.equal(await page.evaluate(()=>!!CH.panes[CH.ap].autoPending),false);
  assert.equal(await page.evaluate(()=>CH.agent),"claude");
  await start();
  const banner=page.locator("[data-auto-pane]");
  await banner.waitFor();
  assert.equal(await page.evaluate(()=>CH.agent),"codex");
  assert.match(await banner.innerText(),/43%/);
  await banner.locator("[data-auto-why]").click();
  if(process.argv[5]) await banner.screenshot({path:process.argv[5]+"/banner.png"});
  const ta=page.locator(".chat-input").first();
  await ta.fill("残す文");
  await banner.locator("[data-auto-undo]").click();
  assert.equal(await ta.inputValue(),"残す文");
  assert.equal(await page.evaluate(()=>CH.agent),"claude");
  await start();
  assert.equal(await ta.inputValue(),"残す文");
  assert.equal(await banner.count(),0);
  await ta.fill("");
  await start();
  await banner.waitFor();
  assert.equal(sent.length,0);
  assert.equal(await page.evaluate(()=>aiAutoSwitch.guard(CH.panes[CH.ap],"codex","auto",[])),false);
  await banner.locator("[data-auto-off]").click();
  await start();
  assert.equal(await banner.count(),0);
  assert.equal(await page.evaluate(()=>CH.agent),"claude");
  await page.evaluate(()=>localStorage.setItem("ds-auto-switch-v1:"+D.root,JSON.stringify({claude:"a",codex:"b"})));
  await start();
  await banner.waitFor();
  await ta.fill("送信テスト");
  await page.evaluate(()=>chatSend());
  assert.equal(sent.length,1);
  assert.equal(sent[0].agent,"codex");
  assert.equal(sent[0].auto_switch.key,"b");
  assert.equal(await ta.inputValue(),"送信テスト");
  assert.deepEqual(errors,[]);
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
