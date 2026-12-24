/* Loading screens: the shape of what is coming, in place of a "Loading…" line in an empty page.
 *
 * loadingShape(kind) returns the HTML. Three rules keep it calm:
 *   - a fast load shows nothing (the shape fades in after a short wait, the turning mark and its words a little later)
 *   - one light crosses the whole screen: every bar is timed from where it sits, not from its own start
 *   - the shape melts into the content that replaces it, with no blank frame in between
 * Packs use it through DSUI.loading; inside a pack frame the server adds this file (tools/packs.py frame_file).
 * Repaints while still loading keep the same clock, so the shape does not blink. Styles: loading.css.
 *
 * loadingWait(job) covers the waits no screen draws (a tab that reads first, a save): when the person pressed something and
 * nothing on the page says so, a mark comes up. pack-sdk.js and api() (actions.js, mobile.js) pass their calls through it.
 *
 * loadingMark draws every turning mark ("Loading…") on top of the page, in the middle of what is loading, so its look and
 * place do not depend on the shape or on a pack's styles. loadingNote(text) is the same look inside a box that waits. */
"use strict";

const LOADING_WAVE_MS = 2200;    // one pass of the light; matches skel-light in loading.css
const LOADING_SETTLED_MS = 500;  // the shape is fully visible from here
const LOADING_SAY_MS = 800;      // the mark joins the shape
const LOADING_WAIT_MS = 600;     // a press is answered within this, or loadingWait speaks up

const loadingShape = (() => {
  const bar = (w, cls = "") => `<i${cls ? ` class="${cls}"` : ""} style="--w:${w}"></i>`;
  const bars = (...ws) => ws.map((w) => bar(w)).join("");
  const item = ([a, b]) => `<div class="sk-item">${bar(a)}${bar(b, "thin")}</div>`;
  const items = (...xs) => xs.map(item).join("");
  const row = ([a, b]) => `<div class="sk-row">${bar("18px", "dot")}<div class="sk-item">${bar(a)}${bar(b, "thin")}</div>${bar("56px", "pill")}</div>`;
  const field = ([a, b]) => `<div class="sk-field">${bar(a, "thin")}${bar(b, "box")}</div>`;
  const metric = (a) => `<div class="sk-item">${bar("48%", "thin")}${bar(a, "big")}${bar("78%", "thin")}</div>`;
  const card = ([a, b, c]) => `<div class="sk-card">${bar(a)}${bar(b, "thin")}${bar(c, "thin")}${bar("64px", "pill")}</div>`;
  const panel = (inner, cls = "") => `<div class="panel ${cls}">${inner}</div>`;

  const rows = [["34%", "52%"], ["26%", "40%"], ["41%", "58%"], ["30%", "36%"], ["37%", "49%"], ["24%", "44%"]];
  const doc = () => bar("38%", "head") + bars("94%", "88%", "91%", "56%") + bar("24%", "head sub") + bars("90%", "95%", "84%", "89%", "42%");
  const SHAPES = {
    list: () => bar("34%", "thin label") + items(["72%", "88%"], ["58%", "76%"]) + bar("30%", "thin label") + items(["80%", "64%"], ["52%", "84%"], ["66%", "70%"]),
    lines: () => bars("62%", "84%", "46%"),
    doc,
    rows: () => panel(rows.map(row).join("")),
    cards: () => panel(bar("22%", "head sub") + `<div class="sk-grid">${[["46%", "92%", "70%"], ["58%", "86%", "78%"], ["40%", "94%", "52%"], ["52%", "88%", "64%"], ["44%", "90%", "80%"], ["60%", "84%", "48%"]].map(card).join("")}</div>`),
    docs: () => bar("180px", "tabs") + `<div class="sk-split">${`<div class="sk-nav">${["62%", "48%", "54%", "44%"].map((w) => `<div class="sk-row">${bar("16px", "dot")}${bar(w)}</div>`).join("")}</div>`}${panel(bar("20%", "head") + `<div class="sk-chips">${["92px", "90px", "102px", "78px"].map((w) => bar(w, "pill")).join("")}</div>` + rows.slice(0, 5).map(row).join(""))}</div>`,
    bots: () => `<div class="sk-split sk-tall">${panel(rows.map(([a, b]) => `<div class="sk-row">${bar("22px", "dot")}<div class="sk-item">${bar(a.replace(/\d+/, (n) => +n * 2))}${bar(b, "thin")}</div></div>`).join(""))}${panel(`<div class="sk-row">${bar("28px", "dot")}<div class="sk-item">${bar("18%")}${bar("46%", "thin")}</div></div><span class="sk-space"></span>${bar("100%", "input")}`)}</div>`,
    chat: () => `<div class="sk-split sk-tall sk-talk">${panel(bar("100%", "box") + SHAPES.list())}${panel(bar("30%") + `<span class="sk-space"></span>${bar("100%", "input")}`)}</div>`,
    page: () => bar("180px", "tabs") + SHAPES.cards(),   // any other screen
    stats: () => panel(bar("110px", "head sub") + `<div class="sk-metrics">${["34%", "52%", "44%", "38%"].map(metric).join("")}</div>`) + panel(bar("130px", "head sub") + `<div class="sk-chart">${bar("100%", "area")}${`<div>${items(["58%", "82%"], ["46%", "74%"], ["64%", "68%"])}</div>`}</div>`),
    area: () => bar("100%", "area"),   // one map, photo or drawing: fills the box it is put in
    photos: () => `<div class="sk-grid sk-tiles">${bar("100%", "tile").repeat(8)}</div>`,
    form: () => panel(bar("140px", "head sub") + [["64px", "180px"], ["88px", "260px"], ["52px", "120px"], ["76px", "260px"], ["60px", "300px"], ["96px", "160px"]].map(field).join("")),
  };
  const said = () => typeof tr === "function" ? tr("読み込み中…") : "";   // not loaded yet while the app starts
  return (kind, label = said()) =>
    `<div class="skel" data-skel="${kind}" role="status"><div class="skel-body sk-${kind}" aria-hidden="true">${(Object.hasOwn(SHAPES, kind) ? SHAPES[kind] : SHAPES.rows)()}</div><p class="skel-say"><span>${label}</span></p></div>`;
})();

