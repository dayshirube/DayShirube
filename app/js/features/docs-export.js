/* 資料を人に渡す形にする: 1つの HTML ファイル（ダウンロード）と、PDF の中身。
 * 画面に出ている本文を写し、外のファイルに頼るものを中に入れる（相手は DayShirube なしで、ブラウザで開くだけで見られる）。
 * - Mermaid → 明るい配色で描き直した SVG
 * - 画像（SVG・PNG など） → data: URL で埋め込む
 * - 埋め込みの draw.io → 描いた SVG をそのまま
 * - 埋め込みの HTML → 中身を srcdoc で持った枠（スクリプトは動く。親のページには触れない）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */

async function docExportBody(src, { forPrint = false } = {}) {
  const body = src.cloneNode(true);
  const diagrams = src.querySelectorAll("ds-diagram");
  body.querySelectorAll("ds-diagram").forEach((el, i) => el.replaceWith(diagrams[i].portable()));
  body.querySelectorAll(".code-copy,.mm-tools,.md-img-tools").forEach((x) => x.remove());
  docProofStrip(body);
  mathPortable(body);   // MathML needs no fonts or styles of ours
  if (typeof cmapImagesInto === "function") await cmapImagesInto(body, src);   // 地図は画像に（chat-map.js）
  // タスクの札・パスのボタンは、受け取った側では押せないので文字に戻す（docs-widgets.js）
  body.querySelectorAll(".chat-task").forEach((b) => b.replaceWith(b.dataset.task));
  body.querySelectorAll(".chat-path").forEach((b) => b.replaceWith(...b.childNodes));
  // AI が作った画面（```widget）は、明るい配色で枠を作り直す（styles.css の最初の :root の変数）
  const frames = [...src.querySelectorAll("iframe.cw-frame")];
  if (frames.length) {
    const light = ((await (await fetch("styles.css")).text()).match(/:root\s*\{([^}]*)\}/) || [])[1] || "";
    body.querySelectorAll("iframe.cw-frame").forEach((f, i) => { const s = CW_SRC.get(frames[i]); if (s != null) f.setAttribute("srcdoc", cwDoc(s, light)); });
  }
  // Mermaid（画面の配色が暗くても、渡すものは明るい配色で）
  const nodes = [...body.querySelectorAll(".mermaid")], srcs = [...src.querySelectorAll(".mermaid")];
  if (nodes.length) {
    try {
      const m = await loadMermaid(); m.initialize({ ...(DOCS.mmCfg || { startOnLoad: false, securityLevel: "strict" }), theme: "default" });
      for (let i = 0; i < nodes.length; i++) {
        try { const id = "mmp" + Math.random().toString(36).slice(2, 8); const { svg } = await m.render(id, mmSource(srcs[i])); document.getElementById(id)?.remove(); document.getElementById("d" + id)?.remove(); nodes[i].replaceChildren(mmSafeSvg(svg)); } catch {}
      }
    } finally { if (window.mermaid && DOCS.mmCfg) window.mermaid.initialize(DOCS.mmCfg); }
  }
  // 画像は埋め込む（受け取った側からは DayShirube の画面が見えないため）
  for (const im of body.querySelectorAll("img")) {
    const s = im.getAttribute("src") || ""; if (s.startsWith("data:")) continue;
    try { const bl = await (await fetch(s)).blob(); im.src = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(bl); }); im.removeAttribute("loading"); } catch { im.remove(); }
  }
  // 埋め込みの draw.io: 描いた SVG だけを残す（操作バーは外す）。ビューアの SVG は大きさが固定で viewBox が無いので、
  // 画面での大きさから viewBox を付け、ページの幅に合わせて伸び縮みするようにする（小さい図は 1.6 倍まで）
  const boxes = [...src.querySelectorAll(".md-embed.is-drawio")].map((e) => { const r = e.querySelector(".mxgraph svg")?.getBoundingClientRect(); return r && r.width ? { x: 0, y: 0, width: r.width, height: r.height } : null; });
  body.querySelectorAll(".md-embed.is-drawio").forEach((e, i) => {
    const svg = e.querySelector(".mxgraph svg"), fig = document.createElement("figure"); fig.className = "md-export-fig";
    if (svg) {
      const c = svg.cloneNode(true), b = boxes[i];
      if (b) { const pad = 0; c.setAttribute("viewBox", `${b.x - pad} ${b.y - pad} ${b.width + pad * 2} ${b.height + pad * 2}`); c.style.cssText = `display:block;margin:0 auto;width:100%;height:auto;max-width:${Math.round((b.width + pad * 2) * 1.6)}px`; }
      else { c.style.maxWidth = "100%"; c.style.height = "auto"; }
      fig.appendChild(c);
    } else fig.textContent = e.querySelector(".md-embed-bar span")?.textContent || "";
    e.replaceWith(fig);
  });
  // 埋め込みの HTML: 中身を持った枠にする
  for (const e of body.querySelectorAll(".md-embed.is-html")) {
    const full = e.querySelector("[data-doc]")?.dataset.doc, fr = e.querySelector("iframe");
    const box = document.createElement("figure"); box.className = "md-export-fig";
    try {
      const text = await (await fetch(docFileUrl(full))).text();
      const f = document.createElement("iframe");
      f.setAttribute("sandbox", "allow-scripts allow-popups");
      // PDF でも色の付いたラベル・背景を落とさない。印刷では押せないボタン・入力欄と、.no-print を付けた所を隠す
      let head = "<style>*{-webkit-print-color-adjust:exact;print-color-adjust:exact}@media print{button,input,select,textarea,.no-print{display:none!important}}</style>";
      f.setAttribute("srcdoc", head + text); f.title = fr?.title || "";
      // PDF: ボタンを隠した後の高さを、PDF の本文の幅で先に測って枠の高さにする（下に空白を残さない・ページを無駄に増やさない）
      const h = forPrint ? await docEmbedPrintHeight(text) : 0;
      f.style.cssText = `width:100%;border:1px solid #ddd;border-radius:8px;height:${h ? h + "px" : fr?.style.height || "420px"}`;
      box.appendChild(f);
    } catch { box.textContent = tr("（埋め込みの HTML を読めませんでした）"); }
    e.replaceWith(box);
  }
  return body;
}

