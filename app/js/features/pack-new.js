/* DayShirube — 新着パック: packs that came into a catalog in the last two weeks, shown at the top of 見つける.
 * A pack's first day is the oldest entry of its history (catalog.json, newest first). "隠す" keeps the strip
 * closed until a pack newer than the hidden ones arrives; the 新着 mark on the cards of みんなのパック stays.
 * Plain JS, loaded after pack-catalog.js (packCatalogCard). */
"use strict";

const PACK_NEW_DAYS = 14;
const PACK_NEW_MAX = 4;
const PACK_NEW_KEY = "packs-new-hidden";   // the newest first day that was on the strip when it was hidden

// "YYYY-MM-DD" of the oldest history entry, or "" when the catalog gives none
function packFirstDay(item) {
  const days = (item?.history || []).map((h) => String(h?.date || "")).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  return days.length ? days.sort()[0] : "";
}

function packDaysSince(day, today) {
  const at = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
  return Math.round((at(today) - at(day)) / 86400000);
}

// New: first day within PACK_NEW_DAYS of today (a day in the future, from a clock that is off, is not new)
function packIsFresh(item, today = iso(new Date())) {
  const day = packFirstDay(item);
  if (!day) return false;
  const since = packDaysSince(day, today);
  return since >= 0 && since < PACK_NEW_DAYS;
}

// The strip's packs: new, not yet here, not withdrawn, newer than what was hidden; newest first
function packNewItems(packs, today = iso(new Date()), hidden = "") {
  return (packs || [])
    .filter((p) => !p.official && !p.installed && !p.revoked && !p.id_in_use && packIsFresh(p, today))
    .filter((p) => !hidden || packFirstDay(p) > hidden)
    .sort((a, b) => packFirstDay(b).localeCompare(packFirstDay(a)) || String(a.name).localeCompare(String(b.name)))
    .slice(0, PACK_NEW_MAX);
}

function packNewHidden() {
  try { return localStorage.getItem(PACK_NEW_KEY) || ""; } catch { return ""; }
}

function packNewSection() {
  if (!SERVED || !PACK_CAT.data) return "";
  const items = packNewItems(PACK_CAT.data.packs, iso(new Date()), packNewHidden());
  if (!items.length) return "";
  const hide = `<button class="pk-action" type="button" data-pk-new-hide="${esc(packFirstDay(items[0]))}">${tr("隠す")}</button>`;
  // pk-curated: hidden while the chips or the search filter the list, like the carousel (filterPackCards)
  return `<div class="pk-curated pk-new">${packSection("新着パック", items.map(packCatalogCard), { titleControls: hide, lead: "この2週間に置き場に入ったパックです。" })}</div>`;
}

document.addEventListener("click", (e) => {
  const t = e.target.closest?.("[data-pk-new-hide]"); if (!t) return;
  e.preventDefault();
  try { localStorage.setItem(PACK_NEW_KEY, t.dataset.pkNewHide); } catch { /* private mode: hide for this view only */ }
  t.closest(".pk-new")?.remove();
});
