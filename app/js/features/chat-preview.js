/* Bridge — チャットのコードのプレビュー
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= チャットの返事に出てきたコードを、できるだけその場でプレビューする =================
// Mermaid → 図 ／ HTML → 切り離した枠で表示 ／ SVG → 画像 ／ Markdown → 整えた表示 ／ CSV・TSV → 表。
// 「プレビュー ／ コード」で切り替え。コピーはどのコードにも。チャットは返事の途中で何度も描き直すので、
// 図は中身ごとに覚えておいて（キャッシュ）、描き直しでちらつかないようにする。
const CPV = { mm: new Map(), drawing: new Map(), tab: new Map(), seen: new Set(), seq: 0, busy: false, again: false };
const CPV_KINDS = { diagram: "構成図", mermaid: "図", html: "HTML", svg: "SVG", markdown: "Markdown", md: "Markdown", csv: "表", tsv: "表", map: "地図", compare: "比較", timeline: "流れ", stats: "数字", refs: "文献", gallery: "画像", widget: "画面" };
const CPV_SHOT = new Set(["compare", "timeline", "stats", "refs", "map"]);
const cpvKey = (lang, src) => lang + ":" + src.length + ":" + src.slice(0, 80) + src.slice(-80);
function cpvTable(src, sep) {
  const rows = src.trim().split(/\r?\n/).slice(0, 200).map((l) => l.split(sep).map((c) => c.replace(/^"(.*)"$/, "$1")));
  if (!rows.length) return "";
  return `<div class="cpv-table"><table><thead><tr>${rows[0].map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${rows.slice(1).map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
// Repaints of a streaming reply ask for the same diagram many times, so share the one being drawn
function cpvMermaid(src) {
  const k = cpvKey("mermaid", src);
  if (!CPV.drawing.has(k)) CPV.drawing.set(k, cpvMermaidDraw(src).finally(() => CPV.drawing.delete(k)));
  return CPV.drawing.get(k);
}
async function cpvMermaidDraw(src) {
  const k = cpvKey("mermaid", src); if (CPV.mm.has(k)) return CPV.mm.get(k);
  const m = await loadMermaid();
  const dark = (document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
  const cfg = { startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "default", fontFamily: getComputedStyle(document.body).fontFamily, htmlLabels: true, flowchart: { htmlLabels: true, padding: 12 } };
  await document.fonts?.ready;
  // 画面外の「舞台」（本文と同じ文字の設定）で描いて測る。文字が箱からはみ出したら、SVG の文字で描き直す（資料の mermaidDraw と同じ考え方）
  const stage = document.createElement("div"); stage.className = "md-body chat-md mm-stage"; document.body.appendChild(stage);
  const draw = async (plain) => {
    const id = "cpv-mm-" + ++CPV.seq;
    m.initialize(plain ? { ...cfg, htmlLabels: false, flowchart: { htmlLabels: false, padding: 12, wrappingWidth: 420 } } : cfg);
    try { const svg = (await m.render(id, plain ? mmPlainSrc(src) : src, stage)).svg; stage.innerHTML = svg; return svg; }
    finally { const tmp = document.getElementById("d" + id); if (tmp?.parentNode) tmp.parentNode.removeChild(tmp); }   // 描くときの作業用の要素（失敗すると残る）を片付ける
  };
  const over = () => [...stage.querySelectorAll("foreignObject")].some((f) => { const c = f.firstElementChild; return c && (c.scrollWidth > +f.getAttribute("width") + 2 || c.scrollHeight > +f.getAttribute("height") + 2); });
  let out;
  try { let svg = await draw(false); if (over()) svg = await draw(true); out = { svg }; }
  catch (e) { out = { err: String(e?.message || e).split("\n")[0].slice(0, 160) }; }
  finally { stage.remove(); }
  CPV.mm.set(k, out); return out;
}
function cpvPreview(lang, src) {
  if (lang === "html") return `<iframe class="cpv-frame" sandbox="allow-scripts allow-forms allow-modals" referrerpolicy="no-referrer" srcdoc="${esc(src)}" title="${tr("HTML のプレビュー")}"></iframe>`;
  if (lang === "svg") return `<div class="cpv-svg"><img alt="${tr("SVG のプレビュー")}" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(src)}"></div>`;
  if (lang === "markdown" || lang === "md") return `<div class="cpv-md md-body">${mdHtml(src)}</div>`;
  if (lang === "csv") return cpvTable(src, ",");
  if (lang === "tsv") return cpvTable(src, "\t");
  if (lang === "map" && typeof cmapHtml === "function") return cmapHtml(src);   // 地図（chat-map.js）
  if (typeof cwHtml === "function" && CW_KINDS[lang]) return cwHtml(lang, src);   // 生成 UI（chat-widgets.js）
  return "";
}
// again: only code already turned into a preview before. Repaints call this at once (cpvRestore), so the preview
// does not fall back to plain code until the delayed pass below and move the log up and down.
async function cpvEnhance(root = document, again = false) {
  const pres = [...root.querySelectorAll(".chat-md pre:not([data-cpv])")];
  for (const pre of pres) {
    const code = pre.querySelector("code"); if (!code) { pre.dataset.cpv = "1"; continue; }
    const lang = ((code.className.match(/language-([\w-]+)/) || [])[1] || "").toLowerCase();
    const src = code.textContent.replace(/\n$/, "");
    const live = !!pre.closest(".chat-msg")?.querySelector(".chat-typing") || !!pre.closest(".chat-msg.live");
    // A finished block is drawn while the rest of the reply is still arriving. Frames and maps would restart on every
    // streamed chunk, so those wait for the end of the reply.
    const writing = live && pre.hasAttribute("data-writing"), wait = writing || (live && (lang === "widget" || lang === "map"));
    if (live && lang === "html") {
      pre.dataset.cpv = "1";
      pre.textContent = tr("返事が終わったら表示します");
      continue;
    }
    const steady = (live && !writing) || (CPV_KINDS[lang] && (live || root.matches?.(".chat-msg.ai")));
    if (again && !steady && !CPV.seen.has(cpvKey(lang, src))) continue;
    if (!writing) CPV.seen.add(cpvKey(lang, src));
    pre.dataset.cpv = "1";
    // 図は「画像コピー」と「コードコピー」を並べる（貼り付け先によって欲しいほうが違う）
    let copy = `${lang === "mermaid" ? `<button type="button" class="cpv-btn" data-cpv-img aria-label="${tr("画像をコピー")}" title="${tr("画像としてコピー（Teams・メール・Confluence などに貼り付け）")}">${I.image}</button>` : ""}${lang === "mermaid" ? `<button type="button" class="cpv-btn" data-copy="${esc(src)}" data-copy-msg="${tr("コードをコピーしました")}" aria-label="${tr("コードをコピー")}" title="${tr("コードをコピー")}">${I.copy}</button>` : `<button type="button" class="cpv-btn cpv-copy" data-copy="${esc(src)}" data-copy-msg="${tr("コードをコピーしました")}" aria-label="${tr("コードをコピー")}" data-tip="${tr("コードをコピー")}">${I.copy}</button>`}`;
    const kind = lang === "diagram" ? tr(CPV_KINDS[lang]) : CPV_KINDS[lang];
    const key = cpvKey(lang, src), tab = CPV.tab.get(key) || "preview";
    // 比較・流れ・数字・地図は、プレビューでは見えている部品を画像に、コードではコードをコピー（タブで入れ替える）
    if (CPV_SHOT.has(lang)) copy = `<button type="button" class="cpv-btn" data-cpv-shot data-cpv-for="preview" ${tab === "code" ? "hidden" : ""} aria-label="${tr("画像をコピー")}" title="${tr("画像としてコピー（Teams・メール・Confluence などに貼り付け）")}">${I.image}</button><button type="button" class="cpv-btn" data-cpv-for="code" ${tab === "code" ? "" : "hidden"} data-copy="${esc(src)}" data-copy-msg="${tr("コードをコピーしました")}" aria-label="${tr("コードをコピー")}" title="${tr("コードをコピー")}">${I.copy}</button>`;
    const wrap = document.createElement("div"); wrap.className = "cpv";
    pre.replaceWith(wrap); wrap.appendChild(pre);
    if (!kind) {
      if (typeof cshMount === "function" && cshIs(lang)) { cshMount(wrap, pre, lang, src); continue; }   // bash ⇄ PowerShell ⇄ cmd (chat-shell.js)
      pre.insertAdjacentHTML("beforebegin", `<div class="cpv-bar solo">${lang ? `<span class="cpv-lang">${esc(lang)}</span>` : ""}${copy}</div>`);
      continue;
    }
    wrap.dataset.cpvKey = key;
    const pending = writing && (lang === "svg" || (["csv", "tsv"].includes(lang) && !src.trim()));
    pre.insertAdjacentHTML("beforebegin", `<div class="cpv-bar"><span class="cpv-lang">${esc(kind)}</span>${segBar("data-cpv-tab", [["preview", tr("プレビュー")], ["code", tr("コード")]], tab, { label: tr("表示"), cls: "cpv-seg" })}<span class="memo-spacer"></span>${lang === "mermaid" ? `<button type="button" class="cpv-btn" data-cpv-zoom title="${tr("図を拡大")}" aria-label="${tr("図を拡大")}">${I.expand}</button>` : ""}${lang === "map" ? `<button type="button" class="cpv-btn" data-cmap-big aria-label="${tr("大きく")}" title="${tr("大きく")}">${I.expand}</button>` : ""}${copy}</div>
      <div class="cpv-view" ${tab === "code" ? "hidden" : ""}>${lang === "mermaid" ? `<div class="cpv-mm"><span class="sub">${tr("図を描いています…")}</span></div>` : pending ? tr("返信を作成中…") : cpvPreview(lang, src)}</div>`);
    pre.hidden = tab !== "code";
    if (lang === "csv" || lang === "tsv") chatReveal.tables(wrap);
    if (lang === "map") { const box = wrap.querySelector(".cmap-box"); if (box) { if (live) box.innerHTML = `<span class="sub">${tr("返事が終わったら地図にします")}</span>`; else if (tab !== "code") cmapDraw(box); } }
    if (typeof cwMount === "function" && CW_KINDS[lang]) cwMount(wrap, lang, src, wait);
    if (lang === "mermaid") {
      const box = wrap.querySelector(".cpv-mm");
      const cached = CPV.mm.get(key);
      if (cached) box.innerHTML = cached.svg || `<div class="cpv-err">${tr("{0}図にできませんでした（{1}）。「コード」で中身を見られます", { 0: I.alert, 1: esc(cached.err) })}</div>`;
      else if (!writing) cpvMermaid(src).then((r) => { if (!box.isConnected) return; box.innerHTML = r.svg || `<div class="cpv-err">${tr("{0}図にできませんでした（{1}）。「コード」で中身を見られます", { 0: I.alert, 1: esc(r.err) })}</div>`; });
    }
  }
}
const cpvRestore = (root) => { cpvEnhance(root, true).catch((e) => console.error("preview restore failed", e)); };
// 図を PNG にしてクリップボードへ（資料の「画像としてコピー」と同じ変換。明るい配色・白い背景）
async function cpvCopyImage(btn) {
  const src = btn.closest(".cpv")?.querySelector("pre code")?.textContent.replace(/\n$/, ""); if (!src) return;
  if (btn.closest(".chat-msg.live")) { toast(tr("返事が終わってからコピーできます"), "warn"); return; }
  try {
    // Safari などは、クリックの直後に ClipboardItem を渡さないと拒否するので、PNG は Promise のまま渡す
    const blob = mermaidExportSvg(src).then((svg) => svgToPng(svg)).then((p) => p.blob);
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    toast(tr("図を画像としてコピーしました"));
  } catch (e) { toast(tr("画像にできませんでした: {error}", { error: e?.message || e }), "err"); }
}
// 比較・流れ・数字の部品（chat-widgets.js の cwToPng）と地図（chat-map.js の cmapClipPng。一覧も入れる）を PNG にしてクリップボードへ
async function cpvCopyShot(btn) {
  if (btn.closest(".chat-msg.live")) { toast(tr("返事が終わってからコピーできます"), "warn"); return; }
  const map = btn.closest(".cpv")?.querySelector(".cpv-view .cmap-box");
  if (map) {
    if (!map.cmap) { toast(tr("地図がまだありません"), "warn"); return; }
    try {
      const png = cmapClipPng(map).then((r) => { if (!r) throw new Error(tr("地図がまだありません")); return r.blob; });
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      toast(tr("地図を画像としてコピーしました"));
    } catch (e) { toast(tr("画像にできませんでした: {error}", { error: e?.message || e }), "err"); }
    return;
  }
  const box = btn.closest(".cpv")?.querySelector(".cpv-view .cw");
  if (!box?.querySelector(".cw-compare,.cw-timeline,.cw-stats")) { toast(tr("部品がまだありません"), "warn"); return; }
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": cwToPng(box) })]);
    toast(tr("画像としてコピーしました"));
  } catch (e) { toast(tr("画像にできませんでした: {error}", { error: e?.message || e }), "err"); }
}
// 描き直しのたびに、新しく出たコードだけをプレビューにする（少しまとめてから）
let cpvT;
new MutationObserver(() => { clearTimeout(cpvT); cpvT = setTimeout(() => { if (document.querySelector(".chat-md pre:not([data-cpv])")) cpvEnhance(); }, 120); })
  .observe(document.getElementById("view") || document.body, { childList: true, subtree: true });
document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  const t = e.target.closest("[data-cpv-tab]");
  if (t) { const w = t.closest(".cpv"); const tab = t.dataset.cpvTab; CPV.tab.set(w.dataset.cpvKey, tab);
    w.querySelector(".cpv-view").hidden = tab === "code"; w.querySelector("pre").hidden = tab !== "code";
    segSelect(w, "data-cpv-tab", tab);
    w.querySelectorAll(".cpv-bar [data-cpv-for]").forEach((b) => { b.hidden = b.dataset.cpvFor !== tab; });
    const box = tab === "preview" && w.querySelector(".cmap-box"); if (box && !w.closest(".chat-msg.live")) { if (box.cmap) box.cmap.invalidateSize(); else cmapDraw(box); }
    return; }
  const ci = e.target.closest("[data-cpv-img]"); if (ci) { cpvCopyImage(ci); return; }
  const cs = e.target.closest("[data-cpv-shot]"); if (cs) { cpvCopyShot(cs); return; }
  const z = e.target.closest("[data-cpv-zoom]"); if (z) { const svg = z.closest(".cpv")?.querySelector(".cpv-mm svg"); if (svg) zoomDiagram(svg); else toast(tr("図がまだありません"), "warn"); return; }
  const svg = e.target.closest(".cpv-mm svg"); if (svg) zoomDiagram(svg);
});
