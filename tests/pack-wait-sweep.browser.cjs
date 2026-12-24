// Usage: node tests/pack-wait-sweep.browser.cjs <playwright-core> <test Chromium or -> [folder of packs, or - for the packs in this repository] [id,id…]
// Opens every pack with slow answers, presses its tabs, and lists each wait the person gets no sign of.
// What the app asks for by itself in the background (notices, updates, other packs) is let through.
const fs = require("node:fs"), path = require("node:path");
const launch = require("./browser-launch.cjs"), startFixture = require("./mobile-fixture.cjs");
// SEED=<folder> copies <folder>/<id>* into the temporary records, for a pack that shows its tabs only with data.
// HIDE=1 hides the automatic mark, to see that the check finds the waits it covers.
const HELD_MS = 2200, SIGN_MS = 1500;   // a sign is due 0.6–0.8 s after the press; the rest is slack for a busy machine

(async () => {
  const folder = process.argv[4] && process.argv[4] !== "-" ? path.resolve(process.argv[4]) : "", core = path.resolve(__dirname, "../packs");
  const root = folder || core, only = process.argv[5]?.split(",");
  const routesOf = (id) => { const y = fs.readFileSync(path.join(root, id, "pack.yaml"), "utf8"); return [...(y.match(/^routes: *\[([^\]]*)\]/m)?.[1].split(/, */) || []), ...[...y.matchAll(/route: *([\w-]+)/g)].map((m) => m[1])]; };
  const ids = fs.readdirSync(root).filter((id) => (!only || only.includes(id)) && fs.existsSync(path.join(root, id, "pack.yaml")) && routesOf(id).length);
  const fx = await startFixture(folder ? { packs: Object.fromEntries(ids.map((id) => [id, path.join(root, id)])) } : { officialPacks: ids });
  let browser, silent = 0;
  try {
    if (!folder) fs.writeFileSync(path.join(fx.ws, "data/packs.yaml"), JSON.stringify({ installed_official: ids, enabled: ids, catalogs: [] }));
    if (process.env.SEED) for (const name of fs.readdirSync(process.env.SEED)) {
      if (ids.some((id) => name === id || name === `${id}.json`)) fs.cpSync(path.join(process.env.SEED, name), path.join(fx.ws, "data/pack-store", name), { recursive: true });
    }
    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, locale: "ja-JP" });
    page.setDefaultTimeout(5000);
    await page.addInitScript(() => { try { localStorage.setItem("focus-tour-off", "1"); } catch {} });
    const held = new Map(); let asked = 0;
    await page.route(/\/api\/(?!ui|data|status|health|chat|update|ai-sessions\/count|usage|limits|notify|attention|deps|extensions|pack-community|work|web-library|voice|secrets|push)|^https:/, async (route) => {
      const key = Symbol(), url = route.request().url(); held.set(key, { at: Date.now(), url }); asked++;
      await new Promise((done) => setTimeout(done, HELD_MS)); held.delete(key);
      await (url.startsWith("https:") ? route.abort() : route.continue()).catch(() => {});
    });
    const MARKS = ".skel, .motion-loading, .motion-spinner, .chat-spin, .en-spinner, .ds-refresh[aria-busy=true]" + (process.env.HIDE ? "" : ", .wait-mark");
    const signs = (frame) => frame.evaluate((marks) => {
      const auto = document.querySelector(".wait-mark"); if (auto && !marks.includes(".wait-mark")) auto.style.display = "none";
      return [...document.querySelectorAll(marks)].some((el) => el.getClientRects().length) || /(読み込み|取得|照会|確認|検索|保存)中|しています…/.test(document.body.innerText);
    }, MARKS).catch(() => false);
    const watch = async (id, what) => {
      const from = Date.now(), missed = new Set();
      while (Date.now() - from < 3200) {
        const late = [...held.values()].filter((h) => h.at >= from - 50 && Date.now() - h.at > SIGN_MS);
        if (late.length && !(await Promise.all(page.frames().map(signs))).some(Boolean)) late.forEach((h) => missed.add(h.url.replace(/^http:\/\/[^/]+/, "").slice(0, 90)));
        if (Date.now() - from > 700 && !held.size) break;
        await page.waitForTimeout(120);
      }
      for (const url of missed) { silent++; console.log(`NG ${id} › ${what}: ${url}`); }
    };
    await page.goto(`${fx.origin}/#/settings`); await page.waitForTimeout(3000);
    for (const id of ids) for (const name of routesOf(id)) {
      await page.evaluate(() => { location.hash = "#/settings"; }); await page.waitForTimeout(300);
      held.clear(); await page.evaluate((to) => { location.hash = "#/" + to; }, name);
      const inFrame = /^screens:/m.test(fs.readFileSync(path.join(root, id, "pack.yaml"), "utf8")), before = asked;
      const packFrame = () => page.frames().find((f) => f.url().includes(`/pack-frame/${id}/`));
      if (inFrame) for (let i = 0; i < 60 && !(packFrame() && asked > before); i++) await page.waitForTimeout(100);
      await watch(id, `${name} opens`);
      const frame = packFrame(), scope = frame || page;
      if (inFrame && !frame) { silent++; console.log(`NG ${id}: no frame`); continue; }
      if (inFrame) await frame.waitForFunction(() => !document.querySelector(".skel, .wait-mark"), null, { timeout: 25000 }).catch(() => console.log(`note ${id}: still loading`));
      if (inFrame) { await frame.evaluate(() => window.focus()); await page.waitForTimeout(400); }   // a pack may reread quietly when it gets the focus
      const tabs = scope.locator(`${frame ? "" : "#view "}:is([role=tab], .ds-tabs button, .ds-seg button, .seg button, nav button):visible`);
      const n = Math.min(await tabs.count(), 8);
      for (let i = 0; i < n; i++) {
        const tab = tabs.nth(i), label = (await tab.innerText({ timeout: 800 }).catch(() => "")).trim().slice(0, 16);
        if (!await tab.click({ timeout: 800 }).then(() => true, () => false)) continue;
        await watch(id, `${name} › ${label}`);
      }
      console.log(`done ${id} ${name} (${n} tabs, ${asked - before} requests)`);
    }
  } finally { await browser?.close(); await fx.close(); }
  console.log(silent ? `pack-wait-sweep: ${silent} silent waits` : "pack-wait-sweep: ok"); process.exitCode = silent ? 1 : 0;
})().catch((e) => { console.error(e); process.exitCode = 1; });
