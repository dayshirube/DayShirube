/* Excerpts for a chat summary: the first turn and the latest seven, with the last reply of each.
   Shared by the desktop and phone chats; the server accepts at most eight turns (tools/chat_suggest.py). */
"use strict";
function chatRecapTurns(msgs, textOf) {
  const trim = (text, head, tail) => text.length <= head + tail ? text : text.slice(0, head) + " … " + text.slice(-tail);
  const rows = [];
  for (const m of msgs) {
    if (m.role === "user") rows.push({ user: trim(m.text || "", 500, 300), reply: "" });
    else if (["assistant", "ai"].includes(m.role) && m.text && rows.length) rows.at(-1).reply = textOf(m);
  }
  const kept = rows.length > 8 ? [rows[0], ...rows.slice(-7)] : rows;
  return kept.map((row, i) => ({ ...row, reply: i === kept.length - 1 ? trim(row.reply, 1500, 1000) : trim(row.reply, 400, 300) }));
}
