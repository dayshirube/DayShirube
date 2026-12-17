/* Bridge — ボード
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= ビュー: ボード（カンバン） =================
const COLS = [
  { s: "todo", label: "未着手", icon: "circle" },
  { s: "doing", label: "進行中", icon: "play" },
  { s: "waiting", label: "待ち", icon: "pause" },
  { s: "done", label: "完了", icon: "check" },
];
function viewBoard() {
  const ts = TASKS.filter((t) => t.status !== "dropped" && t.project.status !== "done" && matches(t));
  const doneAll = ts.filter((t) => t.status === "done").sort((a, b) => (b.touchedD || 0) - (a.touchedD || 0));
  const DONE_MAX = 12;
  return `
  <div class="page-head reveal">
    <div><div class="eyebrow">BOARD › STATUS</div><h1>${tr("ボード")}</h1><div class="sub">${EDIT ? tr("カードをドラッグして状態を変更。チェックで完了。変更は YAML とログに記録されます") : tr("状態ごとの一覧")}</div></div>
    ${subSeg("board", subBadges())}
    <div class="view-key-hint sub" aria-live="polite">
      <span>${EDIT ? tr("カードをクリックで詳細 ・ 別の列にドラッグで状態を変更") : tr("カードをクリックで詳細 ・ {0} で検索", hintKeys("/"))}</span>
      ${EDIT ? `<span class="hint-alt">${tr("移動先の列で離す ・ {0} で取り消す", hintKeys("Esc"))}</span>` : ""}
    </div>
  </div>
  ${EDIT || SERVED ? "" : `<div class="readonly-note reveal">${I.alert}<span>${tr("表示専用です。編集するには {command} を実行し、{address} を開いてください。", { command: "<code>python3 tools/tasks.py serve</code>", address: `<a class="inline-link" href="http://localhost:8765/#/board">http://localhost:8765</a>` })}</span></div>`}
  <div class="board ${EDIT ? "editable" : ""}">
    ${COLS.map((c, ci) => {
      let list = c.s === "done" ? doneAll.slice(0, DONE_MAX) : ts.filter((t) => t.status === c.s).sort(sortTasks);
      const total = c.s === "done" ? doneAll.length : list.length;
      return `<section class="b-col reveal st-${c.s}" style="--i:${ci + 1}" data-col="${c.s}">
        <header class="b-head"><span class="b-ic">${I[c.icon]}</span><h2>${tr(c.label)}</h2><span class="count">${total}</span></header>
        <div class="b-list">${list.map((t, i) => taskCard(t, i, { board: true })).join("") || `<div class="b-empty">${EDIT ? tr("ここにドロップ") : tr("なし")}</div>`}
        ${c.s === "done" && total > DONE_MAX ? `<div class="cal-more">${tr("ほか {count} 件（最近の完了のみ表示）", { count: total - DONE_MAX })}</div>` : ""}</div>
      </section>`;
    }).join("")}
  </div>
  ${EDIT ? `<div class="b-drop-drop" data-col="dropped">${I.trash}<span>${tr("ここにドロップで「中止」")}</span></div>` : ""}`;
}
