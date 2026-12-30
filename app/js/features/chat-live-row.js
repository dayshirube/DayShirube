/* Chat: grow the reply that is being written in place (PC).
 * A new row for every few letters makes the browser restyle every row of a long conversation. Only the blocks that
 * changed (as a rule the last paragraph) are put in; the rest of the reply, and what is selected in it, stays. */
"use strict";

const chatLiveRow = (() => {
  const made = new WeakMap();   // row → its HTML as it was made: { shell: without the reply, blocks: of the reply }
  // These carry state of their own (previews, players, tables that grow): chatReplaceRow (chat-media.js) hands it over.
  const RICH = "img, video, svg, table, pre, button, input, details, iframe, ds-diagram, chat-picture, .cpv, .cw, .katex, .chat-typing";
  const rich = (n) => n.nodeType === 1 && (n.matches(RICH) || !!n.querySelector(RICH));
  const bodyOf = (row) => row.querySelector(":scope > .chat-md");

  function read(row) {
    const body = row.matches(".chat-msg.ai.live") && bodyOf(row);
    if (!body) return null;
    // The line breaks between blocks show nothing, but the motion below would wrap them too and the count would not match.
    for (const n of [...body.childNodes]) if (n.nodeType === 3 && !n.data.trim()) n.remove();
    const nodes = [...body.childNodes], blocks = nodes.map((n) => n.nodeType === 1 ? n.outerHTML : n.data);
    body.replaceChildren();
    const shell = row.outerHTML;
    body.append(...nodes);
    return { shell, blocks, nodes };
  }

  // true: `old` now shows what `node` shows. false: put `node` in its place.
  function patch(old, node) {
    const next = read(node), last = old && made.get(old);
    if (!next) return false;
    const { shell, blocks, nodes } = next, body = last && bodyOf(old), shown = body ? [...body.childNodes] : [];
    if (last && last.shell === shell && shown.length === last.blocks.length) {
      let same = 0;
      while (same < blocks.length && blocks[same] === last.blocks[same]) same++;
      while (same && shown[same - 1].querySelector?.(".motion-ch")) same--;   // still split into letters that fade in (motion.js)
      const gone = shown.slice(same), fresh = nodes.slice(same);
      if (![...gone, ...fresh].some(rich)) {
        gone.forEach((n) => n.remove());
        body.append(...fresh);
        made.set(old, { shell, blocks });
        return true;
      }
    }
    made.set(node, { shell, blocks });
    return false;
  }

  // Which replies have a later reply (.older) or a later message of the user (.answered) after them. A selector can find
  // that too (:has(~ …), :nth-last-child(1 of …)), but then every letter added to a reply restyles all rows before it.
  function mark(log) {
    const seen = new Map();   // parent (the log, or a fold in it) → what comes later in it
    for (const row of [...log.querySelectorAll(".chat-msg:is(.ai, .user)")].reverse()) {
      let later = seen.get(row.parentNode);
      if (!later) seen.set(row.parentNode, later = {});
      if (row.classList.contains("user")) { later.user = true; continue; }
      for (const [name, on] of [["older", !!later.ai], ["answered", !!later.user]]) if (row.classList.contains(name) !== on) row.classList.toggle(name, on);
      later.ai = true;
    }
  }
  return { patch, mark };
})();
