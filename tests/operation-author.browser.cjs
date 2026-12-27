// node tests/operation-author.browser.cjs <playwright-core> <headless shell or -> <origin>
// The chat AI and the person change the same task in the screen beside the chat: the change history tells them apart.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch(["--single-process", "--disable-gpu"]);
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => { localStorage.setItem("focus-tour-off", "1"); localStorage.setItem("focus-edit", "on"); });
    await page.route((url) => url.pathname === "/api/chat", (route) => route.fulfill({ json: {
      agents: [{ id: "claude", label: "Claude Code", ok: true, models: [], modes: [] }], sessions: [{ id: "a", title: "a", agent: "claude" }], cli: true, history: [], ok: true,
    } }));
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/chat", { timeout: 40000, waitUntil: "commit" });
    await page.waitForFunction(() => typeof CH !== "undefined" && CH.restored);
    // page.evaluate counts as the person's gesture; the AI's operations must not
    const cdp = await page.context().newCDPSession(page);
    const quietly = async (expression) => {
      const answer = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: false });
      if (answer.exceptionDetails) throw Error(answer.exceptionDetails.exception?.description);
      return answer.result.value;
    };
    const ai = async (op) => {
      await quietly(`(async () => { while (navigator.userActivation.isActive) await new Promise((r) => setTimeout(r, 100)); })()`);
      const r = await quietly(`chatScreenAct.perform(${JSON.stringify(op)}, "0123456789ab")`);
      assert.equal(r.error, undefined, JSON.stringify(op) + " " + r.error);
      return r.screen;
    };
    // By number, as the AI does after reading the screen: the board behind the dialog has the same words
    const press = async (name) => {
      const line = (await ai({ op: "look" })).split("\n").find((l) => l.includes(`ボタン ${name}`));
      return ai({ op: "click", target: { ref: +line.match(/\[(\d+)\]/)[1] } });
    };
    const history = () => quietly(`(async () => (await apiGet("/api/work")).operations)()`);
    const saved = async (n) => {
      for (let end = Date.now() + 10000; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
        const list = await history();
        if (list.length >= n) return list;
      }
      throw Error("the change was not recorded");
    };
    const shown = (list) => list.map((o) => [o.changes?.map((c) => c.key + ":" + c.to).join() || o.kind, o.by || "person"]);
    await quietly(`(async () => apply((await api("/api/task", { action: "add", project: D.projects[0].id, title: "Sample to change", next_action: "Go" })).data, false))()`);
    assert.deepEqual(shown(await saved(1)), [["add", "person"]], "a save without an AI press is the person's");

    // The AI presses a status button: its change.
    // On a busy machine the panel gives up after 10 seconds and says so; the AI opens it again
    for (let i = 0; i < 4 && (await quietly(`chatScreenAct.perform({ op: "open", screen: "board" }, "0123456789ab")`)).error?.includes("読み込みが終わりません"); i++);
    await ai({ op: "open", screen: "board" });
    await ai({ op: "click", target: { text: "Sample to change" } });
    await press("進行中");
    assert.deepEqual(shown(await saved(2))[0], ["status:doing", "ai"]);

    // The person presses right after the AI, in the same window: the person's change.
    const view = page.locator(".chp-screen-frame").contentFrame();
    await view.locator("#drawer").getByRole("button", { name: "未着手" }).click();
    assert.deepEqual(shown(await saved(3))[0], ["status:todo", "person"]);

    // The AI fills the form and the person saves it: the person decided.
    await press("編集（");
    await ai({ op: "fill", target: { label: "次の一手" }, value: "Call them" });
    await view.locator("dialog[open]").getByRole("button", { name: "保存" }).click();
    assert.deepEqual(shown(await saved(4))[0], ["next_action:Call them", "person"]);

    // The AI fills it and saves it by itself.
    await press("編集（");
    await ai({ op: "fill", target: { label: "次の一手" }, value: "Send a note" });
    await press("保存");
    assert.deepEqual(shown(await saved(5))[0], ["next_action:Send a note", "ai"]);

    // The chat's own window never carries the mark.
    assert.deepEqual(await quietly("screenAuthor.headers()"), {});
    assert.deepEqual(errors, []);
    console.log("operation-author: ok");
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exit(1); });
