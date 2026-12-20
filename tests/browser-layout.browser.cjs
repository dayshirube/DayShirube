// Run against tests/code-viewer-server.py --browser-pack --chat-agents.
const assert = require("node:assert/strict");
const path = require("node:path");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = process.env.BROWSER_LAYOUT_WEBKIT
    ? await require(process.argv[2]).webkit.launch()
    : await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1568, height: 974 }, reducedMotion: "reduce" });
    await page.addInitScript(() => {
      localStorage.setItem("focus-tour-off", "1");
      window.nativeMessages = [];
      window.webkit = { messageHandlers: { dsWeb: { postMessage: msg => nativeMessages.push(msg) } } };
    });
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/browser");
    const query = page.locator(".wb-query");
    await query.fill("https://example.org/layout");
    await query.press("Enter");
    const geometry = () => page.evaluate(() => {
      const browser = document.querySelector(".wb").getBoundingClientRect();
      const sidebar = document.querySelector(".sidebar").getBoundingClientRect();
      const chat = document.querySelector("#packAiBtn").getBoundingClientRect();
      const message = nativeMessages.findLast(msg => msg.op === "show" || msg.op === "hide");
      return {
        left: browser.left, right: browser.right, bottomGap: innerHeight - browser.bottom,
        sidebarRight: sidebar.right, sidebarTop: sidebar.top, chatBottom: chat.bottom,
        view: message?.rect, documentHeight: document.documentElement.scrollHeight
      };
    });
    const capture = name => process.argv[5]
      ? page.screenshot({ path: path.join(process.argv[5], name + ".png") }) : Promise.resolve();
    await page.waitForFunction(() => nativeMessages.some(msg => msg.op === "show"));
    const closed = await geometry();
    assert.ok(closed.bottomGap <= 16 && closed.bottomGap >= 0, JSON.stringify(closed));
    assert.ok(closed.view.y + closed.view.h >= 974 - 17);
    assert.ok(closed.chatBottom <= closed.view.y, "the screen chat button must be above the native page");
    assert.ok(closed.left >= 12, "leave the left edge accessible to the pointer");
    assert.ok(1568 - closed.right <= 16);
    await capture("browser-full-height");

    await page.mouse.move(2, 340);
    await page.mouse.move(140, 340, { steps: 12 });
    await page.waitForFunction(() => {
      const sidebar = document.querySelector(".sidebar");
      return getComputedStyle(sidebar).opacity === "1";
    });
    const opened = await geometry();
    assert.ok(opened.view?.x >= opened.sidebarRight && opened.left >= opened.sidebarRight, JSON.stringify(opened));
    assert.equal(opened.right, closed.right);
    await capture("browser-sidebar-open");
    await page.mouse.move(700, 340);
    await page.waitForFunction(x => nativeMessages.findLast(msg => msg.op === "show")?.rect.x === x, closed.view.x);
    assert.equal(await page.evaluate(() => nativeMessages.filter(msg => msg.op === "show" && msg.nav).length), 1);

    await page.locator("#packAiBtn").click();
    await page.locator("#screenChat textarea").waitFor();
    await page.waitForFunction(() => {
      const rect = nativeMessages.findLast(msg => msg.op === "show" || msg.op === "hide")?.rect;
      return rect && rect.y + rect.h <= document.querySelector("#screenChat").getBoundingClientRect().top;
    });
    await page.locator("[data-screen-fold]").click();
    await page.locator("#screenChat").waitFor({ state: "hidden" });
    await page.waitForFunction(bottom => {
      const rect = nativeMessages.findLast(msg => msg.op === "show" || msg.op === "hide")?.rect;
      return rect && rect.y + rect.h === bottom;
    }, closed.view.y + closed.view.h);

    // The compact PC layout reserves the bottom navigation and keeps all controls reachable.
    await page.setViewportSize({ width: 390, height: 720 });
    await page.waitForFunction(() => document.querySelector(".sidebar").getBoundingClientRect().top < innerHeight);
    await page.waitForFunction(() => {
      const rect = nativeMessages.findLast(msg => msg.op === "show" || msg.op === "hide")?.rect;
      return rect && rect.x + rect.w < innerWidth && rect.y + rect.h <= document.querySelector(".sidebar").getBoundingClientRect().top;
    });
    const compact = await geometry();
    assert.ok(720 - compact.bottomGap <= compact.sidebarTop, JSON.stringify(compact));
    assert.equal(compact.documentHeight, 720);
    assert.ok(compact.chatBottom <= compact.view.y);
    await capture("browser-compact");

    await page.locator('.sidebar a[data-route="today"]').click();
    await page.waitForURL("**/#/today");
    await page.locator("#view + #packAiBtn").waitFor();
    console.log("Browser layout passed at 1568×974 and 390×720.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
