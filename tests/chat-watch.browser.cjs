// The "AI's screen" tab: pictures from the AI's tools and the hidden browser of a test, beside the chat.
// Usage: node tests/chat-watch.browser.cjs <playwright-core> [-] [url] [folder for screenshots]
const assert = require("node:assert/strict");
const path = require("node:path");
const launchChromium = require("./browser-launch.cjs");

const shot = (color, title) => `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="560"><rect width="900" height="560" fill="${color}"/><rect x="60" y="60" width="780" height="440" rx="18" fill="#fff"/><text x="100" y="130" font-size="34" font-family="sans-serif">${title}</text></svg>`;

(async () => {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const sid = "watch-fixture", job = "job-watch", at = Date.now();
    const history = [{ role: "user", text: "仮想 Mac で確かめて" }];
    const events = [
      { k: "init", session: sid, agent: "codex" },
      { k: "tool", name: "cua_repl.js", text: "", app: "Tart", doing: "ログイン画面を確認中" },
      { k: "image", bid: "a", paths: ["/shots/login.png"], app: "Tart", doing: "ログイン画面を確認中", at: at - 200_000 },
    ];
    let done = false, frames = [], asked = 0;
    await page.addInitScript((id) => {
      if (window === top) localStorage.setItem("focus-chat-panes", JSON.stringify([{ cur: id, agent: "codex" }]));
    }, sid);
    await page.route((url) => url.pathname === "/api/chat", (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (query.has("job")) return route.fulfill({ json: { events: events.slice(+query.get("since")), next: events.length, done, session: sid } });
      return route.fulfill({ json: query.has("session") ? { history } : {
        sessions: [{ id: sid, cwd: "/tmp", title: "仮想 Mac の確認", agent: "codex" }],
        running: done ? [] : [{ job, session: sid, started: new Date().toISOString(), agent: "codex" }],
        agents: [{ id: "codex", label: "Codex", ok: true, models: [["", "既定"]], modes: [["safe", "許可"]] }], cli: true } });
    });
    await page.route((url) => url.pathname === "/api/chat/stream", (route) => route.fulfill({ contentType: "text/event-stream", body: "" }));
    const picture = (route, color, title) => route.fulfill({ contentType: "image/svg+xml", body: shot(color, title) });
    await page.route((url) => url.pathname === "/api/raw" && url.searchParams.get("path")?.startsWith("/shots/"), (route) =>
      picture(route, "#5b7fa6", new URL(route.request().url()).searchParams.get("path")));
    await page.route((url) => url.pathname === "/api/chat-watch", (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (query.has("frame")) return picture(route, "#4f9d86", "Frame " + query.get("v"));
      asked++;
      return route.fulfill({ json: { frames } });
    });
    const origin = process.argv[4] || "http://127.0.0.1:8976";
    // Exercise the first polling check before the deferred router has loaded.
    await page.route(url => url.pathname === "/js/features/chat-watch.js", async route => {
      const response = await route.fetch();
      await route.fulfill({response, body: (await response.text()) + "\nwindow.earlyChatVisible = chatVisible();"});
    });
    await page.goto(origin + "/#/chat", { waitUntil: "commit" });

    // The real server: nothing for an unknown reply, and only frames of its own folder
    const ask = (query) => fetch(`${origin}/api/chat-watch?${query}`, { headers: { "X-Focus": "1" } });
    assert.deepEqual(await (await ask("job=nope")).json(), { frames: [] });
    for (const query of ["job=nope&frame=x", "job=nope&frame=..%2F..%2Fx", "job=..&frame=x"]) assert.equal((await ask(query)).status, 404, query);

    const open = page.locator(".chat-status [data-chat-watch]");
    await open.waitFor();
    assert.equal(await page.evaluate(() => window.earlyChatVisible), false);
    assert.match(await page.locator(".chat-status").innerText(), /Tart を操作中/);
    assert.match(await page.locator(".chat-browser-activity").innerText(), /Tart (を操作中|の操作)\s*ログイン画面を確認中/);
    await open.click();
    const tab = page.locator('[data-chp="watch"]'), main = tab.locator(".cwatch-main");
    await main.locator("img").waitFor();
    assert.match(await main.innerText(), /Tart\s*ログイン画面を確認中\s*3分前の画面/);
    assert.equal(await tab.locator(".cwatch-strip").isVisible(), false);

    // The next picture is followed; an earlier one stays once picked
    events.push({ k: "tool", name: "Bash", text: "make check", say: "コマンドを実行します。" },
      { k: "image", bid: "b", paths: ["/shots/desktop.png"], app: "Tart", doing: "デスクトップを確認中", at: Date.now() });
    await main.getByText("デスクトップを確認中").waitFor();
    assert.equal(await tab.locator(".cwatch-strip button").count(), 2);
    await tab.locator(".cwatch-strip button").first().click();
    await main.getByText("ログイン画面を確認中").waitFor();

    // A hidden test browser appears without moving the picked picture
    frames = [{ id: "1-a", name: "chat-tools", page: "/#/chat", at: Date.now(), open: true }];
    events.push({ k: "tool", name: "Bash", text: "python3 tests/verify.py", say: "画面の試験を動かします。" });
    await tab.locator(".cwatch-strip button").nth(2).waitFor();
    assert.match(await main.innerText(), /ログイン画面を確認中/);
    await tab.locator("[data-cwatch-latest]").click();
    await main.getByText("chat-tools · /#/chat").waitFor();
    assert.match(await main.innerText(), /テスト中のブラウザー[\s\S]*表示中/);
    await page.locator(".cwatch-dot").waitFor();
    frames = [{ ...frames[0], at: Date.now() + 5 }];
    await page.waitForFunction((v) => document.querySelector(".cwatch-main img")?.src.endsWith("v=" + v), frames[0].at);
    if (process.argv[5]) await page.screenshot({ path: path.join(process.argv[5], "chat-watch.png") });

    // The picture opens large
    await main.locator("[data-img-zoom]").click();
    await page.keyboard.press("Escape");
    assert.equal(await tab.isVisible(), true);

    // After the reply the pictures stay, the test browser does not
    done = true; frames = [];
    events.push({ k: "text", id: "t", text: "確かめました。" }, { k: "done", ok: true, session: sid });
    await main.getByText("デスクトップを確認中").waitFor();
    assert.equal(await tab.locator(".cwatch-strip button").count(), 2);
    assert.equal(await tab.locator(".cwatch-now").isVisible(), false);
    const before = asked;
    await page.waitForTimeout(2500);
    assert.equal(asked, before, "no requests once the reply has ended");
    assert.deepEqual(errors, []);
    console.log("chat-watch: ok");
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
