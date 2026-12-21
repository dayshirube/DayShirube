/* Highlights in Markdown: ==text== (desktop and mobile), as in Obsidian and Typora, and colored ones: =={green}text==.
 * Colors: yellow (the default, written without a tag), green, blue, pink, purple. An unknown {tag} stays plain text.
 * marked shows it as <mark class="mk-green">. The memo and document editors keep the text as written and show it
 * highlighted (markEditPlugin), hiding ==, {green} and == while the cursor is elsewhere. Word gets a highlight
 * (yellow) or a pale shading in the color (docs-word.js).
 * "a === b", "==>" and "== x ==" are not highlights: the text must touch both == and contain no "=" at its ends. */
"use strict";

// css: the base color (mixed with transparent by md-blocks.css); word: shading for Word (yellow uses the real highlight)
const MARK_COLORS = {
  yellow: { label: "黄", word: null }, green: { label: "緑", word: "B2F2BB" }, blue: { label: "青", word: "A5D8FF" },
  pink: { label: "ピンク", word: "FCC2D7" }, purple: { label: "紫", word: "D0BFFF" },
};
const MARK_TAG = "(?:\\{(" + Object.keys(MARK_COLORS).join("|") + ")\\})?";
const MARK_BODY = "(?![\\s=])((?:\\\\[^\\n]|[^\\n\\\\])*?[^\\s=\\\\])==(?!=)";
const MARK_INLINE = new RegExp("^==" + MARK_TAG + MARK_BODY);
const MARK_EDIT = new RegExp("(?<![=\\\\])==" + MARK_TAG + MARK_BODY, "g");
const markTag = (color) => color && color !== "yellow" && MARK_COLORS[color] ? `{${color}}` : "";
const markClass = (color) => color && color !== "yellow" ? ` mk-${color}` : "";
// Color of a rendered <mark> (for Word): "yellow" unless it has a mk-* class
const markColorOf = (el) => (/\bmk-(\w+)/.exec(el.className || "") || [])[1] || "yellow";

if (window.marked) marked.use({ extensions: [{
  name: "mark", level: "inline",
  start: (src) => { const i = src.search(/(?<!=)==(?![\s=])/); return i < 0 ? undefined : i; },
  tokenizer(src, tokens) {
    const prev = tokens?.[tokens.length - 1]?.raw;
    if (prev && prev.endsWith("=")) return;   // part of "===…"
    const m = MARK_INLINE.exec(src);
    if (m) return { type: "mark", raw: m[0], color: m[1] || "", text: m[2], tokens: this.lexer.inlineTokens(m[2]) };
  },
  renderer(token) { const c = markClass(token.color).trim(); return `<mark${c ? ` class="${c}"` : ""}>${this.parser.parseInline(token.tokens)}</mark>`; },
}] });

const markText = (node) => {
  let out = "";
  node.forEach((child) => { out += child.isText && !child.marks.some((m) => m.type.name === "code") ? child.text : "\ufffc".repeat(child.nodeSize); });
  return out;
};

// Toast UI plugin for the memo and document editors: the text between == is highlighted, and the == marks
// are hidden unless the cursor touches the highlight. Only the view changes, never the text.
function markEditPlugin({ pmState: { Plugin, TextSelection }, pmView: { Decoration, DecorationSet } }) {
  const markToggle = markToggleCommand(TextSelection);
  const decorations = (state) => {
    const decos = [], { from, to } = state.selection;
    state.doc.descendants((node, pos) => {
      if (node.type.name === "codeBlock" || node.type.name === "customBlock") return false;
      if (!node.isTextblock) return true;
      for (const m of markText(node).matchAll(MARK_EDIT)) {
        const a = pos + 1 + m.index, b = a + m[0].length, open = 2 + (m[1] ? m[1].length + 2 : 0);
        const editing = from <= b && to >= a;
        decos.push(Decoration.inline(a + open, b - 2, { class: "md-mark" + markClass(m[1]) }));
        const marks = { class: editing ? "md-mark-delim" : "md-mark-delim md-mark-hide" };
        decos.push(Decoration.inline(a, a + open, marks), Decoration.inline(b - 2, b, marks));
      }
      return false;
    });
    return DecorationSet.create(state.doc, decos);
  };
  return { wysiwygPlugins: [() => new Plugin({ props: { decorations } })],
    wysiwygCommands: { markToggle }, markdownCommands: { markToggle } };
}

// Toolbar button (memo and document editors): opens the color palette, then wraps the selected text in ==
// (or =={color}). Inside a highlight a color changes it and [外す] removes it. With no selection it inserts
// ==== and puts the cursor in the middle, like the "/" menu.
const markToolbarItem = () => {
  const el = document.createElement("button");
  el.type = "button"; el.className = "toastui-editor-toolbar-icons mark"; el.setAttribute("aria-label", tr("マーカー"));
  let exec = null;
  el.addEventListener("click", () => markPalette(el, (color) => exec?.("markToggle", { color })));
  return { name: "mark", tooltip: tr("マーカー"), el, onMounted: (fn) => { exec = fn; } };
};

