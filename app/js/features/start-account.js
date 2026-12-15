/* Link this PC to the DayShirube account without leaving Getting started.
 * Reuses the account settings flow (settings-account.js): the buttons and the pairing poll are the same. */
"use strict";

const startAccountLeft = (pend) => tr("あと {0} 分", { 0: Math.max(1, Math.ceil((pend.expires - Date.now() / 1000) / 60)) });

// hint: a short line shown above the buttons before linking starts.
// query: appended to the browser link (the subscribe step passes "&plan=…" to continue to checkout).
function startAccountLink(hint = "", query = "") {
  if (!ACCT.data && !ACCT.error) loadAccount();
  const a = ACCT.data;
  const pend = a?.pairing;
  if (pend) {
    accountPoll();
    const code = String(pend.code);
    return `<div class="start-account is-pairing" data-start-account aria-live="polite">
      <div class="start-account-code">
        <span class="start-account-label">${tr("PC の確認番号")}</span>
        <span class="start-account-num"><code dir="ltr">${esc(code.slice(0, 4))} ${esc(code.slice(4))}</code>${copyBtn(code, tr("番号をコピーしました"))}</span>
        <small>${tr("メールに届く6桁のコードとは別です")}</small>
      </div>
      <p class="start-account-wait"><span>${tr("ブラウザに同じ番号が出たら［この PC をつなぐ］を押してください")
        .replace(/^(.+?出たら)(.+)$/, '<span class="start-account-phrase">$1</span><span class="start-account-phrase">$2</span>')}</span></p>
      <div class="start-account-acts">
        <a class="btn sm" href="${esc(pend.verify_url + query)}" target="_blank" rel="noopener">${tr("ブラウザで開き直す")}${I.arrow || ""}</a>
        <button type="button" class="btn sm acct-quiet" data-acct-cancel ${ACCT.busy ? "disabled" : ""}>${tr("やめる")}</button>
        <span class="start-account-left">${startSpinner()}<span data-start-account-left>${startAccountLeft(pend)}</span></span>
      </div></div>`;
  }
  const dis = ACCT.busy || ACCT.retryAt > Date.now() ? "disabled" : "";
  if (a?.key_invalid) return `<div class="start-account" data-start-account>
    <small>${tr("この PC の鍵が使えなくなりました。つなぎ直してください。")}</small>
    <div class="start-account-acts"><button type="button" class="btn primary" data-acct-reconnect ${dis}>${tr("つなぎ直す")}</button></div></div>`;
  return `<div class="start-account" data-start-account>
    ${hint ? `<small>${hint}</small>` : ""}
    ${a ? acctStartNotice(a) : ""}
    <div class="start-account-acts">
      <button type="button" class="btn" data-acct-connect ${dis}>${tr("アカウントを持っている")}</button>
      <button type="button" class="btn primary" data-acct-connect data-new="1" ${dis}>${tr("はじめて使う")}${I.arrow}</button>
    </div></div>`;
}

const startAccountNeeded = () => !!ACCT.data && (!ACCT.data.linked || !!ACCT.data.pairing || !!ACCT.data.key_invalid);

// Called on each pending poll: update the time left without redrawing the wizard.
function startAccountTick() {
  const el = document.querySelector("[data-start-account-left]"), pend = ACCT.data?.pairing;
  if (el && pend) el.textContent = startAccountLeft(pend);
}
