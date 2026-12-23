/* Bridge — カレンダー
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= ビュー: カレンダー =================
function calendarHeader(current, title, controls) {
  return `<div class="page-head calendar-head dated">
    <div>${title}</div>
    <div class="calendar-tools">
      ${subSeg(current)}
      <div class="head-tools calendar-controls">${controls}</div>
    </div>
  </div>`;
}

function viewCalendar() {
  const m = new Date(TODAY.getFullYear(), TODAY.getMonth() + state.monthOffset, 1);
  const first = weekStart(m);
  monthGoogleCalendar = googleCalendarRange(first, addDays(first, 42));
  monthIcsCalendar = icsCalendarRange(first, addDays(first, 42));
  const ts = TASKS.filter((t) => t.dueD && t.status !== "dropped" && matches(t));
  const projDue = PROJECTS.filter((p) => p.due);
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = addDays(first, i);
    if (i === 35 && d.getMonth() !== m.getMonth()) break;   // the sixth week is shown whole or not at all
    const due = ts.filter((t) => same(t.dueD, d)).sort(sortTasks);
    const mts = meetingsFor(d).filter((m) => !m.off); const hol = HOL.has(iso(d));   // 休み（有給など）は会議に数えない
    const pd_ = projDue.filter((p) => p.due === iso(d));
    const googleEvents = googleCalendarEvents(monthGoogleCalendar, d);
    const subscribed = icsCalendarEvents(monthIcsCalendar, d);
    cells.push(`<div class="cal-cell ${d.getMonth() !== m.getMonth() ? "out" : ""} ${d.getDay() % 6 === 0 ? "weekend" : ""} ${hol ? "holiday" : ""} ${same(d, TODAY) ? "today" : ""}" data-day="${iso(d)}">
      <div class="cal-num"><b class="${dayTone(d)}" title="${esc(holidayName(d))}">${d.getDate()}</b>${hol ? `<span class="cal-hol" title="${esc(holLabel(d).title)}">${holLabel(d).short}</span>` : mts.length ? `<span class="cal-mt" title="${tr("会議 {0}件", { 0: mts.length })}">${I.users}${mts.length}</span>` : ""}</div>
      ${pd_.map((p) => `<div class="cal-chip" style="--pc:${p.color}" title="${tr("{0}（大枠の期限）", { 0: esc(p.name) })}"><span class="dot"></span><span>${esc(p.short || p.name)} 〆</span></div>`).join("")}
      ${due.slice(0, 3).map((t) => `<div class="cal-chip" style="--pc:${t.project.color};${t.status === "done" ? "opacity:.5;text-decoration:line-through" : ""}" title="${esc(t.id)} ${esc(t.title)}"><span class="dot"></span><span>${esc(t.title)}</span></div>`).join("")}
      ${secretDueChips(d)}
      ${due.length > 3 ? `<div class="cal-more">${tr("+{0}件", { 0: due.length - 3 })}</div>` : ""}
      ${googleEvents.slice(0, 2).map((e) => `<div class="cal-chip" title="${tr("{0}（Google カレンダー）", { 0: esc((e.start ? `${e.start}–${e.end} ` : (tr("終日") + " ")) + e.title) })}">${I.cal}<span>${e.start ? esc(e.start) + " " : ""}${esc(e.title)}</span></div>`).join("")}
      ${subscribed.slice(0, 2).map((event) => `<div class="cal-chip" title="${esc(event.source)}">
        ${I.cal}<span>${event.start ? esc(event.start) + " " : ""}${esc(event.title || tr("無題"))}</span></div>`).join("")}
      ${subscribed.length > 2 ? `<div class="cal-more">${tr("+{0}件", { 0: subscribed.length - 2 })}</div>` : ""}
      ${googleEvents.length > 2 ? `<div class="cal-more" title="${esc(googleEvents.slice(2).map((e) => e.title).join("、"))}">${tr("Google +{0}件", { 0: googleEvents.length - 2 })}</div>` : ""}
    </div>`);
  }
  const dir = state._calDir || 0; state._calDir = 0;
  return `
  ${calendarHeader("calendar", `
    <div class="head-tools cal-month-title">
      <h1>${uiLanguage === "ja" ? `${m.getFullYear()}年 ${m.getMonth() + 1}月` : m.toLocaleDateString(uiLocale(), { month: "long", year: "numeric" })}</h1>
      ${googleCalendarRangeBar(monthGoogleCalendar)}
      ${icsControls(monthIcsCalendar)}
    </div>`, `
      <button class="icon-btn" data-month="-1" aria-label="${tr("前の月")}">${I.left}</button>
      <button class="btn" data-month="0">${tr("今月")}</button>
      <button class="icon-btn" data-month="1" aria-label="${tr("次の月")}">${I.right}</button>
  `)}
  <section class="panel reveal" style="--i:1">
    <div class="cal-wrap ${dir < 0 ? "from-left" : ""}">
      <div class="cal">${Array.from({ length: 7 }, (_, i) => `<div class="cal-wd ${["sun", "", "", "", "", "", "sat"][i]}">${uiWeekday(addDays(first, i))}</div>`).join("")}${cells.join("")}</div>
    </div>
  </section>`;
}

packSub({ route: "calendar", render: viewCalendar });
