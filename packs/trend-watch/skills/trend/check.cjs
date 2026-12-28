#!/usr/bin/env node

"use strict";
const fs = require("node:fs"), path = require("node:path");

const { PACK, STORE, read, indexRows, safePath } = require("./issues.cjs");

if (process.argv[2] === "--article") {
  const key = process.argv[3] || "";
  if (!/^\d{4}-\d{2}-\d{2}\/[a-z0-9-]+$/.test(key)) throw Error("記事IDを確認してください");
  const [day, id] = key.split("/");
  const issue = read(day);
  const story = issue?.stories.find(s => s.id === id);
  if (issue?.date !== day || !story) throw Error("記事が見つかりません");
  const {title, lead, sources, blocks} = story;
  console.log(JSON.stringify({title, lead, sources, text: blocks.filter(b => b.text).map(b => b.text)}));
  process.exit(0);
}
if (process.argv[2] === "--history") {
  const before = process.argv[3];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(before || "")) {
    console.error("作る号の日付を --history YYYY-MM-DD で指定してください");
    process.exit(1);
  }
  const editions = indexRows().filter(e => e.date < before);
  console.log("直近7号（掲載日/id、テーマ、見出し）");
  const latest = new Map();
  for (const ed of editions) for (const s of ed.stories) {
    if (s.track) latest.set(s.track, { ...s, date: ed.date });
  }
  for (const ed of editions.slice(-7)) for (const s of ed.stories)
    console.log(`${ed.date}/${s.id} [${s.theme}] ${s.title}`);
  console.log("継続して追う問い（問いごとの最新記事。日付は掲載日）");
  for (const s of latest.values())
    console.log(`${s.track}  ${s.date}/${s.id}\n  ${s.watch}`);
  if (!latest.size) console.log("まだありません");
  process.exit(0);
}
const dates = (fs.existsSync(path.join(PACK, "editions")) ? fs.readdirSync(path.join(PACK, "editions")) : []).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();

const mtime = (d) => { try { return fs.statSync(path.join(PACK, "editions", d, "edition.js")).mtimeMs; } catch { return 0; } };
const date = process.argv[2] || [...dates].sort((a, b) => mtime(a) - mtime(b) || (a < b ? -1 : 1)).pop();
if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error("日付は YYYY-MM-DD で指定してください");
const dir = safePath("trend-watch/editions/" + (date || ""));
const errors = [], warns = [];
const E = (where, msg) => errors.push(`[${where}] ${msg}`), W = (where, msg) => warns.push(`[${where}] ${msg}`);

const SLOTS = ["work", "interest", "world", "detour"], SLOT_NAME = { work: "仕事", interest: "興味", world: "世の中", detour: "寄り道" };
const VISUAL = ["image", "svg", "steps", "slides", "scene3d", "mermaid", "video", "widget", "calc"];
const TYPES = [...VISUAL, "p", "h", "kpis", "table", "timeline", "cards", "callout", "quiz"];
const SCENE = ["torus", "tube", "helix", "coils", "sphere", "latCircle", "geoPath", "geoPoint", "line", "label"];
const LICENSE = /^(public domain|pd\b|cc0|cc by(-sa)? \d)/i;
const MERMAID = /^\s*(flowchart|graph|sequenceDiagram|timeline|mindmap|stateDiagram|classDiagram|gantt|pie|quadrantChart|xychart)/;
// From this issue on: one main story (longest, first) and three others with enough depth, each written toward an ending decided beforehand.
const MAIN_SINCE = "2026-12-28", MAIN_LEN = [1500, 2000], OTHER_LEN = [1000, 1600];
const str = (v) => typeof v === "string" && v.trim().length > 0;
const https = (v) => typeof v === "string" && /^https:\/\/[^\s]+$/.test(v);
const len = (v) => [...String(v || "")].length;


function load() {
  if (!date || !fs.existsSync(path.join(dir, "edition.js"))) { E(date || "号", `editions/${date || "<日付>"}/edition.js がありません`); return null; }
  let ed = null;
  try { ed = read(date); } catch (ex) { E("edition.js", `読み込めません: ${ex.message}`); return null; }
  if (!ed) E("edition.js", "TREND.edition({ … }) を呼んでいません");
  return ed;
}

