/* DayShirube — AI からの依頼カード
 * AI が返事に ```delegate（1行目に「to: codex」、2行目から依頼文）を書くと、依頼カードにする。
 * 本人が［依頼する］を押したときだけ、新しいチャットが依頼元と同じフォルダで動き、結果が届くと元の会話が再開する（chat-requests.js・28_chat_requests.py）。
 * 依頼 ID は会話・相手・依頼文から決まるので、2回押しても1件だけ。書き方は tools/parts/16_chat.py の CHAT_CHOICES で AI に伝えている。 */
"use strict";

function chatDelegateParse(text) {
  const lines = text.replace(/\s+$/, "").split("\n");
  const head = lines[0]?.match(/^\s*(?:to|宛先|依頼先)\s*[:：]\s*([\w.-]+)\s*$/i);
  const agent = head ? head[1].toLowerCase() : "";
  const message = (head ? lines.slice(1) : lines).join("\n").trim();
  return { agent, message };
}

// 会話・相手・依頼文から決まる 32 桁の依頼 ID（同期で出せる簡単なハッシュ。サーバーは同じ ID の再送を1件として扱う）
function chatDelegateId(session, agent, message) {
  const text = `${session}\n${agent}\n${message}`;
  return [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b].map((seed) => {
    let h = seed >>> 0;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
    return ((h ^ (h >>> 13)) >>> 0).toString(16).padStart(8, "0");
  }).join("");
}

const chatDelegateLabel = (id) => CH.agents?.find((a) => a.id === id)?.label || (id === "claude" ? "Claude Code" : id);

// chatReplyHtml から呼ぶ。流している途中は押せない形で出す
function chatDelegateDom(root, complete) {
  let found = false;
  for (const code of root.querySelectorAll("pre > code.language-delegate")) {
    const { agent, message } = chatDelegateParse(code.textContent);
    if (!message) continue;
    const to = agent || CH.agents?.find((a) => a.ok)?.id || "claude";
    const ok = CH.agents ? CH.agents.some((a) => a.id === to && a.ok) : true;
    const box = document.createElement("div");
    box.className = "chat-delegate-card";
    box.dataset.delegateAgent = to;
    box.dataset.delegateMessage = message;
    box.innerHTML = `<p class="chat-delegate-head">${esc(tr("{0} に頼む（新しいチャット）", { 0: chatDelegateLabel(to) }))}</p>
      <div class="chat-delegate-msg">${esc(message)}</div>
      <p class="chat-delegate-note">${esc(ok ? tr("押すと同じフォルダで新しいチャットが動き、終わると結果がこの会話に届いて続きます。")
        : tr("{0} が見つからないため頼めません。", { 0: chatDelegateLabel(to) }))}</p>
      <p class="chat-delegate-note" data-delegate-review hidden>${esc(tr("結果が戻ると、この会話で確認まで続けます"))}</p>
      <div class="chat-delegate-btns">
        <button type="button" class="btn sm primary" data-delegate-approve ${complete && ok ? "" : "disabled"}>${tr("依頼する")}</button>
        <button type="button" class="btn sm" data-delegate-edit ${complete ? "" : "disabled"}>${tr("直してから頼む")}</button>
      </div>`;
    code.parentElement.replaceWith(box);
    found = true;
  }
  if (found && complete) requestAnimationFrame(() => chatDelegateSync());
}

function chatDelegateSent(card, sent = true) {
  card.classList.toggle("sent", sent);
  for (const b of card.querySelectorAll("button")) b.disabled = sent;
  const ok = card.querySelector("[data-delegate-approve]");
  if (ok) ok.textContent = sent ? tr("依頼しました") : tr("依頼する");
}

// Match each card to the saved requests: "sent" once requested, and sendable again after the request is cancelled.
// Called after a repaint and whenever the requests are reloaded.
function chatDelegateSync() {
  for (const card of document.querySelectorAll(".chat-main[data-pane] .chat-delegate-card")) {
    const session = CH.panes[+card.closest(".chat-main[data-pane]").dataset.pane]?.cur;
    const rows = session && CHAT_BOT_REQUESTS.bySession.get(session);
    if (!rows) continue;
    const id = chatDelegateId(session, card.dataset.delegateAgent, card.dataset.delegateMessage);
    const matches = rows.filter((r) => r.batch_id === id);
    const sent = matches.length > 0;
    card.querySelector("[data-delegate-review]").hidden = !matches.some((r) => r.resume_review);
    if (sent !== card.classList.contains("sent")) chatDelegateSent(card, sent);
  }
}

document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-delegate-approve],[data-delegate-edit]");
  if (!b || b.disabled) return;
  const card = b.closest(".chat-delegate-card");
  const pane = b.closest(".chat-main[data-pane]");
  if (!card || !pane) return;
  chatActivate(+pane.dataset.pane);
  const session = CH.panes[+pane.dataset.pane]?.cur;
  if (!session) return;
  const { delegateAgent: agent, delegateMessage: message } = card.dataset;
  if (b.hasAttribute("data-delegate-edit")) {
    openDelegateDialog({ session, message, target: `new-chat|${agent}` }).catch((err) => toast(tr(err.message), "err"));
    return;
  }
  b.disabled = true;
  postChatBotRequest(session, { action: "delegate", request: chatDelegateId(session, agent, message),
    targets: [{ kind: "new-chat", id: agent, message }], auto_resume: true })
    .then(() => { chatDelegateSent(card); toast(tr("{0} に頼みました", { 0: chatDelegateLabel(agent) })); })
    .catch((err) => { b.disabled = false; toast(tr(err.message), "err"); });
});
