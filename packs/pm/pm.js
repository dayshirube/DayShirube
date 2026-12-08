/* DayShirube — プロジェクト管理パック（ダッシュボード・ガント・一覧・WBS・課題の詳細）
 * DayShirube のタスクの上に作る。足す項目は start（開始日）・assignee（担当）・category・milestone・parent。
 * マイルストーン・カテゴリ・課題の型は data/pm.yaml（server.py）。上の大枠のチップと検索で絞り込む（matches）。
 * 素の JS。本体と同じ名前空間で読み込む（docs/packs.md）。 */
"use strict";

const PMS = { view: localStorage.getItem("pm-view") || "dash", filter: "open", sort: "due", folded: new Set(JSON.parse(localStorage.getItem("pm-folded") || "[]")) };
const PM = () => D.pm || { projects: {}, templates: [] };
const pmProj = (pid) => PM().projects?.[pid] || { milestones: [], categories: [] };
const pmTasks = () => TASKS.filter((t) => t.status !== "dropped" && matches(t));
const pmOpen = (t) => t.status !== "done" && t.status !== "dropped";
const pmStart = (t) => pd(t.start) || null;
const pmLate = (t) => pmOpen(t) && t.dueD && t.dueD < TODAY;
const pmDays = (a, b) => Math.round((b - a) / 864e5);
const pmMd = (d) => d ? `${d.getMonth() + 1}/${d.getDate()}` : "";
// 完了した日: 状態を完了にした記録（→ 完了）の日。無ければ最終更新
function pmDoneOn(t) {
  if (t.status !== "done") return null;
  const hit = [...(t.log || [])].reverse().find((l) => /→\s*完了/.test(l.note || ""));
  return pd(hit?.date) || t.touchedD || null;
}
const pmCreated = (t) => { const ds = [pd((t.log || [])[0]?.date), pmStart(t)].filter(Boolean); return ds.length ? new Date(Math.min(...ds)) : t.touchedD || null; };   // 作った日か開始日の早いほう
const pmWeight = (t) => Number(t.estimate_orig_h ?? t.estimate_h) || 1;   // 見積が無いものは1件＝1
const pmAllMs = () => PROJECTS.flatMap((p) => pmProj(p.id).milestones.map((m) => ({ ...m, project: p, dateD: pd(m.date) })))
  .filter((m) => !state.proj.size || state.proj.has(m.project.id));

// ---------- 画面の枠 ----------
const PM_VIEWS = [["dash", "ダッシュボード"], ["gantt", "ガント"], ["list", "一覧"], ["wbs", "WBS"], ["wiki", "Wiki"]];
function viewPm() {
  const v = PMS.view;
  const add = !EDIT ? "" : v === "wiki" ? `<button class="btn primary sm" data-pm="wikinew">${I.plus}${tr("ページ")}</button>` : `<button class="btn primary sm" data-pm="add">${I.plus}${tr("課題")}</button>`;
  const body = v === "gantt" ? pmGantt() : v === "list" ? pmList() : v === "wbs" ? pmWbs() : v === "wiki" ? pmWiki() : pmDash();
  return `<div class="pm-wrap">
    <div class="pm-bar"><div class="seg">${PM_VIEWS.map(([k, l]) => `<button class="${k === v ? "on" : ""}" data-pm-view="${k}">${tr(l)}</button>`).join("")}</div>
      <span class="pm-scope">${state.proj.size ? [...state.proj].map((id) => esc(PROJECTS.find((p) => p.id === id)?.short || PROJECTS.find((p) => p.id === id)?.name || id)).join("・") : tr("すべての大枠")}</span>
      <span style="flex:1"></span>${EDIT ? `<button class="btn sm" data-pm="ms">${tr("マイルストーン")}</button>` : ""}${add}</div>
    ${body}</div>`;
}

