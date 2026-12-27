// A real isolated code-viewer fixture serves /api/chat-visuals. Only chat replies are mocked.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async () => {
  assert(process.env.DAYSHIRUBE_TEST_PIPE || process.env.VISUAL_FIXTURE, "Use tests/verify.py or an isolated VISUAL_FIXTURE");
  const browser = await launch();
  try {
    const en = process.env.GUIDE_LANG === "en", L = (a,b) => en ? b : a;
    const page = await browser.newPage({viewport:{width:1440,height:900},reducedMotion:"reduce",locale:L("ja-JP","en-US")});
    const errors = [], sent = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(8000);
    const sessions = ["plan","other"].map((id,i)=>({id,agent:"claude",title:i ? L("予算の相談","Budget review") : L("費用の試算","Cost estimate")}));
    const name = L("利用料の試算","Subscription estimate"), title = L("月別の費用","Monthly costs");
    const answer = [
      L("|月|金額|\n|---|---|\n|4月|800|\n|5月|900|","|Month|Cost|\n|---|---|\n|Apr|800|\n|May|900|"),
      L("人数を変えて試算できます。","Adjust the number of people to try a new estimate."),
      "```widget\n"+`<div class="card"><b>${name}</b>
        <p class="sub">${L("1人あたり月額 800 円","¥800 per person per month")}</p>
        <strong style="font-size:28px" id="total">¥24,000</strong>
        <input id="qty" type="range" style="width:100%" min="1" max="100" value="30">
        <input id="memo" placeholder="${L("メモ","Notes")}"><input id="pin" type="password">
        <button class="primary" id="draft">${L("この条件で相談","Discuss")}</button>
        <script>qty.oninput=()=>total.textContent="¥"+(qty.value*800).toLocaleString("en-US");
          draft.onclick=()=>DayShirube.draft("Discuss "+qty.value);<\/script></div>`+"\n```"
    ].join("\n\n");
    await page.addInitScript(en=>{
      if (top !== window) return;
      localStorage.setItem("focus-chat-panes",JSON.stringify([{cur:"plan"}]));
      if (en) {
        let data;
        Object.defineProperty(window,"TASK_DATA",{configurable:true,get:()=>data,set(v){data=v;data.ui={...data.ui,language:"en"};}});
      }
    },en);
    if (en) await page.route(u=>u.pathname==="/api/data",async r=>r.fulfill({json:{data:await page.evaluate(()=>window.TASK_DATA)}}));
    await page.route("**/api/chat/stream?**",r=>r.fulfill({status:503,body:""}));
    await page.route(u=>u.pathname==="/api/chat",r=>{
      const sid=new URL(r.request().url()).searchParams.get("session");
      if (r.request().method()==="POST" && r.request().postDataJSON().message) {
        sent.push(r.request().postDataJSON().message);
        return r.fulfill({json:{job:"revision"}});
      }
      if (new URL(r.request().url()).searchParams.get("job")==="revision") {
        const text="```widget\n<div>"+(sent.length===1 ? "Updated estimate" : "Alternative")+"</div>\n```";
        return r.fulfill({json:{events:[{k:"delta",text},{k:"done",ok:true}],next:2,done:true}});
      }
      return r.fulfill({json:sid ? {history:[{role:"user",text:sessionTitle(sid)},{role:"assistant",text:sid==="plan" ? answer : L("予算を見直しましょう。","Let’s review the budget.")}]} : {sessions,cli:true}});
    });
    function sessionTitle(sid) { return sessions.find(x=>x.id===sid)?.title || sid; }
    await page.goto((process.argv[4] || "http://127.0.0.1:8976")+"/#/chat",{waitUntil:"domcontentloaded"});
    const messages = page.locator(".chat-log [data-visual-open]");
    const side = page.frameLocator("#drawer .cw-frame");
    const library = page.locator("#drawer .visual-library");
    const items = library.locator("[data-visual-load]");
    const load = page.locator('#drawer [data-chp-open="visuals"]');
    const action = name => page.locator("#drawer [data-visual-"+name+"]");
    const stored = () => page.evaluate(()=>api("/api/chat-visuals",{action:"list"}));
    const save = async (title,mode="save")=>{
      await action(mode).click();
      const input = page.locator("dialog.ask input");
      await input.fill(title);
      const done = page.waitForResponse(r=>r.url().endsWith("/api/chat-visuals") && r.request().postDataJSON()?.action==="save");
      await input.press("Enter");
      const response=await done;
      assert.equal(response.status(),200,await response.text());
      return (await response.json()).id;
    };
    for (const header of ["X-Bridge-Remote","X-Screen-AI"]) {
      const result = await page.request.post(new URL("/api/chat-visuals",page.url()).href,
        {headers:{"X-Focus":"1",[header]:"1"},data:{action:"list"}});
      assert.equal(result.status(),403);
    }
    // Wait for the inline estimate to finish laying out the reply before clicking its table.
    await page.frameLocator(".chat-log .cw-frame").locator("#qty").waitFor();
    await messages.first().click();
    await save(title);
    await messages.last().click();
    await side.locator("#memo").fill("omit-text");
    await side.locator("#pin").fill("omit-pin");
    await side.locator("#qty").press("End");
    await side.getByText("¥80,000").waitFor();
    const id = await save(name);
    const data = await page.evaluate(id=>api("/api/chat-visuals",{action:"get",id}),id);
    assert.deepEqual(data.fields,[["range","100"]]);
    assert(!JSON.stringify(data).includes("omit-"));
    assert.equal((await stored()).items.length,2);
    await page.reload({waitUntil:"domcontentloaded"});
    await messages.first().waitFor();
    await page.locator('[data-chat-open="other"]').click();
    await page.locator(".chat-log").getByText(L("予算を見直しましょう。","Let’s review the budget.")).waitFor();
    await page.locator("[data-chat-panel]").click();
    await load.click();
    await items.first().waitFor();
    assert.equal(await items.count(),2);
    assert((await items.first().innerText()).includes(name));
    if (process.env.LIBRARY_SHOT) {
      await page.locator("#toast.show").waitFor({state:"hidden"});
      await page.screenshot({path:process.env.LIBRARY_SHOT+".png"});
    }
    await library.locator("input").fill(title);
    assert.equal(await items.count(),1);
    await items.first().click();
    await page.locator("#drawer .visual-body table").waitFor();
    assert.equal(await page.locator("#drawer tbody tr").count(),2);
    await load.click();
    await items.first().click();
    await side.getByText("¥80,000").waitFor();
    assert.equal(await side.locator("#memo").inputValue(),"");
    assert.equal(await side.locator("#pin").inputValue(),"");
    assert.equal(await page.locator("#drawer .cw-frame").getAttribute("sandbox"),"allow-scripts");
    await side.locator("#draft").click();
    await page.waitForFunction(()=>document.querySelector(".chat-input").value==="Discuss 100");
    await side.locator("#qty").press("Home");
    await action("revise").click();
    const prompt=await page.locator(".chat-input").inputValue();
    assert(prompt.includes("widget") && prompt.includes("qty") && prompt.endsWith("Discuss 100"));
    assert.equal(sent.length,0);
    await page.locator(".chat-input").press("Enter");
    await action("compare").click();
    await page.frameLocator("#drawer .visual-current iframe").getByText("Updated estimate").waitFor();
    await page.frameLocator("#drawer .visual-before iframe").getByText("¥800",{exact:true}).waitFor();
    assert.equal(sent.length,1);
    const versions = page.locator("#drawer .visual-history");
    await versions.locator("summary").click();
    async function annotate(index, name, reason) {
      await versions.locator(`[data-version-edit="${index}"]`).click();
      const dialog = page.locator("dialog.visual-edit");
      await dialog.locator("input").fill(name);
      await dialog.locator("textarea").fill(reason);
      await dialog.locator('[value="ok"]').click();
      await dialog.waitFor({state:"detached"});
    }
    await annotate(0,"Initial","Base rate");
    await annotate(1,"Changed","Higher rate");
    await action("undo").click();
    await side.getByText("¥800",{exact:true}).waitFor();
    await action("revise").click();
    await page.locator(".chat-input").press("Enter");
    await side.getByText("Alternative").waitFor();
    assert.equal(await versions.locator(".visual-revision").count(),3);
    await versions.locator('[data-version-restore="1"]').click();
    await side.getByText("Updated estimate").waitFor();
    const historyId = await save("All versions","save-history");
    const saved = await page.evaluate(id=>api("/api/chat-visuals",{action:"get",id}),historyId);
    assert.equal(saved.revision,1);
    assert.deepEqual(saved.versions.map(v=>v.parent),[null,0,0]);
    assert.deepEqual(saved.versions.map(v=>v.versionName),["Initial","Changed",undefined]);
    assert.deepEqual(saved.versions.map(v=>v.changeReason),["Base rate","Higher rate",undefined]);
    assert.deepEqual(saved.versions[0].fields,[["range","1"]]);
    assert(!JSON.stringify(saved).includes("omit-"));
    await page.reload({waitUntil:"domcontentloaded"});
    await messages.first().waitFor();
    await page.locator("[data-chat-panel]").click();
    await load.click();
    await items.first().getByText("All versions").click();
    await side.getByText("Updated estimate").waitFor();
    await versions.locator("summary").click();
    assert((await versions.locator("summary").innerText()).includes("Changed"));
    assert.equal(await versions.locator(".visual-reason").last().innerText(),"Base rate");
    await action("revise").click();
    assert(!(await page.locator(".chat-input").inputValue()).includes("Higher rate"));
    await versions.locator('[data-version-restore="2"]').click();
    await side.getByText("Alternative").waitFor();
    const copyId = await save("Current only");
    const single = await page.evaluate(id=>api("/api/chat-visuals",{action:"get",id}),copyId);
    assert(!("versions" in single) && single.src.includes("Alternative"));
    await action("undo").click();
    await side.getByText("¥800",{exact:true}).waitFor();
    assert.equal(await action("compare").count(),0);
    await load.click();
    await items.filter({hasText:name}).first().click();
    await side.getByText("¥80,000").waitFor();
    await load.click();
    await action("remove").nth(1).click();
    await page.locator("dialog.ask button[value=cancel]").click();
    assert.equal(await items.count(),4);
    await action("remove").nth(1).click();
    await page.locator("dialog.ask button[value=ok]").click();
    await page.waitForFunction(()=>document.querySelectorAll("[data-visual-load]").length===3);
    assert.equal((await stored()).items.length,3);
    assert(!(await stored()).items.some(x=>x.id===historyId));
    assert.deepEqual(errors,[]);
    console.log("PASS visual library");
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
