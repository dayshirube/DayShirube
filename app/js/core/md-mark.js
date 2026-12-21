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

// Toast UI plugin for the memo and document editors: the text between == is highlighted, and the == marks
// are hidden unless the cursor touches the highlight. Only the view changes, never the text.
function markEditPlugin({ pmState: { Plugin }, pmView: { Decoration, DecorationSet } }) {
  const decorations = (state) => {
    const decos = [], { from, to } = state.selection;
    state.doc.descendants((node, pos) => {
      if (node.type.name === "codeBlock" || node.type.name === "customBlock") return false;
      if (!node.isTextblock) return true;
      node.forEach((child, offset) => {
        if (!child.isText || child.marks.some((m) => m.type.name === "code")) return;
        for (const m of child.text.matchAll(MARK_EDIT)) {
          const a = pos + 1 + offset + m.index, b = a + m[0].length;
          const editing = from <= b && to >= a;
          decos.push(Decoration.inline(a + 2, b - 2, { class: "md-mark" }));
          const marks = { class: editing ? "md-mark-delim" : "md-mark-delim md-mark-hide" };
          decos.push(Decoration.inline(a, a + 2, marks), Decoration.inline(b - 2, b, marks));
        }
      });
      return false;
    });
    return DecorationSet.create(state.doc, decos);
  };
  return { wysiwygPlugins: [() => new Plugin({ props: { decorations } })] };
}
