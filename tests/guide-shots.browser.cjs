// node tests/guide-shots.browser.cjs <playwright-core> - [保存先（既定 app/guide/ja/images）]
// 使い方（#/guide）に載せる画面の写真を、見本のデータで撮り直す。画面を変えたら実行して、写真をコミットする。
// 見本のデータは架空のもの（人名・大枠・タスク）。テンプレートのワークスペースに足し、別のポートの試験サーバーで開く。
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { once } = require("node:events");
const { spawn } = require("node:child_process");
const launch = require("./browser-launch.cjs");

const core = path.resolve(__dirname, "..");
const out = path.resolve(process.argv[4] || path.join(core, "app/guide/ja/images"));

// 写す日: 今日（土日なら直前の金曜）。画面の時計はその日の 10:40 に止める
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const base = new Date(); base.setHours(12, 0, 0, 0);
while ([0, 6].includes(base.getDay())) base.setDate(base.getDate() - 1);
const day = (n) => { const d = new Date(base); d.setDate(d.getDate() + n); return iso(d); };
// 営業日で n 日後（負なら前）。期限が土日に当たらないように
const bday = (n) => { const d = new Date(base); for (let k = 0; k < Math.abs(n);) { d.setDate(d.getDate() + Math.sign(n)); if (![0, 6].includes(d.getDay())) k++; } return iso(d); };
const WD = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][base.getDay()];
const WDJ = "日月火水木金土"[base.getDay()];

