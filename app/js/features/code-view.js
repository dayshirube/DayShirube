/* Bridge — 資料の画面のコード表示（エディタ）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。
 * エディタは Monaco（VS Code の中身。app/vendor/monaco/、開いたときだけ読み込む）。
 * タブ: コード（色づけ・検索・折りたたみ・編集して保存）／変更（最後のコミットからの差分。AI や自分が直したところ）／履歴（コミットごとの差分）
 * サーバー: /api/md（本文・保存）・/api/code（Git の変更・履歴・コミット。tools/codeview.py） */
"use strict";

const CODEV = { path: null, text: "", editable: false, ed: null, diff: null, models: [], tab: "code", editing: false, saved: 0, busy: false,
  wrap: localStorage.getItem("focus-code-wrap") === "1", side: localStorage.getItem("focus-code-side") !== "0", scope: "file", span: "work", sel: null };
let MONACO_P = null;

// ---- Monaco の読み込み（AMD）。読み込んだ後は define.amd を隠す（後から読む Mermaid・Toast UI が AMD の部品として登録されて、window に出なくなるため） ----
function loadMonaco() {
  if (MONACO_P) return MONACO_P;
  MONACO_P = new Promise((res, rej) => {
    // CSS は自分で読む（editor.main も読もうとするが、AMD 版では効かないことがある）
    if (!document.querySelector('link[href$="editor.main.css"]')) { const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "vendor/monaco/vs/editor/editor.main.css"; document.head.appendChild(css); }
    window.require = { paths: { vs: "vendor/monaco/vs" }, "vs/nls": { availableLanguages: { "*": "ja" } } };
    const sc = document.createElement("script"); sc.src = "vendor/monaco/vs/loader.js";
    sc.onerror = () => { MONACO_P = null; rej(new Error(tr("エディタ（Monaco）を読めません"))); };
    // 0.5x の AMD 版は、読み込みの完了で require のコールバックが呼ばれないことがある。window.monaco ができるのを待つ（最大 30 秒）
    const ready = () => { if (window.define?.amd) delete window.define.amd; codeThemes(); res(window.monaco); };
    sc.onload = () => {
      window.require(["vs/editor/editor.main"], () => {}, (e) => { MONACO_P = null; rej(e); });
      const t0 = Date.now();
      const poll = () => window.monaco?.editor?.create ? ready() : Date.now() - t0 > 30000 ? (MONACO_P = null, rej(new Error(tr("エディタ（Monaco）の読み込みが終わりません")))) : setTimeout(poll, 50);
      poll();
    };
    document.head.appendChild(sc);
  });
  return MONACO_P;
}
const codeDark = () => (document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
// アプリの色に合わせたテーマ（背景・行番号・選択の色だけ変える。文字の色づけは VS Code の標準のまま）
function codeThemes() {
  const mk = (dark) => ({ base: dark ? "vs-dark" : "vs", inherit: true, rules: [], colors: {
    "editor.background": dark ? "#1a1a19" : "#fcfcfb", "editorGutter.background": dark ? "#1a1a19" : "#fcfcfb",
    "editorLineNumber.foreground": dark ? "#5c5b57" : "#b0afa8", "editorLineNumber.activeForeground": dark ? "#c3c2b7" : "#3a3a38",
    "editor.lineHighlightBackground": dark ? "#232321" : "#f3f3f0", "editor.lineHighlightBorder": "#00000000",
    "minimap.background": dark ? "#1a1a19" : "#fcfcfb", "editorWidget.background": dark ? "#232321" : "#f3f3f0",
    "scrollbarSlider.background": dark ? "#ffffff1a" : "#0000001a" } });
  monaco.editor.defineTheme("bridge-light", mk(false)); monaco.editor.defineTheme("bridge-dark", mk(true));
  monaco.editor.setTheme(codeDark() ? "bridge-dark" : "bridge-light");
  const sync = () => window.monaco && monaco.editor.setTheme(codeDark() ? "bridge-dark" : "bridge-light");
  new MutationObserver(sync).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", sync);
}
// 拡張子 → Monaco の言語
const CODE_LANG = { tf: "hcl", hcl: "hcl", tftpl: "hcl", tfvars: "hcl", tfstate: "json", json: "json", sh: "shell", bash: "shell", ps1: "powershell",
  bicep: "bicep", py: "python", yaml: "yaml", yml: "yaml", md: "markdown", markdown: "markdown", js: "javascript", mjs: "javascript", ts: "typescript",
  css: "css", html: "html", htm: "html", sql: "sql", go: "go", java: "java", rb: "ruby", rs: "rust", xml: "xml", dockerfile: "dockerfile", ini: "ini", toml: "ini",
  cjs: "javascript", jsx: "javascript", tsx: "typescript", scss: "scss", kt: "kotlin", cs: "csharp", c: "c", h: "c", cpp: "cpp", hpp: "cpp", php: "php", vue: "html", svelte: "html", cfg: "ini" };
const codeLang = (p) => { const n = p.split("/").pop().toLowerCase(); if (n === "dockerfile") return "dockerfile"; return CODE_LANG[(n.match(/\.([a-z0-9]+)$/) || [])[1]] || "plaintext"; };
const CODE_FONT = '"Cascadia Code", "Cascadia Mono", Consolas, ui-monospace, Menlo, monospace';
const codeOpts = () => ({ automaticLayout: true, fontFamily: CODE_FONT, fontSize: 13, lineHeight: 20, scrollBeyondLastLine: false, renderWhitespace: "selection",
  wordWrap: CODEV.wrap ? "on" : "off", minimap: { enabled: true, renderCharacters: false, scale: 1 }, stickyScroll: { enabled: true }, bracketPairColorization: { enabled: true },
  guides: { indentation: true, bracketPairs: "active" }, smoothScrolling: true, padding: { top: 10, bottom: 10 }, fixedOverflowWidgets: true, unicodeHighlight: { ambiguousCharacters: false } });

// ---- 後始末: 別の資料を開く・閉じるとき。保存していない編集があれば確かめる ----
const codeDirty = () => !!(CODEV.ed && CODEV.editing && CODEV.ed.getModel()?.getAlternativeVersionId() !== CODEV.saved);
async function codeLeaveOk() {
  if (CODEV.busy) return false;
  if (codeDirty() && !await askOk(tr("コードの編集を保存していません。捨てますか？"))) return false;
  codeDispose(); return true;
}
function codeDispose() {
  try { CODEV.ed?.dispose(); } catch {} try { CODEV.diff?.dispose(); } catch {}
  CODEV.models.forEach((m) => { try { m.dispose(); } catch {} });
  Object.assign(CODEV, { ed: null, diff: null, models: [], editing: false, path: null, sel: null, jump: 0 });
}
window.addEventListener("beforeunload", (e) => { if (codeDirty()) { e.preventDefault(); e.returnValue = ""; } });

// ---- 開く（docs.js の openDoc から）。j = /api/md の答え ----
function codeOpen(path, j, shell, cd) {
  codeDispose();
  Object.assign(CODEV, { path, text: j.text, editable: !!j.editable && SERVED, tab: "code" });
  if (typeof CNOTE !== "undefined") CNOTE.dir = null;   // 構造のタブのフォルダは、開いたファイルのフォルダから
  const n = j.text.replace(/\n$/, "").split("\n").length;
  const gitSt = cd?.git ? `<span class="git-st st-${cd.git === "?" ? "U" : cd.git}">${cd.git === "?" ? tr("Git 未登録") : tr("最後のコミットから変更あり")}</span>` : "";
  openDrawer(shell(`<div class="mdoc-meta sub code-meta">${tr("更新 {0}・{1}行・{2}{3}", { 0: esc(j.mtime), 1: n, 2: esc(codeLang(path)), 3: gitSt })}</div>
    <div class="code-tabs">${segBar("data-code-tab", [
      ["code", tr("{0}コード", { 0: I.file })],
      ["changes", tr("{0}変更", { 0: I.edit }), `title="${tr("最後のコミットから何が変わったか（AI や自分が直したところ）")}"`],
      ["log", tr("{0}履歴", { 0: I.log }), `title="${tr("コミットごとの変化")}"`],
      ["notes", tr("{0}構造", { 0: I.list || I.folder }), `title="${tr("中のクラス・関数の一覧と、AI の説明（このファイルの役割・フォルダの責務）")}"`],
      ["ai", tr("{0}AI の編集", { 0: I.chat }), `title="${tr("このファイルを直した AI（Claude Code）の会話と、会話での変化")}"`]], "code", { label: tr("表示") })}
      <span class="memo-spacer"></span><span class="code-tools"></span></div>
    <div class="code-body"><div class="code-host">${loadingNote(tr("エディタを読み込み中…"))}</div></div>`), true);
  codeTools();
  codeMountEditor();
}
function codeTools() {
  const box = drawer.querySelector(".code-tools"); if (!box) return;
  const t = CODEV.tab;
  const wrap = `<button class="btn sm ${CODEV.wrap ? "on" : ""}" data-code-opt="wrap" title="${tr("長い行を折り返す")}">${tr("折り返し")}</button>`;
  const side = `<button class="btn sm ${CODEV.side ? "on" : ""}" data-code-opt="side" title="${tr("変更前と変更後を左右に並べる（切ると1列で、消した行・足した行を上下に）")}">${tr("左右に並べる")}</button>`;
  const edit = !CODEV.editable ? `<span class="sub" title="${tr("資料庫（読むだけのフォルダ）か、Terraform が書くファイル")}">${tr("読むだけ")}</span>`
    : CODEV.editing ? `<span class="sub code-dirty" hidden>${tr("未保存")}</span><button class="btn sm" data-code-edit="end">${tr("{0}編集を終える", { 0: I.x })}</button><button class="btn sm primary" data-code-edit="save" title="${tr("保存（Ctrl+S）")}">${tr("{0}保存", { 0: I.check })}</button>`
    : `${iconBtn(I.edit, tr("編集"), 'data-code-edit="start"', { tip: tr("このファイルを直す（Ctrl+S で保存）") })}`;
  const read = `${iconBtn(I.search, tr("検索"), 'data-code-read="find"')}
    <form data-code-jump><input class="ds-input sm" type="number" inputmode="numeric" min="1" step="1" required aria-label="${tr("行番号")}" placeholder="${tr("行番号")}" style="width:6em"><button class="btn sm">${tr("移動")}</button></form>
    <button class="btn sm" data-code-read="copy" title="${tr("選択範囲がかかる行を丸ごとコピー。未選択なら現在の行")}">${tr("{0}選択行をコピー", { 0: I.copy })}</button>`;
  box.innerHTML = t === "notes" ? "" : t === "code" ? read + wrap + edit : t === "changes" ? codeSpanBar() + side : t === "log" ? segBar("data-code-scope", [["file", tr("このファイル")], ["dir", tr("このフォルダ"), `title="${tr("同じフォルダの中のファイル全部")}"`]], CODEV.scope) + side : side;
  codeDirtyMark();
}
function codeDirtyMark() { const m = drawer.querySelector(".code-dirty"); if (m) m.hidden = !codeDirty(); }
async function codeMountEditor() {
  const host = drawer.querySelector(".code-host"), path = CODEV.path;
  let m; try { m = await loadMonaco(); } catch (e) { host.innerHTML = `<div class="readonly-note">${I.alert}<span>${esc(e.message)}</span></div>`; return; }
  if (CODEV.path !== path || !host.isConnected) return;
  host.innerHTML = "";
  const model = m.editor.createModel(CODEV.text, codeLang(path)); CODEV.models.push(model);
  CODEV.ed = m.editor.create(host, { ...codeOpts(), model, readOnly: !CODEV.editing, selectOnLineNumbers: true });
  CODEV.saved = model.getAlternativeVersionId();
  CODEV.ed.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => codeSave());
  model.onDidChangeContent(() => codeDirtyMark());
  if (CODEV.editing) CODEV.ed.focus();
  if (CODEV.jump) { const ln = CODEV.jump; CODEV.jump = 0; CODEV.ed.revealLineInCenter(ln); CODEV.ed.setPosition({ lineNumber: ln, column: 1 }); CODEV.ed.focus(); }   // 構造のタブから、その行へ
}
// ---- 差分のエディタ（変更・履歴のタブで共通）。host に old → new を出す ----
function codeShowDiff(host, oldText, newText, path, wrap = CODEV.wrap) {
  try { CODEV.diff?.dispose(); } catch {}
  host.innerHTML = "";
  const lang = codeLang(path);
  const a = monaco.editor.createModel(oldText, lang), b = monaco.editor.createModel(newText, lang); CODEV.models.push(a, b);
  CODEV.diff = monaco.editor.createDiffEditor(host, { ...codeOpts(), readOnly: true, originalEditable: false, renderSideBySide: CODEV.side, useInlineViewWhenSpaceIsLimited: true, inlineViewHideOriginalLineNumbers: true,   // 1列に重ねて出すとき、行番号は今の側だけ（2列並ぶと読みにくい）
    minimap: { enabled: false }, hideUnchangedRegions: { enabled: true, contextLineCount: 3, minimumLineCount: 6 }, renderOverviewRuler: true, diffWordWrap: wrap ? "on" : "off", wordWrap: wrap ? "on" : "off" });
  CODEV.diff.setModel({ original: a, modified: b });
}
const stBadge = (st) => `<span class="git-st st-${st === "?" ? "U" : st}" title="${{ M: tr("変更"), A: tr("追加"), D: tr("削除"), R: tr("名前の変更"), "?": tr("Git にまだ入れていない") }[st] || st}">${st === "?" ? "U" : st}</span>`;
const shortRel = (rel) => esc(rel.split("/").pop() || rel) + (rel.includes("/") ? `<small>${esc(rel.replace(/[^/]*\/?$/, ""))}</small>` : "");

