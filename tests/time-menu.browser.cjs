// Native <input type="time"> opens the app's own hours and minutes (app/js/core/field-menu.js, time-menu.js). Run against the code viewer fixture.
// Optional 5th argument: a folder to save light/dark screenshots.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 800 }, deviceScaleFactor: 2 });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(9000);
    await page.addInitScript(() => localStorage.setItem("focus-tour-off", "1"));
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/today");
    await page.waitForFunction(() => typeof taskDlg === "function" && window.fieldMenu);
    await page.evaluate(() => {
      const d = document.createElement("dialog");
      d.className = "ask"; d.id = "timeTest";
      d.innerHTML = `<form method="dialog"><h3>時刻欄</h3><label>開始<input type="time" name="a" value="09:07"></label>
        <label>範囲<input type="time" name="b" min="10:20" max="18:40" step="600" required></label></form>`;
      document.body.append(d); showDismissibleDialog(d);
      window.__log = [];
      for (const i of d.querySelectorAll("input")) for (const type of ["input", "change"]) i.addEventListener(type, () => __log.push(`${type} ${i.name}=${i.value}`));
    });
    const a = page.locator("#timeTest [name=a]"), b = page.locator("#timeTest [name=b]"), menu = page.locator(".ds-field-menu");
    const h = n => menu.locator(`[data-h="${n}"]`), m = n => menu.locator(`[data-m="${n}"]`);
    const log = () => page.evaluate(() => __log.splice(0));
    const focused = () => page.evaluate(() => { const { h, m } = document.activeElement.dataset; return h ? "h" + h : m ? "m" + m : document.activeElement.name; });
    const gone = () => menu.waitFor({ state: "detached" });

    // An hour is kept with its minutes and stays open; a minute closes. Listeners hear one change.
    await a.click();
    await menu.waitFor();
    assert.equal(await focused(), "a");
    assert.equal(await menu.locator("[data-h]").count(), 24);
    assert.equal(await menu.locator("[data-m]").count(), 12);
    assert.deepEqual(await menu.locator("[aria-selected=true]").allInnerTexts(), ["9"], "07 is not among the steps of five");
    await h(14).click();
    assert.equal(await a.inputValue(), "14:07");
    await m(30).click();
    await gone();
    assert.equal(await a.inputValue(), "14:30");
    assert.deepEqual(await log(), ["input a=14:07", "input a=14:30", "change a=14:30"]);
    assert.equal(await focused(), "a");
    await a.click();
    await page.waitForTimeout(250);
    const box = await menu.boundingBox(), field = await a.boundingBox();
    assert(box.y >= field.y + field.height, "opens below the field");
    if (process.argv[5]) for (const theme of ["light", "dark"]) {
      await page.evaluate(t => document.documentElement.dataset.theme = t, theme);
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${process.argv[5]}/time-menu-${theme}.png`, clip: { x: box.x - 30, y: field.y - 40, width: 400, height: 440 } });
    }

    // Only the hour, then a press elsewhere: the hour counts.
    await h(16).click();
    await page.locator("#timeTest h3").click();
    await gone();
    assert.equal(await a.inputValue(), "16:30");
    assert.deepEqual(await log(), ["input a=16:30", "change a=16:30"]);

    // Escape takes the hour back and leaves the dialog open.
    await a.click();
    await h(3).click();
    await page.keyboard.press("Escape");
    await gone();
    assert.equal(await a.inputValue(), "16:30");
    assert.deepEqual(await log(), ["input a=03:30", "input a=16:30"]);
    assert.equal(await page.evaluate(() => document.getElementById("timeTest").open), true);

    // Typing moves the selection and is reported by the browser alone.
    await a.click();
    await a.fill("08:45");
    assert.deepEqual(await menu.locator("[aria-selected=true]").allInnerTexts(), ["8", "45"]);
    await page.keyboard.press("Escape");
    assert.equal(await a.inputValue(), "08:45");
    await log();

    // Keyboard: Space, an hour, Enter, a minute, Enter.
    await a.press("Space");
    await menu.waitFor();
    assert.equal(await focused(), "h8");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
    assert.equal(await focused(), "h15");
    assert.equal(await a.inputValue(), "15:45", "the arrows choose as they move");
    await page.keyboard.press("Enter");
    assert.equal(await focused(), "m45");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    assert.equal(await focused(), "h15", "up from the first minutes");
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    assert.equal(await focused(), "m15", "down from the last hours");
    await page.keyboard.press("Home");
    await page.keyboard.press("Enter");
    await gone();
    assert.equal(await a.inputValue(), "23:00");
    const heard = await log();
    assert.deepEqual(heard.filter(x => x.startsWith("change")), ["change a=23:00"]);
    await a.press("F4");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Escape");
    assert.equal(await a.inputValue(), "23:00");

    // No time, and now.
    await a.click();
    await menu.locator('footer [data-time=""]').click();
    assert.equal(await a.inputValue(), "");
    await a.click();
    await menu.locator("footer button").first().click();
    assert.match(await a.inputValue(), /^\d\d:\d\d$/);

    // min / max / step / required are kept.
    await b.click();
    await menu.waitFor();
    assert.equal(await menu.locator("[data-m]").count(), 6);
    assert.equal(await menu.locator('footer [data-time=""]').count(), 0);
    assert.equal(await h(9).getAttribute("aria-disabled"), "true");
    await h(10).click();
    assert.equal(await b.inputValue(), "10:20");
    assert.equal(await m(10).getAttribute("aria-disabled"), "true");
    await m(40).click();
    assert.equal(await b.inputValue(), "10:40");
    assert.equal(await b.evaluate(el => el.validity.valid), true);

    assert.deepEqual(errors, []);
    console.log("time-menu ok");
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