function sample(ws, work) {
  const w = (p, s) => { fs.mkdirSync(path.dirname(path.join(ws, p)), { recursive: true }); fs.writeFileSync(path.join(ws, p), s); };
  const profile = fs.readFileSync(path.join(ws, "data/profile.yaml"), "utf8")
    .replace("every_weekday: []", 'every_weekday:\n  - {time: "09:30-09:45", title: "朝会"}')
    .replace("weekly_meetings: {}", `weekly_meetings:\n  ${WD}:\n    - {time: "14:00-15:00", title: "プロジェクト定例", report_to: ["田中さん"], attendees: ["田中さん", "鈴木さん"], project: web}`);
  w("data/profile.yaml", profile);
  const people = fs.readFileSync(path.join(ws, "data/people.yaml"), "utf8")
    .replace('me:\n  name: ""', 'me:\n  name: "佐藤"')
    .replace("people: []", `people:
  - {name: 田中さん, team: 企画部, role: 部長, relation: 報告先, circles: [work], handles: [予算, 優先順位], report_for: [進み具合, 判断が要ること]}
  - {name: 鈴木さん, team: 企画部, role: デザイナー, relation: 同僚, circles: [work], handles: [画面のデザイン]}
  - {name: 山本さん, team: 制作会社, role: 担当, relation: 取引先, circles: [work], handles: [Web 制作]}`);
  w("data/people.yaml", people);
  w("data/projects/web.yaml", `id: web
prefix: WEB
name: Web サイトのリニューアル
short: Web
status: active
color: 2
goal: "3月末に新しいサイトを公開する"
due: ${bday(60)}
members: [鈴木さん, 山本さん]
report_to: [田中さん]
links: []
notes: ""
tasks:
  - {id: WEB-1, title: トップページの構成を決める, status: doing, priority: high, due: ${bday(1)}, estimate_h: 3, people: [鈴木さん], next_action: 3案を比べて1つに絞る, last_touched: ${bday(0)}}
  - {id: WEB-2, title: 制作会社から見積もりをもらう, status: waiting, due: ${bday(3)}, people: [山本さん], waiting_for: 山本さんの見積もり, waiting_since: ${bday(-2)}, last_touched: ${bday(-2)}}
  - {id: WEB-3, title: 新しいサイトの公開日を決める, status: todo, priority: high, due: ${bday(-1)}, people: [田中さん], next_action: 定例で田中さんに相談する, last_touched: ${bday(-3)}}
  - {id: WEB-4, title: 原稿の書き方をそろえる, status: todo, estimate_h: 4, due: ${bday(8)}, next_action: 用語の一覧を作る, last_touched: ${bday(-1)}}
  - {id: WEB-5, title: 今のサイトのアクセスを調べる, status: done, last_touched: ${bday(-4)}}
`);
  w("data/projects/sales.yaml", `id: sales
prefix: SAL
name: 営業資料の見直し
short: 営業
status: active
color: 4
goal: "新しい料金に合わせて資料をそろえる"
due: ${bday(20)}
members: [田中さん]
report_to: [田中さん]
links: []
notes: ""
tasks:
  - {id: SAL-1, title: 料金表を新しくする, status: doing, priority: medium, due: ${bday(2)}, estimate_h: 2, next_action: 新しい料金を表に入れる, last_touched: ${bday(0)}}
  - {id: SAL-2, title: 事例を2件足す, status: todo, due: ${bday(10)}, next_action: 載せてよい事例を田中さんに聞く, last_touched: ${bday(-1)}}
`);
  w("data/personal_schedule.yaml", `${day(0)}:
  - id: 00000000-0000-4000-8000-000000000001
    start: "20:00"
    end: "20:30"
    title: トップページの構成を決める
    task: WEB-1
`);
  w(`data/daily/${day(0)}.md`, `# ${day(0)}(${WDJ})

> 計画: 前日の棚卸で作成 / 朝の確認: 済

## 今日のゴール
1. トップページの構成を3案から1つに絞る
2. 定例で公開日の相談をする

## 時間割
| 時間 | 内容 | タスク | 一手 |
|---|---|---|---|
| 09:00-09:30 | 💬 メール・チャットの確認 | - | - |
| 09:30-09:45 | 🗓 朝会 | - | - |
| 09:45-11:45 | 🎯 トップページの構成を決める | WEB-1 | 3案を比べて1つに絞る |
| 11:45-12:00 | 💬 細切れ作業 | - | - |
| 12:00-13:00 | 昼休み | - | - |
| 13:00-13:50 | 🎯 定例の準備 | WEB-3 | 相談することをまとめる |
| 14:00-15:00 | 🗓 プロジェクト定例 | - | 公開日を相談する |
| 15:10-16:40 | 🎯 料金表を新しくする | SAL-1 | 新しい料金を表に入れる |
| 16:40-17:30 | 振り返りと明日の計画 | - | - |

## ⚠ 注意

## 変更履歴

## メモ

## 棚卸
（終業時 /review で記入）
`);
  w(`data/memos/${day(0)}_0930.md`, `---
created: ${day(0)}T09:31
updated: ${day(0)}T09:44
status: raw
title: 朝会のメモ
---
## 朝会

- 鈴木さん: トップページのデザイン案が3つそろった
- 見積もりは山本さんから明後日に届く予定

## やること

- [ ] 3案を比べて、昼までに1つに絞る
- [ ] 公開日の候補を定例に持っていく
`);
  w("data/packs.yaml", JSON.stringify({ enabled: [], installed_official: ["calendar"], catalogs: [] }));
  // ふりかえり用: 前の4営業日の時間割
  for (const k of [1, 2, 3, 4]) {
    const d = bday(-k), dd = new Date(d + "T12:00:00");
    w(`data/daily/${d}.md`, `# ${d}(${"日月火水木金土"[dd.getDay()]})

> 計画: 前日の棚卸で作成 / 朝の確認: 済

## 今日のゴール
1. 進行中のタスクを1つ進める

## 時間割
| 時間 | 内容 | タスク | 一手 |
|---|---|---|---|
| 09:00-09:30 | 💬 メール・チャットの確認 | - | - |
| 09:30-09:45 | 🗓 朝会 | - | - |
| 09:45-11:45 | 🎯 ${k % 2 ? "トップページの構成を決める" : "原稿の書き方をそろえる"} | ${k % 2 ? "WEB-1" : "WEB-4"} | - |
| 12:00-13:00 | 昼休み | - | - |
| 13:00-${k === 2 ? "16:00" : "15:00"} | 🎯 料金表を新しくする | SAL-1 | - |
| 15:00-15:30 | 💬 細切れ作業 | - | - |

## 棚卸
- 予定どおり進んだ
`);
  }
  w("data/launcher.yaml", `groups:
  - name: 連絡・会議
    items:
      - {id: mail, title: メール, kind: url, target: "https://mail.example.com", icon: mail, hint: 会社のメール}
      - {id: chat, title: チャット, kind: url, target: "https://chat.example.com", icon: chat, hint: チームのチャット}
  - name: 資料
    items:
      - {id: drive, title: 共有ドライブ, kind: url, target: "https://drive.example.com", icon: folder, hint: 部の共有フォルダ}
      - {id: sheet, title: 予算の表, kind: url, target: "https://sheet.example.com", icon: sheet, hint: 今期の予算, projects: [sales]}
  - name: Web サイトのリニューアル
    items:
      - {id: site, title: 今のサイト, kind: url, target: "https://www.example.com", icon: globe, projects: [web]}
      - {id: ticket, title: 制作会社の課題, kind: url, target: "https://tickets.example.com", icon: ticket, projects: [web]}
`);
  // 資料の画面用: 大枠 web の作業フォルダと資料
  const w2 = (p, t) => { fs.mkdirSync(path.dirname(path.join(work, p)), { recursive: true }); fs.writeFileSync(path.join(work, p), t); };
  w2("README.md", "# Web サイトのリニューアル\n\n3月末に新しいサイトを公開するための作業フォルダです。\n\n| フォルダ | 中身 |\n|---|---|\n| docs/ | 作った資料 |\n| minutes/ | 議事録 |\n");
  w2("docs/01_設計_トップページの構成.md", `# トップページの構成

> 最終更新: ${day(0)}

## 要約

| 項目 | 内容 |
|---|---|
| 目的 | 初めて来た人が、3秒で何の会社か分かる |
| 対象 | 新しいお客さま |
| 結論 | 案Bで進める（定例で最終確認） |

## 3つの案

| 案 | 中身 | 良い点 | 気になる点 |
|---|---|---|---|
| A | 大きな写真と一言 | 印象に残る | 情報が少ない |
| B | 一言と3つの強み | 分かりやすい | 写真が小さい |
| C | 事例を並べる | 信頼できる | 長くなる |

## 次にやること

1. 案Bの文言を鈴木さんと決める
2. 定例で田中さんに確認する
`);
  w2("docs/02_手順_原稿の書き方.md", "# 原稿の書き方\n\n- 1文は短く\n- 用語は一覧にそろえる\n");
  w("data/folders.yaml", `folders:\n  - {path: ${work}, project: web, role: 作業}\n`);
}

