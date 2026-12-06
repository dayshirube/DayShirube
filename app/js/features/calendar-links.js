/* Google カレンダーの予定から、Bridge のノートや資料を開く。 */
"use strict";

const CALENDAR_LINKS_API = "/api/google-calendar/links";
let calendarEventDetail = null;

function calendarDetailVisible(detail) {
  return calendarEventDetail === detail && drawer.classList.contains("open") && drawer.querySelector("[data-gcal-detail]");
}

function calendarDetailPaint(detail, keep = false) {
  if (keep && !calendarDetailVisible(detail)) return;
  const { event, day, links, error } = detail;
  const when = event.start ? `${event.start}–${event.end}` : tr("終日");
  const rows = links?.map((link, i) => {
    const open = link.kind === "note" ? `data-gcal-note="${esc(link.target)}"` : `data-doc="${esc(link.target)}"`;
    return `<li><button type="button" class="btn sm" ${open}>${link.kind === "note" ? I.note : I.file}${esc(link.title)}</button>
      <button type="button" class="btn sm" data-gcal-remove="${i}" aria-label="${tr("{0} の紐づけを外す", { 0: esc(link.title) })}" ${detail.busy ? "disabled" : ""}>${tr("外す")}</button></li>`;
  }).join("");
  openDrawer(`<section data-gcal-detail>
    <div class="eyebrow">${tr("Google カレンダー")}</div>
    <h2 class="d-title">${esc(event.title)}</h2>
    <p class="sub">${esc(mdw(pd(day)))}　${esc(when)}</p>
    ${event.link ? `<a class="inline-link" href="${esc(event.link)}" target="_blank" rel="noopener noreferrer">${tr("Google カレンダーで開く")}</a>` : ""}
    <div class="d-sec"><h4>${tr("{0}関連するノート・資料", { 0: I.file })}</h4>
      ${error ? `<p class="sub" role="alert">${esc(error)}</p>` : ""}
      ${rows ? `<ul class="gcal-links">${rows}</ul>` : links ? `<p class="sub">${tr("紐づけはありません")}</p>` : error ? "" : `<p class="sub">${tr("読み込み中…")}</p>`}
      ${links ? `<button type="button" class="btn sm primary" data-gcal-pick ${detail.busy ? "disabled" : ""}>${tr("{0}ノート・資料を紐づける", { 0: I.plus })}</button>` :
        error ? `<button type="button" class="btn sm" data-gcal-retry>${tr("再試行")}</button>` : ""}
    </div></section>`, keep);
}

async function calendarLoadLinks(detail) {
  detail.error = "";
  calendarDetailPaint(detail, true);
  try {
    const result = await apiGet(CALENDAR_LINKS_API + "?event=" + encodeURIComponent(detail.event.key));
    detail.links = result.links;
  } catch (error) {
    detail.error = error.message;
  }
  calendarDetailPaint(detail, true);
}

function openGoogleCalendarEvent(event, day) {
  const detail = { event, day, links: null, error: "", busy: false };
  calendarEventDetail = detail;
  calendarDetailPaint(detail);
  calendarLoadLinks(detail);
}

async function calendarChangeLink(detail, action, link) {
  if (detail.busy) return false;
  detail.busy = true;
  detail.error = "";
  calendarDetailPaint(detail, true);
  try {
    const result = await api(CALENDAR_LINKS_API, { event: detail.event.key, action, kind: link.kind, target: link.target });
    detail.links = result.links;
    return true;
  } catch (error) {
    detail.error = error.message;
    return false;
  } finally {
    detail.busy = false;
    calendarDetailPaint(detail, true);
  }
}

