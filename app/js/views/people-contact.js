/* Bridge — people: when you were last in touch with each person, and where things stand.
 * A contact is a meeting, a nudge you sent, or a talk you recorded (contacts.yaml, last_contact).
 * Work logged on a shared task is not a contact: it goes to relatedWork(). Built in the browser each time, never saved. */
"use strict";

let CONTACT_CACHE = null;
const namesOf = (x) => [x.key, ...[].concat(x.aliases || []).map(String)].filter((n) => n && n.length >= 2);
const taskHas = (t, x) => [...[].concat(t.people || []), ...[].concat(t.deliver_to || [])].some((n) => pkey(n) === x.key) || String(t.waiting_for || "").includes(x.key);

const TALK_KINDS = { meet: "会った", call: "電話", message: "メッセージ", other: "その他" };

function contactIndex() {
  if (CONTACT_CACHE && CONTACT_CACHE.d === D) return CONTACT_CACHE.m;
  const m = new Map(PEOPLE.map((x) => [x.key, []]));
  for (const r of D.contacts || []) for (const n of [].concat(r.who || [])) {
    m.get(pkey(n))?.push({ d: pd(r.date), kind: "talk", how: r.kind, text: r.note || tr(TALK_KINDS[r.kind] || "その他"), note: r.note || "", id: r.id });
  }
  for (const x of PEOPLE) {
    const ev = m.get(x.key);
    for (const t of TASKS) if (t.last_nudged && String(t.waiting_for || "").includes(x.key)) ev.push({ d: pd(t.last_nudged), kind: "nudge", text: tr("{0} を催促", { 0: t.title }), task: t });
    if (x.last_contact) ev.push({ d: pd(x.last_contact), kind: "manual", text: tr("接点（手で記録）") });
  }
  for (let k = 0; k <= 400; k++) {   // past meetings that name the person (title, report_to, attendees)
    const d = addDays(TODAY, -k);
    for (const mt of meetingsFor(d)) if (k || mt.e <= nowMin()) for (const x of PEOPLE) if (meetsWith(mt, x)) m.get(x.key).push({ d, kind: "meet", text: mt.title });
  }
  for (const ev of m.values()) ev.sort((a, b) => b.d - a.d);
  CONTACT_CACHE = { d: D, m };
  return m;
}
// Work around a person: log lines of the tasks shared with them, and lines that mention them
function relatedWork(x) {
  const names = namesOf(x), out = [];
  for (const t of TASKS) {
    const linked = taskHas(t, x);
    for (const l of t.log || []) {
      const note = String(l.note || "");
      if (l.date && (linked || names.some((n) => note.includes(n)))) out.push({ d: pd(l.date), kind: "log", text: note, task: t });
    }
    if (linked && t.waiting_since) out.push({ d: pd(t.waiting_since), kind: "wait", text: tr("{0} を依頼（待ち始め）", { 0: t.title }), task: t });
  }
  return out.filter((e) => e.d && !isNaN(e.d)).sort((a, b) => b.d - a.d);
}
const contactsOf = (x) => (contactIndex().get(x.key) || []).filter((e) => e.d && !isNaN(e.d));
const lastContact = (x) => contactsOf(x).find((e) => e.d <= TODAY)?.d || null;

// 会議・予定にその人が出るか: 報告先・出席者・題に名前（別名も）があるもの
const meetsWith = (m, x) => !m.off && ([...[].concat(m.report_to || []), ...[].concat(m.attendees || [])].some((n) => pkey(n) === x.key) || namesOf(x).some((n) => String(m.title || "").includes(n)));
// 次に会う日: 30日先まで
function nextMeet(x) {
  for (let k = 0; k <= 30; k++) {
    const d = addDays(TODAY, k);
    const m = meetingsFor(d).find((m) => meetsWith(m, x) && (k || m.e > nowMin()));
    if (m) return { d, m };
  }
  return null;
}
const contactAgo = (d) => { if (!d) return tr("記録なし"); const n = Math.round((TODAY - d) / 864e5);
  return n <= 0 ? tr("今日") : n < 7 ? tr("{0}日前", { 0: n }) : n < 60 ? tr("{0}週間前", { 0: Math.floor(n / 7) }) : n < 365 ? tr("{0}か月前", { 0: Math.floor(n / 30) }) : tr("1年以上前"); };
const isFaded = (x) => { const d = lastContact(x); return !!d && (TODAY - d) / 864e5 >= (P.people_fade_days || 365); };

// Soonest meeting first, then the most recent contact; people you lost touch with stay last
const bySoon = (xs, summaries) => { const at = new Map(xs.map((x) => [x, (summaries ? summaries.get(x).nm : nextMeet(x))?.d])); return byRecent(xs).sort((a, b) => (at.get(a) || 9e15) - (at.get(b) || 9e15)); };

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
const PT_KIND = { talk: ["話した", "#e8590c"], plan: ["予定", "#c92a2a"], meet: ["会議・予定", "#e8590c"], give: ["渡す", "#c92a2a"], nudge: ["催促", "#f08c00"], log: ["作業の記録", "#3b5bdb"], wait: ["待ち始め", "#868e96"],
  manual: ["接点", "#868e96"], minutes: ["議事録", "#2f9e44"], memo: ["メモ", "#2f9e44"], daily: ["日々の計画", "#7c5cbf"] };
