/* Bridge — people: the sheet you open before meeting someone (the drawer), and the forms to record a talk or edit a person.
 * Order: when you meet next → what was said last time → what to talk about now → history → related work → profile.
 * The last minutes and mentions come later from /api/person, so the sheet is drawn first and filled in. */
"use strict";

const PS_TOPICS = 5;
const psList = (xs, cls = "") => `<ul class="ps-list ${cls}">${xs.join("")}</ul>`;
const psDone = (item) => item.tasks?.length && item.tasks.every((id) => BY_ID[id] && !isActive(BY_ID[id]));
const psTask = (t, what, side = "", cls = "") => `<li><button type="button" class="ps-row ${cls}" data-open-task="${esc(t.id)}"><span class="ps-what">${what}</span>${side ? `<span class="ps-side">${side}</span>` : ""}</button></li>`;

// Tasks shared with the person that moved since you last talked (two weeks when there is no contact on record)
function progressSince(x) {
  const last = lastContact(x), from = last || addDays(TODAY, -14), by = new Map();
  for (const e of relatedWork(x)) if (e.kind === "log" && e.d > from && taskHas(e.task, x)) by.set(e.task, [...(by.get(e.task) || []), e]);
  return { from, last, rows: [...by].map(([t, evs]) => ({ t, n: evs.length, d: evs[0].d })).sort((a, b) => (b.t.status === "done") - (a.t.status === "done") || b.d - a.d) };
}

function lastTalkHtml(x, last) {
  const said = contactsOf(x).find((e) => e.note), met = contactsOf(x).find((e) => e.kind === "meet");
  const part = (title, xs) => xs.length ? `<h5>${title}</h5>${psList(xs.map((i) => `<li>${esc(i.text)}</li>`), "ps-plain")}` : "";
  let html = "";
  if (said) html += `<div class="ps-said"><small>${mdw(said.d)} ・ ${tr(TALK_KINDS[said.how] || "話した")}</small><p>${esc(said.note)}</p></div>`;
  if (last) {
    const d = pd(last.date), open = (xs) => (xs || []).filter((i) => !psDone(i));
    html += `<div class="ps-min"><button type="button" class="sa-row ps-min-head" data-sa-doc="${esc(last.path)}"><small>${mdw(d)} ・ ${tr("議事録")}</small><span>${esc(last.title)}</span></button>
      ${part(tr("決まったこと"), last.decisions || [])}${part(tr("自分の宿題"), open(last.todos))}${part(tr("相手の宿題"), open(last.waits))}</div>`;
    if (met && met.d > d) html += `<p class="sub">${tr("{0} の会議の議事録はまだありません", { 0: mdw(met.d) })}</p>`;
  }
  return html ? `<h4>${I.chat}${tr("前回の話")}</h4>${html}` : "";
}

function topicsHtml(x) {
  const st = personState(x), pr = progressSince(x), out = [];
  if (!SERVED) out.push(...followupTasks(x, []));
  const moved = pr.rows.filter((r) => !st.waits.includes(r.t) && !st.gives.includes(r.t));
  for (const r of moved.slice(0, PS_TOPICS)) out.push(psTask(r.t, `<b>${r.t.status === "done" ? tr("完了") : tr("進み")}</b>${esc(r.t.title)}`, tr("記録 {0}件", { 0: r.n })));
  for (const h of x.report_for) out.push(`<li class="ps-fixed"><b>${tr("いつも")}</b>${esc(h)}</li>`);
  const reps = (D.reports || []).map((r, i) => r.to.some((n) => pkey(n) === x.key) ? repRow(r, i) : "").join("");
  if (!out.length && !reps) return "";
  return `<div class="d-sec"><h4>${I.send}${tr("今回話すこと")}${moved.length ? ` <span class="sub">${tr("進みは {0} から", { 0: mdw(pr.from) })}</span>` : ""}</h4>${out.length ? psList(out) : ""}
    ${moved.length > PS_TOPICS ? `<div class="sub">${tr("ほか {0}件", { 0: moved.length - PS_TOPICS })}</div>` : ""}${reps ? `<div class="rep-list">${reps}</div>` : ""}</div>`;
}

