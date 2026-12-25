/* Bridge — ボード
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= View: board =================
// Next / doing / waiting / done. Everything not started and not picked stays in the backlog under the board.
const COLS = [
  { s: "next", label: "次にやる", icon: "circle" },
  { s: "doing", label: "進行中", icon: "play" },
  { s: "waiting", label: "待ち", icon: "pause" },
  { s: "done", label: "{0}実績", icon: "check" },
];
const NEXT_MAX = 5, NEAR_DAYS = 3, DONE_WEEKS = 8;
const boardNear = (t) => !!t.dueD && bizDays(TODAY, t.dueD) <= NEAR_DAYS;
const boardPicks = () => TASKS.filter((t) => t.status === "todo" && t.next_up === true && t.project.status !== "done");

// Splits the tasks into columns. A parent steps aside while a task below it is on the board; otherwise it keeps its own card.
function boardGroups(ts) {
  const place = (t) => t.status !== "todo" ? t.status : t.next_up === true || boardNear(t) ? "next" : "backlog";
  const covered = new Set();
  for (const t of ts) {
    if (!["next", "doing", "waiting"].includes(place(t))) continue;
    for (let a = t.parentT; a && !covered.has(a.id); a = a.parentT) covered.add(a.id);
  }
  const g = { next: [], doing: [], waiting: [], done: [], backlog: [] };
  for (const t of ts) if (t.status === "done" || !covered.has(t.id)) g[place(t)]?.push(t);
  for (const k of ["next", "doing", "waiting", "backlog"]) g[k].sort(sortTasks);
  return g;
}

const boardFolds = () => { try { return new Set(JSON.parse(localStorage.getItem("focus-board-open") || "[]")); } catch { return new Set(); } };
function boardFold(key, label, count, body, open) {
  return `<details class="b-fold" data-board-fold="${esc(key)}" ${open.has(key) || state.q ? "open" : ""}>
    <summary><span>${label}</span><small>${tr("{count}件", { count })}</small></summary>
    <div class="b-fold-list">${body}</div></details>`;
}
document.addEventListener("toggle", (e) => {
  const key = e.target instanceof HTMLDetailsElement && e.target.dataset.boardFold;
  if (!key || state.q) return;   // a search opens every fold for as long as it lasts
  const open = boardFolds(); e.target.open ? open.add(key) : open.delete(key);
  try { localStorage.setItem("focus-board-open", JSON.stringify([...open])); } catch { /* private mode */ }
}, true);

const boardCards = (list) => list.map((t, i) => taskCard(t, i, { board: true })).join("");
const boardDone = (list) => list.map((t, i) => taskCard(t, i, { board: true, compact: true })).join("");

// Finished work, one line per past week. Weeks end on the same day as the weekly report.
function boardDoneHtml(list, open) {
  const weeks = new Map(), older = [];
  const endOf = (d) => addDays(d, (WEEK_END_IDX() - (d.getDay() + 6) % 7 + 7) % 7);
  const day = (t) => pd(t.last_touched), thisEnd = endOf(TODAY), first = addDays(thisEnd, -7 * DONE_WEEKS);
  for (const t of [...list].sort((a, b) => (day(b) || 0) - (day(a) || 0))) {
    const d = day(t), end = d && endOf(d);
    if (!end || end <= first) { older.push(t); continue; }
    const k = iso(end); weeks.has(k) || weeks.set(k, { end, list: [] }); weeks.get(k).list.push(t);
  }
  const now = weeks.get(iso(thisEnd))?.list || []; weeks.delete(iso(thisEnd));
  return `<div class="b-week">${tr("今週")}<small>${tr("{count}件", { count: now.length })}</small></div>${boardDone(now)}
    ${[...weeks].map(([k, w]) => boardFold(`week-${k}`, `${md_(addDays(w.end, -6))}〜${md_(w.end)}`, w.list.length, boardDone(w.list), open)).join("")}
    ${older.length ? boardFold("week-older", tr("それより前"), older.length, boardDone(older), open) : ""}`;
}

function boardRow(t) {
  return `<div class="b-row" tabindex="-1" style="--pc:${t.project.color}" data-task="${esc(t.id)}" data-status="${esc(t.status)}">
    <span class="task-id">${esc(t.id)}</span><span class="b-row-title">${esc(t.title)}</span>
    ${t.parentT ? `<small class="b-row-parent" title="${esc(t.parentT.title)}">${esc(t.parentT.title)}</small>` : ""}${t.dueD ? dueBadge(t) : ""}
    ${EDIT ? iconBtn(I.arrow, tr("「次にやる」に入れる"), `data-board-pick="${esc(t.id)}"`) : ""}</div>`;
}
document.addEventListener("click", (e) => {
  const b = e.target instanceof Element && e.target.closest("[data-board-pick]");
  if (!b) return;
  e.stopPropagation(); moveBoardCard(b.dataset.boardPick, "next");
}, true);

