/* Bridge — スマホの画面のチャットの返事に出てくる画像・選択肢・図（m.html。chat.js・doc.js の後、mobile.js の前に読み込む）
 * PC の画面の chat-content.js（画像）・chat-choices.js（選択肢）・chat-preview.js（コードのプレビュー）の小さい版。
 *   - 返事の中の画像（![](/絶対パス.png)）は /api/raw?chat=1 で読む（ワークスペースの .bridge 直下の画像も出る）。押すと拡大
 *   - ツールが返した画像（スクリーンショットなど）・自分が貼った画像（履歴）も小さく並べる
 *   - ```choices はボタンに（押すとその文を送る。答えたあとは押せない）
 *   - ```mermaid は図、```svg は画像、```csv・```tsv は表、```html は切り離した枠で見せる */
"use strict";

const MCH = { ver: 0, mm: new Map(), busy: false };
const mchatImg = (path) => `api/raw?chat=1&path=${encodeURIComponent(path)}`;   // m.html からの相対（外からの入口の下でも動く）
function mchatImgSrc(src, cwd) {
  if (/^https?:\/\//i.test(src) || /^data:image\/(png|jpeg|gif|webp);base64,/i.test(src)) return src;
  const f = mdocLocal(src, cwd);
  return f && MDOC_IMG.test(f.path) ? mchatImg(f.path) : null;
}
function mchatTable(src, sep) {
  const rows = src.trim().split(/\r?\n/).slice(0, 200).map((l) => l.split(sep).map((c) => c.replace(/^"(.*)"$/, "$1")));
  return rows.length ? `<table><thead><tr>${rows[0].map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${rows.slice(1).map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>` : "";
}
function mchatChoices(text) {
  const opts = [], ask = [];
  for (const line of text.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const m = line.match(/^(?:[-*・]|\d+[.)])\s*(.+)$/);
    if (m) opts.push(m[1].trim()); else if (!opts.length) ask.push(line);
  }
  if (!opts.length && ask.length >= 2) { const head = /[?？]$/.test(ask[0]) ? ask.shift() : ""; return { ask: head, opts: ask }; }
  return { ask: ask.join(" "), opts };
}

