// Smooth open/close for <details> that the user toggles (click, Enter or Space on its <summary>).
// Programmatic `details.open = …` is left untouched. Dropdown-style details whose content is
// positioned (absolute/fixed) keep the instant toggle. Styles live in motion.css.
(() => {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const running = new WeakMap();   // details → Animation
  const px = (v) => parseFloat(v) || 0;
  const floating = (d) => [...d.children].some((c) => c.tagName !== "SUMMARY" && /^(absolute|fixed)$/.test(getComputedStyle(c).position));
  const duration = (from, to) => Math.min(380, 160 + Math.abs(to - from) * 0.35);

  function closedHeight(d, s) {
    const ds = getComputedStyle(d), ss = getComputedStyle(s);
    return s.getBoundingClientRect().height + px(ss.marginTop) + px(ss.marginBottom)
      + px(ds.paddingTop) + px(ds.paddingBottom) + px(ds.borderTopWidth) + px(ds.borderBottomWidth);
  }
  function run(d, from, to, done, closing = false) {
    running.get(d)?.cancel();
    d.style.overflow = "clip";
    const a = d.animate({ height: [`${from}px`, `${to}px`] }, { duration: duration(from, to), easing: "cubic-bezier(.2, .8, .2, 1)" });
    a.closing = closing;
    running.set(d, a);
    const end = () => { if (running.get(d) !== a) return; running.delete(d); d.style.overflow = ""; d.classList.remove("motion-opening"); done?.(); };
    a.onfinish = end;
    a.oncancel = () => { if (running.get(d) === a) { running.delete(d); d.style.overflow = ""; } };
  }

  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || reduce.matches || e.button !== 0) return;
    const s = e.target instanceof Element ? e.target.closest("summary") : null;
    const d = s?.parentElement;
    if (!(d instanceof HTMLDetailsElement) || d.querySelector(":scope > summary") !== s || !d.animate) return;
    const control = e.target.closest("a, button, input, select, textarea, label");
    if (control && control !== s && s.contains(control)) return;   // a control inside the summary handles its own click
    if (d.classList.contains("no-motion") || d.closest(".quiet, .no-motion") || floating(d)) return;
    e.preventDefault();
    const from = d.getBoundingClientRect().height;
    const reopen = d.open && running.get(d)?.closing;   // clicked again while closing
    if (!d.open || reopen) {
      running.get(d)?.cancel();
      d.open = true;
      d.classList.add("motion-opening");
      run(d, from, d.getBoundingClientRect().height);
    } else {
      run(d, from, closedHeight(d, s), () => { d.open = false; }, true);
    }
  });
})();

const MOTION_REDUCE = matchMedia("(prefers-reduced-motion: reduce)");

