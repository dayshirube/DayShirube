// Fixture only: tests/code-viewer-server.py --starter-packs --pack-data
// Outside: a download
const assert = require("node:assert/strict");
const launchChromium = require("./browser-launch.cjs");

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || "http://127.0.0.1:8976";
    const page = await browser.newPage({ viewport: { width: 1180, height: 840 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(9000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(origin + "/#/settings?tab=data");
    const area = page.locator("[data-set-main=data]");
    const button = (id, act) => area.locator(`[data-record-id="${id}"][data-record-action="${act}"]`);
    await button("calendar", "preview").click();
    await area.getByText("data/pack-store/calendar.json", { exact: true }).waitFor();
    assert.equal(await button("calendar", "confirm").count(), 0);
    assert.equal(await button("bookkeeping", "preview").count(), 0);
    await button("demo-retired", "preview").click();
    await area.getByText("data/pack-store/demo-retired.json", { exact: true }).waitFor();
    if (process.env.PACK_SHOTS) await page.screenshot({ path: process.env.PACK_SHOTS + "/desktop.png" });
    const [download] = await Promise.all([page.waitForEvent("download"), button("demo-retired", "export").click()]);
    assert.equal(download.suggestedFilename(), "demo-retired.zip");
    assert.ok(await download.path());   // throws when the download failed
    await page.setViewportSize({ width: 390, height: 830 });
    await button("demo-retired", "confirm").click();
    await button("demo-retired", "cancel").click();
    await button("demo-retired", "confirm").click();
    if (process.env.PACK_SHOTS) await page.screenshot({ path: process.env.PACK_SHOTS + "/narrow.png" });
    assert.ok(await area.evaluate(e => e.scrollWidth <= e.clientWidth + 1));
    const [removed] = await Promise.all([page.waitForResponse(r => r.url().endsWith("/api/pack-data") && r.request().postDataJSON()?.action === "delete"), button("demo-retired", "delete").click()]);
    assert.equal(removed.status(), 200);   // reloading any earlier would race with the deletion
    await button("demo-retired", "preview").waitFor({ state: "detached" });
    await page.reload();
    await button("calendar", "preview").waitFor();
    assert.equal(await button("demo-retired", "preview").count(), 0);
    await page.goto(origin + "/#/settings?tab=integrations");
    await page.locator("[data-set-main=integrations]").waitFor();
    assert.equal(await page.locator('[data-int="slack"]').count(), 0);
    const statuses = await page.evaluate(async () => {
      const check = async (path, extra = {}) => (await fetch(path, {method: "POST",
        headers: {"X-Focus": "1", "Content-Type": "application/json", ...extra}, body: '{"action":"list"}'})).status;
      return [await check("/api/pack-data", {"X-Bridge-Remote":"1"}), await check("/api/pack-data", {"X-Screen-AI":"test"}),
        await check("/api/pc"), await check("/api/slack")];
    });
    assert.deepEqual(statuses, [403, 403, 404, 404]);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
