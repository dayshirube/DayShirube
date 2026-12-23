/* 日付の詳細は「今日」や日付への直接リンクからも開く。 */
"use strict";

let monthGoogleCalendar = null;
function openDay(dstr) {
  const d = pd(dstr); const all = meetingsFor(d), mts = all.filter((m) => !m.off), leaves = all.filter((m) => m.off);   // 休み（有給など）は会議と分ける
  const due = TASKS.filter((t) => same(t.dueD, d) && t.status !== "dropped" && matches(t)).sort(sortTasks);
  const plan = D.daily?.[dstr];
  const googleEvents = googleCalendarEvents(monthGoogleCalendar, d);
  const subscribed = icsCalendarEvents(monthIcsCalendar, d);
  openDrawer(`
    <div class="eyebrow">${d.getFullYear()}${uiLanguage === "ja" ? "年" : ""}</div>
    <h2 class="d-title">${uiDayTitle(d)}${HOL.has(dstr) ? ` <span class="badge over">${tr("祝日・休暇")}</span>` : ""}</h2>
    ${viewable(d) ? `<div style="margin:8px 0 4px"><button class="btn sm" data-vday-open="${dstr}">${I.clock}${personalToday() ? tr("自分時間で見る") : tr("タイムラインで見る")}</button></div>` : ""}
    ${plan?.goals?.length ? `<div class="d-sec"><h4>${tr("{0}その日のゴール", { 0: I.target })}</h4><ul class="d-list">${plan.goals.map((g) => `<li>${md(g)}</li>`).join("")}</ul></div>` : ""}
    ${subscribed.length ? `<div class="d-sec"><h4>${I.cal}${tr("購読カレンダー")}</h4>${icsCalendarRows(monthIcsCalendar, d)}</div>` : ""}
    ${secretsDue(d).length ? `<div class="d-sec"><h4>${I.key}${tr("トークンの有効期限")}</h4>${secretDueRows(d)}</div>` : ""}
    ${googleEvents.length ? `<div class="d-sec"><h4>${tr("{0}Google カレンダー", { 0: I.cal })}</h4>${googleCalendarRows(monthGoogleCalendar, d)}</div>` : ""}
    ${leaves.length ? `<div class="d-sec"><h4>${I.moon}${tr("休み")}</h4>${leaves.map((m) => `<div class="mtg leave" style="margin-bottom:6px"><b>${m.s <= 0 && m.e >= 1440 ? tr("終日") : `${fmtHM(m.s)}–${fmtHM(m.e)}`}</b><span>${esc(m.title)}</span></div>`).join("")}</div>` : ""}
    <div class="d-sec"><h4>${tr("{0}会議 {1}件", { 0: I.users, 1: mts.length })}</h4>${mts.length ? mts.map((m) => `<div class="mtg" style="margin-bottom:6px"><b>${fmtHM(m.s)}–${fmtHM(m.e)}</b><span>${esc(m.title)}</span></div>${(m.links || []).length ? `<div class="links" style="margin:0 0 8px">${m.links.map(linkChip).join("")}</div>` : ""}`).join("") : `<div class="ds-empty-line">${tr("なし")}</div>`}</div>
    <div class="d-sec"><h4>${tr("{0}この日が期限", { 0: I.flame })}</h4>${taskList(due)}</div>
    ${plan?.review ? `<div class="d-sec"><h4>${tr("{0}棚卸", { 0: I.log })}</h4><div class="d-list" style="white-space:pre-wrap;font-size:calc(13px * var(--fs, 1));background:var(--surface-2);padding:12px;border-radius:12px">${md(plan.review)}</div></div>` : ""}
  `);
}
