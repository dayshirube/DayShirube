/* Bridge — AI bot と話している最中の承認カード（［許可］［拒否］）。チャットの承認カード（chat-approve.js）と同じ見た目と答え方。
 * サーバーは tools/bots.py（Bots.asks。窓口は chat_approve.py）。答えるまで bot はその操作の前で待つ（3分で拒否）。 */
"use strict";

function botApproveHtml(m) {
  const tool = `<span class="chat-approve-tool">${esc(approvalOperation(m))}</span>`;
  const text = m.open ? approvalPreview(m) : m.text;
  const preview = text ? `<code class="chat-approve-text">${esc(text)}</code>` : "";
  if (!m.open) {   // 答えたあとは、小さな1行にする
    const [cls, icon, label] = m.answer === true ? ["ok", I.check, tr("許可しました")]
      : m.expired ? ["ng", I.shield, tr("時間切れのため拒否しました")]
      : m.answer === false ? ["ng", I.shield, tr("拒否しました")]
      : ["", I.shield, tr("答えずに終わりました")];
    return `<div class="chat-approve done ${cls}">${icon}<span class="chat-approve-state">${label}</span>${tool}${preview}</div>`;
  }
  const data = `data-id="${esc(m.id)}" ${BOTS.busy ? "disabled" : ""}`;
  const command = m.has_command ? approvalCommandButton(m.id) : "";
  const words = approvalHasWords(m) ? approvalWordsHtml({ ...m, keyFiles: m.key_files }, true) : "";
  return `<div class="chat-approve open">
    <div class="chat-approve-head">${aiOrb(true)}${approvalAgentHtml(m)}<b>${tr("許可しますか？")}</b>${tool}</div>
    ${words}
    ${preview}
    <div class="chat-approve-btns">${command}
      <div class="chat-approve-actions">
        <button type="button" class="btn sm chat-approve-deny" data-bot-approve="0" ${data}>${tr("拒否")}</button>
        <button type="button" class="btn sm primary" data-bot-approve="1" ${data}>${I.check}${tr(approvalAllowKey(m))}</button>
      </div>
    </div>
  </div>`;
}

document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-bot-approve]"); if (!b || b.disabled || route() !== "bots") return;
  b.closest(".chat-approve")?.querySelectorAll("[data-bot-approve]").forEach((x) => (x.disabled = true));
  botsAction({ action: "approve", bot: botsCur()?.id, id: b.dataset.id, allow: b.dataset.botApprove === "1" });
});
