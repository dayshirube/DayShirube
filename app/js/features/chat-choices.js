/* DayShirube — チャットの選択肢
 * AI が返事に ```choices（1行目に質問、続けて「- 選択肢」）を書くと、ボタンにする。押すとその文を次の発言として送る。
 * 書き方は tools/parts/16_chat.py の CHAT_CHOICES で AI に伝えている。答えたあとの選択肢は押せなくなる（styles.css）。 */
"use strict";

function chatChoicesParse(text) {
  const opts = [], ask = [];
  for (const line of text.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const m = line.match(/^(?:[-*・]|\d+[.)])\s*(.+)$/);
    if (m) opts.push(m[1].trim()); else if (!opts.length) ask.push(line);
  }
  // 「- 」を付け忘れた書き方: 質問（？で終わる行）が先頭にあればそれを質問に、残りを選択肢にする
  if (!opts.length && ask.length >= 2) {
    const head = /[?？]$/.test(ask[0]) ? ask.shift() : "";
    return { ask: head, opts: ask };
  }
  return { ask: ask.join(" "), opts };
}
// chatReplyHtml から呼ぶ。流している途中は押せない形で出す
function chatChoicesDom(root, complete) {
  if (complete) chatPlainChoices(root);
  chatOffersDom(root, complete);
  for (const code of root.querySelectorAll("pre > code.language-choices")) {
    const { ask, opts } = chatChoicesParse(code.textContent);
    if (!opts.length) continue;
    const box = document.createElement("div");
    box.className = "chat-choices";
    box.innerHTML = `${ask ? `<p class="chat-choices-ask">${esc(ask)}</p>` : ""}<div class="chat-choices-opts">${opts.map((o) =>
      `<button type="button" class="btn sm chat-choice" data-chat-choice="${esc(o)}" ${complete ? "" : "disabled"}>${esc(o)}</button>`).join("")}</div>`;
    code.parentElement.replaceWith(box);
  }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-chat-choice]"); if (!b || b.disabled) return;
  const pane = b.closest(".chat-main[data-pane]"); if (!pane) return;
  chatActivate(+pane.dataset.pane);
  if (chatLocked()) { toast(tr("処理中です。終わってから選んでください")); return; }
  chatSend(b.dataset.chatChoice);
});
