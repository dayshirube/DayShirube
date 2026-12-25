/* Bridge — メンバー
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= ビュー: メンバー =================
function viewPeople() {
  const q = state.q.toLowerCase();
  const list = PEOPLE.filter((x) => !q || [x.name, x.team, x.role, x.relation, ...(x.handles || []), ...(x.report_for || [])].join(" ").toLowerCase().includes(q))
    .filter((x) => inCircle(x))
    .filter((x) => !state.proj.size || tasksOf(x).some((t) => state.proj.has(t.project.id)) || reportProjectsOf(x).some((p) => state.proj.has(p.id)) || PROJECTS.some((p) => state.proj.has(p.id) && (p.members || []).some((n) => pkey(n) === x.key)));
  const teams = [...new Set(list.map((x) => x.team || tr("その他")))];
  let i = 1;
  const me = ME.name ? `<section class="me-row reveal" style="--i:${list.length + 2}">
      ${avatar(ME.name)}
      <div><b>${esc(ME.name)}</b><small>${[tr("あなた"), ORGS[ME.org]?.label || ME.org, ME.role].filter(Boolean).map(esc).join(" ・ ")}</small></div>
    </section>` : "";
  return `
  <div class="page-head reveal">
    <div><div class="eyebrow">PEOPLE</div><h1>${tr("メンバー")}</h1><div class="sub">${tr("次に会う人と、前回の話・今回話すこと。カードを押すと開きます")}</div></div>
    ${circleChips()}
  </div>
  ${list.length ? (PPL.sort === "team" ? `<div class="people-flow">${teams.map((tm) => `
    <section class="team reveal" style="--i:${i++};--n:${Math.min(list.filter((x) => (x.team || tr("その他")) === tm).length, 4)}">
      <h2>${I.users}${esc(tm)} <span class="count">${list.filter((x) => (x.team || tr("その他")) === tm).length}</span></h2>
      <div class="people-grid">${bySoon(list.filter((x) => (x.team || tr("その他")) === tm)).map((x) => personCard(x, i++)).join("")}</div>
    </section>`).join("")}</div>`
    : `<div class="people-grid people-recent">${bySoon(list).map((x) => personCard(x, i++)).join("")}</div>`)
    : PEOPLE.length && state.proj.size ? DSUI.empty({ icon: I.users, title: tr("該当するメンバーがいません"),   // the filter may be out of sight, so name it here
      body: PROJECTS.filter((p) => state.proj.has(p.id)).map((p) => p.name || p.short).join(tr("、")), button: { icon: I.x, label: tr("絞り込みを解除"), data: { proj: "" } } })
    : PEOPLE.length ? `<div class="ds-empty-line">${tr("該当するメンバーがいません")}</div>`
    : DSUI.empty({ icon: I.users, body: tr("よく話す人を1人追加すると、会う前に前回の話を見返せます"), button: SERVED ? { icon: I.plus, label: tr("メンバーを追加"), data: { pplAdd: "" } } : null })}
  ${peopleAgenda(i++)}
  ${me}`;
}

function personCard(x, i) {
  const ts = tasksOf(x).sort(sortTasks); const st = personState(x);
  const pending = /要確認/.test([x.role, x.notes].join(""));
  const last = lastContact(x), nm = nextMeet(x), said = contactsOf(x).find((e) => e.note);
  const n = [[tr("待ち"), st.waits.length], [tr("渡す"), st.gives.length], [tr("一緒"), st.withs.length]].filter((c) => c[1]);
  return `<article class="pcard person-card reveal${isFaded(x) ? " is-faded" : ""}" style="--i:${i}" data-person="${esc(x.key)}">
    <div class="pc-head">${avatar(x.name, "lg")}
      <div style="min-width:0"><h3>${esc(x.name)}</h3><div class="sub pc-sub">${esc(x.role || x.relation || "")}</div></div></div>
    ${nm ? `<div class="pc-meet">${I.cal}<b>${+nm.d === +TODAY ? tr("今日") : mdw(nm.d)}${nm.m.time ? ` ${esc(String(nm.m.time).split("-")[0])}` : ""}</b><span>${esc(nm.m.title)}</span></div>` : ""}
    <div class="pcard-stats">
      ${st.gives.length ? `<span class="badge ball-me">${tr("自分の番")}</span>` : ""}
      ${st.waits.length ? `<span class="badge ball-them">${tr("相手の番")}</span>` : ""}
      ${circlesOf(x).map((c) => `<span class="badge">${esc(tr(CIRCLES[c]))}</span>`).join("")}
      ${orgBadge(x.org)}
      ${isReportee(x) ? `<span class="badge st-doing">${tr("{0}報告先", { 0: I.send })}</span>` : isAdvisor(x) ? `<span class="badge">${tr("{0}相談先", { 0: I.chat })}</span>` : ""}
      ${pending ? `<span class="badge st-waiting">${tr("要確認あり")}</span>` : ""}
    </div>
    <div class="pc-meta"><span><small>${tr("最後")}</small>${contactAgo(last)}</span>${n.length ? `<span>${n.map((c) => `${c[0]} ${c[1]}`).join("・")}</span>` : ""}</div>
    ${said ? `<div class="pc-said">${I.chat}<span>${esc(said.note)}</span></div>` : ""}
    ${st.projs.length ? `<div class="pc-projs">${st.projs.slice(0, 3).map(projTag).join("")}${st.projs.length > 3 ? `<em>+${st.projs.length - 3}</em>` : ""}</div>` : ""}
    ${ts.length ? `<div class="pc-next" title="${esc(ts[0].title)}"><small>${tr("次")}</small><span>${esc(ts[0].id)} ${esc(ts[0].title)}</span>${ts.length > 1 ? `<em>${tr("ほか {0}件", { 0: ts.length - 1 })}</em>` : ""}</div>` : ""}
  </article>`;
}
