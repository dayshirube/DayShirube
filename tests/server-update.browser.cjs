// Usage: node tests/server-update.browser.cjs <playwright-core module> [chromium executable or -] [url]
// The notice that new core code waits for running chats: one line, details listing those chats, switch now.
const assert = require("node:assert/strict");
const launchChromium = require("./browser-launch.cjs");

(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({viewport: {width: 1280, height: 800}, locale: "ja-JP", reducedMotion: "reduce"});
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    let forced = 0, health = {workspace: true, core: true, chats: 3, reload: {started: "a", pending: true, waiting: true, since: "1"}};
    await page.route("**/api/health", route => route.fulfill({json: health}));
    await page.route("**/api/reload-now", route => { forced++; return route.fulfill({json: {ok: true}}); });
    await page.addInitScript(() => { localStorage.setItem("focus-tour-off", "1"); });
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/today");
    await page.waitForFunction(() => typeof srvUpCheck === "function" && document.readyState === "complete");
    await page.evaluate(async () => {
      await loadChat().catch(() => {});
      window.opened = [];
      window.openChatSession = sid => { opened.push(sid); };
      const now = Date.now();
      CH.runs = {
        j1: {job: "j1", sid: "s1", agent: "claude", msgs: [], started: now - 754000, phase: "think", title: "<b>Draft</b> notes"},
        j2: {job: "j2", sid: "s2", agent: "codex", msgs: [], started: now - 95000, phase: "think", title: "A long conversation title ".repeat(8)},
        j3: {job: "j3", sid: null, agent: "claude", msgs: [], started: now - 8000, phase: "think", title: ""},
      };
      await srvUpCheck();
    });
    const list = page.locator(".srv-waiting"), notice = page.locator(".srv-update"), details = notice.locator("[data-srv-details]"), now = notice.locator("[data-srv-now]");
    assert.equal(await list.isVisible(), false);
    for (const width of [1280, 360]) {
      await page.setViewportSize({width, height: 800});
      await page.evaluate(() => Promise.all(document.querySelector(".srv-update").getAnimations({subtree: true})
        .filter(x => x instanceof CSSTransition).map(x => x.finished.catch(() => {}))));   // the width change settles
      const folded = await notice.boundingBox();
      assert.ok(folded.height < 60, "one line");
      assert.equal(await now.isVisible(), true);   // no need to open the details
      assert.equal(await notice.locator(".srv-text").evaluate(el => el.scrollWidth <= el.clientWidth), true);
      await details.click();
      await list.waitFor();
      const open = await notice.boundingBox();
      assert.ok(Math.abs(open.width - folded.width) < 1, "opening the details keeps the width");
      assert.ok(open.height > folded.height && open.x >= 0 && open.x + open.width <= width);
      assert.equal(await notice.locator(".srv-run").count(), 3);
      assert.equal(await notice.evaluate(el => el.scrollWidth <= el.clientWidth), true);
      await details.click();
      await list.waitFor({state: "hidden"});
      assert.equal((await notice.boundingBox()).height, folded.height);
    }
    await details.click();
    assert.equal(await notice.locator(".srv-run b").first().textContent(), "<b>Draft</b> notes");

    // Newer code while the details are open: they stay open, and so does the focus. The time moves.
    const first = notice.locator("[data-srv-chat]").first(), line = notice.locator("[data-srv-run]").first();
    await first.waitFor();   // a hidden element does not take the focus
    await first.focus();
    assert.equal(await first.evaluate(el => el === document.activeElement), true);
    const before = await line.textContent();
    health = {...health, reload: {...health.reload, since: "2"}};
    await page.evaluate(() => srvUpCheck());
    await page.waitForFunction(text => document.querySelector("[data-srv-run]").textContent !== text, before);
    assert.equal(await details.getAttribute("aria-expanded"), "true");
    assert.equal(await first.evaluate(el => el === document.activeElement), true);

    // A finished chat leaves the list
    health = {...health, chats: 2};
    await page.evaluate(() => { delete CH.runs.j3; return srvUpCheck(); });
    assert.equal(await notice.locator(".srv-run").count(), 2);

    await first.click();
    assert.deepEqual(await page.evaluate(() => opened), ["s1"]);
    await list.waitFor({state: "hidden"});

    // Nothing but other work is left
    health = {...health, chats: 0};
    await page.evaluate(() => { CH.runs = {}; return srvUpCheck(); });
    await details.click();
    await notice.getByText("進行中の処理が終わると切り替わります").waitFor();

    await now.click();
    const ask = page.locator("dialog.ask-ok");
    assert.match(await ask.textContent(), /今すぐ新しい版に切り替えますか？/);
    await ask.locator("button[value=ok]").click();
    await page.waitForFunction(() => /切り替えています/.test(document.body.textContent));
    assert.equal(forced, 1);

    health = {...health, reload: {started: "b", pending: false}};
    await page.evaluate(() => srvUpCheck());
    await notice.locator("[data-srv-reload]").waitFor();
    await notice.locator("[data-srv-hide]").click();
    assert.equal(await notice.count(), 0);
    assert.deepEqual(errors, []);
    console.log("ok server-update");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
