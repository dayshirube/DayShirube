// Run against tests/code-viewer-server.py. The real chat and panel handle simulated screen events.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route(url => url.pathname === "/api/chat", route => route.fulfill({ json: {
      agents: [{ id: "claude", label: "Claude Code", ok: true, models: [], modes: [] }],
      sessions: ["other", "requested"].map(id => ({ id, title: id, agent: "claude" })),
      cli: true, history: [], ok: true,
    } }));
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/chat");
    await page.waitForFunction(() => CH.restored);

    async function restore(view, ids) {
      await page.evaluate(({ view, ids }) => {
        localStorage.setItem("focus-chat-panes", JSON.stringify(ids.map(cur => ({ cur }))));
        localStorage.setItem("focus-chat-ap", "0");
        history.replaceState(null, "", "#/" + view);
      }, { view, ids });
      await page.reload();
      await page.waitForFunction(view => document.querySelector("#view")?.dataset.route === view, view);
      const before = await page.evaluate(async () => {
        await loadChat(true);
        // Replay can have a fresh message array for the same session.
        CH.runs.job = { job: "job", sid: "requested", agent: "claude", msgs: [], started: Date.now() };
        return [route(), CH.cur, paneOfMsgs(CH.runs.job.msgs)];
      });
      assert.deepEqual(before, [view, ids[0], -1]);
    }

    let serial = 0;
    async function send(op) {
      const id = "screen-" + ++serial;
      const posted = page.waitForRequest(req => req.method() === "POST" &&
        req.url().endsWith("/api/chat") && req.postDataJSON()?.id === id);
      await page.evaluate(({ id, op }) => {
        chatApply(CH.runs.job, { events: [{ k: "screen", id, at: Date.now() / 1000, ...op }], next: 1 });
      }, { id, op });
      const answer = (await posted).postDataJSON();
      assert.equal(answer.action, "screen-result");
      assert.equal(answer.job, "job");
      return answer.result;
    }

    for (const [view, panes] of [["today", ["requested"]], ["today", ["other"]],
      ["chat", ["other"]], ["chat", ["other", "requested"]]]) {
      await restore(view, panes);
      const opened = await send({ op: "open", screen: "today" });
      assert.equal(opened.error, undefined);
      assert.match(opened.screen, /（today）/);
      assert.deepEqual(await page.evaluate(() => [route(), CH.cur, drawer.classList.contains("open")]),
        ["chat", "requested", true]);
      // Reading the iframe alone can succeed even when navigation has already closed its drawer.
      const read = await send({ op: "look" });
      assert.equal(read.error, undefined);
      assert.ok(read.screen.length > 0);
    }
    await page.setViewportSize({ width: 800, height: 800 });
    await restore("today", ["requested"]);
    assert.match((await send({ op: "open", screen: "today" })).error, /幅/);
    assert.equal(await page.evaluate(() => route()), "today");
    assert.deepEqual(errors, []);
    console.log("chat screen switching: ok");
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
