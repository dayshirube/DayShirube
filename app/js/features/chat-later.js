/* Chat: open a long conversation without a pause (PC).
 * It opens at its end, so only the last rows are written and drawn at first. Then, between frames, the Markdown of the
 * older messages is made in short turns (warm), and the rows above are put in a few steps (fill), while what is on the
 * screen stays where it is. Until then each older row is an empty place, so rows and b._items (chat.js) always match.
 * Code that looks for a row in the log calls whole() first. */
"use strict";

const chatLater = (() => {
  const EMPTY = `<div class="chat-later"></div>`;   // not the hidden attribute: styles look for it, and all rows would be restyled
  const FIRST = 12_000, TEXT = 6_000, SMALL = 40_000;   // characters: HTML and text for a tall window; HTML that needs no steps
  const STEPS = 5;   // each one also costs a look at the rows that are there, so more and smaller ones take longer in all
  const TURN_MS = 8;
  const waiting = new WeakMap();   // log → how many rows from the top are still empty
  const left = (b) => waiting.get(b) || 0;
  const held = (pane) => pane.lazy?.msgs === pane.msgs ? pane.lazy.before : 0;   // messages before this one are not made yet
  const words = (m) => (m.role === "user" || m.role === "assistant") && !!m.text && !m.live;

  // A conversation opens: decide which messages wait. A whole turn waits or none of it, as its rows depend on each other.
  function hold(pane) {
    const msgs = pane.msgs;
    let at = msgs.length, size = 0, rest = 0;
    while (at && !(size >= TEXT && msgs[at]?.role === "user")) size += words(msgs[--at]) ? msgs[at].text.length : 0;
    for (let k = 0; k < at; k++) if (words(msgs[k])) rest += msgs[k].text.length;
    pane.lazy = rest > TEXT ? { msgs, before: at, next: at } : null;
  }
  // How many of its rows are drawn later.
  function from(items) {
    let at = items.length, size = 0, rest = 0;
    while (at && (size < FIRST || items.length - at < 6)) size += items[--at].length;
    const blank = items.findLastIndex((h) => h.includes(EMPTY)) + 1;
    for (let k = 0; k < at && rest < SMALL; k++) rest += items[k].length;
    return blank ? Math.max(at, blank) : rest < SMALL ? 0 : at;
  }
  const html = (items, count) => items.map((h, k) => k < count ? EMPTY : h).join("");

  function start(b, count) {
    if (!count) { waiting.delete(b); return; }
    waiting.set(b, count);
    let size = 0;
    const step = () => {
      if (!b.isConnected || !left(b)) return;
      const i = +b.dataset.pane, pane = CH.panes[i];
      if (pane && held(pane)) {
        if (warm(pane)) made(pane, i);
        setTimeout(step);   // a click, a key or a frame goes first
        return;
      }
      size ||= Math.max(FIRST, b._items.slice(0, left(b)).reduce((sum, h) => sum + h.length, 0) / STEPS);
      if (!chatPointer) fill(b, size);   // not while the scroll bar or a selection is dragged
      setTimeout(() => requestAnimationFrame(step));
    };
    requestAnimationFrame(() => requestAnimationFrame(step));   // the last rows are on the screen by then
  }
  // chatMsgHtml keeps what it makes of a finished message. Returns whether all of it is made.
  function warm(pane) {
    const { msgs } = pane, until = performance.now() + TURN_MS, cwd = chatCwd(pane), agent = chatSess(pane.cur)?.agent || pane.agent;
    while (pane.lazy.next && performance.now() < until) {
      const k = --pane.lazy.next;
      if (words(msgs[k])) chatMsgHtml(msgs[k], cwd, agent, k);
    }
    return !pane.lazy.next;
  }
  function made(pane, i) {
    pane.lazy = null;
    chatPaintLog(i);   // b._items gets the HTML of every row
  }

  function fill(b, size) {
    const to = left(b), items = b._items;
    let at = to;
    while (at && size > 0) size -= items[--at].length;
    const below = b.scrollHeight - b.scrollTop, next = b.children[to], rows = items.slice(at, to).join("");
    for (const row of [...b.children].slice(at, to)) row.remove();
    if (next) next.insertAdjacentHTML("beforebegin", rows); else b.insertAdjacentHTML("beforeend", rows);
    waiting.set(b, at);
    if (typeof cpvRestore === "function") [...b.children].slice(at, to).forEach((row) => cpvRestore(row));
    chatFolds.fillOpen(b);
    chatLiveRow.mark(b);
    b.scrollTop = b.scrollHeight - below;
    chatLogH.set(b, b.scrollHeight);   // already in place for chat-scroll.js
  }

  function whole(b) {
    if (!b || !left(b)) return b;
    const i = +b.dataset.pane;
    if (held(CH.panes[i])) made(CH.panes[i], i);
    if (left(b)) fill(b, Infinity);
    return b;
  }
  // The view was drawn again meanwhile, with the places still empty.
  function resume(b) {
    const pane = CH.panes[b.dataset.pane];
    if (left(b) || !pane || !held(pane)) return;
    b._items ??= pane.renderedItems;
    start(b, b._items.findLastIndex((h) => h.includes(EMPTY)) + 1);
  }
  return { EMPTY, held, words, hold, from, html, left, start, whole, resume };
})();
