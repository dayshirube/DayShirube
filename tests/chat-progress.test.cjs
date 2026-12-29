// Which messages count as progress and which as the reply. Usage: node tests/chat-progress.test.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const read = (file) => fs.readFileSync(path.join(__dirname, "..", "app/js/core", file), "utf8");
const chatProgress = vm.runInNewContext(
  "const esc = (s) => s, tr = (s, v = {}) => s.replace(/\\{(\\d)\\}/g, (_, k) => v[k]);\n" + read("chat-browser.js") + "\n" + read("chat-progress.js") + "\nchatProgress;", {});
const user = { role: "user", text: "Please check" }, tool = { role: "tool", name: "Bash" };
const say = (text) => ({ role: "assistant", text });
const RESULT = "The check is finished. ".repeat(6);
const marks = (msgs, running = false) => Array.from(chatProgress.marks(msgs, running), (m) => m || "-").join(" ");

// Finished: notes and tool rows before the last message fold; the result does not.
assert.equal(marks([user, say("Looking."), tool, say("Trying."), tool, say(RESULT)]), "- fold fold fold fold -");
// Running: only a note followed by more work is dimmed. The newest words may be the reply.
assert.equal(marks([user, say("Looking."), tool, say("Trying.")], true), "- note - -");
// Only the last turn is running.
assert.equal(marks([user, say("Looking."), tool, say(RESULT), user, say("Next."), tool], true), "- fold fold - - note -");
// A long or structured reply stays, even when a tool call and a closing line follow it.
for (const reply of ["x".repeat(201), "## Result\nDone", "- one\n- two", "```choices\nNext?\n- Go\n```", "| a | b |\n|---|---|"])
  assert.equal(marks([user, say("Looking."), tool, say(reply), tool, say(RESULT)]), "- fold fold - fold -", reply);
// A short closing line keeps the answer before it.
assert.equal(marks([user, say("Looking."), tool, say("Yes, it can."), tool, say("Saved.")]), "- fold fold - fold -");
// Stopped while working: the last words stay in view.
assert.equal(marks([user, say("Looking."), tool, say("Trying."), tool, { role: "meta", text: "Stopped" }]), "- - fold - - -");
// Images, errors and answers without any work are left alone.
assert.equal(marks([user, say("Drawing."), tool, { role: "image" }, say(RESULT), { role: "error" }]), "- fold fold - - -");
assert.equal(marks([user, say("Yes.")]), "- -");
assert.equal(marks([user, tool]), "- -");

const row = (html, mark, more) => ({ html, mark, k: 1, ...more });
const fold = (rows) => Array.from(chatProgress.fold(rows, { key: "s", cls: "chat-tools", icon: "" }));
assert.deepEqual(fold([row("<i>7</i>", "fold", { n: 7 }), row("R")]), ["<i>7</i>", "R"], "one tool row is already one line");
const [folded, reply] = fold([row("A", "fold", { note: true }), row("B", "fold", { n: 7 }), row("C", "fold", { n: 2 }), row("R")]);
assert.match(folded, /^<details class="chat-tools chat-progress" data-detail-key="progress:s:1"><summary>.*ツール 9回.*ABC<\/div><\/details>$/);
assert.equal(reply, "R");
console.log("ok chat-progress");
