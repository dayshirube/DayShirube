/* A table of contents for long chat replies (PC and phone).
 * A finished AI reply with 3 or more headings (h1–h3) and enough text gets a folded "目次" at its top.
 * Opening it lists the headings (the same list as [TOC] in memos, md-blocks.js); pressing one scrolls there.
 * The reply's text is not changed: copy and read-aloud work from the Markdown, not from this list.
 * Replies are repainted often, so a MutationObserver adds the list again; it remembers which ones were open. */
"use strict";

const CTOC = { open: new Set(), t: 0 };
const CTOC_MIN_HEADS = 3, CTOC_MIN_CHARS = 1000;
// A reply still streaming (PC: .live or the typing dots; phone: the caret) gets no list yet
const ctocLive = (box) => !!box.closest(".chat-msg.live") || !!box.querySelector(".chat-typing, .m-caret");

function ctocAdd(box) {
  if (box.querySelector(":scope > .chat-toc") || ctocLive(box)) return;
  const hs = [...box.querySelectorAll("h1, h2, h3")].filter((h) => !h.closest("pre, .cw, .cpv, details, .chat-toc, blockquote"));
  if (hs.length < CTOC_MIN_HEADS || box.textContent.length < CTOC_MIN_CHARS) return;
  const key = hs.map((h) => h.textContent.trim()).join("\n");
  const d = document.createElement("details");
  d.className = "chat-toc"; d.open = CTOC.open.has(key);
  const s = document.createElement("summary");
  s.textContent = tr("目次（{0}）", { 0: hs.length });
  const nav = mdbTocEl(hs.map((h) => ({ level: +h.tagName[1], text: h.textContent.trim(), el: h })));
  nav.querySelector(":scope > b")?.remove();   // the summary already says 目次
  nav.removeAttribute("contenteditable");
  nav.addEventListener("click", (e) => {   // the same flash as a heading link (md-anchors.js)
    const b = e.target.closest("[data-mdb-toc]"); if (!b) return;
    const h = hs[+b.dataset.mdbToc];
    if (h && !matchMedia("(prefers-reduced-motion: reduce)").matches) h.animate([{ backgroundColor: "color-mix(in srgb, var(--accent) 18%, transparent)" }, { backgroundColor: "transparent" }], { duration: 1400, easing: "ease-out" });
  });
  d.addEventListener("toggle", () => { if (d.open) CTOC.open.add(key); else CTOC.open.delete(key); });
  d.append(s, nav);
  box.prepend(d);
}
const ctocScan = () => document.querySelectorAll(".chat-msg.ai .chat-md, .m-msg.ai").forEach(ctocAdd);

if (typeof mdbTocEl === "function") {
  new MutationObserver(() => { clearTimeout(CTOC.t); CTOC.t = setTimeout(ctocScan, 150); })
    .observe(document.body, { childList: true, subtree: true });
}