async function calendarLinkPicker(detail) {
  const dialog = document.createElement("dialog");
  dialog.className = "ask";
  dialog.setAttribute("aria-label", tr("ノート・資料を紐づける"));
  dialog.innerHTML = `<form method="dialog">
    <header class="ask-head"><h3>${tr("ノート・資料を紐づける")}</h3>
      <button type="submit" class="icon-btn" value="close" aria-label="${tr("閉じる")}" title="${tr("閉じる（Esc）")}">${I.x}</button></header>
    <label>${tr("タイトル・ファイル名で検索")}<input type="search" autocomplete="off"></label>
    <div class="gcal-picker-results" data-gcal-results aria-live="polite">${tr("読み込み中…")}</div>
  </form>`;
  document.body.appendChild(dialog);
  const input = dialog.querySelector("input");
  const results = dialog.querySelector("[data-gcal-results]");
  const close = () => dialog.remove();
  dialog.addEventListener("close", close, { once: true });
  dialog.addEventListener("keydown", (e) => { if (e.key === "Escape") e.stopPropagation(); });
  dialog.showModal();
  input.focus();
  const [notes, docs] = await Promise.allSettled([apiGet("/api/learning"), apiGet("/api/docs?fresh=1")]);
  if (!dialog.open) return;
  const subjects = notes.value?.subjects || [];
  const choices = subjects.map((s) => ({ kind: "note", target: s.subject, title: s.title, source: tr("ノート") }));
  const noteFiles = new Set();
  for (const subject of subjects) for (const chapter of subject.chapters) {
    for (const page of chapter.pages?.length ? chapter.pages : [chapter]) {
      noteFiles.add(page.path);
      choices.push({ kind: "doc", target: page.path, title: page.title, source: tr("ノート · {0}", { 0: subject.title }) });
    }
  }
  for (const doc of [...(docs.value?.docs || [])].sort((a, b) => b.ts - a.ts)) {
    if (!noteFiles.has(doc.path)) choices.push({ kind: "doc", target: doc.path, title: doc.title, source: doc.root + " · " + doc.rel });
  }
  let matches = [];
  const paint = () => {
    const linked = new Set(detail.links.map((x) => x.kind + ":" + x.target));
    const terms = input.value.trim().toLowerCase().split(/\s+/);
    matches = choices.filter((choice) => {
      const haystack = `${choice.title} ${choice.source}`.toLowerCase();
      return !linked.has(choice.kind + ":" + choice.target) && terms.every((term) => haystack.includes(term));
    });
    const rows = matches.slice(0, 30).map((choice, index) => `<button type="button" class="btn" data-gcal-choice="${index}">
      <b>${esc(choice.title)}</b><small class="sub">${esc(choice.source)}</small></button>`).join("");
    const failed = [notes.status === "rejected" ? tr("ノート") : "", docs.status === "rejected" ? tr("資料") : ""].filter(Boolean);
    results.innerHTML = `${failed.length ? `<p class="sub">${tr("{0}を取得できませんでした", { 0: failed.join("・") })}</p>` : ""}
      ${rows || `<p class="sub">${tr("追加できる候補が見つかりません")}</p>`}
      ${matches.length > 30 ? `<p class="sub">${tr("検索して候補を絞り込めます")}</p>` : ""}`;
  };
  input.addEventListener("input", paint);
  dialog.addEventListener("submit", (e) => { if (e.submitter?.value !== "close") e.preventDefault(); });
  results.addEventListener("click", async (e) => {
    const button = e.target.closest("[data-gcal-choice]");
    if (!button || detail.busy) return;
    button.disabled = true;
    if (await calendarChangeLink(detail, "add", matches[Number(button.dataset.gcalChoice)])) dialog.close();
    else {
      button.disabled = false;
      toast(detail.error, "err");
    }
  });
  paint();
}

document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element) || !e.target.closest("[data-gcal-detail]")) return;
  const detail = calendarEventDetail;
  if (e.target.closest("[data-gcal-retry]")) { calendarLoadLinks(detail); return; }
  if (e.target.closest("[data-gcal-pick]")) { calendarLinkPicker(detail); return; }
  const unlink = e.target.closest("[data-gcal-remove]");
  if (unlink) { calendarChangeLink(detail, "remove", detail.links[Number(unlink.dataset.gcalRemove)]); return; }
  const note = e.target.closest("[data-gcal-note]");
  if (note) {
    if (typeof selectNotebookSubject === "function") selectNotebookSubject(note.dataset.gcalNote);   // 学習パック
    closeDrawer();
    location.hash = "#/notebook";
  }
});
