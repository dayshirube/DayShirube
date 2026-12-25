// node tests/backlog-review.browser.cjs <playwright-core> <headless shell or -> [origin]
// Suggestions for old backlog tasks: the button, the dialog, the limit of the next column, applying and asking.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
const tasks = [
  ...["T-1", "T-2", "T-3"].map((id) => ({ id, title: `Old <b>${id}</b>`, status: "todo" })),
  ...["P-1", "P-2", "P-3", "P-4"].map((id) => ({ id, title: id, status: "todo", next_up: true })),
];
let review = { old: 0, items: [
  { id: "T-1", action: "next", why: "Ready <i>now</i>", next_action: "Write the first test" },
  { id: "T-2", action: "split", why: "Too big", parts: [{ title: "Part A", next_action: "a" }, { title: "Part B", next_action: "b" }] },
  { id: "T-3", action: "drop", why: "Covered elsewhere" },
] };

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors = []; page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => { if (window !== top) return; localStorage.setItem("focus-tour-off", "1"); localStorage.setItem("focus-edit", "on"); });
    const sent = [];
    await page.route((url) => url.pathname.endsWith("/data.js"), async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, body: await res.text() + `;Object.assign(window.TASK_DATA, ${JSON.stringify({ projects: [{ id: "T", name: "Test", status: "active", tasks }], backlog_review: review })});` });
    });
    await page.route((url) => url.pathname === "/api/task", async (route) => {
      sent.push(route.request().postDataJSON());
      review = { old: 2, items: [] };
      const data = await page.evaluate(() => JSON.parse(JSON.stringify(window.TASK_DATA)));
      return route.fulfill({ json: { result: { id: "3件", done: ["T-1", "T-2", "T-3"], undo: "u" }, data: { ...data, backlog_review: review } } });
    });
    await page.goto(`${process.argv[4] || "http://127.0.0.1:8976"}/#/board`);
    await page.locator("[data-groom-open]").click();
    const dlg = page.locator("dialog.ot-dlg"), row = (id) => dlg.locator(`[data-groom-id="${id}"]`);
    await dlg.waitFor();
    if (process.env.BOARD_SHOTS) await page.screenshot({ path: `${process.env.BOARD_SHOTS}/groom.png` });
    assert.match(await row("T-1").innerText(), /Old <b>T-1<\/b>[^]*Ready <i>now<\/i>[^]*Write the first test/);
    assert.match(await row("T-2").innerText(), /Part A[^]*Part B/);
    const choose = async (id, name) => {
      await row(id).locator(".ds-pick-btn").click();
      await row(id).getByRole("option", { name }).or(page.locator(".ds-pick-menu:visible, .ds-pick-pop:visible").getByText(name, { exact: false })).first().click();
    };
    // Only one place is left in the next column: the dialog stays, with its choices.
    await choose("T-3", "次にやる");
    await dlg.locator('button[value="ok"]').click();
    await page.waitForTimeout(200);
    assert.equal(await dlg.count(), 1); assert.deepEqual(sent, []);
    await choose("T-3", "残す");
    await dlg.locator('button[value="ok"]').click();
    await dlg.waitFor({ state: "detached" });
    assert.equal(sent[0].action, "backlog");
    assert.deepEqual(sent[0].items, [{ id: "T-1", action: "next" }, { id: "T-2", action: "split" }, { id: "T-3", action: "keep" }]);

    // With no suggestions, the same place asks for them.
    await page.evaluate(() => { window.asked = []; chatOpenNew = (o, text) => window.asked.push(text); });
    await page.locator("[data-groom-ask]").click();
    assert.match((await page.evaluate(() => window.asked))[0], /tasks\.py backlog/);
    assert.equal(await page.locator("[data-groom-open]").count(), 0);
    assert.deepEqual(errors, []);
    console.log("backlog-review: ok");
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
