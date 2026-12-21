// Assemble only the preview assets. No application boot code or runtime dependencies.
const fs = require("node:fs");
const path = require("node:path");
const read = (name) => fs.readFileSync(path.join(__dirname, name), "utf8");
const app = (name) => read("../../app/" + name);
const output = process.argv[2];
if (!output) throw Error("Pass an empty output directory");
fs.mkdirSync(output, { recursive: true });
if (fs.readdirSync(output).length) throw Error("Output directory must be empty");
const write = (name, data) => fs.writeFileSync(path.join(output, name), data);

// Include only the three shared messages used outside the diagram dictionary.
function shared(file) {
  const lines = app("js/locales/" + file + ".js").split("\n").filter((s) => /^  "(その他|失敗|拡大)":/.test(s));
  if (lines.length !== 3) throw Error("Check shared translations in " + file);
  return "{\n" + lines.join("\n") + "\n}";
}
const css = app("chat-widgets.css");
const start = css.indexOf("\nds-diagram {");
if (start < 0) throw Error("Missing diagram styles");
write("preview.css", css.slice(start).replace("\n.dg-canvas {", "\nds-diagram .dg-canvas {") + "\n" + read("theme.css"));
write("preview.js", [
  '(() => { "use strict";',
  'if (customElements.get("ds-diagram")) return;',
  "const UI_MESSAGES = {}, UI_MESSAGES_EN = " + shared("en") + ", UI_TRANSLATIONS = " + shared("translations") + ";",
  app("js/locales/diagram.js"),
  read("translate.js"),
  app("js/features/diagram-icons.js"),
  app("js/features/diagram-layouts.js"),
  app("js/features/diagram.js"),
  read("mount.js"),
  "})();",
].join("\n"));
for (const file of ["package.json", "README.md"]) write(file, read(file));
write("LICENSE", read("../../LICENSE"));
