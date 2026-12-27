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
      const body = await res.text() + '\n;(window.TASK_DATA.projects ||= []).push({id:"T",name:"Test",tasks:[{id:"T-1",title:"Task",status:"todo",next_up:true}]});';
      await route.fulfill({ response: res, body });
    });
    const hint = page.locator("#keysDlg .kb-context");
    const inline = page.locator("#view .view-key-hint, #view .kb-context");
    async function check(text, keys) {
      assert.equal(await inline.count(), 0);
      await page.mouse.move(640, 2);
      await page.locator("#keysBtn").click();
      await hint.waitFor();
      assert.match(await hint.innerText(), text);
      assert.deepEqual(await hint.locator("kbd:visible").allTextContents(), keys);
      assert.ok(await hint.evaluate(el => el.scrollWidth <= el.clientWidth));
      await page.keyboard.press("Escape");
      await page.locator("#keysDlg").waitFor({ state: "detached" });
      await page.mouse.move(900, 450);
    }
    await page.goto(origin + "/#/board");
    await check(/検索/, ["/", "↓"]);
    await page.evaluate(() => localStorage.setItem("focus-edit", "on"));
    await page.reload();
    await check(/ドラッグ/, ["↓"]);
    const boardTop = () => page.locator(".board").evaluate(el => el.getBoundingClientRect().top);
    const beforeDrag = await boardTop();
    const card = page.locator(".board .b-card").first();
    const { x, y, width } = await card.boundingBox();
    await page.mouse.move(x + width / 2, y + 12);
    await page.mouse.down();
    await page.mouse.move(x + width / 2 + 40, y + 12);
    assert.equal(await inline.count(), 0);
    assert.equal(await boardTop(), beforeDrag, "Keycaps should not shift the board during a drag");
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await page.waitForTimeout(200);
    assert.equal(await page.locator("#drawer.open").count(), 0, "letting go after Esc does not open the card");
    await card.click();   // the next press works as usual
    await page.locator("#drawer.open").waitFor();
    await page.keyboard.press("Escape");
    await page.locator("#drawer.open").waitFor({ state: "hidden" });
    await check(/で列/, ["↑", "↓", "←", "→", "Enter"]);

    await page.goto(origin + "/#/today");
    await page.locator('[data-today-view="work"]').click();
    await check(/自分時間へ/, ["⇧←", "⇧→", "x"]);
    await page.keyboard.press("x");
    await check(/勤務の時間割へ/, ["⇧←", "⇧→", "x"]);
    await page.keyboard.press("Shift+ArrowRight");
    await page.locator('.ds-day.on').first().waitFor();
    await check(/勤務の時間割へ/, ["⇧←", "⇧→", "x"]);

    await page.goto(origin + "/#/memo");
    const editor = page.locator(".memo-ed .toastui-editor-ww-container .ProseMirror");
    await editor.click();
    await check(/メモをリンク/, ["/", "[[", "@"]);
    await editor.click();
    await page.keyboard.type("/");
    await page.locator(".mdb-menu:visible").waitFor();
    assert.equal(await inline.count(), 0);
    await page.keyboard.press("Escape");
    await check(/メモをリンク/, ["/", "[[", "@"]);
    await page.keyboard.press("Backspace");
    for (const [mode, pattern] of [["split", /Ctrl\+B/], ["view", /プレビュー/]]) {
      await page.locator(".memo-mode-pick [data-chat-pick]").click();
      await page.locator('[data-memo-mode="' + mode + '"]').click();
      await check(pattern, mode === "split" ? ["Ctrl", "B", "Ctrl", "K", "Tab"] : ["x"]);
    }
    await page.setViewportSize({ width: 820, height: 760 });
    for (const name of ["memo", "board", "today"]) {
      await page.goto(origin + "/#/" + name);
      await page.locator('#view[data-route="' + name + '"]').waitFor();
      assert.equal(await inline.count(), 0);
      assert.ok(await hint.isHidden());
    }
    assert.deepEqual(errors, []);
    console.log("View hints passed: board edit and drag, daily views, memo menu and modes, narrow windows");
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
