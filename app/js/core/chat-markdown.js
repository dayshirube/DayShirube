/* Bridge — 自分の発言と送信前プレビューの Markdown（PC・スマホ共通） */
"use strict";

const chatUserBodies = new WeakMap();

function chatUserMarkdown(text) {
  if (!text?.trim()) return "";
  if (!window.marked || !window.DOMPurify) return esc(text).replace(/\n/g, "<br>");
  const renderer = new marked.Renderer();
  // 発言と下書きは普通の Markdown として読み、返事用のカードや外部画像は起動しない。
  renderer.html = ({ text }) => esc(text);
  renderer.image = ({ text }) => esc(text);
  const html = marked.parse(text, { gfm: true, breaks: true, renderer });
  return DOMPurify.sanitize(html, { ALLOW_DATA_ATTR: false });
}

function chatUserHtml(message) {
  let cached = chatUserBodies.get(message);
  if (!cached || cached.text !== message.text) {
    const { body, files } = attachSplit(message.text);
    const html = body.trim() ? `<div class="chat-user-markdown">${chatUserMarkdown(body)}</div>` : "";
    cached = { text: message.text, files, html };
    chatUserBodies.set(message, cached);
  }
  return attachBubbleHtml(cached.files) + cached.html;
}

function chatMarkdownButton(classes, icon) {
  const label = esc(tr("Markdown プレビュー"));
  return `<button type="button" class="${classes}" data-chat-markdown aria-haspopup="dialog" aria-label="${label}" title="${label}">${icon}</button>`;
}

document.addEventListener("click", (event) => {
  const button = event.target.closest?.("[data-chat-markdown]");
  if (!button) return;
  const input = button.closest(".chat-box, .m-chat-row")?.querySelector("textarea");
  const title = esc(tr("Markdown プレビュー"));
  const dialog = document.createElement("dialog");
  dialog.className = "chat-markdown-preview";
  dialog.setAttribute("aria-labelledby", "chat-markdown-title");
  dialog.innerHTML = `<form method="dialog"><h2 id="chat-markdown-title">${title}</h2><button autofocus>${esc(tr("閉じる"))}</button></form>
    <div class="chat-user-markdown" tabindex="0">${chatUserMarkdown(input?.value) || `<p>${esc(tr("メッセージを入力してください"))}</p>`}</div>`;
  dialog.addEventListener("keydown", (e) => e.stopPropagation());
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
});
