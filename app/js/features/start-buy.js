/* Getting started: pick DayShirube AI (AI step) and Cloud for the phone (phone step) as wishes only,
 * then confirm and subscribe once in the last step. Checkout runs on the Cloud billing page in the
 * browser; coming back reads the plan again. */
"use strict";

const START_BUY = { opened: false };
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
const startBuyChoice = () => localStorage.getItem(startBuyKey());
const startBuyPlan = (w = startWish()) => w.ai && w.cloud ? "set" : w.ai ? "ai" : w.cloud ? "cloud" : "";
const startBuyDone = () => !startBuyPlan() || !!startBuyChoice();
const startBuyCovered = (a = ACCT.data) => {
  const w = startWish(), p = a?.plan || {};
  return !!a?.linked && !a.key_invalid && !!startBuyPlan() && (!w.ai || p.ai === true) && (!w.cloud || p.cloud === true);
};

// A wish toggle used by the AI and phone steps.
function startWishToggle(id, title, note) {
  const on = startWish()[id];
  return `<button type="button" class="start-wish${on ? " on" : ""}" data-start-wish="${id}" aria-pressed="${on}">
    <span class="start-wish-box" aria-hidden="true">${I.check}</span>
    <span class="start-wish-text"><b>${tr(title)}</b><small>${tr(note)}</small></span></button>`;
}

function startBuyPlanInfo() {
  const id = startBuyPlan();
  const plans = ACCT.data?.plans || START_AI.pricing?.plans || [];
  return { id, plan: plans.find((p) => p.id === id) };
}

function startBuyBody() {
  const w = startWish(), a = ACCT.data;
  if (!a && !ACCT.error) loadAccount();
  const { id, plan } = startBuyPlanInfo();
  const item = (icon, name, note) => `<li><span class="start-buy-ic" aria-hidden="true">${icon}</span>
    <span class="start-plan-n">${tr(name)}<small>${tr(note)}</small></span></li>`;
  const price = plan?.price == null ? `<small>${tr("料金未掲載")}</small>` : `${acctYen(plan.price)}<small>${tr(" / 月")}</small>`;
  const summary = `<div class="start-buy-sum">
    <ul class="start-buy-items">
      ${w.ai ? item(I.spark, "DayShirube AI", "AI 秘書とのチャット・毎月の AI 利用枠") : ""}
      ${w.cloud ? item(I.globe, "Cloud 機能", "スマホから今日・タスク・メモを開く") : ""}
    </ul>
    <div class="start-buy-total"><span>${tr("申し込むプラン")}</span><b>${esc(tr(plan?.name || id))}</b><b class="start-plan-p">${price}</b></div>
    ${a?.test ? `<span class="badge st-waiting">${tr("テスト中・請求は発生しません")}</span>` : ""}
  </div>`;
  let step;
  const choice = startBuyChoice();
  if (choice === "paid" || choice === "invite" || startBuyCovered()) {
    const ai = START_AI.connections.get("bridge-ai") || {};
    const consent = ai.phase === "setup" && ai.info?.reason === "consent" && ai.info.consent_url
      ? `<a class="btn sm" href="${esc(ai.info.consent_url)}" target="_blank" rel="noopener noreferrer">${tr("無料試用のデータ送信を確認する")}</a>` : "";
    step = `<div class="start-buy-done" role="status"><span class="start-phone-check" aria-hidden="true">${I.check}</span>
      <strong>${tr(choice === "invite" ? "招待で進みます" : "ご利用の準備ができました")}</strong>
      ${w.cloud && startPhoneChoice() !== "registered" ? `<p>${tr("続けて、スマホを登録します。")}</p>` : ""}${consent}</div>`;
  } else if (!a) {
    step = `<p class="sub" role="status" data-start-account>${startSpinner()} ${tr("確認しています…")}</p>`;
  } else if (startAccountNeeded()) {
    step = `<p class="start-buy-lead">${tr("まず、この PC をアカウントにつなぎます（無料）")}</p>${startAccountLink()}`;
  } else if (!a.billing) {
    step = `<p class="sub">${tr("現在、新規のお申し込みは受け付けていません。招待を受けた方は［招待で進む］を押してください。")}</p>`;
  } else if (START_BUY.opened) {
    step = `<p class="start-buy-lead" role="status">${startSpinner()} ${tr("ブラウザで申し込んだら、この画面に戻ってください。自動で確認します。")}</p>
      <div class="start-account-acts">
        <button type="button" class="btn sm" data-start-buy="checkout">${tr("開き直す")}${I.arrow || ""}</button>
        <button type="button" class="btn sm" data-start-buy="check" ${ACCT.busy ? "disabled" : ""}>${tr("申し込みを確認する")}</button></div>`;
  } else {
    const change = a.plan?.active ? `<p class="sub">${tr("今のプランからの変更は、申し込み画面の［支払いと解約］から行います。")}</p>` : "";
    step = `<p class="sub">${tr("［申し込む］を押すと、申し込み画面がブラウザで開きます。年齢と規約の確認、お支払い（Stripe）はそちらで行います。毎月自動更新です。")}</p>${change}`;
  }
  return `<div class="start-buy" data-start-buy-page>${summary}<div class="start-buy-step">${step}</div></div>`;
}

