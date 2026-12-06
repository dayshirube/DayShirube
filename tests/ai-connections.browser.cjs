// 設定 → AI の「AI とのつながり」: カード・Codex と Claude Code の接続の追加・名前の変更・外す・接続の引き出し
// node tests/ai-connections.browser.cjs <playwright-core> - http://127.0.0.1:8976
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

async function run() {
  const origin = process.argv[4] || "http://127.0.0.1:8976";
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const id = "codex-" + "a".repeat(32), cid = "claude-" + "b".repeat(32), aid = "antigravity-" + "c".repeat(32);
    let accounts = [], claudeAccounts = [], agyAccounts = [];
    const posts = [];
    await page.route((u) => u.pathname === "/api/settings", async (route) => {
      const r = await route.fetch(); const j = await r.json();
      const c = j.ai?.agents?.find((x) => x.id === "codex"); if (c) { c.ok = true; c.accounts = accounts; }
      const cl = j.ai?.agents?.find((x) => x.id === "claude"); if (cl) { cl.ok = true; cl.accounts = claudeAccounts; }
      const agy = j.ai?.agents?.find((x) => x.id === "antigravity"); if (agy) { agy.ok = true; agy.accounts = agyAccounts; }
      return route.fulfill({ response: r, json: j });
    });
    await page.route((u) => u.pathname === "/api/agent-setup", (route) => {
      const req = route.request();
      if (req.method() === "POST") {
        const body = req.postDataJSON(); posts.push(body);
        if (body.action === "add-claude") { claudeAccounts = [{ id: cid, name: body.name, login: false }]; return route.fulfill({ json: { id: cid, name: body.name } }); }
        if (body.action === "remove-claude") { claudeAccounts = []; return route.fulfill({ json: { ok: true } }); }
        if (body.action === "add-antigravity") {
          assert.equal(body.project, "work-cloud");
          agyAccounts = [{ id: aid, name: body.name, login: false }];
          return route.fulfill({ json: { id: aid, name: body.name } });
        }
        if (body.action === "rename-antigravity") { agyAccounts[0].name = body.name; return route.fulfill({ json: { ok: true } }); }
        if (body.action === "remove-antigravity") { agyAccounts = []; return route.fulfill({ json: { ok: true } }); }
        if (body.action === "add-codex") { accounts = [{ id, name: body.name, login: false }]; return route.fulfill({ json: { id, name: body.name } }); }
        if (body.action === "rename-codex") { accounts[0].name = body.name; return route.fulfill({ json: { id, name: body.name } }); }
        if (body.action === "remove-codex") { accounts = []; return route.fulfill({ json: { ok: true } }); }
      }
      const agent = new URL(req.url()).searchParams.get("agent");
      if (agent === aid) return route.fulfill({ json: { agent, name: `Antigravity（${agyAccounts[0].name}）`, account: agyAccounts[0].name,
        account_provider: "antigravity", path: "/test/agy", login: "未ログイン", state_dir: "/test/agy-account",
        login_cmd: "env CLOUDSDK_CONFIG=/test/agy-account gcloud auth application-default login --project work-cloud", doc: "docs/agents.md" } });
      if (agent === cid) return route.fulfill({ json: { agent, name: `Claude Code（${claudeAccounts[0].name}）`, account: claudeAccounts[0].name, path: "/test/claude",
        login: "未ログイン", login_cmd: "env CLAUDE_CONFIG_DIR=/test/acct claude auth login", doc: "docs/agents.md", state_dir: "/test/acct" } });
      if (agent === id) return route.fulfill({ json: { agent, name: `Codex（${accounts[0].name}）`, account: accounts[0].name, path: "/test/codex",
        login: "未ログイン", login_cmd: "env CODEX_HOME=/test codex login", doc: "docs/agents.md", state_dir: "/test/state" } });
      return route.fulfill({ json: { agent, path: "/test/" + agent, version: "1.0", login: "ログイン済み", login_cmd: agent + " login", doc: "docs/agents.md" } });
    });

    await page.goto(origin + "/#/settings?tab=ai");
    const cards = page.locator(".ai-conns .int-card");
    await cards.first().waitFor();
    assert.deepEqual(await cards.evaluateAll((xs) => xs.map((x) => x.dataset.int)), ["bridge-ai", "claude", "codex", "antigravity"]);
    assert.equal(await page.locator('[data-int="codex"] .ai-acct').count(), 1);
    assert.equal(await page.locator('[data-int="claude"] .ai-acct').count(), 1);

    // 追加 → 引き出しにログインのコマンド
    await page.locator('[data-ai-acct-add="codex"]').click();
    await page.locator("dialog.ask input").fill("仕事用");
    await page.locator("dialog.ask button[value=ok]").click();
    await page.locator("#drawer .d-title", { hasText: "Codex（仕事用）" }).waitFor();
    await page.locator("#drawer .conn-cmd code", { hasText: "env CODEX_HOME=/test codex login" }).waitFor();
    assert.equal(await page.locator('#drawer [data-agent-test="text"]').isDisabled(), true);
    await page.locator('[data-int="codex"] .ai-acct', { hasText: "仕事用" }).waitFor();
    assert.equal(await page.locator('[data-int="codex"] .ai-acct').count(), 2);

    // 名前を変える
    await page.locator("#drawer [data-ai-acct-rename]").click();
    await page.locator("dialog.ask input").fill("会社");
    await page.locator("dialog.ask button[value=ok]").click();
    await page.locator("#drawer .d-title", { hasText: "Codex（会社）" }).waitFor();

    // 外す（確認つき）
    await page.locator("#drawer [data-ai-acct-remove]").click();
    await page.locator("dialog.ask-ok .btn.danger").click();
    await page.waitForFunction(() => document.querySelectorAll('[data-int="codex"] .ai-acct').length === 1);
    assert.deepEqual(posts.map((x) => x.action), ["add-codex", "rename-codex", "remove-codex"]);

    // Claude Code の接続: 追加 → 設定フォルダ付きのログインのコマンド → 外す
    await page.locator('[data-ai-acct-add="claude"]').click();
    await page.locator("dialog.ask input").fill("個人");
    await page.locator("dialog.ask button[value=ok]").click();
    await page.locator("#drawer .d-title", { hasText: "Claude Code（個人）" }).waitFor();
    await page.locator("#drawer .conn-cmd code", { hasText: "CLAUDE_CONFIG_DIR=/test/acct" }).waitFor();
    await page.locator('[data-int="claude"] .ai-acct', { hasText: "個人" }).waitFor();
    await page.locator("#drawer [data-ai-acct-remove]").click();
    await page.locator("dialog.ask-ok .btn.danger").click();
    await page.waitForFunction(() => document.querySelectorAll('[data-int="claude"] .ai-acct').length === 1);
    assert.deepEqual(posts.slice(3).map((x) => x.action), ["add-claude", "remove-claude"]);

    // Antigravity の追加・設定フォルダ・名前変更・解除
    await page.locator('[data-ai-acct-add="antigravity"]').click();
    await page.locator("dialog.ask input").fill("Cloud 開発");
    await page.locator("dialog.ask button[value=ok]").click();
    await page.getByText("Google Cloud のプロジェクト ID", { exact: true }).waitFor();
    await page.locator("dialog.ask input").fill("work-cloud");
    await page.locator("dialog.ask button[value=ok]").click();
    await page.locator("#drawer .d-title", { hasText: "Antigravity（Cloud 開発）" }).waitFor();
    await page.locator("#drawer .conn-cmd code", { hasText: "gcloud auth application-default login --project work-cloud" }).waitFor();
    assert.equal(await page.locator('#drawer [data-agent-test="text"]').getAttribute("data-agent"), aid);
    assert.equal(await page.locator('#drawer [data-agent-test="text"]').isDisabled(), true);
    await page.locator("#drawer [data-ai-acct-rename]").click();
    await page.locator("dialog.ask input").fill("Cloud 本番");
    await page.locator("dialog.ask button[value=ok]").click();
    await page.locator("#drawer .d-title", { hasText: "Antigravity（Cloud 本番）" }).waitFor();
    await page.locator("#drawer [data-ai-acct-remove]").click();
    await page.locator("dialog.ask-ok .btn.danger").click();
    await page.waitForFunction(() => document.querySelectorAll('[data-int="antigravity"] .ai-acct').length === 1);
    assert.deepEqual(posts.slice(5).map((x) => x.action), ["add-antigravity", "rename-antigravity", "remove-antigravity"]);

    // 既定の接続の引き出し: 3段とテストのボタン
    await page.locator('[data-ai-conn="claude"]').click();
    await page.locator("#drawer .conn-step.ok").first().waitFor();
    assert.equal(await page.locator("#drawer .conn-step").count(), 3);
    assert.equal(await page.locator('#drawer [data-agent-test="text"]').isDisabled(), false);

    // AI エージェントタブには接続の操作を置かない
    await page.goto(origin + "/#/claude");
    await page.locator(".page-head").waitFor();
    assert.equal(await page.locator(".page-head [data-cl-setup]").count(), 0);

    assert.deepEqual(errors, []);
    console.log("AI とのつながり: カードの並び、Codex・Claude Code・Antigravity の接続操作、接続の3段、AI エージェントタブに接続の操作が無いことを確認");
  } finally {
    await browser.close();
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
