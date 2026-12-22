/* Bridge — スマホの画面: 今日の予定の計算（今日タブ・メモの時間帯で使う。PC の画面の base.js・today.js・memo.js と同じ決まり）
 * mobile.js より先に読み込む。D・iso・hm は mobile.js のものを使う */
"use strict";

const WK = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const prof = () => D?.profile || {};
const isWorkDay = (d) => d.getDay() > 0 && d.getDay() < 6 && !(prof().holidays || []).map(String).includes(iso(d));
// その日の固定会議（毎日・曜日・隔週・単発）。休み（「休」を含む単発）は off
function meetingsFor(d) {
  const P = prof(), wk = WK[d.getDay()], work = isWorkDay(d);
  const ms = work ? [...(P.every_weekday || []), ...((P.weekly_meetings || {})[wk] || [])] : [];
  for (const b of work ? P.biweekly_meetings || [] : []) {
    const [y, m, dd] = String(b.anchor || "").split("-").map(Number); if (!y) continue;
    const a = new Date(y, m - 1, dd), diff = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - a) / 864e5);
    if ((b.weekday || WK[a.getDay()]) === wk && ((diff % 14) + 14) % 14 === 0) ms.push(b);
  }
  for (const x of P.schedule_exceptions || []) if (String(x.date).slice(0, 10) === iso(d) && x.time) ms.push({ ...x, off: /休/.test(x.title || "") });
  return ms.filter((m) => m.time).map((m) => { const [s, e] = m.time.split("-"); return { ...m, s: hm(s), e: hm(e) }; }).sort((a, b) => a.s - b.s);
}
const lunchFor = (d) => ((prof().lunch_by_weekday || {})[WK[d.getDay()]]) || prof().lunch;
// 勤務時間のうち、会議と昼休みを除いた時間（分）
function freeMinutes(d, mts) {
  if (!isWorkDay(d)) return 0;
  const wh = prof().work_hours || { start: "09:00", end: "17:30" }, L = lunchFor(d);
  const busy = mts.filter((m) => !m.off).map((m) => [m.s, m.e]); if (L) busy.push([hm(L.start), hm(L.end)]);
  busy.sort((a, b) => a[0] - b[0]);
  let cur = hm(wh.start), free = 0; const end = hm(wh.end);
  for (const [s, e] of busy) { if (s > cur) free += Math.max(0, Math.min(s, end) - cur); cur = Math.max(cur, e); }
  return free + Math.max(0, end - cur);
}
const slotKind = (title) => /🗓/.test(title) ? "meeting" : /💬/.test(title) ? "comm" : /🎯/.test(title) ? "focus" : "other";
// メモに付ける時間帯の候補: 今日の時間割 ＋ 固定会議（重複は除く）
function memoSlots(d = new Date()) {
  const day = iso(d), out = [], seen = new Set();
  const add = (time, title, task) => { const k = time + "|" + title.replace(/^\S+\s/, "").replace(/[（(].*$/, ""); if (seen.has(k)) return; seen.add(k); out.push({ date: day, time, title, kind: slotKind(title), task: task || undefined }); };
  for (const b of D?.daily?.[day]?.blocks || []) if (b.end && !/不参加|昼休み|睡眠/.test(b.title)) add(`${b.start}-${b.end}`, b.title, b.task);
  for (const m of meetingsFor(d)) if (!m.off) add(m.time, "🗓 " + m.title);
  return out.sort((a, b) => hm(a.time) - hm(b.time));
}
// 今の時間帯（会議・連絡を優先。会議が終わって15分以内もその会議）
function nowSlot() {
  const n = new Date(), now = n.getHours() * 60 + n.getMinutes(), pri = { meeting: 0, comm: 1, focus: 2, other: 3 };
  const sl = memoSlots(n).map((x) => ({ ...x, s: hm(x.time.split("-")[0]), e: hm(x.time.split("-")[1]) }));
  const hit = sl.filter((x) => x.s <= now && now < x.e).sort((a, b) => pri[a.kind] - pri[b.kind])[0]
    || sl.filter((x) => x.kind === "meeting" && x.e <= now && now - x.e <= 15).pop();
  if (!hit) return null; const { s, e, ...c } = hit; return c;
}
const slotLabel = (c) => c ? `${c.time || ""} ${planTitle(c.title || "").replace(/^(🎯|🗓|💬|📝)\s*/u, "")}`.trim() : "";