function profileHtml(x) {
  const mem = PROJECTS.filter((p) => [...(p.members || []), ...(p.report_to || [])].some((n) => pkey(n) === x.key));
  const facts = [[tr("自分との関係"), x.relation], [tr("チーム"), x.team], [tr("役割"), x.role], [tr("拠点"), ORGS[x.org]?.label || x.org]].filter((f) => f[1]);
  return `${facts.length ? `<div class="facts">${facts.map(([k, v]) => `<div class="fact"><small>${k}</small><div>${esc(v)}</div></div>`).join("")}</div>` : ""}
    ${x.handles.length ? `<h5>${tr("担当・していること")}</h5><ul class="d-list">${x.handles.map((h) => `<li>${esc(h)}</li>`).join("")}</ul>` : ""}
    ${mem.length ? `<h5>${tr("関わっている大枠")}</h5><div class="links">${mem.map((p) => `<span class="badge" style="--pc:${p.color}">${projTag(p)}</span>`).join("")}</div>` : ""}
    ${x.notes ? `<h5>${tr("メモ")}</h5><div class="d-wait">${esc(x.notes)}</div>` : ""}`;
}

function personReportingLines(x) {
  const { managers, reports } = peopleHierarchy();
  const row = (label, people) => !people.length ? "" : `<div class="ps-reports"><b>${tr(label)}</b>
    ${people.map(p => `<button type="button" class="btn sm" data-person="${esc(p.key)}">${esc(p.name)}</button>`).join("")}</div>`;
  return row("直属の上司", managers.get(x)) + row("直属の部下", reports.get(x));
}

function openPerson(key, keep = false) {
  const x = PERSON[key];
  if (!x) {
    openDrawer(`<h2 class="d-title">${esc(key)}</h2><div class="d-sec"><div class="ds-empty-line">${tr("まだメンバーにいません")}${SERVED ? `<p><button type="button" class="btn primary" data-ppl-add="${esc(key)}">${I.plus}${tr("メンバーを追加")}</button></p>` : ""}</div></div>`);
    return;
  }
  const nm = nextMeet(x), last = lastContact(x), ts = tasksOf(x).sort(sortTasks), sub = x.relation || x.role || x.team || "";
  const quiet = !contactsOf(x).length && !relatedWork(x).length;
  openDrawer(`
    <div class="ps-head">${avatar(x.name, "xl")}<div><h2 class="d-title">${esc(x.name)}</h2>${sub ? `<div class="sub">${esc(sub)}</div>` : ""}</div></div>
    ${personReportingLines(x)}
    <div class="ps-when">
      <div class="${nm ? "is-next" : ""}"><small>${tr("次に会う")}</small><b>${nm ? `${+nm.d === +TODAY ? tr("今日") : mdw(nm.d)}${nm.m.time ? ` ${esc(String(nm.m.time).split("-")[0])}` : ""}` : tr("予定なし")}</b>${nm ? `<span>${esc(nm.m.title)}</span>` : ""}</div>
      <div><small>${tr("最後")}</small><b>${contactAgo(last)}</b>${last ? `<span>${mdw(last)}</span>` : ""}</div>
    </div>
    ${SERVED ? `<div class="ps-acts">
      <button type="button" class="btn primary" data-ppl-prep="${esc(x.key)}">${I.spark}${tr("AI と準備する")}</button>
      <button type="button" class="btn" data-ppl-talk="${esc(x.key)}">${I.chat}${tr("話したことを残す")}</button>
      <button type="button" class="btn" data-ppl-review="${esc(x.key)}">${I.spark}${tr("AIと振り返る")}</button>
      ${iconBtn(I.edit, tr("編集"), `data-ppl-edit="${esc(x.key)}"`)}</div>` : ""}
    ${SERVED ? `<div class="d-sec" data-followups="${esc(x.key)}">${followupHeading(x)}</div>` : ""}
    <div class="d-sec ps-last" data-ps-last="${esc(x.key)}">${lastTalkHtml(x, null)}</div>
    ${topicsHtml(x)}
    <div class="d-sec"><h4>${I.clock}${tr("これまでのやりとり")}</h4><div data-pt="${esc(x.key)}">${personTimelineHtml(x)}</div></div>
    <details class="d-sec ps-more"><summary>${tr("関連する作業")}${ts.length ? ` <span class="count">${ts.length}</span>` : ""}</summary>${ts.length ? taskList(ts) : ""}<div data-pw="${esc(x.key)}">${personWorkHtml(x)}</div></details>
    <details class="d-sec ps-more" ${quiet ? "open" : ""}><summary>${tr("プロフィール")}</summary>${profileHtml(x)}</details>
  `, keep);
  loadPersonTimeline(x);
}