// ---- Tabs: the selected pill glides to the new tab, and the content below slides in from that side ----
// Works whether the tab group is re-rendered (render(false), route change) or only its classes change.
(() => {
  const GROUPS = ".seg, .m-seg, .m-tabs, .pk-tabs, .chp-tabs, .set-nav, .guide-nav";
  const SELECTED = ".on, .active, [aria-selected='true'], [aria-current='page']";
  const items = (g) => [...g.children].filter((c) => c.matches("button, a") && !c.hidden);
  const selIndex = (g) => items(g).findIndex((c) => c.matches(SELECTED));
  const sig = (g) => g.className.replace(/\bmotion-\S+/g, "").trim() + "|" + items(g).map((c) => (c.dataset.key || c.getAttribute("href") || c.textContent || "").trim()).join("|");
  let pending = null;

  document.addEventListener("click", (e) => {
    if (MOTION_REDUCE.matches || e.button !== 0) return;
    const item = e.target instanceof Element ? e.target.closest("button, a") : null;
    const g = item?.parentElement;
    if (!g?.matches(GROUPS) || item.matches(SELECTED) || g.matches(".m-tabs")) return;   // the phone's bottom tabs have their own indicator
    const from = selIndex(g), to = items(g).indexOf(item);
    if (from < 0 || to < 0) return;
    if (g.matches(".sub-seg")) {   // switching screens (week / month …): the view transition slides toward the new tab
      document.documentElement.dataset.vtDir = to > from ? "next" : "prev";
      setTimeout(() => delete document.documentElement.dataset.vtDir, 700);
    }
    const gr = g.getBoundingClientRect(), r = items(g)[from].getBoundingClientRect();
    const s = sig(g);
    pending = { s, nth: [...document.querySelectorAll(GROUPS)].filter((x) => sig(x) === s).indexOf(g), el: g, from, to,
      rel: { x: r.left - gr.left, y: r.top - gr.top, w: r.width, h: r.height }, until: performance.now() + 900 };
    requestAnimationFrame(watch);
  }, true);

  function watch() {
    const p = pending; if (!p) return;
    if (performance.now() > p.until) { pending = null; return; }
    const g = p.el.isConnected ? p.el : [...document.querySelectorAll(GROUPS)].filter((x) => sig(x) === p.s)[p.nth];
    const now = g && selIndex(g);
    if (!g || now === p.from || now < 0) { requestAnimationFrame(watch); return; }
    pending = null;
    glide(g, p.rel, items(g)[now]);
    if (!document.documentElement.dataset.vtDir) slideContent(g, now > p.from ? 1 : -1);
  }

  function glide(g, rel, target) {
    const cs = getComputedStyle(target);
    if (cs.backgroundColor === "rgba(0, 0, 0, 0)" && cs.boxShadow === "none") return;   // nothing to slide (e.g. an underline style)
    if (getComputedStyle(g).position === "static") g.style.position = "relative";
    const pill = document.createElement("span");
    pill.className = "motion-pill"; pill.setAttribute("aria-hidden", "true");
    Object.assign(pill.style, { background: cs.backgroundColor, boxShadow: cs.boxShadow, borderRadius: cs.borderRadius });
    g.prepend(pill);
    const gr = g.getBoundingClientRect(), r = target.getBoundingClientRect();
    const to = { x: r.left - gr.left + g.scrollLeft, y: r.top - gr.top + g.scrollTop, w: r.width, h: r.height };
    const f = { ...rel, x: rel.x + g.scrollLeft, y: rel.y + g.scrollTop };
    const box = (b) => ({ left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
    g.classList.add("motion-gliding"); target.classList.add("motion-pill-host");
    const a = pill.animate([box(f), box(to)], { duration: 380, easing: "cubic-bezier(.22, .9, .3, 1)", fill: "both" });
    const done = () => { pill.remove(); g.classList.remove("motion-gliding"); target.classList.remove("motion-pill-host"); };
    a.onfinish = done; a.oncancel = done;
  }

  // The content after the tab group (at the nearest level that has any) slides in from the side of the new tab.
  function slideContent(g, dir) {
    const stop = g.closest("#view, .drawer, .m-view, main, body");
    for (let cur = g; cur && cur !== stop; cur = cur.parentElement) {
      const next = []; for (let n = cur.nextElementSibling; n; n = n.nextElementSibling) if (n.offsetParent || n.getClientRects().length) next.push(n);
      if (!next.length) continue;
      next.slice(0, 8).forEach((n, i) => n.animate(
        [{ opacity: 0, transform: `translateX(${dir * 12}px)` }, { opacity: 1, transform: "none" }],
        { duration: 300, delay: i * 24, easing: "cubic-bezier(.22, .9, .3, 1)", fill: "backwards" }));
      return;
    }
  }
})();

// ---- Tap ripple for the phone screen (the PC has its own in boot.js) ----
document.addEventListener("pointerdown", (e) => {
  if (MOTION_REDUCE.matches || !(e.target instanceof Element)) return;
  const host = e.target.closest(".m-seg button, .m-btn, .m-chip, .m-memo, .m-file, .m-sess-open, .m-choice, .m-opt, .m-hero-btn, .m-nav-row");
  if (!host) return;
  const r = host.getBoundingClientRect(), size = Math.max(r.width, r.height) * 2;
  if (getComputedStyle(host).position === "static") host.style.position = "relative";
  host.style.overflow = "hidden";
  const s = document.createElement("span"); s.className = "ripple";
  Object.assign(s.style, { width: `${size}px`, height: `${size}px`, left: `${e.clientX - r.left - size / 2}px`, top: `${e.clientY - r.top - size / 2}px` });
  host.appendChild(s); setTimeout(() => s.remove(), 650);
}, { passive: true });

// ---- Rolling digits: replace a text node with digits that roll from `from` to its current text ----
function motionRoll(node, from) {
  if (MOTION_REDUCE.matches || !node || node.nodeType !== 3 || from == null) return;
  const to = node.data; from = String(from);
  if (to === from) return;
  const n = Math.max(to.length, from.length), a = from.padStart(n), b = to.padStart(n);
  const num = (s) => parseFloat(s.replace(/[^\d.]/g, "")) || 0, up = num(to) >= num(from);
  const frag = document.createDocumentFragment();
  let k = 0;
  for (let i = 0; i < n; i++) {
    if (b[i] === " " && i < n - to.length) continue;
    if (a[i] === b[i] || !/\d/.test(b[i])) { frag.append(b[i]); continue; }
    const roll = document.createElement("span"); roll.className = "motion-roll" + (up ? "" : " down");
    roll.style.setProperty("--i", k++);
    const col = document.createElement("span"); col.className = "motion-roll-col"; col.setAttribute("aria-hidden", "true");
    col.addEventListener("animationend", () => roll.isConnected && roll.replaceWith(b[i]), { once: true });   // back to plain text
    const old = /\d/.test(a[i]) ? a[i] : " ";
    col.textContent = up ? `${old}\n${b[i]}` : `${b[i]}\n${old}`;
    const label = document.createElement("span"); label.className = "motion-roll-to"; label.textContent = b[i];
    roll.append(label, col); frag.append(roll);
  }
  node.replaceWith(frag);
}
window.motionRoll = motionRoll;

// ---- Toasts stack: the one on screen steps back behind the new one, then fades ----
function motionToastStack(t) {
  if (MOTION_REDUCE.matches || !t.classList.contains("show")) return;
  document.querySelectorAll(".toast-ghost").forEach((x) => { const d = +x.dataset.depth + 1; if (d > 2) x.remove(); else { x.dataset.depth = d; x.style.setProperty("--d", d); } });
  const g = document.createElement("div");
  g.className = "toast-ghost"; g.dataset.depth = 1; g.style.setProperty("--d", 1);
  g.setAttribute("aria-hidden", "true"); g.inert = true;
  g.innerHTML = t.innerHTML; g.querySelectorAll("button").forEach((x) => x.remove());
  document.body.append(g);
  setTimeout(() => { g.classList.add("out"); setTimeout(() => g.remove(), 300); }, 2600);
}
window.motionToastStack = motionToastStack;

// ---- Streaming text: characters that just appeared fade in from a blur ----
// st keeps when each length of the text was reached; key changes reset it (a different message).
const MOTION_TAIL_MS = 220;
function motionTextTail(st, key, root) {
  if (MOTION_REDUCE.matches || !root) return;
  // Preview toolbars, hidden code and diagram labels can change independently
  // of the prose. Skip their entire subtrees when timing the tail.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      return node.matches(".katex, svg, pre, table, .cpv, .m-pv, .cw, button, [hidden]") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
    }
  });
  const now = performance.now(), texts = [];
  let len = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) { texts.push([n, len]); len += n.data.length; }
  const fresh = st.key !== key;   // a new message fades from its first character; a shrunk text (re-formatted) starts over quietly
  if (fresh || !st.stamps?.length || st.stamps.at(-1).len > len) { st.key = key; st.stamps = [{ len: fresh && len < 40 ? 0 : len, t: now - MOTION_TAIL_MS }]; }
  if (len > st.stamps.at(-1).len) st.stamps.push({ len, t: now });
  const base = st.stamps.findLastIndex((s) => now - s.t >= MOTION_TAIL_MS);
  if (base > 0) st.stamps = st.stamps.slice(base);
  const segs = [];
  for (let i = 1; i < st.stamps.length; i++) segs.push({ a: st.stamps[i - 1].len, b: st.stamps[i].len, age: now - st.stamps[i].t });
  if (!segs.length) return;
  for (let i = texts.length - 1; i >= 0; i--) {
    let [node, off] = texts[i];
    if (off + node.data.length <= segs[0].a) break;
    for (let j = segs.length - 1; j >= 0; j--) {
      const s = segs[j], from = Math.max(s.a, off), to = Math.min(s.b, off + node.data.length);
      if (to <= from || !node.parentNode) continue;
      const mid = node.splitText(from - off); mid.splitText(to - from);
      const span = document.createElement("span"); span.className = "motion-ch"; span.style.animationDelay = `-${Math.round(s.age)}ms`;
      mid.replaceWith(span); span.append(mid);
    }
  }
}
window.motionTextTail = motionTextTail;

