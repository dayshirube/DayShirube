"use strict";

// Only opt in known controls. Never turn arbitrary links or content in a pack into actions.
const listKeys = (() => {
  const tasks = ".task[data-task]";
  const selectors = {
    today: tasks + ", .stat[data-jump], .tl-block[data-task], li[data-task], .personal-timeline button[data-personal-edit]",
    board: ".b-card[data-task]",
    projects: tasks + ", .pcard-more[data-open-proj]",
    people: ".person-card[data-person]",
    week: ".day-col[data-week-date] > .day-head, " + tasks,
    calendar: ".cal-cell[data-day]",
    long: ".g-row[data-task], .g-row[data-project], " + tasks,
    retro: ".rt-done tr[data-task], " + tasks,
    launcher: "button.launch:not(.missing)",
    packs: ".pk-card [data-pk-doc-open]",
    settings: ".set-nav > [data-set-tab]",
    guide: ".guide-nav > [data-guide-chapter]",
    bots: ".bot-list .bot-item",
    chat: ".memo-item[data-chat-open]",
    minutes: ".memo-item[data-min]",
    memo: ".memo-item[data-memo-open]",
  };
  const selector = view => Object.hasOwn(selectors, view.dataset.route) ? selectors[view.dataset.route] : "";
  const native = "a, button";
  function prepare(view) {
    const query = selector(view);
    if (!query) return;
    for (const item of view.querySelectorAll(query)) {
      if (item.matches(native)) continue;
      // A month is a single Tab stop. Arrow keys reach the other days.
      item.setAttribute("aria-keyshortcuts", "Enter Space");
      item.tabIndex = item.matches(".cal-cell:not(.today)") ? -1 : 0;
      if (!item.matches("tr, li") && !item.querySelector("button, a, input")) item.setAttribute("role", "button");
      const date = item.dataset.day || item.parentElement.dataset.weekDate;
      if (date) item.setAttribute("aria-label", date + " " + item.textContent.trim());
    }
    if (view.dataset.route === "calendar" && !view.querySelector(".cal-cell.today")) {
      const first = view.querySelector(".cal-cell[data-day]:not(.out)");
      if (first) first.tabIndex = 0;
    }
  }

  const visible = item => item.getClientRects().length && !item.closest("[hidden], [inert], [aria-hidden=true]") &&
    !item.matches(":disabled, [aria-disabled=true]") && getComputedStyle(item).visibility === "visible";
  function focus(item) {
    if (!item) return;
    if (item.matches(".cal-cell")) {
      const prev = item.parentElement.querySelector('.cal-cell[tabindex="0"]');
      if (prev) prev.tabIndex = -1;
      item.tabIndex = 0;
    }
    item.focus({ preventScroll: true });
    item.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  // Board columns scroll independently. Skip empty columns and keep the nearest visible height.
  function sideways(items, item, step, group) {
    const columns = [...new Set(items.map(row => row.closest(group)).filter(Boolean))];
    const dest = columns[columns.indexOf(item.closest(group)) + step];
    if (!dest) return;
    const y = item.getBoundingClientRect().top;
    const distance = row => Math.abs(row.getBoundingClientRect().top - y);
    return items.filter(row => dest.contains(row)).reduce((best, row) => distance(row) < distance(best) ? row : best);
  }

  function neighbor(items, item, key, route) {
    const step = key === "ArrowUp" || key === "ArrowLeft" ? -1 : 1;
    const horizontal = key === "ArrowLeft" || key === "ArrowRight";
    if (route === "board") {
      if (horizontal) return sideways(items, item, step, ".b-col");
      items = items.filter(row => item.closest(".b-col").contains(row));
    }
    if (key === "Home") return items[0];
    if (key === "End") return items.at(-1);
    if (route === "calendar") return items[items.indexOf(item) + step * (horizontal ? 1 : 7)];
    if (horizontal && route === "week" && item.closest(".day-col")) return sideways(items, item, step, ".day-col");
    if (horizontal && route === "projects") return sideways(items, item, step, ".pcard");
    return items[items.indexOf(item) + step];
  }

  document.addEventListener("keydown", e => {
    if (e.defaultPrevented || e.isComposing || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const key = e.key;
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "Enter", " ", "Escape"].includes(key)) return;
    const view = document.getElementById("view"), query = selector(view);
    if (!query || drawer.classList.contains("open") || document.querySelector("dialog[open], .ds-modal, body.dragging")) return;
    const a = document.activeElement;
    const fromNav = a?.matches("#nav a.active, #nav [data-nav-folder].active");
    if (!a || (a !== document.body && !fromNav && !view.contains(a)) ||
        a.closest("input, textarea, select, [contenteditable], .chat-pick, .ds-pick, .monaco-editor, .toastui-editor-defaultUI, .chat-log")) return;
    const item = a.matches(query) ? a : null;
    if (!item) {
      if (!["ArrowDown", "ArrowUp"].includes(key) || !(a === document.body || fromNav || a === view || a.closest(".page-head .seg, .today-view-switch, .pk-tabs"))) return;
    } else if (key === "Enter" || key === " ") {
      if (item.matches(native)) return;
      e.preventDefault();
      if (!e.repeat) item.click();
      return;
    } else if (key === "Escape") {
      e.preventDefault();
      const tab = view.querySelector(".sub-seg .on, .today-view-switch .on, .pk-tabs [aria-current=page]");
      if (tab && visible(tab)) focus(tab); else item.blur();
      return;
    }
    const items = [...view.querySelectorAll(query)].filter(visible);
    if (!items.length) return;
    e.preventDefault();
    if (item) focus(neighbor(items, item, key, view.dataset.route));
    else focus(items.find(el => el.matches('.cal-cell[tabindex="0"], .is-today > .day-head, .on')) ||
      (key === "ArrowDown" ? items[0] : items.at(-1)));
  });

  document.addEventListener("click", e => {
    const head = e.target.closest?.('#view[data-route="week"] .day-col[data-week-date] > .day-head');
    if (head && !e.target.closest("a, button")) openDay(head.parentElement.dataset.weekDate);
  });
  // Async calendar data and task updates can replace the focused row while details are open.
  function restore(previous) {
    const view = document.getElementById("view"), query = selector(view);
    if (!previous || previous.isConnected || !query || !previous.matches?.(query)) return;
    const identity = el => {
      const day = el.closest("[data-week-date]")?.dataset.weekDate || "";
      const key = ["task", "person", "day", "project", "openProj", "jump", "setTab", "guideChapter", "chatOpen", "memoOpen", "min", "botPick", "launch", "personalEdit"]
        .find(k => Object.hasOwn(el.dataset, k));
      if (key) return [day, key, el.dataset[key]].join("/");
      if (el.matches(".day-head")) return day;
      return el.closest("[data-pk-doc]")?.dataset.pkDoc;
    };
    const id = identity(previous);
    if (!id) return;
    const target = [...view.querySelectorAll(query)].find(el => identity(el) === id && visible(el));
    if (target?.matches(".cal-cell")) focus(target);
    else target?.focus({ preventScroll: true });
  }
  function hint(view, target) {
    const query = selector(view);
    if (!query || !target.matches(query) || document.body.classList.contains("dragging")) return "";
    if (view.dataset.route === "calendar") return tr("{0}{1} で日 ・ {2}{3} で週 ・ {4} で詳細", hintKeys("←", "→", "↑", "↓", "Enter"));
    if (view.dataset.route === "board") return tr("{0}{1} でカード ・ {2}{3} で列 ・ {4} で詳細", hintKeys("↑", "↓", "←", "→", "Enter"));
    return tr("{0}{1} で移動 ・ {2} で開く", hintKeys("↑", "↓", "Enter"));
  }
  const hasRows = view => !!selector(view) && [...view.querySelectorAll(selector(view))].some(visible);
  return { prepare, hint, hasRows, restore };
})();
