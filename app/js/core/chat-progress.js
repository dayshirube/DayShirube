/* Tell the words an AI writes while working from the reply itself (shared by the desktop and phone chats).
 * While a reply runs, a note followed by more work is dimmed. Once it ends, the notes and tool rows before the
 * last message fold into one 途中経過 row, so what stays in view is the result.
 * A long or structured message is never folded: some replies come before the last tool call. */
"use strict";
const chatProgress = (() => {
  const LONG = 200, SHORT = 80;
  const WORK = new Set(["tool", "toolerr", "approve", "skill_pick", "compaction"]);
  const EDGE = new Set(["user", "handoff", "meta"]);
  const RICH = /```|~~~|!\[|^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\|)/m;
  const isReply = (m) => ["assistant", "ai"].includes(m.role) && !chatBrowserNotice(m);
  const isWork = (m) => WORK.has(m.role) || !!chatBrowserNotice(m);
  const isNote = (text) => text.length <= LONG && !RICH.test(text);

  // One mark per message: "fold" (finished work), "note" (words written while still working), or nothing.
  function marks(msgs, running, textOf = (m) => m.text || "") {
    const out = new Array(msgs.length);
    const turn = (from, to, live) => {
      const said = [];
      for (let k = from; k < to; k++) if (isReply(msgs[k])) { const text = textOf(msgs[k]).trim(); if (text) said.push([k, text]); }
      if (!said.length) return;
      if (live) {
        let work = to - 1;
        while (work >= from && !isWork(msgs[work])) work--;
        for (const [k, text] of said) if (k < work && isNote(text)) out[k] = "note";
        return;
      }
      const [last, words] = said.at(-1), before = said.at(-2)?.[0];
      const notes = new Set(said.filter(([k, text]) => k < last && isNote(text)
        && !(k === before && words.length < SHORT)).map(([k]) => k));   // "Saved." alone is not the result: keep what came before it too
      for (let k = from; k < last; k++) if (isWork(msgs[k]) || notes.has(k)) out[k] = "fold";
    };
    let from = 0;
    for (let k = 0; k <= msgs.length; k++) {
      if (k < msgs.length && !EDGE.has(msgs[k].role)) continue;
      turn(from, k, running && k === msgs.length);
      from = k + 1;
    }
    return out;
  }

  // rows: [{ html, mark, k (message index), note (words), n (tool calls) }]. A single tool row is already one line, so it stays as is.
  function fold(rows, { key, cls, icon }) {
    const out = [];
    for (let i = 0; i < rows.length; i++) {
      let end = i;
      while (rows[end]?.mark === "fold") end++;
      const group = rows.slice(i, end);
      if (group.length < 2 && !group[0]?.note) { out.push(rows[i].html); continue; }
      const calls = group.reduce((sum, row) => sum + (row.n || 0), 0);
      out.push(`<details class="${cls} chat-progress" data-detail-key="${esc(`progress:${key}:${group[0].k}`)}"><summary>${icon}<span>${tr("途中経過")}</span>${calls ? `<small>${tr("{0} {1}回", { 0: tr("ツール"), 1: calls })}</small>` : ""}</summary><div class="chat-progress-body">${group.map((row) => row.html).join("")}</div></details>`);
      i = end - 1;
    }
    return out;
  }
  return { marks, fold };
})();
