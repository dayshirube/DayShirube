// Usage: node tests/loading-center.browser.cjs <playwright-core> <test Chromium or -> [folder of packs, or -] [id,id…] [screenshot dir]
// The turning mark (loadingMark in js/core/loading.js) stands in the middle of the window while a pack's page loads, and inside what loads otherwise.
// SEED=<folder> copies <folder>/<id>* into the temporary records and also presses the tabs. PHONE=1 uses the phone screens.
const fs = require("node:fs"), path = require("node:path");
const launch = require("./browser-launch.cjs"), startFixture = require("./mobile-fixture.cjs");

(async () => {
  const folder = process.argv[4] && process.argv[4] !== "-" ? path.resolve(process.argv[4]) : "", root = folder || path.resolve(__dirname, "../packs");
  const only = process.argv[5]?.split(","), shots = process.argv[6], phone = !!process.env.PHONE;
  const meta = (id) => fs.readFileSync(path.join(root, id, "pack.yaml"), "utf8");
  const routeOf = (id) => meta(id).match(/^routes: *\[([\w-]+)/m)?.[1] || meta(id).match(/route: *([\w-]+)/)?.[1];
  const framed = (id) => /^screens:/m.test(meta(id));
  const ids = fs.readdirSync(root).filter((id) => (!only || only.includes(id)) && fs.existsSync(path.join(root, id, "pack.yaml")) && routeOf(id) && (!phone || framed(id)));
  const fx = await startFixture(folder ? { packs: Object.fromEntries(ids.map((id) => [id, path.join(root, id)])) } : { officialPacks: ids });
  let browser, wrong = 0;
  try {
    if (!folder) fs.writeFileSync(path.join(fx.ws, "data/packs.yaml"), JSON.stringify({ installed_official: ids, enabled: ids, catalogs: [] }));
    if (process.env.SEED) for (const name of fs.readdirSync(process.env.SEED)) if (ids.some((id) => name === id || name === `${id}.json`)) fs.cpSync(path.join(process.env.SEED, name), path.join(fx.ws, "data/pack-store", name), { recursive: true });
    browser = await launch();
    const page = await browser.newPage({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, isMobile: phone, hasTouch: phone, locale: "ja-JP", colorScheme: process.env.SCHEME || "light" });
    await page.addInitScript(() => { try { localStorage.setItem("focus-tour-off", "1"); } catch {} });
    let wait = 0;
    await page.route(/\/api\/(?!ui|data|status|health|chat|update|notify|attention|deps|extensions|pack-community|work|web-library|voice|secrets|push)/, async (route) => {
      if (wait) await new Promise((done) => setTimeout(done, wait)); await route.continue().catch(() => {}); });
    await page.goto(`${fx.origin}/${phone ? "m.html" : "#/settings"}`); await page.waitForTimeout(2500);
    const look = async (scope, id, what, strict) => {
      const found = await scope.waitForFunction(() => document.querySelector(".wait-mark:not([data-low])"), null, { timeout: 3500 }).then(() => true, () => false);
      if (!found) return console.log(`-- ${id} ${what}: no mark`);
      await page.waitForTimeout(250);
      const all = await scope.evaluate(() => {
        const view = document.querySelector("#view[data-route]")?.getBoundingClientRect() || { left: 0, right: innerWidth };
        const shapes = [...document.querySelectorAll(".skel")].map((s) => s.getBoundingClientRect()).filter((s) => s.height);
        const where = shapes.length ? { from: Math.round(Math.min(...shapes.map((s) => s.top)) / innerHeight * 100), wide: Math.max(...shapes.map((s) => s.right)) - Math.min(...shapes.map((s) => s.left)) > (view.right - view.left) * .7 } : { from: 0, wide: true };
        return [...document.querySelectorAll(".wait-mark")].map((el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2 - (view.left + view.right) / 2), y: Math.round((r.top + r.height / 2) / innerHeight * 100), h: Math.round(r.height), text: el.innerText, ...where }; });
      });
      const ok = all.length === 1 && all[0].h < 60 && (!all[0].wide || Math.abs(all[0].x) <= 24 && (all[0].from > 35 ? all[0].y > all[0].from : all[0].y >= 33 && all[0].y <= 66));   // a list low on the page keeps its mark in itself
      if (strict && !ok) wrong++;
      console.log(`${ok ? "ok" : strict ? "NG" : "--"} ${id} ${what}: ${JSON.stringify(all)}`);
      if (shots) await page.screenshot({ path: path.join(shots, `center-${id}-${what.replace(/[^\w\u3040-\u9fff]/g, "")}${phone ? "-phone" : ""}.png`) });
    };
    for (const id of ids) {
      wait = 0; await page.evaluate((p) => p ? mSwitchTab("today") : void (location.hash = "#/settings"), phone); await page.waitForTimeout(400);
      wait = 2600; await page.evaluate(([p, i, r]) => p ? mSwitchTab(`pack:${i}:${r}`) : void (location.hash = "#/" + r), [phone, id, routeOf(id)]);
      let scope = page;
      if (framed(id)) for (let i = 0; i < 40 && scope === page; i++) { scope = page.frames().find((f) => f.url().includes(`/pack-frame/${id}/`)) || page; if (scope === page) await page.waitForTimeout(100); }
      await look(scope, id, "opens", true);
      if (!process.env.SEED) continue;
      await scope.waitForFunction(() => !document.querySelector(".skel, .wait-mark"), null, { timeout: 15000 }).catch(() => {});
      const tabs = scope.locator(":is([role=tab], .ds-tabs button):visible"), n = Math.min(await tabs.count(), 8);
      for (let i = 1; i < n; i++) { const label = (await tabs.nth(i).innerText().catch(() => "")).trim(); if (await tabs.nth(i).click({ timeout: 800 }).then(() => true, () => false)) await look(scope, id, label, false); }
    }
  } finally { await browser?.close(); await fx.close(); }
  console.log(wrong ? `loading-center: ${wrong} off the middle` : "loading-center: ok"); process.exitCode = wrong ? 1 : 0;
})().catch((e) => { console.error(e); process.exitCode = 1; });