// Moves a card to a column. "next" and "backlog" are both todo and differ only in the pick.
async function moveBoardCard(id, to) {
  const t = BY_ID[id]; if (!t) return false;
  if (to !== "next" && to !== "backlog") return changeStatus(id, to);
  if (!EDIT) { editOffToast(); return false; }
  const pick = to === "next";
  if (pick && !t.next_up && boardPicks().length >= NEXT_MAX) {
    toast(tr("「次にやる」に選べるのは{count}件までです。先に1件をバックログへ戻してください", { count: NEXT_MAX }), "warn"); return false;
  }
  if (!pick && boardNear(t)) { toast(tr("期限が近いタスクは「次にやる」に出ます"), "warn"); return false; }
  if (t.status !== "todo") return changeStatus(id, "todo", { nextUp: pick });
  try {
    const j = await api("/api/task", { action: "update", id, fields: { next_up: pick } });
    if (!j.result.changed.length) return false;
    apply(j.data);
    toast(tr("{0} を「{1}」にしました", { 0: id, 1: tr(pick ? "次にやる" : "バックログ") }), "ok", { label: tr("元に戻す"), run: () => undoChange(j.result.undo) });
    return true;
  } catch (err) { toast(tr("更新できませんでした: {0}", { 0: err.message }), "err"); return false; }
}

function viewBoard() {
  const g = boardGroups(TASKS.filter((t) => t.status !== "dropped" && (t.project.status !== "done" || t.status === "done") && matches(t)));
  const open = boardFolds();
  const empty = `<div class="b-empty">${EDIT ? tr("ここにドロップ") : tr("なし")}</div>`;
  const body = {
    next: () => boardCards(g.next.slice(0, NEXT_MAX)) + (g.next.length > NEXT_MAX ? boardFold("next-more", tr("ほか"), g.next.length - NEXT_MAX, boardCards(g.next.slice(NEXT_MAX)), open) : ""),
    doing: () => {
      const still = g.doing.filter(isStale), moving = g.doing.filter((t) => !isStale(t));
      return ageLine(g.doing) + boardCards(moving) + (still.length ? boardFold("doing-still", tr("しばらく動いていない"), still.length, boardCards(still), open) : "");
    },
    waiting: () => boardCards(g.waiting),
    done: () => boardDoneHtml(g.done, open),
  };
  const groups = PROJECTS.map((p) => [p, g.backlog.filter((t) => t.project.id === p.id)]).filter(([, list]) => list.length);
  return `
  <div class="page-head reveal">
    <div><div class="eyebrow">BOARD › STATUS</div><h1>${tr("ボード")}</h1><div class="sub">${EDIT ? tr("カードをドラッグして状態を変更。チェックで完了。変更は YAML とログに記録されます") : tr("状態ごとの一覧")}</div></div>
    ${subSeg("board", subBadges())}
  </div>
  ${EDIT || SERVED ? "" : `<div class="readonly-note reveal">${I.alert}<span>${tr("表示専用です。編集するには {command} を実行し、{address} を開いてください。", { command: "<code>python3 tools/tasks.py serve</code>", address: `<a class="inline-link" href="http://localhost:8765/#/board">http://localhost:8765</a>` })}</span></div>`}
  <div class="b-ai-strip" data-board-ai-strip hidden></div>
  <div class="board ${EDIT ? "editable" : ""}">
    ${COLS.map((c, ci) => `<section class="b-col reveal st-${c.s}" style="--i:${ci + 1}" data-col="${c.s}">
        <header class="b-head"><span class="b-ic">${I[c.icon]}</span><h2>${tr(c.label, { 0: "" })}</h2><span class="count">${g[c.s].length}</span></header>
        <div class="b-list">${g[c.s].length ? body[c.s]() : empty}</div>
      </section>`).join("")}
  </div>
  <section class="b-backlog reveal" style="--i:5" data-col="backlog">
    <header class="b-head"><span class="b-ic">${I.list}</span><h2>${tr("バックログ")}</h2>${groomButton()}<span class="count">${g.backlog.length}</span></header>
    ${groups.map(([p, list]) => boardFold(`backlog-${p.id}`, `<i class="b-dot" style="--pc:${p.color}"></i>${esc(p.name)}`, list.length, list.map(boardRow).join(""), open)).join("") || `<div class="sub">${tr("なし")}</div>`}
  </section>
  ${EDIT ? `<div class="b-drop-drop" data-col="dropped">${I.trash}<span>${tr("ここにドロップで「中止」")}</span></div>` : ""}`;
}
