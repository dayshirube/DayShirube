// tests/code-viewer-server.py --people --chat-agents. Each run uses a temporary workspace.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
const origin = process.argv[4] || "http://127.0.0.1:8976";

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", e => errors.push(e.stack || e.message));
    page.setDefaultTimeout(10000);
    await page.addInitScript(() => { localStorage.setItem("focus-tour-off", "1"); localStorage.setItem("focus-edit", "on"); });
    await page.goto(origin + "/#/people");
    const person = page.locator('.person-card[data-person="田中さん"]');
    const panel = page.locator("#drawerBody [data-followups]");
    const panelButton = op => panel.locator(`[data-follow="${op}"]`);
    const ok = () => page.locator('dialog[open] button[value="ok"]').click();
    const shot = async name => {
      if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/followup-" + name + ".png" });
    };
    await person.click();
    await panel.locator(".pf-tasks [data-open-task='WEB-1']").waitFor();
    assert.doesNotMatch(await panel.innerText(), /公開日の案/);
    await panelButton("add").click();
    await page.locator("dialog[open] textarea").fill("来期の予算枠は？");
    await ok();
    await panelButton("wait").waitFor();
    await page.reload();
    await person.click();
    await panelButton("wait").waitFor();
    await panel.locator("summary", { hasText: "過去の宿題" }).click();
    await panelButton("track").last().click();
    await panel.locator(".pf-row", { hasText: "相手の番" }).waitFor();
    // Simulate a suggestion from the assistant without starting an AI session.
    await page.evaluate(async () => {
      const j = await api("/api/people", { action: "followup", op: "propose", kind: "memory",
        who: "Tanaka", text: "年額も確認したい", source: "開発定例での発言" });
      if (JSON.stringify(j.data).includes("年額も確認したい")) throw Error("Memory in common payload");
    });
    const day = await page.evaluate(() => iso(addDays(TODAY, 2)));
    await page.goto(origin + "/?today=" + day + "#/today");
    await page.locator(".pf-today [data-person]", { hasText: "来期の予算枠" }).click();
    await panelButton("accept").waitFor();
    await shot("review");
    if (process.env.SHOTS) {
      await page.locator("#drawer").screenshot({ path: process.env.SHOTS + "/people-card-ja.png" });
      await page.evaluate(async () => {
        await api("/api/people", { action: "add", name: "Alex", role: "Manager" });
        const create = (op, kind, text) => api("/api/people", { action: "followup", who: "Alex", op, kind, text, source: "Web team meeting" });
        await create("add", "topic", "What is the budget for next quarter?");
        await create("add", "wait", "Confirm the budget limit");
        const j = await create("propose", "memory", "Show annual costs as well");
        apply(j.data, false);
        setUiLanguage("en");
        openPerson("Alex", true);
      });
      await panel.getByText("Add topic").waitFor();
      await panel.getByText("Show annual costs as well").waitFor();
      assert.equal(await panelButton("accept").innerText(), "Accept");
      await panel.screenshot({ path: process.env.SHOTS + "/people-card-en.png" });
      await page.evaluate(() => { setUiLanguage("ja"); openPerson("田中さん", true); });
      await panel.locator(".pf-row", { hasText: "年額" }).waitFor();
    }
    await panelButton("accept").click();
    await panel.locator("h4", { hasText: "AIの記憶" }).waitFor();
    const memory = panel.locator(".pf-row", { hasText: "年額" });
    await memory.locator("summary").click();
    assert.match(await memory.innerText(), /開発定例での発言/);
    await memory.locator("[data-follow=edit]").click();
    await page.locator("dialog[open] textarea").fill("月額と年額を並べる");
    await ok();
    await memory.getByText("月額と年額を並べる", { exact: true }).waitFor();
    await page.setViewportSize({ width: 390, height: 850 });
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await shot("narrow");
    await memory.locator("[data-follow=delete]").click();
    await ok();
    await memory.waitFor({ state: "detached" });
    await panelButton("wait").click();
    const question = panel.locator(".pf-row", { hasText: "来期の予算枠" });
    await question.getByText("相手の番").waitFor();
    await question.locator("[data-follow=done]").click();
    await panel.locator("summary", { hasText: "完了" }).click();
    await panelButton("reopen").click();
    await question.locator("[data-follow=done]").waitFor();
    await page.locator("[data-ppl-review]").click();
    await page.waitForFunction(() => CH.panes.some(p => (p.draft || "").includes("明言された希望")));
    assert.deepEqual(errors, []);
    console.log("people follow-up: ok");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
