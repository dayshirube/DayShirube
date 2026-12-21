/* DayShirube — チャット・資料の本文を押せる・見やすい形にする
 * AI の書き方は変えずに、HTML を整える（PC: chat-content.js・docs-widgets.js、スマホ: js/mobile/inline.js から呼ぶ）。
 *   - タスクの番号（BRIDGE-41 など。あるタスクだけ）→ 状態の色の付いた札。押すとタスクが開く
 *   - 注記（> [!NOTE] / [!TIP] / [!IMPORTANT] / [!WARNING] / [!CAUTION]。GitHub と同じ書き方）→ 色付きの枠
 *   - コードの書式のパス（`docs/screens.md:565` など。/ を含むもの）→ 押すと資料のビューアで開く。コードなら行へ移る
 * PC とスマホで違うところ（タスクの探し方・押したときの属性・アイコン・パスの開き方）は CIN_HOST で差し替える。 */
"use strict";

// 注記の見出し。「注意」「危険」は en.js で危険度の段階（Elevated・Critical）と訳しているので、tr を通さず組で持つ（英語は GitHub と同じ）
const CIN_ALERTS = {
  note: { ja: "補足", en: "Note" }, tip: { ja: "ヒント", en: "Tip" }, important: { ja: "大事", en: "Important" },
  warning: { ja: "注意", en: "Warning" }, caution: { ja: "危険", en: "Caution" },
};
const cinAlertLabel = (kind) => CIN_ALERTS[kind][typeof uiLanguage === "string" && uiLanguage] || CIN_ALERTS[kind].ja;
const CIN_TASK_RE = /\b[A-Z][A-Z0-9]*-\d+\b/g;
const CIN_TEXT_DOC_RE = /\.(md|markdown|html?|pdf|pptx|docx|drawio(?:\.svg)?|svg|png|jpe?g|gif|webp)$/i;
// 既定は PC（BY_ID・STATUS・I は core、[data-task] は boot.js、[data-doc] は boot.js が開く）
const CIN_HOST = {
  find: (id) => (typeof BY_ID === "object" && BY_ID ? BY_ID[id] : null),
  label: (st) => (typeof STATUS === "object" ? STATUS[st] || STATUS.todo : st || ""),
  taskAttr: "task",
  icon: (kind) => (typeof I !== "object" ? "" : kind === "warning" || kind === "caution" ? I.alert : kind === "tip" ? I.check : I.target),
  docRe: () => (typeof CHAT_DOC_RE !== "undefined" ? CHAT_DOC_RE : null),
  home: () => (typeof D === "object" && D?.home) || "",
  // パスのボタンの属性。行番号はコードのときだけ
  pathAttrs: (full, line) => ({ doc: full, ...(line && !CIN_TEXT_DOC_RE.test(full) ? { docLine: line } : {}) }),
  pathClass: "chat-path",
};

function cinTaskChip(id, t) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "chat-task st-" + (t.status || "todo");
  b.dataset[CIN_HOST.taskAttr] = id;
  b.title = `${tr(CIN_HOST.label(t.status))} ・ ${t.title}`;
  b.innerHTML = `<i></i>${esc(id)}`;
  return b;
}

function cinTasks(root) {
  const find = CIN_HOST.find;
  // コードの書式に番号だけが入っているとき（`BRIDGE-41`）
  for (const code of root.querySelectorAll("code")) {
    if (code.closest("pre, a, button")) continue;
    const id = code.textContent.trim(), t = /^[A-Z][A-Z0-9]*-\d+$/.test(id) && find(id);
    if (t) code.replaceWith(cinTaskChip(id, t));
  }
  // 地の文
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest("pre, code, a, button, ds-diagram, .cpv, .chat-choices, .m-choices") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes = [];
  while (walker.nextNode()) if (/\b[A-Z][A-Z0-9]*-\d+\b/.test(walker.currentNode.nodeValue)) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.nodeValue, frag = document.createDocumentFragment();
    let last = 0, hit = false;
    for (const m of text.matchAll(CIN_TASK_RE)) {
      const t = find(m[0]); if (!t) continue;
      frag.append(text.slice(last, m.index), cinTaskChip(m[0], t));
      last = m.index + m[0].length; hit = true;
    }
    if (!hit) continue;
    frag.append(text.slice(last));
    node.replaceWith(frag);
  }
}

function cinAlerts(root) {
  for (const q of root.querySelectorAll("blockquote")) {
    const p = q.firstElementChild;
    if (!p || p.tagName !== "P") continue;
    const first = p.firstChild;
    const m = first?.nodeType === Node.TEXT_NODE && first.nodeValue.match(/^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*\n?/i);
    if (!m) continue;
    const kind = m[1].toLowerCase();
    first.nodeValue = first.nodeValue.slice(m[0].length);
    if (!first.nodeValue) { first.remove(); if (p.firstChild?.nodeName === "BR") p.firstChild.remove(); }
    if (!p.textContent.trim() && !p.querySelector("img")) p.remove();
    const box = document.createElement("div");
    box.className = "chat-alert k-" + kind;
    box.innerHTML = `<div class="chat-alert-head">${CIN_HOST.icon(kind)}<span>${cinAlertLabel(kind)}</span></div>`;
    box.append(...q.childNodes);
    q.replaceWith(box);
  }
}

// resolve: 相対パス → 絶対パス（PC のチャットは会話のフォルダから。資料は docs-widgets.js、スマホは inline.js が渡す）
function cinPaths(root, cwd, resolve = (src) => chatLocalFile(src, cwd)?.path) {
  if (typeof SERVED !== "undefined" && !SERVED) return;
  const re = CIN_HOST.docRe(); if (!re) return;
  for (const code of root.querySelectorAll("code")) {
    if (code.closest("pre, a, button")) continue;
    const raw = code.textContent.trim();
    const m = raw.match(/^(~?[\w.@~-]*\/[^\s:`'"]+?)(?::(\d+))?(?::\d+)?$/);
    if (!m || !re.test(m[1])) continue;
    const home = CIN_HOST.home();
    const src = m[1].startsWith("~/") && home ? home + m[1].slice(1) : m[1];
    const full = resolve(src);
    if (!full) continue;
    const b = document.createElement("button");
    b.type = "button";
    b.className = CIN_HOST.pathClass;
    Object.assign(b.dataset, CIN_HOST.pathAttrs(full, m[2]));
    b.title = tr("資料を開く") + "\n" + full;
    b.append(code.cloneNode(true));
    code.replaceWith(b);
  }
}

function chatInlineDom(root, cwd) {
  cinAlerts(root);
  cinPaths(root, cwd);
  cinTasks(root);
}

// コードのファイルは、開いたらその行へ（code-view.js の CODEV.jump。開く処理は boot.js の [data-doc] が受け持つ）
document.addEventListener("click", (e) => {
  const b = e.target instanceof Element && e.target.closest("[data-doc-line]");
  if (b && typeof CODEV === "object") CODEV.jump = +b.dataset.docLine;
}, true);
