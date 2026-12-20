// node tests/weekly-review.browser.cjs <playwright-core> <test Chromium or ->
// The weekly report shows what happened by itself, and the KPT talk starts beside the Review screen.
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const launchChromium = require("./browser-launch.cjs");

(async () => {
  const app = path.resolve(__dirname, "..");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "screen-point-test-"));
  const ws = path.join(temp, "workspace"), home = path.join(temp, "home");
  let browser, server;
  try {
    fs.cpSync(path.join(app, "template/workspace"), ws, { recursive: true });
    fs.mkdirSync(home);
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({ installed_official: [], enabled: [], catalogs: [] }));
    const now = new Date(), iso = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
    fs.writeFileSync(path.join(ws, "data/projects/web.yaml"), `id: web
prefix: WEB
name: Web サイト
short: Web
status: active
color: 2
tasks:
  - {id: WEB-1, title: 構成を決める, status: waiting, waiting_for: 返事, waiting_since: ${iso(now)}, last_touched: ${iso(now)}}
`);
    const probe = net.createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise((resolve) => probe.close(resolve));
    const origin = `http://127.0.0.1:${port}`;
    const libs = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], { encoding: "utf8" }).trim();
    server = spawn("python3", [path.join(app, "tools/tasks.py"), "serve", String(port)], {
      cwd: ws, stdio: "ignore",
      env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, BRIDGE_HOME: ws, BRIDGE_AUTORELOAD: "0", PYTHONUTF8: "1", PYTHONUSERBASE: libs },
    });
    for (let i = 0; ; i++) {
      try { if ((await fetch(origin + "/data.js")).ok) break; } catch {}
      if (i > 120 || server.exitCode !== null) throw Error("the test server did not start");
      await delay(150);
    }

    browser = await launchChromium();
    const page = await browser.newPage({ viewport: { width: 1360, height: 860 }, reducedMotion: "reduce", locale: "ja-JP", timezoneId: "Asia/Tokyo" });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.stack || e.message));
    await page.addInitScript(() => { localStorage.setItem("focus-start-hide", "1"); localStorage.setItem("focus-first-steps-hide", "1"); });
    const sent = [];
    let reply = "";
    await page.route("**/api/chat", (route) => {
      const body = route.request().postDataJSON?.();
      if (body?.action === "limits") return route.fulfill({ json: { limits: null } });
      if (!body?.message) return route.continue();
      sent.push(body);
      return route.fulfill({ json: { job: "demo-" + sent.length } });
    });
    await page.route("**/api/chat/stream?job=demo-*", (route) => route.fulfill({ contentType: "text/event-stream",
      body: "data: " + JSON.stringify({ done: true, next: 3, events: [{ k: "init", session: "11111111-1111-4111-8111-111111111111" },
        { k: "text", id: String(sent.length), text: reply }, { k: "done", ok: true }] }) + "\n\n" }));

    const chat = page.locator("#screenChat"), input = chat.locator(".chat-input");
    const button = page.locator("[data-weekly-ask]"), panel = page.locator(".wk-panel");
    await page.goto(origin + "/#/retro");
    await button.waitFor();
    assert.match(await panel.innerText(), /構成を決める/, "the facts are there without a report");
    assert.equal(fs.existsSync(path.join(ws, "data/weekly")) && fs.readdirSync(path.join(ws, "data/weekly")).some((f) => /^\d/.test(f)), false, "looking writes no file");
    const key = await button.getAttribute("data-weekly-ask");

    // Draft: the request waits in the composer, on the same screen
    await page.evaluate(async () => { await loadChat(); CH.askMode = "draft"; });
    await button.click();
    await input.waitFor();
    await page.waitForFunction((k) => document.querySelector("#screenChat .chat-input").value.includes("/weekly " + k), key);
    assert.equal(sent.length, 0);
    assert.equal(await page.evaluate(() => location.hash), "#/retro");
    await input.fill("");
    await chat.locator("[data-screen-fold]").click();

    // Send: it starts right away, names the week and keeps the screen
    await page.evaluate(() => { CH.askMode = "send"; });
    reply = "Keep の候補: 朝に計画を見直せた。";
    await button.click();
    await chat.getByText("Keep の候補").waitFor();
    assert.equal(sent.length, 1);
    assert.ok(sent[0].message.includes("/weekly " + key));
    assert.match(sent[0].title, /^週報と KPT/);
    assert.equal(await page.evaluate(() => location.hash), "#/retro");
    if (process.env.SHOT) { await panel.scrollIntoViewIfNeeded(); await page.screenshot({ path: process.env.SHOT }); }

    // A report without KPT keeps the button; a filled one does not need it
    const report = (keep) => `# 週報\n\n## KPT\n\n### Keep\n\n- ${keep}\n\n### Problem\n\n- （未記入）\n\n### Try\n\n- （未記入）\n`;
    fs.mkdirSync(path.join(ws, "data/weekly"), { recursive: true });
    const show = async (keep) => {
      fs.writeFileSync(path.join(ws, `data/weekly/${key}.md`), report(keep));
      execFileSync("python3", [path.join(app, "tools/tasks.py"), "html"], { cwd: ws, stdio: "ignore", env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, BRIDGE_HOME: ws, PYTHONUTF8: "1", PYTHONUSERBASE: libs } });
      await page.reload();
      await page.locator(".kpt-grid").waitFor();
    };
    await show("（未記入）");
    assert.equal(await button.count(), 1);
    await show("朝に計画を見直す");
    assert.equal(await button.count(), 0);
    assert.deepEqual(errors, []);
    console.log("ok: the weekly review starts beside the Review screen");
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