// ---------- ダッシュボード ----------
function pmDash() {
  const ts = pmTasks(), open = ts.filter(pmOpen), late = open.filter(pmLate);
  const week = open.filter((t) => t.dueD && t.dueD >= TODAY && t.dueD <= addDays(TODAY, 7));
  const done30 = ts.filter((t) => { const d = pmDoneOn(t); return d && d >= addDays(TODAY, -30); });
  const byStatus = ["todo", "doing", "waiting", "done"].map((s) => [s, ts.filter((t) => t.status === s).length]);
  const total = ts.length || 1;
  const who = {};
  for (const t of open) { const k = t.assignee || tr("（担当なし）"); (who[k] ||= { n: 0, late: 0, h: 0 }); who[k].n++; if (pmLate(t)) who[k].late++; who[k].h += Number(t.estimate_h) || 0; }
  const ms = pmAllMs().filter((m) => !m.done).sort((a, b) => (a.dateD || 8.64e15) - (b.dateD || 8.64e15)).slice(0, 6);
  return `<div class="pm-dash">
    ${pmDependencyPanel(open)}
    <div class="pm-kpis">
      <div class="pm-kpi"><span>${tr("未完了")}</span><b>${open.length}</b></div>
      <div class="pm-kpi ${late.length ? "bad" : ""}"><span>${tr("期限切れ")}</span><b>${late.length}</b></div>
      <div class="pm-kpi"><span>${tr("7日以内が期限")}</span><b>${week.length}</b></div>
      <div class="pm-kpi good"><span>${tr("30日で完了")}</span><b>${done30.length}</b></div>
    </div>
    <div class="pm-grid">
      <section class="panel pm-card"><h3>${tr("バーンダウン")} <small>${tr("残りの見積（h。無いものは1件＝1）")}</small></h3>${pmBurndown(ts)}</section>
      <section class="panel pm-card"><h3>${tr("状態")}</h3>
        <div class="pm-stack">${byStatus.map(([s, n]) => n ? `<i class="pm-st-${s}" style="flex:${n}" title="${esc(STATUS[s])} ${n}"></i>` : "").join("")}</div>
        <div class="pm-legend">${byStatus.map(([s, n]) => `<span><i class="pm-st-${s}"></i>${esc(tr(STATUS[s]))} ${n}（${Math.round(n / total * 100)}%）</span>`).join("")}</div>
        <h3 style="margin-top:16px">${tr("担当ごと")}</h3>
        <table class="pm-table"><thead><tr><th>${tr("担当")}</th><th class="n">${tr("未完了")}</th><th class="n">${tr("期限切れ")}</th><th class="n">${tr("残りの見積")}</th></tr></thead><tbody>
        ${Object.entries(who).sort((a, b) => b[1].n - a[1].n).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${v.n}</td><td class="n ${v.late ? "pm-bad" : ""}">${v.late}</td><td class="n">${v.h ? v.h + "h" : "—"}</td></tr>`).join("") || `<tr><td colspan="4" class="sub">${tr("未完了の課題はありません")}</td></tr>`}</tbody></table>
      </section>
      <section class="panel pm-card"><h3>${tr("マイルストーン")}</h3>
        ${ms.map((m) => { const mt = ts.filter((t) => t.project.id === m.project.id && t.milestone === m.title), d = mt.filter((t) => t.status === "done").length;
          return `<div class="pm-ms"><div><b>◆ ${esc(m.title)}</b><small>${esc(m.project.short || m.project.name)}・${m.dateD ? `${pmMd(m.dateD)}（${pmDays(TODAY, m.dateD) >= 0 ? tr("あと{0}日", { 0: pmDays(TODAY, m.dateD) }) : tr("{0}日過ぎ", { 0: -pmDays(TODAY, m.dateD) })}）` : tr("日付未定")}</small></div>
            <div class="pm-prog"><i style="width:${mt.length ? Math.round(d / mt.length * 100) : 0}%"></i></div><small class="n">${d}/${mt.length}</small></div>`; }).join("")
          || `<p class="sub">${tr("マイルストーンはまだありません。右上の「マイルストーン」で足せます。")}</p>`}
      </section>
      <section class="panel pm-card"><h3>${tr("期限切れと今週")}</h3>
        ${[...late, ...week].slice(0, 10).map((t) => pmRow(t)).join("") || `<p class="sub">${tr("ありません。")}</p>`}
      </section>
    </div></div>`;
}
const pmRow = (t) => `<button class="pm-row" data-pm-open="${esc(t.id)}"><span class="pm-id">${esc(t.id)}</span><span class="pm-t">${esc(t.title)}</span><span class="sub">${esc(t.assignee || "")}</span><span class="${pmLate(t) ? "pm-bad" : "sub"}">${t.dueD ? pmMd(t.dueD) : ""}</span></button>`;

// 残り（見積の合計）の推移と、理想の線。対象は子を持たない課題（親と子で二重に数えない）。
// 残り＝全体の見積 −（その日までに完了した分）。始まり＝最初の開始日か作った日、終わり＝最後の期限かマイルストーン
function pmBurndown(all) {
  const ts = all.filter((t) => !all.some((k) => k.parent === t.id));
  if (!ts.length) return `<p class="sub">${tr("課題がありません。")}</p>`;
  const starts = ts.map(pmCreated).filter(Boolean), ends = [...ts.map((t) => t.dueD), ...pmAllMs().map((m) => m.dateD)].filter(Boolean);
  let a = new Date(Math.max(Math.min(+TODAY, ...starts.map(Number)), +addDays(TODAY, -60))), b = new Date(Math.max(+addDays(TODAY, 14), ...ends.map(Number)));
  if (pmDays(a, b) > 180) b = addDays(a, 180);
  const days = Math.max(pmDays(a, b), 7), W = 520, H = 180, L = 34, B = 22;
  const total = ts.reduce((s, t) => s + pmWeight(t), 0);
  const rem = (d) => total - ts.reduce((s, t) => { const dn = pmDoneOn(t); return s + (dn && dn <= d ? pmWeight(t) : 0); }, 0);
  const pts = [], upTo = Math.min(pmDays(a, TODAY), days);
  for (let i = 0; i <= upTo; i += Math.max(1, Math.floor(days / 60))) pts.push([i, rem(addDays(a, i))]);
  pts.push([upTo, rem(TODAY)]);
  const max = Math.max(total, 1), x = (i) => L + (W - L - 6) * i / days, y = (v) => 8 + (H - B - 8) * (1 - v / max);
  const ideal = `M${x(0)},${y(total)} L${x(days)},${y(0)}`;
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(" ");
  const ticks = [[0, "start"], [Math.round(days / 2), "middle"], [days, "end"]].map(([i, an]) => `<text x="${x(i)}" y="${H - 6}" text-anchor="${an}">${pmMd(addDays(a, i))}</text>`).join("");
  return `<svg class="pm-burn" viewBox="0 0 ${W} ${H}" role="img" aria-label="${tr("バーンダウン")}">
    <line x1="${L}" y1="${y(0)}" x2="${W - 6}" y2="${y(0)}" class="ax"/><text x="${L - 6}" y="${y(max) + 4}" text-anchor="end">${Math.round(max)}</text><text x="${L - 6}" y="${y(0) + 4}" text-anchor="end">0</text>
    <path d="${ideal}" class="ideal"/><path d="${line}" class="act"/>
    <line x1="${x(upTo)}" y1="6" x2="${x(upTo)}" y2="${y(0)}" class="today"/>${ticks}</svg>
    <div class="pm-legend"><span><i class="act"></i>${tr("実際の残り")} ${Math.round(rem(TODAY))}</span><span><i class="ideal"></i>${tr("理想")}</span></div>`;
}

// ---------- ガント（担当・件名の列＋期間の棒） ----------
function pmTree(ts) {
  const ids = new Set(ts.map((t) => t.id)), out = [];
  const kids = (id) => ts.filter((t) => t.parent === id).sort((a, b) => (pmStart(a) || a.dueD || 8.64e15) - (pmStart(b) || b.dueD || 8.64e15));
  const walk = (t, depth, num) => { out.push({ t, depth, num, kids: kids(t.id).length }); if (!PMS.folded.has(t.id)) kids(t.id).forEach((k, i) => walk(k, depth + 1, `${num}.${i + 1}`)); };
  ts.filter((t) => !t.parent || !ids.has(t.parent)).sort((a, b) => a.project.id.localeCompare(b.project.id) || (pmStart(a) || a.dueD || 8.64e15) - (pmStart(b) || b.dueD || 8.64e15)).forEach((t, i) => walk(t, 0, String(i + 1)));
  return out;
}
function pmGantt() {
  const ts = pmTasks().filter((t) => PMS.filter === "all" || pmOpen(t));
  const rows = pmTree(ts);
  const ds = rows.flatMap(({ t }) => [pmStart(t), t.dueD]).filter(Boolean);
  const a = addDays(new Date(Math.min(+addDays(TODAY, -7), ...ds.map(Number))), 0), b = new Date(Math.max(+addDays(TODAY, 35), ...ds.map(Number)));
  const from = addDays(a, -((a.getDay() + 6) % 7)), days = Math.min(pmDays(from, b) + 7, 200), DW = 26;
  const pos = (d) => pmDays(from, d) * DW;
  const head = Array.from({ length: days }, (_, i) => { const d = addDays(from, i), we = d.getDay() === 0 || d.getDay() === 6;
    return `<span class="pm-d ${we ? "we" : ""} ${+d === +TODAY ? "now" : ""}" style="left:${i * DW}px">${d.getDate() === 1 || i === 0 ? `<b>${d.getMonth() + 1}月</b>` : ""}${d.getDate()}</span>`; }).join("");
  const ms = pmAllMs().filter((m) => m.dateD && m.dateD >= from && pmDays(from, m.dateD) < days);
  const body = rows.map(({ t, depth, num, kids }) => {
    const s = pmStart(t), e = t.dueD, st = s || (e ? addDays(e, -Math.max(0, Math.ceil((Number(t.estimate_h) || 8) / 8) - 1)) : null);
    const bar = st && e ? `<span class="pm-gbar pm-st-${t.status} ${pmLate(t) ? "late" : ""} ${s ? "" : "guess"}" style="left:${pos(st)}px;width:${Math.max(DW, (pmDays(st, e) + 1) * DW)}px" title="${esc(`${t.id} ${t.title}\n${s ? pmMd(s) : "?"}〜${pmMd(e)}`)}"></span>`
      : e ? `<span class="pm-due" style="left:${pos(e)}px" title="${esc(pmMd(e))}"></span>` : "";
    return `<div class="pm-g-row ${depth ? "kid" : ""}" data-pm-open="${esc(t.id)}">
      <div class="pm-g-left"><span class="pm-g-name" style="padding-left:${depth * 16}px">${kids ? `<button class="pm-fold" data-pm-fold="${esc(t.id)}">${PMS.folded.has(t.id) ? "▸" : "▾"}</button>` : `<span class="pm-fold"></span>`}<span class="sub">${num}</span> ${esc(t.title)}</span><span class="pm-g-who">${esc(t.assignee || "")}</span></div>
      <div class="pm-g-lane" style="width:${days * DW}px">${bar}</div></div>`;
  }).join("");
  return `<div class="panel pm-gantt">
    <div class="pm-g-tools"><div class="seg">${[["open", "未完了"], ["all", "すべて"]].map(([k, l]) => `<button class="${PMS.filter === k ? "on" : ""}" data-pm-filter="${k}">${tr(l)}</button>`).join("")}</div>
      <span class="sub">${tr("棒＝開始日〜期限（点線は開始日が無く見積からの推定）・◆ マイルストーン")}</span></div>
    <div class="pm-g-scroll"><div class="pm-g-inner" style="--days-w:${days * DW}px">
      <div class="pm-g-row pm-g-head"><div class="pm-g-left"><span class="pm-g-name">${tr("件名")}</span><span class="pm-g-who">${tr("担当")}</span></div><div class="pm-g-lane" style="width:${days * DW}px">${head}
        ${ms.map((m) => `<span class="pm-g-ms" style="left:${pos(m.dateD) + DW / 2}px" title="${esc(m.title)}">◆</span>`).join("")}</div></div>
      ${body || `<p class="sub" style="padding:16px">${tr("表示する課題がありません。")}</p>`}
      <span class="pm-g-today" style="left:calc(var(--left-w) + ${pos(TODAY) + DW / 2}px)"></span>
      ${ms.map((m) => `<span class="pm-g-msline" style="left:calc(var(--left-w) + ${pos(m.dateD) + DW / 2}px)"></span>`).join("")}
    </div></div></div>`;
}

// ---------- 一覧（バックログ） ----------
const PM_COLS = [["id", "ID"], ["title", "件名"], ["status", "状態"], ["priority", "優先度"], ["assignee", "担当"], ["category", "カテゴリ"], ["milestone", "マイルストーン"], ["start", "開始"], ["due", "期限"]];
function pmList() {
  let ts = pmTasks();
  if (PMS.filter === "open") ts = ts.filter(pmOpen);
  if (PMS.filter === "backlog") ts = ts.filter((t) => pmOpen(t) && !t.due && !t.start);
  const key = PMS.sort, pr = { high: 0, mid: 1, low: 2 };
  ts.sort((a, b) => key === "due" ? (a.dueD || 8.64e15) - (b.dueD || 8.64e15) : key === "start" ? (pmStart(a) || 8.64e15) - (pmStart(b) || 8.64e15)
    : key === "priority" ? (pr[a.priority] ?? 1) - (pr[b.priority] ?? 1) : String(a[key] || "￿").localeCompare(String(b[key] || "￿"), "ja"));
  return `<div class="panel pm-list">
    <div class="pm-g-tools"><div class="seg">${[["open", "未完了"], ["backlog", "バックログ"], ["all", "すべて"]].map(([k, l]) => `<button class="${PMS.filter === k ? "on" : ""}" data-pm-filter="${k}">${tr(l)}</button>`).join("")}</div>
      <span class="sub">${PMS.filter === "backlog" ? tr("開始日も期限も無いもの。今やるものを選んで日付を入れる") : tr("{0}件", { 0: ts.length })}</span></div>
    <table class="pm-table pm-issues"><thead><tr>${PM_COLS.map(([k, l]) => `<th data-pm-sort="${k}" class="${PMS.sort === k ? "on" : ""}">${tr(l)}${PMS.sort === k ? " ▾" : ""}</th>`).join("")}</tr></thead><tbody>
    ${ts.map((t) => `<tr data-pm-open="${esc(t.id)}"><td class="pm-id">${esc(t.id)}</td><td>${t.parentT ? `<span class="sub">${esc(t.parentT.id)} › </span>` : ""}${esc(t.title)}</td><td>${statusBadge(t)}</td>
      <td>${t.priority === "high" ? `<span class="pm-pri high">${tr("高")}</span>` : t.priority === "low" ? `<span class="pm-pri">${tr("低")}</span>` : `<span class="pm-pri mid">${tr("中")}</span>`}</td>
      <td>${esc(t.assignee || "")}</td><td>${t.category ? `<span class="badge">${esc(t.category)}</span>` : ""}</td><td>${esc(t.milestone || "")}</td>
      <td class="sub">${t.start ? pmMd(pd(t.start)) : ""}</td><td class="${pmLate(t) ? "pm-bad" : ""}">${t.dueD ? pmMd(t.dueD) : ""}</td></tr>`).join("")}
    </tbody></table>${ts.length ? "" : `<p class="sub" style="padding:16px">${tr("ありません。")}</p>`}</div>`;
}

// ---------- WBS（親子の木。見積の合計と進み） ----------
function pmWbs() {
  const ts = pmTasks(), rows = pmTree(ts);
  const sum = (t) => { const ks = ts.filter((k) => k.parent === t.id); if (!ks.length) return { h: Number(t.estimate_orig_h ?? t.estimate_h) || 0, n: 1, d: t.status === "done" ? 1 : 0 };
    return ks.map(sum).reduce((a, b) => ({ h: a.h + b.h, n: a.n + b.n, d: a.d + b.d }), { h: 0, n: 0, d: 0 }); };
  return `<div class="panel pm-list"><table class="pm-table pm-issues"><thead><tr><th>${tr("番号")}</th><th>${tr("作業")}</th><th>${tr("担当")}</th><th>${tr("期間")}</th><th class="n">${tr("見積")}</th><th>${tr("進み")}</th></tr></thead><tbody>
    ${rows.map(({ t, depth, num, kids }) => { const s = sum(t), pct = s.n ? Math.round(s.d / s.n * 100) : 0;
      return `<tr data-pm-open="${esc(t.id)}" class="${kids ? "pm-parent" : ""}"><td class="sub">${num}</td><td><span style="padding-left:${depth * 16}px">${kids ? `<button class="pm-fold" data-pm-fold="${esc(t.id)}">${PMS.folded.has(t.id) ? "▸" : "▾"}</button>` : ""}${esc(t.title)}</span></td>
        <td>${esc(t.assignee || "")}</td><td class="sub">${t.start ? pmMd(pd(t.start)) : ""}${t.start || t.due ? "〜" : ""}${t.dueD ? pmMd(t.dueD) : ""}</td><td class="n">${s.h ? s.h + "h" : ""}</td>
        <td><div class="pm-prog"><i style="width:${pct}%"></i></div><small class="sub">${pct}%</small></td></tr>`; }).join("")}
    </tbody></table>${rows.length ? "" : `<p class="sub" style="padding:16px">${tr("ありません。")}</p>`}</div>`;
}

// ---------- Wiki（プロジェクトの資料ページ。作業フォルダの docs/wiki/。開くと資料の画面で読む・直す） ----------
const PMW = { data: null, key: "", loading: null };
function pmWikiLoad(force = false) {
  const key = [...state.proj].sort().join(",");
  if (!force && (PMW.key === key && PMW.data || PMW.loading)) return PMW.loading;
  PMW.loading = apiGet("/api/pm/wiki" + (key ? "?project=" + encodeURIComponent(key) : ""))
    .then((d) => { PMW.data = d; PMW.key = key; }).catch((ex) => { PMW.data = { error: ex.message, projects: [] }; PMW.key = key; })
    .finally(() => { PMW.loading = null; if (route() === "pm") render(false); });
  return PMW.loading;
}
function pmWiki() {
  const key = [...state.proj].sort().join(",");
  if (PMW.key !== key || !PMW.data) { pmWikiLoad(); return `<div class="panel pm-list"><p class="sub" style="padding:16px">${tr("読み込み中…")}</p></div>`; }
  if (PMW.data.error) return `<div class="panel pm-list"><p class="pm-bad" style="padding:16px">${esc(PMW.data.error)}</p></div>`;
  return pmWikiSections(PMW.data.projects.filter((x) => x.pages.length || state.proj.size), (state.q || "").toLowerCase());
}
function pmWikiSections(projects, q = "") {
  const secs = projects.map((x) => {
    const p = PROJECTS.find((y) => y.id === x.project); if (!p) return "";
    const pages = x.pages.filter((pg) => !q || [pg.title, pg.snippet, pg.rel].join(" ").toLowerCase().includes(q));
    const home = pages.find((pg) => pg.home), rest = pages.filter((pg) => !pg.home);
    const groups = {}; for (const pg of rest) (groups[pg.folder] ||= []).push(pg);
    const card = (pg) => `<button class="pm-wcard" data-doc="${esc(pg.path)}"><b>${I.file}${esc(pg.title)}</b><small>${esc(pg.snippet || "")}</small>
      <span class="pm-wmeta"><time>${esc(pg.mtime)}</time>${pg.tasks.slice(0, 4).map((id) => `<span class="pm-id">${esc(id)}</span>`).join("")}${pg.tasks.length > 4 ? `<span class="sub">+${pg.tasks.length - 4}</span>` : ""}</span></button>`;
    return `<section class="panel pm-wiki">
      <div class="pm-wiki-head"><h3><span class="dot" style="background:${p.color}"></span>${esc(p.name)}</h3><span class="sub" title="${esc(x.root)}">…/${esc(x.root.split("/").slice(-3).join("/"))}</span><span style="flex:1"></span>
        ${EDIT ? `<button class="btn sm" data-pm="wikinew" data-pm-proj="${esc(p.id)}">${I.plus}${tr("ページ")}</button>` : ""}</div>
      ${home ? `<button class="pm-whome" data-doc="${esc(home.path)}">${I.file}<b>${esc(home.title)}</b><span class="sub">${tr("ホーム")}</span></button>` : ""}
      ${Object.entries(groups).sort(([a], [b]) => a.localeCompare(b, "ja")).map(([fd, pgs]) => `${fd ? `<div class="pm-wfolder">${esc(fd)}</div>` : ""}<div class="pm-wgrid">${pgs.sort((a, b) => b.mtime.localeCompare(a.mtime)).map(card).join("")}</div>`).join("")}
      ${pages.length ? "" : `<p class="sub">${x.exists ? tr("ページはまだありません。") : tr("Wiki はまだありません。「ページ」で最初のページを作ると、ホームと一緒にできます。")}</p>`}
    </section>`;
  }).join("");
  return secs || `<div class="panel pm-list"><p class="sub" style="padding:16px">${tr("Wiki のページはまだありません。上の大枠のチップでプロジェクトを選ぶか、「ページ」で作ります。")}</p></div>`;
}
async function pmWikiNew(pid) {
  pid = pid || (state.proj.size === 1 ? [...state.proj][0] : PROJECTS[0]?.id);
  const tpls = PMW.data?.templates || ["空のページ", "仕様・設計", "議事録", "手順書", "決定の記録"];
  const v = await DSUI.dialog({ title: tr("Wiki のページを作る"), ok: tr("作る"), focus: "title", fields: [
    { name: "project", label: tr("大枠"), type: "select", value: pid, options: PROJECTS.map((p) => ({ value: p.id, label: p.name })) },
    { name: "template", label: tr("型"), type: "select", options: tpls.map((x) => ({ value: x })) },
    { name: "title", label: tr("ページ名"), required: true },
    { name: "folder", label: tr("入れるフォルダ（任意。例: 設計）") },
  ] });
  if (!v) return;
  const r = await pmPost({ action: "wiki_new", project: v.project, title: v.title, template: v.template, folder: v.folder }, tr("ページを作りました"));
  if (r?.path) { await pmWikiLoad(true); DSUI.openDoc(r.path); }
}

// ---------- 課題の詳細 ----------
const PM_IMG = /\.(png|jpe?g|gif|webp|svg)(\?.*)?$/i;
const pmLinkUrl = (l) => typeof l === "string" ? l : (l.url || l.path || "");
const pmSrc = (u) => /^https?:/i.test(u) ? u : "/api/raw?path=" + encodeURIComponent(u.replace(/^file:\/\//, "").replace(/^~(?=\/)/, D.home || "~"));
function pmComment(l) {
  const m = String(l.note || "").match(/^\[コメント\]\s*(?:([^:：]{1,40})[:：]\s*)?(.*)$/);
  if (m) return `<li class="pm-c"><div class="pm-c-head"><b>${esc(m[1] || ME.name || tr("自分"))}</b><time>${esc(l.date)}</time></div><div class="pm-c-body">${md(m[2])}</div></li>`;
  return `<li class="pm-c sys"><time>${esc(l.date)}</time><span>${esc(l.note)}</span></li>`;
}
function openPm(id, keep = false) {
  const t = BY_ID[id]; if (!t) return;
  const pj = pmProj(t.project.id), people = [...new Set([ME.name, ...PEOPLE.map((p) => p.name), ...TASKS.map((x) => x.assignee)].filter(Boolean))];
  const sel = (k, opts, v) => `<select class="pm-in" data-pm-f="${k}" ${EDIT ? "" : "disabled"}><option value="">—</option>${opts.map((o) => `<option ${o === v ? "selected" : ""}>${esc(o)}</option>`).join("")}${v && !opts.includes(v) ? `<option selected>${esc(v)}</option>` : ""}</select>`;
  const inp = (k, v, type = "text", list = "") => `<input class="pm-in" type="${type}" data-pm-f="${k}" value="${esc(v || "")}" ${list ? `list="${list}"` : ""} ${EDIT ? "" : "disabled"}>`;
  const parents = TASKS.filter((x) => x.project.id === t.project.id && x.id !== t.id && x.status !== "dropped");
  const links = (t.links || []).map(pmLinkUrl).filter(Boolean);
  const kids = t.kids || [];
  openDrawer(`<div class="task-top"><span class="task-id">${esc(t.id)}</span>${statusBadge(t)}<span class="badge" style="--pc:${t.project.color}">${esc(t.project.short || t.project.name)}</span>
      ${t.parentT ? `<button class="badge" data-pm-open="${esc(t.parentT.id)}">↑ ${esc(t.parentT.id)} ${esc(t.parentT.title)}</button>` : ""}</div>
    <h2 class="d-title">${esc(t.title)}</h2>
    <div class="pm-fields">
      <label>${tr("状態")}<select class="pm-in" data-pm-status ${EDIT ? "" : "disabled"}>${Object.entries(STATUS).map(([k, l]) => `<option value="${k}" ${t.status === k ? "selected" : ""}>${esc(tr(l))}</option>`).join("")}</select></label>
      <label>${tr("優先度")}<select class="pm-in" data-pm-pri ${EDIT ? "" : "disabled"}>${Object.entries(PRI).map(([k, l]) => `<option value="${k}" ${t.priority === k ? "selected" : ""}>${esc(tr(l))}</option>`).join("")}</select></label>
      <label>${tr("担当")}${inp("assignee", t.assignee, "text", "pmPeople")}</label>
      <label>${tr("カテゴリ")}${sel("category", pj.categories, t.category)}</label>
      <label>${tr("マイルストーン")}${sel("milestone", pj.milestones.map((m) => m.title), t.milestone)}</label>
      <label>${tr("開始日")}${inp("start", t.start, "date")}</label>
      <label>${tr("期限")}<input class="pm-in" type="date" data-pm-due value="${esc(t.due || "")}" ${EDIT ? "" : "disabled"}></label>
      <div class="pm-field">${tr("見積（h）")}${DSUI.stepper({ value: t.estimate_h ?? "", min: 0, step: 0.5, unit: "h", label: tr("見積（h）"), data: { pmEst: "" }, disabled: !EDIT })}</div>
      <label class="wide">${tr("親")}<select class="pm-in" data-pm-f="parent" ${EDIT ? "" : "disabled"}><option value="">${tr("なし")}</option>${parents.map((x) => `<option value="${esc(x.id)}" ${t.parent === x.id ? "selected" : ""}>${esc(x.id)} ${esc(x.title)}</option>`).join("")}</select></label>
    </div>
    <datalist id="pmPeople">${people.map((n) => `<option value="${esc(n)}">`).join("")}</datalist>
    ${(t.requirements || []).length ? `<div class="d-sec"><h4>${tr("要求・完了条件")}</h4><ul class="pm-req">${t.requirements.map((r) => `<li>${md(String(r))}</li>`).join("")}</ul></div>` : ""}
    ${t.next_action ? `<div class="d-sec"><h4>${tr("次の一手")}</h4><p>${md(t.next_action)}</p></div>` : ""}
    ${pmDependencyDetail(t)}
    <div class="d-sec"><h4>${tr("子の課題")} <span class="count">${kids.length}</span></h4>
      ${kids.map((k) => pmRow(k)).join("")}${EDIT ? `<button class="btn sm" data-pm="addkid" data-pm-id="${esc(t.id)}">${I.plus}${tr("子の課題を足す")}</button>` : ""}</div>
    ${links.length ? `<div class="d-sec"><h4>${tr("資料・添付")}</h4><div class="pm-files">${links.map((u) => PM_IMG.test(u) ? `<a href="${esc(pmSrc(u))}" target="_blank" rel="noopener" class="pm-img"><img src="${esc(pmSrc(u))}" alt="" loading="lazy"></a>`
      : `<a class="inline-link" ${/^https?:/i.test(u) ? `href="${esc(u)}" target="_blank" rel="noopener"` : `href="#" data-doc="${esc(u)}"`}>${I.file}${esc(u.split("/").pop() || u)}</a>`).join("")}</div></div>` : ""}
    ${pmWikiRefs(t.id)}
    <div class="d-sec"><h4>${tr("コメントと履歴")}</h4>
      ${EDIT ? `<div class="pm-c-new"><textarea class="pm-in" id="pmCommentText" rows="2" placeholder="${tr("コメント（Enter で改行、⌘Enter で投稿）")}"></textarea>
        <div class="pm-c-row"><input class="pm-in" id="pmCommentWho" list="pmPeople" placeholder="${tr("書いた人（空なら自分）")}"><button class="btn primary sm" data-pm="comment" data-pm-id="${esc(t.id)}">${tr("投稿")}</button></div></div>` : ""}
      <ul class="pm-cs">${[...(t.log || [])].reverse().map(pmComment).join("")}</ul></div>
    <div class="d-sec"><button class="btn sm" data-open-task="${esc(t.id)}">${tr("タスクの詳細で開く")}</button></div>`, keep);
  drawer.dataset.pm = t.id;
}

// 課題の ID が出てくる Wiki のページ（読み込み済みのときだけ。無ければ裏で読む）
function pmWikiRefs(id) {
  if (!PMW.data) { pmWikiLoad(); return ""; }
  const pages = (PMW.data.projects || []).flatMap((x) => x.pages).filter((pg) => pg.tasks.includes(id));
  return pages.length ? `<div class="d-sec"><h4>${tr("この課題が出てくる Wiki")}</h4><div class="pm-files">${pages.map((pg) => `<a class="inline-link" href="#" data-doc="${esc(pg.path)}">${I.file}${esc(pg.title)}</a>`).join("")}</div></div>` : "";
}

async function pmPost(body, msg) {
  try {
    const r = await api("/api/pm", body);
    apply(r.data, false);
    if (msg) toast(msg);
    return r.result;
  } catch (ex) { toast(tr("保存できませんでした: {error}", { error: ex.message }), "err"); return null; }
}
async function pmUpdate(id, fields) { const r = await api("/api/task", { action: "update", id, fields }).catch((ex) => { toast(tr("保存できませんでした: {error}", { error: ex.message }), "err"); }); if (r?.data) apply(r.data, false); }

// 課題を足す（型・件名・期限）
async function pmAddDialog(parent) {
  const t0 = parent ? BY_ID[parent] : null;
  const pid = t0?.project.id || (state.proj.size === 1 ? [...state.proj][0] : PROJECTS[0]?.id);
  const tpls = PM().templates || [];
  const v = await DSUI.dialog({ title: t0 ? tr("「{0}」の子の課題", { 0: t0.title }) : tr("課題を足す"), ok: tr("足す"), focus: "title", fields: [
    { name: "project", label: tr("大枠"), type: "select", value: pid, disabled: !!t0, options: PROJECTS.map((p) => ({ value: p.id, label: p.name })) },
    { name: "template", label: tr("型"), type: "select", options: tpls.map((x) => ({ value: x.name })) },
    { name: "title", label: tr("件名"), required: true },
    { row: [
      { name: "assignee", label: tr("担当"), suggest: [...new Set([ME.name, ...PEOPLE.map((p) => p.name)].filter(Boolean))] },
      { name: "start", label: tr("開始日"), type: "date" },
      { name: "due", label: tr("期限"), type: "date" },
    ] },
  ] });
  if (!v) return;
  const r = await pmPost({ action: "add", project: t0?.project.id || v.project, title: v.title, template: v.template, assignee: v.assignee, start: v.start, due: v.due, parent: parent || "" }, tr("課題を足しました"));
  if (r?.id) openPm(r.id);
}

// マイルストーンとカテゴリ（大枠ごと）
async function pmMsDialog() {
  const pid = state.proj.size === 1 ? [...state.proj][0] : PROJECTS[0]?.id;
  const draw = (id) => { const pj = pmProj(id);
    return `<label>${tr("大枠")}<select name="project">${PROJECTS.map((p) => `<option value="${esc(p.id)}" ${p.id === id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
      <label>${tr("マイルストーン（1行に1つ: 名前 YYYY-MM-DD。済みは先頭に ✓）")}<textarea name="ms" rows="6">${esc(pj.milestones.map((m) => `${m.done ? "✓ " : ""}${m.title}${m.date ? " " + m.date : ""}`).join("\n"))}</textarea></label>
      <label>${tr("カテゴリ（1行に1つ）")}<textarea name="cat" rows="4">${esc(pj.categories.join("\n"))}</textarea></label>`; };
  const dlg = document.createElement("dialog"); dlg.className = "ask";
  dlg.innerHTML = `<form method="dialog"><h3>${tr("マイルストーンとカテゴリ")}</h3><div class="pm-msf">${draw(pid)}</div>
    <div class="ask-actions"><button value="cancel" class="btn">${tr("キャンセル")}</button><button value="ok" class="btn primary">${tr("保存")}</button></div></form>`;
  document.body.appendChild(dlg);
  dlg.addEventListener("change", (e) => { if (e.target.name === "project") dlg.querySelector(".pm-msf").innerHTML = draw(e.target.value); });
  dlg.addEventListener("close", async () => {
    const f = dlg.querySelector("form"), ok = dlg.returnValue === "ok", id = f.project.value;
    const old = pmProj(id).milestones;
    const ms = f.ms.value.split("\n").map((l) => l.trim()).filter(Boolean).map((l, i) => { const done = /^✓\s*/.test(l); l = l.replace(/^✓\s*/, "");
      const m = l.match(/^(.*?)\s+(\d{4}-\d{2}-\d{2})$/), title = (m ? m[1] : l).trim();
      return { id: old.find((o) => o.title === title)?.id || `M${Date.now().toString(36)}${i}`, title, date: m ? m[2] : null, done }; });
    const cats = f.cat.value.split("\n").map((l) => l.trim()).filter(Boolean);
    dlg.remove(); if (ok) await pmPost({ action: "project", project: id, milestones: ms, categories: cats }, tr("保存しました"));
  });
  dlg.showModal();
}

