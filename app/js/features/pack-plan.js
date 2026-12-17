/* DayShirube — plan packs: what a DayShirube plan brings (DayShirube AI, Cloud) shown as packs.
 * My packs has a shelf with them (owned or not yet). A newly owned pack plays an unlock once;
 * Getting started stores what was just bought into the shelf with a short animation. */
"use strict";

const PLAN_PACKS = [
  { id: "ai", name: "DayShirube AI", desc: "AI 秘書とのチャット・毎月の AI 利用枠", icon: "spark",
    manage: ["#/settings?tab=usage", "利用枠を見る"] },
  { id: "cloud", name: "Cloud", desc: "スマホから今日・タスク・メモ・チャットを開く", icon: "cloud",
    manage: ["#/settings?tab=remote", "スマホの設定"] },
];
// Per place (the shelf, Getting started): packs to celebrate and until when, so re-renders keep the animation.
const PLAN_FRESH = {};
const planSeenKey = () => "focus-plan-packs:" + D.root;

function planPackOwned(id, a = ACCT.data) {
  const plan = a?.linked && !a.key_invalid ? a.plan || {} : {};
  return plan.active !== false && plan[id] === true;
}
function planPackSeen() {
  try { return new Set(JSON.parse(localStorage.getItem(planSeenKey()) || "[]")); } catch { return new Set(); }
}
// Owned packs count as seen; a pack that is no longer owned may celebrate again when it comes back.
function planPackRemember() {
  localStorage.setItem(planSeenKey(), JSON.stringify(PLAN_PACKS.filter((p) => planPackOwned(p.id)).map((p) => p.id)));
}

// Packs owned but not seen yet get the unlock; keep it through re-renders for a moment.
function planPackFresh(place) {
  const st = PLAN_FRESH[place] ||= { fresh: new Set(), until: 0 };
  if (Date.now() > st.until) {
    const seen = planPackSeen();
    st.fresh = new Set(PLAN_PACKS.filter((p) => planPackOwned(p.id) && !seen.has(p.id)).map((p) => p.id));
    st.until = st.fresh.size ? Date.now() + 2600 : 0;
    planPackRemember();
  }
  return st.fresh;
}

const planSparks = () => `<span class="pk-plan-sparks" aria-hidden="true">${Array.from({ length: 8 }, (_, i) => `<i style="--k:${i}"></i>`).join("")}</span>`;

function planPackCard(p, fresh) {
  const owned = planPackOwned(p.id);
  const devices = p.id === "cloud" && owned ? REMOTE.data?.devices?.length : 0;
  const meta = owned ? (devices ? tr("スマホ {0}台", { 0: devices }) : tr("入手済み")) : tr("未入手");
  const action = owned
    ? `<a class="pk-action" href="${p.manage[0]}">${tr(p.manage[1])}</a>`
    : `<a class="pk-action primary" href="#/settings?tab=account">${tr("申し込む")}${I.arrow || ""}</a>`;
  return `<article class="pk-plan-card ${owned ? "is-owned" : "is-locked"}${fresh.has(p.id) ? " is-new" : ""}" data-plan-pack="${p.id}">
    <span class="pk-plan-ic" aria-hidden="true">${I[p.icon]}${fresh.has(p.id) ? planSparks() : ""}</span>
    <div class="pk-plan-text"><h3>${esc(p.name)}</h3><p>${esc(tr(p.desc))}</p></div>
    <div class="pk-plan-foot"><span class="pk-plan-state">${owned ? I.check : ""}${esc(meta)}</span>${action}</div>
  </article>`;
}

// The shelf on My packs.
function planShelfHtml() {
  if (!SERVED || (ACCT.error && !ACCT.data)) return "";   // offline: do not show packs as not owned
  if (!ACCT.data) loadAccount();
  const body = !ACCT.data
    ? `<p class="sub" role="status">${tr("読み込み中…")}</p>`
    : `<div class="pk-plan-shelf">${PLAN_PACKS.map((p) => planPackCard(p, planPackFresh("shelf"))).join("")}</div>`;
  return `<section class="pk-section pk-plan" data-plan-shelf>
    <header class="pk-section-head"><div class="pk-section-title"><h2>${tr("プランで入手")}</h2></div></header>
    <p class="pk-section-lead">${tr("DayShirube のプランで使えるパックです。")}</p>${body}</section>`;
}

// The shelf is at the end of My packs, so bring it into view once when something was just added to it.
let planReveal = false;
function planShelfReveal(el) {
  const fresh = el.querySelector(".pk-plan-card.is-new"), st = PLAN_FRESH.shelf;
  if (fresh && st.revealed !== st.until) { st.revealed = st.until; planReveal = true; }
  const card = planReveal && el.querySelector(".pk-plan-card");
  if (!card) return;
  planReveal = false;
  requestAnimationFrame(() => card.scrollIntoView({ block: "center" }));
}
document.addEventListener("click", (e) => { if (e.target.closest?.(".plan-got-label")) planReveal = true; });

// Getting started, right after subscribing: the bought packs drop into a small shelf.
function planGotHtml() {
  const got = PLAN_PACKS.filter((p) => planPackOwned(p.id));
  if (!got.length) return "";
  const fresh = planPackFresh("start");
  const play = got.some((p) => fresh.has(p.id));
  return `<div class="plan-got${play ? " is-playing" : ""}" role="status">
    <div class="plan-got-tray" style="--n:${got.length}">${got.map((p, i) => `<span class="plan-got-tile" style="--i:${i}" title="${esc(p.name)}">${I[p.icon]}</span>`).join("")}</div>
    <a class="plan-got-label" href="${PACK_MANAGE_URL}">${tr("マイパックに追加しました")}</a>
  </div>`;
}
