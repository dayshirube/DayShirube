/* DayShirube — search across the chapters of the user guide (#/guide, guide.js).
 * Reads the same Markdown as the chapters, one entry per heading, and opens the section that was picked. */
"use strict";

const GUIDE_FIND = { q: "", index: {}, loading: {}, go: null };   // index and loading: one per language folder

// Same length as the input, so positions found in it also fit the original text
const guideNorm = (s) => s.toLowerCase().replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
  .replace(/　/g, " ").replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).toLowerCase();

function guideEntries(chapter, name, md) {
  const box = document.createElement("template");
  box.innerHTML = `<div>${DOMPurify.sanitize(marked.parse(md.replace(/```scene\n[\s\S]*?\n```/g, ""), { gfm: true, breaks: false }))}</div>`;
  const root = box.content.firstElementChild, out = [];
  root.querySelectorAll("li, p, td, th, summary").forEach((x) => x.append(" "));   // keep words of neighbouring cells apart
  let section = "", now = { chapter, name, title: root.querySelector("h1")?.textContent || name, section: "", sub: "", text: "" };
  const push = () => { now.text = now.text.replace(/\s+/g, " ").trim(); if (now.text || now.section) out.push({ ...now, nTitle: guideNorm(now.title), nText: guideNorm(now.text) }); };
  for (const n of root.children) {
    if (n.tagName === "H1") continue;
    if (/^H[23]$/.test(n.tagName)) {
      push();
      if (n.tagName === "H2") section = n.textContent;
      now = { chapter, name, title: n.textContent, section, sub: n.tagName === "H3" ? n.textContent : "", text: "" };
    } else now.text += " " + n.textContent;
  }
  push();
  return out;
}

async function guideIndex() {
  const dir = guideDir();
  if (GUIDE_FIND.index[dir]) return GUIDE_FIND.index[dir];
  GUIDE_FIND.loading[dir] ||= Promise.all(GUIDE_CHAPTERS.map(async ([c, name]) => {
    const at = `${dir}${c}.md`;
    if (typeof GUIDE.text[at] !== "string") {
      try { const r = await fetch(at); if (r.ok) GUIDE.text[at] = await r.text(); } catch { /* the chapter itself reports this */ }
    }
    return typeof GUIDE.text[at] === "string" ? guideEntries(c, name, GUIDE.text[at]) : null;
  })).then((all) => {
    const found = all.filter(Boolean).flat();
    if (all.every(Boolean)) GUIDE_FIND.index[dir] = found; else GUIDE_FIND.loading[dir] = null;   // try the missing ones again next time
    return found;
  });
  return GUIDE_FIND.loading[dir];
}

// Small words say nothing about the topic; a plural also finds the singular.
const GUIDE_SMALL = new Set("a an the to of in on at by for and or is are was be it my me i do does did can how what when where why which who with from this that not".split(" "));
const guideWords = (terms) => terms.map((t) => t.replace(/[^\w-]/g, "")).filter((t) => t.length > 1 && !GUIDE_SMALL.has(t)).map((t) => (t.length > 4 ? t.replace(/(ing|ed|s)$/, "") : t));

// Every word must appear. When nothing matches, fall back to sections sharing most two-letter pieces
// (Japanese, written without spaces) or most words (English) of the query.
function guideMatch(entries, q) {
  const terms = guideNorm(q).split(/\s+/).filter(Boolean);
  if (!terms.length) return { terms, near: false, hits: [] };
  const rank = (list) => list.filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 20).map((x) => x.e);
  const count = (s, t) => Math.min(5, s.split(t).length - 1);
  const hits = rank(entries.map((e) => ({ e, score: terms.every((t) => e.nTitle.includes(t) || e.nText.includes(t))
    ? terms.reduce((n, t) => n + (e.nTitle.includes(t) ? 20 : 0) + count(e.nText, t), 0) : 0 })));
  if (hits.length) return { terms, near: false, hits };
  const latin = /^[\x20-\x7e]+$/.test(terms.join(" "));
  const whole = terms.join(""), bits = [...new Set(latin ? guideWords(terms) : Array.from({ length: Math.max(0, whole.length - 1) }, (_, i) => whole.slice(i, i + 2)))];
  if (bits.length < (latin ? 1 : 2)) return { terms, near: false, hits };
  const near = rank(entries.map((e) => {
    const inTitle = bits.filter((b) => e.nTitle.includes(b)).length, all = bits.filter((b) => e.nTitle.includes(b) || e.nText.includes(b)).length;
    return { e, score: all / bits.length >= 0.5 ? all + inTitle * 2 : 0 };
  })).slice(0, 5);
  return { terms: bits, near: true, hits: near };
}

function guideMark(text, terms) {
  const n = guideNorm(text), on = new Array(text.length).fill(false);
  for (const t of terms) for (let i = n.indexOf(t); i >= 0; i = n.indexOf(t, i + t.length)) on.fill(true, i, i + t.length);
  let html = "";
  for (let i = 0; i < text.length;) { let j = i; while (j < text.length && on[j] === on[i]) j++; const s = esc(text.slice(i, j)); html += on[i] ? `<mark>${s}</mark>` : s; i = j; }
  return html;
}

function guideSnippet(e, terms) {
  const first = Math.min(...terms.map((t) => e.nText.indexOf(t)).filter((i) => i >= 0), Infinity);
  const from = first === Infinity || first < 24 ? 0 : first - 18, len = uiLanguage === "ja" ? 110 : 180;
  return (from ? "…" : "") + guideMark(e.text.slice(from, from + len), terms) + (e.text.length > from + len ? "…" : "");
}

