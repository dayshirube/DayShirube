/* Bridge — メンバー: やりとりの予定と、関わり（circles）の絞り込み
 * people.js の viewPeople から呼ぶ。設計: 待っている（相手の番）・渡す（自分の番）・報告（次の会議）を1か所に。 */
"use strict";

const CIRCLES = { work: "仕事", side: "副業", private: "私的" };
const PPL = { circle: localStorage.getItem("people-circle") || "all", sort: localStorage.getItem("people-sort") || "recent" };
// 接点が近い順（記録の無い人は後ろ、名前順）。薄く見せる人も消さずに最後へ
const byRecent = (xs) => [...xs].sort((a, b) => (isFaded(a) - isFaded(b)) || ((lastContact(b) || 0) - (lastContact(a) || 0)) || tasksOf(b).length - tasksOf(a).length || a.name.localeCompare(b.name, "ja"));
const circlesOf = (x) => [].concat(x?.circles || []).filter((c) => CIRCLES[c]);
// The saved choice only counts while its button is on screen, otherwise nobody could switch it off
const circleNow = () => (PPL.circle === "none" ? PEOPLE.some((x) => circlesOf(x).length) && PEOPLE.some((x) => !circlesOf(x).length)
  : PEOPLE.some((x) => circlesOf(x).includes(PPL.circle))) ? PPL.circle : "all";
const inCircle = (x, now = circleNow()) => now === "all" || (now === "none" ? !circlesOf(x).length : circlesOf(x).includes(now));
const asNames = (v) => [].concat(v || []).filter(Boolean);
// タスクに出てくる人（一緒の人・待ち相手・提出先）。名前のゆれは pkey でまとめる
const peopleIn = (t, names) => PEOPLE.filter((x) => names.some((n) => pkey(n) === x.key || String(n).includes(x.key)));
// 絞り込み中は、選んだ関わりの人が出てくる行だけ（人が分からない行は「すべて」のときだけ出す）
const rowInCircle = (xs) => circleNow() === "all" || xs.some((x) => inCircle(x));

function circleChips() {
  const sort = segBar("data-ppl-sort", [["recent", tr("近く会う順")], ["team", tr("チーム別")]], PPL.sort, { label: tr("並び") })
    + (SERVED ? `<button type="button" class="btn" data-ppl-add>${I.plus}${tr("メンバーを追加")}</button>` : "");
  if (!PEOPLE.some((x) => circlesOf(x).length)) return `<div class="ppl-tools">${sort}</div>`;
  const keys = Object.keys(CIRCLES).filter((c) => PEOPLE.some((x) => circlesOf(x).includes(c)));
  const opts = [["all", tr("すべて")], ...keys.map((c) => [c, tr(CIRCLES[c])]), ...(PEOPLE.some((x) => !circlesOf(x).length) ? [["none", tr("未分類")]] : [])];
  return `<div class="ppl-tools">${segBar("data-ppl-circle", opts.map(([k, v]) => [k, esc(v)]), circleNow(), { label: tr("関わり") })}${sort}</div>`;
}

function peopleAgenda(i = 0) {
  const who = (xs) => xs.map((x) => esc(x.name)).join("・");
  // Waiting for a review result or a release is not an exchange with a person
  const waits = TASKS.filter((t) => isActive(t) && t.status === "waiting")
    .map((t) => ({ t, w: waitInfo(t), xs: peopleIn(t, asNames([t.waiting_for, ...asNames(t.people)])) }))
    .filter((r) => (r.xs.length || asNames(r.t.people).length) && rowInCircle(r.xs)).sort((a, b) => (b.w?.days ?? -1) - (a.w?.days ?? -1));
  const gives = TASKS.filter((t) => isActive(t) && asNames(t.deliver_to).length)
    .map((t) => ({ t, xs: peopleIn(t, asNames(t.deliver_to)) }))
    .filter((r) => rowInCircle(r.xs)).sort((a, b) => (a.t.dueD || 9e15) - (b.t.dueD || 9e15));
  const reps = (D.reports || []).map((r, k) => ({ r, k, xs: PEOPLE.filter((x) => r.to.some((n) => pkey(n) === x.key)) })).filter((r) => rowInCircle(r.xs));
  if (!waits.length && !gives.length && !reps.length) return "";
  const row = (t, name, right, extra = "") => `<button class="pa-row" data-open-task="${esc(t.id)}" title="${esc(t.title)}"><span class="pa-who">${name || "—"}</span><span class="pa-what">${esc(t.title)}</span><span class="pa-when">${right}</span>${extra}</button>`;
  const col = (title, sub, n, body) => !n ? "" : `<div class="pa-col"><h3>${title} <span class="count">${n}</span></h3><small>${sub}</small><div class="pa-list">${body}</div></div>`;
  return `<section class="panel people-agenda reveal" style="--i:${i}">
    <div class="panel-head"><h2>${tr("{0}やりとりの予定", { 0: I.send })}</h2></div>
    <div class="pa-grid">
      ${col(tr("待っている"), tr("相手の番"), waits.length, waits.map(({ t, w, xs }) => row(t, who(xs) || esc(t.waiting_for || ""), w?.days != null ? tr("{0}日", { 0: w.days }) : "", w?.nudge ? `<span class="badge over">${tr("催促候補")}</span>` : "")).join(""))}
      ${col(tr("渡す"), tr("自分の番（提出・共有）"), gives.length, gives.map(({ t, xs }) => row(t, who(xs) || asNames(t.deliver_to).map(esc).join("・"), t.dueD ? `<span class="${t.dueD < TODAY ? "pa-over" : ""}">${md_(t.dueD)}</span>` : "")).join(""))}
      ${col(tr("報告"), tr("次の会議"), reps.length, reps.map(({ r, k }) => repRow(r, k)).join(""))}
    </div></section>`;
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-ppl-circle]"), o = e.target.closest("[data-ppl-sort]");
  if (b) { PPL.circle = b.dataset.pplCircle; localStorage.setItem("people-circle", PPL.circle); render(false); }
  if (o) { PPL.sort = o.dataset.pplSort; localStorage.setItem("people-sort", PPL.sort); render(false); }
});
