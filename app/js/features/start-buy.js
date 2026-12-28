/* Getting started: pick DayShirube AI (AI step) and Cloud for the phone (phone step) as wishes only,
 * then confirm and subscribe once in the last step. Checkout runs on the Cloud billing page in the
 * browser; coming back reads the plan again. */
"use strict";

// opened: checkout is open in the browser. linking: "buy" continues to checkout after linking, "invite" does not.
const START_BUY = { opened: false, linking: "" };
const startWishKey = () => "focus-start-wish:" + D.root;
const startBuyKey = () => "focus-start-buy:" + D.root;

function startWish() {
  try {
    const w = JSON.parse(localStorage.getItem(startWishKey()) || "{}");
    return { ai: w.ai === true, cloud: w.cloud === true };
  } catch { return { ai: false, cloud: false }; }
}
const setStartWish = (patch) => localStorage.setItem(startWishKey(), JSON.stringify({ ...startWish(), ...patch }));
// "paid" | "invite" | "later"
function startBuyChoice() {
  const choice = localStorage.getItem(startBuyKey());
  if (choice === "later") return choice;
  const a = ACCT.data;
  if (!a?.linked || a.key_invalid || ACCT.error) return null;
  if (a.connection && localStorage.getItem(startBuyKey() + ":connection") !== a.connection) return null;
  if (choice === "paid" && !startBuyCovered(a)) return null;
  return choice;
}
// The cheapest plan on sale that covers the wish (the catalog may sell "plus" instead of "ai").
const START_BUY_FITS = { ai: ["ai", "set", "plus"], cloud: ["cloud", "set", "plus"], set: ["set", "plus"] };
function startBuyPlan(w = startWish()) {
  const want = w.ai && w.cloud ? "set" : w.ai ? "ai" : w.cloud ? "cloud" : "";
  const sold = (ACCT.data?.plans || START_AI.pricing?.plans || []).map((p) => p.id);
  return !want || !sold.length ? want : START_BUY_FITS[want].find((id) => sold.includes(id)) || want;
}
const startBuySeen = () => localStorage.getItem(startBuyKey() + ":seen") === "1";   // the plan of someone who signed in first
const startBuyDone = () => startBuyPlan() ? !!startBuyChoice() : !startSigninOn() || startBuySeen();
const startBuyCovered = (a = ACCT.data) => {
  const w = startWish(), p = a?.plan || {};
  return !!a?.linked && !ACCT.error && !a.key_invalid && !!startBuyPlan() && (!w.ai || p.ai === true) && (!w.cloud || p.cloud === true);
};

// A wish toggle used by the AI and phone steps.
function startWishToggle(id, title, note) {
  const on = startWish()[id];
  return `<button type="button" class="start-wish${on ? " on" : ""}" data-start-wish="${id}" aria-pressed="${on}">
    <span class="start-wish-box" aria-hidden="true">${I.check}</span>
    <span class="start-wish-text"><b>${tr(title)}</b><small>${tr(note)}</small></span></button>`;
}

// What the plan includes; it can be more than the wish (AI only may be sold as AI + Cloud).
const startBuyIncludes = (id = startBuyPlan()) => ({ ai: ["ai", "set", "plus"].includes(id), cloud: ["cloud", "set", "plus"].includes(id) });
// Cloud came with the plan and the phone is not registered yet: offer to register it.
const startBuyPhoneNext = () => (startWish().cloud || startBuyIncludes().cloud || ACCT.data?.plan?.cloud === true)
  && startPhoneChoice() !== "registered";

function startBuyPlanInfo() {
  const id = startBuyPlan();
  const plans = ACCT.data?.plans || START_AI.pricing?.plans || [];
  return { id, plan: plans.find((p) => p.id === id) };
}

