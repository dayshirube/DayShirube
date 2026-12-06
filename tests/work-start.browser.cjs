// node tests/work-start.browser.cjs <playwright-core> <テスト専用 Chromium または ->
// タスクの「作業開始」: 進行中にする保存（サーバー）が遅くても待たずにチャットへ移り、保存は後から反映される。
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

async function waitForServer(origin, server) {
  for (let i = 0; i < 120 && server.exitCode === null; i++) {
    try { if ((await fetch(origin + "/packs.js")).ok) return; } catch {}
    await delay(150);
  }
  throw Error("試験サーバーが起動しませんでした");
}

(async () => {
  const app = path.resolve(__dirname, "..");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "work-start-test-"));
  const ws = path.join(temp, "workspace"), testHome = path.join(temp, "home");
  let browser, server, serverLog = "", errors = [];
  try {
    fs.cpSync(path.join(app, "template/workspace"), ws, {recursive: true});
    fs.mkdirSync(testHome);
    const misc = path.join(ws, "data/projects/misc.yaml");
    fs.writeFileSync(misc, fs.readFileSync(misc, "utf8").replace("tasks: []", "tasks:\n  - id: MISC-1\n    title: 書類を出す\n    status: todo\n    priority: mid\n    next_action: 書類を集める\n    last_touched: 2026-12-01\n    log: []"));
    const profile = path.join(ws, "data/profile.yaml");
    fs.writeFileSync(profile, fs.readFileSync(profile, "utf8").replace("pack_welcome: true", "pack_welcome: false"));
    const port = await availablePort();
    const origin = `http://127.0.0.1:${port}`;
    const pythonLibs = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], {encoding: "utf8"}).trim();
    server = spawn("python3", [path.join(app, "tools/tasks.py"), "serve", String(port)], {
      cwd: ws, env: {PATH: process.env.PATH, HOME: testHome, USERPROFILE: testHome, BRIDGE_HOME: ws,
        BRIDGE_AUTORELOAD: "0", PYTHONUTF8: "1", PYTHONUSERBASE: pythonLibs}, stdio: ["ignore", "ignore", "pipe"],
    });
    server.stderr.on("data", chunk => { serverLog = (serverLog + chunk).slice(-3000); });
    await waitForServer(origin, server);
    browser = await launchChromium();
    const page = await browser.newPage({viewport: {width: 1280, height: 900}, reducedMotion: "reduce", locale: "ja-JP"});
    page.setDefaultTimeout(10000);
    page.on("pageerror", e => errors.push(e.stack || e.message));
    page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });

    await page.goto(origin + "/#/today");
    await page.waitForFunction(() => typeof BY_ID !== "undefined" && BY_ID["MISC-1"]);
    let saved = 0;
    await page.route("**/api/task", async (route) => { await delay(3000); saved++; return route.continue(); });   // 遅い保存
    let message = "";
    page.on("request", (r) => { if (r.url().endsWith("/api/chat") && r.method() === "POST") message = r.postDataJSON()?.message || message; });
    const t0 = Date.now();
    await page.evaluate(() => { startWork("MISC-1"); });
    await page.waitForFunction(() => location.hash === "#/chat", null, {timeout: 2000});
    assert.ok(Date.now() - t0 < 2000, "保存を待たずにチャットへ移る: " + (Date.now() - t0) + "ms");
    assert.equal(saved, 0, "移った時点では保存はまだ");
    for (let i = 0; i < 80 && !/status: doing/.test(fs.readFileSync(misc, "utf8")); i++) await delay(100);
    assert.match(fs.readFileSync(misc, "utf8"), /status: doing/, "保存は後から終わる");
    await page.waitForFunction(() => BY_ID["MISC-1"].status === "doing");
    assert.match(message, /MISC-1「書類を出す」[\s\S]*状態: 進行中/, "最初の依頼は進行中として送る");
    assert.deepEqual(errors.filter((e) => !/status of 400/.test(e)), [], "試験の環境で AI を動かせない（400）ほかにエラーが無い");
    console.log("作業開始: 遅い保存を待たずにチャットへ移り、進行中への保存が後から反映されるのを確認");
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
