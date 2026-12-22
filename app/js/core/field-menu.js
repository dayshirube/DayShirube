/* DayShirube — what date-menu.js and time-menu.js share: a panel that opens from a native date or time field.
 * The <input> stays in the page (typing, value, min / max, form data, change listeners all keep working); only the panel the
 * browser would open is replaced. Runs in the app and inside every pack frame, like select-menu.js. Touch devices keep the
 * OS picker. Opt out with data-native-menu on the input. A text field can use a panel too, with data-field-menu="time"
 * (see time-menu.js); it has no picker of the OS, so its panel also opens by touch. */
"use strict";

(() => {
  if (window.fieldMenu) return;
  const fine = matchMedia("(pointer: fine)");
  const say = (text) => typeof tr === "function" ? tr(text) : window.DSUI?.t?.(text) ?? text;
  const locale = () => typeof uiLocale === "function" ? uiLocale() : window.DSUI?.locale?.() || document.documentElement.lang || "ja";
  const kinds = {};  // input type → { label, build(c), draw(c, focus), press(c, button), key(c, event), typed(c) }
  let own = false;   // the input event comes from put()
  let open = null;   // c: { input, anchor, menu, kind, saved, none } and what the kind keeps

  const kindOf = (el) => el.dataset.fieldMenu || el.type;
  const eligible = (el) => el instanceof HTMLInputElement && Object.hasOwn(kinds, kindOf(el)) && (fine.matches || !!el.dataset.fieldMenu) && !el.disabled && !el.readOnly
    && !el.hasAttribute("data-native-menu") && !el.closest("[inert]");
  const tell = (input, ...types) => types.forEach((type) => input.dispatchEvent(new Event(type, { bubbles: true })));

  /** Close the panel. A value put while it was open is reported as one change, or taken back with { undo }. */
  function close(refocus, { undo = false } = {}) {
    if (!open) return;
    const { input, anchor, menu, saved } = open;
    open = null;
    anchor.removeAttribute("aria-expanded");
    try { menu.hidePopover?.(); } catch {}
    menu.remove();
    if (refocus) anchor.focus({ preventScroll: true });
    if (input.value === saved) return;
    if (undo) { input.value = saved; tell(input, "input"); } else tell(input, "change");
  }

  /** Set the value while the panel stays open; change listeners hear about it when it closes. */
  function put(value) {
    if (open.input.value === value) return;
    open.input.value = value;
    own = true;
    try { tell(open.input, "input"); } finally { own = false; }
  }
  function choose(value) { put(value); close(true); }   // a listener of put() may have closed it already

  function place() {
    const { anchor, menu } = open, r = anchor.getBoundingClientRect(), gap = 6, pad = 8;
    if (r.bottom < 0 || r.top > innerHeight) return close();
    const w = menu.offsetWidth, h = menu.offsetHeight;
    const up = innerHeight - r.bottom - gap - pad < h && r.top > innerHeight - r.bottom;
    const left = getComputedStyle(anchor).direction === "rtl" ? r.right - w : r.left;
    menu.style.left = Math.max(pad, Math.min(left, innerWidth - w - pad)) + "px";
    menu.style.top = Math.max(pad, Math.min(up ? r.top - gap - h : r.bottom + gap, innerHeight - h - pad)) + "px";
    menu.classList.toggle("up", up);
  }

  function show(input, { anchor = input, none, focus = true } = {}) {
    close();
    const kind = kinds[kindOf(input)], menu = document.createElement("div");
    menu.className = "ds-field-menu";
    menu.setAttribute("role", "dialog");
    menu.setAttribute("aria-label", input.getAttribute("aria-label") || input.labels?.[0]?.textContent?.trim() || say(kind.label));
    const c = open = { input, anchor, menu, kind, none, saved: input.value };
    kind.build(c);
    // Inside a modal <dialog> the panel must join the top layer to be seen, as in select-menu.js.
    (anchor.closest("dialog") || document.body).append(menu);
    if (menu.showPopover) { menu.popover = "manual"; try { menu.showPopover(); } catch {} }
    anchor.setAttribute("aria-expanded", "true");
    kind.draw(c, false);
    place();
    if (focus) kind.draw(c, true);
    requestAnimationFrame(() => menu.classList.add("on"));

    // Presses stay here: the field keeps the focus for typing, and a dialog around it does not take them as presses outside.
    menu.addEventListener("mousedown", (e) => e.preventDefault());
    for (const type of ["pointerdown", "mousedown", "click"]) menu.addEventListener(type, (e) => e.stopPropagation());
    menu.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (b && !b.disabled && b.getAttribute("aria-disabled") !== "true") kind.press(c, b);
    });
  }

  // The keys that open a browser's own picker. Plain arrows keep changing the part under the caret of a native field.
  const opens = (e) => (e.key === "ArrowDown" && !!e.target.dataset?.fieldMenu) || e.key === " " || e.key === "F4" || (e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp"));
  function onKey(e) {
    const { menu, input, kind } = open, k = e.key;
    if (k === "Escape") { e.preventDefault(); e.stopPropagation(); return close(true, { undo: true }); }
    if (!menu.contains(e.target)) {
      if (k === "Enter") close();   // what was typed stands, and Enter does what it does in the form
      else if (e.target === input && opens(e)) { e.preventDefault(); kind.draw(open, true); }
      return;
    }
    if (e.metaKey || e.ctrlKey) return;
    e.stopPropagation();
    if (k === "Tab") {   // stays inside, as in a dialog
      const stops = [...menu.querySelectorAll("button:not(:disabled)")].filter((b) => b.tabIndex >= 0), i = stops.indexOf(document.activeElement);
      e.preventDefault();
      stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length].focus();
    } else if (e.target.closest('[role="grid"]') && kind.key(open, e)) e.preventDefault();
  }

  addEventListener("mousedown", (e) => {
    if (open && !open.menu.contains(e.target) && e.target !== open.input && !open.anchor.contains(e.target)) close();
  }, true);
  // Browsers open their picker as the click's default action, so stopping that leaves the caret where it was pressed.
  addEventListener("click", (e) => {
    if (!eligible(e.target)) return;
    e.preventDefault();
    if (open?.input === e.target) return;
    if (e.target.dataset.fieldMenu) e.target.select();   // typing replaces the time, as it does in a native field
    show(e.target, { focus: false });
  }, true);
  addEventListener("keydown", (e) => {
    if (open) return onKey(e);
    if (!eligible(e.target) || e.ctrlKey || e.metaKey || !opens(e)) return;
    e.preventDefault();
    show(e.target);
  }, true);
  // Typed, or set by other code: the panel follows. Its change event is its own, so it is not reported again on closing.
  addEventListener("input", (e) => {
    if (!open || own || e.target !== open.input) return;
    open.kind.typed(open);
    open.kind.draw(open, false);
  }, true);
  addEventListener("change", (e) => { if (open && e.target === open.input) open.saved = open.input.value; }, true);
  const follow = (e) => {
    if (!open || open.menu.contains(e.target)) return;
    if (open.anchor.isConnected) place(); else close();
  };
  addEventListener("scroll", follow, true);
  addEventListener("resize", follow);
  addEventListener("blur", (e) => { if (e.target === window) close(); });
  document.addEventListener("focusout", () => setTimeout(() => {
    if (open && ![open.input, open.anchor].includes(document.activeElement) && !open.menu.contains(document.activeElement) && document.activeElement !== document.body) close();
  }, 0));

  window.fieldMenu = { add: (type, kind) => { kinds[type] = kind; }, open: show, close, put, choose, say, locale };
})();