const startPlanName = (p = ACCT.data?.plan) => p?.active ? p.plan_name || p.plan : tr("無料");
// The plan someone already has. Nothing is changed here; the browser page does that.
function startPlanBody() {
  const a = ACCT.data, p = a?.plan;
  if (!a && !ACCT.error) loadAccount();
  if (!a && !ACCT.error) return `<div data-start-buy-page data-start-account role="status">${loadingShape("lines")}</div>`;
  const known = p && !ACCT.error && !a.warning && !a.key_invalid;
  const row = (label, value) => `<div><dt>${I.lock}${tr(label)}</dt><dd>${value}</dd></div>`;
  const date = (at) => esc(acctDate(at, "Asia/Tokyo"));
  return `<div class="start-buy" data-start-buy-page data-start-account><p>${tr("何もしなければ、今のまま続きます。")}</p>
    <dl class="start-plan-kept">${a?.email ? row("メールアドレス", `<bdi>${esc(a.email)}</bdi>`) : ""}
      ${known ? row("今のプラン", esc(startPlanName(p))) : ""}
      ${known && p.active && (p.cancel_at || p.period_end) ? row("次の更新日", p.cancel_at ? tr("解約予定日 {0}（日本時間）", { 0: date(p.cancel_at) }) : date(p.period_end)) : ""}</dl>
    ${known ? "" : notice("warn", tr("プランを確認できません"))}
    <div class="start-account-acts">${known ? `${a.billing_url ? `<button type="button" class="btn sm" data-start-buy="review">${tr("プランを見直す")} ↗</button>` : ""}`
      : `<button type="button" class="btn sm" data-start-buy="check" ${ACCT.busy ? "disabled" : ""}>${tr("再確認")}</button>`}</div></div>`;
}