// 返事の HTML（marked → DOMPurify の後）を整える。done = 返事を出し終えた（流している途中は図にせず、選択肢も押せない）
function mchatHtml(html, cwd, done, writing = false) {
  html = minlineHtml(html, cwd, done, true, writing);   // 生成 UI・注記・タスクの札・パス（inline.js）。比較の「これにする」も
  if (!/<(?:a|img|video|pre|input|table)[\s>]/.test(html) && !(done && /<\/(?:ul|ol)>\s*$/.test(html))) return html;
  const t = document.createElement("template"); t.innerHTML = html;
  if (done) chatPlainChoices(t.content);
  chatChecklists(t.content);
  chatOffersDom(t.content, done, true);
  mCards.decorate(t.content, done);   // delegate, taskreview, map … (chat-cards.js)
  chatMediaLinks(t.content, (src) => mdocLocal(src, cwd), done);
  t.content.querySelectorAll("img[src]").forEach((im) => {
    const src = mchatImgSrc(im.getAttribute("src"), cwd);
    if (src) {
      im.src = src; im.loading = "lazy"; im.referrerPolicy = "no-referrer"; im.classList.add("m-zoomable");
      if (im.closest("a")) im.dataset.chatImage = "";
    } else im.remove();
  });
  t.content.querySelectorAll("pre > code").forEach((code) => {
    const lang = ((code.className.match(/language-([\w-]+)/) || [])[1] || "").toLowerCase(), src = code.textContent.replace(/\n$/, ""), pre = code.parentElement;
    const box = document.createElement("div");
    if (lang === "html" && !done) {
      box.className = "m-pv";
      box.textContent = tr("返事が終わったら表示します");
    } else if (pre.hasAttribute("data-writing") && (["svg", "mermaid"].includes(lang) || (["csv", "tsv"].includes(lang) && !src.trim()))) {
      box.className = "m-pv";
      box.textContent = tr("返信を作成中…");
    } else if (lang === "choices") {
      const { ask, opts } = mchatChoices(src); if (!opts.length) return;
      box.className = "m-choices";
      box.innerHTML = `${ask ? `<p>${esc(ask)}</p>` : ""}${opts.map((o) => `<button type="button" class="m-choice" data-hint="${esc(o)}" ${done ? "" : "disabled"}>${esc(o)}</button>`).join("")}`;
    } else if (lang === "secret") {   // the vault opens on the PC only
      let name; try { name = JSON.parse(src).name; } catch { return; }
      if (typeof name !== "string") return;
      box.className = "m-choices"; box.innerHTML = `<p>${esc(tr("🔒{0} の入力欄は、PC の画面に出ます。", { 0: name.slice(0, 60) }))}</p>`;
    } else if (lang === "svg") {
      box.className = "m-pv"; box.innerHTML = `<img class="m-zoomable" alt="${tr("SVG のプレビュー")}" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(src)}">`;
    } else if (lang === "csv" || lang === "tsv") {
      box.className = "m-pv m-pv-table"; box.innerHTML = mchatTable(src, lang === "csv" ? "," : "\t");
    } else if (lang === "html" && done) {
      box.className = "m-pv"; box.innerHTML = `<iframe class="m-pv-frame" sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="${esc(src)}" title="${tr("HTML のプレビュー")}"></iframe>`;
    } else if (lang === "mermaid" && (done || !pre.hasAttribute("data-writing"))) {
      const r = MCH.mm.get(src);
      if (r?.err) return;   // Keep the original code available on error.
      box.className = "m-pv m-pv-mm";
      if (!r) {
        box.textContent = tr("図を描いています…");
        MCH.mm.set(src, null);
        mchatMermaid();
      } else box.innerHTML = r.svg;
    } else return;
    pre.replaceWith(box);
  });
  chatReveal.tables(t.content);
  return mdocLinks(t.innerHTML, cwd);
}
// まだ描いていない Mermaid を順に描き、描けたら返事を描き直す
async function mchatMermaid() {
  if (MCH.busy) return; MCH.busy = true;
  try {
    const mm = await loadMermaid();
    for (const [src, r] of MCH.mm) {
      if (r) continue;
      try { MCH.mm.set(src, { svg: (await mm.render(`m-cmm-${Date.now()}`, src)).svg }); }
      catch (e) { MCH.mm.set(src, { err: String(e?.message || e) }); }
    }
  } catch { for (const [src, r] of MCH.mm) if (!r) MCH.mm.set(src, { err: "load" }); }
  MCH.busy = false; MCH.ver++;
  if (M.tab === "chat") { const end = nearEnd(); paintLog(); if (end) scrollEnd(); }
}
// ツールが返した画像（スクリーンショットなど）
const mchatToolImages = (paths) => `<div class="m-msg-imgs tool">${paths.map((p, k) => `<button data-zoom="${esc(mchatImg(p))}" aria-label="${tr("画像 {0} を拡大", { 0: k + 1 })}"><img src="${esc(mchatImg(p))}" alt="" loading="lazy"></button>`).join("")}</div>`;

document.addEventListener("click", (e) => {
  const linked = chatLinkedImage(e);
  if (linked) { e.preventDefault(); e.stopPropagation(); zoom(linked.src, linked.alt); return; }
  const im = e.target.closest?.(".m-msg img.m-zoomable"); if (im && !im.closest("a, button")) zoom(im.src, im.alt);
}, true);
// 読めなかった画像は、壊れた絵の代わりに一言にする
document.addEventListener("error", (e) => {
  const im = e.target;
  if (!(im instanceof HTMLImageElement) || !im.closest("#m-chat-log")) return;
  const n = document.createElement("span"); n.className = "m-img-err"; n.textContent = tr("画像を読み込めませんでした");
  (im.closest("button") || im).replaceWith(n);
}, true);
