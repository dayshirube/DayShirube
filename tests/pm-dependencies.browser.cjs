// node tests/pm-dependencies.browser.cjs <playwright-core> [chrome-headless-shell]
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { execFileSync, spawn } = require("node:child_process");
const choose = require("./ds-pick.cjs");
const launch = require("./browser-launch.cjs");
const { ownHome } = require("./own-home.cjs");

function day(offset) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return date.toLocaleDateString("sv-SE");
}

async function fixture(core, ws) {
  await fs.cp(path.join(core, "template/workspace"), ws, { recursive: true });
  const data = path.join(ws, "data");
  await fs.writeFile(path.join(data, "packs.yaml"), "installed_official: [pm]\n");
  await fs.writeFile(path.join(data, "ui.yaml"), "nav_hidden: [pm, team-ops]\n");
  await fs.writeFile(path.join(data, "projects/release.yaml"), `id: release
name: 公開準備
prefix: REL
status: active
tasks:
  - id: REL-1
    title: 利用者に公開する
    status: todo
    start: ${day(1)}
    due: ${day(3)}
  - id: REL-2
    title: 紹介記事を書く
    status: todo
    depends_on:
    - OPS-2
`);
  await fs.writeFile(path.join(data, "projects/ops.yaml"), `id: ops
name: 運用
prefix: OPS
status: active
tasks:
  - id: OPS-1
    title: 配布用環境を確認する
    status: doing
    due: ${day(4)}
  - id: OPS-2
    title: 素材を確認する
    status: doing
    due: ${day(2)}
`);

  const release = path.join(ws, "release");
  const wiki = path.join(release, "docs/wiki");
  const registered = path.join(ws, "release-link");
  await fs.mkdir(path.join(wiki, "設計"), { recursive: true });
  await fs.symlink(release, registered, "junction");
  await fs.writeFile(path.join(data, "folders.yaml"), JSON.stringify({
    folders: [{ path: registered, project: "release" }],
  }));
  await fs.writeFile(path.join(wiki, "README.md"), "# 公開準備の Wiki\n\n## ページ\n");
  await fs.writeFile(path.join(wiki, "設計/画面.md"), "# 画面の設計方針\n\nREL-1 と REL-2 を確認する。参照先 XYZ-9 は未登録。\n");
  await fs.writeFile(path.join(wiki, "公開.md"), "# 公開の手順\n\n公開前に動作を確認する。\n");
  return wiki;
}

