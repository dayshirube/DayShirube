/* DayShirube — the textbook section of the notebook (learning pack).
 * A few chapters stay as cards. Once there are more, the section shows a couple of cards to read now and one shelf per map area, with search and filters.
 * notebook.js calls nbShelfHtml; the map calls nbShelfPickArea through data-nb-area. Everything else stays in this closure. */
(() => {
"use strict";
const { t: tr, esc } = DSUI;

const CARDS_ONLY = 4;    // up to this many chapters, cards alone are enough
const OPEN_ALL = 12;     // up to this many chapters, every shelf starts open
const SHELF_ROWS = 6;    // rows shown before "n more"
const LEVELS = ["未", "なんとなく", "説明できる", "教えられる"];
const S = { subject: null, q: "", filter: "all", area: null, full: new Set(), rows: new Set() };

const chapterLevel = (c) => +c.topics[0]?.level || 0;
const chapterArea = (c) => c.topics[0]?.area || "";
const levelTag = (lv) => `<span class="nb-lvtag lv${lv}">${tr(LEVELS[lv])}</span>`;
const norm = (s) => String(s || "").normalize("NFKC").toLowerCase();
const foldKey = (s) => `focus-nb-shelves:${s.subject}`;
function savedFolds(s) {
  try { return JSON.parse(localStorage.getItem(foldKey(s))) || {}; } catch { return {}; }
}
const dueSet = () => new Set((NB.data?.due || []).map((d) => d.rel));

function sync(s) {
  if (S.subject === s.subject) return;
  Object.assign(S, { subject: s.subject, q: "", filter: "all", area: null });
  S.full.clear(); S.rows.clear();
}

// ---- Cards ----
function cardHtml(c, i, pages) {
  const areas = [...new Set(c.topics.map((t) => t.area))];
  return `<article class="nb-card reveal" style="--i:${i + 3}">
      <button class="nb-card-main" data-nbl-open="${esc(c.path)}"><div class="nb-card-meta">${areas.map((a) => `<span>${esc(a)}</span>`).join("")}${c.topics[0] ? levelTag(chapterLevel(c)) : ""}</div>
        <h3>${esc(c.title)}</h3>${c.summary ? `<p>${esc(c.summary)}</p>` : ""}</button>
      ${pages ? pagesHtml(c) : ""}
      <div class="nb-card-foot"><span class="sub">${datesHtml(c)}</span><button type="button" class="icon-btn" data-nb-chapter="${esc(c.rel)}" aria-label="${esc(tr("続きを学ぶ"))}" title="${esc(tr("この章の続き・隣の話題を AI と学ぶ"))}">${I.users}</button></div></article>`;
}
const datesHtml = (c) => `${c.created ? tr("{0} 作成", { 0: esc(nbDate(c.created)) }) : ""}${c.reviews ? tr(" · 復習 {0}回", { 0: c.reviews }) : ""}${c.next ? tr(" · 次の復習 {0}", { 0: esc(nbDate(c.next)) }) : ""}`;
const pagesHtml = (c) => c.pages?.length > 1 ? `<ol class="nb-card-pages" role="list" aria-label="${tr("章のページ")}">${c.pages.map((p, i) => `<li><button type="button" data-nbl-open="${esc(p.path)}">${esc(nbPageTitle(p, i))}</button></li>`).join("")}</ol>` : "";

// Chapters due for review first, then the latest ones. Two or four cards, so the grid has no hole.
function readNow(s, due) {
  const late = s.chapters.filter((c) => due.has(c.rel)).sort((a, b) => String(a.next).localeCompare(String(b.next)));
  const n = late.length > 2 ? 4 : 2;
  return [...late, ...s.chapters.filter((c) => !due.has(c.rel))].slice(0, n);
}

// ---- Shelves ----
const FILTERS = {
  all: { label: "すべて", test: () => true },
  due: { label: "復習どき", test: (c, due) => due.has(c.rel) },
  lv0: { label: "未", test: (c) => chapterLevel(c) === 0 },
  lv1: { label: "なんとなく", test: (c) => chapterLevel(c) === 1 },
  ok: { label: "説明できる", test: (c) => chapterLevel(c) >= 2 },
};
const haystack = (c) => norm([c.title, c.summary, ...(c.pages || []).map((p) => p.title), ...c.topics.flatMap((t) => [t.area, t.topic])].join("\n"));
// The fold button carries hidden text, not aria-label: a tooltip would cover the summary it opens
function rowHtml(c, i, due, words) {
  const open = S.rows.has(c.rel), id = `nb-row-${i}`;
  // A word found only in a page title leads to that page
  const hits = words.length && !words.every((w) => norm(c.title).includes(w))
    ? (c.pages || []).map((p, k) => ({ p, k })).filter(({ p, k }) => k && words.some((w) => norm(p.title).includes(w))) : [];
  return `<li class="nb-row${open ? " open" : ""}">
    <div class="nb-row-line"><button type="button" class="nb-row-fold" data-nb-row="${esc(c.rel)}" aria-expanded="${open}" aria-controls="${id}">${I.right}<span class="nb-hid">${esc(tr("{0} の説明とページ", { 0: c.title }))}</span></button>
      <button type="button" class="nb-row-main" data-nbl-open="${esc(c.path)}"><b>${esc(c.title)}</b><span class="nb-row-meta">${c.topics[0] ? levelTag(chapterLevel(c)) : ""}${c.next ? `<small class="${due.has(c.rel) ? "due" : ""}">${tr("復習 {0}", { 0: esc(nbDate(c.next)) })}</small>` : ""}</span></button></div>
    ${!open && hits.length ? `<div class="nb-row-hits">${hits.map(({ p, k }) => `<button type="button" data-nbl-open="${esc(p.path)}">${esc(nbPageTitle(p, k))}</button>`).join("")}</div>` : ""}
    <div class="nb-row-more" id="${id}" ${open ? "" : "hidden"}>${open ? `${c.summary ? `<p>${esc(c.summary)}</p>` : ""}${pagesHtml(c)}<div class="nb-row-foot"><span class="sub">${datesHtml(c)}</span><button type="button" class="btn sm" data-nb-chapter="${esc(c.rel)}">${I.users}${tr("続きを学ぶ")}</button></div>` : ""}</div></li>`;
}
function bodyHtml(s) {
  const due = dueSet(), words = norm(S.q).split(/\s+/).filter(Boolean);
  const narrowed = words.length > 0 || S.filter !== "all" || S.area !== null;
  const list = s.chapters.filter((c) => FILTERS[S.filter].test(c, due) && (S.area === null || chapterArea(c) === S.area)
    && (!words.length || words.every((w) => haystack(c).includes(w))));
  const order = [...new Set([...s.areas.map((a) => a.title), ...s.chapters.map(chapterArea)])].filter((a) => a !== "").concat("");
  const folds = savedFolds(s), latest = chapterArea(s.chapters[0]);
  let n = 0;
  const shelves = order.map((area, k) => {
    const mine = list.filter((c) => chapterArea(c) === area); if (!mine.length) return "";
    // Due chapters lead their shelf, so the row limit never hides them
    const late = mine.filter((c) => due.has(c.rel)), all = [...late, ...mine.filter((c) => !due.has(c.rel))], dueN = late.length;
    const usual = folds[area] ?? (s.chapters.length <= OPEN_ALL || area === latest);
    // A shelf that is open only because of due chapters shows just those
    const dueOnly = folds[area] === undefined && !usual && dueN > 0;
    const open = narrowed || usual || dueOnly;
    const rows = narrowed || S.full.has(area) ? all : (dueOnly ? late : all).slice(0, SHELF_ROWS);
    const id = `nb-shelf-${k}`;
    const head = `<span class="nb-shelf-n">${esc(area || tr("その他"))}</span><small>${tr("{0}章", { 0: all.length })}</small>${dueN && S.filter !== "due" ? `<small class="due">${tr("復習どき {0}", { 0: dueN })}</small>` : ""}`;
    return `<section class="nb-shelf${open ? " open" : ""}"><h3>${narrowed ? `<span class="nb-shelf-h">${head}</span>`
      : `<button type="button" class="nb-shelf-h" data-nb-shelf="${esc(area)}" aria-expanded="${open}" aria-controls="${id}">${I.right}${head}</button>`}</h3>
      <div id="${id}" ${open ? "" : "hidden"}>${open ? `<ul class="nb-rows" role="list">${rows.map((c) => rowHtml(c, n++, due, words)).join("")}</ul>${all.length > rows.length ? `<button type="button" class="nb-shelf-all" data-nb-shelf-all="${esc(area)}">${tr("ほか {0}章", { 0: all.length - rows.length })}</button>` : ""}` : ""}</div></section>`;
  }).join("");
  const cards = narrowed ? "" : `<h3 class="nb-now-h">${tr("いま読む")}</h3><div class="nb-cards nb-now">${readNow(s, due).map((c, i) => cardHtml(c, i, false)).join("")}</div>`;
  const count = narrowed ? `<div class="nb-found"><span role="status">${tr("{0}章が見つかりました", { 0: list.length })}</span><button type="button" class="btn sm" data-nb-shelf-clear>${tr("絞り込みを外す")}</button></div>` : "";
  return `${cards}${count}${shelves ? `<div class="panel nb-shelves">${shelves}</div>` : ""}`;
}
function chipsHtml(s) {
  const due = dueSet();
  const chips = Object.entries(FILTERS).map(([k, f]) => ({ k, f, n: s.chapters.filter((c) => f.test(c, due)).length }))
    .filter((x) => x.k === "all" || x.n || x.k === S.filter)
    .map((x) => DSUI.chip({ label: tr(x.f.label), count: x.n, data: { nbFilter: x.k } }, x.k === S.filter));
  if (S.area !== null) chips.push(DSUI.chip({ label: `${S.area} ×`, data: { nbArea: S.area } }, true));
  return chips.join("");
}
function nbShelfHtml(s) {
  sync(s);
  if (s.chapters.length <= CARDS_ONLY) return `<div class="nb-cards">${s.chapters.map((c, i) => cardHtml(c, i, true)).join("")}</div>`;
  return `<div class="nb-find"><label class="nb-search">${I.search}<input type="search" id="nbFind" value="${esc(S.q)}" placeholder="${esc(tr("章・ページを探す"))}" aria-label="${esc(tr("章・ページを探す"))}" autocomplete="off"></label>
      <div class="ds-chips nb-filters" role="group" aria-label="${esc(tr("章を絞り込む"))}">${chipsHtml(s)}</div></div>
    <div class="nb-shelf-body">${bodyHtml(s)}</div>`;
}
const nbShelfArea = (s) => { sync(s); return S.area; };
const hasChapters = (s, area) => s.chapters.length > CARDS_ONLY && s.chapters.some((c) => chapterArea(c) === area);

// Repaint only this section, so typing in the search box is never interrupted
function paint() {
  const s = nbSubject(), body = document.querySelector(".nb-shelf-body"); if (!s || !body) return;
  const active = document.activeElement, data = active && body.contains(active) ? { ...active.dataset } : null;
  body.innerHTML = bodyHtml(s);
  body.querySelectorAll(".reveal").forEach((el) => el.classList.remove("reveal"));
  document.querySelector(".nb-filters").innerHTML = chipsHtml(s);
  document.querySelectorAll(".nb-map [data-nb-area]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.nbArea === S.area)));
  if (data) for (const [k, v] of Object.entries(data)) {
    const same = [...body.querySelectorAll("button")].find((b) => b.dataset[k] === v); if (same) { same.focus({ preventScroll: true }); break; }
  }
}
document.addEventListener("input", (e) => { if (e.target.id === "nbFind") { S.q = e.target.value; paint(); } });
document.addEventListener("keydown", (e) => {
  if (e.target.id !== "nbFind" || e.key !== "Escape" || e.isComposing || !S.q) return;
  e.preventDefault(); e.stopPropagation(); e.target.value = S.q = ""; paint();
});
document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  const el = e.target.closest("[data-nb-filter],[data-nb-area],[data-nb-shelf],[data-nb-shelf-all],[data-nb-shelf-clear],[data-nb-row]"); if (!el) return;
  const d = el.dataset, s = nbSubject(); if (!s) return;
  if (d.nbFilter !== undefined) { S.filter = d.nbFilter; paint(); document.querySelector(`[data-nb-filter="${S.filter}"]`)?.focus({ preventScroll: true }); }
  else if (d.nbArea !== undefined) {
    S.area = S.area === d.nbArea ? null : d.nbArea; paint();
    const book = document.querySelector(".nb-book"), top = book?.getBoundingClientRect().top;
    if (S.area !== null && (top < 0 || top > innerHeight * .6)) book.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  } else if (d.nbShelf !== undefined) {
    const folds = savedFolds(s); folds[d.nbShelf] = el.getAttribute("aria-expanded") !== "true";
    try { localStorage.setItem(foldKey(s), JSON.stringify(folds)); } catch {}
    paint();
  } else if (d.nbShelfAll !== undefined) { S.full.add(d.nbShelfAll); paint(); }
  else if (d.nbShelfClear !== undefined) {
    Object.assign(S, { q: "", filter: "all", area: null });
    const input = document.querySelector("#nbFind"); if (input) { input.value = ""; input.focus({ preventScroll: true }); }
    paint();
  } else { if (!S.rows.delete(d.nbRow)) S.rows.add(d.nbRow); paint(); }
});

Object.assign(window, { nbShelfHtml, nbShelfArea, nbShelfHas: hasChapters });
})();
