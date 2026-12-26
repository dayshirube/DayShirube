/* 資料を Word（.docx）にする（資料の画面の「Word」）。
 * 画面に出ている本文をたどり、ライブラリ docx（app/vendor/docx.umd.js。押したときだけ読み込む）で Word の部品に置き換える。
 * - 見出し → Word の「見出し 1〜6」（ナビゲーション・目次が使える）／段落・太字・斜体・コード・リンク・箇条書き・番号・表・引用・コード
 * - Mermaid・SVG・画像 → PNG（画面で変換）／埋め込みの draw.io・HTML → この PC の Chrome で PNG にしてもらう（tools/doc_snap.py）
 * - 印刷と同じく .no-print は入れない。保存は PDF と同じ置き場（資料と同じフォルダ、資料庫ならダウンロード）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */

const WORD = { busy: false };
const WORD_MAX_W = 620;   // 画像の最大の幅（px。A4 の本文の幅に収まる）
const WORD_MONO = "Consolas";
const wordFont = () => String(P?.preferences?.office_font || "Yu Gothic");   // 本文・見出しの書体（profile の preferences.office_font）

async function loadDocx() {
  return officeScript("vendor/docx.umd.js");
}

const wordSkip = (el) => el.matches?.(".no-print,.code-copy,.mm-tools,.md-img-tools,.md-embed-bar,.mdoc-meta,.cmap-no,script,style");

// A formula goes to Word as an equation (docs-word-math.js), or as it was written when it cannot be read
const wordMath = (D, el, fmt = {}) => wordMathEquation(D, el) || new D.TextRun({ text: el.dataset.tex ?? el.textContent, ...fmt, font: "Cambria Math" });
// 文字の並び（段落の中身）→ TextRun などの配列
function wordRuns(D, node, fmt = {}) {
  const out = [];
  for (const n of node.childNodes) {
    if (n.nodeType === 3) { const t = n.textContent.replace(/\s+/g, " "); if (t) out.push(new D.TextRun({ text: t, ...fmt })); continue; }
    if (n.nodeType !== 1 || wordSkip(n)) continue;
    const tag = n.tagName;
    if (n.classList?.contains("md-math")) { out.push(wordMath(D, n, fmt)); continue; }
    if (tag === "BR") { out.push(new D.TextRun({ text: "", break: 1, ...fmt })); continue; }
    if (tag === "STRONG" || tag === "B") { out.push(...wordRuns(D, n, { ...fmt, bold: true })); continue; }
    if (tag === "MARK") { const fill = MARK_COLORS[markColorOf(n)]?.word; out.push(...wordRuns(D, n, fill ? { ...fmt, shading: { type: D.ShadingType.CLEAR, color: "auto", fill } } : { ...fmt, highlight: "yellow" })); continue; }   // ==text== / =={green}text== (md-mark.js)
    if (tag === "EM" || tag === "I") { out.push(...wordRuns(D, n, { ...fmt, italics: true })); continue; }
    if (tag === "DEL" || tag === "S") { out.push(...wordRuns(D, n, { ...fmt, strike: true })); continue; }
    if (tag === "CODE") { out.push(new D.TextRun({ text: n.textContent, ...fmt, font: WORD_MONO, shading: { type: D.ShadingType.CLEAR, color: "auto", fill: "F2F2F0" } })); continue; }
    if (tag === "INPUT" && n.type === "checkbox") { out.push(new D.TextRun({ text: n.checked ? "☑ " : "☐ ", ...fmt })); continue; }
    if (tag === "A") {
      const href = n.getAttribute("href") || "";
      if (/^https?:/i.test(href)) { out.push(new D.ExternalHyperlink({ link: href, children: wordRuns(D, n, { ...fmt, style: "Hyperlink" }) })); continue; }
    }
    if (tag === "IMG" || n.classList?.contains("md-img")) continue;   // 画像は段落とは別に（wordBlocks）
    out.push(...wordRuns(D, n, fmt));
  }
  return out;
}

// PNG（Blob か ArrayBuffer）→ 画像の段落。幅は WORD_MAX_W まで
async function wordImage(D, data, w, h, caption = "", type = "png") {
  const buf = data instanceof Blob ? await data.arrayBuffer() : data;
  const s = Math.min(1, WORD_MAX_W / (w || WORD_MAX_W));
  const ps = [new D.Paragraph({ alignment: D.AlignmentType.CENTER, spacing: { before: 120, after: caption ? 40 : 160 }, children: [new D.ImageRun({ type, data: buf, transformation: { width: Math.round(w * s), height: Math.round(h * s) } })] })];
  if (caption) ps.push(new D.Paragraph({ alignment: D.AlignmentType.CENTER, spacing: { after: 160 }, children: [new D.TextRun({ text: caption, size: 18, color: "777777" })] }));
  return ps;
}
const b64ToBuf = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;

