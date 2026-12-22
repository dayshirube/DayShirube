// AI CLI updates: the panel with "Update all" and the badge in Settings → AI, the line and button in the connection drawer, and the bell notice.
// node tests/cli-updates.browser.cjs <playwright-core> - http://127.0.0.1:8976 [screenshot folder]
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

async function run() {
  const origin = process.argv[4] || "http://127.0.0.1:8976", shots = process.argv[5];
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(15000);
    const errors = [], posts = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const row = (agent, more) => ({ agent, version: "2.1.330", method: "self", app: null, can_update: true, latest: "2.1.353",
      newer: true, behind: true, required: false, minimum: "2.1.319", job: null, allowed: true, ...more });
    const rows = {
      claude: row("claude"),
      codex: row("codex", { version: "0.170.0", latest: "0.179.0", method: "app", app: "ChatGPT", minimum: null }),
      antigravity: row("antigravity", { version: "1.6.1", latest: null, newer: false, behind: false, minimum: null }),
    };
    let polls = 0, refuse = true, local = true, all = null, down = false;
    await page.route((u) => u.pathname === "/api/settings", async (route) => {
      const r = await route.fetch(), j = await r.json();
      for (const a of j.ai?.agents || []) if (rows[a.id]) a.ok = true;
      return route.fulfill({ response: r, json: j });
    });
    await page.route((u) => u.pathname === "/api/agent-setup", (route) => {
      const agent = new URL(route.request().url()).searchParams.get("agent");
      return route.fulfill({ json: { agent, path: "/test/" + agent, version: rows[agent].version, login: "ログイン済み",
        doc: "docs/agents.md", update: rows[agent], update_allowed: local } });
    });
    await page.route((u) => u.pathname === "/api/cli-updates", (route) => {
      const req = route.request();
      if (down) return route.fulfill({ status: 500, json: { error: "down" } });
      if (req.method() === "POST") {
        const body = req.postDataJSON(), { agent } = body;
        if (body.all) { posts.push("all"); return route.fulfill({ json: all() }); }
        posts.push(agent);
        if (refuse) { refuse = false; return route.fulfill({ status: 400, json: { error: "この AI のチャットが動いています。終わってから更新してください" } }); }
        rows[agent].job = agent === "codex" ? { state: "opened" } : { state: "running" }; polls = 0;
        return route.fulfill({ json: rows[agent] });
      }
      if (rows.claude.job?.state === "running" && ++polls > 1) {
        rows.claude = row("claude", { version: "2.1.353", newer: false, behind: false, job: { state: "done", from: "2.1.330", to: "2.1.353" } });
      }
      if (rows.antigravity.job?.state === "running") rows.antigravity.job = { state: "failed", error: "permission denied", command: "/test/agy update" };
      return route.fulfill({ json: rows });
    });
    await page.route((u) => u.pathname === "/api/notify-history", (route) => route.fulfill({ json: { unread: 1, through: 1, items: [
      { id: "x", kind: "cli-update", title: "Codex 0.170.0 → 0.179.0", link: "codex", created: Date.now() / 1000, seen: 0, seq: 1 }] } }));
    const shot = async (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });

    await page.goto(origin + "/#/settings?tab=ai");
    const badges = page.locator("[data-cli-update-badge]");
    await badges.first().waitFor();
    assert.equal(await badges.count(), 2);   // not Antigravity
    await shot("cli-settings");

    // Claude Code: refused while a chat runs, then updated
    const line = page.locator("#drawer [data-cli-update-line]"), button = line.locator("[data-cli-update]");
    await page.locator('[data-ai-conn="claude"]').click();
    await line.getByText("2.1.353").waitFor();
    await shot("cli-drawer");
    await button.click();
    await page.getByText("この AI のチャットが動いています").waitFor();
    assert.equal(await button.isDisabled(), false);
    await button.click();
    await line.getByText("CLI を更新しています…").waitFor();
    assert.equal(await button.count(), 0);
    await line.getByText("版 2.1.353 に更新しました").waitFor();
    await page.locator("#drawer .conn-step", { hasText: "版 2.1.353" }).first().waitFor();
    assert.equal(await badges.count(), 1);

    // Codex from the bell: the desktop app is opened
    await page.keyboard.press("Escape");
    await page.locator("#notifyBtn").evaluate((b) => b.click());   // the top bar slides away on this screen
    await page.locator("[data-notify-item]", { hasText: "Codex 0.170.0" }).click();
    await button.waitFor();
    assert.match(await button.innerText(), /ChatGPT を開いて更新/);
    await button.click();
    await line.getByText("ChatGPT を開きました").waitFor();

    // Antigravity: no public version, and a failure shows the reason and the command
    await page.keyboard.press("Escape");
    await page.locator('[data-ai-conn="antigravity"]').click();
    assert.match(await button.innerText(), /更新を確かめる/);
    await button.click();
    await line.getByText("permission denied").waitFor();
    await line.locator("code", { hasText: "/test/agy update" }).waitFor();
    await shot("cli-failed");

    // Too old for DayShirube; a phone sees the notice without the button
    await page.keyboard.press("Escape");
    local = false;
    rows.claude = row("claude", { version: "2.1.200", required: true });
    await page.locator('[data-ai-conn="claude"]').click();
    await line.getByText("2.1.319").waitFor();
    assert.equal(await button.count(), 0);
    await shot("cli-required");

    // The panel: every CLI with its version; "Update all" starts what is due and says why one had to wait
    local = true;
    Object.assign(rows, { claude: row("claude"), codex: row("codex", { version: "0.170.0", latest: "0.179.0" }),
      antigravity: row("antigravity", { version: "1.6.1", latest: null, newer: false, behind: false }) });
    down = true;
    await page.reload();
    const panel = page.locator("[data-cli-update-panel]"), updateAll = panel.locator("[data-cli-update-all]");
    const item = (agent) => panel.locator(`[data-cli-update-row="${agent}"]`);
    await panel.getByText("更新を確認できませんでした").waitFor();
    down = false;
    await panel.getByRole("button", { name: "再試行" }).click();
    await item("claude").getByText("版 2.1.330").waitFor();
    assert.equal(await panel.locator("[data-cli-update-row]").count(), 3);
    await panel.scrollIntoViewIfNeeded();
    await shot("cli-panel");
    all = () => {
      rows.claude.job = { state: "running" }; rows.antigravity.job = { state: "running" }; polls = 0;
      return { checked: true, started: ["claude", "antigravity"], refused: { codex: "この AI のチャットが動いています。終わってから更新してください" }, rows };
    };
    await updateAll.click();
    await item("claude").getByText("CLI を更新しています…").waitFor();
    await item("codex").getByText("この AI のチャットが動いています").waitFor();
    assert.equal(await updateAll.isDisabled(), true);
    await shot("cli-panel-running");
    await item("claude").getByText("版 2.1.353 に更新しました").waitFor();
    await item("antigravity").getByText("permission denied").waitFor();
    assert.equal(await updateAll.isDisabled(), false);
    assert.equal(await page.locator("#drawer.open").count(), 0);
    await shot("cli-panel-done");
    await page.setViewportSize({ width: 390, height: 844 });
    await panel.scrollIntoViewIfNeeded();
    assert.equal(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth), true);
    await shot("cli-panel-narrow");
    await page.setViewportSize({ width: 1280, height: 900 });

    // Nothing to update
    for (const agent of Object.keys(rows)) Object.assign(rows[agent], { newer: false, behind: false, job: null, latest: rows[agent].version });
    all = () => ({ checked: true, started: [], refused: {}, rows });
    await updateAll.click();
    await page.getByText("すべて最新の版です").waitFor();
    await shot("cli-panel-latest");

    // A phone sees the versions without the buttons
    for (const agent of Object.keys(rows)) rows[agent].allowed = false;
    await page.reload();
    await item("claude").getByText("最新の版です").waitFor();
    assert.equal(await panel.locator("button").count(), 0);

    assert.deepEqual(posts, ["claude", "claude", "codex", "antigravity", "all", "all"]);
    assert.deepEqual(errors, []);
    console.log("ok");
  } finally { await browser.close(); }
}
run().catch((e) => { console.error(e); process.exit(1); });
