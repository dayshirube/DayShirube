/* 設定の「プランと利用状況」。契約は /api/account、この PC の月枠と内訳は /api/settings から読む。 */
"use strict";

const USAGE_PURPOSE = {
  morning: "朝の計画", next: "今なにする？", answer: "チャットでの相談",
  agent: "エージェントに頼んだ作業", assistant: "振り分け・入力補助など", other: "その他",
};

function settingsUsage(ai) {
  const personalChat = ai?.bridge_ai && !SETTINGS.error ? ai.chat_uses_personal_api : undefined;
  const personal = ai?.key_saved || personalChat;
  const budget = (SETTINGS.error || personal) ? localUsageCard(ai) : "";
  const history = ai?.bridge_ai && ai.usage && !SETTINGS.error && (personal || ai.usage.groups.length);
  const plans = ACCT.data && !ACCT.error ? accountPlans(ACCT.data) : "";
  const compare = location.hash.includes("section=plans");
  return accountPending() + (compare ? plans : "") + accountUsageCard(personalChat) + trialUsageCard() + (compare ? "" : plans) + budget + (history ? usageBreakdown(ai.usage) : "");
}

let trialUsageRequest = null;

function refreshVisibleTrialUsage() {
  if (!document.hidden && route() === "settings" && setTab() === "usage" && ACCT.data?.linked) {
    loadTrialUsage(ACCT.data, true);
  }
}
// 他のPCでの利用と、決済画面から戻った後に届いた入金を表示中に取り直す。
window.addEventListener("focus", refreshVisibleTrialUsage);
setInterval(() => {
  if (document.hidden || route() !== "settings" || setTab() !== "usage" || !ACCT.data?.linked) return;
  loadAccount(true);
  if (ACCT.data.ai_usage_source === "trial") refreshVisibleTrialUsage();
}, 60000);

function loadTrialUsage(account, force = false) {
  if (!account?.linked || account.ai_usage_source !== "trial" || account.key_invalid || ACCT.error) {
    trialUsageRequest = null;
    return null;
  }
  const key = accountIdentity(account);
  if (trialUsageRequest?.key === key && (trialUsageRequest.loading || !force)) return trialUsageRequest;
  const request = { key, loading: true, data: null };
  trialUsageRequest = request;
  api("/api/account?usage=1").then(data => { request.data = data; })
    .catch(() => { request.data = { state: "unavailable" }; })
    .finally(() => {
      request.loading = false;
      if (request === trialUsageRequest && route() === "settings" && setTab() === "usage") render(false);
    });
  return request;
}

function trialUsageCard() {
  const request = loadTrialUsage(ACCT.data, !document.querySelector("[data-trial-usage]"));
  if (!request) return "";
  const trial = request.data;
  const messages = { unlinked: "アカウントをつないでください。", unavailable: "試用枠を取得できません。",
    key_invalid: "設定のアカウントから、このPCをつなぎ直してください。", not_invited: "このアカウントはDayShirube AIの招待対象外です。" };
  let content = tr("読み込み中…");
  if (trial?.state === "ready" || trial?.state === "expired") {
    const pct = trial.remaining_pct;
    const remaining = pct > 0 && pct < 1 ? tr("残り1%未満") : tr("残り {0}%", { 0: Math.floor(pct) });
    const balance = trial.state === "expired" ? tr("試用期間が終了しました。") : remaining;
    const term = trial.expires_at ? tr("試用期限は {0}", { 0: new Date(trial.expires_at * 1000).toLocaleString(uiLocale()) })
      : tr("初回のAI利用から {0} 日間", { 0: trial.days });
    const details = trial.groups.map(row => `<div class="set-agent"><b>${tr(USAGE_PURPOSE[row.purpose])}</b>
        <span class="memo-spacer"></span><span>${tr("{0} 回", { 0: row.count })}</span></div>`).join("");
    content = `<strong class="usage-balance">${balance}</strong>
      ${barLine(pct, { cls: "usage-meter" })}
      <small class="sub">${term}</small>
      <p class="sub">${tr("同じアカウントのすべてのPCで共有します。上限または期限に達すると試用は停止します。")}</p>
      ${trial.reserved ? `<p class="sub">${tr("処理中の依頼分は残枠から差し引いています。")}</p>` : ""}
      ${details}`;
  } else if (trial?.state === "consent_required") {
    content = `<p>${tr("無料試用にはデータ送信への同意が必要です。")}</p>
      ${trialConsentControl(trial)}`;
  } else if (trial?.state === "closed") {
    content = `<p>${tr("DayShirube AI は AI 付きの有料プランで利用できます。PC では契約済みの別の AI もつなげます。")}</p>
      <div class="acct-actions">
        <a class="btn primary" href="#/settings?tab=usage&section=plans" data-set-tab="usage">${tr("有料プランを見る")}</a>
        <a class="btn" href="#/settings?tab=ai" data-set-tab="ai">${tr("契約済みの AI をつなぐ")}</a>
      </div>`;
  } else if (trial) content = tr(messages[trial.state] || "試用枠を取得できません。");
  const title = trial?.state === "closed" ? "AI を使うには" : "DayShirube AI の無料枠";
  return `<section class="panel reveal" data-trial-usage><div class="panel-head"><h2>${I.spark}${tr(title)}</h2></div>
    <div class="set-block" aria-live="polite">${content}</div></section>`;
}

