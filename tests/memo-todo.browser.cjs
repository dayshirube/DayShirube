// 試験サーバーで: node tests/memo-todo.browser.cjs <playwright-core> [chromium|-] [URL]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  const browser = await launchChromium();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.goto(`${base}/#/memo`);
    await page.waitForFunction(() => typeof memoNew === 'function');
    await page.evaluate(() => memoNew());
    const editor = page.locator('.memo-ed .toastui-editor-ww-container .ProseMirror');
    await editor.click();
    await page.evaluate(() => MEMO.ed.exec('taskList'));
    await page.keyboard.type('First task');
    await page.keyboard.press('Enter');
    const tasks = editor.locator('li.task-list-item');
    assert.equal(await tasks.count(), 2);

    await page.waitForFunction(() => MEMO.cur?.id && !MEMO.cur.dirty);
    const id = await page.evaluate(() => MEMO.cur.id);
    await page.reload();
    await page.waitForFunction(() => typeof memoOpen === 'function');
    await page.evaluate(id => memoOpen(id), id);
    await editor.waitFor();
    assert.equal(await tasks.count(), 2, '自動保存から空のチェック項目を復元する');
    assert.equal(await tasks.last().textContent(), '');
    await tasks.last().locator('p').click();
    await page.keyboard.type('Second task');
    assert.match(await page.evaluate(() => MEMO.cur.text), /[*-] \[ \] Second task/);

    // 保存済みの空のチェック済み項目も、囲みや通常の箇条書きを崩さずに開く。
    await page.evaluate(() => MEMO.mt.load('- regular\n- [x]\n  - [ ]\n- [ ]literal\n\n```\n- [ ]\n```'));
    assert.equal(await tasks.count(), 2);
    assert.equal(await editor.locator('li.task-list-item.checked').count(), 1);
    assert.equal(await editor.locator('li:not(.task-list-item)').count(), 2);
    assert.equal((await editor.locator('pre').innerText()).trim(), '- [ ]');
    assert.deepEqual(errors, []);
    console.log('ok: memo-todo');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
