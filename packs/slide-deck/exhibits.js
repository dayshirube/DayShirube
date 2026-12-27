// Exhibits drawn with plain shapes (not native charts) so that Quick Look, Keynote and
// PowerPoint all show the same thing, and so we control the consulting-style details:
// one highlighted element, direct labels instead of legends, zero baseline, no gridlines.
"use strict";

(function () {
function exhibits(ctx) {
  const { pptx, C, T, ems, fit } = ctx;
  const K = ctx.compact ? 0.65 : 1;              // room for axis and value labels (smaller inside panels)
  const roomy = !!ctx.roomy;                     // a slide to present: rows and text may grow into the free height
  const S = pptx.ShapeType;
  const box = (slide, x, y, w, h, color, o = {}) =>
    slide.addShape(o.shape || S.rect, { x, y, w, h, fill: { color }, line: { color: o.line || color, width: o.lw || 0.75 }, ...(o.extra || {}) });
  const hline = (slide, x, y, w, color, width = 0.75, dash) =>
    slide.addShape(S.line, { x, y, w, h: 0, line: { color, width, ...(dash ? { dashType: dash } : {}) } });
  const vline = (slide, x, y, h, color, width = 0.75, dash) =>
    slide.addShape(S.line, { x, y, w: 0, h, line: { color, width, ...(dash ? { dashType: dash } : {}) } });
  const seg = (slide, x1, y1, x2, y2, color, width = 2, o = {}) =>
    slide.addShape(S.line, { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1),
      flipV: (y2 < y1) !== (x2 < x1), line: { color, width, ...o } });

  const num = (v) => (typeof v === "number" ? v : Number(String(v ?? "").replace(/[^\d.\-]/g, "")) || 0);
  const fmt = (v, b) => {
    if (b.format === "raw") return String(v);
    const n = num(v), d = Number.isInteger(b.decimals) ? b.decimals : (Math.abs(n) < 10 && !Number.isInteger(n) ? 1 : 0);
    return n.toLocaleString("ja-JP", { minimumFractionDigits: d, maximumFractionDigits: d }) + (b.suffix || "");
  };
  // highlight: index, category name, or list of them
  const isHi = (b, i, cat) => {
    const h = b.highlight;
    if (h == null) return null;
    const list = Array.isArray(h) ? h : [h];
    return list.some((x) => x === i || x === cat);
  };
  const seriesOf = (b) => (Array.isArray(b.series) && b.series.length ? b.series : [{ name: "", values: b.values || [] }])
    .map((s) => ({ name: s.name || "", values: (s.values || []).map(num) }));
  const palette = (n) => [C.accent, C.mute2, C.mute, C.soft2].slice(0, Math.max(1, n));

  function unitLabel(slide, a, b) {
    if (!b.unit) return 0;
    slide.addText(`（${b.unit}）`, T({ x: a.x, y: a.y, w: a.w, h: 0.3, fontSize: 11, color: C.sub }));
    return 0.38;
  }

  function legend(slide, x, y, w, series, colors) {
    let cx = x;
    series.forEach((s, i) => {
      if (!s.name) return;
      box(slide, cx, y + 0.08, 0.16, 0.16, colors[i]);
      const tw = ems(s.name) * 12 / 72 + 0.25;
      slide.addText(s.name, T({ x: cx + 0.24, y, w: tw, h: 0.32, fontSize: 12, color: C.sub, valign: "middle" }));
      cx += tw + 0.45;
    });
    return series.some((s) => s.name) ? 0.42 : 0;
  }

  // Delta bracket between two bars: from the top of bar i to bar j, label in a pill.
  function deltaMark(slide, bx, tops, d) {
    if (!d || d.from == null || d.to == null) return;
    const i = d.from, j = d.to;
    if (bx[i] == null || bx[j] == null) return;
    const y = Math.min(tops[i], tops[j]) - 0.45;
    vline(slide, bx[i], y, tops[i] - y - 0.32, C.sub, 1);
    vline(slide, bx[j], y, tops[j] - y - 0.32, C.sub, 1);
    hline(slide, bx[i], y, bx[j] - bx[i], C.sub, 1);
    const label = d.label || "";
    const w = Math.max(0.9, ems(label) * 13 / 72 + 0.35);
    box(slide, (bx[i] + bx[j]) / 2 - w / 2, y - 0.2, w, 0.4, C.bg, { shape: S.roundRect, line: C.sub, extra: { rectRadius: 0.2 } });
    slide.addText(label, T({ x: (bx[i] + bx[j]) / 2 - w / 2, y: y - 0.2, w, h: 0.4, fontSize: 13, bold: true, align: "center", valign: "middle" }));
  }

  function column(slide, a, b) {
    const series = seriesOf(b), cats = b.categories || [];
    const n = cats.length || series[0].values.length;
    const stacked = !!b.stacked && series.length > 1;
    const colors = palette(series.length);
    let top = a.y + unitLabel(slide, a, b);
    if (series.length > 1) top += legend(slide, a.x, top, a.w, series, colors);
    if (b.delta) top += 0.5;
    const labelH = 0.5 * K, valueH = 0.34 * K;
    const baseY = a.y + a.h - labelH, plotH = baseY - top - valueH;
    const totals = cats.map((_, i) => stacked ? series.reduce((k, s) => k + Math.max(0, s.values[i] || 0), 0) : Math.max(...series.map((s) => s.values[i] || 0)));
    const max = Math.max(...totals, 0) || 1;
    const slot = a.w / n, groupW = slot * (series.length > 1 && !stacked ? 0.78 : 0.56);
    const bw = stacked ? groupW : groupW / series.length;
    const centers = [], tops = [];
    const valSize = n > 10 ? 10 : roomy && n <= 6 ? 15 : 12, catSize = roomy && n <= 6 ? 14 : 12;
    cats.forEach((cat, i) => {
      const x0 = a.x + slot * i + (slot - groupW) / 2;
      const hi = isHi(b, i, cat);
      let acc = 0;
      series.forEach((s, k) => {
        const v = s.values[i] || 0, h = plotH * Math.max(0, v) / max;
        const color = series.length === 1 ? (hi === false ? C.mute : C.accent) : colors[k];
        const x = stacked ? x0 : x0 + bw * k, y = baseY - (stacked ? acc + h : h);
        if (h > 0) box(slide, x, y, bw, h, color);
        if (stacked) {
          if (h > 0.28) slide.addText(fmt(v, b), T({ x, y, w: bw, h, fontSize: 10, color: color === C.accent ? C.onAccent : color === C.mute2 ? "FFFFFF" : C.ink, align: "center", valign: "middle" }));
          acc += h;
        } else {
          slide.addText(fmt(v, b), T({ x: x - 0.2, y: y - valueH, w: bw + 0.4, h: valueH, fontSize: valSize, bold: hi === true, align: "center", valign: "bottom" }));
        }
      });
      if (stacked) slide.addText(fmt(totals[i], b), T({ x: x0 - 0.2, y: baseY - plotH * totals[i] / max - valueH, w: groupW + 0.4, h: valueH, fontSize: valSize, bold: true, align: "center", valign: "bottom" }));
      centers.push(x0 + groupW / 2);
      tops.push(baseY - plotH * totals[i] / max - (stacked ? valueH : valueH));
      slide.addText(String(cat), T({ x: a.x + slot * i, y: baseY + 0.08, w: slot, h: labelH - 0.08, fontSize: fit(cat, catSize, slot, roomy ? 1 : 2, 9), color: hi === true ? C.ink : C.sub, bold: hi === true, align: "center" }));
    });
    hline(slide, a.x, baseY, a.w, C.sub, 1);
    deltaMark(slide, centers, tops, b.delta);
  }

  function bar(slide, a, b) {
    const series = seriesOf(b), vals = series[0].values, cats = b.categories || [];
    let top = a.y + unitLabel(slide, a, b);
    const n = cats.length, rowH = Math.min(roomy ? 0.95 : 0.62, (a.y + a.h - top) / Math.max(1, n));
    const labelW = Math.min(3.2, a.w * 0.3), valW = 1.1;
    const plotW = a.w - labelW - valW - 0.15, max = Math.max(...vals.map((v) => Math.abs(v)), 0) || 1;
    const size = rowH < 0.42 ? 11 : roomy && rowH > 0.6 ? 16 : 13;
    cats.forEach((cat, i) => {
      const y = top + rowH * i, hi = isHi(b, i, cat), v = vals[i] || 0;
      const w = plotW * Math.abs(v) / max;
      slide.addText(String(cat), T({ x: a.x, y, w: labelW - 0.15, h: rowH, fontSize: roomy ? fit(cat, size, labelW - 0.15, rowH > 0.6 ? 2 : 1, 11) : size, bold: hi === true, align: "right", valign: "middle" }));
      if (w > 0) box(slide, a.x + labelW, y + rowH * 0.18, w, rowH * 0.64, hi === false ? C.mute : C.accent);
      slide.addText(fmt(v, b), T({ x: a.x + labelW + w + 0.1, y, w: valW, h: rowH, fontSize: size, bold: hi === true, valign: "middle" }));
    });
    vline(slide, a.x + labelW, top, rowH * n, C.sub, 1);
  }

  function line(slide, a, b) {
    const series = seriesOf(b), cats = b.categories || [];
    const n = cats.length;
    let top = a.y + unitLabel(slide, a, b) + 0.2;
    const endW = ctx.compact ? 1.2 : 1.7, labelH = 0.45 * K;
    const baseY = a.y + a.h - labelH, plotW = a.w - endW, plotH = baseY - top;
    const all = series.flatMap((s) => s.values);
    let min = Math.min(...all), max = Math.max(...all);
    if (b.zero !== false && min > 0) min = 0;
    if (max === min) max = min + 1;
    const step = plotW / Math.max(1, n - 1);
    const X = (i) => a.x + (n === 1 ? plotW / 2 : step * i), Y = (v) => baseY - plotH * (v - min) / (max - min);
    const colors = series.length === 1 ? [C.accent] : series.map((_, k) => (isHi(b, k, series[k].name) === false ? C.mute : k === 0 ? C.accent : [C.mute2, C.mute][(k - 1) % 2]));
    hline(slide, a.x, baseY, plotW, C.sub, 1);
    cats.forEach((cat, i) => slide.addText(String(cat), T({ x: X(i) - step / 2, y: baseY + 0.08, w: Math.max(step, 0.8), h: labelH - 0.08, fontSize: n > 12 ? 9 : roomy ? 13 : 11, color: C.sub, align: "center" })));
    // End labels (value + series name) pushed apart so close lines do not print on top of each other.
    const endY = series.map((s) => Y(s.values[s.values.length - 1]));
    const order = endY.map((y, k) => k).sort((p, q) => endY[p] - endY[q]), gapY = 0.5;
    for (let j = 1; j < order.length; j++) endY[order[j]] = Math.max(endY[order[j]], endY[order[j - 1]] + gapY);
    const over = order.length ? endY[order[order.length - 1]] - (baseY - 0.1) : 0;
    if (over > 0) order.forEach((k) => { endY[k] -= over; });
    series.forEach((s, k) => {
      const c = colors[k], w = k === 0 ? 3 : 2;
      for (let i = 1; i < s.values.length; i++) seg(slide, X(i - 1), Y(s.values[i - 1]), X(i), Y(s.values[i]), c, w);
      const last = s.values.length - 1;
      [0, last].forEach((i) => {
        if (i < 0) return;
        box(slide, X(i) - 0.07, Y(s.values[i]) - 0.07, 0.14, 0.14, c, { shape: S.ellipse });
        if (i === 0 && k === 0) slide.addText(fmt(s.values[i], b), T({ x: X(i) - 0.6, y: Y(s.values[i]) - 0.4, w: 1.2, h: 0.3, fontSize: 11, color: C.sub, align: "center" }));
      });
      slide.addText([{ text: fmt(s.values[last], b), options: { bold: true, fontSize: 14, color: c === C.mute ? C.sub : c, breakLine: !!s.name } }, ...(s.name ? [{ text: s.name, options: { fontSize: 11, color: C.sub } }] : [])],
        T({ x: X(last) + 0.15, y: endY[k] - 0.3, w: endW - 0.2, h: 0.6, valign: "middle" }));
    });
    (b.marks || []).forEach((m) => {
      const i = typeof m.at === "number" ? m.at : cats.indexOf(m.at);
      if (i < 0) return;
      vline(slide, X(i), top, baseY - top, C.sub, 1, "dash");
      slide.addText(m.label || "", T({ x: X(i) + 0.08, y: top - 0.05, w: 2.4, h: 0.3, fontSize: 11, color: C.sub }));
    });
  }

  function waterfall(slide, a, b) {
    const cats = b.categories || [], vals = (b.values || seriesOf(b)[0].values).map(num);
    // Keep fractional changes visible even when the totals are above ten.
    if ((b.netChange || b.forecast) && b.decimals == null && !b.format) {
      const places = vals.map(v => {
        const [mantissa, exponent = "0"] = String(v).split("e");
        return (mantissa.split(".")[1] || "").length - Number(exponent);
      });
      b = { ...b, decimals: Math.min(20, Math.max(0, ...places)) };
    }
    const totals = new Set((b.totals || [0, cats.length - 1]).map((t) => (typeof t === "number" ? t : cats.indexOf(t))));
    let top = a.y + unitLabel(slide, a, b);
    const labelH = 0.5 * K, valueH = 0.32 * K, baseY = a.y + a.h - labelH;
    // Reserve a separate lane above the highest bar, including intermediate peaks.
    const laneY = top + 0.26;
    if (b.netChange) top += 0.72;
    // running levels
    let run = 0; const spans = cats.map((_, i) => {
      if (totals.has(i)) { run = vals[i]; return [0, vals[i]]; }
      const from = run; run += vals[i]; return [from, run];
    });
    const hiV = Math.max(...spans.flat(), 0), loV = Math.min(...spans.flat(), 0);
    const plotH = baseY - top - valueH, Y = (v) => baseY - plotH * (v - loV) / ((hiV - loV) || 1);
    const slot = a.w / cats.length, bw = slot * 0.6;
    if (b.netChange) {
      const left = a.x + slot / 2, right = a.x + a.w - slot / 2;
      const diff = vals[vals.length - 1] - vals[0];
      const sign = diff > 0 ? "+" : diff < 0 ? "−" : "";
      const label = sign + fmt(Math.abs(diff), { ...b, suffix: "" }) + " " + b.unit;
      const size = fit(label, 20, (right - left) * 0.65, 1, 13);
      const gap = Math.min((right - left) * 0.74, ems(label) * size / 72 + 0.6);
      const mid = (left + right) / 2;
      hline(slide, left, laneY, mid - gap / 2 - left, C.accent, 1.3);
      hline(slide, mid + gap / 2, laneY, right - mid - gap / 2, C.accent, 1.3);
      for (const [x, index] of [[left, 0], [right, vals.length - 1]]) {
        vline(slide, x, laneY, Y(Math.max(0, vals[index])) - valueH - laneY - 0.06, C.accent, 1.3);
      }
      slide.addText(label, T({ x: mid - gap / 2, y: laneY - 0.23, w: gap, h: 0.46, fontSize: size,
        bold: true, color: C.accent, align: "center", valign: "middle" }));
    }
    cats.forEach((cat, i) => {
      const [p, q] = spans[i], x = a.x + slot * i + (slot - bw) / 2;
      const isT = totals.has(i), up = q >= p;
      const good = b.good === "down" ? !up : up;     // e.g. costs or hours: going down is good
      const color = isT ? C.accent : good ? C.pos : C.neg;
      const y1 = Y(Math.max(p, q)), y2 = Y(Math.min(p, q));
      const estimated = b.forecast && i === cats.length - 1;
      box(slide, x, y1, bw, Math.max(0.02, y2 - y1), estimated ? C.soft : color,
        estimated ? { line: C.accent, lw: 2 } : {});
      const label = isT ? fmt(q, b) : (up ? "+" : "−") + fmt(Math.abs(q - p), b);
      slide.addText(label, T({ x: x - 0.2, y: y1 - valueH, w: bw + 0.4, h: valueH, fontSize: roomy ? 15 : 12, bold: isT, color: isT ? C.ink : color, align: "center", valign: "bottom" }));
      if (i < cats.length - 1) hline(slide, x + bw, Y(q), slot - bw, C.sub, 0.75, "dash");
      slide.addText(String(cat), T({ x: a.x + slot * i, y: baseY + 0.08, w: slot, h: labelH - 0.08, fontSize: roomy ? fit(cat, 14, slot, 1, 11) : fit(cat, 12, slot, 2, 9), color: C.sub, align: "center" }));
    });
    hline(slide, a.x, Y(0), a.w, C.sub, 1);
  }

  function chart(slide, a, b) {
    const type = b.type || "column";
    if (b.editable && type !== "waterfall") {
      if (slide.staticChart) return slide.staticChart(layer => chart(layer, a, { ...b, editable: false }));
      if (!ctx.preview) return native(slide, a, b);
    }
    ({ column, stacked: column, bar, line, waterfall }[type] || column)(slide, a, type === "stacked" ? { ...b, stacked: true } : b);
  }

  // Number format for data labels: decimals and suffix as in fmt().
  const formatCode = (b, series) => {
    const all = series.flatMap((s) => s.values);
    const d = Number.isInteger(b.decimals) ? b.decimals : all.some((v) => Math.abs(v) < 10 && !Number.isInteger(v)) ? 1 : 0;
    return "#,##0" + (d ? "." + "0".repeat(d) : "") + (b.suffix ? `"${String(b.suffix).replace(/"/g, "")}"` : "");
  };

  // Native chart styled like the drawn ones: one accent, the rest grey, value labels, no gridlines.
  // Colour helpers for native charts.
  const rgb = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const lum = (h) => { const [r, g, b] = rgb(h).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (x, y) => { const [p, q] = [lum(x), lum(y)].sort((m, n) => n - m); return (p + 0.05) / (q + 0.05); };
  const hueGap = (x, y) => { const [a1, a2] = [rgb(x), rgb(y)].map(([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b)); return Math.abs(a1 - a2) > 0.25; };
  // Axis step of 1, 2 or 5 × 10^n giving about four to six ticks.
  const niceStep = (range) => {
    const raw = (range || 1) / 5, mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * mag;
  };

  function native(slide, a, b) {
    const type = b.type || "column", series = seriesOf(b), cats = (b.categories || []).map(String);
    const top = unitLabel(slide, a, b);
    const font = T({}).fontFace;
    const multi = series.length > 1;
    let colors = palette(series.length);
    if (!multi && type !== "line") colors = cats.map((c, i) => (isHi(b, i, c) === false ? C.mute : C.accent));
    if (!multi && type !== "line" && colors.length === 1) colors = [colors[0], colors[0]];   // keep per-bar colours on
    const line = type === "line";
    const opts = {
      x: a.x, y: a.y + top, w: a.w, h: a.h - top,
      chartColors: colors,
      catAxisLabelColor: C.sub, catAxisLabelFontSize: 12, catAxisLabelFontFace: font,
      catAxisLineShow: true, catAxisLineColor: C.sub, catAxisMajorTickMark: "none",
      valAxisHidden: !line, valAxisLabelColor: C.sub, valAxisLabelFontSize: 11, valAxisLabelFontFace: font,
      valAxisLineShow: false, valAxisMajorTickMark: "none",
      valGridLine: line ? { color: C.line, size: 0.5 } : { style: "none" },
      catGridLine: { style: "none" },
      showValue: !line, dataLabelColor: type === "stacked" ? "FFFFFF" : C.ink, dataLabelFontSize: 11, dataLabelFontFace: font,
      dataLabelFormatCode: formatCode(b, series), dataLabelPosition: type === "stacked" ? "ctr" : "outEnd",
      showLegend: multi, legendPos: "t", legendFontSize: 11, legendColor: C.sub, legendFontFace: font,
      plotArea: { fill: { color: C.bg } },
    };
    if (!line) Object.assign(opts, { barDir: type === "bar" ? "bar" : "col", barGapWidthPct: 60, valAxisMinVal: 0,
      barGrouping: type === "stacked" ? "stacked" : "clustered" });
    if (type === "stacked") {
      // Segments must differ from each other and keep the in-bar labels readable.
      const label = C.onAccent, picked = [C.accent];
      for (const c of [C.mute2, C.ink, C.dark, C.sub, C.mute]) {
        if (picked.length >= series.length) break;
        if (contrast(c, label) >= 3 && picked.every((p) => Math.abs(lum(p) - lum(c)) > 0.06 || hueGap(p, c))) picked.push(c);
      }
      while (picked.length < series.length) picked.push(C.mute2);
      Object.assign(opts, { chartColors: picked, dataLabelColor: label });
    }
    if (type === "bar") {
      opts.catAxisOrientation = "maxMin";       // first category on top, as in the drawn version
      // Keynote does not make room for long category names, so fix the plot area.
      const em = 12 / 72, longest = Math.max(...cats.map((c) => [...c].reduce((n, ch) => n + (ch.charCodeAt(0) > 0xff ? 1 : 0.55), 0)), 1);
      const lw = Math.min(a.w * 0.4, longest * em + 0.25), vw = 0.6;
      opts.layout = { x: lw / a.w, y: 0.02, w: Math.max(0.3, 1 - (lw + vw) / a.w), h: 0.96 };
    }
    if (line) {
      const all = series.flatMap((s) => s.values), lo = b.zero === false ? Math.min(...all) : 0, step = niceStep(Math.max(...all) - lo);
      Object.assign(opts, { lineSize: 2.25, lineDataSymbol: "circle", lineDataSymbolSize: 6, valAxisMajorUnit: step,
        valAxisMinVal: b.zero === false ? Math.floor(lo / step) * step : 0, valAxisMaxVal: Math.ceil(Math.max(...all) / step) * step,
        valAxisLabelFormatCode: step < 1 ? "0.0" : "#,##0" });
    }
    const data = series.map((s) => ({ name: s.name || b.unit || "値", labels: cats, values: s.values }));
    slide.addChart(line ? pptx.ChartType.line : pptx.ChartType.bar, data, opts);
  }

  // 2x2 matrix. x/y: { label, low, high }. quadrants: [tl, tr, bl, br] names. items: [{ label, x, y, highlight }] with x, y in 0..1.
  function matrix(slide, a, b) {
    const ax = b.x || {}, ay = b.y || {};
    const side = Math.min(a.h - 0.45, a.w - 1.2);
    const x0 = a.x + 1.0 + (a.w - 1.0 - side) / 2, y0 = a.y, half = side / 2;
    const band = 0.5 / side;                        // share of the side kept free for quadrant names
    const focus = { tl: 0, tr: 1, bl: 2, br: 3 }[b.focus];
    [[0, 0], [1, 0], [0, 1], [1, 1]].forEach(([cx, cy], q) => {
      box(slide, x0 + cx * half, y0 + cy * half, half, half, q === focus ? C.soft : C.bg, { line: C.line });
      // Quadrant names sit in a band on the outer edge; items are kept out of that band.
      const name = (b.quadrants || [])[q];
      if (name) slide.addText(name, T({ x: x0 + cx * half + 0.12, y: cy ? y0 + side - 0.42 : y0 + 0.1, w: half - 0.24, h: 0.32, fontSize: 13, bold: true, color: q === focus ? C.accent : C.sub, align: cx ? "right" : "left", valign: "middle" }));
    });
    // axes
    seg(slide, x0, y0 + side, x0 + side + 0.05, y0 + side, C.sub, 1.25, { endArrowType: "triangle" });
    seg(slide, x0, y0 + side, x0, y0 - 0.05, C.sub, 1.25, { endArrowType: "triangle" });
    slide.addText(ax.label || "", T({ x: x0, y: y0 + side + 0.08, w: side, h: 0.35, fontSize: 12, bold: true, align: "center" }));
    if (ax.low) slide.addText(ax.low, T({ x: x0, y: y0 + side + 0.08, w: 1.6, h: 0.35, fontSize: 11, color: C.sub }));
    if (ax.high) slide.addText(ax.high, T({ x: x0 + side - 1.6, y: y0 + side + 0.08, w: 1.6, h: 0.35, fontSize: 11, color: C.sub, align: "right" }));
    // Rotated text is not drawn by Quick Look, so the y label stays horizontal beside the axis.
    slide.addText(ay.label || "", T({ x: x0 - 1.0, y: y0 + side / 2 - 0.2, w: 0.9, h: 0.4, fontSize: 12, bold: true, align: "right", valign: "middle" }));
    if (ay.high) slide.addText(ay.high, T({ x: x0 - 1.0, y: y0, w: 0.9, h: 0.3, fontSize: 11, color: C.sub, align: "right" }));
    if (ay.low) slide.addText(ay.low, T({ x: x0 - 1.0, y: y0 + side - 0.3, w: 0.9, h: 0.3, fontSize: 11, color: C.sub, align: "right", valign: "bottom" }));
    (b.items || []).forEach((it) => {
      const px = x0 + side * Math.min(0.96, Math.max(0.04, num(it.x)));
      const py = y0 + side * (1 - (band + (1 - 2 * band) * Math.min(1, Math.max(0, num(it.y)))));
      const r = it.size ? 0.12 + 0.28 * Math.min(1, num(it.size)) : 0.14, hi = it.highlight;
      box(slide, px - r, py - r, r * 2, r * 2, hi ? C.accent : C.mute2, { shape: S.ellipse, line: C.bg });
      const right = px < x0 + side * 0.62;
      slide.addText(it.label || "", T({ x: right ? px + r + 0.06 : px - r - 2.26, y: py - 0.18, w: 2.2, h: 0.36, fontSize: 12, bold: !!hi, align: right ? "left" : "right", valign: "middle" }));
    });
  }

  // Roadmap: periods: ["1月", …], rows: [{ name, start, end, label, highlight }] (indexes, end inclusive), milestones: [{ at, label }]
  function timeline(slide, a, b) {
    const periods = b.periods || [], rows = b.rows || [], ms = b.milestones || [];
    const nameW = Math.min(3, a.w * 0.24), gx = a.x + nameW, gw = a.w - nameW, cw = gw / Math.max(1, periods.length);
    const headH = 0.4, msH = ms.length ? 0.75 : 0;
    const rowH = Math.min(roomy ? 1 : 0.7, (a.h - headH - msH) / Math.max(1, rows.length)), up = roomy && rowH > 0.6 ? 3 : 0;
    periods.forEach((p, i) => {
      slide.addText(String(p), T({ x: gx + cw * i, y: a.y, w: cw, h: headH, fontSize: up ? fit(p, 14, cw, 1, 12) : 12, bold: true, color: C.sub, align: "center", valign: "middle" }));
      if (i) vline(slide, gx + cw * i, a.y + headH, rowH * rows.length + msH, C.line, 0.75, "dash");
    });
    hline(slide, a.x, a.y + headH, a.w, C.sub, 1);
    const idx = (v) => (typeof v === "number" ? v : Math.max(0, periods.indexOf(v)));
    rows.forEach((r, i) => {
      const y = a.y + headH + rowH * i;
      slide.addText(r.name || "", T({ x: a.x, y, w: nameW - 0.15, h: rowH, fontSize: up ? fit(r.name, 13 + up, nameW - 0.15, 2, 13) : 13, bold: true, valign: "middle" }));
      const s = idx(r.start), e = idx(r.end ?? r.start);
      const x = gx + cw * s + 0.05, w = cw * (e - s + 1) - 0.1;
      box(slide, x, y + rowH * 0.18, w, rowH * 0.64, r.highlight ? C.accent : C.soft2, { shape: S.roundRect, extra: { rectRadius: 0.06 } });
      if (r.label) slide.addText(r.label, T({ x: x + 0.1, y: y + rowH * 0.18, w: w - 0.2, h: rowH * 0.64, fontSize: fit(r.label, 12 + up, w - 0.2, 1, 9), color: r.highlight ? C.onAccent : C.ink, valign: "middle" }));
      hline(slide, a.x, y + rowH, a.w, C.line, 0.5);
    });
    const my = a.y + headH + rowH * rows.length + 0.12;
    ms.forEach((m) => {
      const at = idx(m.at) + (typeof m.at === "number" && !Number.isInteger(m.at) ? 0 : 0.5);
      const cx = gx + cw * at;
      box(slide, cx - 0.12, my, 0.24, 0.24, m.highlight ? C.accent : C.ink, { shape: S.diamond });
      slide.addText(m.label || "", T({ x: cx - 1.1, y: my + 0.28, w: 2.2, h: 0.32, fontSize: up ? 13 : 11, bold: !!m.highlight, align: "center" }));
    });
    if (ms.length) slide.addText("節目", T({ x: a.x, y: my, w: nameW - 0.15, h: 0.3, fontSize: 12, color: C.sub }));
  }

  // Harvey ball: level 0..4
  function harvey(slide, cx, cy, r, level, color) {
    slide.addShape(S.ellipse, { x: cx - r, y: cy - r, w: 2 * r, h: 2 * r, fill: { color: C.bg }, line: { color, width: 1.25 } });
    if (level >= 4) slide.addShape(S.ellipse, { x: cx - r, y: cy - r, w: 2 * r, h: 2 * r, fill: { color }, line: { color, width: 1.25 } });
    else if (level > 0) {
      // Polygon wedge: preset pie/arc shapes are not drawn by Quick Look.
      const pts = [{ x: r, y: r }, { x: r, y: 0 }];
      for (let deg = 6; deg <= 90 * level; deg += 6) {
        const t = (deg - 90) * Math.PI / 180;
        pts.push({ x: r + r * Math.cos(t), y: r + r * Math.sin(t) });
      }
      pts.push({ close: true });
      slide.addShape(S.custGeom, { x: cx - r, y: cy - r, w: 2 * r, h: 2 * r, points: pts, fill: { color }, line: { color, width: 0.5 } });
    }
  }

  // Table drawn cell by cell: thin rules, numbers right-aligned, one highlighted column or row, Harvey balls (H0–H4).
  function table(slide, a, b) {
    const head = b.head || [], rows = b.rows || [];
    const cols = Math.max(head.length, ...rows.map((r) => r.length), 1);
    const weights = Array.from({ length: cols }, (_, i) => num((b.widths || [])[i]) || (i === 0 ? 1.4 : 1));
    const total = weights.reduce((k, v) => k + v, 0), cw = weights.map((v) => a.w * v / total);
    const xs = cw.map((_, i) => a.x + cw.slice(0, i).reduce((k, v) => k + v, 0));
    const isNum = (v) => /^[\s+\-−▲△]?[\d,.]+\s*(%|％|円|万円|億円|件|人|社|倍|pt|時間|分|日|か月)?$/.test(String(v ?? "").trim());
    const hiCol = typeof b.highlight?.col === "number" ? b.highlight.col : head.indexOf(b.highlight?.col);
    const hiRow = typeof b.highlight?.row === "number" ? b.highlight.row : -1;
    const colAlign = Array.from({ length: cols }, (_, i) => {
      if (Array.isArray(b.align) && ["left", "center", "right"].includes(b.align[i])) return b.align[i];   // set by hand
      if (i === 0) return "left";
      const cells = rows.map((r) => String(r[i] ?? "").trim()).filter(Boolean);
      if (cells.length && cells.every((v) => isNum(v))) return "right";
      if (cells.every((v) => /^H[0-4]$/.test(v) || /^[◎○△×✓－-]$/.test(v) || ems(v) <= 6)) return "center";
      return "left";
    });
    let size = rows.length > 8 ? 12 : 14;
    const lines = (text, w, sz, k = 1) => Math.max(1, Math.ceil(ems(text) / Math.max(1, ((w - 0.2) * 72 * k) / sz)));
    const heights = (sz) => rows.map((r) => Math.max(0.42, ...r.map((c, i) => lines(c, cw[i], sz) * sz * 1.45 / 72 + 0.18)));
    const headH = (sz) => Math.max(0.42, ...head.map((c, i) => lines(c, cw[i], sz) * sz * 1.45 / 72 + 0.16));
    let hs = heights(size);
    while (size > 10 && headH(size) + hs.reduce((k, v) => k + v, 0) > a.h) { size -= 1; hs = heights(size); }
    // Free height goes to larger text first, then to taller rows (the table fills at most 85% of the body).
    if (roomy) {
      const total = (sz) => headH(sz) + heights(sz).reduce((k, v) => k + v, 0), lineCount = (sz, k) => rows.reduce((sum, r) => r.reduce((m, c, i) => m + lines(c, cw[i], sz, k), sum), 0);
      const start = lineCount(size);
      while (size < 17 && total(size + 1) <= a.h * 0.85 && lineCount(size + 1, 0.96) <= start) size += 1;
      hs = heights(size);
      const sum = hs.reduce((k, v) => k + v, 0), stretch = Math.min(1.55, (a.h * 0.85 - headH(size)) / sum);
      if (stretch > 1) hs = hs.map((v) => v * stretch);
    }
    const hh = head.length ? headH(size) : 0;
    const tableH = hh + hs.reduce((k, v) => k + v, 0);
    if (hiCol >= 0) box(slide, xs[hiCol], a.y, cw[hiCol], tableH, C.soft);
    let y = a.y;
    if (head.length) {
      head.forEach((h, i) => slide.addText(String(h ?? ""), T({ x: xs[i] + 0.1, y, w: cw[i] - 0.2, h: hh, fontSize: size, bold: true, color: i === hiCol ? C.accent : C.ink, align: colAlign[i], valign: "bottom", margin: [0, 0, 4, 0] })));
      y += hh;
      hline(slide, a.x, y, a.w, C.ink, 1.5);
    }
    rows.forEach((r, ri) => {
      const h = hs[ri];
      if (ri === hiRow) box(slide, a.x, y, a.w, h, C.soft);
      r.forEach((c, i) => {
        const v = String(c ?? ""), m = v.match(/^H([0-4])$/);
        if (m) return harvey(slide, xs[i] + cw[i] / 2, y + h / 2, Math.min(roomy ? 0.2 : 0.15, h * 0.3), Number(m[1]), i === hiCol || ri === hiRow ? C.accent : C.ink);
        const marks = /^[◎○△×✓－-]$/.test(v);
        slide.addText(v, T({ x: xs[i] + 0.1, y, w: cw[i] - 0.2, h, fontSize: marks ? size + 4 : size, bold: i === 0 || ri === hiRow, color: marks && v === "◎" ? C.accent : C.ink,
          align: colAlign[i], valign: "middle" }));
      });
      y += h;
      hline(slide, a.x, y, a.w, C.line, 0.75);
    });
    if (b.legend !== false && rows.some((r) => r.some((c) => /^H[0-4]$/.test(String(c))))) {
      const ly = Math.min(y + 0.12, a.y + a.h - 0.28);
      let lx = a.x + a.w;
      [[0, "なし"], [2, "一部"], [4, "十分"]].forEach(([lv, label]) => {
        lx -= 0.75;
        slide.addText(label, T({ x: lx + 0.22, y: ly, w: 0.55, h: 0.26, fontSize: 10, color: C.sub, valign: "middle" }));
        harvey(slide, lx + 0.09, ly + 0.13, 0.08, lv, C.sub);
      });
    }
  }

  return { chart, matrix, timeline, table, harvey, box, hline, vline, num, fmt };
};

if (typeof module !== "undefined" && module.exports) module.exports = exhibits;
else window.slideExhibits = exhibits;
})();