// ---- タブ「変更」: 最後のコミットからの差分。左にリポジトリ全体の変わったファイル ----
async function codeChanges(sel) {
  if (CODEV.span === "branch") { codeBranch(); return; }   // code-branch.js
  const body = drawer.querySelector(".code-body"), path = CODEV.path;
  body.innerHTML = loadingShape("lines");
  let j;
  try { [j] = await Promise.all([apiGet("/api/code?action=changes&path=" + encodeURIComponent(sel || path)), loadMonaco()]); }
  catch (e) { body.innerHTML = `<div class="readonly-note">${I.alert}<span>${esc(e.message)}</span></div>`; return; }
  if (CODEV.path !== path || CODEV.tab !== "changes" || CODEV.span === "branch") return;
  if (!j.repo) { body.innerHTML = `<div class="readonly-note">${I.note}<span>${tr("このフォルダは Git のリポジトリではないので、変更・履歴は出せません。")}</span></div>`; return; }
  const cur = sel || path;
  // Nothing uncommitted in this file: show the newest commit that touched it instead of an empty diff.
  if (!j.changed && j.latest?.files.some((f) => f.rel === j.rel)) { codeLatest(body, j, cur); return; }
  const list = j.files.map((f) => { const dir = f.rel.endsWith("/"); return `<button class="code-file ${f.path === cur ? "on" : ""}" ${dir || f.st === "D" ? "disabled" : `data-code-chg="${esc(f.path)}"`} title="${esc(f.rel)}">${stBadge(f.st)}<span>${shortRel(f.rel.replace(/\/$/, ""))}${dir ? "<small>（フォルダごと）</small>" : ""}</span></button>`; }).join("");
  body.innerHTML = `<div class="code-split"><aside class="code-side"><div class="code-side-h">${tr("{0} の変更 {1}件", { 0: esc(j.repo_name), 1: j.files.length })}<small>${tr("最後のコミットから（まだコミットしていないもの）")}</small></div>${list || `<div class="sub" style="padding:8px">${tr("変更はありません")}</div>`}</aside>
    <div class="code-main"><div class="code-cap">${stBadge(j.changed ? (j.tracked ? "M" : "?") : "")}<b>${esc(j.rel)}</b><span class="sub">${j.changed ? (j.tracked ? tr("左＝最後のコミット・右＝今") : tr("Git にまだ入れていないファイル（全部が追加）")) : tr("最後のコミットから変わっていません")}</span>${cur !== path && (DOCS.list || []).some((d) => d.path === cur) ? `<button class="btn sm" data-doc="${esc(cur)}">${tr("開く")}</button>` : ""}</div><div class="code-host diff"></div></div></div>`;
  codeShowDiff(body.querySelector(".code-host"), j.old, j.new, cur);
}
function codeLatest(body, j, cur) {
  const c = j.latest, f = c.files.find((x) => x.rel === j.rel);
  const where = c.in_head ? tr("コミット済みです。このファイルを最後に変えたコミットを出しています。") : tr("コミット済みです。変更はブランチ {0} にあり、いま開いているファイルには入っていません。", { 0: esc(c.branch || c.short) });
  const pending = j.files.filter((x) => !x.rel.endsWith("/") && x.st !== "D");
  body.innerHTML = `<div class="code-split"><aside class="code-side"><div class="code-side-h">${tr("このコミットのファイル {0}件", { 0: c.files.length })}<small><code>${esc(c.short)}</code> ${esc(c.subject)}</small></div>
      ${c.files.map((x) => `<button class="code-file ${x.rel === f.rel ? "on" : ""}" data-code-cfile="${esc(x.rel)}" data-old-rel="${esc(x.old_rel || "")}" data-sha="${esc(c.sha)}" title="${esc(x.rel)}">${stBadge(x.st)}<span>${shortRel(x.rel)}</span>${x.add != null ? `<small class="add">+${x.add}</small><small class="del">−${x.del}</small>` : ""}</button>`).join("")}
      ${pending.length ? `<div class="code-side-h">${tr("まだコミットしていない変更 {0}件", { 0: pending.length })}</div>${pending.map((x) => `<button class="code-file" data-code-chg="${esc(x.path)}" title="${esc(x.rel)}">${stBadge(x.st)}<span>${shortRel(x.rel)}</span></button>`).join("")}` : ""}</aside>
    <div class="code-main"><div class="code-cap"><span>${where}</span><span class="sub">${esc(c.date)}・${esc(c.author)}・${tr("左＝コミットの前・右＝コミットの後")}</span></div><div class="code-host diff"></div></div></div>`;
  codeCommitFile(c.sha, f.rel, f.old_rel);
}
// ---- タブ「履歴」: このファイル（かフォルダ）のコミット。選ぶと、そのコミットで変わったファイルと差分 ----
async function codeLog() {
  const body = drawer.querySelector(".code-body"), path = CODEV.path;
  body.innerHTML = loadingShape("lines");
  const target = CODEV.scope === "dir" ? dirOf(path) : path;
  let j;
  try { [j] = await Promise.all([apiGet("/api/code?action=log&path=" + encodeURIComponent(target)), loadMonaco()]); }
  catch (e) { body.innerHTML = `<div class="readonly-note">${I.alert}<span>${esc(e.message)}</span></div>`; return; }
  if (CODEV.path !== path || CODEV.tab !== "log") return;
  if (!j.repo) { body.innerHTML = `<div class="readonly-note">${I.note}<span>${tr("このフォルダは Git のリポジトリではないので、変更・履歴は出せません。")}</span></div>`; return; }
  const rows = j.commits.map((c, i) => `<button class="code-commit ${i === 0 ? "on" : ""}" data-code-commit="${esc(c.sha)}"><span class="cc-s">${esc(c.subject)}</span><span class="cc-m"><code>${esc(c.short)}</code>${esc(c.date)}・${esc(c.author)}</span>${c.stat ? `<span class="cc-st">${esc(c.stat.replace(/ files? changed/, "ファイル").replace(/ insertions?\(\+\)/, "行追加").replace(/ deletions?\(-\)/, "行削除"))}</span>` : ""}</button>`).join("");
  body.innerHTML = `<div class="code-split"><aside class="code-side"><div class="code-side-h">${tr("{0} のコミット {1}件", { 0: esc(j.rel === "." ? j.repo_name : j.rel), 1: j.commits.length })}</div>${rows || `<div class="sub" style="padding:8px">${tr("コミットはまだありません")}</div>`}</aside><div class="code-main"><div class="code-commit-d"></div><div class="code-host diff"></div></div></div>`;
  if (j.commits[0]) codeCommit(j.commits[0].sha);
}
async function codeCommit(sha, rel) {
  const main = drawer.querySelector(".code-main"), path = CODEV.path; if (!main) return;
  drawer.querySelectorAll("[data-code-commit]").forEach((b) => b.classList.toggle("on", b.dataset.codeCommit === sha));
  let c;
  try { c = await apiGet(`/api/code?action=commit&path=${encodeURIComponent(path)}&sha=${sha}`); }
  catch (e) { main.querySelector(".code-commit-d").innerHTML = `<div class="readonly-note">${I.alert}<span>${esc(e.message)}</span></div>`; return; }
  if (CODEV.path !== path) return;
  const mine = rel || (c.files.find((f) => f.path === path) || c.files.find((f) => CODEV.scope === "dir" && f.path.startsWith(dirOf(path) + "/")) || c.files[0])?.rel;
  const f = c.files.find((x) => x.rel === mine);
  main.querySelector(".code-commit-d").innerHTML = `<div class="code-cap"><code>${esc(c.short)}</code><b>${esc(c.subject)}</b><span class="sub">${esc(c.date)}・${esc(c.author)}</span></div>
    ${(() => { const b = c.body.replace(/^Co-Authored-By:.*$/gim, "").trim(); return b ? `<pre class="code-msg">${esc(b)}</pre>` : ""; })()}
    <div class="code-files">${c.files.map((x) => `<button class="code-file chip ${x.rel === mine ? "on" : ""}" data-code-cfile="${esc(x.rel)}" data-old-rel="${esc(x.old_rel || "")}" data-sha="${esc(c.sha)}" title="${esc(x.rel)}">${stBadge(x.st)}<span>${shortRel(x.rel)}</span>${x.add != null ? `<small class="add">+${x.add}</small><small class="del">−${x.del}</small>` : ""}</button>`).join("")}</div>`;
  if (f) codeCommitFile(c.sha, f.rel, f.old_rel); else main.querySelector(".code-host").innerHTML = `<div class="sub" style="padding:18px">${tr("表示できるファイルがありません")}</div>`;
}
async function codeCommitFile(sha, rel, oldRel) {
  const host = drawer.querySelector(".code-main .code-host"), path = CODEV.path; if (!host) return;
  drawer.querySelectorAll("[data-code-cfile]").forEach((b) => b.classList.toggle("on", b.dataset.codeCfile === rel));
  try {
    const d = await apiGet(`/api/code?action=file&path=${encodeURIComponent(path)}&sha=${sha}&rel=${encodeURIComponent(rel)}${oldRel ? "&old_rel=" + encodeURIComponent(oldRel) : ""}`);
    if (CODEV.path !== path) return;
    codeShowDiff(host, d.old, d.new, rel);
  } catch (e) { host.innerHTML = `<div class="readonly-note">${I.alert}<span>${esc(e.message)}</span></div>`; }
}
// ---- タブの切り替え ----
async function codeTab(t) {
  if (t === CODEV.tab || CODEV.busy) return;
  if (CODEV.tab === "code" && codeDirty() && !await askOk(tr("コードの編集を保存していません。捨ててタブを変えますか？"))) return;
  try { CODEV.ed?.dispose(); } catch {} try { CODEV.diff?.dispose(); } catch {}
  CODEV.models.forEach((m) => { try { m.dispose(); } catch {} });
  Object.assign(CODEV, { ed: null, diff: null, models: [], editing: false, tab: t });
  segSelect(drawer, "data-code-tab", t);
  drawer.querySelector(".mdoc")?.classList.toggle("code-wide", t !== "code");   // 変更・履歴は横幅がほしいので、左の資料のツリーを畳む
  drawer.querySelector(".mdoc")?.classList.remove("editing");
  codeTools();
  const body = drawer.querySelector(".code-body");
  if (t === "code") { body.innerHTML = `<div class="code-host"></div>`; codeMountEditor(); }
  else if (t === "changes") codeChanges();
  else if (t === "ai") codeAi();   // ai-edits.js
  else if (t === "notes") codeNotes();   // code-notes.js
  else codeLog();
}
// ---- 編集・保存 ----
async function codeEdit(on) {
  if (!CODEV.ed || !CODEV.editable || CODEV.busy) return;
  if (!on && codeDirty() && !await askOk(tr("保存していない編集を捨てますか？"))) return;
  if (!on && codeDirty()) { CODEV.ed.getModel().setValue(CODEV.text); }
  CODEV.editing = on; CODEV.ed.updateOptions({ readOnly: !on }); if (!on) CODEV.saved = CODEV.ed.getModel().getAlternativeVersionId();
  drawer.querySelector(".mdoc")?.classList.toggle("editing", on);
  codeTools(); if (on) CODEV.ed.focus();
}
async function codeSave() {
  if (!CODEV.ed || !CODEV.editing || CODEV.busy) return;
  if (!codeDirty()) { toast(tr("変更はありません")); return; }
  const model = CODEV.ed.getModel(), text = model.getValue(undefined, true), ver = model.getAlternativeVersionId();
  CODEV.busy = true;
  try {
    await api("/api/md", { action: "save", path: CODEV.path, old: CODEV.text, new: text });
    CODEV.text = text; CODEV.saved = ver; codeDirtyMark(); toast(tr("保存しました"), "ok");
    docsCheck({ self: true });
  } catch (e) { toast(tr("保存できませんでした: {error}", { error: e.message }), "err"); }
  CODEV.busy = false;
}
document.addEventListener("submit", (e) => {
  if (!e.target.matches("[data-code-jump]") || !drawer.contains(e.target)) return;
  e.preventDefault();
  const ed = CODEV.ed;
  if (!ed) return;
  const lineNumber = Math.min(e.target.querySelector("input").valueAsNumber, ed.getModel().getLineCount());
  ed.setPosition({ lineNumber, column: 1 });
  ed.revealLineInCenter(lineNumber);
  ed.focus();
});
document.addEventListener("click", (e) => {
  const el = e.target instanceof Element && e.target; if (!el || !drawer.contains(el)) return;
  let b;
  if ((b = el.closest("[data-code-read]"))) {
    const ed = CODEV.ed;
    if (!ed) return;
    ed.focus();
    if (b.dataset.codeRead === "find") { ed.getAction("actions.find").run(); return; }
    const sel = ed.getSelection(), model = ed.getModel();
    const end = sel.endLineNumber - (sel.endLineNumber > sel.startLineNumber && sel.endColumn === 1 ? 1 : 0);
    copyText(model.getValueInRange({ startLineNumber: sel.startLineNumber, startColumn: 1,
      endLineNumber: end, endColumn: model.getLineMaxColumn(end) }), tr("選択行をコピーしました"));
    return;
  }
  if ((b = el.closest("[data-code-tab]"))) { e.preventDefault(); codeTab(b.dataset.codeTab); return; }
  if ((b = el.closest("[data-code-edit]"))) { e.preventDefault(); const k = b.dataset.codeEdit; if (k === "save") codeSave(); else codeEdit(k === "start"); return; }
  if ((b = el.closest("[data-code-chg]"))) { e.preventDefault(); codeChanges(b.dataset.codeChg); return; }
  if ((b = el.closest("[data-code-commit]"))) { e.preventDefault(); codeCommit(b.dataset.codeCommit); return; }
  if ((b = el.closest("[data-code-cfile]"))) { e.preventDefault(); codeCommitFile(b.dataset.sha, b.dataset.codeCfile, b.dataset.oldRel || null); return; }
  if ((b = el.closest("[data-code-scope]"))) { e.preventDefault(); CODEV.scope = b.dataset.codeScope; codeTools(); codeLog(); return; }
  if ((b = el.closest("[data-code-opt]"))) {
    e.preventDefault(); const k = b.dataset.codeOpt;
    if (k === "wrap") { CODEV.wrap = !CODEV.wrap; try { localStorage.setItem("focus-code-wrap", CODEV.wrap ? "1" : "0"); } catch {} CODEV.ed?.updateOptions({ wordWrap: CODEV.wrap ? "on" : "off" }); }
    if (k === "side") { CODEV.side = !CODEV.side; try { localStorage.setItem("focus-code-side", CODEV.side ? "1" : "0"); } catch {} CODEV.diff?.updateOptions({ renderSideBySide: CODEV.side }); }
    b.classList.toggle("on");
  }
}, true);
