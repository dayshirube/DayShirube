// One layout for editable PowerPoint objects and the in-app SVG preview.
// Coordinates are in a 1200 x 400 body below the slide headline.
(function () {
  "use strict";
  function layout(kind, b) {
    // The editor can show an incomplete outline before export validation.
    const rowsOf = (rows, max) => Array.isArray(rows) && rows.length >= 2 && rows.length <= max &&
      rows.every(row => row && typeof row === "object" && !Array.isArray(row));
    const marks = [];
    function text(value, x, y, w, h, size, color = "ink", bold = false, align = "left") {
      marks.push({ type: "text", value, x, y, w, h, size, color, bold, align });
    }
    function rect(x, y, w, h, color) {
      marks.push({ type: "rect", x, y, w, h, color });
    }
    function line(x, y, w, h, color = "mute2", arrow = false) {
      marks.push({ type: "line", x, y, w, h, color, arrow });
    }
    function fork(left, right, ys, arrow = false) {
      const elbow = (left + right) / 2, mid = (ys[0] + ys[ys.length - 1]) / 2;
      line(left, mid, elbow - left, 0);
      line(elbow, ys[0], 0, ys[ys.length - 1] - ys[0]);
      for (const y of ys) line(elbow, y, right - elbow, 0, "mute2", arrow);
      return mid;
    }
    const number = n => !Number.isFinite(n) ? "?" : (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n).toLocaleString("ja-JP", {maximumFractionDigits: 12});
    const numeric = kind === "tree" && b.total != null;
    function root(y, label, width) {
      const h = numeric ? 150 : 100;
      rect(0, y - h / 2, width, h, "dark");
      text(label, 9, y - (numeric ? 57 : 40), width - 18, numeric ? 36 : 80, 23, "onDark", true, "center");
      if (numeric) text(number(b.total) + " " + b.unit, 8, y - 15, width - 16, 68, 34, "onDark", true, "center");
    }
    function headings(labels, columns) {
      columns.forEach(([x, w], i) => {
        text(labels[i], x, 0, w, 32, 17, "sub", true);
        line(x, 40, w, 0, "line");
      });
    }
    if (kind === "summary" && b.focus) {
      if (!rowsOf(b.items, 3)) return [];
      rect(0, 8, 394, 381, "dark");
      text(b.focus.label, 30, 56, 334, 52, 23, "onDark", true);
      text(b.focus.value, 26, 115, 342, 128, 75, "onDark", true);
      line(30, 267, 334, 0, "mute2");
      text(b.focus.caption, 30, 279, 334, 75, 23, "onDark");
      const dy = 390 / b.items.length;
      b.items.forEach((item, i) => {
        const y = i * dy;
        if (i) line(465, y, 735, 0, "line");
        text(item.head, 465, y + dy/2 - 53, 735, 38, 20, "accent", true);
        text(item.text, 465, y + dy/2 - 15, 735, 70, 25, "ink", true);
      });
    } else if (kind === "options") {
      if (!rowsOf(b.options, 4)) return [];
      const columns = [[15, 256], [300, 207], [534, 283], [855, 332]];
      headings(["選択肢", "追加費用", "期待する効果", "制約・残る課題"], columns);
      const dy = 276 / b.options.length;
      b.options.forEach((row, i) => {
        const y = 44 + dy * i, pick = !!b.recommend && row.name === b.recommend;
        if (pick) {
          rect(0, y, 1200, dy, "soft");
          rect(0, y, 6, dy, "accent");
        }
        if (i) line(0, y, 1200, 0, "line");
        const prefix = pick ? "推奨　" : "";
        [prefix + (row.name || ""), row.cost, row.benefit, row.constraint].forEach((value, j) => {
          const [x, w] = columns[j];
          text(value, x, y, w, dy, j ? 20 : 22, pick && j < 2 ? "accent" : "ink", j === 0 || (pick && j === 1));
        });
      });
      line(0, 334, 1200, 0, "dark");
      text(b.recommend ? "見直す条件" : "判断の保留理由", 15, 337, 190, 62, 20, "accent", true);
      text(b.switchIf, 225, 337, 965, 62, 21, "ink", true);
    } else if (kind === "sensitivity") {
      const { saved, added, months, budgetYen, cases } = b;
      const axis = a => Array.isArray(a) && a.length >= 2 && a.length <= 5 &&
        a.every((v, i) => Number.isSafeInteger(v) && v >= 0 && (!i || v > a[i - 1]));
      if (!axis(saved) || !axis(added) || !rowsOf(cases, 2) || !Number.isSafeInteger(months) ||
          months <= 0 || !Number.isSafeInteger(budgetYen) || budgetYen <= 0 ||
          cases.some(c => !saved.includes(c.saved) || !added.includes(c.added))) return [];
      const fmt = n => n.toLocaleString("ja-JP");
      const dx = 630 / saved.length, dy = 282 / added.length;
      text("差し引きの余力（時間／月）", 0, 0, 370, 35, 22, "ink", true);
      text("短縮する時間 →", 394, 0, 384, 35, 19, "sub", true, "right");
      line(0, 46, 780, 0, "line");
      text("追加作業 ↓", 0, 51, 145, 49, 18, "sub", true);
      saved.forEach((v, j) => text(fmt(v), 150 + dx*j, 51, dx, 49, 22, "sub", true, "center"));
      added.forEach((cost, i) => {
        const y = 103 + dy*i;
        text(fmt(cost), 0, y, 122, dy, 22, "sub", true, "center");
        saved.forEach((v, j) => {
          const x = 150 + dx*j, net = v - cost;
          const idx = cases.findIndex(c => c.saved === v && c.added === cost);
          const key = idx < 0 ? "" : idx ? "B  " : "A  ";
          if (idx >= 0 || net > 0) rect(x+2, y+2, dx-4, dy-4, idx >= 0 ? "dark" : "soft");
          if (idx < 0 && net <= 0) line(x+2, y+dy-2, dx-4, 0, "line");
          text(key + number(net), x+3, y, dx-6, dy, 24, idx >= 0 ? "onDark" : net < 0 ? "neg" : "ink", idx >= 0, "center");
        });
      });
      const budget = budgetYen % 10000 === 0 ? fmt(budgetYen / 10000) + "万円" : fmt(budgetYen) + "円";
      text(months + "か月の予算　" + budget, 835, 0, 365, 35, 22, "ink", true);
      line(835, 46, 365, 0, "line");
      cases.forEach((c, i) => {
        const y = 58 + i*171, hours = (c.saved - c.added) * months;
        text((i ? "B　" : "A　") + c.label, 835, y, 365, 38, 20, "sub", true);
        text(number(hours) + " 時間", 835, y+38, 365, 66, 42, hours > 0 ? "accent" : "neg", true);
        const ratio = hours > 0 ? budgetYen / hours : null;
        const perHour = ratio == null ? "余力なし・単価は算出不可" :
          "1時間あたり " + (ratio < 1 ? "1円未満" : "約" + fmt(Math.round(ratio)) + "円");
        text(perHour, 835, y+107, 365, 42, 20, "ink", true);
        if (!i) line(835, 218, 365, 0, "line");
      });
    } else if (kind === "gates") {
      if (!rowsOf(b.stages, 3)) return [];
      const dx = 1050 / b.stages.length;
      const rows = [["test", "判断の条件", 106], ["go", "満たせば", 204], ["hold", "満たさなければ", 303]];
      rows.forEach(([field, label, y]) => {
        line(0, y, 1200, 0, "line");
        text(label, 0, y, 150, 95, 19, field === "go" ? "accent" : field === "hold" ? "neg" : "sub", true);
      });
      b.stages.forEach((s, i) => {
        const x = 150 + i*dx;
        text(s.when, x+10, 4, dx-65, 42, 25, "ink", true);
        text(s.owner, x+10, 49, dx-20, 38, 18, "sub");
        if (i < b.stages.length-1) line(x+dx-50, 26, 40, 0, "accent", true);
        rows.forEach(([field, , y]) => {
          if (field === "go") rect(x, y+3, dx-10, 92, "soft");
          text(s[field], x+10, y, dx-30, 95, 21, field === "go" ? "accent" : "ink", field === "go");
        });
      });
    } else if (kind === "tree") {
      const parts = b.branches;
      if (!rowsOf(parts, 4) || parts.some(p => p.leaves != null && !rowsOf(p.leaves, 3))) return [];
      headings(b.headers || ["全体", "主な要素", "内訳"], [[0, 266], [334, 320], [732, 468]]);
      const count = parts.reduce((n, part) => n + (part.leaves?.length || 1), 0);
      if (count > 6) return [];
      const space = 18, dy = (338 - space * (parts.length - 1)) / count;
      let top = 55;
      const centers = parts.map(part => {
        const leaves = part.leaves || [];
        const rows = Math.max(1, leaves.length);
        const y = top + dy * rows / 2;
        const h = Math.min(94, dy * rows - 6);
        rect(334, y - h / 2, 320, h, "soft");
        text(part.label, 348, y - h / 2, numeric ? 200 : 292, h, 22, "ink", true);
        if (numeric) text(number(part.value), 552, y - h / 2, 86, h, 27, "accent", true, "right");
        if (leaves.length) {
          const ys = leaves.map((leaf, i) => {
            const cy = top + dy * (i + 0.5);
            text(leaf.label, 738, cy - dy / 2, numeric ? 360 : 455, dy, 20);
            if (numeric) text(number(leaf.value), 1100, cy - dy / 2, 92, dy, 22, "ink", true, "right");
            if (i) line(732, cy - dy / 2, 468, 0, "line");
            return cy;
          });
          fork(654, 720, ys);
        } else {
          line(654, y, 66, 0);
          text(part.detail, 738, y - h / 2, 455, h, 20);
        }
        top += dy * rows + space;
        return y;
      });
      root(fork(266, 334, centers), b.root, 266);
    } else if (kind === "causal") {
      if (!rowsOf(b.paths, 3)) return [];
      headings(["施策", "起こりうる変化", "影響の仮説", "検証する指標"], [[0, 226], [296, 284], [646, 268], [958, 242]]);
      const dy = 342 / b.paths.length;
      const centers = b.paths.map((p, i) => {
        const y = 53 + (i + 0.5) * dy, h = Math.min(98, dy - 14);
        rect(296, y - h / 2, 284, h, "soft");
        text(p.via, 306, y - h / 2, 264, h, 21, "ink", true, "center");
        line(592, y, 40, 0, "mute2", true);
        text(p.effect, 646, y - h / 2, 268, h, 22, p.risk ? "neg" : "accent", true);
        text(p.measure, 958, y - h / 2, 242, h, 19);
        if (i) line(646, y - dy / 2, 554, 0, "line");
        return y;
      });
      root(fork(226, 285, centers, true), b.trigger, 226);
    }
    return marks;
  }
  if (typeof module !== "undefined" && module.exports) module.exports = layout;
  else window.slideDiagram = layout;
})();
