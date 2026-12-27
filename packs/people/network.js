"use strict";

// A record can appear under several names. Count each unordered pair once per record.
function peopleNetworkGraph(index, list, kind) {
  const nodes = list.map((person, i) => ({ person, i, peers: new Map() }));
  const visible = new Map(nodes.map(n => [n.person, n]));
  const seen = new Set(), edges = [];
  for (const person of list) for (const r of index.get(person)) {
    if (seen.has(r) || (kind && r.kind !== kind)) continue;
    seen.add(r);
    const group = [...r.people].map(x => visible.get(x)).filter(Boolean);
    group.forEach((a, i) => {
      for (let j = i + 1; j < group.length; j++) {
        const b = group[j];
        let edge = a.peers.get(b);
        if (!edge) {
          edge = { a, b, count: 0 };
          a.peers.set(b, edge);
          b.peers.set(a, edge);
          edges.push(edge);
        }
        edge.count++;
        if (r.kind === "manager") edge.manager = visible.get(r.manager);
      }
    });
  }
  return { nodes, edges };
}

// Only direct links between visible people enter this layout. Place a person
// below all their managers, and keep people without visible links separate.
function peopleReportingLayout(nodes, framed) {
  const rows = [], alone = [], queue = [];
  for (const n of nodes) {
    n.level = 0;
    n.pending = [...n.peers.values()].filter(e => e.manager !== n).length;
    if (!n.peers.size) alone.push(n);
    else if (!n.pending) queue.push(n);
  }
  for (const n of queue) {
    (rows[n.level] ||= []).push(n);
    for (const [other, edge] of n.peers) if (edge.manager === n) {
      other.level = Math.max(other.level, n.level + 1);
      if (--other.pending === 0) queue.push(other);
    }
  }
  if (framed) return peopleDepartmentLayout(rows, alone);
  const cols = Math.ceil(Math.sqrt(nodes.length * 1.6));
  for (let i = 0; i < alone.length; i += cols) rows.push(alone.slice(i, i + cols));
  const width = Math.max(3, ...rows.map(row => row.length + .3));
  const height = Math.max(2.5, rows.length + .25);
  rows.forEach((row, i) => row.forEach((n, j) => {
    n.x = 50 + (j - (row.length - 1) / 2) * 100 / Math.max(2.5, row.length + .3);
    n.y = 50 + (i - (rows.length - 1) / 2) * 100 / height;
  }));
  return { width, height };
}

// Keep reporting levels aligned across departments. Order the lanes by the
// average horizontal position in the ungrouped tree to limit crossings.
function peopleDepartmentLayout(rows, alone) {
  const teams = new Map();
  const place = (n, level, pos) => {
    const key = String(n.person.team ?? "").trim();
    if (!teams.has(key)) teams.set(key, { key, count:0, sum:0, levels:new Map(), alone:[] });
    const team = teams.get(key);
    team.count++;
    if (level == null) { team.alone.push(n); return; }
    team.sum += pos;
    if (!team.levels.has(level)) team.levels.set(level, []);
    team.levels.get(level).push(n);
  };
  rows.forEach((row, i) => row.forEach((n, j) => place(n, i, (j + .5) / row.length)));
  alone.forEach(n => place(n));
  const lanes = [...teams.values()];
  let width = 0, depth = rows.length;
  for (const lane of lanes) {
    const linked = lane.count - lane.alone.length;
    lane.order = linked ? lane.sum / linked : 2;
    const cols = Math.ceil(Math.sqrt(lane.alone.length));
    for (let i = 0; i < lane.alone.length; i += cols) {
      lane.levels.set(rows.length + i / cols, lane.alone.slice(i, i + cols));
    }
    if (cols) depth = Math.max(depth, rows.length + Math.ceil(lane.alone.length / cols));
    lane.span = Math.max(...[...lane.levels.values()].map(row => row.length)) + .35;
    width += lane.span;
  }
  const height = Math.max(2, depth) + .65;
  let offset = 0;
  for (const lane of lanes.sort((a, b) => a.order - b.order)) {
    lane.left = 100 * offset / width;
    lane.width = 100 * lane.span / width;
    for (const [level, row] of lane.levels) row.forEach((n, i) => {
      n.x = lane.left + lane.width / 2 + (i - (row.length - 1) / 2) * 100 / width;
      n.y = 50 + (level - (depth - 1) / 2 + .24) * 100 / height;
    });
    offset += lane.span;
  }
  return { width: Math.max(2, width), height, lanes };
}