const loadingNote = (text) => `<div class="wait-note" role="status"><span class="wait-pill">${text}</span></div>`;

// key: which wait it is. at: { x, y } the middle, in window coordinates, or null for the place of a toast; small: no room for words.
const loadingMark = (() => {
  const marks = new Map();
  return {
    show(key, text, at, small = false) {
      let el = marks.get(key);
      if (!el?.isConnected) {
        el = document.createElement("div"); el.className = "wait-mark wait-pill"; el.setAttribute("role", "status");
        el.append(document.createElement("span"));
        document.body.append(el); marks.set(key, el);
        if (el.showPopover) { el.popover = "manual"; el.showPopover(); }   // above an open dialog as well
      }
      if (el.firstChild.textContent !== text) el.firstChild.textContent = text;
      el.toggleAttribute("data-small", small); el.toggleAttribute("data-low", !at);
      el.style.left = at ? `${Math.round(at.x)}px` : ""; el.style.top = at ? `${Math.round(at.y)}px` : "";
    },
    hide(key) { marks.get(key)?.remove(); marks.delete(key); },
    keep(keys, prefix) { for (const key of [...marks.keys()]) if (key.startsWith(prefix) && !keys.has(key)) this.hide(key); },
  };
})();
const LOADING_OVER = "#drawer, dialog, .ds-modal, .m-sheet-bg";   // what lies over the page
// The part of the window a box can use: on a phone, not under the tabs
function loadingBox(el) {
  const r = el && el !== document.body ? el.getBoundingClientRect() : { left: 0, right: innerWidth, top: 0, bottom: innerHeight };
  const tabs = document.querySelector("body > .m-tabs"), floor = tabs?.getClientRects().length && !el?.closest(LOADING_OVER) ? tabs.getBoundingClientRect().top : innerHeight;
  return { left: Math.max(r.left, 0), right: Math.min(r.right, innerWidth), top: Math.max(r.top, 0), bottom: Math.min(r.bottom, floor), floor };
}