// PC と AI エージェントは、この PC の実際の状態・会話の記録を読む画面なので、API の答えを見本の値に差し替えて撮る
function pcSample() {
  const app = (n, v, cpu, c) => ({ n, path: `/Applications/${n}.app`, v, cpu, c, quit: false });
  return {
    platform: "macos", errors: [], fetched_at: `${day(0)}T10:39:00+09:00`,
    mac: {
      cores: 10, cpu: 18.5, top_cpu: [{ n: "ブラウザ", v: 9.2 }, { n: "チャット", v: 4.1 }, { n: "DayShirube", v: 1.6 }, { n: "表計算", v: 0.8 }],
      top_mem: [{ n: "ブラウザ", v: 3400, c: 24 }, { n: "チャット", v: 1200, c: 6 }, { n: "表計算", v: 640, c: 2 }, { n: "DayShirube", v: 310, c: 3 }],
      mem_total: 16, mem_free: 5.2, mem_used: 10.8, mem_compressed: 1.4, pressure: "normal", swap_total: 2, swap_used: 0.3,
      power_source: "AC", battery: { charge: 86, charging: true, health: 94, cycles: 210 }, low_power: false, thermal: {},
      disk_total: 494, disk_free: 212, uptime_days: 3.4,
      apps: [app("ブラウザ", 3400, 9.2, 24), app("チャット", 1200, 4.1, 6), app("表計算", 640, 0.8, 2)],
    },
    ai: { groups: [{ n: "Claude Code", v: 420, c: 2, cpu: 1.2 }], mem: 420, c: 2 },
    advice: [{ level: "ok", text: "いまは落ち着いています。重くなったら「30 秒見張る」で原因をつかめます。", quit: [] }],
  };
}
function agentSample(work) {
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
      sess("s3", "/tmp/dayshirube-sample/workspace", [3, 2, 2, 3, 2, 0, 0, 3, 2, 2, 3, 2, 0, 0, 2, 3, 2, 2, 3, 2, 0, 0, 2, 3, 2, 3, 2, 0, 0, 3], { "claude-sonnet-5-5": 120 }, { draft: 5, meeting: 4, task: 7 }, { "SAL-1": 4 }),
    ],
    limits: { status: "allowed", at: `${day(0)}T10:30:00+09:00`, billing: "subscription",
      unifiedWindows: { five_hour: { utilization: 0.32, resetsAt: now + 2 * 3600, status: "allowed" }, seven_day: { utilization: 0.41, resetsAt: now + 3 * 86400, status: "allowed" } } },
    tabs: [{ id: "claude", label: "Claude", ok: true }, { id: "codex", label: "Codex", ok: true }],
    skills: [], scopes: [],
  };
}