// Stable placement: seed from the busiest member, pull shared records together,
// then scale by the closest pair so name plates cannot collide.
function peopleNetworkLayout(nodes) {
  const order = [...nodes].sort((a, b) => b.peers.size - a.peers.size);
  const cols = Math.ceil(Math.sqrt(nodes.length * 1.35));
  const relax = nodes.length <= 80;
  order.forEach((n, i) => {
    const angle = i * 2.4, radius = Math.sqrt(i);
    n.x = relax ? Math.cos(angle) * radius : i % cols + (Math.floor(i / cols) % 2) * .4;
    n.y = relax ? Math.sin(angle) * radius : Math.floor(i / cols);
  });
  if (relax) for (let step = 0; step < 85; step++) {
    for (const n of nodes) { n.dx = -n.x * .04; n.dy = -n.y * .065; }
    for (const a of nodes) for (const b of nodes) {
      if (a.i >= b.i) continue;
      const x = b.x - a.x, y = b.y - a.y, d = Math.max(.001, Math.hypot(x, y));
      const shared = a.peers.get(b);
      const pull = shared ? .15 * Math.sqrt(Math.min(4, shared.count)) * (d - 1.5) : 0;
      const force = (pull - .25 / (d * d) - Math.max(0, 1.6 - d) * 2) / d;
      a.dx += x * force; b.dx -= x * force;
      a.dy += y * force; b.dy -= y * force;
    }
    for (const n of nodes) {
      const speed = Math.min(.32, .24 / (Math.hypot(n.dx, n.dy) || 1)) * (1 - step / 90);
      n.x += n.dx * speed;
      n.y += n.dy * speed;
    }
  }
  let gap = 1;
  if (relax) for (const a of nodes) for (const b of nodes) {
    if (a.i < b.i) gap = Math.min(gap, Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)));
  }
  const xs = nodes.map(n => n.x), ys = nodes.map(n => n.y);
  const left = Math.min(...xs), top = Math.min(...ys);
  const width = Math.max(3, (Math.max(...xs) - left) / gap + 1.2);
  const height = Math.max(2.5, (Math.max(...ys) - top) / gap + 1.3);
  const midX = (left + Math.max(...xs)) / 2, midY = (top + Math.max(...ys)) / 2;
  for (const n of nodes) {
    n.x = +(50 + 100 * (n.x - midX) / gap / width).toFixed(3);
    n.y = +(50 + 100 * (n.y - midY) / gap / height).toFixed(3);
  }
  return { width, height };
}

