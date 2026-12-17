// Interactive slide surface. Never insert record text or record styles as HTML.
window.slideCanvas = (() => {
  "use strict";
  const { t: tr, esc } = DSUI;
  const W = 13.333, H = 7.5;
  const clamp = (v, min, max) => Math.max(min, Math.min(v, max));
  const hex = (v, fallback = "273345") => /^[a-f\d]{6}$/i.test(v) ? "#" + v : "#" + fallback;
  const pt = v => (v / (W * 72) * 100) + "cqw";
  const elem = (parent, cls, tag = "div") => {
    const el = document.createElement(tag);
    el.className = cls;
    parent.append(el);
    return el;
  };
  const shapes = Object.fromEntries(["rect", "roundRect", "ellipse", "line", "diamond", "chevron", "custGeom"].map(t => [t, t]));
  const adapter = { ShapeType: shapes, ChartType: { line: "line", bar: "bar" } };
  const align = { left: "flex-start", top: "flex-start", center: "center", middle: "center", right: "flex-end", bottom: "flex-end" };
  const colors = o => o.color || o.fill?.color || o.line?.color;
  function position(el, o) {
    Object.assign(el.style, { left: o.x / W * 100 + "%", top: o.y / H * 100 + "%",
      width: o.w / W * 100 + "%", height: o.h / H * 100 + "%" });
  }

  let guides = true;
  const PAUSE = 800;   // how long the hands rest before a change is stored
  const uid = () => Math.random().toString(36).slice(2);
  function units(nodes) {
    return [...new Set(nodes.map(n => n.unit))];
  }
  function indexGroups(nodes) {
    const groups = new Map();
    for (const n of nodes.values()) {
      if (!n.group) { n.unit = { o: n.o, members: [n] }; continue; }
      if (!groups.has(n.group)) groups.set(n.group, { members: [] });
      n.unit = groups.get(n.group);
      n.unit.members.push(n);
    }
    for (const unit of groups.values()) {
      unit.o = bounds(unit.members);
      // Match the stacking order of PowerPoint groups.
      const anchor = unit.members.at(-1).el;
      for (const n of unit.members.slice(0, -1)) anchor.before(n.el);
    }
  }

  function surface(deck, slide, brand, url) {
    const stage = document.createElement("div");
    stage.className = "sc-page";
    const nodes = new Map();
    const index = deck.slides.findIndex(x => x.id === slide.id);
    const { draw, C } = slideLayout(deck, brand, "Meiryo UI", adapter, { shrunk() {} });
    const media = {
      image: file => /^(media|brands)\//.test(file || "") ? { file, w: 16, h: 9 } : null,
      icon: name => name,
    };
    function capture(node) {
      const { type, o, value, key } = node;
      if (![o.x, o.y, o.w, o.h].every(Number.isFinite)) return;
      const el = elem(stage, "sc-object sc-" + type);
      position(el, o);
      node.el = el;
      if (key) {
        el.dataset.object = key;
        nodes.set(key, node);
      } else el.style.pointerEvents = "none";
      // The cover veil should not block the photo below it. Alt-click and Tab
      // still reach the veil to adjust its color or geometry.
      if (slide.kind === "section" && slide.body?.image && type === "rect" && o.fill?.transparency) {
        el.style.pointerEvents = "none";
      }
      if (type === "picture") {
        const img = elem(elem(el, "sc-picture-window"), "sc-picture-content", "img");
        slideCrop.position(img, o);
        img.alt = "";
        img.src = url(value);
      } else if (type === "text") {
        el.style.justifyContent = align[o.valign] || "flex-start";
        el.style.textAlign = o.align || "left";
        node.runs = Array.isArray(value) ? value : [{ text: value }];
        let row;
        node.runs.forEach((run, i) => {
          const fmt = { ...o, ...run.options };
          if (!row) row = elem(el, "sc-row");
          const span = elem(row, "sc-run", "span");
          span.textContent = run.text;
          span.dataset.run = i;
          span.style.color = hex(fmt.color);
          span.style.fontSize = pt(fmt.fontSize || 16);
          span.style.fontWeight = fmt.bold ? "700" : "400";
          if (fmt.bullet) span.classList.add("sc-bullet");
          if (fmt.breakLine) {
            row.style.marginBottom = pt(fmt.paraSpaceAfter || 0);
            row = null;
          }
        });
      } else if (type === "line") {
        const line = elem(el, "sc-segment");
        const angle = Math.atan2(o.h, o.w);
        Object.assign(line.style, { background: hex(o.line?.color), height: pt(o.line?.width || 1),
          width: Math.hypot(o.w, o.h) / W * 100 + "cqw", transform: "rotate(" + (o.flipV ? -angle : angle) + "rad)" });
        if (o.flipV) line.style.top = "100%";
      } else {
        const fill = elem(el, "sc-fill");
        if (o.fill?.type !== "none") fill.style.background = hex(o.fill?.color, "FFFFFF");
        fill.style.opacity = 1 - (o.fill?.transparency || 0) / 100;
        if (o.line?.color && o.line.type !== "none") fill.style.border = pt(o.line.width || 0.7) + " solid " + hex(o.line.color);
        if (o.points) fill.style.clipPath = "polygon(" + o.points.filter(p => !p.close)
          .map(p => (p.x / o.w * 100) + "% " + (p.y / o.h * 100) + "%").join(",") + ")";
      }
    }
    draw({
      capture,
      set background(bg) { stage.style.backgroundColor = hex(bg.color, "FFFFFF"); },
      addImage(o) {
        if (!o.path) {
          const icon = elem(stage, "sc-symbol");
          position(icon, o);
          icon.textContent = "•";
          return;
        }
        const img = elem(stage, "sc-photo", "img");
        img.src = url(o.path);
        img.alt = "";
        position(img, { ...o, ...o.sizing });
      },
    }, slide, index, media);
    indexGroups(nodes);
    return { stage, nodes, C };
  }

  // Only bind a run to a unique source field. Never write a generated label into
  // an unrelated field, or replace chart formulas with presentation strings.
  function textField(s, node, i) {
    if (node.extra) return [node.extra, "text"];
    if (node.source) return [s, node.source];
    const text = node.runs[i]?.text;
    if (typeof text !== "string" || !text || node.o.hyperlink || node.o.y >= 6.85) return;
    const hits = [];
    const walk = (obj, field) => {
      if (!obj || typeof obj !== "object") return;
      for (const [k, v] of Object.entries(obj)) {
        const name = Array.isArray(obj) ? field : k;
        if (v === text && /^(title|message|subtitle|head|text|by|caption|contact|label|detail|name|root|items|sub|takeaway|rows|quadrants|presenter|date|value|note)$/.test(name)) hits.push([obj, k]);
        else if (v && typeof v === "object") walk(v, name);
      }
    };
    walk(s.body);
    if (s.message === text) hits.push([s, "message"]);
    if (s.title === text) hits.push([s, "title"]);
    if (s.takeaway === text) hits.push([s, "takeaway"]);
    else walk(s.takeaway, "takeaway");
    if (hits.length === 1) return hits[0];
  }

  // All geometry is in slide inches. Keep the group rigid at the slide edges.
  function bounds(items) {
    const x = Math.min(...items.map(n => n.o.x)), y = Math.min(...items.map(n => n.o.y));
    return { x, y, w: Math.max(...items.map(n => n.o.x + n.o.w)) - x,
      h: Math.max(...items.map(n => n.o.y + n.o.h)) - y };
  }
  function translate(items, dx, dy) {
    const b = bounds(items);
    dx = clamp(dx, -b.x, W - b.x - b.w);
    dy = clamp(dy, -b.y, H - b.y - b.h);
    return items.map(n => [n, { x: n.o.x + dx, y: n.o.y + dy }]);
  }

  // Find the nearest edge or center in screen pixels, independently per axis.
  function snap(board, moving, others, dx, dy, rect) {
    const box = bounds(moving);
    function axis(key, size, limit, pixels, delta) {
      const marks = o => [o[key], o[key] + o[size] / 2, o[key] + o[size]];
      const targets = [limit / 2, 0, limit, ...others.flatMap(u => marks(u.o))];
      let best = limit * 4 / pixels, hit, adjustment = 0;
      for (const start of marks(box)) {
        for (const target of targets) {
          const diff = target - start - delta, pos = box[key] + delta + diff;
          if (Math.abs(diff) >= best || pos < -1e-8 || pos + box[size] > limit + 1e-8) continue;
          best = Math.abs(diff);
          hit = target;
          adjustment = diff;
        }
      }
      if (hit != null) {
        const line = elem(board, "sc-guide sc-guide-" + key);
        line.style[key === "x" ? "left" : "top"] = hit / limit * 100 + "%";
      }
      return delta + adjustment;
    }
    return [axis("x", "w", W, rect.width, dx), axis("y", "h", H, rect.height, dy)];
  }

  const arrangements = [
    ["left", "左揃え", "x", 0], ["center", "左右中央", "x", .5], ["right", "右揃え", "x", 1],
    ["top", "上揃え", "y", 0], ["middle", "上下中央", "y", .5], ["bottom", "下揃え", "y", 1],
    ["horizontal", "左右に等間隔", "x"], ["vertical", "上下に等間隔", "y"],
  ];
  function arrange(items, slide, axis, fraction) {
    const size = axis === "x" ? "w" : "h";
    const frame = slide ? { x: 0, y: 0, w: W, h: H } : bounds(items);
    if (fraction != null) {
      return items.map(n => [n, { [axis]: frame[axis] + (frame[size] - n.o[size]) * fraction }]);
    }
    // Equal gaps between edges, not centers. Slide mode includes both margins.
    const remaining = frame[size] - items.reduce((sum, n) => sum + n.o[size], 0);
    if (remaining < -1e-8) return null;
    const gap = Math.max(0, remaining) / (items.length + (slide ? 1 : -1));
    let pos = frame[axis] + (slide ? gap : 0);
    return [...items].sort((a, b) => a.o[axis] - b.o[axis]).map(n => {
      const patch = { [axis]: pos };
      pos += n.o[size] + gap;
      return [n, patch];
    });
  }
  function arrangeButton([name, label, axis, fraction]) {
    const icon = fraction == null ? '<path d="M2 3v18M22 3v18"/><rect x="6" y="5" width="4" height="14"/><rect x="14" y="7" width="4" height="10"/>' :
      `<path d="M${2 + 20 * fraction} 2v20"/><rect x="${2 + 4 * fraction}" y="5" width="16" height="5"/><rect x="${2 + 10 * fraction}" y="14" width="10" height="5"/>`;
    return `<button type="button" data-arrange="${name}"><svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20">
      <g transform="rotate(${axis === "y" ? 90 : 0} 12 12)">${icon}</g></svg>${esc(tr(label))}</button>`;
  }

  // Kinds that can show the same contents: every text of the body drawn now is drawn there too.
  function kindsFor(deck, slide, brand, names) {
    const texts = kind => {
      const { nodes } = surface(deck, { ...slide, kind, canvas: undefined }, brand, () => "data:,");
      return new Set([...nodes.values()].flatMap(n => n.runs?.map(run => run.text) || []));
    };
    const own = new Set();
    JSON.stringify(slide.body || {}, (k, v) => { if (typeof v === "string") own.add(v); return v; });
    let now;
    try { now = [...texts(slide.kind)].filter(text => text && own.has(text)); }
    catch { return [[slide.kind, names[slide.kind] || slide.kind]]; }
    return Object.entries(names).filter(([kind]) => {
      if (kind === slide.kind) return true;
      try { const drawn = texts(kind); return now.every(text => drawn.has(text)); } catch { return false; }
    });
  }

  // options: { save(slide), remove(), kinds: { kind: label }, seconds(text), focus: "notes" | "prev" | "next", note,
  //   page: { label, prev, next }, go(step, { focus, note }), closed() }
  // What the editor owns of a page. Comments and the rest of the record stay with the screen.
  const FIELDS = ["kind", "title", "message", "takeaway", "source", "body", "canvas", "notes"];
  const ICONS = {
    text: "M5 7V5h14v2M12 5v14M9 19h6", rect: "M4 6h16v12H4z", ellipse: "M21 12a9 7 0 1 1-18 0 9 7 0 1 1 18 0",
    rightArrow: "M4 12h15m-6-6 6 6-6 6", paste: "M9 4h6v3H9zM15 5h3v15H6V5h3",
    multi: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M9 9h6v6H9z", guides: "M3 4v16M21 4v16M8 9h8v6H8z",
    undo: "M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3", redo: "m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3",
    ask: "M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z",
    bold: "M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z", write: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4",
    crop: "M6 2v16h16M2 6h16v16", align: "M4 3v18M8 7h12M8 12h7M8 17h10",
    group: "M3 3h4v4H3zM17 3h4v4h-4zM3 17h4v4H3zM17 17h4v4h-4zM7 5h10M7 19h10M5 7v10M19 7v10", ungroup: "M3 3h9v9H3zM15 12h6v9h-9v-6",
    copy: "M9 9h11v11H9zM5 15H4V4h11v1", duplicate: "M9 9h11v11H9zM5 15H4V4h11v1M14.5 12v5M12 14.5h5",
    reset: "M4 4v6h6M4.6 10A8 8 0 1 1 4 14", back: "M4 4h10v10H4zM18 10h2v10H10v-2", front: "M10 10h10v10H10zM14 6V4H4v10h2",
    remove: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  };
  const svg = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;

  // The editor is a part of the screen, not a dialog: the page list and the chat stay usable beside it.
  // noticed() is called when the selection changes. save(fields, base) stores the fields and returns the stored page. go(target, state) opens another page.
  function open(host, deck, original, brand, url, { save, remove, kinds, seconds, focus, page, go, closed, ask, noticed: told = () => {} }) {
    const dlg = document.createElement("section");
    dlg.className = "sc-editor";
    const btn = (act, label, style = "") => `<button type="button" class="ds-btn sm ${style}" data-sc="${act}">${esc(tr(label))}</button>`;
    const tool = (act, label, icon = act) => `<button type="button" class="ds-btn sm ghost sc-tool" data-sc="${act}" aria-label="${esc(tr(label))}" title="${esc(tr(label))}">${svg(icon)}<span>${esc(tr(label))}</span></button>`;
    const turn = (act, label, icon) => `<button type="button" class="ds-btn sm ghost icon" data-sc="${act}" aria-label="${tr(label)}" title="${tr(label)} (${act === "prev" ? "PageUp" : "PageDown"})">${DSUI.icon[icon]}</button>`;
    dlg.setAttribute("aria-label", tr("スライドを編集"));
    dlg.innerHTML = `<div class="sc-tools sc-top">
        <span class="sc-turn">${turn("prev", "前のスライド", "left")}<span data-sc-page></span>${turn("next", "次のスライド", "right")}</span>
        <span class="sc-sep"></span>
        <span class="sc-set">${tool("text", "文字")}${tool("rect", "四角形")}${tool("ellipse", "楕円")}${tool("rightArrow", "矢印")}${tool("paste", "貼り付け")}</span>
        <span class="sc-sep"></span>
        <span class="sc-set">${tool("multi", "複数選択")}${tool("guides", "ガイド線")}</span>
        <span class="ds-spacer"></span>
        <span class="sc-set sc-end">${tool("undo", "元に戻す")}${tool("redo", "やり直す")}<span class="sc-state"></span>${btn("close", "閉じる")}</span></div>
      <div class="sc-main">
        <div class="sc-view">
          <div class="sc-space"><div class="sc-board" tabindex="0"></div></div>
          <div class="sc-tools sc-format" role="group" aria-label="${tr("選んだ要素")}">
            ${tool("ask", "AI に頼む")}
            <input type="color" aria-label="${tr("色")}" title="${tr("色")}">
            <label title="${tr("文字サイズ")}"><input class="ds-input" type="number" min="6" max="144" aria-label="${tr("文字サイズ")}"> pt</label>
            ${tool("bold", "太字")}${tool("write", "文字を編集")}${tool("crop", "トリミング")}${tool("align", "整列")}
            ${tool("group", "グループ化")}${tool("ungroup", "グループ解除")}${tool("copy", "コピー")}${tool("duplicate", "複製")}
            ${tool("reset", "配置を戻す")}${tool("layer", "背面へ", "back")}${tool("remove", "削除")}
          </div>
          <div class="sc-hint" role="status"></div>
        </div>
        <aside class="sc-panel" data-chat-dock aria-label="${tr("スライドの中身")}"></aside>
      </div>
      <div class="sc-align" hidden role="group" aria-label="${tr("整列")}">
        <div class="sc-scope">${btn("objects","選択した要素")}${btn("slide","スライド全体")}</div>
        <div class="sc-grid">${arrangements.slice(0, 6).map(arrangeButton).join("")}</div>
        <div class="sc-gaps">${arrangements.slice(6).map(arrangeButton).join("")}</div>
      </div>`;
    const $ = selector => dlg.querySelector(selector);
    const control = name => $(`[data-sc="${name}"]`);
    const board = $(".sc-board"), color = $("input[type=color]"), size = $("input[type=number]"), hint = $(".sc-hint");
    const menu = $(".sc-align"), view = $(".sc-view"), strip = $(".sc-format");
    const rename = (name, label, icon) => {
      const b = control(name);
      b.title = b.ariaLabel = tr(label);
      b.lastChild.textContent = tr(label);
      if (icon) b.firstChild.outerHTML = svg(icon);
    };
    const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";
    for (const [cmd, key] of Object.entries({ group: "G", ungroup: "Shift+G", copy: "C", paste: "V", duplicate: "D" })) {
      control(cmd).title = control(cmd).ariaLabel + " (" + modifier + key + ")";
    }
    control("guides").setAttribute("aria-pressed", String(guides));
    control("copy").title += " · " + tr("文字はテキスト、図形や画像を含む選択はPNGでコピーします。");
    control("paste").title += " · " + tr("外部アプリの文字や画像も貼り付けられます。");
    control("undo").title = tr("元に戻す") + " (" + modifier + "Z)";
    control("redo").title = tr("やり直す") + " (" + modifier + "Shift+Z)";
    control("guides").title = tr("端や中央に近づくと位置を合わせます。ドラッグ中にAltを押すと一時停止します。");
    let selected = [], multi = false, slide = false;
    const keys = () => selected.map(n => n.key);
    const drafts = new Map(), clip = window.slideClipboard;
    const part = (x, fields = FIELDS) => JSON.stringify(fields.map(k => x[k]));
    // initial: the page as it is stored. later: an update that arrived while the hands were busy.
    let initial = structuredClone(original), later = null, alive = true;
    let s = structuredClone(initial), current, selection, typing, drag, panel, busy = false, saving = false, timer, field = "";
    const state = $(".sc-state");
    const past = [], future = [];
    const snapshot = () => ({ slide: structuredClone(s), keys: keys() });
    const changed = () => part(s) !== part(initial);
    const remember = () => {
      past.push(snapshot());
      if (past.length > 80) past.shift();
      future.length = 0;
    };
    const canvas = () => {
      if (s.canvas?.kind !== s.kind) s.canvas = { kind: s.kind, edits: {}, added: [] };
      return s.canvas;
    };
    const patch = n => n.extra || (canvas().edits[n.key] ||= {});
    const change = fn => { remember(); fn(); paint(); };
    const format = attrs => change(() => selected.forEach(n => Object.assign(patch(n), attrs)));
    function apply(deltas) {
      const edits = deltas.filter(([n, attrs]) => Object.keys(attrs).some(k => Math.abs(n.o[k] - attrs[k]) > 1e-8));
      if (edits.length) change(() => edits.forEach(([n, attrs]) => Object.assign(patch(n), attrs)));
      else paint();
    }
    const help = tr("Shift＋クリックか余白のドラッグで複数選択。ダブルクリックで文字を編集、右下の丸でサイズ変更。Alt＋クリックで重なった要素を選べます。");
    function scope(useSlide) {
      slide = useSlide;
      const count = units(selected).length;
      control("objects").disabled = count < 2;
      control("objects").setAttribute("aria-pressed", String(!slide));
      control("slide").setAttribute("aria-pressed", String(slide));
      for (const b of menu.querySelectorAll(".sc-gaps button")) b.disabled = count < (slide ? 2 : 3);
    }
    function showMenu(show) {
      menu.hidden = !show;
      control("align").setAttribute("aria-expanded", String(show));
      if (!show) return;
      const a = control("align").getBoundingClientRect(), box = dlg.getBoundingClientRect();
      const below = a.bottom - box.top + 5, above = a.top - box.top - menu.offsetHeight - 5;
      menu.style.left = clamp(a.left - box.left, 5, dlg.clientWidth - menu.offsetWidth - 5) + "px";
      menu.style.top = (box.top + below + menu.offsetHeight > innerHeight && above > 0 ? above : below) + "px";
      menu.querySelector("[data-arrange]").focus();
    }
    function dismissMenu(e) {
      if (!menu.hidden && !e.target.closest(".sc-align,[data-sc=align]")) showMenu(false);
    }
    // The tools of the selection sit just outside the slide, on the side nearer to it, so they never cover its contents.
    function place() {
      strip.classList.toggle("off", !selected.length || !!drag?.active || !!typing);
      const v = view.getBoundingClientRect(), b = board.getBoundingClientRect(), h = strip.offsetHeight;
      const r = selected.map(n => n.el.getBoundingClientRect());
      if (!r.length || !v.width) return;
      const top = Math.min(...r.map(x => x.top)), bottom = Math.max(...r.map(x => x.bottom));
      const mid = (Math.min(...r.map(x => x.left)) + Math.max(...r.map(x => x.right))) / 2;
      const room = hint.getBoundingClientRect().top - b.bottom;
      const under = (top + bottom) / 2 > (b.top + b.bottom) / 2 && room >= h + 12;
      strip.style.left = clamp(mid - v.left - strip.offsetWidth / 2, 8, Math.max(8, v.width - strip.offsetWidth - 8)) + "px";
      strip.style.top = (under ? b.bottom - v.top + 8 : Math.max(4, b.top - v.top - h - 8)) + "px";
    }
    function select(items) {
      const parts = units(Array.isArray(items) ? items : items ? [items] : []);
      const nodes = parts.flatMap(u => u.members);
      const changedSet = nodes.length !== selected.length || nodes.some((n, i) => n.key !== selected[i].key);
      for (const n of selected) n.el.classList.remove("sc-selected");
      $(".sc-handle")?.remove();
      selected = nodes;
      selection = nodes.at(-1);
      const node = selection;
      for (const n of nodes) n.el.classList.add("sc-selected");
      if (nodes.length === 1) elem(node.el, "sc-handle");
      board.querySelectorAll(".sc-group").forEach(el => el.remove());
      for (const unit of parts) if (unit.members.length > 1) position(elem(board, "sc-group"), unit.o);
      control("group").disabled = parts.length < 2;
      control("ungroup").disabled = parts.length === nodes.length;
      control("copy").disabled = control("duplicate").disabled = !node;
      const text = node && nodes.every(n => n.type === "text");
      const font = node?.runs?.[0]?.options || {};
      color.disabled = !node || nodes.some(n => n.type === "picture");
      color.value = hex(font.color || (node && colors(node.o)));
      size.disabled = control("bold").disabled = !text;
      control("write").disabled = !text || nodes.length !== 1;
      control("crop").disabled = nodes.length !== 1 || node.type !== "picture";
      size.value = text ? Math.round(font.fontSize || node.o.fontSize || 16) : "";
      control("bold").setAttribute("aria-pressed", String(!!text && nodes.every(n => n.runs?.[0]?.options?.bold ?? n.o.bold)));
      control("layer").disabled = control("remove").disabled = !node || !nodes.every(n => n.extra);
      const behind = !!node && nodes.every(n => n.extra?.behind);
      rename("layer", behind ? "前面へ" : "背面へ", behind ? "front" : "back");
      control("reset").disabled = nodes.some(n => n.extra) ||
        !nodes.some(n => Object.keys(s.canvas?.edits?.[n.key] || {}).some(k => k !== "group"));
      control("undo").disabled = !past.length;
      control("redo").disabled = !future.length;
      control("multi").setAttribute("aria-pressed", String(multi));
      control("align").disabled = !node;
      scope(changedSet || parts.length < 2 ? parts.length === 1 : slide);
      panel?.mark(...(nodes.length === 1 && node.type === "text" && textField(s, node, 0) || []));
      hint.textContent = parts.length !== nodes.length ? tr("グループを選択中。まとめて移動・整列できます。個別に編集するときはグループを解除します。") :
        node?.type === "picture" ? tr("ドラッグで写真を移動。ダブルクリックでトリミング。") :
        nodes.length > 1 ? nodes.length + tr("件選択中。ドラッグか矢印キーでまとめて移動。3件以上で等間隔に配置できます。") :
        multi ? tr("要素をクリックして選択に追加・解除。余白をドラッグして囲むこともできます。") : help;
      place();
      told();
    }
    function paint(ids = keys()) {
      current = surface(deck, s, brand, file => drafts.get(file) || url(file));
      board.replaceChildren(current.stage);
      select(ids.map(k => current.nodes.get(k)).filter(Boolean));
      panel?.sync();
      soon();
    }
    // One visit to a field of the panel is one undo step. What cannot be drawn is put back.
    function edit(path, value, first) {
      const before = structuredClone(s), key = path.at(-1);
      if (first) remember();
      path.slice(0, -1).reduce((x, k) => x[k], s)[key] = value;
      if (key === "kind" && path.length === 1) s.canvas = { kind: value, edits: {}, added: before.canvas?.added || [] };
      else if (path[0] !== "notes") canvas();   // the preview follows the edited contents
      try { paint(); return true; }
      catch {
        s = before;
        if (first) past.pop();
        paint();
        hint.textContent = tr("この内容ではスライドを描けないため、元に戻しました。");
        return false;
      }
    }
    // Change the number of entries in a list, and keep the edits made on the canvas on their elements.
    function alter(slide, change) {
      const plain = x => surface(deck, { ...x, canvas: undefined }, brand, () => "data:,").nodes;
      const edits = slide.canvas?.kind === slide.kind && Object.keys(slide.canvas.edits || {}).length ? slide.canvas.edits : null;
      const before = edits && plain(slide), at = change(slide);
      if (edits) slide.canvas.edits = slideRows.carry(edits, before, plain(slide));
      return at;
    }
    const grown = new Map();   // lists that gained or lost an entry here
    function resize(path, i, add) {
      const before = structuredClone(s);
      remember();
      try {
        const at = alter(s, x => slideRows[add ? "insert" : "remove"](x, path, i));
        if (at < 0) throw new Error("The list cannot change");
        grown.set(path.join("."), path);
        canvas();
        paint([]);
        hint.textContent = add ? "" : tr("消しました。「元に戻す」で戻せます。");
        return at;
      } catch {
        s = before;
        past.pop();
        paint();
        hint.textContent = tr("この内容ではスライドを描けないため、元に戻しました。");
        return -1;
      }
    }
    // Entries left empty are not saved.
    function tidied() {
      const out = structuredClone(s);
      try { if (grown.size && changed()) alter(out, x => { for (const path of grown.values()) slideRows.tidy(x, path); }); }
      catch { return structuredClone(s); }
      return out;
    }
    function selectField(path) {
      const obj = path.slice(0, -1).reduce((x, k) => x?.[k], s), key = String(path.at(-1));
      const node = [...current.nodes.values()].find(n => n.type === "text" && !n.extra && n.runs.some((_, i) => {
        const hit = textField(s, n, i);
        return hit && hit[0] === obj && String(hit[1]) === key;
      }));
      select(node || []);
    }
    function write(index = 0) {
      if (selected.length !== 1 || selection.type !== "text" || typing) return;
      const field = textField(s, selection, index);
      if (!field) {
        hint.textContent = panel.source(selection.runs[index]?.text)
          ? tr("この文字の元の項目です。直すとスライドに反映されます。") : tr("自動で付く文字です。右の欄で元の項目を直してください。");
        return;
      }
      const [obj, key] = field;
      const box = elem(board, "sc-input", "textarea");
      const { o } = selection;
      const w = Math.min(W, Math.max(o.w, 3)), h = Math.min(H, Math.max(o.h, 1));
      position(box, { x: Math.min(o.x, W - w), y: Math.min(o.y, H - h), w, h });
      box.value = obj[key] || "";
      box.setAttribute("aria-label", tr("文字を編集"));
      box.style.fontSize = "max(15px," + pt(Number(size.value)) + ")";
      box.style.fontWeight = o.bold ? "bold" : "normal";
      box.maxLength = 3000;
      typing = box;
      place();
      const end = commit => {
        if (!typing) return;
        typing = null;
        box.remove();
        place();
        if (commit && box.value.trim() && box.value !== obj[key]) change(() => {
          obj[key] = box.value;
          if (selection.extra) delete obj.runs;
          canvas();
        });
        settle();
      };
      box.onblur = () => end(true);
      box.onkeydown = e => {
        if (e.isComposing) return;
        if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey)) {
          e.stopPropagation(); e.preventDefault(); end(e.key !== "Escape"); board.focus();
        }
      };
      box.focus(); box.select();
    }
    function group(join) {
      const id = join ? uid() : null;
      change(() => {
        for (const node of selected) {
          if (join) patch(node).group = id;
          else if (node.group) {
            const attrs = patch(node);
            delete attrs.group;
            if (!node.extra && !Object.keys(attrs).length) delete canvas().edits[node.key];
          }
        }
      });
      scope(join);
      board.focus();
    }
    function selectedNodes() {
      const set = new Set(selected);
      return [...current.nodes.values()].filter(n => set.has(n)).sort((a, b) =>
        a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
    }
    function offerLocal(message) {
      hint.textContent = message;
      if (!clip.hasLocal()) return;
      const local = elem(hint, "ds-btn sm", "button");
      local.textContent = tr("アプリ内のコピーを貼る");
      local.onclick = () => receive({ internal: true });
    }
    async function receive(data) {
      if (busy || drag || typing) return;
      busy = true;
      try {
        if (!data) {
          try { data = await clip.read(); }
          catch {
            offerLocal(tr("読み取れませんでした。スライド上で ⌘V または Ctrl＋V を押してください。"));
            return;
          }
        }
        if (alive) await clip.insert(data, drafts, paste, current.C.ink);
      } catch (error) {
        hint.textContent = error.name === "Error" ? error.message : tr("貼り付けられる文字や画像がありません。");
      } finally { busy = false; }
    }
    function onPaste(e) {
      if (!alive || !e.clipboardData || typing || !dlg.contains(document.activeElement) ||
          document.activeElement.closest("input,textarea,[contenteditable=true]")) return;
      e.preventDefault();
      e.stopPropagation();
      receive(clip.fromEvent(e.clipboardData));
    }
    function paste(items, step) {
      if (!alive) return;
      const groupIds = new Map();
      const copies = structuredClone(items);
      const wrappers = copies.map(o => ({ o }));
      const b = bounds(wrappers);
      const offset = (start, span, limit) => {
        const d = .2 * step;
        return start + span + d <= limit ? d : start >= d ? -d : 0;
      };
      const moves = translate(wrappers, offset(b.x, b.w, W), offset(b.y, b.h, H));
      remember();
      for (const [{ o }, pos] of moves) {
        if (o.group) {
          if (!groupIds.has(o.group)) groupIds.set(o.group, uid());
          o.group = groupIds.get(o.group);
        }
        Object.assign(o, pos, { id: uid() });
        canvas().added.push(o);
      }
      paint(copies.map(item => "extra-" + item.id));
      board.focus();
    }
    function add(type) {
      const text = type === "text", n = s.canvas?.added?.length || 0;
      const item = { type, id: uid(), x: 4.8 + n % 6 * 0.22, y: 3 + n % 6 * 0.22,
        w: text ? 4 : 2.45, h: text ? 0.66 : 1.32, color: text ? current.C.ink : current.C.accent };
      if (text) Object.assign(item, { text: tr("テキスト"), fontSize: 22 });
      remember();
      canvas().added.push(item);
      paint(["extra-" + item.id]);
      if (text) write();
      else board.focus();
    }
    function clearGuides() {
      board.querySelectorAll(".sc-guide").forEach(el => el.remove());
    }
    function cancelDrag() {
      if (!drag) return;
      const { id, before } = drag;
      drag = null;
      if (board.hasPointerCapture(id)) board.releasePointerCapture(id);
      paint(before);
    }
    board.onpointerdown = e => {
      if (busy || e.button !== 0 || typing || drag) return;
      let node = current.nodes.get(e.target.closest("[data-object]")?.dataset.object);
      if (e.altKey) {
        const hits = [...current.nodes.values()].reverse().filter(item => {
          const b = item.el.getBoundingClientRect();
          return e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom;
        });
        if (hits.length) node = hits[(hits.indexOf(selection) + 1) % hits.length];
      }
      const resize = e.target.classList.contains("sc-handle");
      const extend = !resize && (multi || e.shiftKey || e.ctrlKey || e.metaKey);
      const before = keys();
      e.preventDefault();
      board.focus({ preventScroll: true });
      // Defer deselection until release so a touch can drag the selection.
      const toggleOff = node && extend && selected.includes(node);
      if (node && !selected.includes(node)) select(extend ? [...selected, node] : node);
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, resize, rect: board.getBoundingClientRect(),
        node, extend, toggleOff, before, base: extend ? selected : [],
        others: units([...current.nodes.values()].filter(n => !selected.includes(n))) };
    };
    board.onpointermove = e => {
      if (!drag || drag.id !== e.pointerId) return;
      const r = drag.rect, dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.active) {
        if (Math.hypot(dx, dy) < 3) return;
        drag.active = true;
        board.setPointerCapture(e.pointerId);
        place();
      }
      if (!drag.node) {
        const x = (drag.x - r.left) * W / r.width, y = (drag.y - r.top) * H / r.height;
        const x2 = clamp(x + dx * W / r.width, 0, W), y2 = clamp(y + dy * H / r.height, 0, H);
        const box = { x: Math.min(x, x2), y: Math.min(y, y2), w: Math.abs(x - x2), h: Math.abs(y - y2) };
        position(drag.frame ||= elem(board, "sc-marquee"), box);
        const hits = [...current.nodes.values()].filter(({ o }) =>
          o.x >= box.x && o.x + o.w <= box.x + box.w && o.y >= box.y && o.y + o.h <= box.y + box.h);
        const enclosed = units(hits).filter(u => u.members.every(n => hits.includes(n)));
        const next = [...new Set([...drag.base, ...enclosed.flatMap(u => u.members)])];
        if (next.length !== selected.length || next.some((n, i) => n !== selected[i])) select(next);
        return;
      }
      const { o } = drag.node;
      clearGuides();
      let mx = dx * W / r.width, my = dy * H / r.height;
      if (!drag.resize && guides && !e.altKey) [mx, my] = snap(board, selected, drag.others, mx, my, r);
      drag.deltas = drag.resize ? [[drag.node, {
        w: clamp(o.w + dx * W / r.width, 0.08, W - o.x),
        h: clamp(o.h + dy * H / r.height, 0.08, H - o.y),
      }]] : translate(selected, mx, my);
      if (!drag.resize) {
        const [first, moved] = drag.deltas[0];
        for (const el of board.querySelectorAll(".sc-group")) {
          el.style.translate = ((moved.x - first.o.x) * r.width / W) + "px " + ((moved.y - first.o.y) * r.height / H) + "px";
        }
      }
      for (const [n, attrs] of drag.deltas) position(n.el, { ...n.o, ...attrs });
    };
    board.onpointerup = e => {
      if (drag?.id !== e.pointerId) return;
      const { deltas, frame, extend, toggleOff, node } = drag;
      drag = null;
      clearGuides();
      if (deltas) apply(deltas);
      else if (frame) frame.remove();
      else if (toggleOff) select(selected.filter(n => n.unit !== node.unit));
      else if (!extend || !node) select(node);
      place();
      settle();
    };
    board.onpointercancel = board.onlostpointercapture = e => {
      if (drag?.id === e.pointerId && (e.type === "pointercancel" || e.target === board)) cancelDrag();
    };
    // Before crossing the threshold the browser still owns the pointer (double-click).
    board.onpointerleave = e => { if (!drag?.active && drag?.id === e.pointerId) cancelDrag(); };
    async function cropPhoto() {
      if (control("crop").disabled) return;
      const node = selection, img = node.el.querySelector("img");
      try { await img.decode(); }
      catch { hint.textContent = tr("写真を読み込めませんでした。"); return; }
      if (alive && !busy && selection === node && !document.querySelector(".sc-crop-dialog")) {
        slideCrop.open(img, node.o, attrs => change(() => Object.assign(patch(node), attrs)), board);
      }
    }
    board.ondblclick = e => {
      if (!multi && !e.shiftKey && !e.ctrlKey && !e.metaKey && selection?.type === "picture") return cropPhoto();
      if (!multi && !e.shiftKey && !e.ctrlKey && !e.metaKey) write(Number(e.target.dataset.run || 0));
    };
    color.onchange = () => format({ color: color.value.slice(1).toUpperCase() });
    size.onchange = () => {
      if (size.value && size.checkValidity()) format({ fontSize: Number(size.value) });
      else select(selected);
    };
    function history(from, to) {
      if (!from.length) return;
      to.push(snapshot());
      const state = from.pop();
      s = state.slide;
      paint(state.keys);
    }
    // Closing stores first. Only when that fails does the button offer to leave without the change.
    function close() { return dlg.dataset.discard ? end() : finish(); }
    function escape() {
      if (drag) cancelDrag();
      else if (!menu.hidden) { showMenu(false); control("align").focus(); }
      else if (multi || selected.length) { multi = false; select([]); board.focus(); }
      else close();
    }
    const unsaved = () => changed() && part(tidied()) !== part(initial);
    function report(text, failed = false) {
      state.textContent = text;
      state.classList.toggle("failed", failed);
    }
    // Every change is stored by itself, a moment after the last one.
    function soon() {
      clearTimeout(timer);
      delete dlg.dataset.discard;
      control("close").textContent = tr("閉じる");
      if (!alive || !unsaved()) { if (!saving) report(state.dataset.used ? tr("保存済み") : tr("自動保存")); return; }
      state.dataset.used = "1";
      if (untitled()) return report(tr("見出しを書くと保存します"), true);
      report(tr("保存中…"));
      timer = setTimeout(() => commit().catch(error => { if (alive) hint.textContent = error.message; }), PAUSE);
    }
    const untitled = () => ![s.message, s.title].some(x => String(x || "").trim());
    // Store the changes and go on editing. Editing is not held up meanwhile. Returns whether there was something to store.
    async function commit() {
      while ((busy || saving) && alive) await new Promise(next => setTimeout(next, 40));
      if (!alive) return false;
      clearTimeout(timer);
      const result = tidied();
      if (part(result) === part(initial)) return false;
      if (untitled()) throw new Error(tr("見出しか小見出しを書いてください"));
      const before = structuredClone(s), base = initial;
      let failed = true;
      saving = true;
      try {
        const sent = await clip.savePictures(result, drafts), stored = await save(sent, base);
        failed = false;
        if (!alive) return true;
        initial = structuredClone(stored);
        // Pasted pictures now have a file. The draft may have changed in the meantime, so go by the id.
        for (const o of sent.canvas?.added || []) {
          const own = s.canvas?.added?.find(x => x.id === o.id);
          if (own && drafts.has(own.image)) own.image = o.image;
        }
        // Take over what the AI changed next to it. Entries left empty stay here until the page is closed.
        const news = FIELDS.filter(k => part(initial, [k]) !== part(sent, [k]) && part(s, [k]) === part(before, [k]));
        if (news.length) {
          remember();
          for (const k of news) take(s, initial, k);
          if (!drag && !typing) paint();
        }
      } finally {
        saving = false;
        if (alive) {
          settle();
          if (failed) report(tr("保存できていません"), true);
          else soon();
        }
      }
      return true;
    }
    const take = (to, from, k) => { if (Object.hasOwn(from, k)) to[k] = structuredClone(from[k]); else delete to[k]; };
    // The stored page changed elsewhere, usually because the AI was asked to. Undo brings back what was here.
    function sync(latest) {
      if (!alive || part(latest) === part(initial)) return;
      if (busy || saving || drag || typing) { later = latest; return; }
      const base = initial, next = structuredClone(s), whole = latest.kind !== base.kind;
      for (const k of FIELDS) if (part(latest, [k]) !== part(base, [k]) || (whole && ["body", "canvas"].includes(k))) take(next, latest, k);
      const clash = FIELDS.some(k => part(latest, [k]) !== part(base, [k]) && part(s, [k]) !== part(base, [k]) && part(s, [k]) !== part(latest, [k]));
      const old = s, seen = part(next) !== part(s);
      if (seen) remember();
      s = next;
      initial = structuredClone(latest);
      try { paint(); }
      catch (error) { s = old; throw error; }
      if (seen) hint.textContent = clash ? tr("同じ所が外でも直されたため、新しいほうを表示しています。「元に戻す」で自分の変更に戻せます。")
        : tr("AI の直しを反映しました。「元に戻す」で前の内容に戻せます。");
    }
    function settle() {
      if (!later || busy || saving || drag || typing) return;
      const latest = later;
      later = null;
      sync(latest);
    }
    let leaving = false;
    // Store, then close or open another page ("prev", "next" or the id of a page).
    async function finish(target = null, keyboard = false) {
      if (busy || leaving) return;
      leaving = dlg.inert = true;
      try { while (await commit()); }   // again for what was written while it was being stored
      catch (error) {
        hint.textContent = error.message;
        if (!target) {
          dlg.dataset.discard = "1";
          control("close").textContent = tr("保存せずに閉じる");
        }
        return;
      } finally { leaving = dlg.inert = false; }
      if (!alive) return;
      if (!target) return end();
      release();
      // Keep writing in the same field, so a script can be filled in page after page.
      go(target, { focus: keyboard === "list" ? "list" : keyboard ? target : field });
    }
    function release() {
      if (!alive) return;
      alive = false;
      clearTimeout(timer);
      document.querySelector(".sc-crop-dialog")?.close();
      document.removeEventListener("paste", onPaste, true);
      document.removeEventListener("pointerdown", pressed, true);
      document.removeEventListener("click", outside);
      document.removeEventListener("focusin", dismissMenu);
      window.removeEventListener("beforeunload", unload);
      sizes.disconnect();
      dlg.remove();
    }
    function end() { if (alive) { release(); closed(); } }
    const unload = e => { if (unsaved()) e.preventDefault(); };
    // A click on the bare screen around the editor closes it. The page list, the chat and the menus are not "around": only
    // what contains the editor is. A drag that merely ends out there, or a click that ends something else first, does not count.
    let around = false;
    function pressed(e) {
      around = e.button === 0 && menu.hidden && !typing && e.target.contains(dlg) && e.target !== dlg;
      dismissMenu(e);
    }
    function outside(e) {
      if (around && e.target.contains(dlg) && e.target !== dlg && !document.querySelector("dialog[open]")) finish();
      around = false;
    }
    // A click beside the slide lets go of the selection.
    view.addEventListener("pointerdown", e => {
      if (e.target.matches(".sc-space, .sc-hint") && !busy && !typing && selected.length) { select([]); board.focus({ preventScroll: true }); }
    });
    dlg.addEventListener("focusin", e => {
      if (e.target.closest(".sc-panel")) field = (e.target.dataset.path || "").replace(/^body\..*/, "");   // contents differ from page to page
      else if (e.target === board) field = "";
    });
    dlg.onclick = async e => {
      const action = e.target.closest("[data-sc]")?.dataset.sc;
      if (busy || drag) return;
      const command = e.target.closest("[data-arrange]")?.dataset.arrange;
      if (command) {
        const [, , axis, fraction] = arrangements.find(a => a[0] === command);
        const deltas = arrange(units(selected), slide, axis, fraction);
        showMenu(false);
        board.focus();
        if (deltas) apply(deltas.flatMap(([unit, pos]) => unit.members.map(n =>
          [n, { [axis]: Math.max(0, n.o[axis] + (pos[axis] - unit.o[axis])) }])));
        else hint.textContent = tr("余白が足りません。要素を小さくするか、配置する範囲を広げてください。");
        return;
      }
      if (!action) return;
      if (action === "align") return showMenu(menu.hidden);
      if (action === "objects" || action === "slide") return scope(action === "slide");
      showMenu(false);
      if (action === "group" || action === "ungroup") return group(action === "group");
      if (action === "guides") {
        guides = !guides;
        control(action).setAttribute("aria-pressed", String(guides));
        board.focus();
        return;
      }
      if (action === "copy") {
        board.focus();
        try {
          await clip.copy(selectedNodes(), drafts);
          hint.textContent = tr("コピーしました。別のスライドや外部アプリに貼り付けられます。");
        } catch {
          offerLocal(tr("外部にコピーできなかったので、この画面内だけで使えます。"));
        }
        return;
      }
      if (action === "paste") return receive();
      if (action === "duplicate") return paste(selectedNodes().map(window.slideObjects.copy), 1);
      if (action === "multi") { multi = !multi; select(selected); board.focus(); return; }
      if (action === "close") return close();
      if (action === "ask") return ask();
      if (action === "prev" || action === "next") return finish(action, e.detail === 0);
      if (action === "undo") return history(past, future);
      if (action === "redo") return history(future, past);
      if (action === "bold") return format({ bold: control("bold").getAttribute("aria-pressed") !== "true" });
      if (action === "write") return write();
      if (action === "crop") return cropPhoto();
      if (action === "reset") return change(() => {
        for (const n of selected) {
          if (n.group) canvas().edits[n.key] = { group: n.group };
          else delete canvas().edits[n.key];
        }
      });
      if (action === "layer") return format({ behind: !selected.every(n => n.extra.behind) });
      if (action === "remove") return change(() => {
        const removed = new Set(selected.map(n => n.extra));
        canvas().added = canvas().added.filter(x => !removed.has(x));
      });
      add(action);
    };
    dlg.onkeydown = e => {
      // The app has one-key shortcuts, and the page list moves with the arrows. Neither is meant here.
      if (!e.metaKey && !e.ctrlKey && !e.altKey) e.stopPropagation();
      if (busy || e.isComposing) return;
      if (e.key === "Escape" && e.target.closest(".sc-panel")) { e.preventDefault(); board.focus(); return; }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {   // a habit: store now
        e.preventDefault(); e.stopPropagation();
        if (!e.repeat) commit().catch(error => { hint.textContent = error.message; });
        return;
      }
      if (e.target.closest("input,textarea,select")) return;
      if (e.key === "Escape") { e.preventDefault(); escape(); return; }
      if (drag) { e.preventDefault(); return; }
      if (e.key === "PageUp" || e.key === "PageDown") {
        e.preventDefault();
        const step = e.key === "PageUp" ? "prev" : "next";
        if (!e.repeat && page[step]) finish(step);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey) {
        const cmd = { g: e.shiftKey ? "ungroup" : "group", c: "copy", d: "duplicate" }[e.key.toLowerCase()];
        if (cmd) {
          e.preventDefault();
          e.stopPropagation();
          control(cmd).click();
          return;
        }
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
        e.preventDefault(); showMenu(false); select([...current.nodes.values()]); board.focus(); return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault(); e.stopPropagation(); control(e.shiftKey ? "redo" : "undo").click();
      }
      if (e.target !== board) return;
      if (e.key === "Tab" && current.nodes.size) {
        const list = units([...current.nodes.values()]).map(u => u.members.at(-1)), i = list.indexOf(selection);
        const next = i + (e.shiftKey ? -1 : 1);
        if (list[next]) { e.preventDefault(); select(list[next]); }
        return;
      }
      if (!selection) return;
      if (e.key === "Enter") return selection.type === "picture" ? cropPhoto() : write();
      if (["Backspace", "Delete"].includes(e.key)) { e.preventDefault(); return control("remove").click(); }
      const step = (e.shiftKey ? 10 : 1) / 72;
      const delta = { ArrowUp: [0, -step], ArrowDown: [0, step], ArrowLeft: [-step, 0], ArrowRight: [step, 0] }[e.key];
      if (delta) {
        e.preventDefault();
        apply(translate(selected, ...delta));
      }
    };
    async function erase() {
      if (busy) return;
      busy = true;
      dlg.inert = true;
      clearTimeout(timer);
      try { while (saving) await new Promise(next => setTimeout(next, 40)); await remove(); end(); }
      catch (error) { hint.textContent = error.message; }
      finally { busy = false; dlg.inert = false; }
    }
    function setPage(next) {
      page = next;
      $("[data-sc-page]").textContent = page.label;
      for (const act of ["prev", "next"]) control(act).disabled = !page[act];
    }
    // What is selected, in words the AI can look up in the record.
    const about = () => selected.map(n => {
      const hit = n.type === "text" && textField(s, n, 0);
      const text = (n.runs || []).map(x => x.text).join("").replace(/\s+/g, " ").trim();
      return { text: text.length > 40 ? text.slice(0, 39) + "…" : text,
        path: n.extra ? "canvas.added." + s.canvas.added.indexOf(n.extra) : [hit && panel.path(...hit), "canvas.edits." + n.key].filter(Boolean).join(" / ") };
    });
    setPage(page);
    paint();
    panel = slidePanel.mount($(".sc-panel"), { draft: () => s, edit, resize, select: selectField, seconds, remove: erase,
      kinds: () => kindsFor(deck, s, brand, kinds) });
    host.append(dlg);
    document.addEventListener("paste", onPaste, true);
    document.addEventListener("pointerdown", pressed, true);
    document.addEventListener("click", outside);
    document.addEventListener("focusin", dismissMenu);
    window.addEventListener("beforeunload", unload);
    const sizes = new ResizeObserver(place);
    sizes.observe(view);
    sizes.observe(board);
    place();
    const button = ["prev", "next"].includes(focus) && control(focus);
    if (button && !button.disabled) button.focus();
    else if (focus !== "list" && (!focus || !panel.focus(focus))) board.focus({ preventScroll: true });
    return { id: original.id, deck: deck.id, commit, sync, setPage, about, turn: id => finish(id, "list"), release };
  }

  return { open, preview: (...args) => surface(...args).stage.outerHTML };
})();
