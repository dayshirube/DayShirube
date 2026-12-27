/* Step-by-step guide that lights up a place on the screen and explains it right there.
 * The AI writes a ```guide block (docs/chat-content.md); app/js/features/chat-guide.js opens the screen and calls run().
 * The same file runs in two places:
 *   the app window (and the screen beside the chat) … window.guideRunner.run(spec, { at, labels })
 *   a pack frame (sandboxed, other origin) … the app posts { dayshirube: 1, guide: { spec, at, labels } } (tools/packs.py injects this file)
 * A guide never changes data. It only presses tabs to reach a page ("go"); every other press is the person's. */
"use strict";
(() => {
  if (window.guideRunner) return;
  const INFRAME = window.parent !== window && location.pathname.includes("/pack-frame/");
  const MAX_STEPS = 12, FIND_MS = 6000, Z = 2147483000;
  const REDUCE = matchMedia("(prefers-reduced-motion: reduce)");
  const DEFAULT_LABELS = { back: "戻る", next: "次へ", done: "完了", close: "案内を閉じる", missing: "この場所は、いまの画面に見当たりません。画面が変わると光ります。",
    again: "もう一度見る", empty: "（空）", here: "ここを押す", skip: "飛ばす",
    press: "囲んだ所を押すと、次へ進みます", pressLast: "囲んだ所を押すと、案内が終わります", opening: "場所が開くのを待っています…" };
  const PRESS = 'button, a[href], summary, [role="button"], [role="tab"], [role="menuitem"]';
  /** The step is done by pressing the lit place, so the guide waits for that press instead of offering "next". */
  const byPress = (step, el) => !step.el && !!step.target && (step.next === "click" || !!el?.matches(PRESS));
  // Only these are pressed for the person: tabs, tab groups and sidebar links. They change the page shown, never data.
  const GO = '[role="tab"], .ds-tab-groups [data-group], [role="group"] > button[aria-pressed], #nav a[data-route], .sub-nav a, [data-sub-route], .pk-tabs a';
  const PICK = 'button, a[href], [role="tab"], [role="button"], summary, label, tr, li, [data-act], th, dt, h1, h2, h3, h4, [tabindex]:not([tabindex="-1"])';
  const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const shown = (el) => !!el?.isConnected && el.getClientRects().length > 0 && !el.closest("[data-guide-ui]");
  const POPOVER = typeof HTMLElement.prototype.showPopover === "function";
  const SPRING = "cubic-bezier(.34, 1.4, .5, 1)", SMOOTH = "cubic-bezier(.22, 1, .36, 1)";
  const moving = () => !REDUCE.matches;
  const fx = (el, frames, opts) => { if (!moving() || !el?.animate) return null; try { return el.animate(frames, opts); } catch { return null; } };
  // A tour (js/core/act-show.js) is a run whose steps hold elements instead of words to look for: { el, say, auto, list, press }
  let run = null;   // { spec, i, labels, ring, halo, bubble, el, raf, timer, onClick, onKey, onStep, onEnd }

  function clean(spec) {
    if (!spec || typeof spec !== "object" || !Array.isArray(spec.steps)) return null;
    const target = (t) => typeof t === "string" ? { text: t.slice(0, 120) }
      : t && typeof t === "object" ? Object.fromEntries(["text", "in", "label", "selector"].filter((k) => typeof t[k] === "string").map((k) => [k, t[k].slice(0, 160)])) : null;
    const steps = spec.steps.slice(0, MAX_STEPS).map((s) => s && typeof s === "object" && {
      say: norm(s.say).slice(0, 400), go: (Array.isArray(s.go) ? s.go : s.go ? [s.go] : []).filter((x) => typeof x === "string").slice(0, 4).map((x) => norm(x).slice(0, 60)),
      target: target(s.target), next: s.next === "click" ? "click" : "", screen: typeof s.screen === "string" ? norm(s.screen).slice(0, 60) : "",
    }).filter((s) => s && (s.say || s.target));
    return steps.length ? { title: norm(spec.title).slice(0, 80), steps } : null;
  }

  // ---------- Finding the place ----------
  function byText(text, inTag, root) {
    const want = norm(text);
    if (!want) return null;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => n.nodeValue.includes(want.slice(0, 2)) && norm(n.nodeValue).includes(want) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP,
    });
    const hits = [];
    for (let n = walker.nextNode(); n && hits.length < 200; n = walker.nextNode()) if (shown(n.parentElement)) hits.push(n.parentElement);
    // Words that are the whole label beat words inside a longer one ("申告" over "決算・申告"); "in" must hold
    const fits = (el) => !inTag || el.closest(inTag);
    let hit = hits.find((el) => fits(el) && norm(el.textContent) === want) || hits.find(fits) || (!inTag && hits[0]);
    if (!hit) {   // the words run over several elements: take the smallest one that holds all of them
      let best = null;
      for (const el of root.querySelectorAll(inTag ? `${inTag}, ${PICK}` : PICK)) {
        if (!shown(el) || !fits(el) || !norm(el.textContent).includes(want)) continue;
        if (!best || el.textContent.length < best.textContent.length) best = el;
      }
      hit = best;
    }
    if (!hit) return null;
    if (inTag) return hit.closest(inTag);
    const near = hit.closest(PICK);
    return near && near.textContent.length < hit.textContent.length + 200 ? near : hit;
  }
  function byLabel(text, root) {
    const want = norm(text);
    for (const label of root.querySelectorAll("label, th, dt, legend, .ds-label, [class*='label']")) {
      if (!shown(label) || !norm(label.textContent).includes(want)) continue;
      const control = label.control || label.querySelector("input, select, textarea")
        || label.parentElement?.querySelector("input, select, textarea") || label.nextElementSibling?.querySelector?.("input, select, textarea");
      if (shown(control)) return control;
      if (label.tagName !== "TH" && label.tagName !== "DT") return label;
    }
    return [...root.querySelectorAll("input, select, textarea, button")]
      .find((el) => shown(el) && (norm(el.getAttribute("aria-label")).includes(want) || norm(el.getAttribute("placeholder")).includes(want))) || null;
  }
  function findIn(root, t) {
    if (t.selector) { try { const el = [...root.querySelectorAll(t.selector)].find(shown); if (el) return el; } catch { /* a bad selector falls back to words */ } }
    if (t.label) { const el = byLabel(t.label, root); if (el) return el; }
    return t.text ? byText(t.text, t.in, root) : null;
  }
  /** The place on screen. What a modal dialog covers cannot be pressed, so the dialog is searched first. */
  function find(t) {
    if (!t) return null;
    const top = host();
    return (top !== document.body && findIn(top, t)) || findIn(document.body, t);
  }
  const selected = (el) => el.getAttribute("aria-selected") === "true" || el.getAttribute("aria-pressed") === "true" || el.getAttribute("aria-current") === "page" || el.classList.contains("on");
  async function go(names) {
    for (const name of names) {
      let el = null;
      for (let end = Date.now() + 8000; !el && Date.now() < end; await wait(120)) {
        el = [...document.querySelectorAll(GO)].find((x) => shown(x) && norm(x.textContent).startsWith(name));
      }
      if (!el) return false;
      if (!selected(el)) { await point(el); el.click(); await wait(260); }
    }
    if (run?.cursor) run.cursorOff = setTimeout(() => run?.cursor && css(run.cursor, { opacity: "0" }), 500);
    return true;
  }

  // ---------- Drawing ----------
  function css(el, styles) { Object.assign(el.style, styles); return el; }
  function make(tag, styles, text) { const el = css(document.createElement(tag), styles); if (text != null) el.textContent = text; return el; }
  const accent = () => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#2f6fed";
  function button(text, primary) {
    const b = make("button", {
      font: "inherit", fontSize: "13px", padding: "5px 12px", borderRadius: "8px", cursor: "pointer",
      border: primary ? "1px solid transparent" : "1px solid var(--line, rgba(0,0,0,.15))",
      background: primary ? accent() : "transparent", color: primary ? "#fff" : "inherit",
    }, text);
    b.type = "button";
    return b;
  }
  // A popover sits in the top layer, so the light stays above modal dialogs and toasts; undo the browser's popover look
  function onTop(el) {
    el.dataset.guideUi = "1"; el.setAttribute("translate", "no");
    if (POPOVER) { el.popover = "manual"; css(el, { inset: "auto", left: "0", top: "0", margin: "0", overflow: "visible" }); }
    return el;
  }
  // The pointer that presses for the person, so they see what was done
  function pointer() {
    const cursor = make("div", { position: "fixed", left: "0", top: "0", zIndex: Z + 2, pointerEvents: "none", opacity: "0",
      transition: moving() ? `transform .5s ${SMOOTH}, opacity .2s` : "none", filter: "drop-shadow(0 2px 3px rgba(15, 23, 42, .35))" });
    cursor.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" style="display:block"><path d="M4 2.5 19.5 12l-6.8 1.6 3.9 7.1-2.6 1.4-3.9-7.2L5 19.6z" fill="#fff" stroke="#1f2937" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    onTop(cursor);
    cursor.setAttribute("aria-hidden", "true");
    return css(cursor, { padding: "0", background: "transparent", border: "0" });
  }
  function layer(strong) {
    // Position and size follow a spring in frame(); CSS only fades
    const ring = make("div", { position: "fixed", left: "0", top: "0", pointerEvents: "none", zIndex: Z, borderRadius: "10px",
      border: `${strong ? 3 : 2}px solid ${accent()}`, boxShadow: strong ? "0 0 0 3px #fff, 0 0 0 9999px rgba(15, 23, 42, .5)" : "0 0 0 9999px rgba(15, 23, 42, .16)", transition: moving() ? "opacity .25s, border-radius .3s" : "none",
      opacity: "0" });
    const halo = make("div", { position: "absolute", inset: "-2px", borderRadius: "inherit", border: `2px solid ${accent()}` });
    const here = make("div", { position: "absolute", left: "-3px", display: "none", padding: "3px 10px", borderRadius: "999px", whiteSpace: "nowrap",
      background: accent(), color: "#fff", font: "600 12px/18px system-ui, sans-serif", boxShadow: "0 0 0 2px #fff" });
    ring.append(halo, here);
    const bubble = make("div", { position: "fixed", left: "0", top: "0", zIndex: Z + 1, boxSizing: "border-box",
      maxWidth: "min(320px, 100vw - 16px)", minWidth: "min(220px, 100vw - 16px)", overflowWrap: "anywhere", whiteSpace: "normal",
      padding: "12px 14px", borderRadius: "12px", background: "var(--surface, #fff)", color: "var(--ink, #1f2937)", font: "var(--font, 14px system-ui, sans-serif)", fontSize: "14px",
      lineHeight: "1.55", border: "1px solid var(--line, rgba(0,0,0,.12))", boxShadow: "0 10px 30px rgba(15, 23, 42, .22)", opacity: "0",
      transition: moving() ? "opacity .2s" : "none" });
    // The bar on top fills as the steps go; the arrow points at the place. Both stay while the words change.
    const track = make("div", { position: "relative", height: "3px", margin: "-12px -14px 10px", borderRadius: "12px 12px 0 0", overflow: "hidden", background: "var(--line, rgba(0,0,0,.08))" });
    const bar = make("div", { height: "100%", width: "0", background: accent(), borderRadius: "0 3px 3px 0", transition: moving() ? `width .45s ${SMOOTH}` : "none" });
    track.append(bar);
    const content = make("div", { position: "relative" });
    const arrow = make("div", { position: "absolute", width: "12px", height: "12px", left: "20px", background: "var(--surface, #fff)",
      border: "1px solid var(--line, rgba(0,0,0,.12))", transform: "rotate(45deg)", display: "none", pointerEvents: "none" });
    bubble.append(arrow, track, content);   // the arrow goes under the bar, so it reads as one shape
    const cursor = pointer();
    for (const el of [ring, bubble]) onTop(el);
    css(ring, { padding: "0", background: "transparent" });
    ring.setAttribute("aria-hidden", "true");
    bubble.setAttribute("role", "dialog");
    fx(halo, [{ opacity: 0.9, transform: "scale(1)" }, { opacity: 0, transform: "scale(1.12)" }], { duration: 1400, iterations: Infinity, easing: "ease-out" });
    return { ring, halo, here, bubble, bar, content, arrow, cursor, spring: {} };
  }
  /** state: "" the place is lit, "opening" it has not come up yet, "missing" it did not come up. */
  function fill(state) {
    const { spec, i, labels, bubble, content } = run, step = spec.steps[i], last = i === spec.steps.length - 1;
    const turned = run.filled !== i, forward = run.filled == null || i > run.filled;
    run.filled = i;
    content.replaceChildren();
    run.bar.style.width = `${((i + 1) / spec.steps.length) * 100}%`;
    const head = make("div", { display: "flex", alignItems: "center", gap: "8px", fontSize: "12px", opacity: ".7", marginBottom: "4px" });
    head.append(make("span", { flex: "1", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, spec.title || ""), make("span", {}, `${i + 1} / ${spec.steps.length}`));
    const close = make("button", { border: "0", background: "transparent", color: "inherit", cursor: "pointer", fontSize: "16px", lineHeight: "1", padding: "0 2px" }, "×");
    close.type = "button"; close.setAttribute("aria-label", labels.close); close.onclick = () => stop();
    head.append(close);
    const opening = state === "opening", press = !opening && byPress(step, run.el);
    const words = make("div", opening ? { opacity: ".75" } : { fontWeight: step.el ? "" : "600" }, opening ? labels.opening : step.say);
    content.append(head, words);
    if (step.list) content.append(changes(step.list()));
    if (press && !state) content.append(make("div", { fontSize: "12px", marginTop: "4px", opacity: ".75" }, last ? labels.pressLast : labels.press));
    if (state === "missing") {
      const note = make("div", { fontSize: "12px", marginTop: "6px", opacity: ".75" }, labels.missing);
      content.append(note);
      fx(note, [{ opacity: 0.4 }, { opacity: 0.85 }], { duration: 1100, iterations: Infinity, direction: "alternate", easing: "ease-in-out" });
    }
    const row = make("div", { display: "flex", justifyContent: "flex-end", gap: "6px", marginTop: "10px" });
    if (step.el) {   // a tour moves on by itself, and its last step has no button: only the person's press on the lit place ends it
      if (step.press && i > 0) { const again = button(labels.again); again.onclick = () => show(0); row.append(again); content.append(row); }
    } else {
      if (i > 0) { const back = button(labels.back); back.onclick = () => show(i - 1); row.append(back); }
      const skip = opening || (state === "missing" ? !last : press);   // the lit place is the button to press; this is only a way past it
      if (!(skip && last)) {
        const next = button(skip ? labels.skip : last ? labels.done : labels.next, !skip);
        next.onclick = () => (last ? stop("done") : show(i + 1));
        row.append(next);
      }
      content.append(row);
    }
    bubble.setAttribute("aria-label", step.say);
    // The words slide in from the side the person is heading to
    if (turned) fx(words, [{ opacity: 0, transform: `translateX(${forward ? 14 : -14}px)` }, { opacity: 1, transform: "none" }], { duration: 300, easing: SMOOTH });
  }
  /** What was changed, as "name: before → now". The caller reads the values from the screen. */
  function changes(list) {
    const box = make("dl", { margin: "8px 0 0", display: "grid", gap: "6px", maxHeight: "38vh", overflowY: "auto" });
    for (const { name, from, to } of list) {
      const item = make("div", { padding: "6px 8px", borderRadius: "8px", background: "var(--surface-2, rgba(0,0,0,.04))" });
      const values = make("dd", { margin: "0", overflowWrap: "anywhere" });
      values.append(make(from ? "s" : "span", { opacity: ".6" }, from || run.labels.empty), make("span", { opacity: ".6" }, " → "), make("b", {}, to || run.labels.empty));
      item.append(make("dt", { fontSize: "12px", opacity: ".7" }, name), values);
      box.append(item);
    }
    return box;
  }
  // A soft spring: the light and the words glide to the next place and settle with a small overshoot
  function spring(key, target, dt, snap) {
    const o = run.spring[key] ||= { p: target, v: 0 };
    if (snap || !moving()) { o.p = target; o.v = 0; return target; }
    for (let t = dt; t > 0; t -= 16.7) { const f = Math.min(1, t / 16.7); o.v += ((target - o.p) * 0.15 - o.v * 0.32) * f; o.p += o.v * f; }
    if (Math.abs(target - o.p) < 0.3 && Math.abs(o.v) < 0.3) { o.p = target; o.v = 0; }
    return o.p;
  }
  /** The place, together with the list it has open (a month, a choice, a date): the person picks from it, so it stays lit and uncovered. */
  function area(el) {
    const r = el.getBoundingClientRect();
    const pick = [...document.querySelectorAll(".ds-pick.open")].find((p) => el.contains(p) || p.contains(el));
    const loose = el.matches('[aria-expanded="true"]') || el.querySelector('[aria-expanded="true"]') ? document.querySelectorAll(".ds-select-menu, .ds-field-menu") : [];
    const menu = [pick?.querySelector(".ds-pick-menu"), ...loose].find(shown);
    if (!menu) return r;
    const m = menu.getBoundingClientRect(), left = Math.min(r.left, m.left), top = Math.min(r.top, m.top);
    const right = Math.max(r.right, m.right), bottom = Math.max(r.bottom, m.bottom);
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }
  function place(dt = 16.7) {
    if (!run) return;
    const { ring, bubble, arrow } = run;
    let el = run.el;
    if (el && !shown(el)) {   // the page drew itself again, or the place was closed: look for it again
      el = run.el = null; run.lost = performance.now();
      const { turn, i, spec } = run;
      if (!spec.steps[i].el) queueMicrotask(() => { if (run?.turn === turn) seek(turn, false); });   // it may end this run: not in the middle of drawing
    }
    if (!el && run.lost && performance.now() - run.lost < 500) return;   // most redraws bring it straight back: do not blink
    const vw = innerWidth, vh = innerHeight, bw = bubble.offsetWidth, bh = bubble.offsetHeight;
    const appear = bubble.style.opacity !== "1";
    if (appear) css(bubble, { opacity: "1" });
    const glide = (x, y) => {
      bubble.style.transform = `translate(${spring("bx", x, dt, appear)}px, ${spring("by", y, dt, appear)}px)`;
      if (appear) { bubble.style.transformOrigin = run.el ? "20px 0" : "50% 0"; fx(bubble, [{ scale: 0.88, opacity: 0 }, { scale: 1, opacity: 1 }], { duration: 380, easing: SPRING }); }
    };
    if (!el) {
      ring.style.opacity = "0"; arrow.style.display = "none"; run.lit = false;
      glide(Math.max(8, (vw - bw) / 2), host() === document.body ? 16 : Math.max(16, vh - bh - 16));   // clear of a dialog's title and close button
      return;
    }
    const r = area(el), pad = 5;
    const left = Math.max(2, r.left - pad), top = Math.max(2, r.top - pad);
    const land = !run.lit;   // the light was off: it lands here instead of gliding from far away
    run.lit = true;
    const x0 = spring("rx", left, dt, land), y0 = spring("ry", top, dt, land);
    const w = spring("rw", Math.min(vw - 2, r.right + pad) - left, dt, land), h = spring("rh", Math.min(vh - 2, r.bottom + pad) - top, dt, land);
    css(ring, { transform: `translate(${x0}px, ${y0}px)`, width: `${Math.max(0, w)}px`, height: `${Math.max(0, h)}px`,
      borderRadius: `${Math.min(18, (parseFloat(getComputedStyle(el).borderTopLeftRadius) || 6) + pad)}px`, opacity: "1" });
    if (land) fx(ring, [{ scale: 1.35, opacity: 0 }, { scale: 1, opacity: 1 }], { duration: 460, easing: SPRING });
    const below = r.bottom + 14, above = r.top - 14 - bh;
    const under = below + bh < vh - 8, y = under ? below : above > 8 ? above : Math.max(8, vh - bh - 8);
    let x = Math.min(vw - bw - 8, Math.max(8, r.left));
    if (!under && above <= 8) {   // no room above or below: beside it
      if (r.right + 14 + bw < vw - 8) x = r.right + 14;
      else if (r.left - 14 - bw > 8) x = r.left - 14 - bw;
    }
    glide(x, y);
    if (run.here.style.display !== "none") css(run.here, { visibility: under && top <= 40 ? "hidden" : "visible", top: under ? "-34px" : "auto", bottom: under ? "auto" : "-34px" });
    // The arrow points at the middle of the place, on the side that faces it
    const facing = under || above > 8;
    css(arrow, facing ? {
      display: "block", left: `${Math.min(bw - 26, Math.max(14, r.left + Math.min(r.width, 240) / 2 - x - 6))}px`,
      top: under ? "-7px" : "auto", bottom: under ? "auto" : "-7px",
      borderWidth: under ? "1px 0 0 1px" : "0 1px 1px 0", borderStyle: "solid",
    } : { display: "none" });
  }
  // A ring of light that spreads from a point (where the person or the guide pressed)
  function ripple(x, y, big) {
    if (!moving()) return;
    const dot = make("div", { position: "fixed", left: `${x - 12}px`, top: `${y - 12}px`, width: "24px", height: "24px", borderRadius: "50%",
      border: `2px solid ${accent()}`, background: big ? "transparent" : `color-mix(in srgb, ${accent()} 25%, transparent)`, pointerEvents: "none", zIndex: Z + 2 });
    dot.dataset.guideUi = "1"; dot.setAttribute("aria-hidden", "true");
    if (POPOVER) { dot.popover = "manual"; css(dot, { inset: "auto", left: `${x - 12}px`, top: `${y - 12}px`, margin: "0", padding: "0", overflow: "visible" }); }
    host().append(dot);
    if (POPOVER) try { dot.showPopover(); } catch { /* shown */ }
    const a = fx(dot, [{ transform: "scale(.4)", opacity: 0.9 }, { transform: `scale(${big ? 4 : 2.6})`, opacity: 0 }], { duration: big ? 700 : 520, easing: "cubic-bezier(.2, .7, .3, 1)" });
    setTimeout(() => dot.remove(), big ? 720 : 540);
    return a;
  }
  async function point(el) {
    if (!run?.cursor || !moving()) return;
    clearTimeout(run.cursorOff);
    await travel(run.cursor, el, run.bubble.getBoundingClientRect(), () => !!run);
  }
  /** Moves a pointer to the place and presses there (looks only). It appears near "from" when it was hidden. */
  async function travel(c, el, from, still = () => true) {
    const r = el.getBoundingClientRect(), x = r.left + Math.min(r.width / 2, 60), y = r.top + r.height / 2;
    if (c.style.opacity !== "1") {   // appear near the words, then travel
      css(c, { transition: "none", transform: `translate(${from?.width ? from.left + from.width / 2 : x + 80}px, ${from?.width ? from.top + 20 : y + 80}px)` });
      c.getBoundingClientRect();
      css(c, { transition: `transform .5s ${SMOOTH}, opacity .2s`, opacity: "1" });
    }
    c.style.transform = `translate(${x - 4}px, ${y - 3}px)`;
    await wait(520);
    if (!still()) return;
    fx(c.firstElementChild, [{ transform: "scale(1)" }, { transform: "scale(.8)" }, { transform: "scale(1)" }], { duration: 240, easing: "ease-out" });
    ripple(x, y);
    await wait(140);
  }
  // A modal dialog makes the rest of the page inert and covers it: the light and its buttons must live inside the top one
  function host() {
    let top = null;
    try { for (const d of document.querySelectorAll("dialog[open]")) if (d.matches(":modal")) top = d; } catch { /* no :modal support */ }
    return top || document.body;
  }
  function mount() {
    const { ring, bubble, cursor } = run, to = host();
    if (ring.parentElement === to && bubble.parentElement === to && ring.isConnected) return;
    to.append(ring, bubble, cursor);
    if (POPOVER) for (const el of [ring, bubble, cursor]) { try { el.showPopover(); } catch { /* already shown */ } }
  }
  function frame(now) {
    if (!run) return;
    const dt = run.t && now ? Math.min(64, now - run.t) : 16.7;
    run.t = now;
    const step = run.spec.steps[run.i];
    // The lit button left the screen: the dialog was saved with the person's press, or closed without it
    if (step.press && !shown(step.el)) return stop(run.pressed ? "done" : undefined);
    // Pressed, but the dialog stayed and is not saving: it shows an error, which the words would cover
    if (step.press && run.pressed && Date.now() - run.pressed > 400 && !step.el.disabled) return stop();
    mount(); place(dt);
    run.raf = requestAnimationFrame(frame);
  }

  // ---------- Steps ----------
  async function show(i) {
    if (!run) return;
    if (run.away.includes(i)) {   // this step is on another screen: hand over to the app, which opens it and goes on there
      const onAway = run.onAway;
      run.onEnd = null; stop();
      try { onAway?.(i); } catch { /* the chat beside it was closed */ }
      return;
    }
    const turn = run.turn = (run.turn || 0) + 1, step = run.spec.steps[i];
    run.i = i; run.el = null; run.lost = 0; clearTimeout(run.timer);
    fill(step.target ? "opening" : "");
    try { run.onStep?.(i, run.spec.steps.length); } catch { /* the chat beside it was closed */ }
    if (step.el) {   // a tour: the place is known, and the keyboard stays where the person is typing
      if (!shown(step.el)) return stop();
      reveal(step.el, false);
      if (step.auto) run.timer = setTimeout(() => { if (run?.turn === turn) show(i + 1); }, step.auto);
      return;
    }
    if (step.go.length && !run.home) await go(step.go);   // the tabs are in the pack behind the dialog
    if (!run || run.turn !== turn) return;
    if (!step.target) { place(); return; }
    seek(turn);
  }
  /** Looks for the place of the current step until it is there: a page may still load, and a dialog may open later. */
  async function seek(turn, focus = true) {
    const token = run.seeking = {}, i = run.i, { target } = run.spec.steps[i], end = Date.now() + FIND_MS;
    let told = false, missing = false;
    const tell = (n) => { try { run.onSeek?.(n); } catch { /* the app has gone */ } };
    while (run && run.turn === turn && run.seeking === token) {
      if (run.home && host() === document.body) { run.home(i); return; }   // the dialog closed: back to the pack behind it
      const el = run.home ? findIn(host(), target) : find(target);   // the same words may be in the chat beside the dialog
      if (el) {
        run.seeking = null;
        if (told) tell(-1);
        reveal(el, focus);
        return;
      }
      if (!told) { told = true; tell(i); }
      if (!missing && Date.now() > end) { missing = true; fill("missing"); }
      await wait(missing ? 600 : 150);
    }
  }
  function reveal(el, focus = true) {
    if (run.lit && run.el !== el) {   // gliding to a new place: ping when it arrives
      const halo = run.halo;
      setTimeout(() => fx(halo, [{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(1.3)" }], { duration: 600, easing: "ease-out" }), 380);
    }
    run.el = el; run.lost = 0;
    const step = run.spec.steps[run.i];
    run.here.textContent = run.labels.here;
    run.here.style.display = byPress(step, el) ? "block" : "none";
    if (!step.el) fill("");   // now that it can be done, say what to do
    const r = el.getBoundingClientRect();
    if (r.top < 60 || r.bottom > innerHeight - 140) el.scrollIntoView({ block: "center", behavior: REDUCE.matches ? "auto" : "smooth" });
    if (focus) el.focus?.({ preventScroll: true });
  }

  // Finished: a few sparks fly out of the place (or the words) and fade
  function burst(r) {
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    ripple(x, y, true);
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2 + Math.random() * 0.4, d = 46 + Math.random() * 34, size = 5 + Math.random() * 4;
      const dot = make("div", { position: "fixed", left: `${x - size / 2}px`, top: `${y - size / 2}px`, width: `${size}px`, height: `${size}px`, borderRadius: "50%",
        background: k % 3 ? accent() : "var(--good, #16a34a)", pointerEvents: "none", zIndex: Z + 2 });
      dot.dataset.guideUi = "1";
      if (POPOVER) { dot.popover = "manual"; css(dot, { inset: "auto", left: `${x - size / 2}px`, top: `${y - size / 2}px`, margin: "0", padding: "0", border: "0" }); }
      host().append(dot);
      if (POPOVER) try { dot.showPopover(); } catch { /* shown */ }
      fx(dot, [{ transform: "translate(0, 0) scale(1)", opacity: 1 }, { transform: `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d}px) scale(.3)`, opacity: 0 }],
        { duration: 620 + Math.random() * 200, easing: "cubic-bezier(.15, .8, .3, 1)" });
      setTimeout(() => dot.remove(), 860);
    }
  }
  function stop(how) {
    if (!run) return;
    const { ring, bubble, cursor, raf, timer, cursorOff, onClick, onKey, onInput, onEnd, el, lit } = run;
    const done = how === "done" && moving(), spot = done && (lit && el?.isConnected ? ring : bubble).getBoundingClientRect();
    run = null;
    cancelAnimationFrame(raf); clearTimeout(timer); clearTimeout(cursorOff);
    removeEventListener("click", onClick, true); removeEventListener("keydown", onKey, true);
    removeEventListener("input", onInput, true); removeEventListener("change", onInput, true);
    if (moving()) {   // fade out; what is leaving is no longer the guide on screen
      for (const x of [ring, bubble, cursor]) { x.dataset.guideUi = "out"; x.removeAttribute("role"); }
      if (spot) burst(spot);
      fx(bubble, [{ opacity: 1, scale: 1 }, { opacity: 0, scale: 0.94 }], { duration: 200, easing: "ease-in", fill: "forwards" });
      fx(ring, [{ opacity: Number(ring.style.opacity) || 0, scale: 1 }, { opacity: 0, scale: done ? 1.12 : 1.04 }], { duration: done ? 420 : 220, easing: "ease-out", fill: "forwards" });
      fx(cursor, [{ opacity: Number(cursor.style.opacity) || 0 }, { opacity: 0 }], { duration: 150, fill: "forwards" });
      setTimeout(() => { ring.remove(); bubble.remove(); cursor.remove(); }, done ? 440 : 240);
    } else { ring.remove(); bubble.remove(); cursor.remove(); }
    try { onEnd?.(); } catch { /* the chat beside it was closed */ }
  }
  function start(raw, opts = {}) {
    if (run) run.onEnd = null;   // replaced, not ended: the new guide reports its own steps
    stop();
    const spec = clean(raw);
    return spec ? begin(spec, opts) : false;
  }
  /** Shows places one after another and stops at the last, which the person presses (js/core/act-show.js). */
  function tour(steps, opts = {}) {
    stopAll();
    return begin({ title: opts.title || "", steps }, opts);
  }
  function begin(spec, opts) {
    const labels = { ...DEFAULT_LABELS, ...(opts.labels || {}) };
    run = { spec, labels, i: 0, onStep: opts.onStep, onEnd: opts.onEnd, onAway: opts.onAway, onSeek: opts.onSeek, home: opts.home,
      away: Array.isArray(opts.away) ? opts.away.filter(Number.isInteger) : [], ...layer(!spec.steps[0].el) };
    run.onClick = (e) => {
      const step = run?.spec.steps[run.i];
      if (step?.press && e.isTrusted) run.pressed = e.target instanceof Node && step.el.contains(e.target) ? Date.now() : 0;
      if (!e.isTrusted || !step || !(e.target instanceof Node)) return;
      const el = shown(run.el) ? run.el : step.target && find(step.target);   // pressed right after a redraw, before the light found it again
      if (!el || !byPress(step, el) || !el.contains(e.target)) return;
      const i = run.i;
      ripple(e.clientX, e.clientY);
      fx(run.ring, [{ scale: 1 }, { scale: 0.95 }, { scale: 1.03 }, { scale: 1 }], { duration: 380, easing: "ease-out" });
      setTimeout(() => { if (run && run.i === i) (i < run.spec.steps.length - 1 ? show(i + 1) : stop("done")); }, 350);
    };
    run.onKey = (e) => { if (e.key === "Escape") stop(); };
    // The person may still correct a value: the list follows the screen
    run.onInput = () => { if (run?.spec.steps[run.i].list) fill(""); };
    addEventListener("input", run.onInput, true); addEventListener("change", run.onInput, true);
    addEventListener("click", run.onClick, true);
    addEventListener("keydown", run.onKey, true);
    frame();
    show(Math.max(0, Math.min(spec.steps.length - 1, +opts.at || 0)));
    return true;
  }

  // ---------- Handing over to a pack frame ----------
  let packFrame = null, packOpts = null, packSpec = null, packAt = 0, dialogTimer = 0;   // the pack frame that runs the current guide, when the page is a pack
  /** An add-on may open its dialog in the app, over the pack. The pack cannot see it: the guide goes on in the dialog, and back when it closes. */
  function watchDialog(i) {
    clearInterval(dialogTimer);
    if (i < 0) return;
    const target = clean(packSpec)?.steps[i]?.target;
    if (target) dialogTimer = setInterval(() => {
      const top = host();
      if (!packFrame) { clearInterval(dialogTimer); return; }
      if (top === document.body) return;   // whatever the dialog holds, it covers the pack: the words must be on it
      const spec = packSpec, opts = packOpts;
      packOpts = null; stopAll();   // handed over, not ended
      start(spec, { ...opts, at: i, home: (n) => { run.onEnd = null; stop(); runHere(spec, { ...opts, at: n }); } });
    }, 250);
  }
  function viewFrame() {
    const view = document.getElementById("view");
    return view && [...view.querySelectorAll("iframe[data-pack-frame]")].find((f) => f.getClientRects().length) || null;
  }
  async function runHere(spec, opts = {}) {
    stopAll();
    const frame = viewFrame();
    if (!frame) return start(spec, opts);
    packFrame = frame; packOpts = opts; packSpec = spec; packAt = opts.at || 0;
    frame.setAttribute("data-guiding", "");   // new data must not rebuild the frame under the person (js/core/pack-frame.js)
    follow(frame);
    const message = { dayshirube: 1, guide: { spec, at: opts.at || 0, labels: opts.labels || {}, away: opts.away || [] } };
    for (let end = Date.now() + 20000; Date.now() < end && packFrame === frame; await wait(300)) {
      if (frame.dataset.guideAck === "1") return true;
      frame.contentWindow?.postMessage(message, "*");
    }
    return frame.dataset.guideAck === "1";
  }
  /** The frame was rebuilt all the same: go on in the new one from the step the person was at. */
  async function follow(frame) {
    while (packFrame === frame && frame.isConnected) await wait(300);
    if (packFrame !== frame) return;
    let next = null;
    for (let end = Date.now() + 3000; !next && Date.now() < end && packFrame === frame; await wait(100)) next = viewFrame();
    if (packFrame !== frame) return;
    const spec = packSpec, opts = { ...packOpts, at: packAt };
    if (next?.dataset.packFrame !== frame.dataset.packFrame || next.dataset.packRoute !== frame.dataset.packRoute) return stopAll();   // another screen was opened
    packOpts = null;
    runHere(spec, opts);
  }
  function release() {
    packFrame.dataset.guideAck = ""; packFrame.removeAttribute("data-guiding"); packFrame = packOpts = null;
  }
  function stopAll() {
    clearInterval(dialogTimer);
    stop();
    if (packFrame) {
      const end = packOpts?.onEnd;
      packFrame.contentWindow?.postMessage({ dayshirube: 1, guideStop: 1 }, "*"); release();
      try { end?.(); } catch { /* the chat beside it was closed */ }
    }
  }

  if (INFRAME) {
    addEventListener("message", (e) => {
      if (e.source !== parent || !e.data || e.data.dayshirube !== 1) return;
      if (e.data.guideStop) { if (run) run.onEnd = null; stop(); return; }   // the app stopped it and knows
      const g = e.data.guide;
      if (!g || typeof g !== "object") return;
      parent.postMessage({ dayshirube: 1, guideAck: 1 }, "*");
      const tell = (data) => parent.postMessage({ dayshirube: 1, ...data }, "*");   // progress for the chat card
      if (run?.raw !== JSON.stringify(g)) {
        start(g.spec, { ...g, onStep: (i) => tell({ guideStep: i }), onEnd: () => tell({ guideEnd: 1 }), onAway: (i) => tell({ guideAway: i }), onSeek: (i) => tell({ guideSeek: i }) });
        if (run) run.raw = JSON.stringify(g);
      }
    });
  } else {
    addEventListener("message", (e) => {
      if (!e.data || e.data.dayshirube !== 1 || !packFrame || packFrame.contentWindow !== e.source) return;
      if (e.data.guideAck === 1) packFrame.dataset.guideAck = "1";
      else if (Number.isInteger(e.data.guideSeek)) watchDialog(e.data.guideSeek);
      else if (Number.isInteger(e.data.guideStep)) { clearInterval(dialogTimer); packAt = e.data.guideStep; try { packOpts?.onStep?.(e.data.guideStep); } catch { /* closed */ } }
      else if (Number.isInteger(e.data.guideAway)) { const away = packOpts?.onAway; release(); try { away?.(e.data.guideAway); } catch { /* closed */ } }
      else if (e.data.guideEnd === 1) { const end = packOpts?.onEnd; release(); try { end?.(); } catch { /* closed */ } }
    });
  }

  window.guideRunner = Object.freeze({ run: runHere, stop: stopAll, clean, find, go, shown, accent,
    tour, touring: () => !!run?.spec.steps[0].el, ui: Object.freeze({ make, css, fx, host, moving, pointer, travel }) });
})();