async function checkWiki(page, origin, wiki) {
  await page.goto(origin + "/#/pm");
  await page.locator('[data-pm-view="wiki"]').click();
  const list = page.locator(".pm-wiki").filter({ hasText: "公開準備" });
  await list.getByRole("button", { name: /公開準備の Wiki/ }).waitFor();
  const design = list.getByRole("button", { name: /画面の設計方針/ });
  await list.getByRole("button", { name: /公開の手順/ }).waitFor();
  await design.click();
  const drawer = page.locator("#drawer.open");
  const links = drawer.locator(".md-body [data-task]");   // 資料の課題の番号は本体が押せる形にする（chat-inline.js）
  await links.last().waitFor();
  assert.deepEqual(await links.allTextContents(), ["REL-1", "REL-2"]);
  await links.filter({ hasText: "REL-2" }).click();
  await drawer.getByRole("heading", { name: "紹介記事を書く" }).waitFor();
  await drawer.getByRole("heading", { name: "この課題が出てくる Wiki" }).waitFor();
  await drawer.getByRole("link", { name: "画面の設計方針" }).waitFor();
  await page.locator("#drawerClose").click();

  await list.getByRole("button", { name: "ページ", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await choose(dialog, "template", "決定の記録");
  await dialog.locator("[name=title]").fill("公開方式の決定");
  await dialog.locator("[name=folder]").fill("決定");
  const saved = page.waitForResponse(r => r.url().endsWith("/api/pm") &&
    r.request().method() === "POST" && r.request().postDataJSON().action === "wiki_new");
  await dialog.getByRole("button", { name: "作る", exact: true }).click();
  const response = await saved;
  assert.ok(response.ok(), await response.text());
  await drawer.getByRole("heading", { name: "理由", exact: true }).waitFor();
  const created = await fs.readFile(path.join(wiki, "決定/公開方式の決定.md"), "utf8");
  assert.match(created, /^# 公開方式の決定\n[\s\S]*^## 理由$/m);
  const home = await fs.readFile(path.join(wiki, "README.md"), "utf8");
  assert.ok(home.includes("[公開方式の決定](決定/公開方式の決定.md)"));

  await page.reload();
  await list.getByRole("button", { name: /公開方式の決定/ }).waitFor();
}

async function run() {
  const core = path.resolve(__dirname, "..");
  const ws = await fs.mkdtemp(path.join(os.tmpdir(), "pm-dependencies-"));
  let browser, server;
  try {
    const wiki = await fixture(core, ws);
    const taskScript = path.join(__dirname, "pack-browser-server.py");
    const env = { ...ownHome(), BRIDGE_HOME: ws };
    const cleared = execFileSync("python3", [taskScript, "pm", "set", "REL-2", "depends_on="], { cwd: ws, env, encoding: "utf8" });
    assert.match(cleared, /前提課題 OPS-2 → なし/);
    assert.match(await fs.readFile(path.join(ws, "data/projects/release.yaml"), "utf8"), /depends_on: \[\]/);

    const probe = net.createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    const origin = "http://127.0.0.1:" + port;
    server = spawn("python3", [taskScript, "serve", String(port)], { cwd: ws, env, stdio: "ignore" });
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        const response = await fetch(origin + "/data.js");
        await response.arrayBuffer();
        if (response.ok) break;
      } catch {}
      if (server.exitCode !== null || attempt === 99) throw Error("試験サーバーが起動しませんでした");
      await new Promise(resolve => setTimeout(resolve, 100));
    }

    browser = await launch();
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(8000);
    await page.addInitScript(() => localStorage.setItem("focus-edit", "on"));
    await page.goto(origin + "/#/pm");
    const panel = page.locator(".pm-deps");
    await panel.getByRole("heading", { name: "前提課題と期限への影響" }).waitFor();
    assert.equal(await page.locator('#nav a[data-route="pm"]').isVisible(), false);
    await page.mouse.move(8, 150);
    await page.locator("#navEditBtn").click();
    const navEdit = page.locator("#navEditDlg");
    assert.equal(await navEdit.locator('[data-ne-route="team-ops"]').count(), 0);
    const navSaved = page.waitForResponse(r => r.url().endsWith("/api/ui") && r.request().method() === "POST");
    await navEdit.locator('[data-ne-route="claude"]').uncheck();
    const settings = await (await navSaved).json();
    assert.ok(settings.nav_hidden.includes("pm") && settings.nav_hidden.includes("team-ops"));
    await navEdit.getByRole("button", { name: "閉じる" }).click();
    await panel.getByRole("button", { name: "課題一覧を開く" }).click();
    await page.locator('.pm-issues [data-pm-open="REL-1"]').click();
    const detail = page.locator("#drawer .pm-dep-detail");
    const input = detail.locator('[data-pm-f="depends_on"]');
    const saved = page.waitForResponse(r => r.url().endsWith("/api/pm") && r.request().method() === "POST");
    await input.fill("ops-1, OPS-2, OPS-1");
    await input.press("Tab");
    assert.equal((await saved).status(), 200);
    await detail.locator('[data-pm-open="OPS-1"]').waitFor();
    assert.equal(await input.inputValue(), "OPS-1, OPS-2");
    await detail.locator('[data-pm-open="OPS-1"]').click();
    await detail.getByRole("heading", { name: "この課題の完了が必要な後続課題" }).waitFor();
    await detail.locator('[data-pm-open="REL-1"]').waitFor();

    for (const [id, depends_on] of [["OPS-2", ["REL-1"]], ["REL-2", ["REL-2"]], ["REL-2", ["NOTFOUND-1"]]]) {
      const response = await page.request.post(origin + "/api/pm", {
        headers: { "X-Focus": "1", Origin: origin },
        data: { action: "fields", id, fields: { depends_on } }
      });
      assert.equal(response.status(), 400);
    }

    await page.reload();
    await page.locator('[data-pm-view="dash"]').click();
    await panel.getByText("前提の期限がこの課題の期限より後").waitFor();
    await panel.getByText("前提の期限が開始予定より後").waitFor();
    await panel.getByRole("button", { name: /OPS-1/ }).click();
    const done = page.waitForResponse(r => r.url().endsWith("/api/status") && r.request().method() === "POST");
    await page.locator("#drawer [data-pm-status]").selectOption("done");
    assert.equal((await done).status(), 200);
    await panel.getByRole("button", { name: /OPS-1/ }).waitFor({ state: "detached" });
    await panel.getByRole("button", { name: /OPS-2/ }).waitFor();
    await page.locator("#drawerClose").click();
    const sent = [];
    page.on("request", request => {
      if (request.url().endsWith("/api/chat") && request.method() === "POST") sent.push(request);
    });
    await panel.getByRole("button", { name: "日程の調整をAIに相談" }).click();
    await page.locator("#screenChat .chat-input").waitFor();
    assert.ok(await panel.isVisible());
    const draft = await page.evaluate(() => chatTa().value);
    assert.deepEqual(await page.evaluate(() => ({session: CH.cur, project: CH.proj})), {session: null, project: ""});
    assert.match(draft, /REL-1[\s\S]*OPS-2[\s\S]*前提の期限が開始予定より後/);
    assert.doesNotMatch(draft, /OPS-1/);
    assert.deepEqual(sent, []);
    await checkWiki(page, origin, wiki);
    assert.deepEqual(errors, []);
    console.log("pm dependencies and Wiki: cross-project dependencies, schedule impact, chat draft, task links and Wiki page creation OK");
  } finally {
    await browser?.close();
    if (server && server.exitCode === null && server.signalCode === null) {
      const closed = once(server, "close");
      server.kill();
      await closed;
    }
    await fs.rm(ws, { recursive: true, force: true });
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
