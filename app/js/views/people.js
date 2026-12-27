/* People: cards, relationship map and Today slot. */
"use strict";

function viewPeople() {
  const q = state.q.trim().toLowerCase();
  const summaries = peopleSummaries(q);
  const index = PPL.map ? peopleMapIndex() : null;
  const matchesProject = x => {
    if (!state.proj.size) return true;
    if (index) return index.get(x).length > 0;
    return summaries.get(x).st.projs.some(p => state.proj.has(p.id)) || reportProjectsOf(x).some(p => state.proj.has(p.id));
  };
  const base = PEOPLE.filter((x) => inCircle(x))
    .filter(matchesProject)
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
  ${index && list.length ? peopleMap(index, list) : list.length ? (PPL.sort === "team" ? `<div class="people-flow">${teams.map((tm) => `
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
  ${index ? "" : peopleAgenda(i++, list, summaries) + me}`;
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

// A one-hop map keeps names legible at any team size. State is local to this tab.
const PEOPLE_MAP = { network: false, center: "", peer: "", kind: "", page: 0,
  color: localStorage.getItem("people-map-color") || "person" };

// Assign colors across the roster before filtering. Only the people drawn in
// this view contribute to the legend, including the center on a paged map.
function peopleMapColors(visible, isolated = false) {
  const mode = PEOPLE_MAP.color;
  const grouped = mode === "org" || mode === "team";
  const group = x => String(x[mode] ?? "").trim();
  const palette = ["#1765ad", "#ad4c08", "#007864", "#8746a8", "#af315f", "#516a10", "#226777", "#5e51bb"];
  const keys = grouped ? [...new Set(PEOPLE.map(group).filter(Boolean))].sort() : [];
  const groups = new Map(keys.map((key, i) => [key, {
    label: mode === "org" ? ORGS[key]?.label || key : key,
    color: palette[i] || `hsl(${(i * 137.508) % 360} 66% 32%)`, i, count: 0
  }]));
  groups.set("", { label: tr("所属未設定"), color: "#69717e", i: -1, count: 0 });
  if (grouped) for (const x of visible) groups.get(group(x)).count++;
  const options = [["person", "個人"], ["org", "組織・拠点"], ["team", "チーム"]];
  const control = `<label>${tr("色分け")}<select data-pm-color>${options.map(([v, label]) =>
    `<option value="${v}"${v === mode ? " selected" : ""}>${tr(label)}</option>`).join("")}</select></label>`;
  const legend = grouped ? `<div class="pm-legend" role="group" aria-label="${tr("色分け")}">
    ${[...groups.values()].filter(g => g.count).map(g =>
      `<button type="button" data-pm-group="${g.i}" aria-pressed="false"><i aria-hidden="true" style="background:${g.color}"></i><span>${esc(g.label)}</span><b>${g.count}</b></button>`).join("")}
    ${isolated ? `<span class="pm-unlinked"><i aria-hidden="true"></i>${tr("共通の記録なし")}</span>` : ""}
  </div>` : "";
  const label = x => grouped ? x.name + " · " + groups.get(group(x)).label : x.name;
  const face = x => {
    const g = grouped && groups.get(group(x));
    const style = g ? `data-pm-swatch="${g.i}" style="background:${g.color}"` : `style="--h:${hue(x.key)}"`;
    return `<span class="avatar" aria-hidden="true" ${style}>${initials(x.name)}</span><b>${esc(x.name)}</b>`;
  };
  return { control, legend, label, face, teamColors: mode === "team" ? groups : null };
}
function peopleMap(index, list) {
  const s = PEOPLE_MAP;
  const kinds = { manager: "上司・部下", task: "タスク", project: "大枠", team: "チーム", meeting: "会議・予定", talk: "話したこと" };
  const available = state.proj.size ? ["task", "project"] : Object.keys(kinds);
  if (!available.includes(s.kind)) s.kind = "";
  const option = (val, label, selected) => `<option value="${esc(val)}"${selected ? " selected" : ""}>${esc(label)}</option>`;
  const note = s.kind === "manager" ? tr("部下の編集画面で直属の上司を選べます。") : state.proj.size ? tr("選んだ大枠とそのタスクだけを表示します。") : tr("会議と会話は直近90日分です。");
  const modes = typeof peopleNetwork === "function" ? segBar("data-pm-view",
    [["person", tr("1人を中心に")], ["network", tr("全員のネットワーク")]],
    s.network ? "network" : "person", { label: tr("表示"), cls: "pm-views" }) : "";
  const filter = `<label>${tr("共通点")}<select data-pm-kind>${option("", tr("すべて"), !s.kind)}${available.map(k => option(k, tr(kinds[k]), s.kind === k)).join("")}</select></label>`;
  if (modes && s.network) return peopleNetwork(index, list, modes, filter, note);
  const { center, links } = peopleConnections(index, list, s.center, s.kind);
  const pages = Math.ceil(links.length / 6);
  if (s.findPeer) {
    s.page = Math.max(0, Math.floor(links.findIndex(l => l.other.key === s.peer) / 6));
    s.findPeer = false;
  }
  s.page = center.key === s.center ? Math.max(0, Math.min(s.page, pages - 1)) : 0;
  s.center = center.key;
  const batch = links.slice(s.page * 6, s.page * 6 + 6);
  const pair = batch.find(l => l.other.key === s.peer) || batch[0];
  s.peer = pair?.other.key || "";
  const colors = peopleMapColors([center, ...batch.map(l => l.other)]);
  const tools = `<div class="pm-tools">${modes}
    <label>${tr("中心の人")}<select data-pm-center>${list.map(x => option(x.key, x.name, x === center)).join("")}</select></label>
    ${filter}${colors.control}
    <span class="sub">${tr("つながり {0}人", { 0: links.length })}</span></div>`;
  const pager = pages < 2 ? "" : `<div class="pm-pager">
    <button class="btn sm" data-pm-page="-1" ${!s.page ? "disabled" : ""}>${tr("前へ")}</button>
    <span>${s.page + 1} / ${pages}</span>
    <button class="btn sm" data-pm-page="1" ${s.page + 1 === pages ? "disabled" : ""}>${tr("次へ")}</button></div>`;
  const positions = [
    [], [[50, 15]], [[15, 50], [85, 50]], [[50, 14], [19, 79], [81, 79]],
    [[23, 17], [77, 17], [77, 83], [23, 83]],
    [[50, 13], [84, 36], [73, 83], [27, 83], [16, 36]],
    [[29, 15], [71, 15], [85, 50], [71, 85], [29, 85], [15, 50]]
  ][batch.length];
  const edges = batch.map((link, i) => {
    const [x, y] = positions[i];
    const line = `x1="50" y1="50" x2="${x}" y2="${y}" vector-effect="non-scaling-stroke"`;
    return `<g class="${pair === link ? "selected" : ""}" data-pm-peer="${esc(link.other.key)}">
      <line ${line}/><line class="pm-hit" ${line}/></g>`;
  }).join("");
  const role = link => {
    const r = link.reasons[0];
    return r.kind === "manager" ? tr(r.manager === center ? "直属の部下" : "直属の上司") : tr(kinds[r.kind]);
  };
  const nodes = batch.map((link, i) => {
    const [x, y] = positions[i];
    return `<button class="pm-node" data-pm-peer="${esc(link.other.key)}" aria-pressed="${pair === link}" title="${esc(colors.label(link.other))}" aria-label="${esc(colors.label(link.other))} · ${role(link)}"
      style="left:${x}%;top:${y}%">${colors.face(link.other)}<small>${role(link)}${link.reasons.length > 1 ? " +" + (link.reasons.length - 1) : ""}</small></button>`;
  }).join("");
  const diagram = `<div class="pm-canvas">
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${edges}</svg>
    <button class="pm-node pm-root" data-person="${esc(center.key)}" title="${esc(colors.label(center))}" aria-label="${esc(colors.label(center))}">${colors.face(center)}</button>${nodes}</div>`;
  const reason = r => {
    if (r.kind === "manager") return `<div class="pm-reason"><small>${tr("上司 → 部下")}</small><span>${esc(r.label)}</span></div>`;
    const text = `<small>${tr(kinds[r.kind])}</small><span>${esc(r.label)}</span>`;
    const attr = r.kind === "task" ? "data-open-task" : "data-open-proj";
    return r.id ? `<button class="pm-reason" ${attr}="${esc(r.id)}">${text}${I.arrow}</button>` : `<div class="pm-reason">${text}</div>`;
  };
  const person = x => `<button data-person="${esc(x.key)}">${esc(x.name)}</button>`;
  const details = pair ? `<section class="pm-detail" aria-live="polite">
    <h3>${person(center)} <span>${pair.reasons[0].kind !== "manager" ? "↔" : pair.reasons[0].manager === center ? "→" : "←"}</span> ${person(pair.other)}</h3>
    <button class="btn sm" data-pm-move="${esc(pair.other.key)}">${tr("この人を中心にする")}</button>
    <div class="pm-records">${pair.reasons.map(reason).join("")}</div></section>` :
    `<div class="pm-detail">${DSUI.empty({ icon: I.users, title: tr("共通の記録がありません"), body: tr("中心の人や絞り込みを変えてみてください。") })}</div>`;
  return `<section class="panel pm-map">${tools}${colors.legend}<div class="pm-body"><div>${diagram}${pager}</div>${details}</div>
    <div class="sub">${tr("周りの人や線を選ぶと、共通点がわかります。")} ${note}</div></section>`;
}

function changePeopleMap(changes, focus) {
  Object.assign(PEOPLE_MAP, { peer: "", page: 0 }, changes);
  render(false);
  document.querySelector(".pm-map " + focus)?.focus({ preventScroll: true });
}
document.addEventListener("change", e => {
  if (e.target.matches("[data-pm-color]")) {
    const color = e.target.value;
    localStorage.setItem("people-map-color", color);
    const old = document.querySelector(".pn-scroll");
    const offset = old && [old.scrollLeft, old.scrollTop];
    const { peer, page } = PEOPLE_MAP;
    changePeopleMap({ color, peer, page }, "[data-pm-color]");
    if (offset) document.querySelector(".pn-scroll")?.scrollTo(...offset);
  }
  if (e.target.matches("[data-pm-center]")) changePeopleMap({ center: e.target.value }, "[data-pm-center]");
  if (e.target.matches("[data-pm-kind]")) changePeopleMap({ kind: e.target.value }, "[data-pm-kind]");
});
document.addEventListener("click", e => {
  const group = e.target.closest("[data-pm-group]");
  if (group) {
    const map = group.closest(".pm-map");
    const on = group.getAttribute("aria-pressed") !== "true";
    for (const b of map.querySelectorAll("[data-pm-group]")) b.setAttribute("aria-pressed", String(on && b === group));
    for (const icon of map.querySelectorAll("[data-pm-swatch]")) {
      icon.parentElement.classList.toggle("pm-match", on && icon.dataset.pmSwatch === group.dataset.pmGroup);
    }
    return;
  }
  const mode = e.target.closest("[data-pm-view]");
  if (mode) {
    const network = mode.dataset.pmView === "network";
    const center = !network && PEOPLE_MAP.highlight || PEOPLE_MAP.center;
    const keep = center === PEOPLE_MAP.center;
    changePeopleMap({ network, center, peer: keep ? PEOPLE_MAP.peer : "", page: keep ? PEOPLE_MAP.page : 0 }, ".pm-views .on");
    return;
  }
  const el = e.target.closest("[data-pm-peer],[data-pm-move],[data-pm-page]");
  if (!el) return;
  const { pmPeer, pmMove, pmPage } = el.dataset;
  if (pmPeer) {
    changePeopleMap({ peer: pmPeer, page: PEOPLE_MAP.page }, ".pm-node[aria-pressed=true]");
    const detail = document.querySelector(".pm-detail");
    if (detail && detail.getBoundingClientRect().top > innerHeight - 180) {
      detail.scrollIntoView({ block: "center" });
    }
  }
  if (pmMove) changePeopleMap({ center: pmMove, peer: PEOPLE_MAP.center }, ".pm-root");
  if (pmPage) changePeopleMap({ page: PEOPLE_MAP.page + Number(pmPage) }, ".pm-node[aria-pressed=true]");
});
