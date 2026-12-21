/* Math in Markdown: $x^2$ and \(x^2\) in a sentence, $$ ... $$ and \[ ... \] on their own lines (desktop and mobile).
 * marked leaves the formula as text in .md-math, and KaTeX (app/vendor/katex/) draws it once it is on the page.
 * KaTeX is loaded the first time a formula appears. Without it the formula stays readable as text.
 * The memo editor keeps the same spans as written (third_party/toastui-editor/toastmark/src/commonmark/math.ts)
 * and draws them with mathEditPlugin below. */
"use strict";

// "$5 and $10" is not math: see the editor's math.ts for the rule
const MATH_INLINE = /^(?:\$\$(?!widget\d)([^\n$]+)\$\$|\$(?![\s$])((?:\\[^\n]|[^\n$\\])*(?<=\S))\$(?![A-Za-z0-9$])|\\\(([^\n]+?)\\\))/;
const MATH_BLOCK = /^ {0,3}(?:\$\$([^$]+?)\$\$|\\\[([\s\S]+?)\\\])[ \t]*(?:\n+|$)/;
// \( and \[ are also ordinary escaped brackets, so those need something that only a formula has
const mathLike = (tex) => /\\[a-zA-Z]|[\^=]|\b[a-zA-Z]_|^\s*[a-zA-Z]\s*$/.test(tex);
const mathTex = (m) => { const tex = m[1] ?? m[2]; return tex ?? (m[3] !== undefined && mathLike(m[3]) ? m[3] : null); };
const mathEsc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