// 渡すための1枚のページ。inner は本文の HTML。PDF は extra に印刷の設定、before に出どころの行を足す
// 埋め込みの HTML を、画面の外の枠（PDF の本文の幅）で開き、印刷で隠すものを隠した後の高さを中から知らせてもらう。測れなければ 0
function docEmbedPrintHeight(text, width = 690) {
  return new Promise((ok) => {
    const f = document.createElement("iframe");
    f.setAttribute("sandbox", "allow-scripts"); f.style.cssText = `position:fixed;left:-20000px;top:0;width:${width}px;height:200px;border:0;visibility:hidden`;
    const done = (h) => { removeEventListener("message", on); clearTimeout(t); f.remove(); ok(h); };
    const on = (e) => { if (e.source === f.contentWindow && e.data?.docEmbedH) done(Math.ceil(e.data.docEmbedH) + 2); };
    const t = setTimeout(() => done(0), 4000);
    addEventListener("message", on);
    f.setAttribute("srcdoc", "<style>button,input,select,textarea,.no-print{display:none!important}</style>" + text
      + "<script>addEventListener('load',()=>setTimeout(()=>{const b=document.body,cs=getComputedStyle(b);parent.postMessage({docEmbedH:b.getBoundingClientRect().bottom+parseFloat(cs.marginBottom||0)},'*')},200))</script>");
    document.body.appendChild(f);
  });
}

async function docExportPage(inner, path, { extra = "", before = "" } = {}) {
  const styles = await Promise.all(["styles.css", "md-blocks.css", "chat-widgets.css", "math.css", "code-highlight.css"].map(async (file) => (await fetch(file)).text()));
  const css = styles.join("\n");
  const tmp = document.createElement("div"); tmp.innerHTML = inner;
  const title = (tmp.querySelector("h1")?.textContent || path.split("/").pop().replace(/\.md$/i, "")).trim();
  return `<!doctype html><html lang="ja" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>${css}</style>
    <style>html, body { background: #fff !important; } body { margin: 0; color: #1a1a1a; } .bg-orbs { display: none; }
      .md-export-fig { margin: 12px 0; } .md-export-fig svg { display: block; margin: 0 auto; }
      @media print { .no-print { display: none !important; } }${extra}</style></head>
    <body>${before}<article class="md-body">${inner}</article></body></html>`;
}

function docExportPicker() {
  return pickHtml({
    label: tr("書き出し"), icon: "down", iconOnly: true, down: true, actions: true, cls: "doc-export-pick",
    groups: [{ items: [
      { attrs: 'data-doc-export="html"', name: "HTML" },
      { attrs: 'data-doc-export="pdf"', name: "PDF" },
      { attrs: 'data-doc-export="word"', name: "Word" },
    ] }],
  });
}

async function docRunExport(option) {
  const run = { html: docHtmlDownload, pdf: docPdf, word: docWord }[option.dataset.docExport];
  const label = option.querySelector("b");
  const format = label.textContent;
  option.disabled = true;
  label.textContent = tr("{0}作っています…", { 0: format + " · " });
  try { await run(); }
  finally {
    option.disabled = false;
    label.textContent = format;
  }
}

// 「HTML」: 1つのファイルとしてダウンロード
async function docHtmlDownload() {
  const src = drawer.querySelector(".md-body"), path = DOCS.cur?.path; if (!src || !path) { toast(tr("資料を読み込み中です"), "warn"); return; }
  try {
    const body = await docExportBody(src);
    const html = await docExportPage(body.innerHTML, path, { extra: "\n      .md-body { max-width: 920px; margin: 0 auto; padding: 32px 24px 64px; }" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    a.download = path.split("/").pop().replace(/\.(md|markdown)$/i, "") + ".html";
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast(tr("HTML を「ダウンロード」に保存しました（{0}。相手はブラウザで開くだけで見られます）", { 0: a.download }), "ok");
  } catch (e) { toast(tr("HTML を作れませんでした: {0}", { 0: e.message }), "err"); }
}
