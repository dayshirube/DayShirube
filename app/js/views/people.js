/* Bridge — メンバー
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= ビュー: メンバー =================
function viewPeople() {
  const q = state.q.trim().toLowerCase();
  const summaries = peopleSummaries(q);
  const base = PEOPLE.filter((x) => inCircle(x))
    .filter((x) => !state.proj.size || summaries.get(x).st.projs.some((p) => state.proj.has(p.id)) || reportProjectsOf(x).some((p) => state.proj.has(p.id)))
    .filter((x) => !q || summaries.get(x).search.includes(q));
  const list = base.filter((x) => summaries.get(x).flags[PPL.focus]);
  let i = 1;
  const cards = (xs) => bySoon(xs, summaries).map((x) => personCard(x, i++, summaries.get(x))).join("");
  const teams = [...new Set(list.map((x) => x.team || tr("その他")))];
  const me = ME.name ? `<section class="me-row reveal" style="--i:${list.length + 2}">
      ${avatar(ME.name)}
      <div><b>${esc(ME.name)}</b><small>${[tr("あなた"), ORGS[ME.org]?.label || ME.org, ME.role].filter(Boolean).map(esc).join(" ・ ")}</small></div>
    </section>` : "";
  return `
  <div class="page-head reveal">
    <div><div class="eyebrow">PEOPLE</div><h1>${tr("メンバー")}</h1><div class="sub">${tr("会う予定、聞きたいこと、残っている約束")}</div></div>
    ${circleChips()}
  </div>
  ${base.length || PPL.focus !== "all" ? peopleFilters(base, summaries) : ""}
  ${list.length ? (PPL.sort === "team" ? `<div class="people-flow">${teams.map((tm) => `
    <section class="team reveal" style="--i:${i++};--n:${Math.min(list.filter((x) => (x.team || tr("その他")) === tm).length, 4)}">
      <h2>${I.users}${esc(tm)} <span class="count">${list.filter((x) => (x.team || tr("その他")) === tm).length}</span></h2>
      <div class="people-grid">${cards(list.filter((x) => (x.team || tr("その他")) === tm))}</div>
    </section>`).join("")}</div>`
    : `<div class="people-grid people-recent">${cards(list)}</div>`)
    : PPL.focus !== "all" ? DSUI.empty({ icon: I.users, title: tr("該当するメンバーがいません"),
      button: { icon: I.x, label: tr("絞り込みを解除"), data: { pplFocus: "all" } } })
    : PEOPLE.length && state.proj.size ? DSUI.empty({ icon: I.users, title: tr("該当するメンバーがいません"),   // the filter may be out of sight, so name it here
      body: PROJECTS.filter((p) => state.proj.has(p.id)).map((p) => p.name || p.short).join(tr("、")), button: { icon: I.x, label: tr("絞り込みを解除"), data: { proj: "" } } })
    : PEOPLE.length ? `<div class="ds-empty-line">${tr("該当するメンバーがいません")}</div>`
    : DSUI.empty({ icon: I.users, body: tr("よく話す人を1人追加すると、会う前に前回の話を見返せます"), button: SERVED ? { icon: I.plus, label: tr("メンバーを追加"), data: { pplAdd: "" } } : null })}
  ${peopleAgenda(i++, list, summaries)}
  ${me}`;
}

function personCard(x, i, summary) {
  const { st, nm, actions, reviews } = summary;
  const ts = tasksOf(x).sort(sortTasks);
  const pending = /要確認/.test([x.role, x.notes].join(""));
  const last = lastContact(x), said = contactsOf(x).find((e) => e.note);
  const preview = actionPreview(actions);
  const quick = SERVED ? iconBtn(I.plus, tr("話題を追加") + " · " + x.name, `data-quick-topic="${esc(x.key)}"`) : "";
  return `<article class="pcard person-card reveal${isFaded(x) ? " is-faded" : ""}" style="--i:${i}" data-person="${esc(x.key)}">
    <div class="pc-head">${avatar(x.name, "lg")}
      <div style="min-width:0"><h3>${esc(x.name)}</h3><div class="sub pc-sub">${esc([PPL.sort !== "team" && x.team, x.role || x.relation].filter(Boolean).join(" · "))}</div></div>${quick}</div>
    ${nm ? `<div class="pc-meet">${I.cal}<b>${+nm.d === +TODAY ? tr("今日") : mdw(nm.d)}${nm.m.time ? ` ${esc(String(nm.m.time).split("-")[0])}` : ""}</b><span>${esc(nm.m.title)}</span></div>` : ""}
    ${preview}
    <div class="pcard-stats">
      ${reviews ? `<span class="badge st-waiting">${I.spark}${tr("確認する候補")} ${reviews}</span>` : ""}
      ${circlesOf(x).map((c) => `<span class="badge">${esc(tr(CIRCLES[c]))}</span>`).join("")}
      ${orgBadge(x.org)}
      ${isReportee(x) ? `<span class="badge st-doing">${tr("{0}報告先", { 0: I.send })}</span>` : isAdvisor(x) ? `<span class="badge">${tr("{0}相談先", { 0: I.chat })}</span>` : ""}
      ${pending ? `<span class="badge st-waiting">${tr("要確認あり")}</span>` : ""}
    </div>
    <div class="pc-meta"><span><small>${tr("最後")}</small>${contactAgo(last)}</span>${st.withs.length ? `<span>${tr("一緒")} ${st.withs.length}</span>` : ""}</div>
    ${said ? `<div class="pc-said">${I.chat}<span>${esc(said.note)}</span></div>` : ""}
    ${st.projs.length ? `<div class="pc-projs">${st.projs.slice(0, 3).map(projTag).join("")}${st.projs.length > 3 ? `<em>+${st.projs.length - 3}</em>` : ""}</div>` : ""}
    ${ts.length && !actions.slice(0, 2).some((a) => a.task === ts[0]) ? `<div class="pc-next" title="${esc(ts[0].title)}"><small>${tr("次")}</small><span>${esc(ts[0].id)} ${esc(ts[0].title)}</span>${ts.length > 1 ? `<em>${tr("ほか {0}件", { 0: ts.length - 1 })}</em>` : ""}</div>` : ""}
  </article>`;
}

// The Today slot uses the same meeting matching and skipped blocks as the timeline.
function peopleToday(day) {
  if (!(D.people_topics || []).length || !same(day, TODAY)) return "";
  const skipped = (D.daily?.[iso(day)]?.blocks || []).filter((b) => /不参加/.test(b.title));
  const meetings = meetingsFor(day).filter((m) => !skipped.some((b) => hm(b.start) === m.s && b.title.includes(m.title.replace(/（.*$/, ""))));
  const rows = PEOPLE.flatMap((x) => {
    const topics = D.people_topics.filter((r) => r.who === x.key);
    const mt = topics.length && meetings.find((m) => meetsWith(m, x));
    if (!mt) return [];
    return [{ start: mt.s, html: `<button type="button" class="ps-row" data-person="${esc(x.key)}">
      <span class="ps-what"><b>${esc(x.name)}</b>${esc(topics[0].text)}${topics.length > 1 ? ` (+${topics.length - 1})` : ""}</span>
      <span class="ps-side">${fmtHM(mt.s)}</span></button>` }];
  });
  return rows.length ? `<section class="panel pf-today"><div class="panel-head"><h2>${I.chat}${tr("次に聞きたいこと")}</h2></div>
    ${rows.sort((a, b) => a.start - b.start).map((r) => r.html).join("")}</section>` : "";
}
