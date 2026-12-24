/* Bridge — 自分の発言と送信前プレビューの Markdown（PC・スマホ共通） */
"use strict";

// Protect drafts and queued messages before the server-side check. Never store
// credentials in the browser to perform a comparison.
function chatRedactKeys(text) {
  return typeof text === "string" ? text.replace(
    /(?:[rs]k_(?:live|test)_|whsec_)[A-Za-z0-9_-]{12,}|(?<![A-Za-z0-9_])sk-[A-Za-z0-9_-]{20,}/g,
    "[REDACTED]"
  ) : text;
}

const chatUserBodies = new WeakMap();

function chatChecklists(root) {
  for (const list of root.querySelectorAll("ul, ol")) {
    const unordered = list.tagName === "UL";
    const items = Array.from(list.children);
    let checks = 0;
    for (const item of items) {
      const checkbox = item.querySelector(":scope > input[type=checkbox][disabled]:first-child, :scope > p:first-child > input[type=checkbox][disabled]:first-child");
      if (!checkbox) continue;
      item.classList.add("chat-check-item");
      checkbox.classList.add("chat-check-box");
      if (unordered) item.setAttribute("role", "listitem");
      checks++;
    }
    if (unordered && checks) {
      list.setAttribute("role", "list");
      if (checks === items.length) list.classList.add("chat-checklist");
    }
  }
}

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
  dialog.innerHTML = `<form method="dialog"><h2 id="chat-markdown-title">${title}</h2>${DSUI.closeButton({ submit: true, attrs: "autofocus" })}</form>
    <div class="chat-user-markdown" tabindex="0">${chatUserMarkdown(input?.value) || `<p>${esc(tr("メッセージを入力してください"))}</p>`}</div>`;
  dialog.addEventListener("keydown", (e) => e.stopPropagation());
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
});

// 入力中のカーソル・選択・取り消しは textarea が管理する。装飾の側も原文と同じ文字幅で描く。
function chatDraftMarkup(text) {
  let fence = "";
  let styled = false;
  const mark = (value) => `<span class="chat-draft-mark">${esc(value)}</span>`;
  const rows = text.split("\n").map((line) => {
    const delimiter = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (delimiter && delimiter[1][0] === fence[0] && delimiter[1].length >= fence.length && !delimiter[2].trim()) {
        fence = "";
        return mark(line);
      }
      return `<span class="chat-draft-code">${esc(line)}</span>`;
    }
    if (delimiter) {
      fence = delimiter[1];
      styled = true;
      return mark(line);
    }
    const prefix = line.match(/^( {0,3}#{1,6}(?=\s|$)|[ \t]*(?:[-+*]|\d+[.)])(?=\s))/);
    const body = prefix ? line.slice(prefix[0].length) : line;
    let at = 0, html = "";
    for (const token of body.matchAll(/(`+)([^`]+?)\1(?!`)|(?<!\\)(\*\*|__)(?=\S)(.+?)(?<=\S)\3/g)) {
      const [, code, snippet, bold, strong] = token;
      html += esc(body.slice(at, token.index)) + mark(code || bold)
        + `<span class="chat-draft-${code ? "code" : "strong"}">${esc(snippet ?? strong)}</span>` + mark(code || bold);
      at = token.index + token[0].length;
      styled = true;
    }
    html += esc(body.slice(at));
    if (!prefix) return html;
    styled = true;
    const bullet = prefix[0].match(/^([ \t]*)([-+*])$/);
    if (bullet) return esc(bullet[1]) + `<span class="chat-draft-bullet">${bullet[2]}</span>` + html;
    return mark(prefix[0]) + (prefix[0].includes("#") ? `<span class="chat-draft-heading">${html}</span>` : html);
  });
  // 最後が改行でも textarea と同じ行数を確保する。
  return styled ? rows.join("\n") + "\n" : "";
}

const chatDraftComposition = new WeakSet();

function chatDraftSync(input, repaint = true) {
  const box = input?.closest(".chat-draft");
  if (!box) return;
  const mirror = box.querySelector(".chat-draft-mirror");
  const composing = chatDraftComposition.has(input);
  if (!composing && repaint && mirror.source !== input.value) {
    const formatted = chatDraftMarkup(input.value);
    if (formatted && window.DOMPurify) {
      mirror.replaceChildren(DOMPurify.sanitize(formatted, {
        ALLOWED_TAGS: ["span"], ALLOWED_ATTR: ["class"], ALLOW_DATA_ATTR: false, RETURN_DOM_FRAGMENT: true
      }));
    } else mirror.replaceChildren();
    mirror.source = input.value;
  }
  const selecting = input === document.activeElement && input.selectionStart !== input.selectionEnd;
  box.classList.toggle("formatted", !box.hasAttribute("data-draft-raw") && !selecting && !composing && !!mirror.firstChild);
  mirror.style.width = input.clientWidth + "px";
  mirror.scrollTop = input.scrollTop;
}

const chatDraftResize = typeof ResizeObserver === "function" ? new ResizeObserver((entries) => {
  for (const { target } of entries) chatDraftSync(target.querySelector("textarea"), false);
}) : null;

function chatDraftObserve() {
  if (!chatDraftResize) return;
  chatDraftResize.disconnect();
  document.querySelectorAll(".chat-draft").forEach((box) => chatDraftResize.observe(box));
}

for (const event of ["scroll", "focusin", "focusout", "select", "keyup", "click"]) {
  document.addEventListener(event, (e) => {
    if (e.target.matches?.(".chat-draft textarea")) chatDraftSync(e.target, false);
  }, true);
}
document.addEventListener("selectionchange", () => {
  const input = document.activeElement;
  if (input?.matches(".chat-draft textarea")) chatDraftSync(input, false);
});
for (const event of ["compositionstart", "compositionend"]) {
  document.addEventListener(event, (e) => {
    const input = e.target;
    if (!input.matches?.(".chat-draft textarea")) return;
    if (event === "compositionstart") chatDraftComposition.add(input);
    else chatDraftComposition.delete(input);
    chatDraftSync(input);
  }, true);
}
