/* Points at the places of the Today screen that a reply talks about.
 * The AI writes [words](#point:2026-12-17/13:00) (instructions: tools/screen_point.py). The link becomes a small numbered
 * button; when the reply to a question from the small chat window (screen-chat.js) arrives, the same numbers light up on
 * the screen. When the AI wrote no links, the task IDs and slot times it mentions light up instead, without numbers.
 * Nothing is dimmed or blocked, and pointing never changes data. */
"use strict";

const screenPoint = (() => {
  const MAX = 3, SHOW_MS = 9000;
  const SPEC = /^#point:(?:(\d{4}-\d{2}-\d{2})\/)?([\w:-]{1,40})$/;   // the AI often leaves the day out
  const PLACES = {
    now: ".now-card", goals: ".hero .goals", timeline: ".tl-panel, .personal-timeline-panel", focus: "#sec-focus", load: ".cap-panel",
    waiting: "#sec-waiting", over: '.stat[data-jump="over"]',
  };
  let shown = null;   // { items: [{ spec, n, ring }], layer, until, raf }

  const place = (at) => /^\d{1,2}:\d{2}$/.test(at) || Object.hasOwn(PLACES, at) || /^[A-Z][A-Z0-9]*-\d+$/.test(at);
  const parse = (href) => { const m = SPEC.exec(href || ""); return m && place(m[2]) ? { day: m[1] || "", at: m[2] } : null; };
  const visible = (el) => !!el?.getClientRects().length;

  /** The element a place name stands for, on the day being shown. A place without a day means the day on the screen. */
  function find({ day, at }) {
    const view = $("#view");
    if (view?.dataset.route !== "today" || (day && iso(VDAY()) !== day)) return null;
    const pick = (selector) => [...view.querySelectorAll(selector)].find((el) => visible(el) && !el.closest("#screenChat")) || null;
    if (/^\d{1,2}:\d{2}$/.test(at)) {
      const t = hm(at);
      const blocks = [...view.querySelectorAll(".timeline .tl-block[data-s]")].filter((el) => visible(el) && +el.dataset.s <= t && t < +el.dataset.e);
      // The block that starts then wins; otherwise the shortest one around that time
      return blocks.sort((a, b) => (+b.dataset.s === t) - (+a.dataset.s === t) || (a.dataset.e - a.dataset.s) - (b.dataset.e - b.dataset.s))[0] || null;
    }
    if (Object.hasOwn(PLACES, at)) return pick(PLACES[at]);
    const task = `[data-task="${at}"]`;
    return pick(`#sec-focus ${task}`) || pick(`.stack ${task}`) || pick(`.timeline .tl-block${task}`) || pick(task);
  }

  /** Turns point links in a reply into numbered buttons. The same place keeps one number. */
  function decorate(root, complete) {
    const numbers = new Map();
    for (const a of root.querySelectorAll('a[href^="#point:"]')) {
      const href = a.getAttribute("href");
      if (!parse(href) || (!numbers.has(href) && numbers.size >= MAX)) { a.replaceWith(...a.childNodes); continue; }
      if (!numbers.has(href)) numbers.set(href, numbers.size + 1);
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chat-point";
      b.dataset.screenPoint = href;
      b.dataset.n = numbers.get(href);
      b.disabled = !complete;
      b.title = tr("「今日」の画面でこの場所を示す");
      b.append(...a.childNodes);
      a.replaceWith(b);
    }
  }

  function clear() {
    if (!shown) return;
    cancelAnimationFrame(shown.raf);
    const { layer } = shown;
    shown = null;
    layer.classList.remove("on");
    setTimeout(() => layer.remove(), MOTION_REDUCE.matches ? 0 : 260);
  }

  /** Brings the target into the part of the screen that the chat window leaves free. */
  function reveal(el) {
    const behavior = MOTION_REDUCE.matches ? "auto" : "smooth";
    let shift = 0;
    const inner = el.closest(".tl-scroll");
    if (inner && el !== inner) {
      const a = el.getBoundingClientRect(), b = inner.getBoundingClientRect();
      if (a.top < b.top || a.bottom > b.bottom) {   // a timetable that already shows the slot stays still
        const want = inner.scrollTop + a.top - b.top - Math.max(12, (b.height - a.height) / 2);
        const top = Math.max(0, Math.min(inner.scrollHeight - inner.clientHeight, want));
        shift = top - inner.scrollTop;
        inner.scrollTo({ top, behavior });
      }
    }
    const r = el.getBoundingClientRect(), top = r.top - shift, bottom = r.bottom - shift;
    const chat = $("#screenChat")?.getBoundingClientRect();
    const free = { top: 76, bottom: chat && r.right > chat.left && r.left < chat.right ? chat.top - 16 : innerHeight - 24 };
    if (top >= free.top && bottom <= free.bottom) return;
    const height = bottom - top, room = free.bottom - free.top;
    scrollBy({ top: height > room ? top - free.top : top - free.top - (room - height) / 2, behavior });
  }

  /** Cuts the chat window out of the layer. z-index cannot do it: the window sits in another stacking context. */
  function cutout() {
    const c = $("#screenChat")?.getBoundingClientRect();
    if (!c?.width) return "none";
    const k = 20, w = c.width - 2 * k, h = c.height - 2 * k;   // k: the corner radius of the window (screen-chat.css)
    return `path(evenodd, "M0 0H${innerWidth}V${innerHeight}H0Z M${c.left + k} ${c.top}h${w}a${k} ${k} 0 0 1 ${k} ${k}v${h}a${k} ${k} 0 0 1 ${-k} ${k}h${-w}a${k} ${k} 0 0 1 ${-k} ${-k}v${-h}a${k} ${k} 0 0 1 ${k} ${-k}Z")`;
  }

  function frame() {
    if (!shown) return;
    if (Date.now() > shown.until || route() !== "today") { clear(); return; }
    shown.layer.style.clipPath = cutout();
    for (const item of shown.items) {
      // Repaints replace the elements, so look the place up again when it is gone
      if (!item.el?.isConnected) item.el = find(item.spec);
      const r = item.el && tourRect(item.el), s = item.ring.style;
      const on = !!r && r.right - r.left > 8 && r.bottom - r.top > 8;
      item.ring.classList.toggle("off", !on);
      if (!on) continue;
      const left = Math.max(4, r.left - 5), top = Math.max(4, r.top - 5);
      s.transform = `translate(${left}px, ${top}px)`;
      s.width = `${Math.min(innerWidth - 4, r.right + 5) - left}px`;
      s.height = `${Math.min(innerHeight - 4, r.bottom + 5) - top}px`;
    }
    shown.raf = requestAnimationFrame(frame);
  }

  /** Lights up the places. Returns how many of them are on the screen. */
  function show(links) {
    clear();
    const items = links.map(({ href, n }) => ({ spec: parse(href), n })).filter((x) => x.spec && (x.el = find(x.spec)));
    if (!items.length) return 0;
    const layer = document.createElement("div");
    layer.className = "screen-point";
    layer.setAttribute("aria-hidden", "true");
    for (const item of items) {
      item.ring = document.createElement("i");
      if (item.n) item.ring.dataset.n = item.n;
      const radius = parseFloat(getComputedStyle(item.el).borderTopLeftRadius) || 8;
      item.ring.style.borderRadius = `${Math.min(24, radius + 5)}px`;
      layer.append(item.ring);
    }
    document.body.append(layer);
    shown = { items, layer, until: Date.now() + SHOW_MS, raf: 0 };
    reveal(items[0].el);
    frame();
    requestAnimationFrame(() => layer.classList.add("on"));
    return items.length;
  }

  /** What the server tells the AI: the question comes from the Today screen, showing this day. */
  const context = (msgs) => (route() === "today" && screenChat.holds(msgs) ? { route: "today", day: iso(VDAY()) } : undefined);

  /** Places a reply without links talks about: task IDs and the start times of slots, in the order they appear. */
  function mentioned(text) {
    const template = document.createElement("template"), day = iso(VDAY()), found = new Map();
    template.innerHTML = mdHtml(text);
    for (const el of template.content.querySelectorAll("pre")) el.remove();   // choices, cards and code
    for (const [at] of template.content.textContent.matchAll(/(?<![\w:-])(?:[A-Z][A-Z0-9]*-\d+|\d{1,2}:\d{2})(?![\w:])/g)) {
      const spec = { day, at }, el = find(spec);
      if (!el || [...found.values()].includes(el) || (at.includes(":") && +el.dataset.s !== hm(at))) continue;
      found.set(`#point:${day}/${at}`, el);
      if (found.size === MAX) break;
    }
    return [...found.keys()].map((href) => ({ href }));
  }

  /** A reply has arrived: point once, only if its question is still open beside the screen. */
  function arrived(msgs) {
    if (route() !== "today" || !screenChat.holds(msgs)) return;
    // Read the text, not the page: the reply may still be appearing letter by letter
    const turn = msgs.slice(msgs.findLastIndex((m) => m.role === "user") + 1);
    const replies = turn.filter((m) => m.role === "assistant" && m.text);
    const reply = replies.findLast((m) => m.text.includes("](#point:")) || replies.at(-1);
    if (!reply) return;
    const template = document.createElement("template");
    template.innerHTML = mdHtml(reply.text);
    decorate(template.content, true);
    const links = new Map([...template.content.querySelectorAll("[data-screen-point]")].map((b) => [b.dataset.screenPoint, { href: b.dataset.screenPoint, n: b.dataset.n }]));
    if (!show([...links.values()]) && !links.size) show(mentioned(reply.text));
  }

  async function press(b) {
    const spec = parse(b.dataset.screenPoint), link = { href: b.dataset.screenPoint, n: b.dataset.n };
    if (!spec) return;
    if (route() !== "today" || (spec.day && iso(VDAY()) !== spec.day)) {
      if (spec.day) state.day = spec.day === iso(TODAY) ? null : spec.day;
      if (route() === "today") render(false);
      else location.hash = "#/today";
      for (let i = 0; i < 40 && $("#view").dataset.route !== "today"; i++) await new Promise((resolve) => setTimeout(resolve, 50));
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
    if (!show([link])) toast(tr("この場所は、いまの画面には出ていません"));
  }

  document.addEventListener("click", (e) => {
    const b = e.target instanceof Element && e.target.closest("[data-screen-point]");
    if (b) { if (!b.disabled) press(b); return; }
    if (shown && !(e.target instanceof Element && e.target.closest("#screenChat"))) clear();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") clear(); });
  return { decorate, context, arrived, show, clear };
})();
