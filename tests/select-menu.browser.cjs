// Native <select> opens the app's own menu (app/js/core/select-menu.js). Run against the code viewer fixture.
// Optional 5th argument: a folder to save light/dark screenshots of the open menu.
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
    await page.waitForFunction(() => typeof taskDlg === "function");
    await page.evaluate(() => {
      const d = document.createElement("dialog");
      d.className = "ask"; d.id = "selTest";
      d.innerHTML = `<form method="dialog"><h3>選択欄</h3><label>優先度<select name="priority">
          <option value="high">高</option><option value="mid" selected>中</option><option value="low">低</option>
          <option value="none" disabled>なし</option></select></label>
        <label>大枠<select name="project"><optgroup label="仕事"><option>営業</option><option>経理</option></optgroup>
          <optgroup label="個人"><option>学習</option></optgroup></select></label></form>`;
      document.body.append(d); d.showModal();
      window.__changes = [];
      d.addEventListener("change", (e) => __changes.push(e.target.name + "=" + e.target.value));
    });
    const sel = page.locator("#selTest select[name=priority]");
    const menu = page.locator(".ds-select-menu");

    // Click opens the app menu (not the OS one), marks the current value, and sits in the top layer.
    await sel.click();
    await menu.waitFor();
    assert.equal(await menu.locator(".ds-select-opt.on").innerText(), "中");
    assert.equal(await menu.locator("[aria-disabled=true]").count(), 1);
    assert.equal(await sel.evaluate(el => el.getAttribute("aria-expanded")), "true");
    const box = await menu.boundingBox(), sbox = await sel.boundingBox();
    assert(box.y >= sbox.y + sbox.height, "menu opens below the select");
    const top = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest(".ds-select-menu") != null, { x: box.x + 20, y: box.y + 20 });
    assert(top, "menu is on top inside the modal dialog");
    if (process.argv[5]) for (const theme of ["light", "dark"]) {
      await page.evaluate(t => document.documentElement.dataset.theme = t, theme);
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${process.argv[5]}/select-menu-${theme}.png`, clip: { x: sbox.x - 20, y: sbox.y - 50, width: 460, height: 300 } });
    }

    // Picking with the mouse sets the value and fires change once.
    await menu.getByText("高", { exact: true }).click();
    await menu.waitFor({ state: "detached" });
    assert.equal(await sel.inputValue(), "high");
    assert.deepEqual(await page.evaluate(() => __changes), ["priority=high"]);
    assert.equal(await page.evaluate(() => document.activeElement?.name), "priority", "focus returns to the select");

    // Keyboard: open with ArrowDown, disabled options are skipped, Enter picks.
    await sel.press("ArrowDown");
    await menu.waitFor();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");   // wraps past the disabled "なし" back to the top
    await page.keyboard.press("Enter");
    assert.equal(await sel.inputValue(), "high");
    await sel.press("Enter");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    assert.equal(await sel.inputValue(), "mid");

    // Escape closes without changing and without closing the dialog.
    await sel.press(" ");
    await menu.waitFor();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    assert.equal(await sel.inputValue(), "mid");
    assert.equal(await page.evaluate(() => document.getElementById("selTest").open), true);

    // Group headings are shown; clicking outside closes.
    const proj = page.locator("#selTest select[name=project]");
    await proj.click();
    await menu.waitFor();
    assert.deepEqual(await menu.locator(".ds-select-h").allInnerTexts(), ["仕事", "個人"]);
    await page.mouse.click(5, 5);
    await menu.waitFor({ state: "detached" });
    assert.equal(await proj.inputValue(), "営業");

    // Opt-out keeps the browser's own list.
    await proj.evaluate(el => el.setAttribute("data-native-menu", ""));
    await proj.focus();
    await proj.press("ArrowDown").catch(() => {});
    assert.equal(await menu.count(), 0);

    assert.deepEqual(errors, []);
    console.log("select-menu ok");
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
