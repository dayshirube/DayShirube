// node tests/pack-propose.browser.cjs <playwright-core> <test Chromium or ->
// "Propose to everyone" from the Create tab: what blocks the proposal (with "Ask AI to fix it"), the GitHub sign-in hint,
// and sending once the author checked the contents. GitHub is never contacted: the login and the send are stubbed.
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
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "pack-propose-test-"));
  const ws = path.join(temp, "workspace"), testHome = path.join(temp, "home");
  let browser, server, serverLog = "";
  const errors = [];
  try {
    fs.cpSync(path.join(app, "template/workspace"), ws, {recursive: true});
    fs.mkdirSync(testHome);
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({installed_official: [], enabled: [], catalogs: []}));
    const pythonLibs = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], {encoding: "utf8"}).trim();
    const env = {PATH: process.env.PATH, HOME: testHome, USERPROFILE: testHome, BRIDGE_HOME: ws,
      BRIDGE_AUTORELOAD: "0", PYTHONUTF8: "1", PYTHONUSERBASE: pythonLibs};
    execFileSync("python3", [path.join(app, "tools/tasks.py"), "pack", "new", "my-board", "Board for test"], {cwd: ws, env});
    fs.mkdirSync(path.join(ws, "data/developer_profiles"), {recursive: true});
    fs.writeFileSync(path.join(ws, "data/developer_profiles/local.json"), JSON.stringify({author: "Example", id: "example-dev"}));
    fs.mkdirSync(path.join(ws, "packs/my-board/docs"), {recursive: true});
    fs.copyFileSync(path.join(app, "app/brand/bridge-180.png"), path.join(ws, "packs/my-board/docs/shot.png"));
    const manifest = path.join(ws, "packs/my-board/pack.yaml");
    fs.writeFileSync(manifest, fs.readFileSync(manifest, "utf8").replace(/\nauthor_id:.*/, '\nauthor_id: ""').replace(/\nicon:.*/, '\nicon: "M3 3h18v18H3Z"'));

    const port = await availablePort();
    const origin = `http://127.0.0.1:${port}`;
    server = spawn("python3", [path.join(app, "tools/tasks.py"), "serve", String(port)], {cwd: ws, env, stdio: ["ignore", "ignore", "pipe"]});
    server.stderr.on("data", chunk => { serverLog = (serverLog + chunk).slice(-3000); });
    for (let i = 0; i < 120 && server.exitCode === null; i++) {
      try { if ((await fetch(origin + "/packs.js")).ok) break; } catch {}
      await delay(150);
    }
    browser = await launchChromium();
    const page = await browser.newPage({viewport: {width: 1280, height: 900}, reducedMotion: "reduce", locale: "ja-JP"});
    page.setDefaultTimeout(10000);
    page.on("pageerror", e => errors.push(e.stack || e.message));
    let signedIn = false, sent = null;
    await page.route("**/api/pack-catalog", async (route) => {
      const body = route.request().postDataJSON() || {};
      if (body.action === "propose") { sent = body; return route.fulfill({json: {proposal: {version: "0.1.0", number: 12, reused: false,
        url: "https://github.com/dayshirube/packs/pull/12"}}}); }
      if (body.action !== "propose-check") return route.continue();
      const res = await route.fetch(), json = await res.json();
      if (signedIn) json.github = {gh: true, login: "example"};
      return route.fulfill({response: res, json});
    });
    await page.route("**/api/chat", route => route.request().method() === "POST" && route.request().postDataJSON()?.action === "limits"
      ? route.fulfill({json: {limits: null}}) : route.continue());

    const openDialog = async () => {
      await page.goto(origin + "/#/packs?tab=create");
      const card = page.locator('[data-pk-doc="my-board"]');
      await card.locator(".pk-manage-menu summary").click();
      await card.getByRole("button", {name: "みんなに公開を申請"}).click();
      const dialog = page.locator(".pk-propose-dialog");
      await dialog.waitFor();
      return dialog;
    };

    // Without author_id the proposal is blocked, with a fix-it draft for the AI; not signed in shows the command
    let dialog = await openDialog();
    await dialog.getByText("pack.yaml に author_id: example-dev を書いてください").waitFor();
    await dialog.getByText("gh auth login --web").waitFor();
    assert.equal(await dialog.locator("[data-pk-propose-ok]").isDisabled(), true);
    assert.equal(await dialog.locator("[data-pk-propose-send]").isDisabled(), true);
    if (process.env.BLOCK_SHOT) await dialog.screenshot({path: process.env.BLOCK_SHOT});
    await dialog.getByRole("button", {name: "AI に直してもらう"}).click();
    await page.waitForFunction(() => route() === "packs" && document.querySelector("#screenChat") && /author_id: example-dev/.test(CH.panes[CH.ap].draft));

    // Fixed and signed in: the author confirms, then the proposal is sent once
    fs.writeFileSync(manifest, fs.readFileSync(manifest, "utf8").replace('\nauthor_id: ""', "\nauthor_id: example-dev"));
    signedIn = true;
    dialog = await openDialog();
    await dialog.getByText("GitHub: @example で申請します").waitFor();
    assert.equal(await dialog.locator(".pk-propose-block").count(), 0);
    // Files are grouped by folder, with sizes and the AI instructions marked
    const skill = dialog.locator(".pk-pf-file", {hasText: "SKILL.md"});
    await skill.locator(".pk-pf-tag.ai").waitFor();
    assert.match(await skill.locator(".pk-pf-size").innerText(), /\d+ (B|KB)/);
    assert.ok(await dialog.locator(".pk-pf-dir", {hasText: "skills/my-board/"}).count() === 1);
    // Images are shown in the dialog and a press enlarges one
    const image = dialog.locator("[data-pk-propose-image]").first();
    const before = (await image.boundingBox()).width;
    await image.click();
    assert.equal(await image.getAttribute("aria-expanded"), "true");
    assert.ok((await image.boundingBox()).width > before * 2);
    await image.click();
    assert.equal(await image.getAttribute("aria-expanded"), "false");
    // The author decides about remixes first; the files are prepared again with that choice
    const send = dialog.locator("[data-pk-propose-send]"), ok = dialog.locator("[data-pk-propose-ok]");
    assert.equal(await ok.isDisabled(), true, "undecided sharing holds the proposal");
    const before0 = await dialog.getAttribute("data-candidate");
    const toggles = []; page.on("request", r => { if (r.url().endsWith("/api/packs")) toggles.push(r.postData()); });
    await dialog.locator('[data-pk-propose-sharing][value="open"]').check();
    await page.waitForFunction((id) => document.querySelector(".pk-propose-dialog").dataset.candidate !== id, before0);
    assert.match(fs.readFileSync(manifest, "utf8"), /\nsharing: open/);
    assert.equal(await dialog.locator('[data-pk-propose-sharing][value="open"]').isChecked(), true);
    assert.equal(await send.isDisabled(), true, "the author confirms the contents first");
    await dialog.locator("[data-pk-propose-ok]").check();
    assert.deepEqual(toggles, [], "choices in the dialog are not the pack's on/off switch");
    if (process.env.SHOT) await dialog.screenshot({path: process.env.SHOT});
    await send.click();
    await dialog.getByRole("heading", {name: "申請しました"}).waitFor();
    assert.equal(await dialog.getByRole("link", {name: "GitHub で見る"}).getAttribute("href"), "https://github.com/dayshirube/packs/pull/12");
    assert.equal(sent.id, "my-board");
    assert.match(sent.candidate, /^my-board-/);
    if (process.env.DONE_SHOT) await dialog.screenshot({path: process.env.DONE_SHOT});
    assert.deepEqual(errors, []);
    console.log("pack-propose: blocked with fix draft, sign-in hint, confirm and send passed");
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
