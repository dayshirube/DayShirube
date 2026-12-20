/* DayShirube — 使い方（#/guide）。使う人向けの説明書。
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。
 * The text lives in app/guide/<ja|en>/<chapter>.md (this file only lays it out). Japanese is the original;
 * every other display language reads the English one. Change both together with the screen they describe.
 * 上の切り替え（使い方 ／ パックを作る）は router.js の NAV_SUBS。「パックを作る」は公式の hello パックの画面。 */
"use strict";

const GUIDE_CHAPTERS = [["start", "はじめに"], ["screens", "画面"], ["ai", "AI に頼む"], ["mobile", "スマホ"], ["packs", "パック"], ["help", "困ったとき"]];
const GUIDE = { text: {}, loading: {} };   // keyed by path, so both languages can stay loaded

const guideDir = () => `guide/${uiLanguage === "ja" ? "ja" : "en"}/`;
const guidePath = (c) => `${guideDir()}${c}.md`;

function guideChapter() {
  const c = new URLSearchParams(location.hash.split("?")[1] || "").get("c");
  return GUIDE_CHAPTERS.some(([k]) => k === c) ? c : "start";
}

async function guideLoad(c) {
  const at = guidePath(c);
  if (Object.hasOwn(GUIDE.text, at) || GUIDE.loading[at]) return;
  GUIDE.loading[at] = true;
  try { const r = await fetch(at); GUIDE.text[at] = r.ok ? await r.text() : null; }
  catch { GUIDE.text[at] = null; }
  GUIDE.loading[at] = false;
  if (route() === "guide") render(false);
}

function viewGuide() {
  const cur = guideChapter(), text = GUIDE.text[guidePath(cur)];
  const nav = `<nav class="panel guide-nav" role="tablist" aria-label="${tr("章")}">${GUIDE_CHAPTERS.map(([k, name], i) =>
    `<a href="#/guide?c=${k}" data-guide-chapter="${k}" role="tab"${k === cur ? ' class="on" aria-selected="true"' : ""}><span class="guide-n">${i + 1}</span>${esc(tr(name))}</a>`).join("")}</nav>`;
  let body;
  if (text === undefined) { guideLoad(cur); body = loadingShape("doc"); }
  else if (text === null) body = `<div class="sub">${SERVED ? tr("この章を読み込めませんでした") : tr("使い方は python3 tools/tasks.py serve 経由（http://localhost:8765）で読めます。")}</div>`;
  else body = guideShape(DOMPurify.sanitize(marked.parse(text.replace(/\]\(images\//g, `](${guideDir()}images/`), { gfm: true, breaks: false })), cur);   // photo paths are relative to the chapter (images/…); scenes and folds: guide-scenes.js
  const i = GUIDE_CHAPTERS.findIndex(([k]) => k === cur), next = GUIDE_CHAPTERS[i + 1];
  const foot = next ? `<a class="btn guide-next" href="#/guide?c=${next[0]}">${tr("次へ: {0}", { 0: esc(tr(next[1])) })}</a>` : "";
  const hidden = D.ui?.nav_hidden?.includes("guide");
  const visibility = SERVED ? `<button type="button" class="btn sm" data-guide-visibility="${hidden ? "show" : "hide"}">${tr(hidden ? "サイドバーに戻す" : "サイドバーから外す")}</button>` : "";
  return `<div class="page-head guide-head reveal"><div><h1>${tr("使い方")}</h1><div class="sub">${tr("DayShirube の使い方。分からないことは、チャットで AI に聞くこともできます")}</div></div><div class="head-tools">${subSeg("guide")}${visibility}</div></div>
    <div class="guide reveal"><div class="guide-side">${guideSearchHtml()}${nav}</div><section class="panel guide-found" data-guide-found hidden></section><article class="panel md-body guide-body" data-guide-body="${cur}">${body}${foot}</article></div>`;
}

// 本文の外へのリンクは別のタブで開く。画面の中のリンク（#/…）はそのまま移る。
// 写真（app/guide/<ja|en>/images/）は下に説明の文を添える。撮り直しは tests/guide-shots.browser.cjs
function guideAfter({ el }) {
  const visibility = el.querySelector("[data-guide-visibility]");
  visibility?.addEventListener("click", async () => {
    visibility.disabled = true;
    try {
      await setNavItemVisible("guide", visibility.dataset.guideVisibility === "show");
      if (route() === "guide") {
        render(false);
        document.querySelector("[data-guide-visibility]")?.focus({ preventScroll: true });
      }
    } catch (ex) {
      visibility.disabled = false;
      toast(tr("保存できませんでした: {error}", { error: ex.message }), "err");
    }
  });
  el.querySelectorAll(".guide-body a[href]").forEach((a) => {
    if (/^https?:/i.test(a.getAttribute("href"))) { a.target = "_blank"; a.rel = "noopener"; }
  });
  el.querySelectorAll(".guide-body img[src]").forEach((im) => {
    if (im.closest("figure, .guide-scene")) return;
    const f = document.createElement("figure"), b = document.createElement("button");
    f.className = "guide-shot"; b.type = "button"; b.title = tr("拡大して見る");
    im.replaceWith(f); b.append(im); f.append(b);
    b.addEventListener("click", () => zoomImage(im));
    if (im.alt) f.insertAdjacentHTML("beforeend", `<figcaption>${esc(im.alt)}</figcaption>`);
  });
  guideFoldsAfter(el);
  guideScenesAfter(el);
  guideSearchAfter(el);
}
