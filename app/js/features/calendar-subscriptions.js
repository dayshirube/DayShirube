/* PC-local ICS subscriptions. The browser receives event summaries, never feed URLs. */
"use strict";

const ICS_RANGES = new Map();
const ICS_TTL = 5 * 60 * 1000;
let monthIcsCalendar = null;
let activeIcsRange = "";

function icsAvailable() {
  return SERVED && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
}

function icsCalendarRange(first, stop) {
  if (!icsAvailable()) return null;
  const key = new URLSearchParams({
    start: iso(first), end: iso(stop), tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }).toString();
  activeIcsRange = key;
  const previous = ICS_RANGES.get(key);
  if (previous?.pending || (previous && Date.now() - previous.at < ICS_TTL)) return previous.data;
  if (ICS_RANGES.size >= 16) ICS_RANGES.delete(ICS_RANGES.keys().next().value);
  const entry = { pending: true, data: previous?.data };
  ICS_RANGES.set(key, entry);
  api("/api/ics?" + key).then((data) => {
    entry.data = data;
  }).catch(() => {
    if (entry.data?.feeds?.length) entry.data = { ...entry.data, unavailable: true };
  }).finally(() => {
    entry.pending = false;
    entry.at = Date.now();
    if (ICS_RANGES.get(key) === entry && ["today", "week", "calendar"].includes(route())) render(false);
  });
  return entry.data;
}

function icsCalendarEvents(range, day) {
  return range?.days?.[iso(day)] || [];
}

function icsCalendarRows(range, day) {
  return icsCalendarEvents(range, day).map((event) => {
    const time = event.start ? `${event.start}–${event.end}` : tr("終日");
    const title = event.title || tr("無題");
    return `<div class="mtg" title="${esc(event.source)}"><b>${esc(time)}</b><span>${esc(title)}</span></div>`;
  }).join("");
}

function icsNotice(range) {
  const failures = (range?.feeds || []).filter((feed) => feed.error).map((feed) => feed.name);
  const errors = (range?.errors || []).map((item) => item.skipped
    ? tr("{name} の対応外の予定（{count}件）", { name: item.name, count: item.skipped })
    : `${item.name} · ${tr(item.message)}`);
  if (failures.length) errors.unshift(tr("更新に失敗した購読先（{names}）", { names: failures.join("、") }));
  if (range?.unavailable) errors.unshift(tr("購読カレンダーを読み込めませんでした"));
  return errors.map((error) => `<div class="sub" role="status">${esc(error)}</div>`).join("");
}

function icsControls(range) {
  if (!icsAvailable()) return "";
  return `<button type="button" class="btn sm" data-ics-manage>${tr("ICS購読")}</button>${icsNotice(range)}`;
}

function icsDayPanel(range, day) {
  const rows = icsCalendarRows(range, day);
  if (!rows) return "";
  return `<section class="panel reveal"><div class="panel-head"><h2>${I.cal}${tr("購読カレンダー")}</h2></div>
    ${icsNotice(range)}
    ${rows}
  </section>`;
}

function isIcsChatCommand(text) {
  if (!icsAvailable()) return false;
  const request = text.normalize("NFKC").trim().replace(/[。.!]+$/u, "");
  return /^(?:\/ics|ics\s*(?:(?:を|の)\s*)?購読(?:したい|して|する)?|subscribe to ics)$/i.test(request);
}

let icsOpening = false;

async function openIcsManager(onChange) {
  if (icsOpening || document.querySelector(".ics-dialog")) return;
  icsOpening = true;
  let state;
  try { state = await api("/api/ics"); }
  catch (error) { toast(tr(error.message), "err"); return; }
  finally { icsOpening = false; }
  const dialog = document.createElement("dialog");
  dialog.className = "ask ics-dialog";
  dialog.setAttribute("aria-label", tr("ICS購読"));
  dialog.innerHTML = `<form>
    <h3>${tr("ICS購読")}</h3>
    <div class="ics-feeds"></div>
    <label>${tr("購読名")}<input name="name" maxlength="80" required></label>
    <label>${tr("購読URL")}<input name="url" type="password" inputmode="url" autocomplete="off" maxlength="4096" placeholder="https://…" required></label>
    <p class="err" role="alert" hidden></p>
    ${askActions(tr("購読する"), { cancel: tr("閉じる") })}
  </form>`;
  const form = dialog.querySelector("form"), list = dialog.querySelector(".ics-feeds"), err = dialog.querySelector(".err");
  let busy = false;
  function updateList() {
    list.innerHTML = state.feeds.map((feed) => `<div class="mtg ics-feed-row">
      <div><b>${esc(feed.name)}</b>
        ${feed.updated ? `<span class="sub">${esc(tr("最終取得 {time}", { time: new Intl.DateTimeFormat(uiLocale(), { dateStyle: "short", timeStyle: "short" }).format(new Date(feed.updated)) }))}</span>` : ""}
        ${feed.error ? `<span class="err">${esc(tr(feed.error))}</span>` : ""}</div>
      ${DSUI.refresh(tr("予定を取り直す"), { data: { refreshFeed: feed.id } })}
      <button class="btn sm" type="button" data-remove-feed="${feed.id}">${tr("購読を解除")}</button>
    </div>`).join("");
    list.hidden = !state.feeds.length;
  }
  async function change(request) {
    if (busy) return;
    busy = true;
    dialog.setAttribute("aria-busy", "true");
    for (const control of form.elements) control.disabled = true;
    err.hidden = true;
    try {
      state = await api("/api/ics", request);
      if (request.action === "add") {
        form.elements.name.value = "";
        form.elements.url.value = "";
      }
      updateList();
      ICS_RANGES.clear();
      if (D.capacity) D.capacity.external = { pending: true };
      onChange?.(state.feeds.length);
      if (["today", "week", "calendar"].includes(route())) render(false);
    } catch (error) {
      err.textContent = tr(error.message);
      err.hidden = false;
    } finally {
      for (const control of form.elements) control.disabled = false;
      dialog.removeAttribute("aria-busy");
      busy = false;
    }
  }
  updateList();
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (e.submitter?.value === "cancel") { dialog.close(); return; }
    change({ action: "add", name: form.elements.name.value, url: form.elements.url.value });
  });
  list.addEventListener("click", (e) => {
    const refresh = e.target.closest("[data-refresh-feed]");
    const remove = e.target.closest("[data-remove-feed]");
    if (refresh) change({ action: "refresh", id: refresh.dataset.refreshFeed });
    if (remove) change({ action: "remove", id: remove.dataset.removeFeed });
  });
  dialog.addEventListener("cancel", (e) => { if (busy) e.preventDefault(); });
  dialog.addEventListener("close", () => dialog.remove());
  document.body.appendChild(dialog);
  dialog.showModal();
}

setInterval(() => {
  const range = ICS_RANGES.get(activeIcsRange);
  if (document.visibilityState === "visible" && ["today", "week", "calendar"].includes(route())
      && range?.data?.feeds?.length && !range.pending && Date.now() - range.at >= ICS_TTL) render(false);
}, 60000);

document.addEventListener("click", (e) => {
  if (e.target.closest?.("[data-ics-manage]")) openIcsManager();
});
