import "../locales/chat-live-speech.js";

/* Consume only new assistant blocks belonging to one foreground submission. */
export function replyReader(chunks, enqueue, finish, cancel, away = () => false) {
  const blocks = new Map();
  let last;
  function publish(block, complete) {
    if (!block || block.silent || !block.text) return;
    const clean = chunks({ text: block.text, live: !complete }).join("\n");
    // The final snapshot can replace Markdown or correct earlier wording.
    // Never restart the spoken prefix, even if it was corrected.
    if (!clean.startsWith(block.sent)) return;
    const rest = clean.slice(block.sent.length);
    let end = complete ? rest.length : 0;
    if (!complete) {
      for (const match of rest.matchAll(/[。！？!?]+[」』”’）)]*|\.(?=\s)|\n/g)) {
        end = match.index + match[0].length;
      }
    }
    if (!end) return;
    block.sent += rest.slice(0, end);
    const lines = rest.slice(0, end).split("\n").map(s => s.trim()).filter(Boolean);
    if (lines.length) enqueue(lines);
  }
  return packet => {
    if (!packet || packet.events.some(e => e.k === "done" && (e.stopped || e.ok === false))) return cancel();
    for (const e of packet.events) {
      if (e.k !== "delta" && e.k !== "text") continue;
      let block = blocks.get(e.id);
      if (!block) {
        publish(last, true);
        // Text after a tool call may come minutes later: never start it elsewhere.
        if (last && away()) return finish();
        last = block = { text: "", sent: "", silent: false };
        blocks.set(e.id, block);
      }
      if (e.phase === "commentary") block.silent = true;
      if (e.k === "text") block.text = e.text || "";
      else block.text += e.text || "";
      if (e.k === "text" || /[。！？!?.\s]/.test(e.text)) publish(block, e.k === "text");
      if (e.k === "text") block.complete = true;
    }
    if (packet.done || packet.events.some(e => e.k === "done")) {
      publish(last, true);
      finish();
    } else if (last?.complete && away()) finish();
  };
}

// Keep one audio clock across sentences, including when more text arrives
// while the previous sentence is still being synthesized.
export async function* incomingLines(job) {
  let index = 0;
  for (;;) {
    while (index < job.lines.length && !job.cancelled) yield job.lines[index++];
    if (job.ended || job.cancelled) return;
    await new Promise(resolve => { job.wake = resolve; });
  }
}
