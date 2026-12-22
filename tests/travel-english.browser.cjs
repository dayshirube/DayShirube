// node tests/travel-english.browser.cjs <playwright-core> <test Chromium or -> [screenshot dir]
// Goes through the Travel planner pack in English (samples, a saved trip, its tabs, forms and booklet) and fails when Japanese is left.
// PART=samples|trips runs one part, so that they can go side by side.
// Outside: a download
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const launch = require("./browser-launch.cjs");

const core = path.resolve(__dirname, ".."), shots = process.argv[4] || "", part = process.env.PART || "";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO5W8jMAAAAASUVORK5CYII=", "base64");
const leftovers = () => {
  const JA = /[ぁ-んァ-ヶ一-龥々]/, found = new Set();
  const walk = (el) => {
    if (/^(SCRIPT|STYLE|TEMPLATE)$/.test(el.tagName) || el.lang === "ja" && el !== document.documentElement) return;
    for (const name of ["title", "aria-label", "placeholder", "alt", "label", "data-tip"]) { const v = el.getAttribute(name); if (v && JA.test(v)) found.add(`[${name}] ${v}`); }
    for (const node of el.childNodes) {
      if (node.nodeType === 3 && JA.test(node.data)) found.add(node.data.trim().replace(/\s+/g, " "));
      else if (node.nodeType === 1) walk(node);
    }
  };
  document.querySelectorAll(".tr-app, .tr-dialog[open], .ds-modal").forEach(walk);
  return [...found];
};
const ymd = (shift) => { const d = new Date(Date.now() + shift * 864e5); return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(d); };

