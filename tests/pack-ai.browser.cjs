// node tests/pack-ai.browser.cjs <playwright-core> <テスト専用 Chromium または ->
// チャット以外の画面から、今の画面を話題にした下書きを作る。
const assert = require("node:assert/strict");
const {execFileSync, spawn} = require("node:child_process");
const {once} = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const {setTimeout: delay} = require("node:timers/promises");
const launchChromium = require("./browser-launch.cjs");

async function checkOrb(button, reduced) {
  const orb = button.locator(".ai-orb.live");
  const hit = await button.boundingBox(), ball = await orb.boundingBox();
  assert.equal(hit.width, 44);
  assert.equal(hit.height, 44);
  assert.ok(ball.width >= 38 && ball.width <= 44 && ball.height === ball.width);
  assert.equal(await orb.getAttribute("aria-hidden"), "true");
  assert.equal(await orb.locator(".ai-orb-flow").evaluate(el => getComputedStyle(el).animationName),
    reduced ? "none" : "ai-orb-orbit");
}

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
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "pack-ai-test-"));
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

    const sent = [];
    // チャットを開くと Claude の使用量を取り直す。試験用の HOME の claude はログインしていないので、空の結果を返す
    await page.route("**/api/chat", (route) => {
      const body = route.request().postDataJSON?.();
      if (body?.action === "limits") return route.fulfill({json: {limits: null}});
      if (body?.message) {
        sent.push(body);
        return route.fulfill({json:{job: "demo-" + sent.length}});
      }
      return route.continue();
    });
    await page.route("**/api/chat/stream?job=demo-*", route => {
      const result = {done:true, next:3, events:[{k:"init", session:"11111111-1111-4111-8111-111111111111"},
        {k:"text", id:"1", text:"Test reply " + sent.length}, {k:"done", ok:true}]};
      return route.fulfill({contentType:"text/event-stream", body:"data: " + JSON.stringify(result) + "\n\n"});
    });
    await page.goto(origin + "/#/today");
    const btn = page.locator("#packAiBtn");
    await page.getByRole("button", {name: "「今日」について AI と話す"}).waitFor();
    await checkOrb(btn, true);
    if (process.env.SCREEN_SHOT) await page.screenshot({path: process.env.SCREEN_SHOT});
    const quick = page.locator("#screenChat");
    const options = quick.locator("[data-screen-options]");
    const input = quick.locator(".chat-input");
    await btn.click();
    await input.waitFor();
    assert.equal(await input.evaluate(t => t === document.activeElement), true);
    await input.fill("First question");
    await page.keyboard.press("Escape");
    await btn.waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), "packAiBtn");
    await btn.click();
    await input.waitFor();
    assert.equal(await input.inputValue(), "First question");
    assert.equal(sent.length, 0);
    await input.press("Enter");
    await quick.getByText("Test reply 1").waitFor();
    assert.equal(sent[0].message, "「今日」の画面について。\nFirst question");
    assert.equal(new URL(page.url()).hash, "#/today");
    await quick.locator("[data-screen-fold]").click();
    await btn.click();
    await quick.getByText("Test reply 1").waitFor();
    await input.fill("Follow-up");
    await quick.locator("[data-chat-send]").click();
    await quick.getByText("Test reply 2").waitFor();
    assert.equal(sent[1].session, "11111111-1111-4111-8111-111111111111");
    assert.equal(sent[1].message, "Follow-up");
    await input.fill("Draft");
    await quick.locator("[data-screen-full]").click();
    await page.waitForFunction(() => location.hash === "#/chat" && chatTa()?.value === "Draft");
    await page.goto(origin + "/#/today");
    await btn.click();
    await options.click();
    const menu = page.getByRole("menu");
    await menu.getByRole("menuitem", {name: "この画面を自分用に変える"}).waitFor();
    assert.equal(await btn.getAttribute("aria-expanded"), "true");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.screenAi), "ask", "focus moves to the first item");
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.screenAi), "change");
    await page.keyboard.press("Escape");
    await menu.waitFor({state: "detached"});
    assert.equal(await options.evaluate(b => b === document.activeElement), true);
    await options.click();
    await page.getByRole("menuitem", {name: "この画面について聞く"}).click();
    assert.equal(new URL(page.url()).hash, "#/today");
    assert.equal(await input.inputValue(), "Draft");
    assert.equal(await input.evaluate(t => t === document.activeElement), true);
    await btn.waitFor({state: "hidden"});
    await page.goto(origin + "/#/settings");
    await page.getByRole("button", {name: "「設定」について AI と話す"}).waitFor();
    await page.goto(origin + "/#/attendance");
    await page.locator("[data-at-root]").waitFor();
    await btn.waitFor();
    assert.match(await btn.getAttribute("aria-label"), /勤怠.*AI と話す/);
    assert.equal((await btn.textContent()).trim(), "");
    await checkOrb(btn, true);
    if (process.env.SHOT) await page.screenshot({path: process.env.SHOT});
    await btn.click();
    await options.click();
    if (process.env.MENU_SHOT) await page.screenshot({path: process.env.MENU_SHOT});
    await page.getByRole("menuitem", {name: "この画面について聞く"}).click();
    assert.equal(new URL(page.url()).hash, "#/attendance");
    await input.waitFor();
    assert.equal(await input.inputValue(), "");
    assert.match(await page.evaluate(() => screenChat.intro(CH.msgs)), /^「勤怠」パックについて（画面: .+）。/);
    assert.equal(await page.evaluate(() => document.activeElement.classList.contains("chat-input")), true, "入力欄にフォーカス");
    assert.equal(sent.length, 2, "押しただけでは送らない");
    await btn.waitFor({state: "hidden"});

    // "Change this screen" leaves a draft naming the pack and screen; the AI picks the safe way (rules/BRIDGE.md)
    await options.click();
    await page.getByRole("menuitem", {name: "この画面を自分用に変える"}).click();
    assert.equal(new URL(page.url()).hash, "#/attendance");
    await page.waitForFunction(() => /^「勤怠」パック（画面: .+）を自分用に変えたい。\n$/.test(CH.panes[CH.ap].draft));
    assert.equal(sent.length, 2, "選んだだけでは送らない");

    // Release the unsent customization draft before testing the split layout.
    await input.fill("");
    await page.goto(origin + "/#/today");
    await btn.waitFor();
    await page.evaluate(() => setScreenColumns(2));
    await page.locator("html[data-screen-columns='2']").waitFor({state: "attached"});
    const primary = await page.locator("#screen-column-1").boundingBox();
    const icon = await btn.boundingBox();
    assert.ok(icon.x + icon.width <= primary.x + primary.width + 1, "分割中も左の列に表示する");
    await btn.click();
    await input.waitFor();
    const panel = await quick.boundingBox();
    assert.ok(panel.x >= primary.x && panel.x + panel.width <= primary.x + primary.width + 1);
    await quick.locator("[data-screen-fold]").click();
    const second = page.frameLocator('iframe[data-column-index="1"]');
    const secondScreen = page.locator('#screen-column-2 [data-screen-route]');
    await secondScreen.locator('.ds-pick-btn').click();
    await secondScreen.getByRole('option', { name: 'チャット', exact: true }).click();
    await second.locator('#view[data-route="chat"]').waitFor();
    await second.locator("#packAiBtn").waitFor({state: "hidden"});

    await page.emulateMedia({reducedMotion: "no-preference"});
    await checkOrb(btn, false);
    assert.deepEqual(await page.evaluate(() => {
      const button = document.querySelector("#packAiBtn");
      const run = CH.runs.orb = {job: "orb", msgs: [], started: Date.now()};
      chatNavBadge();
      const states = [button.dataset.orb];
      for (const k of ["approve", "approved"]) {
        chatApply(run, {events: [{k, id:"check", name:"Read", text:"test", allow:true}]});
        states.push(button.dataset.orb);
      }
      delete CH.runs.orb;
      chatNavBadge(true);
      return [...states, button.dataset.orb, button.querySelector(".ai-orb").getAnimations().length];
    }), ["busy", "approval", "busy", "idle", 1]);
    await browser.close();
    browser = await launchChromium();
    const mobile = await browser.newPage({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, locale: "ja-JP"});
    mobile.on("pageerror", e => errors.push(e.stack || e.message));
    await mobile.goto(origin + "/m.html");
    const mobileAi = mobile.locator("#m-screen-ai");
    for (const [id, title] of [["today", "今日"], ["tasks", "タスク"], ["memo", "メモ"], ["docs", "資料"], ["more", "その他"]]) {
      await mobile.locator(`.m-tabs [data-tab="${id}"]`).tap();
      await mobile.getByRole("button", {name: `「${title}」について AI と話す`}).waitFor();
    }
    await checkOrb(mobileAi, false);
    await mobile.emulateMedia({reducedMotion: "reduce"});
    await checkOrb(mobileAi, true);
    assert.deepEqual(await mobile.evaluate(() => {
      M.run = {job: "orb", queue: []};
      const card = {role: "approve", job: "orb"};
      M.msgs.push(card);
      mScreenAiStatus();
      const waiting = mScreenAi.dataset.orb;
      card.answer = true;
      mScreenAiStatus();
      const busy = mScreenAi.dataset.orb;
      M.msgs.pop();
      M.run = null;
      mScreenAiStatus(true);
      return [waiting, busy, mScreenAi.dataset.orb, mScreenAi.getAnimations({subtree:true}).length];
    }), ["approval", "busy", "idle", 0]);
    if (process.env.MOBILE_SHOT) {
      await mobile.locator('.m-tabs [data-tab="today"]').tap();
      await mobile.screenshot({path: process.env.MOBILE_SHOT});
      await mobile.locator('.m-tabs [data-tab="more"]').tap();
    }
    await mobileAi.tap();
    await mobile.waitForFunction(() => document.querySelector("#m-chat-in")?.value === "「その他」の画面について。\n");
    await mobileAi.waitFor({state: "hidden"});
    await mobile.close();
    assert.deepEqual(errors, []);
    console.log("screen-ai: desktop and mobile tabs, pack context and unsent drafts passed");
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
