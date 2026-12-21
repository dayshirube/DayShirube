/* Highlights in Markdown: ==text== (desktop and mobile), as in Obsidian and Typora.
 * marked shows it as <mark>. The memo and document editors keep ==text== as written and show it highlighted
 * (markEditPlugin), hiding the == while the cursor is elsewhere. Word gets a yellow highlight (docs-word.js).
 * "a === b", "==>" and "== x ==" are not highlights: the text must touch both == and contain no "=" at its ends. */
"use strict";

const MARK_INLINE = /^==(?![\s=])((?:\\[^\n]|[^\n\\])*?[^\s=\\])==(?!=)/;
const MARK_EDIT = /(?<![=\\])==(?![\s=])((?:\\[^\n]|[^\n\\])*?[^\s=\\])==(?!=)/g;

if (window.marked) marked.use({ extensions: [{
  name: "mark", level: "inline",
  start: (src) => { const i = src.search(/(?<!=)==(?![\s=])/); return i < 0 ? undefined : i; },
  tokenizer(src, tokens) {
    const prev = tokens?.[tokens.length - 1]?.raw;
    if (prev && prev.endsWith("=")) return;   // part of "===…"
    const m = MARK_INLINE.exec(src);
    if (m) return { type: "mark", raw: m[0], text: m[1], tokens: this.lexer.inlineTokens(m[1]) };
  },
  renderer(token) { return `<mark>${this.parser.parseInline(token.tokens)}</mark>`; },
}] });

// A paragraph's text with one character per position, so "==**bold**==" is found across the bold.
// Inline code becomes placeholders (its "==" is not a highlight); images and line breaks count as one.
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
        const a = pos + 1 + m.index, b = a + m[0].length;
        const editing = from <= b && to >= a;
        decos.push(Decoration.inline(a + 2, b - 2, { class: "md-mark" }));
        const marks = { class: editing ? "md-mark-delim" : "md-mark-delim md-mark-hide" };
        decos.push(Decoration.inline(a, a + 2, marks), Decoration.inline(b - 2, b, marks));
      }
      return false;
    });
    return DecorationSet.create(state.doc, decos);
  };
  return { wysiwygPlugins: [() => new Plugin({ props: { decorations } })],
    wysiwygCommands: { markToggle }, markdownCommands: { markToggle } };
}

// Toolbar button (memo and document editors): wraps the selected text in ==, or removes the == around it.
// With no selection it inserts ==== and puts the cursor in the middle, like the "/" menu.
const markToolbarItem = () => ({ name: "mark", tooltip: tr("マーカー"), command: "markToggle", className: "toastui-editor-toolbar-icons mark" });
const markToggleCommand = (TextSelection) => (_payload, state, dispatch, view) => {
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
  const hit = [...text.matchAll(MARK_EDIT)].find((m) => a >= m.index && b <= m.index + m[0].length);
  if (hit) {   // inside a highlight already: take its == off
    const s = hit.index, e = s + hit[0].length, keep = (x) => Math.min(Math.max(x, s + 2), e - 2) - 2;
    t.delete(base + e - 2, base + e).delete(base + s, base + s + 2);
    at(keep(a), keep(b));
  } else {
    t.insert(base + b, state.schema.text("==")).insert(base + a, state.schema.text("=="));   // no marks, so the == never turns bold or into a link
    at(a + 2, b + 2);
  }
  dispatch(t.scrollIntoView());
  view?.focus();   // the toolbar button took the focus; give it back so typing goes into the selection
  return true;
};
