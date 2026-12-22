/* DayShirube — the hours and minutes for <input type="time">. Opening, closing and placing them are in field-menu.js.
 * An hour is set at once and the panel stays open for the minutes; a minute closes it. Minutes come in steps of five
 * (or the field's own step when that is longer); any other minute can be typed in the field.
 * <input type="text" data-field-menu="time"> is the same as a 24-hour text field, for what a native one cannot hold: with
 * data-end it takes 24:00, the end of the day, and with data-daily (a time of every day) it does not offer the present time. What is typed is tidied on change (930 → 09:30), or put back when it is no time. */
"use strict";

(() => {
  const F = window.fieldMenu, { say } = F;
  const COLS = 6, pad = (n) => String(n).padStart(2, "0"), hm = (h, m) => `${pad(h)}:${pad(m)}`;
  const parse = (v) => {
    const m = /^(\d{1,2})(?::(\d{0,2})(?::.*)?)?$|^(\d{1,2})(\d\d)$/.exec((v || "").normalize("NFKC").trim());
    const h = +(m?.[1] ?? m?.[3]), min = +(m?.[2] ?? m?.[4] ?? 0);
    return m && min < 60 && (h < 24 || (h === 24 && !min)) ? { h, m: min } : null;
  };
  // min later than max is a range over midnight.
  const allowed = ({ input: { min, max } }, from, to = from) => min && max && min > max ? to >= min || from <= max : (!min || to >= min) && (!max || from <= max);
  const ends = (input) => "end" in input.dataset;
  const near = (c, m) => Math.floor(m / c.every) * c.every;

  F.add("time", {
    label: "時刻を設定",
    build(c) {
      const step = +c.input.step / 60, at = new Date();
      c.first = ends(c.input) ? 1 : 0;   // the hours are 0–23, or 1–24 for the end of something
      c.every = step >= 5 && 60 % step === 0 ? step : 5;
      const now = hm(at.getHours(), step >= 5 ? near(c, at.getMinutes()) : at.getMinutes());   // a longer step refuses the minutes between
      const v = parse(c.input.value) || { h: at.getHours(), m: 0 };
      c.h = v.h; c.m = near(c, v.m);   // where the arrow keys are
      const foot = ("daily" in c.input.dataset ? "" : `<button type="button" data-time="${now}" ${allowed(c, now) ? "" : "disabled"}>${say("現在")}</button>`)
        + (c.input.required || c.input.ariaRequired === "true" ? "" : '<button type="button" data-time=""></button>');
      const part = (name, label) => `<section><h4>${say(label)}</h4><div class="ds-time-grid" role="grid" aria-label="${say(label)}" data-part="${name}"></div></section>`;
      c.menu.innerHTML = part("h", "時") + part("m", "分")
        + (foot ? `<footer>${foot}</footer>` : "");
      const empty = c.menu.querySelector('footer [data-time=""]');
      if (empty) empty.textContent = c.none || say("時刻なし");
    },
    typed(c) { const v = parse(c.input.value); if (v) { c.h = v.h; c.m = near(c, v.m); } },
    draw(c, focus) {
      const v = parse(c.input.value), part = focus === true ? "h" : focus;
      const fill = (name, values, at, on, ok) => {
        const rows = [];
        for (let i = 0; i < values.length; i += COLS) rows.push(`<div role="row">${values.slice(i, i + COLS).map((n) =>
          `<button type="button" role="gridcell" data-${name}="${n}" tabindex="${n === at ? 0 : -1}" aria-selected="${n === on}" ${ok(n) ? "" : 'aria-disabled="true"'}>${name === "h" ? n : pad(n)}</button>`).join("")}</div>`);
        c.menu.querySelector(`[data-part=${name}]`).innerHTML = rows.join("");
      };
      fill("h", Array.from({ length: 24 }, (_, i) => i + c.first), Math.max(c.h, c.first), v?.h, (h) => allowed(c, hm(h, 0), hm(h, 59)));
      fill("m", Array.from({ length: 60 / c.every }, (_, i) => i * c.every), c.m, v?.m, (m) => (c.h < 24 || !m) && allowed(c, hm(c.h, m)));
      if (part) c.menu.querySelector(`[data-part=${part}] [tabindex="0"]`)?.focus({ preventScroll: true });
    },
    press(c, b) {
      if (b.dataset.time !== undefined) return F.choose(b.dataset.time);
      if (b.dataset.m) return F.choose(hm(c.h, +b.dataset.m));
      const inside = c.menu.contains(document.activeElement);
      c.h = +b.dataset.h;
      this.hour(c);
      if (c.h === 24) return F.close(true);   // no minutes to choose
      if (c.menu.isConnected) this.draw(c, inside && "m");
    },
    // Keep the minutes, moved into the range when the hour is at its edge.
    hour(c) {
      const { min, max } = c.input, v = hm(c.h, c.h === 24 ? 0 : parse(c.input.value)?.m ?? 0);
      const fit = allowed(c, v) ? v : [min, max].find((x) => x && parse(x).h === c.h) || v;
      c.m = near(c, parse(fit).m);
      F.put(fit.slice(0, 5));
    },
    // The arrows choose as they move, as they do in the field itself; Escape takes it back.
    key(c, e) {
      const name = e.target.closest("[data-part]").dataset.part, side = getComputedStyle(c.menu).direction === "rtl" ? -1 : 1;
      const step = { ArrowLeft: -side, ArrowRight: side, ArrowUp: -COLS, ArrowDown: COLS }[e.key];
      const every = name === "h" ? 1 : c.every, count = name === "h" ? 24 : 60 / c.every, first = name === "h" ? c.first : 0, i = Math.max(0, c[name] / every - first);
      if (step === undefined && e.key !== "Home" && e.key !== "End") return false;
      const to = e.key === "Home" ? i - i % COLS : e.key === "End" ? Math.min(count - 1, i - i % COLS + COLS - 1) : i + step;
      // Down from the last hours goes to the minutes, and up from the first minutes back to the hours.
      if (Math.abs(step) === COLS && (to < 0 || to >= count)) this.draw(c, to < 0 ? "h" : "m");
      else {
        c[name] = ((to + count) % count + first) * every;
        if (name === "m") { if (c.h < 24 && allowed(c, hm(c.h, c.m))) F.put(hm(c.h, c.m)); }
        else if (allowed(c, hm(c.h, 0), hm(c.h, 59))) this.hour(c);
        if (c.menu.isConnected) this.draw(c, name);
      }
      return true;
    },
  });

  // Before any other listener hears the change. defaultValue holds the last good time.
  addEventListener("change", (e) => {
    const el = e.target;
    if (!(el instanceof HTMLInputElement) || el.type !== "text" || el.dataset.fieldMenu !== "time") return;
    const v = parse(el.value), typed = el.value, empty = !typed.trim() && !el.required && el.ariaRequired !== "true";
    const good = v && (v.h < 24 || ends(el)) && allowed({ input: el }, hm(v.h, v.m));
    el.value = empty ? "" : good ? hm(v.h, v.m) : el.defaultValue;
    el.defaultValue = el.value;
    if (el.value !== typed) el.dispatchEvent(new Event("input", { bubbles: true }));
  }, true);
})();
