// Inspect the editable shapes emitted by charts.cjs without starting PowerPoint.
"use strict";
const assert = require("node:assert/strict");
const C = { accent: "00745D", soft: "DFEFE7", ink: "102F2B", sub: "526862", pos: "008564", neg: "AC4C32" };
const chart = require("./charts.cjs")({
  pptx: { ShapeType: { line: "line", rect: "rect" } }, C,
  T: o => o, fit: (_, size) => size, ems: t => t.length,
}).chart;

function render(values, options = {}) {
  const texts = [], bars = [], lines = [];
  const slide = {
    addText: (label, opts) => texts.push({ label, ...opts }),
    addShape: (kind, opts) => (kind === "rect" ? bars : lines).push(opts),
  };
  chart(slide, { x: 0, y: 0, w: 12, h: 4 }, {
    type: "waterfall", categories: values.map((_, i) => String(i)), values, unit: "h",
    netChange: true, forecast: true, ...options,
  });
  for (const o of [...texts, ...bars, ...lines]) {
    assert.ok(o.x >= 0 && o.y >= 0 && o.w >= 0 && o.h >= 0);
    assert.ok(o.x + o.w <= 12.01 && o.y + o.h <= 4.01);
  }
  return { texts, bars, lines };
}

for (const [values, label] of [
  [[480, -90, 25, 5, 420], "−60 h"], [[10, 12, -1, 21], "+11 h"],
  [[0, 2, -2, 0], "0 h"], [[8, -10, -2], "−10 h"], [[15.25, -0.05, 15.2], "−0.05 h"],
]) {
  const { texts, bars, lines } = render(values);
  const delta = texts.find(o => o.label === label);
  assert.ok(delta && bars.every(b => b.y >= delta.y + delta.h));
  assert.equal(bars.length, values.length);
  assert.equal(bars.at(-1).fill.color, C.soft);
  assert.equal(bars.at(-1).line.color, C.accent);
  for (const b of [bars[0], bars.at(-1)]) {
    assert.ok(lines.some(o => o.w === 0 && Math.abs(o.x - (b.x + b.w / 2)) < 1e-6));
  }
}
const prior = render([480, -90, 25, 5, 420], { netChange: false, forecast: false });
assert.ok(!prior.texts.some(o => o.label === "−60 h"));
assert.equal(prior.bars.at(-1).fill.color, C.accent);
console.log("6 waterfall rendering cases passed");