// ---------- 操作 ----------
document.addEventListener("click", (e) => {
  const el = e.target.closest?.("[data-pm-view],[data-pm-filter],[data-pm-sort],[data-pm-fold],[data-pm],[data-pm-open]"); if (!el) return;
  if (el.dataset.pmView) { PMS.view = el.dataset.pmView; localStorage.setItem("pm-view", PMS.view); PMS.filter = "open"; return render(false); }
  if (el.dataset.pmFilter) { PMS.filter = el.dataset.pmFilter; return render(false); }
  if (el.dataset.pmSort) { PMS.sort = el.dataset.pmSort; return render(false); }
  if (el.dataset.pmFold) { e.stopPropagation(); const id = el.dataset.pmFold; PMS.folded.has(id) ? PMS.folded.delete(id) : PMS.folded.add(id); localStorage.setItem("pm-folded", JSON.stringify([...PMS.folded])); return render(false); }
  const a = el.dataset.pm;
  if (a === "add") return pmAddDialog();
  if (a === "addkid") return pmAddDialog(el.dataset.pmId);
  if (a === "ms") return pmMsDialog();
  if (a === "wikinew") return pmWikiNew(el.dataset.pmProj);
  if (a === "comment") { const text = $("#pmCommentText")?.value.trim(); if (!text) return;
    return pmPost({ action: "comment", id: el.dataset.pmId, text, author: $("#pmCommentWho")?.value.trim() }).then(() => { openPm(el.dataset.pmId, true); const ta = $("#pmCommentText"); if (ta) ta.value = ""; }); }
  if (el.dataset.pmOpen) { e.preventDefault(); openPm(el.dataset.pmOpen); }
});
document.addEventListener("keydown", (e) => {
  if (e.target.id === "pmCommentText" && e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); $('[data-pm="comment"]')?.click(); }
});
// 詳細の欄の変更は1つずつ順に送る（続けて変えたとき、古い応答で欄が戻らないように）
let pmChain = Promise.resolve();
document.addEventListener("change", (e) => {
  const el = e.target; if (!el.closest?.("#drawer") || !drawer.dataset.pm) return;
  const id = drawer.dataset.pm;
  pmChain = pmChain.then(() => pmFieldChange(el, id)).catch(() => {});
});
async function pmFieldChange(el, id) {
  if (el.dataset.pmF) { await pmPost({ action: "fields", id, fields: { [el.dataset.pmF]: el.value } }); return openPm(id, true); }
  if (el.matches("[data-pm-status]")) { await changeStatus(id, el.value); return openPm(id, true); }
  if (el.matches("[data-pm-pri]")) { await pmUpdate(id, { priority: el.value }); return openPm(id, true); }
  if (el.matches("[data-pm-due]")) { await pmUpdate(id, { due: el.value || null }); return openPm(id, true); }
  if (el.matches("[data-pm-est]")) { await pmUpdate(id, { estimate_h: el.value === "" ? null : el.value }); return openPm(id, true); }
}

