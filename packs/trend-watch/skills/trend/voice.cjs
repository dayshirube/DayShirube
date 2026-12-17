/* Prints the reader's reactions next to what each story was. Nothing is written.
 * python3 tools/tasks.py trends voice [--json | --stories]
 * --stories prints the text of every story, so ways of writing can be compared on the same facts. */
"use strict";
const fs = require("node:fs");
const { STORE, read, indexRows } = require("./issues.cjs");
const PICK = { tell: "話したい", so: "ふつう", no: "いまひとつ" }, SLOT = { work: "仕事", interest: "興味", world: "世の中", detour: "寄り道" };
const WHY = { A: "興味がわかない", B: "何が言いたいか分からない", C: "途中で飽きた", D: "本当かなと思った", E: "もう知っていた" };
const editions = indexRows();
let store = {};
try { store = JSON.parse(fs.readFileSync(STORE, "utf8")); } catch (e) { if (e.code !== "ENOENT") throw e; }
if (process.argv.includes("--stories")) {
  const out = [];
  for (const { date } of editions) {
    for (const s of read(date).stories) out.push({ key: `${date}/${s.id}`, title: s.title, lead: s.lead || "", text: s.blocks.filter((b) => ["p", "h", "callout"].includes(b.type) && !b.watch).map((b) => b.text).filter(Boolean).join("\n"), sources: s.sources || [] });
  }
  fs.writeFileSync(1, JSON.stringify(out) + "\n"); process.exit(0);      // exit must not cut a long list that is still going into a pipe
}
const rows = editions.flatMap((ed) => ed.stories.map((s) => ({ key: `${ed.date}/${s.id}`, title: s.title, theme: s.theme, slot: s.slot, made: ed.made || "", read: !!store.read?.[`${ed.date}/${s.id}`], ...store.voice?.[`${ed.date}/${s.id}`] })));
const said = rows.filter((r) => PICK[r.r]).sort((a, b) => b.key.localeCompare(a.key));
if (process.argv.includes("--json")) console.log(JSON.stringify(said));
else {
  const n = (list, r) => list.filter((x) => x.r === r).length;
  console.log(`反応 ${said.length}件（開いた記事 ${rows.filter((r) => r.read).length}件）: ${Object.entries(PICK).map(([k, name]) => `${name} ${n(said, k)}`).join("・")}`);
  for (const [name, of] of [["枠", (r) => SLOT[r.slot] || r.slot], ["作り方の版", (r) => r.made || "記録なし"]]) {
    const groups = [...new Set(said.map(of))];
    if (groups.length) console.log(`${name}ごとの「話したい」: ${groups.map((g) => { const list = said.filter((r) => of(r) === g); return `${g} ${n(list, "tell")}/${list.length}`; }).join("・")}`);
  }
  const whys = Object.entries(WHY).map(([k, name]) => [name, said.filter((r) => r.why === k).length]).filter(([, c]) => c).sort((a, b) => b[1] - a[1]);
  if (whys.length) console.log(`いまひとつの理由: ${whys.map(([name, c]) => `${name} ${c}`).join("・")}`);
  for (const r of said.slice(0, 30)) console.log(`${PICK[r.r]}  ${r.key} [${SLOT[r.slot] || r.slot}・${r.theme}] ${r.title}${r.why ? `／${WHY[r.why]}` : ""}${r.note ? `／「${r.note}」` : ""}`);
}
