/* スマホの下タブ。並びはこのブラウザに覚え、「その他」からすべての候補と設定を開く。 */
"use strict";

const mNav = document.querySelector(".m-tabs");
const mNavMore = mNav.querySelector('[data-tab="more"]');
const mNativeTabs = new Map([...mNav.querySelectorAll('button[data-tab]:not([data-tab="more"])')].map(button => [
  button.dataset.tab, { button, title: button.textContent.trim(), icon: button.querySelector("svg").outerHTML },
]));
const mNavLimit = 5;
const mNavKey = "m-tabs:" + location.pathname;
let mPinnedTabs = mReadPinnedTabs();

function mReadPinnedTabs() {
  try {
    const saved = JSON.parse(localStorage.getItem(mNavKey));
    if (Array.isArray(saved)) return [...new Set(saved.filter(key => typeof key === "string"))].slice(0, mNavLimit);
  } catch {}
  return [...mNativeTabs.keys()];
}

function mTabChoices() {
  return new Map([...mNativeTabs, ...mPackTabs()]);
}

function mSyncTabs(choices) {
  const keys = mPinnedTabs.filter(key => choices.has(key));
  if (!["more", "settings"].includes(M.tab) && !choices.has(M.tab) && !loadingD) M.tab = keys[0] || "more";
  const active = keys.includes(M.tab) ? M.tab : "more";
  const order = [...keys, "more"];
  mNav.style.setProperty("--m-tab-count", order.length);
  mNav.style.setProperty("--ti", order.indexOf(active));

  for (const button of mNav.querySelectorAll('button[data-pack-tab]')) {
    if (!keys.includes(button.dataset.tab)) button.remove();
  }
  const current = new Map([...mNav.querySelectorAll("button[data-tab]")].map(button => [button.dataset.tab, button]));
  for (const [key, tab] of mNativeTabs) tab.button.hidden = !keys.includes(key);
  let next = mNavMore;
  for (const key of [...keys].reverse()) {
    const tab = choices.get(key);
    let button = current.get(key);
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.dataset.tab = key;
      button.dataset.packTab = "";
      button.setAttribute("role", "tab");
    }
    if (tab.pack) {
      const label = tr(tab.title);
      const markup = `${tab.icon}<span>${esc(label)}</span>`;
      if (button.innerHTML !== markup) button.innerHTML = markup;
    }
    if (button.nextElementSibling !== next || !button.isConnected) mNav.insertBefore(button, next);
    next = button;
  }
  for (const button of mNav.querySelectorAll("button[data-tab]")) {
    const key = button.dataset.tab;
    const selected = key === active;
    button.classList.toggle("on", selected);
    button.setAttribute("aria-selected", String(selected));
    button.classList.toggle("has-mark", (!!M.job || M.unread) && key === (keys.includes("chat") ? "chat" : "more"));
  }
}

function mSwitchTab(key) {
  if (!["more", "settings"].includes(key) && !mTabChoices().has(key)) return;
  const bar = M.tab === "chat" && key !== "chat" && orbChat.bounds($(".m-chat-bar"));
  document.body.classList.remove("m-chat-up", "m-chat-down");
  M.tab = key;
  M.morningSeen = true;   // the person chose a screen: the morning no longer opens Today
  localStorage.setItem("m-tab", key);
  if (key === "chat") M.unread = false;
  if (key === "docs" && Date.now() - MD.at > 60000) loadMDocs();
  render();
  scrollTo(0, key === "chat" ? document.body.scrollHeight : 0);
  if (bar && !mScreenAi.hidden) orbChat.morph(orbChat.bounds(mScreenAi), bar, true);
  if (key === "settings") {
    mCheckConnection();
    $("#m-view h1")?.focus({ preventScroll: true });
  }
}

function viewMore() {
  const choices = [...mTabChoices()];
  const section = (title, entries) => entries.length ? `<section class="m-panel m-nav-section">
    <h2>${esc(tr(title))}</h2>${entries.map(([key, tab]) => `<button type="button" class="m-nav-row" data-open-tab="${esc(key)}">
      ${tab.icon}<span>${esc(tr(tab.title))}</span></button>`).join("")}</section>` : "";
  return `<header class="m-nav-head"><h1>${esc(tr("その他"))}</h1>
      <button type="button" class="m-btn ghost" data-edit-tabs>${esc(tr("下タブを編集"))}</button></header>
    <section class="m-panel m-nav-section"><button type="button" class="m-nav-row" data-open-tab="settings">
      ${I.settings}<span>${esc(tr("設定"))}</span></button></section>
    ${section("標準の画面", choices.filter(([key, tab]) => !tab.pack && !mPinnedTabs.includes(key)))}
    ${section("パック", choices.filter(([, tab]) => tab.pack))}`;
}

