// Run with code-viewer-server.py. Copies a whole reply and puts a sent message back in the input.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: "reduce" });
    const origin = process.argv[4] || "http://127.0.0.1:8976";
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const history = [
      { role: "user", text: "来週やることをまとめて" },
      { role: "assistant", text: "## まとめ\n\n- 見積の再提出\n\n```bridge-worklog\n- 作業\n```" },
      { role: "user", text: "田中さんへの催促も" },
      { role: "assistant", text: "了解です。" },
    ];
    await page.route(u => u.pathname === "/api/chat", r => r.fulfill({ json: {
      agents: [{ id: "claude", label: "Claude Code", ok: true, models: [], modes: [] }], cli: true,
      sessions: [{ id: "demo", title: "来週の準備", agent: "claude" }], history,
    } }));
    await page.goto(origin + "/#/chat?session=demo");
    await page.locator(".chat-msg.user").first().waitFor();

    // A reply is copied as Markdown, without the work log block.
    const reply = page.locator(".chat-msg.ai").first();
    await reply.hover();
    await reply.getByRole("button", { name: "返事をコピー" }).click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "## まとめ\n\n- 見積の再提出");

    // A sent message goes back to the input; text already there is replaced only after asking.
    const input = page.locator(".chat-input").first();
    const sent = page.locator(".chat-msg.user").nth(1);
    await sent.hover();
    await sent.getByRole("button", { name: "直して送る" }).click();
    assert.equal(await input.inputValue(), "田中さんへの催促も");
    assert.equal(await input.evaluate(el => document.activeElement === el), true);
    await input.fill("書きかけ");
    await sent.hover();
    await sent.getByRole("button", { name: "直して送る" }).click();
    await page.locator("dialog[open]").getByRole("button", { name: /キャンセル|やめる/ }).click();
    assert.equal(await input.inputValue(), "書きかけ");

    await sent.hover();
    await sent.getByRole("button", { name: "コピー", exact: true }).click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "田中さんへの催促も");
    assert.deepEqual(errors, []);
    console.log("Chat reply actions passed");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
