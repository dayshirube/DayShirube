/* Bridge — 今週
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

let weekWeekendSaving = false;

// ================= ビュー: 今週 =================
function viewWeek() {
  const start = weekStart(addDays(TODAY, state.weekOffset * 7)), next = addDays(start, 7);
  const showWeekends = D.ui?.week_show_weekends === true;
  const days = Array.from({ length: showWeekends ? 7 : 5 }, (_, i) => addDays(start, showWeekends ? i : i + 1));
  const firstDay = days[0], lastDay = days[days.length - 1];
  const canSchedule = EDIT && lastDay >= TODAY;
  const ts = active();
  const label = state.weekOffset === 0 ? tr("今週") : state.weekOffset === 1 ? tr("来週") : state.weekOffset === -1 ? tr("先週") : tr("{0} の週", { 0: md_(firstDay) });
  const googleCalendar = googleCalendarRange(firstDay, addDays(lastDay, 1));
  const icsCalendar = icsCalendarRange(firstDay, addDays(lastDay, 1));
  const inWeek = ts.filter((t) => t.dueD && t.dueD >= start && t.dueD < next);
  const overdue = state.weekOffset === 0 ? ts.filter((t) => t.dueD && t.dueD < start) : [];
  const wh = P.work_hours || { start: "09:00", end: "17:30" };
  const dayLen = hm(wh.end) - hm(wh.start) - (P.lunch ? hm(P.lunch.end) - hm(P.lunch.start) : 0);

  // Beside the title, so that the days start one row higher
  const tools = SERVED ? `<div class="head-tools week-tools">
    <button class="btn sm week-weekends" type="button" data-week-weekends aria-pressed="${showWeekends}"${weekWeekendSaving ? ' aria-disabled="true"' : ""}>${tr("土日を表示")}</button>
    ${googleCalendarRangeBar(googleCalendar)}
    ${icsControls(icsCalendar)}
  </div>` : "";
  return `
  ${calendarHeader("week", `<h1>${label} <span class="muted" style="font-size:calc(18px * var(--fs, 1));font-weight:500">${md_(firstDay)} – ${md_(lastDay)}</span></h1>${tools}`, `
      ${DSUI.iconButton("left", tr("前の週"), { data: { week: "-1" } })}
      <button class="btn" data-week="0">${tr("今週")}</button>
      ${DSUI.iconButton("right", tr("次の週"), { data: { week: "1" } })}
  `)}
  <div class="week${showWeekends ? " with-weekends" : ""}">
    ${days.map((d, i) => {
      const blocks = weekScheduleBlocks(d);
      const due = ts.filter((t) => same(t.dueD, d));
      const mtgMin = blocks.reduce((sum, b) => sum + (b.meeting ? hm(b.end) - hm(b.start) : 0), 0);
      const load = dayLen > 0 ? Math.min(100, Math.round((mtgMin / dayLen) * 100)) : 0;
      const hol = HOL.has(iso(d)); const office = (P.office_days || []).includes(WK[d.getDay()]);
      const weekend = d.getDay() === 0 || d.getDay() === 6;
      return `<div class="day-col reveal ${same(d, TODAY) ? "is-today" : ""} ${hol ? "is-holiday" : ""} ${weekend ? "is-weekend" : ""}" style="--i:${i}" data-week-date="${iso(d)}"${EDIT && d >= TODAY ? " data-week-drop" : ""}>
        <div class="day-head"><div title="${esc(holidayName(d))}"><span class="dnum ${dayTone(d)}">${d.getDate()}</span> <span class="dwk ${dayTone(d)}">${uiLanguage === "ja" ? WD[d.getDay()] + "曜" : uiWeekday(d)}</span></div>
          <span class="muted" title="${office ? tr("出社日") : tr("在宅")}">${hol ? `<span class="cal-hol" title="${esc(holLabel(d).title)}">${holLabel(d).long}</span>` : office ? I.building : ""}</span></div>
        ${hol || weekend ? "" : `<div title="${tr("会議 {0}分 / 稼働 {1}分", { 0: mtgMin, 1: dayLen })}"><div class="day-sec">${tr("会議 {0}h · {1}%", { 0: Math.round(mtgMin / 6) / 10, 1: load })}</div><div class="day-load"><i style="width:${load}%"></i></div></div>`}
        ${weekScheduleRows(d, blocks)}
        ${googleCalendarEvents(googleCalendar, d).length ? `<div class="day-sec">${tr("Google カレンダー")}</div>${googleCalendarRows(googleCalendar, d, true)}` : ""}
        ${icsCalendarEvents(icsCalendar, d).length ? `<div class="day-sec">${tr("購読カレンダー")}</div>${icsCalendarRows(icsCalendar, d)}` : ""}
        ${secretsDue(d).length ? `<div class="day-sec">${tr("トークンの有効期限")}</div>${secretDueRows(d)}` : ""}
        ${due.length ? `<div class="day-sec">${tr("期限")}</div>${taskList(due, { compact: true, weekDrag: canSchedule })}` : ""}
      </div>`;
    }).join("")}
  </div>
  ${state.weekOffset === 0 ? `<div style="margin-top:20px">${capPanel(true, 6)}</div>` : ""}
  <div class="grid-2" style="margin-top:20px">
    <section class="panel reveal" style="--i:6"><div class="panel-head"><h2>${tr("{0}この週に期限", { 0: I.flame })} <span class="count">${inWeek.length}</span></h2></div>${taskList(inWeek, { empty: tr("この週に期限のタスクはありません"), weekDrag: canSchedule })}</section>
    <section class="panel reveal" style="--i:7"><div class="panel-head"><h2>${overdue.length ? I.alert + tr("期限超過") : I.play + tr("進行中（期限なし・先の期限）")} <span class="count">${(overdue.length ? overdue : ts.filter((t) => t.status === "doing" && !inWeek.includes(t))).length}</span></h2></div>
      ${taskList(overdue.length ? overdue : ts.filter((t) => t.status === "doing" && !inWeek.includes(t)), { weekDrag: canSchedule })}</section>
  </div>`;
}

document.addEventListener("click", async (event) => {
  const button = event.target.closest?.("[data-week-weekends]");
  if (!button || weekWeekendSaving) return;
  weekWeekendSaving = true;
  button.setAttribute("aria-disabled", "true");
  try {
    const ui = await api("/api/ui", { week_show_weekends: button.getAttribute("aria-pressed") !== "true" });
    D.ui = { ...(D.ui || {}), week_show_weekends: ui.week_show_weekends };
  } catch (error) {
    toast(tr("土日の表示設定を保存できませんでした。{0}", { 0: error.message }), "err");
  } finally {
    weekWeekendSaving = false;
    if (route() === "week") {
      const focused = document.activeElement?.matches("[data-week-weekends]");
      render(false);
      if (focused) $("[data-week-weekends]")?.focus({ preventScroll: true });
    }
  }
});

packSub({ route: "week", render: viewWeek });
