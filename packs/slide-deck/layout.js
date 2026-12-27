// Layout runs in both the pack and the PowerPoint writer. Units are inches and points.
(function () {
"use strict";
const node = typeof module !== "undefined" && module.exports;
const exhibits = node ? require("./exhibits.js") : window.slideExhibits;
const layout = node ? require("./diagrams.js") : window.slideDiagram;
const typeset = node ? require("./typeset.js") : window.slideTypeset;
const objects = node ? require("./objects.js") : window.slideObjects;
function diagramMarks(slide, area, s, { pptx, C, T, fit }) {
  const sx = area.w / 1200, sy = area.h / 400;
  const scale = Math.min(sx, sy) * 72;
  for (const m of layout(s.kind, s.body)) {
    const pos = { x: area.x + m.x * sx, y: area.y + m.y * sy, w: m.w * sx, h: m.h * sy };
    const color = C[m.color];
    if (m.type === "line") {
      slide.addShape(pptx.ShapeType.line, { ...pos, line: { color, width: m.color === "line" ? 0.8 : 1.35,
        ...(m.arrow ? { endArrowType: "triangle" } : {}) } });
    } else if (m.type === "rect") {
      slide.addShape(pptx.ShapeType.rect, { ...pos, fill: { color }, line: { type: "none" } });
    } else {
      const base = Math.max(11, Math.round(m.size * scale));
      const size = Math.min(...m.value.split("\n").map(t => fit(t, base, pos.w * 0.95, 1, 11)));
      slide.addText(m.value, T({ ...pos, fontSize: size, bold: m.bold, color, align: m.align, valign: "middle" }));
    }
  }
};

function createLayout(deck, BRAND, FONT, pptx, FIT, preview = false) {
// Standard designs. Keep names in sync with SKILL.md and deck.js.
const DESIGNS = {
  forest: { bg: "FBFCF9", ink: "102F2B", sub: "526862", accent: "00745D", onAccent: "FFFFFF", soft: "DFEFE7", soft2: "D3E5DD", line: "CBDAD3", mute: "BDCEC6", mute2: "647C73", pos: "008564", neg: "AC4C32", dark: "103730", onDark: "FCFFFA", darkSub: "B9DAD0" },
  clean: { bg: "FFFFFF", ink: "1F2937", sub: "6B7280", accent: "1D4ED8", onAccent: "FFFFFF", soft: "EEF3FF", soft2: "D6E2FB", line: "D9DEE5", mute: "CBD2DC", mute2: "6B7685", pos: "15803D", neg: "B91C1C", dark: "0F2747", onDark: "FFFFFF", darkSub: "A9B8D0" },
  night: { bg: "0F172A", ink: "F1F5F9", sub: "94A3B8", accent: "38BDF8", onAccent: "0F172A", soft: "1E293B", soft2: "334155", line: "334155", mute: "475569", mute2: "64748B", pos: "4ADE80", neg: "F87171", dark: "020617", onDark: "F1F5F9", darkSub: "94A3B8" },
  warm: { bg: "FAF7F2", ink: "3B2F2A", sub: "7C6F66", accent: "C2410C", onAccent: "FFFFFF", soft: "F5E9DC", soft2: "EBD5C0", line: "E2D6C8", mute: "D6CBBF", mute2: "8C7B6D", pos: "4D7C0F", neg: "B91C1C", dark: "3B2F2A", onDark: "FAF7F2", darkSub: "CDBFB3" },
};
const C = { ...(DESIGNS[deck.design] || DESIGNS.clean) };
if (BRAND) Object.assign(C, brandColors(BRAND));
if (/^#?[0-9a-fA-F]{6}$/.test(deck.accent || "")) C.accent = deck.accent.replace("#", "").toUpperCase();

// Colours from a company template: accent1 for the highlight, dk1 for text, dk2 (or a deep accent) for
// covers and section slides; greys and tints are mixed from those so charts keep "one colour + grey".
function brandColors(b) {
  const hex = (v) => (/^[0-9A-F]{6}$/i.test(v || "") ? v.toUpperCase() : "");
  const rgb = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b2, t) => rgb(a).map((v, i) => Math.round(v * (1 - t) + rgb(b2)[i] * t).toString(16).padStart(2, "0")).join("").toUpperCase();
  const lum = (h) => { const [r, g, bl] = rgb(h).map((v) => v / 255); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
  const c = b.colors || {};
  const accent = hex(b.accent) || hex(c.accent1) || DESIGNS.clean.accent;
  const bg = hex(c.lt1) && lum(c.lt1) > 0.85 ? c.lt1.toUpperCase() : "FFFFFF";
  let ink = hex(c.dk1) && lum(c.dk1) < 0.2 ? c.dk1.toUpperCase() : "1F2937";
  if (ink === "000000") ink = "1A1A1A";              // pure black is harsh on a slide
  const dark = hex(b.dark) || (hex(c.dk2) && lum(c.dk2) < 0.2 ? c.dk2.toUpperCase() : mix(accent, "000000", 0.55));
  return {
    bg, ink, accent, dark,
    onAccent: lum(accent) > 0.55 ? ink : "FFFFFF",
    sub: mix(ink, bg, 0.42), line: mix(ink, bg, 0.85), mute: mix(ink, bg, 0.78), mute2: mix(ink, bg, 0.48),
    soft: mix(accent, bg, 0.92), soft2: mix(accent, bg, 0.8),
    onDark: "FFFFFF", darkSub: mix("FFFFFF", dark, 0.3),
  };
}

const W = 13.333, H = 7.5, M = 0.6;           // wide 16:9, inches
// density "read": a document to read (2-4 exhibits a slide, smaller text); "present": one point, big exhibit.
const DENSE = deck.density === "read";
const editorial = deck.design === "forest" && !BRAND && !DENSE;
const z = (n) => (DENSE ? Math.max(9, Math.round(n * 0.8)) : n);   // text size for the density
const TITLE_Y = 0.62, BODY_Y = DENSE ? 1.5 : 1.85, FOOT_Y = 6.92;
const T = (o) => ({ fontFace: FONT, color: C.ink, margin: 0, valign: "top", isTextBox: true, ...o });
const { ems, countLines, textHeight, largest, stranded } = typeset;
// A document to read keeps its fixed sizes and boxes.
const evenWidth = (text, w, size) => (DENSE ? w : typeset.evenWidth(text, w, size));
const headingBreak = (text, w, base, min) => (DENSE ? { size: base, w } : typeset.headingBreak(text, w, base, min));
const linesAt = (text, w, size) => Math.ceil(ems(text) / Math.max(1, (w * 72) / size));
const fit = (text, base, w, lines, min = 12) => {
  let size = base;
  while (size > min && linesAt(text, w, size) > lines) size -= 1;
  if (text) FIT.shrunk(text, base, size);
  return size;
};
const itemsOf = (v) => (Array.isArray(v) ? v : []).map((x) => (typeof x === "string" ? { text: x } : x || {}));
// Text sizes inside exhibits shrink with the density; panels shrink them a bit more.
const scaled = (k) => (o) => T({ ...o, ...(o.fontSize ? { fontSize: Math.max(8, Math.round(o.fontSize * k)) } : {}) });
const X = exhibits({ preview, pptx, C, T: DENSE ? scaled(0.85) : T, ems, fit, roomy: !DENSE });
const XP = exhibits({ preview, pptx, C, T: scaled(0.72), ems, fit: (t, base, w, lines) => fit(t, base, w, lines, 9), compact: true });
let MEDIA;                              // icons and photos, loaded before the slides are drawn
const S = pptx.ShapeType;

// Section name shown small above each title ("tracker").
let tracker = "";

// Photo credits of a slide: "credit" on the slide, else the notes saved next to the photos by `deck.py photo`.
function credits(s) {
  const list = [].concat(s.credit || []);
  if (!list.length) for (const p of imagesOf(s)) { const m = MEDIA.image(p); if (m && m.credit) list.push(m.credit); }
  const text = [...new Set(list.map((c) => (typeof c === "string" ? c : [c.author, c.license, c.via].filter(Boolean).join("／"))).filter(Boolean))];
  return text.length ? "写真：" + text.join("、") : "";
}
const imagesOf = (s) => { const b = s.body || {}; return [b.image, b.path, ...itemsOf(b.items).map((x) => x.image)].filter(Boolean); };

// Resolve stable IDs after reordering. The full deck has one return link per appendix.
const mainCount = deck.slides.filter(s => !s.appendixFor).length;
const jumps = new Map();
deck.slides.forEach((s, i) => {
  if (!s.appendixFor) return;
  const parent = deck.slides.findIndex(p => p.id === s.appendixFor) + 1;
  jumps.set(s.appendixFor, { to: i + 1, text: "補足 A" + (i + 1 - mainCount) });
  jumps.set(s.id, { to: parent, text: "本編 " + parent + " に戻る" });
});

function footer(slide, s, n, box = { x: M, w: W - 2 * M }, color = C.sub) {
  const notes = [s.note && `注：${s.note}`, s.source && `出典：${s.source}`, credits(s)].filter(Boolean);
  const mark = BRAND && BRAND.footer && n ? 3.2 : 0;     // the company's footer text ("社外秘" etc.) next to the page number
  const jump = jumps.get(s.id);
  const gap = jump ? 1.55 : 0;
  if (jump) slide.addText(jump.text, T({ x: box.x + box.w - 0.8 - mark - gap, y: FOOT_Y, w: gap,
    h: 0.28, fontSize: 11, bold: true, color: C.accent, align: "right", valign: "bottom",
    hyperlink: { slide: jump.to, tooltip: jump.text } }));
  if (notes.length) slide.addText(notes.join("\n"), T({ x: box.x, y: FOOT_Y - (notes.length - 1) * 0.2, w: box.w - 0.8 - mark - gap, h: 0.24 * notes.length + 0.05, fontSize: 9, color, valign: "bottom" }));
  if (mark) slide.addText(BRAND.footer, T({ x: box.x + box.w - 0.75 - mark, y: FOOT_Y, w: mark, h: 0.28, fontSize: 9, color, align: "right", valign: "bottom" }));
  const page = s.appendixFor ? "A" + (n - mainCount) : String(n);
  if (n) slide.addText(page, T({ x: box.x + box.w - 0.6, y: FOOT_Y, w: 0.6, h: 0.28, fontSize: 9, color, align: "right", valign: "bottom" }));
  return notes.length;
}

// Lucide icon in a soft circle (d = circle size). on: white icon on the accent colour; dim: grey icon.
function icon(slide, name, x, y, d, { on = false, dim = false } = {}) {
  if (!name || !MEDIA.icon(name, C.accent)) return false;
  slide.addShape(S.ellipse, { x, y, w: d, h: d, fill: { color: on ? C.accent : C.soft }, line: { color: on ? C.accent : C.soft } });
  const k = d * 0.52;
  slide.addImage({ data: MEDIA.icon(name, on ? C.onAccent : dim ? C.mute2 : C.accent), x: x + (d - k) / 2, y: y + (d - k) / 2, w: k, h: k });
  return true;
}

// Photo in a box. cover fills the box and crops the overflow; contain shows the whole picture.
function photo(slide, p, x, y, w, h, fit = "cover") {
  const m = MEDIA.image(p);
  if (!m) {
    slide.addShape(S.rect, { x, y, w, h, fill: { color: C.soft }, line: { color: C.line, dashType: "dash" } });
    slide.addText(p ? "（画像を読み込めません）" : "（画像: 未指定）", T({ x, y, w, h, fontSize: 12, color: C.sub, align: "center", valign: "middle" }));
    return null;
  }
  slide.photo(p, { x, y, w, h, fit });
  return m;
}

// Common frame of a content slide. Returns the body area (minus the takeaway panel).
// The company logo, kept to its own proportions inside a w × h box (right-aligned when right is true).
function logo(slide, file, x, y, w, h, right = false) {
  const m = file && MEDIA.image(file);
  if (!m) return 0;
  const r = Math.min(w / m.w, h / m.h), lw = m.w * r;
  slide.addImage({ path: m.file, altText: "Logo", x: right ? x + w - lw : x, y, w: lw, h: m.h * r });
  return lw;
}

function frame(slide, s, n, box = { x: M, w: W - 2 * M }) {
  slide.background = { color: C.bg };
  const lw = BRAND ? logo(slide, BRAND.logo, box.x + box.w - 1.8, 0.24, 1.8, 0.36, true) : 0;
  const kicker = editorial && !String(s.title).includes("\n") && s.message && s.title && ems(s.title) < 30 && box.w > 10 && !tracker;
  if (kicker) slide.addText(s.title, T({ sourceKey: "title", x: box.x, y: 0.36, w: box.w, h: 0.29, fontSize: 12, bold: true, color: C.accent }));
  if (tracker) slide.addText(tracker, T({ x: box.x, y: 0.3, w: box.w - (lw ? lw + 0.3 : 0), h: 0.26, fontSize: 11, color: C.sub }));
  const head = s.message || s.title || "";
  const size = DENSE ? (linesAt(head, box.w, 20) <= 2 ? 20 : 18) : linesAt(head, box.w, 24) <= 2 ? 24 : linesAt(head, box.w, 20) <= 3 ? 20 : 18;
  const headlineSize = editorial && ems(head) * 28 < box.w * 68 ? 28 : size;
  const headline = headingBreak(head, box.w, headlineSize, headlineSize - 2);
  slide.addText(head, T({ sourceKey: s.message ? "message" : "title", x: box.x, y: kicker ? 0.83 : TITLE_Y, w: headline.w, h: 1.1, fontSize: headline.size, bold: true }));
  const lines = footer(slide, s, n, box);
  const bodyTop = kicker ? 2.08 : !DENSE && countLines(head, headline.w, headline.size) === 1 ? BODY_Y - 0.35 : BODY_Y;
  let a = { x: box.x, y: bodyTop, w: box.w, h: FOOT_Y - 0.25 - bodyTop - Math.max(0, lines) * 0.2 };
  const take = itemsOf(typeof s.takeaway === "string" ? [s.takeaway] : s.takeaway);
  // Reuse the same takeaway text when the user switches back to a standard layout.
  const metric = editorial && s.kind === "chart" && take.length === 2 && !String(take[0].text).includes("\n") &&
    String(take[1].text).split("\n").length <= 2 &&
    /^約?[+−–-]?[0-9]/.test(take[0].text) && ems(take[0].text) <= 4 && ems(take[1].text) <= 25;
  if (metric && s.body?.type === "waterfall") {
    // Leave the baseline on the left. Read the alternate outcome after the chart.
    const x = a.x + a.w - 3.45;
    X.vline(slide, x - 0.25, a.y + 0.4, a.h - 0.8, C.line, 1);
    slide.addText(take[0].text, T({ x, y: a.y + 0.62, w: 3.45, h: 1.16,
      fontSize: fit(take[0].text, 60, 3.3, 1, 46), bold: true, color: C.accent, valign: "bottom" }));
    slide.addText(take[1].text, T({ x, y: a.y + 2.03, w: 3.45, h: 1.12, fontSize: 15, bold: true }));
    a = { ...a, w: a.w - 4.0 };
  } else if (metric) {
    // Leave room for wider bold digits and the final CJK unit in Quick Look.
    const size = Math.min(74, Math.floor(2.78 * 72 / ems(take[0].text)));
    slide.addText(take[0].text, T({ x: a.x, y: a.y + 0.47, w: 3.6, h: 1.38,
      fontSize: size, wrap: false, bold: true, color: C.accent, valign: "bottom" }));
    slide.addText(take[1].text, T({ x: a.x, y: a.y + 2.03, w: 3.35, h: 1.12, fontSize: 15, bold: true }));
    a = { ...a, x: a.x + 3.85, w: a.w - 3.85 };
  } else if (take.length) {
    const pw = DENSE ? 3.2 : 3.5, px = W - M - pw;
    slide.addShape(S.rect, { x: px, y: a.y, w: pw, h: a.h, fill: { color: C.soft }, line: { color: C.soft } });
    // Grow the text with the free room, and avoid a size that strands a character on its own line.
    const tw = pw - 0.6, sizeAt = (i, k) => z((i === 0 ? 16 : 13) + k), space = (k) => 10 + k * 1.5;
    const fits = (k) => take.reduce((sum, t, i) => sum + textHeight(t.text, tw, sizeAt(i, k)) + space(k) / 72, 0) <= (a.h - 0.6) * 0.8;
    const score = (k) => k - take.reduce((sum, t, i) => sum + (stranded(t.text, tw, sizeAt(i, k)) ? (i ? 1.5 : 4) : 0), 0);
    const grow = DENSE ? 0 : [4, 3, 2, 1].filter(fits).reduce((best, k) => (score(k) > score(best) ? k : best), 0);
    slide.addText(take.map((t, i) => ({ text: t.text || "", options: { bold: i === 0, fontSize: sizeAt(i, grow), color: i === 0 ? C.accent : C.ink, paraSpaceAfter: space(grow), breakLine: i < take.length - 1 } })),
      T({ x: px + 0.3, y: a.y + 0.3, w: tw, h: a.h - 0.6, valign: DENSE ? "top" : "middle" }));
    a = { ...a, w: a.w - pw - 0.4 };
  }
  // A small exhibit header (the slide's short title) when the big title carries the message.
  if (!kicker && s.message && s.title && !["closing", "panels"].includes(s.kind)) {
    slide.addText(s.title, T({ sourceKey: "title", x: a.x, y: a.y, w: a.w, h: 0.32, fontSize: z(14), bold: true, color: C.sub }));
    a = { ...a, y: a.y + (DENSE ? 0.4 : 0.48), h: a.h - (DENSE ? 0.4 : 0.48) };
  }
  return a;
}

function bulletRuns(items, size, space = size < 14 ? 4 : 8) {
  const runs = [];
  for (const it of items) {
    runs.push({ text: it.text || "", options: { bullet: { indent: 16 }, fontSize: size, color: C.ink, paraSpaceAfter: space, breakLine: true } });
    for (const sub of itemsOf(it.sub)) {
      runs.push({ text: sub.text || "", options: { bullet: { indent: 16 }, indentLevel: 1, fontSize: size - 2, color: C.sub, paraSpaceAfter: space * 0.75, breakLine: true } });
    }
  }
  if (runs.length) runs[runs.length - 1].options.breakLine = false;
  return runs;
}
// Height of bulletRuns(items, size, space) in a box of width w.
const bulletsHeight = (items, size, w, space) => items.reduce((sum, it) => sum + textHeight(it.text, w - 0.25, size) + space / 72
  + itemsOf(it.sub).reduce((k, sub) => k + textHeight(sub.text, w - 0.65, size - 2) + space * 0.75 / 72, 0), 0);

// Rows with a bold heading on the left and the explanation on the right (executive summary style).
function headedRows(slide, a, items, numbered) {
  const rowH = Math.min(DENSE ? 1.0 : 1.4, a.h / Math.max(1, items.length));
  const compact = editorial && items.every(it => it.head && ems(it.head) <= 6 && !it.icon) && a.w > 10;
  const withIcon = items.some((it) => it.icon);
  const lead = withIcon ? 0.75 : numbered && !compact ? 0.6 : 0, wide = Math.min(3.6, a.w * 0.32);
  // The heading column is as wide as the longest heading needs, so the text starts next to it.
  const headW = compact ? 2.3 : DENSE ? wide : Math.min(wide, Math.max(1.7, lead + Math.max(...items.map((it) => ems(it.head))) * 20 / 72 + 0.25));
  const middle = compact || !DENSE, room = rowH - 0.28;
  // One text size for every row: the largest that fits them all.
  const rowText = DENSE || compact ? 0 : largest(19, 0, (n) => n >= 15 && items.every((it) => textHeight(it.text, a.w - headW - 0.3, n)
    + itemsOf(it.sub).reduce((k, x) => k + textHeight(x.text, a.w - headW - 0.5, 12), 0) <= room));
  const rowHead = rowText ? rowText + 1 : z(17);
  items.forEach((it, i) => {
    const y = a.y + rowH * i;
    let hx = a.x;
    if (withIcon) {
      icon(slide, it.icon, a.x, middle ? y + (rowH - 0.56) / 2 : y + 0.1, 0.56);
      hx += 0.75;
    } else if (numbered && !compact) {
      const cy = middle ? y + (rowH - 0.42) / 2 : y + 0.16;
      slide.addShape(S.ellipse, { x: a.x, y: cy, w: 0.42, h: 0.42, fill: { color: C.accent }, line: { color: C.accent } });
      slide.addText(String(i + 1), T({ x: a.x, y: cy, w: 0.42, h: 0.42, fontSize: 14, bold: true, color: C.onAccent, align: "center", valign: "middle" }));
      hx += 0.6;
    }
    slide.addText(it.head || "", T({ x: hx, y: y + 0.14, w: headW - (hx - a.x), h: room, valign: middle ? "middle" : "top", fontSize: fit(it.head, rowHead, headW - (hx - a.x), 2, z(13)), bold: true, color: C.accent }));
    const tw = a.w - headW - 0.3;
    const size = rowText || fit(it.text, compact ? 17 : z(15), tw, Math.max(1, Math.floor((rowH - 0.25) / (DENSE ? 0.26 : 0.32))), z(12));
    const body = [{ text: it.text || "", options: { fontSize: size, color: C.ink, breakLine: !!itemsOf(it.sub).length } },
      ...itemsOf(it.sub).map((x, k, arr) => ({ text: x.text || "", options: { bullet: { indent: 14 }, fontSize: z(12), color: C.sub, breakLine: k < arr.length - 1 } }))];
    slide.addText(body, T({ x: a.x + headW + 0.3, y: y + 0.14, w: itemsOf(it.sub).length ? tw : evenWidth(it.text, tw, size), h: room, valign: middle ? "middle" : "top" }));
    if (i < items.length - 1) X.hline(slide, a.x, y + rowH, a.w, C.line, 0.75);
  });
}

// Cover on the page colour, for company logos made for white paper.
function lightCover(slide, s, b) {
  slide.background = { color: C.bg };
  logo(slide, BRAND.logo, 0.9, 0.8, 3.0, 0.7);
  const tw = W - 1.8 - (b.image ? W * 0.45 - 0.5 : 0);
  if (b.image) photo(slide, b.image, W - W * 0.45, 0, W * 0.45, H);
  const base = fit(s.title, 40, tw, 2, 26), cover = headingBreak(s.title, tw, base, Math.round(base * 0.85));
  slide.addText(s.title || deck.title || "", T({ sourceKey: "title", x: 0.9, y: 2.2, w: cover.w, h: 1.9, fontSize: cover.size, bold: true, valign: "bottom" }));
  if (b.subtitle || s.message) slide.addText(b.subtitle || s.message, T({ x: 0.9, y: 4.6, w: tw, h: 0.9, fontSize: 18, color: C.sub }));
  const foot = [b.presenter, b.date].filter(Boolean).join("　｜　");
  if (foot) slide.addText(foot, T({ x: 0.9, y: H - 1.1, w: tw, h: 0.4, fontSize: 13, color: C.sub }));
  footer(slide, s, 0, { x: 0.9, w: tw + 0.8 });
}

// The colour lightened toward white until it reads on the background (contrast 3:1, enough for large text).
function readableOn(fg, bg) {
  const rgb = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const L = (h) => { const [r, g, b] = rgb(h).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => (Math.max(L(a), L(b)) + 0.05) / (Math.min(L(a), L(b)) + 0.05);
  let c = fg;
  for (let t = 0.1; ratio(c, bg) < 3 && t <= 1; t += 0.1) c = rgb(fg).map((v) => Math.round((v + (1 - v) * t) * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
  return c;
}

// One panel of a reading slide: a short header with a rule, the exhibit, and the insight line under it.
function panel(slide, p, box) {
  const b = p.body || {};
  X.hline(slide, box.x, box.y, box.w, C.accent, 1.5);
  slide.addText(p.title || "", T({ x: box.x, y: box.y + 0.07, w: box.w, h: 0.28, fontSize: 12, bold: true }));
  const note = p.note || "";
  const nh = note ? Math.min(2, linesAt("▶ " + note, box.w - 0.1, 11)) * 0.2 + 0.1 : 0;
  const a = { x: box.x, y: box.y + 0.42, w: box.w, h: box.h - 0.42 - nh - (note ? 0.06 : 0) };
  const k = p.kind;
  if (k === "chart") XP.chart(slide, a, b);
  else if (k === "table") XP.table(slide, a, b);
  else if (k === "matrix") XP.matrix(slide, a, b);
  else if (k === "timeline") XP.timeline(slide, a, b);
  else if (k === "stats") {
    // Number, label and a small line under it, scaled to the room the panel has.
    const items = itemsOf(b.items).slice(0, 3), w = a.w / Math.max(1, items.length);
    const vh = Math.min(0.62, a.h * 0.45), big = Math.min(30, Math.round(vh * 50));
    items.forEach((it, i) => {
      const x = a.x + w * i, hi = it.highlight ?? i === 0;
      slide.addText(String(it.value ?? ""), T({ x, y: a.y, w: w - 0.15, h: vh, fontSize: fit(String(it.value ?? ""), big, w - 0.15, 1, 16), bold: true, color: hi ? C.accent : C.ink, valign: "middle" }));
      slide.addText(it.label || "", T({ x, y: a.y + vh + 0.04, w: w - 0.15, h: 0.26, fontSize: 11, bold: true }));
      if (it.sub) slide.addText(it.sub, T({ x, y: a.y + vh + 0.3, w: w - 0.15, h: Math.max(0.22, a.h - vh - 0.3), fontSize: 10, color: C.sub }));
    });
  } else if (k === "text") {
    slide.addText(String(b.text || ""), T({ ...a, fontSize: 12, lineSpacingMultiple: 1.15 }));
  } else {
    const items = itemsOf(b.items), count = items.reduce((n, it) => n + 1 + itemsOf(it.sub).length, 0);
    slide.addText(bulletRuns(items, count > 6 ? 11 : 12), T({ ...a, x: a.x + 0.05, w: a.w - 0.05 }));
  }
  if (note) slide.addText([{ text: "▶ ", options: { color: C.accent } }, { text: note, options: { color: C.ink } }],
    T({ x: box.x, y: box.y + box.h - nh, w: box.w, h: nh, fontSize: 11, bold: true, valign: "top" }));
}

function diagram(slide, s, n) {
  diagramMarks(slide, frame(slide, s, n), s, { pptx, C, T, fit });
}

const kinds = {
  tree: diagram,
  causal: diagram,
  options: diagram,
  sensitivity: diagram,
  gates: diagram,
  title(slide, s) {
    const b = s.body || {};
    if (editorial && b.image && s.title && s.title.split("\n").length <= 2 && ems(s.title) <= 16 && !String(s.title).split("\n").some(x => ems(x) > 9) && ems(b.subtitle || s.message) < 26) {
      slide.background = { color: C.dark };
      photo(slide, b.image, 7.7, 0, W - 7.7, H);
      const meta = [b.presenter, b.date].filter(Boolean).join("    /    ");
      if (meta) slide.addText(meta, T({ x: 0.72, y: 0.65, w: 6.35, h: 0.55, fontSize: 12, color: C.darkSub }));
      slide.addText(s.title, T({ sourceKey: "title", x: 0.7, y: 2, w: 6.55, h: 2.04, fontSize: 47, bold: true, color: C.onDark, valign: "bottom" }));
      if (b.subtitle || s.message) slide.addText(b.subtitle || s.message, T({ x: 0.74, y: 4.45, w: 6.3, h: 0.9, fontSize: 17, color: C.darkSub }));
      footer(slide, s, 0, { x: 0.74, w: 7.1 }, C.darkSub);
      return;
    }
    if (BRAND && BRAND.cover === "light") return lightCover(slide, s, b);
    slide.background = { color: C.dark };
    if (BRAND && BRAND.logo_dark) logo(slide, BRAND.logo_dark, 0.9, 0.8, 2.6, 0.6);
    // With a photo: the picture takes the right side, the title stays on the dark left side.
    const pw = b.image ? W * 0.45 : 0, tw = W - 1.8 - (pw ? pw - 0.5 : 0);
    if (pw) photo(slide, b.image, W - pw, 0, pw, H);
    const base = fit(s.title, 40, tw, 2, 26), cover = headingBreak(s.title, tw, base, Math.round(base * 0.85));
    slide.addText(s.title || deck.title || "", T({ sourceKey: "title", x: 0.9, y: 2.0, w: cover.w, h: 1.9, fontSize: cover.size, bold: true, color: C.onDark, valign: "bottom" }));
    if (b.subtitle || s.message) slide.addText(b.subtitle || s.message, T({ x: 0.9, y: 4.4, w: tw, h: 0.9, fontSize: 18, color: C.darkSub }));
    const foot = [b.presenter, b.date].filter(Boolean).join("　｜　");
    if (foot) slide.addText(foot, T({ x: 0.9, y: H - 1.1, w: tw, h: 0.4, fontSize: 13, color: C.darkSub }));
    footer(slide, s, 0, { x: 0.9, w: tw + 0.8 }, C.darkSub);
  },
  section(slide, s) {
    const b = s.body || {};

    slide.background = { color: C.dark };
    if (BRAND && BRAND.logo_dark && !b.image) logo(slide, BRAND.logo_dark, W - M - 1.8, 0.24, 1.8, 0.36, true);
    if (b.image) {   // full-bleed photo under a dark veil so the white title stays readable
      photo(slide, b.image, 0, 0, W, H);
      slide.addShape(S.rect, { x: 0, y: 0, w: W, h: H, fill: { color: C.dark, transparency: 30 }, line: { type: "none" } });
      footer(slide, s, 0, { x: 0.9, w: W - 1.5 }, C.onDark);
    }
    if (b.no) slide.addText(String(b.no), T({ x: 0.9, y: 2.2, w: 3, h: 0.9, fontSize: 40, bold: true, color: b.image ? C.onDark : readableOn(C.accent, C.dark) }));
    slide.addText(s.title || "", T({ x: 0.9, y: 3.1, w: W - 1.8, h: 1.1, fontSize: 34, bold: true, color: C.onDark }));
    if (s.message) slide.addText(s.message, T({ x: 0.9, y: 4.25, w: W - 1.8, h: 0.9, fontSize: 18, color: C.darkSub }));
  },
  agenda(slide, s, n) {
    const a = frame(slide, s, n);
    const b = s.body || {};
    const items = itemsOf(b.items).length ? itemsOf(b.items) : (deck.slides || []).filter((x) => x.kind === "section").map((x) => ({ text: x.title }));
    const rowH = Math.min(0.85, a.h / Math.max(1, items.length));
    items.forEach((it, i) => {
      const on = b.current == null || b.current === i || b.current === it.text;
      const y = a.y + rowH * i;
      slide.addText(String(i + 1).padStart(2, "0"), T({ x: a.x, y, w: 0.9, h: rowH, fontSize: 22, bold: true, color: on ? C.accent : C.mute, valign: "middle" }));
      slide.addText(it.text || "", T({ x: a.x + 1.0, y, w: a.w - 1.0, h: rowH, fontSize: 20, bold: on, color: on ? C.ink : C.mute2, valign: "middle" }));
      if (i < items.length - 1) X.hline(slide, a.x, y + rowH, a.w, C.line, 0.75);
    });
  },
  bullets(slide, s, n) {
    const a = frame(slide, s, n);
    const items = itemsOf((s.body || {}).items);
    if (items.some((it) => it.head)) return headedRows(slide, a, items, false);
    const count = items.reduce((k, it) => k + 1 + itemsOf(it.sub).length, 0);
    const base = z(count > 8 ? 15 : count > 5 ? 17 : 19);
    const size = DENSE ? base : largest(24, base, (n) => bulletsHeight(items, n, a.w - 0.1, 16) <= a.h * 0.9);
    slide.addText(size > base ? bulletRuns(items, size, 16) : bulletRuns(items, size), T({ ...a, x: a.x + 0.1, w: a.w - 0.1 }));
  },
  summary(slide, s, n) {
    if (s.body?.focus) return diagram(slide, s, n);
    headedRows(slide, frame(slide, s, n), itemsOf((s.body || {}).items), true);
  },
  two(slide, s, n) {
    const a = frame(slide, s, n);
    const b = s.body || {};
    const gap = b.arrow ? 0.9 : 0.5, w = (a.w - gap) / 2, sides = [b.left || {}, b.right || {}];
    const tall = (n) => Math.max(...sides.map((side) => bulletsHeight(itemsOf(side.items), n, w - 0.55, n > 15 ? 12 : 8)));
    const size = DENSE ? z(15) : largest(20, 15, (n) => tall(n) <= (a.h - 1.1) * 0.9);
    if (!DENSE) a.h = Math.min(a.h, Math.max(a.h * 0.72, tall(size) + 1.35));   // no half-empty panel
    sides.forEach((side, i) => {
      const x = a.x + i * (w + gap), on = (b.emphasis || (b.arrow ? "right" : "")) === (i ? "right" : "left");
      if (on) slide.addShape(S.rect, { x, y: a.y, w, h: a.h, fill: { color: C.soft }, line: { color: C.soft } });
      const ix = icon(slide, side.icon, x + 0.25, a.y + 0.12, 0.52, { on, dim: !on && !!(b.emphasis || b.arrow) }) ? 0.68 : 0;
      slide.addText(side.head || "", T({ x: x + 0.25 + ix, y: a.y + 0.2, w: w - 0.5 - ix, h: 0.45, fontSize: DENSE ? z(17) : fit(side.head, Math.max(17, size + 1), w - 0.5 - ix, 1, 17), bold: true, color: on ? C.accent : C.ink }));
      X.hline(slide, x + 0.25, a.y + 0.75, w - 0.5, on ? C.accent : C.ink, 1.25);
      slide.addText(bulletRuns(itemsOf(side.items), size, size > 15 ? 12 : undefined), T({ x: x + 0.3, y: a.y + 0.95, w: w - 0.55, h: a.h - 1.1 }));
    });
    if (b.arrow) slide.addShape(S.chevron, { x: a.x + w + gap / 2 - 0.22, y: a.y + a.h / 2 - 0.35, w: 0.44, h: 0.7, fill: { color: C.mute }, line: { color: C.mute } });
  },
  stats(slide, s, n) {
    const a = frame(slide, s, n);
    const items = itemsOf((s.body || {}).items).slice(0, 4);
    const lift = items.some((it) => it.icon) ? 0.75 : 0;
    const w = a.w / Math.max(1, items.length), top0 = a.y + Math.max(0, (a.h - 3.2 - lift) / 2) * 0.6, top = top0 + lift;
    items.forEach((it, i) => {
      const x = a.x + i * w;
      if (i) X.vline(slide, x, top0, 2.9 + lift, C.line, 1);
      if (lift) icon(slide, it.icon, x + 0.3, top0, 0.62);
      slide.addText(String(it.value || ""), T({ x: x + 0.3, y: top, w: w - 0.6, h: 1.3, fontSize: fit(it.value, DENSE ? 50 : 60, w - 0.6, 1, 26), bold: true, color: C.accent, valign: "bottom" }));
      slide.addText(it.label || "", T({ x: x + 0.3, y: top + 1.4, w: w - 0.6, h: 0.75, fontSize: DENSE ? 15 : fit(it.label, 17, w - 0.6, 2, 15), bold: true }));
      if (it.delta) {
        const bad = /^[-−▲]/.test(String(it.delta)) !== (it.good === "down");   // good:"down" when a fall is good news
        slide.addText(String(it.delta), T({ x: x + 0.3, y: top + 2.15, w: w - 0.6, h: 0.35, fontSize: DENSE ? 14 : fit(it.delta, 16, w - 0.6, 1, 14), bold: true, color: bad ? C.neg : C.pos }));
      }
      if (it.note) slide.addText(it.note, T({ x: x + 0.3, y: top + (it.delta ? 2.5 : 2.15), w: w - 0.6, h: 0.6, fontSize: DENSE ? 11 : fit(it.note, 13, w - 0.6, 2, 11), color: C.sub }));
    });
  },
  flow(slide, s, n) {
    const a = frame(slide, s, n);
    const measures = s.body?.measures;
    if (measures) {
      const row = 1.55, y = a.y + a.h - row, w = a.w / measures.length;
      X.hline(slide, a.x, y, a.w, C.line, 1);
      measures.forEach((m, i) => {
        const x = a.x + i * w;
        slide.addText(m.label, T({ x, y: y + 0.23, w: w - 0.12, h: 0.37, fontSize: fit(m.label, 14, w - 0.12, 1, 11), color: C.sub }));
        slide.addText(m.value, T({ x, y: y + 0.66, w: w - 0.12, h: 0.73, fontSize: fit(m.value, 30, w - 0.12, 1, 17), bold: true,
          color: m.highlight ? C.accent : C.ink }));
      });
      a.h -= row + 0.12;
    }
    const steps = itemsOf((s.body || {}).steps).slice(0, 6);
    const overlap = 0.12, w = (a.w + overlap * (steps.length - 1)) / Math.max(1, steps.length);
    const anyHi = steps.some((st) => st.highlight);
    // Size the arrows and the text to the free room, then place the whole block a little above the middle.
    const bh = DENSE ? 0.8 : 1, tw = w - overlap - 0.24, lift = steps.some((st) => st.icon) ? 0.8 : 0;
    const tall = (n) => Math.max(0, ...steps.map((st) => (itemsOf(st.items).length ? bulletsHeight(itemsOf(st.items), n, tw, 8) : textHeight(st.text, tw, n))));
    const size = DENSE ? 14 : largest(18, 14, (n) => bh + 0.25 + lift + tall(n) <= a.h * 0.85);
    const top = a.y + (DENSE ? Math.max(0, a.h - 3.6) * 0.35 : Math.max(0, a.h - (bh + 0.25 + lift + tall(size))) * 0.42);
    steps.forEach((st, i) => {
      const x = a.x + i * (w - overlap), hi = st.highlight;
      const fill = hi || !anyHi ? C.accent : C.mute2;
      // Custom outlines: Quick Look draws the homePlate preset wrongly.
      const tip = 0.32 / w, pts = [{ x: 0, y: 0 }, { x: w * (1 - tip), y: 0 }, { x: w, y: bh / 2 }, { x: w * (1 - tip), y: bh }, { x: 0, y: bh },
        ...(i ? [{ x: w * tip, y: bh / 2 }] : []), { close: true }];
      slide.addShape(S.custGeom, { x, y: top, w, h: bh, points: pts, fill: { color: fill }, line: { color: C.bg, width: 1.5 } });
      slide.addText(st.head || "", T({ x: x + (i ? 0.38 : 0.18), y: top, w: w - 0.65, h: bh, fontSize: fit(st.head, DENSE ? 15 : 18, w - 0.65, 2, 11), bold: true, color: fill === C.accent ? C.onAccent : "FFFFFF", align: "center", valign: "middle" }));
      const items = itemsOf(st.items);
      const body = items.length ? bulletRuns(items, size) : [{ text: st.text || "", options: { fontSize: size } }], under = top + bh + 0.25;
      const dy = icon(slide, st.icon, x + 0.12, under, 0.6, { dim: anyHi && !hi }) ? 0.8 : 0;
      slide.addText(body, T({ x: x + 0.12, y: under + dy, w: items.length ? tw : evenWidth(st.text, tw, size), h: a.y + a.h - under - 0.05 - dy }));
    });
  },
  chart(slide, s, n) { X.chart(slide, frame(slide, s, n), s.body || {}); },
  matrix(slide, s, n) { X.matrix(slide, frame(slide, s, n), s.body || {}); },
  timeline(slide, s, n) { X.timeline(slide, frame(slide, s, n), s.body || {}); },
  table(slide, s, n) { X.table(slide, frame(slide, s, n), s.body || {}); },
  // Reading slide: 1-4 exhibits in a grid (layout "main": the first one large on the left).
  panels(slide, s, n) {
    const a = frame(slide, s, n), b = s.body || {};
    const ps = (b.panels || []).slice(0, 4), k = Math.max(1, ps.length), gap = 0.3;
    let boxes;
    if (b.layout === "main" && k >= 2) {
      const lw = (a.w - gap) * 0.58, rw = a.w - gap - lw, rh = (a.h - gap * (k - 2)) / (k - 1);
      boxes = [{ x: a.x, y: a.y, w: lw, h: a.h }, ...ps.slice(1).map((_, i) => ({ x: a.x + lw + gap, y: a.y + i * (rh + gap), w: rw, h: rh }))];
    } else {
      const cols = Math.min(k, b.cols || (k === 4 ? 2 : k)), rows = Math.ceil(k / cols);
      const w = (a.w - gap * (cols - 1)) / cols, h = (a.h - gap * (rows - 1)) / rows;
      boxes = ps.map((_, i) => ({ x: a.x + (i % cols) * (w + gap), y: a.y + Math.floor(i / cols) * (h + gap), w, h }));
    }
    ps.forEach((p, i) => panel(slide, p || {}, boxes[i]));
  },
  quote(slide, s, n) {
    const b = s.body || {};
    slide.background = { color: C.bg };
    const pw = b.image ? W * 0.38 : 0, x0 = pw ? pw + 0.2 : 0;   // a photo (of the speaker, the place) on the left
    if (pw) photo(slide, b.image, 0, 0, pw, H);
    footer(slide, s, n, { x: x0 + M, w: W - x0 - 2 * M });
    const tw = W - x0 - 3.2;
    slide.addText("“", T({ x: x0 + 1.0, y: 1.1, w: 1.2, h: 1.2, fontSize: 80, bold: true, color: C.accent }));
    slide.addText(b.text || s.message || "", T({ x: x0 + 1.6, y: 2.1, w: tw, h: 2.8, fontSize: fit(b.text || s.message, 28, tw, 4, 18), bold: true, valign: "middle" }));
    if (b.by) slide.addText("— " + b.by, T({ x: x0 + 1.6, y: 5.1, w: tw, h: 0.5, fontSize: 15, color: C.sub, align: "right" }));
  },
  // layout: fit (whole picture, default) / fill (crop to the body) / half (photo on one side, text on the other)
  //         / full (photo over the whole slide, message on a dark band)
  image(slide, s, n) {
    const b = s.body || {};
    const p = b.image || b.path, layout = b.layout || "fit";
    if (layout === "full") {
      slide.background = { color: C.dark };
      photo(slide, p, 0, 0, W, H);
      const bandH = s.message && s.title ? 2.25 : 1.85;
      slide.addShape(S.rect, { x: 0, y: H - bandH, w: W, h: bandH, fill: { color: "000000", transparency: 38 }, line: { type: "none" } });
      if (s.message && s.title) slide.addText(s.title, T({ sourceKey: "title", x: M, y: H - bandH + 0.3, w: W - 2 * M, h: 0.32, fontSize: 14, bold: true, color: "FFFFFF" }));
      const head = s.message || s.title || "";
      slide.addText(head, T({ sourceKey: s.message ? "message" : "title", x: M, y: H - bandH + (s.message && s.title ? 0.68 : 0.32), w: W - 2 * M, h: 0.95, fontSize: fit(head, 28, W - 2 * M, 2, 20), bold: true, color: "FFFFFF" }));
      footer(slide, s, n, { x: M, w: W - 2 * M }, "FFFFFF");
      return;
    }
    if (layout === "half") {
      const pw = W * 0.42, left = b.side === "left";
      photo(slide, p, left ? 0 : W - pw, 0, pw, H);
      const a = frame(slide, s, n, left ? { x: pw + 0.55, w: W - pw - 0.55 - M } : { x: M, w: W - pw - M - 0.55 });
      const items = itemsOf(b.items);
      if (items.some((it) => it.head || it.icon)) return headedRows(slide, a, items, false);
      const runs = items.length ? bulletRuns(items, 16) : [{ text: b.text || b.caption || "", options: { fontSize: 16, color: C.ink } }];
      slide.addText(runs, T({ ...a, x: a.x + 0.05, w: a.w - 0.05 }));
      return;
    }
    const a = frame(slide, s, n);
    const cap = b.caption ? 0.4 : 0;
    const m = photo(slide, p, a.x, a.y, a.w, a.h - cap, layout === "fill" ? "cover" : "contain");
    if (m && layout !== "fill") {   // a hairline around screenshots and diagrams so light edges do not fade into the slide
      const r = Math.min(a.w / m.w, (a.h - cap) / m.h), iw = m.w * r, ih = m.h * r;
      slide.photoFrame({ x: a.x + (a.w - iw) / 2, y: a.y + (a.h - cap - ih) / 2, w: iw, h: ih, fill: { type: "none" }, line: { color: C.line, width: 0.75 } });
    }
    if (cap) slide.addText(b.caption, T({ x: a.x, y: a.y + a.h - cap + 0.08, w: a.w, h: 0.32, fontSize: 12, color: C.sub, align: "center" }));
  },
  // 2–6 cards side by side (two rows from 5). Each card: a photo or an icon, a heading and a short text.
  cards(slide, s, n) {
    const a = frame(slide, s, n);
    const items = itemsOf((s.body || {}).items).slice(0, 6);
    const cols = items.length <= 4 ? Math.max(1, items.length) : 3, rows = Math.ceil(items.length / cols);
    const gap = 0.3, cw = (a.w - gap * (cols - 1)) / cols, tw = cw - 0.6;
    const full = (a.h - gap * (rows - 1)) / rows;
    const side = rows > 1;                       // two rows: the icon sits beside the heading to save height
    const textOf = (it) => it.text || itemsOf(it.items).map((x) => x.text || "").join("\n");
    // Cards as tall as the fullest one: empty card bottoms look unfinished. "k" grows the text with the free room.
    const headAt = (k) => 17 + k, textAt = (k) => 14 + k, iconAt = (k) => (side ? 0.56 : 0.76 + k * 0.04);
    const photoH = Math.min(cw * 0.6, full * 0.55);
    const headH = (it, k) => (linesAt(it.head, side && it.icon ? tw - 0.75 : tw, headAt(k)) > 1 ? 0.78 : 0.44) * headAt(k) / 17;
    const needAt = (k) => Math.max(...items.map((it) => (it.image ? photoH + 0.22 : 0.3) + (!it.image && it.icon && !side ? iconAt(k) + 0.22 : 0)
      + Math.max(headH(it, k), side && it.icon ? iconAt(k) : 0) + 0.1 + Math.max(1, linesAt(textOf(it), tw, textAt(k)) + itemsOf(it.items).length) * 0.3 * textAt(k) / 14 + 0.35));
    const grow = DENSE ? 0 : largest(5, 0, (k) => needAt(k) <= full * 0.9 && items.every((it) => headH(it, k) / headAt(k) <= headH(it, 0) / 17 + 1e-6)), iconD = iconAt(grow), need = needAt(grow);
    const ch = Math.min(full, Math.max(need, full * (DENSE ? 0.55 : 0.8)));
    const inset = !DENSE && !side && !items.some((it) => it.image) ? Math.max(0, ch - need) * 0.5 : 0;   // share the spare height
    const anyHi = items.some((it) => it.highlight);
    items.forEach((it, i) => {
      const x = a.x + (i % cols) * (cw + gap), y = a.y + Math.floor(i / cols) * (ch + gap);
      const on = !!it.highlight, dim = anyHi && !on;
      slide.addShape(S.rect, { x, y, w: cw, h: ch, fill: { color: on ? C.soft : C.bg }, line: { color: on ? C.soft : C.line, width: 0.75 } });
      let ty = y + 0.3 + inset, hx = x + 0.3, hh = headH(it, grow);
      if (it.image) {
        photo(slide, it.image, x, y, cw, photoH);
        ty = y + photoH + 0.22;
      } else if (icon(slide, it.icon, x + 0.3, ty, iconD, { on, dim })) {
        if (side) { hx += iconD + 0.19; hh = Math.max(hh, iconD); } else ty += iconD + 0.22;
      }
      const hs = fit(it.head, headAt(grow), x + cw - 0.3 - hx, 2, 13);
      slide.addText(it.head || "", T({ x: hx, y: ty, w: x + cw - 0.3 - hx, h: hh, fontSize: hs, bold: true, color: dim ? C.ink : C.accent, valign: side && it.icon ? "middle" : "top" }));
      const subs = itemsOf(it.items);
      const left = y + ch - ty - hh - 0.2;
      const size = subs.length ? textAt(grow) - 1 : fit(it.text, textAt(grow), tw, Math.max(1, Math.floor(left / (0.3 * textAt(grow) / 14))), 11);
      const body = subs.length ? bulletRuns(subs, size) : [{ text: it.text || "", options: { fontSize: size, color: C.ink } }];
      if (left > 0.2) slide.addText(body, T({ x: x + 0.3, y: ty + hh + 0.1, w: subs.length ? tw : evenWidth(it.text, tw, size), h: left }));
    });
  },
  closing(slide, s, n) {
    const a = frame(slide, s, n);
    const items = itemsOf((s.body || {}).items).slice(0, 5);
    if (items.some((it) => it.head)) return headedRows(slide, a, items, true);
    const contact = (s.body || {}).contact, free = a.h - (contact ? 0.55 : 0);
    const step = DENSE ? 0.9 : Math.min(1.35, Math.max(0.9, free / Math.max(3, items.length))), d = DENSE ? 0.5 : 0.6;
    const size = DENSE ? 19 : largest(24, 19, (n) => items.every((it) => textHeight(it.text, a.w - d - 0.25, n) <= step - 0.2));
    items.forEach((it, i) => {
      const y = a.y + i * step, cy = y + (step - 0.3 - d) / 2;
      if (!icon(slide, it.icon, a.x, cy, d, { on: true })) {
        slide.addShape(S.ellipse, { x: a.x, y: cy, w: d, h: d, fill: { color: C.accent }, line: { color: C.accent } });
        slide.addText(String(i + 1), T({ x: a.x, y: cy, w: d, h: d, fontSize: DENSE ? 16 : 19, bold: true, color: C.onAccent, align: "center", valign: "middle" }));
      }
      slide.addText(it.text || "", T({ x: a.x + d + 0.25, y: y - 0.05, w: evenWidth(it.text, a.w - d - 0.25, size), h: step - 0.2, fontSize: size, valign: "middle" }));
    });
    if (contact) slide.addText(contact, T({ x: a.x, y: a.y + a.h - 0.4, w: a.w, h: 0.4, fontSize: 13, color: C.sub }));
  },
};


function draw(slide, s, i, media) {
  MEDIA = media;
  tracker = deck.slides.slice(0, i).reverse().find(x => x.kind === "section")?.title || "";
  const layer = objects(slide, s, T, media);
  layer.added(true);
  (Object.hasOwn(kinds, s.kind) ? kinds[s.kind] : kinds.bullets)(layer, s, i + 1);
  layer.added(false);
}
return { draw, C };
}
createLayout.diagramMarks = diagramMarks;
if (node) module.exports = createLayout;
else window.slideLayout = createLayout;
})();
