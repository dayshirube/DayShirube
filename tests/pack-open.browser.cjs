// node tests/pack-open.browser.cjs <playwright-core> <test Chromium or ->
// My packs: a workspace pack in use has an Open button that leads to its screen, and a stopped one does not.
// Discover: each pack is listed once, and only packs not owned yet are recommended, once each.
// Community packs: a pack that is already in the workspace is labelled calmly, not as a conflict.
const assert = require("node:assert/strict");
const {execFileSync, spawn} = require("node:child_process");
const {once} = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const {setTimeout: delay} = require("node:timers/promises");
const launchChromium = require("./browser-launch.cjs");

async function availablePort() {
  const probe = net.createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  return port;
}

async function waitForServer(origin, server) {
  for (let i = 0; i < 120 && server.exitCode === null; i++) {
    try { if ((await fetch(origin + "/packs.js")).ok) return; } catch {}
    await delay(150);
  }
  throw Error("test server did not start");
}

(async () => {
  const app = path.resolve(__dirname, "..");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "pack-open-test-"));
  const ws = path.join(temp, "workspace"), testHome = path.join(temp, "home");
  let browser, server, serverLog = "";
  try {
    fs.cpSync(path.join(app, "template/workspace"), ws, {recursive: true});
    fs.mkdirSync(testHome);
    for (const [id, name] of [["demo-on", "使うパック"], ["demo-off", "止めたパック"]]) {
      const dir = path.join(ws, "packs", id);
      fs.mkdirSync(dir, {recursive: true});
      fs.writeFileSync(path.join(dir, "pack.yaml"), `id: ${id}\nname: ${name}\ndescription: 試験用のパックです。\nversion: "1.0.0"\nscreens:\n  - {route: ${id}, title: ${name}, file: index.html}\n`);
      fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html><title>${name}</title><p>${name}の画面</p>`);
    }
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({installed_official: ["calendar"], enabled: ["demo-on"], catalogs: []}));
    const port = await availablePort(), origin = `http://127.0.0.1:${port}`;
    const pythonLibs = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], {encoding: "utf8"}).trim();
    server = spawn("python3", [path.join(app, "tools/tasks.py"), "serve", String(port)], {
      cwd: ws, env: {PATH: process.env.PATH, HOME: testHome, USERPROFILE: testHome, BRIDGE_HOME: ws,
        BRIDGE_AUTORELOAD: "0", PYTHONUTF8: "1", PYTHONUSERBASE: pythonLibs}, stdio: ["ignore", "ignore", "pipe"],
    });
    server.stderr.on("data", chunk => { serverLog = (serverLog + chunk).slice(-3000); });
    await waitForServer(origin, server);
    browser = await launchChromium();
    const page = await browser.newPage({viewport: {width: 1280, height: 900}, reducedMotion: "reduce", locale: "ja-JP"});
    page.setDefaultTimeout(20000);

    await page.goto(origin + "/#/packs?tab=installed");
    const card = id => page.locator(`.pk-row[data-pk-doc="${id}"]`);
    await card("demo-on").waitFor();
    assert.equal(await card("demo-off").getByRole("link", {name: "開く"}).count(), 0, "a stopped pack has nothing to open");
    assert.equal(await card("calendar").getByRole("link", {name: "開く"}).count(), 1);
    // Paused packs are one line each in their own section; packs in use keep the photo card
    const pausedIds = await page.locator("[data-pk-paused] .pk-line").evaluateAll(els => els.map(el => el.dataset.pkDoc));
    assert.ok(pausedIds.includes("demo-off") && !pausedIds.includes("demo-on") && !pausedIds.includes("calendar"));
    assert.equal(await page.locator("[data-pk-paused] .pk-shot").count(), 0);
    assert.equal(await card("calendar").locator(".pk-shot").count(), 1);
    assert.ok((await card("demo-off").boundingBox()).height < 80);
    await card("demo-on").getByRole("link", {name: "開く"}).click();
    await page.locator("#view[data-route='demo-on'] iframe").waitFor();

    await page.goto(origin + "/#/packs");
    await page.locator(".pk-discovery").waitFor();
    const seen = await page.evaluate(() => {
      const ids = (q) => [...document.querySelectorAll(q)].map(el => el.dataset.pkDoc);
      return {list: ids(".pk-discovery .pk-row"), promo: ids(".pk-slide, .pk-tile"), have: D.packs.filter(p => p.owned || p.enabled).map(p => p.id)};
    });
    assert.ok(seen.list.length > 10 && seen.promo.length > 2);
    assert.equal(new Set(seen.list).size, seen.list.length, "the list by category has each pack once");
    assert.equal(new Set(seen.promo).size, seen.promo.length, "no pack is recommended twice");
    assert.deepEqual(seen.promo.filter(id => seen.have.includes(id)), [], "only packs not owned yet are recommended");
    // Words: what you add is a pack, a bundle of packs is a set; "feature" is not used for either
    const words = async () => (await page.locator("#view").innerText());
    assert.match(await page.locator(".pk-set .pk-set-label").first().innerText(), /つのパックのセット/);
    assert.doesNotMatch(await words(), /機能のセット|つの機能/);
    await page.locator('.pk-row[data-pk-doc="travel-planner"] [data-pk-doc-open]').click();
    const doc = page.locator("#drawerBody");
    await doc.getByRole("heading", {name: "入っているパック"}).waitFor();
    assert.doesNotMatch(await doc.locator(".pk-doc-band").innerText(), /セット/, "a pack with its own screen is not called a set");
    await page.keyboard.press("Escape");
    const labels = await page.evaluate(() => {
      const entry = (id, name) => ({id, name, description: "", version: "1.0.0", author: "試験", id_in_use: true, catalog: "試験の置き場", catalog_url: "https://example.com/catalog.json"});
      PACK_CAT.data = {urls: [], catalogs: [], packs: [entry("demo-on", "使うパック"), entry("demo-off", "別の人のパック")]};
      const box = document.createElement("div");
      box.innerHTML = packCatalogSection();
      return [...box.querySelectorAll(".pk-status")].map(el => [el.textContent, el.classList.contains("is-conflict")]);
    });
    assert.deepEqual(labels, [["手元にあります", false], ["手元に同じ ID あり", false]]);
    console.log("pack-open: open button of workspace packs and calm label for packs already here passed");
  } catch (error) {
    console.error(serverLog);
    throw error;
  } finally {
    await browser?.close();
    if (server && server.exitCode === null && server.signalCode === null) {
      const stopped = once(server, "exit"); server.kill(); await stopped;
    }
    fs.rmSync(temp, {recursive: true, force: true});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
