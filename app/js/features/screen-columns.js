/* Keep the primary view and each embedded screen mounted when changing their visual order; unload a closed one. */
"use strict";

const COLUMN_FRAME = document.documentElement.hasAttribute("data-column-frame");
const COLUMN_GRID = $(".screen-columns-grid");
const COLUMN_BAR = $(".screen-columns-bar");
const COLUMN_LAYOUT_KEY = "bridge.screenColumns:" + D.root;
const COLUMN_LAYOUT = loadColumnLayout();
const COLUMN_WIDTHS = COLUMN_LAYOUT.widths;
const COLUMN_PICKERS = new WeakMap();
let receivingColumnData = false;
let columnDrag = null;
let columnResizeObserver;

const columnCount = () => Number(document.documentElement.dataset.screenColumns || 1);
const columnOrder = () => COLUMN_LAYOUT.order.filter(index => index < columnCount());
function visibleColumns() {
  const columns = $$(":scope > .screen-column", COLUMN_GRID);
  return columnOrder().map(index => columns[index]);
}
const columnSizes = () => visibleColumns().map(column => column.getBoundingClientRect().width);
const columnMinWidth = () => parseFloat(getComputedStyle(COLUMN_GRID).getPropertyValue("--column-min-width"));

function loadColumnLayout() {
  const widths = new Map();
  let saved;
  if (!COLUMN_FRAME && SERVED) {
    try { saved = JSON.parse(localStorage.getItem(COLUMN_LAYOUT_KEY)); } catch {}
  }
  for (const count of [2, 3]) {
    const values = saved?.widths?.[count];
    if (Array.isArray(values) && values.length === count && values.every((width) => Number.isFinite(width) && width > 0)) {
      widths.set(count, values);
    }
  }
  const routes = Array.isArray(saved?.routes) ? saved.routes.slice(0, 3).map((name) =>
    typeof name === "string" && /^[a-z0-9][a-z0-9-]*$/.test(name) ? name : "") : [];
  const order = Array.isArray(saved?.order) && saved.order.length === 3 && [0, 1, 2].every(i => saved.order.includes(i))
    ? saved.order : [0, 1, 2];
  return { count: [2, 3].includes(saved?.count) ? saved.count : 1, routes, widths, order };
}

function saveColumnLayout() {
  const widths = Object.fromEntries(COLUMN_WIDTHS);
  try { localStorage.setItem(COLUMN_LAYOUT_KEY, JSON.stringify({ ...COLUMN_LAYOUT, widths })); }
  catch {}
}

function rememberColumnRoute(index, name) {
  if (COLUMN_LAYOUT.routes[index] === name) return;
  COLUMN_LAYOUT.routes[index] = name;
  saveColumnLayout();
}

function syncColumnSeparators() {
  if (columnCount() < 2) return;
  const widths = columnSizes();
  const min = columnMinWidth();
  $$("[data-column-divider]:not([hidden])", COLUMN_GRID).forEach((handle) => {
    const index = Number(handle.dataset.columnDivider);
    const total = widths[index] + widths[index + 1];
    if (!total) return;
    const minPercent = Math.floor(100 * min / total);
    handle.setAttribute("aria-valuemin", String(minPercent));
    handle.setAttribute("aria-valuemax", String(100 - minPercent));
    handle.setAttribute("aria-valuenow", String(Math.round(100 * widths[index] / total)));
  });
}

function applyColumnWidths() {
  const widths = COLUMN_WIDTHS.get(columnCount());
  if (widths) {
    const tracks = columnOrder().map(i => `minmax(var(--column-min-width), ${widths[i]}fr)`).join(" var(--column-divider-width) ");
    COLUMN_GRID.style.setProperty("--column-tracks", tracks);
  } else COLUMN_GRID.style.removeProperty("--column-tracks");
}

function resizeColumnPair(handle, widths, delta) {
  const index = Number(handle.dataset.columnDivider);
  const total = widths[index] + widths[index + 1];
  const min = columnMinWidth();
  if (total <= 2 * min) return;
  const left = Math.max(min, Math.min(total - min, widths[index] + delta));
  const updated = widths.slice();
  updated[index] = left;
  updated[index + 1] = total - left;
  // Persist widths by screen identity, while dividers operate on visual neighbors.
  const byScreen = [];
  columnOrder().forEach((id, position) => { byScreen[id] = updated[position]; });
  COLUMN_WIDTHS.set(widths.length, byScreen);
  applyColumnWidths();
}

