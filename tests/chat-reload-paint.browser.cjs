// Run with code-viewer-server.py. History that loads after the first paint must reach the screen.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const history = [{ role: "user", text: "Only a request" }];
    await page.route(u => u.pathname === "/api/chat", r => r.fulfill({ json: {
      agents: [{ id: "claude", label: "Claude Code", ok: true, models: [], modes: [] }], cli: true,
      sessions: [{ id: "demo", title: "Demo", agent: "claude" }], history,
    } }));
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/chat?session=demo");
    const request = page.locator(".chat-log .chat-msg.user").getByText("Only a request");
    await request.waitFor();
    for (let i = 0; i < 3; i++) {
      await page.reload();
      await request.waitFor();
      assert.equal(await page.locator(".chat-log .chat-empty").count(), 0);
    }
    // After a full render, a soft repaint must also show a row that changed while the row count stayed the same.
    await page.evaluate(() => {
      CH.panes[0].msgs.push({ role: "assistant", text: "Before" });
      render(false);
      CH.panes[0].msgs[1] = { role: "assistant", text: "After" };
      chatPaintSoft();
    });
    await page.locator(".chat-log .chat-md").getByText("After").waitFor();
    // Unchanged rows keep their elements, so nothing flickers or closes.
    assert.equal(await page.evaluate(() => {
      render(false);
      const row = document.querySelector(".chat-log").children[0];
      CH.panes[0].msgs[1] = { role: "assistant", text: "Again" };
      chatPaintSoft();
      return row.isConnected && document.querySelector(".chat-log").innerText.includes("Again");
    }), true);
    assert.deepEqual(errors, []);
    console.log("Chat reload paint passed");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
