/* Bridge — メンバー: 人ごとの接点（いつ何があったか）と、カードに出す今の状態
 * 接点の元: 過去の会議・予定（題・報告先・出席者に名前）、タスクの log（名前・別名が出た行、その人と一緒・待ち・提出のタスクの行）、待ち始め・催促、people.yaml の last_contact。
 * 画面を開くたびにブラウザで作る（保存しない）。③ の時間の流れもここを使う。 */
"use strict";

let CONTACT_CACHE = null;
const namesOf = (x) => [x.key, ...[].concat(x.aliases || []).map(String)].filter((n) => n && n.length >= 2);
const taskHas = (t, x) => [...[].concat(t.people || []), ...[].concat(t.deliver_to || [])].some((n) => pkey(n) === x.key) || String(t.waiting_for || "").includes(x.key);

function contactIndex() {
  if (CONTACT_CACHE && CONTACT_CACHE.d === D) return CONTACT_CACHE.m;
  const m = new Map(PEOPLE.map((x) => [x.key, []]));
  for (const x of PEOPLE) {
    const ev = m.get(x.key); const names = namesOf(x);
    for (const t of TASKS) {
      const linked = taskHas(t, x);
      for (const l of t.log || []) {
        const note = String(l.note || "");
        if (l.date && (linked || names.some((n) => note.includes(n)))) ev.push({ d: pd(l.date), kind: "log", text: note, task: t });
      }
      if (linked && t.waiting_since) ev.push({ d: pd(t.waiting_since), kind: "wait", text: tr("{0} を依頼（待ち始め）", { 0: t.title }), task: t });
      if (linked && t.last_nudged) ev.push({ d: pd(t.last_nudged), kind: "nudge", text: tr("{0} を催促", { 0: t.title }), task: t });
    }
    for (let k = 1; k <= 400; k++) {   // 過去の会議・予定（題・報告先・出席者に名前があるもの）
      const d = addDays(TODAY, -k);
      for (const mt of meetingsFor(d)) if (meetsWith(mt, x)) ev.push({ d, kind: "meet", text: mt.title });
    }
    if (x.last_contact) ev.push({ d: pd(x.last_contact), kind: "manual", text: tr("接点（手で記録）") });
  }
  for (const ev of m.values()) ev.sort((a, b) => b.d - a.d);
  CONTACT_CACHE = { d: D, m };
  return m;
}
const contactsOf = (x) => (contactIndex().get(x.key) || []).filter((e) => e.d && !isNaN(e.d));
const lastContact = (x) => contactsOf(x).find((e) => e.d <= TODAY)?.d || null;

// 会議・予定にその人が出るか: 報告先・出席者・題に名前（別名も）があるもの
const meetsWith = (m, x) => !m.off && ([...[].concat(m.report_to || []), ...[].concat(m.attendees || [])].some((n) => pkey(n) === x.key) || namesOf(x).some((n) => String(m.title || "").includes(n)));
// 次に会う日: 30日先まで
function nextMeet(x) {
  for (let k = 0; k <= 30; k++) {
    const d = addDays(TODAY, k);
    const m = meetingsFor(d).find((m) => meetsWith(m, x));
    if (m) return { d, m };
  }
  return null;
}
const contactAgo = (d) => { if (!d) return tr("記録なし"); const n = Math.round((TODAY - d) / 864e5);
  return n <= 0 ? tr("今日") : n < 7 ? tr("{0}日前", { 0: n }) : n < 60 ? tr("{0}週間前", { 0: Math.floor(n / 7) }) : n < 365 ? tr("{0}か月前", { 0: Math.floor(n / 30) }) : tr("1年以上前"); };
const isFaded = (x) => { const d = lastContact(x); return !!d && (TODAY - d) / 864e5 >= (P.people_fade_days || 365); };

