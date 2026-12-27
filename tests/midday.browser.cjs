// Run with tests/code-viewer-server.py. Also accepts an isolated sample server with a fixed midday.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ reducedMotion:"reduce", viewport:{width:1200,height:840} });
    const errors = [];
    page.on("pageerror", err => errors.push(String(err)));
    page.setDefaultTimeout(5000);
    await page.addInitScript(() => {
      localStorage.setItem("focus-today-view","work");
      localStorage.setItem("focus-edit","on");
      localStorage.setItem("focus-first-steps-hide","1");
    });
    const sample = process.env.MIDDAY_SAMPLE_DATE;
    const origin = process.argv[4] || "http://127.0.0.1:8976";
    const calls = [];
    await page.route("**/api/daily", async route => {
      const req = route.request().postDataJSON();
      calls.push(req);
      if (sample) return route.continue();
      const result = {tasks:[{id:"WEB-1",title:"Proposal",need:180}],blocks:[{start:"13:00",end:"13:55",task:"WEB-1"}],
        sent:[],blocked:{},expected:"preview",next:"2026-11-24",margin:20};
      if (req.action === "midday_apply") return route.fulfill({status:400,json:{error:"Schedule changed"}});
      return route.fulfill({json:{result}});
    });
    await page.goto(origin + "/?today=" + (sample || "2026-11-23") + "&now=10:45#/today");
    const $ = s => page.locator(s);
    await $("[data-midday]").waitFor({state:"attached"});
    const items = await page.evaluate(() => {
      const ts = ["whole","step","partial","long","waiting","blocked","inbox"].map((id,i) => ({
        id, title:id, project:{status:"active"}, status:i===4?"waiting":"doing", inbox:i===6,
        estimate_h:i === 0 ? 0.25 : 4, next_action:i===1?"(10 min) Read":i===3?"（30分）整理":"Write",
        resume_note:"Last row <em>3</em>", depends_on:i===5?["unknown"]:[] }));
      const rows = shortSteps.picks(15,ts);
      return [rows.map(r => r.t.id),rows.map(r => r.kind),shortSteps.card(rows[2])];
    });
    assert.deepEqual(items[0],["whole","step","partial"]);
    assert.deepEqual(items[1],[0,1,2]);
    assert.ok(items[2].includes("&lt;em&gt;"));
    if (sample) await $("#now-card .step-resume").waitFor();
    // The current block keeps its main buttons; the rest wait in the "…" menu, which Esc closes back to its button.
    const more = $("#now-card [popovertarget=now-more]");
    assert.ok(await $("#now-card .now-acts > button:visible").count() <= 3);
    await more.click();
    await $("#now-more [data-prep-open=meeting-prep]").waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await $("[data-midday]").isVisible(),false);
    assert.ok(await more.evaluate(el => el === document.activeElement));
    await more.click();
    await $("[data-midday]").click();
    const row = '[data-md-id="WEB-1"]';
    await $(row+" select").selectOption("left");
    await $(row+" input[type=number]").fill("55");
    await $(".md-day summary").click();
    await $(".md-day [name=minutes]").fill("45");
    if (process.env.MIDDAY_SHOT) await $(".md-day").screenshot({path:process.env.MIDDAY_SHOT+"-form.png"});
    await $(".md-day [type=submit]").click();
    await $("[data-md-plan]").waitFor();
    assert.equal(calls.at(-1).items[0].minutes,55);
    assert.deepEqual(calls.at(-1).interrupts,["45:request"]);
    assert.ok(!calls.some(x=>x.action==="midday_apply"));
    await $("[data-md-back]").click();
    assert.equal(await $(row+" input[type=number]").inputValue(),"55");
    await page.setViewportSize({width:390,height:740});
    assert.ok(await $(".md-day .qr-body").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await $(".md-day [type=submit]").click();
    await $("[data-md-plan]").waitFor();
    if (process.env.MIDDAY_SHOT) await $(".md-day").screenshot({path:process.env.MIDDAY_SHOT+"-plan.png"});
    await $(".md-day [type=submit]").click();
    if (sample) {
      await $(".md-day").waitFor({state:"detached"});
      await page.getByText("元に戻す",{exact:true}).last().click();
    } else {
      await $(".md-day .qr-error").waitFor();
      assert.equal(await $(row+" input[type=number]").inputValue(),"55");
      await $("[data-md-close]").click();
    }
    assert.equal(calls.at(-1).action,"midday_apply");
    assert.ok(calls.at(-1).expected);
    assert.deepEqual(errors,[]);
    console.log("ok midday");
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
