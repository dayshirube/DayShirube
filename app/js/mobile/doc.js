/* Bridge — スマホの画面で資料を読む（m.html。mobile.js より先に読み込む。M・$・esc・api・IC・openSheet は mobile.js のもの）
 * 資料タブの一覧・検索と、チャットの返事の中の資料へのリンク・「この返事で作った・直した資料」・タスクのリンクから、下から出るシートで開く。
 * 読むだけ（直す・PDF や Word にするのは PC の画面で）。使う API: /api/docs（一覧）・/api/docs/search（本文の検索）・/api/md（本文）・/api/raw（画像）・/api/pdf（PDF は別のタブ） */
"use strict";

// 開ける形式（PC のチャットの CHAT_DOC_RE と同じ）。このうち MDOC_PC はスマホでは中身を出さず、PC の画面へ案内する
const MDOC_RE = /\.(md|markdown|html?|pdf|pptx|docx|drawio(?:\.svg)?|svg|png|jpe?g|gif|webp|tf|hcl|tftpl|tfvars|tfstate|sh|bash|ps1|bicep|py|ya?ml|json|[mc]?js|jsx|tsx?|s?css|go|java|kt|rb|rs|sql|xml|toml|ini|cfg|txt|vue|svelte|cs|c|h|cpp|php|csv)$/i;
const MDOC_IMG = /\.(svg|png|jpe?g|gif|webp)$/i;
const MDOC_PC = /\.(html?|pptx|docx|drawio)$/i;
const IC_BACK = '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>';
const MD = { stack: [] };
const mdocUrl = (path, kind = "md") => `api/${kind}?path=${encodeURIComponent(path)}`;   // m.html からの相対（外からの入口の下でも動く）
const mdocDir = (path) => path.replace(/\/[^/]*$/, "");

// リンク先を、手元のファイルのパスにする（相対は cwd から。http などは null）
function mdocLocal(href, cwd) {
  if (!href || href.startsWith("#") || href.startsWith("//")) return null;
  const file = /^file:/i.test(href);
  if (!file && /^[\w+.-]+:/.test(href)) return null;
  if (!file && !href.startsWith("/") && !cwd) return null;
  try {
    const u = new URL(href, "file://" + String(cwd || "").split("/").map(encodeURIComponent).join("/").replace(/\/$/, "") + "/");
    return u.protocol === "file:" && !u.host ? { path: decodeURIComponent(u.pathname).replace(/:\d+$/, ""), hash: decodeURIComponent(u.hash.slice(1)) } : null;
  } catch { return null; }
}
// タスクのリンクのうち、手元の資料（file: か絶対パス）ならそのパス
function mdocTaskPath(l) {
  const f = mdocLocal(linkUrl(l).split("#")[0], "");
  return f && MDOC_RE.test(f.path) ? f.path : "";
}
// 整えた HTML の中の、手元の資料へのリンクを「開く」ボタンに、手元の画像を /api/raw に、外のリンクを別のタブにする
function mdocLinks(html, cwd) {
  if (!html.includes("<a") && !html.includes("<img")) return html;
  const t = document.createElement("template"); t.innerHTML = html;
  t.content.querySelectorAll("a[href]").forEach((a) => {
    const href = a.getAttribute("href");
    if (/^https?:/i.test(href)) { a.target = "_blank"; a.rel = "noopener"; return; }
    if (href.startsWith("#")) { a.dataset.mdocAnchor = decodeURIComponent(href.slice(1)); a.removeAttribute("href"); return; }
    const f = mdocLocal(href, cwd); if (!f || !MDOC_RE.test(f.path)) return;
    const b = document.createElement("button"); b.type = "button"; b.className = "m-doclink"; b.dataset.mdoc = f.path;
    if (f.hash) b.dataset.hash = f.hash;
    b.title = f.path; b.append(...a.childNodes); a.replaceWith(b);
  });
  t.content.querySelectorAll("img[src]:not(.m-zoomable)").forEach((im) => {
    const f = mdocLocal(im.getAttribute("src"), cwd);
    if (f && MDOC_IMG.test(f.path)) im.src = mdocUrl(f.path, "raw");
  });
  return t.innerHTML;
}

