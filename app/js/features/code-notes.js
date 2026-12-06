/* Bridge — コードの構造と説明（コードの画面のタブ「構造」）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。
 * このファイル: クラス・関数の一覧（アウトライン。AI なしですぐ出る。押すとその行へ）と、AI の説明（全体の役割・1つずつの役割・勘所）
 * このフォルダ: フォルダの責務と、中のフォルダ・ファイルごとの役割（AI の説明。無ければファイルの頭のコメント）
 * サーバー: /api/code?action=outline / note（読む）・/api/code-note（AI に作らせる。tools/codenotes.py。結果は .bridge/code-notes/） */
"use strict";

const CNOTE = { scope: localStorage.getItem("focus-cnote-scope") || "file", dir: null, timer: 0 };
const KIND_LAB = { class: "クラス", method: "メソッド", function: "関数", const: "定数", resource: "リソース", block: "ブロック", key: "キー" };
const relHome = (p) => p.replace(/^\/home\/[^/]+\/(projects\/)?/, "");

async function codeNotes() {
  clearTimeout(CNOTE.timer);
  const body = drawer.querySelector(".code-body"), path = CODEV.path; if (!body || !path || CODEV.tab !== "notes") return;
  const dir = CNOTE.dir || dirOf(path), target = CNOTE.scope === "dir" ? dir : path;
  if (!body.querySelector(".cnote")) body.innerHTML = `<div class="sub" style="padding:18px">${tr("読み込み中…")}</div>`;
  let j;
  try { j = await apiGet(`/api/code?action=${CNOTE.scope === "dir" ? "note" : "outline"}&path=${encodeURIComponent(target)}`); }
  catch (e) { body.innerHTML = `<div class="readonly-note">${I.alert}<span>${esc(e.message)}</span></div>`; return; }
  if (CODEV.path !== path || CODEV.tab !== "notes") return;
  body.innerHTML = CNOTE.scope === "dir" ? cnoteDir(j) : cnoteFile(j);
  if (j.job?.status === "running") CNOTE.timer = setTimeout(codeNotes, 2500);   // AI が書き終わるまで、少しずつ見に行く
}
// AI の説明の札（作る・作り直す・作っている最中・失敗・古いかも）
function cnoteCard(j, what) {
  const n = j.note, job = j.job, d = n?.data || {};
  const run = job?.status === "running";
  const btn = j.secret ? `<span class="sub">${tr("秘密が入りうるファイルなので、AI には渡しません")}</span>`
    : `<button class="btn sm ${n ? "" : "primary"}" data-cnote-make="${esc(j.path)}" ${run ? "disabled" : ""} title="${tr("Claude Code（サブスクのログイン）に{0}の中身を渡して説明を書かせる。結果はワークスペースの .bridge/code-notes/ に残る", { 0: what })}">${I.spark || I.edit}${run ? tr("AI が書いています…") : n ? tr("作り直す") : tr("AI で説明を作る")}</button>`;
  const meta = n ? `<span class="sub">${tr("{0} に作成", { 0: esc((n.generated_at || "").replace("T", " ").slice(0, 16)) })}</span>${j.stale ? `<span class="badge st-waiting" title="${tr("説明を作った後に、{0}が変わっています", { 0: what })}">${tr("古いかも")}</span>` : ""}` : "";
  return `<div class="cnote-card ${run ? "run" : ""}"><div class="cnote-card-h"><b>${tr("{0}AI の説明", { 0: I.chat })}</b>${meta}<span class="memo-spacer"></span>${btn}</div>
    ${job?.status === "error" ? `<div class="readonly-note">${I.alert}<span>${tr("作れませんでした: {0}", { 0: esc(job.error || "") })}</span></div>` : ""}
    ${n ? `<p class="cnote-sum">${esc(d.summary || "")}</p>${d.flow ? `<p class="cnote-flow"><b>${tr("流れ・読む順")}</b> ${esc(d.flow)}</p>` : ""}${(d.points || []).length ? `<ul class="cnote-pts">${d.points.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}`
      : run ? `<p class="sub">${tr("中身を読んで説明を書いています（数十秒〜1分ほど）。この画面のままで待てます。")}</p>` : `<p class="sub">${tr("まだありません。「AI で説明を作る」で、{0}を書かせます。", { 0: what === "ファイル" ? tr("このファイルの役割と、クラス・関数ごとの役割") : tr("このフォルダの責務と、中のフォルダ・ファイルごとの役割") })}</p>`}</div>`;
}
function cnoteFile(j) {
  const roles = Object.fromEntries((j.note?.data?.items || []).map((x) => [x.name, x.role]));
  const row = (o, sub) => `<button class="cnote-item ${sub ? "sub" : ""}" ${o.line ? `data-cnote-line="${o.line}"` : "disabled"} title="${o.line ? o.line + "行目へ" : ""}">
      <span class="cnote-k k-${esc(o.kind)}">${esc(KIND_LAB[o.kind] || o.kind)}</span><span class="cnote-n"><b>${esc(o.name)}</b>${o.line ? `<small>${o.line}</small>` : ""}</span>
      ${roles[o.name] ? `<span class="cnote-r">${esc(roles[o.name])}</span>` : o.doc ? `<span class="cnote-r doc">${esc(o.doc)}</span>` : ""}</button>`;
  const list = (j.outline || []).map((o) => row(o, false) + (o.children || []).map((c) => row(c, true)).join("")).join("");
  return `<div class="cnote">${cnoteScope()}<div class="cnote-wrap">${cnoteCard(j, tr("ファイル"))}
    <div class="cnote-list"><div class="code-side-h">${tr("中のクラス・関数など {0}件", { 0: (j.outline || []).length })}<small>${tr("押すとその行へ。説明は AI のもの（無ければコードのコメント）")}</small></div>${list || `<div class="sub" style="padding:8px">${tr("見つかりません（この種類のファイルは一覧にできないか、定義がありません）")}</div>`}</div></div></div>`;
}
function cnoteDir(j) {
  const roles = Object.fromEntries((j.note?.data?.children || []).map((x) => [String(x.name).replace(/\/$/, ""), x.role]));
  const docs = new Set((DOCS.list || []).map((d) => d.path));
  // パンくず: リポジトリ（無ければ登録フォルダ）の一番上から今のフォルダまで。押すとそのフォルダへ
  const top = j.root && (j.path === j.root || j.path.startsWith(j.root + "/")) ? j.root : j.path;
  const parts = j.path.slice(top.length).split("/").filter(Boolean);
  const crumbs = [[top, top.split("/").pop()]].concat(parts.map((p, i) => [top + "/" + parts.slice(0, i + 1).join("/"), p]));
  const items = (j.items || []).map((it) => { const role = roles[it.name] || it.doc || "";
    const act = it.kind === "dir" ? `data-cnote-dir="${esc(it.path)}"` : docs.has(it.path) ? `data-doc="${esc(it.path)}"` : "disabled";
    return `<button class="cnote-item" ${act}><span class="cnote-k k-${it.kind}">${it.kind === "dir" ? tr("フォルダ") : tr("ファイル")}</span><span class="cnote-n"><b>${esc(it.name)}${it.kind === "dir" ? "/" : ""}</b>${it.kind === "dir" ? `<small>${tr("{0}件", { 0: it.count })}</small>` : ""}</span>${role ? `<span class="cnote-r ${roles[it.name] ? "" : "doc"}">${esc(role)}</span>` : ""}</button>`; }).join("");
  return `<div class="cnote">${cnoteScope()}<div class="cnote-crumbs">${crumbs.map(([p, n], i) => i === crumbs.length - 1 ? `<b>${esc(n)}</b>` : `<button class="btn sm ghost" data-cnote-dir="${esc(p)}">${esc(n)}</button><span>/</span>`).join("")}${j.path !== dirOf(CODEV.path) ? `<button class="btn sm" data-cnote-dir="${esc(dirOf(CODEV.path))}" title="${tr("開いているファイルのフォルダに戻る")}">${tr("このファイルのフォルダへ")}</button>` : ""}</div>
    <div class="cnote-wrap">${cnoteCard(j, tr("フォルダ"))}<div class="cnote-list"><div class="code-side-h">${tr("中のフォルダ・ファイル {0}件", { 0: (j.items || []).length })}<small>${tr("フォルダを押すと中へ、ファイルを押すと開く。説明は AI のもの（無ければファイルの頭のコメント）")}</small></div>${items}</div></div></div>`;
}
const cnoteScope = () => `<div class="cnote-scope seg"><button class="${CNOTE.scope === "file" ? "on" : ""}" data-cnote-scope="file">${tr("{0}このファイル", { 0: I.file })}</button><button class="${CNOTE.scope === "dir" ? "on" : ""}" data-cnote-scope="dir">${tr("{0}このフォルダの責務", { 0: I.folder })}</button></div>`;

document.addEventListener("click", async (e) => {
  const el = e.target instanceof Element && e.target; if (!el || !drawer.contains(el)) return;
  let b;
  if ((b = el.closest("[data-cnote-scope]"))) { e.preventDefault(); CNOTE.scope = b.dataset.cnoteScope; try { localStorage.setItem("focus-cnote-scope", CNOTE.scope); } catch {} codeNotes(); return; }
  if ((b = el.closest("[data-cnote-dir]"))) { e.preventDefault(); CNOTE.dir = b.dataset.cnoteDir; CNOTE.scope = "dir"; codeNotes(); return; }
  if ((b = el.closest("[data-cnote-line]"))) { e.preventDefault(); CODEV.jump = +b.dataset.cnoteLine; codeTab("code"); return; }
  if ((b = el.closest("[data-cnote-make]"))) {
    e.preventDefault(); b.disabled = true;
    try { await api("/api/code-note", { path: b.dataset.cnoteMake }); } catch (ex) { toast(tr("作れませんでした: {error}", { error: ex.message }), "err"); }
    codeNotes();
  }
}, true);
