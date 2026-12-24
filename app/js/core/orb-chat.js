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

  // Keep the real input focused and usable throughout. Only the empty shell travels back.
  function morph(origin, panel, closing = false) {
    reveal?.cancel();
    reveal = null;
    document.querySelector(".orb-morph")?.remove();
    if (!origin?.width || !panel?.width || !matchMedia("(prefers-reduced-motion: no-preference)").matches) return;
    const dx = origin.right - panel.right, dy = origin.bottom - panel.bottom;
    const frames = [
      { clipPath: "inset(calc(100% - 44px) 0 0 calc(100% - 44px) round 22px)", transform: `translate(${dx}px,${dy}px)` },
      { clipPath: "inset(calc(100% - 48px) 0 0 0 round 22px)", transform: "none", offset: .56 },
      { clipPath: "inset(0 round 20px)", transform: "none" },
    ];
    const options = { duration: closing ? 260 : 400, easing: "cubic-bezier(.3,.65,.28,1)", direction: closing ? "reverse" : "normal" };
    const ghost = document.createElement("div");
    ghost.className = "orb-morph";
    ghost.setAttribute("aria-hidden", "true");
    Object.assign(ghost.style, { left: panel.left + "px", top: panel.top + "px", width: panel.width + "px", height: panel.height + "px" });
    ghost.innerHTML = aiOrb();
    document.body.append(ghost);
    const ball = ghost.firstElementChild;
    ball.animate([{opacity: 1}, {opacity: .95, offset: .45}, {opacity: 0}], options);
    const flight = ghost.animate(frames.map((frame, i) => ({ ...frame, opacity: [1, .88, 0][i] })), options);
    flight.onfinish = flight.oncancel = () => ghost.remove();
    if (!closing) {
      const clip = reveal = panel.element.animate(frames, options);
      clip.onfinish = clip.oncancel = () => { if (reveal === clip) reveal = null; };
    }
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
  return { drops, morph, bounds, follow, hint, meeting, unpin };
})();
