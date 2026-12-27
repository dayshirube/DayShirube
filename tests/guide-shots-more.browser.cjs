// node tests/guide-shots-more.browser.cjs <playwright-core> <test Chromium or -> [output folder or -] [photo ...]
// Retakes the guide photos that tests/guide-shots.browser.cjs does not take, by running the tests listed in
// guide-shot-jobs.cjs side by side and copying their screenshots. Name photos to retake only those.
// Servers run with an empty home, so no real conversation can appear in a photo.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { once } = require("node:events");
const { spawn, execFileSync } = require("node:child_process");
const { lang, images } = require("./guide-lang.cjs");
// Most feature tests press Japanese buttons, so in English only guide-shots-details.browser.cjs and the jobs marked "en"
// work. The automatic reading starts switched on only in Japanese, so that one photo is left out.
const jobs = lang === "ja" ? require("./guide-shot-jobs.cjs") : require("./guide-shot-jobs.cjs").filter(job => job.en || job.test === "guide-shots-details").map(job => {
  if (job.en) return { ...job, photos: job.en === true ? job.photos : job.en };
  const photos = Object.fromEntries(Object.entries(job.photos).filter(([name]) => name !== "chat-live-speech" && (!process.argv[5] || process.argv.slice(5).includes(name))));
  return { ...job, photos, args: dir => [dir, ...Object.keys(photos)] };
});

const core = path.resolve(__dirname, "..");
const [, , playwright, chromium = "-", target = "-", ...wanted] = process.argv;
const out = path.resolve(target === "-" ? images : target);
const PARALLEL = 3, LIMIT = 240000;
const PYTHONUSERBASE = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], { encoding: "utf8" }).trim();   // the packages live in the real home
const children = new Set();

function start(command, args, options) {
  const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], ...options });
  child.text = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => { child.text = (child.text + chunk).slice(-4000); });
  children.add(child);
  child.on("close", () => children.delete(child));
  return child;
}

async function freePort() {
  const probe = net.createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise(done => probe.close(done));
  return port;
}

async function fixture(flags, dir, script = "code-viewer-server.py", vars) {
  const home = path.join(dir, "home"), temp = path.join(dir, "tmp");
  fs.mkdirSync(home); fs.mkdirSync(temp);
  const port = await freePort();
  const server = start("python3", [path.join(__dirname, script), ...flags], { cwd: core, env: { ...process.env, ...vars,
    HOME: home, CODEX_HOME: path.join(home, ".codex"), TMPDIR: temp, PYTHONUSERBASE, BRIDGE_AUTORELOAD: "0",
    FIXTURE_PORT: String(port), BRIDGE_REMOTE_PORT: String(await freePort()) } });
  const origin = "http://127.0.0.1:" + port;
  for (let tries = 0; ; tries++) {
    try { const res = await fetch(origin + "/data.js"); await res.arrayBuffer(); if (res.ok) return { server, origin }; } catch {}
    if (tries === 400 || server.exitCode !== null) { server.kill(); throw Error("the test server did not start\n" + server.text); }
    await new Promise(done => setTimeout(done, 100));
  }
}

async function take(job) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guide-shots-"));
  let server;
  try {
    const shots = path.join(dir, "shots"); fs.mkdirSync(shots);
    let origin = [];
    const vars = { PREP_LANGUAGE: lang, ...job.vars };
    if (job.server) { const made = await fixture(job.server, dir, job.script, vars); server = made.server; origin = [made.origin]; }
    const file = job.file || path.join(__dirname, job.test + ".browser.cjs");
    const lead = job.lead ? job.lead(playwright, chromium, shots) : [playwright, chromium, ...origin];
    const test = start(process.execPath, [file, ...lead, ...(job.args?.(shots) || [])], { cwd: path.dirname(path.dirname(file)), env: { ...process.env, PYTHONUSERBASE, ...vars, ...job.env?.(shots) } });
    const timer = setTimeout(() => test.kill(), LIMIT);
    const [code] = await once(test, "close");
    clearTimeout(timer);
    const missing = [];
    for (const [photo, name] of Object.entries(job.photos)) {
      if (wanted.length && !wanted.includes(photo)) continue;
      const from = path.join(shots, name);
      // A photo taken before a later check failed may show a broken screen, so a failed test gives no photos.
      if (code === 0 && fs.existsSync(from)) { fs.copyFileSync(from, path.join(out, photo + ".png")); console.log("撮った:", photo); }
      else missing.push(photo);
    }
    if (missing.length) throw Error(`${missing.join(", ")}: exit ${code}\n${test.text.slice(-1500)}`);
  } finally {
    if (server && server.exitCode === null) { server.kill(); await once(server, "close"); }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function run() {
  const unknown = wanted.filter(photo => !jobs.some(job => photo in job.photos));
  if (unknown.length) throw Error("撮り方がありません: " + unknown.join(", "));
  fs.mkdirSync(out, { recursive: true });
  const queue = jobs.filter(job => !wanted.length || wanted.some(photo => photo in job.photos)), failed = [];
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let job; (job = queue.shift());) {
      if (job.needs && !fs.existsSync(job.needs)) { console.log("飛ばした（別のリポジトリが必要）:", Object.keys(job.photos).join(", ")); continue; }
      // Side by side the machine is busy and a wait can time out, so one more try before giving up.
      try { await take(job).catch(() => take(job)); } catch (error) { failed.push(job.test); console.error(`✗ ${job.test}: ${error.message}`); }
    }
  }));
  if (failed.length) throw Error("撮れなかったテスト: " + failed.join(", "));
}
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { for (const child of children) child.kill(); process.exit(1); });
run().catch(error => { console.error(error.message); process.exit(1); });
