// node tests/guide-shot-list.test.cjs
// Every photo in the guide has a way to be retaken, and no photo file is left unused.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const jobs = require("./guide-shot-jobs.cjs");

const guide = path.resolve(__dirname, "../app/guide/ja");
const docs = path.resolve(__dirname, "../docs");
const read = folder => fs.readdirSync(folder).filter(name => name.endsWith(".md")).map(name => fs.readFileSync(path.join(folder, name), "utf8")).join("\n");
const names = (text, pattern) => [...text.matchAll(pattern)].map(match => match[1]);
// A few documents for developers show the same photos.
const used = [...new Set([...names(read(guide), /images\/([\w-]+)\.png/g), ...names(read(docs), /guide\/ja\/images\/([\w-]+)\.png/g)])].sort();
const main = fs.readFileSync(path.join(__dirname, "guide-shots.browser.cjs"), "utf8");
const files = fs.readdirSync(path.join(guide, "images")).filter(name => name.endsWith(".png")).map(name => path.parse(name).name);
const listed = jobs.flatMap(job => Object.keys(job.photos));

assert.equal(new Set(listed).size, listed.length, "a photo is listed twice in guide-shot-jobs.cjs");
assert.deepEqual(used.filter(name => !listed.includes(name) && !main.includes(`"${name}"`) && !main.includes(`"${name}.png"`)), [], "photos nobody can retake: add them to guide-shot-jobs.cjs");
assert.deepEqual(listed.filter(name => !used.includes(name)), [], "listed photos that the guide no longer shows");
assert.deepEqual(files.filter(name => !used.includes(name)), [], "photo files that nothing shows");
assert.deepEqual(used.filter(name => !files.includes(name)), [], "photos shown but missing");
for (const job of jobs) assert.ok(job.file || fs.existsSync(path.join(__dirname, job.test + ".browser.cjs")), job.test);
console.log(`ok: ${used.length} guide photos, ${listed.length} from guide-shot-jobs.cjs`);
