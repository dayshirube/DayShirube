// node tests/pack-english.browser.cjs <playwright-core> <test Chromium or -> [screenshot dir] [security-watch folder]
// Opens the packs that draw in their own frame on an English workspace, presses through every screen,
// ONLY=trend-watch,cloud-costs runs just those packs (separate runs can go side by side).
// and fails when Japanese is left. Fixtures hold no Japanese, so whatever remains is a missing translation.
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

// Japanese the person can see or hear, with hidden parts included: they are only one press away
const leftovers = () => {
  const JA = /[ぁ-んァ-ヶ一-龥々]/, found = new Set();
  const walk = (el) => {
    if (/^(SCRIPT|STYLE)$/.test(el.tagName)) return;
    for (const name of ["title", "aria-label", "placeholder", "alt", "label", "data-tip"]) { const v = el.getAttribute(name); if (v && JA.test(v)) found.add(`[${name}] ${v}`); }
    if (el.tagName === "TEXTAREA" && JA.test(el.value)) found.add("[value] " + el.value);
    for (const node of el.childNodes) {
      if (node.nodeType === 3 && JA.test(node.data)) found.add(node.data.trim().replace(/\s+/g, " "));
      else if (node.nodeType === 1) walk(node);
    }
  };
  walk(document.body);
  return [...found];
};

