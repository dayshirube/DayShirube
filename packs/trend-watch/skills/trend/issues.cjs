"use strict";
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");

function safePath(relative) {
  let current = path.resolve(process.env.BRIDGE_HOME);
  for (const part of ["data", ...relative.split("/")]) {
    if (part === "." || part === ".." || /[\\:]/.test(part)) throw Error("保存先を確認してください");
    current = path.join(current, part);
    if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error("リンクは使えません");
  }
  return current;
}

// Editions are locally authored programs, not an import format for third-party scripts.
// Evaluate only during CLI checks, with no host callbacks, and return plain data.
function load(file, method, day) {
  const context = vm.createContext(Object.create(null), {
    codeGeneration: { strings: false, wasm: false }, microtaskMode: "afterEvaluate",
  });
  const run = source => vm.runInContext(source, context, { timeout: 1500, filename: path.basename(file) });
  run(`let result;
    const TREND = { ${method}(data) {
      if (result !== undefined) throw Error("Duplicate entry");
      const widgets = Object.keys(data.widgets || {}).filter(k => typeof data.widgets[k] === "function");
      result = JSON.stringify(Array.isArray(data) ? data : { ...data, widgets });
    }};
    const DSUI = { esc: String, today: () => "${day}", icon: {}, seg(){}, pick(){}, toast(){} };`);
  run(fs.readFileSync(file, "utf8"));
  const json = run("result");
  if (typeof json !== "string") throw Error("号の形式を確認してください");
  return JSON.parse(json);
}

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
function read(day) {
  if (typeof day !== "string" || !datePattern.test(day)) throw Error("日付を確認してください");
  const ed = load(safePath("trend-watch/editions/" + day + "/edition.js"), "edition", day);
  if (ed.date !== day || !Array.isArray(ed.stories)) throw Error("号の日付と記事を確認してください");
  return ed;
}

function indexRows() {
  const file = safePath("trend-watch/editions/index.js");
  if (!fs.existsSync(file)) return [];
  const list = load(file, "index", "");
  if (!Array.isArray(list) || !list.every(e => datePattern.test(e.date) && Array.isArray(e.stories)))
    throw Error("号の一覧を確認してください");
  return list;
}

module.exports = { read, indexRows, safePath, PACK: safePath("trend-watch"), STORE: safePath("pack-store/trend-watch.json") };