function startBuyBody() {
  if (!startBuyPlan()) return startPlanBody();
  const w = startWish(), a = ACCT.data;
  if (!a && !ACCT.error) loadAccount();
  const { id, plan } = startBuyPlanInfo();
  const inc = startBuyIncludes(id);
  const extra = (on) => on ? "" : tr("（このプランに含まれます）");
  const item = (icon, name, note) => `<li><span class="start-buy-ic" aria-hidden="true">${icon}</span>
    <span class="start-plan-n">${tr(name)}<small>${note}</small></span></li>`;
  const price = plan?.price == null ? `<small>${tr("料金未掲載")}</small>` : `${acctYen(plan.price)}<small>${tr(" / 月")}</small>`;
  const summary = `<div class="start-buy-sum">
    <ul class="start-buy-items">
      ${w.ai || inc.ai ? item(I.spark, "DayShirube AI", tr("AI 秘書とのチャット・毎月の AI 利用枠") + extra(w.ai)) : ""}
      ${w.cloud || inc.cloud ? item(I.phone, "Cloud 機能", tr("スマホから今日・タスク・メモを開く") + extra(w.cloud)) : ""}
    </ul>
    <div class="start-buy-total"><span>${tr("申し込むプラン")}</span><b>${esc(tr(plan?.name || id))}</b><b class="start-plan-p">${price}</b></div>
    ${a?.test ? `<span class="badge st-waiting">${tr("テスト中・請求は発生しません")}</span>` : ""}
  </div>`;
  let step;
  const choice = startBuyChoice();
  if (choice === "paid" || choice === "invite" || startBuyCovered()) {
    const ai = START_AI.connections.get("bridge-ai") || {};
    const consent = ai.phase === "setup" && ai.info?.reason === "consent" && ai.info.consent_url
      ? trialConsentControl(ai.info) : "";
    step = `<div class="start-buy-done" role="status"><span class="start-phone-check" aria-hidden="true">${I.check}</span>
      <strong>${tr(choice === "invite" ? "招待で進みます" : "ご利用の準備ができました")}</strong>${planGotHtml()}
      ${choice !== "invite" && startBuyPhoneNext() ? `<p>${tr(w.cloud ? "続けて、スマホを登録します。" : "Cloud 機能も使えます。スマホはあとで「設定 → スマホ」からも登録できます。")}</p>` : ""}${consent}</div>`;
  } else if (!a) {
    step = `<p class="sub" role="status" data-start-account>${startSpinner()} ${tr("確認しています…")}</p>`;
  } else if (a.pairing || a.key_invalid) {
    step = startAccountLink("", START_BUY.linking === "invite" ? "" : "&plan=" + encodeURIComponent(startBuyPlan()));
  } else if (startAccountNeeded()) {
    // One browser visit: sign in (or create the account), link this PC, then the billing page opens.
    step = `${ACCT.expired ? notice("warn", tr("番号の期限が切れました。もう一度［申し込む］を押してください。")) : acctStartNotice(a)}<p class="sub">${tr("［申し込む］を押すと、ブラウザでログイン（はじめての方はアカウント作成）、この PC の接続、お支払いまで続けて進みます。年齢と規約の確認、お支払い（Stripe）はブラウザで行います。毎月自動更新です。")}</p>
      <div class="start-account-acts">
        <button type="button" class="btn sm acct-quiet" data-start-buy="link-existing" ${ACCT.busy ? "disabled" : ""}>${tr("アカウントをお持ちの方")}</button>
        <button type="button" class="btn sm acct-quiet" data-start-buy="link-invite" ${ACCT.busy ? "disabled" : ""}>${tr("招待を受けた方")}</button></div>`;
  } else if (ACCT.error || a.warning || !a.plan) {
    step = `<p class="sub" role="status">${tr("プランを確認できません")}</p>
      <button type="button" class="btn sm" data-start-buy="check" ${ACCT.busy ? "disabled" : ""}>${tr("再確認")}</button>`;
  } else if (!a.billing) {
    step = `<p class="sub">${tr("現在、新規のお申し込みは受け付けていません。招待を受けた方は［招待で進む］を押してください。")}</p>`;
  } else if (START_BUY.opened) {
    step = `<p class="start-buy-lead" role="status">${startSpinner()} ${tr("ブラウザで申し込んだら、この画面に戻ってください。自動で確認します。")}</p>
      <div class="start-account-acts">
        <button type="button" class="btn sm" data-start-buy="stop" ${ACCT.busy ? "disabled" : ""}>${tr("確認を終了")}</button>
        <button type="button" class="btn sm" data-start-buy="check" ${ACCT.busy ? "disabled" : ""}>${tr("申し込みを確認する")}</button></div>`;
  } else {
    const change = a.plan?.active ? `<p class="sub">${tr("［プラン変更・予約確認］で次回更新日からの変更を予約できます。")}</p>` : "";
    step = `<p class="sub">${tr("［申し込む］を押すと、申し込み画面がブラウザで開きます。年齢と規約の確認、お支払い（Stripe）はそちらで行います。毎月自動更新です。")}</p>${change}`;
  }
  return `<div class="start-buy" data-start-buy-page>${summary}<div class="start-buy-step">${step}</div></div>`;
}

function startBuyActions() {
  const back = startButton("phone", "戻る");
  if (!startBuyPlan()) return back + `<button type="button" class="btn primary" data-start-buy="seen">${tr("続ける")}</button>`;
  const w = startWish(), choice = startBuyChoice();
  if (choice === "paid" || choice === "invite" || startBuyCovered()) {
    const phone = choice !== "invite" && startBuyPhoneNext();
    // Asked for Cloud: the phone comes next. Cloud only came with the plan: offer it, but just continuing stays first.
    if (phone && w.cloud) return back + startButton("phone", "スマホを登録する", true);
    return back + (phone ? startButton("phone", "スマホも登録する") : "") + startButton("complete", "続ける", true);
  }
  const a = ACCT.data, linked = !!a && !startAccountNeeded();
  if (a && !linked) {
    const start = a.pairing || a.key_invalid ? "" : `<button type="button" class="btn primary" data-start-buy="link-new" ${ACCT.busy || ACCT.retryAt > Date.now() ? "disabled" : ""}>${tr("申し込む")}${I.arrow || ""}</button>`;
    return back + `<button type="button" class="btn" data-start-buy="later">${tr("あとで申し込む")}</button>` + start;
  }
  const button = (act, label, primary = false) =>
    `<button type="button" class="btn${primary ? " primary" : ""}" data-start-buy="${act}" ${ACCT.busy ? "disabled" : ""}>${tr(label)}${act === "checkout" ? I.arrow || "" : ""}</button>`;
  return back + button("later", "あとで申し込む") + (linked ? button("invite", "招待で進む") : "")
    + (linked && a.billing && a.plan && !a.warning && !ACCT.error && !START_BUY.opened ? button("checkout", "申し込む", true) : "");
}

