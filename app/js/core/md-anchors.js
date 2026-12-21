/* Links to headings inside Markdown: [see below](#next-steps) in chat, the memo (editor and preview) and the phone.
 * The app uses the address hash for its screens, so "#…" must not change the address: the click scrolls to the
 * heading instead. The heading is found by GitHub-style slug (lowercase, punctuation removed, spaces to "-",
 * "-1" for a repeated heading), by the docs viewer's slug, by id or by its plain text, starting from the
 * message or note the link is in and widening outwards. Documents use their own anchors (docs.js) and stay as they are. */
"use strict";

const MDA_SCOPE = ".chat-md, .memo-body, .m-md, .m-msg, .toastui-editor-contents, .md-body";
const MDA_SKIP = ".md-fn-ref a, a.md-fn-back, a[data-anchor]";   // footnotes and documents jump by themselves

// GitHub's anchor for a heading text
const mdSlug = (text) => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "").replace(/\s/g, "-");
const mdaDocSlug = (text) => text.trim().toLowerCase().replace(/[^\w\u3040-\u30ff\u4e00-\u9fff\- ]/g, "").replace(/\s+/g, "-");
const mdaText = (h) => {   // the heading as written: hidden marks of the editor (==, {green}, …) are left out
  const c = h.cloneNode(true);
  c.querySelectorAll(".md-mark-delim, .md-math-src, .mdb-mark, button").forEach((x) => x.remove());
  return c.textContent.replace(/\s+/g, " ").trim();
};

// The heading in `root` that `hash` (without "#", maybe percent-encoded) points to
function mdaFind(root, hash) {
  let want = hash; try { want = decodeURIComponent(hash); } catch {}
  const w = want.trim().toLowerCase(); if (!w) return null;
  const seen = new Map();
  for (const h of root.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    if (!h.getClientRects().length) continue;   // hidden copies (the editor's unused Markdown preview, closed tabs)
    const text = mdaText(h), base = mdSlug(text), n = seen.get(base) || 0;
    seen.set(base, n + 1);
    const ids = [n ? `${base}-${n}` : base, mdaDocSlug(text), h.id.toLowerCase(), text.toLowerCase()];
    if (ids.includes(w) || ids.includes(mdSlug(want))) return h;
  }
  return null;
}

function mdaJump(e) {
  if (e.defaultPrevented || e.button > 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest?.("a[href^='#']");
  if (!a || a.matches(MDA_SKIP) || !a.closest(MDA_SCOPE)) return;
  const hash = a.getAttribute("href").slice(1);
  if (!hash || hash.startsWith("/") || /^recording(-heading)?:/.test(hash)) return;   // screens and recordings
  e.preventDefault(); e.stopPropagation();
  let target = null;
  for (let r = a.parentElement; r && !target; r = r.parentElement) target = mdaFind(r, hash);
  if (!target) { if (typeof toast === "function") toast(tr("見出し「{0}」が見つかりません", { 0: (() => { try { return decodeURIComponent(hash); } catch { return hash; } })() }), "err"); return; }
  target.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  // The same flash as footnotes, as an animation: the memo editor redraws its own nodes, so a class would not stay
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) target.animate([{ backgroundColor: "color-mix(in srgb, var(--accent) 18%, transparent)" }, { backgroundColor: "transparent" }], { duration: 1400, easing: "ease-out" });
}
// Capture: the chat and the editors have their own link handlers (open in a tab, edit the link)
document.addEventListener("click", mdaJump, true);

// The anchor that mdaFind finds for heading `h`: the docs viewer's id, or GitHub's slug with -1 for a repeat
function mdaSlugOf(h) {
  if (h.id && h.closest(".mdoc")) return h.id;   // documents jump by id (docs.js)
  const root = h.parentElement?.closest(MDA_SCOPE) || h.parentElement || document.body, base = mdSlug(mdaText(h));
  let n = 0;
  for (const x of root.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    if (x === h) break;
    if (x.getClientRects().length && mdSlug(mdaText(x)) === base) n++;
  }
  return n ? `${base}-${n}` : base;
}
// "[heading](#anchor)": paste it in the same chat or memo and it jumps there
const mdaLinkOf = (h) => `[${mdaText(h).replace(/([\[\]\\])/g, "\\$1")}](#${mdaSlugOf(h).replace(/[\s()<>]/g, encodeURIComponent)})`;   // readable: a slug has no spaces or brackets left

// Hover a heading (mouse only): a small link button appears just after its text and copies mdaLinkOf.
// One floating button for the whole page, so the editors' own heading nodes are never touched.
(() => {
  if (!matchMedia("(pointer: fine)").matches) return;
  let btn = null, cur = null, hideT = 0;
  const make = () => {
    btn = document.createElement("button");
    btn.type = "button"; btn.className = "mda-copy"; btn.hidden = true;
    btn.setAttribute("aria-label", tr("見出しへのリンクをコピー")); btn.title = tr("見出しへのリンクをコピー");
    btn.innerHTML = typeof I !== "undefined" && I.link ? I.link : "#";
    btn.addEventListener("mousedown", (e) => e.preventDefault());   // keep the editor's cursor
    btn.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      if (cur?.isConnected && typeof copyText === "function") copyText(mdaLinkOf(cur), tr("見出しへのリンクをコピーしました"));
    });
    btn.addEventListener("pointerleave", () => hide());
    btn.addEventListener("pointerenter", () => clearTimeout(hideT));
    document.body.append(btn);
  };
  const hide = (now) => { clearTimeout(hideT); hideT = setTimeout(() => { if (btn) btn.hidden = true; cur = null; }, now ? 0 : 250); };
  const show = (h) => {
    if (!btn) make();
    clearTimeout(hideT); cur = h;
    const r = document.createRange(); r.selectNodeContents(h);
    const rs = [...r.getClientRects()], last = rs[rs.length - 1] || h.getBoundingClientRect(), box = h.getBoundingClientRect();
    btn.hidden = false;
    btn.style.left = Math.min(last.right + 6, box.right - 4, innerWidth - 30) + "px";
    btn.style.top = (last.top + last.height / 2 - 12) + "px";
  };
  document.addEventListener("pointerover", (e) => {
    if (e.pointerType !== "mouse" || e.target === btn || btn?.contains(e.target)) return;
    const h = e.target.closest?.("h1, h2, h3, h4, h5, h6");
    if (h && h.closest(MDA_SCOPE) && !h.closest("[contenteditable='false'] .mdb-panel-head")) show(h);
    else if (cur && !cur.contains(e.target)) hide();
  });
  document.addEventListener("scroll", () => { if (btn && !btn.hidden) hide(true); }, true);
})();
