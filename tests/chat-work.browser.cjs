// Run with tests/code-viewer-server.py.
const assert = require("node:assert/strict");
const launchChromium = require("./browser-launch.cjs");

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || "http://127.0.0.1:8976";
    const page = await browser.newPage({ viewport: { width: 1160, height: 800 }, locale: "ja-JP" });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));

    const sessions = ["chat", "task-idle", "task-busy"].map(id => ({
      id, title: "試験用の会話", cwd: "/work", updated: "2026-12-03",
    }));
    let finished = false;
    const sent = [];
    await page.route("**/api/chat/stream?**", route => route.fulfill({ body: "" }));
    await page.route("**/api/chat*", route => {
      const query = new URL(route.request().url()).searchParams;
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        sent.push(body);
        return route.fulfill({ json: { job: body.session } });
      }
      if (query.has("session")) return route.fulfill({ json: { history: [] } });
      if (query.has("job")) return route.fulfill({ json: {
        events: finished ? [{ k: "done", ok: true }] : [], next: 0, done: finished,
      } });
      return route.fulfill({ json: { sessions, cli: true } });
    });
    await page.goto(origin + "/#/chat", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof CH !== "undefined" && CH.restored);
    await page.evaluate(ids => {
      BY_ID["MISC-1"] = { title: "幅の狭いチャットに表示する長い名前のタスク" };
      CH.panes = ids.map((cur, i) => chatPane({ cur, task: i ? "MISC-1" : null }));
      CH.ap = 0;
      render(false);
    }, sessions.map(s => s.id));

    const panes = page.locator(".chat-main");
    const work = panes.nth(1).locator(".chat-work");
    const idleFinish = work.locator("[data-chat-endwork]");
    const busyFinish = panes.nth(2).locator("[data-chat-endwork]");
    assert.equal(await panes.count(), 3);
    const bar = await work.boundingBox();
    const button = await idleFinish.boundingBox();
    const unwork = await work.locator("[data-chat-unwork]").boundingBox();
    assert.ok(bar.height < 48 && button.width === unwork.width && button.height === unwork.height,
      `作業の帯は1行で、チェックと解除は同じ大きさ: 帯 ${bar.height}px、チェック ${button.width}×${button.height}px`);
    assert.equal(await idleFinish.textContent(), "");
    assert.equal(await idleFinish.getAttribute("aria-label"), "作業を終える");
    await idleFinish.hover();
    assert.equal(await page.locator("#tooltip.show b").textContent(), "作業を終える");

    const topSpinners = page.locator(".chat-main :is(.chat-where, .chat-work) .chat-spin");
    assert.equal(await topSpinners.count(), 0);
    await panes.nth(2).locator(".chat-input").fill("作業を始めて");
    await panes.nth(2).locator(".chat-input").press("Enter");
    const taskSpinner = panes.nth(2).locator(".chat-work").getByRole("img", { name: "応答中" });
    await taskSpinner.waitFor();
    await page.waitForFunction(() => getComputedStyle(document.querySelector(".chat-work .chat-spin")).animationName === "chatspin");
    assert.equal(await topSpinners.count(), 1);
    assert.equal(await busyFinish.isDisabled(), true);
    assert.equal(await idleFinish.isEnabled(), true);

    await panes.nth(0).locator(".chat-input").fill("調べて");
    await panes.nth(0).locator(".chat-input").press("Enter");
    await panes.nth(0).locator(".chat-where").getByRole("img", { name: "応答中" }).waitFor();
    assert.equal(await topSpinners.count(), 2);

    finished = true;
    await topSpinners.first().waitFor({ state: "detached" });
    assert.equal(await topSpinners.count(), 0);
    assert.equal(await busyFinish.isEnabled(), true);
    await idleFinish.click();
    await page.waitForFunction(() => !chatRuns().length);
    assert.equal(sent.at(-1).session, "task-idle");
    assert.match(sent.at(-1).message, /作業を終えます。.*bridge-worklog/);
    assert.deepEqual(errors, []);
    console.log("3つのチャットで帯が1行に収まり、応答中の表示と作業終了が会話ごとに動作する");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
