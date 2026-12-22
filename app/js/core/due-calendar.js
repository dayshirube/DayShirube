// A button that names the due date and opens the shared calendar (field-menu.js, date-menu.js).
// The native date field stays in the tab order for typed input and form validation.
export function bindDueCalendar(input) {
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
  input.parentElement.append(button);
  button.onclick = () => button.hasAttribute("aria-expanded") ? fieldMenu.close(true) : fieldMenu.open(input, { anchor: button, none: tr("期限なし") });
}
