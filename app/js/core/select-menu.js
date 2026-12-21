/* DayShirube — the app's own menu for native <select> elements.
 * The <select> stays in the page (value, form data, change listeners all keep working); only the list that opens
 * is replaced by a menu in the same style as DSUI.pick. Touch devices keep the OS picker, which suits them better.
 * Opt out with <select data-native-menu>. Multi-line lists (multiple / size > 1) are left alone. */
"use strict";

(() => {
  const fine = matchMedia("(pointer: fine)");
  const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5 10 17l9-10"/></svg>';
  let open = null;   // { select, menu, items, active }

  const eligible = (el) => el instanceof HTMLSelectElement && fine.matches && !el.multiple && !(el.size > 1)
    && !el.disabled && !el.hasAttribute("data-native-menu") && !el.closest("[inert]");

  function close(refocus) {
    if (!open) return;
    const { select, menu } = open;
    open = null;
    select.removeAttribute("aria-expanded");
    menu.classList.remove("on");
    try { menu.hidePopover?.(); } catch {}
    menu.remove();
    if (refocus) select.focus({ preventScroll: true });
  }

  function choose(index) {
    const { select } = open;
    close(true);
    if (index < 0 || index === select.selectedIndex) return;
    select.selectedIndex = index;
    select.dispatchEvent(new Event("input", { bubbles: true }));
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function setActive(i, scroll = true) {
    const { items } = open;
    if (!items.length) return;
    open.active = (i + items.length) % items.length;
    items.forEach((b, n) => b.classList.toggle("active", n === open.active));
    const el = items[open.active];
    open.menu.setAttribute("aria-activedescendant", el.id);
    if (scroll) el.scrollIntoView({ block: "nearest" });
  }

  function place(select, menu) {
    const r = select.getBoundingClientRect(), gap = 6, pad = 12;
    const below = innerHeight - r.bottom - pad, above = r.top - pad;
    const up = below < 220 && above > below;
    menu.style.minWidth = Math.max(r.width, 180) + "px";
    menu.style.maxHeight = Math.max(120, Math.min(360, (up ? above : below) - gap)) + "px";
    const w = menu.offsetWidth;
    const rtl = getComputedStyle(select).direction === "rtl";
    let left = rtl ? r.right - w : r.left;
    left = Math.max(pad, Math.min(left, innerWidth - w - pad));
    menu.style.left = left + "px";
    menu.style.top = up ? "" : r.bottom + gap + "px";
    menu.style.bottom = up ? innerHeight - r.top + gap + "px" : "";
    menu.classList.toggle("up", up);
  }

  function show(select) {
    close();
    const menu = document.createElement("div");
    const id = "dsSelect" + Math.random().toString(36).slice(2, 8);
    menu.className = "ds-select-menu";
    menu.setAttribute("role", "listbox");
    menu.tabIndex = -1;
    const label = select.getAttribute("aria-label") || select.labels?.[0]?.textContent?.trim();
    if (label) menu.setAttribute("aria-label", label);
    const items = [];
    const add = (opt, parent) => {
      if (opt.hidden) return;
      const b = document.createElement("div");
      b.className = "ds-select-opt" + (opt.selected ? " on" : "");
      b.id = `${id}-${opt.index}`;
      b.setAttribute("role", "option");
      b.setAttribute("aria-selected", String(opt.selected));
      b.dataset.index = opt.index;
      if (opt.disabled || opt.parentElement?.disabled) b.setAttribute("aria-disabled", "true");
      else items.push(b);
      const text = document.createElement("span");
      text.textContent = opt.label || opt.text;
      b.append(text);
      b.insertAdjacentHTML("beforeend", opt.selected ? CHECK : "");
      parent.append(b);
    };
    for (const child of select.children) {
      if (child instanceof HTMLOptGroupElement) {
        const h = document.createElement("div");
        h.className = "ds-select-h";
        h.textContent = child.label;
        menu.append(h);
        [...child.children].forEach((o) => o instanceof HTMLOptionElement && add(o, menu));
      } else if (child instanceof HTMLOptionElement) add(child, menu);
    }
    // Inside a modal <dialog> the menu must join the top layer to be seen; elsewhere it sits next to the select.
    (select.closest("dialog") || document.body).append(menu);
    if (menu.showPopover) { menu.popover = "manual"; try { menu.showPopover(); } catch {} }
    open = { select, menu, items, active: -1 };
    select.setAttribute("aria-expanded", "true");
    place(select, menu);
    const current = items.findIndex((b) => +b.dataset.index === select.selectedIndex);
    setActive(current < 0 ? 0 : current);
    requestAnimationFrame(() => menu.classList.add("on"));

    menu.addEventListener("mousedown", (e) => e.preventDefault());   // keep focus on the select
    menu.addEventListener("click", (e) => {
      const b = e.target.closest(".ds-select-opt");
      if (b && b.getAttribute("aria-disabled") !== "true") choose(+b.dataset.index);
    });
    menu.addEventListener("pointermove", (e) => {
      const i = items.indexOf(e.target.closest(".ds-select-opt"));
      if (i >= 0 && i !== open?.active) setActive(i, false);
    });
  }

  let typed = "", typedAt = 0;
  function typeAhead(key) {
    const now = Date.now();
    typed = now - typedAt > 700 ? key : typed + key;
    typedAt = now;
    const { items, active } = open;
    const n = items.length, q = typed.toLowerCase();
    for (let k = typed.length > 1 ? 0 : 1; k <= n; k++) {
      const i = (active + k) % n;
      if (items[i].textContent.trim().toLowerCase().startsWith(q)) { setActive(i); return; }
    }
  }

  addEventListener("mousedown", (e) => {
    if (open && !open.menu.contains(e.target)) {
      const same = e.target === open.select;
      close();
      if (same) { e.preventDefault(); return; }
    }
    const select = e.target instanceof HTMLSelectElement ? e.target : null;
    if (e.button !== 0 || !eligible(select)) return;
    e.preventDefault();
    select.focus({ preventScroll: true });
    show(select);
  }, true);

  addEventListener("keydown", (e) => {
    if (open) {
      const { items, active } = open;
      const k = e.key;
      if (k === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
      else if (k === "Tab") close();
      else if (k === "ArrowDown") { e.preventDefault(); setActive(active + 1); }
      else if (k === "ArrowUp") { e.preventDefault(); setActive(active - 1); }
      else if (k === "Home" || k === "PageUp") { e.preventDefault(); setActive(0); }
      else if (k === "End" || k === "PageDown") { e.preventDefault(); setActive(items.length - 1); }
      else if (k === "Enter" || k === " ") { e.preventDefault(); if (items[active]) choose(+items[active].dataset.index); }
      else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); typeAhead(k); }
      return;
    }
    const select = e.target;
    if (!eligible(select) || e.ctrlKey || e.metaKey) return;
    if ([" ", "Enter", "ArrowDown", "ArrowUp", "F4"].includes(e.key)) { e.preventDefault(); show(select); }
  }, true);

  const reposition = (e) => {
    if (!open) return;
    if (e?.type === "scroll" && open.menu.contains(e.target)) return;
    if (!open.select.isConnected) { close(); return; }
    if (e?.type === "scroll") close(); else place(open.select, open.menu);
  };
  addEventListener("scroll", reposition, true);
  addEventListener("resize", reposition);
  addEventListener("blur", () => close());
  document.addEventListener("focusout", (e) => { if (open && e.target === open.select) setTimeout(() => open && document.activeElement !== open.select && close(), 0); });
})();
