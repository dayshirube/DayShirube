/* Bridge — メンバー: やりとりの予定と、関わり（circles）の絞り込み
 * people.js の viewPeople から呼ぶ。設計: 待っている（相手の番）・渡す（自分の番）・報告（次の会議）を1か所に。 */
"use strict";

const CIRCLES = { work: "仕事", side: "副業", private: "私的" };
const PPL = { map: false, focus: "all", circle: localStorage.getItem("people-circle") || "all", sort: localStorage.getItem("people-sort") || "recent" };
// 接点が近い順（記録の無い人は後ろ、名前順）。薄く見せる人も消さずに最後へ
const byRecent = (xs) => [...xs].sort((a, b) => (isFaded(a) - isFaded(b)) || ((lastContact(b) || 0) - (lastContact(a) || 0)) || tasksOf(b).length - tasksOf(a).length || a.name.localeCompare(b.name, "ja"));
const circlesOf = (x) => [].concat(x?.circles || []).filter((c) => CIRCLES[c]);
// The saved choice only counts while its button is on screen, otherwise nobody could switch it off
const circleNow = () => (PPL.circle === "none" ? PEOPLE.some((x) => circlesOf(x).length) && PEOPLE.some((x) => !circlesOf(x).length)
  : PEOPLE.some((x) => circlesOf(x).includes(PPL.circle))) ? PPL.circle : "all";
const inCircle = (x, now = circleNow()) => now === "all" || (now === "none" ? !circlesOf(x).length : circlesOf(x).includes(now));
const asNames = (v) => [].concat(v || []).filter(Boolean);
function circleChips() {
  const sort = segBar("data-ppl-sort", [["recent", tr("近く会う順")], ["team", tr("チーム別")], ["map", tr("関係性マップ")]], PPL.map ? "map" : PPL.sort, { label: tr("表示"), cls: "ppl-mode" })
    + (SERVED ? `<button type="button" class="btn" data-ppl-add>${I.plus}${tr("メンバーを追加")}</button>` : "");
  if (!PEOPLE.some((x) => circlesOf(x).length)) return `<div class="ppl-tools">${sort}</div>`;
  const keys = Object.keys(CIRCLES).filter((c) => PEOPLE.some((x) => circlesOf(x).includes(c)));
  const opts = [["all", tr("すべて")], ...keys.map((c) => [c, tr(CIRCLES[c])]), ...(PEOPLE.some((x) => !circlesOf(x).length) ? [["none", tr("未分類")]] : [])];
  return `<div class="ppl-tools">${segBar("data-ppl-circle", opts.map(([k, v]) => [k, esc(v)]), circleNow(), { label: tr("関わり") })}${sort}</div>`;
}

// Keep the list and the agenda in sync without fetching minutes once per member.
function peopleSummaries(query) {
  const records = new Map(PEOPLE.map((x) => [x.key, []]));
  for (const r of [...(D.people_topics || []), ...(D.people_actions || [])]) records.get(r.who)?.push(r);
  const summaries = new Map(), until = addDays(TODAY, 7);
  for (const x of PEOPLE) {
    const st = personState(x), nm = nextMeet(x);
    const reviews = Number(D.people_reviews?.[x.key]) || 0;
    const actions = [], seen = new Set();
    const addTask = (task, kind) => {
      if (!task || !isActive(task) || seen.has(task.id)) return;
      seen.add(task.id);
      if (task.status === "waiting") kind = "wait";
      actions.push({ kind, task, text: task.title, due: task.dueD, days: waitInfo(task)?.days });
    };
    for (const t of st.waits) addTask(t, "wait");
    for (const t of st.gives) addTask(t, "give");
    for (const r of records.get(x.key)) {
      if (r.task) addTask(BY_ID[r.task], r.kind);
      else actions.push({ kind: r.kind, text: r.text, due: pd(r.due),
        days: r.kind === "wait" && r.date ? Math.max(0, bizDays(pd(r.date), TODAY)) : null });
    }
    // Rank inside a card only. People retain the usual next-meeting order.
    const actionText = (a) => [a.text, a.task?.waiting_for, a.task?.id].join(" ").toLowerCase();
    const order = (a) => {
      if (query && actionText(a).includes(query)) return 0;
      if (a.kind === PPL.focus) return 1;
      if (a.due && a.due < TODAY) return 2;
      return a.kind === "topic" ? 3 : 4;
    };
    actions.sort((a, b) => order(a) - order(b) || (a.due || 9e15) - (b.due || 9e15) || (b.days || 0) - (a.days || 0));
    const flags = { all: true, soon: nm && nm.d < until, review: reviews > 0 };
    for (const a of actions) flags[a.kind] = true;
    const search = [x.name, x.team, x.role, x.relation, ...x.aliases, ...x.handles, ...x.report_for, nm?.m.title,
      ...actions.map(actionText)].join(" ").toLowerCase();
    summaries.set(x, { st, nm, reviews, actions, flags, search });
  }
  return summaries;
}

function peopleFilters(base, summaries) {
  const filters = [["all", "全員"], ["soon", "7日以内に会う"], ["give", "自分の番"], ["wait", "相手の番"], ["topic", "話題あり"], ["review", "候補あり"]];
  const items = filters.map(([key, label]) => {
    const count = base.filter((x) => summaries.get(x).flags[key]).length;
    return [key, `${tr(label)} <span>${count}</span>`, !count && PPL.focus !== key && key !== "all" ? "disabled" : ""];
  });
  return segBar("data-ppl-focus", items, PPL.focus, { label: tr("メンバー"), cls: "pc-focus" });
}

