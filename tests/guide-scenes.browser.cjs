// node tests/guide-scenes.browser.cjs <playwright-core> <chromium or -> [folder for screenshots]
// Moving samples and folding in the user guide: scenes parse and play, folds keep their state, narrow and dark layouts hold.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { once } = require("node:events");
const { spawn, execFileSync } = require("node:child_process");
const launch = require("./browser-launch.cjs");

const core = path.resolve(__dirname, "..");
const shots = process.argv[4];
const CHAPTERS = ["start", "screens", "ai", "mobile", "packs", "help"];

async function run() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "guide-scenes-"));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "guide-scenes-home-"));   // an empty home: the AI history of this computer takes long to read
  const PYTHONUSERBASE = execFileSync("python3", ["-c", "import site; print(site.getuserbase())"], { encoding: "utf8" }).trim();
  let server;
  const browsers = [];
  try {
    fs.cpSync(path.join(core, "template/workspace"), ws, { recursive: true });
    const probe = net.createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise((done) => probe.close(done));
    const origin = "http://127.0.0.1:" + port;
    server = spawn("python3", [path.join(core, "tools/tasks.py"), "serve", String(port)], { cwd: ws, env: { ...process.env, HOME: home, USERPROFILE: home, PYTHONUSERBASE, BRIDGE_HOME: ws }, stdio: "ignore" });
    for (let attempts = 0; ; attempts++) {
      try { const res = await fetch(origin + "/data.js"); await res.arrayBuffer(); if (res.ok) break; } catch {}
      if (attempts === 300 || server.exitCode !== null) throw Error("the test server did not start");
      await new Promise((done) => setTimeout(done, 100));
    }
    const errors = [];
    const open = async (opts) => {   // one browser per page: single-process Chromium cannot hold several
      const browser = await launch(); browsers.push(browser);
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: "ja-JP", timezoneId: "Asia/Tokyo", ...opts });
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => { if (/\[guide\]/.test(m.text())) errors.push(m.text()); });
      page.setDefaultTimeout(15000);
      return page;
    };
    const go = async (page, c) => { await page.goto(`${origin}/#/guide?c=${c}`); await page.locator(`[data-guide-body="${c}"] h1`).waitFor(); };
    const snap = async (page, name, opts) => { if (shots) await page.screenshot({ path: path.join(shots, name + ".png"), ...opts }); };

    // Plays by itself. A chosen step shows progress without advancing.
    const plays = async () => {
      const page = await open({ reducedMotion: "no-preference" });
      await go(page, "start");
      const scene = page.locator("[data-guide-scene]").first(), tab = (i) => scene.locator(`[data-gs-step="${i}"]`);
      await scene.scrollIntoViewIfNeeded();
      assert.equal(await tab(0).getAttribute("aria-selected"), "true");
      await page.waitForTimeout(3800);
      await snap(page, "start-chat");
      await page.waitForFunction(() => document.querySelector('[data-gs-step="1"]').getAttribute("aria-selected") === "true", null, { timeout: 9000 });
      await page.waitForTimeout(2600);
      await snap(page, "start-photo");
      await page.waitForFunction(() => {   // the part to look at ends up inside the stage
        const box = (part) => document.querySelector("[data-guide-scene] " + part)?.getBoundingClientRect(), ring = box(".gs-shot.on .gs-ring"), stage = box(".gs-stage");
        return ring?.width && ring.left >= stage.left && ring.top >= stage.top && ring.right <= stage.right && ring.bottom <= stage.bottom;
      });
      await tab(2).click();
      assert.match(await scene.locator("[data-gs-play]").innerText(), /続きを見る/);
      assert.equal(await scene.locator("[data-gs-open]").getAttribute("href"), "#/memo");
      const progress = (i) => tab(i).locator(".gs-bar").evaluate((el) => el.getBoundingClientRect().width / el.parentElement.getBoundingClientRect().width);
      await expectProgress(2);
      if (shots) await page.waitForTimeout(2600);
      await snap(page, "start-memo");
      await tab(2).locator(".gs-bar").evaluate((el) => el.getAnimations().find((animation) => animation.constructor === Animation).finished.then(() => null));
      assert.equal(await progress(2), 1);
      assert.equal(await tab(2).getAttribute("aria-selected"), "true");
      await tab(2).press("ArrowDown");
      assert.equal(await tab(3).getAttribute("aria-selected"), "true");
      assert.equal(await progress(2), 0);
      await expectProgress(3);

      function expectProgress(i) {
        return page.waitForFunction((step) => {
          const bar = document.querySelector(`[data-gs-step="${step}"] .gs-bar`);
          const width = bar.getBoundingClientRect().width;
          return width > 0 && width < bar.parentElement.getBoundingClientRect().width;
        }, i);
      }
    };

    // Every part pointed at is inside the stage, in every chapter
    const reads = async () => {
      const still = await open({ reducedMotion: "reduce" });
      for (const c of CHAPTERS) {
        await go(still, c);
        await still.waitForFunction(() => [...document.querySelectorAll(".gs-cam img")].every((x) => x.complete && x.naturalWidth));
        if (c === "start") {
          const tab = still.locator('[data-gs-step="2"]').first();
          await tab.click();
          assert.equal(await tab.locator(".gs-bar").evaluate((el) => el.getAnimations().some((animation) => animation.constructor === Animation)), false);
        }
        const bad = await still.evaluate(() => [...document.querySelectorAll("[data-guide-scene]")].flatMap((box) => [...box.querySelectorAll('[data-gs-kind="shot"]')].filter((t) => {
          t.click();
          const r = box.querySelector(".gs-shot.on .gs-ring").getBoundingClientRect(), s = box.querySelector(".gs-stage").getBoundingClientRect();
          return r.left < s.left - 1 || r.top < s.top - 1 || r.right > s.right + 1 || r.bottom > s.bottom + 1;
        }).map((t) => t.textContent)));
        assert.deepEqual(bad, [], c);
        assert.equal(await still.locator("[data-guide-body] code.language-scene").count(), 0, c);
        assert.ok(!(await still.locator("[data-guide-body]").evaluate((x) => x.textContent)).includes("**"), c + ": no leftover Markdown marks");
        await snap(still, "chapter-" + c, { fullPage: false });
      }

      for (const [c, steps] of [["mobile", [0, 1, 3]], ["packs", [0, 2]]]) {
        await go(still, c);
        for (const k of steps) { await still.locator(`[data-gs-step="${k}"]`).click(); await still.waitForFunction(() => document.querySelector(".gs-shot.on.aimed")); await snap(still, `${c}-step${k}`); }
      }

      // Folds: closed at first, open on click, kept after a repaint, all at once
      await go(still, "ai");
      const sec = still.locator(".guide-sec"), n = await sec.count();
      assert.ok(n > 10);
      assert.equal(await still.locator(".guide-sec[open]").count(), 0);
      await sec.nth(1).locator("summary").click();
      await still.evaluate(() => render(false));
      assert.equal(await still.locator(".guide-sec[open]").count(), 1);
      await snap(still, "ai-open");
      await still.locator("[data-guide-all]").click();
      assert.equal(await still.locator(".guide-sec[open]").count(), n);
      await go(still, "start");
      await still.locator(".guide-more").first().scrollIntoViewIfNeeded();
      await snap(still, "start-lower");
      await still.locator(".guide-strip").first().scrollIntoViewIfNeeded();
      await snap(still, "start-strip");
      await still.locator(".guide-shot button").first().click();
      await still.locator("#zoomOv").waitFor();
    };

    const fits = async () => {   // narrow and dark
      const small = await open({ reducedMotion: "reduce", viewport: { width: 390, height: 844 }, colorScheme: "dark" });
      for (const c of ["start", "ai", "mobile", "packs"]) {
        await go(small, c);
        assert.ok(await small.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), c + " does not overflow");
        const cut = await small.evaluate(() => [...document.querySelectorAll("[data-gs-chat]")].filter((x) => x.scrollHeight > x.clientHeight + 1 || x.firstElementChild.getBoundingClientRect().top < x.getBoundingClientRect().top).map((x) => x.textContent));
        assert.deepEqual(cut, [], c + ": chat lines fit in the stage");
        await small.locator("[data-guide-scene]").first().scrollIntoViewIfNeeded();
        await snap(small, "narrow-dark-" + c);
      }
      const dark = await open({ reducedMotion: "reduce", colorScheme: "dark" });
      await go(dark, "screens");
      await snap(dark, "dark-screens");
    };
    const finds = async () => {   // search across chapters
      const page = await open({ reducedMotion: "reduce" });
      await go(page, "start");
      const box = page.locator("#guideSearch"), hit = page.locator("[data-guide-hit]");
      await box.fill("もざいく");   // hiragana finds katakana, in another chapter
      await hit.first().waitFor();
      assert.match(await hit.first().innerText(), /AI に頼む[\s\S]*画像を送る前に/);
      assert.ok(await page.locator("[data-guide-hit] mark").count() > 0);
      await page.evaluate(() => render(false));
      assert.equal(await box.inputValue(), "もざいく");
      assert.equal(await page.evaluate(() => document.activeElement.id), "guideSearch");
      await snap(page, "search");
      await box.press("ArrowDown");
      await page.keyboard.press("Enter");
      const sec = page.locator(".guide-sec[open]", { hasText: "画像を送る前に隠す" });
      await sec.waitFor();
      assert.match(page.url(), /c=ai$/);
      await page.waitForFunction(() => { const r = document.querySelector(".guide-arrived")?.getBoundingClientRect(); return r && r.top >= 0 && r.bottom <= innerHeight; });
      await snap(page, "search-arrived");
      assert.equal(await box.inputValue(), "");
      await box.fill("声で書きたい");   // no exact match
      await page.locator("[data-guide-found]", { hasText: "近い内容" }).waitFor();
      assert.match(await hit.first().innerText(), /声で書く/);
      await box.fill("控えを書き出す");
      await page.locator("[data-guide-found]", { hasText: "件見つかりました" }).waitFor();
      await hit.first().click();
      await page.locator(".guide-sec[open]", { hasText: "パスワードをしまう" }).waitFor();
      await box.fill("前の版に戻したい");   // a question in the help chapter
      await hit.filter({ hasText: "困ったとき" }).first().click();
      await page.locator(".guide-sec[open]", { hasText: "調子が悪い" }).waitFor();
      await box.fill("TASKS.md");   // inside "details" of a numbered step
      await hit.first().click();
      await page.locator('[data-guide-body="start"] .guide-more[open]', { hasText: "TASKS.md" }).waitFor();
      await box.fill("<b>zzqq</b>");
      await page.locator("[data-guide-found]", { hasText: "見つかりませんでした" }).waitFor();
      await snap(page, "search-none");
      await page.locator("[data-guide-ask]").click();
      await page.waitForFunction(() => [...document.querySelectorAll("#screenChat textarea, #screenChat [contenteditable]")].some((x) => (x.value || x.textContent).includes("zzqq")));
      await box.press("Escape");
      assert.equal(await page.locator("[data-guide-body]").isVisible(), true);
    };
    // English chapters: every photo loads, search reads the English text, and other languages fall back to English
    const english = async () => {
      const page = await open({ reducedMotion: "reduce" });
      const speak = async (lang) => {   // the same steps as the language setting
        await page.evaluate(async (l) => { const ui = await api("/api/ui", { language: l }); D.ui = { ...D.ui, language: ui.language }; setUiLanguage(ui.language); render(false); }, lang);
        await page.waitForFunction((l) => document.documentElement.lang === l, lang);
      };
      await go(page, "start");
      await speak("en");
      for (const [c, title] of [["start", "Getting started"], ["screens", "Screens"], ["ai", "Ask AI"], ["mobile", "Mobile"], ["packs", "Packs"], ["help", "Troubleshooting"]]) {
        await go(page, c);
        await page.locator("[data-guide-body] h1", { hasText: title }).waitFor();
        const broken = await page.evaluate(async () => {
          const list = [...document.querySelectorAll("[data-guide-body] img")];
          for (const im of list) im.loading = "eager";
          await Promise.all(list.map((im) => im.decode().catch(() => {})));
          return list.filter((im) => !im.naturalWidth || !im.src.includes("/guide/en/")).map((im) => im.src);
        });
        assert.deepEqual(broken, [], c);
        const leads = await page.locator(".guide-lead").allInnerTexts();
        assert.ok(leads.every((x) => x.length < 170), `${c}: the line under a heading is one sentence`);
        await snap(page, "en-" + c);
        if (c === "packs") { await page.setViewportSize({ width: 390, height: 844 }); await snap(page, "en-packs-narrow");
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "no sideways scroll in English"); await page.setViewportSize({ width: 1440, height: 1000 }); }
      }
      const box = page.locator("#guideSearch"), hit = page.locator("[data-guide-hit]");
      await box.fill("passphrase");
      await hit.filter({ hasText: "Keep your passwords" }).first().waitFor();
      await box.fill("how do I change a themes color");   // a sentence: the words that carry meaning decide
      await hit.filter({ hasText: "Change the look" }).first().waitFor();
      assert.ok((await hit.allInnerTexts()).every((x) => !/[ぁ-んァ-ン]/.test(x.split("\n")[1] || "")), "titles in the results are English");
      await snap(page, "en-search");
      await box.fill("zzqq");
      await page.locator("[data-guide-found]", { hasText: "Nothing found" }).waitFor();
      await box.press("Escape");
      await go(page, "start");
      await speak("ko");
      await page.locator("[data-guide-body] h1", { hasText: "Getting started" }).waitFor();
      await speak("ja");
      await page.locator("[data-guide-body] h1", { hasText: "はじめに" }).waitFor();
      await box.fill("合言葉");
      await hit.filter({ hasText: "パスワードをしまう" }).first().waitFor();
    };
    await Promise.all([plays(), reads(), fits().then(finds)]);   // three browsers at a time
    await english();

    assert.deepEqual(errors, []);
    console.log("ok guide-scenes");
  } finally {
    await Promise.all(browsers.map((b) => b.close().catch(() => {})));
    server?.kill();
    for (const dir of [ws, home]) fs.rmSync(dir, { recursive: true, force: true });
  }
}
run().catch((e) => { console.error(e); process.exit(1); });
