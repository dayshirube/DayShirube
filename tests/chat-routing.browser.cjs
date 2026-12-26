// Use code-viewer-server.py --chat-agents. Block every chat POST.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ reducedMotion:"reduce" });
    await page.addInitScript(() => localStorage.setItem('focus-chat-tune', '1'));   // the AI pickers start folded without conversations
    const errors = [], sent = [];
    page.on("pageerror", e => { errors.push(e.message); console.error(e.message); });
    page.setDefaultTimeout(8000);
    let empty = false;
    await page.route(url => url.pathname === "/api/chat", async route => {
      if (route.request().method() === "POST") {
        sent.push(route.request().postDataJSON());
        return route.fulfill({ status:400, json:{error:"Test only"} });
      }
      const response = await route.fetch(), data = await response.json();
      for (const a of data.agents || []) if (["claude","codex"].includes(a.id)) a.ok = true;
      await route.fulfill({response,json:data});
    });
    await page.route(url => url.searchParams.has("allowances"), route => {
      const at = Date.now()/1000 - 20;
      return route.fulfill({json:{rows:empty ? [] : [
        {name:"Claude Code", period:"5h", at, left:32, reset:at+3600, forecast:{left:28}},
        {name:"Codex", period:"7d", at, left:85, reset:at+90000},
      ]}});
    });
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/chat");
    await page.locator(".chat-input").first().waitFor();
    const checks = await page.evaluate(() => {
      const prefs = {policy:"normal",build:"codex",plan:"claude",desk:"bridge-ai"};
      const a = [{id:"claude",ok:true,images:true},{id:"codex",ok:true,images:true},{id:"bridge-ai",ok:true,images:false}];
      const r = ["Claude Code","Codex","DayShirube AI"].map(name => ({name,left:80,at:4999,reset:6000}));
      const pick = (q, list, imgs = false) => chatRouting.choose(q,prefs,a,list,5000,imgs,false)?.id || "-";
      const stats=["claude","codex"].map((route,i)=>({route,job:"plan",used:3,skipped:1,good:4*i,revise:4*(1-i)}));
      const proven=(policy,list)=>chatRouting.choose("設計",{...prefs,policy},a,list,5000,false,false,null,stats).id;
      if(proven("normal",r)!=="codex" || proven("save",r)!=="claude" ||
         proven("normal",[r[0]])!=="claude") throw Error("Performance override");
      stats.forEach((x,i)=>Object.assign(x,{good:3,revise:1,timed:3,minutes:15*i}));
      if(proven("normal",r)!=="codex" || proven("save",r)!=="claude") throw Error("Savings");
      stats[0].timed=2;
      if(proven("normal",r)!=="claude") throw Error("Too few reports");
      const out = [pick("実装",r),pick("実装",[...r,{...r[1],left:0}]),pick("設計",[{...r[0],at:100}]),
        pick("設計",[{...r[0],reset:5000}]),pick("要約",[r[2]])];
      a[2].speeds = [["default","Default"]];
      return [...out,pick("要約",r),pick("要約",[r[2]],true)];
    });
    assert.deepEqual(checks, ["codex","claude","-","-","-","bridge-ai","-"]);
    assert.deepEqual(await page.evaluate(()=>["実装せずレビューして","テスト結果を要約","実装して"].map(chatRouting.classify)),["review","desk","build"]);
    const dlg = page.locator("#chat-routing");
    const open = async () => {
      await page.locator(".chat-pick:has([data-routing-open]) [data-chat-pick]").first().click();
      await page.locator("[data-routing-open]").first().click();
      await dlg.waitFor();
    };
    const ta = page.locator(".chat-input").first();
    await ta.fill("画面を実装して");
    await open();
    const send = dlg.locator("[value=send]");
    await dlg.getByText("Codexで送信").waitFor();
    await dlg.locator("[name=policy]").selectOption("use");
    assert.match(await send.innerText(), /Claude/);
    await dlg.locator("[name=policy]").selectOption("save");
    assert.match(await send.innerText(), /Codex/);
    await dlg.locator("summary").click();
    await dlg.locator("[name=plan]").selectOption("codex");
    await dlg.locator("button[value=save]").click();
    assert.equal(sent.length,0);
    await page.reload();
    await ta.fill("設計を考えて");
    await open();
    await dlg.getByText("Codexで送信").waitFor();
    assert.equal(await dlg.locator("[name=plan]").inputValue(), "codex");
    assert.equal(await dlg.locator("[name=policy]").inputValue(), "save");
    await dlg.locator("summary").click();
    for (const width of [1280,390]) {
      await page.setViewportSize({width,height:880});
      assert(await dlg.evaluate(el=>el.scrollWidth <= el.clientWidth+1));
      if (process.argv[5]) await dlg.screenshot({path:process.argv[5]+"/"+width+".png"});
    }
    await dlg.locator("summary").click();
    const mode = await page.evaluate(() => chatMode(chatAgent(), CH.mode));
    await send.click();
    await page.waitForTimeout(450);
    assert.equal(sent.length,1);
    assert.equal(sent[0].agent,"codex");
    assert.equal(sent[0].mode,mode);
    assert.match(sent[0].message,/設計を考えて/);
    empty = true;
    await page.reload();
    await open();
    await dlg.getByText(/候補なし/).waitFor();
    assert(await send.isDisabled());
    await dlg.locator('a[href="#/settings?tab=notify"]').click();
    await dlg.waitFor({state:"detached"});
    assert.match(page.url(), /#\/settings\?tab=notify/);
    assert.equal(sent.length,1);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(e => {console.error(e); process.exitCode=1;});
