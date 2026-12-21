/* Bridge — カテゴリ
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= ビュー: カテゴリ =================
function viewProjects() {
  const ps = PROJECTS.filter((p) => !state.proj.size || state.proj.has(p.id));
  return `
  <div class="page-head reveal">
    <div><div class="eyebrow">BOARD › CATEGORIES</div><h1>${tr("カテゴリ別")}</h1><div class="sub">${tr("大枠ごとの進捗・リンク・タスク")}</div></div>
    <div class="head-tools">${subSeg("projects", subBadges())}<label class="btn" style="cursor:pointer"><input type="checkbox" id="showDone" ${state.showDone ? "checked" : ""} style="accent-color:var(--accent)"> ${tr("完了も表示")}</label></div>
  </div>
  <div class="bento">
    ${ps.map((p, i) => {
      const all = p.tasks.filter((t) => t.status !== "dropped");
      const done = all.filter((t) => t.status === "done").length;
      const pct = all.length ? Math.round((done / all.length) * 100) : 0;
      const C = 2 * Math.PI * 24;
      const list = TASKS.filter((t) => t.project.id === p.id && matches(t) && (state.showDone ? t.status !== "dropped" : isActive(t))).sort(sortByRank);
      const cnt = (s) => p.tasks.filter((t) => t.status === s).length;
      return `<article class="pcard reveal" style="--pc:${p.color};--i:${i}">
        <div class="pcard-head">
          <div class="ring" title="${tr("完了 {0}/{1}", { 0: done, 1: all.length })}"><svg viewBox="0 0 56 56"><circle class="bg" cx="28" cy="28" r="24"/><circle class="fg" cx="28" cy="28" r="24" stroke-dasharray="${C}" stroke-dashoffset="${C}" data-offset="${C * (1 - pct / 100)}"/></svg><b>${pct}%</b></div>
          <div style="min-width:0"><h3>${esc(p.name)}</h3><div class="sub">${tr("完了 {0} / {1}{2}{3}", { 0: done, 1: all.length, 2: p.due ? tr(" · 期限 {0}", { 0: mdw(pd(p.due)) }) : "", 3: p.status !== "active" ? ` · ${esc(p.status)}` : "" })}</div></div>
        </div>
        ${p.goal ? `<p class="goal">${I.target}<span>${esc(p.goal)}</span></p>` : ""}
        <div class="pcard-stats">${cnt("doing") ? `<span class="badge st-doing">${tr("{0}進行中 {1}", { 0: I.play, 1: cnt("doing") })}</span>` : ""}${cnt("waiting") ? `<span class="badge st-waiting">${tr("{0}待ち {1}", { 0: I.pause, 1: cnt("waiting") })}</span>` : ""}${cnt("todo") ? `<span class="badge">${tr("未着手 {0}", { 0: cnt("todo") })}</span>` : ""}${(p.members || []).length ? `<span class="badge">${tr("{0}{1}人", { 0: I.users, 1: p.members.length })}</span>` : ""}</div>
        ${repoBlock(p, "compact")}
        ${(p.links || []).length ? `<div class="links">${p.links.map(linkChip).join("")}</div>` : ""}
        <div class="tasks">${list.length ? list.slice(0, PCARD_MAX).map((t, j) => taskCard(t, j, { compact: true, rank: true })).join("") : `<div class="ds-empty-line">${tr("タスクなし — Claude に「〇〇のタスク追加」と伝えてください")}</div>`}</div>
        <button class="pcard-more" data-open-proj="${esc(p.id)}">${list.length > PCARD_MAX ? tr("他 {0} 件を含む詳細を開く", { 0: list.length - PCARD_MAX }) : tr("詳細を開く")}${I.arrow}</button>
      </article>`;
    }).join("")}
  </div>`;
}

// ================= リポジトリ由来の状況（各作業フォルダの STATUS.yaml。読み取り専用） =================
// 原本が OneDrive / Confluence 等にあるとき、ローカルの写し（synced）との差・古さを出す（ローカル更新の促し）
const REPO_STALE_DAYS = 7;
const REPO_PREVIEW_LENGTH = 180;
const repoOf = (p) => (D.repo_status || []).find((r) => r.project === p.id);
function repoBlock(p, full = false) {
  const compact = full === "compact"; if (compact) full = false;
  const r = repoOf(p); if (!r) return "";
  if (r.error) return `<div class="repo"><div class="repo-h">${I.folder}<b>${tr("リポジトリの状況")}</b><span class="badge st-waiting">${tr("STATUS.yaml が読めません")}</span></div></div>`;
  const pg = r.progress || {}; const pct = pg.total ? Math.round((pg.done / pg.total) * 100) : null;
  const stale = r.stale_days != null && r.stale_days >= REPO_STALE_DAYS;
  const src = r.sources || [];
  const drifts = src.filter((s) => s.drift === "newer" || (s.synced_days != null && s.synced_days >= REPO_STALE_DAYS));
  const summary = String(r.summary || "").trim();
  const longSummary = !compact && summary.length > REPO_PREVIEW_LENGTH;
  const excerpt = longSummary ? summary.slice(0, REPO_PREVIEW_LENGTH) : summary;
  const preview = longSummary ? excerpt.replace(/([。！？])[^。！？]*$/, "$1") : excerpt;
  return `<div class="repo" style="--pc:${p.color}">
    <div class="repo-h">${I.folder}<b>${tr("リポジトリの状況")}</b>
      <span class="badge ${stale ? "st-waiting" : ""}" title="${tr("STATUS.yaml の更新日 {0}", { 0: esc(r.updated || "?") })}">${r.stale_days == null ? tr("更新日不明") : r.stale_days === 0 ? tr("今日更新") : tr("{0}日前の情報", { 0: r.stale_days })}</span>
      ${drifts.length ? `<span class="badge st-waiting">${tr("原本とズレの可能性 {0}", { 0: drifts.length })}</span>` : ""}</div>
    ${summary ? `<p class="repo-sum ${compact ? "clamp" : longSummary ? "repo-preview" : ""}">${esc(preview)}${longSummary && preview === excerpt ? "…" : ""}</p>` : ""}
    ${pg.total ? `<div class="t-kids-head">${barLine(pct, { cls: "t-kids-bar", color: "var(--pc, var(--accent))", title: `${pg.done}/${pg.total}` })}<span class="t-kids-count">${esc(pg.unit || "")} ${pg.done}/${pg.total}（${pct}%）</span></div>` : ""}
    ${full && (pg.items || []).length ? `<details class="repo-items"><summary>${tr("内訳 {0}件", { 0: pg.items.length })}</summary>${pg.items.map((x) => `<div class="repo-item"><span>${esc(x.id)}</span><small>${x.done}/${x.total}${x.ng ? ` · NG ${x.ng}` : ""}</small></div>`).join("")}</details>` : ""}
    ${!compact && r.next ? `<div class="sub" style="margin-top:8px">${tr("次: {0}", { 0: esc(r.next) })}</div>` : ""}
    ${!compact && (r.blockers || []).length ? `<ul class="d-list repo-bl">${r.blockers.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}
    ${!compact && src.length ? `<div class="repo-src">${src.map((s) => `<div class="repo-item ${s.drift === "newer" ? "drift" : ""}"><span>${esc(s.title || s.kind || tr("原本"))}${s.kind ? `<small> ${esc(s.kind)}</small>` : ""}</span><small>${s.drift === "newer" ? tr("原本が新しい（{0}）→ ローカルを更新", { 0: esc(s.origin_updated) }) : s.synced_days != null ? tr("ローカルは{0}日前の写し{1}", { 0: s.synced_days, 1: s.synced_days >= REPO_STALE_DAYS ? tr(" → 要確認") : "" }) : tr("同期日不明")}</small></div>`).join("")}</div>` : ""}
    ${longSummary ? `<details class="repo-full"><summary>${tr("状況の全文")}</summary><p class="repo-sum">${esc(summary)}</p></details>` : ""}
  </div>`;
}

// ================= カテゴリの詳細（画面中央にふわっと出るモーダル。drawer を中央表示にして流用） =================
const PCARD_MAX = 4;
// Inside one category, open tasks are ranked by priority, then status, then due date
const PRI_HEAD = { high: () => tr("優先度 高"), mid: () => tr("優先度 中"), low: () => tr("優先度 低") };
const RANK_STATUS = { doing: 0, todo: 1, waiting: 2 };
const priOf = (t) => (PRI_HEAD[t.priority] ? t.priority : "mid");
const sortByRank = (a, b) => isActive(b) - isActive(a)
  || Object.keys(PRI_HEAD).indexOf(priOf(a)) - Object.keys(PRI_HEAD).indexOf(priOf(b))
  || (RANK_STATUS[a.status] ?? 1) - (RANK_STATUS[b.status] ?? 1) || sortTasks(a, b);
function priGroups(ts) {
  let n = 0;
  return Object.keys(PRI_HEAD).map((pri) => {
    const rows = ts.filter((t) => priOf(t) === pri);
    return rows.length ? `<h5 class="pri-head pri-${pri}"><i></i>${PRI_HEAD[pri]()}<span>${rows.length}</span></h5>
      <div class="pmodal-tasks">${rows.map((t) => taskCard(t, n++, { compact: true, rank: true })).join("")}</div>` : "";
  }).join("");
}
function openProject(id, from) {
  const p = PROJECTS.find((x) => x.id === id); if (!p) return;
  const all = p.tasks.filter((t) => t.status !== "dropped");
  const done = all.filter((t) => t.status === "done").length;
  const pct = all.length ? Math.round((done / all.length) * 100) : 0;
  const C = 2 * Math.PI * 24;
  const mine = TASKS.filter((t) => t.project.id === p.id && t.status !== "dropped").sort(sortTasks);
  const act = mine.filter((t) => isActive(t)).sort(sortByRank), fin = mine.filter((t) => t.status === "done");
  const cnt = (st) => p.tasks.filter((t) => t.status === st).length;
  openDrawer(`
    <div class="pmodal" style="--pc:${p.color}">
      <div class="pcard-head">
        <div class="ring" title="${tr("完了 {0}/{1}", { 0: done, 1: all.length })}"><svg viewBox="0 0 56 56"><circle class="bg" cx="28" cy="28" r="24"/><circle class="fg" cx="28" cy="28" r="24" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct / 100)}"/></svg><b>${pct}%</b></div>
        <div style="min-width:0"><h2 class="d-title" style="margin:0">${esc(p.name)}</h2><div class="sub">${tr("完了 {0} / {1}{2}", { 0: done, 1: all.length, 2: p.due ? tr(" · 期限 {0}", { 0: mdw(pd(p.due)) }) : "" })}</div></div>
      </div>
      ${p.goal ? `<p class="goal" style="margin:12px 0 0">${I.target}<span>${esc(p.goal)}</span></p>` : ""}
      <div class="pcard-stats">${cnt("doing") ? `<span class="badge st-doing">${tr("{0}進行中 {1}", { 0: I.play, 1: cnt("doing") })}</span>` : ""}${cnt("waiting") ? `<span class="badge st-waiting">${tr("{0}待ち {1}", { 0: I.pause, 1: cnt("waiting") })}</span>` : ""}${cnt("todo") ? `<span class="badge">${tr("未着手 {0}", { 0: cnt("todo") })}</span>` : ""}${(p.members || []).length ? `<span class="badge">${I.users}${p.members.map(esc).join("・")}</span>` : ""}</div>
      ${repoBlock(p, true)}
      ${(p.links || []).length ? `<div class="links" style="margin:10px 0">${p.links.map(linkChip).join("")}</div>` : ""}
      ${p.notes ? `<div class="d-sec"><h4>${tr("{0}メモ", { 0: I.note })}</h4><div class="d-resume">${md(String(p.notes))}</div></div>` : ""}
      <div class="d-sec"><h4>${tr("{0}タスク（{1}件）", { 0: I.list, 1: act.length })}</h4>${priGroups(act) || `<div class="ds-empty-line">${tr("進行中・未着手のタスクなし")}</div>`}</div>
      ${fin.length ? `<details class="d-sec"><summary class="sub" style="cursor:pointer">${tr("完了 {0}件", { 0: fin.length })}</summary><div class="pmodal-tasks" style="margin-top:10px">${fin.map((t, j) => taskCard(t, j, { compact: true })).join("")}</div></details>` : ""}
    </div>`, false, { center: true, from });
}