(async () => {
  const app = path.resolve(__dirname, ".."), shots = process.argv[4] && process.argv[4] !== "-" ? process.argv[4] : "", security = process.argv[5];
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "pack-english-test-"));
  const ws = path.join(temp, "workspace"), home = path.join(temp, "home"), bin = path.join(temp, "bin");
  const missing = new Map(), errors = [], only = (process.env.ONLY || "").split(",").filter(Boolean), want = (id) => !only.length || only.includes(id);
  let browser, server, log = "";
  try {
    fs.cpSync(path.join(app, "template/workspace"), ws, { recursive: true });
    fs.mkdirSync(home); fs.mkdirSync(bin);
    for (const name of ["az", "gh"]) fs.writeFileSync(path.join(bin, name), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    if (security) fs.cpSync(path.resolve(security), path.join(ws, "packs/security-watch"), { recursive: true });
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({ installed_official: ["trend-watch", "cloud-costs", "ai-sessions"], enabled: [], catalogs: [] }));
    const profile = path.join(ws, "data/profile.yaml"), ui = path.join(ws, "data/ui.yaml");
    fs.writeFileSync(profile, fs.readFileSync(profile, "utf8").replace("pack_welcome: true", "pack_welcome: false"));
    fs.writeFileSync(ui, fs.readFileSync(ui, "utf8").replace(/^language: .*$/m, "language: en"));
    const pythonLibs = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], { encoding: "utf8" }).trim();
    const env = { PATH: bin + path.delimiter + process.env.PATH, HOME: home, USERPROFILE: home, BRIDGE_HOME: ws, BRIDGE_AUTORELOAD: "0", PYTHONUTF8: "1", PYTHONUSERBASE: pythonLibs };
    if (security) execFileSync("python3", [path.join(app, "tools/tasks.py"), "pack", "on", "security-watch", "--yes"], { cwd: ws, env, stdio: "pipe" });

    const date = "2026-01-01", editions = path.join(ws, "data/trend-watch/editions");
    const stories = ["work", "interest", "world", "detour"].map((slot) => ({
      slot, id: slot, title: "Headline " + slot, short: "Short " + slot, theme: "Science", lead: "Lead", why: "Because", read: "3 min", next: ["Topic"],
      blocks: [{ type: "p", text: "Summary" }, { type: "quiz", q: "1 + 1?", choices: ["1", "2"], answer: 1, explain: "Add them" }], cover: { image: "test.png" },
      terms: [{ term: "Term", text: "Meaning" }], ask: ["Tell me more"], sources: [{ title: "Source", url: "https://example.com/", by: "Example" }],
    }));
    fs.mkdirSync(path.join(editions, date), { recursive: true });
    fs.writeFileSync(path.join(editions, date, "test.png"), PNG);
    fs.writeFileSync(path.join(editions, date, "edition.js"), "TREND.edition(" + JSON.stringify({ date, stories, themes: ["Science"] }) + ");");
    fs.writeFileSync(path.join(editions, "index.js"), "TREND.index(" + JSON.stringify([{ date, stories }]) + ");");

    const port = await availablePort(), origin = `http://127.0.0.1:${port}`;
    server = spawn("python3", [path.join(app, "tools/tasks.py"), "serve", String(port)], { cwd: ws, stdio: ["ignore", "ignore", "pipe"], env });
    server.stderr.on("data", (chunk) => { log = (log + chunk).slice(-3000); });
    for (let i = 0; i < 120 && server.exitCode === null; i++) { try { const r = await fetch(origin + "/packs.js"); await r.text(); if (r.ok) break; } catch {} await delay(150); }

    browser = await launchChromium();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", locale: "en-US" });
    page.setDefaultTimeout(10000);
    page.on("pageerror", (e) => errors.push(e.stack || e.message));
    const frame = (id) => page.frames().find((f) => f.url().includes(`/pack-frame/${id}/`));
    const look = async (id, where) => {
      await delay(250);
      for (const text of await frame(id).evaluate(leftovers)) if (!missing.has(id + " | " + text)) missing.set(id + " | " + text, where);
      if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, (id + "-" + where).replace(/[^\w-]+/g, "_").slice(0, 80) + ".png") }); }
    };
    const open = async (id) => { await page.goto("about:blank"); await page.goto(origin + "/#/" + id); const view = page.frameLocator(`iframe[data-pack-frame="${id}"]`); await view.locator("button:visible").first().waitFor(); return view; };

    // ---------- Daily Trends ----------
    let view;
    if (want("trend-watch")) {
    view = await open("trend-watch");
    await view.locator(".tw-story").waitFor(); await look("trend-watch", "issue");
    await view.locator('.tw-foot [data-voice="tell"]').click(); await look("trend-watch", "voice");
    await view.locator("[data-study-story]").first().click(); await look("trend-watch", "study");
    await view.locator(".tw-more button").first().click(); await look("trend-watch", "curious");
    for (const mode of ["map", "changes"]) { await view.locator(`[data-mode="${mode}"]`).click(); await look("trend-watch", mode); }

    }

    // ---------- Cloud operations ----------
    if (want("cloud-costs")) {
    view = await open("cloud-costs");
    await look("cloud-costs", "start");
    await view.getByRole("button", { name: "See a sample" }).click();
    const groups = view.locator("#tabs [data-group]");
    for (let g = 0; g < await groups.count(); g++) {
      await groups.nth(g).click(); await delay(200);
      const tabs = view.getByRole("tab");
      for (let i = 0; i < await tabs.count(); i++) {
        await tabs.nth(i).click(); await delay(500);
        const name = await tabs.nth(i).innerText();
        await look("cloud-costs", name);
        await view.locator("details:not([open])").evaluateAll((all) => all.forEach((d) => { d.open = true; }));
        await look("cloud-costs", name + " open");
        const selects = view.locator("select:visible");
        for (let s = 0; s < await selects.count(); s++) {
          const count = await selects.nth(s).locator("option").count().catch(() => 0);
          if (count > 1) { await selects.nth(s).selectOption({ index: count - 1 }).catch(() => {}); await look("cloud-costs", name + " select " + s); }
        }
      }
    }

    }

    // ---------- Security check ----------
    if (security && want("security-watch")) {
      view = await open("security-watch");
      await look("security-watch", "start");
      await view.locator('#tabs [data-v="home"]').click(); await look("security-watch", "welcome");
      await view.getByRole("button", { name: /Add a project/ }).first().click();
      await look("security-watch", "project");
      const act = (name) => view.locator(`[data-act="${name}"]:visible`).first().click();
      const tab = async (name) => { await view.locator(`#tabs [data-v="${name}"]`).click(); await look("security-watch", name); };
      await view.locator("#asset-name").fill("Billing (sample)"); await act("save-asset"); await look("security-watch", "saved");
      await view.locator("#code-files").setInputFiles([
        { name: "client.py", mimeType: "text/plain", buffer: Buffer.from("import requests\nrequests.get(url, verify=False)\nimport yaml\nyaml.load(x)\n") },
        { name: "settings.ts", mimeType: "text/plain", buffer: Buffer.from("const other = { rejectUnauthorized: false };") }]);
      await look("security-watch", "scanned");
      await view.locator("#report-file").setInputFiles({ name: "scan.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ checked_at: "2026-01-01T12:00:00Z", errors: ["failed"],
        items: [{ name: "example-ledger", version: "1.0.0", kind: "vendor", vulns: [{ id: "CVE-2099-0001", summary: "Denial of service", fixed: "1.0.1" }] }, { name: "partial", version: "1", vulns: null }] })) });
      await look("security-watch", "imported");
      await tab("home"); await act("team"); await view.locator('#tabs [data-v="controls"]').waitFor();
      for (const name of ["home", "queue", "controls"]) await tab(name);
      await view.locator('[data-act="control"]').first().click(); await look("security-watch", "control");
      await act("save-control"); await look("security-watch", "control error"); await view.locator('[data-act="close"]:visible').first().click({ timeout: 1000 }).catch(() => {});
      await tab("queue");
      for (let i = 0; i < await view.locator('[data-act="review"]').count(); i++) {
        await view.locator('[data-act="review"]').nth(i).click(); await look("security-watch", "review " + i);
        await act("save-review"); await look("security-watch", "review saved " + i);
        await view.locator('[data-act="close"]:visible').first().click({ timeout: 1000 }).catch(() => {});   // a saved review closes by itself
      }
      await tab("home"); await act("report"); await look("security-watch", "report");
      // The full check with a result, and the ledger's findings in the same list. Findings that left GitHub's open list move to the history.
      const auditDir = path.join(ws, "data/pack-store/security-watch/group-audits");
      fs.mkdirSync(auditDir, { recursive: true });
      fs.writeFileSync(path.join(auditDir, "repo-1.json"), JSON.stringify({ schema: 1, kind: "repo", name: "demo", place: "~/demo", repo: "example/repo", at: "2026-01-02T00:00:00Z", base: { at: "2026-01-01T00:00:00Z" }, new: ["k1"], gone: ["Old finding"],
        checks: [{ name: "Example", status: "ok", note: "" }], findings: [{ key: "k1", check: "Example", level: 1, title: "Example finding", why: "Reason", action: "Action", where: "", ref: "", url: "", proof: "" }] }));
      const storeFile = path.join(ws, "data/pack-store/security-watch.json"), store = JSON.parse(fs.readFileSync(storeFile, "utf8"));
      const at = new Date().toISOString();
      store.findings.push(...[1, 2].map((n) => ({ ...store.findings[0], id: "gone-" + n, key: "gone-" + n, kind: "GitHub CodeQL", ref: "py/path-injection", title: "Uncontrolled data", component: "CodeQL #" + n,
        severity: "high", githubRepo: "example/repo", location: "app.py:" + n, first: at, last: at, impact: "未判定", phase: "未着手", owner: "", due: "", decision: "", action: "", verification: "", githubAbsent: at })));
      fs.writeFileSync(storeFile, JSON.stringify(store));
      view = await open("security-watch"); await view.locator(".audit-row").first().waitFor();
      await view.locator("main").evaluate((el) => el.querySelectorAll("details").forEach((d) => { d.open = true; })); await look("security-watch", "one list");
      await tab("queue"); await view.locator(".gone-history").waitFor();
      await view.locator("main").evaluate((el) => el.querySelectorAll("details").forEach((d) => { d.open = true; })); await look("security-watch", "gone list");
      await act("report"); assert.match(await view.locator("#report-text").inputValue(), /Gone from GitHub: 2/); await look("security-watch", "gone report");
    }
    assert.equal(missing.size, 0, missing.size + " Japanese texts left");
    assert.deepEqual(errors, []);
    console.log("ok: packs in English");
  } catch (e) {
    for (const [text, where] of missing) console.error(where + " | " + text);
    if (!missing.size) console.error(log, errors);
    else console.error(errors);
    throw e;
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
