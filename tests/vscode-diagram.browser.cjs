// Arguments: playwright-core, Chromium path, @vscode/test-web server URL.
// Serve the built extension and a disposable folder containing diagram.md (see extension README).
// Needs: @vscode/test-web
// Server: tests/vscode-web-server.py
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

async function run() {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 960 }, locale: "ja-JP" });
    page.setDefaultTimeout(20000);
    await page.goto(process.argv[4].replace("127.0.0.1", "localhost"));   // VS Code opens its previews on *.localhost
    await page.locator(".monaco-list-row").filter({ hasText: "diagram.md" }).first().dblclick();
    await page.locator(".view-lines").filter({ hasText: "予約" }).first().waitFor();
    const mod = process.platform === "darwin" ? "Meta" : "Control";
    const previewFrame = page.waitForEvent("framenavigated", { predicate: f => f.url().includes("fake.html") });
    await page.keyboard.press(mod + "+k");
    await page.keyboard.press("v");
    const frame = await previewFrame;
    const diagram = frame.locator("ds-diagram").first();
    await diagram.locator(".dg-canvas svg").waitFor();
    assert.equal(await diagram.locator("image").count(), 2);
    assert.equal(await diagram.getAttribute("data-line"), "0");
    for (const layout of ["free", "hub", "network", "swimlane", "isometric", "layers", "auto", "flow"]) {
      await diagram.locator(".dg-layout").selectOption(layout);
      assert.equal(await diagram.locator(".dg-card").count(), 4);
    }
    await diagram.locator(".dg-scene").click();
    assert.match(await diagram.locator(".dg-info").innerText(), /予約申請/);
    await diagram.locator('g[role=button]').filter({ hasText: "予約 API" }).click();
    assert.match(await diagram.locator(".dg-info").innerText(), /空き枠/);
    if (process.env.DIAGRAM_SHOTS) await page.screenshot({ path: process.env.DIAGRAM_SHOTS + "/preview-side.png" });
    await page.locator(".view-lines .view-line").filter({ hasText: "title" }).first().click();
    await page.keyboard.press(mod === "Meta" ? "Meta+ArrowRight" : "End");
    await page.keyboard.type("Rev");
    await diagram.locator(".dg-title", { hasText: "Rev" }).waitFor();
    console.log("VS Code Markdown preview, layouts, scene, detail and live editing OK");
  } finally { await browser.close(); }
}

run().catch((err) => { console.error(err); process.exitCode = 1; });
