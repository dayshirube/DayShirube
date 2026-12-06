/* 今日タブ: その日の実績（タスクの log の [作業] と完了）をタスクごとに並べる。新しい2件を1行ずつ、押すとタスク詳細（全部の log）。
 * AI との会話の作業の記録（tasks.py worklog・「タスクに記録」）がここに出る。today.js のタイムラインの下から呼ぶ。 */
function workDoneSec(day) {
  const d = iso(day), rows = [];
  for (const t of TASKS) {
    const notes = (t.log || []).filter((l) => String(l.date) === d && /^\[作業\]|^\[ボード\].*→ 完了/.test(String(l.note || "")))
      .map((l) => String(l.note).replace(/^\[作業\]\s*/, "").replace(/^\[ボード\].*→ 完了.*/, tr("完了")));
    if (notes.length) rows.push({ t, notes });
  }
  if (!rows.length) return "";
  return `<div class="d-sec wd-sec"><h4>${I.check}${tr("作業の記録")} <span class="count">${rows.length}</span></h4><ul class="d-list">${rows.map(({ t, notes }) =>
    `<li style="--pc:${t.project.color}" data-task="${esc(t.id)}" title="${tr("タスクを開く")}"><div class="wd-h"><span class="task-id">${esc(t.id)}</span><b>${esc(t.title)}</b>${notes.length > 2 ? `<span class="sub">${tr("ほか {0} 件", { 0: notes.length - 2 })}</span>` : ""}</div>${notes.slice(-2).reverse().map((n) => `<div class="wd-n">${esc(n)}</div>`).join("")}</li>`).join("")}</ul></div>`;
}
