/* Build the editor into app/vendor/. Run `npm ci --ignore-scripts && npm run build` in this directory.
 * `node build.mjs --check` fails when the files in app/vendor/ do not match the source. */
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const vendor = join(here, "../../app/vendor");
const { version } = JSON.parse(await readFile(join(here, "package.json"), "utf8"));
const id = "@toast-ui/editor";
const banner = `/*!
 * TOAST UI Editor ${version}, maintained by DayShirube (third_party/toastui-editor)
 * Copyright (c) 2020 NHN Cloud Corp.
 * @license MIT
 */`;

const bundled = new Set();
const track = {
  name: "bundled-packages",
  setup(b) {
    b.onEnd((result) => {
      for (const file of Object.keys(result.metafile?.inputs ?? {})) {
        const name = /^node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(file)?.[1];
        if (name) bundled.add(name);
      }
    });
  },
};
// A language file extends the editor that the page has already loaded.
const loadedEditor = {
  name: "loaded-editor",
  setup(b) {
    b.onResolve({ filter: /\/editorCore$/ }, () => ({ path: "editor", namespace: "page" }));
    b.onLoad({ filter: /.*/, namespace: "page" }, () => ({ contents: "export default window.toastui.Editor" }));
  },
};

const common = {
  absWorkingDir: here, bundle: true, minify: true, format: "iife", target: "es2020", charset: "utf8",
  write: false, metafile: true, legalComments: "none", banner: { js: banner, css: banner }, logLevel: "warning",
};
const [editor, ja] = await Promise.all([
  build({
    ...common, entryPoints: ["page/editor.ts"], outdir: "out", loader: { ".png": "dataurl" },
    alias: { dompurify: "./page/dompurify.ts" }, plugins: [track],
  }),
  build({ ...common, entryPoints: ["editor/src/i18n/ja-jp.ts"], outdir: "out", plugins: [loadedEditor] }),
]);

async function licenses() {
  const parts = [];
  for (const name of [...bundled].sort()) {
    const dir = join(here, "node_modules", name);
    const info = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
    parts.push(`## ${name} ${info.version}（${info.license}）\n\n${(await readFile(join(dir, "LICENSE"), "utf8")).trim()}\n`);
  }
  // tools/deps_watch.py reads the heading and the versions to look up advisories.
  return `# ${id} に取り込まれている部品のライセンス文\n\n${id} ${version} の部品（${parts.length} 件）のライセンス文です。\n\n${parts.join("\n---\n\n")}`;
}

const pick = (result, ext) => result.outputFiles.find((f) => f.path.endsWith(ext)).text;
const files = {
  "toastui-editor-all.min.js": pick(editor, ".js"),
  "toastui-editor.min.css": pick(editor, ".css"),
  "toastui-ja-jp.min.js": pick(ja, ".js"),
  "toastui-editor.LICENSE.txt": await readFile(join(here, "LICENSE"), "utf8"),
  "toastui-editor.DEPENDENCIES.LICENSE.txt": await licenses(),
};

const manifest = JSON.parse(await readFile(join(vendor, "VENDOR.json"), "utf8"));
const names = Object.keys(files);
manifest[id] = {
  version,
  source: "local:third_party/toastui-editor",
  bundled: "toastui-editor.DEPENDENCIES.LICENSE.txt",
  files: Object.fromEntries(names.map((name) => [name, "build.mjs"])),
  sha256: Object.fromEntries(names.map((name) => [name, createHash("sha256").update(files[name]).digest("hex")])),
};
files["VENDOR.json"] = JSON.stringify(manifest, null, 1) + "\n";

const changed = [];
for (const [name, text] of Object.entries(files)) {
  const path = join(vendor, name);
  if ((await readFile(path, "utf8").catch(() => "")) === text) continue;
  changed.push(name);
  if (!process.argv.includes("--check")) await writeFile(path, text);
}
console.log(changed.length ? `${process.argv.includes("--check") ? "differs" : "wrote"}: ${changed.join(", ")}` : "up to date");
if (changed.length && process.argv.includes("--check")) process.exitCode = 1;
