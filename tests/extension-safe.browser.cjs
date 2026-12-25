// node tests/extension-safe.browser.cjs <playwright-core> <test Chromium or ->
// Own extensions: a block added to a core screen with Bridge.slot, the notice when one breaks (turn it off),
// and safe mode (/?safe) that opens without extensions and skins and returns to normal.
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
  throw Error("test server did not start");
}

function writeExtension(ws, id, files) {
  const dir = path.join(ws, "extensions", id);
  fs.mkdirSync(dir, {recursive: true});
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body);
}

(async () => {
  const app = path.resolve(__dirname, "..");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "extension-safe-test-"));
  const ws = path.join(temp, "workspace"), testHome = path.join(temp, "home");
  let browser, server, serverLog = "";
  const errors = [];
  try {
    fs.cpSync(path.join(app, "template/workspace"), ws, {recursive: true});
    fs.mkdirSync(testHome);
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({installed_official: ["skin-aurora"], enabled: [], catalogs: []}));
    writeExtension(ws, "today-note", {
      "extension.yaml": "id: today-note\nname: 今日のひとこと\ndescription: " + "長い説明が続きます。".repeat(60) + "\nscripts: [main.js]\nstyles: [style.css]\n",
      "main.js": 'Bridge.slot("today.top", (day) => `<section class="panel" id="ext-today-note">${Bridge.util.esc(Bridge.util.iso(day))}</section>`);\n',
      "style.css": "#ext-today-note { border-style: dashed; }\n",
    });
    writeExtension(ws, "broken", {
      "extension.yaml": "id: broken\nname: 壊れた改造\nscripts: [main.js]\n",
      "main.js": 'throw new Error("試験のエラー");\n',
    });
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
    page.on("pageerror", e => { if (!/試験のエラー/.test(e.message)) errors.push(e.stack || e.message); });
    await page.addInitScript(() => { try { localStorage.setItem("bridge.skin", "skin-aurora"); } catch {} });

    // New code waits until the person has seen and approved it on this screen
    await page.goto(origin + "/#/today");
    const bar = page.locator("#extBar"), note = page.locator("#ext-today-note");
    await bar.getByText("自分の改造 2 件が、許可を待っています。").waitFor();
    assert.ok((await bar.boundingBox()).y < 20);
    await page.route("**/api/health", route => route.fulfill({json: {
      workspace: true, core: true, chats: 2, reload: {pending: true, waiting: true, since: 42},
    }}));
    await page.evaluate(() => srvUpCheck());
    const update = page.locator(".srv-update");
    for (const width of [1280, 360]) {
      await page.setViewportSize({width, height: 900});
      const [upper, lower] = await page.evaluate(() => ["#extBar", ".srv-update"].map(selector => {
        const {x, y, width, height} = document.querySelector(selector).getBoundingClientRect();
        return {x, y, width, height};
      }));
      assert.ok(upper.y + upper.height <= lower.y);
      for (const box of [upper, lower]) assert.ok(box.x >= 0 && box.x + box.width <= width);
      assert.equal(await update.locator("[data-srv-now]").isVisible(), true);
      assert.ok(lower.height < 60, "one line");
      if (process.env.NOTICE_SHOTS) await page.screenshot({path: path.join(process.env.NOTICE_SHOTS, width + ".png"),
        clip: {x: 0, y: 0, width, height: 260}});
    }
    await update.getByRole("button", {name: "詳細"}).click();
    await update.locator("[data-srv-now]").waitFor();
    await bar.locator("[data-ext-bar-close]").click();
    await page.evaluate(() => srvUpCheck());
    assert.ok((await update.boundingBox()).y < 20);
    await update.locator("[data-srv-now]").waitFor();
    await page.unroute("**/api/health");
    await page.setViewportSize({width: 1280, height: 900});
    await page.reload();
    await bar.waitFor();
    assert.equal(await note.count(), 0, "unapproved code does not run");
    assert.equal(await page.evaluate(() => fetch("/ext/today-note/main.js").then(r => r.status)), 403);
    const waiting = await page.evaluate(() => api("/api/extensions/review"));
    const approve = Object.fromEntries(waiting.extensions.map(x => [x.id, x.digest]));
    const outside = await fetch(origin + "/api/extensions/review", {method: "POST", headers: {"X-Focus": "1"}, body: JSON.stringify({approve})});
    assert.equal(outside.status, 403, "a request that is not from the screen is refused");
    if (process.platform === "darwin" && process.env.DAYSHIRUBE_TEST_PIPE !== "1") {   // needs a real port; another program with the headers of a browser, cut off from the test
      const copied = `/usr/bin/curl -s -H "X-Focus: 1" -H "Origin: ${origin}" -H "Sec-Fetch-Site: same-origin" -d '${JSON.stringify({approve})}' ${origin}/api/extensions/review`;
      assert.match(execFileSync("/bin/sh", ["-c", `(sleep 0.3; ${copied}) &`], {encoding: "utf8"}), /画面からだけ/);
    }
    await bar.getByRole("button", {name: "コードを確かめる"}).click();
    const review = page.getByRole("dialog", {name: "改造のコードを許可"});
    await review.locator("summary").first().click();
    await review.getByText("試験のエラー").waitFor();
    if (process.env.REVIEW_SHOT) await page.screenshot({path: process.env.REVIEW_SHOT});
    await review.getByRole("button", {name: "許可する"}).click();

    // The slot block shows on Today, with the extension's CSS
    await note.waitFor();
    assert.equal(await note.evaluate(el => getComputedStyle(el).borderTopStyle), "dashed");
    const skin = await page.evaluate(() => fetch("/skin/skin-aurora.css").then(r => r.text()));
    assert.ok(skin.length > 0, "the skin is served normally");

    // The broken one is named, with fix and turn-off actions
    await bar.getByText("自分の改造「壊れた改造」でエラーが出ました。").waitFor();
    // On a phone-width screen the message keeps its own line, above the actions
    await page.setViewportSize({width: 390, height: 844});
    await page.waitForFunction(() => {   // the width change takes a frame or more to reach the media query
      const [text, fix, shut] = ["span", "[data-ext-fix]", "[data-ext-bar-close]"].map(q => document.querySelector("#extBar " + q).getBoundingClientRect());
      return text.width > 220 && fix.top >= text.bottom && shut.top < fix.top;
    });
    if (process.env.NARROW_SHOT) await page.screenshot({path: process.env.NARROW_SHOT});
    await page.setViewportSize({width: 1280, height: 900});
    await bar.getByRole("button", {name: "AI に直してもらう"}).waitFor();
    if (process.env.SHOT) await page.screenshot({path: process.env.SHOT});
    await page.goto(origin + "/#/packs?tab=create");
    await page.getByRole("heading", {name: "自分の改造"}).waitFor();
    await page.locator('[data-pk-doc="today-note"] [data-ext-ask]:not([data-ext-share])').waitFor();
    // One line each however long the description is, and the error of the broken one on its own line
    const long = page.locator('.pk-ext[data-pk-doc="today-note"]');
    assert.ok((await long.boundingBox()).height < 90, "a long description does not stretch the row");
    await page.locator('.pk-ext[data-pk-doc="broken"] .pk-err').getByText("試験のエラー").waitFor();
    if (process.env.CREATE_SHOT) await page.screenshot({path: process.env.CREATE_SHOT, fullPage: true});
    await bar.getByRole("button", {name: "止める"}).click();
    await page.waitForFunction(() => typeof EXT_LOADED !== "undefined" && EXT_LOADED.some(x => x.id === "broken" && !x.enabled));   // after the reload
    await page.locator('.pk-ext[data-pk-doc="broken"] .pk-toggle').getByText("停止中").waitFor();
    await bar.waitFor({state: "detached"});
    assert.match(fs.readFileSync(path.join(ws, "extensions/broken/extension.yaml"), "utf8"), /enabled: false/);

    // Safe mode: no extensions, no skin, a bar to go back
    await page.goto(origin + "/?safe#/today");
    await page.locator("#view[data-route='today'] .hero").waitFor();
    await bar.getByText("セーフモード").waitFor();
    assert.equal(await note.count(), 0, "extensions are not loaded in safe mode");
    assert.equal(await page.evaluate(() => EXT_LOADED.find(x => x.id === "today-note").safe), true);
    assert.equal(await page.evaluate(() => fetch("/skin/skin-aurora.css").then(r => r.text())), "", "safe mode keeps the standard look");
    if (process.env.SAFE_SHOT) await page.screenshot({path: process.env.SAFE_SHOT});
    await bar.getByRole("button", {name: "通常に戻す"}).click();
    await page.waitForURL(origin + "/#/today");
    await note.waitFor();
    assert.equal(await bar.count(), 0);

    // Switched off and on again on the Packs screen
    const inUse = page.locator('[data-pack-ext="today-note"]');
    const scripts = () => page.evaluate(() => document.querySelectorAll('script[src*="/ext/today-note/"]').length);
    await page.goto(origin + "/#/packs?tab=create");
    for (const on of [false, true]) {
      await inUse.setChecked(on);
      await page.waitForFunction(on => D.pack_extensions.find(x => x.id === "today-note").enabled === on, on);
      await page.reload();
      await inUse.waitFor();
      await page.waitForFunction(() => typeof EXT_LOADED !== "undefined");
      assert.equal(await inUse.isChecked(), on);
      assert.equal(await scripts(), on ? 1 : 0, "the switch decides whether the code is loaded");
    }
    await page.goto(origin + "/#/today");
    await note.waitFor();

    // Changed code stops until it is approved again
    fs.appendFileSync(path.join(ws, "extensions/today-note/main.js"), "// changed\n");
    await page.reload();
    await bar.getByText("自分の改造「今日のひとこと」のコードが変わりました。許可すると動きます。").waitFor();
    assert.equal(await note.count(), 0);
    if (process.env.CHANGED_SHOT) await page.screenshot({path: process.env.CHANGED_SHOT});

    // For an hour the changes of this one run unasked, until it is ended on the Packs screen
    await bar.getByRole("button", {name: "コードを確かめる"}).click();
    const file = review.locator(".ext-review-file").first();
    await file.locator("summary").click();
    assert.match(await file.locator(".ext-review-diff").innerText(), /\/\/ changed/);
    assert.equal(await file.locator("pre").isVisible(), false);   // what changed first, the whole file on request
    await file.getByRole("button", {name: "ファイル全体を見る"}).click();
    assert.match(await file.locator("pre").innerText(), /Bridge\.slot/);
    await review.getByLabel("1時間は、変更しても聞かない").check();
    if (process.env.HOUR_SHOT) await page.screenshot({path: process.env.HOUR_SHOT});
    await review.getByRole("button", {name: "許可する"}).click();
    await note.waitFor();
    fs.appendFileSync(path.join(ws, "extensions/today-note/main.js"), "// changed again\n");
    await page.reload();
    await note.waitFor();
    assert.equal(await bar.count(), 0);
    await page.goto(origin + "/#/packs?tab=create");
    const row = page.locator('.pk-ext[data-pk-doc="today-note"]');
    await row.getByText("まで、変更しても聞きません").waitFor();
    if (process.env.ROW_SHOT) await row.screenshot({path: process.env.ROW_SHOT});
    await row.getByRole("button", {name: "今すぐ終える"}).click();
    await bar.getByText("のコードが変わりました").waitFor();
    await row.getByText("許可が必要").waitFor();
    assert.deepEqual(errors, []);
    console.log("extension-safe: slot, broken notice and turn off, safe mode and back passed");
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
