// Regression checks for the shared in-app and PowerPoint coordinates.
"use strict";
const assert = require("node:assert/strict");
const layout = require("../../diagrams.js");

function check(kind, body) {
  const marks = layout(kind, body);
  assert.ok(marks.length);
  for (const { x, y, w, h } of marks) {
    assert.ok(x >= 0 && y >= 0 && w >= 0 && h >= 0 && x + w <= 1200 && y + h <= 400);
  }
  return marks;
}
const detail = { label: "one", detail: "detail" };
const leaves = [{ label: "review", value: -25 }, { label: "update", value: -5 }];
const branches = [{ ...detail, value: 90 }, { label: "added", value: -30, leaves }];
const tree = check("tree", { root: "capacity", total: 60, unit: "h", branches });
assert.deepEqual(tree.filter(m => m.align === "right").map(m => m.value), ["+90", "−30", "−25", "−5"]);
assert.ok(tree.some(m => m.value === "+60 h"));
assert.ok(!tree.some(m => m.arrow));
const pair = { label: "pair", leaves: [{ label: "a" }, { label: "b" }] };
const six = check("tree", { root: "Q", branches: [pair, detail, detail, pair] });
assert.equal(six.filter(m => m.type === "text" && m.x === 738).length, 6);
for (const n of [2, 3]) {
  const paths = Array.from({length:n}, (_, i) => ({via: "cause", effect: "outcome", risk: i > 0, measure: "test " + i}));
  const causal = check("causal", { trigger: "AI", paths });
  assert.equal(causal.filter(m => m.arrow).length, 2*n);
  assert.equal(causal.filter(m => m.color === "neg").length, n-1);
  assert.deepEqual(causal.filter(m => m.value?.startsWith("test ")).map(m => m.value), paths.map(p => p.measure));
}
assert.deepEqual(layout("tree", { branches: [detail, { leaves: [null, {}] }] }), []);
assert.deepEqual(layout("causal", { paths: [null, {}] }), []);
console.log("OK: signed tree, 6 rows, 2/3 paths, incomplete outlines");

const options = ["stay", "pilot", "scale", "outsource"].map(name =>
  ({ name, cost: "unknown", benefit: "speed", constraint: "staffing" }));
const labels = marks => marks.filter(m => m.type === "text").map(m => m.value);
const proposed = labels(check("options", { options, recommend: "pilot", switchIf: "busy" }));
assert.deepEqual(proposed.filter(t => t.startsWith("推奨")), ["推奨　pilot"]);
assert.ok(labels(check("options", { options, switchIf: "need costs" })).includes("判断の保留理由"));
const model = { saved: [30,45,60,75,90], added: [15,30,45,60], months: 3, budgetYen: 600000,
  cases: [{label:"base", saved:90, added:30}, {label:"half", saved:45, added:30}] };
const sensitivity = labels(check("sensitivity", model));
for (const t of ["A  +60", "B  +15", "+180 時間", "+45 時間", "1時間あたり 約3,333円", "1時間あたり 約13,333円"]) {
  assert.ok(sensitivity.includes(t), t);
}
const noGain = labels(check("sensitivity", { ...model, cases: [
  { label: "zero", saved: 30, added: 30 }, { label: "loss", saved: 30, added: 60 }] }));
assert.equal(noGain.filter(t => t.includes("算出不可")).length, 2);
assert.ok(noGain.includes("−90 時間"));
assert.deepEqual(layout("sensitivity", { ...model, cases: [null, null] }), []);
for (const n of [2, 3]) {
  const stages = Array.from({length:n}, (_, i) => ({when: String(i), owner:"board", test:"ok?", go:"act", hold:"wait"}));
  const gates = check("gates", { stages });
  assert.equal(gates.filter(m => m.arrow).length, n-1);
  assert.equal(labels(gates).filter(t => t === "wait").length, n);
}
console.log("OK: recommendations, deferral, two cost scenarios, zero/negative hours, 2/3 stages");

for (const n of [2, 3]) {
  const focus = { label: "budget", value: "60万円", caption: "trial" };
  const items = Array.from({length:n}, (_, i) => ({head:"scope", text:"detail " + i}));
  const summary = labels(check("summary", {focus, items}));
  assert.deepEqual(summary.slice(0,3), Object.values(focus));
  assert.deepEqual(summary.slice(3), items.flatMap(it => [it.head, it.text]));
}
console.log("OK: decision summaries with 2 or 3 supporting points");