const PT_DAYS = 90, PT_MAX = 30;
const PT_WORK = new Set(["memo", "daily"]);   // mentions, not contacts: shown with the related work
function personFuture(x) {
  const out = []; const nm = nextMeet(x);
  if (nm) out.push({ d: nm.d, kind: "plan", text: nm.m.title });
  for (const t of personState(x).gives) if (t.dueD && t.dueD >= TODAY) out.push({ d: t.dueD, kind: "give", text: t.title, task: t });
  return out;
}
function ptRow(e) {
  const [name, color] = PT_KIND[e.kind] || ["", "#868e96"], label = e.kind === "talk" ? TALK_KINDS[e.how] || name : name;
  const attr = e.task ? `data-sa-task="${esc(e.task.id)}"` : e.memo ? `data-sa-memo="${esc(e.memo)}"` : e.path ? `data-sa-doc="${esc(e.path)}"` : e.kind === "daily" ? `data-sa-day="${esc(iso(e.d))}"` : "";
  return `<li style="--pc:${color}"${e.d > TODAY ? ' class="pt-future"' : ""}>${attr ? `<button class="sa-row pt-row" ${attr}>` : `<div class="pt-row">`}
    <small>${mdw(e.d)}${e.d > TODAY ? `（${tr("予定")}）` : ""} ・ ${tr(label)}${e.task ? ` ・ ${esc(e.task.id)}` : ""}</small><span>${esc(e.title || e.text || "")}</span>${e.snippet ? `<em>${esc(e.snippet)}</em>` : ""}
    ${attr ? "</button>" : "</div>"}${e.kind === "talk" && SERVED && e.id ? `<button type="button" class="btn sm ghost pt-del" data-ppl-untalk="${esc(e.id)}" aria-label="${tr("この記録を取り消す")}" title="${tr("この記録を取り消す")}">${I.trash}</button>` : ""}</li>`;
}
const remoteEvents = (remote) => remote.map((r) => ({ ...r, d: pd(r.date) })).filter((e) => e.d);
function timelineList(evs, empty) {
  const from = addDays(TODAY, -PT_DAYS), seen = new Set();
  const xs = evs.filter((e) => e.d >= from).sort((a, b) => b.d - a.d)
    .filter((e) => { const k = `${iso(e.d)}|${e.kind}|${e.id || e.task?.id || e.path || e.memo || e.text}`; if (seen.has(k)) return false; seen.add(k); return true; });   // one row per task and day
  return xs.length ? `<ol class="log pt-log">${xs.slice(0, PT_MAX).map(ptRow).join("")}</ol>${xs.length > PT_MAX ? `<div class="sub">${tr("ほか {0}件", { 0: xs.length - PT_MAX })}</div>` : ""}` : `<div class="ds-empty-line">${empty}</div>`;
}
const personTimelineHtml = (x, remote = []) => timelineList([...personFuture(x), ...contactsOf(x), ...remoteEvents(remote).filter((e) => !PT_WORK.has(e.kind))], tr("直近{0}日のやりとりはまだありません", { 0: PT_DAYS }));
const personWorkHtml = (x, remote = []) => timelineList([...relatedWork(x), ...remoteEvents(remote).filter((e) => PT_WORK.has(e.kind))], tr("関係する作業はまだありません"));

// Existing task state remains authoritative, even if several minutes mention it.
function followupTasks(x, linked) {
  const st = personState(x), out = [];
  for (const t of st.waits) { const w = waitInfo(t); out.push(psTask(t, `<b>${tr("聞く")}</b>${esc(t.waiting_for || t.title)}`, w?.days != null ? tr("{0}日待ち", { 0: w.days }) : "", w?.nudge ? "is-hot" : "")); }
  for (const t of st.gives.filter((t) => !st.waits.includes(t))) out.push(psTask(t, `<b>${tr("渡す")}</b>${esc(t.title)}`, t.dueD ? md_(t.dueD) : "", t.dueD && t.dueD < TODAY ? "is-hot" : ""));
  for (const id of linked) {
    const t = BY_ID[id];
    if (t && isActive(t) && !st.waits.includes(t) && !st.gives.includes(t))
      out.push(psTask(t, esc(t.title), t.dueD ? md_(t.dueD) : esc(id)));
  }
  return out;
}

function followupPromises(x, j) {
  const tasks = followupTasks(x, j.linked || []);
  const manual = (j.followups || []).filter((r) => !r.linked && r.state === "open" && ["give", "wait"].includes(r.kind));
  return [...(tasks.length ? [psList(tasks, "pf-tasks ps-plain")] : []), ...manual.map(followupRow)];
}