// Record the result and connect DayShirube AI when it was picked.
function startBuyFinish(choice) {
  localStorage.setItem(startBuyKey() + ":connection", ACCT.data?.connection || "");
  localStorage.setItem(startBuyKey(), choice);
  START_BUY.opened = false;
  if (startWish().ai && choice !== "later") checkStartAgent("bridge-ai").then(() => render(false));
  render(false);
}

async function startBuyRecheck() {
  if (ACCT.busy) return;
  const owner = accountIdentity(ACCT.data);
  const fresh = await accountPost({ action: "refresh" });
  if (fresh && owner === accountIdentity(ACCT.data) && startBuyCovered()) startBuyFinish("paid");
}

document.addEventListener("click", (e) => {
  const wish = e.target.closest("[data-start-wish]");
  if (wish) {
    const id = wish.dataset.startWish;
    setStartWish({ [id]: !startWish()[id] });
    localStorage.removeItem(startBuyKey());
    localStorage.removeItem(startBuyKey() + ":connection");
    render(false);
    return;
  }
  const act = e.target.closest("[data-start-buy]")?.dataset.startBuy;
  if (!act) return;
  if (act.startsWith("link-")) { startBuyLink(act); return; }
  if (act === "seen") { START_BUY.opened = false; localStorage.setItem(startBuyKey() + ":seen", "1"); startGo("complete"); return; }
  if (act === "review") {
    START_BUY.opened = true;   // read the plan again when the person comes back
    accountOpen(ACCT.data?.billing_url);
    return;
  }
  if (act === "stop") { START_BUY.opened = false; render(false); return; }
  if (act === "checkout") {
    if (START_BUY.opened || ACCT.busy || !ACCT.data?.billing_url || ACCT.error) return;
    const win = window.open("", "_blank");
    START_BUY.opened = true;
    accountOpen(accountBillingUrl(ACCT.data, startBuyPlan()), win);
    render(false);
  } else if (act === "check") startBuyRecheck();
  else if (act === "invite") startBuyFinish("invite");
  else if (act === "later") { localStorage.setItem(startBuyKey(), "later"); startGo("complete"); }
});

// Start linking; the Cloud link page continues to checkout for the plan (except for invited people).
async function startBuyLink(act) {
  const win = window.open("", "_blank");
  START_BUY.linking = act === "link-invite" ? "invite" : "buy";
  ACCT.lastNew = act === "link-new"; ACCT.expired = false; ACCT.justLinked = false;
  const j = await accountPost({ action: "connect", new: ACCT.lastNew });
  if (!j?.open || j.retry_after) { win?.close(); if (j?.retry_after) accountRetry(j.retry_after); return; }
  accountOpen(START_BUY.linking === "buy" ? `${j.open}&plan=${encodeURIComponent(startBuyPlan())}` : j.open, win);
}

// Back from checkout: read the plan again.
window.addEventListener("focus", () => {
  if (START_BUY.opened && route() === "start" && document.querySelector("#view [data-start-buy-page]")) startBuyRecheck();
});

// Linked inside the last step: an existing plan may already cover the wish.
window.addEventListener("bridge:account-linked", () => {
  if (!document.querySelector("#view [data-start-buy-page]")) return;
  const linking = START_BUY.linking;
  START_BUY.linking = "";
  if (startBuyCovered()) startBuyFinish("paid");
  else if (linking === "invite") startBuyFinish("invite");
  // The browser moved on to checkout; wait for the person to come back.
  else if (linking === "buy") START_BUY.opened = true;
});
