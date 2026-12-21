// Usage: node tests/mobile-memo.browser.cjs <playwright-core module> [chromium executable or -] [url] [screenshot.png]
// スマホの画面のメモ: 画面いっぱいの見たままのエディタ・タイトル・書式のボタン・最近のメモ（右上のボタン → 開く → 戻る）・読めないときの記号の欄
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const browser = await launchChromium();
  try {
    const origin = process.argv[4] || 'http://127.0.0.1:8765';
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => { localStorage.clear(); localStorage.setItem('m-tab', 'memo'); });
    const json = body => ({ contentType: 'application/json', body: JSON.stringify(body) });
    const memos = [{ id: 'm1', title: '買い物', preview: '牛乳', created: '2026-11-30T09:00' }];
    let saved = null;
    await page.route('**/data.js', route => route.fulfill({ contentType: 'text/javascript', body: 'window.TASK_DATA = { ui: { language: "ja" }, projects: [] };' }));
    await page.route('**/api/data', route => route.fulfill(json({ data: { ui: { language: 'ja' }, projects: [] } })));
    await page.route('**/api/memos', route => route.fulfill(json({ memos })));
    await page.route('**/api/memo?**', route => route.fulfill(json({ id: 'm1', text: '# 買い物\n\n- 牛乳', meta: { title: '買い物' } })));
    await page.route('**/api/memo', route => { saved = route.request().postDataJSON(); return route.fulfill(json({ id: 'm2', memos })); });

    await page.goto(`${origin}/m.html`);
    // 見たままのエディタ: 本文が画面の大半を占め、太字・見出し・チェックリストがそのまま見える。保存は Markdown
    const pm = page.locator('.m-memo-ed .toastui-editor-ww-container .ProseMirror');
    await pm.waitFor();
    const box = await page.locator('.m-memo-ed').boundingBox();
    assert.ok(box.height > 400, `editor height ${box.height}`);
    // ページの高さで広げない（iPhone の Safari でページが動くと、下のタブがほかのタブより下がる）
    assert.ok(await page.evaluate(() => document.querySelector('#m-view').offsetHeight < innerHeight / 2));
    assert.equal(await page.locator('.m-memo').count(), 0);   // 最近のメモは最初は出さない
    await page.locator('#m-memo-title').fill('今日の気づき');
    await pm.click();
    await page.keyboard.type('大事');
    await page.keyboard.press('ControlOrMeta+a');
    await page.locator('[data-memo-fmt="bold"]').click();
    await pm.locator('strong', { hasText: '大事' }).waitFor();
    await page.locator('[data-memo-fmt="mark"]').click();   // highlight the selected text in a color
    await page.locator('.mk-pal [data-mk="green"]').click();
    await pm.locator('.md-mark.mk-green', { hasText: '大事' }).waitFor();
    await page.locator('[data-memo-fmt="mark"]').click();   // and take it off again
    await page.locator('.mk-pal [data-mk="none"]').click();
    assert.equal(await pm.locator('.md-mark').count(), 0);
    await page.locator('[data-memo-fmt="heading"]').click();
    await pm.locator('h2').waitFor();
    await page.locator('[data-memo-fmt="heading"]').click();   // もう一度で本文に戻す
    assert.equal(await pm.locator('h2').count(), 0);
    await page.locator('[data-memo-fmt="heading"]').click();
    await pm.locator('h2').click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.locator('[data-memo-fmt="todo"]').click();
    await page.keyboard.type('牛乳');
    await pm.locator('li.task-list-item', { hasText: '牛乳' }).waitFor();
    assert.equal(await page.evaluate(() => /\*\*/.test(document.querySelector('.m-memo-ed .toastui-editor-ww-container .ProseMirror').textContent)), false);   // 記号は見せない
    if (process.argv[5]) await page.screenshot({ path: process.argv[5] });

    await page.locator('[data-memo-save]').click();
    await page.waitForFunction(() => !localStorage.getItem('m-memo-draft'));
    assert.equal(await pm.locator('strong, li').count(), 0);   // 保存したら空にする
    assert.equal(saved.title, '今日の気づき');
    assert.equal(saved.text, '## **大事**\n\n* [ ] 牛乳');
    assert.equal(await page.locator('#m-memo-title').inputValue(), '');

    // 最近のメモ: 右上のボタン → 下から一覧 → 開く → 戻る
    await page.locator('.m-pad-top [data-memo-list]').click();
    const sheet = page.locator('.m-sheet');
    await sheet.locator('.m-memo', { hasText: '買い物' }).click();
    await sheet.locator('.m-md h1').waitFor();
    await sheet.locator('[data-memo-list]').click();
    await sheet.locator('.m-memo').waitFor();
    await sheet.locator('[data-sheet-close]').click();
    await page.locator('.m-sheet-bg').waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);

    // エディタを読めないときは Markdown の記号を入れる欄で書ける（箇条書きは改行で続く）
    const p2 = page;   // single-process の Chromium ではページを1つだけ使う
    await p2.route('**/toastui-editor-all.min.js', route => route.fulfill({ status: 404, body: '' }));
    await p2.goto(`${origin}/m.html`);
    const ta = p2.locator('textarea#m-memo');
    await ta.fill('大事');
    await ta.evaluate(el => el.setSelectionRange(0, el.value.length));
    await p2.locator('[data-memo-fmt="bold"]').click();
    await ta.evaluate(el => el.setSelectionRange(el.value.length, el.value.length));
    await ta.press('Enter');
    await p2.locator('[data-memo-fmt="ul"]').click();
    await ta.pressSequentially('牛乳');
    await ta.press('Enter');
    assert.equal(await ta.inputValue(), '**大事**\n- 牛乳\n- ');
    console.log('Mobile memo: WYSIWYG editor, title, formatting, recent notes sheet, textarea fallback.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
