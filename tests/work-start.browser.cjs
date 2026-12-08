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
    const schedule = path.join(ws, "data/personal_schedule.yaml");
    fs.writeFileSync(schedule, `2026-12-06:
  - id: 00000000-0000-4000-8000-000000000001
    start: "20:00"
    end: "20:30"
    title: 書類の準備
    task: MISC-1
`);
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

    await page.addInitScript(() => localStorage.setItem("focus-edit", "on"));
    const today = origin + "/?today=2026-12-06&now=20:05#/today";
    await page.goto(today);
    await page.waitForFunction(() => typeof BY_ID !== "undefined" && BY_ID["MISC-1"]);
    assert.equal(await page.locator('[data-today-view="work"]').getAttribute("aria-pressed"), "true");
    const personalEvent = page.locator('.timeline.tl-edit [data-personal-edit]');
    await personalEvent.getByText("書類の準備", { exact: true }).waitFor();
    assert.equal(await page.locator('#now-card [data-day-skill="review"]').count(), 0);
    let saved = 0;
    await page.route("**/api/task", async (route) => { await delay(3000); saved++; return route.continue(); });   // 遅い保存
    let message = "";
    page.on("request", (r) => { if (r.url().endsWith("/api/chat") && r.method() === "POST") message = r.postDataJSON()?.message || message; });
    const t0 = Date.now();
    await page.locator('#now-card [data-start-work="MISC-1"]').click();
    await page.waitForFunction(() => location.hash === "#/chat", null, {timeout: 2000});
    assert.ok(Date.now() - t0 < 2000, "保存を待たずにチャットへ移る: " + (Date.now() - t0) + "ms");
    assert.equal(saved, 0, "移った時点では保存はまだ");
    // 既定は下書き: 送らずに入力欄へ入り、本人が送る
    const input = page.locator(".chat-input").filter({visible: true}).first();
    await page.waitForFunction(() => CH.panes[CH.ap].draft.includes("MISC-1"));
    assert.equal(message, "", "ボタンだけでは AI に送らない");
    assert.equal(await page.evaluate(() => CH.panes[CH.ap].title), "作業: MISC-1 書類を出す");
    assert.equal(await page.evaluate(() => CH.panes[CH.ap].task), "MISC-1");
    await input.press("Enter");
    for (let i = 0; i < 80 && !/status: doing/.test(fs.readFileSync(misc, "utf8")); i++) await delay(100);
    assert.match(fs.readFileSync(misc, "utf8"), /status: doing/, "保存は後から終わる");
    await page.waitForFunction(() => BY_ID["MISC-1"].status === "doing");
    assert.match(message, /MISC-1「書類を出す」[\s\S]*状態: 進行中/, "下書きは進行中として作り、送ると依頼になる");
    await page.goto(today);
    await page.setViewportSize({ width: 320, height: 720 });
    await personalEvent.click();
    const editor = page.getByRole("dialog", { name: "自分時間の予定を編集" });
    const start = editor.getByRole("button", { name: "保存して作業開始" });
    assert.ok(await editor.evaluate(el => el.scrollWidth <= el.clientWidth));
    await editor.locator('[name="task"]').selectOption("");
    assert.equal(await start.isDisabled(), true);
    await editor.locator('[name="title"]').fill("書類の用意");
    await editor.locator('[name="task"]').selectOption("MISC-1");
    assert.equal(await start.isEnabled(), true);
    await page.route("**/api/personal-schedule", route => route.fulfill({
      status: 500, json: { error: "試験用の予定保存エラー" },
    }), { times: 1 });
    await start.click();
    await editor.getByRole("alert").filter({ hasText: "試験用の予定保存エラー" }).waitFor();
    assert.equal(new URL(page.url()).hash, "#/today");
    const startingTask = page.waitForRequest(r => r.url().endsWith("/api/task") && r.postDataJSON()?.action === "work_start");
    await start.click();
    assert.equal((await startingTask).postDataJSON().id, "MISC-1");
    await page.waitForFunction(() => location.hash === "#/chat");
    assert.match(fs.readFileSync(schedule, "utf8"), /title: 書類の用意/);
    assert.deepEqual(errors.filter((e) => !/status of (400|500)/.test(e)), [], "試験用の AI と保存の応答以外にエラーが無い");
    await page.goto(today);
    await personalEvent.getByText("書類の用意", { exact: true }).waitFor();
    await page.locator('[data-today-view="personal"]').click();
    await page.reload();
    await page.locator(".personal-timeline [data-personal-edit]").getByText("書類の用意", { exact: true }).waitFor();
    console.log("勤務の時間割から自分時間の予定の編集・作業開始と、自分時間の表示切り替えを確認");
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
