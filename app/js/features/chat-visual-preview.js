"use strict";

// History rows are read-only. Never mount a second widget, fetch a gallery
// image or start a map just to show a past revision.
function chatVisualPreview(node, version, expanded = false) {
  const { lang, title, src, table, fields } = version;
  const lines = [];
  // Keep the comparison limited to what the read-only preview actually shows.
  const parts = expanded ? new Map() : null;
  const record = (key, element, value) => parts?.set(key, { element, value });
  const text = value => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, expanded ? undefined : 160);
  const excerpt = items => expanded ? items : items.slice(0, 3);
  const line = (...parts) => {
    const value = parts.map(text).filter(Boolean).join(" · ");
    if (!value) return;
    const span = document.createElement("span");
    span.textContent = value;
    node.append(span);
    record("line:" + lines.length, span, value);
    lines.push(value);
  };
  const describe = () => {
    if (expanded) return;
    const summary = lines.join("\n") || title;
    node.title = tr("拡大") + "\n" + summary;
    node.setAttribute("aria-description", summary);
  };

  function grid() {
    const rows = table ? table.querySelector("table").rows : src.trim().split(/\r?\n/, 200);
    const sample = !expanded && rows.length > 4 ? [rows[0], rows[1], null, rows[rows.length - 1]] : Array.from(rows);
    const full = expanded && document.createElement("table");
    if (full) node.append(full);
    for (const [r, row] of sample.entries()) {
      if (!row) { line("…"); continue; }
      const cells = table ? Array.from(row.cells, cell => cell.textContent) :
        row.split(lang === "csv" ? "," : "\t").map(cell => cell.replace(/^"(.*)"$/, "$1"));
      if (full) {
        const header = !full.tHead;
        const strip = (header ? full.createTHead() : full.tBodies[0] || full.createTBody()).insertRow();
        for (const [c, value] of cells.entries()) {
          const cell = document.createElement(header ? "th" : "td");
          cell.textContent = value;
          strip.append(cell);
          record("cell:" + r + ":" + c, cell, value);
        }
        continue;
      }
      const strip = document.createElement("span");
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
    const sample = excerpt(controls.slice(0, 100));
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
        const display = key === "checked" ? (value ? "☑" : "☐") :
          text(key === "selectedIndex" ? el.options[value]?.textContent : value);
        const label = expanded && text(el.getAttribute("aria-label") || el.labels?.[0]?.textContent);
        return label ? label + " · " + display : display;
      });
      if (expanded) {
        output.replaceChildren();
        values.forEach((value, i) => {
          if (!value) return;
          const field = document.createElement("span");
          field.textContent = value;
          output.append(field);
          record("field:" + i, field, value);
        });
      } else output.textContent = values.filter(Boolean).join(" · ");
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
      node.append(customElements.get("ds-diagram").thumbnail(src, expanded ? record : undefined));
    } else if (lang === "svg" || lang === "mermaid") {
      const svg = lang === "svg" ? src : CPV.mm.get(cpvKey(lang, src))?.svg;
      if (svg) {
        const img = new Image();
        img.alt = title;
        img.onerror = () => node.replaceChildren(title);
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
        node.append(img);
        record("image", node, svg);
      } else {
        for (const row of src.trim().split("\n", expanded ? undefined : 3)) line(row);
      }
    } else if (lang === "map") {
      const map = cmapParse(src);
      for (const p of excerpt(map.points)) line(p.time, p.name || [p.lat, p.lng].join(", "));
      if (expanded || !map.points.length) for (const l of excerpt(map.lines)) line(l.label || l.mode, l.from, l.to);
    } else {
      for (const it of excerpt(cwParse(src).items)) {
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
    parts?.clear();
    lines.length = 0;
  }
  if (!node.childNodes.length) line(title || lang);
  describe();
  return parts;
}

function chatVisualZoomChanges(note, previous, current, from) {
  let changed = 0, removed = 0;
  for (const [key, { element, value }] of current) {
    const old = previous.get(key);
    if (old?.value === value) continue;
    changed++;
    element.classList.add("visual-changed");
    if (old && element instanceof HTMLElement && key !== "image") {
      element.title = tr("変更前") + " · " + old.value;
      element.setAttribute("aria-description", element.title);
    }
  }
  for (const key of previous.keys()) if (!current.has(key)) removed++;
  note.textContent = tr("第{0}版との差　{1}件", { 0: from + 1, 1: changed + removed });
  if (removed) note.textContent += " · " + tr("うち削除 {0}件", { 0: removed });
  note.classList.toggle("has-changes", changed > 0);
  note.hidden = false;
}

// Inspect the selected revision without activating it or changing the comparison.
function chatVisualZoom(trigger, versions, index) {
  const dialog = document.createElement("dialog");
  dialog.className = "visual-zoom";
  dialog.innerHTML = `<header><div><small>${esc(tr("プレビュー"))}</small>
    <h2 aria-live="polite" aria-atomic="true"></h2></div>
    <div class="visual-zoom-nav">
      ${iconBtn(I.left, tr("前の版"), 'data-zoom-prev aria-keyshortcuts="ArrowLeft"')}
      <span data-zoom-position></span>
      ${iconBtn(I.right, tr("次の版"), 'data-zoom-next aria-keyshortcuts="ArrowRight"')}
    </div>
    ${iconBtn(I.x, tr("閉じる"), "data-zoom-close autofocus")}</header>
    <div class="visual-zoom-scroll" tabindex="0">
      <p></p>
      <div class="visual-zoom-diff" role="status" hidden></div>
    </div>`;
  const prev = dialog.querySelector("[data-zoom-prev]");
  const next = dialog.querySelector("[data-zoom-next]");
  const scroll = dialog.querySelector(".visual-zoom-scroll");
  const reason = scroll.querySelector("p");
  const note = scroll.querySelector(".visual-zoom-diff");
  let parts;
  function display(i) {
    const version = versions[i];
    if (!version) return;
    dialog.setAttribute("aria-label", tr("プレビュー") + " · " + version.heading);
    dialog.querySelector("h2").textContent = version.heading;
    dialog.querySelector("[data-zoom-position]").textContent = (i + 1) + " / " + versions.length;
    const focused = document.activeElement;
    prev.disabled = i === 0;
    next.disabled = i === versions.length - 1;
    if (focused === prev && prev.disabled) next.focus({preventScroll:true});
    if (focused === next && next.disabled) prev.focus({preventScroll:true});
    reason.textContent = version.changeReason || "";
    reason.hidden = !version.changeReason;
    // Give each revision its own node so a late image error can't replace a newer preview.
    const content = document.createElement("div");
    content.className = "visual-zoom-content";
    const current = chatVisualPreview(content, version, true);
    if (parts) chatVisualZoomChanges(note, parts, current, index);
    parts = current;
    index = i;
    scroll.querySelector(".visual-zoom-content")?.remove();
    scroll.append(content);
    scroll.scrollTo(0, 0);
  }
  display(index);
  prev.onclick = () => display(index - 1);
  next.onclick = () => display(index + 1);
  dialog.onkeydown = e => {
    if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    e.stopPropagation();
    display(index + (e.key === "ArrowLeft" ? -1 : 1));
  };
  dialog.querySelector("[data-zoom-close]").onclick = () => dialog.close();
  dialog.onclose = () => {
    dialog.remove();
    if (trigger.isConnected) trigger.focus({preventScroll:true});
  };
  document.body.append(dialog);
  showDismissibleDialog(dialog);
}