function usageDisclosure(key, title, action, body) {
  return `<details class="usage-details" data-detail-key="usage-${key}">
    <summary class="panel-head"><h2>${title}</h2><span class="btn sm">${action}${I.chevronDown}</span></summary>
    <div class="set-block">${body}</div></details>`;
}

function usageContract(account, title) {
  const link = `<a class="btn sm" href="#/settings?tab=account" data-set-tab="account">${tr("アカウントを開く")}</a>`;
  if (!account?.linked || account.key_invalid || ACCT.error || !account.plan?.plan_name || !account.plan.active) {
    return `<div class="panel-head"><h2>${title}</h2>${link}</div>`;
  }
  return usageDisclosure("contract", title, tr("契約を確認"),
    `${account.email ? `<b dir="auto">${esc(account.email)}</b>` : ""}
    ${accountRenewal(account.plan)}
    <div class="acct-actions">${accountBillingButton(account)}${link}</div>`);
}

function accountUsageCard(personalChat) {
  const account = ACCT.data;
  const plan = account?.plan;
  let content;
  if (ACCT.error || account?.key_invalid || (account?.linked && !plan?.plan_name)) {
    content = tr("プランを確認できません");
  } else if (!account) {
    content = tr("読み込み中…");
  } else if (!account.linked) {
    content = `<div class="set-block"><b>${tr("ローカル（OSS）")}</b>
      <small class="sub">${tr("DayShirube はこのまま無料で使えます。アカウントにつなぐと、AI を契約しなくても使える DayShirube AI や、スマホから開ける Cloud を申し込めます。")}</small></div>`;
  } else {
    const allowance = account.allowance;
    let details = tr("プランのAI利用枠を取得できません。");
    if (account.ai_usage_source === "payment_required") details = tr("お支払いの確認が取れるまで DayShirube AI を一時停止しています。");
    else if (plan.ai === false) details = "";
    else if (allowance) details = accountBalance(allowance, account, personalChat);
    else if (account.ai_usage_source === "trial") details = tr("このアカウントでは招待試用枠を使用します。");
    const caption = plan.ai || account.ai_usage_source === "payment_required" ? `<small class="sub">${tr("今のプラン")}</small>` : "";
    content = `<div class="set-block">${caption}<b>${esc(tr(plan.plan_name))}</b></div>${details}`;
  }
  const title = account?.linked && (plan?.ai || account.ai_usage_source === "payment_required") ? tr("プランのAI利用枠") : tr("今のプラン");
  return `<section class="panel reveal usage-plan">${usageContract(account, I.ticket + title)}
    <div aria-live="polite">${content}</div>
    ${ACCT.error && !ACCT.pending ? `<button class="btn sm" data-acct-refresh>${tr("再確認")}</button>` : ""}</section>`;
}

