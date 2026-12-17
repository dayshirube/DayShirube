// Add and remove entries of the lists inside a slide: bullets, cards, table rows and columns, chart categories.
// A table has no list of its columns; the path of the table with "cols" at the end stands for them.
// Positions that other settings point at (the highlighted bar, the row in colour) move along with them.
window.slideRows = (() => {
  "use strict";
  const at = (slide, path) => path.reduce((x, k) => x?.[k], slide);
  const MAX = { stats: 4, cards: 6, flow: 6, closing: 5 };   // the renderer draws no more than these

  const isTable = x => Array.isArray(x?.rows) && x.rows.length > 0 && x.rows.every(Array.isArray);
  const lines = table => [...(Array.isArray(table.head) ? [table.head] : []), ...table.rows];
  const widest = table => isTable(table) ? lines(table).reduce((x, y) => y.length > x.length ? y : x) : null;

  // What a path points at: its exhibit, the kind of it, and how many entries it may have.
  function describe(slide, path) {
    const key = path.at(-1), owner = at(slide, path.slice(0, -1));
    const list = key === "cols" ? widest(owner) : owner?.[key];
    if (!Array.isArray(list) || !list.length) return null;
    const panel = path[1] === "panels" ? at(slide, path.slice(0, 3)) : null;
    const kind = panel ? panel.kind : slide.kind;
    const top = owner === (panel ? panel.body : slide.body);
    const info = { list, owner, key, min: 1, max: Infinity, first: 0, last: list.length };
    if (key === "cols") info.min = 2;
    else if (key === "categories") {
      info.min = 2;
      // The outer bars of a waterfall are its totals, so entries go between them.
      if (owner.type === "waterfall" && !owner.totals) Object.assign(info, { min: 3, first: 1, last: list.length - 1 });
    } else if (key === "rows") {
      if (!isTable(owner)) return null;
    } else if (key === "items" || key === "steps") {
      if (kind === "matrix" || kind === "timeline") return null;   // placed by coordinates, not listed in the panel
      if (top) info.max = kind === "stats" && panel ? 3 : MAX[kind] || Infinity;
      if (top && kind === "summary" && owner.focus) Object.assign(info, { min: 2, max: 3 });
    } else if (key !== "takeaway" || path.length !== 1) return null;
    return info;
  }
  const canAdd = info => info.list.length < info.max;
  const canRemove = (info, i) => info.list.length > info.min && i >= info.first && i < info.last;

  // A new entry has the same fields as its neighbour, all empty.
  function blank(x) {
    if (Array.isArray(x)) return x.map(v => /^H[0-4]$/.test(v) ? "H0" : "");
    if (!x || typeof x !== "object") return "";
    const out = {};
    for (const [k, v] of Object.entries(x)) {
      if (k === "icon") out[k] = v;   // icons come on every entry or on none
      else if (k === "items" && Array.isArray(v)) out[k] = [""];
      else if (typeof v === "string" && k !== "image" && k !== "good") out[k] = "";
    }
    return out;
  }
  const empty = x => x == null || x === "" || x === "H0" || (typeof x === "string" && !x.trim())
    || (typeof x === "object" && Object.entries(x).every(([k, v]) => k === "icon" || empty(v)));

  // Follow an index through an insertion (step 1) or a removal (step -1). null: it pointed at the removed entry.
  const follow = (n, i, step) => typeof n !== "number" ? n : step > 0 ? n + (n >= i) : n === i ? null : n - (n > i);
  function shift(info, i, step) {
    const { owner, key } = info, to = n => follow(n, i, step);
    const put = (obj, k, v) => { if (v == null) delete obj[k]; else obj[k] = v; };
    if (key === "rows" && owner.highlight && typeof owner.highlight.row === "number") {
      put(owner.highlight, "row", to(owner.highlight.row));
      if (!Object.keys(owner.highlight).length) delete owner.highlight;
    }
    if (key === "cols" && owner.highlight?.col != null) {
      const { col } = owner.highlight;   // a number, or the heading of the column
      put(owner.highlight, "col", step < 0 && typeof col === "string" && col === owner.head?.[i] ? null : to(col));
      if (!Object.keys(owner.highlight).length) delete owner.highlight;
    }
    if (key === "items" && typeof owner.current === "number") put(owner, "current", to(owner.current));
    if (key !== "categories") return;
    // In a line chart the highlight names a series.
    if (owner.highlight != null && owner.type !== "line") {
      const left = [owner.highlight].flat().map(to).filter(x => x != null);
      put(owner, "highlight", Array.isArray(owner.highlight) ? left.length ? left : null : left[0]);
    }
    if (Array.isArray(owner.totals)) owner.totals = owner.totals.map(to).filter(x => x != null);
    if (Array.isArray(owner.marks)) owner.marks = owner.marks.map(m => ({ ...m, at: to(m.at) })).filter(m => m.at != null);
    if (owner.delta) {
      const from = to(owner.delta.from), end = to(owner.delta.to);
      if (from == null || end == null) delete owner.delta;
      else Object.assign(owner.delta, { from, to: end });
    }
  }
  function insertColumn(table, i) {
    const width = widest(table).length, near = i > 1 || width < 2 ? i - 1 : 1;   // not the column of row names
    for (const line of lines(table)) {
      while (line.length < width) line.push("");
      line.splice(i, 0, blank([line[Math.max(0, near)]])[0]);
    }
    if (Array.isArray(table.widths) && table.widths.length >= i) table.widths.splice(i, 0, table.widths[Math.max(0, near)] ?? 1);
    if (Array.isArray(table.align) && table.align.length >= i) table.align.splice(i, 0, "");   // chosen from the contents
  }
  function removeColumn(table, i) {
    for (const line of [...lines(table), table.widths, table.align]) if (Array.isArray(line)) line.splice(i, 1);
  }
  const columns = owner => [owner.values, ...(owner.series || []).map(x => x.values)].filter(Array.isArray);

  // Both return the index that was used, or -1 when the list cannot change that way.
  function insert(slide, path, i) {
    const info = describe(slide, path);
    if (!info || !canAdd(info)) return -1;
    i = Math.max(info.first, Math.min(i ?? info.last, info.last));
    shift(info, i, 1);
    if (info.key === "cols") { insertColumn(info.owner, i); return i; }
    if (info.key === "categories") for (const values of columns(info.owner)) values.splice(i, 0, 0);
    info.list.splice(i, 0, info.key === "categories" ? "" : blank(info.list[Math.max(0, i - 1)]));
    return i;
  }
  function remove(slide, path, i) {
    const info = describe(slide, path);
    if (!info || !canRemove(info, i)) return -1;
    shift(info, i, -1);
    if (info.key === "cols") { removeColumn(info.owner, i); return i; }
    if (info.key === "categories") for (const values of columns(info.owner)) values.splice(i, 1);
    info.list.splice(i, 1);
    return i;
  }
  // Entries that were added and never filled in would print as a lone bullet or an empty line.
  function tidy(slide, path) {
    for (let i = (describe(slide, path)?.list.length || 0) - 1; i >= 0; i--) {
      const { list, owner, key } = describe(slide, path);
      if (key === "cols") { if (lines(owner).every(x => empty(x[i]))) remove(slide, path, i); }
      else if (empty(list[i]) && (key !== "categories" || columns(owner).every(v => !v[i]))) remove(slide, path, i);
    }
  }

  // Moved and coloured elements are stored by their order on the slide ("text-7"). Pair the elements before and
  // after the change, so that each edit stays on the element it was made for.
  function carry(edits, before, after) {
    const sign = n => n.type + "|" + (n.runs ? n.runs.map(r => r.text).join("\n") : [n.o.fill?.color, n.o.line?.color].join());
    const a = [...before.values()], b = [...after.values()], x = a.map(sign), y = b.map(sign);
    const len = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
      len[i][j] = x[i - 1] === y[j - 1] ? len[i - 1][j - 1] + 1 : Math.max(len[i - 1][j], len[i][j - 1]);
    const pairs = new Map();
    // What changed in place between two pairs (a text box that gained a line) is the same element.
    const gap = (i0, i1, j0, j1) => {
      for (const type of new Set(a.slice(i0, i1).map(n => n.type))) {
        const from = a.slice(i0, i1).filter(n => n.type === type), to = b.slice(j0, j1).filter(n => n.type === type);
        if (from.length === to.length) from.forEach((n, k) => pairs.set(n.key, to[k].key));
      }
    };
    let i = a.length, j = b.length, endA = i, endB = j;
    while (i && j) {
      if (x[i - 1] === y[j - 1]) {
        gap(i, endA, j, endB);
        pairs.set(a[--i].key, b[--j].key);
        endA = i; endB = j;
      } else if (len[i - 1][j] >= len[i][j - 1]) i--;
      else j--;
    }
    gap(0, endA, 0, endB);
    return Object.fromEntries(Object.entries(edits).filter(([key]) => pairs.has(key)).map(([key, v]) => [pairs.get(key), v]));
  }

  return { describe, canAdd, canRemove, insert, remove, tidy, carry };
})();
