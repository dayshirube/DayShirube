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