// 今の状態: 待ち（相手の番）・渡す（自分の番）・一緒の作業の件数と、関わる大枠
function personState(x) {
  const act = TASKS.filter((t) => isActive(t) && taskHas(t, x));
  const waits = act.filter((t) => t.status === "waiting");
  const gives = act.filter((t) => [].concat(t.deliver_to || []).some((n) => pkey(n) === x.key));
  const withs = act.filter((t) => !waits.includes(t) && !gives.includes(t));
  const projs = [...new Set([...PROJECTS.filter((p) => p.status !== "done" && ([...(p.members || []), ...(p.report_to || [])].some((n) => pkey(n) === x.key))), ...act.map((t) => t.project)])];
  return { waits, gives, withs, projs };
}

// ③ 時間の流れ（人の引き出し）: 先の予定（次に会う・渡す期限）＋タスクの接点＋議事録・メモ・日々の計画（/api/person）
const PT_KIND = { plan: ["予定", "#c92a2a"], meet: ["会議・予定", "#e8590c"], give: ["渡す", "#c92a2a"], nudge: ["催促", "#f08c00"], log: ["作業の記録", "#3b5bdb"], wait: ["待ち始め", "#868e96"],
  manual: ["接点", "#868e96"], minutes: ["議事録", "#2f9e44"], memo: ["メモ", "#2f9e44"], daily: ["日々の計画", "#7c5cbf"] };
const PT_DAYS = 90;
function personFuture(x) {
  const out = []; const nm = nextMeet(x);
  if (nm) out.push({ d: nm.d, kind: "plan", text: nm.m.title });
  for (const t of personState(x).gives) if (t.dueD && t.dueD >= TODAY) out.push({ d: t.dueD, kind: "give", text: t.title, task: t });
  return out;
}
function ptRow(e) {
  const [label, color] = PT_KIND[e.kind] || ["", "#868e96"];
  const attr = e.task ? `data-sa-task="${esc(e.task.id)}"` : e.memo ? `data-sa-memo="${esc(e.memo)}"` : e.path ? `data-sa-doc="${esc(e.path)}"` : e.kind === "daily" ? `data-sa-day="${esc(iso(e.d))}"` : "";
  return `<li style="--pc:${color}"${e.d > TODAY ? ' class="pt-future"' : ""}>${attr ? `<button class="sa-row pt-row" ${attr}>` : `<div class="pt-row">`}
    <small>${mdw(e.d)}${e.d > TODAY ? `（${tr("予定")}）` : ""} ・ ${tr(label)}${e.task ? ` ・ ${esc(e.task.id)}` : ""}</small><span>${esc(e.title || e.text || "")}</span>${e.snippet ? `<em>${esc(e.snippet)}</em>` : ""}
    ${attr ? "</button>" : "</div>"}</li>`;
}
function personTimelineHtml(x, remote = []) {
  const from = addDays(TODAY, -PT_DAYS);
  const evs = [...personFuture(x), ...contactsOf(x).filter((e) => e.d >= from), ...remote.map((r) => ({ ...r, d: pd(r.date) })).filter((e) => e.d && e.d >= from)]
    .sort((a, b) => b.d - a.d);
  // 同じ日の同じタスクの記録は1つにまとめる
  const seen = new Set(); const xs = evs.filter((e) => { const k = `${iso(e.d)}|${e.kind}|${e.task?.id || e.path || e.memo || e.text}`; if (seen.has(k)) return false; seen.add(k); return true; });
  return xs.length ? `<ol class="log pt-log">${xs.slice(0, 40).map(ptRow).join("")}</ol>${xs.length > 40 ? `<div class="sub">${tr("ほか {0}件", { 0: xs.length - 40 })}</div>` : ""}`
    : `<div class="empty">${tr("直近{0}日の接点はありません。タスクの記録や議事録に名前が出ると、ここに並びます", { 0: PT_DAYS })}</div>`;
}
async function loadPersonTimeline(x) {
  if (!SERVED) return;
  try {
    const q = namesOf(x).map((n) => "name=" + encodeURIComponent(n)).join("&");
    const j = await apiGet("/api/person?" + q);
    const box = $("#drawerBody [data-pt]"); if (box && box.dataset.pt === x.key) box.innerHTML = personTimelineHtml(x, j.items || []);
  } catch { /* 議事録が読めなくても、タスクからの流れは出したまま */ }
}
