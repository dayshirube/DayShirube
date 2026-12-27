// node tests/hello-pack.browser.cjs <playwright-core> - <hello のフォルダ> [画像の保存先]
// パックの作り方（見本。公式の置き場の hello）: 段ごとに動かす・コードが関数そのもの・保存の競合・AI への依頼・明暗とスマホ幅
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { once } = require("node:events");
const { spawn, execFileSync } = require("node:child_process");
const launch = require("./browser-launch.cjs");

const core = path.resolve(__dirname, "..");
const pack = path.resolve(process.argv[4]);
const shots = process.argv[5];

async function run() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "hello-pack-test-"));
  // A home of its own. With yours the server reads your whole AI chat history, and every save waits for it.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hello-pack-home-"));
  let server, browser;
  try {
    fs.cpSync(path.join(core, "template/workspace"), ws, { recursive: true });
    fs.cpSync(pack, path.join(ws, "packs/hello"), { recursive: true });
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({ enabled: ["hello"], installed_official: [] }));
    fs.writeFileSync(path.join(ws, "data/projects/release.yaml"), `id: release
name: 公開準備
prefix: REL
status: active
tasks:
  - id: REL-1
    title: 利用者に公開する
    status: doing
  - id: REL-2
    title: 紹介記事を書く
    status: todo
    due: 2026-12-20
  - id: REL-3
    title: 返事を待つ
    status: waiting
  - id: REL-4
    title: 終わったこと
    status: done
`);
    const store = path.join(ws, "data/pack-store/hello.json");
    const saved = () => { try { return JSON.parse(fs.readFileSync(store, "utf8")); } catch { return null; } };
    const until = async (pred, why) => { for (let i = 0; i < 400; i++) { if (pred(saved() || {})) return; await new Promise((d) => setTimeout(d, 50)); } assert.fail(why); };

    const probe = net.createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise((done) => probe.close(done));
    const origin = "http://127.0.0.1:" + port;
    const PYTHONUSERBASE = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], { encoding: "utf8" }).trim();
    server = spawn("python3", [path.join(core, "tools/tasks.py"), "serve", String(port)], { cwd: ws, stdio: "ignore",
      env: { ...process.env, BRIDGE_HOME: ws, HOME: home, USERPROFILE: home, PYTHONUSERBASE, CODEX_HOME: path.join(home, ".codex"), BRIDGE_AUTORELOAD: "0" } });
    for (let attempts = 0; ; attempts++) {
      try { const res = await fetch(origin + "/data.js"); await res.arrayBuffer(); if (res.ok) break; } catch {}
      if (attempts === 80 || server.exitCode !== null) throw Error("試験サーバーが起動しませんでした");
      await new Promise((done) => setTimeout(done, 100));
    }
    browser = await launch();
    // 単一プロセスの試験用ブラウザは2つ目のページを開けないので、1つのページで明暗と幅を切り替える
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: "ja-JP", timezoneId: "Asia/Tokyo", reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(20000);   // enough for a busy machine; a wait ends as soon as its condition holds
    const iframe = 'iframe[data-pack-frame="hello"]';
    await page.goto(origin + "/#/hello");
    const f = page.frameLocator(iframe);
    await f.locator(".hl-flow li").first().waitFor();
    assert.match(await f.locator("#step-start").innerText(), /pack new my-pack/);
    if (shots) await page.locator(iframe).screenshot({ path: path.join(shots, "start.png") });

    // ① 部品: 入力の枠で足す・コードは関数そのもの
    await f.getByRole("tab", { name: "① 部品" }).click();
    const parts = f.locator("#step-parts");
    assert.match(await parts.locator(".hl-code").innerText(), /^function demoParts\(el\) \{/);
    await parts.getByRole("button", { name: "1件を足す" }).click();
    await f.locator('.ds-modal [name="title"]').fill("試験の本");
    await f.locator('.ds-modal [name="pages"]').fill("120");
    await f.locator(".ds-modal").getByRole("button", { name: "足す" }).click();
    await parts.locator("[data-out]").filter({ hasText: "足した: 試験の本（120ページ・paper）" }).waitFor();
    await parts.locator('[data-v="week"]').click();
    assert.equal(await parts.locator("[data-out]").innerText(), "切り替え: week");

    // ② タスク
    await f.getByRole("tab", { name: "② タスクを読む" }).click();
    const tasks = f.locator("#step-tasks");
    await tasks.locator(".hl-tasks li").first().waitFor();
    assert.deepEqual(await tasks.locator(".ds-kpi b").allInnerTexts(), ["1", "1", "1"]);
    assert.match(await tasks.locator(".hl-tasks li").first().innerText(), /REL-1/);
    assert.equal(await tasks.locator(".hl-tasks li").count(), 3, "終わったタスクは出さない");

    // ③ 保存する: 開いた回数・足す・別の画面が先に書いたとき
    await f.getByRole("tab", { name: "③ 保存する" }).click();
    const st = f.locator("#step-store");
    await until((d) => d.visits === 1, "開いた回数を保存していません");
    await st.getByRole("button", { name: "メモを足す" }).click();
    await f.locator('.ds-modal [name="value"]').fill("見本を読む");
    await f.locator('.ds-modal [name="value"]').press("Enter");
    await until((d) => d.notes?.length === 1 && d.notes[0].text === "見本を読む", "メモを保存していません");
    await st.getByRole("button", { name: "別の画面が先に書いたときを試す" }).click();
    await until((d) => d.notes?.map((n) => n.text).join("|") === "見本を読む|別の画面で足したメモ|この画面で足したメモ", "競合のあとに読み直して保存していません");
    await st.locator(".hl-notes li").nth(2).waitFor();
    if (shots) await page.locator(iframe).screenshot({ path: path.join(shots, "store.png") });

    // ④ AI に頼む: ③のメモから依頼文を作る
    await f.getByRole("tab", { name: "④ AI に頼む" }).click();
    const chat = f.locator("#step-chat");
    await chat.locator(".hl-draft").filter({ hasText: "- 見本を読む" }).waitFor();

    // 暗いテーマ・スマホ幅
    await page.emulateMedia({ colorScheme: "dark" });
    await page.reload();
    await f.getByRole("tab", { name: "① 部品" }).click();
    await f.locator("#step-parts .hl-code").waitFor();
    if (shots) await page.locator(iframe).screenshot({ path: path.join(shots, "parts-dark.png") });
    await page.emulateMedia({ colorScheme: "light" });
    await page.reload();
    await f.getByRole("tab", { name: "① 部品" }).click();
    await f.locator("#step-parts .hl-code").waitFor();
    if (shots) await page.locator(iframe).screenshot({ path: path.join(shots, "parts.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await f.locator(".hl-flow li").first().waitFor();
    for (const name of ["はじめに", "① 部品", "③ 保存する"]) {
      await f.getByRole("tab", { name }).click();
      await page.waitForTimeout(200);
      const over = await f.locator("body").evaluate((b) => b.scrollWidth - b.clientWidth);
      assert.ok(over <= 0, `${name}: 横にはみ出しています（${over}px）`);
    }
    if (shots) await page.locator(iframe).screenshot({ path: path.join(shots, "phone.png") });

    assert.deepEqual(errors, []);
    console.log("hello-pack: ok");
  } finally {
    await browser?.close();
    server?.kill();
    for (const dir of [ws, home]) fs.rmSync(dir, { recursive: true, force: true });
  }
}
run().catch((e) => { console.error(e); process.exit(1); });
