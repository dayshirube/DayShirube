// メモ帳の「/」のメニュー・情報パネル・展開・目次（app/js/features/md-blocks.js）: 書く画面で入れる → Markdown のまま保存 → 読む画面でパネル・たたむ・目次になる。
// 試験サーバーで:  node tests/md-blocks.browser.cjs <playwright-core> [chromium|-] [URL]
const assert = require('node:assert/strict');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  const browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/#/memo`);
  await page.waitForFunction(() => typeof memoNew === 'function' && typeof mdbCreate === 'function');
  await page.evaluate(() => { MEMO.mode = 'edit'; return memoNew(); });
  const ww = '.memo-ed .toastui-editor-ww-container .ProseMirror';
  await page.waitForSelector(ww);
  await page.waitForFunction(() => MEMO.mt);
  const text = () => page.evaluate(() => MEMO.cur.text);
  const menu = page.locator('.mdb-menu:not([hidden])');
  await page.locator(ww).click();

  // 文の途中の / では開かない
  await page.keyboard.type('a/b');
  assert.equal(await menu.count(), 0);
  await page.keyboard.press('Enter');

  // / → 見出し
  await page.keyboard.type('/');
  await menu.waitFor();
  assert.ok(await menu.locator('button').count() > 10);
  await page.keyboard.type('h2');
  await page.keyboard.press('Enter');
  await page.keyboard.type('はじめに');
  await page.locator(`${ww} h2`, { hasText: 'はじめに' }).waitFor();
  await page.keyboard.press('Enter');

  // / → 目次
  await page.keyboard.type('/toc');
  await page.keyboard.press('Enter');
  await page.locator(`${ww} ~ * .mdb-toc, ${ww} .mdb-toc`).first().waitFor();
  assert.match(await page.locator('.memo-ed .mdb-toc').innerText(), /はじめに/);

  // / → 情報パネル（矢印で選ぶ）
  await page.keyboard.type('/ぱねる');
  await menu.waitFor();
  await page.keyboard.press('ArrowDown');   // 2番目＝ヒント
  await page.keyboard.press('Enter');
  await page.keyboard.type('役に立つこと');
  await page.locator(`${ww} blockquote.mdb-panel.mdb-tip`).waitFor();
  assert.match(await text(), /> \[!TIP\]\n> 役に立つこと/);

  // Esc で閉じる（文字は残る）
  await page.locator(`${ww} > p`).last().click();
  await page.keyboard.type('/abc');
  await page.waitForTimeout(100);
  assert.equal(await menu.count(), 0, '合うものが無ければ閉じる');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace');
  await page.keyboard.type('/');
  await menu.waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await menu.count(), 0);
  await page.keyboard.press('Backspace');

  // / → 展開（クリックで選ぶ）
  await page.keyboard.type('/てんかい');
  await menu.locator('button').first().click();
  await page.keyboard.type('たたむ中身');
  await page.locator(`${ww} blockquote.mdb-expand`).waitFor();
  assert.match(await text(), /> \[!EXPAND\]- 詳細\n> たたむ中身/);

  // 読む画面: パネル・展開・目次
  await page.locator('.memo-mode-pick [data-chat-pick]').click();
  await page.locator('[data-memo-mode="view"]').click();
  const pv = page.locator('.memo-preview');
  await pv.locator('blockquote.mdb-panel.mdb-tip[data-label="ヒント"]').waitFor();
  assert.equal((await pv.locator('blockquote.mdb-panel').innerText()).trim(), '役に立つこと');
  assert.equal(await pv.locator('details.mdb-expand > summary').innerText(), '詳細');
  assert.equal(await pv.locator('details.mdb-expand').evaluate((d) => d.open), false);
  assert.match(await pv.locator('nav.mdb-toc').innerText(), /目次\s*はじめに/);

  assert.deepEqual(errors, []);
  await browser.close();
  console.log('ok: md-blocks');
})().catch((e) => { console.error(e); process.exit(1); });
