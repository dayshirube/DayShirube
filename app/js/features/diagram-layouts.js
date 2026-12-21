// Compute positions in SVG units. Layouts share a model with the interactive and print renderers.
"use strict";
const DiagramLayouts = (() => {
  function neighbors(model) {
    const adj = new Map([...model.nodes.keys()].map((id) => [id, new Set()]));
    for (const { a, b } of model.edges.values()) {
      adj.get(a).add(b);
      adj.get(b).add(a);
    }
    return adj;
  }

  function hub(model) {
    const adj = neighbors(model);
    const center = model.center || [...adj.keys()].sort((a, b) => adj.get(b).size - adj.get(a).size)[0];
    const pos = new Map([[center, { x: 0, y: 0 }]]);
    const outer = [...adj.keys()].filter((id) => id !== center);
    const n = outer.length;
    // Clearance for both adjacent nodes and the central card on an elliptical orbit.
    const r = Math.max(1.24, n / (Math.PI * Math.SQRT2));
    outer.forEach((id, i) => {
      const angle = Math.PI + (2 * Math.PI * i) / n + (n === 4 ? Math.PI / 4 : 0);
      pos.set(id, { x: Math.round(213 * r * Math.cos(angle)), y: Math.round(150 * r * Math.sin(angle)) });
    });
    const rx = Math.max(...[...pos.values()].map((p) => Math.abs(p.x)));
    const ry = Math.max(...[...pos.values()].map((p) => Math.abs(p.y)));
    for (const p of pos.values()) {
      p.x += rx + 140;
      p.y += ry + 106;
    }
    return {
      pos,
      center,
      width: 2 * (rx + 140),
      height: 2 * (ry + 106),
      rx: Math.round(213 * r),
      ry: Math.round(150 * r),
    };
  }

  // Deterministic force layout in card-sized units. Resolve residual collisions after cooling.
  function network(model) {
    const adj = neighbors(model);
    const ids = [...adj.keys()];
    const points = ids.map((id, i) => {
      const angle = i * 2.4;
      return { id, x: Math.cos(angle) * Math.sqrt(i), y: Math.sin(angle) * Math.sqrt(i) };
    });
    for (let pass = 0; pass < 120; pass++) {
      const delta = points.map((p) => ({ x: -p.x * 0.06, y: -p.y * 0.06 }));
      for (let i = 0; i < points.length; i++)
        for (let j = 0; j < i; j++) {
          const a = points[i],
            b = points[j],
            dx = a.x - b.x,
            dy = a.y - b.y;
          const d = Math.max(0.001, Math.hypot(dx, dy));
          const force = (1 / d - (adj.get(a.id).has(b.id) ? (d * d) / 3 : 0)) / d;
          delta[i].x += dx * force;
          delta[i].y += dy * force;
          delta[j].x -= dx * force;
          delta[j].y -= dy * force;
        }
      points.forEach((p, i) => {
        const { x, y } = delta[i];
        const step = Math.min(0.18, (0.2 - pass / 600) / Math.max(0.001, Math.hypot(x, y)));
        p.x += x * step;
        p.y += y * step;
      });
    }
    // Fit the long axis to the available width and keep strongly connected nodes close.
    const range = (axis) => Math.max(...points.map((p) => p[axis])) - Math.min(...points.map((p) => p[axis]));
    if (range("y") > range("x")) for (const p of points) [p.x, p.y] = [p.y, p.x];
    const side = Math.sqrt(ids.length);
    const sx = Math.min(195, (side * 245) / Math.max(1, range("x")));
    const sy = Math.min(148, (side * 160) / Math.max(1, range("y")));
    const pos = new Map();
    for (const p of points) {
      const target = { x: Math.round(p.x * sx), y: Math.round(p.y * sy) };
      let q = target;
      // Search concentric rings for the nearest unoccupied location.
      for (let k = 1; [...pos.values()].some((other) => overlap(other, q)); k++) {
        const radius = Math.ceil(k / 12),
          angle = (k * Math.PI) / 6;
        q = {
          x: target.x + Math.round(radius * 52 * Math.cos(angle)),
          y: target.y + Math.round(radius * 38 * Math.sin(angle)),
        };
      }
      pos.set(p.id, q);
    }
    return { pos };
  }

  function overlap(a, b) {
    return Math.abs(a.x - b.x) < 200 && Math.abs(a.y - b.y) < 136;
  }

  function free(model) {
    const ids = [...model.nodes.keys()];
    const pos = new Map(model.places);
    const columns = Math.ceil(Math.sqrt(ids.length));
    let i = 0;
    for (const id of ids) {
      if (pos.has(id)) continue;
      let p;
      do {
        p = { x: 154 + 248 * (i % columns), y: 114 + 178 * Math.floor(i / columns) };
        i++;
      } while ([...pos.values()].some((q) => overlap(q, p)));
      pos.set(id, p);
    }
    return {
      pos,
      width: Math.max(680, columns * 248 + 60),
      height: Math.max(410, Math.ceil(ids.length / columns) * 178 + 56),
    };
  }

  function isometric(rows) {
    const pos = new Map();
    rows.forEach(({ ids }, k) =>
      ids.forEach((id, j) => {
        // Project the two grid axes onto the floor plane.
        pos.set(id, { x: (k - j) * 155, y: (k + j) * 94 });
      }),
    );
    return { pos };
  }

  function swimlane(model, rows) {
    const pos = new Map(),
      lanes = [];
    const assigned = new Set(model.groups.flatMap((group) => group.ids));
    const groups = model.groups.slice();
    const rest = [...model.nodes.keys()].filter((id) => !assigned.has(id));
    if (rest.length) groups.push({ name: groups.length ? tr("その他") : model.title, ids: rest });
    let top = 14;
    for (const group of groups) {
      const columns = rows.map((row) => row.ids.filter((id) => group.ids.includes(id)));
      const height = 154 * Math.max(...columns.map((ids) => ids.length));
      lanes.push({ name: group.name, top, height });
      columns.forEach((ids, i) =>
        ids.forEach((id, j) => {
          pos.set(id, { x: 258 + i * 240, y: top + (height * (j + 0.5)) / ids.length });
        }),
      );
      top += height + 10;
    }
    return { pos, lanes, width: 152 + 240 * rows.length, height: top + 4 };
  }

  function arrange(model, rows) {
    let plan;
    switch (model.layout) {
      case "hub":
        return hub(model);
      case "network":
        plan = network(model);
        break;
      case "isometric":
        plan = isometric(rows);
        break;
      case "swimlane":
        return swimlane(model, rows);
      case "free":
        plan = free(model);
        break;
      default:
        return null;
    }
    const points = [...plan.pos.values()];
    if (model.layout !== "free") {
      const left = Math.min(...points.map((p) => p.x)) - 140,
        top = Math.min(...points.map((p) => p.y)) - 106;
      for (const p of points) {
        p.x -= left;
        p.y -= top;
      }
    }
    plan.width = Math.max(plan.width || 0, ...points.map((p) => p.x + 140));
    plan.height = Math.max(plan.height || 0, ...points.map((p) => p.y + 106));
    return plan;
  }

  // Intersect the center line with the edge of a card or a diamond, leaving space for the arrow.
  function link(a, b, iso, pos) {
    const dx = b.x - a.x,
      dy = b.y - a.y;
    // Try two-bend detours for long links crossing another service.
    if (!iso) {
      const clear = (p, q) => {
        const x = q.x - p.x,
          y = q.y - p.y;
        for (const node of pos.values()) {
          if (node === a || node === b) continue;
          const u = node.x - p.x,
            v = node.y - p.y;
          if (
            Math.abs(2 * u - x) < Math.abs(x) + 186 &&
            Math.abs(2 * v - y) < Math.abs(y) + 122 &&
            Math.abs(u * y - v * x) < 93 * Math.abs(y) + 61 * Math.abs(x)
          )
            return false;
        }
        return true;
      };
      if (!clear(a, b)) {
        for (const sign of [-1, 1]) {
          const y = (sign < 0 ? Math.min(a.y, b.y) : Math.max(a.y, b.y)) + sign * 68;
          if (Math.abs(dx) > 188 && Math.abs(dy) < 130 && clear({ x: a.x, y }, { x: b.x, y })) {
            const side = Math.sign(y - b.y);
            return `M${a.x} ${a.y + sign * 56} V${y} H${b.x} V${b.y + side * 60}`;
          }
          const x = (sign < 0 ? Math.min(a.x, b.x) : Math.max(a.x, b.x)) + sign * 100;
          if (Math.abs(dy) > 128 && Math.abs(dx) < 190 && clear({ x, y: a.y }, { x, y: b.y })) {
            const side = Math.sign(x - b.x);
            return `M${a.x + sign * 88} ${a.y} H${x} V${b.y} H${b.x + side * 92}`;
          }
        }
        if (Math.abs(dx) > 204 && Math.abs(dy) > 140) {
          for (const x of [(a.x + b.x) / 2, a.x + Math.sign(dx) * 106, b.x - Math.sign(dx) * 106]) {
            const p = { x, y: a.y },
              q = { x, y: b.y };
            if (clear(a, p) && clear(p, q) && clear(q, b))
              return `M${a.x + Math.sign(dx) * 88} ${a.y} H${x} V${b.y} H${b.x - Math.sign(dx) * 92}`;
          }
        }
      }
    }
    const fraction = iso
      ? 1 / (Math.abs(dx) / 112 + Math.abs(dy) / 66)
      : 1 / Math.max(Math.abs(dx) / 88, Math.abs(dy) / 56);
    const end = 1 - fraction - 4 / Math.hypot(dx, dy);
    return `M${a.x + fraction * dx} ${a.y + fraction * dy} L${a.x + end * dx} ${a.y + end * dy}`;
  }

  // Keep pointer capture on the same SVG element so moving a card does not interrupt a drag.
  function movable(g, svg, move) {
    let start = null,
      dragged = false;
    const local = (e) => new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
    g.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      dragged = false;
      start = local(e);
      g.setPointerCapture(e.pointerId);
    };
    g.onpointermove = (e) => {
      if (!start || !g.hasPointerCapture(e.pointerId)) return;
      const p = local(e),
        dx = p.x - start.x,
        dy = p.y - start.y;
      if (!dragged && Math.hypot(dx, dy) < 5) return;
      dragged = true;
      if (move(dx, dy)) start = p;
    };
    g.onlostpointercapture = () => {
      start = null;
    };
    g.addEventListener(
      "click",
      (e) => {
        if (dragged && e.detail) e.stopImmediatePropagation();
        dragged = false;
      },
      true,
    );
    g.addEventListener("keydown", (e) => {
      const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!dir) return;
      e.preventDefault();
      e.stopPropagation();
      move(dir[0] * 10, dir[1] * 10);
    });
  }
  return { arrange, link, movable, overlap };
})();
