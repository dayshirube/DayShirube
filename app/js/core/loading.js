/* Loading screens: the shape of what is coming, in place of a "Loading…" line in an empty page.
 *
 * loadingShape(kind) returns the HTML. Three rules keep it calm:
 *   - a fast load shows nothing (the shape fades in after a short wait, the words only when it takes long)
 *   - one light crosses the whole screen: every bar is timed from where it sits, not from its own start
 *   - the shape melts into the content that replaces it, with no blank frame in between
 * Packs use it through DSUI.loading; inside a pack frame the server adds this file (tools/packs.py frame_file).
 * Repaints while still loading keep the same clock, so the shape does not blink. Styles: loading.css. */
"use strict";

const LOADING_WAVE_MS = 2200;    // one pass of the light; matches skel-light in loading.css
const LOADING_SETTLED_MS = 500;  // the shape is fully visible from here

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
      place(el, s); light(el, now);
      el.addEventListener("animationend", (e) => { if (e.target === el) place(el, s); });
    }
    if (reduce.matches) return;
    for (const [el, s] of gone) if ((s.screen === screen() || !s.screen) && now - s.born > LOADING_SETTLED_MS && ![...live.values()].some((x) => x.parent === s.parent)) melt(el, s);
  }
  new MutationObserver(sync).observe(document.documentElement, { childList: true, subtree: true });
})();
