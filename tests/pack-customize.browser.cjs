// node tests/pack-customize.browser.cjs <playwright-core> <試験専用 Chromium> [スクリーンショット先]
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const launch = require("./browser-launch.cjs");

function serverReady(origin) {
  return new Promise(resolve => {
    const request = http.get(origin + "/packs.js", response => {
      response.resume();
      response.once("end", () => resolve(response.statusCode === 200));
      response.once("error", () => resolve(false));
    });
    request.setTimeout(1000, () => request.destroy());
    request.once("error", () => resolve(false));
  });
}

(async () => {
  const repo = path.resolve(__dirname, "..");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pack-customize-"));
  const ws = path.join(root, "workspace");
  const home = path.join(root, "home");
  let server, browser;
  let logs = "";
  try {
    fs.mkdirSync(home);
    fs.cpSync(path.join(repo, "template/workspace"), ws, { recursive: true });
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), "installed_official: [reading-log]\ncatalogs: []\n");
    fs.appendFileSync(path.join(ws, "data/ui.yaml"), "\nlanguage: ja\n");
    const probe = net.createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    const origin = `http://127.0.0.1:${port}`;
    server = spawn("python3", [path.join(repo, "tests/pack-browser-server.py"), "serve", String(port)], {
      cwd: ws, env: { ...process.env, BRIDGE_HOME: ws, HOME: home, CODEX_HOME: path.join(home, ".codex") },
      stdio: ["ignore", "ignore", "pipe"],
    });
    server.stderr.on("data", chunk => { logs = (logs + chunk).slice(-6000); });
    for (let retries = 70; ; retries--) {
      if (await serverReady(origin)) break;
      if (!retries || server.exitCode !== null) throw new Error("試験サーバーを起動できません");
      await delay(100);
    }
    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1216, height: 850 }, colorScheme: "light" });
    page.setDefaultTimeout(20000);
    const chats = [];
    page.on("request", req => { if (req.method() === "POST" && req.url().endsWith("/api/chat")) chats.push(req.url()); });
    const response = await page.request.post(origin + "/api/reading-log", {
      data: { action: "add", revision: 0, title: "試験の本" }, headers: { "X-Focus": "1" },
    });
    assert.ok(response.ok(), await response.text());
    const book = (await response.json()).books[0];
    const nav = page.locator('#nav a[data-route="reading-log"]');
    const card = id => page.locator(`[data-pk-doc="${id}"]`);
    const dialog = page.getByRole("dialog");
    const menu = async (id, name) => {
      await card(id).locator(".pk-manage-menu summary").click();
      await card(id).getByRole("button", { name, exact: true }).click();
    };
    const returned = action => page.waitForResponse(r => r.url().endsWith("/api/pack-customize") && r.request().postDataJSON()?.action === action);
    await page.goto(origin + "/#/packs?tab=installed");
    await menu("reading-log", "値の派生を作る");
    await dialog.getByLabel("パックの名前", { exact: true }).fill("読書用の設定");
    await dialog.getByLabel("表示名", { exact: true }).fill("読みもの帳");
    await dialog.getByLabel("読書の机のタブ名").fill("今日の一冊");
    await dialog.getByLabel("最初に開くタブ").selectOption("shelf");
    await dialog.getByRole("button", { name: "今日の振り返りを上へ" }).click();
    const books = dialog.getByRole("group", { name: "読書の机の本の欄" });
    await books.getByRole("checkbox", { name: "積読の本" }).uncheck();
    if (process.argv[4]) {
      await page.setViewportSize({ width: 1216, height: 1390 });
      await dialog.locator(".pk-customize-fields").evaluate(scroller => { scroller.scrollTop = 0; });
      await dialog.screenshot({ path: path.join(process.argv[4], "pack-customize.png") });
    }
    const saved = returned("save");
    await dialog.getByRole("button", { name: "保存する", exact: true }).click();
    assert.ok((await saved).ok());
    const id = "my-reading-log";
    await card(id).locator("input[data-pack]").waitFor();
    assert.equal(await card(id).locator("input[data-pack]").isChecked(), false);
    await card(id).locator("input[data-pack]").check();
    await dialog.getByRole("button", { name: "入れる", exact: true }).click();
    await nav.getByText("読みもの帳", { exact: true }).waitFor();
    await page.goto(origin + "/#/reading-log");
    assert.equal(await page.locator('[data-rl-tab="shelf"]').getAttribute("aria-current"), "page");
    await page.getByRole("button", { name: "今日の一冊", exact: true }).click();
    await page.locator(".rl-desk-side").waitFor();
    assert.equal(await page.locator(".rl-desk-side > section:first-child").getAttribute("class"), "rl-panel rl-recall");
    assert.equal(await page.locator(".rl-desk-main .rl-queue").count(), 0);
    const reading = await page.request.get(origin + "/api/reading-log", { headers: { "X-Focus": "1" } });
    assert.ok(reading.ok(), await reading.text());
    assert.equal((await reading.json()).books[0].id, book.id);

    await page.goto(origin + "/#/packs?tab=installed");
    await menu(id, "変更した値を編集");
    await dialog.getByRole("group", { name: "読書の机の振り返り欄" }).getByRole("button", { name: "元の表示と順番に戻す" }).click();
    const changed = returned("save");
    await Promise.all([page.waitForEvent("load"), dialog.getByRole("button", { name: "保存する", exact: true }).click()]);
    assert.ok((await changed).ok());
    await card(id).locator("input[data-pack]").uncheck();
    await nav.getByText("読書記録", { exact: true }).waitFor();
    await page.goto(origin + "/#/reading-log");
    await page.locator(".rl-queue").waitFor();
    assert.equal(await page.locator('[data-rl-tab="desk"]').getAttribute("aria-current"), "page");
    assert.deepEqual(chats, []);
    console.log("OK: 値の派生の作成、表示名・初期タブ・表示項目と順序、編集と切り替え、読書記録の共有");
  } catch (error) {
    console.error(logs);
    throw error;
  } finally {
    await browser?.close();
    if (server?.exitCode === null) {
      server.kill();
      await once(server, "exit");
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
