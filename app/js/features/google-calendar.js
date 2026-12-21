/* Google カレンダーの予定を、表示している期間だけ読み込む。 */
"use strict";

const GCAL = new Map();
const GOOGLE_CALENDAR_TTL = 5 * 60 * 1000;   // この間は取り直さない。過ぎても、取り直す間は前の予定を出し続ける
const GCAL_STORE = "bridge.gcal";   // 画面を開き直しても前回の予定をすぐ出せるよう、期間ごとに localStorage にも残す
const gcalLoad = () => { try { return JSON.parse(localStorage.getItem(GCAL_STORE)) || {}; } catch { return {}; } };
function gcalSave(range) {
  try {
    const all = gcalLoad(); all[range.key] = { data: range.data, fetched: range.fetched };
    const keys = Object.keys(all).sort((a, b) => all[b].fetched - all[a].fetched).slice(0, 12);
    localStorage.setItem(GCAL_STORE, JSON.stringify(Object.fromEntries(keys.map((k) => [k, all[k]]))));
  } catch {}
}

function googleCalendarRange(first, stop) {
  if (!SERVED) return null;
  const key = new URLSearchParams({
    start: iso(first), end: iso(stop), tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }).toString();
  let range = GCAL.get(key);
  if (!range) {
    if (GCAL.size >= 20) GCAL.delete(GCAL.keys().next().value);
    const saved = gcalLoad()[key];
    range = { data: saved?.data || null, fetched: saved?.fetched || 0, pending: false, key };
    GCAL.set(key, range);
  }
  if (!range.pending && Date.now() - range.fetched >= GOOGLE_CALENDAR_TTL) {
    fetchGoogleCalendar(range);
  }
  return range;
}

async function fetchGoogleCalendar(range) {
  if (range.pending) return;
  range.pending = true;
  try {
    range.data = await apiGet("/api/google-calendar?" + range.key);
    range.fetched = Date.now();
    if (!range.data?.errors?.length) gcalSave(range);   // 失敗した結果は残さない
  } catch {
    range.data = { configured: true, days: range.data?.days, errors: [tr("予定を取得できませんでした")] };
  } finally {
    range.fetched = Date.now();
    range.pending = false;
    if (route() === "today" && $("#personal-time-body")) updatePersonalTime();
    else if (["today", "week", "calendar"].includes(route())) render(false);
  }
}

async function pushGoogleCalendar(button) {
  button.disabled = true;
  try {
    const r = await api("/api/google-calendar/push", { day: button.dataset.gcalPush });
    toast(r.error || "Google カレンダー " + r.text, r.error ? "err" : "ok");
  } catch (e) { toast(tr("書き出せませんでした: {error}", { error: e.message }), "err"); }
  button.disabled = false;
}

function googleCalendarEvents(range, day) {
  return range?.data?.days?.[iso(day)] || [];
}

function googleCalendarRefresh(range) {
  return `<button class="btn sm" type="button" data-google-calendar-refresh="${esc(range.key)}" ${range.pending ? "disabled" : ""}>${I.refresh}${range.pending ? tr("取得中…") : tr("予定を取り直す")}</button>`;
}

function googleCalendarNotice(range) {
  return (range?.data?.errors || []).map((e) => `<div class="sub">${esc(e)}</div>`).join("");
}

function googleCalendarRows(range, day, compact = false) {
  return googleCalendarEvents(range, day).map((event) => {
    const time = event.start ? (compact ? event.start : `${event.start}–${event.end}`) : tr("終日");
    const title = esc(event.title);
    return `<button type="button" class="mtg gcal-event" title="${title}"
      data-gcal-event="${esc(event.key)}" data-gcal-range="${esc(range.key)}" data-gcal-day="${iso(day)}">
      <b>${esc(time)}</b><span>${title}</span></button>`;
  }).join("");
}

function googleCalendarDayPanel(range, day) {
  if (!range?.data?.configured) return "";
  const push = D.daily?.[iso(day)]?.blocks?.length
    ? `<button class="btn sm" type="button" data-gcal-push="${iso(day)}" data-gcal-range="${esc(range.key)}" data-tip="${tr("この日の時間割の枠を Google カレンダーに書き出す（会議・空き・昼休みは除く。DayShirube が書いた予定だけを作り直す）")}">${tr("時間割を書き出す")}</button>` : "";
  return `<section class="panel reveal"><div class="panel-head"><h2>${tr("{0}Google カレンダー", { 0: I.cal })}</h2><span class="head-tools">${push}${googleCalendarRefresh(range)}</span></div>
    ${googleCalendarNotice(range)}
    ${googleCalendarRows(range, day) || (range.data.errors?.length ? "" : `<div class="ds-empty-line">${tr("予定はありません")}</div>`)}</section>`;
}

function googleCalendarRangeBar(range) {
  if (!range?.data?.configured) return "";
  return `<div class="head-tools gcal-range"><span class="sub">${tr("Google カレンダー")}</span>${googleCalendarRefresh(range)}${googleCalendarNotice(range)}</div>`;
}

document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  const eventButton = e.target.closest("[data-gcal-event]");
  if (eventButton) {
    const d = eventButton.dataset;
    const event = GCAL.get(d.gcalRange)?.data?.days?.[d.gcalDay]?.find((item) => item.key === d.gcalEvent);
    if (event) openGoogleCalendarEvent(event, d.gcalDay);
    return;
  }
  const pushButton = e.target.closest("[data-gcal-push]");
  if (pushButton) { pushGoogleCalendar(pushButton); return; }
  const button = e.target.closest("[data-google-calendar-refresh]");
  const range = button && GCAL.get(button.dataset.googleCalendarRefresh);
  if (!range) return;
  fetchGoogleCalendar(range);
  render(false);
});