function applyColumnOrder() {
  const columns = visibleColumns();
  columns.forEach((column, index) => {
    column.style.order = index * 2;
    const head = $(".screen-column-head", column);
    if (!index && COLUMN_BAR.parentElement !== head) head.append(COLUMN_BAR);
    if (!$("[data-column-move]", head)) {
      head.insertAdjacentHTML("afterbegin", `<span class="screen-column-grip" data-column-move role="slider"
        tabindex="0" aria-valuemin="1">${I.grip}</span>`);
    }
    const grip = $("[data-column-move]", head);
    grip.setAttribute("aria-valuenow", index + 1);
    grip.setAttribute("aria-valuemax", columns.length);
  });
  $$("[data-column-divider]:not([hidden])", COLUMN_GRID).forEach((handle, index) => {
    handle.style.order = index * 2 + 1;
    handle.setAttribute("aria-controls", columns[index].id + " " + columns[index + 1].id);
  });
  applyColumnWidths();
  syncColumnSeparators();
}

function moveColumn(from, to) {
  const order = columnOrder();
  if (to < 0 || to >= order.length || to === from) return;
  const [moved] = order.splice(from, 1);
  order.splice(to, 0, moved);
  // Keep the hidden third screen's slot when moving the other two.
  COLUMN_LAYOUT.order = COLUMN_LAYOUT.order.map(id => id < columnCount() ? order.shift() : id);
  applyColumnOrder();
  syncColumnSelectors();
  saveColumnLayout();
}

function previewColumnMove(event) {
  const { columns, from } = columnDrag;
  const { clientX: x, clientY: y } = event;
  const grid = COLUMN_GRID.getBoundingClientRect();
  const to = x < grid.left || x > grid.right || y < grid.top || y > grid.bottom ? -1 :
    columns.findIndex(column => {
      const rect = column.getBoundingClientRect();
      return x >= rect.left && x <= rect.right;
    });
  if (to === columnDrag.to) return;
  columnDrag.to = to;
  for (const column of columns) delete column.dataset.columnDrop;
  if (to >= 0 && to !== from) columns[to].dataset.columnDrop = to < from ? "before" : "after";
}

function finishColumnDrag(cancel = false) {
  if (!columnDrag) return;
  const { handle, pointerId, widths, previous, columns, from, to } = columnDrag;
  columnDrag = null;
  handle.classList.remove("dragging");
  COLUMN_GRID.classList.remove("column-resizing", "column-moving");
  if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
  if (columns) {
    handle.dataset.tip = handle.getAttribute("aria-label");
    for (const column of columns) delete column.dataset.columnDrop;
    if (!cancel) moveColumn(from, to);
    return;
  }
  if (cancel) {
    if (previous) COLUMN_WIDTHS.set(widths.length, previous);
    else COLUMN_WIDTHS.delete(widths.length);
    applyColumnWidths();
  } else saveColumnLayout();
}