async function loadPersonTimeline(x) {
  if (!SERVED) return;
  try {
    const j = await apiGet("/api/person?person=" + encodeURIComponent(x.key) + "&" + namesOf(x).map((n) => "name=" + encodeURIComponent(n)).join("&"));
    const at = (attr) => [...drawer.querySelectorAll(`[${attr}]`)].find((el) => el.getAttribute(attr) === x.key);
    const pt = at("data-pt"), pw = at("data-pw"), last = at("data-ps-last");
    const panel = at("data-followups");
    if (panel) panel.innerHTML = followupPanel(x, j);
    if (pt) pt.innerHTML = personTimelineHtml(x, j.items || []);
    if (pw) pw.innerHTML = personWorkHtml(x, j.items || []);
    if (last) last.innerHTML = lastTalkHtml(x, j.last);
  } catch {
    const panel = [...drawer.querySelectorAll("[data-followups]")].find((el) => el.dataset.followups === x.key);
    if (panel) panel.innerHTML = followupPanel(x, { followupError: true });
  }
}

function prepDraft(x) {
  const nm = nextMeet(x);
  const prompt = nm ? tr("{0} の「{1}」で{2}と会います。/meeting の手順で、前回の議事録の宿題・前回からの進み・聞くことを短くまとめてください。", { 0: `${mdw(nm.d)} ${nm.m.time || ""}`.trim(), 1: nm.m.title, 2: x.name })
    : tr("近いうちに{0}と話します。前回話したことと、今回話すとよいことを短くまとめてください。", { 0: x.name });
  return prompt + "\n" + tr("メンバーの話題・約束・採用済みの記憶も確認してください。");
}

function reviewFollowups(who) {
  return tr("{0}との直近の会話記録と議事録から、次回の話題、未登録の約束、明言された希望を根拠付きでメンバーの候補にしてください。既存タスクとの重複を避け、完了や回答待ちへの変更は提案に留めてください。", { 0: who });
}

// ---------- forms ----------
function pplDialog(html, read, focus) {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog"); dlg.className = "ask";
    dlg.innerHTML = `<form method="dialog">${html}</form>`;
    document.body.appendChild(dlg);
    const f = $("form", dlg);
    f.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("input:not([type=checkbox])") && !e.isComposing) { e.preventDefault(); $("button[value=ok]", dlg).click(); } });
    f.addEventListener("click", (e) => { const b = e.target.closest("[data-talk-kind]"); if (b) segSelect(f, "data-talk-kind", b.dataset.talkKind); });
    dlg.addEventListener("close", () => { const v = dlg.returnValue === "ok" ? read(f) : null; dlg.remove(); resolve(v); });
    dlg.showModal(); f.elements[focus]?.focus();
  });
}
const talkDialog = (x) => pplDialog(`<h3>${tr("{0}と話したこと", { 0: esc(x.name) })}</h3>
  <div class="ask-field">${segBar("data-talk-kind", Object.entries(TALK_KINDS).map(([k, v]) => [k, esc(tr(v))]), "meet", { label: tr("種類") })}</div>
  <label>${tr("日付")}<input type="date" name="date" value="${iso(TODAY)}" max="${iso(TODAY)}" required></label>
  <label>${tr("話したこと")}${tr("（任意）")}<textarea name="note" rows="4" maxlength="1000" placeholder="${tr("例: 転職を考えている。来月また話す")}"></textarea></label>
  ${askActions(tr("残す"))}`,
  (f) => ({ date: f.date.value, note: f.note.value.trim(), kind: $("[data-talk-kind].on", f)?.dataset.talkKind || "meet" }), "note");

function managerChoices(x) {
  const { roster, reaches } = peopleHierarchy();
  const chosen = new Set(asNames(x?.managers).map(pkey));
  const available = [...roster.values()].filter(p => p && (!x || !reaches(p, x)));
  const labels = new Map(available.map(p => [p.key, p.name]));
  const keys = [...new Set([...chosen, ...labels.keys()])];
  if (!keys.length) return "";
  return `<fieldset class="ps-managers"><legend>${tr("直属の上司（複数可）")}</legend><div class="ps-checks">
    ${keys.map(k => `<label class="docs-check"><input type="checkbox" name="managers" value="${esc(k)}" ${chosen.has(k) ? "checked" : ""}>${esc(labels.get(k) || k + " · " + tr("要確認"))}</label>`).join("")}
  </div></fieldset>`;
}