// 資料（Wiki のページなど）に書いた課題の ID（DEMO-3 など）を、押すと課題が開くリンクにする。コードの中とリンクの中は変えない
function pmLinkify(root) {
  if (!root || root.dataset.pmLinked) return;
  root.dataset.pmLinked = "1";
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => n.parentElement.closest("pre,code,a,button,textarea,.mermaid,svg") ? NodeFilter.FILTER_REJECT : /\b[A-Z][A-Z0-9]+-\d+\b/.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP });
  const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) {
    const html = esc(n.nodeValue).replace(/\b([A-Z][A-Z0-9]+-\d+)\b/g, (m) => BY_ID[m] ? `<a class="inline-link pm-tlink" href="#" data-pm-open="${m}" title="${esc(BY_ID[m].title)}">${m}</a>` : m);
    if (html === esc(n.nodeValue)) continue;
    const span = document.createElement("span"); span.innerHTML = html; n.replaceWith(...span.childNodes);
  }
}
new MutationObserver(() => document.querySelectorAll("#drawerBody .md-body:not([data-pm-linked])").forEach(pmLinkify))
  .observe(document.getElementById("drawerBody"), { childList: true, subtree: true });

// 資料の課題の番号は、本体が先に札（chat-inline.js）にする。資料の中では、札を押してもタスクではなく課題（出てくる Wiki 付き）を開く
document.getElementById("drawerBody").addEventListener("click", (e) => {
  const chip = e.target.closest(".md-body .chat-task[data-task]");
  if (!chip) return;
  e.preventDefault(); e.stopPropagation(); openPm(chip.dataset.task);
});