// Keep a line from passing through an unrelated person between its endpoints.
function peopleNetworkPath(a, b, nodes, width, height) {
  const dx = (b.x - a.x) * width, dy = (b.y - a.y) * height;
  const len = Math.hypot(dx, dy);
  for (const n of nodes) {
    if (n === a || n === b) continue;
    const x = (n.x - a.x) * width, y = (n.y - a.y) * height;
    const along = (x * dx + y * dy) / len;
    const side = (dx * y - dy * x) / len;
    if (along > 0 && along < len && Math.abs(side) < 40) {
      const bend = (side < 0 ? 1 : -1) * 105 / len;
      const cx = (a.x + b.x) / 2 - dy * bend / width;
      const cy = (a.y + b.y) / 2 + dx * bend / height;
      return { d: `M${a.x} ${a.y}Q${cx} ${cy} ${b.x} ${b.y}`,
        x: (a.x + 2 * cx + b.x) / 4, y: (a.y + 2 * cy + b.y) / 4 };
    }
  }
  return { d: `M${a.x} ${a.y}L${b.x} ${b.y}`, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function peopleNetwork(index, list, modes, filter, note) {
  const s = PEOPLE_MAP;
  const { nodes, edges } = peopleNetworkGraph(index, list, s.kind);
  const active = nodes.find(n => n.person.key === s.highlight);
  if (!active) s.highlight = "";
  const canFrame = s.kind === "manager" && list.some(p => String(p.team ?? "").trim());
  const framed = canFrame && s.frames !== false;
  const { width, height, lanes = [] } = s.kind === "manager" ? peopleReportingLayout(nodes, framed) : peopleNetworkLayout(nodes);
  const isolated = nodes.filter(n => !n.peers.size).length;
  const colors = peopleMapColors(list, isolated > 0);
  const frames = lanes.map(lane => {
    const label = esc(lane.key || tr("所属未設定"));
    const color = colors.teamColors?.get(lane.key)?.color || "var(--ink-2)";
    return `<div class="pn-lane${lane.key ? "" : " unassigned"}" style="left:${lane.left}%;width:${lane.width}%;--lane:${color}">
      <div><strong title="${label}">${label}</strong><span>${lane.count}</span></div></div>`;
  }).join("");
  const toggle = canFrame ? `<label class="pn-toggle"><input type="checkbox" data-net-frames ${framed ? "checked" : ""}>${tr("部署ごとに囲む")}</label>` : "";
  const zoom = s.zoom || 1;
  const member = n => {
    const on = n === active;
    const dim = active && !on && !active.peers.has(n);
    const x = n.person;
    const title = colors.label(x) + " · " + tr("つながり {0}人", { 0: n.peers.size });
    return `<button type="button" data-net-node="${esc(x.key)}" aria-pressed="${on}" title="${esc(title)}" aria-label="${esc(title)}"
      class="pn-member${dim ? " dim" : ""}${n.peers.size ? "" : " alone"}" style="left:${n.x}%;top:${n.y}%">
      ${colors.face(x)}</button>`;
  };
  const pairAttrs = (a, b) => `data-net-a="${esc(a.person.key)}" data-net-b="${esc(b.person.key)}"`;
  const paths = [], hot = [], arrows = [];
  // Batch dense backgrounds into one SVG path. Selecting a member exposes every incident edge.
  const dense = edges.length > 250;
  const backdrop = [];
  for (const { a, b, count, manager } of edges) {
    const lit = a === active || b === active;
    if (dense && !lit && !manager) { backdrop.push(`M${a.x} ${a.y}L${b.x} ${b.y}`); continue; }
    const { d, x, y } = peopleNetworkPath(a, b, nodes, width, height);
    if (manager) {
      const report = manager === a ? b : a;
      const angle = `atan2(${report.y - manager.y}cqh, ${report.x - manager.x}cqw)`;
      arrows.push(`<i aria-hidden="true" class="pn-direction${active && !lit ? " dim" : ""}" style="left:${x}%;top:${y}%;transform:translate(-50%,-50%) rotate(${angle})"></i>`);
    }
    const start = b === active ? b : a;
    const end = start === a ? b : a;
    (lit ? hot : paths).push(`<g ${pairAttrs(start, end)} class="${lit ? "lit" : ""}${manager ? " pn-reporting" : ""}">
      <path d="${d}" style="stroke-width:${1.5 + Math.min(3, count - 1)}"/><path class="pn-target" d="${d}"/></g>`);
  }
  const choices = nodes.map(n => `<option value="${esc(n.person.key)}"${n === active ? " selected" : ""}>${esc(n.person.name)}</option>`).join("");
  const nearby = active ? [...active.peers].sort(([a, x], [b, y]) => y.count - x.count || a.person.name.localeCompare(b.person.name)).map(([other, edge]) =>
    `<button class="btn sm" ${pairAttrs(active, other)}>${esc(other.person.name)} · ${edge.manager ? tr(edge.manager === active ? "直属の部下" : "直属の上司") : edge.count}</button>`).join("") : "";
  const summary = tr("{0}人・{1}組・共通の記録なし {2}人", {0:nodes.length, 1:edges.length, 2:isolated});
  const zoomBtn = (icon, title, value, disabled) => `<button class="btn sm" aria-label="${title}" title="${title}" data-net-zoom="${value}" ${disabled ? "disabled" : ""}>${icon}</button>`;
  return `<section class="panel pm-map pn-map">
    <div class="pm-tools">${modes}${filter}<label>${tr("メンバー")}<select data-net-select><option value="">${tr("全員")}</option>${choices}</select></label>${colors.control}${toggle}</div>
    ${colors.legend}
    <div class="pn-bar"><b>${summary}</b>${arrows.length ? `<span class="pn-key">${tr("上司 → 部下")}</span>` : ""}<div>
      ${zoomBtn(I.minus, tr("縮小"), -1, zoom <= 1)}
      ${zoomBtn(I.expand, tr("全体表示"), 0, zoom === 1)}
      ${zoomBtn(I.plus, tr("拡大"), 1, zoom >= 16)}</div></div>
    <div class="pn-scroll"><div class="pn-plane" style="width:${zoom * 100}%;height:${zoom * 100}%;--cols:${width};--rows:${height}">
      ${frames}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" class="${active ? "focused" : ""}">
        ${backdrop.length ? `<path class="pn-backdrop" d="${backdrop.join("")}"/>` : ""}${paths.join("")}${hot.join("")}</svg>
      ${arrows.join("")}${nodes.map(member).join("")}</div></div>
    ${active ? `<div class="pn-links"><button class="btn sm" data-person="${esc(active.person.key)}">${esc(active.person.name)} ${I.arrow}</button>
      <b>${tr("つながり {0}人", {0:active.peers.size})}</b>${nearby}</div>` : ""}
    <div class="sub">${tr("人を選ぶとつながりを強調します。線や相手の名前から共通点を開けます。")} ${note}</div></section>`;
}

function peopleNetworkSelect(key, zoom, focus) {
  const old = document.querySelector(".pn-scroll");
  const x = (old.scrollLeft + old.clientWidth / 2) / old.scrollWidth;
  const y = (old.scrollTop + old.clientHeight / 2) / old.scrollHeight;
  changePeopleMap({ highlight:key, zoom }, focus);
  const box = document.querySelector(".pn-scroll");
  if (!box) return;
  const target = box.querySelector('[aria-pressed="true"]');
  box.scrollLeft = (target ? target.offsetLeft : x * box.scrollWidth) - box.clientWidth / 2;
  box.scrollTop = (target ? target.offsetTop : y * box.scrollHeight) - box.clientHeight / 2;
}

document.addEventListener("change", e => {
  if (e.target.matches("[data-net-frames]")) {
    PEOPLE_MAP.frames = e.target.checked;
    peopleNetworkSelect(PEOPLE_MAP.highlight, PEOPLE_MAP.zoom || 1, "[data-net-frames]");
  }
  if (e.target.matches("[data-net-select]")) peopleNetworkSelect(e.target.value, PEOPLE_MAP.zoom || 1, "[data-net-select]");
});
document.addEventListener("click", e => {
  const el = e.target.closest("[data-net-node],[data-net-a],[data-net-zoom]");
  if (!el) return;
  const { netNode, netA, netB, netZoom } = el.dataset;
  const s = PEOPLE_MAP;
  if (netA) {
    changePeopleMap({ center:netA, peer:netB, network:false, findPeer:true, highlight:netA }, ".pm-node[aria-pressed=true]");
    const details = document.querySelector(".pm-detail");
    if (details && details.getBoundingClientRect().top > innerHeight - 180) details.scrollIntoView({block:"center"});
  } else if (netNode) {
    const key = netNode === s.highlight ? "" : netNode;
    peopleNetworkSelect(key, s.zoom || 1, key ? ".pn-member[aria-pressed=true]" : "[data-net-select]");
  } else {
    const zoom = netZoom === "0" ? 1 : (s.zoom || 1) * Math.pow(2, Number(netZoom));
    peopleNetworkSelect(s.highlight, zoom, "[data-net-zoom='" + netZoom + "']");
  }
});
