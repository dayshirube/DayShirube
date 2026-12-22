/* Press anything on the screen from the keyboard: f puts letters on every control, and typing the letters presses it.
 * The same file runs in two places, like screen-act.js:
 *   the app … owns the letters and reads the keys
 *   a pack frame (sandboxed, other origin) … only draws the letters it is given and presses the number it is told
 * While the letters are up the app's window keeps the focus, so a pack never sees or sends the keys that press the app's buttons. */
"use strict";
(() => {
  if (window.keyHints) return;
  const INFRAME = window.parent !== window && location.pathname.includes("/pack-frame/");
  if (INFRAME && location.search === "?inspect=1") return;
  const LETTERS = "asdfghjklewruiopcvnm";   // home row first
  const CONTROL = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [contenteditable="true"], ' +
    '[role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], [role="checkbox"], [role="radio"], [aria-keyshortcuts="Enter Space"]';   // the last one: rows and cards of list-keys.js
  const TEXT_INPUT = 'textarea, [contenteditable="true"], input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="reset"], [type="file"], [type="color"], [type="range"], [type="image"])';
  // Answers that let the AI act: the letters only move the focus there, and the person confirms with Enter.
  const CONFIRM = "[data-chat-approve]";

  const typing = (el = document.activeElement) => !!el && (el.matches?.("input, textarea, select") || el.isContentEditable ||
    !!el.closest?.('[contenteditable="true"], .toastui-editor-popup, .monaco-editor'));

  /** Where a control can really be pressed: its corner if it shows there, or null when it is covered or scrolled away. */
  function spot(el) {
    const r = el.getBoundingClientRect();
    if (r.width < 3 || r.height < 3) return null;
    const left = Math.max(r.left, 0), top = Math.max(r.top, 0), right = Math.min(r.right, innerWidth), bottom = Math.min(r.bottom, innerHeight);
    if (right - left < 3 || bottom - top < 3) return null;
    const dx = Math.min(8, (right - left) / 2), dy = Math.min(8, (bottom - top) / 2);
    for (const [x, y] of [[left + dx, top + dy], [(left + right) / 2, (top + bottom) / 2], [left + dx, bottom - dy], [right - dx, top + dy]]) {
      const hit = document.elementFromPoint(x, y);
      if (hit && (el.contains(hit) || (hit.tagName === "LABEL" && hit.control === el))) return { x: x - dx, y: y - dy };
    }
    return null;
  }

  // Cards fade in one after another. One that is still on its way in counts as shown.
  function appearing(el) {
    if (!el.checkVisibility({ visibilityProperty: true })) return false;
    for (let p = el, i = 0; p && i < 6; p = p.parentElement, i++) {
      if (getComputedStyle(p).opacity === "0") return p.getAnimations().some((a) => a.playState === "running" && a.effect?.getComputedTiming().endTime !== Infinity);
    }
    return false;
  }

  /** Everything that can be pressed in view. With reach, also what lies that many pixels outside it ({ at: null }), for key-move.js. */
  function collect(root = document.body, reach = 0) {
    const found = [];
    const seen = new Set();
    for (const el of root.querySelectorAll("*:not(svg *)")) {
      const r = el.getBoundingClientRect();
      if (!r.width || r.bottom <= -reach || r.top >= innerHeight + reach || r.right <= -reach || r.left >= innerWidth + reach) continue;
      const control = el.matches(CONTROL);
      // Rows and cards answer clicks without being buttons. The pointer cursor tells them apart; their children inherit it.
      if (!control) {
        if (getComputedStyle(el).cursor !== "pointer" || getComputedStyle(el.parentElement).cursor === "pointer") continue;
        if (el.closest(CONTROL) || (el.control && seen.has(el.control))) continue;
      }
      if (el.matches(':disabled, [aria-disabled="true"]') || el.closest("[inert]")) continue;
      if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !appearing(el)) continue;
      const at = spot(el);
      if (!at && !reach) continue;
      seen.add(el);
      if (el.control) seen.add(el.control);
      found.push(reach ? { el, r, at } : { el, ...at });
    }
    return found;
  }

  /** Letters for n targets. None is the start of another, so the last letter presses at once. */
  function labels(n) {
    const k = LETTERS.length;
    const heads = n <= k ? 0 : Math.min(k, Math.ceil((n - k) / (k - 1)));
    const out = [...LETTERS.slice(0, k - heads)];
    for (const a of LETTERS.slice(k - heads)) for (const b of LETTERS) out.push(a + b);
    return out.slice(0, n);
  }

  // ---- drawing (both places) ----
  let layer = null;
  function draw(targets, names) {
    erase();
    layer = document.createElement("div");
    layer.id = "keyHints";
    layer.setAttribute("aria-hidden", "true");
    layer.style.cssText = "position:fixed;inset:0;width:auto;height:auto;margin:0;padding:0;border:0;background:none;overflow:visible;pointer-events:none;z-index:2147483000";
    const root = layer.attachShadow({ mode: "open" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`span{position:absolute;box-sizing:border-box;min-width:18px;height:18px;padding:0 4px;border-radius:5px;
      font:700 11px/18px ui-monospace,Menlo,Consolas,monospace;letter-spacing:.04em;text-align:center;text-transform:uppercase;
      color:#1b1400;background:#ffd84d;box-shadow:0 0 0 1px rgba(60,42,0,.55),0 2px 6px rgba(0,0,0,.28)}
      span[hidden]{display:none} i{font-style:normal;opacity:.35}`);
    root.adoptedStyleSheets = [sheet];
    const placed = [];
    targets.forEach((t, i) => {
      if (!names[i]) return;
      const chip = document.createElement("span");
      const w = names[i].length > 1 ? 27 : 20;
      let x = Math.min(Math.max(t.x - 9, 1), innerWidth - w), y = Math.min(Math.max(t.y - 8, 1), innerHeight - 19);
      // A card and the first button in it start at the same corner
      for (let n = 0; n < 6 && placed.some((p) => Math.abs(p.y - y) < 17 && x < p.x + p.w && p.x < x + w); n++) x += w;
      placed.push({ x, y, w });
      chip.style.left = `${x}px`; chip.style.top = `${y}px`;
      chip.dataset.keys = names[i];
      chip.textContent = names[i];
      root.append(chip);
    });
    document.body.append(layer);
    // The top layer, so the letters also show over an open dialog
    if (layer.showPopover) { layer.popover = "manual"; try { layer.showPopover(); } catch {} }
  }
  function narrow(typed) {
    for (const chip of layer?.shadowRoot.querySelectorAll("span") || []) {
      chip.hidden = !chip.dataset.keys.startsWith(typed);
      const done = document.createElement("i");
      done.textContent = typed;
      chip.replaceChildren(...(typed ? [done] : []), chip.dataset.keys.slice(typed.length));
    }
  }
  function erase() { layer?.remove(); layer = null; }

  function press(el) {
    if (!el?.isConnected) return;
    if (el.matches(CONFIRM)) {
      el.focus();
      if (typeof toast === "function") toast(tr("Enter で確定します"));
      return;
    }
    if (el.matches(TEXT_INPUT)) {
      el.focus();
      const end = el.value?.length;
      try { if (end != null) el.setSelectionRange(end, end); } catch {}   // number and date fields have no caret
      return;
    }
    el.focus({ preventScroll: true });
    if (el.tagName === "SELECT") {
      // select-menu.js opens its menu from the keyboard. Wait until the key that got us here is over.
      setTimeout(() => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })), 0);
      return;
    }
    el.click();
  }

  /** Scrolls what the person is looking at: the open dialog or panel, the chat, or the page. */
  function scroll(dir, from = null) {
    const page = document.scrollingElement;
    const room = (el) => el.scrollHeight - el.clientHeight > 4 && (dir > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0);
    let el = from || document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    if (!INFRAME && el?.matches?.("iframe[data-pack-frame]")) { send(el, { op: "scroll", dir }); return; }
    for (; el && el !== document.body && el !== page; el = el.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(el).overflowY) && room(el)) break;
    }
    const box = !el || el === document.body ? page : el;
    box.scrollBy({ top: dir * Math.round((box === page ? innerHeight : box.clientHeight) * 0.4),
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }

  const send = (frame, keys) => frame.contentWindow?.postMessage({ dayshirube: 1, keys }, "*");

  if (INFRAME) {
    let mine = [];
    const up = (keys) => parent.postMessage({ dayshirube: 1, keys }, "*");
    addEventListener("message", (e) => {
      const m = e.source === parent && e.data?.dayshirube === 1 && e.data.keys;
      if (!m || typeof m !== "object") return;
      if (m.op === "collect") { mine = collect(); up({ op: "count", id: m.id, n: mine.length }); }
      else if (m.op === "show") draw(mine, m.names);
      else if (m.op === "type") narrow(m.typed);
      else if (m.op === "hide") erase();
      else if (m.op === "press") press(mine[m.index]?.el);
      else if (m.op === "scroll") scroll(m.dir);
    });
    // Keys the pack does not use belong to the app: moving to another screen, search and the letters
    addEventListener("keydown", (e) => {
      if (!e.isTrusted || e.defaultPrevented || e.isComposing || e.repeat) return;
      const command = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
      const chord = command && (e.code === "Semicolon" || e.key === ";") ? "hints" : command && e.key.toLowerCase() === "k" ? "palette" : "";
      if (!chord && (typing() || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || e.key === " ")) return;
      if (chord !== "hints" && document.querySelector(".ds-modal, dialog[open]") && e.key !== "f") return;
      if (chord) e.preventDefault();
      up({ op: "key", key: e.key, chord });
    });
    window.keyHints = Object.freeze({ collect, press, spot, typing, CONTROL, TEXT_INPUT, CONFIRM });
    return;
  }

  // ---- the app ----
  let mode = null;   // { targets, frames, names, typed, ready }
  const waiting = new Map();
  const frames = () => [...document.querySelectorAll("iframe[data-pack-frame]:not([data-pack-inspect])")].filter((f) => {
    const r = f.getBoundingClientRect();
    if (r.width < 20 || r.bottom <= 0 || r.top >= innerHeight) return false;
    return document.elementFromPoint((Math.max(r.left, 0) + Math.min(r.right, innerWidth)) / 2, (Math.max(r.top, 0) + Math.min(r.bottom, innerHeight)) / 2) === f;
  });
  function count(frame) {
    const id = Math.random().toString(36).slice(2);
    return new Promise((resolve) => {
      const timer = setTimeout(() => { waiting.delete(id); resolve(0); }, 250);   // still loading, or an old copy of the pack
      waiting.set(id, { frame, resolve: (n) => { clearTimeout(timer); waiting.delete(id); resolve(n); } });
      send(frame, { op: "collect", id });
    });
  }

  const gliding = () => Date.now() - scrolled < 90 || [...document.querySelectorAll("#drawer.open, dialog[open], .ds-modal")]
    .some((el) => el.getAnimations().some((a) => a.playState === "running" && a.effect?.getComputedTiming().endTime !== Infinity));

  async function start() {
    if (mode) return stop();
    const own = mode = { targets: [], frames: [], names: [], typed: "", ready: false };
    // Letters drawn while the page still glides or a panel slides in would sit in the wrong places. Keys typed meanwhile are kept.
    for (let i = 0; i < 10 && gliding(); i++) await new Promise((r) => setTimeout(r, 50));
    if (mode !== own) return;
    own.targets = collect();
    // Short letters go to the screen itself, two-letter ones to the sidebar and the bars around it
    const main = (t) => !!t.el.closest("#view, #drawer, dialog, .ds-modal");
    own.targets.sort((a, b) => main(b) - main(a));
    for (const frame of frames()) {
      const n = Math.min(Number(await count(frame)) || 0, 300);
      if (mode !== own) return;
      own.frames.push({ frame, n });
    }
    if (mode !== own) return;
    const inFrames = own.frames.reduce((sum, f) => sum + f.n, 0);
    if (!own.targets.length && !inFrames) return stop();
    // The pack's screen is what the person is looking at: it gets the short letters first
    const names = labels(inFrames + own.targets.length);
    let at = 0;
    for (const f of own.frames) { f.names = names.slice(at, at += f.n); send(f.frame, { op: "show", names: f.names }); }
    own.names = names.slice(at);
    draw(own.targets, own.names);
    own.ready = true;
    document.documentElement.dataset.keyHints = "";
    if (own.typed) advance();
  }
  function stop() {
    if (!mode) return;
    mode.frames.forEach((f) => send(f.frame, { op: "hide" }));
    mode = null;
    delete document.documentElement.dataset.keyHints;
    erase();
  }
  function advance() {
    const { typed, targets, names } = mode;
    const i = names.indexOf(typed);
    if (i >= 0) { const { el } = targets[i]; stop(); press(el); return; }
    for (const f of mode.frames) {
      const j = f.names.indexOf(typed);
      if (j < 0) continue;
      const { frame } = f;
      stop();
      frame.focus();   // the pack's requests to the app are only taken from the frame in use
      send(frame, { op: "press", index: j });
      return;
    }
    if (![...names, ...mode.frames.flatMap((f) => f.names)].some((name) => name.startsWith(typed))) { stop(); return; }
    narrow(typed);
    mode.frames.forEach((f) => send(f.frame, { op: "type", typed }));
  }

  addEventListener("keydown", (e) => {
    if (!mode || !e.isTrusted) return;
    if (["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(e.key)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) { stop(); return; }
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.repeat) return;
    const letter = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : e.code.match(/^Key([A-Z])$/)?.[1].toLowerCase();   // the code: the IME hides the key
    if (e.key === "Backspace" && mode.typed) mode.typed = mode.typed.slice(0, -1);
    else if (!letter) { stop(); return; }
    else mode.typed += letter;
    if (mode.ready) advance();
  }, true);
  for (const type of ["pointerdown", "resize", "hashchange"]) addEventListener(type, stop, { capture: true, passive: true });
  addEventListener("blur", (e) => { if (e.target === window) stop(); });

  // A reply still being written scrolls the chat. Keep each letter with its control instead of handing out new ones.
  let scrolled = 0, moving = 0;
  addEventListener("scroll", () => {
    scrolled = Date.now();
    if (!mode?.ready || moving) return;
    moving = setTimeout(() => {
      moving = 0;
      if (!mode?.ready) return;
      const at = mode.targets.map(({ el }) => (el.isConnected ? spot(el) : null));
      draw(mode.targets.map(({ el }, i) => ({ el, ...at[i] })), mode.names.map((name, i) => (at[i] ? name : "")));
      narrow(mode.typed);
    }, 80);
  }, { capture: true, passive: true });

  // f, or Ctrl/⌘ + ; while typing
  document.addEventListener("keydown", (e) => {
    if (!e.isTrusted || e.defaultPrevented || e.isComposing || e.repeat || e.altKey || e.shiftKey) return;
    const chord = (e.ctrlKey || e.metaKey) && (e.code === "Semicolon" || e.key === ";");
    if (!chord && (e.key !== "f" || e.ctrlKey || e.metaKey || typing() || document.body.classList.contains("dragging"))) return;
    e.preventDefault();
    start();
  });

  let frameKey = null;
  addEventListener("message", (e) => {
    const m = e.data?.dayshirube === 1 && e.data.keys;
    if (!m || typeof m !== "object") return;
    if (m.op === "count") { const w = waiting.get(m.id); if (w && w.frame.contentWindow === e.source) w.resolve(m.n); return; }
    if (m.op !== "key" || typeof m.key !== "string") return;
    // Only from the pack in use, right after a real key press in it. The app then takes the focus back.
    const frame = document.activeElement;
    if (!frame?.matches("iframe[data-pack-frame]") || frame.contentWindow !== e.source || navigator.userActivation?.isActive === false) return;
    if (m.chord === "hints" || (!m.chord && m.key === "f")) { frame.blur(); window.focus(); start(); return; }
    frameKey?.(m, frame);
  });

  window.keyHints = Object.freeze({ start, stop, collect, press, scroll, typing, spot, CONTROL, TEXT_INPUT, CONFIRM,
    /** The app decides which other keys pressed inside a pack it takes (js/features/key-actions.js). */
    onFrameKey: (fn) => { frameKey = fn; } });
})();
