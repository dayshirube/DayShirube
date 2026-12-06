/* 資料の画面: draw.io の図（.drawio と .drawio.svg）を見る・直す。
 * 表示は draw.io の表示用ライブラリ（app/vendor/drawio-viewer.min.js。開いたときだけ読み込む）。
 * 編集は draw.io 公式の埋め込みエディタ（embed.diagrams.net）を画面いっぱいの枠に出し、保存は /api/md（tools/drawio.py）へ。
 * エディタはインターネットから読み込むが、図の中身は postMessage でこの画面とやりとりするだけで、外には送らない。
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */

const DRAWIO_EMBED = "https://embed.diagrams.net";
const isDrawioPath = (p) => /\.drawio(\.svg)?$/i.test(p || "");

async function loadDrawioViewer() {
  if (window.GraphViewer) return window.GraphViewer;
  await new Promise((res, rej) => { const sc = document.createElement("script"); sc.src = "vendor/drawio-viewer.min.js"; sc.onload = res; sc.onerror = rej; document.head.appendChild(sc); });
  return window.GraphViewer;
}

// 資料の画面（openDoc）から: j = /api/md の答え（xml・rev・editable）
async function drawioShow(path, j, shell) {
  openDrawer(shell(`<div class="mdoc-meta sub">${tr("更新 {0}", { 0: esc(j.mtime) })}・draw.io${j.format === "svg" ? "（SVG）" : ""}${j.editable ? "" : tr("・読み取り専用")}</div><div class="drawio-view"><div class="sub" style="padding:24px 4px">${tr("図を描いています…")}</div></div>`), true);
  DOCS.cur = { path, text: "", drawio: j };
  if (!j.editable) drawer.querySelector("[data-drawio-edit]")?.remove();
  const box = drawer.querySelector(".drawio-view"); if (!box) return;
  try {
    const GV = await loadDrawioViewer();
    if (!box.isConnected) return;
    const el = document.createElement("div");
    el.className = "mxgraph";
    el.dataset.mxgraph = JSON.stringify({ xml: j.xml, toolbar: "pages zoom layers", "toolbar-nohide": true, "toolbar-position": "inline", nav: true, resize: true, center: true, highlight: "#3572b0", "dark-mode": "auto" });
    box.replaceChildren(el);
    GV.createViewerForElement(el);
  } catch (e) {
    box.innerHTML = `<div class="readonly-note">${I.alert}<span>${tr("図を描けませんでした: {error}", { error: esc(e?.message || String(e)) })}</span></div>`;
  }
}

// エディタ（draw.io 公式の埋め込み）。保存すると資料の画面を開き直す
// 素材庫（diagram-assets/）を draw.io の左の一覧に出す設定。素材が無ければ空（draw.io の標準だけ）
async function drawioAssetConfig(path) {
  let libs = [];
  try { libs = (await apiGet("/api/md?assets=1&path=" + encodeURIComponent(path))).libraries || []; } catch {}
  if (!libs.length) return {};
  return {
    defaultLibraries: ["general", ...libs.map((l) => l.id)].join(";"),
    libraries: [{ title: { main: tr("自分の素材") }, entries: libs.map((l) => ({ id: l.id, title: { main: l.title }, desc: { main: tr("素材庫（diagram-assets/）の {0}", { 0: l.title }) }, libs: [{ title: { main: l.title }, data: l.data }] })) }],
  };
}

async function drawioEdit() {
  const cur = DOCS.cur; if (!cur?.drawio || !cur.path) return;
  const config = await drawioAssetConfig(cur.path);
  const path = cur.path, svg = cur.drawio.format === "svg";
  let rev = cur.drawio.rev, ready = false, exitAfter = false, pendingXml = "";
  const qs = new URLSearchParams({ embed: "1", proto: "json", configure: "1", spin: "1", saveAndExit: "1", noExitBtn: "0", libraries: "1", lang: uiLanguage === "en" ? "en" : "ja", ui: "kennedy", dark: document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches) ? "1" : "0" });
  const dlg = document.createElement("dialog"); dlg.className = "drawio-edit";
  dlg.innerHTML = `<div class="drawio-edit-wait sub">${tr("draw.io のエディタを読み込んでいます…")}</div><iframe title="draw.io" src="${DRAWIO_EMBED}/?${qs}" allow="clipboard-read; clipboard-write"></iframe>`;
  document.body.appendChild(dlg);
  const frame = $("iframe", dlg), wait = $(".drawio-edit-wait", dlg);
  const post = (msg) => frame.contentWindow?.postMessage(JSON.stringify(msg), DRAWIO_EMBED);
  const close = () => { window.removeEventListener("message", onMsg); clearTimeout(slow); dlg.close(); };
  const slow = setTimeout(() => {
    if (ready) return;
    wait.innerHTML = `<span>${tr("draw.io のエディタを読み込めません。インターネットにつながっているか確かめてください。")}</span>
      <button type="button" class="icon-btn" data-drawio-close aria-label="${tr("閉じる")}" title="${tr("閉じる（Esc）")}">${I.x}</button>`;
  }, 20000);
  const save = async (xml, svgText = "") => {
    try {
      const r = await api("/api/md", { action: "drawio", path, rev, xml, svg: svgText });
      rev = r.rev;
      post({ action: "status", messageKey: "allChangesSaved", modified: false });
      toast(tr("図を保存しました"), "ok");
      if (exitAfter) { close(); openDoc(path, { push: false }); }
    } catch (e) { exitAfter = false; toast(tr("保存できませんでした: {error}", { error: e.message }), "err"); post({ action: "spinner", show: false }); }
  };
  async function onMsg(e) {
    if (e.origin !== DRAWIO_EMBED || e.source !== frame.contentWindow || typeof e.data !== "string") return;
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.event === "configure") post({ action: "configure", config });
    else if (m.event === "init") { ready = true; wait.hidden = true; post({ action: "load", xml: cur.drawio.xml, autosave: 0, title: path.split("/").pop(), modified: "unsavedChanges" }); }
    else if (m.event === "save") { exitAfter = !!m.exit; if (svg) { pendingXml = m.xml; post({ action: "export", format: "xmlsvg", xml: m.xml, spinKey: "saving" }); } else save(m.xml); }
    else if (m.event === "export" && svg && pendingXml) {
      const b64 = String(m.data || "").split(",")[1] || "";
      const text = new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
      const x = pendingXml; pendingXml = ""; save(x, text);
    }
    else if (m.event === "exit") {
      if (m.modified && !(await askOk(tr("保存していない変更を捨てて閉じますか？")))) return;
      close(); openDoc(path, { push: false });
    }
  }
  window.addEventListener("message", onMsg);
  dlg.addEventListener("click", (e) => { if (e.target instanceof Element && e.target.closest("[data-drawio-close]")) close(); });
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); if (!ready) close(); });   // Esc は draw.io の中で使う（閉じるのは draw.io の「終了」から）
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal();
}

document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  if (e.target.closest("[data-drawio-edit]")) { e.preventDefault(); e.stopPropagation(); drawioEdit(); }
}, true);
