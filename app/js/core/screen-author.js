/* Who made the change that is being saved: the chat AI's press (js/core/screen-act.js) or the person.
 * Both go through api(), so the save right after an AI press carries the conversation's job for the change history
 * (tools/parts/41_operations.py). A real press or key in this window ends it: what follows is the person's own. */
"use strict";
const screenAuthor = window.screenAuthor = (() => {
  const LATE_MS = 5000;   // a save may wait for a check on the server or for typing to settle
  let job = "", until = 0;
  const person = (e) => { if (e.isTrusted) job = ""; };
  for (const type of ["pointerdown", "keydown"]) addEventListener(type, person, true);
  return Object.freeze({
    ai(by) { job = /^[\w-]{1,80}$/.test(by || "") ? by : ""; until = performance.now() + LATE_MS; },
    headers: () => (job && performance.now() < until ? { "X-Screen-AI": job } : {}),
  });
})();