if (window.marked) marked.use({ extensions: [
  {
    name: "mathBlock", level: "block",
    start: (src) => src.match(/^ {0,3}(?:\$\$|\\\[)/m)?.index,
    tokenizer(src) {
      const m = MATH_BLOCK.exec(src), tex = m && (m[1] ?? (mathLike(m[2]) ? m[2] : null));
      if (tex?.trim()) return { type: "mathBlock", raw: m[0], text: tex.trim() };
    },
    renderer: (token) => `<div class="md-math md-math-block">${mathEsc(token.text)}</div>\n`,
  },
  {
    name: "mathInline", level: "inline",
    start: (src) => src.match(/(?<![A-Za-z0-9$\\])\$|\\\(/)?.index,
    tokenizer(src) {
      const m = MATH_INLINE.exec(src), tex = m && mathTex(m);
      if (tex?.trim()) return { type: "mathInline", raw: m[0], text: tex.trim() };
    },
    renderer: (token) => `<span class="md-math">${mathEsc(token.text)}</span>`,
  },
] });

let mathLoading = null;
function mathLoad() {
  return mathLoading ||= new Promise((resolve, reject) => {
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "vendor/katex/katex.min.css"; document.head.append(css);
    const script = document.createElement("script"); script.src = "vendor/katex/katex.min.js";
    script.onload = resolve; script.onerror = () => { css.remove(); script.remove(); mathLoading = null; reject(new Error("KaTeX")); };
    document.head.append(script);
  });
}
// A streamed reply is painted again on every chunk, so each formula is drawn once and reused
const mathDrawn = new Map();
function mathHtml(tex, display) {
  const key = (display ? "B" : "I") + tex;
  let hit = mathDrawn.get(key);
  if (hit === undefined) {
    // Never trust links or HTML commands in a formula, and show a broken one as it was written
    try { hit = { html: katex.renderToString(tex, { displayMode: display, throwOnError: true, trust: false, strict: "ignore", maxSize: 20, maxExpand: 500 }) }; }
    catch (e) { hit = { error: String(e.message || e).replace(/^KaTeX parse error: /, "") }; }
    if (mathDrawn.size >= 1000) mathDrawn.delete(mathDrawn.keys().next().value);
    mathDrawn.set(key, hit);
  }
  return hit;
}
function mathDraw(el) {
  if (el.dataset.tex !== undefined || !el.isConnected) return;
  const tex = el.textContent;
  el.dataset.tex = tex;
  const drawn = mathHtml(tex, el.classList.contains("md-math-block"));
  if (drawn.html !== undefined) { el.innerHTML = drawn.html; return; }   // KaTeX output with trust: false
  el.textContent = tex; el.classList.add("md-math-raw"); el.title = drawn.error;
}
// The formula as text or as MathML, for copies that leave the page (docs-export.js, docs-word.js)
function mathPortable(root) {
  root.querySelectorAll(".md-math").forEach((el) => { const math = el.querySelector("math"); if (math) el.replaceChildren(math); });
}

// Copying drawn formulas gives their source ($...$ and $$...$$) as text, and MathML in the copied HTML.
// Without this the clipboard gets KaTeX's MathML and HTML text run together ("𝐸=𝑚𝑐2E=mc2").
function mathCopy(e) {
  const sel = getSelection();
  if (!sel?.rangeCount || sel.isCollapsed || !e.clipboardData) return;
  const range = sel.getRangeAt(0).cloneRange();
  const edge = (node) => (node.nodeType === 1 ? node : node.parentElement)?.closest(".md-math[data-tex]:not(.md-math-raw)");
  const start = edge(range.startContainer), end = edge(range.endContainer);
  if (start) range.setStartBefore(start);
  if (end) range.setEndAfter(end);
  const ancestor = range.commonAncestorContainer;
  const inside = ancestor.nodeType === 1 && ancestor.querySelector(".md-math[data-tex]:not(.md-math-raw)");
  if (!start && !end && !inside) return;
  if ((ancestor.nodeType === 1 ? ancestor : ancestor.parentElement)?.closest("[contenteditable=true], textarea, input")) return;
  const asText = range.cloneContents(), asHtml = range.cloneContents();
  asText.querySelectorAll(".md-math[data-tex]").forEach((m) => {
    if (!m.classList.contains("md-math-block")) { m.replaceWith(`$${m.dataset.tex}$`); return; }
    const src = document.createElement("div"); src.style.whiteSpace = "pre-wrap";   // keeps the lines of the formula
    src.textContent = `$$\n${m.dataset.tex}\n$$`; m.replaceWith(src);
  });
  mathPortable(asHtml);
  // innerText needs a laid-out element to keep the line breaks between paragraphs
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;left:-10000px;top:0;width:800px;white-space:normal";
  box.append(asText); document.body.append(box);
  const text = box.innerText.replace(/\n{3,}/g, "\n\n").trim();
  box.replaceChildren(asHtml);
  const html = box.innerHTML;
  box.remove();
  e.clipboardData.setData("text/plain", text);
  e.clipboardData.setData("text/html", html);
  e.preventDefault();
}
document.addEventListener("copy", mathCopy);

// Formulas in a sentence of the memo and document editors (Toast UI plugin): drawn while the cursor is
// elsewhere, and shown as written when the cursor touches them. Only the view changes, never the text.
const MATH_EDIT = /(?<![A-Za-z0-9$\\])(?:\$\$(?!widget\d)[^\n$]+\$\$|\$(?![\s$])(?:\\[^\n]|[^\n$\\])*(?<=\S)\$(?![A-Za-z0-9$]))/g;
function mathEditView(tex) {
  const el = document.createElement("span");
  el.className = "md-math md-math-edit"; el.dataset.tex = tex; el.contentEditable = "false";
  const drawn = window.katex && mathHtml(tex, false);
  if (drawn?.html !== undefined) el.innerHTML = drawn.html;
  else { el.textContent = tex; el.classList.add("md-math-raw"); if (drawn) el.title = drawn.error; }
  return el;
}
function mathEditPlugin({ pmState: { Plugin }, pmView: { Decoration, DecorationSet } }) {
  const decorations = (state) => {
    const decos = [], { from, to } = state.selection, ready = !!window.katex;
    let found = false;
    state.doc.descendants((node, pos) => {
      if (node.type.name === "codeBlock" || node.type.name === "customBlock") return false;
      if (!node.isTextblock) return true;
      node.forEach((child, offset) => {
        if (!child.isText || child.marks.some((m) => m.type.name === "code")) return;
        for (const m of child.text.matchAll(MATH_EDIT)) {
          found = true;
          const a = pos + 1 + offset + m.index, b = a + m[0].length;
          if (from <= b && to >= a) continue;   // the cursor is on it: show the source to edit
          const tex = m[0].slice(m[0].startsWith("$$") ? 2 : 1, m[0].startsWith("$$") ? -2 : -1).trim();
          const bad = ready && mathHtml(tex, false).error;
          if (bad) { decos.push(Decoration.inline(a, b, { class: "md-math-bad", title: bad })); continue; }   // left as written, with the reason
          decos.push(Decoration.inline(a, b, { class: "md-math-src" }));
          decos.push(Decoration.widget(a, () => mathEditView(tex), { key: (ready ? "k:" : "t:") + tex, side: -1, ignoreSelection: true }));
        }
      });
      return false;
    });
    if (found && !ready) mathLoad().then(() => plugin.view?.dispatch(plugin.view.state.tr.setMeta("mathLoaded", true)), () => {});
    return DecorationSet.create(state.doc, decos);
  };
  const plugin = new Plugin({
    props: { decorations },
    view(v) { plugin.view = v; return { update: (vv) => { plugin.view = vv; }, destroy: () => { plugin.view = null; } }; },
  });
  return { wysiwygPlugins: [() => plugin] };
}

new MutationObserver((changes) => {
  const found = [];
  for (const { addedNodes } of changes) for (const n of addedNodes) {
    if (n.nodeType !== 1) continue;
    if (n.matches(".md-math:not([data-tex])")) found.push(n);
    else if (n.firstElementChild) found.push(...n.querySelectorAll(".md-math:not([data-tex])"));
  }
  if (!found.length) return;
  if (window.katex) found.forEach(mathDraw);   // before the next paint, so a streamed answer does not flicker
  else mathLoad().then(() => document.querySelectorAll(".md-math:not([data-tex])").forEach(mathDraw), () => {});
}).observe(document.documentElement, { childList: true, subtree: true });
