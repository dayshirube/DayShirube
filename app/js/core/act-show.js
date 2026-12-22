/* What the person sees while the chat AI operates a screen: a pointer that travels and presses, words that are typed in,
 * and at the end a look back at the changed fields that stops at the button only the person may press.
 * Used by js/core/screen-act.js, in the app's screen beside the chat and inside pack frames. Drawing comes from
 * js/core/guide-runner.js. Nothing here presses a button or saves. */
"use strict";
(() => {
  if (window.actShow || !window.guideRunner) return;
  const G = window.guideRunner, UI = G.ui;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const LABELS = { title: "AI が入れた内容", filled: "ここを入れました", review: "合っていれば、ここを押してください。AI は押しません。" };
  const TOUR_FIELDS = 8, FIELD_MS = 1300, TYPE_STEPS = 14, TYPE_MS = 28, HAND_MS = 2200;
  let hand = null, idle = 0;

  function tag(color) {
    const el = UI.make("span", { position: "absolute", background: color, color: "#fff", font: "600 10px/16px system-ui, sans-serif", padding: "0 5px", borderRadius: "8px" }, "AI");
    return el;
  }
  /** A short light on the place the AI is about to press or fill. */
  function flash(el) {
    const r = el.getBoundingClientRect(), color = G.accent();
    const ring = UI.make("div", { position: "fixed", left: `${r.left - 4}px`, top: `${r.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px`,
      border: `2px solid ${color}`, borderRadius: "8px", pointerEvents: "none", zIndex: 2147483000, boxShadow: `0 0 0 4px ${color}33` });
    ring.dataset.guideUi = "1";
    ring.setAttribute("aria-hidden", "true");
    ring.append(UI.css(tag(color), { top: "-10px", right: "-6px" }));
    UI.host().append(ring);
    setTimeout(() => ring.remove(), 1100);
  }
  /** Travels to the place and presses there. The real press is up to the caller. */
  async function point(el) {
    flash(el);
    if (!UI.moving()) return wait(380);
    clearTimeout(idle);
    if (!hand?.isConnected) { hand = UI.pointer(); hand.append(UI.css(tag(G.accent()), { left: "16px", top: "16px" })); }
    const to = UI.host();
    if (hand.parentElement !== to) { to.append(hand); try { hand.showPopover?.(); } catch { /* already shown */ } }
    await UI.travel(hand, el);
    const mine = hand;
    idle = setTimeout(() => { UI.css(mine, { opacity: "0" }); setTimeout(() => { if (mine.style.opacity === "0") mine.remove(); }, 260); }, HAND_MS);
  }
  /** Short words appear letter by letter. No event is sent: the caller sets the final value once and tells the screen. */
  async function type(el, value, set) {
    const plain = el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && ["text", "number", "search", ""].includes(el.type));
    if (!plain || !UI.moving() || !value) return;
    const letters = [...value], by = Math.ceil(letters.length / TYPE_STEPS);
    for (let n = by; n < letters.length; n += by) { set(letters.slice(0, n).join("")); await wait(TYPE_MS); }
  }

  /** changes: [{ face: the element to light, name, from, now() }]. Lights each one, then waits at the button for the person. */
  function review(button, changes, say, labels = {}) {
    const words = { ...LABELS, ...labels };
    clearTimeout(idle); hand?.remove(); hand = null;   // from here on only the light moves
    const row = (c) => ({ name: c.name, from: c.from, to: c.now() });
    const steps = changes.slice(0, TOUR_FIELDS).map((c) => ({ el: c.face, say: words.filled, list: () => [row(c)], auto: FIELD_MS }));
    steps.push({ el: button, say: say || words.review, list: () => changes.map(row), press: true });
    return G.tour(steps, { title: words.title, labels: words });
  }
  window.actShow = Object.freeze({ point, type, review });
})();
