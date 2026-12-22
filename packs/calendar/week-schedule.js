/* Calendar pack: add and move work blocks in the weekly view. */
"use strict";

function weekScheduleBlocks(day) {
  const planned = D.daily?.[iso(day)]?.blocks || [];
  const meetings = meetingsFor(day);
  const matches = (block, meeting) => hm(block.start) === meeting.s
    && block.title.includes(meeting.title.replace(/（.*$/, ""));
  const blocks = planned.map((block, index) => {
    const meeting = meetings.find((item) => matches(block, item));
    return {
      ...block, index,
      meeting: !/不参加|休/.test(block.title) && (block.title.includes("🗓") || !!meeting && !meeting.off),
    };
  });
  for (const meeting of meetings) {
    if (planned.some((block) => matches(block, meeting))) continue;
    blocks.push({
      start: fmtHM(meeting.s), end: fmtHM(meeting.e), title: meeting.title,
      allDay: meeting.s === 0 && meeting.e === 1440, meeting: !meeting.off,
    });
  }
  return blocks.sort((a, b) => hm(a.start) - hm(b.start) || hm(a.end) - hm(b.end));
}

function weekScheduleRows(day, blocks) {
  const date = iso(day);
  const editable = EDIT && date >= iso(TODAY);
  return `<div class="week-schedule">
    ${blocks.map((b) => {
      const time = b.allDay ? tr("終日") : `${esc(b.start)}–${esc(b.end)}`;
      const title = esc(planTitle(splitKind(b.title)[1]));
      const content = `<span class="week-slot-time">${time}</span><span class="week-slot-title">${title}</span>`;
      const work = b.index != null && /^(🎯|💬)/u.test(b.title);
      if (editable && work) return `<button type="button" class="week-slot work" data-week-block="${b.index}" draggable="true" title="${tr("作業枠を移動")}">${content}</button>`;
      return `<div class="week-slot${work ? " work" : ""}">${content}</div>`;
    }).join("")}
    ${editable ? `<button type="button" class="btn sm week-slot-add" data-week-add aria-label="${tr("{day} に作業枠を追加", { day: mdw(day) })}">${I.plus}${tr("作業枠を追加")}</button>` : ""}
  </div>`;
}

function weekScheduleTimes(date, task) {
  const day = pd(date);
  const occupied = (D.daily?.[date]?.blocks || []).filter((b) => !/^(空き|勤務$)/.test(b.title))
    .map((b) => ({ s: hm(b.start), e: hm(b.end) }));
  const minutes = Math.min(120, 60 * (+task?.estimate_h || .5));
  const duration = Math.max(15, Math.round(minutes / 15) * 15);
  const earliest = date === iso(TODAY) ? Math.ceil(nowMin() / 15) * 15 : 0;
  const slots = freeBlocks([...occupied, ...meetingsFor(day)], day)
    .map((slot) => ({ s: Math.max(earliest, slot.s), e: slot.e }));
  const available = slots.find((slot) => slot.e - slot.s >= duration);
  const start = available?.s ?? Math.min(1440 - duration, Math.max(earliest, hm(P.work_hours?.start || "09:00")));
  return [fmtHM(start), fmtHM(start + duration)];
}

let weekScheduleSaving = false;