(async () => {
  const ws = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "travel-english-"))), missing = new Map(), errors = [];
  let server, browser;
  try {
    fs.cpSync(path.join(core, "template/workspace"), ws, { recursive: true });
    const ui = path.join(ws, "data/ui.yaml");
    fs.writeFileSync(ui, fs.readFileSync(ui, "utf8").replace(/^language: .*$/m, "language: en"));
    const project = path.join(ws, "data/projects/misc.yaml");
    fs.writeFileSync(project, fs.readFileSync(project, "utf8")
      .replace(/^name: .*$/m, "name: Miscellaneous")
      .replace(/^short: .*$/m, "short: Misc"));
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({ enabled: [], installed_official: ["travel-planner", "travel-split"], catalogs: [] }));
    const home = path.join(ws, ".home"); fs.mkdirSync(home);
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
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: "en-US", timezoneId: "Asia/Tokyo", reducedMotion: "reduce" });
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem("focus-edit", "on");
      sessionStorage.removeItem("travel-planner-location");
    });
    await page.route("https://tile.openstreetmap.org/**", (r) => r.fulfill({ contentType: "image/png", body: PNG }));
    await page.route("**/api/travel-planner/rates?*", (r) => r.fulfill({ json: { currency: "EUR", status: "live", fetchedAt: "2026-12-01T00:00:00Z",
      points: [{ date: "2026-07-01", rate: 175 }, { date: "2026-10-06", rate: 177 }, { date: "2026-12-01", rate: 180 }] } }));
    let step = 0;
    const look = async (where, wait = 300) => {
      await page.waitForTimeout(wait);
      for (const text of await page.evaluate(leftovers)) if (!missing.has(text)) missing.set(text, where);
      if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, String(++step).padStart(2, "0") + "-" + where.replace(/[^\w-]+/g, "_") + ".png") }); }
    };
    const app = page.locator(".tr-app"), dialog = page.locator(".tr-dialog[open], .ds-modal");
    const unfold = () => page.evaluate(() => document.querySelectorAll(".tr-app details:not([open]), .ds-modal details:not([open]), .tr-dialog[open] details:not([open])").forEach((d) => { d.open = true; }));
    const close = async () => { for (let i = 0; i < 4 && await dialog.count(); i++) { await page.keyboard.press("Escape"); await page.waitForTimeout(250); } assert.equal(await dialog.count(), 0, "The dialog closes"); };
    const form = async (where, target) => { await target.click(); await dialog.first().waitFor(); await unfold(); await look(where); await close(); };
    const tr = (key, value) => app.locator(`[data-tr="${key}"]${value ? `[data-value="${value}"]` : ""}`).first();
    const tabs = async (where, use = {}) => {
      for (let group = 0; group < 2; group++) {
        const switcher = app.locator("[data-tr-tabs] [data-group]");
        if (await switcher.count()) await switcher.nth(group).click();
        for (const key of await app.locator("[data-tr-tabs] [data-v]").evaluateAll((all) => all.map((e) => e.dataset.v))) {
          await app.locator(`[data-tr-tabs] [data-v="${key}"]`).click();
          await look(`${where} ${key}`, 450); await unfold(); await look(`${where} ${key} open`, 150);
          if (use[key]) await use[key]();
        }
        if (!await switcher.count()) break;
      }
    };
    const open = async () => {
      await page.goto(origin + "/?travel-test=" + randomUUID() + "#/travel-planner");
      await page.waitForFunction(() => uiLanguage === "en" && TravelIdeas.loaded && document.querySelector(".tr-home"));
    };

    // Samples, before anything is saved
    await open(); await look("home", 900);
    await page.setViewportSize({ width: 390, height: 844 });
    await look("home narrow");
    assert.ok(await app.evaluate(element => element.scrollWidth <= element.clientWidth + 2));
    await page.setViewportSize({ width: 1280, height: 900 });
    await tr("compare").click(); await look("compare");
    if (part !== "trips") for (const id of ["lisbon", "kyoto", "seoul"]) {
      if (await tr("home").count()) await tr("home").click();
      await tr("preview", id).click();
      if (id === "lisbon") {
        const heading = app.locator(".tr-trip-banner h1");
        assert.equal(await heading.textContent(), "Trip to Lisbon");
        await page.evaluate(() => { setUiLanguage("ja"); render(false); });
        assert.equal(await heading.textContent(), "リスボンの旅");
        await page.evaluate(() => { setUiLanguage("en"); render(false); });
        assert.equal(await heading.textContent(), "Trip to Lisbon");
      }
      await tabs("sample " + id);
    }
    if (part !== "samples") {
    // A trip that is on today, made from the sample, with every kind of record
    const trip = randomUUID(), soon = randomUUID(), days = 3;
    const save = (id, title, start, extra) => page.evaluate(async ([id, title, start, days, extra]) => {
      const { guide, items, ...city } = JSON.parse(JSON.stringify(TravelDestinations[0]));
      await api("/api/travel-save", { expected: 0, trip: { id, title, destination: city.name, start, days, travelers: 2, budget: 400000, currency: "EUR", cover: "lisbon",
        items: items.map((i, n) => ({ ...i, time: i.time || (i.day ? `${9 + n % 8}:00`.padStart(5, "0") : "") })), guide, ...extra } });
    }, [id, title, start, days, extra]);
    const first = await page.evaluate(() => TravelDestinations[0].items[0].id);
    await save(trip, "Spring in Lisbon", ymd(-1), { members: ["Alex", "Sam"], fx: { currency: "EUR", rate: 180, date: ymd(-3), source: "" },
      spend: [{ id: randomUUID(), day: 1, kind: "food", title: "Lunch", amount: 40, priceCurrency: null, item: first, note: "Tiles", paidBy: "Alex", split: [] },
        { id: randomUUID(), day: 0, kind: "shop", title: "Guidebook", amount: 2000, priceCurrency: "JPY", item: "", note: "", paidBy: "", split: [] }],
      settlements: [], prep: [{ id: randomUUID(), kind: "todo", title: "Choose insurance", due: ymd(-2), done: false, note: "", task: "" }] });
    await save(soon, "Autumn walk", ymd(10), {});
    await open(); await look("home with trips", 700);
    const collection = app.locator('[data-tr="collection"]');
    for (let i = 0; i < await collection.count(); i++) { await collection.nth(i).click(); await look("collection " + i); }
    const upcoming = () => app.locator('[data-tr="collection"]:not([data-value="past"])').first().click();
    const buttonNamed = (name) => app.getByRole("button", { name, exact: true }).first();
    for (const id of [trip, soon]) {
      await open(); if (await tr("home").count()) await tr("home").click();
      await upcoming(); await tr("open", id).click(); await app.locator("[data-tr-tabs]").waitFor();
      await tabs(id === trip ? "trip" : "soon", id === trip ? {
        plan: async () => {
          await form("edit item", tr("item")); await form("place details", tr("place")); await form("photo", tr("photo"));
          await page.evaluate(() => {
            window.DSUI_HOST = { ...DSUI_HOST, chat: async (text) => { window.travelTestPrompt = text; } };
          });
          await tr("consult").click(); await dialog.first().waitFor(); await look("ask AI");
          await dialog.locator('button[type="submit"], [data-r="1"]').click();
          await dialog.waitFor({ state: "detached" });
          const prompt = await page.evaluate(() => window.travelTestPrompt);
          assert.ok(prompt.startsWith("/travel-plan\n") && prompt.includes(trip) && prompt.includes("Topic: "));
          assert.doesNotMatch(prompt, /[ぁ-んァ-ヶ一-龥]/);
          await form("details", tr("settings"));
        },
        prep: async () => { await form("prep add", tr("prep-add")); await form("prep edit", tr("prep-edit")); await form("prep task", tr("prep-task")); },
        budget: async () => { await form("spend add", tr("spend-add")); await form("spend edit", tr("spend-edit")); await form("members", tr("members")); await form("rate", tr("manual-rate")); },
        guide: async () => form("guide add", buttonNamed("Add a guide note")),
        book: async () => {   // the file that is handed to others
          const [file] = await Promise.all([page.waitForEvent("download"), tr("download").click()]);
          const html = fs.readFileSync(await file.path(), "utf8").replace(/data:[^"')]+/g, "").replace(/<(style|script)[\s\S]*?<\/\1>/g, "");
          for (const text of [file.suggestedFilename(), ...html.split(/[<>]/)]) if (/[ぁ-んァ-ヶ一-龥]/.test(text)) missing.set(text.trim(), "booklet file");
          assert.match(html, /<html lang="en"/);
          assert.match(html, /Travel planner/);
        },
        album: async () => form("album add", buttonNamed("Add photos")),
      } : {
        prep: async () => { await tr("prep-starter").click(); await look("common items", 900); },
      });
    }
    await tr("home").click(); await form("new trip", buttonNamed("New trip"));

    }
    // A place saved in either language still finds its sample
    const same = await page.evaluate(() => TravelDestinations[0].items.map((i) => TravelDestinations.same(i.name, i.name)).every(Boolean) && TravelDestinations.same("Lisbon", "リスボン") && !TravelDestinations.same("Lisbon", "京都"));
    assert.ok(same);
    for (const [text, where] of missing) console.log(where, "|", text.slice(0, 160));
    console.log(missing.size + " Japanese texts left");
    assert.deepEqual(errors, []);
    assert.equal(missing.size, 0);
  } finally {
    await browser?.close(); server?.kill();
    fs.rmSync(ws, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
