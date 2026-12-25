/* Looking after the backlog on the board: the AI's suggestion for each old task, chosen and applied at once with one undo.
 * Suggestions come from `tasks.py backlog propose` (rules in tools/backlog_review.py) in D.backlog_review: {items, old}.
 * POST /api/task {action: "backlog", items: [{id, action}]}. Looks like the overdue triage (overdue-triage.js). */
"use strict";

const GROOM_ACTIONS = [["next", "次にやる"], ["split", "分ける"], ["done", "もう済んでいる"], ["drop", "やめる"], ["keep", "残す"]];

// In the head of the backlog: suggestions to choose from, or a way to ask for them
function groomButton() {
  const now = D.backlog_review;
  if (!SERVED || !now) return "";
  if (now.items.length) return `<button type="button" class="btn sm primary" data-groom-open>${I.spark}${tr("手入れ案 {0}件", { 0: now.items.length })}</button>`;
  return now.old ? `<button type="button" class="btn sm" data-groom-ask title="${esc(tr("10日以上触っていないタスクに、AI が案を付けます"))}">${I.spark}${tr("古い{0}件を AI が見直す", { 0: now.old })}</button>` : "";
}

function groomRow(x) {
  const t = BY_ID[x.id];
  const more = x.action === "split" ? `<ul class="gr-parts">${x.parts.map((k) => `<li>${esc(k.title)}</li>`).join("")}</ul>`
    : x.action === "next" && x.next_action ? `<div class="ot-tag">${I.arrow}${esc(x.next_action)}</div>` : "";
  return `<div class="ot-row" data-groom-id="${esc(x.id)}">
    <div class="ot-main"><div class="ot-title"><b>${esc(x.id)}</b>${esc(t.title)}</div><div class="gr-why">${esc(x.why)}</div>${more}</div>
    <div class="ot-pick"><div data-groom-choice></div></div></div>`;
}

async function openGroom() {
  if (!EDIT) return editOffToast();
  const items = (D.backlog_review?.items || []).filter((x) => BY_ID[x.id]);
  if (!items.length) return;
  overdueStyle();
  const dlg = document.createElement("dialog"); dlg.className = "ask ot-dlg";
  dlg.innerHTML = `<form method="dialog">
    <div><h3>${tr("バックログの手入れ")}</h3><p class="ask-hint">${I.spark}${tr("おすすめを選んであります。変える行だけ直してください。")}</p></div>
    <div class="ot-list">${items.map(groomRow).join("")}</div>
    ${askActions(tr("まとめて反映"), { icon: planDraftIcon(I.check) })}
  </form>`;
  document.body.appendChild(dlg);
  const picks = new Map();
  $$(".ot-row", dlg).forEach((row, i, rows) => {
    const x = items.find((it) => it.id === row.dataset.groomId);
    const list = GROOM_ACTIONS.filter(([k]) => k !== "split" || x.parts).map(([k, l]) => ({ value: k, name: tr(l), note: k === x.action ? tr("おすすめ") : "" }));
    picks.set(x.id, DSUI.pick($("[data-groom-choice]", row), { value: x.action, groups: [{ h: "", items: list }], right: true, up: rows.length > 3 && i >= rows.length - 2 }));
  });
  const free = NEXT_MAX - boardPicks().length;
  const chosen = () => items.map((x) => ({ id: x.id, action: picks.get(x.id).value }));
  dlg.addEventListener("submit", (e) => {   // keep the dialog and its choices when they do not fit
    if (e.submitter?.value !== "ok" || chosen().filter((c) => c.action === "next").length <= free) return;
    e.preventDefault(); toast(tr("「次にやる」の空きは{0}件です。減らしてから反映してください", { 0: Math.max(0, free) }), "warn");
  });
  const ok = await new Promise((resolve) => { dlg.addEventListener("close", () => resolve(dlg.returnValue === "ok")); dlg.showModal(); });
  const choice = chosen();
  dlg.remove();
  if (!ok) return;
  try {
    const j = await api("/api/task", { action: "backlog", items: choice });
    apply(j.data, false);
    toast(tr("{0}件を手入れしました", { 0: j.result.done.length }), "ok", j.result.undo ? { label: tr("元に戻す"), run: () => undoChange(j.result.undo) } : undefined);
  } catch (err) { toast(tr("更新できませんでした: {0}", { 0: err.message }), "err"); }
}

document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  if (e.target.closest("[data-groom-open]")) openGroom();
  else if (e.target.closest("[data-groom-ask]")) chatOpenNew({ proj: "" }, tr("バックログの手入れ案を作ってください。`python3 tools/tasks.py backlog` を実行し、出てきた案内に沿って進めます。タスクそのものは変えないでください。"), tr("バックログの手入れ"));
});
