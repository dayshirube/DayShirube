/* Bridge — ふりかえり・週報
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= ビュー: ふりかえり（tools/tasks.py の retro が集計した結果を表示） =================
// "ai" = AI work outside the 🎯・💬・🗓 blocks of the timetable (counted as focus work)
const SERIES = [["focus", "集中作業", "var(--c1)"], ["ai", "AI と作業（枠の外）", "var(--c4)"], ["comm", "連絡", "var(--c2)"], ["meeting", "会議", "var(--c3)"]];
const h1 = (min) => Math.round(min / 6) / 10;
const factorNote = (f) => !f ? "" : f >= 0.9 && f <= 1.1 ? tr("ほぼ見積どおり") : f > 1 ? tr("見積より約{0}%多くかかる", { 0: Math.round((f - 1) * 100) }) : tr("見積より約{0}%早い", { 0: Math.round((1 - f) * 100) });
// 計画と実績: 時間割の枠（計画）と、AI と作業していた時間帯（実績）の突き合わせ（tools/plan_actual.py）
function planPanel(w) {
  const P = w.plan; if (!P || (!P.plan_h && !P.off_h)) return "";
  const pname = (id) => id === "*" ? tr("大枠を決めていない作業の枠") : (PROJECTS.find((q) => q.id === id)?.short || PROJECTS.find((q) => q.id === id)?.name || tr("登録外のフォルダ"));
  const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const rate = P.rate == null ? "—" : `${Math.round(P.rate * 100)}%`;
  const rows = P.by_project.map((x) => `<tr><td>${esc(pname(x.id))}</td><td>${x.plan_h}h</td><td>${x.actual_h}h</td></tr>`).join("");
  const off = P.off.map((x) => `<li><span class="muted">${mdw(pd(x.date))} ${hhmm(x.s)}–${hhmm(x.e)}</span> ${tr("予定「{0}」→ {1}", { 0: esc(x.block || tr("時間割なし")), 1: esc(pname(x.project)) })}</li>`).join("");
  return `<section class="panel reveal" style="--i:8;margin-top:20px"><div class="panel-head"><h2>${tr("{0}計画と実績", { 0: I.target })}</h2><span class="sub">${tr("実績＝AI と作業していた時間（今日タブの右側の帯）。過ぎた分だけ")}</span></div>
    <div class="rt-factor"><b>${rate}</b><span>${tr("計画どおり（計画の作業 {0}h のうち、その大枠の作業をしていた {1}h）。計画外の作業 {2}h", { 0: P.plan_h, 1: P.on_h, 2: P.off_h })}</span></div>
    ${rows ? `<table class="rt-table"><thead><tr><th>${tr("大枠")}</th><th>${tr("計画")}</th><th>${tr("実績")}</th></tr></thead><tbody>${rows}</tbody></table>` : ""}
    ${off ? `<h4 style="margin:12px 0 4px">${tr("計画外の主な時間")}</h4><ul class="d-list">${off}</ul>` : ""}</section>`;
}

const RETRO_WEEKENDS_KEY = "focus-retro-show-weekends";
let retroShowWeekends = false;
try { retroShowWeekends = localStorage.getItem(RETRO_WEEKENDS_KEY) === "1"; } catch {}

function viewRetro() {
  const R = D.retro; const ws = R?.weeks || [];
  if (!ws.length) return DSUI.empty({ icon: I.log, body: tr("ふりかえりのデータがありません（daily の記録がたまると表示されます）") });
  const i = Math.min(ws.length - 1, Math.max(0, state.retroIdx ?? ws.length - 1)); const w = ws[i];
  const mon = pd(w.monday); const cur = i === ws.length - 1;
  const days = [...w.days];
  // 記録のない土日は集計結果に行がない。表示するときだけ空の行を足す。
  if (retroShowWeekends) {
    for (const offset of [5, 6]) {
      const date = addDays(mon, offset);
      const key = iso(date);
      if (!days.some((d) => d.date === key)) {
        days.push({ date: key, planned: key > iso(TODAY), focus: 0, ai: 0, comm: 0, meeting: 0 });
      }
    }
    days.sort((a, b) => a.date.localeCompare(b.date));
  }
  const range = `${md_(mon)} – ${md_(pd(days.at(-1).date))}`;
  const total = (d) => d.focus + (d.ai || 0) + d.comm + d.meeting;
  const maxMin = Math.max(60, ...days.map(total));
  const H = 180;
  const bars = days.map((d) => { const dt_ = pd(d.date); const tot = total(d);
    const tip = `${mdw(dt_)}${d.planned ? tr("（予定）") : ""}|${SERIES.map(([k, l]) => `${tr(l)} ${h1(d[k] || 0)}h`).join(" · ")}`;
    return `<div class="rt-col ${d.planned ? "planned" : ""} ${same(dt_, TODAY) ? "is-today" : ""}" data-tip="${esc(tip)}" data-vday-open="${iso(dt_)}">
      <div class="rt-total">${tot ? h1(tot) + "h" : ""}</div>
      <div class="rt-stack" style="height:${H}px">${[...SERIES].reverse().map(([k, , c]) => d[k] ? `<i style="height:${(d[k] / maxMin) * H}px;background:${c}"></i>` : "").join("")}</div>
      <div class="rt-x"><b>${md_(dt_)}</b>(${uiWeekday(dt_)})${d.planned ? `<small>${tr("予定")}</small>` : ""}</div></div>`; }).join("");
  const pmax = Math.max(0.1, ...w.by_project.map((x) => x.h));
  const projs = w.by_project.map((x) => { const p = PROJECTS.find((q) => q.id === x.id);
    const none = x.id === "~" ? tr("登録外のフォルダ") : tr("タスクなし");
    return `<div class="rt-prow" data-tip="${esc(p?.name || (x.id === "~" ? none : tr("タスクなしの作業")))}|${x.h}h"><span class="rt-pname">${esc(p?.short || p?.name || none)}</span>${barLine((x.h / pmax) * 100, { color: p?.color || "var(--ink-3)" })}<span class="rt-pval">${x.h}h</span></div>`; }).join("");
  const diff = (t) => { if (!t.est || !t.actual) return "—"; const d = Math.round((t.actual - t.est) * 100) / 100; return d === 0 ? "±0" : `${d > 0 ? "＋" : "−"}${Math.abs(d)}h`; };
  const stats = [
    { label: tr("集中作業"), v: `${w.focus_h}<small>h</small>`, icon: I.target, sub: w.ai_h ? tr("連絡 {0}h ・ うち AI と作業 {1}h", { 0: w.comm_h, 1: w.ai_h }) : tr("連絡 {0}h", { 0: w.comm_h }) },
    { label: tr("会議"), v: `${w.meeting_h}<small>h</small>`, icon: I.users, sub: tr("不参加を除く") },
    { label: tr("完了"), v: `${w.done_n}<small>${tr("件")}</small>`, icon: I.check, sub: "" },
    { label: tr("見積の精度"), v: w.factor ? `×${w.factor}` : `<span class="ph-none">${tr("記録なし")}</span>`, icon: I.clock, sub: w.factor ? tr("{0}（{1}件）", { 0: factorNote(w.factor), 1: w.factor_n }) : tr("比べられる完了タスクなし") },
  ];
  return `
  <div class="page-head reveal dated">
    <div><div class="eyebrow">REVIEW</div><h1>${cur ? `${tr("今週")} <span class="muted" style="font-size:calc(18px * var(--fs, 1));font-weight:500">${range}</span>` : range}</h1><div class="sub">${tr("時間割（daily）と、枠の外で AI と作業した時間から集計。先の日は予定として薄く表示")}</div></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      <button type="button" class="btn sm" data-retro-weekends aria-pressed="${retroShowWeekends}">${tr("土日を表示")}</button>
      <button class="icon-btn" data-retro="-1" aria-label="${tr("前の週")}" ${i === 0 ? "disabled" : ""}>${I.left}</button>
      <button class="btn" data-retro="0">${tr("今週")}</button>
      <button class="icon-btn" data-retro="1" aria-label="${tr("次の週")}" ${cur ? "disabled" : ""}>${I.right}</button>
    </div>
  </div>
  ${healthPanel(R.health)}
  <section class="stats">${stats.map((x, k) => `<div class="stat reveal" style="--i:${k + 1}"><div class="stat-label">${x.icon}${x.label}</div><div class="stat-value">${x.v}</div>${x.sub ? `<div class="rt-sub">${esc(x.sub)}</div>` : ""}</div>`).join("")}</section>
  <div class="grid-2">
    <section class="panel reveal" style="--i:5">
      <div class="panel-head"><h2>${tr("{0}日ごとの時間", { 0: I.cal })}</h2><span class="rt-legend">${SERIES.map(([, l, c]) => `<span><i style="background:${c}"></i>${tr(l)}</span>`).join("")}</span></div>
      <div class="rt-chart">${bars}</div>
      <table class="rt-table"><thead><tr><th>${tr("日付")}</th>${SERIES.map(([, l]) => `<th>${tr(l)}</th>`).join("")}</tr></thead><tbody>${days.map((d) => `<tr class="${d.planned ? "planned" : ""}"><td>${mdw(pd(d.date))}${d.planned ? tr("（予定）") : ""}</td>${SERIES.map(([k]) => `<td>${h1(d[k] || 0)}h</td>`).join("")}</tr>`).join("")}</tbody></table>
    </section>
    <div class="stack" style="gap:20px">
      <section class="panel reveal" style="--i:6"><div class="panel-head"><h2>${tr("{0}大枠ごとの作業時間", { 0: I.folder })}</h2><span class="sub">${tr("集中作業＋連絡＋枠の外の AI との作業（過ぎた分）")}</span></div>${projs ? `<div class="rt-projs">${projs}</div>` : `<div class="ds-empty-line">${tr("記録なし")}</div>`}</section>
      <section class="panel reveal" style="--i:7"><div class="panel-head"><h2>${tr("{0}見積の精度（全期間）", { 0: I.clock })}</h2></div>
        <div class="rt-factor"><b>${R.factor ? "×" + R.factor : `<span class="ph-none">${tr("記録なし")}</span>`}</b><span>${R.factor ? tr("実績 ÷ 見積。{0}傾向（完了 {1}件）。見積を出すとき・時間割を組むときの係数の目安", { 0: factorNote(R.factor), 1: R.factor_n }) : tr("見積と、時間割に入れた実績の両方がある完了タスクがまだありません")}</span></div></section>
    </div>
  </div>
  ${planPanel(w)}
  <details class="panel reveal rt-fold" style="--i:8;margin-top:20px" data-rt-fold="done" ${localStorage.getItem("focus-retro-done-open") === "1" ? "open" : ""}>
    <summary class="panel-head"><h2><span class="rt-chev">${I.right}</span>${tr("{0}完了したタスクの見積と実績", { 0: I.check })} <span class="count">${w.done.length}</span></h2><span class="sub">${(() => { const e = w.done.reduce((x, t) => x + (+t.est || 0), 0), a = w.done.reduce((x, t) => x + (+t.actual || 0), 0); return w.done.length ? tr("見積 {0}h ・ 実績 {1}h（押すと一覧）", { 0: Math.round(e * 10) / 10, 1: Math.round(a * 10) / 10 }) : ""; })()}</span></summary>
    <div class="sub" style="margin:-4px 0 8px">${tr("実績＝時間割の 🎯・💬 に入れた時間。見積は当初の見積")}</div>
    ${w.done.length ? `<table class="rt-table rt-done"><thead><tr><th>${tr("タスク")}</th><th>${tr("見積")}</th><th>${tr("実績")}</th><th>${tr("差")}</th></tr></thead><tbody>${w.done.map((t) => `<tr data-task="${esc(t.id)}"><td><span class="task-id">${esc(t.id)}</span> ${esc(t.title)}</td><td>${t.est ? t.est + "h" : "—"}</td><td>${t.actual ? t.actual + "h" : "—"}</td><td>${diff(t)}</td></tr>`).join("")}</tbody></table>` : `<div class="ds-empty-line">${tr("この週に完了したタスクはありません")}</div>`}
  </details>
  ${habitsPanel(w)}
  ${weeklyPanel(w)}
  <div class="grid-2" style="margin-top:20px">
    ${kptHistory()}
    <section class="panel reveal" style="--i:10"><div class="panel-head"><h2>${tr("{0}棚卸のひとこと振り返り", { 0: I.log })}</h2></div>
      ${w.reflections.length ? w.reflections.map((r) => `<div class="d-sec" style="margin-top:0"><h4>${mdw(pd(r.date))}</h4><ul class="d-list">${r.lines.map((l) => `<li>${md(l)}</li>`).join("")}</ul></div>`).join("") : `<div class="ds-empty-line">${tr("この週の棚卸に「ひとこと振り返り」はありません")}</div>`}</section>
  </div>`;
}


// ================= 習慣（profile.yaml の habits。時間割の過ぎた枠から数える。tools/parts/25_habits.py） =================
function habitsPanel(w) {
  const items = D.habits?.items || []; const mon = pd(w.monday);
  if (!items.length) return `<section class="panel reveal" style="--i:8;margin-top:20px"><div class="panel-head"><h2>${tr("{0}習慣", { 0: I.check })}</h2></div>
    <div class="sub">${tr("ウォーキング・読書など、タスクではない生活の枠を数えられます。")} ${tr("時間割の題に含む言葉を {setting} に書きます。例: {example}", { setting: "<code>profile.yaml · habits</code>", example: `<code>${tr("habits: [ウォーキング, {name: 読書, per_week: 5}]")}</code>` })}</div></section>`;
  const days = [...Array(7)].map((_, i) => addDays(mon, i));
  const rows = items.map((h) => {
    const cells = days.map((d) => { const v = h.days[iso(d)]; const st = !v ? "none" : v.planned ? "plan" : "done";
      return `<i class="hb-dot ${st} ${same(d, TODAY) ? "is-today" : ""}" data-tip="${esc(mdw(d))}|${v ? `${h1(v.min)}h${v.planned ? tr("（予定）") : ""}` : tr("なし")}" data-vday-open="${iso(d)}"></i>`; }).join("");
    const done = days.filter((d) => h.days[iso(d)] && !h.days[iso(d)].planned); const min = done.reduce((a, d) => a + h.days[iso(d)].min, 0);
    const ok = h.per_week && done.length >= h.per_week;
    const keep = h.week_streak ? tr("目標達成 {0}週連続", { 0: h.week_streak }) : h.streak > 1 ? tr("{0}日連続", { 0: h.streak }) : "";
    return `<div class="hb-row"><b>${esc(h.name)}</b><span class="hb-dots">${cells}</span><span class="hb-n ${ok ? "ok" : ""}">${done.length}${h.per_week ? `<small>/${h.per_week}</small>` : ""}<small>${tr("日数")}</small></span><span class="hb-h">${h1(min)}h</span><span class="hb-keep">${keep}</span></div>`; }).join("");
  return `<section class="panel reveal" style="--i:8;margin-top:20px"><div class="panel-head"><h2>${tr("{0}習慣", { 0: I.check })}</h2><span class="sub">${tr("時間割の過ぎた枠から。やらなかった日は、その枠を時間割から消します")}</span></div>
    <div class="hb-head"><span></span><span class="hb-dots">${days.map((d) => `<small>${uiWeekday(d)}</small>`).join("")}</span></div>${rows}</section>`;
}

// ================= 週報（週の区切り＝profile の week_end。既定は木曜。data/weekly/<締め日>.md）と KPT =================
const WEEK_END_IDX = () => { const i = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].indexOf(P.week_end || "thu"); return i < 0 ? 3 : i; };
const KPT_META = [["keep", "Keep", "よかった・続けること", "check"], ["problem", "Problem", "困った・うまくいかなかったこと", "alert"], ["try", "Try", "次の1週間で試すこと", "target"]];
// The server writes the facts of a week in Japanese (data/weekly; the skills read its headings). Only the fixed words follow
// the language of the screen: names of tasks and what the person wrote stay as they are.
function weeklyText(text) {
  if (uiLanguage === "ja") return text;
  const day = (ja) => uiWeekday(new Date(2024, 0, 1 + "月火水木金土日".indexOf(ja)));   // 2024-01-01 is a Monday
  const cell = (x) => tr(x.trim().replace(/^\d+(?=件$)/, "{0}"), { 0: parseInt(x, 10) });
  const end = text.indexOf("<!-- /自動"), auto = end < 0 ? text : text.slice(0, end);
  return auto.split("\n").map((line) => {
    const due = line.match(/^## 次の1週間の期限（(.)〜(.)）$/);
    if (due) return "## " + tr("次の1週間の期限（{0}〜{1}）", { 0: day(due[1]), 1: day(due[2]) });
    if (/^## (数字で見る|完了|進行中|待ち)$/.test(line)) return "## " + tr(line.slice(3));
    if (/^\| (集中作業|大枠) \|/.test(line) || /^\| タスクなし \|/.test(line) || /\| \d+件 \|$/.test(line)) return "| " + line.split("|").slice(1, -1).map(cell).join(" | ") + " |";
    if (line === "- なし") return "- " + tr("なし");
    return line.replace(/^(- \d\d\/\d\d\()([月火水木金土日])\)/, (_, a, d) => a + day(d) + ")")
      .replace(/（次: (.+)）$/, (_, next) => ` (${tr("次: {0}", { 0: next })})`).replace(/: 返答待ち$/, `: ${tr("返答待ち")}`);
  }).join("\n") + text.slice(auto.length);
}
function weeklyPanel(w) {
  const ei = WEEK_END_IDX(); const thu = addDays(pd(w.monday), ei); const fri = addDays(thu, -6); const key = iso(thu);
  const span = `${uiWeekday(fri)}${uiLanguage === "ja" ? "〜" : "–"}${uiWeekday(thu)}`;
  const W = (D.weekly || []).find((x) => x.date === key);
  const title = tr("週報 {0}〜{1}", { 0: mdw(fri), 1: mdw(thu) });
  // The facts come by themselves. Keep, Problem and Try need the person, so that part is a talk beside this screen.
  const ask = SERVED && fri <= TODAY ? `<button class="btn sm primary" data-weekly-ask="${key}" title="${tr("この画面のまま、AI と話しながら1週間の動き方を振り返る")}">${I.spark}${tr("AI と振り返る")}</button>` : "";
  if (!W) {
    const facts = (D.weekly_facts || []).find((x) => x.date === key);
    return `<section class="panel reveal wk-panel" style="--i:9;margin-top:20px"><div class="panel-head"><h2>${I.note}${esc(title)}</h2><span class="sub">${tr("{0}で1週間", { 0: span })}</span><span class="memo-spacer"></span>${ask}</div>
    <div class="sub">${facts ? tr("実績は自動でまとめています。KPT はまだありません。") : tr("まだ週報がありません。")}</div>
    ${facts ? `<details class="wk-details" open><summary>${tr("この週の実績")}</summary><article class="md-body">${mdHtml(weeklyText(facts.text))}</article></details>` : ""}</section>`;
  }
  const k = W.kpt; const empty = (a) => !a.length || (a.length === 1 && /未記入/.test(a[0]));
  const cards = KPT_META.map(([id, name, sub, ic]) => `<div class="kpt kpt-${id}"><div class="kpt-h">${I[ic]}<b>${name}</b><small>${tr(sub)}</small></div>${empty(k[id]) ? `<div class="sub kpt-empty">${tr("未記入")}</div>` : `<ul>${k[id].map((x) => `<li>${md(x)}</li>`).join("")}</ul>`}</div>`).join("");
  const prev = (k.prev_try || []).length ? `<div class="kpt-prev"><b>${tr("{0}前回の Try", { 0: I.log })}</b>${k.prev_try.map((x) => `<span class="kpt-chk ${x.done ? "done" : ""}">${x.done ? I.check : "<i></i>"}${md(x.text)}</span>`).join("")}</div>` : "";
  const body = W.text.replace(/^# .*\n+/, "").replace(/^> .*\n+/m, "");
  return `<section class="panel reveal wk-panel" style="--i:9;margin-top:20px"><div class="panel-head"><h2>${I.note}${esc(title)}</h2><span class="memo-spacer"></span>${KPT_META.every(([id]) => empty(k[id])) ? ask : ""}${copyBtn(W.text, tr("週報（Markdown）をコピーしました"), "MD")}<button class="btn sm" data-doc="${esc(W.path)}" title="${tr("資料のビューアで開く（本文を書式付きでコピーできます）")}">${tr("{0}コピー用に開く", { 0: I.copy })}</button></div>
    ${prev}<div class="kpt-grid">${cards}</div>
    <details class="wk-details" ${empty(k.keep) && empty(k.problem) ? "open" : ""}><summary>${tr("週報の本文（数字・完了・待ち・次の期限）")}</summary><article class="md-body">${mdHtml(weeklyText(body))}</article></details></section>`;
}
function askWeekly(key) {
  const end = pd(key);
  screenChat.ask(tr("{0}〜{1} の週報と KPT のふりかえりをお願いします（/weekly {2}）。週報を作って、一緒に振り返ってください。", { 0: mdw(addDays(end, -6)), 1: mdw(end), 2: key }),
    `${tr("週報と KPT")}（${md_(end)}）`);
}
document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-weekly-ask]");
  if (b) askWeekly(b.dataset.weeklyAsk);
});
// KPT のふりかえり: 各週の Try と、次の週にできたか
function kptHistory() {
  const ws = [...(D.weekly || [])].sort((a, b) => a.date.localeCompare(b.date));
  const rows = ws.map((W, i) => { const next = ws[i + 1]; const tries = (W.kpt.try || []).filter((x) => !/未記入/.test(x));
    return { W, items: tries.map((t) => { const r = next ? (next.kpt.prev_try || []).find((x) => x.text === t) : null; return { t, st: r ? (r.done ? "done" : "no") : next ? "?" : "now" }; }) }; }).filter((x) => x.items.length).reverse().slice(0, 6);
  const n = rows.flatMap((r) => r.items).filter((x) => x.st === "done" || x.st === "no"); const ok = n.filter((x) => x.st === "done").length;
  return `<section class="panel reveal" style="--i:10"><div class="panel-head"><h2>${tr("{0}Try のふりかえり", { 0: I.target })}</h2>${n.length ? `<span class="sub">${tr("できた {0}/{1}", { 0: ok, 1: n.length })}</span>` : ""}</div>
    ${rows.length ? rows.map((r) => `<div class="d-sec" style="margin-top:0"><h4>${tr("{0} の週", { 0: esc(mdw(pd(r.W.date))) })}</h4><ul class="kpt-hist">${r.items.map((x) => `<li class="${x.st}"><span>${x.st === "done" ? tr("できた") : x.st === "no" ? tr("まだ") : x.st === "now" ? tr("今週") : "—"}</span>${md(x.t)}</li>`).join("")}</ul></div>`).join("") : `<div class="ds-empty-line">${tr("まだ Try がありません。週報で KPT を書くと、ここで「できたか」を追えます")}</div>`}</section>`;
}

// 「完了したタスクの見積と実績」は、たたんだ状態から（件数が多いため）。開いた・閉じたはブラウザに覚える
document.addEventListener("toggle", (e) => { const d = e.target; if (d instanceof HTMLDetailsElement && d.dataset.rtFold === "done") { try { localStorage.setItem("focus-retro-done-open", d.open ? "1" : "0"); } catch {} } }, true);

document.addEventListener("click", (e) => {
  const button = e.target.closest("[data-retro-weekends]");
  if (!button) return;
  retroShowWeekends = !retroShowWeekends;
  try { localStorage.setItem(RETRO_WEEKENDS_KEY, retroShowWeekends ? "1" : "0"); } catch {}
  render(false);
  document.querySelector("[data-retro-weekends]")?.focus({ preventScroll: true });
});
