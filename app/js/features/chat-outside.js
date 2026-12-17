/* The mark on a conversation that has read outside text (tools/chat_outside.py).
 * It sits beside the conversation menu; pressing it lists what was read. */
"use strict";

const CHAT_OUTSIDE = {};   // conversation id -> { sources, at: last read, busy }
function chatOutsideSet(sid, sources) {
  if (!sid) return;
  CHAT_OUTSIDE[sid] = { sources: sources || [], at: Date.now() };
  chatOutsidePaint();
}
function chatOutsideLoad(sid) {
  const c = (CHAT_OUTSIDE[sid] ||= { sources: [] });
  if (!SERVED || c.busy || Date.now() - (c.at || 0) < 60000) return;
  c.busy = true;
  apiGet("/api/chat?outside=" + encodeURIComponent(sid))
    .then((r) => { if (CHAT_OUTSIDE[sid] === c) chatOutsideSet(sid, r.outside); })
    .catch(() => { c.busy = false; c.at = Date.now(); });
}
function chatOutsideHtml(sid) {
  if (!sid) return "";
  chatOutsideLoad(sid);
  const chip = chatOutsideChip(sid);
  return `<span class="chat-outside" data-chat-outside="${esc(sid)}" ${chip ? "" : "hidden"}>${chip}</span>`;
}
function chatOutsideChip(sid) {
  const sources = CHAT_OUTSIDE[sid]?.sources || [];
  return sources.length ? `<button type="button" class="btn sm" data-chat-outside-open="${esc(sid)}" aria-haspopup="dialog">${I.globe}${tr("外の文章あり")}</button>` : "";
}
function chatOutsidePaint() {
  document.querySelectorAll("[data-chat-outside]").forEach((el) => {
    const html = chatOutsideChip(el.dataset.chatOutside);
    if (el._h !== html) { el._h = html; el.hidden = !html; el.innerHTML = html; }
  });
}
document.addEventListener("click", (e) => {
  const button = e.target.closest?.("[data-chat-outside-open]"); if (!button) return;
  const sources = CHAT_OUTSIDE[button.dataset.chatOutsideOpen]?.sources || [];
  const dialog = document.createElement("dialog");
  dialog.className = "ask";
  dialog.setAttribute("aria-label", tr("外の文章あり"));
  dialog.innerHTML = `<form method="dialog">
    <h3>${tr("外の文章あり")}</h3>
    <p>${tr("この会話で Claude は次を読みました。外の文章には AI への偽の指示が混ざることがあるため、送信・公開・制限を外した実行の前に確認します。")}</p>
    <ul>${sources.map((s) => `<li>${esc(outsideName(s))}</li>`).join("")}</ul>
    <div class="ask-actions"><button class="btn" autofocus>${tr("閉じる")}</button></div>
  </form>`;
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  showDismissibleDialog(dialog);
});
