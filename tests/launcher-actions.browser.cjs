const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async()=>{
  const browser=await launch();
  try {
    const page=await browser.newPage({viewport:{width:1320,height:900},locale:"ja-JP"});
    page.setDefaultTimeout(6000);
    const errors=[], posts=[];
    page.on("pageerror",e=>{errors.push(e.message);console.error(e.message);});
    page.on("request",r=>{if(r.method()==="POST" && new URL(r.url()).pathname==="/api/chat") posts.push(r.url());});
    const origin=process.argv[4]||"http://127.0.0.1:8976";
    await page.goto(origin+"/#/launcher");
    const click=op=>page.locator('[data-la="'+op+'"]').last().click();
    const pick=k=>page.locator('[data-la=pick][data-key="'+k+'"]').click();
    const area=page.locator(".la-drop textarea");
    await page.locator("[data-la=pick]").first().waitFor();
    await area.fill("会議メモ A");
    await pick("meeting");
    await page.locator("[name=rule]").fill("期限は推測しない");
    await click("reuse");
    await page.locator(".la-dialog [name=name]").fill("定例の整理");
    await dialogSelectFollow();
    async function dialogSelectFollow() {
      await page.locator("[name=follow]").selectOption("slides");
    }
    await click("test");
    assert.match(await page.locator(".la-dialog pre").innerText(),/期限は推測しない/);
    await click("cancel");
    await click("save");
    await page.locator(".la-dialog").waitFor({state:"hidden"});
    await page.reload();
    await area.fill("会議メモ B");
    await page.evaluate(()=>render(false));
    assert.equal(await area.inputValue(),"会議メモ B");
    await page.getByRole("button",{name:"定例の整理"}).first().click();
    const dialog=page.locator(".la-dialog");
    assert.equal(await dialog.locator("[name=rule]").inputValue(),"期限は推測しない");
    await dialog.locator("select").selectOption({index:1});
    await click("run");
    const input=page.locator(".chat-input:visible").last();
    await input.waitFor();
    const draft=await input.inputValue();
    assert.match(draft,/会議メモ B/); assert.doesNotMatch(draft,/会議メモ A/); assert.match(draft,/taskreview/);
    await page.route("**/api/chat?session=demo-action",r=>r.fulfill({json:{history:[
      {role:"user",text:"question"},{role:"assistant",text:"Review result"},
      {role:"user",text:"unrelated"},{role:"assistant",text:"do not include"}]}}));
    await page.evaluate(()=>{
      const msgs=CH.panes[CH.ap].msgs;
      launcherActions.sent(msgs);
      launcherActions.status(msgs,"sent","demo-action");
      return launcherActions.status(msgs,"review","demo-action");
    });
    assert.equal(await page.evaluate(async()=> (await api("/api/launcher",{action:"action_list"})).launcher.runs[0].state),"review");
    await page.reload();
    await click("history");
    await click("follow");
    assert.equal(await dialog.locator("[name=source]").inputValue(),"Review result");
    await click("cancel");
    await pick("summary");
    await dialog.locator("[name=source]").fill("Pause me");
    await click("pause");
    await dialog.waitFor({state:"hidden"});
    await click("history");
    await page.locator("[data-la=resume]").first().click();
    assert.equal(await dialog.locator("[name=source]").inputValue(),"Pause me");
    await click("cancel");
    await area.fill("");
    await click("more");
    await pick("weekly");
    await click("run");
    await dialog.locator("textarea").waitFor();
    assert.match(await dialog.locator("textarea").inputValue(),/〜/);
    await click("cancel");
    await page.locator("[data-la-files]").setInputFiles({name:"sample.txt",mimeType:"text/plain",buffer:Buffer.from("example")});
    await pick("summary");
    await click("run");
    await page.waitForFunction(()=>CH.panes.some(p=>p.files?.some(f=>f.path.includes("sample.txt"))));
    await page.reload();
    await page.locator("[data-la=pick]").first().waitFor();
    await page.locator("[data-la-files]").setInputFiles({name:"pixel.png",mimeType:"image/png",buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aMl0AAAAASUVORK5CYII=","base64")});
    await pick("summary");
    await click("run");
    await page.waitForFunction(()=>CH.panes.some(p=>p.imgs?.length));
    assert.deepEqual(posts,[]);
    assert.deepEqual(errors,[]);
    console.log("launcher actions ok");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exit(1);});
