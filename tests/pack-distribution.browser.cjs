// node tests/pack-distribution.browser.cjs <playwright-core> <試験専用 Chromium> [スクリーンショット先]
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const launch = require("./browser-launch.cjs");

function entry(folder, version, name) {
  const hash = createHash("sha256");
  for (const name of fs.readdirSync(folder).sort()) {
    hash.update(name).update("\0").update(fs.readFileSync(path.join(folder, name))).update("\0");
  }
  return { id: path.basename(folder), source: folder, version, name, sha256: hash.digest("hex") };
}

(async () => {
  const repo = path.resolve(__dirname, "..");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pack-distribution-"));
  const ws = path.join(root, "workspace");
  const home = path.join(root, "home");
  const shots = process.argv[4];
  let server, browser;
  let output = "";
  try {
    const catalog = path.join(root, "catalog.json");
    const base = path.join(root, "base-palette");
    const child = path.join(root, "author-palette");
    fs.mkdirSync(home);
    fs.mkdirSync(base);
    fs.mkdirSync(child);
    fs.cpSync(path.join(repo, "template/workspace"), ws, { recursive: true });
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), `installed_official: []\ncatalogs: [${JSON.stringify(catalog)}]\n`);
    fs.appendFileSync(path.join(ws, "data/ui.yaml"), "\nlanguage: ja\n");
    const writeBase = (version, page) => {
      fs.writeFileSync(path.join(base, "pack.yaml"), `id: base-palette\nname: 元の着せ替え\nkind: skin\nversion: "${version}"\n`);
      fs.writeFileSync(path.join(base, "theme.yaml"), fs.readFileSync(path.join(repo, "packs/skin-aurora/theme.yaml"), "utf8").replace("#ecf4f7", page));
    };
    const writeChild = (version, accent) => {
      fs.writeFileSync(path.join(child, "pack.yaml"), `id: author-palette\nname: 作者の着せ替え\nkind: skin\nversion: "${version}"\nbased_on: {id: base-palette, source: catalog, catalog: ${JSON.stringify(catalog)}}\n`);
      fs.writeFileSync(path.join(child, "theme.yaml"), `version: 1\nlight: {accent: "${accent}"}\n`);
    };
    const writeCatalog = (baseVersion, childVersion) => fs.writeFileSync(catalog, JSON.stringify({ name: "試験用カタログ",
      packs: [entry(base, baseVersion, "元の着せ替え"), entry(child, childVersion, "作者の着せ替え")] }));
    writeBase("1.0.0", "#ecf4f7");
    writeChild("1.0.0", "#2f7a4a");
    writeCatalog("1.0.0", "1.0.0");

    const probe = net.createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    const origin = `http://127.0.0.1:${port}`;
    server = spawn("python3", [path.join(repo, "tests/pack-browser-server.py"), "serve", String(port)], {
      cwd: ws, env: { ...process.env, BRIDGE_HOME: ws, HOME: home, CODEX_HOME: path.join(home, ".codex") },
      stdio: ["ignore", "ignore", "pipe"],
    });
    server.stderr.on("data", chunk => { output = (output + chunk).slice(-6000); });
    for (let retries = 60; ; retries--) {
      if ((await fetch(origin + "/packs.js").catch(() => null))?.ok) break;
      if (!retries || server.exitCode !== null) throw new Error("試験サーバーを起動できません");
      await delay(100);
    }
    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1220, height: 820 }, colorScheme: "light" });
    page.setDefaultTimeout(20000);
    const card = id => page.locator(`[data-pk-doc="${id}"]`);
    const dialog = page.getByRole("dialog");
    const css = async () => (await page.request.get(origin + "/skin/author-palette.css")).text();
    const post = async (route, data) => {
      const res = await page.request.post(origin + route, { headers: { "X-Focus": "1" }, data });
      assert.ok(res.ok(), await res.text());
      return res.json();
    };

    await page.goto(origin + "/#/packs");
    await card("author-palette").getByRole("button", { name: "追加", exact: true }).waitFor();
    if (shots) await card("author-palette").screenshot({ path: path.join(shots, "pack-distribution.png") });
    await card("author-palette").getByRole("button", { name: "追加", exact: true }).click();
    await card("author-palette").getByRole("link", { name: "追加済み" }).click();
    await card("base-palette").locator("input[data-pack]").waitFor();
    assert.equal(await card("base-palette").locator("input[data-pack]").isChecked(), false);
    await card("author-palette").locator("input[data-pack]").check();
    const enabled = page.waitForResponse(r => r.url().endsWith("/api/packs") && r.request().postDataJSON()?.enabled === true);
    await dialog.getByRole("button", { name: "入れる", exact: true }).click();
    assert.ok((await enabled).ok());
    assert.match(await css(), /--page: #ecf4f7;/);
    assert.match(await css(), /--accent: #2f7a4a;/);

    writeBase("2.0.0", "#f6f2ea");
    writeChild("2.0.0", "#3c5068");
    writeCatalog("2.0.0", "2.0.0");
    await page.goto(origin + "/#/packs");
    await page.reload();
    const update = async id => {
      await card(id).getByRole("button", { name: "更新（1.0.0 → 2.0.0）" }).click();
      const request = page.waitForResponse(r => r.url().endsWith("/api/pack-catalog") && r.request().postDataJSON()?.action === "update");
      await dialog.getByRole("button", { name: "更新する", exact: true }).click();
      assert.ok((await request).ok());
    };
    await update("base-palette");
    assert.match(await css(), /--page: #f6f2ea;/);
    assert.match(await css(), /--accent: #2f7a4a;/);
    await update("author-palette");
    assert.match(await css(), /--accent: #3c5068;/);

    // 別の自作派生で、画面から配布候補を作る。候補は試験用ワークスペース内にだけ保存する。
    const official = await post("/api/theme", { action: "load", id: "skin-aurora" });
    const local = await post("/api/theme", { action: "save", base: "skin-aurora", name: "配布用の着せ替え", theme: official.theme });
    await page.goto(origin + "/#/packs?tab=create");
    await page.reload();
    await card(local.id).locator(".pk-manage-menu summary").click();
    await card(local.id).getByRole("button", { name: "配布候補を作る", exact: true }).click();
    await dialog.getByRole("heading", { name: /配布候補/ }).waitFor();
    const listing = dialog.locator("pre");
    assert.match(await listing.textContent(), /SHA-256: [a-f0-9]{64}/);
    assert.match(await listing.textContent(), /theme\.yaml/);
    await dialog.getByRole("button", { name: "閉じる", exact: true }).click();
    console.log("OK: カタログから元と派生を追加、両方の版を確認して更新、マイパックで配布候補を作成");
  } catch (error) {
    console.error(output);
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
