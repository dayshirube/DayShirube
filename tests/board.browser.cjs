// node tests/board.browser.cjs <playwright-core> <headless shell or -> [origin]
// The board: a short "next" column, still work folded away, finished work by week, and the backlog as one-line rows.
// BOARD_DATA=<projects.json> with BOARD_SHOTS=<dir> takes pictures with other data instead of checking.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const launch = require("./browser-launch.cjs");
const shots = process.env.BOARD_SHOTS, given = process.env.BOARD_DATA && fs.readFileSync(process.env.BOARD_DATA, "utf8");
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

const tasks = () => [
  { id: "T-1", title: "Big goal", status: "doing", last_touched: day(0) },
  { id: "T-2", title: "Moving child", status: "doing", parent: "T-1", last_touched: day(0) },
  { id: "T-3", title: "Still child", status: "doing", parent: "T-1", last_touched: day(-30) },
  { id: "T-4", title: "Parent with only backlog below", status: "doing", last_touched: day(0) },
  { id: "T-5", title: "Someday child", status: "todo", parent: "T-4" },
  { id: "T-6", title: "Due soon", status: "todo", due: day(1) },
  { id: "T-7", title: "Picked", status: "todo", next_up: true },
  { id: "T-8", title: "Someday", status: "todo", due: day(60) },
  { id: "T-9", title: "Waiting", status: "waiting", waiting_for: "a reply" },
  { id: "T-10", title: "Finished now", status: "done", unplanned: true, last_touched: day(0) },
  { id: "T-11", title: "Finished before", status: "done", last_touched: day(-7) },
  { id: "T-12", title: "Finished before too", status: "done", last_touched: day(-7) },
  { id: "T-13", title: "Finished long ago", status: "done", last_touched: day(-200) },
];
// A finished project: what was achieved stays, what was left open does not come up again.
const ended = [{ id: "E-1", title: "Achieved there", status: "done", last_touched: day(0) }, { id: "E-2", title: "Left open", status: "doing", last_touched: day(0) },
  { id: "E-3", title: "Left in the backlog", status: "todo" }];

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors = []; page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => { if (window !== top) return; localStorage.setItem("focus-tour-off", "1"); localStorage.setItem("focus-edit", "on"); });
    let list = tasks(); const sent = [];
    const projects = () => given ? JSON.parse(given) : [{ id: "T", name: "Test", status: "active", tasks: list }, { id: "E", name: "Ended", status: "done", tasks: ended }, { id: "misc", name: "Other", status: "active", tasks: [] }];
    let base;
    await page.route((url) => url.pathname.endsWith("/data.js"), async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, body: await res.text() + `;window.TASK_DATA.projects = ${JSON.stringify(projects())};` });
    });
    await page.route((url) => ["/api/status", "/api/task"].includes(url.pathname), async (route) => {
      const req = route.request().postDataJSON(); sent.push({ path: new URL(route.request().url()).pathname, ...req });
      list = list.map((t) => t.id !== req.id ? t : { ...t, ...(req.fields || { status: req.status, next_up: req.next_up }) });
      if (req.action === "add") list.push({ id: "T-14", title: req.title, status: "todo" });
      base ||= await page.evaluate(() => JSON.parse(JSON.stringify(window.TASK_DATA)));
      return route.fulfill({ json: { result: { id: req.action === "add" ? "T-14" : req.id, changed: ["x"], undo: "u", prev: {} }, data: { ...base, projects: projects() } } });
    });
    await page.goto(`${process.argv[4] || "http://127.0.0.1:8976"}/#/board`);
    await page.locator(".board .b-col").first().waitFor();
    if (given) {
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${shots}/board.png`, fullPage: true });
      await page.locator(".b-backlog summary").first().click();
      await page.locator(".b-backlog").screenshot({ path: `${shots}/backlog.png` });
      await page.emulateMedia({ colorScheme: "dark" }); await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
      await page.setViewportSize({ width: 820, height: 900 }); await page.waitForTimeout(300);
      await page.screenshot({ path: `${shots}/board-dark-narrow.png` });
      return;
    }
    const ids = (sel) => page.locator(sel).evaluateAll((els) => els.map((el) => el.dataset.task));
    const col = (name) => `.b-col[data-col="${name}"]`;

    assert.deepEqual(await ids(`${col("next")} .b-card`), ["T-6", "T-7"], "due soon and picked");
    assert.deepEqual(await ids(`${col("doing")} .b-list > .b-card`), ["T-2", "T-4"], "a parent steps aside only while a child is on the board");
    assert.deepEqual(await ids(`${col("doing")} .b-fold .b-card`), ["T-3"]);
    assert.equal(await page.locator(`${col("doing")} .b-fold`).evaluate((el) => el.open), false);
    assert.deepEqual((await ids(`${col("done")} .b-list > .b-card`)).sort(), ["E-1", "T-10"], "this week is open, finished projects included");
    assert.equal(await page.locator('[data-task="E-2"], [data-task="E-3"]').count(), 0);
    assert.match(await page.locator(`${col("done")} [data-task="T-10"]`).innerText(), /登録なし/);
    assert.doesNotMatch(await page.locator(`${col("done")} .b-fold`).first().evaluate((el) => el.textContent), /登録なし/);
    assert.deepEqual(await page.locator(`${col("done")} .b-fold`).evaluateAll((els) => els.map((el) => el.querySelectorAll(".b-card").length)), [2, 1]);
    assert.deepEqual(await ids(".b-backlog .b-row"), ["T-8", "T-5"]);

    // A fold stays open after the board is drawn again
    await page.locator(".b-backlog summary").click();
    await page.locator('[data-board-pick="T-8"]').click();
    await page.locator(`${col("next")} [data-task="T-8"]`).waitFor();
    assert.deepEqual(sent.pop(), { path: "/api/task", action: "update", id: "T-8", fields: { next_up: true } });
    assert.equal(await page.locator(".b-backlog details").evaluate((el) => el.open), true);
    assert.equal(await page.locator("#drawer.open").count(), 0, "picking does not open the details");

    const drag = async (id, to) => {
      await page.locator(`.b-card[data-task="${id}"]`).scrollIntoViewIfNeeded();
      const a = await page.locator(`.b-card[data-task="${id}"] .task-top`).first().boundingBox(), b = await page.locator(`[data-col="${to}"] .b-head`).boundingBox();
      await page.mouse.move(a.x + a.width / 2, a.y + 4); await page.mouse.down();
      await page.mouse.move(b.x + 60, b.y + 12, { steps: 8 }); await page.mouse.up();
      await page.waitForTimeout(450);
    };
    await drag("T-7", "backlog");
    assert.deepEqual(sent.pop().fields, { next_up: false });
    assert.ok((await ids(".b-backlog .b-row")).includes("T-7"));
    await drag("T-2", "next");
    const last = sent.pop(); assert.equal(last.path, "/api/status"); assert.equal(last.status, "todo"); assert.equal(last.next_up, true);
    await drag("T-6", "backlog");
    assert.equal(sent.length, 0, "a task due soon stays");
    assert.ok((await ids(`${col("next")} .b-card`)).includes("T-6"));

    // Five picks at most
    list = [...tasks(), ...Array.from({ length: 5 }, (_, i) => ({ id: `P-${i}`, title: `Pick ${i}`, status: "todo", next_up: true }))].map((t) => t.id === "T-7" ? { ...t, next_up: undefined } : t);
    await page.reload(); await page.locator('[data-board-pick="T-8"]').click();
    await page.waitForTimeout(200);
    assert.equal(sent.length, 0, "a sixth pick is refused");
    assert.equal(await page.locator(`${col("next")} .b-list > .b-card`).count(), 5);
    assert.equal(await page.locator(`${col("next")} .b-fold .b-card`).count(), 1, "the rest is folded, not lost");
    if (shots) await page.screenshot({ path: `${shots}/board-test.png`, fullPage: true });
    // Remembering the last destination must not override a single active filter.
    await page.evaluate(() => localStorage.setItem("focus-add-proj", "misc"));
    await page.locator("#filters [data-chat-pick]").press("Enter");
    await page.locator('#filters [data-proj="T"]').press("Enter");
    await page.keyboard.press("Escape");
    const destination = page.locator("dialog[open] select[name=project]");
    await page.evaluate(() => {
      (D.daily ||= {})[iso(VDAY())] = { blocks: [{ start: "10:00", end: "11:00", title: "Planning" }] };
      linkBlock(0);
    });
    assert.equal(await destination.inputValue(), "T", "link a new task from the schedule");
    await page.keyboard.press("Escape");
    await destination.waitFor({ state: "detached" });
    await page.keyboard.press("n");
    assert.equal(await destination.inputValue(), "T");
    await page.locator('dialog[open] input[name="title"]').fill("Filtered task");
    await page.locator("dialog[open] button[value=ok]").click();
    await page.waitForFunction(() => BY_ID["T-14"] && localStorage.getItem("focus-add-proj") === "T");
    assert.equal(sent.at(-1)?.project, "T");
    await page.evaluate(() => { void taskDlg(null, { project: "misc" }); });
    assert.equal(await destination.inputValue(), "misc", "an explicit suggestion wins");
    await page.keyboard.press("Escape");
    assert.deepEqual(await page.evaluate(() => {
      const active = PROJECTS.filter(p => p.status !== "done");
      const defaults = [taskAddProject(active, "E")];
      state.proj.add("misc");
      defaults.push(taskAddProject(active));
      state.proj.clear();
      defaults.push(taskAddProject(active));
      localStorage.setItem("focus-add-proj", "E");
      defaults.push(taskAddProject(active), taskAddProject(active.filter(p => p.id !== "misc")));
      return defaults;
    }), ["T", "T", "T", "misc", "T"], "ended suggestions, multiple filters and stale preferences");
    assert.deepEqual(errors, []);
    console.log("Passed board columns, folds, backlog, picking, dragging and the limit");
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
