/* Colours for code blocks in rendered Markdown (desktop and mobile): chat, documents, memos, lessons.
 * Only blocks that name a known language (```js, ```python …) are coloured, so plain text is never guessed at.
 * highlight.js (app/vendor/highlight.min.js) is loaded the first time such a block appears; until then the code stays plain.
 * Editors are left alone. The colours follow the app's light and dark themes (code-highlight.css). */
"use strict";

const HL = { loading: null, done: new Map() };
const HL_SKIP = ".ProseMirror, [contenteditable=true], textarea, .monaco-editor";
const hlLang = (code) => {
  if (code.dataset.hlLang !== undefined) return code.dataset.hlLang;   // set by the shell switch (chat-shell.js)
  const m = /(?:^|\s)lang(?:uage)?-([\w+#.-]+)/.exec(code.className + " " + (code.parentElement?.className || ""));
  return (m?.[1] || code.dataset.language || "").toLowerCase();
};
function hlLoad() {
  const one = (src) => new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = rej; document.head.append(s); });
  return HL.loading ||= one("vendor/highlight.min.js")
    .then(() => Promise.allSettled(["vendor/highlight-powershell.min.js", "vendor/highlight-dockerfile.min.js"].map(one)))
    .catch((e) => { HL.loading = null; throw e; });
}
// The same block is painted again on every chunk of a streamed reply, so each result is kept
function hlHtml(lang, text) {
  const key = lang + "\n" + text;
  let html = HL.done.get(key);
  if (html === undefined) {
    try { html = hljs.highlight(text, { language: lang, ignoreIllegals: true }).value; } catch { html = null; }
    if (HL.done.size >= 300) HL.done.delete(HL.done.keys().next().value);
    HL.done.set(key, html);
  }
  return html;
}
function hlPaint(code) {
  const text = code.textContent;
  if (code.dataset.hl === text || !code.isConnected || code.closest(HL_SKIP)) return;
  const lang = hlLang(code);
  if (!lang || !window.hljs?.getLanguage(lang)) return;
  const html = hlHtml(lang, text);
  if (html == null) return;
  code.innerHTML = html;   // highlight.js escapes the code; it only adds <span class="hljs-…">
  code.dataset.hl = text;
  code.classList.add("hljs");
}
function hlFind(node, out) {
  if (node.nodeType === 3) node = node.parentElement;
  if (node?.nodeType !== 1) return;
  const own = node.closest?.("pre > code");
  if (own) out.add(own);
  else node.querySelectorAll?.("pre > code").forEach((c) => out.add(c));
}
let hlWant = false;
new MutationObserver((changes) => {
  const found = new Set();
  for (const ch of changes) {
    const t = ch.target.nodeType === 3 ? ch.target.parentElement : ch.target;
    if (t?.closest?.("pre > code") || t?.nodeName === "PRE") hlFind(t, found);   // code changed in place (shell switch, streaming)
    for (const n of ch.addedNodes) hlFind(n, found);
  }
  const todo = [...found].filter((c) => c.dataset.hl !== c.textContent && hlLang(c) && !c.closest(HL_SKIP));
  if (!todo.length) return;
  if (window.hljs) { todo.forEach(hlPaint); return; }   // before the next paint, so a streamed answer does not flicker
  if (hlWant) return;
  hlWant = true;
  hlLoad().then(() => document.querySelectorAll("pre > code").forEach(hlPaint), () => {}).finally(() => { hlWant = false; });
}).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
