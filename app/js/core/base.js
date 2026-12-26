/* Bridge — 土台: データの読み込み・ユーティリティ・データ整形・状態
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

let D = window.TASK_DATA;
// http(s) で開いたとき＝ tools/tasks.py serve 経由 → 編集できる。file:// は表示専用
const SERVED = location.protocol.startsWith("http");
// Edit mode (pen in the top bar / mode chip under the sidebar). Off by default: the screen is for viewing, changes go through Claude
const EDIT = SERVED && localStorage.getItem("focus-edit") === "on";
if (!D) { document.getElementById("view").innerHTML = `<div class="ds-empty-line">${tr("data.js が見つかりません。")}<br><code>python3 tools/tasks.py html</code> ${tr("を実行してください。")}</div>`; throw new Error("data.js が見つかりません"); }

// ================= ユーティリティ =================
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const md = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a class="inline-link" href="$2" target="_blank" rel="noopener">$1</a>');
const WD = ["日", "月", "火", "水", "木", "金", "土"];
const WK = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const STATUS = { todo: "未着手", doing: "進行中", waiting: "待ち", done: "完了", dropped: "中止" };
const PRI = { high: "高", mid: "中", low: "低" };
const KIND = { deadline: "納期あり", "long-term": "長期", routine: "定常" };

// 会議の AI の要約（取り込んだメモの source）の表示名。source の無いメモは本人が書いたメモ
const RECAP_LABEL = { copilot: "Copilot", gemini: "Gemini", ai: "AI" };
const recapLabel = (src) => src ? RECAP_LABEL[src] || "AI" : "";
const pd = (s) => { if (!s) return null; const [y, m, d] = String(s).slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d); };
// 時間割のタスク列（「PROJ-1, PROJ-2」のように並ぶことがある）の先頭の ID
const firstTaskId = (v) => (String(v || "").match(/[A-Z][A-Z0-9]*-\d+/) || [])[0];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const weekStart = (d) => addDays(d, -d.getDay());   // calendars and date strips show weeks from Sunday
const same = (a, b) => a && b && iso(a) === iso(b);
const md_ = (d) => `${d.getMonth() + 1}/${d.getDate()}`;
const mdw = (d) => `${md_(d)}(${uiLanguage === "ja" ? WD[d.getDay()] : uiWeekday(d)})`;
const hm = (s) => { const [h, m] = s.trim().split(":").map(Number); return h * 60 + m; };
const fmtHM = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

let P, HOL, PROJECTS, TASKS, BY_ID, PEOPLE, PERSON, ME, ORGS;
const isWork = (d) => d.getDay() > 0 && d.getDay() < 6 && !HOL.has(iso(d));
const bizDays = (a, b) => { // a→b の営業日数（a当日含まず、b含む）
  if (same(a, b)) return 0;
  const sign = b > a ? 1 : -1; let [lo, hi] = b > a ? [a, b] : [b, a]; let n = 0;
  for (let d = addDays(lo, 1); d <= hi; d = addDays(d, 1)) if (isWork(d)) n++;
  return n * sign;
};
const params = new URLSearchParams(location.search);
const TODAY = params.get("today") ? pd(params.get("today")) : pd(iso(new Date()));
const nowMin = () => { if (params.get("now")) return hm(params.get("now")); const n = new Date(); return n.getHours() * 60 + n.getMinutes(); };

// ================= データ整形 =================
const pkey = (n) => String(n || "").split(/[（(]/)[0].trim();
function hydrate(d) {
  D = d; P = D.profile || {}; HOL = new Set((P.holidays || []).map(String));
  PROJECTS = (D.projects || []).map((p, i) => ({ ...p, color: `var(--c${p.color || (i % 8) + 1})`, tasks: p.tasks || [] }));
  TASKS = PROJECTS.flatMap((p) => p.tasks.map((t) => ({ ...t, project: p, dueD: pd(t.due), touchedD: pd(t.last_touched) })));
  BY_ID = Object.fromEntries(TASKS.map((t) => [t.id, t]));
  // 親子: parent に親のIDを書く。親の「最終更新」は子の更新も含める（放置気味の誤検知を防ぐ）
  for (const t of TASKS) { t.parentT = BY_ID[t.parent] || null; t.kids = TASKS.filter((k) => k.parent === t.id && k.status !== "dropped"); }
  for (const t of TASKS) { const ds = [t.touchedD, ...t.kids.map((k) => k.touchedD)].filter(Boolean); t.touchedD = ds.length ? new Date(Math.max(...ds)) : null; }
  // 一覧の項目は1行の文字列で書かれていてもリストとして扱う
  const asList = (v) => (v == null || v === "" ? [] : Array.isArray(v) ? v : [v]);
  PEOPLE = (D.people || []).map((x) => ({ ...x, handles: asList(x.handles), report_for: asList(x.report_for), aliases: asList(x.aliases), key: pkey(x.name) }));
  PERSON = Object.fromEntries(PEOPLE.map((x) => [x.key, x]));
  ME = D.me || {}; ORGS = D.orgs || {};
  if (typeof packSlot === "function") packSlot("data", d);   // 入っているパックのデータの組み立て（Jira など。features/packs.js）
}
hydrate(D);
const personOf = (n) => PERSON[pkey(n)];
const isReportee = (x) => /報告先/.test(x.relation || "") || PROJECTS.some((p) => (p.report_to || []).some((n) => pkey(n) === x.key));
const orgBadge = (o) => o ? `<span class="badge org org-${esc(o)}" title="${esc(ORGS[o]?.note || "")}">${I.globe}${esc(ORGS[o]?.label || o)}</span>` : "";
const isAdvisor = (x) => !isReportee(x) && (x.report_for || []).length > 0;
// その人が関わる未完了タスク（担当として一緒に作業 / 待ち相手 / 報告先の大枠）
const tasksOf = (x) => TASKS.filter((t) => isActive(t) && ((t.people || []).some((n) => pkey(n) === x.key) || (t.waiting_for || "").includes(x.key)));
const reportProjectsOf = (x) => PROJECTS.filter((p) => (p.report_to || []).some((n) => pkey(n) === x.key));
const isActive = (t) => !["done", "dropped"].includes(t.status) && t.project.status !== "done";
const staleDays = () => P.stale_days || 5;
const isStale = (t) => isActive(t) && t.status !== "waiting" && (!t.touchedD || bizDays(t.touchedD, TODAY) >= staleDays());
// 長期・バックグラウンド: 長期タスクで優先度が高くなく、期限もマイルストーンも近くないもの。
// 「今日のフォーカス」には出さず、小さい1行で見せる。近づいたら自動でフォーカスへ上がる。
const BG_DUE_DAYS = 10, BG_MS_DAYS = 5;
const nextMs = (t) => (t.milestones || []).filter((m) => !m.done && m.date).map((m) => ({ ...m, d: pd(m.date) })).sort((a, b) => a.d - b.d)[0] || null;
const isNear = (t) => { const m = nextMs(t); return (t.dueD && bizDays(TODAY, t.dueD) <= BG_DUE_DAYS) || (m && bizDays(TODAY, m.d) <= BG_MS_DAYS); };
const isBg = (t) => isActive(t) && t.kind === "long-term" && t.priority !== "high" && !isNear(t);

// 待ち: 待ち始めた日（waiting_since。無ければ最終更新）からの営業日数と、催促候補か（tools/tasks.py の waiting_info と同じ）
const waitInfo = (t) => {
  if (t.status !== "waiting") return null;
  const since = pd(t.waiting_since) || pd(t.last_touched); let nud = pd(t.last_nudged);
  if (nud && since && nud < since) nud = null;
  const base = nud || since;
  return { since, nud, days: since ? bizDays(since, TODAY) : null, nudge: !!base && bizDays(base, TODAY) >= (P.nudge_days || 3) };
};
const waitBadge = (t) => { const w = waitInfo(t); if (!w || w.days == null) return "";
  return `<span class="badge ${w.nudge ? "over" : "st-waiting"}" title="${w.since ? tr("{0} から待ち", { 0: md_(w.since) }) : ""}${w.nud ? tr("・最後の催促 {0}", { 0: md_(w.nud) }) : ""}">${tr("{0}待ち {1}日{2}", { 0: I.pause, 1: w.days, 2: w.nudge ? tr("・催促候補") : "" })}</span>`; };
const nudgeText = (t) => {
  const w = waitInfo(t); const who = (t.people || [])[0] || PEOPLE.find((x) => (t.waiting_for || "").includes(x.key))?.name || "";
  return tr("{0}お疲れ様です。\n{1}お願いした件（{2}）について、その後の状況はいかがでしょうか。\nお手数ですが、ご確認をお願いします。",
    { 0: who ? tr("{0}、", { 0: who }) : "", 1: w?.since ? tr("{0} に", { 0: md_(w.since) }) : tr("先日"), 2: t.title });
};
// 負荷: 期限までの見積合計と空き時間（tools/tasks.py の capacity が計算した結果を表示するだけ）
const CAP_LV = { short: "不足", tight: "余裕なし", ok: "収まる" };
function capRows(rows) {
  return `<div class="cap-list">${rows.map((r) => { const d = pd(r.due); const scale = Math.max(r.free_h, r.need_h, 0.1);
    const msg = r.level === "short" ? tr("{0}h 不足", { 0: Math.round((r.need_h - r.free_h) * 10) / 10 }) : r.level === "tight" ? tr("枠を {0}h 超過", { 0: Math.round((r.need_h - r.plan_h) * 10) / 10 }) : "";
    return `<div class="cap-row lv-${r.level}">
      <div class="cap-head"><b>${tr("{0}まで", { 0: mdw(d) })}</b><span class="badge cap-lv">${r.level === "ok" ? I.check : I.alert}${tr(CAP_LV[r.level])}${msg ? " · " + msg : ""}</span><span class="cap-num">${tr("見積 {0}h ／ 空き {1}h（枠 {2}h）", { 0: r.need_h, 1: r.free_h, 2: r.plan_h })}</span></div>
      ${barLine((r.need_h / scale) * 100, { tone: { tight: "warn", short: "crit" }[r.level] || "good",
        marks: [[(r.plan_h / scale) * 100, "soft"], ...(r.need_h > r.free_h ? [(r.free_h / scale) * 100] : [])],
        title: tr("塗り＝見積合計 ／ 線＝余白を残した枠（空きの{0}%）", { 0: Math.round((D.capacity.fill || 0.75) * 100) }) })}
      <div class="cap-tasks">${r.tasks.map((t) => `<button class="cap-task" data-open-task="${esc(t.id)}" title="${esc(t.title)}">${esc(t.id)} ${t.est}h${t.overdue ? tr("・超過") : ""}</button>`).join("")}</div></div>`; }).join("")}</div>`;
}
function calendarPending(day = iso(TODAY)) {
  const c = D.capacity?.external;
  return !!(c && (c.pending || day < c.first || day >= c.stop || Date.now() / 1000 > c.at + 1020));
}
function calendarBusy(day) {
  return (D.capacity?.external?.days?.[day] || []).map(([s,e]) => ({s, e, kind: "meeting", title: tr("外部予定")}));
}
const calendarNotice = () => tr("外部予定は未確認です。カレンダーの更新後にもう一度お試しください。");
function capPanel(full, i = 2) {
  const c = D.capacity; if (!c || !c.rows) return "";
  const rows = full ? c.rows : c.rows.filter((r) => r.level !== "ok");
  // On Today it appears only when something does not fit, and never competes with the main button of the current block.
  const consult = SERVED && (full || rows.length) ? `<button class="btn sm${c.worst === "ok" || !full ? "" : " primary"}" data-cap-consult title="${tr("チャットで AI と、削る・延ばす・人に頼むを考える（期限を延ばすなら報告先への相談の文面まで）")}">${tr("{0}負荷を相談", { 0: I.users })}</button>` : "";
  if (calendarPending()) return `<section class="panel reveal cap-panel"><div class="panel-head"><h2>${I.clock}${tr("負荷")}</h2></div>
    <p class="cap-missing" role="status">${I.alert}${calendarNotice()}</p>${capRows(rows.filter(r => r.level !== "ok"))}</section>`;
  if (!full && !rows.length) {   // 今日の画面では、収まっているときも1行だけ出す（忙しいときほど見えるように）
    if (c.missing?.length && c.checkpoints?.length) return `<section class="panel reveal cap-panel" style="--i:${i}">
      <div class="panel-head"><h2>${I.clock}${tr("負荷")}</h2></div>
      <div class="sub">${tr("見積なし {count}件", {count:c.missing.length})}</div>${planningOutlook.forecast(c)}</section>`;
    const next = c.rows[0]; const minFree = c.rows.length ? Math.min(...c.rows.map((r) => r.plan_h - r.need_h)) : null;
    return `<section class="panel reveal cap-panel cap-ok" style="--i:${i}"><div class="panel-head"><h2>${tr("{0}負荷", { 0: I.clock })} <span class="badge cap-lv lv-ok">${I.check}${tr("見積上は収まる")}</span></h2></div>
      <div class="sub">${next ? tr("期限のあるタスク（{0}件）は、余白を残した枠に収まっています。いちばん詰まっている期限でも残り {1}h", { 0: D.capacity.rows.reduce((a, r) => a + r.tasks.length, 0), 1: Math.round(minFree * 10) / 10 }) : tr("期限と見積のあるタスクはありません")}${c.missing?.length ? tr(" ／ 見積なし {0}件", { 0: c.missing.length }) : ""}</div>${planningOutlook.forecast(c)}</section>`;
  }
  const stale = c.as_of !== iso(TODAY) ? `<span class="sub">${tr("{0} 時点", { 0: esc(c.as_of) })}</span>` : `<span class="sub">${tr("期限までの見積合計と空き時間")}</span>`;
  return `<section class="panel reveal cap-panel ${full ? "" : "lv-" + c.worst}" style="--i:${i}"><div class="panel-head"><h2>${I.clock}${full ? tr("負荷") : tr("負荷の警告")} <span class="count">${rows.length}</span></h2>${stale}</div>
    ${rows.length ? capRows(rows) : `<div class="ds-empty-line">${tr("期限と見積のあるタスクはありません")}</div>`}
    ${planningOutlook.forecast(c)}
    ${taskAdvice.forRisk(rows)}
    ${full && c.missing?.length ? `<div class="cap-missing">${I.alert}<span>${tr("見積なし（負荷に入っていない）: {0}", { 0: c.missing.map((id) => `<button class="cap-task" data-open-task="${esc(id)}">${esc(id)}</button>`).join("") })}</span></div>` : ""}
    ${full ? (consult ? `<div class="cap-foot">${consult}</div>` : "") : `<div class="cap-foot cap-foot-row">${consult}<a class="inline-link" href="#/week">${tr("今週の画面で全体を見る")}</a></div>`}</section>`;
}
// 会議での報告まとめ（tools/tasks.py の reports）
const repCounts = (r) => [[tr("完了"), r.counts.done], [tr("進捗"), r.counts.progress], [tr("待ち"), r.counts.waiting], [tr("期限"), r.counts.due]].filter((x) => x[1]).map((x) => `${x[0]} ${x[1]}`).join("・") || tr("報告なし");
const repRow = (r, i) => { const d = pd(r.date);
  return `<div class="rep-row ${same(d, TODAY) ? "is-today" : ""}" data-report="${i}"><span class="rep-when"><b>${same(d, TODAY) ? tr("今日") : mdw(d)}</b>${esc(r.time.split("-")[0])}</span>
    <span class="rep-main"><b>${esc(r.meeting)}</b><small>${I.send}${r.to.map(esc).join("・")} ／ ${repCounts(r)}</small></span>${copyBtn(r.text, tr("報告の文面をコピーしました"))}</div>`; };
function reportPanel(i = 5) {
  const rs = D.reports || []; if (!rs.length) return "";
  return `<section class="panel reveal" style="--i:${i}"><div class="panel-head"><h2>${tr("{0}次の報告", { 0: I.send })} <span class="count">${rs.length}</span></h2><span class="sub">${tr("前回の会議以降の完了・進捗・待ち")}</span></div><div class="rep-list">${rs.map(repRow).join("")}</div></section>`;
}
function openReport(i) {
  const r = (D.reports || [])[i]; if (!r) return; const d = pd(r.date);
  openDrawer(`<div class="eyebrow">${mdw(d)} ${esc(r.time)}</div><h2 class="d-title">${esc(r.meeting)}</h2>
    <div class="task-top" style="margin-top:10px">${r.to.map((n) => `<span class="badge st-doing">${I.send}${esc(n)}</span>`).join("")}<span class="badge">${tr("{0} 以降", { 0: esc(r.since) })}</span></div>
    <div class="d-sec"><h4>${tr("{0}報告の下書き {1}", { 0: I.note, 1: copyBtn(r.text, tr("報告の文面をコピーしました"), tr("コピー")) })}</h4><pre class="j-pre" style="max-height:none">${esc(r.text)}</pre></div>
    <div class="d-sec sub" style="font-size:calc(12px * var(--fs, 1))">${tr("タスクの log から自動で集めた叩き台です。対象の会議・報告先は profile.yaml の report_to（Claude に「〇〇定例は△△さんに報告」と伝えると設定）")}</div>`);
}

function meetingsFor(d) {
  const wk = WK[d.getDay()];
  const ms = isWork(d) ? [...(P.every_weekday || []), ...((P.weekly_meetings || {})[wk] || [])] : [];
  for (const b of isWork(d) ? P.biweekly_meetings || [] : []) {
    const a = pd(b.anchor); const diff = Math.round((d - a) / 864e5);
    if ((b.weekday || WK[a.getDay()]) === wk && ((diff % 14) + 14) % 14 === 0) ms.push({ ...b, biweekly: true });
  }
  // 単発の予定（schedule_exceptions）。休み（振替休・半休など）は時間はふさぐが会議には数えない
  for (const x of P.schedule_exceptions || []) {
    if (String(x.date).slice(0, 10) === iso(d) && x.time) ms.push({ ...x, once: true, off: /休/.test(x.title || "") });
  }
  return ms.map((m) => { const [s, e] = m.time.split("-"); return { ...m, s: hm(s), e: hm(e) }; }).sort((a, b) => a.s - b.s);
}

// 祝日の表示名: 休暇（schedule_exceptions に「休」を含む予定がある日）は「休」、それ以外は「祝」
function holLabel(d) {
  const x = (P.schedule_exceptions || []).find((e) => String(e.date).slice(0, 10) === iso(d) && /休/.test(e.title || ""));
  return x ? { short: tr("休"), long: tr("休暇"), title: x.title } : { short: tr("祝"), long: tr("祝日"), title: holidayName(d) || tr("祝日") };
}

// Due dates are promises unless the task says `due_type: target` (a self-set aim). Only promises count as overdue.
const isTarget = (t) => t.due_type === "target";
const isOverdue = (t) => !!t.dueD && t.dueD < TODAY && !isTarget(t);
const isPastTarget = (t) => !!t.dueD && t.dueD < TODAY && isTarget(t);
function dueInfo(t) {
  if (!t.dueD) return null;
  const bd = bizDays(TODAY, t.dueD);
  const time = t.due_time ? ` ${t.due_time}` : "";
  if (isTarget(t)) {
    if (t.dueD < TODAY) return { cls: "soon", label: `${tr("目安")} ${mdw(t.dueD)} · ${tr("{count}営業日過ぎ", { count: -bd })}`, icon: "clock" };
    return { cls: "", label: `${tr("目安")} ${mdw(t.dueD)} · ${same(t.dueD, TODAY) ? tr("今日") : tr("あと{count}営業日", { count: bd })}`, icon: "cal" };
  }
  if (t.dueD < TODAY) return { cls: "over", label: `${mdw(t.dueD)} · ${tr("{count}営業日超過", { count: -bd })}`, icon: "alert" };
  if (same(t.dueD, TODAY)) return { cls: "today", label: tr("今日{time}まで", { time }), icon: "flame" };
  if (bd <= 3) return { cls: "soon", label: `${mdw(t.dueD)}${time} · ${tr("あと{count}日", { count: bd })}`, icon: "clock" };
  return { cls: "", label: `${mdw(t.dueD)} · ${tr("あと{count}営業日", { count: bd })}`, icon: "cal" };
}

// ================= 状態 =================
const state = {
  q: "", proj: new Set(JSON.parse(localStorage.getItem("focus-proj") || "[]").filter((id) => PROJECTS.some((p) => p.id === id))),   // a project that is gone would hide everything
  weekOffset: 0, monthOffset: 0, retroIdx: null, tlExtra: 0, day: params.get("vday") || null, longMode: "gantt", showDone: false,
};
const matches = (t) => {
  if (state.proj.size && !state.proj.has(t.project.id)) return false;
  if (!state.q) return true;
  const hay = [t.id, t.jira?.key || "", t.title, t.next_action, t.waiting_for, t.project.name, ...(t.people || []), ...(t.requirements || []), t.resume_note || "", ...(t.milestones || []).map((m) => m.title), ...(t.links || []).map((l) => l.title)].join(" ").toLowerCase();
  return state.q.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
};
const sortTasks = (a, b) => (a.dueD || 8.64e15) - (b.dueD || 8.64e15) || ({ high: 0, mid: 1, low: 2 }[a.priority] ?? 1) - ({ high: 0, mid: 1, low: 2 }[b.priority] ?? 1);
const active = () => TASKS.filter((t) => isActive(t) && matches(t)).sort(sortTasks);
// 負荷を AI と相談する（チャット）。削る・延ばす・人に頼むの案と、期限を延ばすときの相談の文面まで
document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element) || !e.target.closest("[data-cap-consult]")) return;
  const c = D.capacity || {}; const bad = (c.rows || []).filter((r) => r.level !== "ok");
  const head = bad.length ? tr("負荷が{0}になっています。", { 0: bad.map((r) => tr("{0}まで {1}（見積 {2}h ／ 空き {3}h）", { 0: r.due.slice(5).replace("-", "/"), 1: tr(CAP_LV[r.level]), 2: r.need_h, 3: r.free_h })).join(tr("、")) }) : tr("今の負荷を一緒に見たい。");
  chatOpenNew({ proj: "" }, head + tr("共通ルールの「負荷の相談」の手順で、原因と、削る・延ばす・人に頼むの案を表で出して。期限を延ばす・頼むなら、報告先への相談の文面も作って。決めたら計画とタスクに反映して。"), tr("負荷の相談"));
});
