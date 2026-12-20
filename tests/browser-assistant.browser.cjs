// Run with the browser-pack fixture. Keep all search and AI calls local.
const assert=require("node:assert/strict");
const launch=require("./browser-launch.cjs");
(async()=>{
  const browser=await launch();
  try {
    const p=await browser.newPage({viewport:{width:1330,height:940}});
    p.setDefaultTimeout(8000);
    const errors=[],requests=[],web=[],queries=[];
    let stopped=false;
    const click=id=>p.locator('[data-wb="'+id+'"]').first().click();
    const shot=async name=>{
      if (process.env.WB_ASSIST) await p.locator(".wb").screenshot({path:process.env.WB_ASSIST+name+".png"});
    };
    const seed=()=>p.evaluate(()=>{
      const t={id:"DEMO-1",project:{name:"Demo",id:"DEMO",color:"#128480"},status:"doing",kids:[],title:"会議ツールを選ぶ"};
      BY_ID[t.id]=t; TASKS.push(t);
    });
    p.on("pageerror",e=>errors.push(e.message));
    await p.route("**/api/web-library",r=>r.fulfill({json:{history:[],bookmarks:[{title:"会議ツールの料金",url:"https://example.org/base"}]}}));
    await p.route("**/api/browser-icon?*",r=>r.fulfill({json:{icon:""}}));
    await p.route("**/api/search?*",async r=>{
      const q=new URL(r.request().url()).searchParams.get("q");
      queries.push(q);
      if (q==="slow") await new Promise(resolve=>setTimeout(resolve,800));
      await r.fulfill({json:{groups:["chat","docs","memo"].map((key,i)=>({key,hits:[
        {id:"demo",title:q==="slow"?q:["会議ツールの候補","会議ツールの導入条件","会議ツールの試用メモ"][i],path:"docs/test.md"}]}))}});
    });
    await p.route("**/api/browser-research",r=>{
      const req=r.request().postDataJSON();
      requests.push(req);
      if (req.action==="stop") stopped=true;
      if (stopped) return r.fulfill({json:{state:"stopped",message:"Stopped"}});
      return r.fulfill({json:req.action==="ask"?{state:"running",id:"test"}:
        {state:"done",answer:"基本プランは5人、チームプランは10人まで参加できます。[1] [2]"}});
    });
    await p.route("**/api/web?*",r=>{
      const url=new URL(r.request().url()).searchParams.get("url");
      web.push(url);
      const base=url.endsWith("base"), name=base?"基本プラン":"チームプラン";
      const html="<title>"+name+"</title><article><h2>参加人数</h2><p>"+(base?"5人":"10人")+"まで参加できます。</p><h2>利用条件</h2><p>お試し期間は14日間です。</p><h2>更新</h2><p>契約は月単位で更新されます。</p>"+["会議の開催","参加者の招待","画面共有","録画","録画の保存","サポート"].map((name,i)=>
        "<h2>"+name+"</h2><p>"+["主催者は予定表から会議室を作成できます。","参加者は招待リンクから入室できます。","共有する画面を選択できます。","録画を始めると参加者に通知されます。","録画は30日間保存されます。","サポートは平日のみです。"][i]+"</p>").join("")+"</article>";
      return r.fulfill({json:{frame_ok:false,html}});
    });
    await p.goto(process.argv[4]+"/#/browser");
    await p.waitForSelector(".wb-query"); await seed();
    assert.equal(await p.locator(".wb-actions [data-wb=toggle]").count(),0);
    await p.fill(".wb-query","DEMO-1");
    assert.equal(await p.innerText(".wb-destination"),"手元を検索");
    await p.press(".wb-query","Enter");
    await p.waitForSelector(".wb-local-results [data-sa-task]");
    assert.equal(web.length,0);
    await click("web");
    await p.fill(".wb-query","demo-1 の資料");
    assert.equal(await p.innerText(".wb-destination"),"手元を検索");
    await p.waitForSelector("[data-wb=search-web]");
    await p.fill(".wb-query","slow");
    await p.waitForRequest("**/api/search?*");
    await p.fill(".wb-query","会議ツール");
    for(const attr of ["wl-open","sa-task","sa-chat","sa-doc","sa-memo"]) await p.waitForSelector(".wb-suggest [data-"+attr+"]");
    await p.waitForTimeout(750);
    assert.doesNotMatch(await p.innerText(".wb-suggest"),/slow/);
    assert.equal(await p.innerText(".wb-destination"),"Webで検索");
    await shot("search");
    await click("search-ai");
    assert.equal(await p.inputValue(".wb-investigate [name=topic]"),"会議ツール");
    await p.click(".wb-investigate [data-investigate=close]");
    await click("settings"); await click("toggle"); await p.fill(".wb-query","private");
    await p.waitForTimeout(370);
    assert(!queries.includes("private")); assert.equal(web.length+requests.length,0);
    await click("settings"); await click("toggle");
    for (const path of ["base","team"]) {
      if(path==="team") await click("add");
      await p.fill(".wb-query","https://example.org/"+path); await p.press(".wb-query","Enter");
      await p.waitForSelector(".wb-page .chp-reader");
    }
    await click("tab"); await click("ask-page");
    await p.check(".wb-targets input >> nth=1");
    await p.selectOption(".wb-side > select","DEMO-1");
    assert.equal(await p.locator(".wb-targets :checked").count(),2);
    assert.equal(await p.innerText(".wb-count"),"2 / 2");
    assert.equal(await p.isVisible("[data-wb=impact]"),false);
    const composerVisible=()=>p.evaluate(()=>{
      const side=document.querySelector(".wb-side").getBoundingClientRect();
      return [".wb-question","[data-wb=preview]"].every(sel=>{
        const el=document.querySelector(sel), r=el.getBoundingClientRect();
        return r.top>=side.top && r.bottom<=side.bottom+1 &&
          el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
      });
    });
    await p.setViewportSize({width:1280,height:720});
    assert(await composerVisible());
    await p.click(".wb-more summary");
    await p.locator(".wb-ai-body").evaluate(el=>el.scrollTop=el.scrollHeight);
    assert(await composerVisible());
    await click("impact");
    assert.match(await p.inputValue(".wb-preview [name=question]"),/会議ツール/);
    await p.press(".wb-preview textarea:first-of-type >> nth=0","Escape");
    await p.locator(".wb-page .chp-reader p").first().evaluate(el=>window.getSelection().selectAllChildren(el));
    await click("explain");
    assert.equal(await p.inputValue(".wb-preview [name=page]"),"5人まで参加できます。");
    await p.click(".wb-preview button[type=button]");
    await click("contrast");
    assert.equal(requests.length,0);
    assert.equal(await p.locator(".wb-preview [name=page]").count(),2);
    await p.fill(".wb-preview [name=question]","参加人数の上限は？");
    await p.click(".wb-preview .primary");
    await p.waitForSelector(".wb-answer");
    const req=requests[0];
    assert.deepEqual(Object.keys(req).sort(),["action","agent","pages","question"]);
    assert.equal(req.question,"参加人数の上限は？");
    assert.doesNotMatch(JSON.stringify(req),/DEMO|会議ツール|example\.org/);
    assert.match(req.pages[1],/10人/);
    assert(await composerVisible());
    assert.equal(await p.isVisible("[data-wb=impact]"),false);
    await p.setViewportSize({width:1330,height:940});
    await shot("answer");
    await click("keep-answer");
    const notes=".wb-side > textarea";
    await p.fill(notes,(await p.inputValue(notes))+"\n年払いもできる？");
    await p.locator(".wb-page .chp-reader").evaluate(el=>el.scrollTop=160);
    await click("save"); await p.reload(); await p.waitForSelector(".wb-query"); await seed();
    await click("resume");
    await p.waitForSelector(".wb-page .chp-reader");
    assert.match(await p.innerText(".wb-tab.current"),/基本プラン/);
    assert.match(await p.inputValue(notes),/10人/);
    assert.equal(await p.locator(".wb-targets :checked").count(),2);
    assert.equal(await p.locator("[data-wb=follow]").count(),1);
    assert.equal(await p.locator(".wb-page .chp-reader").evaluate(el=>el.scrollTop),160);
    await p.locator(".wb-page .chp-reader").evaluate(el=>el.scrollTop=0);
    await shot("resume");
    await p.locator("[data-wb=follow]").last().click();
    assert.equal(await p.inputValue(".wb-question"),"年払いもできる？");
    assert.equal(requests.filter(x=>x.action==="ask").length,1);
    await click("preview"); await p.click(".wb-preview .primary");
    await click("stop-answer"); await p.waitForSelector(".wb-response [role=alert]");
    assert(stopped);
    for (const width of [860,390]) {
      await p.setViewportSize({width,height:840});
      assert(await composerVisible());
      assert(await p.locator(".wb-actions").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      assert(await p.locator(".wb-side").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    }
    await click("メモ"); await click("resolved");
    assert.equal(await p.locator("[data-wb=follow]").count(),0);
    assert.match(await p.inputValue(notes),/確認済み「年払いもできる？/);
    assert.equal(requests.filter(x=>x.action==="ask").length,2);
    assert.deepEqual(errors,[]);
    console.log("PASS: local suggestions, private preview, selection, answer and work continuity");
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
