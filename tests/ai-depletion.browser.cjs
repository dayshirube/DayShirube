const assert=require("node:assert/strict");
const launch=require("./browser-launch.cjs");
(async()=>{
  const browser=await launch();
  try {
    const page=await browser.newPage({reducedMotion:"reduce"});
    page.setDefaultTimeout(10000);
    const now=Date.now()/1000;
    const item={kind:"ai-depletion",id:"low",title:"Codex",created:now,seen:0,
      link:JSON.stringify(["5h",15,now+1800,now+7200])};
    await page.route("**/api/notify-history",r=>r.fulfill({json:{unread:1,through:1,items:[item]}}));
    const agents=["codex","claude"].map(id=>({id,ok:true,modes:[["safe","Safe"]]}));
    const rows=[{name:"Codex",left:35},{name:"Claude Code",left:78},{name:"Claude Code",left:43}]
      .map((r,i)=>({...r,period:i===2?"7d":"5h",points:[],at:now-30,reset:now+7200}));
    const posts=[];
    await page.route("**/api/chat",async r=>{
      if (r.request().method()!=="GET") {posts.push(r.request().method());return r.abort();}
      const data=await (await r.fetch()).json();
      for (const a of data.agents) if (["claude","codex"].includes(a.id)) {
        a.ok=true; a.modes=agents[0].modes;
      }
      await r.fulfill({json:data});
    });
    await page.route("**/api/claude?allowances=1",r=>r.fulfill({json:{rows}}));
    await page.goto(process.argv[4]+"/#/settings");
    await page.locator("#toast.warn").filter({hasText:"代替候補 Claude Code（残り 43%）"}).waitFor();
    assert.match(await page.locator("#toast .toast-act").innerText(),/Claude Codeで新規チャット/);
    await page.evaluate(async()=>{toastHide();await syncNotificationHistory();});
    await page.locator("#notifyDlg").waitFor({state:"detached"});
    await page.locator("#notifyBtn").evaluate(b=>b.click());
    await page.locator('[data-notify-filter="ai"]').click();
    const notice=page.locator('[data-notify-item="low"]');
    assert.match(await notice.innerText(),/Codex.*5時間.*使い切る予測.*リセット予定/);
    assert.match(await notice.innerText(),/代替候補 Claude Code（残り 43%）/);
    if (process.argv[5]) await notice.locator("..").screenshot({path:process.argv[5]+"/warning.png"});
    const excluded=await page.evaluate(({item,agents,rows,now})=>{
      const check=(a={},r={})=>depletionAlternative(item,[agents[0],{...agents[1],...a}],
        [rows[0],rows[1],{...rows[2],...r}],now);
      return [check({login_required:true}),check({modes:[["auto","Auto"]]}),
        check({},{at:now-4000}),check({},{reset:0}),check({},{left:15}),
        check({},{forecast:{left:0}}),check({ok:false})];
    },{item,agents,rows,now});
    assert.deepEqual(excluded,Array(7).fill(""));
    await page.evaluate(async()=>{
      await chatWhenReady();
      CH.agent="codex"; CH.draft="残す下書き"; chatSavePanes();
    });
    await page.locator("[data-depletion-switch]").click();
    await page.waitForURL("**/#/chat");
    assert.deepEqual(await page.evaluate(()=>[CH.agent,CH.mode,CH.draft,CH.panes.some(p=>p.draft==="残す下書き")]),
      ["claude","safe","",true]);
    assert.deepEqual(posts,[]);
    await page.locator("#notifyDlg").waitFor({state:"detached"});
    await page.locator("#notifyBtn").evaluate(b=>b.click());
    await page.evaluate(()=>NOTIFICATION_HISTORY.pending);
    await page.locator("[data-depletion-switch]").waitFor();
    await page.route("**/api/claude?allowances=1",r=>r.abort());
    await page.locator("[data-depletion-switch]").click();
    await page.locator("#toast.warn").filter({hasText:"候補を確認できません"}).waitFor();
    await page.locator("#notifyDlg").waitFor({state:"detached"});
    await page.locator("#notifyBtn").evaluate(b=>b.click());
    await page.evaluate(()=>syncNotificationHistory());
    assert.doesNotMatch(await notice.innerText(),/代替候補/);
    assert.match(await notice.innerText(),/残り 15%/);
    await notice.click();
    await page.waitForURL("**/#/claude");
    await page.unroute("**/api/claude?allowances=1");
    await page.route("**/api/claude?allowances=1",r=>r.fulfill({json:{rows}}));
    await page.evaluate(()=>NOTIFICATION_HISTORY.pending);
    await page.evaluate(()=>{sessionStorage.removeItem("ai-warning:low");return syncNotificationHistory();});
    await page.locator("#toast.warn .toast-act").click();
    await page.waitForURL("**/#/chat");
    assert.equal(await page.evaluate(()=>CH.agent),"claude");
    assert.deepEqual(posts,[]);
    await page.unrouteAll({behavior:"wait"});
  } finally {await browser.close();}
})().catch(e=>{console.error(e); process.exitCode=1;});