function accountBalance(allowance, account, personalChat) {
  const included = allowance.included_microusd;
  const remaining = allowance.included_remaining_microusd;
  const purchased = allowance.purchased_remaining_microusd;
  if (![included, remaining, purchased].every(n => Number.isSafeInteger(n) && n >= 0)) {
    return tr("プランのAI利用枠を取得できません。");
  }
  const pct = included > 0 ? (remaining * 100) / included : 0;
  const balance = pct > 0 && pct < 1 ? tr("残り1%未満") : tr("残り {0}%", { 0: Math.floor(pct) });
  const rows = [];
  if (allowance.period_end) rows.push([tr("付与分の期限"), acctDate(allowance.period_end, "Asia/Tokyo")]);
  if (purchased > 0 && Number.isSafeInteger(allowance.purchased_next_expiry)) {
    rows.push([tr("追加購入分の次の期限"), acctDate(allowance.purchased_next_expiry, "Asia/Tokyo")]);
  }
  const offer = account.topup;
  const buy = !ACCT.pending && account.plan?.active && account.plan.ai && offer && account.topup_url && Number.isSafeInteger(offer.price_jpy) && offer.price_jpy > 0
    && Number.isSafeInteger(offer.credit_microusd) && offer.credit_microusd > 0;
  const noBalance = remaining === 0 && purchased === 0;
  const exhausted = buy ? tr("AI利用枠を使い切りました。追加購入か次回の付与で再開できます。自動で追加料金はかかりません。")
    : tr("AI利用枠を使い切りました。次回の付与で再開できます。自動で追加料金はかかりません。");
  return `<div class="set-block"><small class="sub">${tr("毎月のAI利用枠")}</small>
    <strong class="usage-balance">${balance}</strong>
    ${purchased > 0 ? `<small class="sub">${tr("追加購入分も利用できます。")}</small>` : ""}
    ${typeof personalChat === "boolean" ? `<small class="sub">${personalChat ? tr("このPCのチャットは個人APIキーを使います。") : tr("このPCのチャットはプランの利用枠を使います。")}</small>` : ""}
    ${noBalance ? `<p>${exhausted}</p>` : ""}
    ${rows.length ? `<dl class="setup-dl">${rows.map(([label, value]) => `<dt>${label}</dt><dd>${value}</dd>`).join("")}</dl>` : ""}</div>
    ${buy ? `<div class="set-block"><div class="acct-actions"><a class="btn primary" href="${esc(account.topup_url)}" target="_blank" rel="noopener" data-acct-topup>${tr("AI利用枠を追加購入")} · Stripe ↗</a>
      <small class="sub">${tr("{0}（1回払い）", { 0: acctYen(offer.price_jpy) })} · ${included ? tr("月の付与分の約{0}%・購入から6か月有効", { 0: Number((offer.credit_microusd * 100 / included).toFixed(1)) }) : tr("購入から6か月有効")}</small></div>
      ${account.test ? `<small class="sub">${tr("テスト中・請求は発生しません")}</small>` : ""}</div>` : ""}`;
}

function localUsageCard(ai) {
  if (SETTINGS.error) return `<section class="panel reveal"><div class="panel-head">${tr("使用量を取得できません")}
    <button class="btn sm" data-settings-reload>${tr("再試行")}</button></div></section>`;
  const q = ai.quota;
  let summary = tr("読み込み中…");
  let renewal = "";
  if (ai.bridge_ai && !ai.usage) summary = tr("使用量を取得できません");
  else if (ai && !ai.bridge_ai) summary = tr("DayShirube AI はオフです");
  else if (q) {
    summary = tr("残り {0}%", { 0: q.remaining_pct });
    const [year, month] = q.month.split("-").map(Number);
    const date = new Date(year, month, 1).toLocaleDateString(uiLocale(), { month: "long", day: "numeric" });
    renewal = tr("月枠の更新は {0}", { 0: date });
  } else if (ai) summary = tr("予算目安は未設定です");
  const title = I.spark + tr("このPCの予算目安");
  let action = "";
  if (ai && !ai.bridge_ai) action = `<a class="btn sm" href="#/settings?tab=ai" data-set-tab="ai">${tr("設定 → AI")}</a>`;
  const header = ai.bridge_ai
    ? usageDisclosure("budget", title, tr("予算の設定"),
      (q && ai.usage ? settingsQuotaAmounts(q) : "") + settingsQuotaControls(ai))
    : `<div class="panel-head"><h2>${title}</h2>${action}</div>`;
  return `<section class="panel reveal usage-budget">${header}
    <div class="set-block"><b>${summary}</b>${renewal ? `<small class="sub">${renewal}</small>` : ""}
      <small class="sub">${tr("自分のAPIキーで使う月の予算です。")}${q && ai.bridge_ai ? tr("目安に達すると、チャットは軽量モデルに切り替わります。") : ""}</small></div></section>`;
}

function usageBreakdown(usage) {
  const total = usage.groups.reduce((sum, item) => sum + item.cost, 0);
  const rows = usage.groups.map(({ purpose, count, cost, unknown_price_count }) => {
    const share = total ? (cost / total).toLocaleString(uiLocale(), { style: "percent", maximumFractionDigits: 1 }) : "—";
    const recorded = purpose === "agent" ? tr("{0} 会話", { 0: count }) : tr("{0} 回", { 0: count });
    return `<div class="set-agent"><b>${tr(USAGE_PURPOSE[purpose] || "その他")}</b><span class="memo-spacer"></span>
      <small class="sub">${recorded}</small><b>${share}${unknown_price_count ? ` · ${tr("単価不明")}` : ""}</b></div>`;
  });
  return `<section class="panel reveal"><div class="panel-head"><h2>${I.chart}${tr("今月の用途別内訳")}</h2></div>
    ${rows.length ? `<p class="sub">${tr("このPCの推定API原価に占める割合です。自動処理も含みます。")}</p>${rows.join("")}`
      : `<p class="sub">${tr("今月の利用記録はまだありません。")}</p>`}</section>`;
}
