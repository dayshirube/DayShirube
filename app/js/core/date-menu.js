/* DayShirube — the calendar for <input type="date">. Opening, closing and placing it are in field-menu.js.
 * fieldMenu.open(input, { anchor, none }) opens it from another control; none is the label of the button that clears the date. */
"use strict";

(() => {
  const F = window.fieldMenu, { say, locale } = F;
  const arrow = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const LEFT = arrow("M15 5l-7 7 7 7"), RIGHT = arrow("M9 5l7 7-7 7"), DOWN = arrow("M6 9l6 6 6-6");
  const day = (y, m, d) => { const x = new Date(2000, 0, 1); x.setFullYear(y, m, d); return x; };
  const add = (d, n) => day(d.getFullYear(), d.getMonth(), d.getDate() + n);
  // Same day of another month, or that month's last day.
  const addMonths = (d, n) => day(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), day(d.getFullYear(), d.getMonth() + n + 1, 0).getDate()));
  const key = (d) => `${String(d.getFullYear()).padStart(4, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  // While a year is being typed the value passes through years like 0002; those do not move the calendar.
  const parse = (v) => { const m = /^([1-9]\d{3})-(\d\d)-(\d\d)$/.exec(v || ""); return m && day(+m[1], m[2] - 1, +m[3]); };
  const now = () => typeof TODAY !== "undefined" ? TODAY : new Date();
  const allowed = ({ input }, from, to = from) => (!input.min || to >= input.min) && (!input.max || from <= input.max);

  F.add("date", {
    label: "日付",
    build(c) {
      const { input, menu } = c, today = key(now());
      menu.innerHTML = `<header><button type="button" class="ds-date-title" data-title><span aria-live="polite"></span>${DOWN}</button>
          <button type="button" class="ds-date-step" data-step="-1">${LEFT}</button><button type="button" class="ds-date-step" data-step="1">${RIGHT}</button></header>
        <div data-body></div>
        <footer><button type="button" data-date="${today}" ${allowed(c, today) ? "" : "disabled"}>${say("今日")}</button>${input.required ? "" : '<button type="button" data-date=""></button>'}</footer>`;
      const empty = menu.querySelector('footer [data-date=""]');
      if (empty) empty.textContent = c.none || say("日付なし");
      c.months = false;   // the twelve months are shown instead of the days
      c.cursor = parse(input.value) || parse(input.min > today ? input.min : input.max && input.max < today ? input.max : today);
    },
    typed(c) { c.cursor = parse(c.input.value) || c.cursor; c.months = false; },
    draw(c, focus) {
      const { input, menu, cursor, months } = c;
      const y = cursor.getFullYear(), m = cursor.getMonth(), today = key(now());
      const long = new Intl.DateTimeFormat(locale(), { year: "numeric", month: "long", day: "numeric", weekday: "short" });
      const title = menu.querySelector("[data-title]");
      title.firstChild.textContent = day(y, m, 1).toLocaleDateString(locale(), months ? { year: "numeric" } : { year: "numeric", month: "long" });
      title.setAttribute("aria-expanded", String(months));
      for (const b of menu.querySelectorAll("[data-step]")) {
        const n = +b.dataset.step;
        b.setAttribute("aria-label", say(months ? (n < 0 ? "前の年" : "次の年") : n < 0 ? "前の月" : "次の月"));
        b.disabled = months ? !allowed(c, key(day(y + n, 0, 1)), key(day(y + n, 11, 31))) : !allowed(c, key(day(y, m + n, 1)), key(day(y, m + n + 1, 0)));
      }
      const body = menu.querySelector("[data-body]");
      if (months) {
        const picked = input.value.slice(0, 7);
        body.innerHTML = `<div class="ds-month-grid" role="grid">${Array.from({ length: 12 }, (_, i) => {
          const first = day(y, i, 1), v = key(first).slice(0, 7);
          return `<button type="button" data-month="${i}" tabindex="${i === m ? 0 : -1}" class="${v === picked ? "on" : ""}${v === today.slice(0, 7) ? " now" : ""}"
            ${allowed(c, key(first), key(day(y, i + 1, 0))) ? "" : "disabled"}>${first.toLocaleDateString(locale(), { month: "short" })}</button>`;
        }).join("")}</div>`;
      } else {
        const first = day(y, m, 1), start = add(first, -((first.getDay() + 6) % 7));   // weeks start on Monday, as on the app's calendars
        body.innerHTML = `<div class="ds-date-days" role="grid"><div role="row">${Array.from({ length: 7 }, (_, i) =>
          `<small role="columnheader">${add(start, i).toLocaleDateString(locale(), { weekday: "narrow" })}</small>`).join("")}</div>${Array.from({ length: 6 }, (_, w) =>
          `<div role="row">${Array.from({ length: 7 }, (_, i) => {
            const d = add(start, w * 7 + i), v = key(d);
            return `<button type="button" role="gridcell" data-date="${v}" tabindex="${v === key(cursor) ? 0 : -1}" class="${d.getMonth() === m ? "" : "out"}"
              aria-label="${long.format(d)}" aria-selected="${v === input.value}" ${v === today ? 'aria-current="date"' : ""} ${allowed(c, v) ? "" : 'aria-disabled="true"'}>${d.getDate()}</button>`;
          }).join("")}</div>`).join("")}</div>`;
      }
      if (focus) body.querySelector('[tabindex="0"]')?.focus({ preventScroll: true });
    },
    press(c, b) {
      const inside = c.menu.contains(document.activeElement);
      if (b.dataset.date !== undefined) return F.choose(b.dataset.date);
      if (b.dataset.step) c.cursor = addMonths(c.cursor, b.dataset.step * (c.months ? 12 : 1));
      else if (b.dataset.month) { c.cursor = addMonths(c.cursor, b.dataset.month - c.cursor.getMonth()); c.months = false; }
      else c.months = !c.months;
      this.draw(c, inside && !!b.dataset.month);
    },
    key(c, e) {
      const { cursor, months } = c, k = e.key, side = getComputedStyle(c.menu).direction === "rtl" ? -1 : 1, wd = (cursor.getDay() + 6) % 7;
      const step = { ArrowLeft: -side, ArrowRight: side, ArrowUp: months ? -4 : -7, ArrowDown: months ? 4 : 7, Home: months ? -cursor.getMonth() : -wd, End: months ? 11 - cursor.getMonth() : 6 - wd }[k];
      if (step !== undefined) c.cursor = months ? addMonths(cursor, step) : add(cursor, step);
      else if (k === "PageUp" || k === "PageDown") c.cursor = addMonths(cursor, (k === "PageUp" ? -1 : 1) * (months || e.shiftKey ? 12 : 1));
      else return false;
      this.draw(c, true);
      return true;
    },
  });
})();
