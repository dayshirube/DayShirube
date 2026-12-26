// PC chat previews, with two conversations and a local mock of the AI response.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
const fence = (lang, value) => ["```" + lang, typeof value === "string" ? value : JSON.stringify(value), "```"].join("\n");
(async () => {
  const browser = await launch();
  try {
    const en = process.env.GUIDE_LANG === "en", L = (ja, english) => en ? english : ja;
    const page = await browser.newPage({locale:en ? "en-US" : "ja-JP", viewport:{width:1440, height:900}, reducedMotion:"reduce"});
    const errors = [], sent = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(8000);
    const sessions = ["plan", "other"].map(id => ({id, title:id === "plan" ? L("今月の費用を見直す", "Review monthly costs") : L("来週の予定","Next week"), agent:"claude",cwd:"/example"}));
    const widget = `<div class="card"><b>${L("月間コストの試算","Monthly cost estimate")}</b>
      <p class="sub">${L("1人あたり月額 800 円","¥800 per person per month")}</p>
      <div style="display:flex;flex-wrap:wrap;gap:6px;justify-content:space-between;align-items:center"><strong style="font-size:28px" id="total"></strong><span id="users"></span></div>
      <input aria-label="Users" style="width:100%;margin:20px 0;accent-color:var(--accent)" type="range" id="qty" min="1" max="100" value="30">
      <div style="background:var(--line);border-radius:5px;overflow:hidden"><div id="bar" style="background:var(--accent);height:14px"></div></div>
      <p class="sub">${L("月の予算 80,000 円に対する割合","Share of ¥80,000 monthly budget")}</p>
      <button class="primary" id="ask">${L("この条件で相談","Discuss these numbers")}</button></div>
      <script>const q=document.querySelector("#qty");q.oninput=()=>{total.textContent="¥"+(q.value*800).toLocaleString("en-US");users.textContent=q.value+"${L(" 人"," people")}";bar.style.width=q.value+"%"};q.oninput();ask.onclick=()=>DayShirube.draft("${L("この人数で試算して　","Recalculate for ")}"+q.value);<\/script>`;
    const reply = [
      fence("diagram","title Plan\nA : Today\nB : Review\nA -> B"),
      fence("svg",'<svg xmlns="http://www.w3.org/2000/svg" width="80" height="20"><rect width="50" height="20" fill="blue"/></svg>'),
      fence("map",{points:[{name:"A",lat:35,lng:139}]}),
      fence("compare",{title:"Plans",items:[{name:"One"},{name:"Two"}]}),
      fence("csv","A,B\n1,2"),
      fence("stats",{title:L("今月の実績","This month"),items:[{label:L("利用者","People"),value:"30"},{label:L("費用","Cost"),value:"¥24,000"}]}),
      L("| 項目 | 先月 | 今月 |\n| --- | --- | --- |\n| 利用者 | 25人 | 30人 |\n| 月額 | ¥20,000 | ¥24,000 |", "| Item | Last month | This month |\n| --- | --- | --- |\n| Users | 25 | 30 |\n| Cost | ¥20,000 | ¥24,000 |"),
      L("人数を変えて試算できます。","Adjust the number of people to try a new estimate."), fence("widget",widget)
    ].join("\n\n");
    const history = [{role:"user",text:"Plan"}, { role:"assistant",text:reply }];
    await page.addInitScript(en => {
      if (window !== top) return;
      localStorage.setItem("focus-chat-panes", JSON.stringify([{cur:"plan"}]));
      if (en) {
        let data;
        Object.defineProperty(window, "TASK_DATA", {
          configurable: true, get: () => data,
          set(value) { data = value; data.ui = {...data.ui, language:"en"}; }
        });
      }
    },en);
    if (en) await page.route(u => u.pathname === "/api/data", async r => {
      const data = await page.evaluate(() => window.TASK_DATA);
      return r.fulfill({json:{data}});
    });
    const replies = [];
    let release;
    await page.route("**/api/chat/stream?**", r => r.fulfill({status:503,body:""}));
    await page.route(/tile\.openstreetmap\.org/, r => r.abort());
    await page.route(u => u.pathname === "/api/chat", async r => {
      const id = new URL(r.request().url()).searchParams.get("session");
      if (r.request().method() === "POST" && r.request().postDataJSON().message) {
        sent.push(r.request().postDataJSON().message);
        return r.fulfill({json:{job:"visual-"+sent.length}});
      }
      if (new URL(r.request().url()).searchParams.has("job")) {
        const {response,ok,wait} = replies.shift();
        if (wait) await wait;
        return r.fulfill({json:{events:[{k:"delta",text:response},{k:"done",ok}],next:2,done:true}});
      }
      return r.fulfill({json:id ? {history} : {sessions,cli:true}});
    });
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/chat", {waitUntil:"domcontentloaded"});
    const buttons = page.locator(".chat-log [data-visual-open]");
    const tab = page.locator("#drawer.dock.open [data-chp=visual]");
    const toggle = page.locator("[data-chat-panel]");
    const tabs = tab.locator("[data-chp-tab]");
    const ask = page.locator(".chat-input").first();
    const inline = page.frameLocator(".chat-log .cw-frame");
    const side = page.frameLocator("#drawer .visual-current .cw-frame");
    await buttons.last().waitFor();
    assert.equal(await buttons.last().getAttribute("aria-label"),L("横に開く","Open alongside"));
    await inline.locator("#qty").waitFor();
    assert.equal(await buttons.count(),8);
    await inline.locator("#qty").focus();
    await inline.locator("#qty").press("ArrowRight");
    await buttons.last().click();
    await side.getByText("¥24,800").waitFor();
    assert.equal(await tab.locator(".cw-frame").getAttribute("sandbox"),"allow-scripts");
    await side.locator("#qty").press("End");
    await side.getByText("¥80,000",{exact:true}).waitFor();
    await inline.locator("#total").filter({hasText:"¥80,000"}).waitFor();
    await buttons.nth(6).click();
    assert.equal(await tab.locator("tbody tr").count(),2);
    await buttons.nth(6).click();
    assert.equal(await tabs.count(),2);
    await tabs.first().click();
    await side.getByText("¥80,000",{exact:true}).waitFor();
    await page.locator('[data-chat-open="other"]').click();
    await tab.waitFor({state:"hidden"});
    await inline.getByText("¥24,000",{exact:true}).waitFor();
    assert.equal(await ask.inputValue(),"");
    await page.locator('[data-chat-open="plan"]').click();
    await side.getByText("¥80,000",{exact:true}).waitFor();
    await side.locator("#qty").press("Home");
    await side.locator("#qty").press("PageUp");
    await side.locator("#ask").click();
    await page.waitForFunction(() => document.querySelector(".chat-input").value.length > 0);
    assert.equal(sent.length,0);
    assert((await ask.inputValue()).endsWith(await side.locator("#qty").inputValue()));
    await tab.locator("[data-visual-back]").click();
    assert(await buttons.last().evaluate(b => document.activeElement === b));
    await ask.fill("");
    await side.locator("#qty").press("End");
    for (let n=0;n<3;n++) await side.locator("#qty").press("PageDown");
    await inline.getByText("¥56,000",{exact:true}).waitFor();
    await ask.focus();
    await page.evaluate(() => chatScroll());
    const shot = process.env.VISUAL_SHOT;
    if (shot) {
      await ask.fill(L("1人あたり月額を900円にして。","Change the price to ¥900 per person."));
      await tab.locator("[data-visual-revise]").click();
      assert((await ask.inputValue()).includes("widget"));
      await page.locator("#toast.show").waitFor({state:"hidden"});
      assert.equal(await buttons.last().getAttribute("aria-label"),L("横に開く","Open alongside"));
      await page.screenshot({path:shot+".png"});
      await ask.fill("");
    }
    await toggle.click();
    await toggle.click();
    await side.getByText("¥56,000").waitFor();
    await page.evaluate(() => { document.documentElement.dataset.theme="dark"; });
    await side.getByText("¥56,000").waitFor();
    await page.setViewportSize({width:960,height:800});
    await page.waitForFunction(() => document.querySelector("#drawer").clientWidth <= innerWidth-520);
    if (shot) await page.screenshot({path:shot+"-dark.png"});
    assert(await tab.locator(".visual-body").evaluate(el=>el.scrollWidth <= el.clientWidth+1));
    for (const [index,selector] of [[0,"ds-diagram"],[1,".cpv-svg img"],[2,".leaflet-container"],[3,".cw-pick"],[4,"td"],[5,".cw-stat"]]) {
      await buttons.nth(index).click();
      await tab.locator(selector).first().waitFor();
    }
    assert.equal(await tabs.count(),8);
    await buttons.nth(2).click();
    await tab.locator(".cmap-box").evaluate(box => box.cmap.setView([38, 137], 8, {animate:false}));
    await tabs.first().click();
    await buttons.nth(2).click();
    await page.waitForFunction(() => document.querySelector("#drawer .cmap-box")?.cmap?.getZoom() === 8);
    await tabs.first().click();
    await side.getByText("¥56,000").waitFor();
    await page.evaluate(() => { CH.msgs.push({role:"user",text:"next"});chatPaintLog(CH.ap); });
    await side.locator("#ask").click();
    await page.waitForFunction(() => document.body.innerText.includes(tr("いちばん新しい返事の中でだけ使えます")));
    assert.equal(await ask.inputValue(),"");
    assert.equal(sent.length,0);
    // Exact duplicates in one reply each own their controls and tab.
    await page.evaluate(text => {
      CH.msgs.push({role:"assistant",text});
      chatPaintLog(CH.ap);
    }, [fence("widget",widget),fence("widget",widget)].join("\n\n"));
    const duplicates = page.locator(".chat-log .chat-msg.ai").last();
    await duplicates.locator("[data-visual-open]").first().click();
    await side.locator("#qty").press("End");
    await duplicates.frameLocator("iframe").first().getByText("¥80,000",{exact:true}).waitFor();
    await duplicates.locator("[data-visual-open]").last().click();
    await side.getByText("¥24,000",{exact:true}).waitFor();
    await duplicates.locator("[data-visual-open]").first().click();
    await side.getByText("¥80,000",{exact:true}).waitFor();
    await page.setViewportSize({width:1440,height:900});
    await page.evaluate(() => { document.documentElement.dataset.theme="light"; });
    const revise = tab.locator("[data-visual-revise]");
    const compare = tab.locator("[data-visual-compare]");
    const beforeView = tab.locator(".visual-before");
    const oldFrame = beforeView.frameLocator(".cw-frame");
    assert.equal(await compare.count(),0);
    const undo = tab.locator("[data-visual-undo]");
    const change = L("1人あたり月額を900円にして。","Change the price to ¥900 per person.");
    await ask.fill(change);
    await revise.click();
    await revise.click();
    assert.equal((await ask.inputValue()).split("💡").length,2);
    assert((await ask.inputValue()).endsWith(change));
    assert((await ask.inputValue()).includes("widget"));
    assert.equal(sent.length,0);
    const originalId = await tab.getAttribute("data-visual-id");
    const suggestion = tab.locator(".visual-suggestion");
    const proposed = (name,reason) => "💡 " + name + "｜" + reason + "\n\n";
    const updated = fence("widget",widget.replaceAll("800","900").replace('value="30"','value="70"'));
    async function submit(response,ok=true) {
      const before = sent.length;
      replies.push({response,ok});
      await ask.press("Enter");
      await page.waitForFunction(n => CH.msgs.filter(m=>m.role==="user").length >= n && !chatBusy() &&
        !CH.msgs.some(m => m.role==="assistant" && chatTyping(m)), before + 3);
      assert.equal(sent.length,before+1);
    }
    await submit(updated);
    assert.equal(await suggestion.count(),0);
    await side.getByText("¥63,000",{exact:true}).waitFor();
    assert.equal(await tab.getAttribute("data-visual-id"), originalId);
    assert.equal(await tabs.count(),8);
    const historyToggle = tab.locator(".visual-history summary");
    const preview = i => tab.locator(`[data-preview-index="${i}"]`);
    const zoom = page.locator("dialog.visual-zoom");
    const zoomBody = zoom.locator(".visual-zoom-content");
    const prevZoom = zoom.getByRole("button",{name:L("前の版","Previous version")});
    const nextZoom = zoom.getByRole("button",{name:L("次の版","Next version")});
    const zoomPosition = zoom.locator("[data-zoom-position]");
    const zoomDiff = zoom.locator(".visual-zoom-diff");
    const highlights = zoomBody.locator(".visual-changed");
    async function closeZoom(key = false) {
      if (key) await page.keyboard.press("Escape");
      else await zoom.getByRole("button",{name:L("閉じる","Close")}).click();
      await zoom.waitFor({state:"detached"});
    }
    await historyToggle.click();
    await preview(1).locator(".visual-sample-values").waitFor();
    assert.equal(await preview(1).locator(".visual-sample-values").innerText(),"70");
    assert.equal(await preview(0).locator(".visual-sample-values").innerText(),"100");
    assert.equal(await tab.locator(".visual-preview :is(iframe,button,input,script)").count(),0);
    await preview(0).click();
    await zoomBody.getByText(/100/).waitFor();
    assert.equal(await zoomBody.locator("iframe,button,input,script").count(),0);
    await closeZoom(true);
    assert(await preview(0).evaluate(node => document.activeElement === node));
    await compare.click();
    await oldFrame.getByText("¥80,000",{exact:true}).waitFor();
    assert(await beforeView.locator("iframe").evaluate(f=>f.inert));
    assert.equal(await compare.getAttribute("aria-pressed"),"true");
    const currentView = tab.locator(".visual-current");
    assert((await beforeView.boundingBox()).x < (await currentView.boundingBox()).x);
    await side.locator("#qty").press("Home");
    await side.getByText("¥900",{exact:true}).waitFor();
    await preview(1).getByText("1",{exact:true}).waitFor();
    await preview(1).press("Enter");
    assert.equal((await zoomBody.locator(".visual-sample-values").innerText()).trim(),"Users · 1");
    await prevZoom.click();
    assert.equal(await zoomBody.locator(".visual-sample-values").innerText(),"Users · 100");
    assert.deepEqual(await highlights.allTextContents(),[L("1人あたり月額 800 円","¥800 per person per month"),"Users · 100"]);
    assert((await highlights.last().getAttribute("title")).endsWith("Users · 1"));
    await nextZoom.click();
    assert.equal(await zoomBody.locator(".visual-sample-values").innerText(),"Users · 1");
    assert.equal(await zoomBody.locator("iframe,input,script").count(),0);
    await closeZoom();
    assert.equal(await preview(0).locator(".visual-sample-values").innerText(),"100");
    await historyToggle.click();
    await oldFrame.getByText("¥80,000",{exact:true}).waitFor();
    await compare.click();
    assert.equal(await beforeView.count(),0);
    await side.getByText("¥900",{exact:true}).waitFor();
    await compare.click();
    await page.setViewportSize({width:960,height:850});
    await page.waitForFunction(()=>document.querySelector(".visual-current").getBoundingClientRect().top >
      document.querySelector(".visual-before").getBoundingClientRect().top);
    if (process.env.COMPARE_SHOT) await page.screenshot({path:process.env.COMPARE_SHOT+"-narrow.png"});
    // The scrollable tab strip extends into the drawer padding. Check the actual pane and its contents.
    assert(await page.locator("#drawer").evaluate(el=>el.scrollWidth <= el.clientWidth+1));
    assert(await tab.locator(".visual-body").evaluate(el=>el.scrollWidth <= el.clientWidth+1));
    await page.setViewportSize({width:1440,height:900});
    await undo.click();
    assert.equal(await compare.count(),0);
    await side.getByText("¥80,000",{exact:true}).waitFor();
    await ask.fill("Another version");
    await submit(updated);
    await side.getByText("¥80,000",{exact:true}).waitFor();
    for (const [response,ok] of [[updated+"\n\n"+updated,true],["No preview",true],[updated,false]]) {
      await ask.fill("Change it");
      await revise.click();
      await submit(proposed("Ignore","Invalid update")+response,ok);
      assert.equal(await suggestion.count(),0);
      assert.equal(await tab.locator(".visual-revision").count(),2);
      assert.equal(await undo.count(),0);
      assert.equal(await compare.count(),0);
      await side.getByText("¥80,000",{exact:true}).waitFor();
    }
    // A delayed reply must only revise the originally selected tab.
    await ask.fill(change);
    await revise.click();
    const waiting = new Promise(resolve => { release = resolve; });
    replies.push({response:proposed("Delayed","Changed rate")+updated, ok:true, wait:waiting});
    await ask.press("Enter");
    await page.waitForFunction(() => chatBusy());
    await buttons.nth(6).click();
    await tab.locator("tbody tr").first().waitFor();
    release();
    await page.waitForFunction(id => CHP.tabs.find(t=>t.id===id)?.previous, originalId);
    assert.equal(await suggestion.count(),0);
    assert.equal(await tab.locator("tbody tr").count(),2);
    await tab.locator(`[data-chp-tab="visual:${originalId}"]`).click();
    await side.getByText("¥63,000",{exact:true}).waitFor();
    assert((await suggestion.innerText()).includes("Delayed"));
    await suggestion.locator("[data-note-dismiss]").click();
    assert.equal(await suggestion.count(),0);
    assert(!(await tab.locator(".visual-history").textContent()).includes("Delayed"));
    await buttons.nth(6).click();
    const tableId = await tab.getAttribute("data-visual-id");
    await ask.fill(L("月別の費用にして9月を追加して。","Show monthly costs and add September."));
    await revise.click();
    await submit(proposed("X".repeat(61),"Too long")+L("| 月 | 金額 |\n| --- | --- |\n| 7月 | 400 |\n| 8月 | 600 |\n| 9月 | 900 |",
      "| Period | Cost |\n| --- | --- |\n| July | 400 |\n| August | 600 |\n| September | 900 |"));
    await tab.getByText(L("9月","September"),{exact:true}).waitFor();
    assert.equal(await suggestion.count(),0);
    assert.equal(await tab.getAttribute("data-visual-id"), tableId);
    await compare.click();
    assert.equal(await beforeView.locator("tbody tr").count(),2);
    assert.equal(await currentView.locator("tbody tr").count(),3);
    assert.equal(await currentView.locator(".visual-changed").count(),8);
    assert.equal(await beforeView.locator(".visual-changed").count(),9);
    await compare.click();
    assert.equal(await tab.locator(".visual-changed").count(),0);
    await compare.click();
    await undo.click();
    assert.equal(await tab.locator("tbody tr").count(),2);
    await ask.fill(change);
    await revise.click();
    const rateName = L("単価改定","New rate");
    const rateReason = L("新しい単価で再計算","Apply the new rate");
    await submit(proposed(rateName,rateReason)+L("| 項目 | 先月 | 今月 |\n| --- | --- | --- |\n| 利用者 | 25人 | 30人 |\n| 月額 | ¥20,000 | ¥27,000 |",
      "| Item | Last month | This month |\n| --- | --- | --- |\n| Users | 25 | 30 |\n| Cost | ¥20,000 | ¥27,000 |"));
    await compare.click();
    assert.equal(await currentView.locator(".visual-changed").innerText(),"¥27,000");
    assert.equal(await beforeView.locator(".visual-changed").innerText(),"¥24,000");
    assert((await tab.locator(".visual-diff-note").innerText()).includes("1"));
    await toggle.click();
    await toggle.click();
    await beforeView.getByText("¥24,000").waitFor();
    assert(await page.evaluate(()=>document.querySelector(".chat-layout").getBoundingClientRect().right <=
      document.querySelector("#drawer").getBoundingClientRect().left), "Reopened comparison obscures chat");
    if (process.env.COMPARE_SHOT) {
      await page.locator("#toast.show").waitFor({state:"hidden"});
      await page.mouse.move(550,820);
      await page.screenshot({path:process.env.COMPARE_SHOT+".png"});
    }
    const historyBox = tab.locator(".visual-history");
    const rows = historyBox.locator(".visual-revision");
    const restore = i => historyBox.locator(`[data-version-restore="${i}"]`);
    const diff = i => historyBox.locator(`[data-version-compare="${i}"]`);
    const edit = i => historyBox.locator(`[data-version-edit="${i}"]`);
    const editor = page.locator("dialog.visual-edit");
    async function annotate(i, name, reason, cancel = false) {
      await edit(i).click();
      await editor.getByLabel(L("版の名前","Version name")).fill(name);
      await editor.getByLabel(L("変更理由","Reason for change")).fill(reason);
      if (cancel) await page.keyboard.press("Escape");
      else await editor.locator('[value="ok"]').click();
      await editor.waitFor({state:"detached"});
    }
    // Match actual SVG endpoints to node centers, including after the buttons wrap.
    async function checkTree(parents, route) {
      await historyBox.locator(".visual-tree > svg path").first().waitFor({state:"attached"});
      const result = await historyBox.evaluate(async (box, parents) => {
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        const tree = box.querySelector(".visual-tree");
        const nodes = [...tree.querySelectorAll(".visual-node")].reverse();
        const paths = [...tree.querySelectorAll(":scope > svg path")];
        function connected(path, length, index) {
          const pt = path.getPointAtLength(length).matrixTransform(path.getScreenCTM());
          const r = nodes[index].getBoundingClientRect();
          return Math.hypot(pt.x-r.x-r.width/2, pt.y-r.y-r.height/2) < 1.5;
        }
        return {
          route: nodes.flatMap((n,i) => n.classList.contains("on-route") ? [i] : []),
          edges: paths.flatMap((p,i) => p.classList.contains("on-route") ? [i+1] : []),
          links: paths.map((p,i) => connected(p,0,i+1) && connected(p,p.getTotalLength(),parents[i])),
          lanes: new Set(nodes.map(n => {
            const r = n.getBoundingClientRect();
            return Math.round(r.left + r.width/2);
          })).size,
          fits: tree.scrollWidth <= tree.parentElement.clientWidth + 1
        };
      },parents);
      assert.deepEqual(result,{route,edges:route.slice(1),links:parents.map(()=>true),lanes:2,fits:true});
    }
    await historyBox.locator("summary").click();
    assert.equal(await rows.count(),3);
    await checkTree([0,0],[0,2]);
    assert((await rows.first().innerText()).includes(L("第1版から変更","From version 1")));
    await diff(1).click();
    await beforeView.getByText(L("9月","September"),{exact:true}).waitFor();
    await diff(0).click();
    assert.equal(await beforeView.locator(".visual-changed").innerText(),"¥24,000");
    const baseName = L("当初案","Baseline");
    await annotate(0,baseName,"");
    assert((await beforeView.locator(".visual-caption").innerText()).includes(baseName));
    assert(!(await rows.first().innerText()).includes(rateName));
    await suggestion.locator("[data-note-accept]").click();
    assert.equal(await rows.first().locator(".visual-reason").textContent(),rateReason);
    assert((await currentView.locator(".visual-caption").innerText()).includes(rateName));
    assert.equal(await suggestion.count(),0);
    await ask.fill(L("今月の人数を40人にして。","Change this month to 40 users."));
    await revise.click();
    assert(!(await ask.inputValue()).includes(L("単価改定","New rate")));
    const planName = L("増員案","Team expansion");
    const suggestedReason = L("利用者を30人から40人に増やして月額を再計算","Recalculate the monthly cost for 40 users instead of 30");
    await submit(proposed(planName,suggestedReason)+L("| 項目 | 先月 | 今月 |\n| --- | --- | --- |\n| 利用者 | 25人 | 40人 |\n| 月額 | ¥20,000 | ¥36,000 |",
      "| Item | Last month | This month |\n| --- | --- | --- |\n| Users | 25 | 40 |\n| Cost | ¥20,000 | ¥36,000 |"));
    await currentView.getByText("¥36,000").waitFor();
    assert.equal(await beforeView.count(),0);
    assert.equal(await rows.count(),4);
    if (!await historyBox.evaluate(el=>el.open)) await historyBox.locator("summary").click();
    assert.equal(await rows.first().locator(".visual-reason").textContent(),"");
    assert(!(await rows.first().innerText()).includes(L("単価改定","New rate")));
    assert((await suggestion.innerText()).includes(suggestedReason));
    if (process.env.SUGGEST_SHOT) {
      await page.mouse.move(550,820);
      await page.locator("#toast.show").waitFor({state:"hidden"});
      await page.screenshot({path:process.env.SUGGEST_SHOT+".png",animations:"disabled"});
    }
    await diff(0).click();
    const reason = L("来月の採用を見込み、10人追加","Allow for 10 new hires next month");
    await suggestion.locator("[data-note-edit]").click();
    assert.equal(await editor.locator("input").inputValue(),planName);
    assert.equal(await editor.locator("textarea").inputValue(),suggestedReason);
    await page.keyboard.press("Escape");
    await editor.waitFor({state:"detached"});
    await suggestion.locator("[data-note-edit]").click();
    await editor.locator("textarea").fill(reason);
    await editor.locator('[value="ok"]').click();
    await suggestion.waitFor({state:"detached"});
    await annotate(3,"discard","discard",true);
    assert.equal(await rows.first().locator(".visual-reason").textContent(),reason);
    assert((await historyBox.locator("summary").innerText()).includes(planName));
    assert((await currentView.locator(".visual-caption").innerText()).includes(planName));
    assert.equal(await currentView.locator(".visual-changed").count(),2);
    if (process.env.HISTORY_SHOT) {
      await page.mouse.move(550,820);
      await page.locator("#toast.show").waitFor({state:"hidden"});
      await page.screenshot({path:process.env.HISTORY_SHOT+".png"});
    }
    await checkTree([0,0,2],[0,2,3]);
    assert.deepEqual(await rows.locator(".visual-preview").evaluateAll(nodes =>
      nodes.map(n => n.lastElementChild.lastElementChild.textContent)),["¥36,000","¥27,000","900","¥24,000"]);
    assert(await preview(3).locator(".visual-sample-row:last-child span:last-child").evaluate(cell =>
      cell.scrollWidth <= cell.clientWidth + 1));
    await preview(3).getByText("¥36,000").click();
    assert((await zoom.locator("h2").innerText()).includes(planName));
    assert.equal(await zoom.locator("p").innerText(),reason);
    assert.equal(await zoomBody.locator("tbody tr").count(),2);
    assert.equal(await zoomBody.locator("td").last().innerText(),"¥36,000");
    assert(await zoomDiff.isHidden());
    assert.equal(await highlights.count(),0);
    assert(await nextZoom.isDisabled());
    await page.keyboard.press("ArrowRight");
    assert.equal(await zoomPosition.innerText(),"4 / 4");
    const dialogNode = await zoom.elementHandle();
    await prevZoom.click();
    assert((await zoom.locator("h2").innerText()).includes(rateName));
    assert.equal(await zoom.locator("p").innerText(),rateReason);
    assert.equal(await zoomBody.locator("td").last().innerText(),"¥27,000");
    assert.equal(await zoomPosition.innerText(),"3 / 4");
    assert.equal(await zoomDiff.innerText(), L("第4版との差　2件","Differences from version 4: 2"));
    assert.deepEqual(await highlights.allTextContents(),[L("30人","30"),"¥27,000"]);
    assert((await highlights.last().getAttribute("aria-description")).endsWith("¥36,000"));
    assert(await highlights.last().evaluate(el => getComputedStyle(el).boxShadow !== "none"));
    assert(await prevZoom.isEnabled() && await nextZoom.isEnabled());
    if (process.env.ZOOM_SHOT) {
      await page.mouse.move(360,730);
      await page.locator("#toast.show").waitFor({state:"hidden"});
      await page.screenshot({path:process.env.ZOOM_SHOT+".png",animations:"disabled"});
    }
    // Version 3 branched from 1. The adjacent number is still 2.
    await page.keyboard.press("ArrowLeft");
    assert.equal(await zoomBody.locator("td").last().innerText(),"900");
    assert.equal(await highlights.count(),8);
    assert.equal(await zoomDiff.innerText(),L("第3版との差　11件 · うち削除 3件","Differences from version 3: 11 · Removed: 3"));
    assert(await zoom.locator("p").isHidden());
    await prevZoom.click();
    assert(await prevZoom.isDisabled());
    await page.keyboard.press("ArrowLeft");
    assert.equal(await zoomPosition.innerText(),"1 / 4");
    assert.equal(await highlights.count(),9);
    assert((await zoomDiff.innerText()).endsWith(L("うち削除 2件","Removed: 2")));
    await page.keyboard.press("ArrowRight");
    assert.equal(await zoomPosition.innerText(),"2 / 4");
    await nextZoom.click();
    assert(await dialogNode.evaluate(el=>el.open && el.isConnected));
    assert.equal(await zoomBody.locator("td").last().innerText(),"¥27,000");
    assert.equal(await highlights.count(),9);
    assert((await zoomDiff.innerText()).startsWith(L("第2版","Differences from version 2")));
    await closeZoom();
    assert(await preview(3).evaluate(el=>el === document.activeElement));
    assert((await currentView.locator(".visual-caption").innerText()).includes(planName));
    await page.setViewportSize({width:960,height:850});
    await page.evaluate(() => { document.documentElement.dataset.theme="dark"; });
    await checkTree([0,0,2],[0,2,3]);
    if (process.env.HISTORY_SHOT) await page.screenshot({path:process.env.HISTORY_SHOT+"-dark.png",animations:"disabled"});
    await preview(0).scrollIntoViewIfNeeded();
    const scroll = () => historyBox.locator(".visual-revisions").evaluate(el => el.scrollTop);
    const position = await scroll();
    await preview(0).click();
    await zoomBody.getByText("¥24,000").waitFor();
    assert((await zoom.locator("h2").innerText()).includes(baseName));
    assert(await zoomDiff.isHidden());
    await nextZoom.click();
    assert.equal(await zoomPosition.innerText(),"2 / 4");
    assert.equal(await highlights.count(),8);
    if (process.env.ZOOM_SHOT) await page.screenshot({path:process.env.ZOOM_SHOT+"-dark.png",animations:"disabled"});
    await page.mouse.click(4,4);
    await zoom.waitFor({state:"detached"});
    assert(Math.abs(await scroll() - position) < 2);
    assert.equal(await diff(0).getAttribute("aria-pressed"),"true");
    assert.equal(await currentView.locator(".visual-changed").count(),2);
    await checkTree([0,0,2],[0,2,3]);
    await page.setViewportSize({width:1440,height:900});
    await page.evaluate(() => { document.documentElement.dataset.theme="light"; });
    await annotate(1,"<b>Trial</b>","Test\n<i>note</i>");
    assert((await rows.nth(2).innerText()).includes("<b>Trial</b>"));
    assert.equal(await rows.nth(2).locator(".visual-reason i").count(),0);
    await annotate(1," ","");
    assert.equal(await rows.nth(2).locator(".visual-reason").textContent(),"");
    await undo.click();
    await currentView.getByText("¥27,000").waitFor();
    await undo.click();
    await currentView.getByText("¥24,000").waitFor();
    assert.equal(await undo.count(),0);
    await diff(3).click();
    await beforeView.getByText("¥36,000").waitFor();
    await restore(1).click();
    await currentView.getByText(L("9月","September"),{exact:true}).waitFor();
    await checkTree([0,0,2],[0,1]);
    assert.equal(await beforeView.count(),0);
    await ask.fill("Extend this branch");
    await revise.click();
    await submit(proposed("<b>Trial</b>","Add October")+"| Month | Cost |\n| --- | --- |\n| October | 1200 |");
    await currentView.getByText("October").waitFor();
    assert.equal(await suggestion.locator("b").innerText(),"<b>Trial</b>");
    await checkTree([0,0,2,1],[0,1,4]);
    await restore(3).click();
    await currentView.getByText("¥36,000").waitFor();
    assert.equal(await suggestion.count(),0);
    assert.equal(await rows.nth(1).locator(".visual-reason").textContent(),reason);
    await checkTree([0,0,2,1],[0,2,3]);
    assert.equal(await rows.locator(".visual-preview").count(),5);
    await preview(4).getByText("1200").waitFor();
    await preview(3).getByText("¥36,000").waitFor();
    await preview(3).click();
    await page.keyboard.press("ArrowRight");
    assert.equal(await zoomPosition.innerText(),"5 / 5");
    assert.equal(await zoomBody.locator("td").last().innerText(),"1200");
    await closeZoom(true);
    await checkTree([0,0,2,1],[0,2,3]);
    assert.equal(await tab.getAttribute("data-visual-id"),tableId);
    await buttons.nth(4).click();
    await ask.fill("Change B");
    await revise.click();
    // Omitting the suggestion request must not disable the original view update.
    await ask.fill((await ask.inputValue()).split("\n").filter(line => !line.includes("💡")).join("\n"));
    await submit(proposed("Unexpected","No request")+fence("csv","A,B\n1,3"));
    assert.equal(await suggestion.count(),0);
    await compare.click();
    assert.equal(await currentView.locator(".visual-changed").innerText(),"3");
    assert.equal(await beforeView.locator(".visual-changed").innerText(),"2");
    await historyToggle.click();
    await preview(0).getByText("2").waitFor();
    await preview(1).getByText("3").waitFor();
    await preview(0).click();
    assert.equal(await zoomBody.locator("td").last().innerText(),"2");
    await nextZoom.click();
    assert.equal(await highlights.innerText(),"3");
    await prevZoom.click();
    assert.equal(await highlights.innerText(),"2");
    await closeZoom();
    const changes = await page.evaluate(() => {
      function compareParts(lang, a, b) {
        const note = document.createElement("div"), box = document.createElement("div");
        const before = chatVisualPreview(document.createElement("div"), {lang,src:a}, true);
        const after = chatVisualPreview(box, {lang,src:b}, true);
        chatVisualZoomChanges(note, before, after, 0);
        return [box.matches(".visual-changed"), ...Array.from(box.querySelectorAll(".visual-changed"),
          el => el instanceof SVGElement ? el.tagName : el.textContent)];
      }
      return [
        compareParts("diagram","A : Draft\nB : Review\nA -> B","A : Plan\nB : Review\nB -> A"),
        compareParts("diagram",'A "Draft"\nB "Review"\nA -> B','A "Plan"\nB "Review"\nA -> B'),
        compareParts("svg",'<svg xmlns="http://www.w3.org/2000/svg"/>','<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>'),
        compareParts("tsv","A\tB\n1\t2","A\tB\n1\t2"),
        compareParts("tsv","A\tB\n1\t2","A\tC\n1\t2\n3\t4"),
        compareParts("stats",'[{"label":"A","value":1}]','[{"label":"A","value":2}]'),
        compareParts("widget",'<b>Q</b><input type="number" value="4"><input type="checkbox">',
          '<b>Q</b><input type="number" value="4"><input type="checkbox" checked>')
      ];
    });
    assert.deepEqual(changes,[[false,"path","rect"],[false,"rect"],[true],[false],[false,"C","3","4"],[false,"A · 2"],[false,"☑"]]);
    const samples = await page.evaluate(() => {
      const sample = (lang,src,expanded = false) => {
        const box = document.createElement("div");
        chatVisualPreview(box,{lang,src:typeof src === "string" ? src : JSON.stringify(src),title:"Fallback"},expanded);
        return box;
      };
      return [
        !!sample("diagram","title Plan\nA : Today\nB : Review\nA -> B").querySelector("svg"),
        !!sample("svg",'<svg xmlns="http://www.w3.org/2000/svg"/>').querySelector("img"),
        sample("tsv","A\tB\n1\t2").lastChild.lastChild.textContent,
        sample("tsv","A\tB\tC\tD\n1\t2\t3\t4\n5\t<b>6</b>\t7\t8\n9\n10",true).querySelector("table").rows[2].cells[1].innerHTML,
        sample("map",{points:[{name:"Station",lat:35,lng:139}]}).textContent,
        sample("compare",[{name:"Option A"}]).textContent,
        sample("timeline",[{title:"Review"}]).textContent,
        sample("stats",[{label:"Total",value:0}]).textContent,
        sample("refs",[{title:"Report"}]).textContent,
        sample("gallery",[{alt:"Photo",src:"https://example.com/image.png"}]).textContent,
        sample("widget",'<div>Plan</div><input type="password" value="hidden"><textarea>private</textarea><script>bad()</script>').textContent,
        sample("stats","bad").textContent
      ];
    });
    assert.deepEqual(samples,[true,true,"2","&lt;b&gt;6&lt;/b&gt;","Station","Option A","Review","Total · 0","Report","Photo","Plan","Fallback"]);
    await page.setViewportSize({width:790,height:850});
    assert(await buttons.last().isHidden());
    assert.deepEqual(errors,[]);
    console.log("PASS visual tabs");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode=1; });
