// node tests/screen-chat-history.browser.cjs <playwright-core> <chromium or ->
// A conversation started beside a screen is found there again after its pane is closed and the page is reloaded.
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
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "screen-history-")), home = fs.mkdtempSync(path.join(os.tmpdir(), "screen-history-home-"));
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
    page.on("pageerror", (e) => errors.push(e.stack || e.message));

    // The stand-in server keeps what the real one keeps: the screen sent with the first message.
    const OLD = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222";
    const ago = (hours) => new Date(Date.now() - hours * 3600e3).toISOString();
    const row = (id, title, updated, from_screen) => ({ id, title, cwd: ws, agent: "claude", app: true, updated, ...(from_screen ? { from_screen } : {}) });
    const sessions = [row(OLD, "先週の相談", ago(72), "guide"), row(OTHER, "別の画面の会話", ago(1), "today")];
    const histories = { [OLD]: [{ role: "user", text: "先週の質問" }, { role: "assistant", text: "先週の返事" }], [OTHER]: [{ role: "user", text: "ほかの質問" }] };
    const agents = [{ id: "claude", label: "Claude Code", ok: true, models: [["", "既定"]], modes: [["safe", "編集だけ"]] }];
    const sent = [];
    await page.route((url) => url.pathname === "/api/chat", (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        if (!body.message) return route.fulfill({ json: { limits: null } });
        sent.push(body);
        const id = body.session || `33333333-3333-4333-8333-${String(sent.length).padStart(12, "0")}`;
        if (!body.session) sessions.push(row(id, body.message.split("\n").at(-1), ago(0), body.from_screen));
        (histories[id] ||= []).push({ role: "user", text: body.message }, { role: "assistant", text: "返事 " + sent.length });
        return route.fulfill({ json: { job: "demo-" + sent.length + "." + id } });
      }
      const sid = new URL(request.url()).searchParams.get("session");
      return route.fulfill({ json: sid ? { history: histories[sid] || [] } : { sessions, running: [], agents, cli: true } });
    });
    await page.route("**/api/chat/stream?job=demo-*", (route) => {
      const [n, id] = new URL(route.request().url()).searchParams.get("job").slice(5).split(".");
      const result = { done: true, next: 3, events: [{ k: "init", session: id }, { k: "text", id: "1", text: "返事 " + n }, { k: "done", ok: true }] };
      return route.fulfill({ contentType: "text/event-stream", body: "data: " + JSON.stringify(result) + "\n\n" });
    });

    const fab = page.locator("#packAiBtn"), box = page.locator("#screenChat"), input = box.locator(".chat-input");
    const past = box.locator("[data-screen-history]"), fresh = box.locator("[data-screen-new]"), items = page.locator("[data-screen-session]");
    const shot = (name) => process.env.SHOTS && page.screenshot({ path: path.join(process.env.SHOTS, name + ".png") });
    const listed = (n) => page.waitForFunction((count) => CH.list?.length === count, n);

    // An old conversation is not continued by itself, but it is one press away
    await page.goto(origin + "/#/guide");
    await fab.click();
    await input.waitFor();
    assert.equal(await box.locator(".chat-msg").count(), 0);
    assert.equal(await fresh.count(), 0, "an empty composer is already a new conversation");
    await past.click();
    assert.deepEqual(await items.locator("span:first-child").allTextContents(), ["先週の相談"], "only the conversations of this screen");
    await shot("history-empty");
    await page.keyboard.press("Escape");
    assert.equal(await past.evaluate((b) => b === document.activeElement), true, "focus returns to the button that opened the menu");

    // The first message says which screen it came from; a follow-up does not
    await input.fill("最初の質問");
    await input.press("Enter");
    await box.getByText("返事 1", { exact: true }).waitFor();
    assert.equal(sent[0].from_screen, "guide");
    await listed(3);
    await input.fill("続き");
    await input.press("Enter");
    await box.getByText("返事 2", { exact: true }).waitFor();
    assert.equal(sent[1].from_screen, undefined);
    const first = sent[1].session;

    // Close the window it left in the chat screen, reload, and come back
    await box.locator("[data-screen-fold]").click();
    await page.goto(origin + "/#/chat");
    await page.evaluate(async () => { CH.panes.splice(0, CH.panes.length, chatPane()); CH.ap = 0; chatSavePanes(); render(false); });
    await page.goto(origin + "/#/guide");
    await page.reload();
    await fab.click();
    await box.getByText("返事 2", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => CH.cur), first);
    assert.equal(new URL(page.url()).hash, "#/guide");
    await shot("resumed");
    await input.fill("再開後の質問");
    await input.press("Enter");
    await box.getByText("返事 3", { exact: true }).waitFor();
    assert.equal(sent[2].session, first);

    // A fresh conversation and an old one take over the same window
    const panes = await page.evaluate(() => CH.panes.length);
    await fresh.click();
    await page.waitForFunction(() => !CH.cur && document.querySelector("#screenChat.empty-chat .chat-input"));
    await input.fill("書きかけ");
    await past.click();
    assert.equal(await items.count(), 2);
    await items.filter({ hasText: "先週の相談" }).click();
    await box.getByText("先週の返事").waitFor();
    assert.equal(await input.inputValue(), "書きかけ", "an unsent question follows into the picked conversation");
    assert.equal(await page.evaluate(() => CH.panes.length), panes);
    await past.click();
    assert.equal(await page.locator("[data-screen-session][aria-current]").getAttribute("data-screen-session"), OLD);
    await shot("history-open");
    await items.filter({ hasText: "最初の質問" }).click();
    await box.getByText("返事 3", { exact: true }).waitFor();

    // Leaving an untouched new conversation brings the previous one back
    await fresh.click();
    await page.waitForFunction(() => !CH.cur && document.querySelector("#screenChat.empty-chat .chat-input"));
    await page.keyboard.press("Escape");
    await box.waitFor({ state: "detached" });
    await fab.click();
    await box.getByText("返事 3", { exact: true }).waitFor();

    // A screen opened next continues its own conversation
    await box.locator("[data-screen-fold]").click();
    await page.goto(origin + "/#/today");
    await fab.click();
    await box.getByText("ほかの質問").waitFor();
    assert.equal(await past.count(), 0, "nothing else was started here");
    assert.deepEqual(errors, []);
    console.log("screen-chat-history: resume, history, new conversation and drafts passed");
  } finally {
    await browser?.close();
    if (server && server.exitCode === null) { const stopped = once(server, "exit"); server.kill(); await stopped; }
    for (const dir of [ws, home]) fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
