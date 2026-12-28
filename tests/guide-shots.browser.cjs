// node tests/guide-shots.browser.cjs <playwright-core> - [保存先（既定 app/guide/ja/images）]
// GUIDE_LANG=en takes the same photos on the English screens, into app/guide/en/images (guide-lang.cjs).
// 使い方（#/guide）に載せる画面の写真を、見本のデータで撮り直す。画面を変えたら実行して、写真をコミットする。
// The other photos (cards, menus, screens with a special state) come from tests/guide-shots-more.browser.cjs.
// 見本のデータは架空のもの（人名・大枠・タスク）。テンプレートのワークスペースに足し、別のポートの試験サーバーで開く。
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { once } = require("node:events");
const { spawn, execFileSync } = require("node:child_process");
const launch = require("./browser-launch.cjs");
const { L, locale, images } = require("./guide-lang.cjs");

const core = path.resolve(__dirname, "..");
const out = path.resolve(process.argv[4] || images);

const { sample, day, bday, iso, base } = require("./sample-workspace.cjs");
const pcSample = require("./sample-pc.cjs");

// PC と AI エージェントは、この PC の実際の状態・会話の記録を読む画面なので、API の答えを見本の値に差し替えて撮る
function agentSample(work, workspace) {
  const days = (base0, pattern) => Object.fromEntries(pattern.map((k, i) => {
    const d = new Date(base); d.setDate(d.getDate() - i); if ([0, 6].includes(d.getDay())) return null; k = k || 4;   // 土日は空ける
    return [iso(d), [Math.round(k * 0.6e5), Math.round(k * 0.2e5), Math.round(k * 4e5), Math.round(k * 0.3e5)]];
  }).filter(Boolean));
  const sess = (id, cwd, pattern, models, skills, tasks) => ({
    id, title: null, first: "", cwd, start: `${day(-pattern.length)}T09:00:00Z`, end: `${day(0)}T01:30:00Z`, turns: 40,
    tok: [0, 0, 0, 0], days: days(base, pattern), models, cost: 0, skills, tasks, running: false, subagents: 0, entry: "cli", edited: 0,
  });
  const now = Math.floor(new Date(`${day(0)}T10:40:00+09:00`).getTime() / 1000);
  return {
    agent: "claude", generated_at: `${day(0)}T10:39:00+09:00`, by_task: {},
    sessions: [
      sess("s1", work, [5, 7, 4, 6, 8, 0, 0, 6, 5, 7, 3, 4, 0, 0, 5, 6, 4, 7, 6, 5, 0, 0, 4, 6, 5, 7, 5, 0, 0, 6], { "claude-sonnet-5-5": 220 }, { morning: 9, review: 8 }, { "WEB-1": 6 }),
      sess("s2", work, [2, 0, 3, 2, 1, 0, 0, 2, 3, 1, 2, 2, 0, 0, 1, 2, 3, 1, 2, 2, 0, 0, 3, 1, 2, 2, 1, 0, 0, 2], { "claude-sonnet-5-5": 80, "claude-opus-5-5": 30 }, { memo: 6, "doc-writing": 3 }, { "WEB-4": 3 }),
      sess("s3", workspace, [3, 2, 2, 3, 2, 0, 0, 3, 2, 2, 3, 2, 0, 0, 2, 3, 2, 2, 3, 2, 0, 0, 2, 3, 2, 3, 2, 0, 0, 3], { "claude-sonnet-5-5": 120 }, { draft: 5, meeting: 4, task: 7 }, { "SAL-1": 4 }),
    ],
    limits: { status: "allowed", at: `${day(0)}T10:30:00+09:00`, billing: "subscription",
      unifiedWindows: { five_hour: { utilization: 0.32, resetsAt: now + 2 * 3600, status: "allowed" }, seven_day: { utilization: 0.41, resetsAt: now + 3 * 86400, status: "allowed" } } },
    tabs: [{ id: "claude", label: "Claude", ok: true }, { id: "codex", label: "Codex", ok: true }],
    skills: [], scopes: [],
  };
}