function startBuyActions() {
  const back = startButton("phone", "戻る");
  const w = startWish(), choice = startBuyChoice();
  if (choice === "paid" || choice === "invite" || startBuyCovered()) {
    return back + (w.cloud && startPhoneChoice() !== "registered"
      ? startButton("phone", "スマホを登録する", true) : startButton("complete", "続ける", true));
  }
  const a = ACCT.data, linked = !!a && !startAccountNeeded();
  const button = (act, label, primary = false) =>
    `<button type="button" class="btn${primary ? " primary" : ""}" data-start-buy="${act}" ${ACCT.busy ? "disabled" : ""}>${tr(label)}${act === "checkout" ? I.arrow || "" : ""}</button>`;
  return back + button("later", "あとで申し込む") + (linked ? button("invite", "招待で進む") : "")
    + (linked && a.billing && !START_BUY.opened ? button("checkout", "申し込む", true) : "");
}

// Record the result and connect DayShirube AI when it was picked.
function startBuyFinish(choice) {
  localStorage.setItem(startBuyKey(), choice);
  START_BUY.opened = false;
  if (startWish().ai && choice !== "later") checkStartAgent("bridge-ai").then(() => render(false));
  render(false);
}

async function startBuyRecheck() {
  if (ACCT.busy) return;
  await accountPost({ action: "refresh" });
  if (startBuyCovered()) startBuyFinish("paid");
}

document.addEventListener("click", (e) => {
  const wish = e.target.closest("[data-start-wish]");
  if (wish) {
    const id = wish.dataset.startWish;
    setStartWish({ [id]: !startWish()[id] });
    localStorage.removeItem(startBuyKey());
    render(false);
    return;
  }
  const act = e.target.closest("[data-start-buy]")?.dataset.startBuy;
  if (!act) return;
  if (act === "checkout") {
    const win = window.open("", "_blank");
    START_BUY.opened = true;
    const url = ACCT.data?.billing_url;
    accountOpen(url && `${url}?plan=${encodeURIComponent(startBuyPlan())}#chosen`, win);
    render(false);
  } else if (act === "check") startBuyRecheck();
  else if (act === "invite") startBuyFinish("invite");
  else if (act === "later") { localStorage.setItem(startBuyKey(), "later"); startGo("complete"); }
});

// Back from checkout: read the plan again.
window.addEventListener("focus", () => {
  if (START_BUY.opened && route() === "start" && document.querySelector("#view [data-start-buy-page]")) startBuyRecheck();
});

// Linked inside the last step: an existing plan may already cover the wish.
window.addEventListener("bridge:account-linked", () => {
  if (document.querySelector("#view [data-start-buy-page]") && startBuyCovered()) startBuyFinish("paid");
});
