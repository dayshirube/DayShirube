// node test_typeset.cjs: line breaks and text sizes chosen by typeset.js
"use strict";
const assert = require("node:assert/strict");
const { countLines, largest, stranded, evenWidth, headingBreak } = require("../../typeset.js");

const inside = (text, w, size) => evenWidth(text, w, size);
// One line, or a line break chosen by hand: the box stays as it is.
assert.equal(inside("短い文", 5, 18), 5);
assert.equal(inside("自分で\n改行した見出しの文です", 1, 18), 1);

// A stranded last character is pulled together without adding a line.
const flow = "作業と会議。進んだことは話すか、画面で片付ける", w = 2.12;
assert.ok(stranded(flow, w, 14));
const even = evenWidth(flow, w, 14);
assert.ok(even < w);
assert.equal(countLines(flow, even, 14), countLines(flow, w, 14));

// A two-line heading breaks after "、".
const head = "夕方は全員が定型の回答に追われ、難しい相談が翌日に回る", broken = headingBreak(head, 6.6, 24, 22);
assert.equal(broken.size, 24);
const ems = broken.w * 72 / 24;
assert.ok(ems >= 16 && ems < 17, `the first line holds 16 characters: ${ems}`);
// A heading that fits on one line keeps its size and box.
assert.deepEqual(headingBreak("短い見出し", 6.6, 24, 22), { size: 24, w: 6.6 });
// Mostly Latin text is left to the default wrapping.
const latin = "DayShirube works with Claude Code and Codex on this computer";
assert.equal(headingBreak(latin, 4, 24, 24).w <= 4, true);

assert.equal(largest(20, 14, (n) => n <= 17), 17);
assert.equal(largest(20, 14, () => false), 14);
console.log("OK: line breaks, stranded characters, largest size");
