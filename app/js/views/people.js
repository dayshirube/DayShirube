/* Bridge — メンバー
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= ビュー: メンバー =================
function viewPeople() {
  const q = state.q.toLowerCase();
  const list = PEOPLE.filter((x) => !q || [x.name, x.team, x.role, x.relation, ...(x.handles || []), ...(x.report_for || [])].join(" ").toLowerCase().includes(q))
    .filter(inCircle)
    .filter((x) => !state.proj.size || tasksOf(x).some((t) => state.proj.has(t.project.id)) || reportProjectsOf(x).some((p) => state.proj.has(p.id)) || PROJECTS.some((p) => state.proj.has(p.id) && (p.members || []).some((n) => pkey(n) === x.key)));
  const teams = [...new Set(list.map((x) => x.team || tr("その他")))];
  let i = 1;
  const me = ME.name ? `<section class="me-card reveal" style="--i:0">
      ${avatar(ME.name, "xl")}
      <div style="min-width:0;flex:1">
        <div class="eyebrow" style="color:rgba(255,255,255,.75)">${tr("あなた")}</div>
        <h2 style="font-size:calc(22px * var(--fs, 1));color:#fff">${esc(ME.name)}${[ME.grade, ORGS[ME.org]?.label || ME.org].filter(Boolean).map((v) => ` <span class="hero-tag">${esc(v)}</span>`).join("")}</h2>
        ${ME.role ? `<div class="me-aff"><span>${esc(ME.role)}</span></div>` : ""}
        ${(ME.affiliations || []).length ? `<div class="me-aff">${ME.affiliations.map((a) => typeof a === "string" ? `<div><span>${esc(a)}</span></div>` : `<div><b>${esc(a.team || "")}</b><span>${esc(a.note || "")}</span></div>`).join("")}</div>` : ""}
      </div>
      ${Object.keys(ORGS).length ? `<div class="me-orgs">${Object.entries(ORGS).map(([k, o]) => `<div><b>${esc(k)}</b><span>${esc((o.label || "").replace(/^.*（|）$/g, ""))}${o.note ? " · " + esc(o.note) : ""}</span></div>`).join("")}</div>` : ""}
    </section>` : "";
  return `
  <div class="page-head reveal">
    <div><div class="eyebrow">PEOPLE</div><h1>${tr("メンバー")}</h1><div class="sub">${tr("誰と何をしているか・誰に報告するか。カードを押すと関係するタスクを表示")}</div></div>
    ${circleChips()}
  </div>
  ${peopleAgenda(i++)}
  ${me}
  ${list.length ? (PPL.sort === "team" ? `<div class="people-flow">${teams.map((tm) => `
    <section class="team reveal" style="--i:${i++};--n:${Math.min(list.filter((x) => (x.team || tr("その他")) === tm).length, 4)}">
      <h2>${I.users}${esc(tm)} <span class="count">${list.filter((x) => (x.team || tr("その他")) === tm).length}</span></h2>
      <div class="people-grid">${list.filter((x) => (x.team || tr("その他")) === tm).map((x) => personCard(x, i++)).join("")}</div>
    </section>`).join("")}</div>`
    : `<div class="people-grid people-recent">${byRecent(list).map((x) => personCard(x, i++)).join("")}</div>`) : `<div class="empty">${tr("該当するメンバーがいません")}</div>`}`;
}

function personCard(x, i) {
  const ts = tasksOf(x).sort(sortTasks); const st = personState(x);
  const pending = /要確認/.test([x.role, x.notes].join(""));
  const last = lastContact(x), nm = nextMeet(x);
  const n = [[tr("待ち"), st.waits.length], [tr("渡す"), st.gives.length], [tr("一緒"), st.withs.length]].filter((c) => c[1]);
  return `<article class="pcard person-card reveal${isFaded(x) ? " is-faded" : ""}" style="--i:${i}" data-person="${esc(x.key)}">
    <div class="pc-head">${avatar(x.name, "lg")}
      <div style="min-width:0"><h3>${esc(x.name)}</h3><div class="sub pc-sub">${esc(x.role || x.relation || "")}</div></div></div>
    <div class="pcard-stats">
      ${st.gives.length ? `<span class="badge ball-me">${tr("自分の番")}</span>` : ""}
      ${st.waits.length ? `<span class="badge ball-them">${tr("相手の番")}</span>` : ""}
      ${circlesOf(x).map((c) => `<span class="badge">${esc(tr(CIRCLES[c]))}</span>`).join("")}
      ${orgBadge(x.org)}
      ${isReportee(x) ? `<span class="badge st-doing">${tr("{0}報告先", { 0: I.send })}</span>` : isAdvisor(x) ? `<span class="badge">${tr("{0}相談先", { 0: I.chat })}</span>` : ""}
      ${pending ? `<span class="badge st-waiting">${tr("要確認あり")}</span>` : ""}
    </div>
    <div class="pc-meta"><span><small>${tr("最後")}</small>${contactAgo(last)}</span>${nm ? `<span title="${esc(nm.m.title)}"><small>${tr("次に会う")}</small>${mdw(nm.d)}</span>` : ""}${n.length ? `<span>${n.map((c) => `${c[0]} ${c[1]}`).join("・")}</span>` : ""}</div>
    ${st.projs.length ? `<div class="pc-projs">${st.projs.slice(0, 3).map(projTag).join("")}${st.projs.length > 3 ? `<em>+${st.projs.length - 3}</em>` : ""}</div>` : ""}
    ${ts.length ? `<div class="pc-next" title="${esc(ts[0].title)}"><small>${tr("次")}</small><span>${esc(ts[0].id)} ${esc(ts[0].title)}</span>${ts.length > 1 ? `<em>${tr("ほか {0}件", { 0: ts.length - 1 })}</em>` : ""}</div>` : ""}
  </article>`;
}

function openPerson(key) {
  const x = PERSON[key];
  if (!x) { openDrawer(`<h2 class="d-title">${esc(key)}</h2><div class="d-sec"><div class="empty">${tr("people.yaml に未登録です。Claude に「{0}は〇〇の人」と伝えると登録します。", { 0: esc(key) })}</div></div>`); return; }
  const ts = tasksOf(x).sort(sortTasks); const rp = reportProjectsOf(x);
  const mem = PROJECTS.filter((p) => (p.members || []).some((n) => pkey(n) === x.key));
  openDrawer(`
    <div class="pc-head">${avatar(x.name, "xl")}<div><div class="eyebrow">${esc(x.team || "")}</div><h2 class="d-title" style="margin-top:0">${esc(x.name)}</h2></div></div>
    <div class="facts">
      <div class="fact"><small>${tr("拠点")}</small><div>${esc(ORGS[x.org]?.label || x.org || "—")}</div></div>
      <div class="fact"><small>${tr("チーム")}</small><div>${esc(x.team || "—")}</div></div>
      <div class="fact"><small>${tr("役割")}</small><div>${esc(x.role || "—")}</div></div>
      <div class="fact"><small>${tr("自分との関係")}</small><div>${esc(x.relation || "—")}</div></div>
    </div>
    ${(x.handles || []).length ? `<div class="d-sec"><h4>${tr("{0}担当していること", { 0: I.req })}</h4><ul class="d-list">${x.handles.map((h) => `<li>${esc(h)}</li>`).join("")}</ul></div>` : ""}
    ${(x.report_for || []).length || rp.length ? `<div class="d-sec"><h4>${tr("{0}この人に報告・相談すること", { 0: I.send })}</h4><ul class="d-list">${(x.report_for || []).map((h) => `<li>${esc(h)}</li>`).join("")}${rp.map((p) => `<li>${tr("{0} の進捗", { 0: projTag(p) })}</li>`).join("")}</ul></div>` : ""}
    ${(D.reports || []).some((r) => r.to.some((n) => pkey(n) === x.key)) ? `<div class="d-sec"><h4>${tr("{0}次の報告", { 0: I.send })}</h4><div class="rep-list">${(D.reports || []).map((r, i) => r.to.some((n) => pkey(n) === x.key) ? repRow(r, i) : "").join("")}</div></div>` : ""}
    ${mem.length ? `<div class="d-sec"><h4>${tr("{0}関わっている大枠", { 0: I.folder })}</h4><div class="links">${mem.map((p) => `<span class="badge" style="--pc:${p.color}">${projTag(p)}</span>`).join("")}</div></div>` : ""}
    <div class="d-sec"><h4>${tr("{0}時間の流れ", { 0: I.clock })} <span class="sub" style="font-weight:400">${tr("直近{0}日・新しい順", { 0: PT_DAYS })}</span></h4><div data-pt="${esc(x.key)}">${personTimelineHtml(x)}</div></div>
    <div class="d-sec"><h4>${tr("{0}関係するタスク", { 0: I.list })}</h4>${taskList(ts, { empty: tr("関係する未完了タスクはありません") })}</div>
    ${x.notes ? `<div class="d-sec"><h4>${tr("{0}メモ", { 0: I.note })}</h4><div class="d-wait">${esc(x.notes)}</div></div>` : ""}
    <div class="d-sec sub" style="font-size:calc(12px * var(--fs, 1))">${tr("情報の更新は Claude に「{0}は〜」と伝えてください", { 0: esc(x.name) })}</div>
  `);
  loadPersonTimeline(x);
}