// ---- Loading text: any element that only says "Loading…" gets a spinner in front (CSS ::before) ----
(() => {
  let label = "";
  const mark = (root) => {
    label ||= (typeof tr === "function" ? tr("読み込み中…") : "読み込み中…");
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const el = n.parentElement;
      if (n.data.trim() !== label || !el || el.children.length || el.closest("button, option, textarea, .motion-loading, .wait-pill, .skel-say")) continue;
      el.classList.add("motion-loading");
    }
  };
  const start = () => {
    mark(document.body);
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1 || n.nodeType === 3) mark(n.nodeType === 1 ? n : n.parentNode || document.body); })
      .observe(document.body, { childList: true, subtree: true });
  };
  if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
})();

// ---- Sliding indicators (the sidebar's selection): transform-only animation, so it stays smooth on the
// compositor even while the next screen is being built. Starts on click, before the route changes. ----
function motionSlideTo(el, to) {
  if (el.dataset.motionTo === to) return;   // already there or on its way
  const from = getComputedStyle(el).transform;   // the current (possibly mid-animation) position
  el.getAnimations().forEach((x) => x.cancel());
  el.style.transform = to; el.dataset.motionTo = to;
  if (MOTION_REDUCE.matches || !el.getClientRects().length || from === "none" || from === getComputedStyle(el).transform) return;
  el.animate([{ transform: from }, { transform: to }], { duration: 380, easing: "cubic-bezier(.22, .9, .3, 1)" });
}
window.motionSlideTo = motionSlideTo;
document.addEventListener("click", (e) => {
  const a = e.target instanceof Element ? e.target.closest("#nav a[href]") : null;
  if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.classList.contains("active")) return;
  if (typeof moveIndicator === "function") moveIndicator(a);
  const side = a.closest(".sidebar");   // keep the sidebar live (not a snapshot) through the screen change, so the slide shows
  if (side && !MOTION_REDUCE.matches) { side.classList.add("motion-live"); clearTimeout(side._motionLive); side._motionLive = setTimeout(() => side.classList.remove("motion-live"), 900); }
}, true);
