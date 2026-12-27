// スマホのブラウザテスト用: 使い捨てのワークスペースを作り、試験サーバーを空いているポートで起動する。
// const fx = await startFixture({ people: [...], packs: { career: "<パックのフォルダ>" } }); … await fx.close();
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { spawn } = require("node:child_process");
const { startPipe, canListen } = require("./pipe-fixture.cjs");
const { ownHome } = require("./own-home.cjs");

let ports = 0;
const port0 = () => 41000 + (process.pid % 500) * 20 + (ports++ % 20);   // a name only: nothing listens on it

async function startFixture({ people = [], packs = {}, officialPacks = [] } = {}) {
  const core = path.resolve(__dirname, "..");
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "mobile-fixture-"));
  let server, pipe;
  const close = async () => {
    await pipe?.close();
    if (server && server.exitCode === null && server.signalCode === null) {
      const closed = once(server, "close");
      server.kill();
      await closed;
    }
    fs.rmSync(ws, { recursive: true, force: true });
  };
  try {
    fs.cpSync(path.join(core, "template/workspace"), ws, { recursive: true });
    const profile = path.join(ws, "data/profile.yaml");
    fs.writeFileSync(profile, fs.readFileSync(profile, "utf8").replace("pack_welcome: true", "pack_welcome: false"));
    if (people.length) {
      const file = path.join(ws, "data/people.yaml");
      fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/^people: \[\]$/m, "people: " + JSON.stringify(people)));
    }
    for (const [id, dir] of Object.entries(packs)) {
      // パックの中身だけを写す（data/ は個人の記録なので写さない）
      fs.cpSync(path.resolve(dir), path.join(ws, "packs", id), { recursive: true, filter: (src) => path.basename(src) !== "data" || path.dirname(src) !== path.resolve(dir) });
    }
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({ enabled: Object.keys(packs), catalogs: [], installed_official: officialPacks }));

    // Inside a sandbox that may not listen, the server takes requests through a pipe (tests/pipe-fixture.cjs)
    if (process.env.DAYSHIRUBE_TEST_PIPE === "1" || !(await canListen())) {
      const port = port0();
      pipe = await startPipe(path.join(__dirname, "pack-browser-server.py"), ["serve", String(port)], { cwd: ws, env: { ...ownHome(), BRIDGE_HOME: ws }, port });
      return { origin: pipe.origin, ws, close };
    }
    const probe = net.createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise((resolve) => probe.close(resolve));
    server = spawn("python3", [path.join(__dirname, "pack-browser-server.py"), "serve", String(port)], {
      cwd: ws, env: { ...ownHome(), BRIDGE_HOME: ws }, stdio: "ignore",
    });
    const origin = "http://127.0.0.1:" + port;
    for (let i = 0; ; i++) {
      if (server.exitCode !== null) throw Error("試験サーバーが終了しました");
      try { const res = await fetch(origin + "/data.js"); await res.arrayBuffer(); if (res.ok) break; } catch {}
      if (i >= 150) throw Error("試験サーバーが起動しませんでした");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return { origin, ws, close };
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = startFixture;
