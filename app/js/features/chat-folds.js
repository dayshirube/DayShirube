/* The rows inside a closed fold of the chat log are made when it opens.
 * A long conversation has over 100,000 elements in folds nobody has opened: tool rows, the lines of every edit and the lists
 * of changed files. Drawing them all took gigabytes in the Mac app and made each layout slow. So chat.js writes only the
 * summary and data-chat-rows="<what>:<message index>"; the rows are read from the messages of the pane at the time they are
 * needed, which also means a closed fold can never show old rows. Messages are not left out: the table of contents, jumps
 * and the reading position look them up in the log. */
"use strict";
const chatFolds = (() => {
  const FOLD = "details[data-chat-rows]";
  const rows = {
    tools: (msgs, k) => chatToolRows(msgs, k),
    diff: (msgs, k) => msgs[k]?.hunks && chatMiniDiff(msgs[k].hunks),
    files: (msgs, k) => chatFileRows(msgs, k),
  };
  const shown = new WeakMap();   // fold → the HTML of its rows
  const later = new WeakMap();   // closed fold without rows → what to open in it once it has them

  // Folds directly inside el (not those inside another fold)
  const inside = (el) => { const host = el.closest("details"); return $$("details", el).filter((d) => d.parentElement.closest("details") === host); };
  const waiting = (d) => d.matches(FOLD) && !shown.has(d);

  // Which folds are open in el, by place and key. A repaint gives this to restore() on the new element.
  function capture(el) {
    return inside(el).map((d, at) => ({ at, key: detailKey(d), live: d.matches(".live:not(.chat-browser-activity)"), open: d.open,
      kept: waiting(d) ? later.get(d) || [] : capture(d) })).filter((x) => x.open || x.kept.length);
  }
  function restore(el, kept) {
    if (el.matches("details") && waiting(el)) {
      later.set(el, kept);
      if (el.open) fill(el);
      return;
    }
    const folds = inside(el);
    for (const x of kept) {
      const d = folds[x.at];
      if (!d || detailKey(d) !== x.key) continue;
      if (x.open && !x.live) d.open = true;   // a running group closes when it is done
      restore(d, x.kept);
    }
  }

  // Make the rows, or bring them up to date. Returns whether they changed.
  function fill(d) {
    if (!d.matches(FOLD)) return false;
    const msgs = CH.panes[d.closest(".chat-log")?.dataset.pane]?.msgs, [what, k] = d.dataset.chatRows.split(":");
    const html = msgs && rows[what](msgs, +k);
    if (html == null || shown.get(d) === html) return false;
    const kept = waiting(d) ? later.get(d) || [] : capture(d), summary = d.querySelector(":scope > summary");
    while (summary.nextSibling) summary.nextSibling.remove();
    summary.insertAdjacentHTML("afterend", html);
    shown.set(d, html);
    later.delete(d);
    restore(d, kept);
    return true;
  }
  const fillOpen = (el) => $$(FOLD + "[open]", el).forEach((d) => { if (d.isConnected) fill(d); });

  // The whole view is drawn again (router.js): returns what opens the folds of the logs that are still there.
  function keep(view) {
    const logs = $$(".chat-log", view).map((b) => [b.dataset.pane, b.dataset.chatVideoLog, capture(b)]).filter(([, , kept]) => kept.length);
    return () => {
      for (const [pane, sid, kept] of logs) {
        const b = $(`.chat-log[data-pane="${pane}"]`, view);
        if (b?.dataset.chatVideoLog === sid) restore(b, kept);
      }
    };
  }

  // Before the fold opens, so that the opening motion (motion.js) knows its height. Enter and Space also arrive as a click.
  addEventListener("click", (e) => {
    const d = e.target instanceof Element && e.target.closest("summary")?.parentElement;
    if (d && !d.open) fill(d);
  }, true);
  document.addEventListener("toggle", (e) => { if (e.target instanceof HTMLDetailsElement && e.target.open) fill(e.target); }, true);   // opened by anything else
  return { capture, restore, fill, fillOpen, keep };
})();