function personDialog(x, name = "") {
  const v = x || {}, text = (k, label, ph = "") => `<label>${label}<input name="${k}" value="${esc(v[k] || "")}" placeholder="${ph}"></label>`;
  const lines = (k, label) => `<label>${label}<textarea name="${k}" rows="2">${esc((v[k] || []).join("\n"))}</textarea></label>`;
  const orgs = Object.entries(ORGS);
  return pplDialog(`<h3>${x ? tr("{0} を編集", { 0: esc(x.name) }) : tr("メンバーを追加")}</h3>
    ${x ? "" : `<label>${tr("名前")}<input name="name" value="${esc(name)}" maxlength="40" placeholder="${tr("例: 田中さん")}" required></label>`}
    ${text("relation", tr("自分との関係"), tr("例: 大学の同級生"))}
    <div class="ask-field">${tr("関わり")}<div class="ps-checks">${Object.entries(CIRCLES).map(([k, l]) => `<label class="docs-check"><input type="checkbox" name="circles" value="${k}" ${circlesOf(v).includes(k) ? "checked" : ""}>${tr(l)}</label>`).join("")}</div></div>
    <details class="ps-more" ${x ? "open" : ""}><summary>${tr("くわしく")}</summary><div class="ps-fields">
      <div class="row2">${text("team", tr("チーム"))}${text("role", tr("役割"))}</div>
      ${orgs.length ? `<label>${tr("拠点")}<select name="org"><option value=""></option>${orgs.map(([k, o]) => `<option value="${esc(k)}" ${k === v.org ? "selected" : ""}>${esc(o?.label || k)}</option>`).join("")}</select></label>` : ""}
      ${managerChoices(x)}
      ${lines("handles", tr("担当・していること（1行に1つ）"))}
      ${lines("report_for", tr("いつも話すこと（1行に1つ）"))}
      ${lines("aliases", tr("別の呼び方（1行に1つ）"))}
      <label>${tr("メモ")}<textarea name="notes" rows="2">${esc(v.notes || "")}</textarea></label></div></details>
    ${askActions(x ? tr("保存") : tr("追加"))}`,
    (f) => {
      const out = { circles: [...f.querySelectorAll("[name=circles]:checked")].map((c) => c.value) };
      for (const k of ["name", "relation", "team", "role", "org", "notes"]) if (f.elements[k]) out[k] = f.elements[k].value.trim();
      for (const k of ["handles", "report_for", "aliases"]) out[k] = f.elements[k].value.split("\n").map((l) => l.trim()).filter(Boolean);
      const inputs = [...f.querySelectorAll("[name=managers]")];
      if (inputs.some(c => c.checked !== c.defaultChecked)) out.managers = inputs.filter(c => c.checked).map(c => c.value);
      return out;
    }, x ? "relation" : "name");
}

async function pplSave(body, key, done) {
  try {
    const j = await api("/api/people", body);
    apply(j.data, false);
    const open = key || j.result.key;
    if (open && PERSON[open]) openPerson(open, drawer.classList.contains("open"));
    done?.(j.result);
  } catch (err) { toast(tr("保存できませんでした: {0}", { 0: err.message }), "err"); }
}
const pplOpenKey = () => $("#drawerBody [data-pt]")?.dataset.pt;

document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-ppl-add], [data-ppl-edit], [data-ppl-talk], [data-ppl-untalk], [data-ppl-prep], [data-ppl-review]");
  if (!b) return;
  if (b.dataset.pplReview) {
    if (await chatOpenDraft(reviewFollowups(b.dataset.pplReview))) hideDrawer(false);
    return;
  }
  if (b.dataset.pplPrep) { const x = PERSON[b.dataset.pplPrep]; if (x && await chatOpenDraft(prepDraft(x))) hideDrawer(false); return; }
  if (!EDIT) { editOffToast(); return; }
  if (b.dataset.pplUntalk) { await pplSave({ action: "untalk", id: b.dataset.pplUntalk }, pplOpenKey(), (r) => toast(tr("記録を取り消しました"), "ok", { label: tr("元に戻す"), run: () => pplSave({ ...r, action: "talk" }, pplOpenKey()) })); return; }
  if (b.dataset.pplTalk) {
    const x = PERSON[b.dataset.pplTalk], v = x && await talkDialog(x);
    if (v) await pplSave({ action: "talk", who: [x.key], ...v }, x.key, (r) => toast(tr("話したことを残しました"), "ok", { label: tr("元に戻す"), run: () => pplSave({ action: "untalk", id: r.id }, pplOpenKey()) }));
  } else if (b.dataset.pplEdit) {
    const x = PERSON[b.dataset.pplEdit], v = x && await personDialog(x);
    if (v) await pplSave({ action: "update", key: x.key, ...v }, x.key, (r) => toast(r.changed.length ? tr("{0} を更新しました", { 0: x.name }) : tr("変更はありません")));
  } else {
    const v = await personDialog(null, b.dataset.pplAdd);
    if (v) await pplSave({ action: "add", ...v }, null, (r) => toast(tr("{0} を追加しました{1}", { 0: r.key, 1: "" })));
  }
});

