// Use the code-viewer fixture. Optional PACK_REPORT points at an actual saved comparison.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const launch = require("./browser-launch.cjs");
(async () => {
  const browser = await launch();
  try {
    // Keep expanded screenshots inside the viewport to avoid crossing the chat breakpoint.
    const page = await browser.newPage({viewport:{width:1280,height:process.env.PACK_SHOTS ? 1650 : 850}, reducedMotion:"reduce"});
    page.setDefaultTimeout(6500);
    const errors = [], posts = [];
    page.on("pageerror", e => errors.push(e.message));
    const real = process.env.PACK_REPORT;
    const ref = real ? {report:path.basename(real),sha256:crypto.createHash("sha256").update(fs.readFileSync(real)).digest("hex")}
      : {report:"example.json",sha256:"a".repeat(64)};
    const endpoint = process.argv[4] + "/api/pack-release-card?" + new URLSearchParams(ref);
    assert.equal((await page.request.get(endpoint)).status(),403);
    assert.equal((await page.request.get(endpoint,{headers:{"X-Focus":"1","X-Bridge-Remote":"1"}})).status(),403);
    if (real) {
      const wrong = endpoint.replace("sha256="+ref.sha256, "sha256="+"0".repeat(64));
      assert.equal((await page.request.get(wrong,{headers:{"X-Focus":"1"}})).status(),404);
      const response = await page.request.get(endpoint,{headers:{"X-Focus":"1"}});
      assert.equal(response.status(),200);
      assert.equal((await response.json()).sha256,ref.sha256);
    }
    const fence = spec => "```packrelease\n" + JSON.stringify(spec) + "\n```";
    const sample = {state:"review",current:true,sha256:ref.sha256,counts:{changed:1,added:0,unchanged:3},
      blocked:0,reviews:1,errors:[],built:true,previous:"1.2.0",candidate:"1.3.0",delivery:4,books:[],book_status:"not_run",
      rows:[{id:"demo",name:"Demo",group:"changed",old:"3",version:"4",impact:"feature",review:["<img src=x onerror=alert(1)>"],
        errors:[],changes:{added:["a.txt"],removed:[],modified:["index.html"]}}]};
    const sessions = [{id:"example", title:"公開前の検査", agent:"codex"}];
    await page.addInitScript(() => {
      localStorage.setItem("focus-chat-panes", JSON.stringify([{cur:"example",agent:"codex"}]));
      localStorage.setItem("focus-edit", "on");
    });
    await page.route(url => url.pathname === "/api/chat/stream", r => r.fulfill({body:""}));
    await page.route(url => url.pathname === "/api/chat", r => {
      const req = r.request();
      if (req.method() === "POST") {
        if (req.postDataJSON()?.message) posts.push(req.postDataJSON());
        return r.fulfill({json:{}});
      }
      return r.fulfill({json:new URL(req.url()).searchParams.has("session")
        ? {history:[{role:"assistant",text:fence(ref)}]}
        : {sessions,agents:[{id:"codex",label:"Codex",ok:true,models:[],modes:[]}],cli:true}});
    });
    let mock = real ? null : sample;
    await page.route(url => url.pathname === "/api/pack-release-card", r => {
      assert.equal(r.request().headers()["x-focus"], "1");
      return mock ? r.fulfill({json:mock}) : r.continue();
    });
    await page.goto(process.argv[4] + "/?today=2026-11-23#/chat");
    const card = page.locator("ds-pack-release").last();
    const input = page.locator(".chat-input").first();
    const shot = async name => {
      if (process.env.PACK_SHOTS) await card.screenshot({path:path.join(process.env.PACK_SHOTS, name+".png")});
    };
    await card.locator(".prc-head").waitFor();
    await shot("summary");
    if (await card.locator(".prc-ai").count()) {
      await card.locator(".prc-group summary").first().click();
      await shot("analysis");
      await card.locator(".prc-group summary").first().click();
    }
    await card.locator(".prc-details > summary").first().click();
    const row = card.locator(".prc-row").first();
    await row.locator("summary").click();
    assert.ok(await row.locator(".prc-info").isVisible());
    if (!real) {
      assert.equal(await card.locator("img").count(),0);
      assert.match(await row.innerText(),/index.html/);
    }
    await shot("detail");
    await card.locator(".prc-details > summary").first().click();
    await input.fill("先の下書き");
    await card.locator("button").first().click();
    assert.match(await input.inputValue(),/^先の下書き\n.*承認・公開はしない/);
    if (!real) {
      assert.ok((await input.inputValue()).includes(ref.sha256));
      assert.match(await input.inputValue(), /pack-review/);
    }
    await card.locator("button").last().click();
    assert.match(await input.inputValue(),/保留/);
    await page.addStyleTag({content:"ds-pack-release {width:300px !important}"});
    await card.locator(".prc-head").waitFor();
    await shot("narrow");
    assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth+1));
    const add = text => page.evaluate(s => { CH.msgs.push({role:"assistant",text:s}); chatPaintLog(CH.ap); chatScroll(CH.ap); },text);
    mock = {...sample,ai:{decision:1,explained:0,fix:0,pending:0,source:"original.json",sha256:"e".repeat(64)},
      rows:[{...sample.rows[0],assessments:[{issue:"test",verdict:"decision",target:"pack.yaml",reason:"<img src=x> Verify scope"}]}]};
    await add(fence({...ref,report:"sample-review.json"}));
    await card.locator('.prc-group[data-verdict="decision"] summary').click();
    assert.match(await card.locator(".prc-group").innerText(),/Verify scope/);
    assert.equal(await card.locator("img").count(),0);
    await input.fill("");
    await card.locator("button").first().click();
    assert.match(await input.inputValue(),/本人の判断/);
    for (const [state,current,expected] of [["blocked",true,"blocked"],["review",false,"stale"],["incomplete",true,"incomplete"],["compared",true,"compared"]]) {
      mock = {...sample,state,current};
      await add(fence({...ref,report:expected+".json"}));
      await page.waitForFunction(s => [...document.querySelectorAll("ds-pack-release")].at(-1)?.dataset.state === s,expected);
      assert.equal(await card.locator("button").count(),2);
      assert.equal((await card.innerText()).includes("同梱の意向を下書き"),expected === "compared");
    }
    mock = {...sample,sha256:"c".repeat(64)};
    await add(fence({...ref,report:"mismatch.json"}));
    await card.getByText(/照合できません/).waitFor();
    assert.equal(await card.locator("button").count(),0);
    const test = (text, complete) => page.evaluate(([s,c])=>chatReplyHtml(s,D.root,c).includes("<ds-pack-release"),[text,complete]);
    assert.equal(await test(fence(ref),false),false);
    assert.equal(await test(fence({...ref,report:"../demo.json"}),true),false);
    assert.deepEqual(posts,[]);
    assert.deepEqual(errors,[]);
    console.log("chat pack release ok");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode=1; });
