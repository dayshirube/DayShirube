// Run with code-viewer-server.py and the standard browser-launch arguments.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
const origin = process.argv[4] || "http://127.0.0.1:8976";
const text = [
  "```diagram",
  "title 予約管理システム",
  "layout flow",
  'web "Webアプリ" @browser',
  'api "予約 API" @azure.app-service : 空き枠を確認して登録します。',
  'db "予約 DB" @azure.sql',
  'mail "メール配信" @mail',
  'group "CLIENT" web',
  'group "CLOUD" api db mail',
  "scene 予約成功",
  "  web -> api : 予約申請",
  "  api -> db : 登録",
  "  api -> mail : 通知",
  "```",
].join("\n");

async function check(diagram) {
  await diagram.locator(".dg-canvas svg").waitFor();
  assert.equal(await diagram.locator(".dg-layout option").count(), 8);
  assert.equal(await diagram.locator("image").count(), 2);
  await diagram.locator(".dg-scene").click();
  assert.ok(await diagram.locator(".dg-canvas").evaluate((el) => el.scrollHeight <= el.clientHeight + 1));
  assert.match(await diagram.locator(".dg-info").innerText(), /予約申請/);
  await diagram.locator(".dg-layout").selectOption("hub");
  await diagram.locator('svg[data-layout="hub"]').waitFor();
  await diagram.locator(".dg-layout").selectOption("flow");
  assert.equal(await diagram.evaluate((d) => d.clientWidth > 220 && d.scrollWidth <= d.clientWidth + 1), true);
}

async function run(mobile) {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: mobile ? { width: 390, height: 844 } : { width: 1240, height: 1020 } });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => localStorage.setItem("focus-tour-off", "1"));
    if (mobile) {
      const data = { ui: { language: "ja" }, projects: [] };
      await page.route("**/data.js", (r) => r.fulfill({ contentType: "text/javascript", body: "window.TASK_DATA = " + JSON.stringify(data) + ";" }));
      await page.route("**/api/data", (r) => r.fulfill({ json: { data } }));
      await page.route("**/api/status", (r) => r.fulfill({ json: {} }));
    }
    await page.goto(origin + (mobile ? "/m.html" : "/#/memo"));
    await page.evaluate(async ({ mobile, text }) => {
      if (mobile) await memoLoadEditor();
      else if (!MEMO.ed) await memoEditor();
      const state = mobile ? MED : MEMO;
      const host = document.createElement("div");
      host.id = "editor-test";
      host.style.cssText = "position:fixed;inset:0;z-index:99999;background:white;max-width:880px;overflow:auto";
      document.body.append(host);
      host.append(mobile ? MED.el : MEMO.edEl);
      if (mobile) state.mute = true;
      else state.edMute = true;
      state.mt.load(text);
    }, { mobile, text });
    const editor = page.locator("#editor-test .toastui-editor-ww-container");
    await check(editor.locator("ds-diagram"));
    assert.equal(await page.evaluate((m) => (m ? MED : MEMO).mt.markdown().trim(), mobile), text);
    await page.evaluate(({ mobile, text }) => {
      const state = mobile ? MED : MEMO;
      state.mt.load(text.replace("予約管理システム", "Updated"));
    }, { mobile, text });
    await editor.locator("ds-diagram .dg-title", { hasText: "Updated" }).waitFor();
    if (!mobile) {
      await page.evaluate(() => {
        MEMO.ed.changePreviewStyle("vertical");
        MEMO.ed.changeMode("markdown");
      });
      const split = page.locator("#editor-test .toastui-editor-md-preview");
      await split.locator("ds-diagram .dg-title", { hasText: "Updated" }).waitFor();
      await page.evaluate((text) => MEMO.mt.load(text), text);
      await split.locator("ds-diagram .dg-title", { hasText: "予約管理システム" }).waitFor();
      assert.equal(await split.locator("ds-diagram").count(), 1);
      assert.equal(await page.evaluate(() => MEMO.mt.markdown().trim()), text);
    }
    await page.evaluate(({ mobile, text }) => {
      document.querySelector("#editor-test").remove();
      if (mobile) {
        M.memoSheet = { m: { id: "preview", text } };
        paintMemoSheet();
      } else {
        const preview = document.createElement("article");
        preview.id = "preview-test";
        preview.className = "md-body memo-preview";
        preview.style.cssText = "position:fixed;inset:0;z-index:99999;background:white;max-width:880px;overflow:auto";
        document.body.append(preview);
        preview.innerHTML = DOMPurify.sanitize(marked.parse(text + "\n\n```js\n1\n```"));
        mdbPreview(preview);
      }
    }, { mobile, text });
    const preview = page.locator(mobile ? ".m-sheet-bg .m-md" : "#preview-test");
    await check(preview.locator("ds-diagram"));
    if (!mobile) assert.equal(await preview.locator("pre > code.language-js").count(), 1);
    if (process.env.DIAGRAM_SHOTS) await preview.locator("ds-diagram").screenshot({
      path: process.env.DIAGRAM_SHOTS + (mobile ? "/memo-mobile.png" : "/memo.png"), animations: "disabled",
    });
    assert.deepEqual(errors, []);
    console.log("diagram memo OK", mobile ? "mobile" : "desktop");
  } finally { await browser.close(); }
}
run(false).then(() => run(true)).catch(e => { console.error(e); process.exitCode = 1; });
