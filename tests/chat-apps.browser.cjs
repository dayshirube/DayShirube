// Run with code-viewer-server.py. Optional last argument saves a picture.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1180, height: 800 }, deviceScaleFactor: 2, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    const errors = [], stops = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => localStorage.setItem("focus-chat-panes", JSON.stringify([{cur:"demo"}])));
    const app = (id, desc, seconds, session = "demo") => ({id, desc, session, at:Date.now() - seconds * 1000});
    let apps = [app("a", "手元でアプリを起動する", 245), app("b", "<i>資料</i>の見本を開いておく", 78), app("z", "別の会話の作業", 9, "other")];
    let history = [{role:"user", text:"起動して"}, {role:"assistant", text:"起動しました"}], refuse = false;
    await page.route(u => u.pathname === "/api/chat", route => {
      const request = route.request(), url = new URL(request.url());
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        if (body.action === "stop-app") {
          stops.push([body.session, body.id]);
          if (refuse) return route.fulfill({status:400, json:{error:"test"}});
          apps = apps.filter(a => a.id !== body.id);
        }
        return route.fulfill({json:{ok:true}});
      }
      if (url.searchParams.get("apps")) return route.fulfill({json:{apps, running:[]}});
      if (url.searchParams.get("session")) return route.fulfill({json:{history}});
      return route.fulfill({json:{agents:[{id:"claude", label:"Claude Code", ok:true, models:[], modes:[]}], cli:true,
        sessions:[{id:"demo", title:"試作", agent:"claude"}, {id:"other", title:"別の会話", agent:"claude"}], running:[], apps}});
    });
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/chat");
    const rows = page.locator(".chat-apps .chat-app");
    await rows.nth(1).waitFor();
    // Only this conversation's commands, and the reply does not look unfinished
    assert.deepEqual(await rows.locator(".chat-app-t").allInnerTexts(), ["手元でアプリを起動する", "<i>資料</i>の見本を開いておく"]);
    assert.match(await rows.first().locator("small").innerText(), /^4分\d\d秒$/);
    assert.equal(await page.locator(".chat-status.on").count(), 0);
    assert.equal(await page.evaluate(() => !!curRun()), false);
    if (process.argv[5]) await page.screenshot({path:process.argv[5]});

    // Typing survives an update of the rows
    await page.locator(".chat-input").fill("書きかけ");
    refuse = true;
    await rows.first().getByRole("button").click();
    await page.getByText("止められませんでした: test").waitFor();
    assert.equal(await rows.first().getByRole("button").isEnabled(), true);
    refuse = false;
    await rows.first().getByRole("button").click();
    await rows.nth(1).waitFor({state:"detached"});
    assert.deepEqual(stops, [["demo", "a"], ["demo", "a"]]);
    assert.equal(await page.locator(".chat-input").inputValue(), "書きかけ");

    // A reply lists what it started itself in its own strip; the older command stays here
    await page.evaluate(() => {
      const pane = CH.panes[0];
      CH.runs.job = {job:"job", sid:"demo", agent:"claude", msgs:pane.msgs, started:Date.now(), shells:new Map([["b", {id:"b", desc:"x", at:Date.now()}]])};
      chatApps.paint();
    });
    assert.equal(await rows.count(), 0);
    await page.evaluate(() => { delete CH.runs.job; chatApps.paint(); });
    assert.equal(await rows.count(), 1);

    // A command that ends by itself brings the reply it caused
    apps = [];
    history = [...history, {role:"assistant", text:"見本が終了しました"}];
    await page.getByText("見本が終了しました").waitFor({timeout:9000});
    assert.equal(await rows.count(), 0);

    await page.evaluate(() => {
      const pane = CH.panes[0], run = {job:"next", sid:"demo", agent:"claude", msgs:pane.msgs, started:Date.now()};
      CH.runs.next = run;
      chatApply(run, {events:[{k:"apps_ended", names:["甲", "乙"]}], next:1});
    });
    await page.getByText("設定を変えて送ったため、裏の作業を止めました: 甲、乙").waitFor();
    assert.deepEqual(errors, []);
    console.log("Background commands after a reply passed");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
