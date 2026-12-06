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

    const period = (name) => form.locator(`[data-set-profile-period="${name}"]`);
    const selectHour = async (name, hour) => {
      const picker = form.locator(`[data-set-work-time="${name}"] .set-work-hour`);
      await picker.getByRole("button").click();
      await picker.getByRole("option", { name: hour, exact: true }).click();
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
    const startMinute = form.locator('[data-set-work-time="work_start"] .set-work-minute');
    const endHour = form.locator('[data-set-work-time="work_end"] .set-work-hour');
    const endMinute = form.locator('[data-set-work-time="work_end"] .set-work-minute');
    await startMinute.getByRole("button", { name: "勤務開始の分 00" }).click();
    await startMinute.getByRole("option", { name: "00", exact: true }).press("Escape");
    assert.equal(await startMinute.getByRole("button", { name: "勤務開始の分 00" }).getAttribute("aria-expanded"), "false");
    await startMinute.getByRole("button", { name: "勤務開始の分 00" }).press("Enter");
    await startMinute.getByRole("option", { name: "00", exact: true }).press("ArrowDown");
    await page.keyboard.press("Enter");
    await status.filter({ hasText: /^保存しました$/ }).waitFor();
    await startMinute.getByRole("button", { name: "勤務開始の分 01" }).click();
    await startMinute.getByRole("option", { name: "07", exact: true }).click();
    await status.filter({ hasText: /^保存しました$/ }).waitFor();
    await endHour.getByRole("button", { name: "勤務終了の時 17" }).click();
    await endHour.getByRole("option", { name: "24", exact: true }).click();
    await status.filter({ hasText: /^保存しました$/ }).waitFor();
    assert.equal(await endMinute.getByRole("button", { name: "勤務終了の分 00" }).isDisabled(), true);
    await period("breakfast").getByRole("button", { name: "時刻を設定" }).click();
    await selectHour("breakfast_start", "07");
    await status.filter({ hasText: "名前と時刻を確認してください" }).waitFor();
    await selectHour("breakfast_end", "08");
    await status.filter({ hasText: /^保存しました$/ }).waitFor();
    await period("dinner").getByRole("button", { name: "時刻を設定" }).click();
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
    assert.equal(await endMinute.getByRole("button", { name: "勤務終了の分 00" }).isDisabled(), true);
    assert.equal(await input("breakfast_start").inputValue(), "07:00");
    assert.equal(await input("dinner_end").inputValue(), "20:00");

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
    await page.locator('.personal-date-nav [data-vday="2026-11-29"]').click();
    await breakfast.waitFor();
    console.log("Profile autosave, queued edit, validation, retry, weekday picker, work and meal pickers, meal suggestions, personal event validation, save retry, deletion and reload passed");
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
