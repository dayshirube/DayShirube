// node tests/english-screens.browser.cjs <playwright-core> <test Chromium or -> [screenshot dir]
// Opens every PC screen, settings page and phone tab of the app on an English sample workspace and fails when Japanese is left.
// The packs that draw in their own frame are covered by pack-english.browser.cjs.
// PART=screens|settings|phone|words runs one part, so that they can go side by side.
process.env.GUIDE_LANG = "en";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const launch = require("./browser-launch.cjs");
const { L } = require("./guide-lang.cjs");
const { sample } = require("./sample-workspace.cjs");
const pcSample = require("./sample-pc.cjs");

const core = path.resolve(__dirname, ".."), shots = process.argv[4] || "", part = process.env.PART || "";
const want = (name) => !part || part === name;
// Packs that are still Japanese only (their whole screen has to be translated first)
const LATER = new Set((process.env.SKIP || "wardrobe").split(",").filter(Boolean));
// Text that belongs to the workspace: promises in rules/harness.yaml and pack rules, titles and dates of the user's files, names of languages
const root = path.resolve(__dirname, ".."), yamlText = [path.join(root, "rules/harness.yaml"), ...fs.readdirSync(path.join(root, "packs")).map((d) => path.join(root, "packs", d, "harness.yaml"))]
  .filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f, "utf8")).join("\n");