async function run() {
  const ws = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "guide-shots-")));
  let server, browser;
  try {
    fs.cpSync(path.join(core, "template/workspace"), ws, { recursive: true });
    const workRoot = path.join(os.tmpdir(), "dayshirube-sample"), work = path.join(workRoot, "projects", "web");   // 作業フォルダはワークスペースの外に（資料の画面にパスの末尾が出る）
    fs.rmSync(workRoot, { recursive: true, force: true });
    sample(ws, work);
    // The welcome of a new pack would cover the first screens.
    const profile = path.join(ws, "data/profile.yaml");
    fs.writeFileSync(profile, fs.readFileSync(profile, "utf8").replace("pack_welcome: true", "pack_welcome: false"));
    // 本人の AI の会話（~/.claude・~/.codex）を写さないよう、サーバーは空のホームで動かす
    const home = path.join(ws, ".shot-home"); fs.mkdirSync(home);
    const PYTHONUSERBASE = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], { encoding: "utf8" }).trim();   // the packages live in the real home
    const probe = net.createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise((done) => probe.close(done));
    const origin = "http://127.0.0.1:" + port;
    server = spawn("python3", [path.join(core, "tools/tasks.py"), "serve", String(port)], { cwd: ws, env: { ...process.env, BRIDGE_HOME: ws, HOME: home, PYTHONUSERBASE, CODEX_HOME: path.join(home, ".codex") }, stdio: "ignore" });
    for (let attempts = 0; ; attempts++) {
      try { const res = await fetch(origin + "/data.js"); await res.arrayBuffer(); if (res.ok) break; } catch {}
      if (attempts === 300 || server.exitCode !== null) throw Error("試験サーバーが起動しませんでした");
      await new Promise((done) => setTimeout(done, 100));
    }
    fs.mkdirSync(out, { recursive: true });
    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale, timezoneId: "Asia/Tokyo", reducedMotion: "reduce", colorScheme: "light" });
    page.setDefaultTimeout(10000);
    page.on("pageerror", (e) => console.error("pageerror:", e.message, (e.stack || "").split("\n").slice(0, 3).join(" | ")));
    await page.route("**/api/pc", (r) => r.request().method() === "GET" ? r.fulfill({ json: L(pcSample()) }) : r.abort());
    await page.route("**/api/claude*", (r) => r.fulfill({ json: agentSample(work, ws) }));
    // ランチャーに自動で並ぶアプリは、撮る PC に入っているものではなく見本にする
    await page.route((u) => u.pathname === "/api/launcher", async (r) => { if (r.request().method() !== "GET") return r.continue(); const res = await r.fetch(); const j = await res.json();
      await r.fulfill({ response: res, json: { ...j, missing: [], auto: [{ id: "auto-slack", title: "Slack", kind: "app", target: "/Applications/Slack.app", icon: "chat", auto: true }, { id: "auto-zoom", title: "Zoom", kind: "app", target: "/Applications/zoom.us.app", icon: "chat", auto: true }] } }); });
    await page.clock.setFixedTime(new Date(`${day(0)}T10:40:00+09:00`));
    await page.addInitScript(() => { try { localStorage.setItem("focus-edit", "on"); localStorage.setItem("focus-start-hide", "1"); if (!sessionStorage.getItem("shot-first-steps")) localStorage.setItem("focus-first-steps-hide", "1"); localStorage.setItem("focus-today-view", "work"); } catch {} });
    const shot = async (name, hash, ready, act, crop) => {
      await page.goto(origin + "/" + hash);
      await page.locator(ready).first().waitFor({ state: "attached" });
      if (act) await act();
      // A busy machine draws the text of a note and the pictures of the packs late.
      if (name === "memo") await page.locator(".ProseMirror h2:visible").first().waitFor();
      await page.waitForFunction(() => [...document.images].every(i => { const r = i.getBoundingClientRect(); return !r.width || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth || i.complete; }));
      await page.mouse.move(page.viewportSize().width - 24, page.viewportSize().height / 2);   // a spot that opens no sidebar, top bar, tooltip or right-edge panel
      await page.waitForTimeout(600);
      await (crop ? page.locator(crop) : page).screenshot({ path: path.join(out, name + ".png") });
      console.log("撮った:", name);
    };
    await shot("settings-projects", "#/settings?tab=projects", ".project-settings", null, ".project-settings");
    const activityApi = (url) => url.pathname === "/api/activity";
    await page.route(activityApi, (r) => r.fulfill({ json: { blocks: [
      { s: 480, e: 505, title: L("サイトの公開手順を整理"), session: "sample-activity-1", project: "web" },
      { s: 502, e: 520, title: L("公開前の確認事項"), session: "sample-activity-2", project: "web" },
    ] } }));
    await shot("today-activity-details", "#/today", '[data-today-view="personal"]', async () => {
      await page.locator('[data-today-view="personal"]').click();
      await page.locator(".personal-tl-scroll .tl-act").click();
    }, '.ds-modal [role="dialog"]');
    await page.keyboard.press("Escape");
    await page.unroute(activityApi);
    await page.locator('[data-today-view="work"]').click();

    const acts = {
      board: async () => {
        await page.evaluate(() => document.getElementById("pkStart")?.remove());   // the pack's own invitation would cover the backlog
        await page.keyboard.press("ArrowDown");
        await page.locator(".b-card:focus-visible").waitFor();
      },
      retro: async () => {
        // The server runs with an empty home, so add sample AI work outside the timetable blocks
        await page.evaluate(() => {
          const w = D.retro.weeks.at(-1); let sum = 0;
          w.days.forEach((d, i) => { if (!d.planned) { d.ai = [50, 95, 35, 120, 70][i % 5]; sum += d.ai; } });
          w.ai_h = Math.round(sum / 6) / 10; w.focus_h = Math.round((w.focus_h + w.ai_h) * 10) / 10;
          render(false);
        });
        await page.getByRole("button", { name: L("土日を表示") }).click();
      },
      memo: () => page.getByText(L("朝会のメモ")).first().click(),   // 見本のメモを開いた状態で
      start: async () => {
        await page.locator('[data-preview="skin"][value="skin-aurora"]').click();
        await page.locator('[data-preview="theme"][value="dark"]').click();
        await page.evaluate(() => document.activeElement?.blur());
      },
      settings: async () => {
        await page.locator('[data-look-add="skin-amber"]').click();
        await page.locator('[data-look-fork="skin-amber"]').waitFor();
      },
      chat: () => page.getByText(L("読み込み中…")).first().waitFor({ state: "detached" }).catch(() => {}),
      docs: async () => {   // 作業フォルダ web の資料を開いた状態で
        await page.locator(".view").getByText("web", { exact: true }).first().click();
        await page.locator(".view").getByText("docs", { exact: true }).first().click();
        await page.getByText(new RegExp(L("トップページの構成"))).first().click();
        await page.locator(".md-body h1").first().waitFor();
      },
    };
    await shot("settings-profile", "#/settings?tab=general", "[data-set-profile]", null, "[data-set-profile]");

    // The board, people, notes and review screens need the basics pack; the pack list is shown before it is added
    const useBasics = on => page.evaluate(async enabled => { D.packs = (await api("/api/packs", { id: "basics", enabled, confirm: false })).packs; }, on);
    await useBasics(true);
    await page.reload();
    // [写真の名前, 画面の URL]
    for (const [name, hash] of [["today", "today"], ["week", "week"], ["board", "board"], ["memo", "memo"], ["retro", "retro"],
      ["docs", "docs"], ["launcher", "launcher"], ["packs", "packs"], ["settings", "settings?tab=look"], ["start", "start?step=welcome"], ["agent", "claude?tab=usage"]]) {
      if (name === "packs") await useBasics(false);
      await shot(name, "#/" + hash, `#view[data-route="${hash.split("?")[0]}"] > *`, acts[name], name === "start" ? ".start-wizard" : undefined);
      // Restore the default skin before opening the initial setup.
      if (name === "packs") await useBasics(true);
      if (name === "settings") await page.evaluate(() => lookSave({ skin: "" }));
    }

    await shot("start-intro", "#/start?step=intro", "[data-start-page=intro]");
    // Signed in on a second PC, whose first PC keeps its settings with the account.
    await page.evaluate(name => {
      ACCT.data = { linked: true, email: "tanaka@example.com", key_id: "sample", plan: {} };
      Object.assign(START_SIGNIN, { owner: accountIdentity(ACCT.data), state: "ready", cloud: "ok", settings: { can: true, on: false, values: { name } } });
    }, L("田中"));
    await shot("start-use", "#/start?step=account", "[data-start-page=account] .start-uses", null, ".start-wizard");
    await page.evaluate(() => { ACCT.data = null; START_SIGNIN.owner = ""; });
    // はじめに: 完了画面と、設定のあとの「はじめの一歩」（今日の画面の上）
    await page.evaluate(() => localStorage.setItem(startAgentKey(), "claude"));
    await page.route((u) => u.pathname === "/api/start" && !u.search, async (r) => { const res = await r.fetch(); const j = await res.json();
      await r.fulfill({ response: res, json: { ...j,
        first_steps: j.first_steps.map((x, i) => ({ ...x, done: i < 2 })) } }); });   // 見本は全部済んでいるので、途中の状態にする
    // Show the opt-in screen with a linked PC and no live registration code.
    await page.route("**/api/remote", r => r.fulfill({ json: { cloud_ready: true, devices: [] } }));
    await shot("start-phone", "#/start?step=phone", '[data-phone-stage="wish"]', null, ".start-wizard");
    await page.click("[data-start-phone=later]");
    await page.waitForSelector('[data-start-page="complete"]');
    await page.unroute("**/api/remote");
    await page.goto(origin + "/#/start?step=complete");
    await page.reload();   // ハッシュだけの移動では、前に読んだ「はじめに」の状態が残る
    await shot("start-complete", "#/start?step=complete", '[data-start-page="complete"]', () => page.evaluate(() => document.activeElement?.blur()), ".start-wizard");
    await page.evaluate(() => { localStorage.removeItem("focus-first-steps-hide"); sessionStorage.setItem("shot-first-steps", "1"); });
    await page.goto(origin + "/#/today");
    await page.reload();
    await shot("start-first-steps", "#/today", ".start-first", null, ".start-first");
    await page.evaluate(() => { localStorage.setItem("focus-first-steps-hide", "1"); sessionStorage.removeItem("shot-first-steps"); });

    const replySession = "sample-reply";
    await page.route(url => url.pathname === "/api/chat", r => {
      const query = new URL(r.request().url()).searchParams;
      if (!query.has("session")) return r.fulfill({ json: {
        sessions: [{ id: replySession, title: L("サイト公開の準備"), cwd: work, agent: "codex" }],
        agents: [{ id: "codex", label: "Codex", ok: true, models: [], modes: [] }],
      } });
      return r.fulfill({ json: { history: [
        { role: "user", text: L("公開前のチェックリストを更新して") },
        ...Array.from({ length: 9 }, (_, i) => ({ role: "tool", name: "Edit", path: path.join(work, "docs", `note-${i + 1}.md`) })),
        { role: "assistant", text: L("公開前のチェックリストを更新しました。\n\nスマホでの表示、問い合わせフォーム、公開日の案内を確認できるようにしました。公開日は定例で決めましょう。") },
      ] } });
    });
    await page.setViewportSize({ width: 1280, height: 500 });
    await shot("chat-notice", "#/chat?session=" + replySession, ".chat-files summary", async () => {
      await page.locator(".chat-where-title").getByText(L("サイト公開の準備")).waitFor();
    }, ".chat-main");
    await page.setViewportSize({ width: 1280, height: 800 });
    await shot("chat-top-menu", "#/chat?session=" + replySession, ".chat-files summary", async () => {
      await page.locator(".chat-sess-menu [data-chat-pick]").click();
      await page.locator(".chat-sess-menu [data-chat-rename]").waitFor();
    }, ".chat-main");
    await page.keyboard.press("Escape");
    await shot("chat-tools", "#/chat?session=" + replySession, ".chat-files summary", async () => {
      await page.locator("[data-chat-new]").first().click();
      await page.locator(".ct-starters [data-ct-open=schedule]").click();
      await page.locator(".ct-panel [data-example]").click();
    }, ".chat-main");
    await page.locator("[data-ct-close]").click();
    await page.unroute(url => url.pathname === "/api/chat");

    await page.route("**/api/notify-history", r => r.fulfill({ json: L({
      unread: 5, through: 5, items: [
        { id: "approval", kind: "chat-approval", title: "サイト公開の準備", link: replySession, created: Date.parse(`${day(0)}T10:25:00+09:00`) / 1000 },
        { id: "failed", kind: "chat-failed", title: "公開前のリンクを確認する", link: "sample-failed", created: Date.parse(`${day(0)}T10:15:00+09:00`) / 1000 },
        { id: "due-soon", kind: "due-soon", title: "トップページの構成を決める", link: "WEB-1", due: bday(1), created: Date.parse(`${day(0)}T10:10:00+09:00`) / 1000 },
        { id: "overdue", kind: "overdue", title: "新しいサイトの公開日を決める", link: "WEB-3", created: Date.parse(`${day(0)}T10:05:00+09:00`) / 1000 },
        { id: "followup", kind: "followup", title: "制作会社から見積もりをもらう", link: "WEB-2", created: Date.parse(`${day(0)}T10:00:00+09:00`) / 1000 },
      ],
    }) }));
    await shot("notifications", "#/today", '#view[data-route="today"] .now-card', async () => {
      await page.mouse.move(page.viewportSize().width / 2, 2);
      await page.locator("#notifyBtn").click();
      await page.locator("#notifyDlg [data-notify-item]").first().waitFor();
      await page.locator('#notifyDlg [data-notify-filter="task"]').click();
    }, "#notifyDlg");
    await page.locator("#notifyDlg [data-notify-close]").click();
    await page.locator("#notifyDlg").waitFor({ state: "detached" });
    await page.unroute("**/api/notify-history");

    await page.evaluate(async () => {
      for (const id of ["basics", "ai-sessions"]) {
        const res = await api("/api/packs", { id, enabled: true, confirm: false });
        D.packs = res.packs;
      }
    });
    // A tab group in the sidebar, opened (the sidebar shows while the pointer is at the left edge)
    await page.evaluate(name => { D.ui = { ...D.ui, nav_folders: [{ name, routes: ["people", "retro"] }] }; applyNav(); }, L("ときどき見る"));
    await page.mouse.move(page.viewportSize().width / 2, 400);
    await page.mouse.move(2, 400);
    await page.locator("#nav > [data-nav-folder]").click();
    await page.locator("[data-nav-folder-edit]").waitFor();
    await page.waitForTimeout(600);
    const group = await page.locator("#nav > [data-nav-folder]").boundingBox();
    await page.screenshot({ path: path.join(out, "sidebar-tab-groups.png"), clip: { x: 0, y: Math.max(0, group.y - 150), width: 640, height: 370 } });
    console.log("撮った: sidebar-tab-groups");
    await page.keyboard.press("Escape");
    await page.evaluate(() => { D.ui = { ...D.ui, nav_folders: [] }; applyNav(); });

    // One paused pack, so the photo also shows the list of paused ones
    const pausePack = paused => page.evaluate(async on => { D.packs = (await api("/api/packs", { action: "pause", id: "ai-sessions", paused: on })).packs; }, paused);
    await pausePack(true);
    await shot("packs-manage", "#/packs?tab=installed", '.pk-card[data-pk-doc="calendar"]', async () => {
      await page.locator('.pk-card[data-pk-doc="calendar"] .pk-manage-menu summary').click();
    }, ".pk-wrap");
    await pausePack(false);

    // 作るタブ: 着せ替えの派生を1つ作り、その「…」を開いて写す
    await page.goto(origin + "/#/settings?tab=look");
    await page.waitForFunction(() => typeof lookEdOpen === "function");
    await page.evaluate(async name => {
      await lookEdOpen("skin-amber", true);
      LOOK_ED.name = name;
      for (const mode of ["light", "dark"]) LOOK_ED.theme[mode] = { ...(LOOK_ED.theme[mode] || {}), accent: mode === "light" ? "#3f7d5c" : "#7fc4a0" };
      await lookEdSave();
      // 保存すると派生が入って見た目が変わるので、写す前に止める（作るタブではスイッチが切れた状態で写る）
      const made = D.packs.find((p) => p.name === name);
      D.packs = (await api("/api/packs", { id: made.id, enabled: false, confirm: false })).packs;
    }, L("琥珀と緑"));
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.goto(origin + "/#/packs?tab=create"); await page.reload();
    await shot("pack-create", "#/packs?tab=create", ".pk-create-start", async () => {
      await page.locator(".pk-row", { hasText: L("琥珀と緑") }).locator(".pk-manage-menu summary").click();
      await page.evaluate(() => document.scrollingElement.scrollTo(0, 0));
    });
    await page.setViewportSize({ width: 1280, height: 800 });

    // スマホの画面（今日のタブ）
    await page.setViewportSize({ width: 390, height: 780 });
    await shot("mobile", "m.html", "main *, #app *, body > *");
    await page.route("**/api/mobile-connection", (route) => route.fulfill({
      json: { computer: L("仕事用 Mac"), registered: true, device: L("仕事用 iPhone"), cloud_url: "https://app.dayshirube.com",
        version: fs.readFileSync(path.join(core, "VERSION"), "utf8").trim() },
    }));
    await shot("mobile-settings", "m.html", ".m-tabs", async () => {
      await page.locator('[data-tab="more"]').click();
      await page.locator('[data-open-tab="settings"]').click();
      await page.getByText(L("接続中"), { exact: true }).waitFor();
    });
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(ws, { recursive: true, force: true });
    fs.rmSync(path.join(os.tmpdir(), "dayshirube-sample"), { recursive: true, force: true });
  }
}
run().catch((e) => { console.error(e); process.exit(1); });
