// パックをファイル1つで渡す（app/js/features/pack-bundle.js・tools/pack_bundle.py）: 作る側の「…」から書き出し、別のワークスペースのマイパックで取り込む
// node tests/pack-bundle.browser.cjs <playwright-core> [試験専用 Chromium] [スクリーンショット先]
// Outside: a download
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const launch = require("./browser-launch.cjs");

const repo = path.resolve(__dirname, "..");
// HOME を試験用に替えても、利用者の場所に入れた PyYAML などを読めるようにする
const userSite = execFileSync("python3", ["-c", "import site; print(site.getusersitepackages())"], { encoding: "utf8" }).trim();

async function startServer(root, name, prep = () => {}) {
  const ws = path.join(root, name), home = path.join(root, name + "-home");
  fs.mkdirSync(home);
  fs.cpSync(path.join(repo, "template/workspace"), ws, { recursive: true });
  fs.writeFileSync(path.join(ws, "data/packs.yaml"), "installed_official: [basics]\ncatalogs: []\n");
  fs.appendFileSync(path.join(ws, "data/ui.yaml"), "\nlanguage: ja\n");
  prep(ws);
  const probe = net.createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const server = spawn("python3", [path.join(repo, "tests/pack-browser-server.py"), "serve", String(port)], {
    cwd: ws, env: { ...process.env, BRIDGE_HOME: ws, HOME: home, CODEX_HOME: path.join(home, ".codex"),
      PYTHONPATH: [userSite, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter) }, stdio: ["ignore", "ignore", "pipe"],
  });
  const origin = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(origin + "/")).ok) break; } catch {}
    await delay(100);
  }
  if (server.exitCode !== null) throw new Error("試験サーバーを起動できません");
  return { ws, server, origin };
}

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pack-bundle-"));
  const shots = process.argv[4];
  const servers = [];
  let browser;
  try {
    const a = await startServer(root, "maker", (ws) => {
      const d = path.join(ws, "packs/hello-friend");
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, "pack.yaml"), 'id: hello-friend\nname: あいさつの友\nversion: "1.0.0"\ndescription: 試験用のパック\n');
      fs.writeFileSync(path.join(d, "README.md"), "# あいさつの友\n\n試験用です。\n");
    });
    const b = await startServer(root, "friend");
    servers.push(a.server, b.server);

    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, reducedMotion: "reduce", acceptDownloads: true });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));

    // 作る側: 作るタブの「…」→ ファイルに書き出す
    await page.goto(a.origin + "/#/packs?tab=create");
    const card = page.locator('.pk-card[data-pk-doc="hello-friend"]');
    await card.locator(".pk-manage-menu summary").click();
    const [download] = await Promise.all([page.waitForEvent("download"), card.locator("[data-pack-export]").click()]);
    assert.equal(download.suggestedFilename(), "hello-friend-1.0.0.zip");
    const file = path.join(root, download.suggestedFilename());
    await download.saveAs(file);

    // 受け取る側: マイパックの「ファイルから追加」
    await page.goto(b.origin + "/#/packs?tab=installed");
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator("[data-pack-import]").click()]);
    await chooser.setFiles(file);
    const got = page.locator('.pk-card[data-pk-doc="hello-friend"]');
    await got.waitFor();
    assert.ok(fs.existsSync(path.join(b.ws, "packs/hello-friend/pack.yaml")));
    assert.equal(await page.evaluate(() => D.packs.find((p) => p.id === "hello-friend").enabled), false, "取り込んだだけでは入れない");
    if (shots) await page.screenshot({ path: shots });

    // 同じものをもう一度は断る
    const [again] = await Promise.all([page.waitForEvent("filechooser"), page.locator("[data-pack-import]").click()]);
    await again.setFiles(file);
    await page.locator(".toast", { hasText: "同じ ID" }).waitFor();
    assert.deepEqual(errors, []);
    console.log("ok: パックをファイルで書き出し・取り込みできる");
  } finally {
    await browser?.close();
    for (const s of servers) s.kill();
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
