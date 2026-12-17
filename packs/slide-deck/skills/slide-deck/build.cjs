// Build a .pptx from one deck record of the slide-deck pack.
// Usage: node build.cjs <record.json> <out.pptx> [font]
// Called by deck.py (it sets NODE_PATH to the cached pptxgenjs).
//
// Style rules (consulting decks): the title states the conclusion and sits at the same place on
// every slide; one exhibit per slide; one highlighted element, the rest in grey; direct labels;
// sources in the footer; no decorative stripes or lines under titles.
"use strict";
const fs = require("fs");
const path = require("path");
const PptxGenJS = require("pptxgenjs");
const JSZip = require("jszip");

// The writer has no group API. Wrap the generated shapes at the frontmost
// member's layer, using identical parent/child transforms to preserve coordinates.
function nativeGroups(xml) {
  if (!xml.includes('name="DSGroup_')) return xml;
  let next = 1;
  for (const match of xml.matchAll(/<p:cNvPr id="(\d+)"/g)) next = Math.max(next, Number(match[1]) + 1);
  const groups = new Map(), replacements = new Map();
  const elements = /<p:sp>.*?<\/p:sp>|<p:pic>.*?<\/p:pic>/gs;
  for (const { index, 0: shape } of xml.matchAll(elements)) {
    const id = shape.match(/<p:cNvPr [^>]*name="DSGroup_([a-z0-9]+)"/)?.[1];
    if (!id) continue;
    const pos = shape.match(/<a:off x="(-?\d+)" y="(-?\d+)"\/>\s*<a:ext cx="(\d+)" cy="(\d+)"\/>/);
    if (!pos) throw new Error("Missing transform on a grouped shape");
    const [x, y, w, h] = pos.slice(1).map(Number);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push({ index, shape, x, y, w, h });
  }
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const x = Math.min(...members.map(m => m.x)), y = Math.min(...members.map(m => m.y));
    const w = Math.max(1, ...members.map(m => m.x + m.w - x));
    const h = Math.max(1, ...members.map(m => m.y + m.h - y));
    for (const m of members) replacements.set(m.index, "");
    const children = members.map(m => m.shape.replace(/name="DSGroup_[a-z0-9]+"/, 'name="Object ' + next++ + '"')).join("");
    const offset = ' x="' + x + '" y="' + y + '"/>', size = ' cx="' + w + '" cy="' + h + '"/>';
    replacements.set(members.at(-1).index,
      '<p:grpSp><p:nvGrpSpPr><p:cNvPr id="' + next + '" name="Group ' + next++ + '"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
      '<p:grpSpPr><a:xfrm><a:off' + offset + '<a:ext' + size + '<a:chOff' + offset + '<a:chExt' + size +
      '</a:xfrm></p:grpSpPr>' + children + '</p:grpSp>');
  }
  return xml.replace(elements, (shape, i) => replacements.get(i) ?? shape);
}

const [recordPath, outPath, fontArg] = process.argv.slice(2);
if (!recordPath || !outPath) {
  console.error("usage: node build.cjs <record.json> <out.pptx> [font]");
  process.exit(2);
}
const FONT = fontArg || "Meiryo UI";
const REC = JSON.parse(fs.readFileSync(recordPath, "utf8"));
const deck = REC.deck;
const BRAND = REC.brand || null;                // company look, resolved by deck.py (brand.py)

const pptx = new PptxGenJS();
pptx.layout = "LAYOUT_WIDE";
pptx.title = deck.title || "";
pptx.theme = { headFontFace: FONT, bodyFontFace: FONT };

const FIT = require("./fitcheck.cjs");          // text that may not fit its box
const { draw, C } = require("../../layout.js")(deck, BRAND, FONT, pptx, FIT);
(async () => {
  const logos = BRAND ? [BRAND.logo, BRAND.logo_dark].filter(Boolean) : [];
  const media = await require("./media.cjs").prepare({ ...deck, slides: [...(deck.slides || []), { body: { items: logos.map((image) => ({ image })) } }] }, [C.accent, C.onAccent, C.mute2]);
  (deck.slides || []).forEach((s, i) => {
    const slide = pptx.addSlide();
    if (s.appendixFor) slide.hidden = true;
    FIT.watch(slide, i + 1, s.id);
    draw(slide, s, i, media);
    if (s.notes) slide.addNotes(String(s.notes));
  });
  const buf = await pptx.write({ outputType: "nodebuffer" });
  // pptxgenjs leaves the East Asian theme font empty, so Japanese headings fall back to Mincho.
  const zip = await JSZip.loadAsync(buf);
  for (const name of Object.keys(zip.files).filter((f) => /^ppt\/theme\/theme\d+\.xml$/.test(f))) {
    const xml = await zip.file(name).async("string");
    zip.file(name, xml.replace(/<a:ea typeface=""/g, `<a:ea typeface="${FONT}"`));
  }
  // Bullet marks in the sub colour (pptxgenjs cannot set it; Quick Look draws them black otherwise).
  for (const name of Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f))) {
    const xml = await zip.file(name).async("string");
    zip.file(name, nativeGroups(xml).replace(/(<a:buSzPct [^>]*\/>)?<a:buChar /g, `<a:buClr><a:srgbClr val="${C.sub}"/></a:buClr>$1<a:buChar `));
  }
  // Editable charts: pptxgenjs writes the embedded table range with a stray quote (ref="A1:B7'").
  // Keynote then drops the whole chart, so fix it inside each embedded workbook.
  for (const name of Object.keys(zip.files).filter((f) => /^ppt\/embeddings\/[^/]+\.xlsx$/.test(f))) {
    const book = await JSZip.loadAsync(await zip.file(name).async("nodebuffer")), fixed = new JSZip();
    for (const [part, file] of Object.entries(book.files)) {
      if (file.dir) continue;
      let data = await file.async("nodebuffer");
      if (/^xl\/tables\/table\d+\.xml$/.test(part)) data = Buffer.from(data.toString("utf8").replace(/ref="([A-Z]+\d+:[A-Z]+\d+)'"/g, 'ref="$1"'));
      fixed.file(part, data, { createFolders: false });
    }
    zip.file(name, await fixed.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }));
  }
  // Copy files only: folder entries in the zip break opening through some cloud services.
  const out = new JSZip();
  for (const [name, file] of Object.entries(zip.files)) if (!file.dir) out.file(name, await file.async("nodebuffer"), { createFolders: false });
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, await out.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }));
  if (process.env.SLIDE_FIT_OUT) fs.writeFileSync(process.env.SLIDE_FIT_OUT, JSON.stringify(FIT.report()));
  console.log(path.resolve(outPath));
})().catch((e) => { console.error(e); process.exit(1); });