// A reload: the shape of the screen named in the address, from the first frame until boot.js draws it.
function startupShape() {
  if (!("started" in document.documentElement.dataset)) return;   // a fresh start shows the mark (startup.css)
  const route = location.hash.replace(/^#\/?/, "").split("?")[0] || "chat";
  document.getElementById("view").innerHTML = loadingShape(["chat", "docs", "bots"].includes(route) ? route : "page");
}
// The first screen is drawn: the mark gives way to it.
function startupDone() {
  const mark = document.getElementById("startup"); if (!mark || mark.dataset.done) return;
  mark.dataset.done = "";
  if (!mark.getClientRects().length) { mark.remove(); return; }
  mark.animate({ opacity: [getComputedStyle(mark).opacity, 0] }, { duration: 260, easing: "ease-out", fill: "forwards" }).finished.finally(() => mark.remove());
}
addEventListener("load", startupDone);   // even when a script failed on the way

// A conversation on its way: bubbles from both sides.
const loadingChat = (cls) => `<div class="${cls} chat-loading skel" data-skel="chat" role="status"><div class="skel-body chat-skel" aria-hidden="true">${["u", "a3", "u", "a2"].map((k) =>
  `<div class="chat-skel-row ${k[0]}">${"<i></i>".repeat(+k[1] || 1)}</div>`).join("")}</div><p class="skel-say"><span>${tr("読み込み中…")}</span></p></div>`;

(() => {
  const live = new Map();   // shape → { kind, screen, born, parent, rect, scroll }
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const found = document.getElementsByClassName("skel");
  const screen = () => document.getElementById("view")?.dataset.route ?? (typeof M !== "undefined" ? M.tab : "");

  // The light starts at the top left of the window and reaches each bar by its distance.
  function light(el, now) {
    const at = [...el.querySelectorAll("i")].map((bar) => { const r = bar.getBoundingClientRect(); return [bar, r.left * .5 + r.top * .9]; });
    for (const [bar, distance] of at) bar.style.setProperty("--light", `${Math.round(distance % LOADING_WAVE_MS - now % LOADING_WAVE_MS - LOADING_WAVE_MS)}ms`);
  }
  const place = (el, s) => { s.rect = el.getBoundingClientRect(); s.scroll = scrollY; };

  // The content is already underneath; the old shape stays on top for a moment and fades out.
  function melt(el, s) {
    if (s.parent.closest("#drawer, dialog, .ds-modal, .m-sheet-bg") && s.parent.isConnected) {   // above the page: nothing can be laid over them
      for (const child of s.parent.children) child.animate({ opacity: [.2, 1] }, { duration: 260, easing: "ease-out" });
      return;
    }
    if (!s.rect.width || s.scroll !== scrollY || s.width !== innerWidth) return;
    el.classList.replace("skel", "skel-ghost");
    el.removeAttribute("role"); el.setAttribute("aria-hidden", "true"); el.inert = true;
    el.querySelector(".skel-say")?.remove();
    Object.assign(el.style, { left: `${s.rect.left}px`, top: `${s.rect.top}px`, width: `${s.rect.width}px`, height: `${s.rect.height}px` });
    document.body.append(el);
    el.animate({ opacity: [1, 0] }, { duration: 320, easing: "ease-out", fill: "forwards" }).finished.finally(() => el.remove());
  }

  const rootOf = (el) => el.closest(LOADING_OVER) || el.closest("#view, #m-view") || document.body;
  // Nothing of the page comes below this: the wait has the rest of the window to itself.
  function last(el, root, bottom) {
    for (let at = el; at && at !== root; at = at.parentElement) {
      for (let next = at.nextElementSibling; next; next = next.nextElementSibling) {
        const r = next.getBoundingClientRect();
        if (r.width && r.height && r.top >= bottom - 4 && getComputedStyle(next).position !== "fixed") return false;
      }
    }
    return true;
  }
  // Shapes with the same words are one wait: one mark, in the middle of all they cover.
  let ids = 0, timer = 0; const id = new WeakMap(), numbered = (el) => { if (!id.has(el)) id.set(el, ++ids); return id.get(el); };
  function say() {
    const now = performance.now(), groups = new Map(), shown = new Set();
    if (!live.size) { clearInterval(timer); timer = 0; return loadingMark.keep(shown, "shape"); }
    for (const [el, s] of live) {
      const text = el.querySelector(".skel-say")?.textContent.trim(), r = el.getBoundingClientRect();
      if (!text || now - s.born < LOADING_SAY_MS || !r.width || !r.height) continue;
      const root = rootOf(el), key = `shape ${numbered(root)} ${text}`, g = groups.get(key);
      if (!g) groups.set(key, { root, text, low: el, left: r.left, right: r.right, top: r.top, bottom: r.bottom });
      else {
        if (r.bottom > g.bottom) g.low = el;
        Object.assign(g, { left: Math.min(g.left, r.left), right: Math.max(g.right, r.right), top: Math.min(g.top, r.top), bottom: Math.max(g.bottom, r.bottom) });
      }
    }
    for (const [key, g] of groups) {
      const box = loadingBox(g.root);
      if (!g.root.matches(LOADING_OVER)) box.bottom = box.floor;   // a short page still has the whole window
      const left = Math.max(g.left, box.left), right = Math.min(g.right, box.right), top = Math.max(g.top, box.top);
      const wide = g.right - g.left > (box.right - box.left) * .7;
      const bottom = wide && last(g.low, g.root, g.bottom) ? box.bottom : Math.min(g.bottom, box.bottom);
      if (bottom - top < 16 || right - left < 16) continue;   // scrolled away
      const at = { x: (left + right) / 2, y: (top + bottom) / 2 }, over = document.elementFromPoint(at.x, at.y)?.closest(LOADING_OVER);
      if (over && !g.root.contains(over)) continue;   // something else was opened over it
      shown.add(key); loadingMark.show(key, g.text, at, right - left < 130);
    }
    loadingMark.keep(shown, "shape");
  }
  addEventListener("scroll", () => { if (live.size) say(); }, { capture: true, passive: true });
  addEventListener("resize", () => { if (live.size) say(); });

  // One map, photo or drawing that is the whole page fills the window.
  function fill(el) {
    if (el.dataset.skel !== "area" || el.closest(`.panel, .ds-card, ${LOADING_OVER}`)) return;
    const root = rootOf(el), box = loadingBox(root), r = el.getBoundingClientRect();
    if (r.width > (box.right - box.left) * .7 && r.height < 200 && last(el, root, r.bottom)) Object.assign(el.style, { borderRadius: "16px", height: `${Math.max(126, Math.round(box.floor - r.top - 24))}px` });
  }

  function sync() {
    if (!found.length && !live.size) return;
    const now = performance.now(), gone = [];
    for (const [el, s] of live) if (!el.isConnected) { live.delete(el); gone.push([el, s]); }
    for (const el of found) {
      if (live.has(el)) continue;
      const kind = el.dataset.skel, i = gone.findIndex(([, s]) => s.kind === kind && (s.screen === screen() || !s.screen));
      const born = i < 0 ? now : gone.splice(i, 1)[0][1].born;   // repainted while still loading: same clock
      const s = { kind, born, screen: screen(), parent: el.parentElement, width: innerWidth };
      live.set(el, s);
      el.style.setProperty("--age", `${Math.round(born - now)}ms`);
      fill(el); place(el, s); light(el, now);
      el.addEventListener("animationend", (e) => { if (e.target === el) place(el, s); });
    }
    if (live.size) timer ||= setInterval(say, 100);
    say();
    if (reduce.matches) return;
    for (const [el, s] of gone) if ((s.screen === screen() || !s.screen) && now - s.born > LOADING_SETTLED_MS && ![...live.values()].some((x) => x.parent === s.parent)) melt(el, s);
  }
  new MutationObserver(sync).observe(document.documentElement, { childList: true, subtree: true });
})();

/** Passes a request through and shows a small mark while the person waits for it. Work nobody pressed for (a poll) stays silent.
 * o.saving: say "Saving…". o.inPack: count only presses inside the open screen, not in the chat or the menu beside it. */
const loadingWait = (() => {
  const INSIDE = "#view, #drawer, dialog, .ds-modal, #m-view, .m-sheet, .m-toast", SHOWN = ".skel, .motion-loading, .motion-spinner, .ds-refresh[aria-busy=true]";
  const LINK_MS = 300, PRESS_MS = 1200;   // requests this close to each other, or to the press, belong to the same wait
  let pressed = Infinity, inside = false;   // Infinity: the first request of a page counts, however late its scripts came
  let since = 0, ended = -Infinity, saving = false, timer = 0;
  const jobs = new Set();
  const press = (e) => {
    if (e.type === "keydown" && (e.key !== "Enter" || e.isComposing)) return;
    pressed = performance.now(); inside = !!e.target.closest?.(INSIDE);
  };
  for (const type of ["click", "change", "submit", "drop", "keydown"]) addEventListener(type, press, { capture: true, passive: true });

  addEventListener("hashchange", () => {   // moving to a screen waits for that screen, no longer for the one before
    pressed = performance.now(); inside = true; jobs.clear(); ended = -Infinity; hide();
  });

  const say = (text) => window.DSUI?.t ? DSUI.t(text) : typeof tr === "function" ? tr(text) : text;
  const told = () => [...document.querySelectorAll(SHOWN)].some((el) => el.getClientRects().length && (window.DayShirube || el.closest(INSIDE)));
  function hide() {
    clearInterval(timer); timer = 0;
    loadingMark.hide("wait");
  }
  function look() {
    const now = performance.now();
    if (!jobs.size && now - ended >= LINK_MS) return hide();
    if (!jobs.size || now - since < LOADING_WAIT_MS) return;
    if (told()) return loadingMark.hide("wait");
    if (saving) return loadingMark.show("wait", say("保存中…"), null);   // the page stays readable: beside the place of its toast
    const over = [...document.querySelectorAll("dialog:modal, .ds-modal, .m-sheet")].filter((el) => el.getClientRects().length).pop();
    const box = loadingBox(over || document.querySelector(window.DayShirube ? "body" : "#view, #m-view"));
    if (!over) box.bottom = box.floor;
    loadingMark.show("wait", say("読み込み中…"), { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 });
  }
  return (job, o = {}) => {
    const now = performance.now(), linked = jobs.size > 0 || now - ended < LINK_MS;
    pressed = Math.min(pressed, now);
    if (!linked && (now - pressed > PRESS_MS || o.inPack && !inside)) return job;
    if (!linked) since = now;
    saving = !!o.saving;
    jobs.add(job);
    timer ||= setInterval(look, 100);
    const done = () => { if (jobs.delete(job)) ended = performance.now(); };
    job.then(done, done);
    return job;
  };
})();
