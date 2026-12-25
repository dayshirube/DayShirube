// node tests/extension-update.browser.cjs <playwright-core> <test Chromium or ->
// After an app update: a customization whose core names are gone is named with fix and turn off, files edited inside the app
// are offered for a rebuild, the question comes back until it is answered, and a clean update only says so once.
const assert = require("node:assert/strict");
const {execFileSync, spawn} = require("node:child_process");
const {once} = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const {setTimeout: delay} = require("node:timers/promises");
const launchChromium = require("./browser-launch.cjs");

async function availablePort() {
  const probe = net.createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  return port;
}

(async () => {
  const app = path.resolve(__dirname, "..");
  const version = fs.readFileSync(path.join(app, "VERSION"), "utf8").trim();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "extension-update-test-"));
  const ws = path.join(temp, "workspace"), testHome = path.join(temp, "home");
  const write = (name, body) => {
    const file = path.join(ws, name);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, body);
  };
  const state = () => JSON.parse(fs.readFileSync(path.join(ws, ".bridge/extension-check.json"), "utf8"));
  let browser, server, serverLog = "";
  const errors = [];
  try {
    fs.cpSync(path.join(app, "template/workspace"), ws, {recursive: true});
    fs.mkdirSync(testHome);
    write("extensions/look/extension.yaml", "id: look\nname: 見た目の手直し\nstyles: [style.css]\n");
    write("extensions/look/style.css", ".a-class-the-app-had { color: var(--ink); }\n");
    write("extensions/board/extension.yaml", "id: board\nname: 自分の表\nscripts: [main.js]\n");
    write("extensions/board/main.js", 'Bridge.registerView({route: "my-table", title: "表", render: () => window.BOARD_BROKEN ? nothingHere.x : "<h1>表</h1>"});\n');
    write(".bridge/extension-check.json", JSON.stringify({core: "0.0.1", names: {look: ["--ink", "a-class-the-app-had"], board: []}}));
    write(".bridge/core-edits/0.0.1/record.json", JSON.stringify({version: "0.0.1", files: {"app/styles.css": "edited"}, skipped: [], seen: false, undone: false}));
    write(".bridge/core-edits/0.0.1/files/app/styles.css", "/* mine */");
    const port = await availablePort();
    const origin = `http://127.0.0.1:${port}`;
    const pythonLibs = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], {encoding: "utf8"}).trim();
    execFileSync("python3", [path.join(__dirname, "approve-extensions.py"), ws],
      {env: {PATH: process.env.PATH, HOME: testHome, USERPROFILE: testHome, PYTHONUTF8: "1", PYTHONUSERBASE: pythonLibs}});
    server = spawn("python3", [path.join(app, "tools/tasks.py"), "serve", String(port)], {
      cwd: ws, env: {PATH: process.env.PATH, HOME: testHome, USERPROFILE: testHome, BRIDGE_HOME: ws,
        BRIDGE_AUTORELOAD: "0", PYTHONUTF8: "1", PYTHONUSERBASE: pythonLibs}, stdio: ["ignore", "ignore", "pipe"],
    });
    server.stderr.on("data", chunk => { serverLog = (serverLog + chunk).slice(-3000); });
    for (let i = 0; ; i++) {
      try { if ((await fetch(origin + "/packs.js")).ok) break; } catch {}
      if (i > 120 || server.exitCode !== null) throw Error("test server did not start");
      await delay(150);
    }
    browser = await launchChromium();
    const page = await browser.newPage({viewport: {width: 1280, height: 900}, reducedMotion: "reduce", locale: "ja-JP"});
    page.setDefaultTimeout(10000);
    page.on("pageerror", e => errors.push(e.stack || e.message));
    await page.addInitScript(() => { if (sessionStorage.broken !== "0") window.BOARD_BROKEN = true; });
    const bar = page.locator("#extBar");

    // Both are found without opening their screens: one draws with an error, one refers to a class that is gone
    await page.goto(origin + "/#/today");
    await bar.getByText(`${version} への更新で「自分の表」が合わなくなったかもしれません。`).waitFor();
    if (process.env.SHOT) await page.screenshot({path: process.env.SHOT});
    await bar.locator("[data-ext-bar-close]").click();
    await bar.getByText("「見た目の手直し」").waitFor();

    // Not everything is answered yet, so a reload asks again
    await page.evaluate(() => { sessionStorage.broken = "0"; });
    await page.reload();
    await bar.getByText("「見た目の手直し」").waitFor();
    assert.equal(state().core, "0.0.1");
    await page.evaluate(() => { window.drafts = []; chatOpenDraft = async (d) => { window.drafts.push(d); }; });
    await bar.getByRole("button", {name: "AI に直してもらう"}).click();
    await bar.getByText("本体を直接直した 1 ファイルが元に戻りました").waitFor();
    if (process.env.EDITS_SHOT) await page.screenshot({path: process.env.EDITS_SHOT});
    await page.setViewportSize({width: 390, height: 844});
    if (process.env.NARROW_SHOT) await page.screenshot({path: process.env.NARROW_SHOT});
    await page.setViewportSize({width: 1280, height: 900});
    await bar.getByRole("button", {name: "AI に作り直してもらう"}).click();
    await bar.waitFor({state: "detached"});
    const [fix, rebuild] = await page.evaluate(() => window.drafts);
    assert.match(fix, /0\.0\.1 から .*extensions\/look/s);
    assert.match(fix, /本体から無くなった名前: a-class-the-app-had\n/);
    assert.match(rebuild, /core-edits[/\\]0\.0\.1\n- app\/styles\.css/);
    for (let i = 0; state().core !== version && i < 50; i++) await delay(100);
    assert.deepEqual(state(), {core: version, names: {board: [], look: ["--ink"]}});
    await page.reload();
    await page.waitForFunction(() => EXT_CHECK.to);
    assert.equal(await bar.count(), 0, "answered once");

    // A clean update says so once
    write(".bridge/extension-check.json", JSON.stringify({core: "0.0.1", names: {look: ["--ink"], board: []}}));
    await page.reload();
    await page.locator("#toast").getByText(`${version} に更新しました。自分の改造 2 件に問題は見つかりませんでした`).waitFor();
    for (let i = 0; state().core !== version && i < 50; i++) await delay(100);
    assert.equal(state().core, version);
    assert.equal(await bar.count(), 0);
    // In a right panel, slow or missing extension scripts must never reveal a second chat.
    let release, requested;
    const gate = new Promise(resolve => { release = resolve; });
    const loading = new Promise(resolve => { requested = resolve; });
    let fail = false;
    await page.route("**/ext/board/main.js", async r => {
      requested(); await gate;
      if (fail) await r.abort(); else await r.continue();
    });
    await page.evaluate(() => {
      const f = document.createElement("iframe");
      f.id = "test-panel"; f.src = "/?column=1#/my-table"; document.body.append(f);
    });
    const panel = page.frameLocator("#test-panel");
    await loading;
    try {
      await panel.locator("#view .ds-loading").waitFor({timeout:3000});
      assert.equal(await panel.locator(".chat-input").count(), 0);
    } finally { release(); }
    await panel.locator("#view h1").getByText("表").waitFor();
    fail = true;
    await page.evaluate(() => document.getElementById("test-panel").contentWindow.location.reload());
    await panel.locator("[data-column-reload]").waitFor();
    assert.equal(await panel.locator(".chat-input").count(), 0);
    fail = false;
    await panel.locator("[data-column-reload]").click();
    await panel.locator("#view h1").getByText("表").waitFor();
    assert.deepEqual(errors, []);
    console.log("extension-update: broken and outdated customizations, edited app files, asked until answered, clean update passed");
  } catch (error) {
    console.error(serverLog, errors);
    throw error;
  } finally {
    await browser?.close();
    if (server && server.exitCode === null && server.signalCode === null) {
      const stopped = once(server, "exit"); server.kill(); await stopped;
    }
    fs.rmSync(temp, {recursive: true, force: true});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