async function wordImgEl(D, im) {
  const src = im.currentSrc || im.src;
  if (/\.svg(?:$|[?&#])|%2Esvg|image\/svg/i.test(decodeURIComponent(src))) {
    const svg = await (await fetch(src)).text();
    const p = await svgToPng(svg); return wordImage(D, p.blob, p.w, p.h);
  }
  const blob = await imgPng(im), bmp = await createImageBitmap(blob);
  return wordImage(D, blob, bmp.width, bmp.height);
}

async function wordEmbed(D, e) {
  const full = e.querySelector("[data-doc]")?.dataset.doc, title = e.querySelector(".md-embed-bar span")?.textContent || "";
  try {
    if (e.classList.contains("is-drawio")) {
      const r = await api("/api/md", { action: "snap", path: full, kind: "drawio" });
      return wordImage(D, b64ToBuf(r.png), r.w / 2, r.h / 2);
    }
    const text = await (await fetch(docFileUrl(full))).text();
    const h = (await docEmbedPrintHeight(text)) || 420;
    const r = await api("/api/md", { action: "snap", path: full, kind: "html", width: 690, height: h });
    return wordImage(D, b64ToBuf(r.png), r.w / 2, r.h / 2);
  } catch (ex) {
    return [new D.Paragraph({ children: [new D.TextRun({ text: tr("（図「{0}」を入れられませんでした: {1}）", { 0: title, 1: ex.message }), color: "B00020" })] })];
  }
}

// ブロック（見出し・段落・リスト・表…）→ Word の部品の配列
async function wordBlocks(D, parent, ctx = {}) {
  const out = [];
  for (const el of parent.children) {
    if (wordSkip(el)) continue;
    const tag = el.tagName;
    const quote = ctx.quote ? { indent: { left: 360 }, border: { left: { style: D.BorderStyle.SINGLE, size: 18, color: "3572B0", space: 10 } } } : {};
    if (el === ctx.plan?.drop) continue;   // the title is on the cover (docs-word-finish.js)
    if (/^H[1-6]$/.test(tag)) {
      out.push(wordHeading(D, el, ctx.plan));
      if (ctx.plan?.toc && el === ctx.plan.after) out.push(...wordContents(D, ctx.plan));
      continue;
    }
    if (el.classList.contains("mdb-toc")) { if (ctx.plan && !ctx.plan.toc) out.push(...wordContents(D, ctx.plan)); continue; }
    if (el.classList.contains("mdb-panel")) { out.push(...(await wordCallout(D, el, ctx))); continue; }
    if (el.classList.contains("md-math")) { out.push(new D.Paragraph({ alignment: D.AlignmentType.CENTER, spacing: { before: 80, after: 160 }, children: [wordMath(D, el)] })); continue; }
    if (tag === "P") {
      const imgs = [...el.querySelectorAll("img")].filter((im) => !wordSkip(im));
      const runs = wordRuns(D, el);
      if (runs.length && el.textContent.trim()) out.push(new D.Paragraph({ ...quote, spacing: { after: 120 }, children: runs }));
      for (const im of imgs) { try { out.push(...(await wordImgEl(D, im))); } catch {} }
      continue;
    }
    if (tag === "UL" || tag === "OL") { out.push(...(await wordList(D, el, 0, ctx))); continue; }
    if (tag === "TABLE") { out.push(wordTable(D, el), wordGap(D, 240)); continue; }
    if (tag === "PRE") {
      const lines = (el.querySelector("code")?.textContent ?? el.textContent).replace(/\n$/, "").split("\n");
      out.push(...lines.map((ln, i) => new D.Paragraph({ shading: { type: D.ShadingType.CLEAR, color: "auto", fill: "F5F5F3" }, spacing: { before: i ? 0 : 80, after: i === lines.length - 1 ? 160 : 0, line: 260 }, children: [new D.TextRun({ text: ln || " ", font: WORD_MONO, size: 18 })] })));
      continue;
    }
    if (tag === "BLOCKQUOTE") { out.push(...(await wordBlocks(D, el, { ...ctx, quote: true }))); continue; }
    if (tag === "HR") { out.push(new D.Paragraph({ border: { bottom: { style: D.BorderStyle.SINGLE, size: 6, color: "CCCCCC", space: 1 } }, children: [] })); continue; }
    if (tag === "DS-DIAGRAM") {
      const view = el.portable();
      const svg = view.querySelector("svg");
      if (svg) {
        const title = view.querySelector(".dg-title");
        out.push(new D.Paragraph({ children: wordRuns(D, title) }));
        title.remove();
        try {
          const bounds = svg.viewBox.baseVal;
          const scale = Math.min(2, 4096 / Math.max(bounds.width, bounds.height));
          const p = await svgToPng(new XMLSerializer().serializeToString(svg), scale);
          out.push(...(await wordImage(D, p.blob, p.w, p.h)));
        } catch {
          out.push(new D.Paragraph({ children: [new D.TextRun(el.dataset.source)] }));
        }
        svg.remove();
        out.push(...(await wordBlocks(D, view, ctx)));
      } else out.push(new D.Paragraph({ children: [new D.TextRun(view.textContent)] }));
      continue;
    }
    if (el.classList.contains("mermaid")) {
      try { const p = await svgToPng(await mermaidExportSvg(mmSource(el))); out.push(...(await wordImage(D, p.blob, p.w, p.h))); }
      catch { out.push(new D.Paragraph({ children: [new D.TextRun({ text: mmSource(el) || "", font: WORD_MONO, size: 18 })] })); }
      continue;
    }
    if (el.classList.contains("cmap-box")) {   // 地図は画面に出ている形を画像に（chat-map.js）
      try { const p = await cmapSnapshot(el); if (p) out.push(...(await wordImage(D, p.blob, p.w, p.h, "", p.type))); } catch {}
      continue;
    }
    if (el.classList.contains("md-embed")) { out.push(...(await wordEmbed(D, el))); continue; }
    if (el.classList.contains("md-cw") && el.querySelector("iframe.cw-frame")) {   // AI が作った画面（docs-widgets.js）は Word に入らない
      out.push(new D.Paragraph({ children: [new D.TextRun({ text: tr("（動く画面。HTML か PDF で見られます）"), italics: true, color: "777777" })] }));
      continue;
    }
    if (tag === "IMG" || el.classList.contains("md-img")) { const im = tag === "IMG" ? el : el.querySelector("img"); if (im) { try { out.push(...(await wordImgEl(D, im))); } catch {} } continue; }
    if (tag === "DETAILS") { const sm = el.querySelector("summary"); if (sm) out.push(new D.Paragraph({ children: wordRuns(D, sm, { bold: true }) })); out.push(...(await wordBlocks(D, el, ctx))); continue; }
    if (tag === "SUMMARY") continue;
    if (el.children.length) out.push(...(await wordBlocks(D, el, ctx)));   // div などは中をたどる
    else if (el.textContent.trim()) out.push(new D.Paragraph({ ...quote, children: wordRuns(D, el) }));
  }
  return out;
}

async function wordList(D, list, level, ctx) {
  const out = [], ordered = list.tagName === "OL";
  const inst = ordered ? (WORD.olInst = (WORD.olInst || 0) + 1) : 0;
  for (const li of list.children) {
    if (li.tagName !== "LI" || wordSkip(li)) continue;
    const inline = li.cloneNode(true); inline.querySelectorAll("ul,ol").forEach((x) => x.remove());
    // li の中が <p> で包まれているとき（項目の間に空行がある Markdown）も、中の文字をそのまま使う
    out.push(new D.Paragraph({ ...(ordered ? { numbering: { reference: "ol", level: Math.min(level, 8), instance: inst } } : { bullet: { level: Math.min(level, 8) } }), spacing: { after: 60 }, children: wordRuns(D, inline) }));
    for (const sub of li.children) if (sub.tagName === "UL" || sub.tagName === "OL") out.push(...(await wordList(D, sub, level + 1, ctx)));
  }
  return out;
}

const WORD_PAGE_W = 11906 - 1134 * 2;   // A4 の本文の幅（twip）

function wordTable(D, t) {
  const trs = [...t.querySelectorAll("tr")];
  // 列の幅: 画面での幅の比で本文の幅を分ける（Word 以外〔Pages・Google ドキュメント〕でも表が本文の幅いっぱいになる）
  const first = trs[0] ? [...trs[0].children] : [], tot = first.reduce((a, c) => a + (c.getBoundingClientRect().width || 1), 0) || 1;
  // 細すぎる列は 1000 twip（約 1.8cm）まで広げ、合計を本文の幅にそろえる（「項目」が1文字ずつ折り返さないように）
  const raw = first.map((c) => Math.max(1000, WORD_PAGE_W * (c.getBoundingClientRect().width || 1) / tot)), sum = raw.reduce((a, b) => a + b, 0) || 1;
  const cols = raw.map((w) => Math.round(w * WORD_PAGE_W / sum));
  const look = wordTableLook(D, trs);
  const rows = trs.map((tr0, n) => {
    const head = look.isHead(tr0), bold = head || look.total(tr0);
    return new D.TableRow({ tableHeader: head, cantSplit: true, children: [...tr0.children].map((c, i) => new D.TableCell({
      width: cols[i] ? { size: cols[i], type: D.WidthType.DXA } : undefined,
      shading: head ? { type: D.ShadingType.CLEAR, color: "auto", fill: WORD_HEAD } : undefined,
      margins: { top: 70, bottom: 70, left: 100, right: 100 }, verticalAlign: D.VerticalAlign.CENTER,
      borders: look.borders(tr0),
      children: [new D.Paragraph({ alignment: look.align[i], keepNext: look.keep(n), spacing: { line: 280 }, children: wordRuns(D, c, bold ? { bold: true } : {}) })],
    })) });
  });
  return new D.Table({ width: { size: WORD_PAGE_W, type: D.WidthType.DXA }, columnWidths: cols.length ? cols : undefined, rows });
}

// The Word file of the document on the screen
async function wordBlob(src, path) {
  const D = await loadDocx(), F = wordFont();
  if (src.querySelector(".md-math")) await mathLoad().catch(() => {});   // equations need KaTeX (math.js)
  const plan = wordPlan(src, path, await wordFacts(path, DOCS.cur?.text)), children = await wordBlocks(D, src, { plan });
  if (plan.toc && !plan.after) children.unshift(...wordContents(D, plan), ...(src.querySelectorAll("h1, h2, h3").length > 14 ? [new D.Paragraph({ children: [new D.PageBreak()] })] : []));   // a short list shares its page with the text
  const heading = (size, before, after, more = {}) => ({ run: { font: F, size, bold: true, color: WORD_INK }, paragraph: { spacing: { before, after }, ...more } });
  const ruled = heading(28, 360, 120, { border: { bottom: { style: D.BorderStyle.SINGLE, size: 4, color: "DDDDDD", space: 4 } } });
  const looks = [heading(36, 240, 160), ruled, heading(24, 240, 80), heading(22, 200, 60)].slice(plan.shift);
  const doc = new D.Document({
    title: plan.title, creator: "DayShirube", pageNumbers: wordNoPages,
    styles: { default: { document: { run: { font: F, size: 21 }, paragraph: { spacing: { line: 320 } } }, ...Object.fromEntries(looks.map((look, i) => [`heading${i + 1}`, look])) } },
    numbering: { config: [{ reference: "ol", levels: Array.from({ length: 9 }, (_, i) => ({ level: i, format: [D.LevelFormat.DECIMAL, D.LevelFormat.LOWER_LETTER, D.LevelFormat.LOWER_ROMAN][i % 3], text: `%${i + 1}.`, alignment: D.AlignmentType.START, style: { paragraph: { indent: { left: 420 * (i + 1), hanging: 300 } } } })) }] },
    sections: wordSections(D, plan, children),
  });
  return { blob: await D.Packer.toBlob(doc), toc: plan.toc };
}

// Also the way `tasks.py doc word` saves without a person at the screen (doc-shot.js)
async function docWordSave(overwrite = false) {
  const path = DOCS.cur.path, { blob, toc } = await wordBlob(drawer.querySelector(".md-body"), path);
  const data = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(",")[1]); fr.readAsDataURL(blob); });
  return { ...(await api("/api/md", { action: "word", path, data, overwrite })), toc };
}

async function docWord(overwrite = false) {
  if (!drawer.querySelector(".md-body") || !DOCS.cur?.path) { toast(tr("資料を読み込み中です"), "warn"); return; }
  if (WORD.busy) return; WORD.busy = true; WORD.olInst = 0;
  try {
    const r = await docWordSave(overwrite);
    if (r.exists) {
      WORD.busy = false;
      if (await askOk(tr("同じ名前の Word があります。上書きしますか？\n{0}", { 0: r.path }))) return docWord(true);
      return;
    }
    const name = r.path.split("/").pop();
    await docsCheck({ self: true });
    const saved = r.downloads ? tr("Word を「ダウンロード」に保存しました（{0}。資料庫には書きません）", { 0: name }) : tr("Word を保存しました（同じフォルダの {0}）", { 0: name });
    toast(r.toc ? `${saved}\n${tr("目次のページ番号は、Word で目次を右クリックして「フィールドの更新」を押すと入ります")}` : saved, "ok", r.downloads ? null : { label: tr("開く"), run: () => openDoc(r.path) });
  } catch (e) { toast(tr("Word を作れませんでした: {0}", { 0: e.message }), "err"); }
  finally { WORD.busy = false; }
}
