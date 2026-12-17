"use strict";
(() => {
  const esc = DSUI.esc;
  const ROW = 30, STORY_GAP = 8, THEME_GAP = 22, PAD = 18;
  const X = { center: 70, theme: 100, story: 258, topic: 424 };
  const width = (s, size) => [...String(s)].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? size : size * .6), 0);
  const cut = (s, n) => { const a = [...String(s)]; return a.length > n ? a.slice(0, n - 1).join("") + "…" : String(s); };
  const rows = (t) => Math.max(1, t.stories.reduce((n, s) => n + Math.max(1, s.topics.length), 0));


  function place(themes, sides) {
    const side = [[], []], tall = [0, 0];
    for (const t of themes) { const k = sides === 2 && tall[1] < tall[0] ? 1 : 0; side[k].push(t); tall[k] += rows(t) * ROW + THEME_GAP; }
    const nodes = [], height = [0, 0];
    side.forEach((list, k) => {
      let y = 0;
      for (const t of list) {
        const top = y, ys = [];
        for (const s of t.stories) {
          const ty = s.topics.map(() => { y += ROW; return y - ROW / 2; });
          if (!ty.length) { y += ROW; ty.push(y - ROW / 2); }
          const sy = (ty[0] + ty[ty.length - 1]) / 2; ys.push(sy);
          nodes.push({ kind: "story", k, y: sy, s, t });
          s.topics.forEach((tp, i) => nodes.push({ kind: "topic", k, y: ty[i], tp, s, sy }));
          y += STORY_GAP;
        }
        if (!t.stories.length) y += ROW; else y -= STORY_GAP;
        nodes.push({ kind: "theme", k, y: ys.length ? (ys[0] + ys[ys.length - 1]) / 2 : (top + y) / 2, t });
        y += THEME_GAP;
      }
      height[k] = Math.max(0, y - THEME_GAP);
    });
    const H = Math.max(height[0], height[1], ROW * 2);
    for (const n of nodes) { n.y += (H - height[n.k]) / 2; if (n.sy !== undefined) n.sy += (H - height[n.k]) / 2; }
    return { nodes, H };
  }

  function svg(themes, { sides = 2, sel = null, enter = false } = {}) {
    const { nodes, H } = place(themes, sides), cy = H / 2, links = [], marks = [];
    let minX = -X.center - PAD, maxX = X.center + PAD;
    const themeY = new Map(nodes.filter((n) => n.kind === "theme").map((n) => [n.t, n.y]));
    const isSel = (type, id) => (sel && sel.type === type && sel.id === id ? " sel" : "");
    const link = (x1, y1, x2, y2, cls, d, style = "") => links.push(`<path class="tm-link ${cls}" pathLength="1" style="--d:${d};${style}" d="M${x1} ${y1}C${(x1 + x2) / 2} ${y1} ${(x1 + x2) / 2} ${y2} ${x2} ${y2}"/>`);
    const reach = (x) => { minX = Math.min(minX, x - PAD); maxX = Math.max(maxX, x + PAD); };
    const btn = (attrs, label) => `tabindex="0" role="button" aria-label="${esc(label)}" ${attrs}`;

    const order = { theme: 0, story: 1, topic: 2 };
    for (const n of [...nodes].sort((a, b) => order[a.kind] - order[b.kind])) {
      const dir = n.k ? -1 : 1, anchor = n.k ? "end" : "start";
      if (n.kind === "theme") {
        const name = cut(n.t.name, 9), w = width(name, 13) + 28, x0 = dir * X.theme, x1 = dir * (X.theme + w);
        link(dir * X.center, cy, x0, n.y, n.t.registered ? "reg" : "", 0);
        marks.push(`<g class="tm-theme${n.t.registered ? "" : " new"}${isSel("theme", n.t.name)}" style="--d:1" ${btn(`data-node-theme="${esc(n.t.name)}"`, `テーマ ${n.t.name}`)}>
          <title>${esc(n.t.name)}${n.t.registered ? "" : "（登録していないテーマ）"}</title>
          <rect x="${Math.min(x0, x1)}" y="${n.y - 15}" width="${w}" height="30" rx="15"/><text x="${(x0 + x1) / 2}" y="${n.y}" text-anchor="middle">${esc(name)}</text></g>`);
        n.t.edge = x1; reach(x1);
      } else if (n.kind === "story") {
        const label = cut(n.s.label, 10) + (n.s.liked ? " ★" : ""), w = width(label, 12.5), x = dir * X.story, lx = dir * (X.story + 13);
        link(n.t.edge, themeY.get(n.t), dir * (X.story - 9), n.y, n.s.read ? "read" : "", 1, `--c:var(--tw-${esc(n.s.slot)})`);
        marks.push(`<g class="tm-story${n.s.read ? " read" : ""}${isSel("story", n.s.key)}" data-slot="${esc(n.s.slot)}" style="--d:2;--c:var(--tw-${esc(n.s.slot)})" ${btn(`data-node-story="${esc(n.s.key)}"`, `記事 ${n.s.title}${n.s.read ? "（読んだ）" : "（まだ）"}`)}>
          <title>${esc(n.s.title)}</title>
          <rect class="tm-hit" x="${Math.min(x - dir * 12, lx + dir * (w + 6))}" y="${n.y - 13}" width="${w + 31}" height="26" rx="13"/>
          <circle cx="${x}" cy="${n.y}" r="6.5"/><text x="${lx}" y="${n.y}" text-anchor="${anchor}">${esc(label)}</text></g>`);
        n.s.edge = dir * (X.story + 13 + w + 8); reach(n.s.edge);
      } else {
        const label = cut(n.tp.label, 18), w = width(label, 12), x = dir * X.topic, lx = dir * (X.topic + 11);
        link(n.s.edge, n.sy, dir * (X.topic - 8), n.y, n.tp.on ? "on" : "", 2);
        marks.push(`<g class="tm-topic${n.tp.on ? " on" : ""}${isSel("topic", n.tp.label)}" style="--d:3" ${btn(`data-node-topic="${esc(n.tp.label)}" data-from="${esc(n.s.key)}" aria-pressed="${n.tp.on}"`, `話題 ${n.tp.label}。押すと気になるに${n.tp.on ? "入っています" : "入ります"}`)}>
          <title>${esc(n.tp.label)}</title>
          <rect class="tm-hit" x="${Math.min(x - dir * 10, lx + dir * (w + 8))}" y="${n.y - 12}" width="${w + 29}" height="24" rx="12"/>
          <circle cx="${x}" cy="${n.y}" r="4"/><text x="${lx}" y="${n.y}" text-anchor="${anchor}">${esc(label)}</text></g>`);
        reach(lx + dir * (w + 8));
      }
    }
    const W = maxX - minX, top = -PAD, HH = H + PAD * 2;
    return `<svg class="tm${enter ? " enter" : ""}" viewBox="${minX} ${top} ${W} ${HH}" width="${Math.round(W)}" height="${Math.round(HH)}" role="group" aria-label="興味の地図">
      ${links.join("")}
      <g class="tm-center"><rect x="${-X.center}" y="${cy - 20}" width="${X.center * 2}" height="40" rx="20"/><text x="0" y="${cy}" text-anchor="middle">わたしの興味</text></g>
      ${marks.join("")}</svg>`;
  }

  window.TWMap = { svg };
})();
