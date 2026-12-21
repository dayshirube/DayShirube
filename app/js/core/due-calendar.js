// The native date field stays in the tab order for typed input and form validation.
export function bindDueCalendar(input) {
  const holder = input.parentElement;
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-haspopup", "dialog");
  button.innerHTML = `<span></span>${I.cal}`;
  const format = new Intl.DateTimeFormat(uiLocale(), { year: "numeric", month: "short", day: "numeric" });
  const sync = () => {
    const value = input.value ? format.format(pd(input.value)) : tr("期限なし");
    button.firstChild.textContent = value;
    button.setAttribute("aria-label", tr("期限") + " " + value);
    button.classList.toggle("empty-date", !input.value);
  };
  sync();
  input.addEventListener("input", sync);
  holder.append(button);
  button.onclick = () => {
    let cursor = pd(input.value) || TODAY;
    const dlg = document.createElement("dialog");
    dlg.className = "due-calendar";
    dlg.setAttribute("aria-label", tr("期限"));
    dlg.innerHTML = `<header><button class="icon-btn" data-month="-1" aria-label="${tr("前の月")}">${I.left}</button>
      <strong aria-live="polite"></strong><button class="icon-btn" data-month="1" aria-label="${tr("次の月")}">${I.right}</button></header>
      <div class="due-days"></div><footer><button class="btn sm" data-date="">${tr("期限なし")}</button>
      <button class="btn sm" data-date="${iso(TODAY)}">${tr("今日")}</button>
      ${closeBtn("data-dismiss")}</footer>`;
    const days = dlg.querySelector(".due-days");
    function render(focusDay = true) {
      const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
      const monday = addDays(first, -((first.getDay() + 6) % 7));
      dlg.querySelector("strong").textContent = first.toLocaleDateString(uiLocale(), { year: "numeric", month: "long" });
      days.innerHTML = Array.from({ length: 7 }, (_, i) => `<small>${esc(uiWeekday(addDays(monday, i), "narrow"))}</small>`).join("")
        + Array.from({ length: 42 }, (_, i) => {
          const d = addDays(monday, i), key = iso(d);
          return `<button data-date="${key}" tabindex="${same(d, cursor) ? 0 : -1}" class="${d.getMonth() === first.getMonth() ? "" : "outside"}"
            aria-label="${esc(format.format(d))}" aria-pressed="${d.getMonth() === first.getMonth() && key === input.value}" ${same(d, TODAY) ? 'aria-current="date"' : ""}>${d.getDate()}</button>`;
        }).join("");
      if (focusDay) days.querySelector('[tabindex="0"]').focus();
    }
    function shift(months, focusDay) {
      const next = new Date(cursor.getFullYear(), cursor.getMonth() + months + 1, 0);
      next.setDate(Math.min(cursor.getDate(), next.getDate()));
      cursor = next;
      render(focusDay);
    }
    days.onkeydown = event => {
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
      if (step) { cursor = addDays(cursor, step); render(); }
      else if (event.key === "PageUp" || event.key === "PageDown") shift(event.key === "PageUp" ? -1 : 1, true);
      else return;
      event.preventDefault();
    };
    dlg.onclick = event => {
      const target = event.target.closest("button");
      if (!target) return;
      if (target.hasAttribute("data-dismiss")) return dlg.close();
      if (target.dataset.month) return shift(Number(target.dataset.month), false);
      input.value = target.dataset.date;
      for (const type of ["input", "change"]) input.dispatchEvent(new Event(type, { bubbles: true }));
      dlg.close();
    };
    dlg.onclose = () => { dlg.remove(); button.focus(); };
    document.body.append(dlg);
    showDismissibleDialog(dlg);
    render();
  };
}
