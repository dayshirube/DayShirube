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
  const DEFAULT_LABELS = { back: "戻る", next: "次へ", done: "完了", close: "案内を閉じる", missing: "この場所は、いまの画面に見当たりません。画面が変わると光ります。" };
  // Only these are pressed for the person: tabs, tab groups and sidebar links. They change the page shown, never data.
  const GO = '[role="tab"], .ds-tab-groups [data-group], [role="group"] > button[aria-pressed], #nav a[data-route], .sub-nav a, [data-sub-route]';
  const PICK = 'button, a[href], [role="tab"], [role="button"], summary, label, tr, li, [data-act], th, dt, h1, h2, h3, h4, [tabindex]:not([tabindex="-1"])';
  const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const shown = (el) => !!el?.isConnected && el.getClientRects().length > 0 && !el.closest("[data-guide-ui]");
  let run = null;   // { spec, i, labels, ring, halo, bubble, el, raf, timer, onClick, onKey }

  function clean(spec) {
    if (!spec || typeof spec !== "object" || !Array.isArray(spec.steps)) return null;
    const target = (t) => typeof t === "string" ? { text: t.slice(0, 120) }
      : t && typeof t === "object" ? Object.fromEntries(["text", "in", "label", "selector"].filter((k) => typeof t[k] === "string").map((k) => [k, t[k].slice(0, 160)])) : null;
    const steps = spec.steps.slice(0, MAX_STEPS).map((s) => s && typeof s === "object" && {
      say: norm(s.say).slice(0, 400), go: (Array.isArray(s.go) ? s.go : s.go ? [s.go] : []).filter((x) => typeof x === "string").slice(0, 4).map((x) => norm(x).slice(0, 60)),
      target: target(s.target), next: s.next === "click" ? "click" : "",
    }).filter((s) => s && (s.say || s.target));
    return steps.length ? { title: norm(spec.title).slice(0, 80), steps } : null;
  }

  // ---------- Finding the place ----------
  function byText(text, inTag) {
    const want = norm(text);
    if (!want) return null;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => n.nodeValue.includes(want.slice(0, 2)) && norm(n.nodeValue).includes(want) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP,
    });
    const hits = [];
    for (let n = walker.nextNode(); n && hits.length < 200; n = walker.nextNode()) if (shown(n.parentElement)) hits.push(n.parentElement);
    // Words that are the whole label beat words inside a longer one ("申告" over "決算・申告"); "in" must hold
    const fits = (el) => !inTag || el.closest(inTag);
    let hit = hits.find((el) => fits(el) && norm(el.textContent) === want) || hits.find(fits) || (!inTag && hits[0]);
    if (!hit) {   // the words run over several elements: take the smallest one that holds all of them
      let best = null;
      for (const el of document.body.querySelectorAll(inTag ? `${inTag}, ${PICK}` : PICK)) {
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
  function byLabel(text) {
    const want = norm(text);
    for (const label of document.body.querySelectorAll("label, th, dt, legend, .ds-label, [class*='label']")) {
      if (!shown(label) || !norm(label.textContent).includes(want)) continue;
      const control = label.control || label.querySelector("input, select, textarea")
        || label.parentElement?.querySelector("input, select, textarea") || label.nextElementSibling?.querySelector?.("input, select, textarea");
      if (shown(control)) return control;
      if (label.tagName !== "TH" && label.tagName !== "DT") return label;
    }
    return [...document.body.querySelectorAll("input, select, textarea, button")]
      .find((el) => shown(el) && (norm(el.getAttribute("aria-label")).includes(want) || norm(el.getAttribute("placeholder")).includes(want))) || null;
  }
  function find(t) {
    if (!t) return null;
    if (t.selector) { try { const el = [...document.querySelectorAll(t.selector)].find(shown); if (el) return el; } catch { /* a bad selector falls back to words */ } }
    if (t.label) { const el = byLabel(t.label); if (el) return el; }
    return t.text ? byText(t.text, t.in) : null;
  }
  const selected = (el) => el.getAttribute("aria-selected") === "true" || el.getAttribute("aria-pressed") === "true" || el.getAttribute("aria-current") === "page" || el.classList.contains("on");
  async function go(names) {
    for (const name of names) {
      let el = null;
      for (let end = Date.now() + 3000; !el && Date.now() < end; await wait(120)) {
        el = [...document.querySelectorAll(GO)].find((x) => shown(x) && norm(x.textContent).startsWith(name));
      }
      if (!el) return false;
      if (!selected(el)) { el.click(); await wait(260); }
    }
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
  function layer() {
    const ring = make("div", { position: "fixed", left: "0", top: "0", pointerEvents: "none", zIndex: Z, borderRadius: "10px",
      border: `2px solid ${accent()}`, boxShadow: "0 0 0 9999px rgba(15, 23, 42, .16)", transition: REDUCE.matches ? "none" : "transform .25s ease, width .25s ease, height .25s ease, opacity .2s",
      opacity: "0" });
    const halo = make("div", { position: "absolute", inset: "-2px", borderRadius: "inherit", border: `2px solid ${accent()}` });
    ring.append(halo);
    const bubble = make("div", { position: "fixed", left: "0", top: "0", zIndex: Z + 1, maxWidth: "320px", minWidth: "220px", boxSizing: "border-box",
      padding: "12px 14px", borderRadius: "12px", background: "var(--surface, #fff)", color: "var(--ink, #1f2937)", font: "var(--font, 14px system-ui, sans-serif)", fontSize: "14px",
      lineHeight: "1.55", border: "1px solid var(--line, rgba(0,0,0,.12))", boxShadow: "0 10px 30px rgba(15, 23, 42, .22)", opacity: "0",
      transition: REDUCE.matches ? "none" : "opacity .2s, transform .25s ease" });
    for (const el of [ring, bubble]) { el.dataset.guideUi = "1"; el.setAttribute("translate", "no"); }
    ring.setAttribute("aria-hidden", "true");
    bubble.setAttribute("role", "dialog");
    document.body.append(ring, bubble);
    if (!REDUCE.matches && halo.animate) halo.animate([{ opacity: 0.9, transform: "scale(1)" }, { opacity: 0, transform: "scale(1.12)" }], { duration: 1400, iterations: Infinity, easing: "ease-out" });
    return { ring, bubble };
  }
  function fill(missing) {
    const { spec, i, labels, bubble } = run, step = spec.steps[i], last = i === spec.steps.length - 1;
    bubble.replaceChildren();
    const head = make("div", { display: "flex", alignItems: "center", gap: "8px", fontSize: "12px", opacity: ".7", marginBottom: "4px" });
    head.append(make("span", { flex: "1", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, spec.title || ""), make("span", {}, `${i + 1} / ${spec.steps.length}`));
    const close = make("button", { border: "0", background: "transparent", color: "inherit", cursor: "pointer", fontSize: "16px", lineHeight: "1", padding: "0 2px" }, "×");
    close.type = "button"; close.setAttribute("aria-label", labels.close); close.onclick = stop;
    head.append(close);
    bubble.append(head, make("div", {}, step.say));
    if (missing) bubble.append(make("div", { fontSize: "12px", marginTop: "6px", opacity: ".75" }, labels.missing));
    const row = make("div", { display: "flex", justifyContent: "flex-end", gap: "6px", marginTop: "10px" });
    if (i > 0) { const back = button(labels.back); back.onclick = () => show(i - 1); row.append(back); }
    const next = button(last ? labels.done : labels.next, true);
    next.onclick = () => (last ? stop() : show(i + 1));
    row.append(next);
    bubble.append(row);
    bubble.setAttribute("aria-label", step.say);
  }
  function place() {
    if (!run) return;
    const { ring, bubble } = run;
    let el = run.el;
    if (el && !shown(el)) el = run.el = null;
    const vw = innerWidth, vh = innerHeight, b = bubble.getBoundingClientRect();
    if (!el) {
      ring.style.opacity = "0";
      css(bubble, { transform: `translate(${Math.max(8, (vw - b.width) / 2)}px, 16px)`, opacity: "1" });
      return;
    }
    const r = el.getBoundingClientRect(), pad = 5;
    const left = Math.max(2, r.left - pad), top = Math.max(2, r.top - pad);
    css(ring, { transform: `translate(${left}px, ${top}px)`, width: `${Math.min(vw - 2, r.right + pad) - left}px`, height: `${Math.min(vh - 2, r.bottom + pad) - top}px`,
      borderRadius: `${Math.min(18, (parseFloat(getComputedStyle(el).borderTopLeftRadius) || 6) + pad)}px`, opacity: "1" });
    const below = r.bottom + 14, above = r.top - 14 - b.height;
    const y = below + b.height < vh - 8 ? below : above > 8 ? above : Math.max(8, vh - b.height - 8);
    const x = Math.min(vw - b.width - 8, Math.max(8, r.left));
    css(bubble, { transform: `translate(${x}px, ${y}px)`, opacity: "1" });
  }
  function frame() { if (!run) return; place(); run.raf = requestAnimationFrame(frame); }

  // ---------- Steps ----------
  async function show(i) {
    if (!run) return;
    const turn = run.turn = (run.turn || 0) + 1, step = run.spec.steps[i];
    run.i = i; run.el = null; clearTimeout(run.timer);
    fill(false);
    if (step.go.length) await go(step.go);
    if (!run || run.turn !== turn) return;
    if (!step.target) { place(); return; }
    let el = null;
    for (let end = Date.now() + FIND_MS; !(el = find(step.target)) && Date.now() < end; await wait(150)) if (!run || run.turn !== turn) return;
    if (!run || run.turn !== turn) return;
    if (!el) {   // keep looking: a dialog or a page may open later
      fill(true);
      const again = () => { if (!run || run.turn !== turn) return; const found = find(step.target); if (found) { fill(false); reveal(found); } else run.timer = setTimeout(again, 600); };
      run.timer = setTimeout(again, 600);
      return;
    }
    reveal(el);
  }
  function reveal(el) {
    run.el = el;
    const r = el.getBoundingClientRect();
    if (r.top < 60 || r.bottom > innerHeight - 140) el.scrollIntoView({ block: "center", behavior: REDUCE.matches ? "auto" : "smooth" });
    el.focus?.({ preventScroll: true });
  }

  function stop() {
    if (!run) return;
    const { ring, bubble, raf, timer, onClick, onKey } = run;
    run = null;
    cancelAnimationFrame(raf); clearTimeout(timer);
    removeEventListener("click", onClick, true); removeEventListener("keydown", onKey, true);
    ring.remove(); bubble.remove();
  }
  function start(raw, opts = {}) {
    stop();
    const spec = clean(raw);
    if (!spec) return false;
    const labels = { ...DEFAULT_LABELS, ...(opts.labels || {}) };
    run = { spec, labels, i: 0, ...layer() };
    run.onClick = (e) => {
      const step = run?.spec.steps[run.i];
      if (!step || step.next !== "click" || !run.el || !(e.target instanceof Node) || !run.el.contains(e.target)) return;
      const i = run.i;
      setTimeout(() => { if (run && run.i === i) (i < run.spec.steps.length - 1 ? show(i + 1) : stop()); }, 350);
    };
    run.onKey = (e) => { if (e.key === "Escape") stop(); };
    addEventListener("click", run.onClick, true);
    addEventListener("keydown", run.onKey, true);
    frame();
    show(Math.max(0, Math.min(spec.steps.length - 1, +opts.at || 0)));
    return true;
  }

  // ---------- Handing over to a pack frame ----------
  let packFrame = null;   // the pack frame that runs the current guide, when the page is a pack
  function viewFrame() {
    const view = document.getElementById("view");
    return view && [...view.querySelectorAll("iframe[data-pack-frame]")].find((f) => f.getClientRects().length) || null;
  }
  async function runHere(spec, opts = {}) {
    stopAll();
    const frame = viewFrame();
    if (!frame) return start(spec, opts);
    packFrame = frame;
    const message = { dayshirube: 1, guide: { spec, at: opts.at || 0, labels: opts.labels || {} } };
    for (let end = Date.now() + 8000; Date.now() < end && packFrame === frame; await wait(300)) {
      if (frame.dataset.guideAck === "1") return true;
      frame.contentWindow?.postMessage(message, "*");
    }
    return frame.dataset.guideAck === "1";
  }
  function stopAll() {
    stop();
    if (packFrame) { packFrame.dataset.guideAck = ""; packFrame.contentWindow?.postMessage({ dayshirube: 1, guideStop: 1 }, "*"); packFrame = null; }
  }

  if (INFRAME) {
    addEventListener("message", (e) => {
      if (e.source !== parent || !e.data || e.data.dayshirube !== 1) return;
      if (e.data.guideStop) { stop(); return; }
      const g = e.data.guide;
      if (!g || typeof g !== "object") return;
      parent.postMessage({ dayshirube: 1, guideAck: 1 }, "*");
      if (run?.raw !== JSON.stringify(g)) { start(g.spec, g); if (run) run.raw = JSON.stringify(g); }
    });
  } else {
    addEventListener("message", (e) => {
      if (!e.data || e.data.dayshirube !== 1 || e.data.guideAck !== 1) return;
      const frame = [...document.querySelectorAll("iframe[data-pack-frame]")].find((f) => f.contentWindow === e.source);
      if (frame && frame === packFrame) frame.dataset.guideAck = "1";
    });
  }

  window.guideRunner = Object.freeze({ run: runHere, stop: stopAll, clean, find, go, shown, accent });
})();
