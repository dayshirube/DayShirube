/* Bold and italics next to Japanese and Chinese text (desktop and mobile).
 * CommonMark decides whether ** opens or closes by the characters around it, and that rule assumes spaces between
 * words: "**「重要」**です", "これは**「重要」**" and "**100%**の" stay as plain asterisks. Here a CJK character next to
 * the delimiter counts like a space, as in the memo editor (third_party/toastui-editor/toastmark/src/commonmark/inlines.ts).
 * Only runs that the usual rule rejects because of a CJK neighbour are handled here; everything else is marked's own. */
"use strict";

const CJK_CHAR = /[\u2e80-\u2fdf\u3000-\u30ff\u3100-\u31ff\u3400-\u4dbf\u4e00-\u9fff\ua960-\ua97f\uac00-\ud7ff\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef]/;
const CJK_PUNCT = /[\p{P}\p{S}]/u;
const CJK_SPACE = /\s/;

// Can a run of * between `before` and `after` open or close, with (cjk) or without the CJK rule?
function cjkFlank(before, after, cjk) {
  const aw = CJK_SPACE.test(after), ap = CJK_PUNCT.test(after), bw = CJK_SPACE.test(before), bp = CJK_PUNCT.test(before);
  const bc = cjk && CJK_CHAR.test(before), ac = cjk && CJK_CHAR.test(after);
  return {
    open: !aw && (!ap || bw || bp || bc),
    close: !bw && (!bp || aw || ap || ac),
  };
}

if (window.marked) marked.use({ extensions: [{
  name: "cjkEmphasis", level: "inline",
  start: (src) => { const i = src.search(/\*/); return i < 0 ? undefined : i; },
  tokenizer(src, tokens) {
    const open = /^\*{1,3}/.exec(src); if (!open) return;
    const n = open[0].length;
    const prev = tokens?.[tokens.length - 1]?.raw;
    const before = prev ? prev.slice(-1) : "\n";
    const first = src.charAt(n) || "\n";
    const o = cjkFlank(before, first, true), o0 = cjkFlank(before, first, false);
    if (!o.open) return;
    // The matching run of exactly n asterisks in the same paragraph
    const close = new RegExp(`(?<!\\*)\\*{${n}}(?!\\*)`, "g");
    close.lastIndex = n + 1;
    for (let m; (m = close.exec(src));) {
      const inner = src.slice(n, m.index);
      if (/\n[ \t]*\n/.test(inner)) return;
      if (/^(?:[^`]*`[^`]*`)*[^`]*`[^`]*$/.test(inner)) continue;   // inside a code span
      const b = src.charAt(m.index - 1), a = src.charAt(m.index + n) || "\n";
      const c = cjkFlank(b, a, true), c0 = cjkFlank(b, a, false);
      if (!c.close) continue;
      if (o0.open && c0.close) return;   // the usual rule already reads it
      const raw = src.slice(0, m.index + n);
      const inside = this.lexer.inlineTokens(inner);
      if (n === 1) return { type: "em", raw, text: inner, tokens: inside };
      if (n === 2) return { type: "strong", raw, text: inner, tokens: inside };
      return { type: "strong", raw, text: inner, tokens: [{ type: "em", raw: `*${inner}*`, text: inner, tokens: inside }] };
    }
  },
}] });
