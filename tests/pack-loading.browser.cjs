// node tests/pack-loading.browser.cjs <playwright-core> <test Chromium or -> [screenshot dir]
// Loading screens inside packs (DSUI.loading): screens in the app and in a sandboxed frame, on a temporary workspace with slow answers.
const assert = require("node:assert/strict");
const fs = require("node:fs"), net = require("node:net"), os = require("node:os"), path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");
const { once } = require("node:events");
const launch = require("./browser-launch.cjs");

(async () => {
  const app = path.resolve(__dirname, ".."), shots = process.argv[4];
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "pack-loading-test-"));
  const ws = path.join(temp, "workspace"), home = path.join(temp, "home");
  const packs = ["trend-watch", "cloud-costs", "pm", "learning", "travel-planner", "travel-split", "ai-sessions"];
  let browser, server;
  try {
    fs.cpSync(path.join(app, "template/workspace"), ws, { recursive: true });
    fs.mkdirSync(home);
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({ installed_official: packs, enabled: packs, catalogs: [] }));
    const profile = path.join(ws, "data/profile.yaml");
    fs.writeFileSync(profile, fs.readFileSync(profile, "utf8").replace("pack_welcome: true", "pack_welcome: false"));
    const probe = net.createServer().listen(0, "127.0.0.1"); await once(probe, "listening");
    const port = probe.address().port; await new Promise((done) => probe.close(done));
    const origin = `http://127.0.0.1:${port}`;
    const libs = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], { encoding: "utf8" }).trim();
    server = spawn("python3", [path.join(app, "tools/tasks.py"), "serve", String(port)], { cwd: ws, stdio: "ignore",
      env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, BRIDGE_HOME: ws, BRIDGE_AUTORELOAD: "0", PYTHONUTF8: "1", PYTHONUSERBASE: libs } });
    for (let i = 0; i < 120 && server.exitCode === null; i++) { try { if ((await fetch(origin + "/packs.js")).ok) break; } catch {} await new Promise((done) => setTimeout(done, 250)); }

    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, locale: "ja-JP", colorScheme: process.env.SCHEME || "light" });
    page.setDefaultTimeout(20000);
    const errors = []; page.on("pageerror", (e) => errors.push(e.stack || e.message));
    await page.addInitScript(() => { try { localStorage.setItem("focus-tour-off", "1"); } catch {} });
    let gates = [], hold = true;
    const open = () => { hold = false; for (const go of gates) go(); gates = []; };
    const held = /\/api\/(pm|learning|notebook|travel|pack-store|ai-sessions|chat|sessions|cloud|costs)|editions\/index\.js/;
    await page.route("**/*", async (route) => {
      if (hold && held.test(route.request().url())) await new Promise((go) => gates.push(go));
      await route.continue().catch(() => {});
    });
    const visit = async (name) => { open(); hold = true; await page.goto("about:blank"); await page.goto(`${origin}/#/${name}`, { waitUntil: "domcontentloaded" }); };
    const shown = async (scope, name) => {
      const shape = scope.locator(".skel").first();
      await shape.waitFor();
      await shape.evaluate((el) => new Promise((done) => { const look = () => getComputedStyle(el).opacity === "1" ? done() : requestAnimationFrame(look); look(); }));
      if (shots) await page.screenshot({ path: `${shots}/pack-${name}.png` });
      return shape;
    };

    // In the app
    for (const [name, kind] of [["notebook", "cards"], ["pm?tab=wiki", null], ["travel-planner", "cards"], ["travel-split", "rows"], ["ai-sessions", "lines"]]) {
      const route = name.split("?")[0];
      await visit(route);
      if (route === "pm") { await page.evaluate(() => { const el = document.createElement("div"); el.id = "wikiProbe"; el.innerHTML = pmWiki(); document.querySelector("#view").replaceChildren(el); }); }
      const shape = await shown(page.locator("#view"), route);
      if (kind) assert.equal(await shape.getAttribute("data-skel"), kind, route);
      open();
    }

    // In a frame: nothing extra to load, the colours of the app, and the content replaces the shape
    await page.emulateMedia({ colorScheme: "dark" });   // the shape is drawn before the pack asks for the colours
    await visit("trend-watch");
    const frame = page.frameLocator("iframe[data-pack-frame='trend-watch']");
    const shape = await shown(frame, "trend-watch");
    const look = await shape.evaluate((el) => {
      const bar = el.querySelector("i"), panel = el.querySelector(".panel");
      return { bar: getComputedStyle(bar).backgroundColor, panel: getComputedStyle(panel).backgroundColor, light: bar.getAnimations({ subtree: true }).length, said: el.textContent.trim() };
    });
    assert.notEqual(look.bar, "rgba(0, 0, 0, 0)");
    assert.equal(look.panel, await page.locator(".pk-frame").evaluate((el) => getComputedStyle(el).backgroundColor), "dark like the app");
    assert.equal(look.light, 1); assert.equal(look.said, "読み込み中…");
    open();
    await frame.locator("[data-make]").waitFor();
    await frame.locator(".skel, .skel-ghost").first().waitFor({ state: "detached" });

    await visit("cloud-costs");
    const cloud = page.frameLocator("iframe[data-pack-frame='cloud-costs']");
    await cloud.locator("#view").waitFor({ state: "attached" });
    const flat = await cloud.locator("body").evaluate((body) => {   // in a card, the shape has no card of its own
      const card = document.createElement("div"); card.className = "ds-card"; card.innerHTML = DSUI.loading("stats", "<b>集計中…</b>") + DSUI.loading("no-such-shape"); body.prepend(card);
      return { flat: getComputedStyle(card.querySelector(".panel")).boxShadow, safe: !card.querySelector("b"), shapes: card.querySelectorAll(".skel i").length };
    });
    assert.equal(flat.flat, "none"); assert.ok(flat.safe); assert.ok(flat.shapes > 20);
    await page.waitForTimeout(600);
    if (shots) await page.screenshot({ path: `${shots}/pack-cloud-costs.png` });
    open();
    assert.deepEqual(errors, []);
    console.log("pack-loading: ok");
  } finally { await browser?.close(); server?.kill(); fs.rmSync(temp, { recursive: true, force: true }); }
})().catch((e) => { console.error(e); process.exit(1); });