function mEditTabs() {
  const choices = mTabChoices();
  const title = tr("下タブを編集");
  let draft = mPinnedTabs.filter(key => choices.has(key));
  const el = openSheet(`<div class="m-sheet-head"><b>${esc(title)}</b>
    ${mClose("data-sheet-close", "キャンセル")}</div>
    <p class="m-nav-limit">${esc(tr("下タブに表示する画面を5つまで選べます。"))}</p>
    <div class="m-nav-rows"></div>
    <div class="m-nav-actions"><button type="button" class="m-btn ghost" data-tab-reset>${esc(tr("初期設定に戻す"))}</button>
    <button type="button" class="m-btn" data-tab-save>${esc(tr("保存"))}</button></div>`, title);
  const rows = el.querySelector(".m-nav-rows");
  function paint(focusKey, action) {
    const hidden = [...choices.keys()].filter(key => !draft.includes(key));
    const row = (key, index) => {
      const tab = choices.get(key), name = tr(tab.title);
      const inBar = index >= 0;
      return `<div class="m-nav-row" data-choice="${esc(key)}">
        ${inBar ? `<i class="m-nav-grip" aria-hidden="true" title="${esc(tr("{0}（ドラッグで並べ替え）", { 0: name }))}"></i>` : ""}${tab.icon}<span>${esc(name)}</span>
        ${inBar ? `<button type="button" class="m-icon" data-move="-1" aria-label="${esc(tr("{name}を上へ", { name }))}" ${index ? "" : "disabled"}>${I.chevronUp}</button>
        <button type="button" class="m-icon" data-move="1" aria-label="${esc(tr("{name}を下へ", { name }))}" ${index < draft.length - 1 ? "" : "disabled"}>${I.chevronDown}</button>` : ""}
        <button type="button" class="m-icon" data-toggle-tab aria-label="${esc(tr(inBar ? "{name}を外す" : "{name}を追加", { name }))}"
          ${!inBar && draft.length >= mNavLimit ? "disabled" : ""}>${inBar ? IC.x : IC.plus}</button></div>`;
    };
    rows.innerHTML = `<h3>${esc(tr("下タブに表示"))} · ${draft.length}/${mNavLimit}</h3>
      ${draft.map(row).join("")}<h3>${esc(tr("追加できる画面"))}</h3>${hidden.map(key => row(key, -1)).join("")}`;
    const updated = [...rows.querySelectorAll("[data-choice]")].find(row => row.dataset.choice === focusKey);
    (updated?.querySelector(action + ":not(:disabled)") || updated?.querySelector("[data-toggle-tab]:not(:disabled)"))?.focus({ preventScroll: true });
  }
  paint();
  el.querySelector("[data-sheet-close]").focus();
  // Move only the preview while dragging. The order is persisted by Save.
  let drag;
  rows.addEventListener("pointerdown", event => {
    const grip = event.target.closest(".m-nav-grip");
    if (!grip || !event.isPrimary || event.button !== 0 || drag) return;
    const row = grip.closest("[data-choice]");
    const items = [...rows.querySelectorAll("[data-choice]")].slice(0, draft.length);
    drag = { id: event.pointerId, row, items, from: items.indexOf(row), start: event.clientY,
      scroll: rows.scrollTop, boxes: items.map(item => item.getBoundingClientRect()) };
    rows.setPointerCapture(event.pointerId);
    row.classList.add("moving");
    event.preventDefault();
  });
  rows.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId) return;
    const { items, boxes, from, row } = drag;
    const bounds = rows.getBoundingClientRect();
    if (event.clientY < bounds.top + 22) rows.scrollTop -= 8;
    if (event.clientY > bounds.bottom - 22) rows.scrollTop += 8;
    const dy = event.clientY - drag.start + rows.scrollTop - drag.scroll;
    const height = boxes[from].height;
    const middle = boxes[from].top + dy + height / 2;
    const to = boxes.filter((box, i) => i !== from && box.top + box.height / 2 < middle).length;
    drag.to = to;
    items.forEach((item, i) => {
      const offset = i === from ? dy : i > from && i <= to ? -height : i < from && i >= to ? height : 0;
      item.style.transform = `translateY(${offset}px)`;
    });
  });
  function finishDrag(event) {
    if (drag?.id !== event.pointerId) return;
    const { from, to = from } = drag;
    drag = null;
    if (event.type === "pointerup" && from !== to) draft.splice(to, 0, draft.splice(from, 1)[0]);
    paint();
  }
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) rows.addEventListener(type, finishDrag);
  rows.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || drag) return;
    const key = button.closest("[data-choice]").dataset.choice;
    const index = draft.indexOf(key);
    if (button.hasAttribute("data-toggle-tab")) {
      if (index >= 0) draft.splice(index, 1);
      else if (draft.length < mNavLimit) draft.push(key);
      paint(key, "[data-toggle-tab]");
      return;
    }
    const next = index + Number(button.dataset.move);
    [draft[index], draft[next]] = [draft[next], draft[index]];
    paint(key, `[data-move="${button.dataset.move}"]`);
  });
  el.querySelector("[data-tab-reset]").onclick = () => { draft = [...mNativeTabs.keys()]; paint(); };
  el.querySelector("[data-tab-save]").onclick = () => {
    try { localStorage.setItem(mNavKey, JSON.stringify(draft)); }
    catch { toast(tr("設定を保存できませんでした"), { err: true }); return; }
    mPinnedTabs = draft;
    closeSheet();
    render();
    $("[data-edit-tabs]")?.focus();
  };
}
