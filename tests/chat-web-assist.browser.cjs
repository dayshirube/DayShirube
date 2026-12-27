// Exercise the panel and the exact isolated script shipped in DayShirube.swift using a local fixture.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const origin = process.argv[4] || "http://127.0.0.1:8976";
    const script = fs.readFileSync(require.resolve("../tools/mac_desktop/DayShirube.swift"), "utf8")
      .split('let WEB_ASSIST_JS = #"""')[1].split('"""#')[0];
    // Windows uses WebView2 for page operations, with no Mac Keychain or Chrome integration.
    const win = await browser.newPage();
    await win.addInitScript(() => {
      window.dayShirubeWeb = { postMessage(m) {
        if (m.op === "webAssistInfo") DayShirubeHost.webAssistResult({key:m.key, result:{background:true}});
        if (m.op === "show" && m.nav) DayShirubeHost.webEvent({id:m.id, url:m.url, loading:false});
      } };
    });
    await win.goto(origin + "/#/chat");
    await win.waitForFunction(() => CH.restored && WEB_NATIVE);
    assert.equal(await win.evaluate(() => chatWebAssist.background()), true);
    assert.equal(await win.evaluate(() => webLibNative()), false);
    assert.equal(await win.evaluate(() => document.documentElement.classList.contains("mac-window")), false);
    assert.equal(await win.evaluate(() => webPasswordButton(null)), "");
    await win.close();

    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => {
      window.sent = [];
      // The app: it reports a page as loaded, and answers whether it can work on a page that is not on screen.
      window.canBehind = true;
      window.webkit = { messageHandlers: { dsWeb: { postMessage: m => {
        sent.push(m);
        if (m.op === "chromeOpen") setTimeout(() => DayShirubeHost.webAssistResult({key:m.key, result:{opened:true}}));
        if (m.op === "chromeBrowseInfo") setTimeout(() => DayShirubeHost.webAssistResult({key:m.key, result:{browse:true}}));
        if (m.op === "webAssistInfo" && window.canBehind) setTimeout(() => DayShirubeHost.webAssistResult({ key: m.key, result: { background: true } }));
        if (m.op === "webAssistLoad" || (m.op === "show" && m.nav)) setTimeout(() => DayShirubeHost.webEvent({ id: m.id, url: m.url, title: "Page", loading: false }));
      } } } };
    });
    await page.route(url => url.pathname === "/api/chat", r => r.fulfill({json:{sessions:[],cli:true,ok:true}}));
    await page.goto(origin + "/#/chat");
    await page.waitForFunction(() => CH.restored && CH.cli && WEB_NATIVE);
    const url = "https://example.org";
    let sequence = 0;
    async function run(args) {
      const id = "web-" + ++sequence;
      const posted = page.waitForRequest(req => req.method() === "POST" &&
        req.url().endsWith("/api/chat") && req.postDataJSON()?.id === id && req.postDataJSON().action === "screen-result");
      await page.evaluate(({id,op}) => {
        const run = CH.runs.job ||= {job:"job", msgs:CH.msgs, agent:"codex", started:Date.now()};
        chatApply(run, {events:[{k:"screen-web", id, at:Date.now()/1000, ...op}], next:1});
      }, {id,op:{url,...args}});
      const reply = (await posted).postDataJSON();
      assert.equal(reply.action, "screen-result");
      assert.equal(reply.job, "job");
      return reply.result;
    }
    assert.match((await run({op:"chrome-open",url:url+"/access"})).screen, /Handed the URL/);
    assert.equal(await page.evaluate(() => sent.some(m=>m.op==="webAssist" || m.op==="show" && m.nav)), false);
    assert.match((await run({op:"web-open"})).screen, /Opened/);
    await page.waitForFunction(() => sent.some(m => m.op === "show"));
    assert.match((await run({op:"web-look",url:"https://other.org"})).error, /web-open first/);
    assert.equal(await page.evaluate(() => sent.some(m=>m.op==="webAssist")),false);
    const answer = run({op:"web-look"});
    await page.waitForFunction(() => sent.some(m=>m.op==="webAssist"));
    await page.evaluate(() => {
      const request = sent.find(m=>m.op==="webAssist");
      DayShirubeHost.webAssistResult({key:"wrong",result:{screen:"wrong"}});
      DayShirubeHost.webAssistResult({key:request.key,result:{screen:"right"}});
    });
    assert.equal((await answer).screen,"right");
    const stale = run({op:"web-look"});
    await page.waitForFunction(() => sent.filter(m=>m.op==="webAssist").length === 2);
    await page.evaluate(() => {
      const {id, key} = sent.filter(m => m.op === "webAssist").at(-1);
      DayShirubeHost.webEvent({id,url:"https://example.org/another"});
      DayShirubeHost.webAssistResult({key,result:{screen:"old page"}});
    });
    assert.match((await stale).error,/changed/);

    // The person is in another conversation: open, read and fill go on out of sight, and nothing moves on their screen.
    await page.evaluate(() => {
      CH.list = ["here", "away"].map(id => ({ id, title: id, agent: "codex" }));
      CH.runs.job.sid = "away"; CH.runs.job.msgs = [];
      CH.panes[CH.ap].cur = "here"; CH.panes[CH.ap].msgs = []; chatPanelSwitch(); render(false);
    });
    const where = () => page.evaluate(() => [route(), CH.cur, drawer.classList.contains("open")]);
    const before = await where();
    assert.deepEqual(before.slice(0, 2), ["chat", "here"]);
    assert.match((await run({op:"web-open"})).screen, /has loaded/);
    const wid = await page.evaluate(() => sent.find(m => m.op === "webAssistLoad").id);
    for (const args of [{op:"web-look"}, {op:"web-fill", target:{ref:1,text:"Search"}, value:"test"}]) {
      const reply = run(args);
      await page.waitForFunction(op => sent.some(m => m.op === "webAssist" && m.action === op && m.background), args.op);
      await page.evaluate(({op,wid}) => {
        const request = sent.find(m => m.op === "webAssist" && m.action === op && m.background);
        if (request.id !== wid) throw Error("another tab");
        DayShirubeHost.webAssistResult({key:request.key,result:{screen:"done " + op}});
      }, {op:args.op,wid});
      assert.equal((await reply).screen, "done " + args.op);
    }
    assert.deepEqual(await where(), before);
    assert.equal(await page.locator("#toast.show").count(), 0);
    // The app is told to keep the page although its conversation is not on screen.
    assert.ok(await page.evaluate(id => sent.filter(m => m.op === "sync").at(-1).ids.includes(id), wid));
    // Another conversation's tab is never used.
    assert.match((await run({op:"web-look",url:"https://other.org"})).error, /web-open first/);
    // Pointing at a button waits for the person, who then finds the same page on the right without a new load.
    const review = run({op:"web-review", target:{ref:2,text:"Send"}});
    await page.waitForSelector("#toast.show .toast-act");
    assert.deepEqual(await where(), before);
    await page.evaluate(() => { sent.length = 0; });
    await page.click("#toast .toast-act");
    await page.waitForFunction(() => sent.some(m => m.op === "webAssist" && m.action === "web-review"));
    await page.evaluate(() => DayShirubeHost.webAssistResult({key:sent.find(m => m.action === "web-review").key,result:{screen:"shown"}}));
    assert.equal((await review).screen, "shown");
    assert.deepEqual(await page.evaluate(id => [CH.cur, drawer.classList.contains("open"),
      sent.filter(m => m.op === "show").every(m => m.id === id && !m.nav), sent.find(m => m.action === "web-review").background], wid),
      ["away", true, true, false]);
    const guiding = run({op:"chrome-guide",steps:["Details"]});
    const guide = await page.waitForFunction(origin => {
      const r = DayShirubeHost.chromeBrowse({origin,action:"claim"});
      return r.status === "guide" ? r : false;
    },url,{timeout:5000});
    const data = await guide.jsonValue();
    assert.equal(data.steps,undefined);
    assert.deepEqual(data.labels,["Details"]);
    await page.evaluate(({origin,ticket})=>DayShirubeHost.chromeBrowse({origin,ticket,action:"shown"}),
      {origin:url,ticket:data.ticket});
    assert.match((await guiding).screen,/first highlight/);
    const browsing = run({op:"chrome-browse", value:"news", steps:["Details"]});
    const plan = await page.waitForFunction(origin => {
      const result = DayShirubeHost.chromeBrowse({origin, action:"claim"});
      return result.status === "plan" ? result : false;
    }, url, {timeout:5000});
    assert.deepEqual((await plan.jsonValue()).steps, ["Details"]);
    await page.evaluate(({origin, ticket}) => DayShirubeHost.chromeBrowse({origin, action:"done", ticket}),
      {origin:url, ticket:(await plan.jsonValue()).ticket});
    assert.match((await browsing).screen, /No page contents/);
    assert.deepEqual(errors, []);
    await page.route(url + "/**", r => r.fulfill({contentType:"text/html",body:
      '<h1>People</h1><button onclick="window.pressed=true">Invite</button><label>Search<input></label>' +
      '<input type="hidden" value="hidden-value"><p hidden>hidden-text</p><textarea>draft</textarea>' +
      '<label><textarea>draft private</textarea></label><p>123456</p><button><code>private-code</code></button>' +
      '<input aria-label="Personal" value="private-value"><input aria-label="API key">'}));
    await page.goto(url + "/users");
    const act = args => page.evaluate(({script, request}) => new Function("request",script)(request),
      {script,request:{origin:url,job:"job",...args}});
    const outline = (await act({action:"web-look"})).screen;
    assert.match(outline,/People/);
    assert.doesNotMatch(outline,/hidden-value|hidden-text|draft|123456|private-code|private-value|API key/);
    const ref = name => Number(outline.match(new RegExp("\\[(\\d+)\\] (?:field|review) "+name))[1]);
    const fill = {action:"web-fill",ref:ref("Search"),label:"Search",value:"abc"};
    assert.ok((await act({...fill,job:"other"})).error);
    assert.ok((await act({...fill,label:"Different"})).error);
    assert.ok((await act({...fill,origin:"https://other.org"})).error);
    assert.ok((await act({...fill,ref:ref("Personal"),label:"Personal"})).error);
    await page.evaluate(()=>document.querySelector("input").type="email");
    assert.ok((await act(fill)).error);
    await page.evaluate(()=>document.querySelector("input").type="text");
    assert.match((await act(fill)).screen,/filled/);
    assert.equal(await page.locator("label input").inputValue(),"abc");
    assert.ok((await act(fill)).error);
    const point = {action:"web-review",ref:ref("Invite"),label:"Invite"};
    assert.match((await act(point)).screen,/Highlighted/);
    assert.equal(await page.evaluate(()=>!!window.pressed),false);
    await page.evaluate(()=>history.pushState({}, "", "/changed"));
    assert.ok((await act(point)).error);
    await page.evaluate(()=>document.querySelector("input").type="password");
    assert.ok((await act({action:"web-look"})).error);
    console.log("Web assistance: approval scope, panel, page isolation, stale references, handoff OK");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode=1; });
