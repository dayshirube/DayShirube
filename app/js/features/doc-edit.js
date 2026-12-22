/* Bridge — 資料の本文の編集（資料ビューアの「編集」）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= 資料の編集: メモ帳と同じエディタ（Toast UI。書式ツールバーの見た目も同じ）で本文を直し、Markdown のまま保存 =================
// 保存は、開いたときの中身と今のファイルが同じときだけ（ほかで書き換えられていたら止める）。資料庫（読むだけ）は書かない。
const DOCED = { ed: null, path: null, dirty: false, mode: localStorage.getItem("focus-docedit-mode") || "markdown", busy: false };
async function loadToastUi() {
  if (window.toastui?.Editor) return;
  const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "vendor/toastui-editor.min.css"; document.head.appendChild(css);
  const load = (src) => new Promise((res, rej) => { const sc = document.createElement("script"); sc.src = src; sc.onload = res; sc.onerror = () => rej(new Error(tr("{0} を読めません", { 0: src }))); document.head.appendChild(sc); });
  await load("vendor/toastui-editor-all.min.js"); await load("vendor/toastui-ja-jp.min.js");
}
const docEditing = () => !!(DOCED.ed && DOCED.path && DOCS.cur?.path === DOCED.path && drawer.querySelector(".doc-ed"));
async function docEditLeaveOk() {
  if (typeof codeLeaveOk === "function" && !(await codeLeaveOk())) return false;   // コードの編集（code-view.js）も同じく確かめる
  if (!docEditing() || !DOCED.dirty) { docEditEnd(); return true; }
  if (!(await askOk(tr("編集中の内容を保存していません。捨てますか？")))) return false;
  docEditEnd(); return true;
}
function docEditEnd() { try { DOCED.ed?.destroy(); } catch {} DOCED.ed = null; DOCED.path = null; DOCED.dirty = false; drawer.querySelector(".mdoc")?.classList.remove("editing"); }
async function docEditStart() {
  const c = DOCS.cur; if (!c?.text && c?.text !== "") return;
  if (c.editable === false) { toast(tr("資料庫（読むだけのフォルダ）の資料は、画面では直せません"), "warn"); return; }
  const main = drawer.querySelector(".mdoc-main"); if (!main) return;
  try { await loadToastUi(); } catch (e) { toast(tr("エディタを読めませんでした: {error}", { error: e.message }), "err"); return; }
  drawer.querySelector(".mdoc")?.classList.add("editing");
  main.innerHTML = `<div class="doc-ed-bar">${segBar("data-docedit-mode", [["wysiwyg", tr("書く"), `title="${tr("見たままで書く（見出し・表・太字がその場で見える）")}"`], ["markdown", "Markdown", `title="${tr("Markdown の記号で書く（右にできあがり）。書式を崩したくない資料はこちらが安全")}"`]], DOCED.mode, { label: tr("表示") })}
      <span class="sub doc-ed-note">${tr("保存は Markdown のまま（Ctrl+S）。図（Mermaid）はコードのまま直せます")}</span><span class="memo-spacer"></span>
      <button class="btn sm" data-docedit-cancel>${tr("{0}やめる", { 0: I.x })}</button><button class="btn sm primary" data-docedit-save>${tr("{0}保存", { 0: I.check })}</button></div>
    <div class="memo-ed doc-ed"></div>`;
  const el = main.querySelector(".doc-ed");
  DOCED.path = c.path; DOCED.dirty = false;
  const mt = DOCED.mt = mdtCreate(), mb = mdbCreate();   // 表（md-table.js）と「/」のメニュー（md-blocks.js）
  DOCED.ed = new toastui.Editor({ el, height: "auto", minHeight: "420px", initialEditType: DOCED.mode, previewStyle: "vertical", hideModeSwitch: true, language: uiLocale(),
    usageStatistics: false, autofocus: true, initialValue: "", plugins: [mt.plugin, mb.plugin, mathEditPlugin, markEditPlugin],
    toolbarItems: [["heading", "bold", "italic", "strike", markToolbarItem()], ["ul", "ol", "task", "indent", "outdent"], ["hr", "quote", "table", "link"], ["code", "codeblock"]] });
  const changed = () => { DOCED.dirty = mt.markdown().replace(/\n+$/, "") !== c.text.replace(/\r\n/g, "\n").replace(/\n+$/, ""); };
  mt.attach(DOCED.ed, el, changed); mb.attach(DOCED.ed, el);
  try { mt.load(c.text); }
  catch (e) { docEditEnd(); openDoc(c.path, { push: false }); toast(tr("エディタを読めませんでした: {error}", { error: e.message }), "err"); return; }
  DOCED.ed.on("change", changed);
  el.querySelectorAll(".ProseMirror").forEach((x) => x.setAttribute("spellcheck", "false"));
  drawer.querySelector(".mdoc-toc")?.setAttribute("hidden", "");
}
async function docEditSave() {
  if (!docEditing() || DOCED.busy) return;
  const path = DOCED.path, text = DOCED.mt.markdown();
  if (!DOCED.dirty) { docEditEnd(); openDoc(path, { push: false }); return; }
  DOCED.busy = true;
  try { await api("/api/md", { action: "save", path, old: DOCS.cur.text, new: text }); toast(tr("保存しました"), "ok"); docEditEnd(); openDoc(path, { push: false }); docsCheck({ self: true }); }
  catch (e) { toast(tr("保存できませんでした: {error}", { error: e.message }), "err"); }
  DOCED.busy = false;
}
document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return; const el = e.target;
  if (el.closest("[data-doc-edit]")) { e.preventDefault(); e.stopPropagation(); docEditStart(); return; }
  if (el.closest("[data-docedit-save]")) { e.preventDefault(); docEditSave(); return; }
  if (el.closest("[data-docedit-cancel]")) { e.preventDefault(); const p = DOCED.path; docEditLeaveOk().then((ok) => ok && openDoc(p, { push: false })); return; }
  const m = el.closest("[data-docedit-mode]");
  if (m && DOCED.ed) { DOCED.mode = m.dataset.doceditMode; try { localStorage.setItem("focus-docedit-mode", DOCED.mode); } catch {} DOCED.ed.changeMode(DOCED.mode); segSelect(m.parentElement, "data-docedit-mode", DOCED.mode); }
}, true);
document.addEventListener("keydown", (e) => { if (docEditing() && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); docEditSave(); } }, true);
window.addEventListener("beforeunload", (e) => { if (docEditing() && DOCED.dirty) { e.preventDefault(); e.returnValue = ""; } });