const templateTitles = new Set(fs.readdirSync(path.join(root, "template/workspace"), { recursive: true }).filter((f) => f.endsWith(".md"))
  .map((f) => (fs.readFileSync(path.join(root, "template/workspace", f), "utf8").match(/^# (.+)$/m) || [])[1]).filter(Boolean));
const plain = (text) => text.replace(/[\s"'\\]/g, "");
const isData = (where, text) => (where.startsWith("toolbox-rules") && text.length > 20 && plain(yamlText).includes(plain(text)))
  || (/docs/.test(where) && (templateTitles.has(text) || /^\d{4}-\d\d-\d\d\([月火水木金土日]\)$/.test(text) || / — タスク$/.test(text)))
  || ["简体中文", "繁體中文"].includes(text);

const leftovers = () => {
  const JA = /[ぁ-んァ-ヶ一-龥々]/, found = new Set();
  const walk = (el) => {
    if (/^(SCRIPT|STYLE|TEMPLATE)$/.test(el.tagName) || el.translate === false && el.getAttribute("translate") === "no") return;
    if (el.lang === "ja" && el !== document.documentElement) return;   // the name of the language itself
    // The English guide quotes the Japanese pairing button next to its English translation.
    const pairingLabel = el.matches('[data-guide-body="start"] strong') && el.nextSibling?.textContent.startsWith(" (Connect this PC)");
    for (const name of ["title", "aria-label", "placeholder", "alt", "label", "data-tip"]) { const v = el.getAttribute(name); if (v && JA.test(v)) found.add(`[${name}] ${v}`); }
    for (const node of el.childNodes) {
      if (pairingLabel && node.nodeType === 3 && node.data === "この PC をつなぐ") continue;
      if (node.nodeType === 3 && JA.test(node.data)) found.add(node.data.trim().replace(/\s+/g, " "));
      else if (node.nodeType === 1) walk(node);
    }
  };
  walk(document.body);
  return [...found];
};

(async () => {
  const ws = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "english-screens-"))), missing = new Map(), errors = [];
  let server, browser;
  try {
    fs.cpSync(path.join(core, "template/workspace"), ws, { recursive: true });
    const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), "english-work-")), work = path.join(workRoot, "web");
    sample(ws, work);
    const packs = fs.readdirSync(path.join(core, "packs")).filter((id) => !id.startsWith("skin-") && !LATER.has(id));
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({ enabled: [], installed_official: packs, catalogs: [] }));
    const home = path.join(ws, ".shot-home"); fs.mkdirSync(home);
    const PYTHONUSERBASE = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], { encoding: "utf8" }).trim();
    const probe = net.createServer().listen(0, "127.0.0.1"); await once(probe, "listening");
    const port = probe.address().port; await new Promise((done) => probe.close(done));
    const origin = "http://127.0.0.1:" + port;
    server = spawn("python3", [path.join(core, "tools/tasks.py"), "serve", String(port)], { cwd: ws, stdio: "ignore",
      env: { ...process.env, BRIDGE_HOME: ws, HOME: home, PYTHONUSERBASE, CODEX_HOME: path.join(home, ".codex"), BRIDGE_AUTORELOAD: "0" } });
    for (let i = 0; ; i++) {
      try { const r = await fetch(origin + "/data.js"); await r.arrayBuffer(); if (r.ok) break; } catch {}
      if (i === 300 || server.exitCode !== null) throw Error("The test server did not start");
      await new Promise((done) => setTimeout(done, 100));
    }
    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: "en-US", timezoneId: "Asia/Tokyo", reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/api/pc", (r) => r.request().method() === "GET" ? r.fulfill({ json: L(pcSample()) }) : r.abort());
    // The real names and steps of the shipped parts, without the lookups that need the network
    const parts = JSON.parse(execFileSync("python3", ["-c", `import json, sys
sys.path.insert(0, "tools")
import deps_watch as w
held = [{"version": "9.9.9", "reason": "待ち", "note": "", "age": 2, "days_left": 5}]
print(json.dumps([{**i, "status": "unknown", "vulns": None, "held": held, "unchecked": w.NODE_UNCHECKED + w.PYTHON_UNCHECKED} for i in w.shipped()]))`], { cwd: core, encoding: "utf8" }));
    let listed = 0;
    await page.route((url) => url.pathname === "/api/deps", (r) => { listed++; return r.fulfill({ json: { checked_at: new Date().toISOString(), errors: [], counts: { unknown: parts.length }, items: parts } }); });
    const look = async (where, wait = 350) => {
      await page.waitForTimeout(wait);
      for (const text of await page.evaluate(leftovers)) if (!missing.has(text) && !isData(where, text)) missing.set(text, where);
      if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, where.replace(/[^\w-]+/g, "_").slice(0, 80) + ".png") }); }
    };
    // Open what is folded, without leaving the screen
    const unfold = () => page.evaluate(() => document.querySelectorAll("main details:not([open]), #app details:not([open])").forEach((d) => { d.open = true; }));
    await page.goto(origin + "/#/today");
    await page.waitForFunction(() => typeof VIEWS === "object" && uiLanguage === "en");

    if (want("words")) {   // every message a script asks for has an English entry
      await page.evaluate(() => chpLoadVisual());   // the scripts and messages the chat loads on first use (chat-panel.js)
      const files = await page.evaluate(() => [...document.scripts].map((s) => s.src).filter(Boolean));
      for (const url of files) {
        const name = new URL(url).pathname; if (/\/(locales|vendor)\//.test(name)) continue;
        const text = await (await fetch(url)).text(), keys = new Set();
        for (const m of text.matchAll(/\btr?\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g)) if (/[ぁ-んァ-ヶ一-龥]/.test(m[2]) && !(m[1] === "`" && m[2].includes("${"))) keys.add(m[2].replace(/\\n/g, "\n").replace(/\\(["'`])/g, "$1"));
        const none = await page.evaluate((list) => list.filter((k) => UI_MESSAGES_EN[k] === undefined && /[ぁ-んァ-ヶ一-龥]/.test(tr(k))), [...keys]);
        for (const k of none) missing.set(k, "words " + name);
      }
    }
    if (want("screens")) {
      for (const route of await page.evaluate(() => Object.keys(VIEWS))) {
        if (/^settings/.test(route)) continue;
        await page.evaluate((r) => { location.hash = "#/" + r; }, route);
        await look(route); await unfold(); await look(route + " open", 200);
      }
    }
    if (want("settings")) {
      await page.evaluate(() => { location.hash = "#/settings"; }); await look("settings");
      const links = await page.evaluate(() => [...new Set([...document.querySelectorAll('a[href^="#/settings"], a[href^="#/start"], a[href^="#/packs"], a[href^="#/pack"]')].map((a) => a.getAttribute("href")))]);
      for (const hash of links) { await page.evaluate((h) => { location.hash = h; }, hash); await look("settings " + hash); await unfold(); await look("settings " + hash + " open", 200); }
      assert.ok(listed, "the developer tab asked for the parts");
    }
    if (want("phone")) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(origin + "/m.html"); await page.waitForFunction(() => typeof mTabChoices === "function" && typeof D === "object" && D && uiLanguage === "en");
      for (const tab of await page.evaluate(() => [...mTabChoices().keys()])) { await page.evaluate((t) => mSwitchTab(t), tab); await look("phone " + tab); }
    }
    for (const [text, where] of missing) console.error(where + " | " + text);
    assert.equal(missing.size, 0, missing.size + " Japanese texts left");
    assert.deepEqual(errors, []);
    console.log("ok: English screens");
  } finally {
    await browser?.close(); server?.kill();
    fs.rmSync(ws, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e.message.slice(0, 600)); process.exit(1); });