// タスクの詳細から、プロジェクト管理の項目を見る・開く
packSlotAdd("task.detail", (t) => (t.assignee || t.start || t.milestone || t.category || pmDependencyIds(t).length)
  ? `<div class="d-sec"><h4>${tr("プロジェクト")}</h4><p class="sub">${[t.assignee && tr("担当 {0}", { 0: esc(t.assignee) }), t.start && tr("開始 {0}", { 0: esc(t.start) }), t.milestone && "◆ " + esc(t.milestone), t.category && esc(t.category)].filter(Boolean).join("・")}</p><button class="btn sm" data-pm-open="${esc(t.id)}">${tr("プロジェクトで開く")}</button></div>` : "");

PACK_BROKER["ui.openProjectWiki"] = ["tasks", async ({ projectId }) => {
  if (!PROJECTS.some(p => p.id === projectId)) throw Error(tr("大枠を確認してください"));
  openDrawer('<div class="pm-wiki-loading">' + tr("読み込み中…") + '</div>');
  const panel = drawer.querySelector(".pm-wiki-loading");
  try {
    const data = await apiGet("/api/pm/wiki?project=" + encodeURIComponent(projectId));
    if (panel.isConnected) panel.innerHTML = pmWikiSections(data.projects);
  } catch (ex) {
    if (panel.isConnected) panel.textContent = ex.message;
  }
  return true;
}];

// チーム運営がある環境では案件が入口。既存のリンクやパック単体での利用も維持する。
if (D.packs?.some(p => p.id === "team-ops" && p.enabled && !p.error &&
    String(p.version || "").localeCompare("0.9.0", "en", { numeric: true }) >= 0)) {
  VIEWS.pm = viewPm;
} else {
  packView({ route: "pm", title: "プロジェクト", render: viewPm, group: "work", key: "g",
    icon: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h6M9 13h8M7 17h4"/>' });
}
