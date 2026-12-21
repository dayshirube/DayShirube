/* Chat guides: the AI writes a ```guide block (JSON, docs/chat-content.md "guide"), and the reply shows a card with the steps.
 * Pressing it opens the screen beside the chat (or in the main view when there is no room), jumps to the place and lights it up
 * with the instruction next to it (js/core/guide-runner.js), so the person does not have to come back to the chat between steps.
 * Guides never change data: they press tabs only, and leave every other press to the person. */
"use strict";

const chatGuide = (() => {
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let active = null;   // the window whose guideRunner runs the current guide

  function parse(text) {
    try { const raw = JSON.parse(text); return guideRunner.clean(raw) ? raw : null; } catch { return null; }
  }
  const labels = () => ({ back: tr("戻る"), next: tr("次へ"), done: tr("完了"), close: tr("案内を閉じる"),
    missing: tr("この場所は、いまの画面に見当たりません。画面が変わると光ります。") });

  /** Called from chatReplyHtml. While the reply is still arriving the card shows, but cannot be pressed yet. */
  function dom(root, complete) {
    for (const code of root.querySelectorAll("pre > code.language-guide")) {
      const raw = parse(code.textContent), spec = raw && guideRunner.clean(raw);
      if (!spec) continue;
      const box = document.createElement("div");
      box.className = "chat-guide";
      box.dataset.guide = JSON.stringify({ ...raw, steps: raw.steps.slice(0, spec.steps.length) });
      const off = complete ? "" : " disabled";
      box.innerHTML = `<div class="chat-guide-h"><span class="chat-guide-mark" aria-hidden="true"></span><b>${esc(spec.title || tr("画面で案内"))}</b></div>
        <ol class="chat-guide-steps">${spec.steps.map((s, i) => `<li><button type="button" class="chat-guide-step" data-guide-at="${i}"${off}>${esc(s.say)}</button></li>`).join("")}</ol>
        <div class="chat-guide-act"><button type="button" class="btn primary sm" data-guide-at="0"${off}>${tr("画面で案内を始める")}</button></div>`;
      code.parentElement.replaceWith(box);
    }
  }

  /** The screen, as a sidebar group or one of its pages ("calendar", "bookkeeping", "week"). */
  function screenFor(name) {
    if (!name || typeof columnScreens !== "function") return null;
    const screens = columnScreens(), screen = screens.find((s) => s.group === name) || screens.find((s) => s.routes.includes(name));
    if (!screen) return null;
    return { screen, route: screen.routes.includes(name) ? name : columnScreenTarget(screen) };
  }

  async function ready(win, name) {
    for (let end = Date.now() + 10000; Date.now() < end; await wait(100)) {
      try {
        const view = win.document.getElementById("view");
        if (win.guideRunner && view?.dataset.route === name && !view.querySelector(".loading-screen, .ds-loading")) { await nextFrame(); return true; }
      } catch { return false; }
    }
    return false;
  }

  async function start(spec, at) {
    stop();
    const where = screenFor(spec.screen);
    let win = window;
    if (where && typeof chatVisible === "function" && chatVisible() && typeof chatDockFits === "function" && chatDockFits()) {
      await chpOpen({ kind: "screen", id: where.screen.group });
      const frame = drawer.querySelector(".chp-screen-frame");
      if (frame) {
        if (frame.dataset.route !== where.route) columnNavigate(frame, where.route);
        win = frame.contentWindow;
        if (!(await ready(win, where.route))) { win = null; }
      }
    } else if (where) {
      if (route() !== where.route) location.hash = "#/" + where.route;
      if (!(await ready(window, where.route))) win = null;
    }
    if (!win?.guideRunner) { toast(tr("案内する画面を開けませんでした")); return; }
    active = win;
    if (!(await win.guideRunner.run(spec, { at, labels: labels() }))) toast(tr("案内する画面を開けませんでした"));
  }
  function stop() {
    try { active?.guideRunner?.stop(); } catch { /* the screen beside the chat was closed */ }
    active = null;
  }

  document.addEventListener("click", (e) => {
    const b = e.target instanceof Element && e.target.closest("[data-guide-at]");
    if (!b || b.disabled) return;
    const box = b.closest(".chat-guide");
    let spec = null;
    try { spec = JSON.parse(box?.dataset.guide || ""); } catch { return; }
    e.preventDefault();
    start(spec, +b.dataset.guideAt || 0);
  });
  return { dom, start, stop };
})();