function followupHistory(x, j) {
  return (j.homework || []).map((r) => {
    const data = { text: r.text, source: r.date + " · " + r.title, origin: r.origin };
    return `<div class="pf-row"><button type="button" class="sa-row ps-min-head" data-sa-doc="${esc(r.path)}">${esc(data.source)}</button>
      <div>${esc(r.text)}</div><div class="pf-actions">
      ${followupButton("track", "自分の番", { ...data, kind: "give" })}
      ${followupButton("track", "相手の番", { ...data, kind: "wait" })}
      ${followupButton("dismiss", "見送る", { ...data, kind: r.kind })}</div></div>`;
  });
}

// Ignore ambiguous names and cyclic links even in a hand-edited roster.
// A project report recipient or a job title is not a supervisor.
function peopleHierarchy() {
  const roster = new Map(), direct = new Map();
  for (const x of PEOPLE) if (x.key) roster.set(x.key, roster.has(x.key) ? null : x);
  for (const x of PEOPLE) {
    const keys = new Set(asNames(x.managers).map(pkey));
    direct.set(x, roster.get(x.key) === x ? [...keys].map(k => roster.get(k)).filter(Boolean) : []);
  }
  function reaches(person, target) {
    const stack = [person], seen = new Set();
    while (stack.length) {
      const x = stack.pop();
      if (x === target) return true;
      if (seen.has(x)) continue;
      seen.add(x);
      stack.push(...direct.get(x));
    }
    return false;
  }
  const managers = new Map(), reports = new Map(PEOPLE.map(x => [x, []]));
  for (const [person, parents] of direct) {
    const valid = parents.filter(m => !reaches(m, person));
    managers.set(person, valid);
    for (const manager of valid) reports.get(manager).push(person);
  }
  return { managers, reports, roster, reaches };
}

// Index groups rather than every pair. Even a large team costs one entry per member.
// Resolve names before filtering: hiding one of two namesakes must not resolve an ambiguity.
function peopleMapIndex() {
  const names = new Map(), byMember = new Map(PEOPLE.map(x => [x, []]));
  for (const x of PEOPLE) for (const raw of [x.name, ...x.aliases]) {
    const key = pkey(raw);
    if (key) names.set(key, names.has(key) && names.get(key) !== x ? null : x);
  }
  function group(kind, label, members, id = "") {
    const people = new Set(members.filter(Boolean));
    const record = { kind, label, people, id };
    for (const x of people) byMember.get(x).push(record);
  }
  const resolve = (...fields) => fields.flatMap(asNames).map(n => names.get(pkey(n)));
  const selected = p => !state.proj.size || state.proj.has(p.id);
  for (const t of TASKS) if (selected(t.project) && isActive(t)) {
    group("task", t.title, resolve(t.people, t.assignee, t.deliver_to), t.id);
  }
  for (const p of PROJECTS) if (selected(p) && p.status !== "done") {
    group("project", p.name || p.id, resolve(p.members, p.report_to), p.id);
  }
  // Other sources have no project attribution.
  if (state.proj.size) return byMember;
  for (const [report, managers] of peopleHierarchy().managers) for (const manager of managers) {
    const record = { kind: "manager", manager, report, people: new Set([manager, report]),
      label: manager.name + " → " + report.name };
    byMember.get(manager).unshift(record);
    byMember.get(report).unshift(record);
  }
  const teams = new Map();
  for (const x of PEOPLE) {
    const team = String(x.team || "").trim();
    if (!team) continue;
    if (!teams.has(team)) teams.set(team, []);
    teams.get(team).push(x);
  }
  for (const [team, members] of teams) group("team", team, members);
  const since = addDays(TODAY, -89);
  for (let d = TODAY; d >= since; d = addDays(d, -1)) {
    for (const m of meetingsFor(d)) {
      if (m.off || (+d === +TODAY && m.e > nowMin()) || asNames(m.attendees).length < 2) continue;
      group("meeting", [iso(d), m.title].filter(Boolean).join(" · "), resolve(m.attendees));
    }
  }
  for (const c of D.contacts || []) {
    const d = pd(c.date);
    if (d && d >= since && d <= TODAY && asNames(c.who).length > 1) {
      group("talk", iso(d) + " · " + tr(TALK_KINDS[c.kind] || "その他"), resolve(c.who));
    }
  }
  return byMember;
}

function peopleConnections(index, list, centerKey, kind) {
  const visible = new Set(list);
  const records = x => index.get(x).filter(r => !kind || r.kind === kind);
  const shared = r => {
    let n = 0;
    for (const x of r.people) if (visible.has(x) && ++n === 2) return true;
    return false;
  };
  const center = list.find(x => x.key === centerKey) || list.find(x => records(x).some(shared)) || list[0];
  const edges = new Map();
  for (const r of records(center)) for (const other of r.people) {
    if (other === center || !visible.has(other)) continue;
    if (!edges.has(other)) edges.set(other, { other, reasons: [] });
    edges.get(other).reasons.push(r);
  }
  const links = [...edges.values()].sort((a, b) => b.reasons.length - a.reasons.length || a.other.name.localeCompare(b.other.name));
  return { center, links };
}
