// Run against a fresh test workspace created with tools/setup.py.
// node tests/agent-navigation.browser.cjs <playwright-core> - http://127.0.0.1:8766
// Server: tests/code-viewer-server.py --chat-agents --starter-packs
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

async function run() {
  const origin = process.argv[4] || "http://127.0.0.1:8766";
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 870 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const tabs = [
      { id: "claude", label: "Claude Code", ok: true },
      { id: "codex", label: "Codex", ok: true },
      { id: "codex-api", label: "DayShirube AI", ok: false },
      { id: "antigravity", label: "Antigravity", ok: true },
    ];
    const skills = [{ path: "/example/SKILL.md", scope: "試験用", name: "見本", description: "試験用の手順です。" }];
    const skillDays = Object.fromEntries([[0, 1], [10, 2], [40, 4]].map(([offset, count]) => {
      const day = new Date();
      day.setDate(day.getDate() - offset);
      return [day.toLocaleDateString("sv-SE"), { example: count }];
    }));
    const sessions = [{ days: {}, skills: { example: 7 }, skill_days: skillDays }];
    let releaseToolbox;
    const toolboxResponse = new Promise(resolve => { releaseToolbox = resolve; });
    await page.route(url => url.pathname === "/api/claude", async route => {
      const query = new URL(route.request().url()).searchParams;
      const agent = query.get("agent");
      if (query.get("view") === "toolbox") await toolboxResponse;
      return route.fulfill({ json: { tabs, ...(agent ? { agent } : {}), sessions, skills, scopes: [] } });
    });

    await page.goto(origin + "/#/claude", { waitUntil: "domcontentloaded" });
    const nav = page.locator("#nav");
    const entry = nav.locator('[data-route="claude"]');
    async function openSidebar() {
      await page.mouse.move(650, 300);
      await page.mouse.move(2, 350);
    }
    const sections = page.locator(".sub-seg").getByRole("tab");
    async function assertAgentTabs() {
      const header = page.locator("#view .agent-head");
      await header.locator(".sub-seg").waitFor();
      assert.equal(await header.locator("h1").count(), 0);
      assert(await header.evaluate(h => h.getBoundingClientRect().left === h.querySelector(".sub-seg").getBoundingClientRect().left));
    }
    assert.deepEqual(await nav.locator("a[data-route]:not([hidden])").evaluateAll(items =>
      items.map(item => item.dataset.route)), ["chat", "guide", "today", "calendar", "board", "people", "browser", "memo", "retro", "pc", "claude", "packs"]);
    const packsEntry = nav.locator('[data-group="packs"] + [data-route="packs"]');
    assert.equal(await nav.locator('[data-group="packs"]').textContent(), "拡張");
    await page.locator("#navPacksLink").waitFor({ state: "hidden" });
    await openSidebar();
    await packsEntry.click();
    await page.getByRole("link", { name: "見つける", exact: true }).waitFor();
    await page.getByRole("searchbox", { name: "パックを検索" }).waitFor();
    await openSidebar();
    await nav.locator('[data-route="guide"]').click();
    await page.locator('[data-guide-visibility="hide"]').click();
    await page.locator('[data-guide-visibility="show"]').waitFor();
    assert.equal(await nav.locator('[data-route="guide"]').isHidden(), true);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator('[data-guide-visibility="show"]').waitFor();
    await openSidebar();
    await page.locator("#navEditBtn").click();
    await page.locator('[data-ne-route="guide"]').check();
    await nav.locator('[data-route="guide"]').waitFor();
    await page.keyboard.press("Escape");
    await openSidebar();
    await entry.click();
    await page.mouse.move(650, 300);
    await sections.first().waitFor();
    await assertAgentTabs();
    assert.deepEqual(await sections.allTextContents(), ["利用状況", "スキル", "ルール・設定", "記憶と操作履歴"]);
    await page.getByRole("button", { name: "Claude Code", exact: true }).waitFor();
    const agentButtons = page.locator("[data-cl-agent]");
    assert.deepEqual(await agentButtons.allTextContents(), ["Claude Code", "Codex", "Antigravity"]);
    await page.keyboard.press("x");
    await page.locator('[data-cl-agent="codex"].on').waitFor();
    const skillCount = page.locator(".cl-rank").filter({ hasText: "$example" }).locator(".cl-rank-v");
    for (const [days, count] of [[7, 1], [90, 7], [30, 3]]) {
      await page.locator(`[data-cl-range="${days}"]`).click();
      assert.equal(await skillCount.textContent(), `${count}回`);
    }

    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.getByRole("tab", { name: "スキル", exact: true }).press("Enter");
    await page.waitForURL("**/#/toolbox");
    const skillHead = page.locator('#view[data-route="toolbox"] .agent-head');
    await skillHead.waitFor({ state: "attached" });
    const animation = await skillHead.evaluate(el => getComputedStyle(el).animationName);
    releaseToolbox();
    assert.equal(animation, "none");
    await page.getByRole("button", { name: "見本の手順を読む" }).waitFor();
    await assertAgentTabs();
    assert.equal(await entry.getAttribute("href"), "#/toolbox");
    assert.ok(await entry.evaluate(el => el.classList.contains("active")));
    await page.getByRole("tab", { name: "ルール・設定", exact: true }).press("Enter");
    await page.waitForURL("**/#/toolbox-rules");
    await page.getByText("ルール・設定は見つかりませんでした").waitFor();
    await assertAgentTabs();
    await page.reload();
    assert.equal(await page.getByRole("tab", { name: "ルール・設定", exact: true }).getAttribute("aria-selected"), "true");

    await page.keyboard.press("t");
    await page.waitForURL("**/#/toolbox");
    await page.keyboard.press("?");
    assert.equal(await page.locator('#keysDlg [data-kb="t"] small').textContent(), "スキル");
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { name: "利用状況", exact: true }).press("Enter");
    await page.locator('[data-cl-agent="codex"].on').waitFor();

    await page.route(url => url.pathname === "/api/agent-setup", route => {
      const agent = new URL(route.request().url()).searchParams.get("agent");
      if (agent !== "claude") return route.fallback();
      return route.fulfill({ json: { agent, path: "/test/Claude Code/claude", login: "未ログイン（期限切れ）",
        login_cmd: "'/test/Claude Code/claude' auth login", doc: "docs/agents.md" } });
    });
    await page.getByRole("button", { name: "Claude Code", exact: true }).click();
    await page.locator('[data-cl-agent="claude"].on').waitFor();
    await page.goto(origin + "/#/settings?tab=ai", { waitUntil: "domcontentloaded" });
    await page.locator('[data-ai-conn="claude"]').click();
    await page.getByText("'/test/Claude Code/claude' auth login", { exact: true }).waitFor();
    await page.getByText("Claude Code の回答に含まれる事実は、使う前に元の資料などで確認してください。", { exact: true }).waitFor();
    assert.equal(await page.locator("#drawer input").count(), 0);
    const oldLogin = await page.request.post(origin + "/api/claude-login", {
      headers: { "X-Focus": "1" }, data: { action: "status" },
    });
    assert.equal(oldLogin.status(), 404);

    tabs.find(tab => tab.id === "codex-api").ok = true;
    await page.goto(origin + "/#/claude", { waitUntil: "domcontentloaded" });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "DayShirube AI", exact: true }).waitFor();
    assert.deepEqual(await agentButtons.allTextContents(), ["DayShirube AI", "Claude Code", "Codex", "Antigravity"]);
    assert.equal(await page.locator("[data-cl-agent].on").textContent(), "Claude Code");

    assert.deepEqual(errors, []);
    console.log("AI エージェント: 初期項目・使い方の表示切替・拡張グループのパックへの入口、タブ、従来URL、AI選択の復元、ショートカット、DayShirube AI の表示順と非表示を確認");
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
