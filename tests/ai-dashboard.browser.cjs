// Run with the chat-agents fixture. No real send or queue writes.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async()=>{
  const browser=await launch();
  try {
    const page=await browser.newPage({reducedMotion:"reduce"});
    const errors=[], posts=[];
    let releaseChat;
    const delayedChat = new Promise(resolve=>{ releaseChat = resolve; });
    page.setDefaultTimeout(10000);
    page.on("pageerror", e=>errors.push(e.message));
    const rows=[{kind:"files",route:"claude",used:4,skipped:1,pending:1},
      {kind:"files",route:"codex",used:3,skipped:2,pending:0}];
    await page.route(url=>["/api/chat","/api/spare","/api/claude"].includes(url.pathname),async r=>{
      const url=new URL(r.request().url());
      if (r.request().method()==="POST") { posts.push(url.pathname); return r.abort(); }
      if (url.pathname==="/api/spare") return r.fulfill({json:{folders:[{path:"/work",name:"Demo"}],
        activity:[{task:7,at:1700000000,event:"deadline",agent:"claude"}],
        runs:[{agent:"claude",runs:2,measured:1,tokens:1234,seconds:11,failures:1,retries:1}],
        items:[],results:[],week:{used:2,done:3,pending:1},chats:{7:5,14:10},stats:{done:11,used:7},outcomes:rows,breakdown:rows,performance:rows.map(x=>({...x,job:"review",minutes:25,timed:1,good:1,revise:0}))}});
      if (url.pathname==="/api/claude") {
        const at=Date.now()/1000-60;
        return r.fulfill({json:url.searchParams.has("allowances") ? {watch:{state:"running",next:at+300,providers:{claude:{at,result:"timeout"}}},rows:[
          {name:"Claude Code",period:"7d",left:34,at,reset:at+5400,points:[82,81,74,71,68,55,53,44,40,36,34].map((v,i)=>[at-(10-i)*3600,v]),forecast:{left:26,initial:40,start:at-3600}},
          {name:"Codex",period:"7d",left:72,at,reset:at+180000,points:[[at-90000,70],[at-28800,31],[at-23400,21],[at-18000,16],[at-14400,10],[at-10800,92],[at-5400,79]]},
          {name:"DayShirube AI",period:"monthly",left:8,at,reset:at+600000,points:[]},
          {name:"Antigravity",period:"5h",left:1,at:at-4000,reset:at+1200,points:[[at-36000,48],[at-31000,40],[at-21600,29],[at-14000,12],[at-9000,6]]}
        ]} : {tabs:[],sessions:[],by_task:{},notes:[]}});
      }
      await delayedChat;
      const res=await r.fetch(),data=await res.json();
      for(const a of data.agents) if(["claude","codex"].includes(a.id)) a.ok=true;
      await r.fulfill({response:res,json:data});
    });
    await page.goto(process.argv[4]+"/#/claude");
    await page.waitForFunction(()=>SPARE.data && !SPARE.loading && !CL.loading && !allowanceState.loading);
    const refreshPicker = page.locator("[data-ai-kind] + [data-ai-form-pick]");
    const refreshButton = refreshPicker.locator(".ds-pick-btn");
    await refreshButton.press("Enter");
    await refreshPicker.getByRole("option", {selected:true}).press("ArrowDown");
    const previousFocus = await page.evaluateHandle(()=>document.activeElement);
    const previousPanel = await page.locator(".ai-next").elementHandle();
    releaseChat();
    await page.waitForFunction(panel=>!panel.isConnected, previousPanel);
    assert.equal(await page.locator(".ai-next [data-ai-kind]").isHidden(),true);
    assert.equal(await refreshButton.getAttribute("aria-expanded"),"true");
    assert(await previousFocus.evaluate(option=>option===document.activeElement));
    if (process.argv[5]) await page.locator(".ai-next").screenshot({path:process.argv[5]+"/work-picker-after-refresh.png"});
    await page.keyboard.press("Escape");
    await page.waitForFunction(()=>document.querySelector(".ai-next h2")?.textContent==="Claude Code");
    const openTab=id=>page.locator(".ai-tabs a[href$="+id+"]").click();
    // The overview stays short: queue, results and the trend chart live in their own tabs.
    assert.equal(await page.locator(".ai-report,.ai-trend,#sec-spare").count(),0);
    assert.match(await page.locator(".ai-watch").textContent(),/応答時間超過/);
    assert.equal(await page.locator(".ai-last").innerText(),"前回値");
    assert.match(await page.locator(".ai-watch").textContent(),/次の定期確認/);
    await page.evaluate(()=>{
      const project={id:"SAMPLE",name:"Demo"};
      PROJECTS.push(project);
      D.folders=[{project:"SAMPLE",path:"/work"}];
      TASKS.push({project,status:"doing",id:"SAMPLE-1",title:"仕様確認",due:"2026-12-21"});
      render(false);
    });
    assert.equal(await page.locator(".ai-next [data-ai-task]").getAttribute("data-ai-task"),"SAMPLE-1");
    await page.locator(".ai-diagnostics summary").click();
    assert.match(await page.locator(".ai-diagnostics").innerText(),/24時間/);
    await page.locator(".ai-diagnostics summary").click();
    assert(await page.evaluate(rows=>!aiDashboard.compare(rows.slice(0,1)) &&
      !aiDashboard.compare([rows[0],{...rows[1],used:1,skipped:1}]) &&
      !aiDashboard.compare([rows[0],{...rows[1],kind:"web"}]),rows));
    await openTab("stats");
    assert.match(await page.locator(".ai-report").first().innerText(),/70%/);
    assert.equal(await page.locator(".ai-performance progress").count(),2);
    await openTab("usage");
    await page.locator(".ai-trend").waitFor();
    assert(await page.evaluate(()=>document.querySelector(".ai-details-head").getBoundingClientRect().top<
      document.querySelector(".ai-trend").getBoundingClientRect().top));
    await openTab("overview");
    await page.locator('.ai-compare-footer a[href*="focus=trend"]').press("Enter");
    await page.waitForFunction(()=>{
      const heading=document.getElementById("ai-allowance-trend");
      const bounds=heading?.getBoundingClientRect();
      return document.activeElement===heading && bounds?.top>=0 && bounds.bottom<=innerHeight;
    });
    await page.evaluate(()=>{ window.scrollTo(0,0); render(false); });
    assert.equal(await page.evaluate(()=>Math.round(window.scrollY)),0);
    const chart=page.locator(".ai-trend"), plot=chart.locator(".ai-plot");
    assert.match(await chart.locator("strong").innerText(),/66%/);
    assert.equal(await plot.locator("i").count(),11);
    const forecast=plot.locator("line"), resets=plot.locator(".ai-reset-line");
    const mode=value=>chart.locator('[data-trend-range][value="'+value+'"]');
    assert.equal(await forecast.getAttribute("y1"),"34");
    assert.equal(await forecast.getAttribute("y2"),"26");
    assert.equal(await forecast.getAttribute("x2"),"100");
    assert.match(await chart.locator(".ai-resets").innerText(),/消費予測 約74%/);
    const depletion=chart.locator(".ai-depletion");
    assert.equal(await depletion.count(),0);
    // 34% remaining at 6 percentage points/hour lasts 5h40m.
    async function setReset(seconds) {
      const expected=await page.evaluate(seconds=>{
        const row=allowanceState.rows.find(r=>r.name==="Claude Code");
        row.reset=row.at+seconds;
        row.forecast.left=seconds===5400?26:0;
        return new Date((row.at+20400)*1000).toLocaleString(uiLocale(),{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
      },seconds);
      await mode("near").click();
      return expected;
    }
    for(const seconds of [20300,20400]){
      await setReset(seconds);
      assert.equal(await depletion.count(),0); // rounded zero or simultaneous reset
    }
    const expected=await setReset(36000);
    assert.equal(await depletion.innerText(),"使い切る予測 "+expected+"ごろ");
    assert.equal(await forecast.getAttribute("y2"),"0");
    assert(Math.abs(+await forecast.getAttribute("x2")-78.3333)<.001);
    assert.equal(await resets.first().evaluate(el=>el.style.left),"100%");
    await mode("past").click();
    assert.equal(await depletion.count(),0);
    await setReset(5400);
    await mode("past").click();
    assert.equal(await resets.count(),0);
    assert.equal(await forecast.count(),0);
    assert.equal(await plot.locator("i").last().evaluate(el=>el.style.left),"100%");
    await mode("near").click();
    assert.equal(await resets.count(),1);
    await plot.press("Home");
    assert.match(await chart.locator("output").innerText(),/18%/);
    await plot.press("ArrowRight");
    assert.match(await chart.locator("output").innerText(),/19%/);
    await plot.click({position:{x:1,y:30}});
    assert.match(await chart.locator("output").innerText(),/18%/);
    const picker=chart.locator(".ds-pick-btn");
    const menu=chart.getByRole("listbox",{name:"AIと利用期間"});
    const option=index=>menu.getByRole("option").nth(index);
    const choose=async index=>{
      await picker.click();
      await option(index).click();
    };
    await picker.press("Enter");
    await option(0).press("ArrowDown");
    assert(await option(1).evaluate(node=>node===document.activeElement));
    await option(1).press("Enter");
    assert.match(await picker.textContent(),/Codex/);
    assert(await picker.evaluate(node=>node===document.activeElement));
    assert.equal(await plot.locator("i").count(),7);
    assert.equal(await forecast.count(),0);
    assert.equal(await resets.count(),1);
    assert.equal((await plot.locator("path").getAttribute("d")).split("M").length,3);
    await choose(2);
    assert.equal(await plot.count(),0);
    assert.match(await chart.innerText(),/記録が2件/);
    await choose(0);
    const compare=chart.locator(".ds-chip[data-trend-compare]");
    const checks=chart.locator("[data-trend-series]");
    await compare.click();
    assert.equal(await compare.getAttribute("aria-pressed"),"true");
    assert.equal(await picker.count(),0);
    assert.equal(await plot.locator("path").count(),4);
    assert.equal(await resets.count(),2);
    await mode("all").click();
    assert.equal(await resets.count(),4);
    assert.equal(await forecast.count(),1);
    assert(+await forecast.getAttribute("x2")<10);
    await checks.first().uncheck();
    assert.equal(await forecast.count(),0);
    assert.equal(await resets.count(),3);
    await checks.first().check();
    await mode("near").click();
    const values=chart.locator(".ai-trend-values b");
    await plot.press("Home");
    assert.deepEqual(await values.allTextContents(),["18%","—","—","52%"]);
    await plot.press("End");
    assert.deepEqual(await values.allTextContents(),["66%","28%","92%","99%"]);
    await plot.press("ArrowLeft");
    assert.deepEqual(await values.allTextContents(),["64%","21%","—","99%"]);
    for(const i of [3,2,1]) await checks.nth(i).uncheck();
    assert.equal(await plot.locator("path").count(),1);
    assert(await checks.first().isDisabled());
    for(const i of [1,2,3]) await checks.nth(i).check();
    await compare.click();
    assert.equal(await compare.getAttribute("aria-pressed"),"false");
    assert.match(await picker.textContent(),/Claude Code/);
    assert.equal(await plot.locator("i").count(),11);
    await setReset(36000);
    for(const width of [1280,820,390,320]){
      if(width===320) await page.emulateMedia({colorScheme:"dark"});
      await page.setViewportSize({width,height:900});
      await page.locator(".ai-nav").scrollIntoViewIfNeeded();
      assert(await chart.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      if (process.argv[5]) await chart.screenshot({path:process.argv[5]+"/trend-"+width+".png"});
      await picker.click();
      const menuBox=await menu.boundingBox();
      assert(menuBox && menuBox.x>=0 && menuBox.x+menuBox.width<=width+1);
      if (process.argv[5]) await page.screenshot({path:process.argv[5]+"/picker-"+width+".png"});
      await option(0).press("Escape");
      assert.equal(await picker.getAttribute("aria-expanded"),"false");
      assert(await picker.evaluate(node=>node===document.activeElement));
      await compare.click();
      assert.equal(await depletion.count(),1);
      assert(await chart.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await chart.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
      if (process.argv[5]) await chart.screenshot({path:process.argv[5]+"/compare-"+width+".png"});
      await compare.click();
      await openTab("overview");
      await page.locator(".ai-next").waitFor();
      assert(await page.locator(".ai-next,.ai-tabs,.ai-nav,.ai-details-head,.ai-compare,.ai-window").evaluateAll(xs=>xs.every(x=>x.scrollWidth<=x.clientWidth+1)));
      const detailsTop=await page.locator(".ai-details-head").evaluate(el=>el.getBoundingClientRect().top+document.scrollingElement.scrollTop);
      assert(detailsTop<(width>=820 ? 900 : 1500),"details start at "+detailsTop+" for width "+width);
      const toggle=page.locator(".ai-watch-toggle");
      if (await toggle.isVisible()) await toggle.click();
      assert.equal(await page.locator(".ai-provider.ready").count(),2);
      assert.match(await page.locator(".ai-provider.ready").first().innerText(),/前回値/);
      await page.locator(".ai-provider.waiting summary").click();
      assert.match(await page.locator(".ai-provider.waiting").innerText(),/再取得待ち/);
      assert(await page.locator(".ai-provider,.ai-watch,.ai-suggestion").evaluateAll(xs=>xs.every(x=>x.scrollWidth<=x.clientWidth+1)));
      await page.locator(".ai-provider.waiting summary").click();
      if (await toggle.isVisible()) await toggle.click();
      const windows=page.locator(".ai-window");
      assert.match(await windows.first().innerText(),/34%/);
      await windows.first().locator(".ai-window-info summary").last().click();
      await page.locator("[data-ai-sort=left]").click();
      assert.match(await windows.first().innerText(),/温存ライン以下/);
      assert.match(await windows.first().innerText(),/DayShirube AI/);
      assert.match(await windows.last().innerText(),/更新待ち/);
      assert.equal(await windows.last().locator("strong").innerText(),"—");
      assert.match(await windows.last().locator("details[data-detail-key^=window-]").textContent(),/残り 1%/);
      assert.equal(await windows.nth(1).locator("details[open]").count(),1);
      await page.locator("[data-ai-sort=reset]").click();
      await windows.first().locator(".ai-window-info summary").last().click();
      await page.locator(".ai-nav").scrollIntoViewIfNeeded();
      if(process.argv[5]) await page.screenshot({path:process.argv[5]+"/dashboard-"+width+".png"});
      await openTab("usage");
      await chart.waitFor();
    }
    await openTab("overview");
    await page.locator(".ai-next").waitFor();
    await page.evaluate(()=>{
      const agents=CH.agents;
      try {
        CH.agents=agents.map(({modes,...a})=>a);
        render(false);
      } finally { CH.agents=agents; }
    });
    await page.locator(".ai-options a[href*='tab=ai']").waitFor();
    assert.equal(await page.locator("[data-ai-start]").count(),0);
    await page.evaluate(()=>{
      const rows=allowanceState.rows;
      try {
        allowanceState.rows=rows.map(x=>({...x,reset:null,previousReset:x.reset}));
        render(false);
      } finally { allowanceState.rows=rows; }
    });
    await page.locator("[data-ai-inspect]").click();
    assert.match(await page.locator(".ai-provider[open]").first().innerText(),/同時取得/);
    await page.locator(".ai-watch-toggle").click();
    await page.evaluate(()=>render(false));
    await page.locator(".ai-diagnostics summary").click();
    const workPicker = page.locator("[data-ai-kind] + [data-ai-form-pick]");
    const workButton = workPicker.locator(".ds-pick-btn");
    await workButton.press("Enter");
    await workPicker.locator('[data-v="build"]').press("Enter");
    assert(await workButton.evaluate(node=>node===document.activeElement));
    assert.equal(await page.locator(".ai-next h2").textContent(),"Codex");
    await workButton.click();
    await workPicker.locator('[data-v="review"]').click();
    await page.locator("[data-ai-policy=save]").click();
    assert(await page.locator(".ai-diagnostics").evaluate(d=>d.open));
    assert.equal(await page.locator(".ai-compare").evaluate(x=>x.style.getPropertyValue("--reserve")),"40%");
    assert.equal(await page.locator(".ai-window.limited").count(),2);
    assert.equal(await page.locator(".ai-next [data-ai-task]").count(),0);
    assert.equal(await page.locator("[data-ai-policy=save]").getAttribute("aria-pressed"),"true");
    assert.equal(await page.locator(".ai-next h2").textContent(),"Codex");
    await page.locator(".ai-tabs a[href$=stats]").click();
    await page.locator(".ai-next").waitFor({state:"detached"});
    assert.equal(await page.locator(".ai-job").count(),1);
    await page.locator(".ai-activity summary").click();
    assert.match(await page.locator(".ai-activity").innerText(),/期限・予定順で選択/);
    assert.match(await page.locator(".ai-activity").innerText(),/1,234/);
    assert.match(await page.locator(".ai-activity").innerText(),/短縮時間 25分/);
    assert.equal(await page.evaluate(()=>aiDashboard.estimate({},0)),null);
    for(const [k,v] of Object.entries({claude:3000,codex:0,cloud:0,extra:0,value:300}))
      await page.locator('[data-fee="'+k+'"]').fill(String(v));
    for(const [k,v] of Object.entries({minutes:10,saved:20,hourly:1000}))
      await page.locator('[data-fee="'+k+'"]').fill(String(v));
    const week=await page.locator("[data-weekly]").innerText();
    assert.match(week,/90.*240/);
    assert.match(week,/2,600/);
    const cost=await page.locator("[data-cost-output]").innerText();
    assert.match(cost,/1,400/);
    assert.match(cost,/700/);
    await page.locator(".ai-cost summary").click();
    assert.match(await page.locator("[data-cost-output]").innerText(),/350/);
    await page.setViewportSize({width:1280,height:900});
    if(process.argv[5]) await page.locator(".ai-cost").screenshot({path:process.argv[5]+"/cost.png"});
    await page.locator(".ai-job [data-ai-try]").click();
    await page.locator(".spare-form").waitFor();
    assert.equal(await page.locator("[data-spare-field=agent]").inputValue(),"claude");
    await page.locator(".ai-tabs a[href$=overview]").click();
    await page.locator("[data-ai-start]").click();
    await page.locator("#chat-routing").waitFor();
    assert.equal(await page.locator("#chat-routing [name=policy]").inputValue(),"save");
    await page.locator("#chat-routing textarea").fill("レビュー");
    await page.waitForFunction(()=>document.querySelector("#chat-routing [value=send]")?.textContent.includes("Codex"));
    assert.deepEqual(posts,[]);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