function columnResizeInit() {
  COLUMN_GRID.addEventListener("pointerdown", (event) => {
    const handle = event.target.closest("[data-column-divider], [data-column-move]");
    if (!handle || event.button !== 0 || columnDrag) return;
    event.preventDefault();
    if (handle.hasAttribute("data-column-move")) {
      const columns = visibleColumns();
      delete handle.dataset.tip;
      columnDrag = { handle, pointerId: event.pointerId, columns, from: columns.indexOf(handle.closest(".screen-column")), to: -1 };
      COLUMN_GRID.classList.add("column-moving");
    } else {
      const widths = columnSizes();
      columnDrag = { handle, pointerId: event.pointerId, x: event.clientX, widths, previous: COLUMN_WIDTHS.get(widths.length) };
      COLUMN_GRID.classList.add("column-resizing");
    }
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(event.pointerId);
    handle.classList.add("dragging");
  });
  COLUMN_GRID.addEventListener("pointermove", (event) => {
    if (columnDrag?.pointerId !== event.pointerId) return;
    if (columnDrag.columns) previewColumnMove(event);
    else resizeColumnPair(columnDrag.handle, columnDrag.widths, event.clientX - columnDrag.x);
  });
  COLUMN_GRID.addEventListener("pointerup", (event) => {
    if (columnDrag?.pointerId !== event.pointerId) return;
    if (columnDrag.columns) previewColumnMove(event);
    finishColumnDrag();
  });
  for (const name of ["pointercancel", "lostpointercapture"]) COLUMN_GRID.addEventListener(name, (event) => {
    if (columnDrag?.pointerId === event.pointerId) finishColumnDrag(true);
  });
  COLUMN_GRID.addEventListener("dblclick", (event) => {
    if (!event.target.closest("[data-column-divider]")) return;
    COLUMN_WIDTHS.delete(columnCount());
    applyColumnWidths();
    saveColumnLayout();
  });
  COLUMN_GRID.addEventListener("keydown", (event) => {
    const handle = event.target.closest("[data-column-divider], [data-column-move]");
    if (!handle) return;
    if (event.key === "Escape" && columnDrag) {
      event.stopPropagation();
      finishColumnDrag(true);
      return;
    }
    if (columnDrag) return;
    if (handle.hasAttribute("data-column-move")) {
      const from = visibleColumns().indexOf(handle.closest(".screen-column"));
      const to = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: columnCount() - 1 }[event.key];
      if (to == null) return;
      event.preventDefault();
      event.stopPropagation();
      moveColumn(from, to);
      handle.scrollIntoView({ block: "nearest", inline: "nearest" });
      return;
    }
    const delta = { ArrowLeft: -24, ArrowRight: 24, Home: -Infinity, End: Infinity }[event.key];
    if (delta == null) return;
    event.preventDefault();
    event.stopPropagation();
    resizeColumnPair(handle, columnSizes(), delta);
    saveColumnLayout();
  });
  columnResizeObserver = new ResizeObserver(syncColumnSeparators);
  columnResizeObserver.observe($(".screen-column-main", COLUMN_GRID));
}

function columnScreens() {
  const off = packOffRoutes();
  return $$("#nav a[data-route]:not([hidden])").flatMap((link) => {
    const group = link.dataset.route;
    const title = $("span", link)?.textContent?.trim() || group;
    const icon = $("svg", link)?.outerHTML || "";
    const routes = (NAV_SUBS[group]?.map(([name]) => name) || [group])
      .filter((name) => Object.hasOwn(VIEWS, name) && !off.has(name) && subShown(name));
    return routes.length ? [{ group, title, icon, routes }] : [];
  });
}

const columnScreenFor = (screens, name) => screens.find((screen) => screen.routes.includes(name));

function columnScreenTarget(screen) {
  const name = navTarget(screen.group);
  return screen.routes.includes(name) ? name : screen.routes[0];
}

function syncColumnSelectors() {
  if (columnCount() < 2) return;
  const screens = columnScreens();
  visibleColumns().forEach((column, index) => {
    const picker = $("[data-screen-route]", column);
    const frame = $(":scope > iframe", column);
    const current = frame?.dataset.route || route();
    const selected = columnScreenFor(screens, current);
    const value = selected?.group || current;
    const items = screens.map(({ group, title, icon }) => ({ value: group, name: title, icon }));
    if (!selected) items.unshift({ value, name: current });
    const key = JSON.stringify(items);
    let state = COLUMN_PICKERS.get(picker);
    const grip = $("[data-column-move]", column);
    const moveLabel = `${selected?.title || current} · ${tr("ドラッグまたは左右キーで列を移動")}`;
    grip.setAttribute("aria-label", moveLabel);
    if (columnDrag?.handle !== grip) grip.dataset.tip = moveLabel;
    if (!state || state.index !== index) {
      const label = index ? tr("列 {0} の画面", { 0: index + 1 }) : tr("左の画面");
      const control = DSUI.pick(picker, {
        label, value, items, right: index > 0,
        onChange: (group) => {
          const screen = columnScreens().find((item) => item.group === group);
          if (!screen) return;
          const name = columnScreenTarget(screen);
          const shown = $(":scope > iframe", column);   // looked up again: columnRelease replaces the element
          if (shown) {
            rememberColumnRoute(Number(shown.dataset.columnIndex), name);
            columnNavigate(shown, name);
          } else location.hash = "#/" + name;
        },
      });
      state = { control, key, index };
      COLUMN_PICKERS.set(picker, state);
    } else if (state.key !== key || state.control.value !== value) {
      const focused = picker.contains(document.activeElement);
      state.control.set(value, items);
      state.key = key;
      if (focused) $(".ds-pick-btn", picker).focus({ preventScroll: true });
    }
    if (frame) frame.title = selected?.title || current;
  });
}

