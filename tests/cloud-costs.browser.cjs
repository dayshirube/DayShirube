// node tests/cloud-costs.browser.cjs <playwright-core> <test Chromium or -> [screenshot dir]
// Runs the cloud operations pack on a temporary workspace with made-up data. No cloud is contacted.
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const launchChromium = require("./browser-launch.cjs");

async function availablePort() {
  const probe = net.createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

(async () => {
  const app = path.resolve(__dirname, ".."), shots = process.argv[4];
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "cloud-costs-test-"));
  const ws = path.join(temp, "workspace"), home = path.join(temp, "home"), bin = path.join(temp, "bin");
  let browser, server, log = "";
  try {
    fs.cpSync(path.join(app, "template/workspace"), ws, { recursive: true });
    fs.mkdirSync(home);
    fs.mkdirSync(bin);
    // Stand-ins that fail like a signed-out CLI, so the test can never reach a real account.
    for (const name of ["az", "gh"]) fs.writeFileSync(path.join(bin, name), "#!/bin/sh\necho 'Please run az login' >&2\nexit 1\n", { mode: 0o755 });
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({ installed_official: ["cloud-costs", "ai-sessions"], enabled: [], catalogs: [] }));
    const profile = path.join(ws, "data/profile.yaml");
    fs.writeFileSync(profile, fs.readFileSync(profile, "utf8").replace("pack_welcome: true", "pack_welcome: false"));
    const store = path.join(ws, "data/pack-store/cloud-costs.json");
    const port = await availablePort(), origin = `http://127.0.0.1:${port}`;
    const pythonLibs = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], { encoding: "utf8" }).trim();
    server = spawn("python3", [path.join(app, "tools/tasks.py"), "serve", String(port)], { cwd: ws, stdio: ["ignore", "ignore", "pipe"],
      env: { PATH: bin + path.delimiter + process.env.PATH, HOME: home, USERPROFILE: home, BRIDGE_HOME: ws, BRIDGE_AUTORELOAD: "0", PYTHONUTF8: "1", PYTHONUSERBASE: pythonLibs } });
    server.stderr.on("data", (chunk) => { log = (log + chunk).slice(-3000); });
    for (let i = 0; i < 120 && server.exitCode === null; i++) { try { const r = await fetch(origin + "/packs.js"); await r.text(); if (r.ok) break; } catch {} await delay(150); }

    browser = await launchChromium();
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", locale: "ja-JP" });
    context.setDefaultTimeout(10000);
    const page = await context.newPage(), errors = [];
    page.on("pageerror", (e) => errors.push(e.stack || e.message));
    page.on("console", (m) => { if (m.type() === "error" && !/404|Failed to load resource/.test(m.text())) errors.push(m.text()); });
    const ui = page.frameLocator('iframe[data-pack-frame="cloud-costs"]');
    const frame = () => page.frames().find((f) => f.url().includes("/pack-frame/cloud-costs/"));
    const group = (name) => ["運用概況", "構成", "リソース", "リリース"].includes(name) ? "運用" : ["費用", "利用量・構成案", "改善提案"].includes(name) ? "コスト" : "稼働・監視";
    const tab = async (name) => {
      const parent = ui.locator("#tabs [data-group]").filter({ hasText: new RegExp("^" + group(name) + "$") });
      if (await parent.getAttribute("aria-pressed") !== "true") await parent.click();
      await ui.getByRole("tab", { name, exact: true }).click();
      await delay(250);
    };
    const shot = async (name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, name + ".png"), fullPage: true }); } };
    const narrow = () => frame().evaluate(() => document.documentElement.scrollWidth - innerWidth);

    // Nothing is configured: explain, and contact nobody.
    await page.goto(origin + "/#/cloud-costs");
    await ui.getByText("見たいクラウドの環境を登録します").waitFor();
    await shot("00-start");
    assert.equal(fs.existsSync(path.join(ws, ".bridge/cloud-costs")), false);

    // The sample covers every tab.
    await ui.getByRole("button", { name: "見本を見る" }).click();
    await ui.getByText("架空の環境を表示しています。").waitFor();
    const expected = { 運用概況: "直近24時間の記録", 構成: "注文データベース", リソース: "対象グループ計", 費用: "今月の着地", "利用量・構成案": "検証環境を夜間に止める",
      監視: "HTTP トラフィック", 稼働状況: "外部からの応答", エラー分析: "直近24時間の HTTP 5xx", リリース: "実行履歴", 改善提案: "注文 API の 5xx を処理別に切り分ける" };
    let n = 1;
    for (const [name, text] of Object.entries(expected)) {
      await tab(name);
      await ui.getByText(text, { exact: false }).first().waitFor();
      await shot(String(n++).padStart(2, "0") + "-" + name);
    }
    // The budget warning and the landing card show the same month-end estimate.
    await tab("費用");
    const landing = (await ui.locator(".cc-big b").first().innerText()).trim();
    await tab("利用量・構成案");
    await ui.getByText("今月の見込み " + landing, { exact: false }).waitFor();
    // The shared fold chevron turns once when a fold opens (the pack must not turn it again).
    const fold = ui.locator(".cc-fold:not([open]) > summary").first();
    await fold.click();
    assert.deepEqual(await ui.locator(".cc-fold[open] > summary").first().evaluate((e) => { const c = getComputedStyle(e, "::before"); return [c.rotate, c.transform]; }), ["90deg", "none"]);
    await shot("05-fold-open");
    // Map modes: traffic, impact, history and the causes from the saved AI answer.
    await tab("構成");
    for (const [mode, text] of [["影響範囲", "が使えない場合"], ["障害履歴", "稼働率"], ["原因候補", "候補 1"]]) {
      await ui.locator(".arc-title").getByText(mode, { exact: true }).click();
      await ui.getByText(text, { exact: false }).first().waitFor();
      await shot("20-" + mode);
    }
    // Two environments side by side, then open the second one.
    await tab("運用概況");
    await ui.getByRole("button", { name: "環境を比較" }).click();
    await ui.locator(".cr-env").nth(1).waitFor();
    assert.equal(await ui.locator(".cr-env").count(), 2);
    await shot("21-compare");
    await ui.getByRole("button", { name: "検証の概況を開く" }).click();
    await ui.getByText("配信中のアプリはすべて正常です").waitFor();
    // A resource opens its daily and yearly charts.
    await tab("リソース");
    // Every cell stays under its heading, on one line, with the shared fold chevron beside the name.
    const columns = await frame().evaluate(() => {
      const left = (e) => Math.round(e.getBoundingClientRect().left), row = document.querySelector(".rs-item summary");
      return { head: [...document.querySelectorAll(".rs-columns > span")].map(left), cells: [...row.children].map(left),
        lines: new Set([...row.children].map((e) => { const r = e.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2 / 6); })).size };
    });
    assert.deepEqual(columns.cells, columns.head, "resource cells line up with their headings");
    assert.equal(columns.lines, 1, "a resource stays on one line");
    await ui.locator(".rs-item summary").first().click();
    await ui.locator(".rt-body").first().waitFor();
    await shot("22-resource");
    // Narrow screens do not scroll sideways.
    await page.setViewportSize({ width: 390, height: 844 });
    for (const name of Object.keys(expected)) { await tab(name); assert.ok(await narrow() <= 0, "sideways scroll: " + name); }
    await tab("リソース");
    await ui.locator(".rs-item").nth(3).scrollIntoViewIfNeeded();
    await shot("30-narrow-resource");
    await tab("運用概況");
    await shot("30-narrow");
    await page.setViewportSize({ width: 1280, height: 900 });
    assert.equal(fs.existsSync(store), false, "the sample is never saved");

    // A registered environment without sign-in: say so, keep the saved amounts, save edits.
    fs.mkdirSync(path.dirname(store), { recursive: true });
    const month = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 7);
    fs.writeFileSync(store, JSON.stringify({ v: 1, updated: month + "-01", fx: 150, azure: { subscription: "00000000-0000-0000-0000-000000000001" },
      envs: [{ id: "main", label: "<img src=x onerror=window.__xss=1>本番", rg: "demo-rg", apps: [{ name: "demo-api", title: "<b>API</b>" }] }],
      months: { [month]: { through: month + "-01", services: [{ env: "main", service: "Storage", yen: 120 }], daily: [{ date: month + "-01", main: 120, shared: 0 }] } },
      fixed: [{ id: "a", name: "Domain", cycle: "month", amount: 100, currency: "JPY", status: "active" }] }));
    await page.reload();
    await ui.getByText("Azure から取得できていません（権限・認証を確認）", { exact: false }).waitFor({ timeout: 20000 });
    await shot("40-signed-out");
    await tab("構成");
    await ui.getByText("つながりは未登録です", { exact: false }).waitFor();
    // Without declared parts, the map shows what the latest reading found.
    const parts = (rows) => frame().evaluate((r) => { CloudConfig.observe("main", r); return CloudConfig.layout("main").map((n) => n.id); }, rows);
    assert.deepEqual(await parts([]), ["user", "appa", "monitor"]);
    assert.deepEqual(await parts([{ kind: "Microsoft.Storage/storageAccounts" }, { kind: "Microsoft.KeyVault/vaults" }]), ["user", "appa", "keys", "kv", "monitor"]);
    await tab("費用");
    await ui.getByText("¥120").first().waitFor();
    await ui.getByText("Domain").click();
    const dialog = ui.locator(".ds-modal [role=dialog]").last();
    await dialog.getByLabel("金額").fill("300");
    await dialog.getByRole("button", { name: "保存" }).click();
    await ui.getByText("¥300").first().waitFor();
    assert.equal(JSON.parse(fs.readFileSync(store, "utf8")).fixed[0].amount, 300);
    await tab("改善提案");
    await ui.getByRole("button", { name: "状況・メモ" }).first().click();
    await dialog.getByLabel("判断理由", { exact: false }).fill("Check later");
    await dialog.getByRole("button", { name: "保存" }).click();
    await ui.getByText("Check later", { exact: false }).waitFor();
    assert.equal(Object.values(JSON.parse(fs.readFileSync(store, "utf8")).improvements.main)[0].note, "Check later");
    for (const name of ["リソース", "監視", "稼働状況", "エラー分析", "リリース", "利用量・構成案"]) await tab(name);
    assert.equal(await frame().evaluate(() => window.__xss), undefined);
    assert.deepEqual(errors, []);
    console.log("cloud-costs browser test passed");
  } catch (error) {
    console.error(error, "\nserver:", log);
    process.exitCode = 1;
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})();
