// Direct reporting links. Fixture: tests/code-viewer-server.py --people --chat-agents
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
const origin = process.argv[4] || "http://127.0.0.1:8976";

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(8000);
    await page.addInitScript(() => {
      localStorage.setItem("focus-tour-off", "1");
      localStorage.setItem("focus-edit", "on");
    });
    await page.goto(origin + "/#/people");
    const shot = async name => {
      if (!process.env.SHOTS) return;
      await page.mouse.move(320, 440);
      await page.locator("#toast.show").waitFor({state:"hidden"});
      await page.waitForTimeout(350);
      await page.screenshot({ path: process.env.SHOTS + "/manager-" + name + ".png" });
    };
    const sheet = page.locator("#drawer.open");
    const edit = sheet.locator("[data-ppl-edit]");
    const check = name => page.locator(`dialog[open] [name=managers][value="${name}"]`);
    const save = () => page.locator("dialog[open] button[value=ok]").click();
    const close = async () => { await page.keyboard.press("Escape"); await sheet.waitFor({state:"hidden"}); };
    const card = name => page.locator(`.person-card[data-person="${name}"]`);
    await card("山本さん").click();
    await edit.click();
    await check("田中さん").check();
    await check("ゆうき").check();
    await save();
    await sheet.locator(".ps-reports button").first().waitFor();
    assert.equal(await sheet.locator(".ps-reports button").count(), 2);
    await page.reload();
    await card("田中さん").click();
    assert.match(await sheet.locator(".ps-reports").innerText(), /直属の部下.*山本さん/s);
    await edit.click();
    assert.equal(await check("山本さん").count(), 0);
    assert.equal(await check("田中さん").count(), 0);
    await page.keyboard.press("Escape");
    await sheet.locator(".ps-reports button").click();
    await sheet.locator(".ps-head h2", {hasText:"山本さん"}).waitFor();
    await edit.click();
    await check("ゆうき").uncheck();
    await save();
    await page.waitForFunction(() => PERSON["山本さん"].managers?.length === 1);
    assert.equal(await sheet.locator(".ps-reports button").count(), 1);
    await edit.click();
    await check("田中さん").uncheck();
    await save();
    await sheet.locator(".ps-reports").waitFor({state:"detached"});
    await close();

    const fixture = lang => page.evaluate(lang => {
      const en = lang === "en";
      const names = en ? ["Alex","Robin","Lee","Sam","Casey","Jordan","Morgan","Taylor","Drew"] :
        ["田中さん","山本さん","中村さん","佐々木さん","伊藤さん","高橋さん","森さん","木村さん","山田さん"];
      const parents = [[],[0],[0],[0],[1],[1,2],[2],[3],[]];
      const people = names.map((name,i) => ({ name, managers: parents[i].map(j => names[j]),
        team: (en ? ["Operations","Planning","Design","Sales"] : ["運営","企画","デザイン","営業"])[[0,1,2,3,1,1,2,3,0][i]],
        relation: i === 8 ? "上司" : "" }));
      const projects = [{id:"demo", name:"Example", members:[names[0],names[1]], report_to:[names[8]], tasks:[]}];
      setUiLanguage(lang);
      apply({...D, people, projects, contacts:[], profile:{}, ui:{...D.ui,language:lang}}, false);
    }, lang);
    await fixture("ja");
    await page.locator("[data-ppl-sort=map]").click();
    const kind = page.locator("[data-pm-kind]");
    const select = page.locator("[data-pm-center]");
    await kind.selectOption("manager");
    await select.selectOption("高橋さん");
    assert.equal(await page.locator(".pm-node small", {hasText:"直属の上司"}).count(), 2);
    await page.locator("button[data-pm-peer='山本さん']").click();
    assert.match(await page.locator(".pm-reason").innerText(), /山本さん → 高橋さん/);
    await page.locator("[data-pm-move]").click();
    assert.match(await page.locator("button[data-pm-peer='高橋さん']").innerText(), /直属の部下/);
    await page.locator("[data-pm-view=network]").click();
    await page.locator("[data-pm-color]").selectOption("team");
    const verify = async () => {
      assert.equal(await page.locator("g.pn-reporting").count(), 8);
      assert.equal(await page.locator(".pn-direction").count(), 8);
      assert.equal(await page.locator(".pn-member.alone").count(), 1);
      assert.ok(await page.locator(".pn-direction").evaluateAll(els => els.every(el =>
        new DOMMatrix(getComputedStyle(el).transform).b > 0)));
    };
    await verify();
    await page.locator("[data-pm-color]").blur();
    await shot("ja");
    await kind.selectOption("");
    assert.equal(await page.locator(".pn-direction").count(), 8);
    assert.equal(await page.locator('g[data-net-a="田中さん"][data-net-b="山本さん"]').count(), 1);
    await kind.selectOption("manager");
    await fixture("en");
    await verify();
    await shot("en");
    await page.setViewportSize({width:390,height:844});
    await verify();
    await page.locator(".pn-scroll").evaluate(el => el.scrollIntoView({block:"center"}));
    await shot("narrow");
    assert.ok(await page.locator(".pm-map").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await page.evaluate(() => {
      const people = [{name:"A", managers:["B"]},{name:"B", managers:["A"]},{name:"C", managers:["unknown","C"]}];
      apply({...D, people}, false);
    });
    assert.equal(await page.locator(".pn-direction").count(), 0);
    assert.equal(await page.locator(".pn-member.alone").count(), 3);
    assert.deepEqual(errors, []);
    console.log("Direct managers: save, reload, reverse links, cycles, levels, selection and narrow display passed");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