// 返事ごとの「作った・直した資料」のカード（PC のチャットの chatFilesHtml の小さい版）
function mdocFilesHtml(files, turn) {
  if (!files.size) return "";
  const rows = [...files.values()].map((f) => {
    const name = f.path.split("/").pop(), dir = mdocDir(f.path).split("/").slice(-2).join("/");
    const ext = ((name.match(/\.([^.]+)$/) || [])[1] || "FILE").slice(0, 4).toUpperCase(), ok = MDOC_RE.test(name);
    const inner = `<span class="m-file-ic">${esc(ext)}</span><span class="m-file-t"><b>${esc(name)}</b><small>${esc(dir)}</small></span><span class="m-file-k">${f.made ? tr("作成") : tr("編集")}</span>`;
    return ok ? `<button type="button" class="m-file" data-mdoc="${esc(f.path)}" title="${esc(f.path)}">${inner}</button>` : `<div class="m-file na" title="${esc(f.path)}">${inner}</div>`;
  });
  return `<details class="m-files" data-file-turn="${turn}"><summary class="m-files-h">${IC.note}<b>${tr("変更ファイル")}</b><span>${files.size}</span><i aria-hidden="true">${IC.down}</i></summary><div class="m-files-list">${rows.join("")}</div></details>`;
}