// A small palette under `anchor`: the five colors and [外す]. onPick(color | "none"). Shared by the PC and phone.
function markPalette(anchor, onPick) {
  document.querySelector(".mk-pal")?.remove();
  const pal = document.createElement("div");
  pal.className = "mk-pal"; pal.setAttribute("role", "menu"); pal.setAttribute("aria-label", tr("マーカーの色"));
  pal.innerHTML = Object.entries(MARK_COLORS).map(([c, { label }]) =>
    `<button type="button" role="menuitem" class="mk-sw mk-${c}" data-mk="${c}" aria-label="${esc(tr(label))}" title="${esc(tr(label))}"></button>`).join("")
    + `<button type="button" role="menuitem" class="mk-off" data-mk="none">${esc(tr("外す"))}</button>`;
  document.body.append(pal);
  const r = anchor.getBoundingClientRect(), w = pal.offsetWidth;
  pal.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + "px";
  pal.style.top = (r.bottom + 6 + pal.offsetHeight > innerHeight ? r.top - 6 - pal.offsetHeight : r.bottom + 6) + "px";
  const close = () => { pal.remove(); document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", key, true); };
  const outside = (e) => { if (!pal.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) close(); };
  const key = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  pal.addEventListener("mousedown", (e) => e.preventDefault());   // keep the editor's selection
  pal.addEventListener("click", (e) => { const b = e.target.closest("[data-mk]"); if (!b) return; close(); onPick(b.dataset.mk); });
  document.addEventListener("pointerdown", outside, true); document.addEventListener("keydown", key, true);   // the opening click is already over
  pal.querySelector("[data-mk]")?.focus({ preventScroll: true });
  return pal;
}

// Wrap / recolor / remove in a plain textarea (the memo's Markdown mode and the phone fallback).
// Returns [text, selStart, selEnd] for the new value.
function markTextarea(v, a, b, color) {
  while (a < b && /\s/.test(v[a])) a++;
  while (b > a && /\s/.test(v[b - 1])) b--;
  const ls = v.lastIndexOf("\n", a - 1) + 1, le = v.indexOf("\n", b) < 0 ? v.length : v.indexOf("\n", b);
  const hit = [...v.slice(ls, le).matchAll(MARK_EDIT)].map((m) => ({ s: ls + m.index, e: ls + m.index + m[0].length, o: 2 + (m[1] ? m[1].length + 2 : 0) }))
    .find((m) => a >= m.s && b <= m.e);
  if (hit) {
    if (!color || color === "none") {
      const keep = (x) => Math.min(Math.max(x, hit.s + hit.o), hit.e - 2) - hit.o;
      return [v.slice(0, hit.s) + v.slice(hit.s + hit.o, hit.e - 2) + v.slice(hit.e), keep(a), keep(b)];
    }
    const open = "==" + markTag(color), d = open.length - hit.o;
    return [v.slice(0, hit.s) + open + v.slice(hit.s + hit.o), a + d, b + d];
  }
  if (color === "none") return null;
  const open = "==" + markTag(color);
  return [v.slice(0, a) + open + v.slice(a, b) + "==" + v.slice(b), a + open.length, b + open.length];
}

// The editor command behind the button. payload.color: a color, "none" (remove), or nothing (toggle yellow).
const markToggleCommand = (TextSelection) => (payload, state, dispatch, view) => {
  const color = payload?.color;
  let { $from, $to } = state.selection;   // "select all" starts outside the paragraph: move into the text
  if (!$from.parent.isTextblock) $from = TextSelection.findFrom($from, 1, true)?.$from;
  if (!$to.parent.isTextblock) $to = TextSelection.findFrom($to, -1, true)?.$to;
  if (!$from || !$to || !$from.sameParent($to)) return false;
  const node = $from.parent, base = $from.start();
  const text = markText(node);
  let a = $from.parentOffset, b = $to.parentOffset;
  while (a < b && /\s/.test(text[a])) a++;   // "==a ==" is not a highlight, so leave the spaces outside
  while (b > a && /\s/.test(text[b - 1])) b--;
  const t = state.tr, at = (x, y) => t.setSelection(TextSelection.create(t.doc, base + x, base + y));
  const plain = (str) => state.schema.text(str);   // no marks, so the == never turns bold or into a link
  const hit = [...text.matchAll(MARK_EDIT)].find((m) => a >= m.index && b <= m.index + m[0].length);
  if (hit) {
    const s = hit.index, e = s + hit[0].length, o = 2 + (hit[1] ? hit[1].length + 2 : 0);
    if (!color || color === "none") {   // take its marks off
      const keep = (x) => Math.min(Math.max(x, s + o), e - 2) - o;
      t.delete(base + e - 2, base + e).delete(base + s, base + s + o);
      at(keep(a), keep(b));
    } else {   // change its color
      const open = "==" + markTag(color), d = open.length - o;
      t.replaceWith(base + s, base + s + o, plain(open));
      at(a + d, b + d);
    }
  } else if (color === "none") {
    view?.focus(); return false;
  } else {
    const open = "==" + markTag(color);
    t.insert(base + b, plain("==")).insert(base + a, plain(open));
    at(a + open.length, b + open.length);
  }
  dispatch(t.scrollIntoView());
  view?.focus();   // the toolbar button took the focus; give it back so typing goes into the selection
  return true;
};
