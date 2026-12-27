// node tests/trend-watch-core.browser.cjs <playwright-core> <test Chromium or -> [screenshot dir]
// Runs the Daily Trends on a temporary workspace. Optional argument 5 is a trusted fixture workspace.
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const launchChromium = require("./browser-launch.cjs");

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

async function availablePort() {
  const probe = net.createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

(async () => {
  const app = path.resolve(__dirname, ".."), shots = process.argv[4];
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "trend-watch-test-"));
  const ws = path.join(temp, "workspace"), home = path.join(temp, "home");
  let browser, server, log = "";
  try {
    fs.cpSync(path.join(app, "template/workspace"), ws, { recursive: true });
    fs.mkdirSync(home);
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({ installed_official: ["trend-watch", "ai-sessions"], enabled: [], catalogs: [] }));
    const profile = path.join(ws, "data/profile.yaml");
    fs.writeFileSync(profile, fs.readFileSync(profile, "utf8").replace("pack_welcome: true", "pack_welcome: false"));
    const port = await availablePort(), origin = `http://127.0.0.1:${port}`;
    const pythonLibs = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], { encoding: "utf8" }).trim();
    server = spawn("python3", [path.join(app, "tools/tasks.py"), "serve", String(port)], { cwd: ws, stdio: ["ignore", "ignore", "pipe"],
      env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, BRIDGE_HOME: ws, BRIDGE_AUTORELOAD: "0", PYTHONUTF8: "1", PYTHONUSERBASE: pythonLibs } });
    server.stderr.on("data", (chunk) => { log = (log + chunk).slice(-3000); });
    for (let i = 0; i < 120 && server.exitCode === null; i++) { try { const r = await fetch(origin + "/packs.js"); await r.text(); if (r.ok) break; } catch {} await delay(150); }

    browser = await launchChromium();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", locale: "ja-JP" });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.stack || e.message));

    const source = process.argv[5];
    const editions = path.join(ws, "data/trend-watch/editions");
    const store = path.join(ws, "data/pack-store/trend-watch.json");
    const view = page.frameLocator("iframe[data-pack-frame='trend-watch']");
    const go = () => page.goto(origin + "/#/trend-watch");
    await go();
    const messages = [];
    await page.route("**/api/chat", r => {
      const body = r.request().postDataJSON();
      if (body?.message) messages.push(body.message);
      return r.fulfill({json: {sessions: [], running: [], cli: true, ask_mode: "send"}});
    });
    await view.locator("[data-make]").click();
    const input = page.locator("#screenChat .chat-input");
    await input.waitFor();
    assert.match(await input.inputValue(), /毎日のトレンド/);
    assert.equal(new URL(page.url()).hash, "#/trend-watch");
    assert.deepEqual(messages, []);
    await input.fill("");
    await page.locator("#screenChat [data-screen-fold]").click();
    assert.equal(fs.existsSync(store), false);
    if (source) {
      fs.cpSync(path.join(source, "data/trend-watch/editions"), editions, {recursive: true});
      fs.mkdirSync(path.dirname(store), {recursive: true});
      fs.copyFileSync(path.join(source, "data/pack-store/trend-watch.json"), store);
    } else {
      const date = "2026-01-01";
      const stories = ["work", "interest", "world", "detour"].map(slot => ({
        slot, id: slot, title: "Headline " + slot, theme: "Science", next: ["Topic"],
        blocks: [{type: "p", text: "Summary"}], cover: {image: "test.png"}
      }));
      stories[0].blocks.unshift({type: "callout", kind: "ai", watch: true, title: "Next", text: "Watch this"});
      stories[0].note = "Assumed rate";
      fs.mkdirSync(path.join(editions, date), {recursive: true});
      fs.writeFileSync(path.join(editions, date, "test.png"), PNG);
      fs.writeFileSync(path.join(editions, date, "edition.js"), "TREND.edition(" + JSON.stringify({date, stories}) + ");");
      fs.writeFileSync(path.join(editions, "index.js"), "TREND.index(" + JSON.stringify([{date, stories}]) + ");");
    }
    await page.reload();
    const key = () => view.locator(".tw-story").getAttribute("data-key");
    if (!source) {   // what to watch next and the caveats sit beside the article, not in it
      await view.locator(".tw-rail").getByText("Watch this").waitFor();
      await view.locator(".tw-rail").getByText("Assumed rate").waitFor();
      assert.equal(await view.locator(".tw-story").getByText("Watch this").count(), 0);
      assert.equal(await view.locator(".tw-story").getByText("Summary").count(), 1);
    }
    const seen = new Set();
    const dates = fs.readdirSync(editions).filter(name => /^\d{4}-/.test(name)).sort().reverse();
    for (const date of dates) {
      await view.locator('.tw-story[data-key^="' + date + '/"]').waitFor();
      assert.equal(await view.locator(".tw-cover").count(), 4);
      for (const cover of await view.locator(".tw-cover").all()) {
        await cover.click();
        const k = await key();
        assert.equal(k, date + "/" + await cover.getAttribute("data-story"));
        seen.add(k);
        for (const img of await view.locator("img").all()) {
          await img.scrollIntoViewIfNeeded();
          await img.evaluate(el => el.decode(), undefined, { timeout: 5000 });
        }
        for (const video of await view.locator("video").all()) {
          await video.scrollIntoViewIfNeeded();
          await video.evaluate(el => new Promise((resolve, reject) => {
            if (el.readyState >= 1) return resolve();
            el.addEventListener("loadedmetadata", resolve, { once: true });
            el.addEventListener("error", () => reject(Error("Missing video")), { once: true });
            el.load();
          }), undefined, { timeout: 5000 });
        }
        if (shots && seen.size === 1) {
          fs.mkdirSync(shots, {recursive: true});
          await page.screenshot({path: path.join(shots, "trends.png")});
        }
      }
      if (date !== dates.at(-1)) await view.locator('[data-day="1"]').click();
    }
    assert.equal(seen.size, dates.length * 4);
    const current = await key();
    await view.locator(".td-panel summary").click();
    await view.locator("[data-angle]").first().click();
    await view.getByRole("button", {name: "下書きへ"}).click();
    await input.waitFor();
    assert.match(await input.inputValue(), /記事ID/);
    assert.equal(await key(), current);
    assert.deepEqual(messages, []);
    await page.locator("#screenChat [data-screen-fold]").click();
    await view.locator('.tw-foot [data-voice="tell"]').click();
    await view.locator("[data-study-story]").first().click();
    await view.locator('[data-mode="map"]').click();
    await view.locator(".tm-wrap").waitFor();
    await view.locator('[data-mode="changes"]').click();
    await view.locator('[data-mode="issue"]').click();
    for (let n = 0; n < 60; n++) {
      const data = JSON.parse(fs.readFileSync(store));
      if (data.voice[current]?.r === "tell" && data.study.some(row => row.from === current)) break;
      assert.ok(n < 59, "Reactions and study items must persist");
      await delay(100);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({colorScheme:"dark"});
    await page.goto(origin + "/m.html");
    await page.waitForFunction(() => mTabChoices().has("pack:trend-watch:trend-watch"));
    await page.evaluate(() => mSwitchTab("pack:trend-watch:trend-watch"));
    const mobile = page.frameLocator("iframe.m-pack-frame");
    await mobile.locator(".tw-story").waitFor();
    assert.ok(await mobile.locator("body").evaluate(el => el.scrollWidth <= innerWidth + 1));
    if (shots) await page.screenshot({path: path.join(shots, "mobile.png")});
    assert.deepEqual(errors, []);
    console.log("ok: desktop and mobile, " + seen.size + " articles");
  } catch (e) {
    console.error(log);
    throw e;
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
