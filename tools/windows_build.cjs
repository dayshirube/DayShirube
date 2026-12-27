// Only a Node package manager launched by a DayShirube chat can take the slot.
// A named pipe belongs to the process, so Windows releases it on exit or cancellation.
"use strict";
const {isMainThread, Worker, workerData} = require("node:worker_threads");

function heavy(argv) {
  const file = require("node:path").win32.basename(argv[1] || "");
  if (!/^(?:npm-cli|pnpm|yarn|yarnpkg)(?:-[0-9.]+)?\.[cm]?js$/i.test(file)) return false;
  const args = argv.slice(2);
  while (args[0]?.startsWith("-")) {
    if (["--prefix", "-w", "--workspace", "--dir", "-C"].includes(args.shift())) args.shift();
  }
  if (["run", "run-script"].includes(args[0])) args.shift();
  return ["test", "t", "test:coverage", "build", "export", "typecheck"].includes(args[0]) &&
    !args.some(arg => /^--watch(All)?(=true)?$|^-w$/.test(arg));
}

function serve({pipe, signal}) {
  const wake = n => { Atomics.store(signal, 0, n); Atomics.notify(signal, 0); };
  const server = require("node:net").createServer(client => client.destroy());
  function listen() {
    server.listen(pipe, () => wake(1));
  }
  server.on("error", error => {
    if (error.code !== "EADDRINUSE") return wake(-1);
    if (!Atomics.load(signal, 0)) wake(2);
    setTimeout(listen, 250);
  });
  listen();
}

function takeSlot() {
  const os = require("node:os");
  const name = require("node:crypto").createHash("sha256").update(os.homedir().toLowerCase()).digest("hex").slice(0,24);
  const signal = new Int32Array(new SharedArrayBuffer(4));
  const pipe = String.raw`\\.\pipe\DayShirube-build-${name}`;
  const worker = new Worker(__filename, { workerData:{pipe, signal, slot:true}, execArgv:[],
    env:{...process.env, NODE_OPTIONS:""} });
  worker.on("error", () => {});
  worker.unref();
  const japanese = (process.env.DAYSHIRUBE_REPLY_LANGUAGE || "ja").startsWith("ja");
  // A worker that fails to start cannot report its error to a blocked main thread.
  Atomics.wait(signal, 0, 0, 5000);
  if (Atomics.load(signal, 0) === 2 && Atomics.wait(signal, 0, 2, 500) === "timed-out") {
    console.error(japanese ? "DayShirube：ほかのビルド・検査の終了を待っています。" : "DayShirube: waiting for another build or test to finish.");
    Atomics.wait(signal, 0, 2, 30 * 60 * 1000);
  }
  if (Atomics.load(signal, 0) !== 1) {
    worker.terminate();
    console.error(japanese ? "DayShirube：順番待ちが使えないため、そのまま実行します。" : "DayShirube: build queue unavailable, proceeding without a slot.");
    return;
  }
  process.env.DAYSHIRUBE_BUILD_SLOT = String(process.pid);
  const before = os.cpus();
  Atomics.wait(signal, 0, 1, 150);
  const after = os.cpus();
  const total = cores => cores.reduce((n,c) => n + Object.values(c.times).reduce((a,b) => a+b,0),0);
  const idle = cores => cores.reduce((n,c) => n + c.times.idle,0);
  const elapsed = total(after)-total(before);
  if (elapsed > 0 && (idle(after)-idle(before))/elapsed < 0.15 && os.getPriority() < os.constants.priority.PRIORITY_BELOW_NORMAL)
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
}

module.exports = {heavy};
if (!isMainThread && workerData?.slot === true && require.main === module) serve(workerData);
if (process.platform === "win32" && isMainThread && !process.env.DAYSHIRUBE_BUILD_SLOT && heavy(process.argv)) {
  try { takeSlot(); } catch { /* Restricted environments keep their inherited priority. */ }
}
