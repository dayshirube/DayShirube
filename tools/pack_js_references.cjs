"use strict";

// Parse the source without loading or executing any code from the pack.
const { readFileSync } = require("node:fs");
const { parse } = require("internal/deps/acorn/acorn/dist/acorn");

const { source, spans, module: isModule } = JSON.parse(readFileSync(0, "utf8"));
const ast = parse(source, { ecmaVersion: "latest", sourceType: isModule ? "module" : "script" });
const wanted = new Map(spans.map(([start, end], i) => [`${start}:${end}`, i]));
const references = new Set();
const pending = [ast];

while (pending.length && references.size < wanted.size) {
  const node = pending.pop();
  if (!node || typeof node !== "object") continue;
  if (node.type === "Identifier" || node.type === "MemberExpression") {
    const index = wanted.get(`${node.start}:${node.end}`);
    if (index !== undefined) references.add(index);
  }
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const child of value) pending.push(child);
    } else if (value && typeof value === "object") {
      pending.push(value);
    }
  }
}

process.stdout.write(JSON.stringify([...references]));
