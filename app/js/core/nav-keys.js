/* Which key opens which screen. A key stays with its screen once given (data/ui.yaml nav_keys), so it can be learned:
 * hiding a screen, adding a pack or changing the order moves no other key. applyNav (boot.js) draws the result. */
"use strict";

const NAV_LETTERS = { c: "chat", p: "packs", a: "claude", t: "toolbox", b: "bots" };
const NAV_RESERVED = ["f", "n", "m", "s", "v", "x"];   // letters that already do something: letters on every control, add, voice, switches in Documents
let navKeysKept = {};   // route → key, including screens that are hidden or removed for now

/** vis: screens in sidebar order. Returns { of: route → key for them, kept: everything to remember }. */
function navKeysAssign(vis, saved = {}, wanted = {}) {
  const fixed = new Set([...Object.keys(NAV_LETTERS), ...NAV_RESERVED]);
  const lettered = new Set(Object.values(NAV_LETTERS));
  const kept = {}, holder = {};
  const give = (r, k) => { kept[r] = k; holder[k] = r; };
  for (const [r, k] of Object.entries(saved)) if (/^[0-9a-z]$/.test(k) && !fixed.has(k) && !holder[k] && !lettered.has(r)) give(r, k);
  const free = (k) => !fixed.has(k) && !holder[k];
  const waiting = vis.filter((r) => !lettered.has(r) && !kept[r]);
  // A pack may ask for a letter (pack.yaml screens key)
  for (const r of waiting) if (/^[a-z]$/.test(wanted[r] || "") && free(wanted[r])) give(r, wanted[r]);
  for (const r of waiting) {
    if (kept[r]) continue;
    const k = [..."1234567890"].find(free) || [...r.replace(/[^a-z]/g, ""), ..."qwertyuiopasdfghjklzxcvbnm"].find(free);
    if (k) { give(r, k); continue; }
    // All keys are taken: use one whose screen is not shown now, letters before numbers
    const idle = Object.keys(kept).filter((x) => !vis.includes(x)).sort((a, b) => /\d/.test(kept[a]) - /\d/.test(kept[b]))[0];
    if (!idle) break;
    const key = kept[idle];
    delete kept[idle];
    give(r, key);
  }
  const of = Object.fromEntries(vis.filter((r) => kept[r]).map((r) => [r, kept[r]]));
  for (const [k, r] of Object.entries(NAV_LETTERS)) if (vis.includes(r)) of[r] = k;
  return { of, kept };
}

// Packs and extensions add their screens one by one while the app starts. Remember the keys only once that is over,
// or the first screens to arrive would take the numbers.
let navKeysTimer = 0;
function navKeysRemember() {
  clearTimeout(navKeysTimer);
  if (!SERVED || window !== top) return;   // the columns beside this one share the same settings
  navKeysTimer = setTimeout(async () => {
    if (document.readyState !== "complete") { navKeysRemember(); return; }
    const before = D.ui?.nav_keys || {}, next = navKeysKept;
    const same = Object.keys(next).length === Object.keys(before).length && Object.keys(next).every((r) => next[r] === before[r]);
    if (same) return;
    try {
      const ui = await api("/api/ui", { nav_keys: next, nav_keys_previous: before });
      D.ui = { ...D.ui, nav_keys: ui.nav_keys };
    } catch (ex) { console.warn("Screen keys were not saved; they are worked out again on the next load.", ex); }
  }, 2000);
}
