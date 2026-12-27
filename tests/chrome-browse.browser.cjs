// Exercise the extension's isolated script against locally routed, synthetic pages.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const site = "https://docs.example.org";
    const urls = [];
    await page.route("**/*", route => {
      urls.push(route.request().url());
      return route.fulfill({contentType:"text/html",body:
        '<form role="search" method="get" action="/search"><input name="q"><input type="hidden" name="extra" value="ignored"></form>'+
        '<a href="/docs/windows">Windows</a><details><summary>Guide</summary>Page</details>'+
        '<a href="/docs/checkout">Next</a><a href="https://other.example.org/docs">External</a>'+
        '<a href="/search?q=other">New search</a><a href="/help">Twice</a><a href="/docs/two">Twice</a>'+
        '<button>Save</button><a href="/docs/page" download>File</a>'});
    });
    await page.addInitScript({content:require("node:fs").readFileSync(require.resolve("../chrome/browse/read.js"), "utf8")+"\nwindow.readingStep=readingStep;"});
    await page.goto(site+"/help");
    const step = (text,apply=false,kind="open") => page.evaluate(([text,apply,kind])=>
      readingStep(location.origin,{text,kind},"nonce",apply,Date.now()+5000),[text,apply,kind]);
    for(const text of ["Next","External","Save","File","missing","New search","Twice"]) assert.equal(await step(text),false);
    assert.equal(await step("リモート接続",false,"search"),site+"/search?q="+encodeURIComponent("リモート接続"));
    assert.equal(await step("Guide"),"expand");
    assert.ok(await step("Guide",true));
    assert.ok(await page.locator("details").evaluate(e=>e.open));
    assert.equal(await step("Windows"),site+"/docs/windows");
    await page.evaluate(()=>document.querySelector("a").href="/docs/different");
    assert.equal(await step("Windows",true),false);
    assert.equal(await step("remote help",false,"search"),site+"/search?q=remote+help");
    await Promise.all([page.waitForURL("**/search?q=remote+help"),step("remote help",true,"search")]);
    assert.equal(await step("Windows"),site+"/docs/windows");
    await Promise.all([page.waitForURL("**/docs/windows"),step("Windows",true)]);
    await page.evaluate(()=>document.body.insertAdjacentHTML("beforeend",'<input type="password">'));
    assert.equal(await step("Guide"),false);
    assert.equal(urls.length,3);
    await page.goto(site+"/docs?token=fake");
    assert.equal(await step("Windows"),false);
    await page.goto("https://remotedesktop.google.com/access");
    assert.equal(await step("Windows"),false);
    await page.goto(site+"/docs");
    await page.addScriptTag({path:require.resolve("../chrome/browse/chrome-highlight.js")});
    await page.evaluate(()=>{(window.chrome ||= {}).i18n={getUILanguage:()=>"ja"}});
    const present=()=>page.locator("[data-dayshirube-guide]").count();
    const show=(labels,ms=5000)=>page.evaluate(([list,time])=>showChromeGuide(location.origin,list,Date.now()+time),[labels,ms]);
    for(const label of ["Next","External","File","Twice","missing","Save"]) assert.equal(await show([label]),false);
    assert.equal(await show(["Guide"],-10),false);
    assert.ok(await show(["Windows","検索欄"]));
    assert.equal(await present(),1);
    await page.evaluate(()=>document.querySelector("a").href="/docs/changed");
    const gone=()=>page.locator("[data-dayshirube-guide]").waitFor({state:"detached",timeout:2500});
    await gone();
    assert.ok(await show(["Guide"]));
    await page.evaluate(()=>document.body.insertAdjacentHTML("beforeend",'<input type="password">'));
    await gone();
    assert.equal(await show(["Guide"]),false);
    await page.evaluate(()=>document.querySelector("input[type=password]").remove());
    assert.ok(await show(["検索欄"],350));
    await gone();
    assert.ok(await show(["Guide"]));
    await page.evaluate(()=>history.pushState(null,"","/checkout"));
    await gone();
    assert.equal(await show(["Guide"]),false);
    await page.addScriptTag({path:require.resolve("../app/js/features/chat-chrome-browse.js")});
    const results=await page.evaluate(async()=>{
      const origin=location.origin;
      const run={job:"one"};
      window.CH={runs:{one:run}}; window.DSUI={toast:()=>{}}; window.tr=s=>s;
      const task=()=>chatChromeBrowse({url:origin,value:"help",steps:["Guide"]},run);
      const call=DayShirubeHost.chromeBrowse;
      const claim={origin,action:"claim"};
      const first=task();
      const wrong=call({...claim,origin:"https://other.example.org"}).status;
      const plan=call(claim);
      const repeat=call(claim).status;
      const check={origin,action:"check",ticket:plan.ticket};
      const active=call(check).status;
      DayShirubeHost.endChromeBrowse();
      const cancelled=!!(await first).error;
      const second=task();
      const next=call(claim);
      const stale=call(check).status;
      call({origin,ticket:next.ticket,action:"done"});
      return [wrong,plan.query,repeat,active,cancelled,stale,!!(await second).screen];
    });
    assert.deepEqual(results,["stop","help","stop","ok",true,"stop",true]);
    console.log("PASS: Chrome reading steps, origin isolation and cancellation");
  } finally { await browser.close(); }
})().catch(error=>{ console.error(error);process.exitCode=1; });
