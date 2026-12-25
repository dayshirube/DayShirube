// Run against tests/code-viewer-server.py. Pass --bookkeeping after the URL with the bookkeeping fixture enabled.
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
    async function send(op, meanwhile) {
      const id = "screen-" + ++serial;
      const wait = action => page.waitForRequest(req => req.method() === "POST" && req.url().endsWith("/api/chat")
        && req.postDataJSON()?.id === id && req.postDataJSON().action === action);
      const posted = wait("screen-result"), held = meanwhile && wait("screen-phase");
      posted.catch(() => {});
      await page.evaluate(({ id, op }) => {
        chatApply(CH.runs.job, { events: [{ k: "screen", id, at: Date.now() / 1000, ...op }], next: 1 });
      }, { id, op });
      if (meanwhile) {
        assert.equal((await held).postDataJSON().phase, "hold");
        await meanwhile();
      }
      const answer = (await posted).postDataJSON();
      assert.equal(answer.action, "screen-result");
      assert.equal(answer.job, "job");
      return answer.result;
    }

    const inspect = (tabs, screen = "bookkeeping") => send({ k: "screen-inspect", op: "inspect", screen, tabs });
    await restore("chat", ["other"]);
    for (const route of ["settings", "chat", "unknown"]) {
      assert.match((await inspect([], route)).error, /バックグラウンド/);
    }
    assert.equal(await page.evaluate(() => CH.cur), "other");
    if (process.argv.includes("--bookkeeping")) {
      const writes = [];
      await page.route(url => url.pathname === "/api/pack-store", request => {
        const action = request.request().postDataJSON()?.action;
        if (["get", "list"].includes(action)) return request.continue();
        writes.push(action);
        return request.abort();
      });
      const input = page.locator("textarea.chat-input").first();
      await input.fill("入力中");
      await input.evaluate(el => {
        el.setSelectionRange(2, 2);
        window.focusLost = false;
        el.addEventListener("blur", () => { window.focusLost = true; });
      });
      const reading = inspect(["決算・申告", "申告", "3 減価償却"]);
      await page.waitForSelector("iframe[data-pack-inspect]", { state: "attached" });
      await page.keyboard.insertText("テスト");
      if (process.env.INSPECT_SHOT) await page.screenshot({ path: process.env.INSPECT_SHOT });
      const answer = await reading;
      assert.equal(answer.error, undefined, JSON.stringify(answer).slice(0, 400));
      assert.match(answer.screen, /年分\s*減価償却/);
      assert.deepEqual(await input.evaluate(el => [route(), CH.cur, drawer.classList.contains("open"),
        document.activeElement === el, window.focusLost, el.value, el.selectionStart]),
        ["chat", "other", false, true, false, "入力テスト中", 5]);
      assert.match((await inspect(["保存"])).error, /タブ/);
      assert.equal(await page.locator("iframe[data-pack-inspect]").count(), 0);
      const blocked = inspect(["決算・申告", "申告"]);
      await page.waitForSelector("iframe[data-pack-inspect]", { state: "attached" });
      const frame = await (await page.locator("iframe[data-pack-inspect]").elementHandle()).contentFrame();
      await frame.waitForFunction(() => window.DayShirube);
      assert.equal(await frame.evaluate(() => DayShirube.call("store.set", { value: { test: true } })
        .then(() => false, () => true)), true);
      assert.match((await blocked).error, /読み取り/);
      assert.deepEqual(writes, []);
      assert.equal(await page.locator("iframe[data-pack-inspect]").count(), 0);
      await page.setViewportSize({ width: 800, height: 800 });
      await restore("today", ["other"]);
      const [journal, initial] = await Promise.all([inspect(["仕訳帳"]), inspect([])]);
      assert.match(journal.screen, /仕訳帳（選択中）/);
      assert.match(initial.screen, /承認待ち（選択中）/);
      assert.equal(await page.evaluate(() => route()), "today");
      assert.equal(await page.locator("iframe[data-pack-inspect]").count(), 0);
      await page.evaluate(() => D.packs.find(p => p.id === "bookkeeping").permissions.push("network"));
      assert.match((await inspect([])).error, /外部通信/);
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    for (const [view, panes] of [["today", ["requested"]], ["today", ["other"]],
      ["chat", ["other"]], ["chat", ["other", "requested"]]]) {
      await restore(view, panes);
      const opened = await send({ op: "open", screen: "today" }, async () => {
        // The person stays where they are until they press the notice.
        await page.waitForSelector("#toast.show .toast-act");
        await page.waitForTimeout(1000);
        assert.deepEqual(await page.evaluate(() => [route(), CH.cur, drawer.classList.contains("open")]), [view, panes[0], false]);
        if (view === "chat") {
          const row = page.locator('[data-chat-open="requested"]');
          assert.match(await row.innerText(), /開くと画面を操作します/);
          assert.equal(await row.locator(".chat-approval-mark").count(), 0);
          assert.equal(await row.evaluate(el => el.classList.contains("approval-wait")), false);
          assert.equal(await row.locator(".chat-spin").evaluate(el => getComputedStyle(el).animationName), "chatspin");
        }
        if (process.env.HOLD_SHOT) await page.screenshot({ path: `${process.env.HOLD_SHOT}-${view}.png` });
        await page.click("#toast .toast-act");
      });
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
    assert.match((await send({ op: "open", screen: "today" }, async () => {
      assert.equal(await page.evaluate(() => route()), "today");
      await page.evaluate(() => { location.hash = "#/chat"; });   // opening the chat without the notice works too
    })).error, /幅/);
    // A stopped conversation drops its waiting operation.
    await restore("chat", ["other"]);
    await page.evaluate(() => chatApply(CH.runs.job, { events: [{ k: "screen", id: "gone", at: Date.now() / 1000, op: "look" }], next: 1 }));
    await page.waitForFunction(() => CH.runs.job.screenHold === "gone");
    await page.evaluate(() => { window.gone = CH.runs.job; delete CH.runs.job; });
    await page.waitForFunction(() => !window.gone.screenHold);
    assert.deepEqual(errors, []);
    console.log("chat screen switching: ok");
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
