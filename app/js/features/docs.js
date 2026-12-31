/* Bridge — 資料ビューア
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= 資料（Markdown）ビューア =================
// サーバーの /api/docs（一覧）・/api/md（本文）・/api/raw（画像）を使う。読めるのは登録フォルダ（data/folders.yaml）の中だけ
const DOCS = { list: null, rev: "", checking: null, branches: new Map(), loading: false, stack: [], mermaid: null };
// Small pictures fill in by themselves, so they do not count as a wait (packWait in actions.js)
const apiGet = (path) => /-(icon|thumb)\b/.test(path) ? apiGetAnswer(path) : packWait(apiGetAnswer(path));
const apiGetAnswer = async (path) => { const r = await fetch(path, { headers: { "X-Focus": "1" } }); const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error ? tr(String(j.error)) : r.status), { raw: j.error }); return j; };
// 一覧はサーバーが覚えている（tools/parts/12_docs.py の docs_api）。最初はそれをすぐもらい、古ければ裏で確かめ直す
async function loadDocs() {
  if (DOCS.loading || DOCS.list || !SERVED) return;
  DOCS.loading = true; let stale = false;
  try { const j = await apiGet("/api/docs"); docsSetCatalog(j); stale = !!j.stale; } catch { DOCS.list = []; }
  DOCS.loading = false; if (route() === "docs") render(false);
  if (stale) docsCheck();
}
// 版を添えて「変わった？」とだけ聞く（同じなら中身は来ない）。変わっていれば一覧を差し替え、開いている資料が更新されていれば読み直す。
// self: Bridge から自分で保存した直後（読み直しは保存の側でしているので、ここではしない）
// 閉じたパネルにも中身は残るので、開いているかも見る（閉じた資料を読み直しで開き直さない）
const docShown = () => drawer.classList.contains("open") && !!drawer.querySelector(".mdoc");
function docsCheckIndex({ self = false } = {}) {
  if (!SERVED || !DOCS.list || DOCS.loading) return Promise.resolve();
  if (DOCS.checking) return DOCS.checking;
  DOCS.checking = (async () => {
    try {
      const j = await apiGet(`/api/docs?fresh=1&rev=${encodeURIComponent(DOCS.rev)}`);
      if (j.same || !j.docs) return;
      const old = DOCS.list; docsSetCatalog(j);
      if (route() === "docs") render(false);
      const path = DOCS.cur?.path; if (self || !path || !docShown()) return;
      const was = old.find((d) => d.path === path), now = j.docs.find((d) => d.path === path);
      if (!was || !now || was.ts === now.ts) return;
      const editing = (typeof docEditing === "function" && docEditing()) || (typeof CODEV !== "undefined" && CODEV.path === path && CODEV.editing);
      if (editing) { toast(tr("開いている資料がほかで更新されました（編集を終えると読み直せます）"), "warn"); return; }
      const sc = drawer.scrollTop; await openDoc(path, { push: false }); drawer.scrollTop = sc;
      toast(tr("開いている資料が更新されたので、読み直しました"));
    } catch {}
    finally { DOCS.checking = null; }
  })();
  return DOCS.checking;
}

DOCS.catalog = null;
DOCS.browse = new Map();
const DOCS_FILE_PAGE = 200;
function docsBrowseKey(library, dir, recent) { return JSON.stringify([library, dir, recent]); }
function docsBrowseState(library, dir = "", recent = false) {
  const key = docsBrowseKey(library, dir, recent);
  if (!DOCS.browse.has(key)) DOCS.browse.set(key, { library, dir, recent, limit: recent ? 6 : DOCS_FILE_PAGE });
  return DOCS.browse.get(key);
}
const DOCS_STALE = "更新を適用してから、資料を開き直してください。";
function docsSetBrowseCatalog(catalog) {
  DOCS.catalog = catalog;
  const ids = new Set(catalog.libraries.map((lib) => lib.id));
  for (const [key, scope] of DOCS.browse) if (!ids.has(scope.library)) DOCS.browse.delete(key);
}
async function docsLoadCatalog() {
  if (DOCS.catalogLoading) return DOCS.catalogLoading;
  DOCS.catalogLoading = (async () => {
    try {
      const j = await apiGet(`/api/docs?view=catalog&rev=${encodeURIComponent(DOCS.catalog?.rev || "")}`);
      if (!j.same && j.view !== "catalog") throw new Error(tr(DOCS_STALE));
      if (!j.same) docsSetBrowseCatalog(j);
      DOCS.catalogError = "";
      return !j.same;
    } catch (e) { DOCS.catalogError = e.message; return true; }
    finally { DOCS.catalogLoading = null; }
  })();
  return DOCS.catalogLoading;
}
async function docsBrowseLoad(scope, { fresh = false, limit = scope.limit, repaint = true } = {}) {
  if (scope.pending) return scope.pending;
  const query = new URLSearchParams({ view: scope.recent ? "recent" : "tree", library: scope.library,
    dir: scope.dir, limit, fresh: fresh ? "1" : "0", rev: scope.page?.rev || "" });
  scope.pending = (async () => {
    let changed = false;
    try {
      const j = await apiGet(`/api/docs?${query}`);
      if (!j.same && !Number.isInteger(j.total)) throw new Error(tr(DOCS_STALE));
      changed = !j.same || !!scope.error;
      if (!j.same) scope.page = j;
      scope.limit = limit;
      scope.error = "";
    } catch (e) { changed = scope.error !== e.message; scope.error = e.message; }
    finally { scope.pending = null; }
    if (changed && repaint && route() === "docs") render(false);
    return changed;
  })();
  return scope.pending;
}
function docsIndexed(path) {
  for (const scope of DOCS.browse.values()) {
    const row = scope.page?.docs.find((d) => d.path === path);
    if (row) return row;
  }
  return DOCS.catalog?.docs.find((d) => d.path === path) || (DOCS.list || []).find((d) => d.path === path);
}
async function docsCheck({ self = false } = {}) {
  if (route() !== "docs") return docsCheckIndex({ self });
  if (!SERVED || !DOCS.catalog || DOCS.browseChecking) return DOCS.browseChecking;
  const path = DOCS.cur?.path;
  const was = path && docsIndexed(path);
  DOCS.browseChecking = (async () => {
    const changed = await docsLoadCatalog();
    const visible = [...document.querySelectorAll("#view [data-docs-panel]")].flatMap((panel) => [
      docsBrowseState(panel.dataset.docsPanel, "", DOCS.mode === "recent"),
      ...[...panel.querySelectorAll("details[open][data-dkey]")].filter((row) => !row.closest("details:not([open])"))
        .map((row) => DOCS.branches.get(row.dataset.dkey)?.scope).filter(Boolean),
    ]).filter((scope) => scope.page);
    const updates = await Promise.all(visible.map((scope) => docsBrowseLoad(scope, { fresh: true, repaint: false })));
    if ((changed || updates.some(Boolean)) && route() === "docs") render(false);
    const now = path && docsIndexed(path);
    if (self || !was || !now || was.ts === now.ts || path !== DOCS.cur?.path || !docShown()) return;
    const editing = (typeof docEditing === "function" && docEditing()) || (typeof CODEV !== "undefined" && CODEV.path === path && CODEV.editing);
    if (editing) { toast(tr("開いている資料がほかで更新されました（編集を終えると読み直せます）"), "warn"); return; }
    const sc = drawer.scrollTop; await openDoc(path, { push: false }); drawer.scrollTop = sc;
    toast(tr("開いている資料が更新されたので、読み直しました"));
  })().finally(() => { DOCS.browseChecking = null; });
  return DOCS.browseChecking;
}
// 画面に戻ったとき（別のアプリで AI が資料を書いた後など）と、資料を見ている間は1分ごとに確かめる。リロードは要らない
if (SERVED) {
  const back = () => { if (!document.hidden) docsCheck(); };
  window.addEventListener("focus", back); document.addEventListener("visibilitychange", back);
  setInterval(() => { if (!document.hidden && (route() === "docs" || docShown())) docsCheck(); }, 60000);
}
// 資料の並びとフォルダの開閉をブラウザに覚えさせる
DOCS.open = new Set(JSON.parse(localStorage.getItem("focus-docs-open") || "[]"));
DOCS.mode = localStorage.getItem("focus-docs-sort") === "recent" ? "recent" : "tree";
DOCS.selectedLibrary = localStorage.getItem("focus-docs-library") || "";
DOCS.layout = localStorage.getItem("focus-docs-layout") === "cards" ? "cards" : "sidebar";
function docTree(ds) {
  const root = { dirs: new Map(), files: [] };
  for (const d of ds) { const parts = d.rel.split("/"); let n = root; for (const part of parts.slice(0, -1)) { if (!n.dirs.has(part)) n.dirs.set(part, { dirs: new Map(), files: [] }); n = n.dirs.get(part); } n.files.push(d); }
  return root;
}
const treeStats = (n) => { let c = n.files.length, m = n.files.reduce((a, f) => (f.mtime > a ? f.mtime : a), ""); for (const ch of n.dirs.values()) { const r = treeStats(ch); c += r.c; if (r.m > m) m = r.m; } return { c, m }; };
// 未読込の資料庫もタイトル・パス・本文の検索対象にする。
DOCS.hits = { key: "", rows: [] }; let docSearchT = null, docSearchKey = "";
function searchDocs(q) {
  const query = new URLSearchParams({ q, meta: "1" });
  if (q.length < 2) query.set("head", "1");
  for (const project of [...state.proj].sort()) query.append("project", project);
  const key = q ? query.toString() : "";
  if (!key) {
    clearTimeout(docSearchT); docSearchKey = ""; DOCS.hits = { key, rows: [] }; return DOCS.hits;
  }
  if (DOCS.hits.key === key) return DOCS.hits;
  if (docSearchKey === key) return null;
  docSearchKey = key; clearTimeout(docSearchT);
  docSearchT = setTimeout(async () => {
    try { const j = await apiGet(`/api/docs/search?${query}`); if (docSearchKey === key) DOCS.hits = { key, rows: j.hits }; }
    catch (e) { if (docSearchKey === key) DOCS.hits = { key, rows: [], err: e.message }; }
    if (docSearchKey === key) { docSearchKey = ""; if (route() === "docs") render(false); }
  }, 200);
  return null;
}
const reEsc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const markWords = (text, q) => { const ws = q.toLowerCase().split(/\s+/).filter(Boolean).map(reEsc);   // 先に区切ってから esc（&amp; の中に印を付けない）
  return ws.length ? text.split(new RegExp(`(${ws.join("|")})`, "gi")).map((x, i) => (i % 2 ? `<mark>${esc(x)}</mark>` : esc(x))).join("") : esc(text); };
const mdShort = (m) => m ? m.slice(5).replace("-", "/") : "";
const docRow = (d, depth, showPath, hit = null) => `<button class="doc-row ${d.kind || ""}" style="--d:${depth}" data-doc="${esc(d.path)}"><span class="doc-t">${I.file}<span>${esc(d.title)}</span>${d.kind === "pdf" ? `<span class="doc-pdf">PDF</span>` : d.kind === "drawio" ? `<span class="doc-pdf doc-drawio">draw.io</span>` : d.kind === "office" ? `<span class="doc-pdf doc-office">${/\.docx$/i.test(d.path) ? "Word" : "PowerPoint"}</span>` : d.kind === "html" ? `<span class="doc-pdf doc-html">HTML</span>` : d.kind === "code" ? `<span class="doc-pdf doc-code">${esc(d.rel.split(".").pop().toUpperCase())}</span>` : ""}${d.git ? `<span class="git-st st-${d.git === "?" ? "U" : d.git}" title="${d.git === "?" ? tr("Git にまだ入れていない") : tr("最後のコミットから変更あり（コミット前）")}">${d.git === "?" ? "U" : d.git}</span>` : ""}</span><span class="doc-p">${esc(showPath ? d.rel : d.rel.split("/").pop())}</span>${hit ? `<span class="doc-snip" title="${tr("本文に {0}か所", { 0: hit.n })}">${markWords(hit.snip, state.q)}</span>` : ""}<time>${esc(mdShort(d.mtime))}</time></button>`;
// 最上位の共通フォルダ（docs/folder-standard.md）の順番
const COMMON_DIRS = ["docs", "minutes", "refs", "src", "tests", "tools", "archive"];
const ENTRY_FILE_ROLES = {
  "README.md": "目的・構成・読む順",
  "CHANGELOG.md": "変更履歴",
  "CLAUDE.md": "作業ルール",
  "AGENTS.md": "AI エージェント向けの作業ルール",
  "STATUS.yaml": "今の状況・次の一手",
  "TASKS.md": "タスク一覧（同期で生成）",
};
const ENTRY_FILES = Object.keys(ENTRY_FILE_ROLES);
const dirRank = (name) => { if (name === DOCS_ROOT_GROUP) return COMMON_DIRS.length + 1; const i = COMMON_DIRS.indexOf(name); return i < 0 ? COMMON_DIRS.length : i; };
// カード上部に入口を表示し、登録先の最上位で置き場を確認する項目に印を付ける。
function treeHtml(n, rootKey, { depth = 0, path = "", layout = null, lazy = false, common = false, library = "" } = {}) {
  const top = depth === 0;
  const dirs = [...n.dirs.entries()].sort((a, b) => (top ? dirRank(a[0]) - dirRank(b[0]) : 0) || a[0].localeCompare(b[0], undefined, { numeric: true }));
  const files = [...n.files].sort((a, b) => a.rel.localeCompare(b.rel, undefined, { numeric: true }));
  const ENTRY = ENTRY_FILES.filter((f) => f !== "STATUS.yaml");
  const hide = (rel) => layout && rel === "README.md";
  const entry = top ? ENTRY.map((n) => files.find((d) => d.rel === n)).filter((d) => d && !hide(d.rel)) : [];
  if (top) files.splice(0, files.length, ...files.filter((d) => !entry.includes(d) && !hide(d.rel)));
  const loose = (d) => layout?.loose?.includes(d.rel) ? docRow(d, depth, false).replace('class="doc-row ', 'class="doc-row loose ').replace("</span><span class=\"doc-p\">", `<span class="doc-loose" title="${tr("用途に合う共通フォルダの下へ")}">${tr("置き場")}</span></span><span class="doc-p">`) : docRow(d, depth, false);
  const folders = dirs.map(([name, child]) => {
    const key = `${rootKey}|${path}${name}`;
    const st = child.remote ? child.stats : common ? null : treeStats(child);
    const open = DOCS.open.has(key);
    const options = { depth: depth + 1, path: `${path}${name}/`, lazy, layout: child.group ? layout : null, library };
    const scope = child.remote ? docsBrowseState(library, path + name) : null;
    const branch = { child, rootKey, options, scope };
    if (lazy) DOCS.branches.set(key, branch);
    const body = !lazy || open ? docBranchHtml(branch) : "";
    const misplaced = top && layout?.own?.includes(name) && !COMMON_DIRS.includes(name);
    return `<details class="doc-dir${child.group ? " doc-dir-group" : ""}" data-dkey="${esc(key)}" style="--d:${depth}" ${open ? "open" : ""}>
      <summary>${I.folder}<span class="dir-n">${esc(name)}</span>${misplaced ? `<span class="doc-loose" title="${tr("用途に合う共通フォルダの下へ")}">${tr("置き場")}</span>` : ""}${st ? `<small>${tr("{0}件", { 0: st.c })}</small><time>${esc(mdShort(st.m))}</time>` : child.remote ? `<small>${tr("未読み込み")}</small>` : ""}${lazy ? `<span class="doc-dir-caret" aria-hidden="true">${I.right}</span>` : ""}</summary>
      ${body}
    </details>`;
  }).join("");
  const entryRows = entry.map((d) => docRow(d, 0, false)).join("");
  return (layout ? folders + entryRows : entryRows + folders) + files.map(loose).join("") + (n.footer || "");
}
function docsBrowseTree(page, fallback = []) {
  const dirs = (page?.dirs || fallback.map((name) => ({ name }))).map(({ name, count, mtime }) => [
    name, { remote: true, stats: count == null ? null : { c: count, m: mtime } },
  ]);
  return { dirs: new Map(dirs), files: page?.docs || [] };
}
function docsBrowseButton(scope, label, action, icon) {
  const key = docsBrowseKey(scope.library, scope.dir, scope.recent);
  const name = esc(tr(label));
  return `<button type="button" class="${icon ? "icon-btn sm" : "btn sm"} docs-list-more" data-docs-browse="${esc(key)}" data-action="${action}"${icon ? ` aria-label="${name}" title="${name}"` : ""}>${icon || name}</button>`;
}
function docsBrowseStatus(scope, start = false) {
  if (scope.error) return `<p class="sub" role="status">${esc(scope.error)}</p>${docsBrowseButton(scope, "再試行", "load")}`;
  if (scope.pending) return loadingShape("lines");
  return start ? docsBrowseButton(scope, "中身を読み込む", "load") : "";
}
function docsBrowseMore(scope) {
  const more = scope.page && scope.page.total > scope.page.docs.length ? docsBrowseButton(scope, "もっと見る", "more") : "";
  return more + (scope.recent && scope.limit > 6 ? docsBrowseButton(scope, "たたむ", "less", I.chevronUp) : "");
}
function docBranchHtml({ child, rootKey, options, scope }) {
  if (scope && !scope.page && !scope.pending && !scope.error) {
    const root = docsBrowseState(scope.library);
    if (!root.page && !root.error) docsBrowseLoad(root, { fresh: true });
    docsBrowseLoad(scope, { fresh: true });
  }
  const tree = scope ? docsBrowseTree(scope.page) : child;
  const rows = treeHtml(tree, rootKey, options);
  return rows + (scope ? docsBrowseMore(scope) + docsBrowseStatus(scope) : "") ||
    `<p class="ds-empty-line doc-branch-empty">${tr("表示できる資料がありません。")}</p>`;
}
function docsSyncBranch(dir) {
  const key = dir.dataset.dkey;
  if (dir.open) {
    DOCS.open.add(key);
    const branch = DOCS.branches.get(key);
    if (branch && dir.children.length === 1) {
      dir.insertAdjacentHTML("beforeend", docBranchHtml(branch));
    }
  } else {
    DOCS.open.delete(key);
  }
  try { localStorage.setItem("focus-docs-open", JSON.stringify([...DOCS.open])); } catch {}
}
document.addEventListener("toggle", (e) => {
  if (e.target.isConnected && e.target.matches?.("details.doc-dir")) docsSyncBranch(e.target);
}, true);
// 開閉の toggle は少し遅れて届き、その前に描き直すと（古い要素には届かず）開いたフォルダが閉じる。描き直す前に今の画面の開閉を写す
function docsKeepOpen() {
  const view = document.querySelector('#view[data-route="docs"]');
  if (!view) return;
  let changed = false;
  view.querySelectorAll("details.doc-dir").forEach((dir) => {
    const key = dir.dataset.dkey;
    if (!key || dir.open === DOCS.open.has(key)) return;
    dir.open ? DOCS.open.add(key) : DOCS.open.delete(key);
    changed = true;
  });
  if (changed) { try { localStorage.setItem("focus-docs-open", JSON.stringify([...DOCS.open])); } catch {} }
}
document.addEventListener("click", (e) => {
  const button = e.target.closest?.("[data-docs-browse]");
  if (!button) return;
  const scope = DOCS.browse.get(button.dataset.docsBrowse);
  if (!scope || scope.pending) return;
  const action = button.dataset.action;
  const limit = action === "more" ? (scope.recent && scope.limit === 6 ? 40 : scope.limit + DOCS_FILE_PAGE)
    : action === "less" ? 6 : scope.limit;
  docsBrowseLoad(scope, { fresh: action === "load", limit });
  if (action === "load") render(false);
});
const docLibraryId = (d) => d.library || d.path.slice(0, -(d.rel.length + 1)) || "/";
function docEntryBadge(name, path) {
  const label = esc(name.split(".")[0]);
  const tip = esc(`${name}（${tr(ENTRY_FILE_ROLES[name])}）`);
  return path
    ? `<button type="button" class="hb ok" data-doc="${esc(path)}" title="${tr("{0}を開く", { 0: tip })}">${I.check}${label}</button>`
    : `<span class="hb ng" title="${tr("{0}なし", { 0: tip })}">${label}</span>`;
}
const docsCols = () => Math.max(1, Math.min(3, Math.floor((innerWidth - 270) / 430)));
window.addEventListener("resize", () => { const el = document.querySelector(".launch-pcols"); if (el && +el.dataset.n !== docsCols()) render(false); });

function docLibraryHealth(lib, layout) {
  const entries = new Map(lib.files.filter((f) => ENTRY_FILES.includes(f.rel)).map((f) => [f.rel, f.path]));
  const names = layout.lib ? ["README.md"] : ENTRY_FILES.filter((name) =>
    name !== "TASKS.md" || entries.has(name));
  const badges = names.map((name) => {
    // 一覧の上限に達しても、存在する入口は直接開ける。
    const exists = layout[name.split(".")[0].toLowerCase()];
    return docEntryBadge(name, entries.get(name) || (exists ? `${lib.id}/${name}` : ""));
  }).join("");
  const issues = [...(layout.loose || []), ...(layout.own || []).filter((name) => !COMMON_DIRS.includes(name)).map((name) => name + "/")];
  return `<span class="health">${badges}${issues.length ? `<span class="hb warn" title="${esc(issues.join("\n"))}">${tr("{0}整理 {1}", { 0: I.alert, 1: issues.length })}</span>` : ""}</span>`;
}

function docsSetCatalog({ docs, rev }) {
  DOCS.list = docs;
  DOCS.rev = rev || "";
}

function docLibraryRemoveButton(lib) {
  return EDIT && lib.removable ? `<button type="button" class="btn sm" data-docs-remove="${esc(lib.path)}">${tr("登録を外す")}</button>` : "";
}

function docsList(libraries) {
  DOCS.branches.clear();
  if (!libraries.length) return state.proj.size
    ? DSUI.empty({ icon: I.folder, body: tr("選んだ大枠（{0}）には、まだ資料庫がありません。作業フォルダを登録すると（data/folders.yaml の project）、ここに出ます。", { 0: PROJECTS.filter((p) => state.proj.has(p.id)).map((p) => p.short || p.name).join("・") }) })
    : DSUI.empty({ icon: I.folder, title: tr("表示できる資料庫がありません。"), button: SERVED && EDIT ? { label: tr("フォルダを足す"), data: { docsAdd: "" } } : null });
  if (DOCS.layout === "cards") {
    // 資料庫を横に最大3列で並べる（短い列へ順に入れる。高さは行の数で見積もる）
    const n = docsCols(), cols = Array.from({ length: n }, () => ({ h: 0, html: "" }));
    libraries.forEach((lib, i) => {
      const card = docLibraryPanel(lib, i, true);
      const col = cols.reduce((x, y) => (y.h < x.h ? y : x));
      col.html += card; col.h += 3 + (card.match(/class="doc-row|<summary/g) || []).length;
    });
    return `<div class="docs-library-cards docs-cols launch-pcols" data-n="${n}">${cols.map((c) => `<div class="docs-col">${c.html}</div>`).join("")}</div>`;
  }
  const selected = libraries.find((lib) => lib.id === DOCS.selectedLibrary) || libraries[0];
  const choice = libraries.map((lib) => `<button type="button" data-docs-library="${esc(lib.id)}"
    ${lib === selected ? 'aria-current="true"' : ""} title="${esc(docsProject(lib)?.name ? tr("大枠: {0}", { 0: docsProject(lib).name }) : lib.path)}">${I.folder}<span>${esc(docsLibraryName(lib))}</span>${docsProject(lib) ? `<span class="dot" style="background:${docsProject(lib).color}"></span>` : ""}</button>`).join("");
  const options = libraries.map((lib) => `<option value="${esc(lib.id)}"${lib === selected ? " selected" : ""}>${esc(docsLibraryName(lib))}</option>`).join("");
  return `<div class="docs-browser">
    <nav class="docs-library-nav" aria-label="${tr("資料庫")}">${choice}</nav>
    <label class="docs-library-select">${tr("資料庫")}<select data-docs-library-select>${options}</select></label>
    ${docLibraryPanel(selected, 0)}
  </div>`;
}

// 入口ファイル（README・CHANGELOG ほか）は一覧に混ぜず、見出しの下に横並びのボタンで出す
const docsLibraryName = (lib) => lib.workspace && lib.name === "このワークスペース" ? tr("このワークスペース") : lib.name;
const ENTRY_FILE_LABELS = { "README.md": "README", "CHANGELOG.md": "変更履歴", "CLAUDE.md": "作業ルール", "AGENTS.md": "AGENTS", "STATUS.yaml": "状況", "TASKS.md": "タスク" };
// 作業フォルダの直下にあるファイルは、ほかにフォルダがあるときだけ、この名前の仮のフォルダにまとめる（ツリーの最後）。資料庫は直下が中身なのでそのまま
const DOCS_ROOT_GROUP = "その他（直下）";
function docEntryBar(lib, layout) {
  const entries = new Map(lib.files.filter((d) => ENTRY_FILES.includes(d.rel)).map((d) => [d.rel, d]));
  const buttons = ENTRY_FILES.map((name) => {
    const d = entries.get(name);
    const path = d?.path || (name === "README.md" && layout.readme ? `${lib.id}/README.md` : "");
    if (!path) return "";
    const git = d?.git ? `<span class="git-st st-${d.git === "?" ? "U" : d.git}" title="${d.git === "?" ? tr("Git にまだ入れていない") : tr("最後のコミットから変更あり（コミット前）")}">${d.git === "?" ? "U" : d.git}</span>` : "";
    return `<button type="button" class="btn sm docs-entry" data-doc="${esc(path)}" title="${esc(`${name}（${tr(ENTRY_FILE_ROLES[name])}）`)}">${I.file}${esc(tr(ENTRY_FILE_LABELS[name] || name))}${git}</button>`;
  }).join("");
  return buttons ? `<div class="docs-entry-bar" role="group" aria-label="${tr("入口のファイル")}">${buttons}</div>` : "";
}

// 資料庫が属する大枠（上の絞り込みのチップと同じ色・短い名前）
const docsProject = (lib) => PROJECTS.find((p) => p.id === lib.project);
function docsProjectTag(lib) {
  const p = docsProject(lib);
  return p ? `<span class="docs-proj" title="${tr("大枠: {0}", { 0: esc(p.name) })}"><span class="dot" style="background:${p.color}"></span>${esc(p.short || p.name)}</span>` : "";
}

function docLibraryPanel(lib, index, card = false) {
  const folder = (D.folder_health || []).find((f) => f.path === lib.path);
  const layout = { ...folder, lib: !folder || folder.role === "資料" };
  // 共通フォルダ・そのほかのフォルダ・直下のファイルを1本のツリーにする（並びは treeHtml の dirRank）
  const hierarchy = DOCS.mode === "tree";
  const scope = docsBrowseState(lib.id, "", !hierarchy);
  if ((!card || DOCS.selectedLibrary === lib.id) && !scope.page && !scope.pending && !scope.error) {
    docsBrowseLoad(scope, { fresh: true });
  }
  lib = { ...lib, files: scope.page?.entries || lib.files };
  const tree = docsBrowseTree(scope.page, lib.common_dirs);
  tree.footer = hierarchy ? docsBrowseMore(scope) : "";
  if (!layout.lib && tree.dirs.size && tree.files.length) {
    tree.dirs.set(DOCS_ROOT_GROUP, { dirs: new Map(), files: tree.files, footer: tree.footer, group: true });
    tree.files = [];
    tree.footer = "";
  }
  const rootKey = `list|${lib.id}`;
  const rows = hierarchy ? treeHtml(tree, rootKey, { layout: EDIT ? layout : {}, lazy: true, library: lib.id })
    : docsRecent(scope.page?.docs || [], scope.limit) + docsBrowseMore(scope);
  const titleId = `docs-library-title-${index}`;
  return `<section class="panel docs-library-panel" data-docs-panel="${esc(lib.id)}" aria-labelledby="${titleId}">
    <div class="docs-library-head">
      <div><h2 id="${titleId}"${card ? ' data-docs-card-heading tabindex="0"' : ""}>${esc(docsLibraryName(lib))}</h2>${docsProjectTag(lib)}${layout.within ? `<small class="sub">${tr("{0}/ 配下", { 0: esc(layout.within) })}</small>` : ""}</div>
      <div class="docs-library-actions">
        ${card ? "" : docsModeControl()}
        ${docLibraryRemoveButton(lib)}
      </div>
    </div>
    ${docEntryBar(lib, layout)}
    ${EDIT ? `<details class="docs-library-health"><summary>${tr("フォルダの状態")}</summary>${docLibraryHealth(lib, layout)}</details>` : ""}
    <div class="docs-list docs-files${hierarchy ? " docs-tree-list" : ""}" role="${hierarchy ? "tree" : "list"}" aria-label="${tr("{0}の中身", { 0: esc(docsLibraryName(lib)) })}">
      ${rows || (scope.page ? `<p class="ds-empty-line">${tr("表示できる資料がありません。")}</p>` : "")}
      ${docsBrowseStatus(scope, card && !scope.page)}
    </div>
  </section>`;
}

function docsSelectLibrary(library, fromSelect = false) {
  DOCS.selectedLibrary = library;
  try { localStorage.setItem("focus-docs-library", library); } catch {}
  render(false);
  const selector = fromSelect ? "[data-docs-library-select]" : `[data-docs-library="${CSS.escape(library)}"]`;
  document.querySelector(`#view ${selector}`)?.focus();
}
document.addEventListener("change", (event) => {
  if (event.target.matches("[data-docs-library-select]")) docsSelectLibrary(event.target.value, true);
});

function docsRecent(files, limit, { hits, showLimit = true } = {}) {
  const rows = files.slice().sort((a, b) => (b.ts || 0) - (a.ts || 0) || b.mtime.localeCompare(a.mtime))
    .slice(0, limit).map((d) => docRow(d, 0, true, hits?.get(d.path))).join("");
  if (!showLimit || files.length <= limit) return rows;
  return rows + `<p class="sub docs-result-limit">${tr("{0}件中 {1}件を表示。検索で絞り込めます。", { 0: files.length, 1: limit })}</p>`;
}

function docsModeControl() {
  return segBar("data-docs-mode", [["tree", tr("{0}階層", { 0: I.folder })], ["recent", tr("{0}更新順", { 0: I.log })]], DOCS.mode,
    { label: tr("資料の並び"), attrs: "data-seg-main", cycle: true });
}

function docsLayoutControl() {
  return segBar("data-docs-layout", [["sidebar", tr("サイドバー")], ["cards", tr("カード一覧")]], DOCS.layout,
    { label: tr("資料庫の表示"), attrs: `title="${tr("v キーで切り替え")}"` });
}

function viewDocs() {
  docsKeepOpen();
  const q = state.q.normalize("NFKC").toLowerCase().trim();
  const pageHead = `<div class="page-head docs-page-head"><div><h1>${tr("資料")}</h1></div>
    ${DOCS.catalog && !q ? `<div class="docs-view-controls">${docsLayoutControl()}${DOCS.layout === "cards" ? docsModeControl() : ""}</div>` : ""}
    ${SERVED && EDIT ? `<div class="memo-actions"><button type="button" class="btn" data-docs-add>${tr("{0}フォルダを足す", { 0: I.plus || "＋" })}</button>
        <a class="btn" href="#/start">${tr("設定ガイド")}</a></div>` : ""}</div>`;
  if (!SERVED) return pageHead + `<div class="readonly-note">${I.alert}<span>${tr("資料を開くには DayShirube を serve で起動してください。")}</span></div>`;
  if (!DOCS.catalog && !DOCS.catalogError && !DOCS.catalogLoading) docsRetryCatalog();
  if (!DOCS.catalog && DOCS.catalogError) return pageHead + `<div class="readonly-note" role="alert">${I.alert}<span>${esc(DOCS.catalogError)}</span>
    <button type="button" class="btn sm" data-docs-retry>${tr("再試行")}</button>${DOCS.catalogError === tr(DOCS_STALE) ? `<button type="button" class="btn sm primary" data-srv-restart>${tr("サーバーを再起動")}</button>` : ""}</div>`;
  if (!DOCS.catalog) return pageHead + loadingShape("docs", tr("資料庫を読み込み中…"));
  const libraries = DOCS.catalog.libraries.filter((lib) => !state.proj.size || state.proj.has(lib.project)).map((lib) => ({ ...lib, files: [] }));
  const byId = new Map(libraries.map((lib) => [lib.id, lib]));
  for (const doc of DOCS.catalog.docs) byId.get(docLibraryId(doc))?.files.push(doc);
  const found = searchDocs(q);
  if (q) {
    const hits = new Map((found?.rows || []).filter((h) => h.n).map((h) => [h.path, h]));
    const matches = (found?.rows || []).flatMap(({ doc }) => {
      const lib = doc && byId.get(docLibraryId(doc));
      return lib ? [{ ...doc, rel: lib.name + " / " + doc.rel }] : [];
    });
    return pageHead + `<section class="panel docs-search-results"><h2>${tr("検索結果")} <small class="sub">${tr("{0}件", { 0: matches.length })}</small></h2>
      <p class="sub" role="status">${!found ? tr("検索中…") : found.err ? esc(found.err) : q.length < 2 ? tr("本文は2文字以上で探します") : tr("本文に一致 {0}件", { 0: hits.size })}</p>
      <div class="docs-list">${docsRecent(matches, 200, { hits }) || (found && !found.err ? `<p class="ds-empty-line">${tr("一致するファイルがありません。")}</p>` : "")}</div></section>`;
  }
  return pageHead + docsList(libraries);
}
async function docsRetryCatalog() {
  await docsLoadCatalog();
  if (route() === "docs") render(false);
}

function docsSetLayout(layout) {
  if (DOCS.layout === layout) return;
  DOCS.layout = layout;
  try { localStorage.setItem("focus-docs-layout", layout); } catch {}
  render(false);
  document.querySelector('#view [data-docs-layout][aria-pressed="true"]')?.focus({ preventScroll: true });
}

function docsSetMode(mode) {
  if (DOCS.mode === mode) return;
  DOCS.mode = mode;
  try { localStorage.setItem("focus-docs-sort", mode); } catch {}
  render(false);
  document.querySelector('#view [data-docs-mode][aria-pressed="true"]')?.focus({ preventScroll: true });
}

const dirOf = (path) => path.replace(/[\\/][^\\/]*$/, "");
function resolveRel(base, href) {
  const folder = dirOf(base).replace(/\\/g, "/");
  const prefix = folder.startsWith("/") ? "file://" : "file:///";
  try {
    const url = new URL(href, prefix + encodeURI(folder).replace(/#/g, "%23").replace(/\?/g, "%3F") + "/");
    const path = decodeURIComponent((url.host ? "//" + url.host : "") + url.pathname);
    return path.replace(/^\/([a-z]:\/)/i, "$1");
  } catch { return null; }
}
async function loadMermaid() {
  if (window.mermaid) return window.mermaid;
  await new Promise((res, rej) => { const sc = document.createElement("script"); sc.src = "vendor/mermaid.min.js"; sc.onload = res; sc.onerror = rej; document.head.appendChild(sc); });
  return window.mermaid;
}
// モーダルの拡大アニメが終わる（transform が等倍に落ち着く）まで待つ。最大 1.5 秒
async function settled() {
  const t0 = performance.now();
  while (performance.now() - t0 < 1500) {
    const a = new DOMMatrix(getComputedStyle(drawer).transform).a;
    if (Math.abs(a - 1) < 0.005) return;
    await new Promise((r) => requestAnimationFrame(r));
  }
}
// Pinch zoom for the zoom overlay: trackpad pinch (wheel + ctrlKey in Chromium, gesture events in Safari)
// and two-finger touch. Keeps the point under the fingers in place. getZ/setZ read and apply the zoom level.
function zoomPinch(body, target, getZ, setZ, min, max) {
  const zoomAt = (next, x, y) => {
    const r0 = target.getBoundingClientRect(); if (!r0.width) return;
    const fx = (x - r0.left) / r0.width, fy = (y - r0.top) / r0.height;
    setZ(Math.min(max, Math.max(min, next)));
    const r1 = target.getBoundingClientRect();
    body.scrollLeft += r1.left + fx * r1.width - x; body.scrollTop += r1.top + fy * r1.height - y;
  };
  body.addEventListener("wheel", (e) => { if (!e.ctrlKey) return; e.preventDefault(); zoomAt(getZ() * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY); }, { passive: false });
  let g0 = 0;
  body.addEventListener("gesturestart", (e) => { e.preventDefault(); g0 = getZ(); });
  body.addEventListener("gesturechange", (e) => { e.preventDefault(); zoomAt(g0 * e.scale, e.clientX, e.clientY); });
  let t0 = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  body.addEventListener("touchstart", (e) => { if (e.touches.length === 2) t0 = { d: dist(e.touches), z: getZ() }; }, { passive: true });
  body.addEventListener("touchmove", (e) => {
    if (!t0 || e.touches.length !== 2) return; e.preventDefault();
    zoomAt(t0.z * dist(e.touches) / t0.d, (e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2);
  }, { passive: false });
  body.addEventListener("touchend", (e) => { if (e.touches.length < 2) t0 = null; });
}
// A click outside the zoomed picture closes it, including the empty ends of the toolbar.
// Gaps between the toolbar buttons do not count, so a near miss keeps the picture open.
function zoomClickedOutside(e, ov) {
  const bar = ov.querySelector(".zoom-bar");
  if (e.target !== bar) return e.target === ov || e.target === ov.querySelector(".zoom-body");
  const boxes = [...bar.children].map((el) => el.getBoundingClientRect()).filter((r) => r.width);
  return e.clientX < Math.min(...boxes.map((r) => r.left)) - 8 || e.clientX > Math.max(...boxes.map((r) => r.right)) + 8;
}
// Click a diagram to zoom (+/−, scroll, Esc or outside click to close)
function zoomDiagram(svg) {
  const vb = (svg.getAttribute("viewBox") || "").split(/\s+/).map(Number); const w0 = vb[2] || svg.getBoundingClientRect().width || 600;
  let z = Math.min(2.5, Math.max(0.5, (innerWidth * 0.9) / w0));
  const ov = document.createElement("div"); ov.className = "zoom-ov"; ov.id = "zoomOv";
  ov.innerHTML = `<div class="zoom-bar"><button class="btn sm" data-z="-1" aria-label="${tr("縮小")}">${I.minus}</button><span class="zoom-pct"></span><button class="btn sm" data-z="1" aria-label="${tr("拡大")}">${I.plus}</button><button class="btn sm" data-z="0">${tr("全体")}</button>
    ${closeBtn('data-z="x"', { escKey: true })}</div><div class="zoom-body"></div>`;
  const body = ov.querySelector(".zoom-body"), pct = ov.querySelector(".zoom-pct");
  const c = svg.cloneNode(true); c.removeAttribute("height"); c.style.maxWidth = "none"; body.appendChild(c);
  const apply = () => { c.style.width = `${Math.round(w0 * z)}px`; pct.textContent = `${Math.round(z * 100)}%`; }; apply();
  ov.addEventListener("click", (e) => { const b = e.target.closest("[data-z]"); if (b) { const v = b.dataset.z; if (v === "x") ov.remove(); else if (v === "0") { z = Math.min(2.5, Math.max(0.2, (body.clientWidth - 40) / w0)); apply(); } else { z = Math.min(6, Math.max(0.2, z * (v === "1" ? 1.25 : 0.8))); apply(); } } else if (zoomClickedOutside(e, ov)) ov.remove(); });
  zoomPinch(body, c, () => z, (v) => { z = v; apply(); }, 0.2, 6);
  document.body.appendChild(ov);
}
// 同じフォルダの README.md（無ければ、上の階層で最も近い README.md）。この資料自身が README のときは出さない
function nearestReadme(path) {
  const set = new Set((DOCS.list || []).map((d) => d.path)); if (!set.size) return null;
  let dir = dirOf(path);
  while (dir.length > 1) {
    const hit = [...set].find((x) => dirOf(x) === dir && /^readme\.md$/i.test(x.split("/").pop()));
    if (hit) return hit === path ? null : hit;
    dir = dirOf(dir);
  }
  return null;
}
// HTML の資料は /doc-file/<パス> から、別の出どころ（サンドボックス）として枠の中に出す。相対パスの CSS・画像もそのまま読める
function docFileUrl(path) {
  const rooted = path.replace(/\\/g, "/");
  return "/doc-file" + (rooted.startsWith("/") ? "" : "/") + rooted.split("/").map(encodeURIComponent).join("/");
}
function withTaskDocuments(action) {
  if (!SERVED || !D?.packs?.some(p => p.enabled && p.routes?.includes("docs"))) return;
  import("./task-documents.js").then(({ taskDocuments }) => action(taskDocuments)).catch(error => console.warn("Task documents unavailable", error));
}

// The task drawer is replaced on every refresh, including same-task edits.
document.addEventListener("DOMContentLoaded", () => {
  const mount = () => {
    const task = BY_ID[drawer.dataset.task];
    const after = drawer.querySelector(".d-next")?.closest(".d-sec") || drawer.querySelector(".task-top");
    if (!task || !after || drawer.querySelector("[data-task-documents]")) return;
    withTaskDocuments(refs => {
      if (!after.isConnected || drawer.dataset.task !== task.id) return;
      const slot = document.createElement("div");
      slot.dataset.taskDocuments = task.id;
      after.after(slot);
      return refs.show(task, slot);
    });
  };
  new MutationObserver(mount).observe(drawer, { attributes: true, attributeFilter: ["data-task"] });
  mount();
});

async function openDoc(path, opts = {}) {
  const source = opts.from;
  const pane = source?.closest?.(".chat-main[data-pane]");
  const task = source && drawer.contains(source) ? drawer.dataset.task :
    pane ? CH.panes[Number(pane.dataset.pane)]?.task : opts.referenceTask;
  const before = DOCS.cur;
  await openDocContent(path, opts);
  if (!docShown() || DOCS.cur?.path !== path || DOCS.cur === before) return;
  const bar = drawer.querySelector(".mdoc-bar");
  withTaskDocuments(refs => {
    if (task) refs.change(task, path, { read: Date.now() });
    if (bar?.isConnected) refs.attach(bar, path);
  });
}

async function openDocContent(path, { push = true, from = null, focus = true } = {}) {
  const current = chatPanelOpening();
  if (typeof docEditLeaveOk === "function" && !(await docEditLeaveOk())) return;   // 編集中で保存していなければ確かめる
  if (!current()) return;
  if (push) { if (DOCS.stack[DOCS.stack.length - 1] !== path) DOCS.stack.push(path); }
  const browseFolders = route() !== "docs";
  if (browseFolders && !DOCS.list) await loadDocs();
  const chapter = typeof nbLoadPage === "function" ? await nbLoadPage(path) : null;   // 学習パック（packs/learning/notebook.js）
  if (!current()) return;
  const rd = browseFolders && !chapter ? nearestReadme(path) : null;
  // 左のツリー: 学習ノートは科目の章とページ、資料は同じ登録フォルダの資料。
  const cd = docsIndexed(path) || DOCS.hits.rows.find((h) => h.path === path)?.doc;
  const sib = browseFolders && cd && !chapter ? (DOCS.list || []).filter((d) => docLibraryId(d) === docLibraryId(cd)) : [];
  const treeRows = chapter ? nbChapterTree(chapter.s, DOCS.list || []) : sib.length > 1 ? treeHtml(docTree(sib), "v|" + docLibraryId(cd)) : "";
  const treeOn = !!treeRows && DOCS.treeOn;
  const treeLabel = chapter ? tr("章・ページ") : tr("ツリー");
  const treeBtn = treeRows ? iconBtn(chapter ? I.note : I.folder, treeLabel, `data-doc-tree aria-expanded="${treeOn}" aria-controls="mdocTree"`, { cls: treeOn ? "sm on" : "sm", tip: tr("{0}を出す・隠す", { 0: chapter ? tr("科目の章とページ") : tr("同じ登録フォルダの資料") }) }) : "";
  const tree = treeRows ? `<aside id="mdocTree" class="mdoc-tree${chapter ? " nb-chapter-tree" : ""}" ${treeOn ? "" : "hidden"}><span class="mdoc-rz" data-rz="tw" title="${tr("ドラッグで幅を変える（ダブルクリックで元の幅）")}"></span><div class="mdoc-tree-h">${esc(chapter ? chapter.s.title : cd.root)}</div>${treeRows}</aside>` : "";
  const isHtml = /\.html?$/i.test(path), isDrawio = isDrawioPath(path);
  const isImg = !isDrawio && /\.(svg|png|jpe?g|gif|webp)$/i.test(path);   // 画像（SVG も <img> で出すのでスクリプトは動かない）
  const isSheet = isSheetPath(path);   // sheet-view.js
  const isOffice = isSheet || typeof isOfficePath === "function" && isOfficePath(path);   // PowerPoint・Word（office-view.js）
  let isCode = cd?.kind === "code";
  const isPdf = /\.pdf$/i.test(path), pdfSib = !isPdf && /\.(md|markdown)$/i.test(path) && docsIndexed(path.replace(/\.(md|markdown)$/i, ".pdf"));
  const skillPanel = () => route() === "toolbox" && path.endsWith("/SKILL.md")
    ? `<section class="skill-insights" data-skill-path="${esc(path)}">${toolboxSkillUsage(path)}</section>` : "";
  const shell = (inner) => `<div class="mdoc ${isPdf || isHtml ? "is-pdf" : ""}"><div class="mdoc-bar">${treeBtn}${DOCS.stack.length > 1 ? iconBtn(I.left, tr("戻る"), "data-doc-back") : ""}${rd ? `<button class="btn sm" data-doc="${esc(rd)}" title="${esc(rd)}">${tr("{0}フォルダの README", { 0: I.folder })}</button>` : ""}<span class="mdoc-path" data-doc-path="${esc(path)}"><button type="button" class="mdoc-path-copy" data-copy="${esc(winPath(fileUrl(path)))}" data-copy-msg="${esc(tr("パスをコピーしました"))}" aria-label="${esc(tr("パスをコピー"))}" title="${esc(path)}"><bdi>${esc(path.replace(/^\/home\/[^/]+\/projects\//, ""))}</bdi></button></span>${isHtml ? iconBtn(I.external, tr("別のタブで開く"), "", { href: docFileUrl(path), tip: tr("ブラウザの新しいタブで開く（ここと同じく、DayShirube には触れない形で動く）") }) : isPdf ? iconBtn(I.external, tr("別のタブで開く"), "", { href: `/api/pdf?path=${encodeURIComponent(path)}`, tip: tr("ブラウザの新しいタブで開く（印刷・ダウンロード）") }) : isOffice ? officeBarBtns(path): isImg ? "" : isCode ? iconBtn(I.copy, tr("コピー"), 'data-md-copy="raw"', { tip: tr("ファイルの中身をそのままコピー") }) : isDrawio ? (SERVED ? iconBtn(I.edit, tr("編集"), "data-drawio-edit", { tip: tr("draw.io のエディタで直す（エディタはインターネットから読み込む。図の中身は外に送らない）") }) : "") : `${SERVED ? iconBtn(I.edit, tr("編集"), "data-doc-edit", { tip: tr("本文を直す（メモ帳と同じエディタ。保存は Markdown のまま）") }) : ""}${pdfSib ? `<button class="btn sm" data-doc="${esc(pdfSib.path)}" title="${tr("この資料から作った PDF を開く")}">${tr("{0}PDF を開く", { 0: I.file })}</button>` : ""}${docCopyPicker()}${docExportPicker()}`}${typeof chatDockBtn === "function" ? chatDockBtn() : ""}${iconBtn(DOCSIZE.max ? I.shrink : I.expand, DOCSIZE.max ? tr("元の大きさに戻す") : tr("画面いっぱいに広げる"), "data-doc-max", { tip: tr("{0}（端のドラッグで好きな大きさに。端のダブルクリックでも切り替え）", { 0: DOCSIZE.max ? tr("元の大きさに戻す") : tr("画面いっぱいに広げる") }) })}${closeBtn('data-doc-close', { cls: "sm mdoc-close", escKey: true })}</div><div class="mdoc-grid ${treeOn ? "t" : ""}" style="${DOCSIZE.tw ? `--tw:${DOCSIZE.tw}px;` : ""}${DOCSIZE.cw ? `--cw:${DOCSIZE.cw}px;` : ""}">${tree}<div class="mdoc-main">${skillPanel()}${inner}</div><nav class="mdoc-toc" hidden></nav></div></div>`;
  const treeTop = drawer.querySelector(".mdoc-tree")?.scrollTop || 0;
  const reopen = drawer.classList.contains("open") && drawer.classList.contains("center") && drawer.querySelector(".mdoc");
  openDrawer(shell(loadingShape("doc")), !!reopen, { center: true, from, focus });
  if (!reopen) drawer.classList.add("center");
  if (isHtml) {   // HTML は、DayShirube から切り離した枠で出す（スクリプトは動くが、DayShirube の画面・保存・API には触れない）
    openDrawer(shell(`<div class="mdoc-meta sub">${tr("{0}HTML（DayShirube から切り離して表示）", { 0: cd ? tr("更新 {0}・", { 0: esc(cd.mtime) }) : "" })}</div><iframe class="pdf-view html-view" sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads" referrerpolicy="no-referrer" src="${esc(docFileUrl(path))}" title="${esc(path.split("/").pop())}"></iframe>`), true);
    DOCS.cur = { path, text: "" }; docTreeMark(path, treeTop); docBarWatch(); return;
  }
  if (isPdf) {   // PDF はブラウザの PDF ビューアで、画面の中に出す
    openDrawer(shell(`<div class="mdoc-meta sub">${cd ? tr("更新 {0}・", { 0: esc(cd.mtime) }) : ""}PDF</div><iframe class="pdf-view" src="/api/pdf?path=${encodeURIComponent(path)}" title="${esc(path.split("/").pop())}"></iframe>`), true);
    DOCS.cur = { path, text: "" }; docTreeMark(path, treeTop); docBarWatch(); return;
  }
  if (isImg) {   // 画像は資料の画像と同じ道具（拡大・コピー・保存）を付けて出す
    openDrawer(shell(`<div class="mdoc-meta sub">${cd ? tr("更新 {0}・", { 0: esc(cd.mtime) }) : ""}${tr("画像")}</div><article class="md-body mdoc-img"><img class="${/\.svg$/i.test(path) ? "vec" : ""}" src="/api/raw?path=${encodeURIComponent(path)}" alt="${esc(path.split("/").pop())}"></article>`), true);
    const art = drawer.querySelector(".mdoc-img"); if (art) docImgTools(art);
    DOCS.cur = { path, text: "" }; docTreeMark(path, treeTop); docBarWatch(); return;
  }
  if (isOffice) { await (isSheet ? sheetShow : officeShow)(path, cd, shell); drawer.scrollTop = 0; docTreeMark(path, treeTop); docBarWatch(); return; }
  const loading = drawer.querySelector(".mdoc");
  const stillOpen = () => loading.isConnected && drawer.classList.contains("open");
  let j;
  try { j = await apiGet("/api/md?path=" + encodeURIComponent(path)); }
  catch (e) {
    if (stillOpen()) {
      const message = route() === "toolbox" && path.endsWith("/SKILL.md") && /登録フォルダの外|隠しフォルダ/.test(String(e.raw || e.message))
        ? tr("この手順書を開けませんでした。更新前のサーバーが動いている場合は、進行中のチャットが終わってからもう一度開いてください。")
        : e.message;
      openDrawer(shell(`<div class="readonly-note">${I.alert}<span>${esc(message)}</span></div>`), true);
    }
    return;
  }
  if (!stillOpen()) return;
  if (j.kind === "drawio") { await drawioShow(path, j, shell); drawer.scrollTop = 0; docTreeMark(path, treeTop); docBarWatch(); return; }
  isCode = j.kind === "code" || isCode;
  if (isCode) {   // コードはエディタ（Monaco）で。コード・変更（最後のコミットから）・履歴のタブ（code-view.js）
    codeOpen(path, j, (inner) => shell(inner).replace('class="mdoc ', 'class="mdoc is-code '), cd);
    drawer.scrollTop = 0; DOCS.cur = { path, text: j.text, editable: false }; docTreeMark(path, treeTop); docBarWatch(); return;
  }
  const skillDoc = path.endsWith("/SKILL.md");
  const bodyText = skillDoc ? j.text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "") : j.text;
  const html = DOMPurify.sanitize(marked.parse(cwLooseFence(bodyText), { gfm: true, breaks: false }), { ADD_ATTR: ["target"] });
  openDrawer(shell(`<div class="mdoc-meta sub">${tr("更新 {0}", { 0: esc(j.mtime) })}</div><article class="md-body">${html}</article>`), true);
  drawer.scrollTop = 0;
  DOCS.cur = { path, text: j.text, editable: j.editable !== false };
  if (skillDoc && j.editable === false) {
    drawer.querySelector("[data-doc-edit]")?.remove();
    drawer.querySelector(".doc-export-pick")?.remove();
  }
  const body = drawer.querySelector(".md-body"); if (!body) return;
  if (typeof mdtPreview === "function") mdtPreview(body, bodyText);   // 表の列幅（区切り行の - の数。md-table.js）
  if (typeof mdbPreview === "function") mdbPreview(body);   // 情報パネル・展開・目次（md-blocks.js）
  // 相対リンク・画像を解決。.md はビューアで開く
  body.querySelectorAll("a[href]").forEach((a) => {
    const href = a.getAttribute("href");
    if (/^https?:/i.test(href)) { a.dataset.readPage = ""; a.target = "_blank"; a.rel = "noopener"; return; }
    if (href.startsWith("#")) { a.dataset.anchor = href.slice(1); return; }
    const [pth, hash] = href.split("#"); const full = href.startsWith("file:") ? linuxPath(pth) : pth.startsWith("/") ? pth : resolveRel(path, pth);
    if (full && /(?:\.(md|markdown|html?|drawio|pptx|docx)|\.drawio\.svg|\/STATUS\.yaml)$/i.test(full)) { a.dataset.doc = full; if (hash) a.dataset.hash = hash; a.removeAttribute("href"); a.classList.add("md-doclink"); }
    else if (full) { a.title = full; a.classList.add("md-filelink"); a.removeAttribute("href"); a.dataset.copy = winPath(fileUrl(full)); a.dataset.copyMsg = tr("パスをコピーしました"); }
  });
  body.querySelectorAll("pre").forEach((pre) => { if (pre.querySelector("code.language-mermaid")) return; const b = document.createElement("button"); b.className = "code-copy"; b.type = "button"; b.title = tr("コードをコピー"); b.innerHTML = I.copy + `<span>${tr("コピー")}</span>`; b.dataset.copy = pre.querySelector("code")?.textContent.replace(/\n$/, "") ?? pre.textContent; b.dataset.copyMsg = tr("コードをコピーしました"); pre.appendChild(b); });
  if (typeof docEmbeds === "function") docEmbeds(body, path);   // ![](図.drawio)・![](表.html) を本文の中に（docs-embed.js）
  if (typeof docMaps === "function") docMaps(body);   // ```map を地図に（docs-map.js）
  if (typeof docWidgets === "function") docWidgets(body, path);   // 生成 UI・注記・タスクの札・パス（docs-widgets.js）
  docImgTools(body);
  body.querySelectorAll("img[src]").forEach((im) => { const src = im.getAttribute("src"); if (/^(https?:|data:|\/api\/memo-img\/)/i.test(src)) return; const full = resolveRel(path, src); if (full) im.src = "/api/raw?path=" + encodeURIComponent(full); im.loading = "lazy";
    // viewBox だけで width・height の無い SVG は、自分の大きさを持たず幅 0 になるので、本文の幅に広げる
    if (/\.svg$/i.test(src)) im.addEventListener("load", () => { if (!im.getBoundingClientRect().width) { im.style.width = "100%"; const w = im.closest(".md-img"); if (w) w.style.display = "block"; } }, { once: true }); });
  body.querySelectorAll("h1,h2,h3,h4,h5,h6").forEach((hh) => { hh.id = hh.textContent.trim().toLowerCase().replace(/[^\w\u3040-\u30ff\u4e00-\u9fff\- ]/g, "").replace(/\s+/g, "-"); });
  docTreeMark(path, treeTop);
  if (typeof nbPagerMount === "function") nbPagerMount(path);   // 学習ノートの章なら、ページをめくる帯（notebook.js）
  docToc(body);
  docBarWatch();
  docProof(body, path, bodyText);   // the numbers in the text open the material they came from (doc-proof.js)
  const mm = [...body.querySelectorAll("pre > code.language-mermaid")];
  if (mm.length) {
    try {
      const m = await loadMermaid();
      await settled(); // 開くアニメ中（縮んだ状態）に描画すると、文字の測定が縮み、図が極小になる
      const dark = (document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
      await document.fonts?.ready;
      // 測定と表示でフォントがずれると文字が枠から切れるため、アプリのフォントに合わせる
      DOCS.mmCfg = { startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "default", fontFamily: getComputedStyle(document.body).fontFamily, htmlLabels: true, flowchart: { htmlLabels: true, padding: 12 } };
      m.initialize(DOCS.mmCfg);
      const nodes = mm.map((c) => { const d = document.createElement("div"); d.className = "mermaid"; d.dataset.src = c.textContent; d.textContent = c.textContent; c.parentElement.replaceWith(d); return d; });
      await mermaidDraw(m, nodes);
      nodes.forEach((d) => d.insertAdjacentHTML("beforeend", `<span class="mm-tools">${SERVED ? iconBtn(I.edit, tr("編集"), 'data-mm="edit"', { tip: tr("図のコードをその場で直す（右に仕上がりが出ます）") }) : ""}${iconBtn(I.down, tr("保存"), 'data-mm="save"', { tip: tr("PNG 画像として保存") })}${iconBtn(I.copy, tr("画像をコピー"), 'data-mm="copy"')}</span>`));
    } catch (e) { mm.forEach((c) => c.parentElement?.classList.add("mermaid-err")); toast(tr("図の描画に失敗しました（コードのまま表示）"), "warn"); }
  }
}
// 図は画面外の「舞台」（変形なし・本文と同じ文字の設定）で描いてから差し込む。開くアニメ中や拡大縮小中に測ると、文字の幅を小さく測って箱からはみ出すため
// 文字のラベル（htmlLabels: false）では HTML の文字参照（&nbsp; など）がそのまま出るので、文字に直す
const mmEntities = { "&nbsp;": "\u00a0", "&amp;": "&", "&quot;": "'" };
const mmPlainSrc = (src) => src.replace(/&(?:nbsp|amp|quot);/g, entity => mmEntities[entity]);
// Keep lesson text out of markup and serialized copies of the rendered diagram.
const mmSources = new WeakMap();
const mmSource = node => mmSources.get(node) ?? node?.dataset.src;

function mmSafeSvg(svg) {
  const fragment = DOMPurify.sanitize(svg, {
    RETURN_DOM_FRAGMENT: true, ADD_TAGS: ["foreignObject"],
    HTML_INTEGRATION_POINTS: {foreignobject:true, desc:true, title:true},
    FORBID_TAGS: ["iframe", "object", "embed", "form"]
  });
  if (fragment.firstElementChild?.localName !== "svg") throw new Error("Expected SVG");
  return fragment;
}

async function mermaidDraw(m, nodes, step = 0) {
  // step 0: 通常（HTML の文字） → 1: 少し待って描き直す → 2: SVG の文字で描く（拡大しても箱とずれにくい。Windows の文字の幅の丸めで HTML の文字がはみ出すとき用）
  const stage = document.createElement("div"); stage.className = "md-body mm-stage"; document.body.appendChild(stage);
  if (step === 2) m.initialize({ ...DOCS.mmCfg, htmlLabels: false, flowchart: { htmlLabels: false, padding: 12, wrappingWidth: 420 } });
  try {
    for (const d of nodes) {
      const id = "mm" + Math.random().toString(36).slice(2, 9);
      try {
        const { svg, bindFunctions } = await m.render(id, step === 2 ? mmPlainSrc(mmSource(d)) : mmSource(d), stage);
        d.replaceChildren(mmSafeSvg(svg));
        d.dataset.processed = "true";
        bindFunctions?.(d);
      }
      catch (e) { d.textContent = mmSource(d); d.classList.add("mermaid-err"); }
    }
  } finally { stage.remove(); if (step === 2) m.initialize(DOCS.mmCfg); }
  // 念のため: 文字が箱からはみ出した図は、少し待って描き直し、それでも直らなければ SVG の文字で描く
  const over = nodes.filter((d) => [...d.querySelectorAll("foreignObject")].some((f) => { const c = f.firstElementChild; return c && (c.scrollWidth > +f.getAttribute("width") + 2 || c.scrollHeight > +f.getAttribute("height") + 2); }));
  if (over.length && step < 2) { if (step === 0) { await new Promise((r) => setTimeout(r, 400)); await document.fonts?.ready; } await mermaidDraw(m, over, step + 1); }
}
// ---- コピー・画像保存 ----
const fixSvgXml = (x) => x.replace(/&nbsp;/g, "&#160;").replace(/<br>/g, "<br/>");
// Mermaid を画像用に描画し直す（htmlLabels を切る＝foreignObject なし。あると canvas に描けない）。常に明るい配色
async function mermaidExportSvg(src, container) {
  const m = await loadMermaid();
  m.initialize({ ...(DOCS.mmCfg || { startOnLoad: false, securityLevel: "strict" }), theme: "default", htmlLabels: false, flowchart: { htmlLabels: false, padding: 12, wrappingWidth: 420 },
    themeCSS: ".edgeLabel rect { opacity: 1 !important; fill: #fff !important; }" });   // the line must not show through its words
  // 文字のラベルでは HTML の文字参照（&nbsp; など）がそのまま出るので、文字に直す。折り返し幅は画面の図に近づける
  src = mmPlainSrc(src);
  try { const id = "mmx" + Math.random().toString(36).slice(2, 8); const { svg } = await m.render(id, src, container); document.getElementById(id)?.remove(); document.getElementById("d" + id)?.remove(); return svg; }
  finally { if (DOCS.mmCfg) m.initialize(DOCS.mmCfg); }
}
async function svgToPng(svgStr, scale = 2) {
  const el = new DOMParser().parseFromString(fixSvgXml(svgStr), "image/svg+xml").documentElement;
  if (el.nodeName === "parsererror" || el.querySelector?.("parsererror")) throw new Error(tr("SVG を解析できません"));
  const vb = (el.getAttribute("viewBox") || "").split(/\s+/).map(Number); const w = Math.ceil(vb[2] || 800), h = Math.ceil(vb[3] || 600);
  el.setAttribute("width", w); el.setAttribute("height", h); el.removeAttribute("style");
  const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(el));
  const img = new Image(); await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error(tr("画像の変換に失敗"))); img.src = url; });
  const cv = document.createElement("canvas"); cv.width = w * scale; cv.height = h * scale; const cx = cv.getContext("2d");
  cx.fillStyle = "#fff"; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(img, 0, 0, cv.width, cv.height);
  const blob = await new Promise((r) => cv.toBlob(r, "image/png")); if (!blob) throw new Error(tr("PNG を作れません"));
  return { blob, dataUrl: cv.toDataURL("image/png"), w, h };
}
async function mermaidAction(btn) {
  const node = btn.closest(".mermaid"); const src = mmSource(node); if (!src) return;
  if (btn.dataset.mm === "edit") { mermaidEdit(node); return; }
  try {
    const png = await svgToPng(await mermaidExportSvg(src));
    if (btn.dataset.mm === "save") {
      const a = document.createElement("a"); a.href = URL.createObjectURL(png.blob);
      const idx = [...drawer.querySelectorAll(".mermaid")].indexOf(node) + 1;
      a.download = `${(DOCS.cur?.path || "diagram").split("/").pop().replace(/\.md$/i, "")}-diagram${idx}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      toast(tr("PNG を保存しました"));
    } else { await navigator.clipboard.write([new ClipboardItem({ "image/png": png.blob })]); toast(tr("図を画像としてコピーしました")); }
  } catch (e) { toast(tr("画像にできませんでした: {error}", { error: e.message }), "err"); }
}
function docCopyPicker() {
  return pickHtml({
    label: tr("コピー"), icon: "copy", iconOnly: true, down: true, actions: true, cls: "doc-copy-pick",
    groups: [{ items: [
      { attrs: 'data-md-copy="rich"', name: tr("書式付き"), note: tr("見出しや表の書式を保ってコピー") },
      { attrs: 'data-md-copy="raw"', name: "Markdown", note: tr("Markdown のソースをそのままコピー") },
    ] }],
  });
}
async function copyDoc(kind) {
  const cur = DOCS.cur; if (!cur) { toast(tr("資料を読み込み中です"), "warn"); return; }
  if (kind === "raw") {
    const code = CODEV.path === cur.path;
    const text = code ? (CODEV.ed?.getValue(undefined, true) ?? CODEV.text) : cur.text;
    copyText(text, code ? tr("コードをコピーしました") : tr("Markdown をコピーしました"));
    return;
  }
  toast(tr("書式付きのコピーを準備しています…"));
  try {
    const body = drawer.querySelector(".md-body").cloneNode(true);
    body.querySelectorAll(".code-copy,.mm-tools").forEach((x) => x.remove());
    if (typeof cmapImagesInto === "function") await cmapImagesInto(body, drawer.querySelector(".md-body"));   // 地図は画像に（chat-map.js）
    const srcs = [...drawer.querySelectorAll(".md-body .mermaid")];
    const nodes = [...body.querySelectorAll(".mermaid")];
    const pngs = [];
    for (let i = 0; i < nodes.length; i++) { // 図は PNG 画像にして埋め込む（貼り付け先が埋め込み画像を捨てる場合に備えて「図n」の目印も付ける）
      try { const png = await svgToPng(await mermaidExportSvg(mmSource(srcs[i]))); pngs.push(png); const im = document.createElement("img"); im.src = png.dataUrl; im.width = Math.min(png.w, 900); im.alt = "図" + pngs.length;
        const cap = document.createElement("p"); cap.innerHTML = `<em>${tr("（図{0}）", { 0: pngs.length })}</em>`; nodes[i].replaceWith(im, cap); }
      catch { const pre = document.createElement("pre"); pre.textContent = mmSource(srcs[i]); nodes[i].replaceWith(pre); }
    }
    body.querySelectorAll("table").forEach((t) => { t.setAttribute("border", "1"); t.setAttribute("cellpadding", "6"); t.style.borderCollapse = "collapse"; });
    for (const im of body.querySelectorAll("img")) { // 資料内の画像は、貼り付け先から見えるよう埋め込む（localhost の URL は貼り先で開けない）
      const src = im.getAttribute("src") || ""; if (!src.startsWith("/")) continue;
      try { const bl = await (await fetch(src)).blob(); im.src = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(bl); }); } catch {}
    }
    body.querySelectorAll("[data-doc],[data-anchor],[data-copy]").forEach((a) => { if (a.tagName === "A" && !a.getAttribute("href")) a.replaceWith(...a.childNodes); });
    const html = `<div>${body.innerHTML}</div>`;
    await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([cur.text], { type: "text/plain" }) })]);
    toast(tr("書式付きでコピーしました"));
    if (pngs.length) docFigDialog(pngs);
  } catch (e) { toast(tr("書式付きでコピーできませんでした: {error}", { error: e.message }), "err"); }
}
// 書式付きコピーの後、図を1枚ずつ画像としてコピーできる小窓
function docFigDialog(pngs) {
  document.querySelector("dialog.fig-dlg")?.remove();
  const dlg = document.createElement("dialog"); dlg.className = "ask fig-dlg";
  dlg.innerHTML = `<form method="dialog"><header class="ask-head"><h3>${tr("図を個別にコピー")}</h3>
    ${closeBtn('value="ok"', { cls: "", escKey: true, submit: true })}</header>
    <div class="sub" style="font-size:calc(13px * var(--fs, 1));line-height:1.7">${tr("貼り付けた本文に図が入らなかった場合は、下から図をコピーし、本文の「（図n）」の位置に貼り付けてください。")}</div>
    <div class="fig-list">${pngs.map((g, i) => `<button type="button" class="btn" data-fig="${i}"><img src="${g.dataUrl}" alt=""><span>${tr("図{0} をコピー", { 0: i + 1 })}</span></button>`).join("")}</div></form>`;
  dlg.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-fig]"); if (!b) return;
    try { await navigator.clipboard.write([new ClipboardItem({ "image/png": pngs[+b.dataset.fig].blob })]); dlg.querySelectorAll("[data-fig]").forEach((x) => x.classList.toggle("primary", x === b)); b.querySelector("span").textContent = tr("図{0} をコピーしました", { 0: +b.dataset.fig + 1 }); }
    catch (err) { toast(tr("画像をコピーできませんでした: {error}", { error: err.message }), "err"); }
  });
  dlg.addEventListener("close", () => dlg.remove());
  document.body.appendChild(dlg); dlg.showModal();
}
function docBack() { DOCS.stack.pop(); const prev = DOCS.stack[DOCS.stack.length - 1]; if (prev) openDoc(prev, { push: false }); else closeDrawer(); }

// フォルダを足す（folders.yaml）: 資料庫（role: 資料。読むだけ）か作業フォルダ（大枠と結ぶ）。資料庫は外すこともできる
function docsAddDlg(opts = {}) {   // fixedProject limits registration to the given work project.
  if (!EDIT && !opts.force) return;
  const fixed = PROJECTS.find((p) => p.id === opts.fixedProject);
  if (opts.fixedProject && !fixed) return;
  const projects = fixed ? [fixed] : PROJECTS.filter((p) => p.status !== "done");
  const dlg = document.createElement("dialog"); dlg.className = "ask wide";
  dlg.innerHTML = `<form method="dialog">
    <h3>${tr("フォルダを足す")}</h3>
    ${fixed ? "" : `<div class="seg docs-kind" role="radiogroup" aria-label="${tr("種類")}">
      <button type="button" role="radio" data-kind="doc">${tr("資料庫")}</button>
      <button type="button" role="radio" data-kind="work">${tr("作業フォルダ")}</button>
    </div>`}
    <p class="ask-hint" data-for="doc">${tr("読むだけ。中には何も作りません。")}</p>
    <p class="ask-hint" data-for="work">${tr("大枠と結び、チャットの作業場所にします。")}</p>
    <div class="ask-field">${tr("フォルダの場所")}
      <div class="docs-pick-row"><input name="path" required placeholder="${tr("パスを貼り付けても可")}" autocomplete="off" aria-label="${tr("フォルダの場所")}"><button type="button" class="btn primary" data-pick>${tr("選ぶ…")}</button></div>
      <div class="docs-places" hidden></div>
    </div>
    <label data-for="work">${tr("大枠")}<select name="project">${projects.map((p) => `<option value="${esc(p.id)}">${esc(p.name || p.id)}</option>`).join("")}</select></label>
    <label>${tr("表示名（任意）")}<input name="name" maxlength="40" placeholder="${tr("例: 共有の手順書")}"></label>
    <label class="docs-check" data-for="work"><input type="checkbox" name="scaffold" ${fixed ? "" : "checked"}>${tr("README などが無ければ作る")}</label>
    ${askActions(tr("登録"))}
  </form>`;
  document.body.appendChild(dlg);
  const f = $("form", dlg), pickBtn = $("[data-pick]", dlg), placesBox = $(".docs-places", dlg);
  let kind = fixed || (opts.kind === "work" && projects.length) ? "work" : "doc";
  const setKind = (k) => {
    kind = k;
    dlg.querySelectorAll("[data-kind]").forEach((b) => { b.classList.toggle("on", b.dataset.kind === k); b.setAttribute("aria-checked", String(b.dataset.kind === k)); });
    dlg.querySelectorAll("[data-for]").forEach((x) => { x.hidden = x.dataset.for !== k; });
    f.name.placeholder = k === "work" ? tr("例: 新サービスの検討") : tr("例: 共有の手順書");
  };
  if (opts.project && projects.some((p) => p.id === opts.project)) f.project.value = opts.project;
  const workChoice = $('[data-kind="work"]', dlg);
  if (workChoice) workChoice.disabled = !projects.length;
  $(".docs-kind", dlg)?.addEventListener("click", (e) => { const b = e.target.closest("[data-kind]"); if (b && !b.disabled) setKind(b.dataset.kind); });
  setKind(kind);
  const pick = async (start = "") => {
    pickBtn.disabled = true; pickBtn.textContent = tr("選んでいます…");
    try { const r = await api("/api/folders", { action: "pick", kind, start });
      if (r.path) { f.path.value = r.path; f.name.focus(); } }
    catch (ex) { toast(tr("選ぶ画面を開けませんでした: {error}", { error: ex.message }), "err"); f.path.focus(); }
    finally { pickBtn.disabled = false; pickBtn.textContent = tr("選ぶ…"); }
  };
  pickBtn.addEventListener("click", () => pick(f.path.value.trim()));
  // よく使う場所（クラウドの同期フォルダが先）。押すとその場所から選ぶ画面を開く
  api("/api/folders", { action: "places" }).then((r) => {
    const list = r.places || []; if (!list.length) return;
    placesBox.innerHTML = list.map((p, i) => `<button type="button" class="chip${p.cloud ? " cloud" : ""}" data-place="${i}" title="${esc(p.path)}${p.cloud ? " " + tr("（PC に同期している分）") : ""}">${p.cloud ? I.cloud : I.folder}${esc(p.label)}</button>`).join("");
    placesBox.hidden = false;
    placesBox.addEventListener("click", (e) => { const b = e.target.closest("[data-place]"); if (b) pick(list[+b.dataset.place].path); });
  }).catch(() => {});
  f.addEventListener("submit", async (e) => {
    if (e.submitter?.value !== "ok") return;
    e.preventDefault();
    const body = kind === "work"
      ? { action: "add_work", catalog: true, path: f.path.value.trim(), name: f.name.value.trim(), project: f.project.value, scaffold: f.scaffold.checked }
      : { action: "add_doc", catalog: true, path: f.path.value.trim(), name: f.name.value.trim() };
    try { const r = await api("/api/folders", body);
      docsSetBrowseCatalog(r); apply(r.data, false); dlg.close();
      toast(tr("「{0}」を登録しました", { 0: r.result.name })); }
    catch (ex) { toast(tr("登録できませんでした: {error}", { error: ex.message }), "err"); }
  });
  dlg.addEventListener("close", () => { dlg.remove(); opts.onClose?.(); });
  dlg.showModal(); pickBtn.focus();
}
async function docsRemove(path) {
  if (!EDIT) return;
  const lib = DOCS.catalog?.libraries.find((f) => f.removable && f.path === path);
  if (lib) await docsRemoveFolder(lib);
}
async function docsRemoveFolder(lib) {
  if (!await askOk(tr("「{0}」の登録を外しますか？", { 0: lib.name }) + "\n" + (lib.work ? tr("中身は残ります（タスクとチャットの作業場所から外れます）") : tr("中身は残ります")), { ok: tr("登録を外す") })) return;
  try { const r = await api("/api/folders", { action: "remove", catalog: true, path: lib.path }); docsSetBrowseCatalog(r); apply(r.data, false); toast(tr("「{0}」の登録を外しました", { 0: lib.name })); }
  catch (ex) { toast(tr("外せませんでした: {error}", { error: ex.message }), "err"); }
}

// ---- 資料ビューアの左のツリー・右の目次 ----
DOCS.treeOn = localStorage.getItem("focus-doc-tree") !== "0";
// ツリーで今の資料を示し、そこまでのフォルダを開く。ツリーのスクロール位置は前の資料のときのまま
function docTreeMark(path, top) {
  const tree = drawer.querySelector(".mdoc-tree"); if (!tree) return;
  const row = [...tree.querySelectorAll(".doc-row")].find((r) => r.dataset.doc === path); if (!row) return;
  row.classList.add("cur");
  row.setAttribute("aria-current", "page");
  for (let d = row.closest("details"); d; d = d.parentElement?.closest("details")) d.open = true;
  tree.scrollTop = top;
  const r = row.getBoundingClientRect(), tr = tree.getBoundingClientRect();
  if (r.top < tr.top || r.bottom > tr.bottom) row.scrollIntoView({ block: "center" });
}
// 目次: h2・h3 が3つ以上ある長めの資料だけ。押すとその見出しへ。読んでいる所の見出しを示す
function docToc(body) {
  const nav = drawer.querySelector(".mdoc-toc"), grid = drawer.querySelector(".mdoc-grid"); if (!nav || !grid) return;
  const hs = [...body.querySelectorAll("h2, h3")].filter((h) => h.id);
  if (hs.length < 3 || body.textContent.length < 2500) { nav.hidden = true; grid.classList.remove("c"); return; }
  nav.innerHTML = `<span class="mdoc-rz" data-rz="cw" title="${tr("ドラッグで幅を変える（ダブルクリックで元の幅）")}"></span><div class="mdoc-toc-h">${tr("目次")}</div>` + hs.map((h) => `<a class="toc-${h.tagName.toLowerCase()}" data-anchor="${esc(h.id)}" title="${esc(h.textContent.trim())}">${esc(h.textContent.trim())}</a>`).join("");
  nav.hidden = false; grid.classList.add("c");
  const links = [...nav.querySelectorAll("a")];
  // 一番下まで来たら最後の見出しを選ぶ（終わりの短い節は上端まで来ないため）。目次で押した節が見えていれば、そちらを優先
  DOCS.tocPick = ""; nav.addEventListener("click", (e) => { const a = e.target.closest("a[data-anchor]"); if (a) DOCS.tocPick = a.dataset.anchor; });
  if (!DOCS.tocUnpick) { DOCS.tocUnpick = () => { DOCS.tocPick = ""; }; ["wheel", "touchmove", "keydown"].forEach((ev) => drawer.addEventListener(ev, DOCS.tocUnpick, { passive: true })); }
  const mark = () => { const box = drawer.getBoundingClientRect(), top = box.top + 80; let cur = 0; hs.forEach((h, i) => { if (h.getBoundingClientRect().top <= top) cur = i; });
    if (drawer.scrollTop + drawer.clientHeight >= drawer.scrollHeight - 4) { const p = hs.findIndex((h) => h.id === DOCS.tocPick), t = hs[p]?.getBoundingClientRect().top; cur = p >= 0 && t >= box.top && t < box.bottom ? p : hs.length - 1; }
    links.forEach((a, i) => a.classList.toggle("on", i === cur)); };
  drawer.removeEventListener("scroll", DOCS.tocMark || mark); DOCS.tocMark = mark; drawer.addEventListener("scroll", mark, { passive: true }); mark();
}
function docTreeToggle() {
  DOCS.treeOn = !DOCS.treeOn; try { localStorage.setItem("focus-doc-tree", DOCS.treeOn ? "1" : "0"); } catch {}
  const tree = drawer.querySelector(".mdoc-tree"), grid = drawer.querySelector(".mdoc-grid"); if (!tree || !grid) return;
  tree.hidden = !DOCS.treeOn; grid.classList.toggle("t", DOCS.treeOn);
  const button = drawer.querySelector("[data-doc-tree]");
  button?.classList.toggle("on", DOCS.treeOn);
  button?.setAttribute("aria-expanded", String(DOCS.treeOn));
  if (DOCS.treeOn && DOCS.cur) docTreeMark(DOCS.cur.path, tree.scrollTop);
}

// ---- 図（Mermaid）をその場で編集: 左にコード、右に仕上がり。保存すると資料の該当の図だけを書き換える ----
function mermaidEdit(node) {
  const path = DOCS.cur?.path; if (!path) return;
  const index = [...drawer.querySelectorAll(".md-body .mermaid")].indexOf(node), old = mmSource(node);
  const dlg = document.createElement("dialog"); dlg.className = "ask mm-edit";
  dlg.innerHTML = `<form method="dialog"><h3>${tr("図を編集")} <small class="sub">${tr("{0} の {1} つ目の図", { 0: esc(path.split("/").pop()), 1: index + 1 })}</small></h3>
    <div class="mm-edit-grid"><textarea name="src" spellcheck="false" wrap="off"></textarea><div class="mm-edit-prev md-body"><div class="sub">${tr("描いています…")}</div></div></div>
    <div class="mm-edit-err" hidden></div>
    <p class="ask-hint">Mermaid の書き方（<code>flowchart LR</code>・<code>A --> B</code> など）で直すと、右にすぐ出ます。保存すると、資料のこの図だけを書き換えます（Ctrl+S でも保存）。<a href="https://mermaid.js.org/intro/syntax-reference.html" target="_blank" rel="noopener">${tr("書き方の一覧")}</a></p>
    ${askActions(tr("保存"), { left: `<button type="button" class="btn" data-mm-reset title="${tr("開いたときの中身に戻す")}">${tr("元に戻す")}</button>` })}</form>`;
  document.body.appendChild(dlg);
  const f = $("form", dlg), ta = f.src, prev = $(".mm-edit-prev", dlg), err = $(".mm-edit-err", dlg);
  ta.value = old;
  let timer = 0, seq = 0, ok = true;
  const draw = async () => {
    const my = ++seq, src = ta.value;
    try {
      const m = await loadMermaid(); m.initialize(DOCS.mmCfg || { startOnLoad: false, securityLevel: "strict" });
      await m.parse(src);
      const id = "mme" + Math.random().toString(36).slice(2, 8); const { svg } = await m.render(id, src);
      document.getElementById(id)?.remove(); document.getElementById("d" + id)?.remove();
      if (my !== seq) return;
      prev.replaceChildren(mmSafeSvg(svg)); err.hidden = true; ok = true;
    } catch (e) {
      if (my !== seq) return;
      document.querySelectorAll('body > [id^="dmme"], body > [id^="mme"]').forEach((x) => x.remove());
      err.textContent = tr("書き方に誤りがあります: {0}", { 0: String(e?.message || e).split("\n").slice(0, 3).join(" ") }); err.hidden = false; ok = false;
    }
  };
  ta.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(draw, 350); });
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Tab") { e.preventDefault(); const s = ta.selectionStart; ta.setRangeText("  ", s, ta.selectionEnd, "end"); ta.dispatchEvent(new Event("input")); }
    if (e.key === "s" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); f.requestSubmit($('button[value="ok"]', dlg)); }
  });
  $("[data-mm-reset]", dlg).addEventListener("click", () => { ta.value = old; draw(); });
  f.addEventListener("submit", async (e) => {
    if (e.submitter?.value !== "ok") { if (ta.value !== old) { e.preventDefault(); if (await askOk(tr("直した内容を捨てて閉じますか？"))) dlg.close(); } return; }
    e.preventDefault();
    if (ta.value.trim() === old.trim()) { dlg.close(); return; }
    if (!ok && !await askOk(tr("書き方に誤りがあるまま保存しますか？（資料では図の代わりにコードが出ます）"))) return;
    try { await api("/api/md", { action: "mermaid", path, index, old, new: ta.value }); dlg.close(); toast(tr("図を保存しました")); openDoc(path, { push: false }); }
    catch (ex) { toast(tr("保存できませんでした: {error}", { error: ex.message }), "err"); }
  });
  dlg.addEventListener("cancel", async (e) => { if (ta.value !== old) { e.preventDefault(); if (await askOk(tr("直した内容を捨てて閉じますか？"))) dlg.close(); } });
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal(); ta.focus(); draw();
}

// ---- 上のバー（ツリー・コピー・閉じる）: 一番上では常に出す。スクロールしている間は出し、止まって3秒で隠す ----
let docBarT = 0;
function docBarWatch() {
  const bar = drawer.querySelector(".mdoc-bar"); if (!bar) return;
  const show = () => bar.classList.remove("hide");
  const tick = () => {
    clearTimeout(docBarT); show();
    if (drawer.scrollTop < 40) return;
    docBarT = setTimeout(() => { if (!bar.matches(":hover") && !bar.contains(document.activeElement)) bar.classList.add("hide"); }, 3000);
  };
  if (drawer._docBar) drawer.removeEventListener("scroll", drawer._docBar);
  drawer._docBar = tick; drawer.addEventListener("scroll", tick, { passive: true });
  bar.addEventListener("mouseleave", tick);
  tick();
}
// ---- 列の幅（左のツリー・右の目次）: 境目をドラッグ。幅はブラウザに覚えておく ----
(() => {
  let rz = null;
  document.addEventListener("pointerdown", (e) => {
    const h = e.target instanceof Element && e.target.closest(".mdoc-rz"); if (!h || e.button !== 0) return;
    const grid = h.closest(".mdoc-grid"), pane = h.parentElement;
    e.preventDefault(); e.stopPropagation();
    rz = { k: h.dataset.rz, grid, x: e.clientX, w: pane.getBoundingClientRect().width };
    document.documentElement.classList.add("col-resizing");
  }, true);
  document.addEventListener("pointermove", (e) => {
    if (!rz) return;
    const dx = e.clientX - rz.x, w = Math.round(Math.max(160, Math.min(rz.k === "tw" ? 520 : 440, rz.w + (rz.k === "tw" ? dx : -dx))));
    DOCSIZE[rz.k] = w; rz.grid.style.setProperty("--" + rz.k, w + "px");
  }, true);
  document.addEventListener("pointerup", () => { if (!rz) return; rz = null; document.documentElement.classList.remove("col-resizing"); docSizeSave(); }, true);
  document.addEventListener("dblclick", (e) => {
    const h = e.target instanceof Element && e.target.closest(".mdoc-rz"); if (!h) return;
    delete DOCSIZE[h.dataset.rz]; docSizeSave(); h.closest(".mdoc-grid")?.style.removeProperty("--" + h.dataset.rz);
  }, true);
})();
// ---- 資料の画像: 上に「コピー」（画像としてクリップボードへ。PNG にして貼れるように）・「保存」 ----
function docImgTools(body) {
  body.querySelectorAll("img[src]").forEach((im) => {
    if (im.closest(".md-img")) return;
    const w = document.createElement("span"); w.className = "md-img";
    im.replaceWith(w); w.appendChild(im);
    w.insertAdjacentHTML("beforeend", `<span class="md-img-tools">
      <button type="button" class="code-copy" data-img-zoom aria-label="${tr("画像を拡大")}" title="${tr("拡大して見る（画像を押しても開きます）")}">${I.expand}</button>
      <button type="button" class="code-copy" data-img-copy aria-label="${tr("画像をコピー")}" title="${tr("画像としてコピー")}">${I.copy}</button>
      <button type="button" class="code-copy" data-img-save aria-label="${tr("画像を保存")}" title="${tr("画像を保存")}">${I.down}</button>
    </span>`);
  });
}
async function imgPng(im) {
  if (!im.complete) await new Promise((ok, ng) => { im.onload = ok; im.onerror = () => ng(new Error(tr("画像を読めません"))); });
  const blob = await (await fetch(im.currentSrc || im.src)).blob();
  if (blob.type === "image/png") return blob;
  const bmp = await createImageBitmap(blob);   // JPEG・GIF・WebP などは PNG にする（クリップボードは PNG だけ受け付ける）
  const cv = document.createElement("canvas"); cv.width = bmp.width; cv.height = bmp.height; cv.getContext("2d").drawImage(bmp, 0, 0);
  return await new Promise((ok, ng) => cv.toBlob((b) => (b ? ok(b) : ng(new Error(tr("PNG にできません")))), "image/png"));
}
document.addEventListener("click", async (e) => {
  const el = e.target instanceof Element && e.target; if (!el) return;
  if (el.closest("[data-doc-close]")) { closeDrawer(); return; }
  const exportOption = el.closest("[data-doc-export]");
  if (exportOption) {
    exportOption.closest(".doc-export-pick").querySelector("[data-chat-pick]").focus();
    chatPickClose();
    docRunExport(exportOption);
    return;
  }
  const linked = chatLinkedImage(e);
  if (linked) {
    e.preventDefault(); e.stopPropagation();
    const image = new Image();
    image.alt = linked.alt;
    image.referrerPolicy = "no-referrer";
    image.src = linked.src;
    zoomImage(image);
    return;
  }
  const zi = el.closest("[data-img-zoom]") || (el.matches(".md-body .md-img > img") && el);
  if (zi) {
    e.preventDefault(); e.stopPropagation();
    const im = zi.matches("img") ? zi : zi.querySelector("img") || zi.closest(".md-img")?.querySelector("img");
    if (im) zoomImage(im);
    return;
  }
  const b = el.closest("[data-img-copy],[data-img-save]"); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const im = b.closest(".md-img")?.querySelector("img"); if (!im) return;
  try {
    const png = await imgPng(im);
    if (b.matches("[data-img-copy]")) { await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]); toast(tr("画像をコピーしました")); }
    else { const a = document.createElement("a"); a.href = URL.createObjectURL(png); a.download = (decodeURIComponent((im.getAttribute("src") || "image").split("path=").pop()).split("/").pop().replace(/\.[^.]+$/, "") || "image") + ".png"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
  } catch (ex) { toast(tr("画像をコピーできませんでした: {error}", { error: ex.message }), "err"); }
}, true);

// ---- Image zoom (same controls as diagrams: -/+/fit/actual size, pinch to zoom, wheel to scroll, Esc or outside click to close). Can copy from the overlay ----
function zoomImage(im, attachmentActions) {
  let w0 = im.naturalWidth || im.width || 600, h0 = im.naturalHeight || w0, z = 1;
  const ov = document.createElement("div"); ov.className = "zoom-ov"; ov.id = "zoomOv";
  ov.innerHTML = `<div class="zoom-bar"><button class="btn sm" data-z="-1" aria-label="${tr("縮小")}">${I.minus}</button><span class="zoom-pct"></span><button class="btn sm" data-z="1" aria-label="${tr("拡大")}">${I.plus}</button><button class="btn sm" data-z="0">${tr("全体")}</button><button class="btn sm" data-z="100">${tr("原寸")}</button>${iconBtn(I.copy, tr("画像をコピー"), 'data-z="copy"')}${typeof chatPickPath === "function" && chatAppOk() && chatPickPath(im.src) ? chatPickReveal(chatPickPath(im.src)) : ""}
    ${attachmentActions ? chatImagePreviewButtons() : ""}${closeBtn('data-z="x"', { escKey: true })}</div><div class="zoom-body"></div>`;
  const body = ov.querySelector(".zoom-body"), pct = ov.querySelector(".zoom-pct");
  const c = new Image(); c.alt = im.alt; c.className = "zoom-img"; c.referrerPolicy = im.referrerPolicy;
  body.appendChild(c);
  document.body.appendChild(ov);
  const closeButton = ov.querySelector('[data-z="x"]');
  const close = attachmentActions ? chatBindImagePreview(ov, closeButton, attachmentActions) : () => ov.remove();
  const apply = () => { c.style.width = `${Math.round(w0 * z)}px`; pct.textContent = `${Math.round(z * 100)}%`; };
  const fitZ = () => Math.min(4, Math.max(0.05, Math.min((body.clientWidth - 40) / w0, (body.clientHeight - 20) / h0)));
  const fit = () => { z = fitZ(); apply(); };
  ov.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-z]");
    if (!b) { if (zoomClickedOutside(e, ov)) close(); return; }
    const v = b.dataset.z;
    if (v === "x") close();
    else if (v === "0") fit();
    else if (v === "100") { z = 1; apply(); }
    else if (v === "copy") { try { await navigator.clipboard.write([new ClipboardItem({ "image/png": await imgPng(im) })]); toast(tr("画像をコピーしました")); } catch (ex) { toast(tr("コピーできませんでした: {error}", { error: ex.message }), "err"); } }
    else { z = Math.min(8, Math.max(0.05, z * (v === "1" ? 1.25 : 0.8))); apply(); }
  });
  const src = im.currentSrc || im.src;
  const vector = /\.svg(?:$|[?#&])|^data:image\/svg/i.test(safeDecode(src));
  const initialFit = () => { z = vector || im.closest(".developer-avatar") ? fitZ() : Math.min(1, fitZ()); apply(); };
  c.onload = () => { w0 = c.naturalWidth; h0 = c.naturalHeight; initialFit(); };
  c.onerror = () => { if (ov.isConnected) { close(); toast(tr("画像を読み込めませんでした"), "err"); } };
  zoomPinch(body, c, () => z, (v) => { z = v; apply(); }, 0.05, 8);
  initialFit();
  c.src = src;
}
// ---- PDF で保存: 本文を A4 に整えた HTML をサーバーに渡し、Bridge が PDF にして資料と同じフォルダに「同じ名前.pdf」で保存する ----
// （資料庫の資料は Windows の「ダウンロード」へ）。図は明るい配色で描き直し、画像と見た目（CSS）は HTML の中に埋め込む
let DOC_PDF_BUSY = false;
async function docPdf(overwrite = false) {
  const src = drawer.querySelector(".md-body"), path = DOCS.cur?.path; if (!src || !path) { toast(tr("資料を読み込み中です"), "warn"); return; }
  if (DOC_PDF_BUSY) return; DOC_PDF_BUSY = true;
  try {
    const body = await docExportBody(src, { forPrint: true });   // Mermaid・画像・埋め込みの図と HTML を中に入れる（docs-export.js）
    const html = await docExportPage(body.innerHTML, path, {
      extra: `@page { size: A4; margin: 14mm 14mm 16mm; }
        .md-body { font-size: 10.5pt; line-height: 1.7; margin: 0; } .md-body pre { white-space: pre-wrap; word-break: break-all; }
        .md-body h1, .md-body h2, .md-body h3 { break-after: avoid; } .md-body tr, .md-body img, .md-body .mermaid, .md-body pre, .md-body blockquote, .md-export-fig { break-inside: avoid; }
        .md-body img, .md-body svg { max-width: 100% !important; height: auto; } .md-body a { color: inherit; } .pdf-src { font-size: 8pt; color: #777; margin: 0 0 6mm; text-align: right; }`,
      before: `<div class="pdf-src">${esc(new Date().toLocaleDateString(uiLocale()))}</div>`,   // 渡す相手には日付だけ（元のファイルの場所・時刻は出さない）
    });
    const r = await api("/api/md", { action: "pdf", path, html, overwrite });
    if (r.exists) {
      DOC_PDF_BUSY = false;
      if (await askOk(tr("同じ名前の PDF があります。上書きしますか？\n{0}", { 0: r.path }))) return docPdf(true);
      return;
    }
    const name = r.path.split("/").pop();
    if (!r.downloads) {
      await docsCheck({ self: true });
      // Refresh the source view so the sibling PDF appears in the toolbar and tree.
      if (docShown() && DOCS.cur?.path === path) openDoc(path, { push: false });
    }
    toast(r.downloads ? tr("PDF を「ダウンロード」に保存しました（{0}。資料庫には書きません）", { 0: name }) : tr("PDF を保存しました（同じフォルダの {0}）", { 0: name }), "ok", r.downloads ? null : { label: tr("開く"), run: () => openDoc(r.path) });
  } catch (e) { toast(tr("PDF を作れませんでした: {0}", { 0: e.message }), "err"); }
  finally { DOC_PDF_BUSY = false; }
}