// ================= 資料のシート =================
function mdocShell(path, inner, meta = "") {
  const name = path.split("/").pop();
  Object.assign(M, { sheet: false, taskSheet: null, memoSheet: null });   // ほかのシートの描き直しで上書きされないように
  openSheet(`<div class="m-sheet-head m-doc-head">${MD.stack.length > 1 ? `<button class="m-icon" data-mdoc-back aria-label="${tr("戻る")}">${IC_BACK}</button>` : ""}<b title="${esc(path)}">${esc(name)}</b>
      <button class="m-icon" data-sheet-close aria-label="${tr("閉じる")}">${IC.x}</button></div>
    <div class="m-sheet-body m-doc-body">${meta ? `<div class="m-doc-meta">${meta}</div>` : ""}${inner}</div>`, name, "m-doc");
  return $(".m-doc .m-doc-body");
}
const mdocNote = (text) => `<p class="m-doc-note">${esc(text)}</p>`;
async function openMDoc(path, hash = "", push = true) {
  if (push) MD.stack.push({ path, hash });
  const name = path.split("/").pop(), cur = () => MD.stack.at(-1)?.path === path && $(".m-doc");
  if (MDOC_IMG.test(name) && !/\.drawio\.svg$/i.test(name)) { mdocShell(path, `<img class="m-doc-img" src="${esc(mdocUrl(path, "raw"))}" alt="${esc(name)}">`); return; }
  if (/\.pdf$/i.test(name)) { mdocShell(path, mdocNote(tr("PDF はブラウザの別のタブで開きます。")) + `<a class="m-btn m-doc-open" href="${esc(mdocUrl(path, "pdf"))}" target="_blank" rel="noopener">${tr("PDF を開く")}</a>`); return; }
  if (MDOC_PC.test(name) || /\.drawio\.svg$/i.test(name)) { mdocShell(path, mdocNote(tr("この形式はスマホでは開けません。PC の画面で開いてください。"))); return; }
  mdocShell(path, `<div class="m-empty">${tr("読み込み中…")}</div>`);
  let j;
  try { j = await api(mdocUrl(path)); }
  catch (e) { if (cur()) mdocShell(path, `<p class="m-doc-note err">${esc(tr("開けませんでした: {0}", { 0: e.message }))}</p>`); return; }
  if (!cur()) return;   // 閉じた・別の資料に移った
  const meta = esc(tr("更新 {0}", { 0: j.mtime || "" }));
  if (j.kind === "drawio") { mdocShell(path, mdocNote(tr("この形式はスマホでは開けません。PC の画面で開いてください。"))); return; }
  if (j.kind === "code") { mdocShell(path, `<pre class="m-doc-code"><code>${esc(j.text)}</code></pre>`, meta); return; }
  const html = minlineHtml(mdocLinks(DOMPurify.sanitize(marked.parse(cwLooseFence(j.text || ""), { gfm: true, breaks: false })), mdocDir(path)), mdocDir(path), true);   // 生成 UI・注記・タスクの札・パス（inline.js）
  const body = mdocShell(path, `<article class="m-doc-md">${html}</article>`, meta);
  if (hash) mdocJump(body, hash);
  mdocMermaid(body).then(() => { if (hash && cur()) mdocJump(body, hash); });
}
// 見出しへ飛ぶ（marked は id を付けないので、見出しの文字で探す）
function mdocJump(body, hash) {
  const key = (s) => String(s).trim().toLowerCase().replace(/\s+/g, "-");
  const h = body.querySelector(`[id="${CSS.escape(hash)}"]`) || [...body.querySelectorAll("h1,h2,h3,h4,h5,h6")].find((x) => key(x.textContent) === key(hash));
  h?.scrollIntoView({ block: "start" });
}
// Mermaid の図は、ある資料を開いたときだけ読み込む（大きいので）
let mermaidP = null;
function loadMermaid() {
  return mermaidP ||= new Promise((ok, ng) => {
    const s = document.createElement("script"); s.src = "vendor/mermaid.min.js";
    s.onload = () => { window.mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "default" }); ok(window.mermaid); };
    s.onerror = () => { mermaidP = null; ng(new Error("mermaid")); };
    document.head.appendChild(s);
  });
}
async function mdocMermaid(body) {
  const codes = [...(body?.querySelectorAll("pre > code.language-mermaid") || [])]; if (!codes.length) return;
  let mm; try { mm = await loadMermaid(); } catch { return; }
  for (const [k, c] of codes.entries()) {
    try {
      const { svg } = await mm.render(`m-mmd-${Date.now()}-${k}`, c.textContent);
      if (!c.isConnected) return;
      const d = document.createElement("div"); d.className = "m-doc-mermaid"; d.innerHTML = svg; c.parentElement.replaceWith(d);
    } catch { /* 書き方の誤りはコードのまま見せる */ }
  }
}

document.addEventListener("click", (e) => {
  if (!e.target.closest) return;
  const d = e.target.closest("[data-mdoc]"); if (d) { e.preventDefault(); openMDoc(d.dataset.mdoc, d.dataset.hash || ""); return; }
  if (e.target.closest("[data-mdoc-back]")) { MD.stack.pop(); const p = MD.stack.at(-1); if (p) openMDoc(p.path, p.hash, false); return; }
  const a = e.target.closest("[data-mdoc-anchor]"); if (a) { const body = a.closest(".m-doc-body"); if (body) mdocJump(body, a.dataset.mdocAnchor); }
});

