// node tests/task-age.browser.cjs <playwright-core> <headless shell or -> [origin]
// Days in progress on the board, compared with how long finished tasks took, and the question to AI.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors = []; page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => { if (window !== top) return; localStorage.setItem("focus-tour-off", "1"); localStorage.setItem("focus-edit", "on"); });
    let finished = 0;
    await page.route((url) => url.pathname.endsWith("/data.js"), async (route) => {
      const res = await route.fetch();
      // The dates are worked out in the page, in working days back from its own today (or the Friday before a weekend).
      await route.fulfill({ response: res, body: await res.text() + `;(() => {
        const back = (n) => { const d = new Date(); d.setHours(12); while (!(d.getDay() % 6)) d.setDate(d.getDate() - 1); while (n > 0) { d.setDate(d.getDate() - 1); if (d.getDay() % 6) n--; } return d.toLocaleDateString("sv"); };
        const go = "[ボード] 未着手 → 進行中", today = back(0);
        const doing = (id, log, more) => ({ id, title: id, status: "doing", last_touched: today, log, ...more });
        window.TASK_DATA.profile = { ...window.TASK_DATA.profile, holidays: [] };
        window.TASK_DATA.projects = [{ id: "T", name: "Test", status: "active", tasks: [
          doing("T-1", [{ date: back(20), note: "added" }, { date: back(2), note: go }], { next_action: "Call" }),
          doing("T-2", [{ date: back(9), note: "[作業] 作業開始（未着手 → 進行中）" }, { date: back(5), note: "[ボード] 進行中 → 待ち" }, { date: back(1), note: "[ボード] 待ち → 進行中" }]),
          doing("T-3", [{ date: back(9), note: go }, { date: back(6), note: "[ボード] 進行中 → 未着手" }, { date: back(1), note: go }, { date: back(0), note: "memo: 進行中 → 未着手 was wrong" }]),
          doing("T-4", ["plain text", { date: back(7), note: "added" }]),
          doing("T-5", [{ date: back(30), note: go }], { kind: "long-term" }),
          doing("T-6", []),
          ...Array.from({ length: ${finished} }, (_, i) => ({ id: "D-" + i, title: "Done", status: "done", last_touched: back(10), log: [{ date: back(i < 17 ? 18 : 40), note: go }, { date: back(10), note: "[ボード] 進行中 → 完了" }] })),
        ] }];
      })();` });
    });
    await page.goto(`${process.argv[4] || "http://127.0.0.1:8976"}/#/board`);
    await page.locator('.b-card[data-task="T-1"]').waitFor();
    const ages = () => page.evaluate(() => Object.fromEntries(TASKS.filter((t) => t.status === "doing").map((t) => { const a = taskAge(t); return [t.id, a && [a.days, a.exact, a.long]]; })));
    assert.deepEqual(await ages(), { "T-1": [3, true, false], "T-2": [10, true, true], "T-3": [2, true, false], "T-4": [8, false, true], "T-5": [31, true, false], "T-6": null });
    const badge = (id) => page.locator(`.b-card[data-task="${id}"] .badge`).filter({ hasText: /日目/ });
    assert.equal(await badge("T-1").innerText(), "3日目");
    assert.equal(await badge("T-1").evaluate((el) => el.tagName), "SPAN");
    assert.equal(await badge("T-6").count(), 0);
    assert.match(await badge("T-4").getAttribute("title"), /最初の記録/);

    // The question names the task and does not open its details.
    await page.evaluate(() => { window.asked = []; chatOpenNew = (o, text, title) => window.asked.push({ o, text, title }); });
    await badge("T-2").click();
    await page.locator(".b-age-line").click();
    const [one, all] = await page.evaluate(() => window.asked);
    assert.equal(one.o.proj, "T"); assert.match(one.title, /T-2/); assert.match(one.text, /T-2「T-2」 10日目/); assert.doesNotMatch(one.text, /T-4/);
    assert.ok(all.text.indexOf("T-2") < all.text.indexOf("T-4"), "the oldest comes first"); assert.doesNotMatch(all.text, /T-1|T-5/);
    assert.equal(await page.locator("#drawer.open").count(), 0);

    // With enough finished tasks, "usual" is what 85% of them stayed within: 9 days here.
    finished = 20;
    await page.reload(); await page.locator('.b-card[data-task="T-1"]').waitFor();
    assert.equal(await page.evaluate(() => usualDays()), 9);
    assert.equal(await page.locator(".b-age-line").count(), 0, "one task needs no line of its own");
    assert.equal(await badge("T-2").evaluate((el) => el.tagName), "BUTTON");
    assert.deepEqual(errors, []);
    console.log("task-age: ok");
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
