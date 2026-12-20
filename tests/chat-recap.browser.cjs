// Run against code-viewer-server.py with the standard Playwright arguments.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1050, height: 660 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(7000);
    await page.addInitScript(() => localStorage.setItem("focus-chat-panes", JSON.stringify([{cur:"trip",agent:"claude"}])));
    const asked = [];
    let release, answer = { text: "旅行の予約を変える相談です。宿は取り直しました。次は帰りの便を決めてください。" };
    await page.route("**/api/voice/speech", route => route.fulfill({json:{ready:true}}));
    const history = [{role:"user",text:"宿の予約を変えて"},{role:"assistant",text:"調べます。"},{role:"assistant",text:"取り直しました。"}];
    await page.route("**/api/chat**", async route => {
      const body = route.request().method() === "POST" ? route.request().postDataJSON() : {};
      if (body.action === "recap") {
        asked.push(body);
        await new Promise(resolve => { release = resolve; });
        return route.fulfill({json:answer});
      }
      if (body.action) return route.fulfill({json:{text:""}});
      return route.fulfill({json:new URL(route.request().url()).searchParams.has("session") ? {history} : {
        sessions:[{id:"trip",title:"旅行",agent:"claude"},{id:"other",title:"別の話",agent:"claude"}],
        agents:[{id:"claude",label:"Claude",ok:true,models:[],modes:[]}],cli:true}});
    });
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/chat");
    const recap = page.locator("[data-ct-recap]"), strip = page.locator(".ct-recap");
    await recap.waitFor();
    await page.evaluate(() => {
      window.spoken = [];
      const fetch0 = window.fetch;
      window.fetch = (url, opts) => {
        if (url !== "/api/voice/speech" || JSON.parse(opts.body).action) return fetch0(url, opts);
        spoken.push(JSON.parse(opts.body).text);
        window.signal = opts.signal;
        // Two minutes of audio keeps the stop button on screen.
        const line = JSON.stringify({pcm: btoa("xy".repeat(24000))}) + "\n";
        return Promise.resolve(new Response(line.repeat(120) + '{"done":true}\n'));
      };
    });
    // Nothing is summarized or spoken before the click.
    assert.deepEqual([asked.length, await strip.count()], [0, 0]);
    await recap.click();
    await strip.waitFor();
    await page.waitForFunction(() => document.querySelector("[data-ct-recap-speak][data-speaking]"));
    while (!release) await page.waitForTimeout(20);
    assert.deepEqual(asked[0].turns, [{user:"宿の予約を変えて",reply:"取り直しました。"}]);
    assert.deepEqual([asked[0].language, asked[0].live], ["ja-JP", false]);
    assert.deepEqual(await page.evaluate(() => spoken), []);
    release();
    await page.waitForFunction(() => spoken.length === 1);
    assert.equal(await page.evaluate(() => spoken[0]), answer.text);
    assert.ok((await strip.textContent()).includes(answer.text));
    assert.equal(await recap.getAttribute("aria-expanded"), "true");
    if (process.env.SHOT) await page.screenshot({path:process.env.SHOT});
    // A redraw keeps both the text and the voice.
    await page.evaluate(() => render(false));
    await page.waitForTimeout(50);
    assert.equal(await page.evaluate(() => signal.aborted), false);
    assert.equal(await strip.count(), 1);
    // The button stops the voice but keeps the text, then reads the same text again.
    const speak = page.locator("[data-ct-recap-speak]");
    await speak.click();
    await page.waitForFunction(() => signal.aborted);
    assert.equal(await speak.getAttribute("aria-label"), "まとめを読み上げる");
    await speak.click();
    await page.waitForFunction(() => spoken.length === 2);
    assert.equal(asked.length, 1);
    // Leaving stops the voice; coming back shows the text without speaking or asking again.
    await page.evaluate(() => chatOpen("other"));
    await page.waitForFunction(() => signal.aborted && !document.querySelector(".ct-recap"));
    await recap.waitFor();
    await page.evaluate(() => chatOpen("trip"));
    await strip.waitFor();
    assert.deepEqual([asked.length, await page.evaluate(() => spoken.length)], [1, 2]);
    await page.locator("[data-ct-recap-close]").click();
    await strip.waitFor({state:"detached"});
    // While the microphone is in use only the text appears.
    release = null;
    await page.evaluate(() => { WHISPER.on = true; });
    await recap.click();
    while (!release) await page.waitForTimeout(20);
    release();
    await page.waitForFunction(() => document.querySelector(".ct-recap span").textContent.startsWith("旅行"));
    assert.equal(await page.evaluate(() => spoken.length), 2);
    await page.evaluate(() => { WHISPER.on = false; });
    await recap.click();
    await strip.waitFor({state:"detached"});
    // A failed summary leaves no empty strip behind.
    release = null; answer = { text: "" };
    await recap.click();
    while (!release) await page.waitForTimeout(20);
    release();
    await strip.waitFor({state:"detached"});
    assert.equal(await recap.getAttribute("aria-expanded"), "false");
    assert.equal(await page.evaluate(() => spoken.length), 2);
    // A chat without a finished reply has nothing to summarize.
    history.splice(1);
    await page.evaluate(() => chatOpen("other"));
    await page.waitForFunction(() => CH.cur === "other" && CH.panes[CH.ap].msgs.length === 1);
    await recap.waitFor({state:"hidden"});
    assert.deepEqual(errors, []);
    console.log("chat recap ok");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exit(1)});
