/* DayShirube — ノートの章を「レッスン」として読む画面（学習パック）。
 * 章は Markdown のまま。サーバー（packs/learning/lesson.py）が、見出しの名前から役割を読み取った形を返す:
 *   問い・数字で・ひとことで・本文の節（文・図・動く図解・試算・立体）・現場では・よくある誤解 ／ 右の欄: 地図の中の位置・確認問題・ことば・次に学ぶなら
 * 図・動く図解・試算などの部品は、本体の見せる部品（/pack-blocks.js。トレンドなどのパックと共通）で描く。
 * 開くのは notebook.js の章のカード（data-nbl-open）。「資料として開く」で、今までの資料のビューア（編集・書き出し）に行ける。
 * 全体を (() => { … })() で包み、notebook.js が使うもの（NBL・viewLesson）だけ window に出す。訳・エスケープ・知らせは部品（DSUI）を通す。 */
(() => {
"use strict";
const { t: tr, esc } = DSUI;

const NBL = { path: sessionStorage.getItem("focus-nb-lesson") || null, data: null, loading: null, answers: {}, blocks: [] };

function nblLoadParts() {   // 見せる部品（JS・CSS）は、章を開いたときに1度だけ読む
  NBL.parts ||= new Promise((ok, ng) => {
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "pack-blocks.css"; document.head.append(css);
    if (window.PackBlocks) return ok();
    const js = document.createElement("script"); js.src = "pack-blocks.js"; js.onload = ok; js.onerror = () => ng(Error(tr("部品を読めませんでした"))); document.head.append(js);
  });
  return NBL.parts;
}
async function nblOpen(path) {
  NBL.path = path; NBL.data = null;
  try { sessionStorage.setItem("focus-nb-lesson", path); } catch {}
  if (route() !== "notebook") location.hash = "#/notebook"; else render(false);
  scrollTo({ top: 0 });
  await nblLoad();
}
async function nblLoad() {
  const path = NBL.path;
  if (!path || NBL.loading?.path === path) return;
  const request = NBL.loading = { path };
  try {
    const [d] = await Promise.all([api("/api/learning/lesson?path=" + encodeURIComponent(path)), nblLoadParts(), typeof nbLoadPage === "function" ? nbLoadPage(path) : null]);
    if (NBL.loading !== request) return;
    NBL.data = d;
    const x = nbPageOf(path);
    if (x) NB.subject = x.s.subject;
  } catch {   // 読めないときは資料ビューアで開く
    if (NBL.loading !== request) return;
    nblClose();
    DSUI.toast(tr("レッスンの画面を開けなかったので、資料として開きます"), { kind: "warn" });
    DSUI.openDoc(path);
    return;
  }
  NBL.loading = null;
  if (route() === "notebook") render(false);
}
function nblClose() {
  NBL.path = null; NBL.data = null; NBL.loading = null;
  try { sessionStorage.removeItem("focus-nb-lesson"); } catch {}
  render(false); scrollTo({ top: 0 });
}

// 章の文（Markdown）を HTML に。図のファイル（SVG）は、色のクラスだけ残して安全な形にする
// 日本語では「**…（補足）**では」のように、かっこで終わる太字が太字にならないので、先に太字へ直す（コードの中は触らない）
const nblBold = (t) => String(t || "").split(/(```[\s\S]*?```|`[^`\n]*`)/).map((seg, i) => (i % 2 ? seg : seg.replace(/\*\*(?=\S)([^*\n]+?)(?<=\S)\*\*/g, "<strong>$1</strong>"))).join("");
const nblMd = (text) => DOMPurify.sanitize(marked.parse(nblBold(text), { gfm: true, breaks: false }), { ADD_ATTR: ["target"] });
const nblInline = (text) => DOMPurify.sanitize(marked.parseInline(nblBold(text), { gfm: true }));
const nblSvg = (svg) => DOMPurify.sanitize(String(svg || ""), { USE_PROFILES: { svg: true, svgFilters: true }, FORBID_TAGS: ["style", "script", "foreignObject", "a", "image"], ADD_ATTR: ["data-steps"] });
const NBL_LV = { 0: "未", 1: "なんとなく", 2: "説明できる", 3: "教えられる" };

function viewLesson() {
  const d = NBL.data, path = NBL.path, x = typeof nbPageOf === "function" ? nbPageOf(path) : null;
  const back = `<button type="button" class="btn sm" data-nbl-close>${I.left}${tr("ノート")}</button>`;
  if (!d || !window.PackBlocks) {
    nblLoad();
    return `<div class="nbl"><div class="nbl-bar">${back}</div><div class="empty">${tr("読み込み中…")}</div></div>`;
  }
  const pages = x?.pages || [], at = x ? x.i : 0, ans = (NBL.answers[path] ||= {});
  const pb = (NBL.blocks = []), ctx = { base: "" };
  const part = (b) => { pb.push(b); return PackBlocks.one(b, ctx, pb.length - 1); };
  const block = (b) => b.type === "md" ? `<div class="md-body nbl-md">${nblMd(b.text)}</div>`
    : b.type === "error" ? `<div class="readonly-note">${I.alert}<span>${esc(b.text)}</span></div>`
    : b.type === "steps" || b.type === "svg" ? part({ ...b, svg: nblSvg(b.svg) })
    : part(b);
  const lv = x?.c.topics?.[0]?.level, meta = d.meta || {};
  const kicker = [meta["分野"], lv != null ? tr("理解度: {0}", { 0: tr(NBL_LV[lv] || "未") }) : meta["理解度"] ? tr("理解度: {0}", { 0: meta["理解度"] }) : "", meta["最終更新"] ? tr("更新 {0}", { 0: meta["最終更新"] }) : "",
    pages.length > 1 ? tr("{0} / {1} ページ", { 0: at + 1, 1: pages.length }) : ""].filter(Boolean);
  const tabs = pages.length > 1 ? `<div class="nbl-tabs" role="group" aria-label="${tr("章のページ")}">${pages.map((p, k) =>
    `<button type="button" class="${k === at ? "on" : ""}" data-nbl-open="${esc(p.path)}" title="${esc(nbPageTitle(p, k))}"${k === at ? ' aria-current="page"' : ""}>${k + 1}</button>`).join("")}</div>` : "";

  // 右の欄
  const rail = [];
  if (d.where) rail.push(`<section class="nbl-card"><h3>${tr("地図の中の位置")}</h3><div class="md-body nbl-md nbl-where">${nblMd(d.where)}</div></section>`);
  d.quiz.forEach((q, i) => {
    if (q.choices.length) return rail.push(`<section class="nbl-card" data-nbl-q="${i}">${part({ type: "quiz", kind: tr("確認問題"), q: q.q, choices: q.choices, answer: q.answer, explain: q.explain, nblQ: i })}</section>`);
    rail.push(`<section class="nbl-card nbl-open" data-nbl-q="${i}"><div class="pb-fig-h"><span class="pb-kind">${tr("確認問題")}</span><small>${tr("自分の言葉で答えてから開く")}</small></div>
      <p class="pb-quiz-q">${nblInline(q.q)}</p>${ans[i] != null ? `<div class="md-body nbl-md nbl-ans">${nblMd(q.explain)}</div>` : `<button type="button" class="btn sm" data-nbl-show="${i}">${tr("答えを見る")}</button>`}</section>`);
  });
  if (d.terms.length) rail.push(`<section class="nbl-card"><h3>${tr("ことば")}</h3><dl class="nbl-terms">${d.terms.map((t) => `<dt>${esc(t.term)}</dt><dd>${nblInline(t.text)}</dd>`).join("")}</dl></section>`);
  if (d.next.length) rail.push(`<section class="nbl-card"><h3>${tr("次に学ぶなら")}<small>${tr("押すと AI と学べます")}</small></h3><div class="nbl-chips">${d.next.map((n) => { const label = n.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
    return `<button type="button" class="nbl-chip" data-nbl-next="${esc(label)}">${esc(label)}</button>`; }).join("")}</div></section>`);
  const c = x?.c;
  if (c || d.history.length) rail.push(`<section class="nbl-card"><h3>${tr("学んだ日・復習")}</h3>
      ${c ? `<p class="nbl-sub">${[c.reviews ? tr("復習 {0}回", { 0: c.reviews }) : tr("復習はまだ"), c.next ? tr("次の復習 {0}", { 0: nbDate(c.next) }) : ""].filter(Boolean).join(" · ")}</p>` : ""}
      ${d.history.length ? `<ul class="nbl-history">${d.history.map((h) => `<li>${esc(h)}</li>`).join("")}</ul>` : ""}</section>`);

  const prev = pages[at - 1], next = pages[at + 1];
  return `<div class="nbl" data-nbl="${esc(path)}">
    <div class="nbl-bar">${back}<span class="nbl-crumb">${esc([x?.s.title || meta["科目"], pages.length > 1 ? x.c.title : ""].filter(Boolean).join(" › "))}</span>${tabs}<span class="nbl-space"></span>
      <button type="button" class="btn sm" data-doc="${esc(path)}" title="${tr("編集・書き出しは、資料のビューアで")}">${I.edit}${tr("資料として開く")}</button>
      ${c ? `<button type="button" class="btn sm primary" data-nb-chapter="${esc(c.rel)}">${I.users}${tr("続きを学ぶ")}</button>` : ""}</div>
    <div class="nbl-body">
      <article class="nbl-main">
        <div class="nbl-kicker"><span class="nbl-tag">${tr(pages.length > 1 && at ? "ページ" : "章")}</span>${kicker.map((k) => `<span>${esc(k)}</span>`).join("")}</div>
        <h1>${esc(d.title)}</h1>
        ${d.question ? `<p class="nbl-q"><b>${tr("問い")}</b>${esc(d.question)}</p>` : ""}
        ${d.kpis.length ? part({ type: "kpis", items: d.kpis }) : ""}
        ${d.lead ? `<div class="pb-callout src nbl-lead"><b>${tr("ひとことで")}</b><div class="md-body nbl-md">${nblMd(d.lead)}</div></div>` : ""}
        ${d.intro?.length ? `<div class="nbl-sec">${d.intro.map(block).join("")}</div>` : ""}
        ${d.sections.map((s) => `<section class="nbl-sec"><h2>${esc(s.title)}</h2>${s.blocks.map(block).join("")}</section>`).join("")}
        ${d.field ? `<div class="pb-callout me"><b>${tr("現場では")}</b><div class="md-body nbl-md">${nblMd(d.field)}</div></div>` : ""}
        ${d.traps.length ? `<section class="nbl-sec"><h2>${tr("よくある誤解・落とし穴")}</h2><div class="pb-cards">${d.traps.map((t) => `<div class="pb-card">${t.title ? `<b>${esc(t.title)}</b>` : ""}<span class="md-body nbl-md">${nblMd(t.text)}</span></div>`).join("")}</div></section>` : ""}
        <footer class="nbl-foot">${prev ? `<button type="button" class="btn" data-nbl-open="${esc(prev.path)}">${I.left}${esc(nbPageTitle(prev, at - 1))}</button>` : ""}<span class="nbl-space"></span>
          ${next ? `<button type="button" class="btn" data-nbl-open="${esc(next.path)}">${esc(nbPageTitle(next, at + 1))}${I.right}</button>` : c ? `<button type="button" class="btn" data-nbl-page-add>${I.plus}${tr("次のページを AI と")}</button>` : ""}</footer>
      </article>
      <aside class="nbl-rail">${rail.join("")}</aside>
    </div></div>`;
}

// 描いたあとの動き: 部品（動く図解・試算・立体・選ぶ問題）、文の中のリンク・画像・Mermaid
async function nblMount(root) {
  const path = root.dataset.nbl, ans = (NBL.answers[path] ||= {});
  root.dataset.mounted = "1";
  PackBlocks.mount(root, NBL.blocks, { base: "", quiz: { get: (n) => ans[NBL.blocks[n]?.nblQ], set: (picked, ok, n) => { ans[NBL.blocks[n]?.nblQ] = picked; } } });
  root.querySelectorAll(".nbl-md a[href]").forEach((a) => {
    const href = a.getAttribute("href");
    if (/^https?:/i.test(href)) { a.target = "_blank"; a.rel = "noopener"; return; }
    if (href.startsWith("#")) return;
    const full = href.startsWith("/") ? href.split("#")[0] : resolveRel(path, href.split("#")[0]); if (!full) return;
    a.removeAttribute("href"); a.classList.add("md-doclink");
    if (nbPageOf(full)) a.dataset.nblOpen = full; else a.dataset.doc = full;
  });
  root.querySelectorAll(".nbl-md img[src]").forEach((im) => { const src = im.getAttribute("src"); if (/^(https?:|data:|\/api\/)/i.test(src)) return;
    const full = resolveRel(path, src); if (full) im.src = "/api/raw?path=" + encodeURIComponent(full); im.loading = "lazy"; });
  const mm = [...root.querySelectorAll(".nbl-md pre > code.language-mermaid")];
  if (!mm.length) return;
  try {
    const m = await loadMermaid(); await document.fonts?.ready;
    const dark = (document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
    DOCS.mmCfg = { startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "default", fontFamily: getComputedStyle(document.body).fontFamily, htmlLabels: true, flowchart: { htmlLabels: true, padding: 12 } };
    m.initialize(DOCS.mmCfg);
    const nodes = mm.filter(c => c.isConnected).map(code => {
      const el = document.createElement("div");
      el.className = "mermaid";
      mmSources.set(el, code.textContent);
      code.parentElement.replaceWith(el);
      return el;
    });
    await mermaidDraw(m, nodes);
  } catch { mm.forEach((c) => c.parentElement?.classList.add("mermaid-err")); }
}
// 画面は本体が描き直すので、レッスンが置かれたら動きを付ける
new MutationObserver(() => { const root = document.querySelector(".nbl[data-nbl]:not([data-mounted])"); if (root && window.PackBlocks) nblMount(root); })
  .observe(document.getElementById("view") || document.body, { childList: true, subtree: true });

document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return; const el = e.target;
  const op = el.closest("[data-nbl-open]"); if (op) { e.preventDefault(); if (typeof closeDrawer === "function" && typeof drawer !== "undefined" && drawer.classList.contains("open")) closeDrawer(); nblOpen(op.dataset.nblOpen); return; }
  if (el.closest("[data-nbl-close]")) { nblClose(); return; }
  const sh = el.closest("[data-nbl-show]");   // 答えは、その場に出す（画面を描き直すと、再生中の図解が止まるため）
  if (sh) { const i = sh.dataset.nblShow; (NBL.answers[NBL.path] ||= {})[i] = "shown";
    sh.outerHTML = `<div class="md-body nbl-md nbl-ans">${nblMd(NBL.data.quiz[i]?.explain)}</div>`; return; }
  const nx = el.closest("[data-nbl-next]"); if (nx) { const x = nbPageOf(NBL.path); nbChat("ask", x?.s || nbSubject(), nx.dataset.nblNext); return; }
  if (el.closest("[data-nbl-page-add]")) { const x = nbPageOf(NBL.path); if (x) nbChat("page", x.s, x.c); return; }
  const ref = el.closest(".nbl [data-ref]"); if (ref) { e.preventDefault(); window.open(ref.dataset.ref, "_blank", "noopener"); }
});
// ← → でページをめくる（文字の入力中・部品の操作中は効かない）
document.addEventListener("keydown", (e) => {
  if (!["ArrowLeft", "ArrowRight"].includes(e.key) || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || route() !== "notebook" || !NBL.data) return;
  if (typeof drawer !== "undefined" && drawer.classList.contains("open")) return;
  if (e.target.closest?.("input,textarea,select,[contenteditable],.pb-player,.pb-slides,.pb-3d")) return;
  const x = nbPageOf(NBL.path), p = x?.pages[x.i + (e.key === "ArrowRight" ? 1 : -1)]; if (p) { e.preventDefault(); nblOpen(p.path); }
});

Object.assign(window, { NBL, viewLesson });
})();
