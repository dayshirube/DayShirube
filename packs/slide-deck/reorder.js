// Drag the entries of a list into another order. The others move aside, and the list scrolls near its ends.
// A mouse drags at once; a finger holds first, because a swipe scrolls the list.
window.slideReorder = (() => {
  "use strict";
  const START = 5, HOLD = 320, EDGE = 44, SETTLE = 160;

  // items: the selector of the entries. range(i) -> [first, last] index it may go to. drop(from, to) saves the order.
  return (list, { items: selector, range, drop }) => {
    let press = null, drag = null;
    const still = matchMedia("(prefers-reduced-motion: reduce)");

    function begin() {
      const all = [...list.querySelectorAll(selector)], from = all.indexOf(press.item);
      if (from < 0 || !press.item.isConnected) return end();
      clearTimeout(press.timer);
      const across = getComputedStyle(list).display === "flex";   // the strip on a narrow screen
      const [pos, size] = across ? ["offsetLeft", "offsetWidth"] : ["offsetTop", "offsetHeight"];
      const [first, last] = range(from);
      drag = { all, from, to: from, first, last, across, at: all.map(el => el[pos]), size: all.map(el => el[size]),
        scroll: across ? "scrollLeft" : "scrollTop" };
      drag.gap = all.length > 1 ? drag.at[1] - drag.at[0] - drag.size[0] : 0;
      drag.base = list[drag.scroll];
      list.classList.add("sorting");
      press.item.classList.add("dragged");
      try { list.setPointerCapture(press.id); } catch {}   // the pointer is already gone
      place();
      drag.frame = requestAnimationFrame(roll);
    }
    const shift = (el, d) => { el.style.transform = d ? `translate${drag.across ? "X" : "Y"}(${d}px)` : ""; };
    function place() {
      const { all, at, size, from, first, last } = drag;
      const moved = (drag.across ? press.x - press.x0 : press.y - press.y0) + list[drag.scroll] - drag.base;
      const d = Math.max(at[first] - at[from], Math.min(moved, at[last] + size[last] - size[from] - at[from]));
      // Compare the leading edge with the middle of each neighbour, so that a tall entry still reaches the ends.
      const head = at[from] + d, tail = head + size[from], room = size[from] + drag.gap;
      drag.to = from;
      for (let i = first; i <= last; i++) {
        if (i === from) continue;
        const middle = at[i] + size[i] / 2, passed = i < from ? head < middle : tail > middle;
        if (passed) drag.to = i < from ? Math.min(drag.to, i) : i;
        shift(all[i], passed ? i < from ? room : -room : 0);
      }
      shift(all[from], d);
    }
    function roll() {
      if (!drag) return;
      if (!list.isConnected) return end();   // the screen was drawn again
      const box = list.getBoundingClientRect();
      const [p, low, high] = drag.across ? [press.x, box.left, box.right] : [press.y, box.top, box.bottom];
      const speed = p < low + EDGE ? p - low - EDGE : p > high - EDGE ? p - high + EDGE : 0;
      if (speed) {
        list[drag.scroll] += Math.max(-14, Math.min(14, speed / 4));
        place();
      }
      drag.frame = requestAnimationFrame(roll);
    }

    function end(save = false) {
      if (!press) return;
      clearTimeout(press.timer);
      for (const [type, fn] of events) window.removeEventListener(type, fn, true);
      const { item } = press, d = drag;
      press = drag = null;
      if (!d) return;
      cancelAnimationFrame(d.frame);
      // The click that follows the release would open the page under the pointer.
      const swallow = e => { e.preventDefault(); e.stopPropagation(); };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      const to = save ? d.to : d.from;
      const slot = to > d.from ? d.at[to] + d.size[to] - d.size[d.from] : d.at[to];
      item.classList.add("settling");
      item.style.transform = `translate${d.across ? "X" : "Y"}(${slot - d.at[d.from]}px)`;
      if (to === d.from) for (const el of d.all) el.style.transform = "";
      setTimeout(() => {
        if (to !== d.from) return drop(d.from, to);   // drawing the saved order replaces the list
        list.classList.remove("sorting");
        item.classList.remove("dragged", "settling");
      }, still.matches ? 0 : SETTLE);
    }

    const events = [
      ["pointermove", e => {
        if (e.pointerId !== press.id) return;
        press.x = e.clientX; press.y = e.clientY;
        if (drag) return place();
        const far = Math.hypot(press.x - press.x0, press.y - press.y0);
        if (press.touch ? far > 10 : far > START) press.touch ? end() : begin();
      }],
      ["pointerup", e => { if (e.pointerId === press.id) end(true); }],
      ["pointercancel", e => { if (e.pointerId === press.id) end(); }],
      ["blur", e => { if (e.target === window) end(); }],
      ["keydown", e => { if (drag && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(); } }],
    ];
    list.addEventListener("pointerdown", e => {
      const item = e.target.closest(selector);
      if (press || list.classList.contains("sorting") || e.button || !e.isPrimary || !item || e.target.closest("[data-no-drag]")) return;
      const touch = e.pointerType === "touch";
      press = { id: e.pointerId, item, touch, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY };
      if (touch) press.timer = setTimeout(begin, HOLD);
      for (const [type, fn] of events) window.addEventListener(type, fn, true);
    });
    list.addEventListener("touchmove", e => { if (drag) { e.preventDefault(); e.stopPropagation(); } }, { passive: false });
    list.addEventListener("contextmenu", e => { if (press?.touch) e.preventDefault(); });
    list.addEventListener("dragstart", e => e.preventDefault());   // the pictures have a drag of their own
  };
})();
