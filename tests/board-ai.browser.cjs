// node tests/board-ai.browser.cjs <playwright-core> <headless shell or -> [origin]
// AI conversations on the board: on the card of their task, or in the line above the columns when no card shows.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
const now = Date.now() / 1000, today = new Date().toLocaleDateString("sv");
const tasks = [
  { id: "T-1", title: "Running task", status: "doing", last_touched: today },
  { id: "T-2", title: "Waiting task", status: "waiting", waiting_for: "a reply" },
  { id: "T-3", title: "Still task", status: "doing", last_touched: "2020-01-01" },
  { id: "T-4", title: "Someday", status: "todo" },
];
const chat = (session, title, more) => ({ kind: "chat", id: `j-${session}`, session, title, agent: "claude", phase: "tool", tool: "Read", started: now - 70, ended: null, ...more });

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors = []; page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      if (window !== top) return;
      localStorage.setItem("focus-tour-off", "1"); localStorage.setItem("focus-edit", "on");
      if (!localStorage.getItem("focus-chat-unread")) localStorage.setItem("focus-chat-unread", '["done","older"]');
    });
    await page.route((url) => url.pathname.endsWith("/data.js"), async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, body: await res.text() + `;window.TASK_DATA.projects = ${JSON.stringify([{ id: "T", name: "Test", status: "active", tasks }])};` });
    });
    let fail = false, asked = 0;
    let work = {
      active: [chat("run", "Logged chat"), chat("ask", "作業: T-2 Waiting task", { phase: "approval" }), chat("free", "<b>No task</b> X-99"),
        chat("fold", "Folded chat"), { kind: "bot", id: "m", title: "Morning", started: now }],
      recent: [chat("done", "Finished chat", { ended: now - 5 }), chat("read", "Already read", { ended: now - 5 })],
      links: { run: { task: "T-1", title: "" }, done: { task: "T-1", title: "" }, read: { task: "T-1", title: "" }, fold: { task: "T-3", title: "" }, older: { task: "T-4", title: "Older chat" } },
    };
    await page.route((url) => url.pathname === "/api/work", (route) => {
      if (route.request().url().includes("links=1")) asked++;
      return fail ? route.fulfill({ status: 500, json: { error: "x" } }) : route.fulfill({ json: { at: now, operations: [], ...work } });
    });
    await page.goto(`${process.argv[4] || "http://127.0.0.1:8976"}/#/board`);
    const on = (id) => page.locator(`.b-card[data-task="${id}"] .b-ai`);
    const strip = page.locator(".b-ai-strip");
    const sids = (loc) => loc.evaluateAll((els) => els.map((el) => `${el.dataset.boardAi}:${el.classList[1]}`));
    await on("T-1").first().waitFor();
    assert.deepEqual(await sids(on("T-1")), ["done:done", "run:run"], "a finished unread chat comes before the running one; a read chat is gone");
    assert.deepEqual(await sids(on("T-2")), ["ask:ask"], "the title names the task when nothing was logged");
    assert.deepEqual(await sids(strip.locator(".b-ai")), ["older:done", "free:run", "fold:run"]);
    assert.match(await strip.innerText(), /<b>No task<\/b> X-99/);
    assert.match(await on("T-1").nth(1).innerText(), /1分\d+秒|1m/);

    assert.match(await on("T-2").innerText(), /^\s*Waiting task/, "the card does not repeat its own number");

    // More than three: the rest opens in place, without opening a task.
    const links = work.links;
    work = { ...work, links: { ...links, ...Object.fromEntries(["m1", "m2"].map((id) => [id, { task: "", title: id }])) }, active: [...work.active, chat("m1", "m1"), chat("m2", "m2")] };
    await strip.locator("[data-board-ai-more]").click();
    assert.equal(await strip.locator(".b-ai").count(), 5);
    await strip.locator("[data-board-ai-more]").press("Enter");
    assert.equal(await strip.locator(".b-ai").count(), 3);
    work = { ...work, links, active: work.active.slice(0, -2) };
    await strip.locator("[data-board-ai-more]").waitFor({ state: "detached" });

    // Opening a fold moves its chat from the line to the card.
    await page.locator('[data-board-fold="doing-still"] summary').click();
    await on("T-3").waitFor();
    assert.deepEqual(await sids(strip.locator(".b-ai")), ["older:done", "free:run"]);

    // An unchanged answer keeps the same buttons, so the focus stays.
    await on("T-2").focus();
    const before = asked;
    while (asked < before + 2) await page.waitForTimeout(200);
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.boardAi), "ask");

    // A repaint of the view keeps the marks, and the end of the work clears them.
    await page.evaluate(() => render(true));
    await on("T-1").first().waitFor();
    work = { ...work, active: [] };
    await page.locator('.b-ai.run').first().waitFor({ state: "detached" });
    assert.deepEqual(await sids(on("T-1")), ["done:done"]);

    // Pressing opens the conversation and not the task.
    await page.evaluate(() => { window.opened = []; chatNotice = (sid) => window.opened.push(sid); });
    await on("T-1").click();
    assert.deepEqual(await page.evaluate(() => window.opened), ["done"]);
    assert.equal(await page.locator("#drawer.open, .drawer.open").count(), 0);
    await on("T-1").press("Enter");
    assert.deepEqual(await page.evaluate(() => window.opened), ["done", "done"]);

    // Reading it elsewhere clears the mark; a server that stops answering clears the rest.
    await page.evaluate(() => localStorage.setItem("focus-chat-unread", '["older"]'));
    await on("T-1").waitFor({ state: "detached" });
    fail = true;
    await strip.waitFor({ state: "hidden", timeout: 15000 });

    // Nothing is asked away from the board.
    await page.evaluate(() => { location.hash = "#/week"; });
    await page.waitForTimeout(3500);
    const left = asked;
    await page.waitForTimeout(3500);
    assert.equal(asked, left);
    assert.deepEqual(errors, []);
    console.log("board-ai: ok");
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
