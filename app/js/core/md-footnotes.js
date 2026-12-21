/* Footnotes in Markdown (desktop and mobile): "text[^1]" and a "[^1]: note" line anywhere in the text.
 * Without this, marked reads "[^1]: note" as a link definition and the reference becomes a broken link.
 * The notes are numbered in the order they are first referred to and listed at the end.
 * A reference without a note stays as it was written. */
"use strict";

const MDFN = { defs: new Map(), order: [], prefix: "" };
const MDFN_DEF = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*((?:[^\n]*)(?:\n(?: {2,}|\t)[^\n]*|\n(?=\n(?: {2,}|\t)\S))*)(?:\n+|$)/;
const mdfnKey = (label) => label.toLowerCase();
const mdfnEsc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const mdfnId = (n) => `${MDFN.prefix}-${n}`;

if (window.marked) marked.use({
  hooks: {
    preprocess(src) {
      // The same text keeps the same IDs, so a chat that paints again does not see a change
      let h = 5381; for (let i = 0; i < src.length; i++) h = (h * 33 + src.charCodeAt(i)) | 0;
      MDFN.defs = new Map(); MDFN.order = []; MDFN.prefix = "fn" + (h >>> 0).toString(36);
      return src;
    },
    postprocess(html) {
      if (!MDFN.order.length) return html;
      const items = MDFN.order.map((key, i) => {
        const def = MDFN.defs.get(key);
        return `<li id="${mdfnId(i + 1)}">${def.html || ""} <a class="md-fn-back" href="#${mdfnId(i + 1)}-ref" aria-label="${mdfnEsc(typeof tr === "function" ? tr("本文に戻る") : "Back to text")}">↩</a></li>`;
      }).join("");
      MDFN.order = [];
      return html + `<section class="md-fns"><ol>${items}</ol></section>`;
    },
  },
  extensions: [
    {
      name: "footnoteDef", level: "block",
      start: (src) => src.match(/^ {0,3}\[\^[^\]\s]+\]:/m)?.index,
      tokenizer(src) {
        const m = MDFN_DEF.exec(src); if (!m) return;
        const key = mdfnKey(m[1]);
        const text = m[2].replace(/\n(?: {2,4}|\t)/g, "\n").trim();
        const token = { type: "footnoteDef", raw: m[0], key, tokens: [] };
        this.lexer.blockTokens(text, token.tokens);
        if (!MDFN.defs.has(key)) MDFN.defs.set(key, token);
        return token;
      },
      renderer(token) {
        // A single paragraph is shown inline next to its number
        const t = token.tokens.length === 1 && token.tokens[0].type === "paragraph" ? token.tokens[0].tokens : null;
        if (MDFN.defs.get(token.key) === token) token.html = t ? this.parser.parseInline(t) : this.parser.parse(token.tokens);
        return "";
      },
    },
    {
      name: "footnoteRef", level: "inline",
      start: (src) => src.match(/\[\^/)?.index,
      tokenizer(src) {
        const m = /^\[\^([^\]\s]+)\]/.exec(src); if (!m) return;
        const key = mdfnKey(m[1]);
        if (MDFN.defs.has(key)) return { type: "footnoteRef", raw: m[0], key };
      },
      renderer(token) {
        let n = MDFN.order.indexOf(token.key) + 1;
        if (!n) n = MDFN.order.push(token.key);
        const id = mdfnId(n);
        return `<sup class="md-fn-ref"><a href="#${id}" id="${id}-ref">${n}</a></sup>`;
      },
    },
  ],
});
// The page itself uses the hash for screens, so jump inside the page instead of changing the address
document.addEventListener("click", (e) => {
  const a = e.target.closest?.(".md-fn-ref a, a.md-fn-back");
  const target = a && document.getElementById(a.getAttribute("href").slice(1));
  if (!target) return;
  e.preventDefault();
  target.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  target.classList.remove("md-fn-hit"); void target.offsetWidth; target.classList.add("md-fn-hit");
});
