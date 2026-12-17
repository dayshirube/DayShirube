// Estimate whether text fits its box, so overflow is caught at build time instead of by eye.
// watch(slide, n, id) wraps slide.addText; report() returns what did not fit.
// The estimate is rough on purpose: CJK = 1 em, ASCII ≈ 0.55 em, line height ≈ 1.3 × font size.
"use strict";

const LINE = 1.3;        // line height / font size (Meiryo UI and Hiragino Sans both sit near this)
const SLACK = 0.06;      // inches of grace before calling it an overflow
const found = [];
let ctx = { n: 0, id: "" };   // the slide being drawn

const ems = (s) => [...String(s ?? "")].reduce((k, ch) => k + (/[\x00-\x7f]/.test(ch) ? 0.55 : 1), 0);

// Split pptxgenjs text (a string or runs) into paragraphs: { text, size, after, indent }.
function paragraphs(text, opts) {
  const base = opts.fontSize || 18;
  const runs = typeof text === "string" ? [{ text, options: {} }] : Array.isArray(text) ? text : [];
  const out = [];
  let cur = null;
  for (const r of runs) {
    const o = r.options || {};
    const parts = String(r.text ?? "").split("\n");
    parts.forEach((part, i) => {
      if (!cur || i > 0) out.push((cur = { text: "", size: 0, after: 0, indent: 0 }));
      cur.text += part;
      cur.size = Math.max(cur.size, o.fontSize || base);
      cur.after = Math.max(cur.after, o.paraSpaceAfter || 0);
      if (o.bullet) cur.indent = ((o.bullet.indent || 27) + (o.indentLevel || 0) * 27) / 72;
    });
    if (o.breakLine) cur = null;
  }
  return out;
}

function measure(text, opts) {
  const w = (opts.w || 0) - 2 * ((opts.margin || 0) / 72), h = opts.h || 0;
  if (w <= 0.2 || h <= 0) return null;
  let need = 0, lines = 0;
  for (const p of paragraphs(text, opts)) {
    const perLine = Math.max(1, ((w - p.indent) * 0.97 * 72) / p.size);
    const n = Math.max(1, Math.ceil(ems(p.text) / perLine));
    lines += n;
    need += (n * p.size * LINE + p.after) / 72;
  }
  return { need, room: h, lines };
}

const short = (t) => { const p = String(t ?? "").replace(/\s+/g, " ").trim(); return p.length > 24 ? p.slice(0, 24) + "…" : p; };

function watch(slide, n, id) {
  ctx = { n, id };
  const add = slide.addText.bind(slide);
  slide.addText = (text, opts = {}) => {
    const m = measure(text, opts);
    if (m && m.need > m.room + SLACK) {
      const plain = (typeof text === "string" ? text : (text || []).map((r) => r.text || "").join(" ")).replace(/\s+/g, " ").trim();
      found.push({ n, id, kind: "overflow", need: +m.need.toFixed(2), room: +m.room.toFixed(2), text: short(plain) });
    }
    return add(text, opts);
  };
}

// Called by fit() in build.cjs when it had to make the text much smaller than its neighbours.
function shrunk(text, base, size) {
  if (size <= base * 0.8) found.push({ n: ctx.n, id: ctx.id, kind: "shrunk", base, size, text: short(text) });
}

module.exports = { watch, shrunk, report: () => found, measure };