function writeIndex() {
  const file = safePath("trend-watch/editions/index.js"), old = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  // Which version of the pack made each issue, so reactions can be compared before and after the instructions change. Older issues stay unmarked.
  const made = {}, day = new Date(), today = [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
  const previous = indexRows();
  for (const e of previous) if (e.made) made[e.date] = e.made;
  if (date >= today) made[date] ||= (fs.readFileSync(path.resolve(__dirname, "../../pack.yaml"), "utf8").match(/^version:\s*"?([\w.-]+)/m) || [])[1];
  // Rules learned from reactions have their own revision (data/pack-store/trend-watch/learned.md).
  const learned = safePath("pack-store/trend-watch/learned.md"), rev = fs.existsSync(learned) && (fs.readFileSync(learned, "utf8").match(/^版 (r\d+)/) || [])[1];
  if (rev && date >= today && made[date] && !made[date].includes("+")) made[date] += "+" + rev;
  const stories = ed.stories.map(s => {
    const summary = { id: s.id, slot: s.slot, theme: s.theme || "", title: s.title, short: s.short || s.title, next: s.next || [] };
    if (s.track) {
      const watch = s.blocks.find(b => b.watch === true);
      const line = s.blocks.find(b => b.type === "timeline" && b.items.some(i => i.ref));
      const analysis = s.blocks.find(b => b.type === "callout" && b.kind === "ai" && !b.watch && b.title);
      if (watch && line) {
        const points = line.items.map(({ref, label, text}) => ({ref: ref || date + "/" + s.id, label, text}));
        Object.assign(summary, {track: s.track, watch: watch.text, status: s.status, points, analysis: analysis?.text || ""});
      }
    }
    return summary;
  });
  // Keep earlier summaries intact. Draft folders and unrelated edits must not be published.
  const rows = previous.filter(e => e.date !== date);
  rows.push({ date, made: made[date], stories });
  rows.sort((a, b) => a.date.localeCompare(b.date));
  const text = "TREND.index(" + JSON.stringify(rows, null, 2) + ");\n";
  if (text === old) return false;
  const temp = file + "." + process.pid + ".tmp";
  fs.writeFileSync(temp, text, { flag: "wx" });
  try { fs.renameSync(temp, file); } finally { fs.rmSync(temp, {force: true}); }
  return true;
}

const used = new Set();
function file(where, name, maxMb) {
  if (!str(name)) return E(where, "ファイル名がありません");
  used.add(name);
  const f = path.join(dir, name);
  if (!/^[\w-][\w.-]*\.(?:png|jpe?g|gif|webp|webm|mp4)$/i.test(name) || name.includes("..")) return E(where, `ファイルは号のフォルダの直下に置きます（${name}）`);
  if (!fs.existsSync(f)) return E(where, `ファイルがありません: ${name}`);
  const mb = fs.statSync(f).size / 1e6;
  if (mb > maxMb) (maxMb > 5 ? E : W)(where, `${name} が大きすぎます（${mb.toFixed(1)}MB。目安 ${maxMb}MB まで）`);
}
function credit(where, c) {
  if (!c) return E(where, "credit（作者・ライセンス・出どころ）がありません");
  if (!str(c.author)) E(where, "credit.author がありません");
  if (!str(c.license) || !LICENSE.test(c.license)) E(where, `載せられるライセンスではありません（${c.license || "なし"}）。Public domain・CC0・CC BY・CC BY-SA だけ`);
  if (!https(c.source)) E(where, "credit.source（出どころのページの URL）がありません");
}
function svg(where, s, cover) {
  if (!str(s) || !/<svg[\s>]/.test(s)) return E(where, "SVG がありません");
  if (!/viewBox="/.test(s)) E(where, "SVG に viewBox がありません");
  if (/<script|\son\w+=|javascript:/i.test(s)) E(where, "SVG にスクリプトを書けません");
  if (/(href|src)="https?:|url\(\s*['"]?https?:/i.test(s)) E(where, "SVG から外のファイルは読めません（枠の中は通信できない）");
  if (/(fill|stroke)="#|(fill|stroke|color)\s*:\s*#|(fill|stroke)="(rgb|hsl|black|white|red|blue|green|gray|grey)/i.test(s)) W(where, "色を直接書いています。trend.css の共通クラス（a-… / l-…）か var(--…) を使うと、ダークでも合います");
  if (!cover && !/aria-label="/.test(s)) W(where, 'SVG に role="img" と aria-label（図の説明）を付けてください');
}
function quiz(where, q) {
  if (!q) return E(where, "クイズ（quiz）がありません");
  if (!str(q.q)) E(where, "quiz.q がありません");
  if (!Array.isArray(q.choices) || q.choices.length < 2 || q.choices.length > 4 || !q.choices.every(str)) E(where, "quiz.choices は2〜4個の文にします");
  else if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer >= q.choices.length) E(where, `quiz.answer は正解の番号（0 から数えて 0〜${q.choices.length - 1}）にします`);
  if (!str(q.explain)) E(where, "quiz.explain（答えの説明）がありません");
}

function block(where, b, ed) {
  if (!b || !TYPES.includes(b.type)) return E(where, `知らない種類のブロックです（${b && b.type}）。使えるのは ${TYPES.join("・")}`);
  const t = b.type;
  if (t === "p") {
    if (!str(b.text)) return E(where, "text がありません");
    for (const para of b.text.split(/\n{2,}/)) if (len(para) > 200) W(where, `段落が長いです（${len(para)}字）。2〜3文に分けるか、図に任せてください`);
  } else if (t === "h") { if (!str(b.text)) E(where, "text がありません"); }
  else if (t === "image") { file(where, b.src, 1.5); credit(where, b.credit); if (!str(b.alt) && !str(b.caption)) E(where, "alt か caption がありません"); }
  else if (t === "svg") svg(where, b.svg);
  else if (t === "kpis") {
    if (!Array.isArray(b.items) || b.items.length < 2 || b.items.length > 4) E(where, "kpis の items は2〜4個にします");
    for (const i of b.items || []) { if (!str(i.label) || !str(i.value)) E(where, "kpis の項目に label と value が要ります"); else if (len(i.value) > 11) W(where, `数字が長くて切れます（${i.value}）。短くして note に回してください`); }
  } else if (t === "table") {
    if (!Array.isArray(b.head) || !Array.isArray(b.rows) || !b.rows.length) return E(where, "table には head と rows が要ります");
    b.rows.forEach((r, k) => { const c = r.cells || r; if (!Array.isArray(c) || c.length !== b.head.length) E(where, `${k + 1}行目の列の数が見出し（${b.head.length}列）と合いません`); });
  } else if (t === "timeline") { if (!Array.isArray(b.items) || b.items.length < 2 || !b.items.every((i) => str(i.date) && str(i.label))) E(where, "timeline は date と label のある項目を2つ以上にします"); if ((b.items || []).length > 5) W(where, "timeline が6個以上だと横に入りきりません"); }
  else if (t === "cards") { if (!Array.isArray(b.items) || b.items.length < 2 || !b.items.every((i) => str(i.title) && str(i.text))) E(where, "cards は title と text のある項目を2つ以上にします"); }
  else if (t === "callout") { if (!["me", "ai", "src", "note"].includes(b.kind)) E(where, "callout の kind は me・ai・src・note のどれかにします"); if (!str(b.text)) E(where, "text がありません"); }
  else if (t === "slides") {
    if (!Array.isArray(b.slides) || b.slides.length < 3 || b.slides.length > 7) return E(where, "slides は3〜7枚にします");
    b.slides.forEach((s, k) => { const w = `${where} ${k + 1}枚目`;
      if (!str(s.title) || !str(s.text)) E(w, "title と text が要ります"); else if (len(s.text) > 130) W(w, `文が長いです（${len(s.text)}字）。スライドは1枚1つのこと`);
      if (s.svg) svg(w, s.svg); else if (s.image) file(w, s.image, 1.5); else E(w, "絵（svg か image）が要ります"); });
  } else if (t === "steps") {
    svg(where, b.svg);
    if (!Array.isArray(b.steps) || b.steps.length < 2 || b.steps.length > 6 || !b.steps.every(str)) return E(where, "steps は2〜6個の説明にします");
    const marks = [...String(b.svg).matchAll(/data-(from|at|until)="(\d+)"/g)].map((m) => Number(m[2]));
    if (!marks.length) E(where, '図の部品に data-from="番号" がありません（手順ごとに出す部品に付ける。番号は 0 から）');
    if (marks.some((n) => n >= b.steps.length)) E(where, `data-from / data-at の番号が手順の数（${b.steps.length}）を超えています（番号は 0 から）`);
    for (let k = 1; k < b.steps.length; k++) if (!marks.includes(k)) W(where, `手順${k + 1}で増える部品がありません（data-from="${k}"）`);
  } else if (t === "scene3d") {
    const o = b.scene && b.scene.objects;
    if (!Array.isArray(o) || !o.length) return E(where, "scene.objects がありません");
    for (const x of o) if (!SCENE.includes(x.kind)) E(where, `知らない部品です（${x.kind}）。使えるのは ${SCENE.join("・")}`);
    if (!str(b.alt) && !str(b.title)) E(where, "alt か title（図の説明）が要ります");
    if (!Array.isArray(b.legend) || !b.legend.length) W(where, "legend（色の説明）を付けてください");
  } else if (t === "mermaid") {
    if (!str(b.code)) return E(where, "code がありません");
    if (!MERMAID.test(b.code)) W(where, "Mermaid の図の種類（flowchart・sequenceDiagram など）で始めてください");
    if (/\bclick\b|href/i.test(b.code)) E(where, "Mermaid にリンクは書けません");
  } else if (t === "video") {
    if (!str(b.title)) E(where, "title がありません");
    if (b.src) { if (!/\.(webm|mp4)$/i.test(b.src)) E(where, "動画は .webm か .mp4 にします"); file(where, b.src, 25); credit(where, b.credit); }
    else if (!https(b.url)) E(where, "src（号のフォルダの動画）か url（外の動画のリンク）が要ります");
  } else if (t === "widget") {
    if (!str(b.id) || !ed.widgets.includes(b.id)) E(where, `widgets に ${b.id} の関数がありません`);
    if (!str(b.title)) E(where, "title がありません");
  } else if (t === "calc") {
    const ids = new Set();
    if (!Array.isArray(b.inputs) || !b.inputs.length || !Array.isArray(b.outputs) || !b.outputs.length) return E(where, "calc には inputs（つまみ）と outputs（結果）が要ります");
    for (const i of b.inputs) { if (!/^[a-z]\w*$/.test(i.id || "") || !str(i.label) || !(Number(i.min) < Number(i.max))) E(where, "つまみには id（英小文字で始まる名前）・label・min < max が要ります"); ids.add(i.id); }
    for (const o of b.outputs) { const names = String(o.expr ?? "").match(/[A-Za-z_]\w*/g) || [];
      if (!str(o.label) || !str(String(o.expr ?? "")) || /[^\w\s.+\-*/(),]/.test(String(o.expr)) || names.some((n) => !ids.has(n) && !["min", "max", "round", "floor", "ceil", "abs"].includes(n))) E(where, `結果には label と、つまみの名前だけを使った式（expr）が要ります（${o.expr}）`); }
    if (!str(b.title)) E(where, "title がありません");
  } else if (t === "quiz") quiz(where, b);
  if (VISUAL.includes(t) && t !== "image" && !str(b.title)) W(where, "title（図の題）を付けてください");
}

function tracking(st, blocks) {
  const w = st.id;
  const related = ["続報", "関連分析"].includes(st.status);
  const lines = blocks.filter(b => b?.type === "timeline" && Array.isArray(b.items) && b.items.some(i => i?.ref));
  if (!related && !st.track && !lines.length && !blocks.some(b => b?.watch)) return;
  if (!related) E(w, "過去の号とつなぐ記事は「続報」か「関連分析」にします");
  if (!str(st.track)) E(w, "track に継続して追う問いを書きます");
  if (lines.length !== 1) E(w, "過去記事の ref がある年表を1つ入れます");
  const items = lines[0]?.items || [];
  const seen = new Set();
  let prev = "";
  for (const [k, item] of items.entries()) {
    const last = k === items.length - 1;
    const key = last ? date : String(item.ref || "").split("/")[0];
    if (last && (!item.now || item.ref)) E(w, "年表の最後は今回（now: true、ref なし）にします");
    if (!last) {
      if (item.now || !/^\d{4}-\d{2}-\d{2}\/[a-z0-9-]+$/.test(item.ref) ||
          !dates.includes(key) || key >= date || key < prev || seen.has(item.ref)) {
        E(w, "過去記事の ref は掲載順に、重複のない日付/id を指定します");
        continue;
      }
      seen.add(item.ref);
      prev = key;
      let past;
      try { past = read(key); } catch {}
      if (past?.date !== key || !past?.stories?.some(s => key + "/" + s.id === item.ref))
        E(w, `参照先の記事がありません: ${item.ref}`);
    }
    if (item.date !== key + "号") E(w, "年表の date は参照先の YYYY-MM-DD号 にそろえます");
  }
  if (!seen.size) E(w, "過去の記事を1本以上参照します");
  const watches = blocks.filter(b => b.watch === true);
  if (watches.length !== 1 || watches[0].type !== "callout" || watches[0].kind !== "ai" || !str(watches[0].title))
    E(w, "次に追う指標を watch: true の AI 囲み1件にまとめます");
  if (!blocks.some(b => b.type === "callout" && b.kind === "ai" && !b.watch && str(b.title)))
    E(w, "事実と分けて、読み解きと限界を AI 囲みに書きます");
}

// Labels shown inside a visual block. Used to catch two visuals that say the same thing.
function labels(b) {
  const texts = (s) => [...String(s || "").matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map((m) => m[1]);
  const raw = b.type === "svg" ? texts(b.svg)
    : b.type === "steps" ? [...texts(b.svg), ...(b.steps || [])]
    : b.type === "mermaid" ? [...String(b.code || "").matchAll(/[[({]+"?([^\[\](){}"]+)"?[\])}]+/g)].map((m) => m[1])
    : b.type === "timeline" ? (b.items || []).filter((i) => !i.ref && !i.now).flatMap((i) => [i.date, i.label])
    : b.type === "cards" ? (b.items || []).map((i) => i.title) : [];
  const clean = raw.map((x) => String(x).replace(/<[^>]*>/g, "").replace(/[\s・、。（）()「」]/g, "")).filter((x) => len(x) >= 2);
  return [...new Set(clean)];
}
const pairs = (s) => { const c = [...s]; return new Set(c.slice(1).map((x, i) => c[i] + x)); };
function alike(a, b) {
  const x = pairs(a), y = pairs(b);
  const least = Math.min(x.size, y.size);   // labels up to 3 characters must be fully contained
  return [...x].filter((p) => y.has(p)).length / least >= (least <= 2 ? 1 : 0.5);
}
function overlaps(w, blocks) {
  const list = blocks.map((b, i) => ({ i, type: b && b.type, words: b ? labels(b) : [] })).filter((v) => v.words.length >= 2);
  list.forEach((a, n) => list.slice(n + 1).forEach((b) => {
    const [few, many] = a.words.length <= b.words.length ? [a.words, b.words] : [b.words, a.words];
    const left = new Set(many), same = [];   // pair labels one to one, exact match first
    for (const x of few) {
      const hit = [...left].find((y) => y === x) || [...left].find((y) => alike(x, y));
      if (hit) { left.delete(hit); same.push(x); }
    }
    // both sides must overlap, not just a shared word
    if (same.length >= 2 && same.length / few.length >= 0.6 && same.length / many.length >= 0.5) W(w, `${a.i + 1}番目（${a.type}）と${b.i + 1}番目（${b.type}）の中身がほぼ同じです（${same.join("・")}）。片方を外すか、別のことを伝える図に替えてください`);
  }));
}

// Covers sit side by side, so drawings that differ only in their words look like one picture.
function covers(stories) {
  const shape = (s) => s.replace(/aria-label="[^"]*"/g, "").replace(/(<text\b[^>]*>)[\s\S]*?(<\/text>)/g, "$1$2").replace(/\s+/g, " ");
  const drawn = stories.filter((s) => s.cover && str(s.cover.svg)), groups = new Map();
  for (const s of drawn) groups.set(shape(s.cover.svg), [...(groups.get(shape(s.cover.svg)) || []), s.id]);
  for (const ids of groups.values()) if (ids.length > 1) E("表紙", `${ids.join("・")} が、文字だけ違う同じ絵です。記事ごとに、写真か題材の形を描いた絵にしてください`);
  if (stories.length && drawn.length === stories.length) W("表紙", "写真が1枚もありません。実物・現場・歴史の記事は commons.py で写真を探してください");
  for (const s of stories) if (s.cover && s.cover.image && !(s.blocks || []).some((b) => b && b.type === "image" && b.src === s.cover.image)) W(`${s.id} 表紙`, "表紙の写真はクレジットが出ません。同じ写真を記事の image にも置いてください");
}

function ending(st, blocks) {
  const w = st.id || "(id なし)", n = len(blocks.filter((b) => b && b.type === "p").map((b) => String(b.text || "").replace(/\*\*|\s/g, "")).join(""));
  if (!str(st.point)) E(w, "point（オチを1文で）がありません。書く前に決めます");
  if (blocks.filter((b) => b && !b.watch).at(-1)?.type !== "p") E(w, "最後は、オチに着地する段落（p）で終えます。注意や前提は note に書きます");
  if (st.main) {
    if (n < MAIN_LEN[0]) E(w, `主役の本文が短いです（${n}字）。${MAIN_LEN[0]}〜${MAIN_LEN[1]}字に。言い換えで延ばさず、調べ足してください`);
    else if (n > MAIN_LEN[1]) W(w, `主役の本文が長いです（${n}字）。${MAIN_LEN[1]}字までに`);
    if ((st.sources || []).length < 3) W(w, "主役の出典が3つより少ないです。経緯や反対の見方を、別の資料でも確かめてください");
  } else {
    if (n < OTHER_LEN[0]) E(w, `本文が短いです（${n}字）。主役以外も${OTHER_LEN[0]}〜${OTHER_LEN[1]}字に。言い換えで延ばさず、調べ足してください`);
    else if (n > OTHER_LEN[1]) W(w, `本文が長いです（${n}字）。主役以外は${OTHER_LEN[1]}字までに`);
    if ((st.sources || []).length < 2) W(w, "出典が1つだけです。経緯や反対の見方を、別の資料でも確かめてください");
  }
}

function story(st, ed, ids) {
  const w = st.id || "(id なし)";
  if (!/^[a-z0-9-]+$/.test(st.id || "")) E(w, "id は英小文字・数字・ハイフンにします"); else if (ids.has(st.id)) E(w, "id が重なっています");
  ids.add(st.id);
  if (!SLOTS.includes(st.slot)) E(w, `slot は ${SLOTS.join("・")} のどれかにします`);
  for (const k of ["title", "lead", "why", "read"]) if (!str(st[k])) E(w, `${k} がありません`);
  if (!str(st.short)) W(w, "short（次へのボタンに出す短い題）を付けてください");
  if (len(st.title) > 36) W(w, `題が長いです（${len(st.title)}字）。36字までにすると表紙に収まります`);
  if (len(st.lead) > 120) W(w, `lead が長いです（${len(st.lead)}字）。2文・120字までに`);
  if (!st.cover) E(w, "cover（表紙の絵）がありません"); else if (st.cover.svg) svg(`${w} 表紙`, st.cover.svg, true); else file(`${w} 表紙`, st.cover.image, 1.5);
  const blocks = Array.isArray(st.blocks) ? st.blocks : [];
  const shaped = date >= MAIN_SINCE, least = 4;
  if (blocks.length < least) E(w, `blocks が少なすぎます（${blocks.length}個）。${least}個以上`);
  if (shaped) ending(st, blocks);
  if (st.note !== undefined && !str(st.note)) E(w, "note は文で書きます（要らなければ消します）");
  blocks.forEach((b, i) => block(`${w} › ${i + 1}番目 ${b && b.type}`, b, ed));
  const kinds = new Set(blocks.map((b) => b && b.type).filter((t) => VISUAL.includes(t)));
  if (!kinds.size) E(w, "見せるブロック（写真・図・立体・スライド・動画・さわる部品など）が1つもありません"); else if (kinds.size < 2 && !shaped) W(w, "見せ方が1種類だけです。もう1種類あると伝わります");
  if (!Array.isArray(st.sources) || !st.sources.length) E(w, "sources（確かめたページ）がありません");
  for (const s of st.sources || []) { if (!str(s.title) || !https(s.url) || !str(s.by)) E(w, `出典に title・by・https の url が要ります（${s.title || s.url || "?"}）`); if (!["公式", "報道", "資料"].includes(s.kind)) E(w, "出典の kind は 公式・報道・資料 のどれかにします"); }
  quiz(`${w} › quiz`, st.quiz);
  if (!Array.isArray(st.terms) || !st.terms.length || !st.terms.every((t) => str(t.term) && str(t.text))) E(w, "terms（ことば）を1つ以上、term と text で書きます"); else if (st.terms.length > 5) W(w, "terms は5つまでに");
  if (!Array.isArray(st.next) || st.next.length < 2 || !st.next.every(str)) E(w, "next（ここから広げる話題）を2つ以上書きます");
  if (!Array.isArray(st.ask) || !st.ask.length || !st.ask.every(str)) E(w, "ask（AI に聞く文）を1つ以上書きます");
  if (st.slot === "work" && !blocks.some((b) => b.type === "callout" && b.kind === "me")) E(w, "仕事の枠には「自分への関係」（callout の kind: me）が要ります");
  if (st.slot === "detour" && (ed.themes || []).includes(st.theme)) W(w, "寄り道は登録テーマの外から選びます");
  if (!str(st.theme)) E(w, "theme（話題の分野）がありません"); else if (/今日は何の日|寄り道|そのほか|その他|雑学|ニュース/.test(st.theme)) W(w, `theme は話題の分野の名前にします（${st.theme} → 歴史・生物・国際関係 など）。興味の地図で新しい分野として見えます`);
  overlaps(w, blocks);
  tracking(st, blocks);
  return kinds;
}


function leftovers(v, where) {
  if (typeof v === "string") { if (/TODO|<日付>|<ワークスペース>|〇〇|^…$|^\.\.\.$/.test(v.trim())) E(where, `書きかけが残っています（${v.trim().slice(0, 24)}）`); return; }
  if (Array.isArray(v)) return v.forEach((x, i) => leftovers(x, where));
  if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) if (!["svg", "code", "scene", "widgets"].includes(k)) leftovers(x, where);
}

const ed = load();
if (ed) {
  if (ed.date !== date) E("号", `date（${ed.date}）がフォルダの名前（${date}）と合いません`);
  const stories = Array.isArray(ed.stories) ? ed.stories : [];
  for (const s of SLOTS) { const n = stories.filter((x) => x.slot === s).length; if (n !== 1) E("号", `${SLOT_NAME[s]}（${s}）の記事は1件にします（今 ${n} 件）`); }
  const ids = new Set(), kinds = new Set();
  covers(stories);
  for (const st of stories) { for (const k of story(st, ed, ids)) kinds.add(k); leftovers(st, st.id || "記事"); }
  if (date >= MAIN_SINCE && (stories.filter((s) => s.main === true).length !== 1 || stories[0]?.main !== true)) E("号", "主役（main: true）を1件だけ決めて、stories の先頭に置きます");
  if (date < MAIN_SINCE && kinds.size < 4) E("号", `見せ方が ${kinds.size} 種類です（${[...kinds].join("・") || "なし"}）。写真・図・動く図解・スライド・立体・関係図・動画・試算・さわる部品から4種類以上`);
  if (!Array.isArray(ed.themes) || !ed.themes.length) W("号", "themes（登録テーマ）がありません");
  try { const store = JSON.parse(fs.readFileSync(STORE, "utf8"));
    if (Array.isArray(store.themes) && JSON.stringify(store.themes) !== JSON.stringify(ed.themes)) W("号", `themes が保存先（${store.themes.join("・")}）と違います`); } catch {}
  for (const b of ed.briefs || []) if (!str(b.theme) || !str(b.title) || !https(b.url)) E("ほかにも", `theme・title・https の url が要ります（${b.title || "?"}）`);
  if ((ed.briefs || []).length > 6) W("ほかにも", "briefs は6件までに");
  for (const f of fs.readdirSync(dir)) if (!f.startsWith(".") && f !== "edition.js" && !used.has(f)) W("号", `使っていないファイルがあります: ${f}`);
  var summary = `${stories.length}件・ブロック ${stories.reduce((n, s) => n + (s.blocks || []).length, 0)}個・見せ方 ${kinds.size}種類（${[...kinds].join("・")}）`;
}

console.log(`毎日のトレンド ${date || ""} の検査`);
if (errors.length) console.log(`✗ 直す所 ${errors.length}件\n${errors.map((e) => "  - " + e).join("\n")}`);
if (warns.length) console.log(`△ 気になる所 ${warns.length}件\n${warns.map((e) => "  - " + e).join("\n")}`);
if (!errors.length) console.log(`○ 合格: ${summary}`);
if (ed && !errors.length && writeIndex()) console.log("  号の一覧（editions/index.js）を書き直しました");
process.exit(errors.length ? 1 : 0);
