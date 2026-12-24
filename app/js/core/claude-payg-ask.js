/* DayShirube: ask before a message is billed by usage (PC and phone).
 * The server stops the send with the code "claude-payg" when the plan's sign-in is gone (tools/claude_billing.py). */
"use strict";

/** Runs `post`. If the server stopped it over billing, ask, and send again only after "Send with pay as you go".
 *  login(): opens the sign-in (PC only). Without a yes the original error goes on, and the caller puts the draft back. */
async function claudePaygSend(post, { mobile = false, login = null } = {}) {
  try { return await post(); }
  catch (error) {
    if (error.code !== "claude-payg") throw error;
    const answer = await claudePaygAsk(mobile, !!login);
    if (answer === "login") login();
    if (answer !== "send") throw error;
    await api("/api/chat", { action: "claude-payg-ok" });
    return post();
  }
}
let claudePaygAsking = null;   // two windows sending at once share one question
function claudePaygAsk(mobile, canLogin) {
  return claudePaygAsking ||= new Promise((resolve) => {
    const btn = (value, label, cls = "") => `<button value="${value}" class="${mobile ? "m-btn" : "btn"} ${cls}">${esc(label)}</button>`;
    const quiet = mobile ? "ghost" : "";
    const dlg = document.createElement("dialog"); dlg.className = `ask secret-ask${mobile ? " mobile" : ""}`;
    dlg.setAttribute("aria-labelledby", "claude-payg-title");
    dlg.innerHTML = `<form method="dialog"><h3 id="claude-payg-title">${esc(tr("このまま送ると従量課金になります"))}</h3>
      <p class="ask-hint">${esc(tr("Claude のプランのログインが外れています。まだ送っていません。"))}${canLogin ? "" : `<br>${esc(tr("プランに戻すには、PC の DayShirube でログインしてください。"))}`}</p>
      <div class="ask-actions">${btn("cancel", tr("戻る"), canLogin ? quiet : "primary")}${btn("send", tr("従量課金で送る"), quiet)}${canLogin ? btn("login", tr("プランでログイン"), "primary") : ""}</div></form>`;
    document.body.appendChild(dlg);
    dlg.addEventListener("close", () => { claudePaygAsking = null; dlg.remove(); resolve(dlg.returnValue); }, { once: true });
    dlg.showModal(); dlg.querySelector(".primary").focus();
  });
}
