// The environment of a server that a test starts: { ...ownHome(), BRIDGE_HOME: ws }
// With your own home the server reads the whole AI chat history of this PC (~/.claude, ~/.codex), and every save waits
// for it: tests time out on a busy machine. One empty home per test process, removed when the process ends.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

let env;
function ownHome() {
  if (!env) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "own-home-"));
    // A server that is still stopping may write while the folder goes away
    process.once("exit", () => { try { fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 }); } catch {} });
    // Python finds the user's packages (PyYAML) through the home, so keep the real place
    const PYTHONUSERBASE = process.env.PYTHONUSERBASE || execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], { encoding: "utf8" }).trim();
    env = { HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, ".codex"), PYTHONUSERBASE, BRIDGE_AUTORELOAD: "0" };
  }
  return { ...process.env, ...env };
}

module.exports = { ownHome };