function columnNavigate(frame, name) {
  frame.dataset.route = name;
  try {
    if (frame.contentWindow.location.origin === location.origin && frame.contentWindow.columnFrameNavigate) {
      frame.contentWindow.columnFrameNavigate(name);
      return;
    }
  } catch {}
  const url = new URL(location.pathname, location.href);
  for (const key of ["today", "now"]) if (params.has(key)) url.searchParams.set(key, params.get(key));
  url.searchParams.set("column", "1");
  url.hash = "#/" + name;
  frame.src = url.href;
}

function columnFrameNavigate(name) {
  if (COLUMN_FRAME) location.hash = "#/" + name;
}

function columnAdd(index) {
  const preferred = index === 1 ? ["today", "calendar", "board"] : ["calendar", "board", "memo"];
  const used = [route(), ...$$(".screen-column iframe", COLUMN_GRID).map((frame) => frame.dataset.route)];
  const screens = columnScreens();
  const saved = COLUMN_LAYOUT.routes[index];
  const available = screens.filter((screen) => !used.some((name) => screen.routes.includes(name)));
  const next = preferred.map((group) => available.find((screen) => screen.group === group)).find(Boolean) || available[0];
  const target = columnScreenFor(screens, saved) ? saved : next ? columnScreenTarget(next) : route();
  COLUMN_LAYOUT.routes[index] = target;
  const label = tr("列 {0} の画面", { 0: index + 1 });
  const divider = tr("列 {0} と列 {1} の境目", { 0: index, 1: index + 1 });
  COLUMN_GRID.insertAdjacentHTML("beforeend", `<div class="screen-column-divider" data-column-divider="${index - 1}" role="separator"
    tabindex="0" aria-label="${esc(divider)}" aria-orientation="vertical" aria-controls="screen-column-${index}"
    title="${esc(tr("ドラッグで幅を変える（ダブルクリックで元の幅）"))}"></div>
    <section class="screen-column" id="screen-column-${index + 1}"><header class="screen-column-head">
    <div data-screen-route></div></header><iframe data-column-index="${index}" title="${esc(label)}"></iframe></section>`);
  const column = COLUMN_GRID.lastElementChild;
  columnResizeObserver.observe(column);
  columnNavigate($("iframe", column), target);
}

// Asked by the window around the columns: would unloading this screen lose or interrupt something?
function columnFrameBusy() {
  if (!dispatchEvent(new Event("beforeunload", { cancelable: true }))) return true;   // an unsaved note, a recording …
  if (chatRuns().length || CH.panes.some((pane) => pane.imgs.length || pane.files.length) || packFrameHeld(document)) return true;
  return $$("textarea, input:not([type]), input[type=text]").some((field) => field.value !== field.defaultValue);
}

// A hidden screen would keep its page, data and timers in memory until the app is reloaded
function columnRelease(frame) {
  if (!frame.hasAttribute("src")) return;
  try { if (frame.contentWindow.columnFrameBusy?.()) return; }
  catch (error) { console.error(error); return; }
  const empty = frame.cloneNode();
  empty.removeAttribute("src");
  frame.replaceWith(empty);
}

