// node tests/guide-shots-details.browser.cjs <playwright-core> <test Chromium or -> <output folder> [photo ...]
// Small guide photos (one card, one menu, one dialog) that no feature test leaves behind.
// Run through tests/guide-shots-more.browser.cjs, which also copies the photos into the guide.
// Everything shown is fictional: the sample workspace, an empty home, and canned replies for the AI and the PC.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { once } = require("node:events");
const { spawn, execFileSync } = require("node:child_process");
const launch = require("./browser-launch.cjs");
const pcSample = require("./sample-pc.cjs");
const { L, locale } = require("./guide-lang.cjs");   // GUIDE_LANG=en: English screens
const { sample, day, bday } = require("./sample-workspace.cjs");

const tab = (ja, en) => locale === "ja-JP" ? ja : en;   // too short to list in guide-lang.cjs
const core = path.resolve(__dirname, "..");
const [, , , , out, ...wanted] = process.argv;
const NOW = new Date(`${day(0)}T10:40:00+09:00`);

// One hour of load: calm, then a CPU and memory peak that the monitor noticed
function loadHistory() {
  const end = NOW.getTime() / 1000, start = end - 3600, hot = start + 1800;
  const samples = Array.from({ length: 121 }, (_, i) => {
    const at = start + i * 30, peak = at >= hot - 120 && at <= hot + 360;
    return [at, peak ? 94 + i % 4 : 24 + (i * 7) % 19, peak && at >= hot ? "warn" : "normal", at < hot ? 2.1 : 3.4];
  });
  return { enabled: true, sample_error: false, start, end, samples, events: [{ at: hot, reason: "both", peak_cpu: 97, pressure: "warn",
    top_cpu: [{ n: "動画の書き出し", v: 61.2 }, { n: "ブラウザ", v: 12.4 }], top_mem: [{ n: "ブラウザ", v: 3400 }, { n: "動画の書き出し", v: 2600 }] }],
    apps: { rows: [
      { n: "ブラウザ", v: 3400, cpu: 12.4, c: 24, parts: [{ n: "ブラウザ Helper (Renderer)", v: 2700, c: 19 }, { n: "ブラウザ", v: 700, c: 5 }] },
      { n: "動画の書き出し", v: 2600, cpu: 61.2, c: 1, parts: [{ n: "動画の書き出し", v: 2600, c: 1 }] },
      { n: "DayShirube", v: 1480, cpu: 6.3, c: 7, parts: [{ n: "WebKit.WebContent", v: 860, c: 2 }, { n: "Claude Code", v: 420, c: 2 }, { n: "Python", v: 200, c: 3 }] },
      { n: "表計算", v: 640, cpu: 0.8, c: 2, parts: [{ n: "表計算", v: 640, c: 2 }] },
    ], rest: { apps: 31, v: 1900, cpu: 9.6 } } };
}

const claude = { id: "claude", label: "Claude Code", ok: true, models: [["", "既定"], ["opus", "Opus"]], modes: [["safe", "編集だけ"]], efforts: [["", "既定"]], speeds: [["default", "標準"], ["fast", "高速"]], fast_models: ["opus"], chat_defaults: { model: "opus" } };
const codex = { id: "codex", label: "Codex", ok: true, models: [], modes: [] };

