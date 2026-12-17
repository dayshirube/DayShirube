// node tests/screen-point.browser.cjs <playwright-core> <test Chromium or ->
// A reply to a question asked beside the Today screen lights up the places it talks about.
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const launchChromium = require("./browser-launch.cjs");

const DAY = "2026-12-16", NEXT = "2026-12-17";   // Wednesday and Thursday
const plan = (day, title) => `# ${day}(水)

## 今日のゴール
1. 構成を1つに絞る

## 時間割
| 時間 | 内容 | タスク | 一手 |
|---|---|---|---|
| 09:00-11:00 | 🎯 ${title} | WEB-1 | 3案を比べる |
| 13:00-13:50 | 🎯 定例の準備 | WEB-3 | - |
| 14:00-15:00 | 🗓 定例 | - | - |
| 17:00-17:30 | 📝 棚卸 | - | - |
`;

(async () => {
  const app = path.resolve(__dirname, "..");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "screen-point-test-"));
  const ws = path.join(temp, "workspace"), home = path.join(temp, "home");
  let browser, server;
  try {
    fs.cpSync(path.join(app, "template/workspace"), ws, { recursive: true });
    fs.mkdirSync(home);
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({ installed_official: [], enabled: [], catalogs: [] }));
    fs.writeFileSync(path.join(ws, "data/projects/web.yaml"), `id: web
prefix: WEB
name: Web サイト
short: Web
status: active
color: 2
tasks:
  - {id: WEB-1, title: 構成を決める, status: doing, due: ${NEXT}, last_touched: ${DAY}}
  - {id: WEB-2, title: 見積もりをもらう, status: waiting, due: 2026-12-24, waiting_for: 見積もり, waiting_since: ${DAY}, last_touched: ${DAY}}
  - {id: WEB-3, title: 公開日を決める, status: todo, due: ${DAY}, last_touched: ${DAY}}
`);
    fs.mkdirSync(path.join(ws, "data/daily"), { recursive: true });
    fs.writeFileSync(path.join(ws, `data/daily/${DAY}.md`), plan(DAY, "構成を決める"));
    fs.writeFileSync(path.join(ws, `data/daily/${NEXT}.md`), plan(NEXT, "原稿を書く"));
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
    await page.clock.setSystemTime(new Date(`${DAY}T10:40:00+09:00`));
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

    const rings = page.locator(".screen-point i:not(.off)");
    const chat = page.locator("#screenChat"), input = chat.locator(".chat-input");
    const ask = async (text) => { await input.fill(text); await input.press("Enter"); };
    // The ring surrounds its target, inside the window and clear of the chat
    const around = async (n, selector) => {
      await page.waitForFunction(([n, selector]) => {
        const ring = document.querySelector(`.screen-point i[data-n="${n}"]:not(.off)`)?.getBoundingClientRect();
        const el = document.querySelector(selector)?.getBoundingClientRect();
        return ring && el && Math.abs(ring.left - (el.left - 5)) < 2 && Math.abs(ring.top - (el.top - 5)) < 2 && ring.bottom <= innerHeight;
      }, [String(n), selector]);
    };

    await page.goto(origin + "/#/today");
    await page.locator("#packAiBtn").click();
    await input.waitFor();
    reply = `[13:00 の枠](#point:${DAY}/13:00)で[WEB-3](#point:${DAY}/WEB-3)を進めましょう。13時の枠は[ここ](#point:${DAY}/13:00)です。`;
    await ask("午後は何から？");
    await rings.first().waitFor();
    assert.deepEqual(sent[0].screen, { route: "today", day: DAY });
    assert.equal(await page.locator(".screen-point i").count(), 2, "one ring per place");
    await around(1, '.tl-block[data-s="780"]');
    assert.match(await page.evaluate(() => document.querySelector(".screen-point").style.clipPath), /^path\(evenodd/, "the chat window is cut out");
    const buttons = chat.locator("[data-screen-point]");
    assert.deepEqual(await buttons.evaluateAll((all) => all.map((b) => [b.textContent, b.dataset.n])), [["13:00 の枠", "1"], ["WEB-3", "2"], ["ここ", "1"]]);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

    // The screen stays usable, and a click on it puts the rings away
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector(".screen-point")).pointerEvents), "none");
    await page.locator(".hero h1").click();
    await page.locator(".screen-point").waitFor({ state: "detached" });
    await buttons.nth(1).click();
    await around(2, '#sec-focus [data-task="WEB-3"]');

    // A repaint replaces the elements; the ring finds the place again
    await page.evaluate(() => render(false));
    await around(2, '#sec-focus [data-task="WEB-3"]');

    // Named places, and at most three of them
    reply = ["now", "goals", "waiting", "load"].map((p) => `[${p}](#point:${DAY}/${p})`).join(" ");
    await ask("ほかには？");
    await page.waitForFunction(() => document.querySelectorAll(".screen-point i").length === 3);
    assert.equal(sent[1].screen.day, DAY, "follow-up questions name the screen too");
    assert.equal(await chat.locator(".chat-msg.ai").last().locator("[data-screen-point]").count(), 3);
    assert.match(await chat.locator(".chat-msg.ai").last().innerText(), /load/, "words of extra links stay");

    // A reply without links still points at the tasks and slots it mentions, but not at end times or the choices
    reply = `11:00 までに WEB-3 を決めて、14:00 の定例で WEB-3 を出します。\n\n\`\`\`choices\n次は？\n- WEB-1 を進めて\n- このまま\n\`\`\``;
    await ask("印なし");
    await page.waitForFunction(() => document.querySelectorAll(".screen-point.on i").length === 2 && !document.querySelector(".screen-point i[data-n]"));
    reply = "特にありません。";
    await ask("場所の話なし");
    await chat.getByText("特にありません。").waitFor();
    await delay(300);
    await page.locator(".hero h1").click();
    await page.locator(".screen-point").waitFor({ state: "detached" });

    // The AI often leaves the day out: the place is then on the day being shown
    reply = "[14:00 の定例](#point:14:00)で[WEB-3](#point:WEB-3)を決めます。";
    await ask("日付なし");
    await page.waitForFunction(() => document.querySelectorAll(".screen-point.on i[data-n]").length === 2);
    await around(1, '.tl-block[data-s="840"]');
    assert.equal(await chat.locator(".chat-msg.ai").last().locator("[data-screen-point]").count(), 2);

    // Broken or unknown places never become buttons that point elsewhere
    reply = `[a](#point:${DAY}/99:99) [b](#point:bad) [c](#point:${DAY}/WEB-99)`;
    await ask("変な場所");
    await chat.locator("[data-screen-point$=\"WEB-99\"]").waitFor();
    assert.equal(await page.locator(".screen-point.on").count(), 0);
    await chat.locator("[data-screen-point$=\"WEB-99\"]").click();
    await page.getByText("この場所は、いまの画面には出ていません").waitFor();

    // From the full chat, or for another day, the button opens that day first
    reply = `明日の[最初の枠](#point:${NEXT}/09:00)です。`;
    await ask("明日は？");
    await chat.locator("[data-screen-point]", { hasText: "最初の枠" }).waitFor();
    assert.equal(await page.locator(".screen-point.on").count(), 0, "a reply does not switch the day by itself");
    await chat.locator("[data-screen-full]").click();
    await page.waitForFunction(() => location.hash === "#/chat");
    await page.locator(".chat-main").locator("[data-screen-point]", { hasText: "最初の枠" }).click();
    await page.waitForFunction((day) => document.querySelector("#view").dataset.route === "today" && iso(VDAY()) === day, NEXT);
    await around(1, '.tl-block[data-s="540"]');
    await page.keyboard.press("Escape");
    await page.locator(".screen-point").waitFor({ state: "detached" });

    // Questions from the full chat do not claim to be beside the screen
    await page.goto(origin + "/#/chat");
    await page.locator(".chat-main .chat-input").first().fill("普通の質問");
    reply = "はい";
    await page.locator(".chat-main .chat-input").first().press("Enter");
    await page.waitForFunction((n) => n >= 8, await delay(800).then(() => sent.length));
    assert.equal(sent.at(-1).screen, undefined);
    assert.deepEqual(errors, []);
    console.log("ok: replies point at places on the Today screen");
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
