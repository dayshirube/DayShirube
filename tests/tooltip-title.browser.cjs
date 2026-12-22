// Elements with only a title get the app's tooltip after a short wait (app/js/core/tooltip.js). Run against the code viewer fixture.
// Optional 5th argument: a folder to save a screenshot.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 }, deviceScaleFactor: 2 });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(9000);
    await page.addInitScript(() => localStorage.setItem("focus-tour-off", "1"));
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/today");
    await page.waitForSelector("#tooltip", { state: "attached" });
    await page.evaluate(() => {
      const box = document.createElement("div");
      box.id = "tipTest";
      box.style.cssText = "position:fixed;left:40px;top:40px;z-index:90;display:grid;gap:24px;padding:20px;background:var(--surface);border-radius:14px";
      box.innerHTML = `<span id="plain" title="最終更新 12/21 09:05">更新日</span>
        <span id="far" title="遠い説明" style="margin-top:40px">別の行</span>
        <button class="icon-btn" id="icon" aria-label="閉じる"><svg viewBox="0 0 24 24"><path d="M6 6l12 12"/></svg></button>`;
      document.body.append(box);
    });
    const tip = page.locator("#tooltip");
    const plain = page.locator("#plain");

    // Hovering: the browser tooltip is stopped at once, ours appears after the wait with the title text.
    await plain.hover();
    assert.equal(await plain.getAttribute("title"), "", "native tooltip suppressed while waiting");
    assert.equal(await tip.evaluate(el => el.classList.contains("show")), false, "not shown immediately");
    await page.waitForFunction(() => document.querySelector("#tooltip").classList.contains("show"));
    assert.equal(await tip.innerText(), "最終更新 12/21 09:05");
    if (process.argv[5]) await page.screenshot({ path: process.argv[5] + "/tooltip-title.png", clip: { x: 20, y: 20, width: 420, height: 160 } });

    // Leaving restores the title and hides the tooltip.
    await page.mouse.move(700, 500);
    await page.waitForFunction(() => !document.querySelector("#tooltip").classList.contains("show"));
    assert.equal(await tip.textContent(), "", "hidden tooltips discard the previous label");
    assert.equal(await plain.getAttribute("title"), "最終更新 12/21 09:05");

    // Passing over quickly shows nothing and leaves the title as it was.
    await page.locator("#far").hover();
    await page.waitForTimeout(150);
    await page.mouse.move(700, 500);
    await page.waitForTimeout(500);
    assert.equal(await tip.evaluate(el => el.classList.contains("show")), false);
    assert.equal(await page.locator("#far").getAttribute("title"), "遠い説明");

    // Icon buttons keep showing right away.
    await page.locator("#icon").hover();
    await page.waitForFunction(() => document.querySelector("#tooltip").classList.contains("show"), null, { timeout: 300 });
    assert.equal(await tip.innerText(), "閉じる");

    // A frame's title is its accessible name, never a tooltip.
    await page.evaluate(() => document.querySelector("#tipTest").insertAdjacentHTML("beforeend", `<iframe id="frame" title="パックの画面" style="width:200px;height:60px"></iframe>`));
    await page.mouse.move(700, 500);
    await page.locator("#frame").hover();
    await page.waitForTimeout(700);
    assert.equal(await tip.evaluate(el => el.classList.contains("show")), false);
    assert.equal(await page.locator("#frame").getAttribute("title"), "パックの画面");

    assert.deepEqual(errors, []);
    console.log("tooltip-title ok");
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