function openWeekSchedule(date, { id, source } = {}) {
  if (!EDIT || weekScheduleSaving || document.querySelector(".week-schedule-dialog")) return;
  const options = TASKS.filter((task) => isActive(task) && !["paused", "dropped"].includes(task.project.status)).sort(sortTasks);
  const title = tr(source ? "作業枠を移動" : "作業枠を追加");
  if (!source && !options.length) { toast(tr("予定に入れられるタスクがありません"), "warn"); return; }
  const dlg = document.createElement("dialog");
  dlg.className = "ask week-schedule-dialog";
  dlg.setAttribute("aria-label", title);
  dlg.innerHTML = `<form>
    <h3>${title}</h3>
    ${source ? `<div>${esc(planTitle(splitKind(source.title)[1]))}</div>` :
      `<label>${tr("タスク")}<select name="id" aria-label="${tr("タスク")}" required><option value="">${tr("タスクを選ぶ")}</option>
        ${options.map((task) => `<option value="${esc(task.id)}">${esc(task.id)} ${esc(task.title)}</option>`).join("")}
      </select></label>`}
    <label>${tr("日付")}<input type="date" name="date" min="${iso(TODAY)}" value="${esc(date)}" required></label>
    <div class="row2">
      <label>${tr("開始")}<input name="start" placeholder="09:00" pattern="[0-9]{2}:[0-9]{2}" required></label>
      <label>${tr("終了")}<input name="end" placeholder="10:00" pattern="[0-9]{2}:[0-9]{2}" required></label>
    </div>
    <p class="err" role="alert" hidden></p>
    ${askActions(tr(source ? "移動" : "追加"))}
  </form>`;
  const form = dlg.querySelector("form"), f = form.elements;
  const error = dlg.querySelector(".err");
  if (f.id && id) f.id.value = id;
  function suggestTimes() {
    if (f.date.value) [f.start.value, f.end.value] = weekScheduleTimes(f.date.value, BY_ID[f.id.value]);
  }
  if (source) [f.start.value, f.end.value] = [source.start.padStart(5, "0"), source.end.padStart(5, "0")];
  else {
    suggestTimes();
    f.date.addEventListener("change", suggestTimes);
    f.id.addEventListener("change", suggestTimes);
  }
  dlg.addEventListener("cancel", (e) => { if (weekScheduleSaving) e.preventDefault(); });
  dlg.addEventListener("close", () => dlg.remove());
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (weekScheduleSaving) return;
    if (e.submitter?.value === "cancel") { dlg.close(); return; }
    const { date, start, end, id: selected } = Object.fromEntries(new FormData(form));
    if (start >= end) {
      error.textContent = tr("終了は開始より後にしてください");
      error.hidden = false;
      return;
    }
    weekScheduleSaving = true;
    error.hidden = true;
    for (const field of f) field.disabled = true;
    let result;
    try {
      result = await api("/api/daily", { action: "week_schedule", date, start, end, ...(source ? { source } : { id: selected }) });
    } catch (err) {
      error.textContent = tr("保存できませんでした: {0}", { 0: tr(err.message) });
      error.hidden = false;
      for (const field of f) field.disabled = false;
      return;
    } finally {
      weekScheduleSaving = false;
    }
    dlg.close();
    apply(result.data, false);
    const undo = result.result.undo;
    if (undo) toast(tr("時間割を更新しました"), "ok", { label: tr("元に戻す"), run: () => undoChange(undo) });
    else toast(tr("変更はありません"));
  });
  document.body.appendChild(dlg);
  dlg.showModal();
  (source ? f.date : f.id).focus();
}

function weekBlockSource(button) {
  const date = button.closest("[data-week-date]").dataset.weekDate;
  return { date, ...D.daily[date].blocks[+button.dataset.weekBlock] };
}

let weekDrag = null;
let weekDropTarget = null;

function clearWeekDrag() {
  weekDrag = null;
  weekDropTarget?.classList.remove("week-drop-target");
  weekDropTarget = null;
}

document.addEventListener("click", (e) => {
  const button = e.target.closest?.("[data-week-add], [data-week-block]");
  if (!button) return;
  const day = button.closest("[data-week-date]").dataset.weekDate;
  openWeekSchedule(day, button.hasAttribute("data-week-block") ? { source: weekBlockSource(button) } : {});
});
document.addEventListener("dragstart", (e) => {
  const block = e.target.closest?.("[data-week-block]");
  const task = e.target.closest?.(".week-task-source");
  if (!EDIT || !e.dataTransfer || !(block || task)) return;
  weekDrag = block ? { source: weekBlockSource(block) } : { id: task.dataset.task };
  e.dataTransfer.effectAllowed = block ? "move" : "copy";
  e.dataTransfer.setData("text/plain", block ? weekDrag.source.title : weekDrag.id);
});
document.addEventListener("dragover", (e) => {
  if (!weekDrag) return;
  const target = e.target.closest?.("[data-week-drop]");
  if (target !== weekDropTarget) {
    weekDropTarget?.classList.remove("week-drop-target");
    weekDropTarget = target;
    weekDropTarget?.classList.add("week-drop-target");
  }
  if (!target) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = weekDrag.source ? "move" : "copy";
});
document.addEventListener("drop", (e) => {
  const target = e.target.closest?.("[data-week-drop]");
  if (!target || !weekDrag) return;
  e.preventDefault();
  const contents = weekDrag;
  clearWeekDrag();
  openWeekSchedule(target.dataset.weekDate, contents);
});
document.addEventListener("dragend", clearWeekDrag);
