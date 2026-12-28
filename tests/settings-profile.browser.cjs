// node tests/settings-profile.browser.cjs <playwright-core> <chromium> <試験サーバーのURL>
// テンプレートから作った空の試験ワークスペースを使う（プロフィールを書き換える）。
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    const origin = process.argv[4];
    const form = page.locator("[data-set-profile]");
    const input = (name) => form.locator(`input[name="${name}"]`);
    const status = form.getByRole("status");
    let rejectNext = false;
    let holdResponse;
    let responseReady;
    let writes = 0;
    await page.route("**/api/settings", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      writes++;
      if (rejectNext) {
        rejectNext = false;
        return route.fulfill({ status: 500, json: { error: "試験用の保存エラー" } });
      }
      if (!responseReady) return route.continue();
      const response = await route.fetch();
      const release = new Promise((resolve) => { holdResponse = resolve; });
      responseReady();
      responseReady = null;
      await release;
      await route.fulfill({ response });
    });

    await page.goto(origin + "/#/settings?tab=general");
    await form.waitFor();
    assert.equal(await form.getByRole("button", { name: "保存", exact: true }).count(), 0);
    assert.equal(await form.locator("dt", { hasText: "固定の会議" }).locator("+ dd").innerText(), "なし");
    assert.equal(await form.getByRole("button", { name: "再試行" }).isVisible(), false);

    const started = page.waitForRequest((req) => req.url().endsWith("/api/settings") && req.method() === "POST");
    const waiting = new Promise((resolve) => { responseReady = resolve; });
    await input("name").fill("試験用");
    await started;
    await waiting;
    await input("name").fill("試験用の名前");
    await form.locator(".set-days label").first().click();
    holdResponse();
    await status.filter({ hasText: /^保存しました$/ }).waitFor();
    assert.equal(await input("name").inputValue(), "試験用の名前");
    assert.equal(await input("office_days").first().isChecked(), true);
    assert.equal(writes, 2);

    // The picture under the sidebar: saved at once, apart from the other fields, and kept after a reload.
    const foot = page.locator("#updated .foot-avatar");
    const picture = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 300; canvas.height = 200;
      canvas.getContext("2d").fillRect(0, 0, 300, 200);
      return canvas.toDataURL("image/png").split(",")[1];
    }), "base64");
    assert.equal(await foot.innerText(), "試");
    await form.locator("[data-me-icon-file]").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: picture });
    await foot.locator("img").waitFor();
    await form.locator("[data-me-icon] img").waitFor();
    assert.equal(await foot.locator("img").evaluate((img) => img.naturalWidth), 128);
    assert.equal(await input("name").inputValue(), "試験用の名前");
    if (process.argv[5]) await page.screenshot({ path: process.argv[5] + "/settings-me-icon.png" });
    await page.reload();
    await foot.locator("img").waitFor();
    await form.locator("[data-me-icon-remove]").click();
    await foot.filter({ hasText: "試" }).waitFor();
    assert.equal(await form.locator("[data-me-icon] .developer-avatar").innerText(), "試");
    await page.evaluate(() => { ME.name = ""; render(false); });   // without the people pack the page data has no name
    assert.equal(await form.locator("[data-me-icon] .developer-avatar").innerText(), "試");
    assert.equal(await form.locator("[data-me-icon-remove]").isVisible(), false);

    const period = (name) => form.locator(`[data-set-profile-period="${name}"]`);
    // An hour alone is enough: a press elsewhere closes the panel and keeps it.
    const menu = page.locator(".ds-field-menu");
    const selectHour = async (name, hour) => {
      await input(name).click();
      await menu.locator(`[data-h="${+hour}"]`).click();
      if (await menu.count()) await form.locator(".panel-head").click();
      await menu.waitFor({ state: "detached" });
    };
    await selectHour("lunch_end", "14");
    await status.filter({ hasText: /^保存しました$/ }).waitFor();
    assert.equal(await input("lunch_end").inputValue(), "14:00");
    rejectNext = true;
    await period("lunch").getByRole("button", { name: "時刻を解除" }).click();
    await status.filter({ hasText: /試験用の保存エラー/ }).waitFor();
    await form.getByRole("button", { name: "再試行" }).click();
    await status.filter({ hasText: /^保存しました$/ }).waitFor();

    await form.locator('input[name="week_end"] + .chat-pick [data-chat-pick]').click();
    await form.locator('[data-set-weekend="wed"]').click();
    await status.filter({ hasText: /^保存しました$/ }).waitFor();
    const opens = form.getByRole("textbox", { name: "勤務時間 開始" }), closes = form.getByRole("textbox", { name: "勤務時間 終了" });
    const before = await opens.inputValue();
    await opens.press("ArrowDown");
    await menu.waitFor();
    await page.keyboard.press("ArrowRight");
    assert.notEqual(await opens.inputValue(), before);
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    assert.equal(await opens.inputValue(), before);
    // Typed: 907 is tidied, what is no time is put back
    await opens.click();
    await page.keyboard.type("907");
    await page.keyboard.press("Tab");
    await status.filter({ hasText: /^保存しました$/ }).waitFor();
    assert.equal(await opens.inputValue(), "09:07");
    for (const wrong of ["25:00", "24:00", "abc"]) {
      await opens.fill(wrong);
      await opens.blur();
      assert.equal(await opens.inputValue(), "09:07", wrong);
    }
    // The end of the day: 24 has no minutes, so it closes the panel
    await closes.click();
    assert.equal(await menu.locator('[data-h="0"], footer').count(), 0);
    await menu.locator('[data-h="24"]').click();
    await menu.waitFor({ state: "detached" });
    await status.filter({ hasText: /^保存しました$/ }).waitFor();
    assert.equal(await closes.inputValue(), "24:00");
    await closes.click();
    assert.equal(await menu.locator('[data-m="5"]').getAttribute("aria-disabled"), "true");
    await page.keyboard.press("Escape");
    assert.equal(await period("breakfast").getByRole("button", { name: "時刻を解除" }).count(), 0, "nothing to clear yet");
    await selectHour("breakfast_start", "07");
    await status.filter({ hasText: "名前と時刻を確認してください" }).waitFor();
    await selectHour("breakfast_end", "08");
    await status.filter({ hasText: /^保存しました$/ }).waitFor();
    await selectHour("dinner_start", "19");
    await selectHour("dinner_end", "20");
    await status.filter({ hasText: /^保存しました$/ }).waitFor();
    await page.reload();
    await form.waitFor();
    assert.equal(await input("name").inputValue(), "試験用の名前");
    assert.equal(await input("lunch_start").inputValue(), "");
    assert.equal(await input("lunch_end").inputValue(), "");
    assert.equal(await input("office_days").first().isChecked(), true);
    assert.equal(await input("week_end").inputValue(), "wed");
    assert.equal(await input("work_start").inputValue(), "09:07");
    assert.equal(await input("work_end").inputValue(), "24:00");
    assert.equal(await input("breakfast_start").inputValue(), "07:00");
    assert.equal(await input("dinner_end").inputValue(), "20:00");
    // Japan's public holidays are days off until the switch is turned off
    const newYear = `${new Date().getFullYear()}-01-01`;
    const dayOff = () => page.evaluate((day) => HOL.has(day), newYear);
    assert.equal(await input("public_holidays").isChecked(), true);
    assert.equal(await dayOff(), true);
    await input("public_holidays").uncheck();
    await page.waitForFunction((day) => !HOL.has(day), newYear);
    await page.reload();
    await form.waitFor();
    assert.equal(await input("public_holidays").isChecked(), false);
    assert.equal(await dayOff(), false);
    await input("public_holidays").check();
    await page.waitForFunction((day) => HOL.has(day), newYear);
    await status.filter({ hasText: /^保存しました$/ }).waitFor();

    await page.goto(origin + "/?today=2026-11-28&now=06:00#/today");
    await page.locator('[data-today-view="personal"]').click();
    const breakfast = page.getByRole("button", { name: /朝食.*07:00/ });
    const dinner = page.getByRole("button", { name: /夕食.*19:00/ });
    await dinner.waitFor();
    await breakfast.click();
    const dialog = page.getByRole("dialog");
    assert.equal(await dialog.locator('[name="title"]').inputValue(), "朝食");
    assert.equal(await dialog.locator('[name="end"]').inputValue(), "08:00");
    await dialog.locator('[name="start"]').fill("07:15");
    const savingMeal = page.waitForResponse((response) => response.url().endsWith("/api/personal-schedule"), { timeout: 30000 });
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    const mealResponse = await savingMeal;
    assert.equal(mealResponse.ok(), true, await mealResponse.text());
    await dialog.waitFor({ state: "detached" });
    await breakfast.waitFor({ state: "detached" });
    await page.setViewportSize({ width: 320, height: 720 });
    const meal = page.locator(".personal-timeline [data-personal-edit]").filter({ hasText: "朝食" });
    await meal.click();
    assert.equal(await dialog.locator('input[name="title"]').evaluate((el) => el === document.activeElement), true);
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
    const end = dialog.locator('[name="end"]');
    const midnight = dialog.getByRole("checkbox", { name: "翌0:00に終了" });
    await end.fill("");
    await midnight.check();
    assert.equal(await end.isDisabled(), true);
    await midnight.uncheck();
    assert.equal(await end.isEnabled(), true);
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await dialog.getByRole("alert").filter({ hasText: "終了を入力してください" }).waitFor();
    await end.fill("07:00");
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await dialog.getByRole("alert").filter({ hasText: "終了は開始より後にしてください" }).waitFor();
    await end.fill("08:00");
    await midnight.check();

    const scheduleApi = "**/api/personal-schedule";
    await page.route(scheduleApi, (route) => route.fulfill({ status: 500, json: { error: "予定の保存エラー" } }), { times: 1 });
    await dialog.locator('[name="title"]').fill("朝食と散歩");
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await dialog.getByRole("alert").filter({ hasText: "予定の保存エラー" }).waitFor();
    assert.equal(await dialog.locator('[name="title"]').inputValue(), "朝食と散歩");
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    await meal.filter({ hasText: "朝食と散歩" }).click();

    const editor = page.getByRole("dialog", { name: "自分時間の予定を編集" });
    assert.equal(await midnight.isChecked(), true);
    assert.equal(await end.isDisabled(), true);
    await editor.getByRole("button", { name: "保存", exact: true }).press("ArrowRight");
    assert.equal(await page.locator('.personal-date-nav [data-vday="2026-11-28"]').getAttribute("aria-pressed"), "true");
    const confirm = page.locator("dialog[open]");
    await editor.getByRole("button", { name: "削除" }).click();
    await confirm.getByRole("button", { name: "キャンセル" }).click();
    await editor.waitFor();
    await editor.getByRole("button", { name: "削除" }).click();
    await confirm.getByRole("button", { name: "削除" }).click();
    await editor.waitFor({ state: "detached" });
    await meal.waitFor({ state: "detached" });
    await breakfast.waitFor();
    await page.locator('.personal-date-nav [data-dstep="1"]').click();   // Sunday opens the next week
    await page.locator('.personal-date-nav .on[data-vday="2026-11-29"]').waitFor();
    await breakfast.waitFor();
    console.log("Profile autosave, queued edit, validation, retry, weekday picker, work and meal pickers, meal suggestions, personal event validation, save retry, deletion and reload passed");
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
