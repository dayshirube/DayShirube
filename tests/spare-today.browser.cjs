// Browser fixture only. All queue writes stay inside this test.
const assert=require("node:assert/strict");
const launch=require("./browser-launch.cjs");
(async()=>{
  const browser=await launch();
  try {
    const page=await browser.newPage({reducedMotion:"reduce",viewport:{width:390,height:900}});
    const errors=[],sent=[];
    page.setDefaultTimeout(10000);
    page.on("pageerror",e=>errors.push(e.message));
    const data={folders:[{name:"Demo",path:"/work/demo"}],items:[],results:[],stats:{done:0,used:0}};
    const at=Date.now()/1000-20;
    await page.route(u=>u.searchParams.has("allowances"),r=>r.fulfill({json:{rows:[
      {name:"Codex",period:"7d",at,left:72,reset:at+7000,forecast:{left:60},points:[]}
    ]}}));
    await page.route(u=>u.pathname==="/api/spare",r=>{
      if(r.request().method()==="POST"){
        const req=r.request().postDataJSON();
        sent.push(req);
        data.items.push({...req,id:sent.length,state:"queued"});
      }
      return r.fulfill({json:data});
    });
    await page.goto(process.argv[4]+"/#/today");
    await page.waitForFunction(()=>SPARE.data && allowanceState.rows.length);
    await page.evaluate(()=>{
      const project={id:"DEMO",name:"Demo"};
      PROJECTS.push(project);
      D.folders=[{project:project.id,path:"/work/demo"}];
      TASKS.push(...["説明書の確認","次回の資料準備","テスト結果の検証"].map((title,i)=>({project,title,id:"DEMO-"+i,status:"todo"})));
      render(false);
    });
    assert.deepEqual(await page.evaluate(()=>{
      const rows=sparePlans.allocate([{due:"2026-12-19"},{},{}],new Date(2026,11,20),day=>day.getDay()===2?null:600);
      return rows.map(r=>r.day && iso(r.day));
    }),[null,"2026-12-21","2026-12-23"]);
    assert.equal(await page.evaluate(()=>{
      const day=new Date(2026,11,21);
      const before=D.daily;
      try {
        D.daily={[iso(day)]:{blocks:[{start:"00:00",end:"23:59",title:"Busy"}]}};
        return sparePlans.reviewSlot(day);
      } finally { D.daily=before; }
    }),null);
    assert.match(await page.evaluate(()=>sparePlans.outlook(SPARE.data)),/明日と来週/);
    const panel=page.locator(".ai-offer");
    await panel.waitFor();
    assert.equal(sent.length,0);
    assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if(process.argv[5]) await panel.screenshot({path:process.argv[5]+"/offer.png"});
    await panel.locator("input").first().check();
    await panel.locator("input").nth(1).check();
    await panel.locator("[data-offer-add]").click();
    await page.waitForFunction(()=>SPARE.data.items.length===2);
    assert.equal(sent.length,2);
    assert(sent.every(r=>r.kind==="files" && r.agent==="codex" && r.folder==="/work/demo"));
    await panel.locator("[data-offer-skip]").click();
    await panel.waitFor({state:"detached"});
    await page.evaluate(()=>{allowanceState.rows[0].reset+=300;render(false);});
    await panel.waitFor();
    await page.evaluate(()=>{allowanceState.rows[0].reset=1;render(false);});
    await panel.waitFor({state:"detached"});
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
