"use strict";

const pmDependencyIds = (task) => Array.isArray(task.depends_on) ? task.depends_on : [];

function pmDependencyReason(task, before) {
  if (!before) return "前提課題が見つかりません";
  if (before.status === "done") return "";
  if (before.status === "dropped") return "前提課題が中止";
  const start = pmStart(task);
  if (task.dueD && before.dueD > task.dueD) return "前提の期限がこの課題の期限より後";
  if (start && before.dueD > start) return "前提の期限が開始予定より後";
  if (pmLate(before)) return "前提課題が期限超過";
  if (start && start <= TODAY) return "開始予定日までに前提が未完了";
  if (task.dueD && task.dueD <= TODAY) return "期限までに前提が未完了";
  return "";
}

function pmDependencyLink(id) {
  const task = BY_ID[id];
  if (!task) return `<span class="pm-id">${esc(id)}</span>`;
  return `<button class="inline-link pm-dep-link" data-pm-open="${esc(id)}"><span class="pm-id">${esc(id)}</span> ${esc(task.title)}</button>`;
}

function pmDependencyDate(task) {
  const start = pmStart(task);
  const labels = [];
  if (start) labels.push(tr("開始 {0}", { 0: pmMd(start) }));
  if (task.dueD) labels.push(tr("期限 {0}", { 0: pmMd(task.dueD) }));
  return `<span class="sub">${labels.join(" · ")}</span>`;
}

function pmDependencyList(entries) {
  return `<ul class="pm-dep-list">${entries.map(({ id, note, risk }) =>
    `<li>${pmDependencyLink(id)} <span class="${risk ? "pm-bad" : "sub"}">${esc(tr(note))}</span></li>`).join("")}</ul>`;
}

function pmDependencyPanel(open) {
  const waiting = open.flatMap((task) => {
    const entries = pmDependencyIds(task).filter((id) => BY_ID[id]?.status !== "done").map((id) => {
      const reason = pmDependencyReason(task, BY_ID[id]);
      return { id, note: reason || "完了待ち", risk: Boolean(reason) };
    });
    if (!entries.length) return [];
    return [{ task, entries, risk: entries.some((entry) => entry.risk) }];
  });
  const byDate = ({ task }) => pmStart(task) || task.dueD || Infinity;
  waiting.sort((a, b) => Number(b.risk) - Number(a.risk) || byDate(a) - byDate(b));
  return `<section class="panel pm-card pm-deps${waiting.length ? "" : " quiet"}"><h3>${tr("前提課題と期限への影響")}</h3>
    ${waiting.map(({ task, entries, risk }) => `<div class="pm-dep-impact">
      <div class="pm-dep-heading">${pmDependencyLink(task.id)} ${pmDependencyDate(task)}
        ${risk ? `<span class="pm-bad">${tr("要確認")}</span>
          <button class="btn sm" data-pm-consult="${esc(task.id)}">${tr("日程の調整をAIに相談")}</button>` : ""}</div>
      ${pmDependencyList(entries)}
    </div>`).join("") || `<p class="sub">${tr("完了を待っている前提課題はありません。")}</p>
      ${EDIT ? `<button class="btn sm" data-pm-view="list">${tr("課題一覧を開く")}</button>` : ""}`}
  </section>`;
}

function pmDependencyDraft(task) {
  const names = (item) => {
    const dates = [item.start && tr("開始 {0}", { 0: item.start }), item.due && tr("期限 {0}", { 0: item.due })].filter(Boolean);
    return [item.id, item.title, tr(STATUS[item.status]), ...dates].join(" / ");
  };
  const prerequisites = pmDependencyIds(task).filter((id) => BY_ID[id]?.status !== "done").map((id) => {
    const previous = BY_ID[id];
    return `- ${previous ? names(previous) : id} — ${tr(pmDependencyReason(task, previous) || "完了待ち")}`;
  });
  const text = [
    tr("次の課題について、先に解消すべき前提と、着手・期限を守るための調整案を教えてください。日程やタスクの更新は案だけ出してください。"),
    "", names(task), "", ...prerequisites,
  ].join("\n");
  DSUI.chat(text, { draft: true });
}

document.addEventListener("click", (event) => {
  const button = event.target.closest?.("[data-pm-consult]");
  const task = button && BY_ID[button.dataset.pmConsult];
  if (task) pmDependencyDraft(task);
});

function pmDependencyDetail(task) {
  const ids = pmDependencyIds(task);
  const later = TASKS.filter((other) => pmDependencyIds(other).includes(task.id));
  if (!EDIT && !ids.length && !later.length) return "";
  const entries = ids.map((id) => {
    const before = BY_ID[id];
    const reason = pmOpen(task) ? pmDependencyReason(task, before) : "";
    return { id, note: reason || tr(STATUS[before?.status] || "前提課題が見つかりません"), risk: Boolean(reason) };
  });
  return `<div class="d-sec pm-dep-detail">
    <h4>${tr("前提課題")}</h4>
    ${EDIT ? `<label>${tr("課題ID（複数はカンマ区切り）")}<input class="pm-in" data-pm-f="depends_on"
      value="${esc(ids.join(", "))}" autocapitalize="characters" spellcheck="false"></label>` : ""}
    ${entries.length ? pmDependencyList(entries) : ""}
    ${later.length ? `<h4>${tr("この課題の完了が必要な後続課題")}</h4>${pmDependencyList(later.map((other) =>
      ({ id: other.id, note: tr(STATUS[other.status]), risk: false })))}` : ""}
  </div>`;
}