// ================= 資料タブ（登録フォルダの資料の一覧と検索。押すと上のシートで読む） =================
// 一覧は /api/docs（フォルダごとに新しい順で MDOC_KEEP 件まで。rev が同じなら中身は来ない。PC が覚えている一覧をすぐ返し、古ければ PC が裏で作り直す）、
// 検索は /api/docs/search?meta=1（2文字以上。一覧に無い古い資料もタイトル・パス・本文で当たる）
const MDOC_PAGE = 40, MDOC_KEEP = 300;
const MDOC_BRIEF = ["path", "rel", "root", "library", "title", "mtime", "ts", "kind"];   // 控えは一覧に要るものだけ
const mdocBrief = (d) => Object.fromEntries(MDOC_BRIEF.filter((k) => k in d).map((k) => [k, d[k]]));
Object.assign(MD, { list: null, libs: [], rev: "", total: 0, lib: localStorage.getItem("m-doc-lib") || "", q: "", hits: null, hitDocs: [], more: 0, err: "", loading: false, at: 0 });
{ const c = mcache.get("docs"); if (c?.list && c.keep === MDOC_KEEP) Object.assign(MD, { list: c.list, libs: c.libs || [], rev: c.rev || "", total: c.total || 0 }); }   // 前回の控え（裏で取り直す）
async function loadMDocs(again = true) {
  if (MD.loading) return; MD.loading = true;
  try {
    const j = await api(`/api/docs?limit=${MDOC_KEEP}${MD.rev ? `&rev=${encodeURIComponent(MD.rev)}` : ""}`);
    MD.at = Date.now();
    if (j.stale && again) setTimeout(() => { MD.loading || loadMDocs(false); }, 5000);   // PC が作り直し終えたころにもう1回
    if (j.same || !j.docs) { MD.loading = false; return; }   // 変わっていなければ描き直さない
    Object.assign(MD, { list: j.docs.map(mdocBrief), libs: j.libraries || [], rev: j.rev, total: j.total || j.docs.length, err: "" });
    mcache.set("docs", { keep: MDOC_KEEP, rev: j.rev, total: MD.total, libs: MD.libs.map(({ id, name }) => ({ id, name })), list: MD.list });
  } catch (e) { MD.err = e.message; MD.list ||= []; }
  MD.loading = false;
  if (M.tab !== "docs") return;
  if (document.activeElement?.id === "m-doc-q" || $(".m-sheet-bg")) paintMDocList(); else render();   // フォルダの選び欄も出す（探している途中は一覧だけ）
}
function mdocShown() {
  const words = MD.q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (d) => words.every((w) => `${d.title} ${d.rel} ${d.root}`.toLowerCase().includes(w));
  const have = new Set((MD.list || []).map((d) => d.path)), extra = MD.hits ? MD.hitDocs.filter((d) => !have.has(d.path)) : [];   // 一覧に無い古い資料（検索で当たったもの）
  return [...(MD.list || []), ...extra].filter((d) => (!MD.lib || d.library === MD.lib) && (!words.length || hit(d) || MD.hits?.has(d.path)))
    .sort((a, b) => (b.ts || 0) - (a.ts || 0));
}
function mdocListHtml() {
  if (!MD.list) return `<div class="m-empty">${tr("読み込み中…")}</div>`;
  if (MD.err && !MD.list.length) return `<div class="m-empty">${esc(tr("読み込めませんでした: {0}", { 0: MD.err }))}</div>`;
  const xs = mdocShown(), n = MDOC_PAGE * (MD.more + 1);
  if (!xs.length) return `<div class="m-empty">${MD.q ? tr("当てはまる資料はありません") : tr("資料はありません")}</div>`;
  return xs.slice(0, n).map((d) => {
    const ext = ((d.path.match(/\.([^.]+)$/) || [])[1] || "FILE").slice(0, 4).toUpperCase(), dir = d.rel.split("/").slice(0, -1).join("/");
    const snip = MD.hits?.get(d.path);
    return `<button type="button" class="m-file m-doc-row" data-mdoc="${esc(d.path)}" title="${esc(d.path)}"><span class="m-file-ic">${esc(ext)}</span>
      <span class="m-file-t"><b>${esc(d.title || d.path.split("/").pop())}</b><small>${esc(MD.lib ? dir : [d.root, dir].filter(Boolean).join(" / "))}</small>${snip ? `<small class="m-doc-snip">${esc(snip)}</small>` : ""}</span>
      <span class="m-file-k">${esc(String(d.mtime || "").slice(5).replace("-", "/"))}</span></button>`;
  }).join("") + (xs.length > n ? `<button class="m-more" data-mdoc-more>${tr("残り {count}件を表示", { count: xs.length - n })}</button>`
    : !MD.q && MD.total > MD.list.length ? `<p class="m-doc-note">${esc(tr("新しい資料だけを出しています（全 {0}件）。古い資料は上の欄で探せます。", { 0: MD.total }))}</p>` : "");
}
const paintMDocList = () => { const el = $("#m-doc-list"); if (el) el.innerHTML = mdocListHtml(); };
const MDOC_FOLDER = '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
const mdocLibName = () => MD.libs.find((l) => l.id === MD.lib)?.name || tr("すべてのフォルダ");
function viewDocs() {
  if (!MD.at && !MD.loading) loadMDocs();   // 控えがあれば出したまま、開いて最初の1回は取り直す
  if (MD.lib && MD.libs.length && !MD.libs.some((l) => l.id === MD.lib)) MD.lib = "";   // 外したフォルダ
  const lib = MD.libs.length > 1 ? `<button type="button" class="m-chip${MD.lib ? " on" : ""}" data-mdoc-libs aria-haspopup="dialog" aria-label="${esc(tr("フォルダ: {0}", { 0: mdocLibName() }))}">${MDOC_FOLDER}<b>${esc(MD.lib ? mdocLibName() : tr("すべて"))}</b>${IC.down}</button>` : "";
  return `<div class="m-doc-top"><input class="m-input m-doc-q" id="m-doc-q" type="search" enterkeyhint="search" placeholder="${tr("資料を探す（本文も）")}" aria-label="${tr("資料を探す")}" value="${esc(MD.q)}">${lib}</div>
    <section class="m-panel m-doc-list" id="m-doc-list">${mdocListHtml()}</section>`;
}
// フォルダを選ぶシート（選んでいる行は薄く塗り、右にチェック）
function openMDocLibs() {
  const count = (id) => (MD.list || []).filter((d) => !id || d.library === id).length;
  const row = (id, name) => `<button type="button" class="m-opt${MD.lib === id ? " on" : ""}" data-mdoc-lib="${esc(id)}" aria-pressed="${MD.lib === id}">${MDOC_FOLDER}<b>${esc(name)}</b><small>${count(id)}</small>${MD.lib === id ? IC.check : ""}</button>`;
  openSheet(`<div class="m-sheet-head"><b>${tr("フォルダ")}</b><button class="m-icon" data-sheet-close aria-label="${tr("閉じる")}">${IC.x}</button></div>
    <div class="m-sheet-body m-opts">${row("", tr("すべてのフォルダ"))}${MD.libs.map((l) => row(l.id, l.name)).join("")}</div>`, tr("フォルダ"));
}
document.addEventListener("click", (e) => {
  if (!e.target.closest) return;
  if (e.target.closest("[data-mdoc-libs]")) { openMDocLibs(); return; }
  const o = e.target.closest("[data-mdoc-lib]"); if (!o) return;
  MD.lib = o.dataset.mdocLib; MD.more = 0; localStorage.setItem("m-doc-lib", MD.lib); closeSheet(); render();
});
let mdocSearchT = null;
document.addEventListener("input", (e) => {
  if (e.target.id !== "m-doc-q") return;
  MD.q = e.target.value; MD.more = 0; MD.hits = null; paintMDocList();
  clearTimeout(mdocSearchT); const q = MD.q.trim(); if (q.length < 2) return;
  mdocSearchT = setTimeout(async () => {
    try {
      const j = await api(`/api/docs/search?q=${encodeURIComponent(q)}&meta=1`); if (MD.q.trim() !== q) return;
      MD.hits = new Map((j.hits || []).map((h) => [h.path, h.snip || ""])); MD.hitDocs = (j.hits || []).filter((h) => h.doc).map((h) => h.doc); paintMDocList();
    }
    catch { /* 本文の検索ができなくても、タイトル・パスでは探せる */ }
  }, 300);
});
document.addEventListener("click", (e) => { if (e.target.closest?.("[data-mdoc-more]")) { MD.more++; paintMDocList(); } });