async function run() {
  const ws = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "guide-details-"));
  let server, browser;
  try {
    fs.cpSync(path.join(core, "template/workspace"), ws, { recursive: true });
    const work = path.join(ws + "-work", "web"), home = path.join(ws, ".shot-home");
    sample(ws, work); fs.mkdirSync(home);
    const personal = path.join(ws, "data/personal_schedule.yaml");
    fs.appendFileSync(personal, `  - id: 00000000-0000-4000-8000-000000000002\n    start: "08:00"\n    end: "08:30"\n    title: ${L("朝の散歩")}\n`);
    const probe = net.createServer().listen(0, "127.0.0.1"); await once(probe, "listening");
    const { port } = probe.address(); await new Promise(done => probe.close(done));
    const origin = "http://127.0.0.1:" + port;
    const PYTHONUSERBASE = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], { encoding: "utf8" }).trim();
    server = spawn("python3", [path.join(core, "tools/tasks.py"), "serve", String(port)], { cwd: ws, stdio: "ignore",
      env: { ...process.env, BRIDGE_HOME: ws, HOME: home, PYTHONUSERBASE, CODEX_HOME: path.join(home, ".codex"), BRIDGE_AUTORELOAD: "0" } });
    for (let tries = 0; ; tries++) {
      try { const res = await fetch(origin + "/data.js"); await res.arrayBuffer(); if (res.ok) break; } catch {}
      if (tries === 400 || server.exitCode !== null) throw Error("the test server did not start");
      await new Promise(done => setTimeout(done, 100));
    }
    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale, timezoneId: "Asia/Tokyo", reducedMotion: "reduce", colorScheme: "light" });
    page.setDefaultTimeout(10000);
    await page.clock.setFixedTime(NOW);
    await page.addInitScript(() => {
      for (const [key, value] of [["focus-edit", "on"], ["focus-start-hide", "1"], ["focus-first-steps-hide", "1"]]) localStorage.setItem(key, value);
    });

    const isChat = url => url.pathname === "/api/chat";
    // A chat with canned conversations. Returns a function that removes the canned replies again.
    const chat = async options => {
      const { sessions = [], running = [], history = [], agents = [claude], extra = {}, panes, unread = [], events = {} } = L(options);
      await page.route(isChat, route => {
        const query = new URL(route.request().url()).searchParams;
        if (query.has("job")) return route.fulfill({ json: { events: events[query.get("job")] || [], next: 1, done: false } });
        if (query.has("session")) return route.fulfill({ json: { history } });
        if (query.has("bot_requests")) return route.fulfill({ json: { sessions: {} } });
        return route.fulfill({ json: { sessions, running, agents, cli: true, ...extra } });
      });
      await page.route(url => url.pathname === "/api/chat/stream", route => route.fulfill({ contentType: "text/event-stream",
        body: `data: ${JSON.stringify({ events: events[new URL(route.request().url()).searchParams.get("job")] || [], next: 1, done: false })}\n\n` }));
      await page.goto(origin + "/#/today");
      await page.evaluate(([panes, unread]) => {
        localStorage.setItem("focus-chat-panes", JSON.stringify(panes)); localStorage.setItem("focus-chat-unread", JSON.stringify(unread));
      }, [panes || [{ cur: sessions[0]?.id || "", agent: agents[0].id }], unread]);
      await page.goto(origin + "/#/chat"); await page.reload();
      await page.locator(".chat-input").first().waitFor();
    };
    const save = async (name, target, options = {}) => {
      await page.waitForTimeout(500);
      await (target || page).screenshot({ path: path.join(out, name + ".png"), animations: "disabled", ...options });
      console.log("ok:", name);
    };
    // The area around some elements, with a margin
    const around = async (locators, pad = 12) => {
      const boxes = await Promise.all(locators.map(item => item.boundingBox()));
      const x = Math.min(...boxes.map(b => b.x)) - pad, y = Math.min(...boxes.map(b => b.y)) - pad;
      return { x, y, width: Math.max(...boxes.map(b => b.x + b.width)) + pad - x, height: Math.max(...boxes.map(b => b.y + b.height)) + pad - y };
    };

    const orbMenu = async name => {
      const phone = name.startsWith("mobile-"), before = page.viewportSize();
      await page.setViewportSize(phone ? { width:390, height:844 } : { width:1120, height:720 });
      await page.goto(origin + (phone ? "/m.html" : "/#/today"));
      if (phone) await page.getByRole("tab", { name: tab("今日", "Today"), exact: true }).click();
      const launcher = page.locator(phone ? "#m-screen-ai" : "#packAiBtn");
      await launcher.waitFor();
      await launcher.hover();
      await page.mouse.down();
      const menu = page.locator(".orb-actions");
      await menu.waitFor();
      await page.mouse.up();
      await save(name, page, { clip: await around([menu, launcher]) });
      await page.keyboard.press("Escape");
      await page.setViewportSize(before);
    };

    const photos = {
      "orb-actions": orbMenu,
      "mobile-orb-actions": orbMenu,
      "chat-diagram": async name => {
        const title = tab("予約管理システム", "Booking system");
        const text = ["```diagram", "title " + title, "layout flow",
          'web "' + tab("Webアプリ", "Web app") + '" @browser',
          'api "' + tab("予約 API", "Booking API") + '" @api : ' + tab("空き枠を再確認し、予約を登録して通知を依頼する。", "Checks availability, saves the booking and requests a notification."),
          'db "' + tab("予約 DB", "Bookings") + '" @database',
          'mail "' + tab("メール配信", "Email") + '" @mail',
          'group "CLIENT" web', 'group "CLOUD" api db mail',
          "web -> api -> db", "api -> mail", "```"].join("\n");
        await chat({ sessions: [{ id: "demo", title, agent: "claude" }], history: [{ role: "user", text: title }, { role: "assistant", text }] });
        await page.locator(".memo-item").filter({ hasText: title }).first().click();
        const diagram = page.locator(".chat-md ds-diagram").first();
        await diagram.locator("g[role=button]").nth(1).click();
        await diagram.locator(".dg-info").waitFor();
        await page.evaluate(() => document.activeElement?.blur());
        await save(name, diagram);
      },
      "chat-approval-web": async name => {
        const title = tab("利用状況を確認", "Review usage");
        const url = "https://example.org/usage";
        await chat({
          sessions: [{ id: "old", title: "Notes", agent: "claude" }, { id: "web", title, agent: "codex" }],
          agents: [claude, { ...claude, id: "codex", label: "Codex" }],
          running: [{ job: "job-web", session: "web", agent: "codex" }],
          events: { "job-web": [{ k: "approve", id: "w1", agent_label: "Codex", name: "Web", text: url,
            note: tab("今月の利用状況を確認します。", "Check this month’s usage."), web: { op: "web-open", url } }] },
        });
        // The chat may resume on the waiting conversation, where the card is inline.
        await page.locator(".chat-approval-mark").first().waitFor();
        await page.evaluate(() => { location.hash = "#/today"; });
        const card = page.locator("#approvalTray .approve-tray-card").first();
        await card.locator(".approve-details").waitFor();
        await save(name, card);
      },
      "chat-running-filter": async name => {
        const cwd = "/example/DayShirube";
        await chat({
          sessions: [["ask", "公開前の設定を確認する"], ["new", "問い合わせ対応をまとめる"], ["run", "初回設定の案内を整える"], ["old", "先週の会議メモを整理する"]].map(([id, title]) => ({ id, title, cwd, agent: "claude" })),
          running: [{ job: "job-ask", session: "ask", agent: "claude" }, { job: "job-run", session: "run", agent: "claude" }],
          events: { "job-ask": [{ k: "approve", id: "r1", name: "Bash", text: "python3 check.py", summary: "プログラムを実行します。", has_command: true }] },
          panes: [{ cur: "old", agent: "claude" }], unread: ["new"],
        });
        const group = page.locator(`[data-grp="${cwd}"]`);
        await group.locator(".chat-approval-mark").first().waitFor();
        await group.locator("[data-chat-running-only]").click();
        // The list is narrow; the same layout drawn larger is easier to read in the guide.
        await page.setViewportSize({ width: 1920, height: 1200 });
        await page.evaluate(() => { document.documentElement.style.zoom = 1.5; });
        await page.mouse.move(1500, 900);
        await save(name, group);
        await page.setViewportSize({ width: 1280, height: 800 });
      },
      "chat-panel-doc": async name => {
        await chat({ sessions: [{ id: "site", title: "トップページの相談", cwd: work, agent: "claude" }, { id: "words", title: "原稿の書き方をそろえる", cwd: work, agent: "claude" }],
          history: [{ role: "user", text: "トップページの構成案を見せて" }, { role: "assistant", text: "構成案を右に開きました。3案のうち、どれで進めるか決めましょう。" }] });
        await page.locator("[data-chat-panel]").click();
        const dock = page.locator("#drawer.dock.open");
        await page.waitForTimeout(1500);   // the list of documents arrives after the panel
        await dock.locator("[data-chp-q]").fill(L("トップページの構成"));
        await dock.locator(".chp-hits [data-chat-docpick]").first().click();
        await dock.getByRole("heading", { name: L("トップページの構成") }).first().waitFor();
        await page.evaluate(() => document.activeElement?.blur());
        await save(name);
      },
      "chat-live-speech": async name => {
        await page.addInitScript(() => localStorage.removeItem("focus-chat-voice"));
        await page.route("**/api/voice/speech", route => route.fulfill({ json: { ready: true } }));
        await chat({ sessions: [{ id: "voice", title: "予定", agent: "claude" }], history: [{ role: "user", text: "明日の予定は？" }, { role: "assistant", text: "午後は会議です。" }] });
        await page.locator("[data-ct-voice]").last().click();
        await page.locator("[data-ct-auto]").check();
        await page.evaluate(() => document.activeElement?.blur());
        await save(name, page.locator(".ct-speech-settings"));
      },
      "chat-read-aloud": async name => {
        await page.route("**/api/voice/speech", route => route.fulfill({ json: { ready: true } }));
        await chat({ sessions: [{ id: "voice", title: "予定", agent: "claude" }], history: [{ role: "user", text: "明日の予定は？" }, { role: "assistant", text: "午後は**会議**です。午前中に資料を確認しましょう。" }] });
        const speak = page.locator("[data-ct-speak]").last();
        await speak.waitFor();
        await speak.hover();
        await save(name, page.locator(".chat-msg", { has: page.locator("[data-ct-speak]") }).last());
      },
      "chat-claude-speed": async name => {
        await chat({});
        await page.locator('[data-chat-tune][aria-expanded="false"]').click();   // the pickers start folded
        await page.locator(".chat-ctl .chat-pick", { hasText: L("Opus の高速モード") }).locator("[data-chat-pick]").click();
        await save(name, page.locator(".chat-pick.open [role=listbox]"));
      },
      "chat-development-branch": async name => {
        await chat({ extra: { development_project: "web" }, panes: [{ cur: "", agent: "claude", proj: "web", development: true }] });
        await page.locator("[data-chat-development]").first().check();
        await page.evaluate(() => document.activeElement?.blur());
        await save(name, page.locator(".chat-development-choice").first());
      },
      "chat-settings-aligned": async name => {
        await page.goto(origin + "/#/settings?tab=ai"); await page.reload();
        await save(name, page.locator(".set-chat-defaults"));
      },
      "chat-usage-handoff": async name => {
        await page.route("**/api/settings", async route => {
          const response = await route.fetch(), json = await response.json();
          const walk = value => {
            if (!value || typeof value !== "object") return;
            if (["claude", "codex"].includes(value.id) && "ok" in value) value.ok = true;
            if ("codex_auto_handoff" in value && value.codex_auto_handoff === "off") Object.assign(value, { chat_auto_handoff: "codex", codex_auto_handoff: "claude" });
            Object.values(value).forEach(walk);
          };
          walk(json);
          return route.fulfill({ response, json });
        });
        await page.goto(origin + "/#/settings?tab=ai"); await page.reload();
        await page.waitForTimeout(1500);   // the panel is drawn again when the state of each AI arrives
        const rows = page.locator(".set-agent", { has: page.locator('[id$="_auto_handoff"]') });
        await rows.first().scrollIntoViewIfNeeded();
        await save(name, null, { clip: await around([rows.first(), rows.last()], 8) });
      },
      "estimate-suggestion": async name => {
        await page.goto(origin + "/#/today"); await page.reload();
        await page.evaluate(() => {
          const samples = TASKS.filter(task => ["WEB-2", "WEB-5"].includes(task.id));
          D.retro = { ...D.retro, actual_h: Object.fromEntries(samples.map((task, i) => [task.id, i + 1])) };
          for (const task of samples) { task.status = "done"; task.last_touched = "2020-01-01"; }
        });
        await page.evaluate(() => { editTask("WEB-3"); });
        await save(name, page.locator("dialog[open]"));
      },
      "ics-subscriptions": async name => {
        await page.route("**/api/ics**", route => route.fulfill({ json: { feeds: [{ id: "team", name: L("共有予定表"), updated: `${day(0)}T09:30:00+09:00` }], events: [] } }));
        await page.goto(origin + "/#/month"); await page.reload();
        await page.evaluate(() => { openIcsManager(() => {}); });
        await page.locator(".ics-dialog").waitFor();
        await page.evaluate(() => document.activeElement?.blur());
        await save(name, page.locator(".ics-dialog"));
      },
      "pc-load-history": async name => {
        const history = loadHistory();
        await page.route("**/api/pc", route => route.request().method() === "GET" ? route.fulfill({ json: L(pcSample()) }) : route.abort());
        await page.route("**/api/pc/monitor?**", route => route.fulfill({ json: L(history) }));
        await page.setViewportSize({ width: 1380, height: 1080 });
        await page.goto(origin + "/#/pc?event=" + history.events[0].at); await page.reload();
        await page.locator("[data-pc-monitor-target]").waitFor();
        await page.evaluate(() => document.activeElement?.blur());
        await page.waitForTimeout(400);
        await page.evaluate(() => scrollTo(0, 0));
        await save(name);
        await page.setViewportSize({ width: 1280, height: 800 });
      },
      "today-personal": async name => {
        await page.goto(origin + "/#/today"); await page.reload();
        await page.setViewportSize({ width: 1100, height: 860 });
        await page.locator('[data-today-view="personal"]').click();
        await page.locator(".personal-tl-scroll").waitFor();
        if (await page.locator("[data-today-actual]").isChecked()) await page.locator(".ds-switch", { has: page.locator("[data-today-actual]") }).click();
        const walk = page.locator(".personal-tl-scroll").getByText(L("朝の散歩")).first();
        await walk.waitFor();
        await walk.evaluate(el => { const box = el.closest(".personal-tl-scroll"); box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - 60; });
        await save(name, page.locator(".panel", { has: page.locator(".personal-tl-scroll") }).last());
        await page.locator('[data-today-view="work"]').click();
        await page.setViewportSize({ width: 1280, height: 800 });
      },
      "screen-ai": async name => {
        await chat({});
        await page.route(isChat, route => route.request().postDataJSON()?.message ? route.fulfill({ json: { job: "demo" } }) : route.fallback());
        await page.route(url => url.pathname === "/api/chat/stream", route => route.fulfill({ contentType: "text/event-stream", body: "data: " + JSON.stringify({ done: true, next: 3, events: [
          { k: "init", session: "11111111-1111-4111-8111-111111111111" },
          { k: "text", id: "1", text: L("**大きな組み直しは要りません。** 定例は15時15分に終わるので、料金表づくりの開始を5分だけ遅らせましょう。") }, { k: "done", ok: true }] }) + "\n\n" }));
        await page.setViewportSize({ width: 1120, height: 720 });
        await page.goto(origin + "/#/today");
        await page.locator("#packAiBtn").click();
        const quick = page.locator("#screenChat");
        await quick.locator(".chat-input").fill(L("定例が15分延びたら、どうしよう？"));
        await quick.locator(".chat-input").press("Enter");
        await quick.getByText(L("5分だけ遅らせましょう")).waitFor();
        await page.waitForTimeout(600);
        // The app looks for the Japanese words in this line of the plan, so the sample keeps them; leave it out of the English photo.
        if (locale !== "ja-JP") await page.locator(".tl-scroll").first().evaluate(el => { const line = el.closest(".panel").querySelector(".panel-head .sub"); if (line) line.textContent = ""; });
        await page.locator(".tl-scroll").first().evaluate(el => { el.closest(".panel").scrollIntoView({ block: "start" }); el.scrollTop += 120; });
        await save(name);
        await page.setViewportSize({ width: 1280, height: 800 });
      },
      "mobile-task-add": async name => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(origin + "/m.html");
        await page.getByRole("tab", { name: tab("タスク", "Tasks") }).click();
        await page.locator("[data-mobile-task-add]").click();
        const form = page.locator("[data-mobile-task-form]");
        await form.locator('input[name="title"]').fill(L("スマホから資料を追加する"));
        await save(name, page.getByRole("dialog"));
      },
      "quick-review": async name => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(origin + "/m.html"); await page.reload();
        // The server counts from the real date, and the sample day is a past one on weekends, so the list is canned.
        await page.route("**/api/review-quick", route => route.fulfill({ json: { date: day(0), next: bday(1), next_plan: "none", limit: 8, note_max: 200, items: [
          { id: "WEB-1", title: L("トップページの構成を決める"), status: "doing", suggest: "carry" },
          { id: "SAL-1", title: L("料金表を新しくする"), status: "doing", suggest: "carry" },
          { id: "WEB-3", title: L("公開日を決める"), status: "done", suggest: "done" }] } }));
        await page.getByRole("tab", { name: tab("今日", "Today") }).click();
        await page.locator('[data-quick-review="phone"]').click();
        const dialog = page.locator(".qr-dialog");
        await dialog.locator('input[type="radio"][value="done"]').first().check({ force: true });
        await dialog.locator('input[name="note"]').fill(L("構成案を共有した"));
        await save(name, dialog);
      },
    };
    fs.mkdirSync(out, { recursive: true });
    const failed = [];
    for (const [name, take] of Object.entries(photos)) {
      if (wanted.length && !wanted.includes(name)) continue;
      try { await take(name); } catch (error) {
        failed.push(name); console.error(`✗ ${name}: ${error.message.split("\n").slice(0, 6).join(" ")}`);
        if (process.env.DEBUG_SHOTS) await page.screenshot({ path: path.join(out, "error-" + name + ".png") }).catch(() => {});
      }
      await page.unrouteAll({ behavior: "ignoreErrors" });
    }
    if (failed.length) throw Error("not taken: " + failed.join(", "));
  } finally {
    await browser?.close();
    if (server && server.exitCode === null) { server.kill(); await once(server, "close"); }
    fs.rmSync(ws + "-work", { recursive: true, force: true });
    fs.rmSync(ws, { recursive: true, force: true, maxRetries: 5 });
  }
}
run().catch(error => { console.error(error.message); process.exit(1); });