// Follow-ups are kept on the person, even when there is no next meeting.
function followupButton(op, label, row = {}) {
  return `<button type="button" class="btn sm" data-follow="${op}" data-entry="${esc(JSON.stringify(row))}">${esc(tr(label))}</button>`;
}

function followupHeading(x) {
  return `<div class="pf-head"><h4>${I.chat} ${tr("次に聞きたいこと")}</h4>${followupButton("add", "話題を追加")}</div>`;
}

function followupRow(r) {
  const btn = (op, label) => followupButton(op, label, r);
  const review = r.state === "review", done = r.state === "done";
  const kind = { topic: "話題", wait: "相手の番", give: "自分の番", memory: "AIの記憶" }[r.kind];
  const primary = done ? btn("reopen", "元に戻す") : review ? btn("accept", "候補を採用")
    : r.kind === "memory" ? "" : (r.kind === "topic" ? btn("wait", "回答待ち") : "") + btn("done", "完了");
  return `<div class="pf-row">
    <div>${review || r.kind !== "topic" ? `<span class="badge">${tr(kind)}</span> ` : ""}<span>${esc(r.text)}</span>
    ${r.due ? `<b class="${r.due < iso(TODAY) && !done ? "pf-late" : ""}">${esc(r.due)}</b>` : ""}</div>
    ${r.source ? `<details><summary class="sub">${tr("根拠")} · ${esc(r.date)}</summary>${esc(r.source)}</details>` : ""}
    <div class="pf-actions">${primary}${done ? "" : btn("edit", "編集")}${btn("delete", review ? "見送る" : "削除")}</div>
  </div>`;
}

function followupPanel(x, j) {
  const rows = j.followups || [], opened = rows.filter((r) => r.state === "open");
  const group = (title, items, folded = false) => !items.length ? "" : folded
    ? `<details class="ps-more"><summary>${tr(title)} · ${items.length}</summary>${items.join("")}</details>`
    : `<h4>${tr(title)}</h4>${items.join("")}`;
  const topics = opened.filter((r) => r.kind === "topic");
  return followupHeading(x) + (j.followupError ? `<p role="alert">${tr("読み込めませんでした")}</p>` : "")
    + topics.map(followupRow).join("")
    + group("残っている約束", followupPromises(x, j))
    + group("AIの記憶", opened.filter((r) => r.kind === "memory").map(followupRow))
    + group("確認する候補", rows.filter((r) => r.state === "review" && !r.linked).map(followupRow))
    + group("過去の宿題", followupHistory(x, j), true)
    + group("完了", rows.filter((r) => r.state === "done" && !r.hidden).map(followupRow), true);
}

document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-follow]");
  if (!b) return;
  const who = b.closest("[data-followups]").dataset.followups, row = JSON.parse(b.dataset.entry);
  const op = b.dataset.follow;
  if (!EDIT) { editOffToast(); return; }
  const req = { action: "followup", op, who, id: row.id, revision: row.revision };
  if (op === "add" || op === "edit") {
    const text = await ask({ title: tr(op === "add" ? "話題を追加" : "編集"), label: who, value: row.text || "", required: true, maxLength: 500, ok: tr("保存") });
    if (!text?.trim()) return;
    req.text = text.trim();
    req.kind = "topic";
  } else if (op === "delete" && !await askOk(tr("削除しますか？") + "\n" + row.text, { danger: true, ok: tr("削除") })) return;
  if (row.origin && !row.id) Object.assign(req, { ...row, op: op === "dismiss" ? "dismiss" : "add" });
  await pplSave(req, who);
});
