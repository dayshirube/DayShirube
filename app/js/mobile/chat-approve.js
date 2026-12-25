/* DayShirube スマホ — チャットの承認カード（［許可］［拒否］）。PC の js/features/chat-approve.js と同じ動き。
 * サーバー（tools/chat_approve.py）のイベント approve でカードを出し、押した答えを /api/chat の action: "approve" で返す。 */
"use strict";

function mchatApproveEvent(e) {
  if (e.k === "approve") {
    if (M.msgs.some((m) => m.role === "approve" && m.id === e.id)) return;
    const last = M.msgs[M.msgs.length - 1];
    if (last?.live && !last.text) M.msgs.pop(); else if (last) last.live = false;
    M.msgs.push({ role: "approve", job: M.run?.job, id: e.id, name: e.name, text: e.text, web: e.web, agent_label: e.agent_label, summary: e.summary, effects: e.effects, note: e.note, outside: e.outside, keyFiles: e.key_files, facts: e.facts, unsandboxed: e.unsandboxed });
    if (M.tab !== "chat") toast(tr("許可待ち"), { label: tr("開く"), run: () => { M.tab = "chat"; localStorage.setItem("m-tab", "chat"); render(); } });
  } else {
    const m = M.msgs.find((x) => x.role === "approve" && x.id === e.id);
    if (m) { m.answer = e.allow; m.expired = e.expired; }
  }
}
function mchatApproveHtml(m) {
  const open = m.answer === undefined && M.run?.job && M.run.job === m.job;
  const state = m.answer === true ? tr("許可しました") : m.expired ? tr("時間切れのため拒否しました")
    : m.answer === false ? tr("拒否しました") : tr("答えずに終わりました");
  const shell = open && isShellTool(m.name), text = open ? approvalPreview(m) : m.text;
  return `<div class="m-approve${open ? " open" : ""}"><div class="m-approve-head">${open ? aiOrb(true) + approvalAgentHtml(m) : ""}<b>${tr("許可しますか？")}</b> <small>${shell ? tr("ターミナル操作") : esc(approvalOperation(m))}</small></div>
    ${open && approvalHasWords(m) ? approvalWordsHtml(m, true) : ""}
    ${!open && m.note ? `<p dir="auto">${esc(m.note)}</p>` : text ? (shell ? `<code class="chat-approve-text">${esc(text)}</code>` : `<p>${esc(text)}</p>`) : ""}
    ${open ? `<div class="m-approve-btns"><button data-m-approve="1" data-job="${esc(m.job)}" data-id="${esc(m.id)}">${tr(approvalAllowKey(m))}</button><button data-m-approve="0" data-job="${esc(m.job)}" data-id="${esc(m.id)}">${tr("拒否")}</button></div>`
      : `<small class="m-approve-state">${state}</small>`}</div>`;
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-m-approve]"); if (!b || b.disabled) return;
  const btns = b.parentElement.querySelectorAll("button"); btns.forEach((x) => (x.disabled = true));
  try { await api("/api/chat", { action: "approve", job: b.dataset.job, id: b.dataset.id, allow: b.dataset.mApprove === "1" }); }
  catch (err) { btns.forEach((x) => (x.disabled = false)); toast(tr("答えを送れませんでした: {0}", { 0: err.message }), { err: true }); }
});
