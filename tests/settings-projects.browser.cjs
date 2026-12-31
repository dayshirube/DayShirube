// Settings: register a project, edit its name and color, and manage an existing work folder.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const origin = process.argv[4] || "http://127.0.0.1:8976";
    await page.goto(origin + "/#/settings");
    await page.getByRole("tab", { name: "プロジェクト", exact: true }).click();

    const add = page.getByRole("button", { name: "プロジェクトを追加" });
    await add.click();
    const dialog = page.getByRole("dialog", { name: "プロジェクトを追加" });
    await dialog.getByLabel("プロジェクト名").fill("ウェブの刷新");
    await dialog.getByRole("button", { name: "登録" }).click();
    await dialog.waitFor({ state: "hidden" });
    const project = await page.evaluate(() => D.projects.find(p => p.name === "ウェブの刷新"));
    assert.ok(project.id && project.prefix && project.color);

    await add.click();
    await dialog.getByLabel("プロジェクト名").fill(project.name);
    await dialog.getByRole("button", { name: "登録" }).click();
    await dialog.getByRole("alert").getByText(/もうあります/).waitFor();
    await dialog.getByRole("button", { name: "キャンセル" }).click();

    const edit = page.getByRole("dialog", { name: "プロジェクトを編集" });
    let row = page.locator(".project-settings-row").filter({ hasText: project.name });
    const editIcon = row.locator("[data-project-edit]");
    assert.equal((await editIcon.textContent()).trim(), "", "the row action is an icon");
    assert.match(await editIcon.getAttribute("aria-label"), /を編集$/);
    await editIcon.click();
    await edit.getByLabel("プロジェクト名").fill("新版 #1");
    const changedColor = project.color === 8 ? 7 : 8;
    await edit.locator(`input[name="color"][value="${changedColor}"]`).check();
    await edit.getByRole("button", { name: "変更を保存" }).click();
    await edit.waitFor({ state: "hidden" });
    await page.reload();
    row = page.locator(".project-settings-row").filter({ hasText: "新版 #1" });
    await row.waitFor();
    const updated = await page.evaluate(id => D.projects.find(p => p.id === id), project.id);
    assert.equal(updated.prefix, project.prefix);
    assert.equal(updated.color, changedColor);

    const pathRoot = await page.evaluate(() => D.root);
    const work = fs.mkdtempSync(path.join(pathRoot, "project-settings-work-"));
    const notes = path.join(work, "notes.md");
    fs.writeFileSync(notes, "# Notes\n");
    await row.locator("summary").click();
    await row.getByRole("button", { name: "フォルダを足す" }).click();
    const folderDialog = page.locator("dialog[open]").filter({ has: page.getByText("フォルダを足す", { exact: true }) });
    await folderDialog.getByLabel("フォルダの場所").fill(work);
    await folderDialog.getByRole("button", { name: "登録", exact: true }).click();
    await folderDialog.waitFor({ state: "hidden" });
    await row.getByText(work, { exact: true }).waitFor();
    assert.equal(await page.evaluate(id => D.folders.find(f => f.project === id)?.role, project.id), "作業");
    assert.equal(fs.existsSync(path.join(work, "README.md")), false);

    await page.goto(origin + "/#/projects");
    const card = page.locator(".pcard").filter({ hasText: "新版 #1" });
    const open = card.locator("[data-launch-link]");
    assert.equal(await open.getAttribute("data-work-folder"), work);
    await page.route("**/api/launch", route => route.fulfill({ json: { launched: work } }));
    const request = page.waitForRequest(r => r.url().endsWith("/api/launch"));
    await open.click();
    assert.deepEqual((await request).postDataJSON(), { project: project.id, link: 0, folder: work });
    await card.locator("[data-open-proj]").click();
    await page.locator("#drawer [data-project-chat]").click();
    await page.waitForFunction(path => location.hash === "#/chat" && CH.place === path, work);
    assert.equal(await page.evaluate(() => CH.proj), project.id);
    await page.goto(origin + "/#/settings?tab=projects");
    await row.waitFor();
    if (!await row.locator("details").evaluate(el => el.open)) await row.locator("summary").click();

    const picker = page.locator("#filters [data-chat-pick]");
    await picker.press("Enter");
    const option = page.locator(`#filters [data-proj="${project.id}"]`);
    assert.match(await option.innerText(), /新版 #1/);
    assert.equal(await option.evaluate(el => el.style.getPropertyValue("--pc")), `var(--c${changedColor})`);
    await option.press("Enter");
    await option.press("Escape");
    await page.setViewportSize({ width: 390, height: 844 });
    await row.locator("[data-project-folder-remove]").click();
    await page.locator("dialog[open]").getByRole("button", { name: "登録を外す", exact: true }).click();
    await row.getByText("作業フォルダ（0件）").waitFor();
    assert.ok(fs.existsSync(notes));
    assert.equal(await page.evaluate(id => D.folders.some(f => f.project === id), project.id), false);
    assert.equal(await page.evaluate(id => D.projects.find(p => p.id === id).links.length, project.id), 0);
    assert.deepEqual(errors, []);
    console.log("Project creation, validation, rename, color and work-folder registration passed");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
