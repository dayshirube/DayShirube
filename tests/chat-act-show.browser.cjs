// DAYSHIRUBE_PIPE_SERVER="tests/code-viewer-server.py --chat-agents --bookkeeping --bookkeeping-entry" \
//   node tests/chat-act-show.browser.cjs <playwright-core> - http://127.0.0.1:8976 [folder for screenshots]
// The chat AI corrects a posted entry in the real bookkeeping pack while the person watches: it opens the entry, types the
// new values, looks back at them and stops. Only the person's own press records the correction.
const assert = require("node:assert/strict");
const path = require("node:path");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const shot = async (name) => { if (process.argv[5]) await page.screenshot({ path: path.join(process.argv[5], name + ".png") }); };
    await page.route((url) => url.pathname === "/api/chat", (route) => route.fulfill({ json: {
      agents: [{ id: "claude", label: "Claude Code", ok: true, models: [], modes: [] }], sessions: [{ id: "a", title: "a", agent: "claude" }], cli: true, history: [], ok: true,
    } }));
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/chat", { timeout: 40000 });
    await page.waitForFunction(() => CH.restored);
    // page.evaluate counts as the person's gesture; the AI's operations must not
    const cdp = await page.context().newCDPSession(page);
    const quietly = async (expression) => {
      const answer = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: false });
      if (answer.exceptionDetails) throw Error(answer.exceptionDetails.exception?.description);
      return answer.result.value;
    };
    // Playwright's own look at the page counts as a press too: the AI's next operation waits until that is over
    const calm = () => quietly(`(async () => { while (navigator.userActivation.isActive) await new Promise((r) => setTimeout(r, 100)); })()`);
    const act = async (op) => { await calm(); return quietly(`chatScreenAct.perform(${JSON.stringify(op)})`); };
    const ok = async (op) => { const r = await act(op); assert.equal(r.error, undefined, JSON.stringify(op) + " " + r.error); return r.screen; };

    await ok({ op: "open", screen: "bookkeeping" });
    await ok({ op: "click", target: { text: "仕訳帳" } });
    await quietly("shareScreenColumnData(window, D)");   // new data between two operations: the tab the AI opened stays
    await quietly(`document.querySelector("textarea.chat-input").focus()`);
    let screen = await ok({ op: "click", target: { text: "見本の文具", in: "tr" } });
    assert.match(screen, /仕訳の訂正・取消/);
    assert.match(screen, /欄 借方: 消耗品費/);
    assert.ok(await quietly(`document.activeElement.matches("textarea.chat-input")`), "the chat box keeps the keyboard when the dialog opens");
    const pack = page.frames().find((f) => f.url().includes("/pack-frame/bookkeeping/"));

    await calm();
    const typing = act({ op: "fill", target: { label: "金額（税込）" }, value: "18200" });
    await page.waitForTimeout(800);   // the pointer has arrived
    await shot("act-type");
    assert.equal((await typing).error, undefined);
    await ok({ op: "fill", target: { label: "訂正・取消理由" }, value: "レシートの金額と照合して訂正" });
    screen = await ok({ op: "review", target: { text: "訂正を記録" } });
    assert.match(screen, /金額（税込）: 12800 → 18200/);
    const bubble = pack.locator('[data-guide-ui="1"][role="dialog"]');
    await bubble.getByText("ここを入れました").waitFor();
    await page.waitForTimeout(700);
    await shot("act-look-back");
    await bubble.getByText("合っていれば、ここを押してください。AI は押しません。").waitFor();
    await page.waitForTimeout(700);
    await shot("act-review");

    // The AI pressing the button itself records nothing
    const pressed = await act({ op: "click", target: { text: "訂正を記録" } });
    await pack.locator('.ds-modal [data-r="1"]:not(:disabled)').waitFor({ timeout: 40000 });   // the refusal has come back
    const amounts = () => page.evaluate(async () => {
      const list = await api("/api/pack-store", { id: "bookkeeping", action: "list", group: "journal" });
      const out = [];
      for (const key of Object.keys(list.records)) out.push(...(await api("/api/pack-store", { id: "bookkeeping", action: "get", group: "journal", key })).value.entries);
      return out.map((e) => [e.amount, Boolean(e.corrects)]);
    });
    assert.deepEqual(await amounts(), [[12800, false]], "the AI's press is refused: " + JSON.stringify(pressed));

    // New data arrives while the form waits for the person (the AI logs its work, another window saves): the form stays
    assert.equal(await page.locator(".chp-screen-frame").contentFrame().locator("iframe[data-pack-frame]").getAttribute("data-hold"), "");
    await quietly("shareScreenColumnData(window, D)");
    await page.waitForTimeout(300);
    assert.equal(await pack.locator('.ds-modal [name="amount"]').inputValue(), "18200", "the filled form is not rebuilt");

    // The person presses, but the books have no check yet: the light goes, so the error can be read
    const press = async () => {
      await ok({ op: "review", target: { text: "訂正を記録" } });
      await bubble.getByText("AI は押しません", { exact: false }).waitFor();
      await pack.locator('.ds-modal [data-r="1"]').click();
    };
    await press();
    await pack.locator(".ds-error").getByText("帳簿の点検").waitFor({ timeout: 40000 });
    await pack.waitForFunction(() => !document.querySelector('[data-guide-ui="1"]'));
    await page.waitForTimeout(400);
    await shot("act-refused");

    // With the check started, the person's press records the correction, and the light leaves with the dialog
    await page.evaluate(async () => {
      const seal = (action, key, more) => api("/api/pack-store", { id: "bookkeeping", action, group: "seal", key, ...more });
      const status = (await seal("get", "status")).value;
      await seal("set", "review", { value: { token: status.token, reason: "" }, reviewed: true });
    });
    await press();
    await pack.waitForFunction(() => !document.querySelector(".ds-modal") && !document.querySelector("[data-guide-ui]"));
    assert.ok((await amounts()).some(([amount, corrects]) => amount === 18200 && corrects), JSON.stringify(await amounts()));
    await shot("act-recorded");

    // A guide that names a screen that does not exist says so and does not start on the wrong one
    const wrong = await page.evaluate(async () => {
      const said = [], real = window.toast;
      window.toast = (text, kind) => said.push([text, kind]);
      try { await chatGuide.start({ steps: [{ say: "ここです" }], screen: "no-such-screen" }, 0); } finally { window.toast = real; }
      return [said, Boolean(document.querySelector('[data-guide-ui="1"][role="dialog"]'))];
    });
    assert.deepEqual(wrong, [[["案内の画面「no-such-screen」が見つかりません。画面名が違うか、パックがオフです。", "err"]], false]);
    assert.deepEqual(errors, []);
    console.log("chat act show: ok");
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
