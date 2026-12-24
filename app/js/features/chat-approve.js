/* DayShirube — チャットの承認カード（［許可］［拒否］）
 * 許可が要る操作の前に、サーバー（tools/chat_approve.py）がイベント approve を送る。カードを出し、押した答えを返す。
 * 答えるまで AI はその操作の前で待つ。答えたあとはイベント approved で「許可しました」などに変わる。 */
"use strict";

const chatWaitingApproval = (run) => run?.msgs.findLast((m) => m.role === "approve" && m.job === run.job && m.answer === undefined);

// chat.js の chatPoll から: 届いたイベントを会話に足す
function chatApproveEvent(msgs, run, e) {
  if (e.k === "approve") {
    if (msgs.some((m) => m.role === "approve" && m.id === e.id)) return;
    const last = msgs[msgs.length - 1];
    if (last?.role === "assistant" && last.live) { if (last.text) last.live = false; else msgs.pop(); }
    msgs.push({ role: "approve", job: run.job, id: e.id, name: e.name, text: e.text, web: e.web, agent_label: e.agent_label, summary: e.summary, effects: e.effects, note: e.note, canRemember: e.can_remember, outside: e.outside, keyFiles: e.key_files, facts: e.facts, unsandboxed: e.unsandboxed, hasCommand: e.has_command });
  } else if (e.k === "approved") {
    const m = msgs.find((x) => x.role === "approve" && x.id === e.id);
    if (m) { m.answer = e.allow; m.expired = e.expired; m.remembered = e.remembered; m.busy = false; }
  }
}
function chatApproveHtml(m) {
  const open = m.answer === undefined && CH.runs[m.job];
  const tool = `<span class="chat-approve-tool">${esc(approvalOperation(m))}</span>`;
  if (!open) {   // 答えたあとは、ツールの行と同じ小さな1行にする
    const [cls, icon, label] = m.answer === true ? ["ok", I.check, tr(m.remembered ? "許可を記憶しました" : "許可しました")]
      : m.expired ? ["ng", I.shield, tr("時間切れのため拒否しました")]
      : m.answer === false ? ["ng", I.shield, tr("拒否しました")]
      : ["", I.shield, tr("答えずに終わりました")];
    const what = m.note ? `<span class="chat-approve-what" dir="auto">${esc(m.note)}</span>`
      : `${tool}${m.text ? `<code class="chat-approve-text">${esc(m.text)}</code>` : ""}`;
    return `<div class="chat-approve done ${cls}" data-approve-id="${esc(m.id)}">${icon}<span class="chat-approve-state">${label}</span>${what}</div>`;
  }
  const text = approvalPreview(m);
  const preview = text ? `<code class="chat-approve-text">${esc(text)}</code>` : "";
  const data = `data-job="${esc(m.job)}" data-id="${esc(m.id)}" ${m.busy ? "disabled" : ""}`;
  const conversation = m.canRemember === "conversation";   // a destination after outside text (chat-outside.js), or a key file
  const rememberLabel = m.canRemember && (conversation && m.keyFiles ? tr("この会話では、表示されたファイルを次回から確認せずに読めます")
    : conversation ? tr("この会話では、表示された送信先への同じ種類の操作を次回から確認しません")
    : tr("DayShirube の起動中は、同じフォルダ・許可モードで同じ操作を自動で許可します"));
  const remember = m.canRemember && chatAppOk()
    ? `<button type="button" class="btn sm" data-chat-approve="remember" ${data} title="${esc(rememberLabel)}" aria-description="${esc(rememberLabel)}">${conversation ? tr("この会話では許可") : tr("次回も許可")}</button>` : "";
  const command = m.hasCommand && chatAppOk() ? approvalCommandButton(m.id, m.job) : "";
  const shell = isShellTool(m.name);
  const terminal = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m4 5 7 7-7 7m9 0h7"/></svg>';
  const words = approvalHasWords(m) ? approvalWordsHtml(m, true) : "";
  return `<div class="chat-approve open" data-approve-id="${esc(m.id)}">
    <div class="chat-approve-head">
      ${aiOrb(true)}${approvalAgentHtml(m)}<b>${tr("許可しますか？")}</b>
      ${shell ? `<span class="chat-approve-tool">${terminal}${tr("ターミナル操作")}</span>` : tool}
    </div>
    ${words}
    ${preview}
    <div class="chat-approve-btns">${command}
      <div class="chat-approve-actions">
        <button type="button" class="btn sm chat-approve-deny" data-chat-approve="0" ${data}>${tr("拒否")}</button>
        ${remember}
        <button type="button" class="btn sm primary" data-chat-approve="1" ${data}>${I.check}${tr(approvalAllowKey(m))}</button>
      </div>
    </div>
  </div>`;
}
// Keep the card in place while inspecting the full command in chat or bots.
function approvalCommandButton(id, job) {
  const source = job === undefined ? "" : `data-job="${esc(job)}"`;
  return `<button type="button" class="btn sm chat-approve-command" data-approval-command="${esc(id)}" ${source} aria-haspopup="dialog">${I.expand}${tr("コマンド全文")}</button>`;
}
document.addEventListener("click", async (e) => {
  const button = e.target.closest?.("[data-approval-command]");
  if (!button) return;
  const { approvalCommand: id, job } = button.dataset;
  const path = job === undefined ? "/api/bots" : "/api/chat";
  const target = job === undefined ? { bot: botsCur()?.id } : { job };

  const dialog = document.createElement("dialog");
  dialog.className = "ask wide";
  dialog.setAttribute("aria-label", tr("コマンド全文"));
  dialog.innerHTML = `<form method="dialog">
    <h3>${tr("コマンド全文")}</h3>
    <div class="chat-approve-command-body" aria-live="polite">${loadingShape("lines")}</div>
    ${askActions(null, { cancel: tr("閉じる"), cancelAttrs: "autofocus" })}
  </form>`;
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  showDismissibleDialog(dialog);

  const body = dialog.querySelector(".chat-approve-command-body");
  try {
    const { command, cwd } = await api(path, { action: "approval-command", id, ...target });
    if (!dialog.open) return;
    const code = document.createElement("pre");
    code.tabIndex = 0;
    code.textContent = command;
    body.replaceChildren();
    if (cwd) {
      const location = document.createElement("div");
      location.textContent = tr("実行フォルダ: {0}", { 0: cwd });
      body.append(location);
    }
    body.append(code);
  } catch {
    if (dialog.open) body.textContent = tr("コマンド全文を取得できませんでした");
  }
});
document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-chat-approve]"); if (!b || b.disabled) return;
  const card = b.closest(".chat-approve, .approve-tray-card");
  card?.querySelectorAll("[data-chat-approve]").forEach((x) => (x.disabled = true));
  const remember = b.dataset.chatApprove === "remember";
  try { await api("/api/chat", { action: "approve", job: b.dataset.job, id: b.dataset.id,
    allow: b.dataset.chatApprove !== "0", ...(remember ? { remember } : {}) }); }
  catch (err) { card?.querySelectorAll("[data-chat-approve]").forEach((x) => (x.disabled = false)); toast(tr("答えを送れませんでした: {0}", { 0: err.message }), "err"); }
});
