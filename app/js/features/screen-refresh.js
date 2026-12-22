/* Bridge — quiet refresh of screens that keep what they loaded.
 * Read again when the screen is opened or the window comes back, so these screens need no refresh button.
 * Plain JS (no build step), loaded in the order of index.html. */
"use strict";

const SCREEN_REFRESH = {   // route → [seconds the last read stays fresh, whether it can run now, the read]
  minutes: [30, () => MIN.data && !MIN.loading && !MIN.deleting, () => loadMinutes(true)],
  toolbox: [300, () => TOOLBOX.started && !TOOLBOX.loading && !TOOLBOX.errors.size && !showingSkillEffects(), () => loadToolbox(true)],
  "toolbox-rules": [300, () => TOOLBOX.started && !TOOLBOX.loading && !TOOLBOX.errors.size, () => loadToolbox(true)],
  settings: [30, () => setTab() === "remote" && (REMOTE.data || REMOTE.error) && !REMOTE.loading && !REMOTE.saving, () => loadRemote(true)],
};
const SCREEN_READ_AT = {};
function screenRefresh() {
  if (typeof route !== "function") return;   // the page is still loading (router.js comes later)
  const [seconds, ready, read] = SCREEN_REFRESH[route()] || [];
  if (!read || !SERVED || document.hidden) return;
  const key = route().replace("toolbox-rules", "toolbox"), now = Date.now();
  if (now - (SCREEN_READ_AT[key] || 0) < seconds * 1000) return;
  if (ready()) read();
  else if (key === "settings" && setTab() !== "remote") return;   // another settings tab: nothing was read
  SCREEN_READ_AT[key] = now;   // the first visit reads by itself
}
window.addEventListener("focus", screenRefresh);
window.addEventListener("hashchange", screenRefresh);
document.addEventListener("visibilitychange", screenRefresh);
