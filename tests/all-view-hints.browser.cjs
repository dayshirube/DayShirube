// Run against tests/code-viewer-server.py with --chat-agents and the default packs.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const origin = process.argv[4] || "http://127.0.0.1:8976";
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(5000);
    await page.addInitScript(() => {
      if (window !== top) return;
      localStorage.setItem("focus-tour-off", "1");
      localStorage.setItem("focus-view-hints", "on"); // A previous preference must not restore inline hints.
    });
    await page.goto(origin + "/#/today");
    const visit = async route => {
      await page.goto(origin + "/#/" + route);
      await page.locator('#view[data-route="' + route.split("?")[0] + '"]').waitFor();
    };
    const hint = page.locator(".view-key-hint, .docs-key-hint, .view-hint-row, #view .kb-context");
    // The standalone setup wizard is not a navigation tab.
    const routes = await page.evaluate(() => Object.keys(VIEWS).filter(r => r !== "start"));
    const context = page.locator("#keysDlg .kb-context");
    const closeHelp = async () => {
      await page.keyboard.press("Escape");
      await page.locator("#keysDlg").waitFor({ state: "detached" });
    };
    const openHelp = async () => {
      await page.mouse.move(640, 2);
      await page.locator("#keysBtn").click();
      await context.waitFor();
    };
    const keys = () => context.locator("kbd:visible").allTextContents();
    for (const route of routes) {
      await visit(route);
      assert.equal(await hint.count(), 0, route);
      assert.equal(await context.count(), 0, route);
      await openHelp();
      assert.ok((await context.innerText()).trim(), route);
      await closeHelp();
    }
    await visit("long");
    await page.keyboard.press("x");
    await openHelp();
    assert.match(await context.innerText(), /タイムライン/);
    await closeHelp();
    await visit("chat");
    await page.locator(".chat-input").first().waitFor();
    assert.equal(await hint.count(), 0);
    const input = page.locator(".chat-input").first();
    await input.focus();
    await page.keyboard.press("?");
    assert.equal(await input.inputValue(), "?");
    assert.equal(await context.count(), 0);
    await page.keyboard.press("Escape");
    await page.keyboard.press("?");
    await context.waitFor();
    assert.deepEqual(await context.locator("kbd").allTextContents(), ["Enter", "Shift", "Enter"]);
    const key = context.locator("kbd").first();
    const style = () => key.evaluate(el => {
      const css = getComputedStyle(el);
      return [css.color, css.backgroundColor, css.boxShadow];
    });
    const neutral = await style();
    await key.evaluate(el => el.style.setProperty("--accent", "magenta"));
    assert.deepEqual(await style(), neutral);
    await closeHelp();
    assert.equal(await input.inputValue(), "?");
    assert.ok(await page.locator(".chat-main").first().evaluate(el => el.getBoundingClientRect().bottom <= innerHeight + 1));
    await visit("docs");
    await page.locator('[data-docs-layout="cards"]').click();
    const card = page.locator("[data-docs-card-heading]").first();
    await card.focus();
    await page.keyboard.press("?");
    await context.waitFor();
    assert.deepEqual(await keys(), ["↑", "↓", "←", "→", "Enter"]);
    await closeHelp();
    await page.keyboard.press("Enter");
    await openHelp();
    assert.match(await context.innerText(), /Esc/);
    await closeHelp();
    await page.keyboard.press("Escape");
    await card.evaluate(el => { if (el !== document.activeElement) throw Error("Card focus lost"); });
    await visit("packs");
    await page.locator("#packSearch").focus();
    await openHelp();
    assert.deepEqual(await keys(), ["Tab"]);
    await closeHelp();
    await visit("settings?tab=look");
    assert.equal(await page.locator("[data-view-hints]").count(), 0);
    assert.doesNotMatch(await page.locator("#view").innerText(), /画面上部の操作ヒント/);
    await visit("calendar");
    await page.setViewportSize({ width: 820, height: 740 });
    assert.equal(await hint.count(), 0);
    await page.keyboard.press("?");
    await context.waitFor();
    assert.deepEqual(await keys(), ["⇧←", "⇧→", "↓"]);
    await closeHelp();
    assert.deepEqual(errors, []);
    console.log("On-demand hints passed for", routes.length, "views, including focus changes, typing and legacy preferences");
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
