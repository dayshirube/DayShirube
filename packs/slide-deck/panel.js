// The text, numbers and script of one slide, shown beside the canvas. Every field writes to the draft at once,
// so the slide shows the result while typing. Formatting, media, identifiers and formulas are not listed here.
window.slidePanel = (() => {
  "use strict";
  const { t: tr, esc } = DSUI;
  const LABELS = { subtitle: "副題", presenter: "発表者", date: "日付", text: "本文", by: "引用元", caption: "画像の説明文",
    contact: "連絡先", head: "見出し", label: "項目名", value: "値", name: "名前", title: "題", note: "注記",
    items: "項目", steps: "手順", rows: "データ行", categories: "分類", values: "値", series: "系列", panels: "図",
    left: "左列", right: "右列", quadrants: "領域", periods: "期間", root: "中心", branches: "枝", unit: "単位" };
  const BALLS = ["○", "◔", "◑", "◕", "●"];   // H0 to H4 in a table cell
  const scalar = v => typeof v === "string" || typeof v === "number";
  const name = k => tr(LABELS[k]);
  const read = (s, path) => path.reduce((x, k) => x?.[k], s);

  // Blocks in the order of the record: { title, fields: [{ path, label }] } or { title, grid: [[path or null]] }.
  // list: the path of the list whose entries the block shows; item: the entry it belongs to; add: the end of a list.
  function blocks(value, path, title, out = []) {
    const own = { title, fields: [] };
    out.push(own);
    const used = new Set();
    const grid = (keys, rows, list, head) => { keys.forEach(k => used.add(k)); out.push({ title, grid: rows, list, head }); };
    if (Array.isArray(value.categories)) {
      const series = Array.isArray(value.series) ? value.series : null;
      const columns = series ? series.map((x, i) => ["series", i, "values"]) : Array.isArray(value.values) ? [["values"]] : [];
      if (columns.length) grid(["categories", "values", "series"], [
        ...(series ? [[null, ...series.map((x, i) => [...path, "series", i, "name"])]] : []),
        ...value.categories.map((_, r) => [[...path, "categories", r], ...columns.map(c => [...path, ...c, r])]),
      ], [...path, "categories"], series ? 1 : 0);
    }
    if (Array.isArray(value.rows) && value.rows.some(Array.isArray)) {
      grid(["head", "rows"], [...(Array.isArray(value.head) ? [value.head.map((_, c) => [...path, "head", c])] : []),
        ...value.rows.map((row, r) => row.map((_, c) => [...path, "rows", r, c]))], [...path, "rows"], Array.isArray(value.head) ? 1 : 0);
      out.at(-1).cols = [...path, "cols"];
    }
    for (const [k, v] of Object.entries(value)) {
      if (used.has(k)) continue;
      if (k === "body" && v && typeof v === "object") { blocks(v, [...path, k], title, out); continue; }
      if (!Object.hasOwn(LABELS, k)) continue;
      if (scalar(v)) own.fields.push({ path: [...path, k], label: name(k) });
      else if (Array.isArray(v)) {
        const list = { title: [title, name(k)].filter(Boolean).join(" · "), fields: [], list: [...path, k] };
        v.forEach((x, i) => {
          if (scalar(x)) list.fields.push({ path: [...path, k, i], label: String(i + 1), short: true });
          else if (x && typeof x === "object") {
            const from = out.length;
            blocks(x, [...path, k, i], [title, `${name(k)} ${i + 1}`].filter(Boolean).join(" · "), out);
            out[from].item = { list: [...path, k], i };
          }
        });
        if (list.fields.length) out.push(list);
        else if (v.length) out.push({ title: "", fields: [], add: [...path, k] });
      } else if (v && typeof v === "object") blocks(v, [...path, k], [title, name(k)].filter(Boolean).join(" · "), out);
    }
    return out;
  }

  // draft(): the slide being edited. edit(path, value, first) returns false when the slide cannot be drawn with it.
  // resize(list, index, add) adds or removes an entry and returns its index, or -1.
  function mount(root, { draft, edit, resize, select, kinds, remove, seconds }) {
    const fields = [];   // { path, el }
    let last = {};       // the entry being written: { list, i }, and its column in a table: { cols, c }
    const same = (x, y) => x.join(".") === y.join(".");
    const entry = (list, i) => list.at(-1) === "cols"
      ? fields.find(f => same(f.path.slice(0, list.length - 1), list.slice(0, -1)) && ["head", "rows"].includes(f.path[list.length - 1]) && f.path.at(-1) === i)
      : fields.find(f => same(f.path.slice(0, list.length + 1), [...list, i]));
    function add1(list, i) {
      const at = resize(list, i, true);
      if (at >= 0) focus(entry(list, at));
    }
    function drop(list, i, back) {
      if (resize(list, i, false) < 0) return;
      if (back) return focus(entry(list, Math.max(0, i - 1)), true);
      root.querySelector(`[data-add="${list.join(".")}"]`)?.focus({ preventScroll: true });
    }
    function eraser(parent, list, i) {
      const info = slideRows.describe(draft(), list);
      const b = add(parent, "ds-btn sm ghost icon sp-drop", "", "button");
      b.type = "button";
      b.innerHTML = DSUI.icon.x;
      b.title = tr(list.at(-1) === "cols" ? "{0}列目を消す" : "{0}番目を消す", { 0: i + 1 });
      b.setAttribute("aria-label", b.title);
      b.disabled = !info || !slideRows.canRemove(info, i);
      b.onclick = () => drop(list, i);
      return b;
    }
    function adder(parent, list) {
      const info = slideRows.describe(draft(), list);
      if (!info) return;
      const b = add(parent, "ds-btn sm sp-add", "", "button");
      b.type = "button";
      b.innerHTML = DSUI.icon.plus + "<span></span>";
      b.lastChild.textContent = tr(info.key === "cols" ? "列を追加" : ["rows", "categories"].includes(info.key) ? "行を追加" : "項目を追加");
      b.dataset.add = list.join(".");
      b.disabled = !slideRows.canAdd(info);
      b.title = b.disabled ? tr("この形で並べられるのは {0} 件までです", { 0: info.max }) : tr(info.key === "cols" ? "入力していた列の右に足します。空のままの列は保存しません。" : "入力していた行の下に足します。空のままの行は保存しません。");
      b.onclick = () => {
        const at = last.list && same(last.list, list) ? last.i : last.cols && same(last.cols, list) ? last.c : null;
        add1(list, at == null ? undefined : at + 1);
      };
    }
    function input(path, label, { cls = "", list, i, cols, c } = {}) {
      const value = read(draft(), path), numeric = typeof value === "number";
      const ball = /^H[0-4]$/.test(value);
      const el = document.createElement(ball ? "select" : numeric ? "input" : "textarea");
      if (ball) el.innerHTML = BALLS.map((x, i) => `<option value="H${i}">${x}</option>`).join("");
      else if (numeric) Object.assign(el, { type: "number", step: "any", required: true });
      else el.rows = 1;
      el.className = ("ds-input " + cls).trim();
      el.dataset.path = path.join(".");
      el.setAttribute("aria-label", label);
      let first = true;
      el.onfocus = () => { first = true; last = { list, i, cols, c }; select(path); };
      // A plain list works like a text editor: Enter starts the next entry, Backspace in an empty one removes it.
      if (list && path.length === list.length + 1 && list.at(-1) !== "categories") el.onkeydown = e => {
        if (e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey) return;
        const info = slideRows.describe(draft(), list);
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          if (!e.repeat && slideRows.canAdd(info)) add1(list, i + 1);
        } else if (e.key === "Backspace" && !el.value && slideRows.canRemove(info, i)) {
          e.preventDefault();
          if (!e.repeat) drop(list, i, true);
        }
      };
      const commit = () => {
        if (numeric && !el.checkValidity()) return;
        const next = numeric ? Number(el.value) : el.value;
        if (next === read(draft(), path)) return;
        if (edit(path, next, first)) first = false;
        else el.value = read(draft(), path) ?? "";
      };
      el[ball ? "onchange" : "oninput"] = e => { if (!e.isComposing) commit(); };
      el.oncompositionend = commit;
      el.onblur = () => { el.value = read(draft(), path) ?? ""; };   // an empty number returns to the drawn one
      fields.push({ path, el });
      return el;
    }
    const add = (parent, cls, text, tag = "div") => {
      const el = document.createElement(tag);
      el.className = cls;
      if (text) el.textContent = text;
      parent.append(el);
      return el;
    };
    function row(parent, path, label, options = {}) {
      const el = add(parent, "sp-field" + (options.short ? " short" : ""), "", "label");
      add(el, "", label, "span");
      el.append(input(path, options.name || label, options));
      return el;
    }
    const section = title => {
      const el = add(root, "sp-section", "", "section");
      if (title) add(el, "sp-title", title, "h3");
      return el;
    };

    let time, shape, drawn = "";
    const structure = () => JSON.stringify([draft().kind, draft().body, draft().takeaway, draft().source],
      (k, v) => typeof v === "string" ? "" : typeof v === "number" ? 0 : v);
    function build() {
      const s = draft(), active = root.contains(document.activeElement) && document.activeElement.dataset.path;
      const boxes = [root, root.closest(".sc-editor")].filter(Boolean).map(el => [el, el.scrollTop]);
      drawn = structure();
      fields.length = 0;
      last = {};
      root.replaceChildren();
      const head = section("");
      const kind = add(head, "sp-field sp-kind", "", "label");
      add(kind, "", tr("形"), "span");
      shape = add(kind, "ds-input", "", "select");
      const choices = kinds();
      shape.innerHTML = choices.map(([value, label]) => `<option value="${esc(value)}">${esc(label)}</option>`).join("");
      shape.disabled = choices.length < 2;
      shape.title = shape.disabled ? tr("ほかの形にするときは、チャットで AI に頼んでください") : "";
      shape.onchange = () => { if (!edit(["kind"], shape.value, true)) sync(); };
      row(head, ["message"], tr("見出し（言いたいこと）"));
      row(head, ["title"], tr("小見出し"));
      const list = blocks(s.body || {}, ["body"], "");
      if (Array.isArray(s.takeaway)) {
        const lines = { title: tr("要点"), fields: [], list: ["takeaway"] };
        s.takeaway.forEach((x, i) => {
          if (scalar(x)) lines.fields.push({ path: ["takeaway", i], label: String(i + 1), short: true });
          else if (x) blocks(x, ["takeaway", i], `${tr("要点")} ${i + 1}`, list);
        });
        list.push(lines);
      } else if (s.takeaway && typeof s.takeaway === "object") blocks(s.takeaway, ["takeaway"], tr("要点"), list);
      for (const b of list) {
        if (b.grid) {
          const el = section(b.title || tr("データ"));
          const table = add(el, "sp-grid");
          const cols = Math.max(...b.grid.map(r => r.length)), open = !!slideRows.describe(s, b.list);
          table.classList.toggle("open", open);
          table.style.setProperty("--cols", cols);
          const wide = b.cols && slideRows.describe(s, b.cols);
          if (wide) {
            for (let c = 0; c < cols; c++) eraser(table, b.cols, c).classList.add("col");
            add(table, "");
          }
          b.grid.forEach((cells, r) => {
            const i = r - b.head;
            for (let c = 0; c < cols; c++) {
              const path = cells[c];
              if (path && scalar(read(s, path))) table.append(input(path, tr("{0}行 {1}列", { 0: r + 1, 1: c + 1 }), { ...(i < 0 ? {} : { list: b.list, i }), ...(wide ? { cols: b.cols, c } : {}) }));
              else add(table, "");
            }
            if (open) i < 0 ? add(table, "") : eraser(table, b.list, i);
          });
          const tools = add(el, "sp-tools");
          adder(tools, b.list);
          if (wide) adder(tools, b.cols);
        } else if (b.fields.length) {
          const el = section(b.title);
          if (b.item && slideRows.describe(s, b.item.list)) {
            el.firstChild.classList.add("sp-item");
            eraser(el.firstChild, b.item.list, b.item.i);
          }
          for (const f of b.fields) {
            const i = b.list ? f.path.at(-1) : b.item?.i, open = b.list && slideRows.describe(s, b.list);
            const line = open ? add(el, "sp-line") : el;
            row(line, f.path, f.label, { short: f.short, name: [b.title, f.label].filter(Boolean).join(" · "), list: b.list || b.item?.list, i });
            if (open) eraser(line, b.list, i);
          }
          if (b.list) adder(el, b.list);
        } else if (b.add && slideRows.describe(s, b.add)) adder(section(""), b.add);
      }
      if (typeof s.takeaway === "string") row(section(""), ["takeaway"], tr("要点"));
      if (typeof s.source === "string") row(section(""), ["source"], tr("出典"));

      const talk = section("");
      row(talk, ["notes"], tr("話す内容"), { cls: "sp-notes" });
      time = add(talk, "sp-time");

      const foot = section("");
      foot.classList.add("sp-foot");
      const erase = add(foot, "ds-btn sm danger", tr("このページを消す"), "button");
      erase.type = "button";
      erase.onclick = () => {
        if (erase.dataset.sure) return remove();
        erase.dataset.sure = "1";
        erase.textContent = tr("もう一度押すと消えます");
      };
      erase.onblur = () => { delete erase.dataset.sure; erase.textContent = tr("このページを消す"); };
      for (const [el, top] of boxes) el.scrollTop = top;
      if (active) fields.find(f => f.path.join(".") === active)?.el.focus({ preventScroll: true });
    }

    function sync() {
      if (structure() !== drawn) build();   // an entry was added or removed, also by undo
      for (const { path, el } of fields) {
        const value = String(read(draft(), path) ?? "");
        if (el !== document.activeElement && el.value !== value) el.value = value;
      }
      shape.value = draft().kind;
      const n = seconds(draft().notes || "");
      time.textContent = n ? tr("約 {0}", { 0: n }) : "";
    }
    const find = (obj, key) => fields.find(f => String(f.path.at(-1)) === String(key) && read(draft(), f.path.slice(0, -1)) === obj);
    function focus(f, end = f?.path[0] === "notes") {
      if (!f) return false;
      f.el.focus();
      f.el.scrollIntoView({ block: "nearest" });
      // A script is continued at its end; selecting it all would let the next key erase it.
      if (end && f.el.type === "textarea") f.el.setSelectionRange(f.el.value.length, f.el.value.length);
      else f.el.select?.();
      return true;
    }
    sync();
    return {
      sync,
      // Mark the field of the text selected on the slide.
      mark(obj, key) {
        const hit = obj && find(obj, key);
        for (const f of fields) f.el.classList.toggle("sp-on", f === hit);
        if (hit && !root.contains(document.activeElement)) hit.el.scrollIntoView({ block: "nearest" });
      },
      // Where a text of the slide is kept in the record, e.g. "body.items.1.text".
      path: (obj, key) => find(obj, key)?.path.join("."),
      focus: path => focus(fields.find(f => f.path.join(".") === path)),
      // A label made from a number ("1,240", "62%"), or a text used more than once: go to its source.
      source(text) {
        const same = fields.filter(f => read(draft(), f.path) === text);
        const number = Number(String(text).replace(/−/g, "-").replace(/[^\d.-]/g, "") || NaN);
        const equal = fields.filter(f => read(draft(), f.path) === number);
        return focus(same[0] || (equal.length === 1 ? equal[0] : null));
      },
    };
  }
  return { mount };
})();
