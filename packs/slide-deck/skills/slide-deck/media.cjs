// Icons and photos for the slide-deck pack.
//   require("./media.cjs").prepare(deck, colors)  -> { icon(name, color), image(path) }  (used by build.cjs)
//   node media.cjs resize <in> <out.jpg> [maxPx]   -> re-encode a photo (EXIF rotation applied, max side maxPx)
//   node media.cjs png <in> <out.png>              -> any picture to PNG (logos)
//   node media.cjs sheet <out.jpg> <img>...        -> numbered contact sheet, to look at search results at once
// Icons are Lucide (ISC). They are drawn to PNG because Quick Look and older PowerPoint do not draw SVG.
"use strict";
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");

const FILES = process.env.SLIDE_FILES || process.cwd();   // data/slide-deck of the workspace (set by deck.py)
const ICON_DIR = path.join(path.dirname(require.resolve("lucide-static/package.json")), "icons");

const resolve = (p) => (p ? (path.isAbsolute(p) ? p : path.join(FILES, p)) : "");
const iconFile = (name) => path.join(ICON_DIR, `${String(name).toLowerCase().replace(/[^a-z0-9-]/g, "")}.svg`);

// Every value under keys "icon" / "image" / "path" anywhere in the deck.
function collect(node, key, out = new Set()) {
  if (Array.isArray(node)) node.forEach((x) => collect(x, key, out));
  else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (key.includes(k) && typeof v === "string" && v) out.add(v);
      else collect(v, key, out);
    }
  }
  return out;
}

async function iconPng(name, color, px = 256) {
  const svg = fs.readFileSync(iconFile(name), "utf8").replace(/currentColor/g, `#${color}`);
  const buf = await sharp(Buffer.from(svg), { density: (72 * px) / 24 }).resize(px, px).png().toBuffer();
  return "image/png;base64," + buf.toString("base64");
}

async function prepare(deck, colors) {
  const icons = {}, images = {};
  for (const name of collect(deck.slides || [], ["icon"])) {
    if (!fs.existsSync(iconFile(name))) { console.error(`icon not found: ${name}`); continue; }
    icons[name] = {};
    for (const c of new Set(colors)) icons[name][c] = await iconPng(name, c);
  }
  for (const p of collect(deck.slides || [], ["image", "path"])) {
    const file = resolve(p);
    if (!fs.existsSync(file)) { console.error(`image not found: ${p}`); continue; }
    const m = await sharp(file).metadata();
    const turned = (m.orientation || 1) >= 5;   // EXIF says the picture is turned 90°
    let credit = null;
    const side = file.replace(/\.[^.]+$/, ".json");      // written by `deck.py photo`
    if (fs.existsSync(side)) try { credit = JSON.parse(fs.readFileSync(side, "utf8")).credit || null; } catch { /* ignore */ }
    images[p] = { file, w: turned ? m.height : m.width, h: turned ? m.width : m.height, credit };
  }
  return {
    icon: (name, color) => (icons[name] || {})[color] || "",
    image: (p) => images[p] || null,
  };
}

async function resize(input, output, max = 1920) {
  await sharp(input).rotate().resize({ width: +max, height: +max, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 82, mozjpeg: true }).toFile(output);
}

// Any picture (PNG, JPEG, SVG, GIF, WebP) to PNG, at most 1200px wide: logos from templates and files.
async function png(input, output) {
  const svg = /\.svg$/i.test(input);
  await sharp(input, svg ? { density: 300 } : {}).resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: !svg }).png().toFile(output);
}

async function sheet(output, files) {
  const cw = 360, ch = 240, cols = Math.min(4, files.length), rows = Math.ceil(files.length / cols);
  const tiles = await Promise.all(files.map(async (f, i) => {
    const label = Buffer.from(`<svg width="44" height="34"><rect width="44" height="34" rx="6" fill="#000" fill-opacity=".72"/><text x="22" y="24" font-size="20" font-family="Helvetica" font-weight="bold" fill="#fff" text-anchor="middle">${i + 1}</text></svg>`);
    let img;
    try { img = await sharp(f).rotate().resize(cw - 8, ch - 8, { fit: "cover" }).composite([{ input: label, left: 6, top: 6 }]).png().toBuffer(); }
    catch { img = await sharp({ create: { width: cw - 8, height: ch - 8, channels: 3, background: "#ddd" } }).composite([{ input: label, left: 6, top: 6 }]).png().toBuffer(); }
    return { input: img, left: (i % cols) * cw + 4, top: Math.floor(i / cols) * ch + 4 };
  }));
  await sharp({ create: { width: cols * cw, height: rows * ch, channels: 3, background: "#fff" } }).composite(tiles).jpeg({ quality: 80 }).toFile(output);
}

module.exports = { prepare, resolve, iconFile };

if (require.main === module) {
  const [cmd, ...args] = process.argv.slice(2);
  const run = cmd === "resize" ? resize(args[0], args[1], args[2]) : cmd === "png" ? png(args[0], args[1])
    : cmd === "sheet" ? sheet(args[0], args.slice(1)) : Promise.reject(new Error("usage: node media.cjs resize|png|sheet ..."));
  run.then(() => console.log(args[cmd === "sheet" ? 0 : 1])).catch((e) => { console.error(e.message || e); process.exit(1); });
}
