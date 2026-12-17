// Run against tests/code-viewer-server.py with the usual browser arguments.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const origin = process.argv[4] || "http://127.0.0.1:8976";
    const page = await browser.newPage({ reducedMotion: "reduce", locale: "ja-JP" });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route(url => url.pathname.endsWith("/data.js"), async route => {
      const res = await route.fetch();
      const body = await res.text() + '\n;(window.TASK_DATA.projects ||= []).push({id:"T",name:"Test",tasks:[{id:"T-1",title:"Task",status:"todo"}]});';
      await route.fulfill({ response: res, body });
    });
    const hint = page.locator("#view .view-key-hint");
    async function check(text) {
      await hint.waitFor();
      assert.match(await hint.innerText(), text);
      assert.ok(await hint.evaluate(el => el.scrollWidth <= el.clientWidth));
    }
    await page.goto(origin + "/#/board");
    await check(/検索/);
    await page.evaluate(() => localStorage.setItem("focus-edit", "on"));
    await page.reload();
    await check(/ドラッグ/);
    const card = page.locator(".board .b-card").first();
    const { x, y, width } = await card.boundingBox();
    await page.mouse.move(x + width / 2, y + 12);
    await page.mouse.down();
    await page.mouse.move(x + width / 2 + 40, y + 12);
    await check(/Esc/);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await check(/ドラッグ/);

    await page.goto(origin + "/#/today");
    await page.locator('[data-today-view="work"]').click();
    await check(/自分時間へ/);
    await page.keyboard.press("x");
    await check(/勤務の時間割へ/);
    await page.keyboard.press("ArrowRight");
    await page.locator('.ds-day.on').first().waitFor();
    await check(/勤務の時間割へ/);

    await page.goto(origin + "/#/memo");
    const editor = page.locator(".memo-ed .toastui-editor-ww-container .ProseMirror");
    await editor.click();
    await check(/メモをリンク/);
    await page.keyboard.type("/");
    await page.locator(".mdb-menu:visible").waitFor();
    await check(/Esc/);
    await page.keyboard.press("Escape");
    await check(/メモをリンク/);
    await page.keyboard.press("Backspace");
    for (const [mode, pattern] of [["split", /Ctrl\+B/], ["view", /プレビュー/]]) {
      await page.locator(".memo-mode-pick [data-chat-pick]").click();
      await page.locator('[data-memo-mode="' + mode + '"]').click();
      await check(pattern);
    }
    await page.setViewportSize({ width: 820, height: 760 });
    for (const name of ["memo", "board", "today"]) {
      await page.goto(origin + "/#/" + name);
      await page.locator('#view[data-route="' + name + '"] .view-key-hint').waitFor({ state: "attached" });
      assert.ok(await hint.isHidden());
    }
    assert.deepEqual(errors, []);
    console.log("View hints passed: board edit and drag, daily views, memo menu and modes, narrow windows");
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
