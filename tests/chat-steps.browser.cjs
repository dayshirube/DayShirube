// Run with code-viewer-server.py. The optional output path captures the guide example.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", e => { errors.push(e.message); console.error(e.message); });
    const user = { role: "user", text: "今週の議事録から、来週やることをまとめて" };
    const labels = ["今週の議事録を探す", "決定事項と未対応の依頼を拾う", "担当者と期限を照合する", "来週のアクションリストを作る"];
    const steps = n => labels.map((label, i) => ({ label, state: i < n ? "completed" : i === n ? "in_progress" : "pending" }));
    let history = [user];
    await page.route(u => u.pathname === "/api/chat", r => r.fulfill({json:{
      agents: [{id:"claude", label:"Claude Code", ok:true, models:[], modes:[]}], cli:true,
      sessions: [{id:"demo", title:"来週の準備", agent:"claude"}], history,
    }}));
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/chat?session=demo");
    await page.locator(".chat-msg.user").first().waitFor();
    const apply = (...events) => page.evaluate(events => chatApply(CH.runs.demo, {events}), events);
    await page.evaluate(() => {
      const pane = CH.panes[0];
      CH.runs.demo = { job:"demo", sid:pane.cur, agent:"claude", msgs:pane.msgs, started:Date.now()-42000 };
      render(false);
    });
    const card = page.locator(".chat-log .chat-steps");
    assert.equal(await card.count(), 0);
    await apply({k:"tool",name:"Read",text:"議事録"}, {k:"steps",steps:steps(0)});
    await card.locator(".current").waitFor();
    assert.equal(await card.evaluate(el => el.previousElementSibling.matches(".chat-msg.user")), true);
    await card.locator("summary").click();
    await apply({k:"steps",steps:steps(1)});
    assert.equal(await card.locator("details[open]").count(), 0);
    await card.locator("summary").press("Enter");
    await apply({k:"steps",steps:steps(2)});
    await card.locator(".current").waitFor();
    assert.equal(await card.locator(".finished").count(), 2);
    assert.equal(await page.locator(".cs-running").textContent(), labels[2]);
    await page.mouse.move(0, 0);
    if (process.argv[5]) await card.screenshot({path:process.argv[5]});
    if (process.argv[6]) await page.locator(".chat-main").first().screenshot({path:process.argv[6]});
    await page.locator(".chat-status [data-ct-open=progress]").click();
    await page.locator(".ct-body .chat-steps .current").waitFor();
    await page.locator("[data-ct-close]").click();
    await page.locator(".ct-panel").waitFor({state:"detached"});
    await page.evaluate(() => document.documentElement.dataset.theme = "dark");
    await page.setViewportSize({width: 920, height: 820});
    await page.mouse.move(890, 380);
    if (process.argv[7]) await card.screenshot({path:process.argv[7]});
    await apply({k:"steps", steps:[...steps(3), { label:"<img src=x>".repeat(12), state:"pending" }]});
    assert.equal(await card.locator("img").count(), 0);
    assert.ok(await card.evaluate(el => { el.style.width = "270px"; return el.scrollWidth <= el.clientWidth; }));
    const fallback = "【ToDo】\n- [x] 調査\n- [>] 確認";
    await apply({k:"delta", id:"fallback", text:fallback.slice(0, -2)});
    assert.equal(await card.locator(".finished").count(), 3);
    assert.equal(await page.locator(".chat-md").count(), 0);
    await apply({k:"text", id:"fallback", text:fallback});
    await card.locator(".current").getByText("確認").waitFor();
    // Two current steps from a provider: only the first one is shown as current.
    await apply({k:"steps",steps:[...steps(2).slice(0, 3), { label: labels[3], state: "in_progress" }]});
    assert.equal(await card.locator(".current").count(), 1);
    // A step finishing animates only that row and its pip.
    await apply({k:"steps",steps:steps(3)});
    assert.equal(await card.locator("li.just-done").count(), 1);
    assert.equal(await card.locator(".cs-track i.just-filled").count(), 1);
    await apply({k:"steps",steps:steps(4)});
    await card.getByText("4件 完了").waitFor();
    assert.equal(await card.locator(".current").count(), 0);
    assert.equal(await card.evaluate(el => el.classList.contains("just-complete")), true);
    assert.equal(await card.locator("details[open]").count(), 1, "a finished plan stays open for a moment");
    history = [user, {role:"steps", steps:steps(0)}, {role:"steps", steps:steps(4)},
      {role:"user",text:"残りも"}, {role:"steps", steps:steps(1)},
      {role:"user",text:"続きも確認して"}, {role:"assistant",text:"【ToDo】\n- [x] 調査\n- [>] 確認"},
      {role:"assistant",text:"- [ ] そのまま表示"}];
    await page.reload();
    await card.nth(2).waitFor();
    assert.equal(await card.count(), 3);
    assert.equal(await card.first().locator("details[open]").count(), 0);
    const stopped = card.nth(1);
    assert.equal(await stopped.evaluate(el => el.classList.contains("stopped")), true);
    assert.equal(await stopped.locator("details[open]").count(), 1);
    assert.equal(await stopped.locator("li.halted").count(), 1);
    await stopped.getByText("途中で終了 1/4").waitFor();
    if (process.argv[8]) await stopped.screenshot({path:process.argv[8]});
    assert.equal(await card.nth(2).locator(".current").count(), 0);
    assert.equal(await card.nth(2).locator(".finished").count(), 1);
    await page.locator(".chat-md").getByText("そのまま表示").waitFor();
    assert.deepEqual(errors, []);
    console.log("Chat steps passed");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
