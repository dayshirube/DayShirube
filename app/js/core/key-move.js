/* The frame that shows where you are: arrow keys move it to the nearest thing in that direction, Enter presses, Esc goes back.
 * Runs in the app and inside every pack frame, like key-hints.js (which finds what can be pressed). At the edge of a pack
 * the frame passes to the app, and at the edge of the app it opens the sidebar or the top bar.
 * Text fields only get the frame; Enter starts typing in them, so the arrows are never caught by a caret on the way. */
"use strict";
(() => {
  if (window.keyMove || !window.keyHints) return;
  const H = window.keyHints;
  const INFRAME = window.parent !== window && location.pathname.includes("/pack-frame/");
  const PACK = "iframe[data-pack-frame]:not([data-pack-inspect])";
  const DIR = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
  // Things that move something of their own with the arrows. Esc leaves them.
  const OWN = '[role="listbox"], [role="menu"], [role="slider"], [role="separator"], [role="application"], [role="tree"], [role="grid"], [role="spinbutton"], ' +
    'video, audio, canvas, svg, .monaco-editor, .chat-pick.open, .ds-pick.open, .mdb-menu, .due-calendar, .ds-date-menu, select[aria-expanded="true"]';
  const BUSY = "#keysDlg, .tour, body.dragging";
  const still = matchMedia("(prefers-reduced-motion: reduce)");

  let at = null;        // the element in the frame
  let on = false;       // the arrows are in use: the frame follows the focus, until the mouse is used
  let theirs = null;    // the control that the screen itself moved to with the last arrow
  let last = null;      // where the frame was, when its element is gone
  let lane = {};        // the column (x) and row (y) being followed
  let home = null;      // the last place outside the sidebar and the top bar
  let lost = 0;         // since when the element has been gone
  let guard = 0;        // Enter is ignored until then

  const post = (frame, keys) => frame.contentWindow?.postMessage({ dayshirube: 1, keys }, "*");
  const up = (keys) => parent.postMessage({ dayshirube: 1, keys }, "*");
  const virtual = (el) => el.matches(H.TEXT_INPUT) || el.matches("select");
  const alive = (el) => !!el?.isConnected && el.getClientRects().length > 0;
  const bar = (el) => el?.closest?.(".edge-bar");
  const hiddenBar = (el) => { const b = bar(el); return b && getComputedStyle(b).position === "fixed" ? b : null; };

  /** What the arrows may reach: the top dialog, the open details, or the whole page. */
  function field() {
    const shown = (el) => el.getClientRects().length;
    const dialog = [...document.querySelectorAll("dialog[open], .ds-modal")].filter(shown).at(-1);
    if (dialog) return dialog;
    const side = document.querySelector("#drawer.open:not(.dock)");
    return side || hiddenBar(at) || document.body;
  }

  // ---- drawing ----
  let ring = null, ringFor = null, gliding = 0, ticking = 0;
  function paint() {
    ticking = 0;
    if (!on || !at) return hide();
    if (!alive(at)) return wait();
    lost = 0;
    const typing = document.activeElement === at && virtual(at);
    if (typing || at.matches("iframe") || (!H.spot(at) && !hiddenBar(at))) { hide(); return tick(); }
    const r = at.getBoundingClientRect();
    last = { left: r.left, top: r.top, right: r.right, bottom: r.bottom, sign: sign(at), hash: location.hash };
    if (!ring) {
      ring = document.createElement("div");
      ring.id = "keyFrame";
      ring.setAttribute("aria-hidden", "true");
      ring.style.cssText = "position:fixed;inset:0 auto auto 0;margin:0;padding:0;border:0;background:none;overflow:visible;pointer-events:none;z-index:2147482000;width:0;height:0";
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(`div{position:absolute;box-sizing:border-box;border:3px solid var(--accent,#2a78d6);
        background:color-mix(in srgb,var(--accent,#2a78d6) 9%,transparent);
        box-shadow:0 0 0 2px var(--surface,#fff),0 4px 18px color-mix(in srgb,var(--accent,#2a78d6) 35%,transparent)}
        div.glide{transition:left .13s ease-out,top .13s ease-out,width .13s ease-out,height .13s ease-out}`);
      // One mark is enough: the thin line of the browser goes while the frame is out
      const page = new CSSStyleSheet();
      page.replaceSync(":root[data-key-frame] :focus-visible{outline-color:transparent!important}");
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, page];
      const root = ring.attachShadow({ mode: "open" });
      root.adoptedStyleSheets = [sheet];
      root.append(document.createElement("div"));
    }
    if (ringFor !== at || !ring.isConnected) {
      // Join the top layer again on each move: a dialog opened meanwhile would cover the frame
      const fresh = !ring.isConnected;
      document.body.append(ring);
      if (ring.showPopover) { ring.popover = "manual"; try { ring.hidePopover(); } catch {} try { ring.showPopover(); } catch {} }
      ringFor = at;
      document.documentElement.dataset.keyFrame = "";
      gliding = fresh || still.matches ? 0 : performance.now() + 150;
    }
    const box = ring.shadowRoot.lastElementChild;
    box.classList.toggle("glide", performance.now() < gliding);   // only for a move: while scrolling the frame must stick
    const radius = Math.min(parseFloat(getComputedStyle(at).borderTopLeftRadius) || 6, 24) + 4;
    const left = Math.max(r.left - 4, 1), top = Math.max(r.top - 4, 1);
    Object.assign(box.style, { left: `${left}px`, top: `${top}px`, width: `${Math.min(r.right + 4, innerWidth - 1) - left}px`,
      height: `${Math.min(r.bottom + 4, innerHeight - 1) - top}px`, borderRadius: `${radius}px` });
    tick();
  }
  function tick() { if (!ticking) ticking = requestAnimationFrame(paint); }
  function hide() { ring?.remove(); ringFor = null; delete document.documentElement.dataset.keyFrame; }

  // Pressing something often draws its part of the screen again. Take up the same thing once it is back.
  const sign = (el) => [el.tagName, el.id, ...Object.entries(el.dataset).filter(([k]) => k !== "tip" && k !== "keyAt").map(([k, v]) => `${k}=${v}`),
    (el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 60)].join("|");
  function wait() {
    hide();
    lost ||= performance.now();
    const passed = performance.now() - lost;
    const now = document.activeElement;
    if (now && now !== document.body && now.matches(H.CONTROL) && alive(now)) { mark(now); return tick(); }
    if (last?.hash === location.hash && passed > 60) {
      const same = H.collect(field()).filter(({ el }) => sign(el) === last.sign)
        .sort((a, b) => Math.hypot(a.x - last.left, a.y - last.top) - Math.hypot(b.x - last.left, b.y - last.top))[0];
      if (same) { put(same.el, false); return; }
    }
    if (passed < 1500) setTimeout(tick, 120);
    else at = null;   // the next arrow starts from where it was
  }

  // ---- moving ----
  function mark(el) {
    at = el;
    document.querySelectorAll(".edge-bar.key-at").forEach((b) => b !== bar(el) && b.classList.remove("key-at"));
    if (hiddenBar(el)) bar(el).classList.add("key-at");
    else if (el) home = el;
  }
  function put(el, scroll = true) {
    on = true;
    mark(el);
    if (virtual(el)) { if (document.activeElement !== document.body) document.activeElement?.blur(); at = el; }
    else {
      if (!el.matches("a[href], button, input, summary, iframe") && !el.hasAttribute("tabindex")) el.tabIndex = -1;
      el.focus({ preventScroll: true });
    }
    if (scroll && !el.matches("iframe")) {
      const old = el.style.scrollMargin;
      el.style.scrollMargin = "28px";
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
      el.style.scrollMargin = old;
    }
    tick();
  }
  function clear() { on = false; at = null; last = null; hide(); mark(null); }

  function scroller(el, across) {
    for (let p = el?.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (/auto|scroll/.test(across ? s.overflowX : s.overflowY) && (across ? p.scrollWidth - p.clientWidth : p.scrollHeight - p.clientHeight) > 4) return p;
    }
    return null;   // the page
  }
  // Parked outside the window (a closed panel), so scrolling the page never brings it in
  const pinned = (el) => { for (let p = el; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).position === "fixed") return true; return false; };
  const boxOf = (sc) => sc ? sc.getBoundingClientRect() : { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  function roll(sc, dir) {
    const el = sc || document.scrollingElement, across = dir === "left" || dir === "right", sign = dir === "down" || dir === "right" ? 1 : -1;
    const before = across ? el.scrollLeft : el.scrollTop;
    el.scrollBy(across ? { left: sign * el.clientWidth * 0.5, behavior: "instant" } : { top: sign * (sc ? sc.clientHeight : innerHeight) * 0.5, behavior: "instant" });
    return Math.abs((across ? el.scrollLeft : el.scrollTop) - before) > 1;
  }

  /** The nearest in that direction: close along the way first, then close to the column or row being followed. */
  function nearest(list, o, dir) {
    const across = dir === "left" || dir === "right";
    const [near, far, a, b] = across ? ["left", "right", "top", "bottom"] : ["top", "bottom", "left", "right"];
    const forward = dir === "down" || dir === "right";
    const keep = across ? lane.y : lane.x;
    const line = keep >= o[a] && keep <= o[b] ? keep : (o[a] + o[b]) / 2;
    let best = null, score = Infinity;
    for (const c of list) {
      const { r } = c;
      const slack = Math.min(r[far] - r[near], o[far] - o[near]) * 0.3;
      const gap = forward ? r[near] - o[far] : o[near] - r[far];
      if (gap < -slack - 1 || (forward ? r[far] <= o[far] : r[near] >= o[near])) continue;
      const beside = Math.max(0, r[a] - o[b], o[a] - r[b]);
      const off = Math.max(0, r[a] - line, line - r[b]);
      const s = Math.max(gap, 0) + beside * (across ? 6 : 2.5) + off * (across ? 0.5 : 0.3);
      if (s < score) { best = c; score = s; }
    }
    return best;
  }
  function follow(r, dir) {
    if (dir === "left" || dir === "right") lane.x = (Math.max(r.left, 0) + Math.min(r.right, innerWidth)) / 2;
    else lane.y = (Math.max(r.top, 0) + Math.min(r.bottom, innerHeight)) / 2;
  }

  /** Everything around, with packs as one place to enter. */
  function around(root) {
    const list = H.collect(root, innerHeight * 0.6).filter((c) => !c.el.closest('#keyHints, [aria-hidden="true"]'));
    if (!INFRAME) for (const el of root.querySelectorAll(PACK)) {
      const r = el.getBoundingClientRect();
      if (r.width > 20 && r.bottom > 0 && r.top < innerHeight && !el.closest("[inert]")) list.push({ el, r, at: { x: r.left, y: r.top } });
    }
    return list;
  }
  function land(c, dir) {
    follow(c.r, dir);
    put(c.el);
    if (c.el.matches("iframe")) {
      const r = c.r;
      post(c.el, { op: "enter", dir, x: (lane.x ?? r.left) - r.left, y: (lane.y ?? r.top) - r.top });
    }
    return true;
  }

  const inScreen = (el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; };
  /** The first place on a screen. While the screen is still fading in, wait for it instead of taking a button that floats over it. */
  function enter(dir = "down", tries = 0) {
    const root = field(), view = root === document.body && document.getElementById("view");
    const list = around(root).filter((c) => c.at);
    const inView = view ? list.filter((c) => view.contains(c.el)) : list;
    const picked = view && typeof listKeys !== "undefined" && listKeys.first(view);
    if (view && tries < 6 && (!inView.length || (picked && !list.some((x) => x.el === picked) && inScreen(picked)))) {
      setTimeout(() => { if (on && !at) enter(dir, tries + 1); }, 80);
      return true;
    }
    const c = list.find((x) => x.el === picked) || [...(inView.length ? inView : list)]
      .sort((a, b) => Math.round(a.r.top / 12) - Math.round(b.r.top / 12) || a.r.left - b.r.left).at(dir === "up" ? -1 : 0);
    if (!c) return false;
    lane = {};
    follow(c.r, "right"); follow(c.r, "down");
    return land(c, dir);
  }

  function step(dir, from = null, skip = null) {
    const root = field();
    if (!from) {
      const now = document.activeElement;
      if (now && now !== document.body && now !== at && root.contains(now) && now.matches(H.CONTROL) && alive(now)) mark(now);
      if (!alive(at) || !root.contains(at)) {
        // Its element is gone: go on from the nearest thing to that place
        const near = last?.hash === location.hash && root === document.body && around(root).filter((c) => c.at)
          .sort((a, b) => Math.hypot(a.r.left - last.left, a.r.top - last.top) - Math.hypot(b.r.left - last.left, b.r.top - last.top))[0];
        last = null;
        return near ? land(near, dir) : enter(dir);
      }
    }
    const across = dir === "left" || dir === "right";
    const sc = from ? null : scroller(at, across), box = boxOf(sc);
    let o = from || at.getBoundingClientRect();
    // Scrolled out of view: continue from the edge of what is shown now
    if (!from && (o.bottom <= box.top || o.top >= box.bottom || o.right <= box.left || o.left >= box.right)) {
      const x = Math.min(Math.max(lane.x ?? o.left, box.left + 1), box.right - 1), y = Math.min(Math.max(lane.y ?? o.top, box.top + 1), box.bottom - 1);
      o = { left: dir === "left" ? box.right : dir === "right" ? box.left : x, top: dir === "up" ? box.bottom : dir === "down" ? box.top : y };
      o.right = o.left; o.bottom = o.top;
    }
    const all = around(root).filter((c) => c.el !== at && c.el !== skip && !(from && c.el.matches(H.CONFIRM)));
    const mine = at && !from ? all.filter((c) => at.contains(c.el) || c.el.contains(at)) : [];
    const others = all.filter((c) => !mine.includes(c));
    const covered = (c) => { const p = boxOf(scroller(c.el, across)); const x = (c.r.left + c.r.right) / 2, y = (c.r.top + c.r.bottom) / 2; return x > p.left && x < p.right && y > p.top && y < p.bottom && x > 0 && x < innerWidth && y > 0 && y < innerHeight; };
    // In the same scrolling part first, also just outside its view; then anything shown elsewhere
    let c = sc && nearest(others.filter((c) => sc.contains(c.el) && (c.at || !covered(c))), o, dir);
    if (!c && sc && roll(sc, dir)) { tick(); return true; }
    c ||= nearest(others.filter((c) => c.at || (!sc && !across && root === document.body && !scroller(c.el, false) && !covered(c) && !pinned(c.el))), o, dir);
    // A row that is one big button: its own small buttons are reached when nothing else lies that way
    c ||= mine.length && nearest(mine.map((m) => ({ ...m, r: m.el.contains(at) ? m.r : { left: Math.max(m.r.left, o.right - 1), right: o.right + m.r.right, top: m.r.top, bottom: m.r.bottom } })), o, dir);
    if (c) { const real = all.find((x) => x.el === c.el); return land(real, dir); }
    if (!from && !hiddenBar(at) && root === document.body && !across && roll(null, dir)) { tick(); return true; }
    return edge(dir);
  }

  /** Nothing further that way: out of a pack, into the sidebar or the top bar, or back from them. */
  function edge(dir) {
    if (INFRAME) {
      const r = at?.getBoundingClientRect() || { left: 0, top: 0, right: 0, bottom: 0 };
      up({ op: "leave", dir, x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });
      return true;
    }
    const out = hiddenBar(at);
    if (out) {
      const back = out.matches(".sidebar-dock") ? "right" : "down";
      if (dir !== back) return true;
      out.classList.remove("key-at");
      if (alive(home) && home.closest("#view")) { put(home); return true; }
      at = null; last = null;
      return enter();
    }
    if (field() !== document.body) return true;
    const dock = document.querySelector(dir === "left" ? ".sidebar-dock" : dir === "up" ? ".topbar-dock" : null);
    if (!dock || getComputedStyle(dock).position !== "fixed") return true;
    const to = dir === "left" ? dock.querySelector("#nav a.active:not([hidden])") || dock.querySelector("#nav a:not([hidden])") : dock.querySelector("#search");
    if (to) { lane = {}; put(to, false); }
    return true;
  }

  function yields(e) {
    const a = document.activeElement;
    if (document.documentElement.dataset.keyHints !== undefined || document.querySelector(BUSY)) return true;
    if (!a || a === document.body) return false;
    if (H.typing(a) || a.closest(OWN) || (e.target instanceof Element && e.target.closest(OWN))) return true;
    if (a.matches(".doc-dir > summary, .docs-library-nav [data-docs-library]") || a.closest("[data-docs-panel]")) return "soft";   // folders open and close with ← →
    // Anything else that takes the focus without being a control has a use for the keys: a chart, a map, a slide
    return a.hasAttribute("tabindex") && !a.matches(H.CONTROL) && a !== at && a.tabIndex >= 0 && a.id !== "view";
  }

  function onArrow(e, late) {
    const dir = DIR[e.key];
    if (!dir || !e.isTrusted || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const y = yields(e);
    if (y === true || (y && !late)) return;
    // Before anyone else once the frame is out; otherwise only when no part of the screen wanted the key
    // (the shared tabs would switch on a bare arrow: there too the frame only moves)
    if (!late && (!at || theirs === document.activeElement) && !document.activeElement?.closest(".ds-tab-groups, .ds-tabs, .ds-seg, .ds-chip")) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    on = true;
    theirs = null;
    step(dir);
  }
  let before = null;   // the focus as the key went down
  addEventListener("keydown", (e) => { before = document.activeElement; onArrow(e, false); }, true);
  addEventListener("keydown", (e) => {
    if (DIR[e.key] && e.isTrusted && e.defaultPrevented) {   // a part of the screen moved the focus itself: the frame follows
      const was = before;
      setTimeout(() => {
        const a = document.activeElement;
        if (!a || a === document.body || H.typing(a) || !a.matches(H.CONTROL)) return;
        theirs = a !== was ? a : null;   // it goes on having the arrows while they move something (pages in a list)
        on = true; mark(a); tick();
      }, 0);
      return;
    }
    onArrow(e, true);
  });

  // Shift + ← →: the shared tabs (DSUI.tabs), also inside a pack. Days and the other switches: boot.js and seg-keys.js
  addEventListener("keydown", (e) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!by || !e.shiftKey || !e.isTrusted || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || yields(e)) return;
    const a = document.activeElement, all = [...field().querySelectorAll(".ds-tabs")].filter((t) => t.getClientRects().length);
    const tabs = all.find((t) => t.contains(a)) || all.find((t) => t.parentElement.contains(a) && t.parentElement.matches(".ds-tab-groups")) || all[0];
    const now = tabs?.querySelector('[aria-selected="true"]'), next = by < 0 ? now?.previousElementSibling : now?.nextElementSibling;
    if (!next) return;   // stops at the ends
    e.preventDefault();
    next.click();
  });

  // Enter: buttons and links press themselves. Fields, rows and choices need help.
  addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !e.isTrusted || !on || !at) return;
    if (performance.now() < guard) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (e.defaultPrevented || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !alive(at)) return;
    const a = document.activeElement;
    if (a !== at && a !== document.body) return;
    if (H.typing(a) && a.matches(H.TEXT_INPUT)) return;
    if (a === at && (at.matches("a[href], button, summary, iframe") || at.matches('[aria-keyshortcuts="Enter Space"]'))) return;
    if (a === at && a.hasAttribute("tabindex") && a.tabIndex >= 0 && !a.matches("input, select")) return;   // it was focusable by itself, so it has its own Enter
    e.preventDefault();
    e.stopImmediatePropagation();
    H.press(at);
  }, true);

  // Esc: out of a field back to its frame; with nothing left to close, the frame goes away.
  // Looked at before and after the rest of the screen has had the key.
  let leaving = null;
  addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !e.isTrusted) return;
    const a = document.activeElement;
    const mine = leaving = { before: at, field: H.typing(a) && a.matches(H.TEXT_INPUT) ? a : null };
    setTimeout(() => { if (leaving === mine) left(e); }, 0);   // someone stopped the key on its way
  }, true);
  addEventListener("keydown", (e) => { if (e.key === "Escape" && leaving) left(e); });
  function left(e) {
    const { before, field } = leaving, now = document.activeElement;
    leaving = null;
    const open = document.querySelector("dialog[open], .ds-modal, #drawer.open");
    if (field && alive(field)) {
      // The app leaves a field on Esc by itself (boot.js); a pack does not
      if (now !== document.body && !(INFRAME && now === field && !e.defaultPrevented && !open)) return;
      // Even if the arrows were not used before, they go on from the field that was left
      // (not from the search field: its bar would stay open)
      if (on) put(field, false); else if (!hiddenBar(field)) mark(field);
      return;
    }
    if (!on || at !== before) return;
    const out = hiddenBar(before);
    if (out) { out.classList.remove("key-at"); now?.blur?.(); if (alive(home)) put(home); else clear(); return; }
    if (open || (now !== document.body && now !== before)) return;
    if (now === before) before?.blur();
    clear();
  }

  document.addEventListener("focusin", (e) => {
    if (!on || e.target === at || !(e.target instanceof Element) || !e.target.matches(H.CONTROL)) return;
    mark(e.target);
    tick();
  });
  addEventListener("pointerdown", () => { if (on || at) clear(); }, true);
  if (!INFRAME) addEventListener("hashchange", () => {
    if (!on) return;
    const fromBar = !!hiddenBar(at);
    // Chosen in the sidebar: the frame goes to the new screen once it is drawn
    let tries = 0;
    const settle = () => {
      if (!on) return;
      if (!fromBar && alive(at)) return;
      const view = document.getElementById("view");
      if (view?.dataset.route !== location.hash.replace(/^#\/?/, "").split("?")[0] && tries++ < 20) { setTimeout(settle, 100); return; }
      if (document.activeElement !== document.body && H.typing()) return;
      at = null; last = null; home = null;
      document.querySelectorAll(".edge-bar.key-at").forEach((b) => b.classList.remove("key-at"));
      if (!enter()) document.activeElement?.blur?.();
    };
    setTimeout(settle, 150);
  });

  // ---- between the app and a pack ----
  addEventListener("message", (e) => {
    const m = e.data?.dayshirube === 1 && e.data.keys;
    if (!m || typeof m !== "object" || !Object.values(DIR).includes(m.dir)) return;
    const x = Number(m.x) || 0, y = Number(m.y) || 0;
    if (INFRAME) {
      if (e.source !== parent || m.op !== "enter") return;
      on = true;
      lane = { x, y };
      const seen = around(document.body).filter((c) => c.at);
      const o = { left: m.dir === "left" ? innerWidth : m.dir === "right" ? 0 : x, top: m.dir === "up" ? innerHeight : m.dir === "down" ? 0 : y };
      o.right = o.left; o.bottom = o.top;
      const c = nearest(seen, o, m.dir) || seen[0];
      if (c) land(c, m.dir);
      return;
    }
    if (m.op !== "leave") return;
    // Only from the pack in use, right after a key press in it. The answer to an AI request is never the next stop,
    // and an Enter meant for the pack does not press what comes next.
    const frame = document.activeElement;
    if (!frame?.matches(PACK) || frame.contentWindow !== e.source || navigator.userActivation?.isActive === false) return;
    const r = frame.getBoundingClientRect();
    on = true;
    at = frame;
    lane = { x: r.left + Math.min(Math.max(x, 0), r.width), y: r.top + Math.min(Math.max(y, 0), r.height) };
    const o = { left: r.left, right: r.right, top: Math.max(r.top, 0), bottom: Math.min(r.bottom, innerHeight) };
    guard = performance.now() + 350;
    window.focus();
    step(m.dir, o, frame);
    if (at === frame) frame.focus();   // nowhere to go
  });

  window.keyMove = Object.freeze({ get at() { return on ? at : null; }, clear });
})();
