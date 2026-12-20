// Exercises the actual injected script and native fixture, with no external sites.
const assert = require("node:assert/strict");
const {setTimeout: delay} = require("node:timers/promises");

module.exports = async ({page, stage, message, detected, done, hint, status, create, load}) => {
  const examples = [
    ['class="toast"', "パスワードの更新が完了しました。新しいパスワードでログインしてください。"],
    ['class="snackbar"', "Success! You've successfully changed your password. Close"],
    ['class="MuiAlert-message"', "您的密码已成功修改。"],
    ['class="notice"', "密碼已變更。"],
    ['class="flash"', "비밀번호가 성공적으로 변경되었습니다."],
    ['role="alertdialog"', "Mật khẩu của bạn đã được thay đổi thành công."],
    ['data-status="success"', "Tu contraseña se ha actualizado correctamente."],
    ['data-sonner-toast', "Sua senha foi alterada com sucesso."],
    ['role="heading"', "Ihr Passwort wurde erfolgreich geändert."],
    ['class="toast-body"', "Votre mot de passe a bien été modifié."],
  ];
  for (const [attr, text] of examples) {
    await stage();
    await page.locator("button").click();
    await page.evaluate(([attr, text]) => {
      document.body.insertAdjacentHTML("beforeend", "<div " + attr + "></div>");
      document.body.lastElementChild.textContent = text;
    }, [attr, text]);
    await detected(text);
  }
  const noHint = async label => {
    await delay(350);
    assert.equal(await status(), done, label);
  };
  await stage();
  await page.locator("button").click();
  await page.evaluate(() => {
    document.body.insertAdjacentHTML("beforeend",
      '<div class="toast">Password reset</div><h4>Change password?</h4><div class="notice">Saved!</div>' +
      '<div class="alert">パスワードの変更が完了しましたか？</div><div class="toast">Password changed? Get help.</div>' +
      '<div role="alert">Votre mot de passe n’a pas été modifié.</div><div hidden class="snackbar">Password updated.</div>');
  });
  await noHint("prompt, unrelated save, negation and hidden notice");
  await page.evaluate(() => document.querySelector(".snackbar").hidden = false);
  await detected("newly visible snackbar");

  await stage();
  await page.locator("button").click();
  await page.evaluate(() => {
    const dialog = document.createElement("dialog");
    dialog.innerHTML = 'パスワードの変更に成功しました。<button>閉じる</button>';
    document.body.append(dialog);
    dialog.showModal();
  });
  await detected("dialog with an adjacent close button");

  const fields = create.slice(create.indexOf("<input"), create.indexOf("</form>"))
    .replace('autocomplete="new-password"', 'autocomplete="new-password" maxlength="17"');
  const action = '<button type="button"><span>パスワードを変更する</span></button>';
  const banner = '<div role="status"></div>';
  const success = "パスワードが正常に更新されました。";
  await load('<section>' + fields + action + '</section>' + banner);
  await page.locator("button span").click();
  await message(success);
  await detected("scoped button without a form");
  await load('<form method="post">' + fields + '<button type="button" aria-label="Update password"></button></form>' + banner);
  await page.locator("button").click();
  await message("Your password was successfully updated. Please sign in again.");
  await detected("labelled non-submit button");
  await load('<form>' + fields + '<button>変更</button></form>' + banner);
  await page.evaluate(() => {
    document.querySelector("form").onsubmit = e => {
      e.preventDefault();
      document.querySelector('[role="status"]').textContent = "Password change successful.";
    };
  });
  await page.locator("button").click();
  await detected("synchronous success from an intercepted submit");
  await load('<form>' + fields + '<button formmethod="get">変更</button></form>' + banner);
  await page.evaluate(() => document.querySelector("form").onsubmit = e => e.preventDefault());
  await page.locator("button").click();
  await message(success);
  await noHint("explicit GET override");
  for (const [markup, synthetic, label] of [
    ['<section>' + fields + '</section><section>' + action + '</section>',false,"unrelated section"],
    ['<section>' + fields + action + '</section>',true,"synthetic activation"],
    ['<section>' + fields + '<button>保存</button></section>',false,"generic button"],
  ]) {
    await load(markup + banner);
    if (synthetic) await page.locator("button").evaluate(el => el.click());
    else await page.locator("button").click();
    await message(success);
    await noHint(label);
  }
  await load('<section>' + fields + action + '</section>' + banner);
  await page.locator("button").click();
  await page.reload();
  await message(success);
  await delay(350);
  assert.notEqual(await status(), hint, "no cross-document hints for a JavaScript button");
  await stage();
  await page.locator("button").click();
  await page.evaluate(() => document.body.insertAdjacentHTML("beforeend",
    '<div class="toast">Passwort erfolgreich geändert.</div><div class="alert">Fehler beim Speichern</div>'));
  await noHint("conflicting localized error");
  console.log("Password change notices: 10 locales, dynamic banners and scoped buttons passed");
};

// Also runnable without the macOS native host:
// node tests/chrome-password-outcomes.cjs <playwright-core> <headless-shell>
async function standalone() {
  const path = require("node:path");
  const {chromium} = require(process.argv[2]);
  const browser = await chromium.launch({executablePath:process.argv[3]});
  try {
    const page = await browser.newPage();
    const create = '<form method="post"><input type="password" autocomplete="new-password"><input type="password" aria-label="確認"></form>';
    let body;
    const url = "https://change.example.test/edit";
    await page.route("**/*", r => r.request().url() === url ?
      r.fulfill({contentType:"text/html; charset=utf-8", body}) : r.abort());
    const load = async markup => {
      body = markup;
      await page.goto(url);
      await page.evaluate(() => {
        const events = {addListener() {}};
        window.reports = [];
        window.chrome ??= {};
        window.chrome.runtime = {onMessage:events, async sendMessage(m) { window.reports.push(m); }};
        window.chrome.tabs = {onActivated:events, onUpdated:events, onRemoved:events};
      });
      for (const file of ["form.js","outcome.js"]) {
        await page.addScriptTag({path:path.join(__dirname, "../chrome/passwords", file)});
      }
      assert.equal(await page.evaluate(() => {
        const site = location.origin;
        return inspectForm("demo",site)?.mode === "create" &&
          completeForm("demo",{pw:"fixture-generated",rotation:true}) &&
          watchChange("demo",site,"fixture-ticket",false);
      }),true);
    };
    await module.exports({
      page, create, load, done:false, hint:true,
      status:() => page.evaluate(() => !!window.reports?.some(m => m.action === "dsDetected")),
      async stage() {
        await load(create.replace("</form>",'<button>Submit</button></form><div role="status"></div>'));
        await page.evaluate(() => document.querySelector("form").onsubmit = e => e.preventDefault());
      },
      message:text => page.locator('[role="status"]').evaluate((el,t) => { el.textContent=t; },text),
      async detected(label) {
        await page.waitForFunction(() => window.reports.length >= 2, null, {timeout:3000});
        const reports = await page.evaluate(() => window.reports);
        assert.deepEqual(reports.map(m => m.action), ["dsSubmitted","dsDetected"], label);
        for (const m of reports) assert.deepEqual(Object.keys(m).sort(), ["action","inlineOnly","ticket","token"]);
      },
    });
  } finally { await browser.close(); }
}
if (require.main === module) standalone().catch(e => { console.error(e); process.exitCode = 1; });
