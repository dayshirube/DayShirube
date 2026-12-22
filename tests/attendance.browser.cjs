// node tests/attendance.browser.cjs <playwright-core> <テスト専用 Chromium または ->
// 一時ワークスペースで勤怠パックを入れ、部品（DSUI）で作った操作を通す: 打刻、空のとき、休暇の種類の札、
// 有給の付与と設定（DSUI.dialog）・付与の記録を消す（DSUI.confirm）、月の勤怠の1日を直す・保存の失敗で開き直す・出退勤を消す（dialog の more）。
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
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "attendance-test-"));
  const ws = path.join(temp, "workspace"), testHome = path.join(temp, "home");
  let browser, server, serverLog = "", errors = [];
  try {
    fs.cpSync(path.join(app, "template/workspace"), ws, {recursive: true});
    fs.mkdirSync(testHome);
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({installed_official: ["attendance"], enabled: ["attendance"], catalogs: []}));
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
    const file = path.join(ws, "data/attendance.json");
    const saved = () => JSON.parse(fs.readFileSync(file, "utf8"));
    const modal = page.locator(".ds-modal");
    const confirmOk = () => page.locator('dialog.ask-ok button[value="ok"]').click();   // 本体の画面では DSUI.confirm は本体の確かめる

    // 今日: 打刻と、休暇が無いときの空の表示
    await page.goto(origin + "/#/attendance");
    const root = page.locator("[data-at-root]");
    await root.locator(".at-punch").waitFor();
    assert.ok(await root.locator(".at-upcoming .ds-empty").getByText("予定している休暇はありません").isVisible());
    await root.locator('.at-punch [data-at-act="in"]').click();
    await page.locator(".toast").getByText("出勤しました").waitFor();

    // 休暇: 有給の残りが空のとき → 付与と設定（DSUI.dialog）。付与日だけでは保存できない
    await root.locator('[role=tab][data-at-tab="leave"]').click();
    await root.locator(".at-bal-empty .ds-empty [data-at-grant-open]").click();
    await modal.waitFor();
    await modal.locator('[name="grantDate"]').fill("2026-04-01");
    await modal.locator('[data-r="1"]').click();
    assert.equal(await modal.locator(".ds-error").textContent(), "付与日と日数は両方入れてください");
    await modal.locator('[name="days"]').fill("10");
    await modal.locator('[name="dayHours"]').fill("7.5");
    await modal.locator('[name="approver"]').fill("田中");
    await modal.locator('[data-r="1"]').click();
    await modal.waitFor({state: "detached"});
    await root.locator(".at-bal-num").waitFor();
    assert.equal(saved().grants.length, 1);
    assert.deepEqual([saved().settings.dayHours, saved().settings.approver], [7.5, "田中"]);

    // 付与の記録は残りのカードで見て消す（DSUI.confirm）
    await root.locator(".at-grants summary").click();
    await root.locator("[data-at-grant-del]").click();
    await confirmOk();
    await root.locator(".at-bal-empty").waitFor();
    assert.equal(saved().grants.length, 0);

    // 休暇の種類は札（DSUI.chip）
    await root.locator('.at-kinds [data-at-kind="am"]').click();
    assert.equal(await root.locator('.at-kinds [data-at-kind="am"]').getAttribute("aria-pressed"), "true");
    assert.ok(await root.locator(".at-leaves .ds-empty").isVisible());

    // 月の勤怠: 1日を直す（DSUI.dialog）。保存に失敗したら書いた値とエラーを残して開き直す
    await root.locator('[role=tab][data-at-tab="month"]').click();
    const date = new Date().toLocaleDateString("sv-SE");
    await root.locator(`[data-at-day="${date}"]`).click();
    await modal.waitFor();
    let fail = true;
    await page.route("**/api/attendance", route => {
      if (fail && route.request().postDataJSON?.()?.action === "day") { fail = false; return route.fulfill({status: 400, json: {error: "試しの失敗"}}); }
      return route.continue();
    });
    await modal.locator('[name="in"]').fill("09:00");
    await modal.locator('[name="out"]').fill("18:00");
    await modal.locator('[name="bs0"]').fill("12:00");
    await modal.locator('[name="be0"]').fill("13:00");
    await modal.locator('[name="note"]').fill("後から入力");
    await modal.locator('[data-r="1"]').click();
    await modal.locator(".ds-error:not([hidden])").waitFor();
    assert.match(await modal.locator(".ds-error").textContent(), /試しの失敗/);
    assert.equal(await modal.locator('[name="note"]').inputValue(), "後から入力", "開き直しても書いた値は残る");
    await modal.locator('[data-r="1"]').click();
    await modal.waitFor({state: "detached"});
    await page.locator(".toast").getByText("の勤怠を保存しました").waitFor();
    let day = saved().days[date];
    assert.deepEqual([day.in, day.out, day.breaks, day.note], ["09:00", "18:00", [{start: "12:00", end: "13:00"}], "後から入力"]);

    // 出退勤を消す（dialog の左の別の操作 → 確かめる）。場所とメモは残る
    await root.locator(`[data-at-day="${date}"]`).click();
    await modal.locator('[data-r="more"]').click();
    await confirmOk();
    for (let i = 0; i < 50 && saved().days[date]?.in; i++) await delay(100);
    day = saved().days[date] || {};
    assert.deepEqual([day.in || "", day.note], ["", "後から入力"]);

    // スマホ幅でも横にはみ出さない
    await page.setViewportSize({width: 390, height: 844});
    await root.locator('[role=tab][data-at-tab="leave"]').click();
    const overflow = await page.evaluate(() => document.querySelector(".at-app").scrollWidth - document.querySelector(".at-app").clientWidth);
    assert.ok(overflow <= 1, "スマホ幅で横にはみ出さない: " + overflow);
    await root.locator('[data-at-kind="special"]').click();
    await root.locator('[data-at-f="from"]').fill(date);
    await root.locator("[data-at-leave-add]").click();
    await root.locator("[data-at-letter-ai]").click();
    await page.waitForFunction(() => route() === "attendance" && document.querySelector("#screenChat .chat-input")?.value.startsWith("/draft "));
    assert.deepEqual(await page.evaluate(() => ({session: CH.cur, project: CH.proj})), {session: null, project: ""});
    assert.deepEqual(errors.filter(e => !/status of 400/.test(e)), [], "試しの失敗（400）のほかに画面のエラーが無い");
    console.log("勤怠: 打刻、空のとき、付与と設定・付与を消す、休暇の種類の札、1日を直す・失敗で開き直す・出退勤を消す、スマホ幅を確認");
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
