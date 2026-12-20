// Run inside passwords.browser.cjs with the isolated vault and fake clipboard.
const assert = require("node:assert/strict");
const path = require("node:path");

module.exports = async ({page, root, report, safety, filterBy, modal, fillIn, save, refused, closed, PASS, shots}) => {
  const click = name => root.locator(`[data-pw-rotate="${name}"]`).click();
  const confirm = modal.locator('[name="confirmed"]');
  const account = root.locator(".pr-account h3");
  const progress = () => root.locator("progress").evaluate(p => [p.value, p.max]);
  const unlock = async () => {
    await root.locator("[data-pw-open]").click();
    await fillIn({pass:PASS}); await save(); await closed();
  };
  await report.click();
  assert.equal(await root.locator("[data-pw-rotate]").count(), 0);
  await page.evaluate(() => {
    const V = PasswordVault;
    return V.save(() => [
      V.entry({title:"さくら銀行", value:"same-demo", url:"https://bank.example/login", user:"haru@example.org", note:"demo note", category:"work"}),
      V.entry({title:"青空メール", value:"same-demo", user:"haru"}),
      V.entry({title:"写真アルバム", value:"album-demo"}),
      V.entry({title:"開発ノート", value:"abcdefghijklmnopqr"}),
    ]);
  });
  await filterBy("short");
  const names = await safety.locator(".ps-name b").allTextContents();
  assert.equal(names.length, 3);
  await click("start");
  assert.deepEqual(await progress(), [0,3]);
  assert.equal(await account.innerText(), names[0]);
  assert.doesNotMatch(await root.innerHTML(), /same-demo|album-demo|undefined/);
  if (names[0] !== "さくら銀行") await click("skip");
  assert.equal(await account.innerText(), "さくら銀行");
  assert.equal(await root.locator(".pr-actions a").getAttribute("href"), "https://bank.example/login");
  if (shots) {
    await page.locator("#toast.show").waitFor({state:"detached"});
    await root.locator(".pw-rotation").screenshot({path:path.join(shots,"rotation.png")});
  }
  await page.setViewportSize({width:390,height:840});
  await page.emulateMedia({colorScheme:"dark"});
  assert.ok(await root.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  if (shots) await root.locator(".pw-rotation").screenshot({path:path.join(shots,"rotation-dark.png")});
  await page.setViewportSize({width:1280,height:820});
  await page.emulateMedia({colorScheme:"light"});
  await click("pause"); await safety.locator("[data-pw-back]").click();
  await report.click(); await click("resume");
  assert.equal(await account.innerText(), "さくら銀行");
  await click("change"); await fillIn({value:"same-demo"}); await confirm.check();
  await save(); await refused();
  assert.match(await modal.innerText(), /今と違う/);
  await modal.locator('[data-k="make"]').click();
  assert.equal(await confirm.isChecked(), false);
  assert.equal(await modal.locator('[name="value"]').getAttribute("type"), "password");
  await save(); await refused();
  assert.match(await modal.innerText(), /変更を確認/);
  await modal.locator('[data-k="copy"]').click();
  await page.waitForFunction(() => window.copied.length === 1);
  await page.route("**/api/passwords", route => route.fulfill({json:{error:"Fixture write failed"}}), {times:1});
  await confirm.check(); await save(); await refused();
  assert.match(await modal.innerText(), /Fixture write failed/);
  assert.deepEqual(await progress(), [0,3]);
  assert.equal(await account.innerText(), "さくら銀行");
  await save(); await closed();
  assert.deepEqual(await progress(), [1,3]);
  assert.ok(await page.evaluate(() => {
    const x = PasswordVault.items.find(x => x.title === "さくら銀行");
    return x.value.length === 20 && x.value === window.copied.pop() && x.history[0].value === "same-demo"
      && x.note === "demo note" && x.category === "work";
  }));
  if (names[0] === "さくら銀行") await click("skip");
  assert.equal(await account.innerText(), "写真アルバム");
  assert.equal(await root.locator(".pr-actions a").count(), 0);
  await click("change"); await fillIn({value:"cancel-demo"});
  await modal.locator('[data-r="0"]').click(); await closed();
  await click("skip"); await click("retry");
  assert.equal(await account.innerText(), "青空メール");
  // A metadata edit does not advance. A committed password update elsewhere does.
  const update = fields => page.evaluate(fields => {
    const V = PasswordVault, x = V.items.find(x => x.title === "青空メール");
    return V.put(V.entry({...x,...fields}, x), x);
  }, fields);
  await update({note:"edited",url:"https://github.com/login"});
  const direct = root.locator(".pr-actions a.primary");
  assert.equal(await direct.getAttribute("href"), "https://github.com/settings/security");
  assert.equal(await direct.getAttribute("rel"), "noopener noreferrer");
  assert.equal(await root.locator(".pr-actions a").last().getAttribute("href"), "https://github.com/login");
  await update({url:"https://github.com.example.test/login"});
  assert.equal(await direct.count(),0);
  assert.deepEqual(await progress(), [1,3]);
  await update({value:"changed-elsewhere"});
  assert.deepEqual(await progress(), [2,3]);
  await click("change"); await fillIn({value:"manual-change-example"}); await confirm.check();
  await save(); await closed();
  assert.deepEqual(await progress(), [3,3]);
  assert.match(await root.innerText(), /残りの登録はありません/);
  await click("end"); await filterBy("simple"); await click("start");
  await click("change"); await fillIn({value:"discard-on-lock"});
  const draft = await modal.locator('[name="value"]').elementHandle();
  await page.evaluate(() => PasswordVault.lock()); await closed();
  assert.equal(await draft.evaluate(el => el.value), "");
  assert.equal(await safety.count(), 0);
  await unlock(); await report.click();
  assert.equal(await root.locator('[data-pw-rotate="resume"]').count(), 0);
  assert.ok(await page.evaluate(() => PasswordVault.items.some(x => x.value === "manual-change-example")
    && PasswordVault.items.every(x => x.value !== "discard-on-lock")));
  // Removing a target must not count as a password change.
  await filterBy("simple"); await click("start");
  await page.evaluate(() => PasswordVault.save(items => items.filter(x => x.title !== "開発ノート")));
  assert.match(await root.innerText(), /保管庫を更新 0 \/ 0件/);
  await click("end");
  await page.evaluate(() => PasswordVault.save(() => []));
  await safety.locator("[data-pw-back]").click();
};
