/* Screen chat interactions shared by desktop and phone. */
"use strict";

const orbChat = (() => {
  function drops(button, accept, error) {
    const supported = dt => [...(dt?.types || [])].some(t => t === "Files" || t === "text/plain");
    const clear = () => button.classList.remove("orb-drop");
    for (const name of ["dragenter", "dragover"]) {
      button.addEventListener(name, e => {
        if (!supported(e.dataTransfer)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        button.classList.add("orb-drop");
      });
    }
    button.addEventListener("dragleave", clear);
    document.addEventListener("dragend", clear);
    button.addEventListener("drop", async e => {
      clear();
      e.preventDefault();
      e.stopPropagation();
      // DataTransfer can only be read during this event, before opening the conversation.
      const files = [...e.dataTransfer.files];
      const text = files.length ? "" : e.dataTransfer.getData("text/plain");
      if (!files.length && !text.trim()) return;
      try { await accept(text, files); }
      catch (err) { error(tr("開けませんでした: {0}", { 0: err.message })); }
    });
  }

  // A late history or agent response can replace the composer mid-flight.
  let reveal;
  function follow(element) {
    if (element && reveal && reveal.effect.target !== element) reveal.effect.target = element;
  }

  const EASE = "cubic-bezier(.3,.65,.28,1)";
  const BALL = "inset(calc(100% - 44px) 0 0 calc(100% - 44px) round 22px)";
  const BAR = "inset(calc(100% - 48px) 0 0 0 round 22px)";
  // Wider than the panel: its shadow is uncovered on the way instead of appearing after the last frame.
  const WHOLE = "inset(-60px round 80px)";
  const moves = () => matchMedia("(prefers-reduced-motion: no-preference)").matches;
  const away = (origin, panel) => `translate(${origin.right - panel.right}px,${origin.bottom - panel.bottom}px)`;

  function stop() {
    reveal?.cancel();
    reveal = null;
    document.querySelector(".orb-morph")?.remove();
  }
  function shell(panel, name) {
    const ghost = document.createElement("div");
    ghost.className = name;
    ghost.inert = true;
    ghost.setAttribute("aria-hidden", "true");
    Object.assign(ghost.style, { left: panel.left + "px", top: panel.top + "px", width: panel.width + "px", height: panel.height + "px" });
    ghost.innerHTML = aiOrb();
    document.body.append(ghost);
    return ghost;
  }

  // Keep the real input focused and usable throughout.
  function morph(origin, panel) {
    stop();
    if (!origin?.width || !panel?.width || !moves()) return;
    const frames = [
      { clipPath: BALL, transform: away(origin, panel) },
      { clipPath: BAR, transform: "none", offset: .56 },
      { clipPath: WHOLE, transform: "none" },
    ];
    const options = { duration: 400, easing: EASE };
    const ghost = shell(panel, "orb-morph");
    ghost.firstElementChild.animate([{opacity: 1}, {opacity: .95, offset: .45}, {opacity: 0}], options);
    const flight = ghost.animate(frames.map((frame, i) => ({ ...frame, opacity: [1, .88, 0][i] })), options);
    flight.onfinish = flight.oncancel = () => ghost.remove();
    const clip = reveal = panel.element.animate(frames, options);
    clip.onfinish = clip.oncancel = () => { if (reveal === clip) reveal = null; };
  }

  /** Takes a panel off the screen. What it showed is kept for leave(), which carries it back to the button. */
  function lift(element) {
    if (!element) return;
    // Closed while still opening: go back from the part that was in sight.
    const clip = reveal?.effect.target === element ? getComputedStyle(element).clipPath : "";
    stop();
    const panel = { ...bounds(element), clip };
    if (moves()) {
      panel.scrolls = [...element.querySelectorAll("*")].filter(x => x.scrollTop).map(x => [x, x.scrollTop]);
      // A frame would load again in its new place.
      for (const frame of element.querySelectorAll("iframe")) {
        const { width, height } = frame.getBoundingClientRect(), blank = document.createElement("div");
        Object.assign(blank.style, { width: width + "px", height: height + "px" });
        frame.replaceWith(blank);
      }
    }
    element.remove();
    return panel;
  }

  /** The way back: the panel shrinks into the button. One from lift() keeps its content in sight at first. */
  function leave(origin, panel) {
    stop();
    if (!origin?.width || !panel?.width || !moves()) return;
    const options = { duration: 300, easing: EASE, fill: "forwards" };
    const ghost = shell(panel, "orb-morph leaving"), ball = ghost.firstElementChild;
    if (panel.scrolls) {
      const content = panel.element;
      // Only a picture from here on: nothing that looks for the conversation may find it.
      for (const x of [content, ...content.querySelectorAll("[id], [data-pane]")]) {
        x.removeAttribute("id");
        x.removeAttribute("data-pane");
      }
      content.removeAttribute("data-compact-chat");
      content.classList.add("orb-leaving");
      ghost.prepend(content);
      for (const [x, top] of panel.scrolls) x.scrollTop = top;
      content.animate([{ opacity: 1 }, { opacity: 0, offset: .55 }, { opacity: 0 }], options);
    }
    ball.animate([{ opacity: 0 }, { opacity: 1, offset: .6 }, { opacity: 1 }], options);
    const flight = ghost.animate([
      { clipPath: panel.clip || WHOLE, transform: "none", opacity: 1 },
      { clipPath: BAR, transform: "none", opacity: 1, offset: .55 },
      { opacity: 1, offset: .85 },
      { clipPath: BALL, transform: away(origin, panel), opacity: 0 },
    ], options);
    flight.onfinish = flight.oncancel = () => ghost.remove();
  }

  /** The history arrived after the panel had opened: grow from the height it had. */
  function grow(element, height) {
    const full = element.offsetHeight, added = full - height;
    if (added < 8 || !moves()) return;
    const ghost = document.querySelector(".orb-morph:not(.leaving)");
    if (ghost) Object.assign(ghost.style, { top: parseFloat(ghost.style.top) - added + "px", height: full + "px" });
    let seen = height;
    if (reveal) {
      // Until the bar is drawn the height plays no part. After that, continue from the part in sight.
      const risen = (reveal.effect.getComputedTiming().progress - .56) / .44;
      if (risen <= 0) return;
      seen = 48 + (height - 48) * risen;
      reveal.cancel();
    }
    const clip = reveal = element.animate([{ clipPath: `inset(${full - seen}px 0 0 0 round 20px)` }, { clipPath: WHOLE }], { duration: 260, easing: EASE });
    clip.onfinish = clip.oncancel = () => { if (reveal === clip) reveal = null; };
  }
  function bounds(element) {
    if (element) return { ...element.getBoundingClientRect().toJSON(), element };
  }

  // Use the existing message and actions. When the launcher is hidden, leave it in its normal place.
  function hint(button, toast) {
    if (!button || !toast) return;
    const r = button.getBoundingClientRect();
    if (!r.width || r.top < 120 || getComputedStyle(button).visibility !== "visible" ||
        document.querySelector("dialog[open], .m-sheet-bg, #approvalTray:not(:empty)")) return;
    toast.style.setProperty("--orb-right", Math.max(10, innerWidth - r.right) + "px");
    toast.style.setProperty("--orb-bottom", (innerHeight - r.top + 10) + "px");
    toast.classList.add("orb-hint");
  }

  let lastMeeting;
  function meeting(start, show) {
    const now = new Date();
    const minutes = hm(start) - now.getHours() * 60 - now.getMinutes();
    const key = iso(now) + start;
    if (document.hidden || !Number.isFinite(minutes) || minutes < 0 || lastMeeting === key) return;
    lastMeeting = key;
    show(minutes);
  }

  function unpin() {
    document.querySelector(".orb-hint")?.classList.remove("orb-hint");
  }
  window.addEventListener("resize", unpin);
  return { drops, morph, lift, leave, grow, bounds, follow, hint, meeting, unpin };
})();