async function run() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "guide-shots-"));
  let server, browser;
  try {
    fs.cpSync(path.join(core, "template/workspace"), ws, { recursive: true });
    const workRoot = path.join(os.tmpdir(), "dayshirube-sample"), work = path.join(workRoot, "projects", "web");   // 作業フォルダはワークスペースの外に（資料の画面にパスの末尾が出る）
    fs.rmSync(workRoot, { recursive: true, force: true });
    sample(ws, work);
    // 本人の AI の会話（~/.claude・~/.codex）を写さないよう、サーバーは空のホームで動かす
    const home = path.join(ws, ".shot-home"); fs.mkdirSync(home);
    const probe = net.createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise((done) => probe.close(done));
    const origin = "http://127.0.0.1:" + port;
    server = spawn("python3", [path.join(core, "tools/tasks.py"), "serve", String(port)], { cwd: ws, env: { ...process.env, BRIDGE_HOME: ws, HOME: home, CODEX_HOME: path.join(home, ".codex") }, stdio: "ignore" });
    for (let attempts = 0; ; attempts++) {
      try { const res = await fetch(origin + "/data.js"); await res.arrayBuffer(); if (res.ok) break; } catch {}
      if (attempts === 80 || server.exitCode !== null) throw Error("試験サーバーが起動しませんでした");
      await new Promise((done) => setTimeout(done, 100));
    }
    fs.mkdirSync(out, { recursive: true });
    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: "ja-JP", timezoneId: "Asia/Tokyo", reducedMotion: "reduce", colorScheme: "light" });
    page.setDefaultTimeout(10000);
    await page.route("**/api/pc", (r) => r.request().method() === "GET" ? r.fulfill({ json: pcSample() }) : r.abort());
    await page.route("**/api/claude*", (r) => r.fulfill({ json: agentSample(work) }));
    // ランチャーに自動で並ぶアプリは、撮る PC に入っているものではなく見本にする
    await page.route((u) => u.pathname === "/api/launcher", async (r) => { if (r.request().method() !== "GET") return r.continue(); const res = await r.fetch(); const j = await res.json();
      await r.fulfill({ response: res, json: { ...j, missing: [], auto: [{ id: "auto-slack", title: "Slack", kind: "app", target: "/Applications/Slack.app", icon: "chat", auto: true }, { id: "auto-zoom", title: "Zoom", kind: "app", target: "/Applications/zoom.us.app", icon: "chat", auto: true }] } }); });
    await page.clock.setFixedTime(new Date(`${day(0)}T10:40:00+09:00`));
    await page.addInitScript(() => { try { localStorage.setItem("focus-edit", "on"); localStorage.setItem("focus-start-hide", "1"); if (!sessionStorage.getItem("shot-first-steps")) localStorage.setItem("focus-first-steps-hide", "1"); localStorage.setItem("focus-today-view", "work"); } catch {} });
    const shot = async (name, hash, ready, act, crop) => {
      await page.goto(origin + "/" + hash);
      await page.locator(ready).first().waitFor({ state: "attached" });
      if (act) await act();
      await page.mouse.move(page.viewportSize().width - 3, page.viewportSize().height / 2);   // サイドバー・上のバー・説明の吹き出しを開かない場所に置く
      await page.waitForTimeout(600);
      await (crop ? page.locator(crop) : page).screenshot({ path: path.join(out, name + ".png") });
      console.log("撮った:", name);
    };
    const activityApi = (url) => url.pathname === "/api/activity";
    await page.route(activityApi, (r) => r.fulfill({ json: { blocks: [
      { s: 480, e: 505, title: "サイトの公開手順を整理", session: "sample-activity-1", project: "web" },
      { s: 502, e: 520, title: "公開前の確認事項", session: "sample-activity-2", project: "web" },
    ] } }));
    await shot("today-personal-edit", "#/today", '[data-today-view="personal"]', async () => {
      await page.locator('[data-today-view="personal"]').click();
      await page.locator('.personal-timeline [data-personal-edit]').click();
    }, '.ds-modal [role="dialog"]');
    await page.keyboard.press("Escape");
    await shot("today-activity-details", "#/today", ".personal-tl-scroll", async () => {
      await page.locator(".personal-tl-scroll .tl-act").click();
    }, '.ds-modal [role="dialog"]');
    await page.keyboard.press("Escape");
    await page.unroute(activityApi);
    await page.locator('[data-today-view="work"]').click();

    const acts = {
      retro: () => page.getByRole("button", { name: "土日を表示" }).click(),
      memo: () => page.getByText("朝会のメモ").first().click(),   // 見本のメモを開いた状態で
      settings: async () => {
        await page.locator('[data-look-add="skin-sumi"]').click();
        await page.locator('[data-look-fork="skin-sumi"]').waitFor();
      },
      chat: () => page.getByText("読み込み中…").first().waitFor({ state: "detached" }).catch(() => {}),
      docs: async () => {   // 作業フォルダ web の資料を開いた状態で
        await page.locator(".view").getByText("web", { exact: true }).first().click();
        await page.locator(".view").getByText("docs", { exact: true }).first().click();
        await page.getByText(/トップページの構成/).first().click();
        await page.locator(".md-body h1").first().waitFor();
      },
    };
    await shot("settings-profile", "#/settings?tab=general", "[data-set-profile]", null, "[data-set-profile]");
    await shot("settings-about", "#/settings?tab=about", "[data-set-about]", null, ".set-layout");
    await page.setViewportSize({ width: 390, height: 844 });
    await shot("today-narrow", "#/today", '#view[data-route="today"] .now-card');
    await page.setViewportSize({ width: 1280, height: 800 });

    // [写真の名前, 画面の URL]
    for (const [name, hash] of [["today", "today"], ["week", "week"], ["board", "board"], ["people", "people"], ["memo", "memo"], ["retro", "retro"],
      ["docs", "docs"], ["launcher", "launcher"], ["chat", "chat"], ["packs", "packs"], ["settings", "settings?tab=look"], ["start", "start?step=welcome"], ["pc", "pc"], ["agent", "claude"]])
      await shot(name, "#/" + hash, `#view[data-route="${hash.split("?")[0]}"] > *`, acts[name]);

    // はじめに: 完了画面と、設定のあとの「はじめの一歩」（今日の画面の上）
    const startAgentApi = (u) => u.pathname === "/api/start" && u.searchParams.has("agent");
    await page.route(startAgentApi, (r) => r.fulfill({ json: { state: "ready" } }));   // 撮る PC の AI の接続によらず、つないだあとの画面にする
    await page.route((u) => u.pathname === "/api/start" && !u.search, async (r) => { const res = await r.fetch(); const j = await res.json();
      await r.fulfill({ response: res, json: { ...j, ai_candidates: [{ id: "claude", label: "Claude" }],
        first_steps: j.first_steps.map((x, i) => ({ ...x, done: i < 2 })) } }); });   // 見本は全部済んでいるので、途中の状態にする
    await page.goto(origin + "/#/start?step=complete");
    await page.reload();   // ハッシュだけの移動では、前に読んだ「はじめに」の状態が残る
    await shot("start-complete", "#/start?step=complete", '[data-start-page="complete"]', () => page.evaluate(() => document.activeElement?.blur()), ".start-wizard");
    await page.evaluate(() => { localStorage.removeItem("focus-first-steps-hide"); sessionStorage.setItem("shot-first-steps", "1"); });
    await page.goto(origin + "/#/today");
    await page.reload();
    await shot("start-first-steps", "#/today", ".start-first", null, ".start-first");
    await page.evaluate(() => { localStorage.setItem("focus-first-steps-hide", "1"); sessionStorage.removeItem("shot-first-steps"); });
    await page.unroute(startAgentApi);

    const isChatApi = url => url.pathname === "/api/chat";
    await page.route(isChatApi, async r => {
      const res = await r.fetch();
      const body = await res.json();
      await r.fulfill({ response: res, json: {
        ...body, agents: body.agents?.map(agent => agent.id === "claude" ? { ...agent, ok: true } : agent),
      } });
    });
    const permission = page.locator(".chat-pick").filter({ has: page.locator('[data-chat-pick-opt="mode"][data-v="auto-deny"]') });
    await shot("chat-auto-deny", "#/chat", ".chat-input", async () => {
      await page.evaluate(async () => {
        await loadChat(true);
        await chatNewConversation("claude");
      });
      await permission.locator("[data-chat-pick]").click();
      await permission.getByRole("option", { name: /確認が必要な操作は自動で拒否/ }).click();
      await permission.locator("[data-chat-pick]").click();
    }, ".chat-pick.open .chat-pick-menu");
    await page.unroute(isChatApi);

    const replySession = "sample-reply";
    await page.route(url => url.pathname === "/api/chat", r => {
      const query = new URL(r.request().url()).searchParams;
      if (!query.has("session")) return r.fulfill({ json: {
        sessions: [{ id: replySession, title: "サイト公開の準備", cwd: work, agent: "codex" }],
        agents: [{ id: "codex", label: "Codex", ok: true, models: [], modes: [] }],
      } });
      return r.fulfill({ json: { history: [
        { role: "user", text: "公開前のチェックリストを更新して" },
        ...Array.from({ length: 9 }, (_, i) => ({ role: "tool", name: "Edit", path: path.join(work, "docs", `note-${i + 1}.md`) })),
        { role: "assistant", text: "公開前のチェックリストを更新しました。\n\nスマホでの表示、問い合わせフォーム、公開日の案内を確認できるようにしました。公開日は定例で決めましょう。" },
      ] } });
    });
    await page.setViewportSize({ width: 1280, height: 500 });
    await shot("chat-notice", "#/chat?session=" + replySession, ".chat-files summary", async () => {
      await page.locator(".chat-where-title").getByText("サイト公開の準備").waitFor();
    }, ".chat-main");
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.unroute(url => url.pathname === "/api/chat");

    await page.route("**/api/notify-history", r => r.fulfill({ json: {
      unread: 5, through: 5, items: [
        { id: "approval", kind: "chat-approval", title: "サイト公開の準備", link: replySession, created: Date.parse(`${day(0)}T10:25:00+09:00`) / 1000 },
        { id: "failed", kind: "chat-failed", title: "公開前のリンクを確認する", link: "sample-failed", created: Date.parse(`${day(0)}T10:15:00+09:00`) / 1000 },
        { id: "due-soon", kind: "due-soon", title: "トップページの構成を決める", link: "WEB-1", due: bday(1), created: Date.parse(`${day(0)}T10:10:00+09:00`) / 1000 },
        { id: "overdue", kind: "overdue", title: "新しいサイトの公開日を決める", link: "WEB-3", created: Date.parse(`${day(0)}T10:05:00+09:00`) / 1000 },
        { id: "followup", kind: "followup", title: "制作会社から見積もりをもらう", link: "WEB-2", created: Date.parse(`${day(0)}T10:00:00+09:00`) / 1000 },
      ],
    } }));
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
      await lookSave({ skin: "" });   // 設定の写真で選んだ着せ替え（和紙と墨）を標準に戻してから、パックの画面を写す
      for (const id of ["basics", "ai-sessions"]) {
        const res = await api("/api/packs", { id, enabled: true, confirm: false });
        D.packs = res.packs;
      }
    });
    await shot("packs-manage", "#/packs?tab=installed", '.pk-card[data-pk-doc="calendar"]', async () => {
      await page.locator('.pk-card[data-pk-doc="calendar"] .pk-manage-menu summary').click();
    }, ".pk-wrap");

    // 作るタブ: 着せ替えの派生を1つ作り、その「…」を開いて写す
    await page.goto(origin + "/#/settings?tab=look");
    await page.waitForFunction(() => typeof lookEdOpen === "function");
    await page.evaluate(async () => {
      await lookEdOpen("skin-sumi", true);
      LOOK_ED.name = "和紙と緑";
      for (const mode of ["light", "dark"]) LOOK_ED.theme[mode] = { ...(LOOK_ED.theme[mode] || {}), accent: mode === "light" ? "#3f7d5c" : "#7fc4a0" };
      await lookEdSave();
      // 保存すると派生が入って見た目が変わるので、写す前に止める（作るタブではスイッチが切れた状態で写る）
      const made = D.packs.find((p) => p.name === "和紙と緑");
      D.packs = (await api("/api/packs", { id: made.id, enabled: false, confirm: false })).packs;
    });
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.goto(origin + "/#/packs?tab=create"); await page.reload();
    await shot("pack-create", "#/packs?tab=create", ".pk-create-start", async () => {
      await page.locator(".pk-row", { hasText: "和紙と緑" }).locator(".pk-manage-menu summary").click();
      await page.evaluate(() => document.scrollingElement.scrollTo(0, 0));
    });
    await page.setViewportSize({ width: 1280, height: 800 });

    // スマホの画面（今日のタブ）
    await page.setViewportSize({ width: 390, height: 780 });
    await shot("mobile", "m.html", "main *, #app *, body > *");
    await page.route("**/api/mobile-connection", (route) => route.fulfill({
      json: { computer: "仕事用 Mac", registered: true, device: "仕事用 iPhone", cloud_url: "https://app.dayshirube.com",
        version: fs.readFileSync(path.join(core, "VERSION"), "utf8").trim() },
    }));
    await shot("mobile-settings", "m.html", ".m-tabs", async () => {
      await page.locator('[data-tab="more"]').click();
      await page.locator('[data-open-tab="settings"]').click();
      await page.getByText("接続中", { exact: true }).waitFor();
    });
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(ws, { recursive: true, force: true });
    fs.rmSync(path.join(os.tmpdir(), "dayshirube-sample"), { recursive: true, force: true });
  }
}
run().catch((e) => { console.error(e); process.exit(1); });
