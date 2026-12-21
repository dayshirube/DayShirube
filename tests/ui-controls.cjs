// Shared controls: segmented control, close button, bar and short timestamps.
// node tests/ui-controls.cjs
"use strict";
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const read = (name) => fs.readFileSync(path.join(__dirname, "../app/js/core", name), "utf8");
const pick = (source, name) => {
  const start = source.indexOf(`const ${name} = `);
  assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf(";\n", source.indexOf("\n", start) - 1) + 2);
};
const parts = read("parts.js"), i18n = read("i18n.js"), base = read("base.js");
const section = (source, from, to) => source.slice(source.indexOf(from), source.indexOf(to));
const context = vm.createContext({ Date, String, tr: (text) => text, I: { x: "<svg></svg>" }, uiLocale: () => "en-US" });
vm.runInContext(`${pick(base, "esc")}
${section(parts, "const segBar = ", "// お知らせの1行")}
${section(i18n, "const uiDate = ", "function uiMinutes")}
Object.assign(globalThis, { barLine, segBar, segSelect, closeBtn, uiStamp, uiClock });`, context);

const bar = context.segBar("data-mode", [["a", "<b>A</b>"], ["b\"", "B", "disabled"]], "a", { label: "View <1>", cls: "wide", cycle: true });
assert.match(bar, /^<div class="seg wide" role="group" aria-label="View &lt;1&gt;" data-seg-keys="cycle"/);
assert.match(bar, /<button type="button" class="on" aria-pressed="true" data-mode="a"><b>A<\/b><\/button>/);
assert.match(bar, /class="" aria-pressed="false" data-mode="b&quot;" disabled>B</);
assert.equal((context.segBar("data-n", [[7, "7"], [30, "30"]], 30).match(/aria-pressed="true" data-n="30"/g) || []).length, 1);
assert.ok(!context.segBar("data-mode", [["a", "A"]], null).includes('aria-pressed="true"'));

const button = (value) => ({ value, on: false, pressed: "", getAttribute: () => value,
  classList: { toggle(_, on) { this.owner.on = on; } }, setAttribute(_, v) { this.pressed = v; } });
const buttons = ["7", "30"].map(button); buttons.forEach((b) => { b.classList.owner = b; });
context.segSelect({ querySelectorAll: (q) => { assert.equal(q, "[data-n]"); return buttons; } }, "data-n", 30);
assert.deepEqual(buttons.map((b) => [b.on, b.pressed]), [[false, "false"], [true, "true"]]);

assert.equal(context.closeBtn("data-x"), '<button type="button" class="icon-btn sm" data-x aria-label="閉じる" title="閉じる"><svg></svg></button>');
assert.equal(context.closeBtn('value="ok"', { cls: "", escKey: true, submit: true }),
  '<button type="submit" class="icon-btn" value="ok" aria-label="閉じる" title="閉じる（Esc）"><svg></svg></button>');

assert.equal(context.barLine(40), '<span class="ds-track" aria-hidden="true"><i style="width:40%"></i></span>');
assert.equal(context.barLine(130, { tone: "warn", slim: true, cls: "wide", title: "a\"b", marks: [20, [60, "soft"]] }),
  '<span class="ds-track slim wide" title="a&quot;b"><i class="warn" style="width:100%"></i><em style="left:20%"></em><em class="soft" style="left:60%"></em></span>');
assert.match(context.barLine(undefined, { color: "var(--c2)" }), /style="width:0%;--bar:var\(--c2\)"/);

const date = new Date(2026, 11, 21, 9, 5), seconds = date.getTime() / 1000;
assert.equal(context.uiStamp(seconds), context.uiStamp(date));
assert.match(context.uiStamp(seconds), /12\/21.*09:05/);
assert.match(context.uiClock(date), /^09:05/);
console.log("ui-controls: ok");
