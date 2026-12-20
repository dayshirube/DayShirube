// node tests/chat-list-reading.browser.cjs <playwright-core> <chromium or ->
// While the server is still reading a long history: the AI pane opens, the list shows what is there and fills in by itself.
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const launch = require("./browser-launch.cjs");
const core = path.resolve(__dirname, "..");

(async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "chat-reading-")), home = fs.mkdtempSync(path.join(os.tmpdir(), "chat-reading-home-"));
  const PYTHONUSERBASE = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], { encoding: "utf8" }).trim();
  let server, browser;
  try {
    fs.cpSync(path.join(core, "template/workspace"), ws, { recursive: true });
    const probe = net.createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port, origin = "http://127.0.0.1:" + port;
    await new Promise((done) => probe.close(done));
    server = spawn("python3", [path.join(core, "tools/tasks.py"), "serve", String(port)], { cwd: ws, env: { ...process.env, HOME: home, USERPROFILE: home, PYTHONUSERBASE, BRIDGE_HOME: ws }, stdio: "ignore" });
    for (let i = 0; ; i++) {
      try { const res = await fetch(origin + "/data.js"); await res.arrayBuffer(); if (res.ok) break; } catch {}
      if (i === 300 || server.exitCode !== null) throw Error("the test server did not start");
      await new Promise((done) => setTimeout(done, 100));
    }
    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: "ja-JP", reducedMotion: "reduce" }), errors = [];
    page.setDefaultTimeout(15000);
    page.on("pageerror", (e) => errors.push(e.message));
    const row = (id) => ({ id, title: "会話 " + id, cwd: "/example/Project", agent: "claude", updated: "2026-01-01T00:00:00Z" });
    const agents = [{ id: "claude", label: "Claude Code", ok: true, models: [["", "既定"]], modes: [["safe", "編集だけ"]] }];
    let answer = { sessions: [], reading: true }, calls = 0;
    await page.route((url) => url.pathname === "/api/chat", (route) => {
      if (new URL(route.request().url()).search) return route.fulfill({ json: { sessions: {}, history: [] } });
      calls++;
      return route.fulfill({ json: { running: [], agents, cli: true, ...answer } });
    });
    await page.goto(origin + "/#/guide");
    await page.locator("#packAiBtn").click();
    await page.locator("#screenChat textarea").waitFor();

    const list = page.locator(".chat-side-list"), ids = () => list.locator("[data-chat-open]").evaluateAll((xs) => xs.map((x) => x.dataset.chatOpen).sort());
    await page.goto(origin + "/#/chat");
    await list.getByText("読み込み中…").waitFor();
    assert.equal(await list.getByText("まだ会話はありません").count(), 0);
    answer = { sessions: [row("new")], reading: true };
    await list.locator('[data-chat-open="new"]').waitFor();
    await list.getByText("読み込み中…").waitFor();
    answer = { sessions: [row("other")], reading: true };   // rows already shown stay until the read is complete
    await list.locator('[data-chat-open="other"]').waitFor();
    assert.deepEqual(await ids(), ["new", "other"]);
    answer = { sessions: [row("new"), row("old")], reading: false };
    await list.locator('[data-chat-open="old"]').waitFor();
    await list.getByText("読み込み中…").waitFor({ state: "detached" });
    assert.deepEqual(await ids(), ["new", "old"]);
    const settled = calls;
    await page.waitForTimeout(2500);
    assert.equal(calls, settled, "asks again only while the server is reading");
    assert.deepEqual(errors, []);
    console.log("ok chat-list-reading");
  } finally {
    await browser?.close().catch(() => {});
    server?.kill();
    for (const dir of [ws, home]) fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
