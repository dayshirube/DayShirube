// Run with the Chromium arguments in docs/code-structure.md. The optional last argument is a screenshot path.
const assert = require("node:assert/strict");
const launchChromium = require("./browser-launch.cjs");
const startFixture = require("./mobile-fixture.cjs");

(async () => {
  const fixture = await startFixture({ officialPacks: ["basics", "calendar", "pc"] });
  let browser;
  try {
    browser = await launchChromium();
    const page = await browser.newPage({ viewport: { width: 1200, height: 1060 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const nav = page.locator("#nav");
    const link = (route) => nav.locator(`a[data-route="${route}"]`);
    const group = (key) => nav.locator(`[data-nav-folder="${key}"]`);
    const picker = page.locator(".nav-folder-picker[open]");
    const editor = page.locator(".nav-folder-editor[open]");
    const openEdge = async () => {
      await page.mouse.move(5, 180);
      await page.waitForFunction(() => getComputedStyle(document.querySelector(".sidebar")).opacity === "1");
    };
    const registerExtensions = () => page.evaluate(() => {
      Bridge.registerView({ route: "sample-cloud-cost", title: "Cloud の構成と費用", group: "情報",
        icon: I.cloud.replace(/^<svg[^>]*>|<\/svg>$/g, ""), render: () => "<h1>Sample cloud cost</h1>" });
      Bridge.registerView({ route: "sample-trends", title: "毎日のトレンド", group: "情報",
        icon: I.chart.replace(/^<svg[^>]*>|<\/svg>$/g, ""), render: () => "<h1>Sample trends</h1>" });
    });

    await page.goto(fixture.origin + "/#/today");
    await page.locator('#view[data-route="today"]').waitFor();
    await registerExtensions();
    await openEdge();
    const shortcut = await link("sample-trends").locator("kbd").textContent();
    const todayShortcut = await link("today").locator("kbd").textContent();
    await link("sample-trends").dragTo(link("sample-cloud-cost"));
    await group("sample-cloud-cost").waitFor();
    const count = group("sample-cloud-cost").locator(".nav-folder-count");
    assert.equal(await count.textContent(), "2");
    assert.equal(await link("sample-trends").isVisible(), false);
    assert.equal(await link("sample-cloud-cost").isVisible(), false);
    assert.equal(await link("chat").getAttribute("draggable"), "false");
    await group("sample-cloud-cost").click();
    await picker.getByRole("link", { name: /毎日のトレンド/ }).click();
    await page.waitForURL("**/#/sample-trends");
    await page.getByRole("heading", { name: "Sample trends" }).waitFor();
    assert.ok(await group("sample-cloud-cost").evaluate((el) => el.classList.contains("active")));

    await openEdge();
    await link("launcher").dragTo(group("sample-cloud-cost"));
    await link("launcher").waitFor({ state: "hidden" });
    assert.equal(await count.textContent(), "3");
    await group("sample-cloud-cost").click();
    await picker.getByRole("button", { name: "グループを編集" }).click();
    await editor.getByRole("textbox", { name: "グループ名" }).fill("ときどき見る");
    await editor.getByRole("button", { name: "保存" }).click();
    await editor.waitFor({ state: "detached" });
    await group("sample-cloud-cost").getByText("ときどき見る").waitFor();
    await page.keyboard.press(todayShortcut);
    await page.waitForURL("**/#/today");
    await page.keyboard.press(shortcut);
    await page.waitForURL("**/#/sample-trends");

    await page.goto(fixture.origin + "/#/today");
    await page.locator('#view[data-route="today"]').waitFor();
    await registerExtensions();
    await openEdge();
    await group("sample-cloud-cost").click();
    assert.equal(await picker.getByRole("link").count(), 3);
    const pickerBounds = await picker.boundingBox();
    assert.ok(pickerBounds.x > (await nav.boundingBox()).width);
    await page.keyboard.press("Escape");
    assert.equal(await group("sample-cloud-cost").evaluate((el) => document.activeElement === el), true);
    await group("sample-cloud-cost").click();
    await picker.getByRole("button", { name: "グループを編集" }).click();
    await editor.getByRole("checkbox", { name: "ランチャー" }).uncheck();
    await editor.getByRole("button", { name: "保存" }).click();
    await link("launcher").waitFor();
    assert.equal(await count.textContent(), "2");
    if (process.argv[4]) {
      await openEdge();
      await group("sample-cloud-cost").click();
      const bounds = await picker.boundingBox();
      const section = await nav.locator('[data-group="info"]').boundingBox();
      await page.screenshot({
        path: process.argv[4],
        clip: { x: 0, y: Math.floor(section.y - 10), width: Math.ceil(bounds.x + bounds.width + 12),
          height: Math.ceil(bounds.y + bounds.height - section.y + 26) },
      });
      await page.keyboard.press("Escape");
    }

    // A hidden member can return to its group when enabled again.
    await openEdge();
    await page.locator("#navEditBtn").click();
    const settings = page.locator("#navEditDlg");
    const visible = settings.getByRole("checkbox", { name: "Cloud の構成と費用 を出す", exact: true });
    await visible.uncheck();
    await group("sample-cloud-cost").waitFor({ state: "detached" });
    assert.equal(await link("sample-trends").isVisible(), true);
    await visible.check();
    await group("sample-cloud-cost").waitFor();
    await page.keyboard.press("Escape");

    await page.setViewportSize({ width: 560, height: 640 });
    await group("sample-cloud-cost").click();
    const narrow = await picker.boundingBox();
    assert.ok(narrow.x >= 0 && narrow.x + narrow.width <= 560);
    assert.ok(narrow.y + narrow.height < (await nav.boundingBox()).y);
    await picker.getByRole("link", { name: /Cloud の構成と費用/ }).click();
    await page.waitForURL("**/#/sample-cloud-cost");

    await page.setViewportSize({ width: 1200, height: 800 });
    await openEdge();
    await group("sample-cloud-cost").click();
    await picker.getByRole("button", { name: "グループを編集" }).click();
    await editor.getByRole("button", { name: "グループを解除" }).click();
    await group("sample-cloud-cost").waitFor({ state: "detached" });
    assert.equal(await link("sample-trends").isVisible(), true);

    // A folded section remains reachable via shortcuts and the bottom bar.
    const info = nav.locator('[data-group="info"]');
    const toggle = info.locator(".nav-section-toggle");
    const add = info.locator(".nav-section-add");
    const addOpacity = () => add.evaluate(async (button) => {
      // Even reduced motion can leave opacity at its previous value for one frame.
      await Promise.all(button.getAnimations().map((animation) => animation.finished));
      return getComputedStyle(button).opacity;
    });
    await openEdge();
    await link("launcher").hover();
    assert.equal(await addOpacity(), "0");
    const bounds = await toggle.boundingBox();
    await toggle.hover();
    assert.equal(await addOpacity(), "1");
    assert.deepEqual(await toggle.boundingBox(), bounds);
    await add.hover();
    assert.equal(await addOpacity(), "1");
    await toggle.click();
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    await link("today").hover();
    assert.equal(await addOpacity(), "0");
    await toggle.press("Tab");
    assert.equal(await add.evaluate((button) => button.matches(":focus-visible")), true);
    assert.equal(await addOpacity(), "1");
    assert.equal(await link("launcher").isVisible(), false);
    assert.equal(await link("today").isVisible(), true);
    // The sample views are registered after boot. Reload a built-in view so
    // the fallback chat does not take keyboard focus before registration.
    await page.goto(fixture.origin + "/#/today");
    await page.reload();
    await page.locator('#view[data-route="today"]').waitFor();
    await registerExtensions();
    await openEdge();
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
    assert.equal(await link("sample-trends").isVisible(), false);
    assert.equal(await link("sample-trends").locator("kbd").textContent(), shortcut);
    await toggle.press(shortcut);
    await page.waitForURL("**/#/sample-trends");
    await page.setViewportSize({ width: 560, height: 640 });
    assert.equal(await toggle.isVisible(), false);
    assert.equal(await link("sample-trends").isVisible(), true);
    await page.setViewportSize({ width: 1200, height: 1060 });
    await openEdge();
    await toggle.press("Enter");
    assert.equal(await link("sample-trends").isVisible(), true);
    await toggle.press("Space");
    await toggle.hover();
    await add.click();
    assert.equal(await editor.locator("h4").first().textContent(), "情報");
    await editor.locator('[value="launcher"]').check();
    assert.equal(await editor.locator('[value="save"]').isDisabled(), true);
    await editor.locator('[value="sample-trends"]').check();
    await editor.locator('[value="save"]').click();
    await editor.waitFor({ state: "detached" });
    await openEdge();
    await group("launcher").waitFor();
    assert.equal(await toggle.getAttribute("aria-expanded"), "true");
    await toggle.click();
    assert.equal(await group("launcher").isVisible(), false);
    assert.equal(await nav.locator("#navIndicator").isVisible(), true);
    await toggle.click();
    await group("launcher").click();
    await picker.getByRole("button", { name: "グループを編集" }).click();
    await editor.getByRole("button", { name: "グループを解除" }).click();
    await group("launcher").waitFor({ state: "detached" });

    await openEdge();
    await page.locator("#navEditBtn").click();
    await settings.getByRole("button", { name: "タブグループを作る" }).focus();
    await page.keyboard.press("Enter");
    await editor.getByRole("checkbox", { name: "カレンダー" }).check();
    await editor.getByRole("checkbox", { name: "毎日のトレンド" }).check();
    await editor.getByRole("button", { name: "保存" }).click();
    await editor.waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await group("calendar").waitFor();
    await page.goto(fixture.origin + "/#/week");
    await page.locator('#view[data-route="week"]').waitFor();
    await registerExtensions();
    await openEdge();
    await group("calendar").click();
    assert.equal(await picker.getByRole("link", { name: /カレンダー/ }).getAttribute("href"), "#/week");
    assert.equal(await picker.getByRole("link", { name: /カレンダー/ }).getAttribute("aria-current"), "page");

    const rejected = await page.evaluate(async () => {
      const send = (body) => fetch("/api/ui", {
        method: "POST", headers: { "Content-Type": "application/json", "X-Focus": "1" }, body: JSON.stringify(body),
      }).then((response) => response.status);
      return [
        await send({ nav_folders: [{ name: "", routes: ["calendar", "calendar"] }] }),
        await send({ nav_folders: [], nav_folders_previous: [] }),
      ];
    });
    assert.deepEqual(rejected, [400, 400]);

    await page.keyboard.press("Escape");
    await openEdge();
    await page.locator("#navEditBtn").click();
    await settings.locator('[data-nav-style="icons"]').click();
    await settings.locator('[data-nav-style="icons"][aria-pressed="true"]').waitFor();
    await page.keyboard.press("Escape");
    await page.emulateMedia({ colorScheme: "dark" });
    assert.equal(await toggle.isVisible(), false);
    assert.equal(await add.isVisible(), false);
    await group("calendar").click();
    assert.ok((await picker.boundingBox()).width > (await nav.boundingBox()).width);
    await picker.getByRole("link", { name: /毎日のトレンド/ }).click();
    await page.waitForURL("**/#/sample-trends");
    assert.deepEqual(errors, []);
    console.log("Sidebar tab groups: drag, add, rename, reopen, shortcuts, hidden members, narrow layout, ungroup, keyboard creation, calendar alias, stale saves and dark icon mode passed");
  } finally {
    if (browser) await browser.close();
    await fixture.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
