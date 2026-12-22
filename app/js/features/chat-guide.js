/* Chat guides: the AI writes a ```guide block (JSON, docs/chat-content.md "guide"), and the reply shows a card with the steps.
 * Pressing it opens the screen beside the chat (or in the main view when there is no room), jumps to the place and lights it up
 * with the instruction next to it (js/core/guide-runner.js), so the person does not have to come back to the chat between steps.
 * Guides never change data: they press tabs only, and leave every other press to the person. */
"use strict";

const chatGuide = (() => {
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let active = null;   // the window whose guideRunner runs the current guide
  let running = null;  // { key, at }: the guide on screen now, so its card shows the step even after the reply redraws

  function parse(text) {
    try { const raw = JSON.parse(text); return guideRunner.clean(raw) ? raw : null; } catch { return null; }
  }
  const labels = () => ({ back: tr("戻る"), next: tr("次へ"), done: tr("完了"), close: tr("案内を閉じる"),
    missing: tr("この場所は、いまの画面に見当たりません。画面が変わると光ります。"), here: tr("ここを押す"), skip: tr("飛ばす"),
    press: tr("囲んだ所を押すと、次へ進みます"), pressLast: tr("囲んだ所を押すと、案内が終わります"), opening: tr("場所が開くのを待っています…") });

  /** Called from chatReplyHtml. While the reply is still arriving the card shows, but cannot be pressed yet. */
  function dom(root, complete) {
    for (const code of root.querySelectorAll("pre > code.language-guide")) {
      const raw = parse(code.textContent), spec = raw && guideRunner.clean(raw);
      if (!spec) continue;
      const box = document.createElement("div");
      box.className = "chat-guide";
      box.dataset.guide = JSON.stringify({ ...raw, steps: raw.steps.slice(0, spec.steps.length) });
      const off = complete ? "" : " disabled", from = tr("この手順から案内する");
      box.innerHTML = `<div class="chat-guide-h"><span class="chat-guide-icon" aria-hidden="true">${I.compass}</span>
          <div class="chat-guide-tt"><b>${esc(spec.title || tr("画面で案内"))}</b><small>${tr("画面の場所を光らせて、{count} つの手順を案内します", { count: spec.steps.length })}</small></div>
          <button type="button" class="btn primary sm chat-guide-go" data-guide-at="0"${off}>${I.play}<span>${tr("画面で案内を始める")}</span></button></div>
        <ol class="chat-guide-steps">${spec.steps.map((s, i) => `<li><button type="button" class="chat-guide-step" data-guide-at="${i}" title="${esc(from)}"${off}>
          <span class="chat-guide-num" aria-hidden="true"><i>${i + 1}</i>${I.check}</span><span class="chat-guide-say">${esc(s.say)}</span></button></li>`).join("")}</ol>`;
      code.parentElement.replaceWith(box);
      if (running?.key === box.dataset.guide) mark(box, running.at);
    }
  }

  /** Shows which step is on screen (at >= 0), or puts the card back (at < 0). */
  function mark(box, at) {
    const on = at >= 0;
    box.classList.toggle("is-running", on);
    box.querySelectorAll(".chat-guide-steps li").forEach((li, i) => {
      li.classList.toggle("is-now", on && i === at);
      li.classList.toggle("is-done", on && i < at);
    });
    const go = box.querySelector(".chat-guide-go");
    if (!go || go.hasAttribute("data-guide-stop") === on) return;
    go.classList.toggle("primary", !on);
    go.classList.add("is-swapped");
    go.toggleAttribute("data-guide-stop", on);
    go.innerHTML = on ? `${I.x}<span>${tr("案内を止める")}</span>` : `${I.play}<span>${tr("画面で案内を始める")}</span>`;
  }
  function follow(key, at) {
    running = at >= 0 ? { key, at } : running?.key === key ? null : running;
    for (const box of document.querySelectorAll(".chat-guide")) {
      if (box.dataset.guide === key) mark(box, at);
      else if (box.classList.contains("is-running") && at >= 0) mark(box, -1);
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
    for (let end = Date.now() + 30000; Date.now() < end; await wait(100)) {
      try {
        const view = win.document.getElementById("view");
        if (win.guideRunner && view?.dataset.route === name && !view.querySelector(".loading-screen, .ds-loading")) { await nextFrame(); return true; }
      } catch { return false; }
    }
    return false;
  }

  // Screens that are not pages: the app opens them itself, so the person has nothing to prepare
  const OPENERS = {
    "ext-review": async () => {   // the dialog that approves changed customizations (extension-review.js)
      const open = () => document.querySelector("dialog.ext-review[open]");
      if (!open() && typeof extWaiting === "function" && !extWaiting().length) throw new Error(tr("許可を待っている改造はありません。もう許可されています。"));
      if (!open()) await openExtReview();
      for (let end = Date.now() + 3000; !open() && Date.now() < end; await wait(100)) { /* the dialog fetches its list first */ }
      return open() ? window : null;
    },
  };
  /** The screen of step i: the last "screen" given up to it, else the guide's own. */
  const screenAt = (spec, i) => spec.steps.slice(0, i + 1).reduce((name, s) => (typeof s?.screen === "string" && s.screen ? s.screen : name), spec.screen || "");

  /** Opens the screen and returns the window to light up in: beside the chat when there is room, else the main view. */
  async function open(name) {
    if (OPENERS[name]) return OPENERS[name]();
    const where = screenFor(name);
    if (!where) {
      if (!name) return window;   // no screen given: guide on the one that is open
      // Left out of the sidebar but still there: the main view can show it. Anything else is a wrong name or a pack that is off
      if (typeof VIEWS === "undefined" || !Object.hasOwn(VIEWS, name) || packOffRoutes().has(name)) {
        throw Object.assign(new Error(tr("案内の画面「{name}」が見つかりません。画面名が違うか、パックがオフです。", { name: String(name).slice(0, 40) })), { kind: "err" });
      }
      if (route() !== name) location.hash = "#/" + name;
      return (await ready(window, name)) ? window : null;
    }
    if (typeof chatVisible === "function" && chatVisible() && typeof chatDockFits === "function" && chatDockFits()) {
      // Already open there: go on in it, without loading it again
      const shown = drawer.classList.contains("open") && drawer.querySelector('.chp-view[data-chp="screen"]');
      if (!shown || shown.dataset.route !== where.screen.group) await chpOpen({ kind: "screen", id: where.screen.group });
      const frame = drawer.querySelector(".chp-screen-frame");
      if (frame) {
        if (frame.dataset.route !== where.route) columnNavigate(frame, where.route);
        return (await ready(frame.contentWindow, where.route)) ? frame.contentWindow : null;
      }
    }
    if (route() !== where.route) location.hash = "#/" + where.route;
    return (await ready(window, where.route)) ? window : null;
  }

  let turns = 0;
  async function start(spec, at) {
    const key = JSON.stringify(spec), name = screenAt(spec, at), turn = ++turns;
    stop(key);
    follow(key, at);
    let win = null, why = "", kind = "ok";
    try { win = await open(name); } catch (ex) { why = ex.message; kind = ex.kind || kind; }
    if (turn !== turns) return;   // pressed again meanwhile
    if (!win?.guideRunner) { follow(key, -1); toast(why || tr("案内する画面を開けませんでした"), why ? kind : "err"); return; }
    active = win;
    // Steps on another screen are handed back here: the guide opens that screen and goes on (also with "back")
    const away = spec.steps.map((_, i) => i).filter((i) => screenAt(spec, i) !== name);
    const opts = { at, labels: labels(), away, onStep: (i) => turn === turns && follow(key, i),
      onEnd: () => turn === turns && follow(key, -1), onAway: (i) => turn === turns && start(spec, i) };   // an older run stays quiet
    if (!(await win.guideRunner.run(spec, opts))) { follow(key, -1); toast(tr("案内する画面を開けませんでした")); }
  }
  /** Ends the guide on screen. Moving on within the same guide (keep = its key) leaves the card as it is. */
  function stop(keep) {
    const was = active;
    active = null;
    try { was?.guideRunner?.stop(); } catch { /* the screen beside the chat was closed */ }
    if (running && running.key !== keep) follow(running.key, -1);
  }

  document.addEventListener("click", (e) => {
    const b = e.target instanceof Element && e.target.closest("[data-guide-at]");
    if (!b || b.disabled) return;
    const box = b.closest(".chat-guide");
    if (b.hasAttribute("data-guide-stop")) { e.preventDefault(); turns++; stop(); return; }
    let spec = null;
    try { spec = JSON.parse(box?.dataset.guide || ""); } catch { return; }
    e.preventDefault();
    start(spec, +b.dataset.guideAt || 0);
  });
  return { dom, start, stop };
})();
