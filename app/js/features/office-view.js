/* Bridge — 資料ビューアで PowerPoint（.pptx）・Word（.docx）を画面の中で描く（見るだけ。直すのは「アプリで開く」）
 * 描く部品は app/vendor/ に同梱（pptx-renderer・docx-preview＋jszip）。開いたときだけ読み込む。ファイルは外に送らない。 */
"use strict";

const OFFICE_RE = /\.(pptx|docx)$/i;
const isOfficePath = (p) => OFFICE_RE.test(p || "");
const OFV = { libs: {}, viewer: null };

function officeScript(src) {
  return OFV.libs[src] ||= new Promise((ok, ng) => {
    const s = document.createElement("script");
    s.src = src;
    // Both Word libraries assign window.docx. Cache each export before the other script replaces it.
    s.onload = () => ok(src.startsWith("vendor/docx") ? window.docx : window.JSZip);
    s.onerror = () => { delete OFV.libs[src]; ng(new Error(tr("描く部品を読み込めませんでした"))); };
    document.head.append(s);
  });
}

async function officeBuffer(path) {
  const r = await fetch("/api/office?path=" + encodeURIComponent(path), { headers: { "X-Focus": "1" } });
  if (!r.ok) {
    const j = await r.json().catch(() => null);
    if (r.status === 404 && !j) {
      throw new Error(tr("サーバーがまだ前の版です。進行中のチャットが終わると切り替わります（すぐ使うなら DayShirube を開き直す）"));
    }
    throw new Error(j?.error || `HTTP ${r.status}`);
  }
  return r.arrayBuffer();
}

// 資料ビューアの上のバーに出すボタン（docs.js の shell から）
function officeBarBtns(path) {
  return typeof chatAppOk === "function" && chatAppOk()
    ? `<button class="btn sm" data-open-app="${esc(path)}" title="${tr("PC の既定のアプリ（Keynote・PowerPoint・Word など）で開いて直す")}">${tr("{0}アプリで開く", { 0: I.expand })}</button>` : "";
}

// 描いたものの中のリンクは、Web（http・https）とメールだけ新しいタブで開く。ほかは押せないようにする
function officeLinks(box) {
  for (const a of box.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href");
    if (href.startsWith("#")) continue;
    if (/^(https?:|mailto:)/i.test(href)) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
    else a.removeAttribute("href");
  }
  box.querySelectorAll("script, iframe, object, embed").forEach((x) => x.remove());
}

async function officeShow(path, cd, shell) {
  OFV.viewer?.destroy?.(); OFV.viewer = null;
  const isDocx = /\.docx$/i.test(path);
  const kind = isDocx ? "Word" : "PowerPoint";
  openDrawer(shell(`<div class="mdoc-meta sub">${cd ? tr("更新 {0}・", { 0: esc(cd.mtime) }) : ""}${kind}${tr("（見るだけ。直すときは「アプリで開く」）")}</div><div class="office-view ${isDocx ? "is-docx" : "is-pptx"}">${loadingNote(tr("読み込み中…"))}</div>`), true);
  DOCS.cur = { path, text: "" };
  const host = drawer.querySelector(".office-view");
  try {
    const buf = await officeBuffer(path);
    if (!host.isConnected) return;
    host.textContent = "";
    // 画面の CSS（アイコン用の svg の大きさなど）が描いたものに効かないよう、切り離した中（shadow DOM）に描く
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>:host { display: block; } .box { display: grid; gap: 14px; } .box.docx { display: block; }</style>`;
    const box = document.createElement("div");
    box.className = isDocx ? "box docx" : "box";
    root.append(box);
    if (isDocx) {
      await officeScript("vendor/jszip.min.js");
      const preview = await officeScript("vendor/docx-preview.min.js");
      const footers = () => box.querySelectorAll("footer p").forEach((p) => { if (/^\s*\/\s*$/.test(p.textContent)) p.remove(); });   // "n / N": Word counts the pages, this view does not
      await preview.renderAsync(buf, box, box, { inWrapper: true, ignoreLastRenderedPageBreak: true, useBase64URL: true, renderComments: false });
      footers();
    } else {
      const { PptxViewer, RECOMMENDED_ZIP_LIMITS } = await import("/vendor/pptx-renderer.browser.es.js");
      if (!host.isConnected) return;
      OFV.viewer = await PptxViewer.open(buf, box, {
        zipLimits: RECOMMENDED_ZIP_LIMITS, fitMode: "contain", externalMedia: "block", pdfjs: false,
        scrollContainer: drawer, listOptions: { windowed: true },
      });
    }
    officeLinks(box);
  } catch (e) {
    if (host.isConnected) (host.shadowRoot ? host.shadowRoot : host).innerHTML = `<div class="readonly-note">${I.alert}<span>${esc(tr("開けませんでした: {0}", { 0: e.message }))}</span></div>`;
  }
}
