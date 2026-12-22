// Native <input type="date"> opens the app's own calendar (app/js/core/field-menu.js, date-menu.js). Run against the code viewer fixture.
// Optional 5th argument: a folder to save light/dark screenshots of the open calendar.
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
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/?today=2026-12-22#/today");
    await page.waitForFunction(() => typeof taskDlg === "function" && window.fieldMenu);
    await page.evaluate(() => {
      const d = document.createElement("dialog");
      d.className = "ask"; d.id = "dateTest";
      d.innerHTML = `<form method="dialog"><h3>日付欄</h3><label>日付<input type="date" name="a" value="2026-12-22"></label>
        <label>範囲<input type="date" name="b" min="2026-12-10" max="2027-01-05" required></label></form>`;
      document.body.append(d); showDismissibleDialog(d);
      window.__changes = [];
      window.__native = 0;
      for (const i of d.querySelectorAll("input")) {
        i.addEventListener("change", () => __changes.push(i.name + "=" + i.value));
        i.addEventListener("click", (e) => { if (!e.defaultPrevented) __native++; });
      }
    });
    const a = page.locator("#dateTest [name=a]"), b = page.locator("#dateTest [name=b]");
    const menu = page.locator(".ds-field-menu"), title = menu.locator("[data-title]");
    const date = v => menu.locator(`.ds-date-days [data-date="${v}"]`);
    const focused = () => page.evaluate(() => document.activeElement?.dataset?.date || document.activeElement?.name);
    const gone = () => menu.waitFor({ state: "detached" });

    // A press opens the app's calendar instead of the browser's, on top of the dialog, and leaves the caret in the field.
    await a.click();
    await menu.waitFor();
    assert.equal(await page.evaluate(() => __native), 0);
    assert.equal(await focused(), "a");
    assert.match(await title.innerText(), /2026.*12/);
    assert.equal(await menu.locator("[aria-selected=true]").getAttribute("data-date"), "2026-12-22");
    assert.equal(await menu.locator("[aria-current=date]").getAttribute("data-date"), "2026-12-22");
    assert.equal(await menu.locator(".ds-date-days button").first().getAttribute("data-date"), "2026-11-29", "weeks start on Sunday");
    const box = await menu.boundingBox(), field = await a.boundingBox();
    assert(box.y >= field.y + field.height, "opens below the field");
    assert(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest(".ds-field-menu"), { x: box.x + 20, y: box.y + 100 }), "on top of the dialog");
    if (process.argv[5]) for (const theme of ["light", "dark"]) {
      await page.evaluate(t => document.documentElement.dataset.theme = t, theme);
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${process.argv[5]}/date-menu-${theme}.png`, clip: { x: box.x - 30, y: field.y - 40, width: 400, height: 440 } });
    }

    // Sundays and holidays, Saturdays, and the names of the holidays.
    const holidays = async (month) => {
      await a.fill(month + "-15");
      return menu.locator(".ds-date-days button[title]:not(.out)").evaluateAll(els => els.map(e => e.dataset.date.slice(5) + e.title + (e.classList.contains("sun") ? "" : "?")));
    };
    assert.deepEqual(await holidays("2026-05"), ["05-03憲法記念日", "05-04みどりの日", "05-05こどもの日", "05-06振替休日"]);
    assert.deepEqual(await holidays("2026-09"), ["09-21敬老の日", "09-22国民の休日", "09-23秋分の日"]);
    assert.deepEqual(await holidays("2027-03"), ["03-21春分の日", "03-22振替休日"]);
    assert.deepEqual(await holidays("2021-08"), ["08-08山の日", "08-09振替休日"]);
    assert.deepEqual(await holidays("2019-05"), ["05-01天皇の即位の日", "05-02国民の休日", "05-03憲法記念日", "05-04みどりの日", "05-05こどもの日", "05-06振替休日"]);
    assert.deepEqual(await holidays("2026-06"), []);
    assert.match(await date("2026-06-13").getAttribute("class"), /sat/);
    assert.match(await date("2026-06-14").getAttribute("class"), /sun/);

    // Typing moves the calendar.
    await a.fill("2027-02-14");
    assert.equal(await menu.locator("[aria-selected=true]").getAttribute("data-date"), "2027-02-14");

    // Months, then a day: the value changes once, the dialog stays open and the focus returns.
    await page.evaluate(() => { __changes.length = 0; });
    await menu.locator('[data-step="1"]').click();
    assert.match(await title.innerText(), /2027.*3/);
    await title.click();
    if (process.argv[5]) await page.screenshot({ path: `${process.argv[5]}/date-menu-months.png`, clip: { x: box.x - 30, y: field.y - 40, width: 400, height: 440 } });
    await menu.locator('[data-step="1"]').click();
    await menu.locator('[data-month="1"]').click();
    await date("2028-02-29").click();
    await gone();
    assert.equal(await a.inputValue(), "2028-02-29");
    assert.deepEqual(await page.evaluate(() => __changes), ["a=2028-02-29"]);
    assert.equal(await focused(), "a");
    assert.equal(await page.evaluate(() => document.getElementById("dateTest").open), true);

    // Today, and no date.
    await a.click();
    await menu.locator('footer [data-date="2026-12-22"]').click();
    assert.equal(await a.inputValue(), "2026-12-22");
    await a.click();
    await menu.locator('footer [data-date=""]').click();
    assert.equal(await a.inputValue(), "");

    // Keyboard: Space opens on the current day; arrows, Page Down and Enter pick; Escape only closes the calendar.
    await a.fill("2027-01-31");
    await a.press("Space");
    await menu.waitFor();
    assert.equal(await focused(), "2027-01-31");
    await page.keyboard.press("PageDown");
    assert.equal(await focused(), "2027-02-28");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
    assert.equal(await focused(), "2027-03-08");
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await gone();
    assert.equal(await a.inputValue(), "2027-03-13");
    await a.press("F4");
    await menu.waitFor();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Escape");
    await gone();
    assert.equal(await a.inputValue(), "2027-03-13");
    assert.equal(await focused(), "a");
    assert.equal(await page.evaluate(() => document.getElementById("dateTest").open), true);

    // min / max / required are kept.
    await b.click();
    await menu.waitFor();
    assert.equal(await menu.locator('footer [data-date=""]').count(), 0);
    assert.equal(await menu.locator('[data-step="-1"]').isDisabled(), true);
    assert.equal(await date("2026-12-09").getAttribute("aria-disabled"), "true");
    await date("2026-12-09").click({ force: true });
    assert.equal(await b.inputValue(), "");
    await date("2026-12-10").click();
    assert.equal(await b.inputValue(), "2026-12-10");

    // Pressing elsewhere closes it.
    await a.click();
    await menu.waitFor();
    await page.locator("#dateTest h3").click();
    await gone();

    // Another field takes over; near the bottom edge the calendar opens above, inside the window.
    await page.evaluate(() => { const i = document.createElement("input"); i.type = "date"; i.id = "low"; i.style.cssText = "position:fixed;right:4px;bottom:4px;width:160px;z-index:999"; document.getElementById("dateTest").append(i); });
    await a.click();
    await page.locator("#low").click();
    assert.equal(await menu.count(), 1);
    assert.equal(await a.getAttribute("aria-expanded"), null);
    await page.waitForTimeout(250);
    const low = await menu.boundingBox(), at = await page.locator("#low").boundingBox();
    assert(low.y >= 0 && low.y + low.height <= at.y && low.x + low.width <= 900, JSON.stringify({ low, at }));
    await page.keyboard.press("Escape");
    await gone();

    // Opt-out keeps the browser's own calendar.
    await a.evaluate(el => el.setAttribute("data-native-menu", ""));
    await a.press("F4");
    assert.equal(await menu.count(), 0);

    assert.deepEqual(errors, []);
    console.log("date-menu ok");
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
