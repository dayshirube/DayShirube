/* 既存のビューを横に並べる。左は現在のビュー、追加の列は同じアプリの画面を表示する。 */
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
const columnSizes = () => $$(".screen-column:not([hidden])", COLUMN_GRID).map((column) => column.getBoundingClientRect().width);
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
  return { count: [2, 3].includes(saved?.count) ? saved.count : 1, routes, widths };
}

function saveColumnLayout() {
  const widths = Object.fromEntries(COLUMN_WIDTHS);
  try { localStorage.setItem(COLUMN_LAYOUT_KEY, JSON.stringify({ count: COLUMN_LAYOUT.count, routes: COLUMN_LAYOUT.routes, widths })); }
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
    const tracks = widths.map((width) => `minmax(var(--column-min-width), ${width}fr)`).join(" var(--column-divider-width) ");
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
  COLUMN_WIDTHS.set(widths.length, updated);
  applyColumnWidths();
}

function finishColumnDrag(cancel = false) {
  if (!columnDrag) return;
  const { handle, pointerId, widths, previous } = columnDrag;
  columnDrag = null;
  handle.classList.remove("dragging");
  COLUMN_GRID.classList.remove("column-resizing");
  if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
  if (cancel) {
    if (previous) COLUMN_WIDTHS.set(widths.length, previous);
    else COLUMN_WIDTHS.delete(widths.length);
    applyColumnWidths();
  } else saveColumnLayout();
}

function columnResizeInit() {
  COLUMN_GRID.addEventListener("pointerdown", (event) => {
    const handle = event.target.closest("[data-column-divider]");
    if (!handle || event.button !== 0 || columnDrag) return;
    event.preventDefault();
    const widths = columnSizes();
    columnDrag = { handle, pointerId: event.pointerId, x: event.clientX, widths, previous: COLUMN_WIDTHS.get(widths.length) };
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(event.pointerId);
    handle.classList.add("dragging");
    COLUMN_GRID.classList.add("column-resizing");
  });
  COLUMN_GRID.addEventListener("pointermove", (event) => {
    if (columnDrag?.pointerId === event.pointerId) resizeColumnPair(columnDrag.handle, columnDrag.widths, event.clientX - columnDrag.x);
  });
  COLUMN_GRID.addEventListener("pointerup", (event) => {
    if (columnDrag?.pointerId === event.pointerId) finishColumnDrag();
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
    const handle = event.target.closest("[data-column-divider]");
    if (!handle) return;
    if (event.key === "Escape" && columnDrag) {
      event.stopPropagation();
      finishColumnDrag(true);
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
  $$(".screen-column:not([hidden])", COLUMN_GRID).forEach((column) => {
    const picker = $("[data-screen-route]", column);
    const frame = $("iframe", column);
    const current = frame?.dataset.route || route();
    const selected = columnScreenFor(screens, current);
    const value = selected?.group || current;
    const items = screens.map(({ group, title, icon }) => ({ value: group, name: title, icon }));
    if (!selected) items.unshift({ value, name: current });
    const key = JSON.stringify(items);
    let state = COLUMN_PICKERS.get(picker);
    if (!state) {
      const label = frame ? tr("列 {0} の画面", { 0: Number(frame.dataset.columnIndex) + 1 }) : tr("左の画面");
      const control = DSUI.pick(picker, {
        label, value, items, right: !!frame,
        onChange: (group) => {
          const screen = columnScreens().find((item) => item.group === group);
          if (!screen) return;
          const name = columnScreenTarget(screen);
          if (frame) {
            rememberColumnRoute(Number(frame.dataset.columnIndex), name);
            columnNavigate(frame, name);
          } else location.hash = "#/" + name;
        },
      });
      state = { control, key };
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
  $$(".screen-column", COLUMN_GRID).slice(1).forEach((column, index) => { column.hidden = index + 1 >= count; });
  $$("[data-column-divider]", COLUMN_GRID).forEach((handle) => { handle.hidden = Number(handle.dataset.columnDivider) + 2 > count; });
  applyColumnWidths();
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
