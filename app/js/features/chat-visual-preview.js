"use strict";

// History rows are read-only. Never mount a second widget, fetch a gallery
// image or start a map just to show a past revision.
function chatVisualPreview(node, version) {
  const { lang, title, src, table, fields } = version;
  const lines = [];
  const text = value => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
  const line = (...parts) => {
    const value = parts.map(text).filter(Boolean).join(" · ");
    if (!value) return;
    const span = document.createElement("span");
    span.textContent = value;
    node.append(span);
    lines.push(value);
  };
  const describe = () => {
    node.title = lines.join("\n") || title;
    node.setAttribute("aria-label", tr("プレビュー") + " · " + node.title);
  };
  node.setAttribute("role", "img");

  function grid() {
    const rows = table ? table.querySelector("table").rows : src.trim().split(/\r?\n/, 200);
    const sample = rows.length > 4 ? [rows[0], rows[1], null, rows[rows.length - 1]] : Array.from(rows);
    for (const row of sample) {
      if (!row) { line("…"); continue; }
      const cells = table ? Array.from(row.cells, cell => cell.textContent) :
        row.split(lang === "csv" ? "," : "\t").map(cell => cell.replace(/^"(.*)"$/, "$1"));
      const strip = document.createElement("div");
      strip.className = "visual-sample-row";
      const values = cells.length > 3 ? [cells[0], "…", cells.at(-1)] : cells;
      for (const value of values) {
        const cell = document.createElement("span");
        cell.textContent = text(value);
        strip.append(cell);
      }
      lines.push(values.map(text).join(" · "));
      node.append(strip);
    }
  }

  function widget() {
    // Only extract plain captions from an inert document. Input values come
    // from the same restricted control types as the restore protocol.
    const template = document.createElement("template");
    template.innerHTML = src;
    const doc = template.content;
    doc.querySelectorAll("script,style,template,textarea,iframe,noscript,[hidden]").forEach(el => el.remove());
    const captions = doc.querySelectorAll("h1,h2,h3,b,strong,p,label,legend");
    for (const el of captions) {
      if (!lines.includes(text(el.textContent))) line(el.textContent);
      if (lines.length === 2) break;
    }
    if (!lines.length) line(text(doc.textContent) || title);
    const controls = [...doc.querySelectorAll("input,select")].filter(el =>
      ["range","number","checkbox","radio","color","date","month","time","select-one"].includes(el.type));
    const sample = controls.slice(0, 3);
    const output = document.createElement("span");
    output.className = "visual-sample-values";
    node.append(output);
    const count = lines.length;
    node.updateFields = state => {
      let saved;
      try { saved = state && JSON.parse(state); } catch { /* Use the original controls. */ }
      const values = sample.map((el, i) => {
        const pair = saved?.[i];
        const key = el.type === "select-one" ? "selectedIndex" :
          ["checkbox","radio"].includes(el.type) ? "checked" : "value";
        const value = pair?.[0] === el.type && typeof pair[1] === typeof el[key] ? pair[1] : el[key];
        if (key === "checked") return value ? "☑" : "☐";
        return text(key === "selectedIndex" ? el.options[value]?.textContent : value);
      });
      output.textContent = values.filter(Boolean).join(" · ");
      lines.length = count;
      if (output.textContent) lines.push(output.textContent);
      describe();
    };
    node.updateFields(fields);
  }

  try {
    if (table || lang === "csv" || lang === "tsv") grid();
    else if (lang === "widget") widget();
    else if (lang === "diagram") {
      node.append(customElements.get("ds-diagram").thumbnail(src));
    } else if (lang === "svg" || lang === "mermaid") {
      const svg = lang === "svg" ? src : CPV.mm.get(cpvKey(lang, src))?.svg;
      if (svg) {
        const img = new Image();
        img.alt = title;
        img.onerror = () => node.replaceChildren(title);
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
        node.append(img);
      } else {
        for (const row of src.trim().split("\n", 3)) line(row);
      }
    } else if (lang === "map") {
      const map = cmapParse(src);
      for (const p of map.points.slice(0, 3)) line(p.time, p.name || [p.lat, p.lng].join(", "));
      if (!map.points.length) for (const l of map.lines.slice(0, 3)) line(l.label || l.mode, l.from, l.to);
    } else {
      for (const it of cwParse(src).items.slice(0, 3)) {
        if (lang === "stats") line(it.label, String(it.value ?? "") + (it.unit || ""), it.delta);
        if (lang === "timeline") line(it.when, it.title);
        if (lang === "compare") line(it.pick ? "★" : "", it.name, it.tag || it.note);
        if (lang === "refs") line(it.title || it.url, it.year);
        if (lang === "gallery") line(it.caption || it.alt || it.source);
      }
    }
  } catch {
    // An unreadable saved revision must not block access to other branches.
    node.replaceChildren();
    lines.length = 0;
  }
  if (!node.childNodes.length) line(title || lang);
  describe();
}