function actionPreview(actions) {
  const labels = { give: "自分の番", wait: "相手の番", topic: "話題" };
  const lines = actions.slice(0, 2).map((a) => {
    const when = a.due ? md_(a.due) : a.days > 0 ? tr("{0}日待ち", { 0: a.days }) : "";
    const hint = a.due && a.due < TODAY ? tr("期限超過") + " " + when : when;
    return `<div class="pc-line ${a.kind}" title="${esc([a.text, hint].filter(Boolean).join(" · "))}"><b>${tr(labels[a.kind])}</b><span>${esc(a.text)}</span>
      ${when ? `<small class="${a.due && a.due < TODAY ? "pf-late" : ""}">${a.due && a.due < TODAY ? I.alert : ""}${when}</small>` : ""}</div>`;
  });
  return lines.length ? `<div class="pc-actions">${lines.join("")}${actions.length > 2 ? `<small>${tr("ほか {0}件", { 0: actions.length - 2 })}</small>` : ""}</div>` : "";
}

function peopleAgenda(i, list, summaries) {
  const visible = new Set(list.map((x) => x.key));
  const unrestricted = !state.q && !state.proj.size && circleNow() === "all" && PPL.focus === "all";
  const tasks = new Map(), items = [];
  for (const x of list) for (const a of summaries.get(x).actions) {
    if (a.kind === "topic") continue;
    const prior = tasks.get(a.task?.id);
    if (prior) { prior.names.push(x.name); continue; }
    const item = { ...a, names: [x.name], key: x.key };
    if (a.task) tasks.set(a.task.id, item);
    items.push(item);
  }
  // Retain recipients not yet registered as members in the unfiltered agenda.
  if (unrestricted) for (const t of TASKS) {
    if (!isActive(t) || tasks.has(t.id)) continue;
    const names = asNames(t.deliver_to);
    if (t.status === "waiting" && asNames(t.people).length)
      items.push({ task: t, text: t.title, kind: "wait", days: waitInfo(t)?.days, names: [t.waiting_for || asNames(t.people).join("・")] });
    else if (names.length) items.push({ task: t, text: t.title, kind: "give", due: t.dueD, names });
  }
  const waits = items.filter((a) => a.kind === "wait").sort((a,b) => (b.days ?? -1) - (a.days ?? -1));
  const gives = items.filter((a) => a.kind === "give").sort((a,b) => (a.due || 9e15) - (b.due || 9e15));
  const reps = (D.reports || []).map((r, k) => ({ r, k })).filter(({r}) => unrestricted || r.to.some((n) => visible.has(pkey(n))));
  if (!items.length && !reps.length) return "";
  const row = (a) => {
    const attr = a.task ? `data-open-task="${esc(a.task.id)}"` : `data-person="${esc(a.key)}"`;
    const when = a.due ? md_(a.due) : a.days > 0 ? tr("{0}日", { 0: a.days }) : "";
    return `<button class="pa-row" ${attr} title="${esc(a.text)}"><span class="pa-who">${esc(a.names.join("・"))}</span><span class="pa-what">${esc(a.text)}</span>
      <span class="pa-when ${a.due && a.due < TODAY ? "pa-over" : ""}">${when}</span>${a.task && waitInfo(a.task)?.nudge ? `<span class="badge over">${tr("催促候補")}</span>` : ""}</button>`;
  };
  const col = (title, sub, rows) => !rows.length ? "" : `<div class="pa-col"><h3>${title} <span class="count">${rows.length}</span></h3><small>${sub}</small><div class="pa-list">${rows.join("")}</div></div>`;
  return `<section class="panel people-agenda reveal" style="--i:${i}">
    <div class="panel-head"><h2>${tr("{0}やりとりの予定", { 0: I.send })}</h2></div>
    <div class="pa-grid">
      ${col(tr("待っている"), tr("相手の番"), waits.map(row))}
      ${col(tr("渡す"), tr("自分の番（提出・共有）"), gives.map(row))}
      ${col(tr("報告"), tr("次の会議"), reps.map(({ r, k }) => repRow(r, k)))}
    </div></section>`;
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-ppl-circle]"), o = e.target.closest("[data-ppl-sort]"), f = e.target.closest("[data-ppl-focus]");
  if (b) { PPL.circle = b.dataset.pplCircle; localStorage.setItem("people-circle", PPL.circle); render(false); }
  if (o) {
    PPL.map = o.dataset.pplSort === "map";
    if (!PPL.map) { PPL.sort = o.dataset.pplSort; localStorage.setItem("people-sort", PPL.sort); }
    render(false);
    document.querySelector(".ppl-mode .on")?.focus({ preventScroll: true });
  }
  if (f) {
    PPL.focus = f.dataset.pplFocus;
    render(false);
    document.querySelector(".pc-focus .on")?.focus({ preventScroll: true });
  }
});

// Intercept the nested button before the card opens the person drawer.
document.addEventListener("click", async (e) => {
  const button = e.target.closest?.("[data-quick-topic]");
  if (!button) return;
  e.stopPropagation();
  if (!EDIT) { editOffToast(); return; }
  const who = button.dataset.quickTopic;
  const text = await ask({ title: tr("話題を追加"), label: who, required: true, maxLength: 500, ok: tr("保存") });
  if (text) await pplSave({ action: "followup", op: "add", who, kind: "topic", text }, null, () => toast(tr("話題を追加しました"), "ok"));
}, true);
