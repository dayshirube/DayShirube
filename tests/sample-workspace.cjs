// Fictional sample data (people, projects, tasks, memos) for a workspace.
// Used by tests/guide-shots.browser.cjs for the guide photos, and to build the demo workspace for App Review:
//   node tests/sample-workspace.cjs <workspace> <work folder>
// The dates are relative to today (weekends move back to Friday), so build the demo shortly before using it.
const fs = require("node:fs");
const path = require("node:path");
const { lang, L } = require("./guide-lang.cjs");   // GUIDE_LANG=en writes the sample in English

// Base day: today (a weekend moves back to Friday). The guide photos also freeze the clock at 10:40 that day.
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const base = new Date(); base.setHours(12, 0, 0, 0);
while ([0, 6].includes(base.getDay())) base.setDate(base.getDate() - 1);
const day = (n) => { const d = new Date(base); d.setDate(d.getDate() + n); return iso(d); };
// n business days later (earlier if negative), so due dates never fall on a weekend.
const bday = (n) => { const d = new Date(base); for (let k = 0; k < Math.abs(n);) { d.setDate(d.getDate() + Math.sign(n)); if (![0, 6].includes(d.getDay())) k++; } return iso(d); };
const WD = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][base.getDay()];
const WDJ = "日月火水木金土"[base.getDay()];

function sample(ws, work) {
  if (lang !== "ja") {
    const ui = path.join(ws, "data/ui.yaml"), misc = path.join(ws, "data/projects/misc.yaml");
    fs.writeFileSync(ui, fs.readFileSync(ui, "utf8").replace(/^language: .*$/m, "language: " + lang));
    fs.writeFileSync(misc, L(fs.readFileSync(misc, "utf8")));
  }
  const w = (p, s) => { fs.mkdirSync(path.dirname(path.join(ws, p)), { recursive: true }); fs.writeFileSync(path.join(ws, p), L(s)); };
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
  - {id: SAL-1, title: 料金表を新しくする, status: doing, priority: mid, due: ${bday(2)}, estimate_h: 2, next_action: 新しい料金を表に入れる, last_touched: ${bday(0)}}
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
  // For the look-back: timetables of the previous 4 business days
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
  // For the documents screen: the work folder and documents of project "web"
  const w2 = (p, t) => { fs.mkdirSync(path.dirname(path.join(work, p)), { recursive: true }); fs.writeFileSync(path.join(work, L(p)), L(t)); };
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

module.exports = { sample, day, bday, iso, base };

if (require.main === module) {
  const [ws, work] = process.argv.slice(2).map((p) => p && path.resolve(p));
  if (!ws || !work) { console.error("usage: node tests/sample-workspace.cjs <workspace> <work folder>"); process.exit(2); }
  if (fs.existsSync(path.join(ws, "data"))) { console.error(`${ws} already has data/; remove it first`); process.exit(1); }
  fs.cpSync(path.resolve(__dirname, "../template/workspace"), ws, { recursive: true });
  sample(ws, work);
  console.log(`sample workspace: ${ws}`);
}
