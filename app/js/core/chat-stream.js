// Shared presentation of incoming replies. Keep the original text for the server.
"use strict";
const chatReveal = (() => {
  // tools/advisory_review.py reads the final line from the original reply.
  // Hold a partial line while streaming, but keep prose and code examples.
  const prefix = "告知の判定: ";
  function textOf(m) {
    const text = m?.text || "";
    if ((m?.role !== "assistant" && m?.role !== "ai") || !text.includes(prefix[0])) return text;
    const end = text.trimEnd(), start = end.lastIndexOf("\n") + 1;
    const line = end.slice(start).trimStart();
    const partial = m.live && line && prefix.startsWith(line);
    if (!partial && !line.startsWith(prefix)) return text;
    const data = line.slice(prefix.length).trimStart();
    if (data && !data.startsWith("[")) return text;
    if (!m.live) {
      let rows;
      try { rows = JSON.parse(data); } catch { return text; }
      if (!Array.isArray(rows) || !rows.length || !rows.every(row => Number.isInteger(row?.n)
        && ["none", "affected", "unsure"].includes(row.verdict))) return text;
    }
    const body = end.slice(0, start);
    return cwFenceOpen(body) ? text : body.trimEnd();
  }

  const words = typeof Intl.Segmenter === "function" && new Intl.Segmenter(undefined, { granularity: "word" });
  const glyphs = words && new Intl.Segmenter(undefined, { granularity: "grapheme" });
  // Do not spend typing time on invisible source that is already buffered.
  // Keep the order of the prose and stop at the end of this particular block.
  function throughPreview(text, end) {
    if (!text.includes("```") && !text.includes("~~~")) return end;
    const open = cwOpenFence(text.slice(0, end));
    if (!open || open.offset > end || !/^(mermaid|svg|compare|timeline|stats|refs|gallery)$/.test(open.lang)) return end;
    const lines = text.slice(open.offset).split("\n");
    let pos = open.offset;
    for (const line of lines) {
      pos += line.length;
      const mark = line.trim();
      if (mark.startsWith(open.mark) && [...mark].every(c => c === open.mark[0])) return pos;
      ++pos;
    }
    return text.length;
  }

  function next(text, start) {
    const left = text.length - start;
    if (left <= 1 || matchMedia("(prefers-reduced-motion: reduce)").matches) return text.length;
    // Ease into a burst, then catch up without a long, one-character-at-a-time tail.
    const step = Math.max(2, Math.ceil(left / 11));
    const end = Math.min(text.length, start + (start ? step : Math.min(step, 4)));
    if (end === text.length) return end;
    if (!words) return end + Number(/[\uDC00-\uDFFF]/.test(text[end]));
    const part = text.slice(start, end + 32), at = end - start - 1;
    const word = words.segment(part).containing(at);
    const segment = word.isWordLike && word.segment.length <= 12 ? word : glyphs.segment(part).containing(at);
    return throughPreview(text, start + segment.index + segment.segment.length);
  }

  // Hold an ambiguous header and delimiter together. Once the table starts, release
  // each row on newline or its last pipe, including rows containing escaped pipes.
  const pipes = line => line.replace(/\\./g, "").split("|").length - 1;
  const divider = line => line.includes("|") && /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/.test(line);
  function tableTail(text) {
    const lines = text.split("\n"), last = lines.length - 1;
    const tail = lines[last], prev = lines[last - 1] || "";
    for (let i = last - 1; i > 0 && lines[i].trim(); i--) {
      if (divider(lines[i]) && pipes(lines[i - 1])) {
        const cols = lines[i].trim().replace(/^\||\|$/g, "").split("|").length;
        if (!tail.trim() || (/\|\s*$/.test(tail) && pipes(tail) >= cols + Number(/^\s*\|/.test(tail)))) return text;
        return lines.slice(0, last).join("\n");
      }
      if (!lines[i].includes("|")) break;
    }
    if (pipes(prev) && /^[\s|:-]*$/.test(tail)) {
      if (divider(tail) && /\|\s*$/.test(tail) && pipes(tail) === pipes(prev)) return text;
      return lines.slice(0, -2).join("\n");
    }
    return /^ {0,3}\|/.test(tail) ? lines.slice(0, last).join("\n") : text;
  }

  const drawings = new WeakMap();
  function source(text, msg) {
    const open = cwOpenFence(text);
    if (!open) {
      drawings.delete(msg);
      return text.includes("|") ? tableTail(text) : text;
    }
    const { lang, offset } = open;
    if (!["diagram", "csv", "tsv", "svg", "mermaid", "html"].includes(lang)) return text;
    const head = text.slice(0, offset);
    if (offset >= text.length) return head;
    // The Markdown parser supplies its own final newline, so cut before parsing.
    const rows = text.slice(offset, text.lastIndexOf("\n") + 1);
    if (lang === "csv" || lang === "tsv") return head + rows;
    if (lang === "diagram") {
      const prev = drawings.get(msg);
      if (prev?.rows === rows) return head + prev.preview;
      const last = prev && rows.startsWith(prev.rows) ? prev.preview : "";
      const preview = customElements.get("ds-diagram")?.draft(rows, last) || "";
      if (msg) drawings.set(msg, { rows, preview });
      return head + preview;
    }
    return head;
  }

  function tables(root) {
    for (const table of root.querySelectorAll("table")) {
      const cols = table.tHead?.rows[0]?.cells.length;
      if (!cols || table.closest(".chat-table, .cw, pre")) continue;
      const box = document.createElement("div");
      box.className = "chat-table";
      table.style.setProperty("--columns", cols);
      table.replaceWith(box);
      box.append(table);
    }
  }

  function captureTables(old) {
    return Array.from(old.querySelectorAll(".chat-table"), box => ({
      left: box.scrollLeft, rows: box.querySelectorAll("tbody tr").length
    }));
  }
  function restoreTables(old, node, prev) {
    const animate = (old.matches(".chat-msg.live") || old.querySelector(".m-caret")) &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches;
    node.querySelectorAll(".chat-table").forEach((box, i) => {
      const before = prev[i];
      if (before?.left) box.scrollLeft = before.left;
      if (!animate) return;
      const count = before?.rows || 0;
      const rows = box.querySelectorAll("tbody tr");
      for (let j = count; j < rows.length; ++j) rows[j].classList.add("chat-row-in");
    });
  }
  return { textOf, next, source, tables, captureTables, restoreTables };
})();