const guideSearchHtml = () => `<label class="panel guide-search">${I.search}<input id="guideSearch" type="search" value="${esc(GUIDE_FIND.q)}" placeholder="${tr("使い方を検索")}" aria-label="${tr("使い方を検索")}" autocomplete="off" enterkeyhint="search"></label>`;

async function guideFindPaint(el) {
  const box = el.querySelector("[data-guide-found]"), body = el.querySelector("[data-guide-body]"), q = GUIDE_FIND.q.trim();
  box.hidden = !q; body.hidden = !!q;
  if (!q) { box.replaceChildren(); return; }
  const entries = await guideIndex();
  if (!box.isConnected || GUIDE_FIND.q.trim() !== q) return;   // a newer search is on its way
  const { hits, terms, near } = guideMatch(entries, q);
  const line = !hits.length ? tr("「{0}」は見つかりませんでした", { 0: q }) : near ? tr("「{0}」に近い内容です", { 0: q }) : tr("{0}件見つかりました", { 0: hits.length });
  box.innerHTML = `<div class="gf-head"><span role="status">${esc(line)}</span><button type="button" class="btn sm" data-guide-ask>${I.spark}${tr("AI に聞く")}</button></div>
    <div class="gf-list">${hits.map((e, i) => `<button type="button" class="gf-hit" data-guide-hit="${i}"><span class="gf-where">${esc(tr(e.name))}${e.sub && e.section ? ` › ${esc(e.section)}` : ""}</span><b>${guideMark(e.title, terms)}</b><span class="gf-text">${guideSnippet(e, terms)}</span></button>`).join("")}</div>`;
  box.querySelectorAll("[data-guide-hit]").forEach((b) => b.addEventListener("click", () => guideGo(hits[b.dataset.guideHit], terms)));
  box.querySelector("[data-guide-ask]").addEventListener("click", () => screenChat.open({ draft: tr("DayShirube の使い方で「{0}」について教えて", { 0: q }), focus: true }));
}

function guideGo(e, terms) {
  GUIDE_FIND.q = ""; GUIDE_FIND.go = { ...e, terms };
  const hash = `#/guide?c=${e.chapter}`;
  if (location.hash === hash) render(false); else location.hash = hash;
}

// Opens the folds around the picked section and brings it into view
function guideArrive(el) {
  const go = GUIDE_FIND.go, body = el.querySelector("[data-guide-body]");
  if (!go || body?.dataset.guideBody !== go.chapter || !body.querySelector("h1")) return;
  GUIDE_FIND.go = null;
  const heads = [...body.querySelectorAll("h1, h2, h3")], at = go.section ? heads.findIndex((h) => h.tagName === "H2" && h.textContent === go.section) : 0;
  const head = go.sub ? heads.slice(Math.max(0, at)).find((h) => h.tagName === "H3" && h.textContent === go.sub) : heads[at];
  if (!head) return;
  const sec = head.closest(".guide-sec");
  const show = (d) => { d.open = true; GUIDE_SCENES.open[d.dataset.guideFold] = true; };
  for (let d = sec; d; d = d.parentElement.closest("details")) show(d);
  const scope = sec ? [sec] : (() => { const all = []; for (let n = head.nextElementSibling; n && !/^H[1-3]$/.test(n.tagName); n = n.nextElementSibling) all.push(n); return all; })();
  scope.flatMap((x) => [...(x.matches(".guide-more") ? [x] : []), ...x.querySelectorAll(".guide-more")])
    .filter((d) => { const t = guideNorm(d.querySelector(".guide-fold-body").textContent); return go.terms.some((w) => t.includes(w)); }).forEach(show);
  const spot = head.closest("summary") || head;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    spot.scrollIntoView({ block: "start", behavior: "instant" });
    spot.classList.add("guide-arrived");
    if (spot.matches("summary")) spot.focus({ preventScroll: true });
  }));
}

function guideSearchAfter(el) {
  const input = el.querySelector("#guideSearch"), hits = () => [...el.querySelectorAll("[data-guide-hit]")];
  if (!input) return;
  const clear = () => { GUIDE_FIND.q = input.value = ""; guideFindPaint(el); input.focus(); };
  // The router may put the focused field back after a repaint, so listeners go on the stable wrapper.
  const side = el.querySelector(".guide-side"), box = el.querySelector("[data-guide-found]");
  side.addEventListener("input", (e) => { if (e.target.id === "guideSearch") { GUIDE_FIND.q = e.target.value; guideFindPaint(el); } });
  side.addEventListener("click", (e) => { if (e.target.closest("[data-guide-chapter]") && GUIDE_FIND.q) { GUIDE_FIND.q = ""; render(false); } });
  side.addEventListener("keydown", (e) => {
    if (e.target.id !== "guideSearch" || e.isComposing) return;
    if (e.key === "Escape" && GUIDE_FIND.q) { e.preventDefault(); e.stopPropagation(); clear(); }
    else if (e.key === "ArrowDown" && hits().length) { e.preventDefault(); e.stopPropagation(); hits()[0].focus(); }
    else if (e.key === "Enter") { e.preventDefault(); hits()[0]?.click(); }
  });
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); clear(); return; }
    const d = { ArrowDown: 1, ArrowUp: -1 }[e.key], i = hits().indexOf(e.target);
    if (!d || i < 0) return;
    e.preventDefault(); e.stopPropagation();
    (hits()[i + d] || (d < 0 ? el.querySelector("#guideSearch") : e.target)).focus();
  });
  guideFindPaint(el);
  guideArrive(el);
}
