// DayShirube diagram 0.1. Treat all label and step content as text.
"use strict";
(() => {
  // Keep vendor artwork intact. Generic services use a small, consistent outline set.
  const lineIcons = {
    browser: ["#407ff4", "M5 4h14q3 0 3 3v8q0 3-3 3H5q-3 0-3-3V7q0-3 3-3ZM2 9h20M12 18v4M8 22h8"],
    api: [
      "#009889",
      "M5 4h14q2 0 2 2v3q0 1-2 1H5q-2 0-2-1V6q0-2 2-2ZM5 14h14q2 0 2 1v3q0 2-2 2H5q-2 0-2-2v-3q0-1 2-1ZM7 7h.2M7 17h.2M12 7h5M12 17h5",
    ],
    database: [
      "#8a5cf6",
      "M3.5 5.5a8.5 3.5 0 1 0 17 0a8.5 3.5 0 1 0-17 0v13a8.5 3.5 0 0 0 17 0v-13M3.5 12a8.5 3.5 0 0 0 17 0",
    ],
    mail: ["#e68a08", "M5 4h14q3 0 3 3v10q0 3-3 3H5q-3 0-3-3V7q0-3 3-3ZM3 6l9 7 9-7"],
    card: ["#d17b0d", "M5 4h14q3 0 3 3v10q0 3-3 3H5q-3 0-3-3V7q0-3 3-3ZM2 10h20M6 15h4"],
  };
  const icons = DIAGRAM_ICONS,
    colors = ["#07857d", "#4777ad", "#7154ac", "#a85c20"],
    ns = "http://www.w3.org/2000/svg";
  const layouts = {
    auto: "自動配置",
    flow: "フロー",
    layers: "レイヤー",
    hub: "ハブ型",
    network: "ネットワーク型",
    isometric: "立体型",
    swimlane: "スイムレーン型",
    free: "自由配置",
  };
  // IDs may be written in any language: replies often use the visible word itself, such as `入口 -> 入力`.
  const ID = "\\p{L}[\\p{L}\\p{N}\\p{M}_・-]*";
  const centerRow = new RegExp(`^center +(${ID})$`, "u"),
    placeRow = new RegExp(`^place +(${ID}) +(\\d+) +(\\d+)$`, "u"),
    // Without a quoted name, an icon or a description is required so that a stray word is still reported.
    nodeRow = new RegExp(
      `^(?:(actor|case) +)?(${ID})(?: +"([^"]+)"|(?= +[@:] *\\S))(?: +@([a-z][a-z0-9.-]*))?(?: +: +(.+))?$`,
      "u",
    ),
    idOnly = new RegExp(`^${ID}$`, "u");
  let serial = 0;
  const metrics = document.createElement("canvas").getContext("2d");
  function measure(t, size) {
    metrics.font = "700 " + size + "px sans-serif";
    return metrics.measureText(t).width;
  }
  function shortLabel(t, w, size) {
    if (measure(t, size) <= w) return t;
    let out = "";
    for (const ch of t) {
      if (measure(out + ch + "…", size) > w) break;
      out += ch;
    }
    return out + "…";
  }
  // Build the union of edges once. Repeated traversals remain distinct steps.
  function parse(src) {
    const nodes = new Map(),
      edges = new Map(),
      groups = [],
      scenes = [],
      places = new Map(),
      taken = new Set(),
      defined = new Set(),
      warnings = [];
    let line = 0,
      title = "",
      layout = "auto",
      type = "system",
      center = null,
      scene = null;
    function fail(message, n = line) {
      throw Error(tr("{line}行目　{detail}", { line: n, detail: message }));
    }
    if (src.length > 32000) fail(tr("32,000文字以内にしてください"), 1);
    function addNode(id, name, role = "node", icon, detail) {
      if (["scene", "type", "layout", "title", "group", "actor", "case"].includes(id))
        fail(tr("予約語は ID に使えません"));
      if (nodes.has(id)) fail(tr("指定が重複しています") + "　" + id);
      if (nodes.size >= 40) fail(tr("部品は40個までです"));
      if (icon && !Object.hasOwn(icons, icon) && !Object.hasOwn(lineIcons, icon))
        warnings.push(tr("{line}行目　未登録のアイコン @{icon}", { line, icon }));
      nodes.set(id, { id, name, role, icon, detail, line });
    }
    function addEdge(a, op, b, label) {
      if (a === b) fail(tr("自分自身への接続は未対応です"));
      const key = [a, op, b].join(" ");
      if (!edges.has(key)) edges.set(key, { a, b, op, key, line, label });
      return key;
    }
    // Some saved replies use a JSON flow instead of diagram lines. Keep labels
    // as text, sharing the same limits, identity checks and reference validation.
    let direction;
    const jsonFlow = src.trimStart().startsWith("{");
    if (jsonFlow) {
      line = 1;
      const invalid = () => fail(tr("部品または接続を確認してください。例　web -> api"));
      const validId = (id) => typeof id === "string" && idOnly.test(id);
      let data;
      try {
        data = JSON.parse(src);
      } catch {
        invalid();
      }
      if (data.type !== "flow" || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) invalid();
      direction = data.direction ?? "LR";
      if (!["TB", "LR"].includes(direction)) invalid();
      layout = "flow";
      if (typeof data.title === "string") title = data.title;
      for (const n of data.nodes) {
        if (!validId(n?.id) || typeof n.label !== "string" || !n.label.trim()) invalid();
        addNode(n.id, n.label);
      }
      for (const e of data.edges) {
        if (!validId(e?.from) || !validId(e.to) || (e.label != null && typeof e.label !== "string")) invalid();
        addEdge(e.from, "->", e.to, e.label);
      }
    }
    for (const row of jsonFlow ? [] : src.split(/\r?\n/)) {
      line++;
      if (!row.trim() || row.trimStart().startsWith("#")) continue;
      if (row.includes("\t")) fail(tr("scene の手順だけを半角空白2つで字下げします"));
      const indent = row.startsWith(" ");
      if (indent && (!scene || !/^  [^ ]/.test(row))) fail(tr("scene の手順だけを半角空白2つで字下げします"));
      if (!indent) scene = null;
      let s = row.trim(),
        m;
      if (!indent) {
        if ((m = /^(title|layout|type) +(.+)$/.exec(s))) {
          const [, k, v] = m;
          if (defined.has(k)) fail(tr("指定が重複しています") + "　" + k);
          defined.add(k);
          if (k === "title") title = v;
          if (k === "layout") {
            layout = v;
            if (!Object.hasOwn(layouts, v)) fail("layout " + Object.keys(layouts).join(" / "));
          }
          if (k === "type") {
            type = v;
            if (!["system", "usecase"].includes(v)) fail("type system / usecase");
          }
          continue;
        }
        if ((m = centerRow.exec(s))) {
          if (center) fail(tr("指定が重複しています") + "　center");
          center = { id: m[1], line };
          continue;
        }
        if ((m = placeRow.exec(s))) {
          const id = m[1],
            point = { x: Number(m[2]), y: Number(m[3]), line };
          if (places.has(id)) fail(tr("指定が重複しています") + "　" + id);
          if (point.x < 100 || point.y < 70 || point.x > 10000 || point.y > 10000)
            fail("place " + id + " 100…10000 70…10000");
          for (const [other, q] of places)
            if (DiagramLayouts.overlap(point, q)) fail(tr("配置が重なっています") + "　" + other + " / " + id);
          places.set(id, point);
          continue;
        }
        if ((m = /^scene +(.+)$/.exec(s))) {
          if (scenes.some((v) => v.name === m[1])) fail(tr("指定が重複しています") + "　" + m[1]);
          scene = { name: m[1], steps: [], line };
          scenes.push(scene);
          continue;
        }
        if ((m = /^group +"([^"]+)" +(.+)$/.exec(s))) {
          if (groups.some((g) => g.name === m[1])) fail(tr("指定が重複しています") + "　" + m[1]);
          let ids = m[2].split(/ +/);
          for (let id of ids) {
            if (taken.has(id)) fail(tr("指定が重複しています") + "　" + id);
            taken.add(id);
          }
          groups.push({ name: m[1], ids, line });
          continue;
        }
        if ((m = nodeRow.exec(s))) {
          let [, role = "node", id, name = m[2], icon, detail] = m;
          addNode(id, name, role, icon, detail);
          continue;
        }
      }
      let bad = s.startsWith("! ");
      if (bad) {
        if (!indent) fail("scene → ! web -> api");
        s = s.slice(2);
      }
      let j = s.indexOf(" : "),
        note = "";
      if (j >= 0) {
        if (!indent) fail(tr("手順の説明は scene 内に書きます"));
        note = s.slice(j + 3);
        s = s.slice(0, j);
      }
      let parts = s.split(/ +(->|~>|\.\.>|--) +/);
      if (parts.length < 3 || parts.some((t, i) => i % 2 === 0 && !idOnly.test(t)))
        fail(tr("部品または接続を確認してください。例　web -> api"));
      if (parts.length > 3 && indent) fail(tr("1手順に矢印を1つだけ書きます"));
      for (let i = 0; i < parts.length - 2; i += 2) {
        let [a, op, b] = parts.slice(i, i + 3);
        if (op === "--" && indent) fail(tr("図の種類と部品の書き方を確認してください"));
        const key = addEdge(a, op, b);
        if (scene) scene.steps.push({ key, note, bad, line });
      }
    }
    if (!nodes.size) fail(tr("部品を1つ以上書きます"), 1);
    if (center && !nodes.has(center.id)) fail(tr("未定義の部品") + "　" + center.id, center.line);
    for (const [id, p] of places) if (!nodes.has(id)) fail(tr("未定義の部品") + "　" + id, p.line);
    if (type === "usecase" && (center || places.size || groups.length || layout !== "auto" || scenes.length))
      fail("type usecase → layout auto (actor / case)", 1);
    for (let n of nodes.values()) {
      if ((type === "usecase") === (n.role === "node") || (n.role === "case" && n.icon))
        fail(tr("図の種類と部品の書き方を確認してください"), n.line);
    }
    for (let g of groups) for (let id of g.ids) if (!nodes.has(id)) fail(tr("未定義の部品") + "　" + id, g.line);
    for (let e of edges.values()) {
      for (let id of [e.a, e.b]) if (!nodes.has(id)) fail(tr("未定義の部品") + "　" + id, e.line);
      if (
        type === "usecase"
          ? e.op !== "--" || nodes.get(e.a).role !== "actor" || nodes.get(e.b).role !== "case"
          : e.op === "--"
      )
        fail("actor -- case", e.line);
    }
    for (let s of scenes) if (!s.steps.length) fail(tr("手順がありません") + "　" + s.name, s.line);
    return {
      nodes,
      edges,
      groups,
      scenes,
      places,
      center: center?.id,
      title: title || tr("構成図"),
      type,
      layout,
      direction,
      warnings,
    };
  }
  function elem(p, t, attrs, text) {
    let e = document.createElementNS(ns, t);
    for (let k in attrs) e.setAttribute(k, attrs[k]);
    if (text !== undefined) e.textContent = text;
    p.append(e);
    return e;
  }
  function badge(g, key, icon) {
    const line = Object.hasOwn(lineIcons, key) ? lineIcons[key] : null;
    elem(g, "rect", {
      x: -21,
      y: -44,
      width: 42,
      height: 42,
      rx: 13,
      fill: line?.[0] || "#488bca",
      "fill-opacity": 0.1,
    });
    if (line) {
      elem(g, "path", {
        d: line[1],
        transform: "translate(-12 -35)",
        stroke: line[0],
        "stroke-width": 1.8,
        fill: "none",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      });
    } else {
      elem(g, "image", { x: -15, y: -38, width: 30, height: 30, href: icon[1], preserveAspectRatio: "xMidYMid meet" });
    }
  }
  // A group can span columns in flow mode. Never enclose unrelated services.
  function flowGroups(svg, groups, pos) {
    for (const group of groups) {
      const points = group.ids.map((id) => pos.get(id));
      const xs = points.map((p) => p.x),
        ys = points.map((p) => p.y);
      const left = Math.min(...xs),
        top = Math.min(...ys),
        right = Math.max(...xs),
        bottom = Math.max(...ys);
      const mixed = [...pos].some(
        ([id, p]) => !group.ids.includes(id) && p.x >= left && p.x <= right && p.y > top - 136 && p.y < bottom + 112,
      );
      if (mixed) continue;
      const single = points.length === 1;
      if (!single)
        elem(svg, "rect", {
          x: left - 104,
          y: top - 94,
          width: right - left + 208,
          height: bottom - top + 166,
          rx: 23,
          fill: "#00a492",
          "fill-opacity": 0.035,
          stroke: "#91d7d3",
          "stroke-dasharray": "5 5",
        });
      elem(
        svg,
        "text",
        {
          class: single ? "dg-single" : "dg-group",
          x: left - 83,
          y: top - 71,
          fill: single ? "#61748c" : "#078779",
          "font-size": 12,
          "font-weight": 700,
          "letter-spacing": 1.5,
        },
        shortLabel(group.name, 145, 14),
      );
    }
  }
  // Work along the direction of travel, so a branch looks the same in either orientation.
  function connector(a, b, vertical, fork) {
    const point = (u, v) => (vertical ? [v, u] : [u, v]);
    const [x, y] = point(a.x, a.y),
      [u, v] = point(b.x, b.y);
    const direction = Math.sign(u - x),
      half = vertical ? 56 : 88;
    const start = x + direction * half,
      end = u - direction * (half + 4);
    const mid = (x + u) / 2;
    const radius = Math.min(14, Math.abs(y - v) / 2, Math.max(0, Math.abs(end - mid) - 9));
    const dx = direction * radius,
      dy = Math.sign(v - y) * radius;
    let d = `M${point(start, y)}`;
    if (y !== v) {
      d += fork ? ` L${point(mid, y)}` : ` L${point(mid - dx, y)} Q${point(mid, y)} ${point(mid, y + dy)}`;
      d += ` L${point(mid, v - dy)} Q${point(mid, v)} ${point(mid + dx, v)}`;
    }
    return d + ` L${point(end, v)}`;
  }
  function draw(model, canvas, inspect, compact = false) {
    const marker = "dsdg" + ++serial + "-";
    const paths = new Map(),
      items = new Map();

    const { nodes, edges, type, groups, layout } = model,
      all = [...nodes.keys()],
      uc = type === "usecase",
      layers = !uc && (layout === "layers" || (layout === "auto" && groups.length)),
      iso = layout === "isometric";
    let rows = [];
    if (uc) {
      rows = ["actor", "case"].map((role) => ({ ids: all.filter((id) => nodes.get(id).role === role) }));
    } else if (layers && groups.length) {
      rows = groups.slice();
      let other = all.filter((id) => !groups.some((g) => g.ids.includes(id)));
      if (other.length) rows.push({ name: tr("その他"), ids: other });
    } else {
      // Isolated nodes are usually waiting for the next edge. In a draft flow
      // reserve sequential slots without inventing connections or moving the log.
      const pending = new Set();
      if (model.draft && (layout === "flow" || layout === "auto") && !groups.length) {
        const linked = new Set([...edges.values()].flatMap(e => [e.a, e.b]));
        for (const id of all) if (!linked.has(id)) pending.add(id);
      }
      let left = new Set(all.filter(id => !pending.has(id)));
      while (left.size) {
        let ids = [...left].filter((id) => ![...edges.values()].some((e) => e.b === id && left.has(e.a)));
        if (!ids.length) ids = [[...left][0]];
        ids.forEach((id) => left.delete(id));
        rows.push({ ids, name: String(rows.length + 1).padStart(2, "0") });
      }
      for (const id of pending) rows.push({ ids: [id] });
    }
    const plan = DiagramLayouts.arrange(model, rows);
    const pos = plan?.pos || new Map();
    const groupedFlow = !plan && !uc && !layers && groups.length > 0;
    const margin = uc ? 11 : groupedFlow ? 29 : 12;
    const count = Math.max(...rows.map((r) => r.ids.length)),
      stacked =
        (layout === "flow" && model.direction === "TB") ||
        (!plan && compact && !uc && !layers && rows.length > 1 && count <= 2),
      pitch = uc ? 148 : layers ? 164 : 174,
      column = uc ? 232 : 248,
      W = plan?.width ??
        (stacked ? Math.max(432, count * 216) : (layers ? count : rows.length) * column + (layers ? 130 : 2 * margin)),
      H = plan?.height ?? (layers || stacked ? rows.length : count) * pitch + (groupedFlow ? 62 : 26);
    canvas.replaceChildren();
    const svg = elem(canvas, "svg", { viewBox: "0 0 " + W + " " + H, role: "group", "aria-label": model.title });
    // The shell styles inline SVGs as toolbar icons, including their text.
    svg.style.stroke = "none";
    svg.style.strokeWidth = "1";
    svg.style.width = "100%";
    svg.style.display = "block";
    svg.setAttribute("font-family", "sans-serif");
    const maxWidth = stacked && model.direction === "TB" ? Math.round(W * 0.85) : Math.round(W * 1.32);
    svg.style.maxWidth = maxWidth + "px";
    svg.style.margin = "auto";
    let defs = elem(svg, "defs", {});
    const strokes = ["#0ba5a3", "#4885c9", "#8597ac", "#cb503b"];
    strokes.forEach((c, i) =>
      elem(
        elem(defs, "marker", {
          id: marker + i,
          viewBox: "0 0 10 10",
          refX: 10,
          refY: 5,
          markerWidth: 5,
          markerHeight: 5,
          orient: "auto",
        }),
        "path",
        { d: "M0 0L10 5L0 10Z", fill: c },
      ),
    );
    if (uc) {
      elem(svg, "rect", {
        class: "dg-boundary",
        x: 244,
        y: 9,
        width: 235,
        height: H - 18,
        rx: 22,
        stroke: "#b8d6e9",
        fill: "#eff7fd",
        "stroke-dasharray": "6 4",
      });
      elem(
        svg,
        "text",
        { x: 360, y: 40, "text-anchor": "middle", fill: "#2b619a", "font-size": 16, "font-weight": 700 },
        shortLabel(model.title, 210, 16),
      );
    }
    svg.dataset.layout = layout;
    if (plan?.center && nodes.size > 3) {
      const { x, y } = pos.get(plan.center);
      elem(svg, "ellipse", {
        cx: x,
        cy: y,
        rx: plan.rx,
        ry: plan.ry,
        fill: "#00a492",
        "fill-opacity": 0.025,
        stroke: "#80c9c1",
        "stroke-opacity": 0.45,
        "stroke-dasharray": "4 6",
      });
    }
    plan?.lanes?.forEach(({ name, top, height }, i) => {
      const tone = colors[i % 4];
      elem(svg, "rect", {
        class: "dg-lane",
        x: 12,
        y: top,
        width: W - 24,
        height,
        rx: 16,
        fill: tone,
        "fill-opacity": 0.055,
        stroke: tone,
        "stroke-opacity": 0.23,
      });
      elem(svg, "line", { x1: 135, x2: 135, y1: top, y2: top + height, stroke: tone, "stroke-opacity": 0.25 });
      elem(
        svg,
        "text",
        { x: 74, y: top + height / 2 + 5, "text-anchor": "middle", fill: tone, "font-size": 15, "font-weight": 700 },
        shortLabel(name, 112, 15),
      );
    });
    if (!plan)
      rows.forEach((r, k) => {
        if (layers) {
          let tone = colors[k % 4];
          elem(svg, "rect", {
            x: 7,
            y: 20 + pitch * k,
            width: W - 14,
            height: pitch - 14,
            rx: 18,
            fill: tone,
            "fill-opacity": 0.04,
            stroke: tone,
            "stroke-dasharray": "5 5",
            "stroke-opacity": 0.34,
          });
          elem(
            svg,
            "text",
            { x: 26, y: 101 + pitch * k, fill: tone, "font-size": 16, "font-weight": 700 },
            shortLabel(r.name, 105, 16),
          );
        }
        r.ids.forEach((id, j) => {
          const fraction = (j + 0.5) / r.ids.length;
          const x = layers ? 130 + (W - 130) * fraction : stacked ? W * fraction : margin + column * (k + 0.5);
          let y = (groupedFlow ? 42 : 13) + pitch * (layers || stacked ? k + 0.5 : count * fraction);
          if (uc && k === 1) y = 46 + ((H - 62) * (j + 0.5)) / r.ids.length;
          pos.set(id, { x, y, c: colors[k % 4] });
        });
      });
    if (groupedFlow) flowGroups(svg, groups, pos);
    const outgoing = new Map();
    for (const { a } of edges.values()) outgoing.set(a, (outgoing.get(a) || 0) + 1);
    for (let e of edges.values()) {
      let a = pos.get(e.a),
        b = pos.get(e.b),
        color = ["->", "~>", "..>", "--"].indexOf(e.op);
      const vertical = a.x === b.x || ((layers || stacked) && a.y !== b.y);
      const detour = model.direction && stacked && count === 1 && Math.abs(a.y - b.y) > pitch;
      const d =
        layout === "swimlane" && Math.abs(a.x - b.x) === 240
          ? connector(a, b, false, outgoing.get(e.a) > 1)
          : plan || detour
            ? DiagramLayouts.link(a, b, iso, pos)
            : uc
              ? "M" + (a.x + 72) + " " + a.y + "L" + (b.x - 100) + " " + b.y
              : connector(a, b, vertical, outgoing.get(e.a) > 1);
      const c = uc ? "#7999ad" : strokes[color];
      let p = elem(svg, "path", {
        d,
        fill: "none",
        stroke: c,
        "stroke-linejoin": "round",
        "stroke-width": 2.1,
        "stroke-linecap": "round",
        "stroke-dasharray": ["7 5", "10 4 2 4", "2 5", "none"][color],
        "marker-end": uc ? "none" : "url(#" + marker + color + ")",
      });
      if (e.label) {
        elem(p, "title", {}, e.label);
        if (stacked && count === 1) {
          elem(
            svg,
            "text",
            {
              x: detour ? a.x - 110 : a.x + 12,
              y: (a.y + b.y) / 2 + 5,
              "text-anchor": detour ? "end" : "start",
              "font-size": 16,
              "font-weight": 700,
              fill: "#07857d",
            },
            shortLabel(e.label, detour ? 100 : 190, 16),
          );
        }
      }
      paths.set(e.key, p);
    }
    for (let [id, { x, y, c }] of pos) {
      let n = nodes.get(id),
        g = elem(svg, "g", {
          transform: "translate(" + x + " " + y + ")",
          tabindex: 0,
          role: "button",
          "aria-label": n.name,
        }),
        icon = Object.hasOwn(icons, n.icon) ? icons[n.icon] : null;
      elem(g, "title", {}, n.name + (icon?.[0] ? " · " + icon[0] : ""));
      const tone = Object.hasOwn(lineIcons, n.icon) ? lineIcons[n.icon][0] : "#488bca";
      if (iso) {
        elem(g, "path", { d: "M-112 0L0 66L112 0V17L0 83L-112 17Z", fill: tone, "fill-opacity": 0.28 });
        elem(g, "path", { d: "M0 66L112 0V17L0 83Z", fill: tone, "fill-opacity": 0.35 });
      }
      if (id === plan?.center)
        elem(g, "rect", { x: -96, y: -64, width: 192, height: 128, rx: 23, fill: "#00a492", "fill-opacity": 0.12 });
      const shape = iso ? "polygon" : uc && n.role === "case" ? "ellipse" : "rect";
      const bounds = iso
        ? { points: "-112,0 0,-66 112,0 0,66" }
        : shape === "ellipse"
          ? { cx: 0, cy: 0, rx: 100, ry: 34 }
          : { x: uc ? -72 : -88, y: -56, width: uc ? 144 : 176, height: 112, rx: 16 };

      const r = elem(g, shape, {
        ...bounds,
        class: "dg-card",
        stroke: iso ? tone : "#c8dde4",
        "stroke-width": 1.5,
        fill: "#fcfefe",
      });
      items.set(id, r);
      const line = Object.hasOwn(lineIcons, n.icon);
      const caption =
        icon?.[0] ||
        (line
          ? {
              browser: tr("フロントエンド"),
              api: tr("バックエンド"),
              database: tr("データストア"),
              mail: tr("通知サービス"),
              card: tr("決済サービス"),
            }[n.icon]
          : "");
      if (line || icon) badge(g, n.icon, icon);
      else if (n.role === "actor")
        elem(g, "path", {
          d: "M-10 -24A10 10 0 1 0 10 -24A10 10 0 1 0 -10 -24M-20 7Q-20 -9 0 -9T20 7",
          fill: "none",
          stroke: c,
          "stroke-width": 3,
        });
      const w = iso ? 142 : uc ? 132 : 160;
      const size = iso ? 15 : stacked ? 19 : 17;
      const small = stacked ? 14 : 12.5;
      const label = elem(
        g,
        "text",
        {
          x: 0,
          y: caption ? (iso ? 14 : 21) : n.role === "actor" ? 32 : 6,
          "text-anchor": "middle",
          "font-size": size,
          fill: "#122f3e",
          "font-weight": 700,
        },
        shortLabel(n.name, w, size),
      );
      if (model.direction && !iso && label.textContent !== n.name) {
        const lines = [];
        let rest = n.name;
        while (lines.length < 2 && measure(rest, size) > w) {
          const part = shortLabel(rest, w, size).slice(0, -1);
          lines.push(part);
          rest = rest.slice(part.length);
        }
        lines.push(shortLabel(rest, w, size));
        label.replaceChildren();
        lines.forEach((part, i) =>
          elem(label, "tspan", { x: 0, y: 6 + (i - (lines.length - 1) / 2) * (size + 4) }, part),
        );
      }
      if (caption)
        elem(
          g,
          "text",
          {
            x: 0,
            y: iso ? 29 : 41,
            "text-anchor": "middle",
            "font-size": Math.min(small, (small * (iso ? 105 : w)) / measure(caption, small)),
            fill: "#436174",
          },
          caption,
        );
      if (!inspect) {
        g.removeAttribute("role");
        g.removeAttribute("tabindex");
        continue;
      }
      g.style.cursor = layout === "free" ? "grab" : "pointer";
      if (layout === "free") {
        DiagramLayouts.movable(g, svg, (dx, dy) => {
          const from = pos.get(id);
          const next = {
            x: Math.round(Math.max(100, Math.min(10000, W - 100, from.x + dx))),
            y: Math.round(Math.max(70, Math.min(10000, H - 70, from.y + dy))),
          };
          for (const [other, q] of pos) if (other !== id && DiagramLayouts.overlap(q, next)) return false;
          pos.set(id, next);
          model.places = new Map(pos);
          g.setAttribute("transform", `translate(${next.x} ${next.y})`);
          for (const edge of edges.values())
            paths.get(edge.key).setAttribute("d", DiagramLayouts.link(pos.get(edge.a), pos.get(edge.b), false, pos));
          return true;
        });
      }
      const select = () => inspect(id);
      g.onclick = select;
      g.onkeydown = (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          select();
        }
      };
    }
    return { svg, paths, items, marker, width: W, maxWidth, stacked };
  }
  function add(parent, tag, cls, caption) {
    const el = document.createElement(tag);
    el.className = cls;
    if (tag === "button") el.type = "button";
    if (caption != null) el.textContent = caption;
    parent.append(el);
    return el;
  }
  function stepLabel(m, step) {
    const { a, b } = m.edges.get(step.key);
    return m.nodes.get(a).name + " → " + m.nodes.get(b).name;
  }
  // Mount after insertion: mobile templates make a round trip through HTML.
  class DayDiagram extends HTMLElement {
    // Use the normal validator. A scene or forward reference can span several
    // lines, so keep the last drawable prefix while its dependencies arrive.
    static draft(rows, last) {
      if (rows.length > 32000) return "";
      let src = rows.trimEnd();
      for (let i = 0; src && i < 12; ++i) {
        try { parse(src); return src; }
        catch {
          if (last) return last;
          src = src.slice(0, src.lastIndexOf("\n") + 1).trimEnd();
        }
      }
      return "";
    }

    disconnectedCallback() {
      this.observer?.disconnect();
    }
    connectedCallback() {
      if (this.model) {
        this.observer?.observe(this);
        return;
      }
      try {
        this.model = parse(this.dataset.source || "");
        this.model.draft = this.hasAttribute("data-draft");
        this.mount();
      } catch (e) {
        this.replaceChildren();
        add(this, "div", "dg-error", e.message);
        add(this, "pre", "dg-source", this.dataset.source);
      }
    }
    mount() {
      const model = this.model;
      this.replaceChildren();
      const head = add(this, "div", "dg-head");
      const title = add(head, "strong", "dg-title", model.title);
      const mark = elem(title, "svg", { viewBox: "0 0 24 24", width: 18, height: 18, "aria-hidden": true });
      elem(mark, "path", {
        d: "M8 12h4V5h4M12 12v7h4M2 9h6v6H2zM16 2h6v6h-6zM16 16h6v6h-6z",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": 2,
        "stroke-linejoin": "round",
      });
      const scenarios = add(head, "div", "dg-scenes");
      scenarios.hidden = !model.scenes.length;
      scenarios.setAttribute("role", "group");
      scenarios.setAttribute("aria-label", tr("シナリオ"));
      const layout = add(head, "select", "dg-layout");
      layout.setAttribute("aria-label", tr("図の配置"));
      for (const [id, label] of Object.entries(layouts)) layout.add(new Option(tr(label), id));
      layout.value = model.layout;
      layout.hidden = model.type === "usecase";
      const zoom = add(head, "button", "dg-zoom");
      const glyph = elem(zoom, "svg", { viewBox: "0 0 24 24", width: 17, height: 17, "aria-hidden": true });
      const symbol = elem(glyph, "path", {
        fill: "none",
        stroke: "currentColor",
        "stroke-width": 2,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      });
      for (const warning of model.warnings) add(this, "div", "dg-error", warning);
      const canvas = add(this, "div", "dg-canvas");
      const info = add(this, "div", "dg-info");
      info.setAttribute("aria-live", "polite");
      let compact = this.clientWidth < 510,
        expanded = false,
        selected = null,
        current = null,
        view;
      function resize() {
        // Let compact flows scroll with the document instead of clipping the last row.
        canvas.style.maxHeight = view.stacked && !expanded ? "none" : "";
        view.svg.style.maxHeight = expanded || view.stacked ? "none" : "65vh";
        view.svg.style.minWidth = expanded ? Math.max(640, view.width) + "px" : "0";
        view.svg.style.maxWidth = expanded ? "none" : view.maxWidth + "px";
        zoom.title = expanded ? tr("全体表示") : tr("拡大");
        zoom.setAttribute("aria-label", zoom.title);
        symbol.setAttribute(
          "d",
          expanded ? "M3 9h6V3M15 3v6h6M3 15h6v6M15 21v-6h6" : "M3 9V3h6M15 3h6v6M3 15v6h6M15 21h6v-6",
        );
      }
      function highlight() {
        const steps = new Map();
        for (const step of current?.steps || []) steps.set(step.key, step.bad || steps.get(step.key) || false);
        for (const [id, shape] of view.items) {
          const on = selected === id;
          shape.classList.toggle("dg-selected", on);
          shape.parentNode.setAttribute("aria-pressed", String(on));
        }
        for (const e of model.edges.values()) {
          const p = view.paths.get(e.key);
          const active = selected ? e.a === selected || e.b === selected : steps.has(e.key);
          p.classList.toggle("dg-active", active);
          p.classList.toggle("dg-muted", !!(selected || current) && !active);
          p.classList.toggle("dg-failed", !!steps.get(e.key));
          if (steps.get(e.key)) p.setAttribute("marker-end", "url(#" + view.marker + "3)");
          else if (e.op !== "--")
            p.setAttribute("marker-end", "url(#" + view.marker + ["->", "~>", "..>"].indexOf(e.op) + ")");
        }
        Array.from(scenarios.children).forEach((btn, i) =>
          btn.setAttribute("aria-pressed", String(model.scenes[i] === current)),
        );
        info.hidden = !selected && !current;
        info.replaceChildren();
        if (selected) {
          const n = model.nodes.get(selected);
          const links = [];
          for (const e of model.edges.values()) {
            if (e.a === selected || e.b === selected)
              links.push(
                (e.op === "--" ? "— " : e.a === selected ? "→ " : "← ") +
                  model.nodes.get(e.a === selected ? e.b : e.a).name + (e.label ? " · " + e.label : ""),
              );
          }
          add(info, "strong", "", n.name);
          add(info, "span", "", n.detail || links.join("　") || n.id);
        } else if (current) {
          const list = add(info, "ol", "");
          for (const step of current.steps)
            add(
              list,
              "li",
              step.bad ? "dg-failed" : "",
              (step.bad ? tr("失敗") + " · " : "") + stepLabel(model, step) + (step.note ? " — " + step.note : ""),
            );
        }
      }
      function redraw() {
        view = draw(
          model,
          canvas,
          (id) => {
            selected = selected === id ? null : id;
            current = null;
            highlight();
          },
          compact,
        );
        resize();
        highlight();
      }
      for (const scene of model.scenes) {
        const btn = add(scenarios, "button", "dg-scene", scene.name);
        btn.onclick = () => {
          current = current === scene ? null : scene;
          selected = null;
          highlight();
        };
      }
      layout.onchange = () => {
        model.layout = layout.value;
        redraw();
      };
      zoom.onclick = () => {
        expanded = !expanded;
        resize();
      };
      this.onkeydown = (e) => {
        if (e.key === "Escape" && (selected || current)) {
          e.stopPropagation();
          selected = current = null;
          highlight();
        }
      };
      redraw();
      if (model.type === "usecase") return;
      this.observer = new ResizeObserver(([entry]) => {
        const narrow = entry.contentRect.width < 510;
        if (entry.contentRect.width && narrow !== compact) {
          compact = narrow;
          redraw();
        }
      });
      this.observer.observe(this);
    }
    // Exports include every scenario, regardless of the selected view.
    portable() {
      const box = document.createElement("div"),
        model = this.model;
      if (!model) {
        box.textContent = this.textContent;
        return box;
      }
      add(add(box, "p", "dg-title"), "strong", "", model.title);
      draw(model, add(box, "div", "dg-canvas"));
      for (const sc of model.scenes) {
        add(add(box, "p", "dg-title"), "strong", "", sc.name);
        const list = add(box, "ol", "");
        for (const s of sc.steps)
          add(list, "li", "", (s.bad ? tr("失敗") + " · " : "") + stepLabel(model, s) + (s.note ? " — " + s.note : ""));
      }
      return box;
    }
    static thumbnail(src, visit) {
      const model = parse(src);
      const { svg, items, paths } = draw(model, document.createElement("div"));
      if (visit) {
        // Match parts by identity even when a new component moves the others.
        for (const [id, shape] of items) {
          const { name, role, icon, detail } = model.nodes.get(id);
          if (detail) shape.parentNode.querySelector("title").textContent += " · " + detail;
          visit("node:" + id, shape, JSON.stringify([name, role, icon, detail]));
        }
        for (const [key, path] of paths) visit("edge:" + key, path, key);
      }
      return svg;
    }
  }
  customElements.define("ds-diagram", DayDiagram);
})();
