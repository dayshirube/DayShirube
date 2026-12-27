// node tests/pack-remix.browser.cjs <playwright-core> <test Chromium or ->   (SHOTS=<folder> keeps screenshots)
// Remix a received pack from My packs, ask the AI for a change, use both screens, and update an edited pack without losing the edit.
const assert = require("node:assert/strict");
const {execFileSync, spawn} = require("node:child_process");
const {once} = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const {setTimeout: delay} = require("node:timers/promises");
const launchChromium = require("./browser-launch.cjs");

(async () => {
  const app = path.resolve(__dirname, "..");
  const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pack-remix-test-")));
  const ws = path.join(temp, "workspace"), home = path.join(temp, "home"), shop = path.join(temp, "shop");
  let browser, server, log = "";
  const errors = [];
  try {
    fs.cpSync(path.join(app, "template/workspace"), ws, {recursive: true});
    fs.mkdirSync(home);
    const libs = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], {encoding: "utf8"}).trim();
    const env = {PATH: process.env.PATH, HOME: home, USERPROFILE: home, BRIDGE_HOME: ws, BRIDGE_AUTORELOAD: "0", PYTHONUTF8: "1", PYTHONUSERBASE: libs};
    const pack = path.join(shop, "notes"), catalog = path.join(shop, "catalog.json");
    const release = (version, title, end) => {
      fs.mkdirSync(pack, {recursive: true});
      const fields = {id: "notes", name: "みんなのメモ", description: "短いメモを残します。", version, author: "佐藤さん", author_id: "sato-dev", sharing: "open",
        icon: "M4 5h16v10h-9l-5 4v-4H4z", permissions: []};
      fs.writeFileSync(path.join(pack, "pack.yaml"), JSON.stringify({...fields, screens: [{route: "notes", title: "みんなのメモ", file: "index.html", group: "record"}]}));
      fs.writeFileSync(path.join(pack, "index.html"), `<!doctype html>\n<meta charset="utf-8">\n<script src="/pack-sdk.js"></script>\n<h1>${title}</h1>\n<p>1</p>\n<p>2</p>\n<p>3</p>\n<p id="end">${end}</p>\n`);
      fs.writeFileSync(path.join(pack, "CHANGELOG.md"), `## ${version} — 2026-12-17\n- 変更\n`);
      const sha256 = execFileSync("python3", ["-c", `import sys; sys.path.insert(0, ${JSON.stringify(path.join(app, "tools"))}); import packs; from pathlib import Path; print(packs.tree_hash(Path(sys.argv[1])))`, pack], {encoding: "utf8"}).trim();
      fs.writeFileSync(catalog, JSON.stringify({name: "見本の置き場", packs: [{...fields, source: pack, sha256}]}));
    };
    release("1.0.0", "もとの題", "もとの末尾");
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({installed_official: [], enabled: [], catalogs: [catalog]}));
    const cli = (...args) => execFileSync("python3", [path.join(app, "tools/tasks.py"), "pack", ...args], {cwd: ws, env, encoding: "utf8"});
    cli("add", "notes"); cli("on", "notes", "--yes");
    fs.mkdirSync(path.join(ws, "data/pack-store"), {recursive: true});
    fs.writeFileSync(path.join(ws, "data/pack-store/notes.json"), JSON.stringify({memo: "残す"}));

    const probe = net.createServer().listen(0, "127.0.0.1"); await once(probe, "listening");
    const port = probe.address().port; await new Promise(done => probe.close(done));
    const origin = `http://127.0.0.1:${port}`;
    server = spawn("python3", [path.join(app, "tools/tasks.py"), "serve", String(port)], {cwd: ws, env, stdio: ["ignore", "ignore", "pipe"]});
    server.stderr.on("data", chunk => { log = (log + chunk).slice(-3000); });
    for (let i = 0; i < 120 && server.exitCode === null; i++) { try { if ((await fetch(origin + "/packs.js")).ok) break; } catch {} await delay(150); }
    browser = await launchChromium();
    const page = await browser.newPage({viewport: {width: 1280, height: 900}, reducedMotion: "reduce", locale: "ja-JP"});
    page.setDefaultTimeout(10000);
    page.on("pageerror", e => errors.push(e.stack || e.message));
    const shot = async (name, target = page) => { if (process.env.SHOTS) await target.screenshot({path: path.join(process.env.SHOTS, name + ".png")}); };
    const menu = async (tab, id, name) => {
      await page.goto(origin + "/#/packs?tab=" + tab);
      const card = page.locator(`[data-pk-doc="${id}"]`).first();
      await card.locator(".pk-manage-menu summary").click();
      if (name === "改造する") await shot("menu");
      await card.getByRole("button", {name}).click();
    };

    // Remix from My packs, with a request for the AI
    await menu("installed", "notes", "改造する");
    const dialog = page.locator(".pk-remix-dialog");
    await dialog.getByText("改造版は公開できます。元の作者（佐藤さん）の名前が一緒に載ります。").waitFor();
    await dialog.locator("[name=name]").fill("わたしのメモ");
    await dialog.locator("[name=want]").fill("題を大きくしたい");
    await shot("dialog", dialog);
    await dialog.getByRole("button", {name: "作る"}).click();
    await page.waitForFunction(() => location.hash === "#/packs?tab=create" && document.querySelector("#screenChat") && /packs\/my-notes[\s\S]*題を大きくしたい/.test(CH.panes[CH.ap]?.draft || ""));
    await shot("chat");
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(ws, "data/pack-store/my-notes.json"), "utf8")), {memo: "残す"});
    await page.goto(origin + "/#/my-notes");
    await page.frameLocator('iframe[src*="my-notes"]').getByText("もとの題").waitFor();
    assert.deepEqual(await page.evaluate(() => D.packs.filter(p => !p.official).map(p => [p.id, p.enabled])), [["my-notes", true], ["notes", false]]);
    await page.goto(origin + "/#/packs?tab=create");
    await page.locator('[data-pk-doc="my-notes"]').getByText("「みんなのメモ」（佐藤さん）をもとに").waitFor();
    await shot("create");

    // The developer ID chosen after the remix was made is filled in when the proposal is opened (nothing is sent)
    const manifest = () => fs.readFileSync(path.join(ws, "packs/my-notes/pack.yaml"), "utf8");
    const noId = /開発者プロフィールで、開発者 ID を決めてください/;
    const propose = async () => {
      await page.goto(origin + "/");
      await menu("create", "my-notes", "みんなに公開を申請");
      const dialog = page.locator(".pk-propose-dialog");
      await dialog.waitFor();
      const text = await dialog.innerText();
      await dialog.getByRole("button", {name: "閉じる"}).click();
      return text;
    };
    assert.match(await propose(), noId);
    assert.match(manifest(), /^author_id: ''$/m);
    await page.goto(origin + "/#/settings?tab=developer");
    const form = page.locator("[data-developer-form]");
    for (const [field, value] of [["author", "田中さん"], ["id", "tanaka-dev"]]) {
      const saved = page.waitForResponse(r => r.url().endsWith("/api/account") && r.request().postDataJSON()?.[field] === value);
      await form.locator(`[name=${field}]`).fill(value);
      await form.locator(`[name=${field}]`).press("Tab");
      assert.ok((await saved).ok());
    }
    const proposal = await propose();
    assert.doesNotMatch(proposal, noId);
    assert.doesNotMatch(proposal, /author_id/);
    assert.match(manifest(), /^author: 田中さん$/m);
    assert.match(manifest(), /^author_id: tanaka-dev$/m);

    // The remix and the edited original both take the new version without losing the edits
    for (const id of ["my-notes", "notes"]) {
      const file = path.join(ws, "packs", id, "index.html");
      fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("もとの題", "直した題"));
    }
    release("1.1.0", "もとの題", "新しい末尾");
    for (const [tab, id, name] of [["create", "my-notes", /元の更新/], ["installed", "notes", "更新を確認"]]) {
      await page.goto(origin + "/");
      await menu(tab, id, name);
      const review = page.locator(".pk-fork-review");
      await review.getByRole("heading", {name: "元の更新を取り込む"}).waitFor();
      if (id === "notes") await review.getByText("手元で直したところを引き継ぎます。").waitFor();
      await shot("review-" + id, review);
      await Promise.all([page.waitForEvent("load"), review.getByRole("button", {name: "元の更新を取り込む"}).click()]);
      const body = fs.readFileSync(path.join(ws, "packs", id, "index.html"), "utf8");
      assert.ok(body.includes("直した題") && body.includes("新しい末尾"), id);
    }
    assert.deepEqual(errors, []);
    console.log("pack-remix: remix with records and a chat request, credit, and updates that keep edits passed");
  } catch (error) {
    console.error(log, errors);
    throw error;
  } finally {
    await browser?.close();
    if (server && server.exitCode === null && server.signalCode === null) { const stopped = once(server, "exit"); server.kill(); await stopped; }
    try { fs.rmSync(temp, {recursive: true, force: true, maxRetries: 10, retryDelay: 200}); } catch (e) { console.warn("left behind:", temp, e.code); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
