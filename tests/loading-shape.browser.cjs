// Run against tests/code-viewer-server.py with --chat-agents.
// node tests/loading-shape.browser.cjs <playwright-core> <executable or -> [origin] [folder for screenshots]
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const origin = process.argv[4] || "http://127.0.0.1:8976", shots = process.argv[5];
  let browser;   // one per width: single-process Chromium on macOS ends when a second context opens
  const errors = [];
  let wait = 0;   // how long the server takes to answer
  const open = async (options) => {
    await browser?.close();
    browser = await launch();
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, ...options });
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(20000);
    await page.addInitScript(() => {
      if (location.protocol === "about:") return;
      localStorage.setItem("focus-tour-off", "1");
      // Record what the page showed, frame by frame.
      window.seen = { most: 0, ghosts: 0, dips: 0, early: 0 };
      const look = () => {
        const shape = document.querySelector("#view .skel"), ghost = document.querySelector("body > .skel-ghost");
        if (shape) {
          const opacity = +getComputedStyle(shape).opacity;
          // A repaint must not blink. Another kind of shape is a new wait inside the content that has come, and starts invisible
          if (shape.dataset.skel === window.seen.kind && opacity < window.seen.last - .05) window.seen.dips++;
          window.seen.kind = shape.dataset.skel;
          window.seen.start ||= performance.now();
          if (document.querySelector(".wait-mark") && performance.now() - window.seen.start < 700) window.seen.early++;
          window.seen.last = opacity; window.seen.most = Math.max(window.seen.most, opacity);
        } else window.seen.last = window.seen.start = 0;
        if (ghost) window.seen.ghosts++;
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
      // How long the longest shape stood, whatever frames were drawn meanwhile
      const born = new Map();
      new MutationObserver(() => {
        const now = performance.now(), here = new Set(document.querySelectorAll("#view .skel"));
        for (const el of here) if (!born.has(el)) born.set(el, now);
        for (const [el, at] of born) if (!here.has(el)) { born.delete(el); window.seen.stood = Math.max(window.seen.stood || 0, now - at); }
      }).observe(document, { childList: true, subtree: true });
    });
    await page.route("**/api/**", async (route) => {
      if (wait && route.request().method() === "GET") await new Promise((done) => setTimeout(done, wait));
      await route.continue().catch(() => {});
    });
    return page;
  };
  const visit = async (page, route) => { await page.goto("about:blank"); await page.goto(`${origin}/#/${route}`, { waitUntil: "domcontentloaded" }); };
  const settled = (page) => page.waitForFunction(() => !document.querySelector(".skel, .skel-ghost"));
  const shot = (page, name) => shots ? page.screenshot({ path: `${shots}/${name}.png` }) : null;
  try {
    const page = await open();

    // A slow answer: the shape stands where the content will be, then melts away.
    wait = 1300;
    await visit(page, "docs");
    const shape = page.locator('#view .skel[data-skel="docs"]');
    await shape.waitFor();
    assert.equal(await shape.getAttribute("role"), "status");
    await page.waitForFunction(() => window.seen.most === 1);
    const before = await page.locator("#view .skel .panel").boundingBox();
    await page.evaluate(() => { for (let i = 0; i < 4; i++) setTimeout(() => render(false), i * 60); });   // repaints while loading
    await page.waitForTimeout(350);
    assert.equal(await page.evaluate(() => window.seen.dips), 0, "a repaint keeps the shape on screen");
    assert.equal(await page.evaluate(() => window.seen.early), 0, "no words at first");
    await page.locator(".docs-library-panel").waitFor();
    const after = await page.locator(".docs-library-panel").boundingBox();
    for (const side of ["x", "y", "width"]) assert.ok(Math.abs(before[side] - after[side]) < 6, `${side}: ${before[side]} → ${after[side]}`);
    await settled(page);
    assert.ok(await page.evaluate(() => window.seen.ghosts) > 0, "the shape melts into the content");

    // Leaving while it loads: nothing of the old screen stays over the new one.
    await visit(page, "docs");
    await page.waitForFunction(() => window.seen.most === 1);
    await page.evaluate(() => { location.hash = "#/board"; });
    await page.locator('#view[data-route="board"]').waitFor();
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => window.seen.ghosts), 0);

    // A fast answer shows no shape.
    wait = 0;
    await page.route("**/api/docs**", (route) => route.continue());
    await visit(page, "board");
    await page.locator('#view[data-route="board"]').waitFor();
    await settled(page);
    // On a busy machine no answer may be fast enough: try a few times, and judge only the fast one.
    let fast;
    for (let i = 0; i < 8 && !(fast?.stood < 160); i++) {   // 160 ms: a shape is still invisible (loading.css)
      if (i) { await page.evaluate(() => { location.hash = "#/board"; }); await page.locator('#view[data-route="board"]').waitFor(); await settled(page); }
      await page.evaluate(() => { Object.assign(window.seen, { most: 0, ghosts: 0, stood: 0 }); location.hash = "#/docs"; });   // moving between screens, not a reload
      await page.locator(".docs-library-panel").waitFor();
      await settled(page);
      fast = await page.evaluate(() => window.seen);
    }
    if (fast.stood < 160) assert.ok(fast.most < 1 && fast.ghosts === 0, JSON.stringify(fast));
    else console.log("note: no answer was fast enough to check that it shows no shape");

    // A long wait: the words appear. One light for the whole screen: bars at the same distance are lit together.
    wait = 20000;
    await visit(page, "minutes");
    await page.locator("#view .skel").first().waitFor();
    assert.equal(await page.locator("#view .skel").count(), 2);
    await page.waitForFunction(() => {
      const said = [...document.querySelectorAll(".wait-mark")];
      return said.length === 1 && getComputedStyle(said[0]).opacity === "1";   // once, not beside every shape
    });
    const off = await page.evaluate(() => {
      const period = LOADING_WAVE_MS, now = [...document.querySelectorAll("#view .skel i")].map((el) => {
        const r = el.getBoundingClientRect(), light = el.getAnimations({ subtree: true })[0];
        return (((light.currentTime - light.effect.getTiming().delay + (r.left * .5 + r.top * .9)) % period) + period) % period;
      });
      return Math.max(...now.map((t) => { const d = Math.abs(t - now[0]); return Math.min(d, period - d); }));
    });
    assert.ok(off < 60, `the light is out of step by ${off}ms`);
    await shot(page, "loading-minutes");

    for (const [route, kind] of [["toolbox", "cards"], ["apps", "rows"], ["pc", "stats"], ["settings", "form"], ["bots", "bots"], ["memo", "list"]]) {
      await visit(page, route);
      await page.locator(`#view .skel[data-skel="${kind}"]`).first().waitFor();
      await page.waitForFunction(() => window.seen.most === 1);
      await shot(page, `loading-${route}`);
    }

    // A narrow window, and no motion.
    const narrow = await open({ viewport: { width: 390, height: 800 }, colorScheme: "dark", reducedMotion: "reduce" });
    for (const route of ["docs", "pc", "toolbox", "bots", "settings"]) {
      await visit(narrow, route);
      await narrow.locator("#view .skel").first().waitFor();
      await narrow.waitForFunction(() => window.seen.most === 1);
      assert.equal(await narrow.evaluate(() => document.querySelector("#view .skel").getAnimations({ subtree: true }).filter((a) => a.animationName === "skel-light").length), 0);
      assert.ok(await narrow.evaluate(() => [...document.querySelectorAll("#view .skel i")].every((el) => el.getBoundingClientRect().right <= innerWidth)), `${route} fits`);
      await shot(narrow, `loading-narrow-${route}`);
    }
    assert.deepEqual(errors, []);
    console.log("loading-shape: ok");
  } finally { await browser?.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