async function setScreenColumns(count, { restore = false } = {}) {
  if (COLUMN_FRAME || !SERVED) return;
  const open = count > 1;
  if (open && !restore && drawer.classList.contains("open")) {
    await closeDrawer();
    if (drawer.classList.contains("open")) return;
  }
  finishColumnDrag(true);
  COLUMN_LAYOUT.count = count;
  if (open) COLUMN_LAYOUT.routes[0] = route();
  if (open) document.documentElement.dataset.screenColumns = String(count);
  else delete document.documentElement.dataset.screenColumns;
  $(".screen-column-main .screen-column-head", COLUMN_GRID).hidden = !open;
  for (let index = $$(".screen-column", COLUMN_GRID).length; index < count; index++) columnAdd(index);
  $$(".screen-column", COLUMN_GRID).slice(1).forEach((column, index) => {
    column.hidden = index + 1 >= count;
    const frame = $(":scope > iframe", column);
    if (column.hidden) columnRelease(frame);
    else if (!frame.hasAttribute("src")) columnNavigate(frame, frame.dataset.route);
  });
  $$("[data-column-divider]", COLUMN_GRID).forEach((handle) => { handle.hidden = Number(handle.dataset.columnDivider) + 2 > count; });
  applyColumnOrder();
  $$("[data-screen-count]", COLUMN_BAR).forEach((button) => {
    const selected = Number(button.dataset.screenCount) === count;
    button.classList.toggle("on", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  chatDockSync();
  if (route() === "chat" || $("#view").dataset.route !== route()) render(false);
  syncColumnSelectors();
  if (restore) return;
  saveColumnLayout();
  if (open) $('[data-screen-count="' + count + '"]', COLUMN_BAR).focus({ preventScroll: true });
  else $(".topbar [data-screen-columns-open]")?.focus({ preventScroll: true });
}

function restoreScreenColumns() {
  if (COLUMN_LAYOUT.count === 1 || columnCount() > 1 || !matchMedia("(min-width: 861px)").matches) return;
  const primary = COLUMN_LAYOUT.routes[0];
  if ((!location.hash || location.hash === "#/") && columnScreenFor(columnScreens(), primary)) {
    history.replaceState(history.state, "", "#/" + primary);
  }
  setScreenColumns(COLUMN_LAYOUT.count, { restore: true });
}

// 画面を並べた列と、チャットの右パネルで開いた画面（chat-panel.js）
const columnFrames = () => [...$$(".screen-column iframe", COLUMN_GRID), ...$$("#drawer .chp-screen-frame")];
function columnFrameFor(source) {
  return columnFrames().find((frame) => frame.contentWindow === source);
}

function columnReportRoute(source, name) {
  const frame = columnFrameFor(source);
  if (!frame || !Object.hasOwn(VIEWS, name)) return;
  frame.dataset.route = name;
  if (!frame.dataset.columnIndex) return;   // 右パネルの画面は列の記憶に入れない
  rememberColumnRoute(Number(frame.dataset.columnIndex), name);
  syncColumnSelectors();
}

function receiveScreenColumnData(data) {
  receivingColumnData = true;
  try { apply(structuredClone(data), false, { ifChanged: true }); }   // a pack's frame would load from the start each time
  finally { receivingColumnData = false; }
}

function shareScreenColumnData(source, data) {
  if (source !== window && !columnFrameFor(source)) return;
  if (source !== window) receiveScreenColumnData(data);
  for (const frame of columnFrames()) {
    if (frame.contentWindow === source) continue;
    try { frame.contentWindow.receiveScreenColumnData?.(data); }
    catch (error) {
      if (error.name !== "SecurityError") console.error(error);
    }
  }
}

if (COLUMN_FRAME) {
  Bridge.on("render", () => window.parent.columnReportRoute?.(window, location.hash.slice(2).split("?")[0]));
  Bridge.on("data", () => {
    if (!receivingColumnData) window.parent.shareScreenColumnData?.(window, D);
  });
  addEventListener("storage", (event) => {
    if (event.key === "focus-theme") document.documentElement.dataset.theme = event.newValue || "";
  });
  document.addEventListener("click", (event) => {
    const link = event.target.closest?.("a[href]");
    if (link && !link.target && /^https?:$/.test(link.protocol) && link.origin !== location.origin) {
      link.target = "_blank";
      link.rel = "noopener";
    }
  }, true);
} else {
  columnResizeInit();
  Bridge.on("render", (name) => {
    if (columnCount() > 1) rememberColumnRoute(0, name);
    syncColumnSelectors();
  });
  Bridge.on("data", () => {
    if (!receivingColumnData) shareScreenColumnData(window, D);
  });
  document.addEventListener("click", (event) => {
    const open = event.target.closest?.("[data-screen-columns-open]");
    const count = event.target.closest?.("[data-screen-count]");
    if (open) setScreenColumns(Math.max(2, COLUMN_LAYOUT.count));
    else if (count) setScreenColumns(Number(count.dataset.screenCount));
  });
}
